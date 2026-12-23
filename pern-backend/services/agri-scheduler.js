/**
 * PERN Agriculture Scheduler
 *
 * Lightweight in-process scheduler for automatic agricultural data ingestion.
 * Uses node-cron (already available). No external infrastructure.
 *
 * Jobs:
 *   - sentinel-discovery: discover new Sentinel-2 acquisitions for all fields (every 6h);
 *     every discovered scene is enqueued for automatic NDVI processing
 *   - processing-queue: drain the persistent Sentinel-2 processing queue (every 1min)
 *   - source-health-refresh: refresh source health for all fields (every 30min)
 *   - assessment-refresh: fingerprinted assessment generation for all fields (every 2h)
 *   - queue-recovery (startup only): return crashed 'running' jobs to pending
 *     and drain the queue. No evidence collection at startup; assessments are
 *     generated only after successful processing (per-field trigger) or on
 *     the periodic refresh.
 *
 * Idempotent: uses stable job keys to prevent duplicate runs.
 * Failure-isolated: one job failure does not stop others.
 */

const cron = require('node-cron');
const logger = require('../utils/logger');

const jobs = new Map();
let scheduled = false;
let tasks = [];

function jobState(key) {
  if (!jobs.has(key)) jobs.set(key, { running: false, lastRun: null, lastError: null, count: 0 });
  return jobs.get(key);
}

function runJob(key, fn) {
  const state = jobState(key);
  if (state.running) {
    logger.info(`[Scheduler] ${key} already running, skipping`);
    return;
  }
  state.running = true;
  const start = Date.now();
  (async () => {
    try {
      await fn();
      state.lastRun = new Date().toISOString();
      state.lastError = null;
      state.count++;
      logger.info(`[Scheduler] ${key} completed in ${Date.now() - start}ms`);
    } catch (e) {
      state.lastError = e.message;
      state.lastRun = new Date().toISOString();
      logger.error(`[Scheduler] ${key} failed: ${e.message}`);
    } finally {
      state.running = false;
    }
  })();
}

/**
 * ACTUAL scheduled STAC discovery (used by both the 6h cron job and the
 * controlled POST /scheduler/run-discovery invocation — one code path).
 * For each registered field: query Copernicus STAC for the latest
 * low-cloud Sentinel-2 L2A scenes intersecting the field boundary,
 * persist each acquisition (idempotent), and enqueue an automatic NDVI
 * processing job for that (field, scene). Returns a summary; failures are
 * isolated per field/scene.
 */
async function runSentinelDiscovery(pool, deps = {}) {
  const fetchImpl = deps.fetchImpl || fetch;
  const stacUrl = deps.stacUrl || 'https://stac.dataspace.copernicus.eu/v1/search';
  const queue = require('./agri-processing-queue');
  const summary = { discoveredAt: new Date().toISOString(), fields: 0, scenes: 0, enqueued: 0, results: [] };

  const { rows: fields } = await pool.query('SELECT id, boundary_geojson FROM agri_fields');
  summary.fields = fields.length;
  for (const field of fields) {
    if (!field.boundary_geojson) continue;
    const result = { fieldId: field.id, scenes: 0, enqueued: 0, acquisitions: [] };
    try {
      const res = await fetchImpl(stacUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          collections: ['sentinel-2-l2a'],
          intersects: field.boundary_geojson,
          limit: 5,
          sortby: [{ field: 'datetime', direction: 'desc' }],
          query: { 'eo:cloud_cover': { lt: 20 } },
        }),
      });
      if (!res.ok) { result.error = `STAC HTTP ${res.status}`; summary.results.push(result); continue; }
      const data = await res.json();
      const features = data.features || [];
      result.scenes = features.length;
      summary.scenes += features.length;
      for (const f of features) {
        const acqRecord = { id: f.id, acquisitionDate: f.properties?.datetime || null, cloudCoverPct: f.properties?.['eo:cloud_cover'] ?? null, jobCreated: false };
        try {
          await pool.query(
            `INSERT INTO agri_satellite_acquisitions (id, provider, mission, collection, product_id, processing_level, acquisition_date, cloud_cover_pct, spatial_resolution_m, crs, processing_version, source_url, quality_flags, metadata)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
             ON CONFLICT (provider, product_id) DO NOTHING`,
            [f.id, 'copernicus', f.properties?.platform || 'sentinel-2', 'sentinel-2-l2a', f.id, 'L2A',
             f.properties?.datetime, f.properties?.['eo:cloud_cover'] ?? null, 10, 'EPSG:32636',
             f.properties?.processing_baseline || '05.00', f.assets?.thumbnail?.href || null,
             JSON.stringify([]), JSON.stringify({ bbox: f.bbox, assets: Object.keys(f.assets || {}) })]
          );
        } catch { /* ignore storage errors */ }
        // Enqueue automatic NDVI processing for this (field, scene).
        // Idempotent: the queue's unique key prevents duplicates across
        // discovery runs and across fields sharing a scene.
        try {
          const { created } = await queue.enqueueJob(pool, {
            fieldId: field.id,
            acquisitionId: f.id,
            payload: { source: 'stac-discovery', startDate: String(f.properties?.datetime || '').slice(0, 10) || undefined, endDate: String(f.properties?.datetime || '').slice(0, 10) || undefined },
          });
          acqRecord.jobCreated = Boolean(created);
          if (created) { result.enqueued++; summary.enqueued++; }
        } catch (e) {
          acqRecord.error = e.message;
          logger.warn(`[Scheduler] Failed to enqueue processing for ${f.id}: ${e.message}`);
        }
        result.acquisitions.push(acqRecord);
      }
      logger.info(`[Scheduler] Sentinel discovery for field ${field.id}: ${features.length} scenes, ${result.enqueued} new processing jobs queued`);
    } catch (e) {
      result.error = e.message;
      logger.warn(`[Scheduler] Sentinel discovery failed for field ${field.id}: ${e.message}`);
    }
    summary.results.push(result);
  }
  return summary;
}

