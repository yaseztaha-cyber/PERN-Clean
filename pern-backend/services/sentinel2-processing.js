/**
 * PERN Sentinel-2 NDVI processing service (shared).
 *
 * Single implementation used by:
 *  - POST /api/agriculture/satellite/sentinelhub/process (manual, synchronous)
 *  - the persistent processing queue (agri-processing-queue.js, automatic)
 *
 * Pipeline: Sentinel Hub Process API -> validated GeoTIFF on disk (atomic
 * write + SHA-256) -> pern-ai raster statistics -> persisted field NDVI
 * observation (agri_field_index_observations) WITH statistics and provenance.
 *
 * Idempotent: a validated TIFF already on disk is reused (no second
 * provider call); observation upsert keys on (field_id, acquisition_id,
 * index_type) and never overwrites stored statistics with nulls.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const logger = require('../utils/logger');
const db = require('../db');
const sh = require('./sentinelhub-client');

const PROCESSING_VERSION = 'sentinel2-ndvi/1.0';
const CALCULATION_METHOD = 'Sentinel Hub Process API, UTM 32636, 10m, SCL-masked, FLOAT32, nodata=-9999';

// Observation quality policy (processing success is NOT usability):
//   usable       valid-pixel coverage >= usable threshold  -> field-wide interpretation
//   partial      >= partial threshold                       -> limited interpretation only
//   insufficient below partial threshold                    -> historical context only;
//                                                              never becomes the latest usable observation
// Thresholds are configurable via env; defaults documented here.
function qualityThresholds() {
  const usable = Number(process.env.AGRI_NDVI_USABLE_MIN_PCT ?? 80);
  const partial = Number(process.env.AGRI_NDVI_PARTIAL_MIN_PCT ?? 50);
  return {
    usable: Number.isFinite(usable) ? usable : 80,
    partial: Number.isFinite(partial) ? partial : 50,
  };
}

function classifyQuality(validPixelPct) {
  if (validPixelPct === null || validPixelPct === undefined || !Number.isFinite(Number(validPixelPct))) return null;
  const { usable, partial } = qualityThresholds();
  const v = Number(validPixelPct);
  if (v >= usable) return 'usable';
  if (v >= partial) return 'partial';
  return 'insufficient';
}

function storageDir() {
  return process.env.AGRI_SATELLITE_STORAGE_DIR
    ? path.resolve(process.env.AGRI_SATELLITE_STORAGE_DIR)
    // PERN-Clean: raster products live in the managed storage tree outside
    // the backend source (pern-backend/../.. = project root).
    : path.resolve(__dirname, '..', '..', 'storage', 'satellite');
}

/**
 * Resolve a stored product TIFF strictly inside the managed storage root.
 * Returns null when the id could escape the root (path separators, parent
 * segments, drive/absolute prefixes). Callers must treat null as "missing"
 * and must never read a path outside storageDir().
 */
function resolveProductPath(productId, root) {
  const id = String(productId ?? '');
  if (!id || id.includes('..') || /[\/\\:]/.test(id)) return null;
  const resolvedRoot = path.resolve(root || storageDir());
  const filePath = path.resolve(resolvedRoot, id + '.tif');
  if (!filePath.startsWith(resolvedRoot + path.sep)) return null;
  return filePath;
}

function sanitizeProductId(raw) {
  const clean = String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-{2,}/g, '-');
  if (clean.length <= 90) return clean;
  const hash = crypto.createHash('sha256').update(clean).digest('hex').slice(0, 12);
  return `${clean.slice(0, 77)}-${hash}`;
}

// Deterministic product id for one (field, STAC acquisition) pair.
function productIdFor(fieldId, acquisitionId) {
  return sanitizeProductId(`s2-${fieldId}-${acquisitionId}`);
}

// Historical composite id used by the manual endpoint since its introduction.
function compositeProductId(fieldId, startDate, endDate) {
  return sanitizeProductId(`sh-${fieldId}-${startDate}-${endDate}`);
}

