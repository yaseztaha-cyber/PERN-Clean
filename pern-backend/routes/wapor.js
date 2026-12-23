/**
 * FAO WaPOR v3 Integration Routes
 *
 * Exposes WaPOR v3 catalog discovery, period discovery, and field-level
 * zonal statistics through the existing PERN Agriculture API.
 *
 * WaPOR v3 requires no API key. All requests go through the backend.
 */

const express = require('express');
const router = express.Router();
const waporClient = require('../services/wapor-client');
const db = require('../db');

// Cache for catalog/raster metadata (5 minutes)
const cache = new Map();
const CACHE_TTL = 5 * 60 * 1000;

// Field-level stats cache (1 hour) + single-flight deduplication.
// Prevents concurrent identical requests from repeating expensive COG reads.
const statsCache = new Map();
const inflight = new Map();
const STATS_TTL = 60 * 60 * 1000;

async function getCachedStats(key, fn) {
  const cached = statsCache.get(key);
  if (cached && Date.now() - cached.at < STATS_TTL) return cached.value;
  if (inflight.has(key)) return inflight.get(key);
  const p = fn()
    .then((v) => {
      // Never cache failures: a transient provider/pern-ai error must not be
      // served for the whole TTL (successful results only).
      if (!(v && v.error)) statsCache.set(key, { at: Date.now(), value: v });
      inflight.delete(key);
      return v;
    })
    .catch((e) => { inflight.delete(key); throw e; });
  inflight.set(key, p);
  return p;
}

// Date filters are part of the identity: a filtered request must never be
// served an unfiltered cached period list (and vice versa).
function periodsCacheKey(mapsetCode, startDate, endDate) {
  return `periods:${mapsetCode}:${startDate || ''}:${endDate || ''}`;
}

function cacheGet(key) {
  const entry = cache.get(key);
  if (entry && Date.now() - entry.at < CACHE_TTL) return entry.value;
  cache.delete(key);
  return null;
}

function cacheSet(key, value) {
  cache.set(key, { at: Date.now(), value });
}

/**
 * GET /api/wapor/mapsets
 * Discover available WaPOR v3 mapsets (paginated).
 */
router.get('/mapsets', async (req, res) => {
  try {
    const cacheKey = 'mapsets';
    let mapsets = cacheGet(cacheKey);
    if (!mapsets) {
      mapsets = await waporClient.discoverMapsets({ onlyKnown: req.query.known !== 'false' });
      cacheSet(cacheKey, mapsets);
    }
    res.json({ provider: 'FAO WaPOR', version: '3', mapsets });
  } catch (err) {
    res.status(502).json({ error: 'WaPOR catalog unavailable', detail: err.message });
  }
});

/**
 * GET /api/wapor/mapsets/:mapsetCode/periods
 * Find available raster periods for a mapset.
 */
function byStartDateDesc(a, b) {
  return String(b.startDate || '').localeCompare(String(a.startDate || ''));
}

router.get('/mapsets/:mapsetCode/periods', async (req, res) => {
  try {
    const { mapsetCode } = req.params;
    const cacheKey = periodsCacheKey(mapsetCode, req.query.startDate, req.query.endDate);
    let periods = cacheGet(cacheKey);
    if (!periods) {
      periods = await waporClient.findAvailablePeriods(mapsetCode, {
        startDate: req.query.startDate,
        endDate: req.query.endDate,
      });
      // Provider ordering is not guaranteed; expose newest-first so clients
      // can treat periods[0] as the latest published period.
      periods = (periods || []).slice().sort(byStartDateDesc);
      cacheSet(cacheKey, periods);
    }
    res.json({ provider: 'FAO WaPOR', version: '3', mapsetCode, periods });
  } catch (err) {
    res.status(502).json({ error: 'WaPOR periods unavailable', detail: err.message });
  }
});

/**
 * POST /api/wapor/fields/:fieldId/stats
 * Calculate field-level zonal statistics for a WaPOR product.
 *
 * Body: { mapsetCode, rasterCode, scale, offset, nodata }
 * Uses the field's boundary_geojson from the database.
 */
