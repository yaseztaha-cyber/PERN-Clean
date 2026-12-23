/**
 * PERN Agriculture Orchestrator
 * Lightweight job layer that refreshes source-health snapshots and
 * assessment caches for all registered fields. Reuses existing services.
 * Designed to be called by the global-ingestion scheduler.
 */

const logger = require('../utils/logger');
const db = require('../db');
const sourceHealthCache = require('./source-health-cache');

const jobState = {
  lastRun: null,
  lastSuccess: null,
  lastError: null,
  running: false,
  runCount: 0,
};

async function refreshSourceHealthForAllFields() {
  if (jobState.running) {
    logger.info('[AgriOrch] Skipping — previous run still in progress');
    return { skipped: true };
  }
  jobState.running = true;
  jobState.lastRun = new Date().toISOString();
  jobState.runCount++;
  const started = Date.now();

  let fields = [];
  try {
    const { rows } = await db.pool.query('SELECT id FROM agri_fields');
    fields = rows.map(r => r.id);
  } catch (err) {
    jobState.lastError = err.message;
    jobState.running = false;
    logger.error('[AgriOrch] Failed to load fields', { error: err.message });
    return { error: err.message };
  }

  const results = [];
  for (const fieldId of fields) {
    try {
      // Invalidate cache so next read fetches fresh
      sourceHealthCache.invalidate(fieldId);
      results.push({ fieldId, status: 'refreshed' });
    } catch (err) {
      results.push({ fieldId, status: 'error', error: err.message });
    }
  }

  const duration = Date.now() - started;
  jobState.lastSuccess = new Date().toISOString();
  jobState.lastError = null;
  jobState.running = false;
  logger.info(`[AgriOrch] Source-health refresh complete: ${fields.length} fields in ${duration}ms`);
  return { fields: fields.length, duration, results };
}

function getStatus() {
  return {
    running: jobState.running,
    lastRun: jobState.lastRun,
    lastSuccess: jobState.lastSuccess,
    lastError: jobState.lastError,
    runCount: jobState.runCount,
  };
}

module.exports = { refreshSourceHealthForAllFields, getStatus };