function isValidTiffHeader(buf) {
  if (!buf || buf.length < 100) return false;
  return (buf[0] === 0x49 && buf[1] === 0x49) || (buf[0] === 0x4d && buf[1] === 0x4d);
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * Map a pern-ai raster-to-png stats_only response to observation columns.
 * Pure function. Returns null when there are no usable statistics.
 */
function mapRasterStats(ai) {
  const st = ai && ai.stats;
  if (!st || typeof st.mean !== 'number') return null;
  const total = typeof st.total_pixels === 'number' && st.total_pixels > 0 ? st.total_pixels : null;
  const valid = typeof st.valid_pixels === 'number' ? st.valid_pixels : null;
  return {
    mean: st.mean,
    median: typeof st.median === 'number' ? st.median : null,
    min: typeof st.min === 'number' ? st.min : null,
    max: typeof st.max === 'number' ? st.max : null,
    std: typeof st.std === 'number' ? st.std : null,
    validPixelPct: total && valid !== null ? (valid / total) * 100 : null,
    cloudPixelPct: null,
    validPixels: valid,
    totalPixels: total,
    width: ai.width || null,
    height: ai.height || null,
    crs: ai.crs || null,
    bounds: ai.bounds || null,
    nodata: ai.nodata !== undefined ? ai.nodata : null,
  };
}

async function fetchRasterStats(filePath, { pernAiUrl, timeoutMs = 30000 } = {}) {
  const base = pernAiUrl || process.env.PERN_AI_URL || 'http://localhost:8000';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(`${base}/v1/agriculture/raster-to-png`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tiff_path: filePath, stats_only: true }),
      signal: ctrl.signal,
    });
    if (!resp.ok) throw new Error(`pern-ai raster stats returned ${resp.status}`);
    const data = await resp.json();
    if (data && data.error) throw new Error(`pern-ai raster stats: ${data.error}`);
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Persist statistics onto an existing observation row (used by the
 * assessment runner to backfill legacy rows whose stats were never stored).
 */
async function persistObservationStats(pool, observationId, stats) {
  if (!stats) return false;
  await pool.query(
    `UPDATE agri_field_index_observations
        SET mean_value = COALESCE($2, mean_value), median_value = COALESCE($3, median_value),
            min_value = COALESCE($4, min_value), max_value = COALESCE($5, max_value),
            std_value = COALESCE($6, std_value), valid_pixel_pct = COALESCE($7, valid_pixel_pct),
            quality_status = COALESCE($9, quality_status),
            metadata = COALESCE(metadata, '{}'::jsonb) || $8::jsonb
      WHERE id = $1`,
    [observationId, stats.mean, stats.median, stats.min, stats.max, stats.std, stats.validPixelPct,
     JSON.stringify({
       statsSource: 'pern-ai raster-to-png stats_only',
       validPixels: stats.validPixels, totalPixels: stats.totalPixels,
       width: stats.width, height: stats.height, crs: stats.crs,
       qualityStatus: classifyQuality(stats.validPixelPct),
       statsComputedAt: new Date().toISOString(),
     }), classifyQuality(stats.validPixelPct)]
  );
  return true;
}

