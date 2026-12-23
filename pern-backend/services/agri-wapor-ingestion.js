/**
 * PERN FAO WaPOR scheduled ingestion service.
 *
 * Replaces the former placeholder scheduler job. For every registered
 * field and every configured WaPOR dekadal product (AETI/RSM/NPP):
 *   1. Discover the latest actually-published period via the existing
 *      WaPOR route logic (GET /api/wapor/mapsets/:code/periods).
 *   2. Skip (idempotently) if that field+product+period was already
 *      ingested (unique key in agri_wapor_observations).
 *   3. Retrieve real field zonal statistics via the existing route
 *      (POST /api/wapor/fields/:id/stats, cached + single-flight).
 *   4. Persist the observation with units, period and coverage metadata.
 *      Failed/no-intersection periods are NOT persisted and never delete
 *      earlier valid data; the next scheduled run retries them.
 *   5. After a field receives new persisted WaPOR evidence, trigger a
 *      field-scoped fingerprinted reassessment (once per field per run).
 *
 * Products are never combined into a common score; assessment use
 * remains per-product and temporally checked by the assessment engine.
 */

const logger = require('../utils/logger');
const db = require('../db');
const waporClient = require('./wapor-client');

const PRODUCTS = Object.keys(waporClient.MAPSET_PRODUCTS); // ['L2-AETI-D','L2-RSM-D','L2-NPP-D']

function baseUrl() {
  if (process.env.PERN_BASE_URL) return process.env.PERN_BASE_URL.replace(/\/+$/, '');
  if (process.env.PORT) return `http://localhost:${process.env.PORT}`;
  // Never guess a port: a wrong guess could reach a different deployment.
  return null;
}

async function defaultFetchJson(url, opts = {}, timeoutMs = 60000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return await res.json();
  } finally { clearTimeout(timer); }
}

// Latest published period = max startDate (provider ordering is not assumed).
function latestPeriod(periods) {
  if (!Array.isArray(periods) || periods.length === 0) return null;
  return periods.slice().sort((a, b) => String(b.startDate || '').localeCompare(String(a.startDate || '')))[0];
}

function observationIdFor(fieldId, mapsetCode, periodCode) {
  const clean = String(periodCode || '').replace(/[^a-zA-Z0-9_-]/g, '-');
  return `wapor-${fieldId}-${mapsetCode}-${clean}`.slice(0, 160);
}

/**
 * Ingest one field+product latest period. deps.fetchJson injectable for tests.
 * Returns { status: 'ingested'|'exists'|'no-period'|'no-intersection'|'unavailable', ... }
 */
