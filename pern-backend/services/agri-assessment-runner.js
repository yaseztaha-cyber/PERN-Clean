/**
 * PERN field assessment generation runner (background only).
 *
 * This is the ONLY code path that generates and publishes assessments.
 * HTTP GET endpoints never call it; they serve the latest published
 * version from agri_assessment_versions.
 *
 * Generation is evidence-triggered and deduplicated:
 *   collect evidence -> deterministic fingerprint -> if the latest
 *   published version already carries that fingerprint, publish nothing;
 *   otherwise run the authoritative engine (agri-assessment.js), persist
 *   the full payload, and publish exactly one new version.
 *
 * Triggers: scheduler periodic refresh, processing-queue success, WaPOR
 * ingestion, and the explicit POST .../assessment/generate endpoint.
 * Startup recovery does NOT generate assessments (no evidence collection
 * for every field at boot); it only recovers/drains persisted jobs.
 */

const fs = require('fs');
const logger = require('../utils/logger');
const db = require('../db');
const { assessField } = require('./agri-assessment');
const av = require('./assessment-version');
const sentinel2 = require('./sentinel2-processing');

// Single-flight per field: concurrent triggers share one generation.
const inFlight = new Map();

function fieldCenter(field) {
  try {
    const coords = field.boundary_geojson?.coordinates?.[0];
    if (Array.isArray(coords) && coords.length > 0) {
      const lat = coords.reduce((s, c) => s + c[1], 0) / coords.length;
      const lng = coords.reduce((s, c) => s + c[0], 0) / coords.length;
      return [lat, lng];
    }
  } catch { /* ignore */ }
  try {
    const m = typeof field.metadata === 'string' ? JSON.parse(field.metadata) : field.metadata;
    if (m && typeof m.center_lat === 'number' && typeof m.center_lng === 'number') return [m.center_lat, m.center_lng];
  } catch { /* ignore */ }
  return null;
}

async function fj(url, opts = {}, ms = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { ...opts, signal: ctrl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(timer); }
}

function observationStats(row) {
  if (row.mean_value === null || row.mean_value === undefined) return null;
  const meta = typeof row.metadata === 'string' ? safeJson(row.metadata) : (row.metadata || {});
  return {
    stats: {
      mean: Number(row.mean_value),
      median: row.median_value !== null && row.median_value !== undefined ? Number(row.median_value) : null,
      min: row.min_value !== null && row.min_value !== undefined ? Number(row.min_value) : null,
      max: row.max_value !== null && row.max_value !== undefined ? Number(row.max_value) : null,
      std: row.std_value !== null && row.std_value !== undefined ? Number(row.std_value) : null,
      valid_pixels: meta.validPixels || null,
      total_pixels: meta.totalPixels || null,
    },
    width: meta.width || null,
    height: meta.height || null,
    crs: meta.crs || null,
  };
}

function safeJson(s) { try { return JSON.parse(s); } catch { return {}; } }