router.post('/fields/:fieldId/stats', async (req, res) => {
  const { fieldId } = req.params;
  const { mapsetCode, rasterCode, scale = 1.0, offset = 0.0, nodata = null } = req.body;

  if (!mapsetCode || !rasterCode) {
    return res.status(400).json({ error: 'mapsetCode and rasterCode are required' });
  }
  if (!waporClient.MAPSET_PRODUCTS[mapsetCode]) {
    return res.status(400).json({ error: 'Unsupported mapset code', mapsetCode });
  }

  try {
    // Fetch field geometry from database
    const fieldResult = await db.pool.query(
      'SELECT boundary_geojson, name FROM agri_fields WHERE id = $1', [fieldId]
    );
    if (fieldResult.rows.length === 0) {
      return res.status(404).json({ error: 'Field not found' });
    }
    const field = fieldResult.rows[0];
    if (!field.boundary_geojson) {
      return res.status(400).json({ error: 'Field has no boundary geometry' });
    }

    // Compute (or reuse cached) zonal statistics. Cache key includes field +
    // mapset + raster so different fields/periods never share results.
    const cacheKey = `${fieldId}:${mapsetCode}:${rasterCode}`;
    const result = await getCachedStats(cacheKey, async () => {
      // Find the raster download URL
      const periods = await waporClient.findAvailablePeriods(mapsetCode);
      const raster = periods.find((p) => p.code === rasterCode);
      if (!raster) {
        return { error: 'Raster period not found', rasterCode, status: 404 };
      }

      // Call the Python AI service for zonal statistics
      const aiUrl = process.env.PERN_AI_URL || 'http://localhost:8000';
      const aiRes = await fetch(`${aiUrl}/v1/wapor/zonal-stats`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          download_url: raster.downloadUrl,
          polygon_geojson: field.boundary_geojson,
          scale: raster.scale ?? scale,
          offset: raster.offset ?? offset,
          nodata: raster.noDataValue ?? nodata,
        }),
      });

      if (!aiRes.ok) {
        let detail = 'Raster processing failed';
        try {
          const errJson = await aiRes.json();
          detail = errJson.error || detail;
        } catch { /* non-JSON error body */ }
        const stage = aiRes.status === 422 ? 'geometry' : aiRes.status === 400 ? 'validation' : 'processing';
        return { error: detail, stage, status: 502 };
      }

      const stats = await aiRes.json();
      return { raster, stats, cached: false };
    });

    if (result.error) {
      return res.status(result.status || 500).json({ error: result.error, stage: result.stage, rasterCode });
    }

    const { raster, stats } = result;
    const validPixels = stats.valid_pixels ?? 0;
    const totalPixels = stats.total_pixels ?? 0;
    const noIntersection = validPixels === 0 || totalPixels === 0;
    res.json({
      provider: 'FAO WaPOR',
      version: '3',
      mapsetCode,
      rasterCode,
      fieldId,
      fieldName: field.name,
      measureUnit: raster.measureUnit,
      period: { startDate: raster.startDate, endDate: raster.endDate },
      resolution: stats.resolution_m,
      scale: stats.scale,
      offset: stats.offset,
      noIntersection,
      statistics: noIntersection ? null : stats.stats,
      coverage: {
        validPixels,
        totalPixels,
        nodataPixels: stats.nodata_pixels,
        coveragePct: stats.coverage_pct,
      },
      warnings: noIntersection
        ? ['No valid pixels intersect the field for this product/period']
        : stats.insufficient_coverage ? ['Field geometry too small relative to raster resolution; statistics may not be meaningful'] : [],
      cached: Boolean(result.cached),
      processedAt: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({ error: 'WaPOR statistics failed', detail: err.message });
  }
});

/**
 * POST /api/wapor/ingest/run
 * Controlled invocation of the scheduled WaPOR ingestion (same code path
 * as the 12h scheduler job): period discovery -> stats -> persistence ->
 * field-scoped reassessment when new evidence was ingested.
 */
router.post('/ingest/run', async (req, res) => {
  try {
    const ingestion = require('../services/agri-wapor-ingestion');
    const summary = await ingestion.runWaporIngestion(db.pool);
    res.json(summary);
  } catch (err) {
    res.status(500).json({ error: 'WaPOR ingestion run failed', detail: err.message });
  }
});

module.exports = router;