function startScheduler(db, pool) {
  if (scheduled) return;
  scheduled = true;

  const sentinelTask = cron.schedule('0 */6 * * *', () => {
    runJob('sentinel-discovery', async () => {
      const summary = await runSentinelDiscovery(pool);
      logger.info(`[Scheduler] Sentinel discovery complete: ${summary.fields} fields, ${summary.scenes} scenes, ${summary.enqueued} new jobs`);
    });
  }, { scheduled: true });
  tasks.push(sentinelTask);

  const healthTask = cron.schedule('*/30 * * * *', () => {
    runJob('source-health-refresh', async () => {
      const { rows: fields } = await pool.query('SELECT id FROM agri_fields');
      for (const field of fields) {
        try {
          const cache = require('./source-health-cache');
          cache.invalidate(field.id);
        } catch { /* cache module may not exist */ }
      }
      logger.info(`[Scheduler] Source health invalidated for ${fields.length} fields`);
    });
  }, { scheduled: true });
  tasks.push(healthTask);

  // WaPOR ingestion job (every 12 hours): real period discovery +
  // field statistics + persistence via agri-wapor-ingestion.js
  const waporTask = cron.schedule('0 */12 * * *', () => {
    runJob('wapor-ingestion', async () => {
      const ingestion = require('./agri-wapor-ingestion');
      const summary = await ingestion.runWaporIngestion(pool);
      logger.info(`[Scheduler] WaPOR ingestion complete: ${summary.ingested} ingested, ${summary.exists} existing, ${summary.unavailable} unavailable/no-intersection=${summary.noIntersection} (${summary.fields} fields)`);
    });
  }, { scheduled: true });
  tasks.push(waporTask);

  // Assessment refresh job (every 2 hours): generate+publish an assessment
  // only when the evidence fingerprint changed (weather hour, new NDVI
  // observation, WaPOR period, ...). Identical evidence publishes nothing.
  const assessmentTask = cron.schedule('0 */2 * * *', () => {
    runJob('assessment-refresh', async () => {
      const runner = require('./agri-assessment-runner');
      const results = await runner.generateForAllFields(pool);
      const published = results.filter(r => !r.deduplicated && !r.error).length;
      const deduped = results.filter(r => r.deduplicated).length;
      const failed = results.filter(r => r.error).length;
      logger.info(`[Scheduler] Assessment refresh complete: ${published} published, ${deduped} unchanged, ${failed} failed (${results.length} fields)`);
    });
  }, { scheduled: true });
  tasks.push(assessmentTask);

  // Processing queue worker (every minute): Sentinel Hub retrieval ->
  // pern-ai NDVI statistics -> persisted observation -> reassessment.
  const queueTask = cron.schedule('* * * * *', () => {
    runJob('processing-queue', async () => {
      const queue = require('./agri-processing-queue');
      const summary = await queue.processPendingJobs(pool, { limit: 3 });
      if (summary.processed > 0) {
        logger.info(`[Scheduler] Processing queue: ${summary.succeeded} succeeded, ${summary.retried} scheduled for retry, ${summary.exhausted} exhausted`);
      }
    });
  }, { scheduled: true });
  tasks.push(queueTask);

  // Startup recovery (lean): jobs left 'running' by a previous process
  // return to pending and the persisted queue drains. No weather/soil/WaPOR
  // evidence collection for every field at boot — assessments are generated
  // per-field only after successful processing (queue trigger), new WaPOR
  // evidence (ingestion trigger), the periodic refresh, or explicit POST.
  runJob('queue-recovery', async () => {
    const queue = require('./agri-processing-queue');
    await queue.recoverStaleJobs(pool);
    const drained = await queue.processPendingJobs(pool, { limit: 10 });
    logger.info(`[Scheduler] Startup recovery complete: drained ${drained.succeeded}/${drained.processed} jobs (${drained.retried} retry scheduled, ${drained.exhausted} exhausted)`);
  });

  logger.info('[Scheduler] Agriculture scheduler started (Sentinel discovery every 6h, processing queue every 1min, source-health every 30min, WaPOR discovery every 12h, assessment refresh every 2h)');
}

function stopScheduler() {
  tasks.forEach((t) => t.stop());
  tasks = [];
  scheduled = false;
  logger.info('[Scheduler] Agriculture scheduler stopped');
}

function getJobStates() {
  const out = {};
  for (const [k, v] of jobs) out[k] = { ...v };
  return out;
}

function calculateBbox(geojson) {
  const coords = geojson?.coordinates?.[0] || [];
  if (!coords.length) return null;
  const lons = coords.map((c) => c[0]);
  const lats = coords.map((c) => c[1]);
  return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
}

module.exports = { startScheduler, stopScheduler, getJobStates, runJob, runSentinelDiscovery };
