/**
 * Soil Intelligence Routes
 *
 * Exposes soil catalog, SoilGrids property discovery, and field-level
 * property extraction with real WCS raster processing via the Python service.
 */

const express = require('express');
const router = express.Router();
const db = require('../db');
const soilCatalog = require('../services/soil-catalog');
const soilgrids = require('../services/soilgrids-client');
const soilIntelligence = require('../services/soil-intelligence');

const AI_URL = process.env.PERN_AI_URL || 'http://localhost:8000';

// Field-scoped texture cache with single-flight dedup.
// Key includes field + depth + geometry hash; never serves one field for another.
const textureCache = new Map(); // key -> { at, value }
const textureInflight = new Map(); // key -> Promise
const TEXTURE_TTL = 5 * 60 * 1000;
function geomHash(g) {
  const s = JSON.stringify(g);
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return h;
}

/**
 * GET /api/soil/catalog
 */
router.get('/catalog', (req, res) => {
  res.json({
    evidenceTypes: soilCatalog.EVIDENCE_TYPES,
    depthIntervals: soilCatalog.DEPTH_INTERVALS,
    properties: soilCatalog.SOIL_PROPERTIES,
    sources: soilCatalog.SOURCES,
  });
});

/**
 * GET /api/soil/sources/soilgrids
 * Live availability + coverage discovery for all properties.
 */
router.get('/sources/soilgrids', async (req, res) => {
  try {
    const properties = await soilgrids.discoverAllProperties();
    res.json({ provider: 'ISRIC SoilGrids', version: '3', properties });
  } catch (err) {
    res.status(502).json({ error: 'SoilGrids discovery failed', detail: err.message });
  }
});

/**
 * GET /api/soil/fields/:fieldId/property/:propertyKey
 * Extract a soil property for a field polygon via WCS + Python zonal stats.
 * Query: depth (e.g. 0-5), quantile (mean|Q0.05|Q0.5|Q0.95|uncertainty)
 */
router.get('/fields/:fieldId/property/:propertyKey', async (req, res) => {
  const { fieldId, propertyKey } = req.params;
  const depth = req.query.depth || '0-5';
  const quantile = req.query.quantile || 'mean';
  const prop = soilCatalog.getProperty(propertyKey);
  if (!prop) return res.status(404).json({ error: `Unknown property: ${propertyKey}` });

  try {
    const fieldResult = await db.pool.query(
      'SELECT id, name, area_hectares, boundary_geojson FROM agri_fields WHERE id = $1', [fieldId]
    );
    if (fieldResult.rows.length === 0) return res.status(404).json({ error: 'Field not found' });
    const field = fieldResult.rows[0];
    if (!field.boundary_geojson) return res.status(400).json({ error: 'Field has no boundary geometry' });

    const avail = await soilgrids.checkAvailability(prop.mapFile);
    if (!avail.available) {
      return res.json({ property: prop.key, status: 'unavailable', reason: avail.detail, fieldId });
    }

    const coverage = `${prop.key}_${depth}cm_${quantile}`;
    // Compute bbox from polygon
    const coords = field.boundary_geojson.coordinates[0];
    const lons = coords.map((c) => c[0]);
    const lats = coords.map((c) => c[1]);
    const minLon = Math.min(...lons), maxLon = Math.max(...lons);
    const minLat = Math.min(...lats), maxLat = Math.max(...lats);
    // ~250m resolution → degrees
    const width = Math.max(4, Math.round((maxLon - minLon) / 0.0025));
    const height = Math.max(4, Math.round((maxLat - minLat) / 0.0025));
    const bbox = `${minLon},${minLat},${maxLon},${maxLat}`;

    const { bytes } = await soilgrids.fetchRaster(prop.mapFile, coverage, bbox, width, height);

    // Call Python service for zonal stats (base64 raster)
    const scale = 1 / prop.divisor;
    const aiRes = await fetch(`${AI_URL}/v1/soil/zonal-stats`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        raster_base64: bytes.toString('base64'),
        polygon_geojson: field.boundary_geojson,
        scale,
        offset: 0,
        nodata: -32768,
      }),
    });
    if (!aiRes.ok) {
      const errText = await aiRes.text();
      return res.status(502).json({ error: 'Raster processing failed', detail: errText });
    }
    const stats = await aiRes.json();
    if (stats.error) return res.status(502).json({ error: stats.error });

    res.json({
      provider: 'ISRIC SoilGrids',
      property: prop.key,
      label: prop.label,
      coverage,
      depth,
      quantile,
      nativeUnit: prop.nativeUnit,
      unit: prop.unit,
      divisor: prop.divisor,
      fieldId,
      resolution: stats.resolution_m,
      coveragePct: stats.coverage_pct,
      validPixels: stats.valid_pixels,
      totalPixels: stats.total_pixels,
      statistics: stats.stats,
      insufficientCoverage: stats.insufficient_coverage,
    });
  } catch (err) {
    res.status(500).json({ error: 'Soil property extraction failed', detail: err.message });
  }
});