async function ensureAcquisition(pool, { acquisitionId, productId, observedAt, composite }) {
  const { rows } = await pool.query(
    'SELECT id, acquisition_date FROM agri_satellite_acquisitions WHERE id = $1', [acquisitionId || productId]
  );
  if (rows.length > 0) return { id: rows[0].id, acquisitionDate: rows[0].acquisition_date, existed: true };

  const inserted = await pool.query(
    `INSERT INTO agri_satellite_acquisitions (id, provider, mission, collection, product_id, processing_level, acquisition_date, cloud_cover_pct, spatial_resolution_m, crs, processing_version, source_url, quality_flags, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     ON CONFLICT (provider, product_id) DO NOTHING
     RETURNING id, acquisition_date`,
    [productId, 'sentinel-hub', 'sentinel-2', 'sentinel-2-l2a', productId, 'L2A',
     observedAt, null, 10, 'EPSG:32636', PROCESSING_VERSION, null,
     JSON.stringify([]),
     JSON.stringify(composite ? { composite: true, mosaicking: 'mostRecent' } : { source: 'sentinel2-processing', processingVersion: PROCESSING_VERSION })]
  );
  if (inserted.rows.length > 0) {
    return { id: inserted.rows[0].id, acquisitionDate: inserted.rows[0].acquisition_date, existed: false };
  }
  // (provider, product_id) already existed under a different id: return the
  // real row id so the observation's acquisition_id foreign key is valid.
  const existing = await pool.query(
    'SELECT id, acquisition_date FROM agri_satellite_acquisitions WHERE id = $1 OR product_id = $1 ORDER BY (id = $1) DESC LIMIT 1',
    [productId]
  );
  if (existing.rows.length > 0) {
    return { id: existing.rows[0].id, acquisitionDate: existing.rows[0].acquisition_date, existed: true };
  }
  return { id: productId, acquisitionDate: observedAt, existed: false };
}

/**
 * Process one field NDVI product end to end.
 *
 * @param {object} args
 * @param {string} args.fieldId
 * @param {string} args.startDate ISO date (YYYY-MM-DD)
 * @param {string} args.endDate   ISO date (YYYY-MM-DD)
 * @param {string} [args.acquisitionId] STAC acquisition this product belongs to
 * @param {object} [args.pool] injectable pool (tests)
 * @param {boolean} [args.fetchStats=true] compute+persist pern-ai statistics
 * @returns {Promise<object>} { productId, filePath, contentType, bytes, sha256, stats, statsError, reusedFile, observationId }
 *   statsError is set (not thrown) when pern-ai is unavailable: the TIFF and
 *   observation row still persist; queue callers treat statsError as failure
 *   and retry (the stored TIFF is reused on retry).
 */