async function ingestFieldProduct(pool, fieldId, mapsetCode, deps = {}) {
  const fetchJson = deps.fetchJson || defaultFetchJson;
  const base = deps.base || baseUrl();
  const product = waporClient.MAPSET_PRODUCTS[mapsetCode];
  if (!product) return { status: 'unsupported', mapsetCode };
  if (!base) return { status: 'unavailable', mapsetCode, error: 'internal API base not configured (set PERN_BASE_URL or PORT)' };

  let periods;
  try {
    const per = await fetchJson(`${base}/api/wapor/mapsets/${encodeURIComponent(mapsetCode)}/periods`, {}, 30000);
    periods = per.periods || [];
  } catch (err) {
    logger.warn('[WaPORIngest] period discovery failed', { fieldId, mapsetCode, error: err.message });
    return { status: 'unavailable', mapsetCode, error: err.message };
  }
  // Newest-first candidates (max 3): the WaPOR catalog can list a dekad
  // before its raster is actually published to storage; if retrieval of
  // the newest period fails, fall back to the next-newest published one.
  // Already-ingested periods short-circuit via the unique key check.
  const candidates = periods
    .filter(p => p && p.code)
    .slice()
    .sort((a, b) => String(b.startDate || '').localeCompare(String(a.startDate || '')))
    .slice(0, 3);
  if (candidates.length === 0) return { status: 'no-period', mapsetCode };

  let latest = null;
  let statsResp = null;
  let lastError = null;
  for (const candidate of candidates) {
    const existing = await pool.query(
      'SELECT id FROM agri_wapor_observations WHERE field_id = $1 AND mapset_code = $2 AND period_code = $3',
      [fieldId, mapsetCode, candidate.code]
    );
    if (existing.rows.length > 0) return { status: 'exists', mapsetCode, periodCode: candidate.code, id: existing.rows[0].id };
    try {
      const resp = await fetchJson(`${base}/api/wapor/fields/${encodeURIComponent(fieldId)}/stats`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mapsetCode, rasterCode: candidate.code }),
      }, 90000);
      if (resp && resp.statistics && typeof resp.statistics.mean === 'number') {
        latest = candidate; statsResp = resp; break;
      }
      lastError = new Error(`no usable statistics for ${candidate.code}`);
      logger.warn('[WaPORIngest] period yielded no statistics, trying older', { fieldId, mapsetCode, periodCode: candidate.code });
    } catch (err) {
      lastError = err;
      logger.warn('[WaPORIngest] stats retrieval failed, trying older period', { fieldId, mapsetCode, periodCode: candidate.code, error: err.message });
    }
  }
  if (!latest) return { status: 'unavailable', mapsetCode, periodCode: candidates[0].code, error: lastError ? lastError.message : 'no period succeeded' };

  const st = statsResp.statistics;

  const id = observationIdFor(fieldId, mapsetCode, latest.code);
  const { rows } = await pool.query(
    `INSERT INTO agri_wapor_observations (id, field_id, mapset_code, product_variable, period_code, period_start, period_end,
        mean_value, median_value, min_value, max_value, std_value, valid_pixel_pct, valid_pixels, total_pixels,
        measure_unit, resolution_m, metadata)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
     ON CONFLICT (field_id, mapset_code, period_code) DO NOTHING
     RETURNING id`,
    [id, fieldId, mapsetCode, product.variable, latest.code,
     latest.startDate || statsResp.period?.startDate || null, latest.endDate || statsResp.period?.endDate || null,
     st.mean, st.median ?? null, st.min ?? null, st.max ?? null, st.std ?? null,
     statsResp.coverage?.coveragePct ?? null, statsResp.coverage?.validPixels ?? null, statsResp.coverage?.totalPixels ?? null,
     statsResp.measureUnit || product.unit, statsResp.resolution ?? null,
     JSON.stringify({ rasterCode: latest.code, caption: latest.caption || null, cached: Boolean(statsResp.cached), warnings: statsResp.warnings || [] })]
  );
  if (rows.length === 0) return { status: 'exists', mapsetCode, periodCode: latest.code, id };
  logger.info('[WaPORIngest] ingested observation', { fieldId, mapsetCode, periodCode: latest.code, mean: st.mean });
  return { status: 'ingested', mapsetCode, periodCode: latest.code, id, mean: st.mean };
}

/**
 * Scheduled run: all fields × all products, sequential (bounded), with
 * per-field reassessment triggered once when new evidence was persisted.
 */
async function runWaporIngestion(poolArg, deps = {}) {
  const pool = poolArg || db.pool;
  const { rows: fields } = await pool.query('SELECT id FROM agri_fields');
  const summary = { fields: fields.length, ingested: 0, exists: 0, noPeriod: 0, noIntersection: 0, unavailable: 0, reassessed: [] };
  const triggerAssessment = deps.onFieldIngested || (async (fieldId) => {
    const runner = require('./agri-assessment-runner');
    return runner.generateAssessment(fieldId, { pool });
  });

  for (const { id: fieldId } of fields) {
    let fieldIngested = false;
    for (const mapsetCode of PRODUCTS) {
      try {
        const r = await ingestFieldProduct(pool, fieldId, mapsetCode, deps);
        if (r.status === 'ingested') { summary.ingested++; fieldIngested = true; }
        else if (r.status === 'exists') summary.exists++;
        else if (r.status === 'no-period') summary.noPeriod++;
        else if (r.status === 'no-intersection') summary.noIntersection++;
        else summary.unavailable++;
      } catch (err) {
        summary.unavailable++;
        logger.warn('[WaPORIngest] field/product failed (isolated)', { fieldId, mapsetCode, error: err.message });
      }
    }
    if (fieldIngested) {
      try {
        await triggerAssessment(fieldId);
        summary.reassessed.push(fieldId);
      } catch (err) {
        logger.warn('[WaPORIngest] reassessment failed (next refresh will retry)', { fieldId, error: err.message });
      }
    }
  }
  logger.info('[WaPORIngest] run complete', summary);
  return summary;
}

module.exports = { PRODUCTS, latestPeriod, observationIdFor, ingestFieldProduct, runWaporIngestion };
