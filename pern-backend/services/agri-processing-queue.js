/**
 * PERN Agriculture persistent processing queue.
 *
 * Table: agri_processing_jobs (one job per field+acquisition+type+version).
 * Jobs survive backend restarts; a row left in 'running' by a crashed
 * process is returned to 'pending' by recoverStaleJobs() at startup.
 *
 * Execution delegates imagery work to sentinel2-processing.js (the same
 * code path as the manual Sentinel Hub endpoint). After a job succeeds and
 * its NDVI observation is persisted, the job triggers a genuine,
 * evidence-fingerprinted field reassessment via agri-assessment-runner.js.
 */

const crypto = require('crypto');
const logger = require('../utils/logger');
const db = require('../db');
const processing = require('./sentinel2-processing');

const JOB_TYPE = 'sentinel2_ndvi';
const DEFAULT_MAX_ATTEMPTS = 3;

// Retry backoff schedule by attempt number (ms): 1m, 5m, 15m, 30m, 60m...
function backoffMs(attempts) {
  const schedule = [60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000, 60 * 60_000];
  return schedule[Math.min(Math.max(attempts, 1), schedule.length) - 1];
}

// Pure: next persisted state after a failed attempt.
function afterFailure(attempts, maxAttempts, now = new Date()) {
  if (attempts >= maxAttempts) return { status: 'failed', nextAttemptAt: null };
  return { status: 'pending', nextAttemptAt: new Date(now.getTime() + backoffMs(attempts)) };
}

// Pure: processing window for a single STAC acquisition is its UTC day.
function deriveWindow(acquisitionDate) {
  const d = new Date(acquisitionDate);
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid acquisition date: ${acquisitionDate}`);
  const day = d.toISOString().slice(0, 10);
  return { startDate: day, endDate: day };
}

function newJobId() {
  return `job-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
}

/**
 * Idempotently enqueue a job. Re-enqueueing the same
 * (field, acquisition, type, version) returns the existing row untouched.
 */
async function enqueueJob(poolArg, { fieldId, acquisitionId, jobType = JOB_TYPE, processingVersion = processing.PROCESSING_VERSION, payload = {}, maxAttempts = DEFAULT_MAX_ATTEMPTS } = {}) {
  const pool = poolArg || db.pool;
  if (!fieldId || !acquisitionId) throw new Error('enqueueJob requires fieldId and acquisitionId');
  const id = newJobId();
  const { rows } = await pool.query(
    `INSERT INTO agri_processing_jobs (id, field_id, acquisition_id, job_type, processing_version, status, attempts, max_attempts, payload)
     VALUES ($1,$2,$3,$4,$5,'pending',0,$6,$7)
     ON CONFLICT (field_id, acquisition_id, job_type, processing_version) DO NOTHING
     RETURNING *`,
    [id, fieldId, acquisitionId, jobType, processingVersion, maxAttempts, JSON.stringify(payload)]
  );
  if (rows.length > 0) return { job: rows[0], created: true };
  const existing = await pool.query(
    'SELECT * FROM agri_processing_jobs WHERE field_id = $1 AND acquisition_id = $2 AND job_type = $3 AND processing_version = $4',
    [fieldId, acquisitionId, jobType, processingVersion]
  );
  return { job: existing.rows[0] || null, created: false };
}

async function claimNextJob(pool, { organizationId = null } = {}) {
  // Optional tenant filter: a tenant-triggered drain must never claim another
  // tenant's field. The scheduler calls without it and drains every tenant.
  const params = [];
  let orgFilter = '';
  if (organizationId) {
    params.push(organizationId);
    orgFilter = ` AND field_id IN (SELECT id FROM agri_fields WHERE COALESCE(owner_org, 'default') = $${params.length})`;
  }
  const { rows } = await pool.query(
    `UPDATE agri_processing_jobs
        SET status = 'running', attempts = attempts + 1, started_at = NOW(), updated_at = NOW(), error = NULL
      WHERE id = (
        SELECT id FROM agri_processing_jobs
         WHERE status = 'pending' AND attempts < max_attempts
           AND (next_attempt_at IS NULL OR next_attempt_at <= NOW())${orgFilter}
         ORDER BY created_at ASC
         FOR UPDATE SKIP LOCKED
         LIMIT 1)
       RETURNING *`,
    params
  );
  return rows[0] || null;
}

async function recoverStaleJobs(poolArg) {
  const pool = poolArg || db.pool;
  const { rowCount } = await pool.query(
    `UPDATE agri_processing_jobs SET status = 'pending', started_at = NULL, updated_at = NOW()
      WHERE status = 'running'`
  );
  if (rowCount > 0) logger.info(`[AgriQueue] Recovered ${rowCount} stale running job(s) to pending`);
  return rowCount;
}

async function markSucceeded(pool, job, observationId) {
  await pool.query(
    `UPDATE agri_processing_jobs
        SET status = 'succeeded', result_observation_id = $2, error = NULL,
            finished_at = NOW(), updated_at = NOW()
      WHERE id = $1`,
    [job.id, observationId]
  );
}

async function markFailed(pool, job, err) {
  const next = afterFailure(job.attempts, job.max_attempts);
  await pool.query(
    `UPDATE agri_processing_jobs
        SET status = $2, error = $3, next_attempt_at = $4, finished_at = NOW(), updated_at = NOW()
      WHERE id = $1`,
    [job.id, next.status, String(err && err.message ? err.message : err).slice(0, 2000),
     next.nextAttemptAt ? next.nextAttemptAt.toISOString() : null]
  );
  return next;
}