async function processFieldNDVI({ fieldId, startDate, endDate, acquisitionId = null, pool: poolArg, fetchStats = true, pernAiUrl } = {}) {
  if (!fieldId || !startDate || !endDate) throw new Error('fieldId, startDate, endDate required');
  const pool = poolArg || db.pool;

  const fieldResult = await pool.query('SELECT boundary_geojson, name FROM agri_fields WHERE id = $1', [fieldId]);
  if (fieldResult.rows.length === 0) throw new Error(`Field not found: ${fieldId}`);
  const boundary = fieldResult.rows[0].boundary_geojson;

  const productId = acquisitionId ? productIdFor(fieldId, acquisitionId) : compositeProductId(fieldId, startDate, endDate);
  const dir = storageDir();
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, productId + '.tif');

  let contentType = 'image/tiff';
  let reusedFile = false;
  if (fs.existsSync(filePath)) {
    const head = Buffer.alloc(Math.min(100, fs.statSync(filePath).size));
    const fd = fs.openSync(filePath, 'r');
    try { fs.readSync(fd, head, 0, head.length, 0); } finally { fs.closeSync(fd); }
    if (head.length >= 100 && isValidTiffHeader(head)) reusedFile = true;
  }

  if (!reusedFile) {
    const result = await sh.processNDVI(boundary, startDate, endDate, 0, 0);
    contentType = result.contentType || contentType;
    if (!isValidTiffHeader(result.data)) throw new Error('Sentinel Hub returned an invalid TIFF (bad magic bytes)');
    const tmpPath = path.join(dir, `${productId}.${process.pid}.${Date.now()}.tmp`);
    fs.writeFileSync(tmpPath, result.data);
    fs.renameSync(tmpPath, filePath);
  }

  const buf = fs.readFileSync(filePath);
  const fileHash = sha256(buf);

  const acq = await ensureAcquisition(pool, {
    acquisitionId,
    productId,
    observedAt: new Date(`${startDate}T00:00:00Z`),
    composite: !acquisitionId,
  });

  let stats = null;
  let statsError = null;
  if (fetchStats) {
    try {
      const ai = await fetchRasterStats(filePath, { pernAiUrl });
      stats = mapRasterStats(ai);
      if (!stats) statsError = new Error('pern-ai returned no usable raster statistics');
    } catch (err) {
      statsError = err;
      logger.warn('[Sentinel2Processing] raster stats unavailable', { fieldId, productId, error: err.message });
    }
  }

  const observedAt = acq.acquisitionDate ? new Date(acq.acquisitionDate) : new Date(`${startDate}T00:00:00Z`);
  const qualityStatus = stats ? classifyQuality(stats.validPixelPct) : null;
  const metadata = {
    provider: 'sentinel-hub',
    contentType,
    bytes: buf.length,
    sha256: fileHash,
    storagePath: filePath,
    fileName: `${productId}.tif`,
    timeRange: { start: startDate, end: endDate },
    mosaicking: 'mostRecent',
    evalscript: 'PROCESS_EVALSCRIPT',
    crs: 'EPSG:32636',
    resolution: '10m',
    processingVersion: PROCESSING_VERSION,
    sourceAcquisitionId: acq.id,
    statsStatus: stats ? 'computed' : (statsError ? 'unavailable' : 'skipped'),
    qualityStatus,
    qualityThresholds: qualityThresholds(),
    ...(stats ? {
      validPixels: stats.validPixels, totalPixels: stats.totalPixels,
      width: stats.width, height: stats.height, crs: stats.crs, bounds: stats.bounds,
    } : {}),
  };

  await pool.query(
    `INSERT INTO agri_field_index_observations (id, field_id, acquisition_id, index_type, mean_value, median_value, min_value, max_value, std_value, valid_pixel_pct, cloud_pixel_pct, calculation_method, quality_status, spatial_resolution_m, observed_at, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
     ON CONFLICT (field_id, acquisition_id, index_type) DO UPDATE SET
       mean_value = COALESCE(EXCLUDED.mean_value, agri_field_index_observations.mean_value),
       median_value = COALESCE(EXCLUDED.median_value, agri_field_index_observations.median_value),
       min_value = COALESCE(EXCLUDED.min_value, agri_field_index_observations.min_value),
       max_value = COALESCE(EXCLUDED.max_value, agri_field_index_observations.max_value),
       std_value = COALESCE(EXCLUDED.std_value, agri_field_index_observations.std_value),
       valid_pixel_pct = COALESCE(EXCLUDED.valid_pixel_pct, agri_field_index_observations.valid_pixel_pct),
       quality_status = COALESCE(EXCLUDED.quality_status, agri_field_index_observations.quality_status),
       calculation_method = EXCLUDED.calculation_method,
       metadata = EXCLUDED.metadata`,
    [productId, fieldId, acq.id, 'NDVI',
     stats ? stats.mean : null, stats ? stats.median : null, stats ? stats.min : null,
     stats ? stats.max : null, stats ? stats.std : null,
     stats ? stats.validPixelPct : null, null, CALCULATION_METHOD, qualityStatus,
     10, observedAt, JSON.stringify(metadata)]
  );

  return {
    productId, filePath, contentType, bytes: buf.length, sha256: fileHash,
    stats, statsError, reusedFile, observationId: productId, acquisitionId: acq.id,
    qualityStatus,
  };
}

module.exports = {
  PROCESSING_VERSION,
  CALCULATION_METHOD,
  qualityThresholds,
  classifyQuality,
  storageDir,
  resolveProductPath,
  sanitizeProductId,
  productIdFor,
  compositeProductId,
  isValidTiffHeader,
  mapRasterStats,
  fetchRasterStats,
  persistObservationStats,
  ensureAcquisition,
  processFieldNDVI,
};