/**
 * GET /api/soil/fields/:fieldId/texture
 * Retrieve sand, silt, clay for a field at a given depth and compute composition.
 */
router.get('/fields/:fieldId/texture', async (req, res) => {
  const { fieldId } = req.params;
  const depth = req.query.depth || '0-5';
  try {
    const fieldResult = await db.pool.query(
      'SELECT id, name, area_hectares, boundary_geojson FROM agri_fields WHERE id = $1', [fieldId]
    );
    if (fieldResult.rows.length === 0) return res.status(404).json({ error: 'Field not found' });
    const field = fieldResult.rows[0];
    if (!field.boundary_geojson) return res.status(400).json({ error: 'Field has no boundary geometry' });

    const coords = field.boundary_geojson.coordinates[0];
    const lons = coords.map((c) => c[0]);
    const lats = coords.map((c) => c[1]);
    const minLon = Math.min(...lons), maxLon = Math.max(...lons);
    const minLat = Math.min(...lats), maxLat = Math.max(...lats);
    const width = Math.max(4, Math.round((maxLon - minLon) / 0.0025));
    const height = Math.max(4, Math.round((maxLat - minLat) / 0.0025));
    const bbox = `${minLon},${minLat},${maxLon},${maxLat}`;

    const cacheKey = `${fieldId}:${depth}:${geomHash(field.boundary_geojson)}`;
    const cached = textureCache.get(cacheKey);
    if (cached && Date.now() - cached.at < TEXTURE_TTL) {
      return res.json({ ...cached.value, cached: true });
    }
    if (textureInflight.has(cacheKey)) {
      try { return res.json({ ...(await textureInflight.get(cacheKey)), cached: true }); }
      catch (e) { return res.status(502).json({ error: e.message, fieldId, depth }); }
    }

    const compute = (async () => {
      // Shared-mask texture extraction via WebDAV VRTs (sand/silt/clay)
      const vrtUrls = {
        sand: soilgrids.buildVrtUrl('sand', depth, 'mean'),
        silt: soilgrids.buildVrtUrl('silt', depth, 'mean'),
        clay: soilgrids.buildVrtUrl('clay', depth, 'mean'),
      };
      const scale = 1 / soilCatalog.getProperty('sand').divisor;
      const aiRes = await fetch(`${AI_URL}/v1/soil/texture-zonal-stats`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ vrt_urls: vrtUrls, polygon_geojson: field.boundary_geojson, scale, nodata: -32768 }),
      });
      const texResult = await aiRes.json();
      if (!aiRes.ok || texResult.error) {
        throw new Error(texResult.error || `texture processing HTTP ${aiRes.status}`);
      }
      const fractions = {};
      for (const key of ['sand', 'silt', 'clay']) {
        const p = texResult.properties?.[key];
        const prop = soilCatalog.getProperty(key);
        fractions[key] = p
          ? { mean: p.mean, median: p.median, min: p.min, max: p.max, std: p.std, unit: prop.unit, validPixels: p.valid_pixels }
          : { error: 'missing', status: 'coverage_unavailable' };
      }
      const sharedCoverage = {
        sharedValidPixels: texResult.shared_valid_pixels,
        totalPixels: texResult.total_pixels,
        coveragePct: texResult.shared_coverage_pct,
        resolutionM: texResult.resolution_m,
        crs: texResult.crs,
      };
      const composition = texResult.composition || {};
      const allPresent = ['sand', 'silt', 'clay'].every(k => typeof fractions[k]?.mean === 'number');
      const sum = allPresent ? fractions.sand.mean + fractions.silt.mean + fractions.clay.mean : null;
      const validation = allPresent
        ? soilIntelligence.validateTextureInput(fractions.sand.mean, fractions.silt.mean, fractions.clay.mean)
        : { valid: false, errors: ['one or more texture fractions unavailable'] };
      const sumValid = validation.valid;
      const textureClass = sumValid
        ? soilIntelligence.classifyTexture(fractions.sand.mean, fractions.silt.mean, fractions.clay.mean)
        : null;
      return {
        fieldId, depth, fractions, sharedCoverage, composition,
        sum: composition.mean_sum !== undefined ? composition.mean_sum.toFixed(2) : (sum !== null ? sum.toFixed(2) : null),
        sumValid, validationErrors: validation.errors, textureClass,
        classificationScope: 'aggregate_field_mean_shared_mask',
        classificationNote: 'USDA class describes the aggregated field-average mapped composition over the shared valid-pixel mask, not the dominant pixel class or a soil survey result.',
        allPresent, note: 'Mapped predictive estimates, not physical samples.',
        generatedAt: new Date().toISOString(),
      };
    })();

    textureInflight.set(cacheKey, compute);
    try {
      const result = await compute;
      textureCache.set(cacheKey, { at: Date.now(), value: result });
      res.json(result);
    } catch (e) {
      res.status(502).json({ error: e.message, fieldId, depth });
    } finally {
      textureInflight.delete(cacheKey);
    }
  } catch (err) {
    res.status(500).json({ error: 'Texture extraction failed', detail: err.message });
  }
});

module.exports = router;