/**
 * Execute one claimed job. deps.process / deps.onObservationPersisted are
 * injectable for tests. Throws on failure (caller records retry state).
 */
async function executeJob(pool, job, deps = {}) {
  const processFn = deps.process || processing.processFieldNDVI;
  const payload = typeof job.payload === 'string' ? JSON.parse(job.payload || '{}') : (job.payload || {});

  let startDate = payload.startDate;
  let endDate = payload.endDate;
  if (!startDate || !endDate) {
    const { rows } = await pool.query(
      'SELECT acquisition_date FROM agri_satellite_acquisitions WHERE id = $1', [job.acquisition_id]
    );
    if (rows.length === 0) throw new Error(`Acquisition not found: ${job.acquisition_id}`);
    ({ startDate, endDate } = deriveWindow(rows[0].acquisition_date));
  }

  const result = await processFn({
    fieldId: job.field_id, startDate, endDate, acquisitionId: job.acquisition_id, pool,
  });
  // TIFF stored but statistics missing => treat as failure so the job
  // retries (stored TIFF is reused; pern-ai gets another chance).
  if (result.statsError) throw result.statsError;
  if (!result.stats) throw new Error('Processing produced no NDVI statistics');

  await markSucceeded(pool, job, result.observationId);

  const onPersisted = deps.onObservationPersisted || (async (fieldId) => {
    const runner = require('./agri-assessment-runner');
    return runner.generateAssessment(fieldId, { pool });
  });
  try {
    const reassessment = await onPersisted(job.field_id);
    logger.info('[AgriQueue] Post-processing reassessment', {
      fieldId: job.field_id, jobId: job.id,
      deduplicated: reassessment && reassessment.deduplicated,
      version: reassessment && reassessment.version,
    });
  } catch (err) {
    // The observation is persisted and the job succeeded; a failed
    // reassessment is retried by the scheduler's periodic fingerprint
    // check, so it must not fail this job.
    logger.warn('[AgriQueue] Reassessment after successful job failed (will retry on schedule)', {
      fieldId: job.field_id, jobId: job.id, error: err.message,
    });
  }
  return result;
}

/**
 * Drain up to `limit` pending jobs. One worker loop; the scheduler calls
 * this every minute. Returns a small summary.
 */
async function processPendingJobs(poolArg, { limit = 5, deps, organizationId = null } = {}) {
  const pool = poolArg || db.pool;
  const summary = { processed: 0, succeeded: 0, failed: 0, retried: 0, exhausted: 0 };
  for (let i = 0; i < limit; i++) {
    const job = await claimNextJob(pool, { organizationId });
    if (!job) break;
    summary.processed++;
    try {
      await executeJob(pool, job, deps);
      summary.succeeded++;
    } catch (err) {
      const next = await markFailed(pool, job, err);
      if (next.status === 'failed') { summary.failed++; summary.exhausted++; }
      else summary.retried++;
      logger.error('[AgriQueue] Job failed', { jobId: job.id, fieldId: job.field_id, attempts: job.attempts, error: err.message });
    }
  }
  return summary;
}

async function listJobs(poolArg, { fieldId = null, limit = 50, organizationId = null } = {}) {
  const pool = poolArg || db.pool;
  const capped = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
  if (fieldId) {
    const { rows } = await pool.query('SELECT * FROM agri_processing_jobs WHERE field_id = $1 ORDER BY created_at DESC LIMIT $2', [fieldId, capped]);
    return rows;
  }
  if (organizationId) {
    // Jobs belong to the org that owns their field.
    const { rows } = await pool.query(
      `SELECT j.* FROM agri_processing_jobs j
         JOIN agri_fields f ON f.id = j.field_id
        WHERE COALESCE(f.owner_org, 'default') = $1
        ORDER BY j.created_at DESC LIMIT $2`,
      [organizationId, capped]
    );
    return rows;
  }
  const { rows } = await pool.query('SELECT * FROM agri_processing_jobs ORDER BY created_at DESC LIMIT $1', [capped]);
  return rows;
}

async function getQueueStats(poolArg, fieldId = null, organizationId = null) {
  const pool = poolArg || db.pool;
  let rows;
  if (fieldId) {
    ({ rows } = await pool.query('SELECT status, count(*)::int AS count FROM agri_processing_jobs WHERE field_id = $1 GROUP BY status', [fieldId]));
  } else if (organizationId) {
    ({ rows } = await pool.query(
      `SELECT j.status, count(*)::int AS count FROM agri_processing_jobs j
         JOIN agri_fields f ON f.id = j.field_id
        WHERE COALESCE(f.owner_org, 'default') = $1 GROUP BY j.status`,
      [organizationId]
    ));
  } else {
    ({ rows } = await pool.query('SELECT status, count(*)::int AS count FROM agri_processing_jobs GROUP BY status'));
  }
  const counts = { pending: 0, running: 0, succeeded: 0, failed: 0 };
  for (const r of rows) counts[r.status] = r.count;
  return counts;
}

module.exports = {
  JOB_TYPE,
  DEFAULT_MAX_ATTEMPTS,
  backoffMs,
  afterFailure,
  deriveWindow,
  enqueueJob,
  claimNextJob,
  recoverStaleJobs,
  executeJob,
  processPendingJobs,
  listJobs,
  getQueueStats,
};