// DATE columns come back as local-midnight Dates; format from local
// components so the calendar date is not shifted by timezone conversion.
function fmtDateLocal(d) {
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return String(d).slice(0, 10);
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${dt.getFullYear()}-${mm}-${dd}`;
}

/**
 * Load the latest farmer-registered crop season for a field.
 * Ordering is by planting date when known, else by row creation time.
 * Returns null when no season exists (or the seasons table is unavailable).
 */
async function loadLatestSeason(pool, fieldId) {
  try {
    const s = await pool.query(
      `SELECT id, crop_type, planting_date, growth_stage, expected_harvest_date
         FROM agri_crop_seasons WHERE field_id = $1
         ORDER BY COALESCE(planting_date, created_at) DESC LIMIT 1`, [fieldId]);
    return s.rows[0] || null;
  } catch { /* seasons table optional */ return null; }
}

/**
 * Collect all assessment evidence for a field. Behavior-equivalent to the
 * former inline GET handler, with one improvement: NDVI statistics are
 * read from persisted observation rows first; pern-ai is only called for
 * legacy rows missing statistics, and the result is persisted back.
 */
async function collectEvidence(fieldId, pool) {
  const { rows } = await pool.query('SELECT * FROM agri_fields WHERE id = $1', [fieldId]);
  if (rows.length === 0) return null;
  let field = rows[0];
  // Merge the latest farmer-registered crop season (planting date / growth
  // stage / crop) where the field row itself does not carry it. A missing
  // planting date stays missing — never invented.
  const season = await loadLatestSeason(pool, fieldId);
  if (season) {
    field = {
      ...field,
      crop_type: field.crop_type || season.crop_type || null,
      planting_date: field.planting_date || season.planting_date || null,
      growth_stage: season.growth_stage || null,
      crop_season_id: season.id,
    };
  }
  const center = fieldCenter(field);
  const base = process.env.PERN_BASE_URL || (process.env.PORT ? `http://localhost:${process.env.PORT}` : null);
  const sourceStatus = {};

  // Latest persisted WaPOR observations (per product) — the assessment
  // consumes ingested evidence first, live API only as fallback.
  let waporObs = [];
  try {
    const { rows: wRows } = await pool.query(
      `SELECT DISTINCT ON (mapset_code) id, mapset_code, period_code, period_start, period_end, mean_value, valid_pixel_pct, measure_unit
         FROM agri_wapor_observations WHERE field_id = $1
         ORDER BY mapset_code, period_start DESC NULLS LAST, ingested_at DESC`, [fieldId]);
    waporObs = wRows.map(r => ({
      id: r.id, mapset: r.mapset_code, period: r.period_code,
      periodStart: r.period_start ? fmtDateLocal(r.period_start) : null,
      periodEnd: r.period_end ? fmtDateLocal(r.period_end) : null,
      mean: r.mean_value !== null && r.mean_value !== undefined ? Number(r.mean_value) : null,
      validPixelPct: r.valid_pixel_pct !== null && r.valid_pixel_pct !== undefined ? Number(r.valid_pixel_pct) : null,
      unit: r.measure_unit,
    }));
  } catch { /* wapor observations table may not exist yet */ }

  const [weather, prodData, soilTex, soilProps, wapor] = await Promise.all([
    (async () => {
      if (!center) { sourceStatus.weather = 'unavailable'; return null; }
      try {
        const [lat, lng] = center;
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}` +
          `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m` +
          `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,weather_code,et0_fao_evapotranspiration` +
          `&hourly=soil_temperature_0cm,soil_moisture_0_to_1cm&timezone=auto&forecast_days=7`;
        const w = await fj(url, {}, 10000);
        sourceStatus.weather = 'available'; return w;
      } catch { sourceStatus.weather = 'unavailable'; return null; }
    })(),
    (async () => {
      try {
        const { rows: prodRows } = await pool.query(
          `SELECT id, observed_at, spatial_resolution_m, mean_value, median_value, min_value, max_value, std_value, valid_pixel_pct, quality_status, metadata
             FROM agri_field_index_observations WHERE field_id = $1 ORDER BY observed_at DESC`, [fieldId]);
        const products = prodRows.map(r => ({ id: r.id, observedAt: r.observed_at, resolution: r.spatial_resolution_m }));
        const productStats = {};
        const excludedInsufficient = [];
        await Promise.all(prodRows.map(async (r) => {
          const persisted = observationStats(r);
          if (persisted) {
            const quality = r.quality_status || sentinel2.classifyQuality(r.valid_pixel_pct);
            r._quality = quality;
            // Insufficient-coverage observations never drive field-wide
            // conclusions (quality policy in sentinel2-processing.js).
            if (quality === 'insufficient') { excludedInsufficient.push(r.id); return; }
            productStats[r.id] = persisted; return;
          }
          // Legacy row without persisted stats: compute once, persist back.
          try {
            const filePath = sentinel2.resolveProductPath(r.id);
            if (!filePath || !fs.existsSync(filePath)) return;
            const ai = await fj(`${process.env.PERN_AI_URL || 'http://localhost:8000'}/v1/agriculture/raster-to-png`,
              { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tiff_path: filePath, stats_only: true }) }, 30000);
            const mapped = sentinel2.mapRasterStats(ai);
            if (mapped) {
              const quality = sentinel2.classifyQuality(mapped.validPixelPct);
              r._quality = quality;
              await sentinel2.persistObservationStats(pool, r.id, mapped).catch(() => {});
              if (quality === 'insufficient') { excludedInsufficient.push(r.id); return; }
              productStats[r.id] = { stats: { mean: mapped.mean, median: mapped.median, min: mapped.min, max: mapped.max, std: mapped.std, valid_pixels: mapped.validPixels, total_pixels: mapped.totalPixels }, width: mapped.width, height: mapped.height, crs: mapped.crs };
            }
          } catch { /* per-product best-effort */ }
        }));
        for (const r of prodRows) { if (!r._quality) r._quality = r.quality_status || sentinel2.classifyQuality(r.valid_pixel_pct); }
        sourceStatus.sentinel = products.length ? (Object.keys(productStats).length ? 'available' : 'partial') : 'unavailable';
        return { products, productStats, prodRows, excludedInsufficient };
      } catch { sourceStatus.sentinel = 'unavailable'; return { products: [], productStats: {}, prodRows: [], excludedInsufficient: [] }; }
    })(),
    (async () => {
      if (!base) { sourceStatus.soil = 'unavailable'; return null; }
      try {
        const tex = await fj(`${base}/api/soil/fields/${fieldId}/texture?depth=0-5`, {}, 20000);
        sourceStatus.soil = tex.fractions?.sand?.mean != null ? 'available' : 'partial';
        return tex;
      } catch { sourceStatus.soil = 'unavailable'; return null; }
    })(),
    (async () => {
      const keys = ['phh2o', 'nitrogen', 'bdod', 'cec'];
      const out = {};
      if (!base) return out;
      await Promise.all(keys.map(async k => {
        try {
          const p = await fj(`${base}/api/soil/fields/${fieldId}/property/${k}?depth=0-5&quantile=mean`, {}, 10000);
          if (typeof p?.statistics?.mean === 'number') out[k] = p;
        } catch { /* property unavailable */ }
      }));
      return out;
    })(),
    (async () => {
      // Prefer persisted ingested AETI (scheduled ingestion); live API is fallback.
      const persisted = (waporObs || []).find(o => o.mapset === 'L2-AETI-D' && typeof o.mean === 'number');
      if (persisted) {
        sourceStatus.wapor = 'available';
        return { aeti: { mean: persisted.mean, unit: persisted.unit || 'mm/day', period: `${persisted.periodStart}?${persisted.periodEnd}` } };
      }
      if (!base) { sourceStatus.wapor = 'unavailable'; return null; }
      try {
        const per = await fj(`${base}/api/wapor/mapsets/L2-AETI-D/periods`, {}, 10000);
        const periods = (per.periods || []).slice().sort((a, b) => String(b.startDate || '').localeCompare(String(a.startDate || '')));
        const first = periods[0];
        if (!first) { sourceStatus.wapor = 'unavailable'; return null; }
        const st = await fj(`${base}/api/wapor/fields/${fieldId}/stats`,
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mapsetCode: 'L2-AETI-D', rasterCode: first.code }) }, 30000);
        if (typeof st.statistics?.mean === 'number') {
          sourceStatus.wapor = st.cached ? 'cached' : 'available';
          return { aeti: { mean: st.statistics.mean, unit: st.measureUnit, period: `${st.period?.startDate}?${st.period?.endDate}` } };
        }
        sourceStatus.wapor = 'partial'; return null;
      } catch { sourceStatus.wapor = 'unavailable'; return null; }
    })(),
  ]);

  const { products, productStats, prodRows, excludedInsufficient } = prodData;
  const soil = (soilTex && soilTex.fractions?.sand?.mean != null)
    ? {
      textureClass: soilTex.textureClass, sand: soilTex.fractions.sand.mean, silt: soilTex.fractions.silt.mean, clay: soilTex.fractions.clay.mean,
      ph: soilProps.phh2o?.statistics?.mean, nitrogen: soilProps.nitrogen?.statistics?.mean,
      bdod: soilProps.bdod?.statistics?.mean, cec: soilProps.cec?.statistics?.mean,
    }
    : null;
  sourceStatus.sensor = 'unavailable'; // no field<->device association in schema

  return { field, season, weather, products, productStats, prodRows, excludedInsufficient, soil, wapor, waporObs, sourceStatus };
}

// Open-Meteo current.time steps every 15 minutes; bucket to the hour so a
// sub-hourly model step alone does not publish a new assessment version.
// A genuinely new weather hour (new observations + forecast cycle) still does.
function bucketHour(isoTime) {
  if (!isoTime) return null;
  const m = String(isoTime).match(/^(\d{4}-\d{2}-\d{2}T\d{2})/);
  return m ? `${m[1]}:00` : isoTime;
}

function rN(v, dp) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return null;
  return Number(Number(v).toFixed(dp));
}

function fingerprintEvidence(evidence) {
  const statsById = evidence.productStats || {};
  const ndvi = evidence.products.map(p => ({
    id: p.id,
    quality: (evidence.prodRows || []).find(r => r.id === p.id)?._quality || null,
    mean: statsById[p.id]?.stats?.mean ?? null,
  }));
  const cur = evidence.weather?.current || {};
  return {
    ndviIds: evidence.products.map(p => p.id),
    ndvi,
    weatherTime: bucketHour(evidence.weather?.current?.time || null),
    weatherValues: evidence.weather ? {
      temp: rN(cur.temperature_2m, 0), humidity: rN(cur.relative_humidity_2m, 0),
      wind: rN(cur.wind_speed_10m, 0), precip: rN(cur.precipitation, 1),
    } : null,
    soilAvailable: !!evidence.soil,
    soilValues: evidence.soil ? {
      sand: rN(evidence.soil.sand, 2), silt: rN(evidence.soil.silt, 2), clay: rN(evidence.soil.clay, 2),
      ph: rN(evidence.soil.ph, 2), nitrogen: rN(evidence.soil.nitrogen, 2),
      bdod: rN(evidence.soil.bdod, 3), cec: rN(evidence.soil.cec, 2),
      textureClass: evidence.soil.textureClass || null,
    } : null,
    waporAvailable: !!evidence.wapor,
    waporPeriod: evidence.wapor?.aeti?.period || null,
    waporValues: evidence.wapor?.aeti ? { aetiMean: rN(evidence.wapor.aeti.mean, 3) } : null,
    waporObsIds: (evidence.waporObs || []).map(o => o.id),
    sentinelAvailable: evidence.products.length > 0,
    cropEvidence: {
      crop: evidence.field?.crop_type || null,
      plantingDate: evidence.field?.planting_date || null,
      growthStage: evidence.field?.growth_stage || null,
      seasonId: evidence.field?.crop_season_id || null,
    },
    rulesVersion: av.RULES_VERSION,
  };
}

async function generateAssessment(fieldId, { pool: poolArg } = {}) {
  if (inFlight.has(fieldId)) return inFlight.get(fieldId);
  const pool = poolArg || db.pool;
  const promise = (async () => {
    const evidence = await collectEvidence(fieldId, pool);
    if (!evidence) throw new Error(`Field not found: ${fieldId}`);

    const fpEvidence = fingerprintEvidence(evidence);
    const fingerprint = av.computeFingerprint(fieldId, fpEvidence);

    const latest = await av.getLatestPublished(fieldId, pool);
    if (latest && latest.fingerprint === fingerprint && latest.assessment) {
      return { deduplicated: true, version: latest.version, generatedAt: latest.generatedAt, fingerprint, assessment: latest.assessment };
    }

    const assessment = assessField({
      field: evidence.field, weather: evidence.weather, products: evidence.products,
      productStats: evidence.productStats, soil: evidence.soil, wapor: evidence.wapor,
    });
    assessment.sourceStatus = evidence.sourceStatus;

    const saved = await av.saveAssessmentVersion(fieldId, assessment, {
      weather: evidence.weather?.current?.time,
      weatherValues: fpEvidence.weatherValues,
      products: evidence.products.map(p => p.id),
      ndvi: fpEvidence.ndvi,
      excludedInsufficient: evidence.excludedInsufficient || [],
      soil: !!evidence.soil, soilValues: fpEvidence.soilValues,
      wapor: !!evidence.wapor, waporPeriod: fpEvidence.waporPeriod, waporValues: fpEvidence.waporValues,
      waporObs: evidence.waporObs || [],
      sentinel: evidence.products.length > 0,
      cropEvidence: fpEvidence.cropEvidence,
      rulesVersion: av.RULES_VERSION,
    }, fingerprint, pool);
    if (!saved) throw new Error(`Failed to persist assessment for field ${fieldId}`);

    logger.info('[AssessmentRunner] Published new assessment version', {
      fieldId, version: saved.version, deduplicated: !!saved.deduplicated, fingerprint: fingerprint.slice(0, 12),
    });
    return { deduplicated: !!saved.deduplicated, version: saved.version, generatedAt: saved.generatedAt, fingerprint, assessment };
  })();
  inFlight.set(fieldId, promise);
  try {
    return await promise;
  } finally {
    inFlight.delete(fieldId);
  }
}

async function generateForAllFields(poolArg) {
  const pool = poolArg || db.pool;
  const { rows } = await pool.query('SELECT id FROM agri_fields');
  const results = [];
  for (const { id } of rows) {
    try {
      const r = await generateAssessment(id, { pool });
      results.push({ fieldId: id, deduplicated: r.deduplicated, version: r.version });
    } catch (err) {
      results.push({ fieldId: id, error: err.message });
      logger.error('[AssessmentRunner] Generation failed', { fieldId: id, error: err.message });
    }
  }
  return results;
}

module.exports = { collectEvidence, fingerprintEvidence, generateAssessment, generateForAllFields, fieldCenter, loadLatestSeason };
