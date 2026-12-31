const express = require('express');

// ============================================================
// COPERNICUS TOKEN MANAGEMENT
// ============================================================
// Supports refresh token flow for unattended processing.
// Credentials are read from environment variables only.
let _copernicusToken = process.env.COPERNICUS_TOKEN || null;
let _copernicusRefreshToken = process.env.COPERNICUS_REFRESH_TOKEN || null;
let _tokenExpiresAt = 0;

async function getCopernicusToken() {
  // If we have a valid token that hasn't expired, use it
  if (_copernicusToken && Date.now() < _tokenExpiresAt - 60000) {
    return _copernicusToken;
  }

  // Try refresh token flow
  if (_copernicusRefreshToken) {
    try {
      const resp = await fetch('https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: _copernicusRefreshToken,
          client_id: 'cdse-public',
        }).toString(),
      });
      if (resp.ok) {
        const data = await resp.json();
        _copernicusToken = data.access_token;
        if (data.refresh_token) _copernicusRefreshToken = data.refresh_token;
        _tokenExpiresAt = Date.now() + (data.expires_in || 600) * 1000;
        return _copernicusToken;
      }
    } catch (e) {
      // Fall through to static token
    }
  }

  // Fall back to static token from env
  return _copernicusToken;
}

const router = express.Router();
const { pool, withFallback } = require('../models/connection');
const logger = require('../utils/logger');
const { resolveOrgScope } = require('../middleware/tenant');

// Tenant context is resolved server-side by middleware/tenant.js (req.orgId).
// Admin and the loopback demo identity may operate across organizations;
// everyone else is confined to their own org. When the router is mounted
// without tenant middleware (unit tests) req.orgId is absent and reads keep
// their historical unscoped behavior.
function isGlobalTenant(req) {
  return resolveOrgScope(req).maySelectOrg;
}

function readScopeOrg(req) {
  if (!req.orgId) return null;
  return isGlobalTenant(req) ? null : req.orgId;
}

// Organization stamped on created resources: always the verified server-side
// context, never a client-supplied body field.
function callerOrg(req) {
  return req.orgId || 'default';
}

// True when a stored row owned by `rowOrg` is visible to this caller. A
// missing tenant context (unit tests) is not restricted.
function ownsOrg(req, rowOrg) {
  if (!req.orgId || isGlobalTenant(req)) return true;
  return (rowOrg || 'default') === req.orgId;
}

// Base URL for internal API self-calls made from a request handler. Prefer
// the configured base; otherwise use the host this request actually reached,
// so a clean deployment can never fall back to another instance's port.
function selfBaseUrl(req) {
  if (process.env.PERN_BASE_URL) return process.env.PERN_BASE_URL.replace(/\/+$/, '');
  return `${req.protocol || 'http'}://${req.get('host')}`;
}

// ============================================================
// AGRICULTURAL FARMS
// ============================================================

router.get('/farms', async (req, res) => {
  try {
    const { rows } = await pool.query(
      "SELECT * FROM agri_farms WHERE ($1::text IS NULL OR COALESCE(owner_org, 'default') = $1) ORDER BY created_at DESC",
      [readScopeOrg(req)]
    );
    res.json(rows);
  } catch (err) { logger.error('[Agri] farms list failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

router.post('/farms', async (req, res) => {
  const { id, name, description } = req.body || {};
  if (!id || !name) return res.status(400).json({ error: 'id and name required' });
  try {
    // An existing id may only be updated by its owning tenant (or a global one):
    // otherwise a caller could rename/overwrite another org's farm.
    const existing = await pool.query('SELECT owner_org FROM agri_farms WHERE id = $1', [id]);
    if (existing.rows.length > 0 && !ownsOrg(req, existing.rows[0].owner_org)) {
      return res.status(404).json({ error: 'Farm not found' });
    }
    // The organization always comes from the verified identity, never the body.
    const ownerOrg = existing.rows.length > 0
      ? (existing.rows[0].owner_org || 'default')
      : callerOrg(req);
    await pool.query(
      `INSERT INTO agri_farms (id, name, owner_org, description) VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description, updated_at = NOW()`,
      [id, name, ownerOrg, description || '']
    );
    res.json({ success: true, id, owner_org: ownerOrg });
  } catch (err) { logger.error('[Agri] farm create failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

// ============================================================
// AGRICULTURAL FIELDS
// ============================================================

router.get('/fields', async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT f.*, fs.crop_type as current_crop, fs.planting_date, fs.expected_harvest_date,
             lo.mean_value as latest_ndvi_mean, lo.observed_at as latest_ndvi_date,
             lo.valid_pixel_pct as latest_ndvi_coverage, lo.quality_status as latest_ndvi_quality,
             EXISTS (SELECT 1 FROM agri_assessment_versions av WHERE av.field_id = f.id AND av.status = 'published') as has_assessment
      FROM agri_fields f
      LEFT JOIN LATERAL (
        SELECT crop_type, planting_date, expected_harvest_date
        FROM agri_crop_seasons WHERE field_id = f.id ORDER BY planting_date DESC LIMIT 1
      ) fs ON true
      LEFT JOIN LATERAL (
        SELECT mean_value, observed_at, valid_pixel_pct, quality_status
        FROM agri_field_index_observations
        WHERE field_id = f.id AND index_type = 'NDVI'
          AND (quality_status IN ('usable', 'partial')
               OR (quality_status IS NULL AND valid_pixel_pct >= 50))
        ORDER BY observed_at DESC LIMIT 1
      ) lo ON true
      WHERE ($1::text IS NULL OR COALESCE(f.owner_org, 'default') = $1)
      ORDER BY f.created_at DESC
    `, [readScopeOrg(req)]);
    res.json(rows);
  } catch (err) { logger.error('[Agri] fields list failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

router.get('/fields/:id', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM agri_fields WHERE id = $1', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Field not found' });
    // Detail reads obey the same ownership policy as mutations.
    const denied = await checkOrgAccess(req, rows[0].owner_org || 'default');
    if (denied) return res.status(denied.status).json({ error: denied.error });
    const seasons = await pool.query('SELECT * FROM agri_crop_seasons WHERE field_id = $1 ORDER BY planting_date DESC', [req.params.id]);
    const events = await pool.query('SELECT * FROM agri_management_events WHERE field_id = $1 ORDER BY event_date DESC LIMIT 50', [req.params.id]);
    res.json({ ...rows[0], cropSeasons: seasons.rows, managementEvents: events.rows });
  } catch (err) { logger.error('[Agri] field get failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

router.post('/fields', async (req, res) => {
  const { id, farm_id, name, boundary_geojson, crop_type, crop_variety, soil_type, irrigation_method, water_source, metadata } = req.body || {};
  if (!id || !name || !boundary_geojson) return res.status(400).json({ error: 'id, name, and boundary_geojson required' });

  // Validate GeoJSON polygon
  if (!boundary_geojson.type || boundary_geojson.type !== 'Polygon' || !Array.isArray(boundary_geojson.coordinates)) {
    return res.status(400).json({ error: 'boundary_geojson must be a valid GeoJSON Polygon' });
  }
  const coords = boundary_geojson.coordinates[0];
  if (!Array.isArray(coords) || coords.length < 4) {
    return res.status(400).json({ error: 'Polygon must have at least 4 coordinates (including closing point)' });
  }
  // Validate coordinate ranges (GeoJSON: [lng, lat])
  for (const pt of coords) {
    if (!Array.isArray(pt) || pt.length < 2 || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) {
      return res.status(400).json({ error: 'Invalid coordinate in polygon' });
    }
    if (pt[1] < -90 || pt[1] > 90 || pt[0] < -180 || pt[0] > 180) {
      return res.status(400).json({ error: 'Coordinates out of valid range' });
    }
  }
  // Check polygon is closed
  const first = coords[0], last = coords[coords.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    return res.status(400).json({ error: 'Polygon must be closed (first and last coordinates must match)' });
  }

  // Geodesic area calculation using spherical excess (approximate but accurate for small polygons)
  // Uses the spherical shoelace formula with Earth radius
  const R = 6371000; // Earth radius in meters
  let areaM2 = 0;
  const n = coords.length - 1; // exclude closing point
  for (let i = 0; i < n; i++) {
    const [lng1, lat1] = coords[i];
    const [lng2, lat2] = coords[i + 1];
    const lat1Rad = lat1 * Math.PI / 180;
    const lat2Rad = lat2 * Math.PI / 180;
    const dLng = (lng2 - lng1) * Math.PI / 180;
    areaM2 += dLng * (2 + Math.sin(lat1Rad) + Math.sin(lat2Rad));
  }
  areaM2 = Math.abs(areaM2 * R * R / 2);
  const areaHectares = areaM2 / 10000;

  // Authorization check: verify farm exists and the caller may use it.
  if (farm_id) {
    const farmCheck = await pool.query('SELECT owner_org FROM agri_farms WHERE id = $1', [farm_id]);
    if (farmCheck.rows.length === 0) {
      return res.status(400).json({ error: 'Farm not found' });
    }
    if (!ownsOrg(req, farmCheck.rows[0].owner_org)) {
      return res.status(404).json({ error: 'Farm not found' });
    }
  }

  try {
    // A client-supplied id must not let a caller overwrite another org's field.
    const existing = await pool.query('SELECT owner_org FROM agri_fields WHERE id = $1', [id]);
    if (existing.rows.length > 0 && !ownsOrg(req, existing.rows[0].owner_org)) {
      return res.status(404).json({ error: 'Field not found' });
    }
    // The organization always comes from the verified identity; body owner_org
    // is ignored. An existing field keeps its stored owner.
    const ownerOrg = existing.rows.length > 0
      ? (existing.rows[0].owner_org || 'default')
      : callerOrg(req);
    await pool.query(
      `INSERT INTO agri_fields (id, farm_id, name, boundary_geojson, area_hectares, crop_type, crop_variety, soil_type, irrigation_method, water_source, owner_org, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (id) DO UPDATE SET
         farm_id = EXCLUDED.farm_id, name = EXCLUDED.name, boundary_geojson = EXCLUDED.boundary_geojson,
         area_hectares = EXCLUDED.area_hectares, crop_type = EXCLUDED.crop_type, crop_variety = EXCLUDED.crop_variety,
         soil_type = EXCLUDED.soil_type, irrigation_method = EXCLUDED.irrigation_method,
         water_source = EXCLUDED.water_source, metadata = EXCLUDED.metadata,
         updated_at = NOW()`,
      [id, farm_id || null, name, JSON.stringify(boundary_geojson), areaHectares, crop_type || null, crop_variety || null, soil_type || null, irrigation_method || null, water_source || null, ownerOrg, JSON.stringify(metadata || {})]
    );
    res.json({ success: true, id, area_hectares: Math.round(areaHectares * 100) / 100, owner_org: ownerOrg });
  } catch (err) { logger.error('[Agri] field create failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

// Shared organization-membership policy for tenant-scoped resources:
// when auth is enforced, only admin, demo users, or members of the owning
// organization may access them. Returns null when allowed, else
// { status, error }. (Also used by the stored-product access check below.)
async function checkOrgAccess(req, fieldOrg) {
  const user = req.user;
  const auth = require('../auth');
  if (user && auth.isEnforceAuth && auth.isEnforceAuth()) {
    if (user.role !== 'admin' && user.demo !== true) {
      const callerId = user.id ?? user.sub;
      const db = require('../db');
      const member = typeof db.isOrganizationMember === 'function'
        ? await db.isOrganizationMember(fieldOrg, callerId)
        : false;
      if (!member) {
        return { status: 403, error: 'Access denied: not a member of the owning organization' };
      }
    }
  }
  return null;
}

// Field-level access control for mutations (PUT/DELETE): 404 when the field
// does not exist, otherwise the same ownership policy as stored products.
async function checkFieldAccess(req, fieldId) {
  try {
    const fieldResult = await pool.query('SELECT owner_org FROM agri_fields WHERE id = $1', [fieldId]);
    if (fieldResult.rows.length === 0) return { status: 404, error: 'Field not found' };
    return await checkOrgAccess(req, fieldResult.rows[0].owner_org || 'default');
  } catch (err) {
    logger.warn('[Agri] Field access check failed', { error: err.message });
    return { status: 500, error: 'Field access check failed' };
  }
}

// Access check that also returns the field's owning org (used where the org
// must be attached to created work, e.g. the processing queue).
async function resolveFieldOrg(req, fieldId) {
  try {
    const fieldResult = await pool.query('SELECT owner_org FROM agri_fields WHERE id = $1', [fieldId]);
    if (fieldResult.rows.length === 0) return { status: 404, error: 'Field not found' };
    const org = fieldResult.rows[0].owner_org || 'default';
    const denied = await checkOrgAccess(req, org);
    if (denied) return { ...denied, org };
    return { org };
  } catch (err) {
    logger.warn('[Agri] Field org resolution failed', { error: err.message });
    return { status: 500, error: 'Field access check failed' };
  }
}

router.put('/fields/:id', async (req, res) => {
  const { name, crop_type, crop_variety, soil_type, irrigation_method, water_source, metadata } = req.body || {};
  try {
    // Ownership/tenant check before mutation (admin, demo, or owning-org member).
    const denied = await checkFieldAccess(req, req.params.id);
    if (denied) return res.status(denied.status).json({ error: denied.error });
    const result = await pool.query(
      `UPDATE agri_fields SET name = COALESCE($2, name), crop_type = COALESCE($3, crop_type),
       crop_variety = COALESCE($4, crop_variety), soil_type = COALESCE($5, soil_type),
       irrigation_method = COALESCE($6, irrigation_method), water_source = COALESCE($7, water_source),
       metadata = COALESCE($8, metadata), updated_at = NOW() WHERE id = $1 RETURNING id`,
      [req.params.id, name, crop_type, crop_variety, soil_type, irrigation_method, water_source, metadata ? JSON.stringify(metadata) : null]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Field not found' });
    res.json({ success: true });
  } catch (err) { logger.error('[Agri] field update failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

router.delete('/fields/:id', async (req, res) => {
  try {
    // Ownership/tenant check before mutation (admin, demo, or owning-org member).
    const denied = await checkFieldAccess(req, req.params.id);
    if (denied) return res.status(denied.status).json({ error: denied.error });
    const result = await pool.query('DELETE FROM agri_fields WHERE id = $1 RETURNING id', [req.params.id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Field not found' });
    res.json({ success: true });
  } catch (err) { logger.error('[Agri] field delete failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

// ============================================================
// CROP SEASONS
// ============================================================

function parseSeasonDate(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(v)) {
    throw new Error('Invalid date: ' + v);
  }
  const d = new Date(v.slice(0, 10) + 'T00:00:00Z');
  if (isNaN(d.getTime())) throw new Error('Invalid date: ' + v);
  return v.slice(0, 10);
}

function checkSeasonDates(planting_date, expected_harvest_date) {
  if (planting_date) parseSeasonDate(planting_date);
  if (expected_harvest_date) parseSeasonDate(expected_harvest_date);
  if (planting_date && expected_harvest_date) {
    const pd = parseSeasonDate(planting_date);
    const eh = parseSeasonDate(expected_harvest_date);
    if (eh < pd) throw new Error('expected_harvest_date must be on or after planting_date');
  }
}

router.get('/fields/:id/seasons', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM agri_crop_seasons WHERE field_id = $1 ORDER BY planting_date DESC', [req.params.id]);
    res.json(rows);
  } catch (err) { logger.error('[Agri] seasons list failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

router.post('/fields/:id/seasons', async (req, res) => {
  const { id, crop_type, crop_variety, planting_date, expected_harvest_date, actual_harvest_date, harvest_yield_kg, harvest_area_ha, growth_stage, notes } = req.body || {};
  if (!id || !crop_type) return res.status(400).json({ error: 'id and crop_type required' });
  try {
    checkSeasonDates(planting_date, expected_harvest_date);
  } catch (e) { return res.status(400).json({ error: e.message }); }
  try {
    await pool.query(
      `INSERT INTO agri_crop_seasons (id, field_id, crop_type, crop_variety, planting_date, expected_harvest_date, actual_harvest_date, harvest_yield_kg, harvest_area_ha, growth_stage, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (id) DO UPDATE SET
         field_id = EXCLUDED.field_id, crop_type = EXCLUDED.crop_type, crop_variety = EXCLUDED.crop_variety,
         planting_date = EXCLUDED.planting_date, expected_harvest_date = EXCLUDED.expected_harvest_date,
         actual_harvest_date = EXCLUDED.actual_harvest_date, harvest_yield_kg = EXCLUDED.harvest_yield_kg,
         harvest_area_ha = EXCLUDED.harvest_area_ha, growth_stage = EXCLUDED.growth_stage, notes = EXCLUDED.notes`,
      [id, req.params.id, crop_type, crop_variety || null, planting_date || null, expected_harvest_date || null, actual_harvest_date || null, harvest_yield_kg ?? null, harvest_area_ha ?? null, growth_stage || null, notes || '']
    );
    res.json({ success: true, id });
  } catch (err) { logger.error('[Agri] season create failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

router.put('/fields/:id/seasons/:sid', async (req, res) => {
  const { crop_type, crop_variety, planting_date, expected_harvest_date, actual_harvest_date, harvest_yield_kg, harvest_area_ha, growth_stage, notes } = req.body || {};
  const id = req.params.sid;
  try {
    checkSeasonDates(planting_date, expected_harvest_date);
  } catch (e) { return res.status(400).json({ error: e.message }); }
  try {
    const result = await pool.query(
      `UPDATE agri_crop_seasons SET crop_type = COALESCE($2, crop_type), crop_variety = COALESCE($3, crop_variety),
        planting_date = COALESCE($4, planting_date), expected_harvest_date = COALESCE($5, expected_harvest_date),
        actual_harvest_date = COALESCE($6, actual_harvest_date), harvest_yield_kg = COALESCE($7, harvest_yield_kg),
        harvest_area_ha = COALESCE($8, harvest_area_ha), growth_stage = COALESCE($9, growth_stage), notes = COALESCE($10, notes)
        WHERE id = $1 AND field_id = $11
      RETURNING *`,
      [id, crop_type || null, crop_variety || null, planting_date || null, expected_harvest_date || null, actual_harvest_date || null, harvest_yield_kg ?? null, harvest_area_ha ?? null, growth_stage || null, notes || '', req.params.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Season not found' });
    res.json({ success: true, season: result.rows[0] });
  } catch (err) { logger.error('[Agri] season update failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

router.delete('/fields/:id/seasons/:sid', async (req, res) => {
  try {
    const result = await pool.query('DELETE FROM agri_crop_seasons WHERE id = $1 AND field_id = $2 RETURNING id', [req.params.sid, req.params.id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Season not found' });
    res.json({ success: true, id: req.params.sid });
  } catch (err) { logger.error('[Agri] season delete failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});
// ============================================================
// MANAGEMENT EVENTS
// ============================================================

router.get('/fields/:id/events', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM agri_management_events WHERE field_id = $1 ORDER BY event_date DESC LIMIT 100', [req.params.id]);
    res.json(rows);
  } catch (err) { logger.error('[Agri] events list failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

router.post('/fields/:id/events', async (req, res) => {
  const { id, event_type, event_date, quantity, unit, notes, source } = req.body || {};
  if (!id || !event_type || !event_date) return res.status(400).json({ error: 'id, event_type, and event_date required' });
  try {
    await pool.query(
      `INSERT INTO agri_management_events (id, field_id, event_type, event_date, quantity, unit, notes, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, req.params.id, event_type, event_date, quantity || null, unit || null, notes || '', source || 'manual']
    );
    res.json({ success: true, id });
  } catch (err) { logger.error('[Agri] event create failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

// ============================================================
// SENTINEL-2 DATA DISCOVERY (STAC API)
// ============================================================

router.get('/satellite/search', async (req, res) => {
  const { fieldId, startDate, endDate, maxCloud = 20 } = req.query;

  if (!fieldId) return res.status(400).json({ error: 'fieldId is required' });

  try {
    // Get field geometry
    const fieldResult = await pool.query('SELECT boundary_geojson, name FROM agri_fields WHERE id = $1', [fieldId]);
    if (fieldResult.rows.length === 0) {
      return res.status(404).json({ error: 'Field not found' });
    }
    const boundary = fieldResult.rows[0].boundary_geojson;

    // Build STAC search request
    const stacUrl = 'https://stac.dataspace.copernicus.eu/v1/search';
    const bbox = calculateBbox(boundary);
    const dateFilter = startDate && endDate
      ? `${startDate}T00:00:00Z/${endDate}T23:59:59Z`
      : undefined;

    const searchBody = {
      collections: ['sentinel-2-l2a'],
      intersects: boundary,
      limit: 20,
      query: {
        'eo:cloud_cover': { lt: parseFloat(maxCloud) },
      },
    };
    if (dateFilter) searchBody.datetime = dateFilter;

    // Search STAC API
    const searchResponse = await fetch(stacUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(searchBody),
    });

    if (!searchResponse.ok) {
      logger.warn('[Agri] STAC search failed', { status: searchResponse.status });
      return res.json({ acquisitions: [], error: 'Satellite search unavailable', field: fieldResult.rows[0].name });
    }

    const stacData = await searchResponse.json();
    const features = stacData.features || [];

    // Store acquisitions in database and return
    const acquisitions = [];
    for (const feature of features) {
      const props = feature.properties || {};
      const id = feature.id;
      const cloudCover = props['eo:cloud_cover'] ?? null;
      const datetime = props.datetime;
      const platform = props.platform || 'sentinel-2';
      const productId = id;

      // Store in database (upsert)
      try {
        await pool.query(
          `INSERT INTO agri_satellite_acquisitions (id, provider, mission, collection, product_id, processing_level, acquisition_date, cloud_cover_pct, spatial_resolution_m, crs, processing_version, source_url, quality_flags, metadata)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
           ON CONFLICT (provider, product_id) DO UPDATE SET
             cloud_cover_pct = EXCLUDED.cloud_cover_pct, quality_flags = EXCLUDED.quality_flags, metadata = EXCLUDED.metadata, retrieved_at = NOW()`,
          [id, 'copernicus', platform, 'sentinel-2-l2a', productId, 'L2A', datetime, cloudCover, 10, 'EPSG:32636', props.processing_baseline || '05.00', feature.assets?.thumbnail?.href || null, JSON.stringify([]), JSON.stringify({ bbox: feature.bbox, assets: Object.keys(feature.assets || {}), bands: {
            B04: feature.assets?.B04_10m?.alternate?.https?.href || feature.assets?.B04?.alternate?.https?.href || feature.assets?.B04_10m?.href || feature.assets?.B04?.href || null,
            B08: feature.assets?.B08_10m?.alternate?.https?.href || feature.assets?.B08?.alternate?.https?.href || feature.assets?.B08_10m?.href || feature.assets?.B08?.href || null,
            SCL: feature.assets?.SCL_20m?.alternate?.https?.href || feature.assets?.SCL?.alternate?.https?.href || feature.assets?.SCL_20m?.href || feature.assets?.SCL?.href || null,
          }, b04_scale: feature.assets?.B04_10m?.['raster:scale'] || feature.assets?.B04?.['raster:scale'] || 0.0001,
             b04_offset: feature.assets?.B04_10m?.['raster:offset'] || feature.assets?.B04?.['raster:offset'] || -0.1,
             b08_scale: feature.assets?.B08_10m?.['raster:scale'] || feature.assets?.B08?.['raster:scale'] || 0.0001,
             b08_offset: feature.assets?.B08_10m?.['raster:offset'] || feature.assets?.B08?.['raster:offset'] || -0.1 })]
        );
      } catch (e) { /* ignore storage errors, still return results */ }

      acquisitions.push({
        id,
        acquisitionDate: datetime,
        cloudCover,
        platform,
        productId,
        thumbnail: feature.assets?.thumbnail?.href || null,
        assets: Object.keys(feature.assets || {}),
        bands: {
          B04: feature.assets?.B04_10m?.alternate?.https?.href || feature.assets?.B04?.alternate?.https?.href || feature.assets?.B04_10m?.href || feature.assets?.B04?.href || null,
          B08: feature.assets?.B08_10m?.alternate?.https?.href || feature.assets?.B08?.alternate?.https?.href || feature.assets?.B08_10m?.href || feature.assets?.B08?.href || null,
          SCL: feature.assets?.SCL_20m?.alternate?.https?.href || feature.assets?.SCL?.alternate?.https?.href || feature.assets?.SCL_20m?.href || feature.assets?.SCL?.href || null,
        },
        bbox: feature.bbox,
      });
    }

    res.json({
      field: fieldResult.rows[0].name,
      fieldId,
      acquisitions,
      total: features.length,
      searchParams: { bbox, startDate, endDate, maxCloud },
    });
  } catch (err) {
    logger.error('[Agri] satellite search failed', { error: err.message });
    res.status(500).json({ error: 'Satellite search failed: ' + err.message });
  }
});

// Process NDVI for a field acquisition
router.post('/satellite/process', async (req, res) => {
  const { fieldId, acquisitionId } = req.body || {};
  if (!fieldId || !acquisitionId) {
    return res.status(400).json({ error: 'fieldId and acquisitionId required' });
  }

  try {
    // Get field geometry
    const fieldResult = await pool.query('SELECT boundary_geojson, name FROM agri_fields WHERE id = $1', [fieldId]);
    if (fieldResult.rows.length === 0) {
      return res.status(404).json({ error: 'Field not found' });
    }
    const boundary = fieldResult.rows[0].boundary_geojson;

    // Get acquisition assets
    const acqResult = await pool.query(
      "SELECT metadata FROM agri_satellite_acquisitions WHERE id = $1 OR product_id = $1",
      [acquisitionId]
    );
    if (acqResult.rows.length === 0) {
      return res.status(404).json({ error: 'Acquisition not found' });
    }
    let acqMeta = acqResult.rows[0].metadata;
    if (typeof acqMeta === 'string') { try { acqMeta = JSON.parse(acqMeta); } catch (e) { acqMeta = {}; } }
    const bands = acqMeta?.bands || {};
    const b04Url = bands.B04;
    const b08Url = bands.B08;
    const sclUrl = bands.SCL;

    if (!b04Url || !b08Url) {
      return res.status(400).json({ error: 'B04 or B08 asset not available for this acquisition' });
    }

    // Extract reflectance scale/offset from STAC metadata (baseline 04.00+)
    // Default for baseline 05.13: scale=0.0001, offset=-0.1
    const b04Scale = parseFloat(acqMeta?.b04_scale) || 0.0001;
    const b04Offset = parseFloat(acqMeta?.b04_offset) || -0.1;
    const b08Scale = parseFloat(acqMeta?.b08_scale) || 0.0001;
    const b08Offset = parseFloat(acqMeta?.b08_offset) || -0.1;

    // Call Python NDVI processing via pern-ai service
    const PERN_AI_URL = process.env.PERN_AI_URL || 'http://localhost:8000';
    const processResponse = await fetch(`${PERN_AI_URL}/v1/agriculture/ndvi`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        b04_url: b04Url,
        b08_url: b08Url,
        scl_url: sclUrl || null,
        field_geojson: boundary,
        token: await getCopernicusToken(),
        b04_scale: b04Scale,
        b04_offset: b04Offset,
        b08_scale: b08Scale,
        b08_offset: b08Offset,
      }),
    });

    if (!processResponse.ok) {
      const errText = await processResponse.text();
      logger.warn('[Agri] NDVI processing failed', { status: processResponse.status, error: errText });
      return res.status(500).json({ error: 'NDVI processing failed', detail: errText });
    }

    const ndviResult = await processResponse.json();

    // Store field index observation if completed
    if (ndviResult.status === 'COMPLETED' && ndviResult.stats) {
      const stats = ndviResult.stats;
      const obsId = `ndvi-${fieldId}-${acquisitionId}`;
      try {
        await pool.query(
          `INSERT INTO agri_field_index_observations (id, field_id, acquisition_id, index_type, mean_value, median_value, min_value, max_value, std_value, valid_pixel_pct, cloud_pixel_pct, calculation_method, spatial_resolution_m, observed_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
           ON CONFLICT (field_id, acquisition_id, index_type) DO UPDATE SET
             mean_value = EXCLUDED.mean_value, median_value = EXCLUDED.median_value, min_value = EXCLUDED.min_value,
             max_value = EXCLUDED.max_value, std_value = EXCLUDED.std_value, valid_pixel_pct = EXCLUDED.valid_pixel_pct,
             cloud_pixel_pct = EXCLUDED.cloud_pixel_pct, calculation_method = EXCLUDED.calculation_method`,
          [obsId, fieldId, acquisitionId, 'NDVI', stats.mean, stats.median, stats.min, stats.max, stats.std,
           stats.valid_fraction * 100, stats.cloud_excluded_fraction * 100,
           'Sentinel-2 L2A B04/B08, SCL-masked, geodesic field clip', 10, new Date()]
        );
      } catch (e) { logger.warn('[Agri] Failed to store NDVI observation', { error: e.message }); }
    }
    // Same-date redundancy (Sentinel-2 multi-tile): keep only the best
    // observation per (field_id, index_type, local date of observed_at).
    try {
      const dedup = require('../services/agri-observation-dedup').dedupeFieldIndexObservations(fieldId, pool);
      const result = await dedup;
      if (result.removedCount > 0) {
        require('../services/agri-assessment-runner').generateAssessment(fieldId, { pool })
          .catch((e) => logger.warn('[Agri] post-dedup reassessment failed', { error: e.message }));
      }
    } catch (e) { logger.warn('[Agri] dedup failed', { error: e.message }); }

    if (ndviResult.status === 'COMPLETED' && ndviResult.stats) {
      // New persisted NDVI evidence: trigger fingerprinted reassessment.
      require('../services/agri-assessment-runner')
        .generateAssessment(fieldId, { pool })
        .catch((e) => logger.warn('[Agri] post-NDVI reassessment failed', { error: e.message }));
    }

    res.json({
      field: fieldResult.rows[0].name,
      fieldId,
      acquisitionId,
      ...ndviResult,
    });
  } catch (err) {
    logger.error('[Agri] NDVI process failed', { error: err.message });
    res.status(500).json({ error: 'NDVI processing failed: ' + err.message });
  }
});

// Sentinel Hub Statistical API — field NDVI statistics
router.post('/satellite/sentinelhub/stats', async (req, res) => {
  const { fieldId, startDate, endDate } = req.body || {};
  if (!fieldId || !startDate || !endDate) {
    return res.status(400).json({ error: 'fieldId, startDate, endDate required' });
  }
  try {
    const fieldResult = await pool.query('SELECT boundary_geojson, name FROM agri_fields WHERE id = $1', [fieldId]);
    if (fieldResult.rows.length === 0) {
      return res.status(404).json({ error: 'Field not found' });
    }
    const sh = require('../services/sentinelhub-client');
    const stats = await sh.statisticalNDVI(fieldResult.rows[0].boundary_geojson, startDate, endDate);
    res.json({ field: fieldResult.rows[0].name, fieldId, ...stats });
  } catch (err) {
    logger.error('[Agri] Sentinel Hub stats failed', { error: err.message });
    res.status(500).json({ error: 'Sentinel Hub stats failed: ' + err.message });
  }
});

// Sentinel Hub Process API — NDVI GeoTIFF (persistent storage)
router.post('/satellite/sentinelhub/process', async (req, res) => {
  const { fieldId, startDate, endDate } = req.body || {};
  if (!fieldId || !startDate || !endDate) {
    return res.status(400).json({ error: 'fieldId, startDate, endDate required' });
  }
  try {
    const svc = require('../services/sentinel2-processing');
    const result = await svc.processFieldNDVI({ fieldId, startDate, endDate, pool });
    if (result.stats) {
      // New persisted evidence: trigger a fingerprinted reassessment.
      require('../services/agri-assessment-runner')
        .generateAssessment(fieldId, { pool })
        .catch((e) => logger.warn('[Agri] post-process reassessment failed', { error: e.message }));
    }
    const fs = require('fs');
    res.set('Content-Type', result.contentType);
    res.send(fs.readFileSync(result.filePath));
  } catch (err) {
    if (/Field not found/.test(err.message || '')) return res.status(404).json({ error: err.message });
    logger.error('[Agri] Sentinel Hub process failed', { error: err.message });
    res.status(500).json({ error: 'Sentinel Hub process failed: ' + err.message });
  }
});

// Shared access control for stored satellite products (TIFF and PNG):
// the product must be registered to an observation, and when auth is
// enforced the caller must be an admin, a demo user, or a member of the
// owning organization. Returns null when allowed, else { status, error }.
async function checkProductAccess(req, productId) {
  try {
    const { rows } = await pool.query('SELECT field_id FROM agri_field_index_observations WHERE id = $1', [productId]);
    if (rows.length === 0) {
      return { status: 404, error: 'Product not found in registry' };
    }

    const fieldResult = await pool.query('SELECT owner_org FROM agri_fields WHERE id = $1', [rows[0].field_id]);
    if (fieldResult.rows.length === 0) {
      return { status: 404, error: 'Associated field not found' };
    }
    return await checkOrgAccess(req, fieldResult.rows[0].owner_org || 'default');
  } catch (err) {
    logger.warn('[Agri] Product retrieval auth check failed', { error: err.message });
    return { status: 500, error: 'Product retrieval failed' };
  }
}

// Retrieve stored satellite product TIFF (secured)
router.get('/satellite/products/:productId', async (req, res) => {
  const fs = require('fs');

  // 1. Validate productId (prevent path traversal)
  const productId = req.params.productId;
  if (!productId || /[\/\\]/.test(productId) || productId.includes('..') || !/^[a-zA-Z0-9_-]+$/.test(productId)) {
    return res.status(400).json({ error: 'Invalid product ID' });
  }

  // 2. Resolve path within storage root (prevent traversal)
  const filePath = require('../services/sentinel2-processing').resolveProductPath(productId);
  if (!filePath) {
    return res.status(400).json({ error: 'Invalid product path' });
  }
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Product not found' });
  }

  // 3. Registry + organization-membership authorization (shared with the
  //    PNG route so both enforce the same access policy).
  const denied = await checkProductAccess(req, productId);
  if (denied) return res.status(denied.status).json({ error: denied.error });

  // 4. File integrity check (size > 0)
  const stat = fs.statSync(filePath);
  if (stat.size === 0) {
    return res.status(500).json({ error: 'Product file is empty or corrupt' });
  }

  res.set('Content-Type', 'image/tiff');
  res.sendFile(filePath);
});

// Raster-to-PNG conversion via pern-ai (for frontend display)
router.get('/satellite/products/:productId/png', async (req, res) => {
  const fs = require('fs');
  const productId = req.params.productId;
  if (!productId || /[\/\\]/.test(productId) || productId.includes('..') || !/^[a-zA-Z0-9_-]+$/.test(productId)) {
    return res.status(400).json({ error: 'Invalid product ID' });
  }
  const filePath = require('../services/sentinel2-processing').resolveProductPath(productId);
  if (!filePath) {
    return res.status(400).json({ error: 'Invalid product path' });
  }
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Product not found' });
  }

  // Registry + organization-membership authorization (same policy as TIFF).
  const denied = await checkProductAccess(req, productId);
  if (denied) return res.status(denied.status).json({ error: denied.error });

  try {
    const PERN_AI_URL = process.env.PERN_AI_URL || 'http://localhost:8000';
    const statsOnly = req.query.statsOnly === '1' || req.query.statsOnly === 'true';
    const aiResp = await fetch(`${PERN_AI_URL}/v1/agriculture/raster-to-png`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tiff_path: filePath, stats_only: statsOnly }),
    });
    if (!aiResp.ok) {
      return res.status(500).json({ error: 'Raster conversion failed' });
    }
    const data = await aiResp.json();
    if (data.error) {
      return res.status(500).json({ error: data.error });
    }
    res.json(data);
  } catch (err) {
    logger.error('[Agri] Raster-to-PNG failed', { error: err.message });
    res.status(500).json({ error: 'Raster conversion failed: ' + err.message });
  }
});

// Product metadata endpoint
router.get('/satellite/products/:productId/metadata', async (req, res) => {
  const productId = req.params.productId;
  if (!productId || !/^[a-zA-Z0-9_-]+$/.test(productId)) {
    return res.status(400).json({ error: 'Invalid product ID' });
  }
  try {
    const { rows } = await pool.query('SELECT * FROM agri_field_index_observations WHERE id = $1', [productId]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Product not found' });
    }
    const row = rows[0];
    const meta = safeJsonObject(row.metadata);
    res.json({
      productId: row.id,
      fieldId: row.field_id,
      acquisitionId: row.acquisition_id,
      indexType: row.index_type,
      calculationMethod: row.calculation_method,
      spatialResolutionM: row.spatial_resolution_m,
      observedAt: row.observed_at,
      createdAt: row.created_at,
      metadata: meta,
    });
  } catch (err) {
    logger.error('[Agri] Product metadata failed', { error: err.message });
    res.status(500).json({ error: 'Metadata retrieval failed' });
  }
});

function safeJsonObject(v) {
  if (v == null) return {};
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch { return {}; }
}

// List stored satellite products for a field
router.get('/fields/:id/products', async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, field_id, index_type, calculation_method, spatial_resolution_m, observed_at, created_at, metadata FROM agri_field_index_observations WHERE field_id = $1 ORDER BY observed_at DESC',
      [req.params.id]
    );
    res.json(rows.map(r => ({
      id: r.id,
      fieldId: r.field_id,
      indexType: r.index_type,
      calculationMethod: r.calculation_method,
      resolution: r.spatial_resolution_m,
      observedAt: r.observed_at,
      createdAt: r.created_at,
      metadata: safeJsonObject(r.metadata),
    })));
    } catch (err) {
    logger.error('[Agri] products list failed', { error: err.message });
    res.status(500).json({ error: err.message });
  }
});

// Crop Health & Growth Monitoring — latest NDVI, timeline, comparison, anomalies.
// Deterministic, explainable rules (no ML). NDVI never diagnoses disease.
router.get('/fields/:id/crop-health', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, index_type, mean_value, median_value, min_value, max_value, std_value,
              valid_pixel_pct, cloud_pixel_pct, calculation_method, quality_status, spatial_resolution_m, observed_at, created_at
       FROM agri_field_index_observations
       WHERE field_id = $1
       ORDER BY observed_at ASC`,
      [req.params.id]
    );

    const observations = rows.map((r) => ({
      id: r.id,
      indexType: r.index_type,
      mean: r.mean_value,
      median: r.median_value,
      min: r.min_value,
      max: r.max_value,
      std: r.std_value,
      validPixelPct: r.valid_pixel_pct,
      qualityStatus: r.quality_status || null,
      cloudPixelPct: r.cloud_pixel_pct,
      method: r.calculation_method,
      resolution: r.spatial_resolution_m,
      observedAt: r.observed_at,
      createdAt: r.created_at,
    }));

    const findings = [];
    const now = Date.now();
    const MIN_COVERAGE = 50;
    const MIN_SEPARATION_DAYS = 5;
    const REQUIRED_HISTORY = 3;
    const CHANGE_THRESHOLD = 0.1;

    const latestProcessed = observations.length > 0 ? observations[observations.length - 1] : null;
    // Latest USABLE observation: newest with sufficient valid coverage
    // (quality usable/partial, i.e. >=50% valid pixels). An insufficient-
    // coverage product never replaces the latest usable observation.
    const isUsableObs = (o) =>
      o.qualityStatus === 'usable' || o.qualityStatus === 'partial' ||
      (o.qualityStatus === null && o.validPixelPct !== null && Number(o.validPixelPct) >= MIN_COVERAGE);
    const latestUsable = [...observations].reverse().find(isUsableObs) || null;
    const latest = latestUsable || latestProcessed;
    // Comparison partner: the most recent usable observation BEFORE `latest`.
    // (Taking the global second-to-last row would compare an observation with
    // itself when a newer insufficient-coverage row exists.)
    const latestIdx = latest ? observations.indexOf(latest) : -1;
    const previous = latestIdx > 0
      ? [...observations.slice(0, latestIdx)].reverse().find(isUsableObs) || null
      : null;

    // Latest observation status
    let latestStatus = 'no_observation';
    if (latest) {
      if (latest.validPixelPct !== null && latest.validPixelPct < MIN_COVERAGE) {
        latestStatus = 'insufficient_coverage';
        findings.push({ type: 'insufficient_coverage', severity: 'info', detail: `Latest observation coverage ${latest.validPixelPct}% is below ${MIN_COVERAGE}%.`, evidence: { productId: latest.id, observedAt: latest.observedAt, coverage: latest.validPixelPct } });
      } else {
        const ageDays = (now - new Date(latest.observedAt).getTime()) / 86400000;
        latestStatus = ageDays > 90 ? 'historical' : ageDays > 30 ? 'recent' : 'current';
      }
    }

    // Successive comparison
    if (latest && previous) {
      const sepDays = (new Date(latest.observedAt) - new Date(previous.observedAt)) / 86400000;
      if (sepDays >= MIN_SEPARATION_DAYS && latest.mean !== null && previous.mean !== null) {
        const delta = latest.mean - previous.mean;
        if (Math.abs(delta) >= CHANGE_THRESHOLD) {
          const isDecline = delta < 0;
          findings.push({
            type: isDecline ? 'vegetation_decline' : 'vegetation_improvement',
            severity: isDecline ? 'warning' : 'info',
            detail: `NDVI ${isDecline ? 'declined' : 'increased'} from ${previous.mean.toFixed(2)} to ${latest.mean.toFixed(2)} (${delta > 0 ? '+' : ''}${delta.toFixed(2)}) between ${new Date(previous.observedAt).toLocaleDateString()} and ${new Date(latest.observedAt).toLocaleDateString()}. Inspect the field to investigate contributing factors.`,
            evidence: { previousProductId: previous.id, latestProductId: latest.id, previousMean: previous.mean, latestMean: latest.mean, delta: round(delta, 3), separationDays: round(sepDays, 1) },
            limitation: 'Field-statistics comparison; not a common-pixel temporal analysis.',
          });
        } else {
          findings.push({ type: 'vegetation_stable', severity: 'info', detail: `NDVI is relatively stable (${delta >= 0 ? '+' : ''}${delta.toFixed(3)}) between the last two compatible observations.`, evidence: { delta: round(delta, 3) } });
        }
      }
      if (latest.validPixelPct !== null && previous.validPixelPct !== null && Math.abs(latest.validPixelPct - previous.validPixelPct) > 20) {
        findings.push({ type: 'coverage_change', severity: 'info', detail: `Valid coverage changed from ${previous.validPixelPct}% to ${latest.validPixelPct}%. Comparisons may have different spatial support.`, evidence: { previousCoverage: previous.validPixelPct, latestCoverage: latest.validPixelPct } });
      }
    }

    // Historical baseline
    if (observations.length >= REQUIRED_HISTORY) {
      const baselineObs = observations.slice(0, -1); // exclude latest
      const baselineVals = baselineObs.filter((o) => o.mean !== null && (o.validPixelPct === null || o.validPixelPct >= MIN_COVERAGE)).map((o) => o.mean);
      if (baselineVals.length >= 2 && latest && latest.mean !== null) {
        const sorted = [...baselineVals].sort((a, b) => a - b);
        const baseline = sorted[Math.floor(sorted.length / 2)];
        const delta = latest.mean - baseline;
        if (Math.abs(delta) >= CHANGE_THRESHOLD) {
          findings.push({
            type: delta < 0 ? 'below_baseline' : 'above_baseline',
            severity: 'info',
            detail: `Latest NDVI ${latest.mean.toFixed(2)} is ${delta < 0 ? 'below' : 'above'} the historical baseline of ${baseline.toFixed(2)} (median of ${baselineVals.length} prior observations).`,
            evidence: { baseline, baselineSamples: baselineVals.length, latestMean: latest.mean, delta: round(delta, 3) },
          });
        }
      }
    } else {
      findings.push({ type: 'insufficient_history', severity: 'info', detail: `Insufficient historical observations for baseline comparison (${observations.length} < ${REQUIRED_HISTORY}).`, evidence: { count: observations.length } });
    }

    res.json({
      fieldId: req.params.id,
      generatedAt: new Date().toISOString(),
      latestStatus,
      latest: latest ? {
        id: latest.id, mean: latest.mean, median: latest.median, observedAt: latest.observedAt,
        resolution: latest.resolution, validPixelPct: latest.validPixelPct, productId: latest.id,
        interpretation: 'Satellite-derived vegetation index (NDVI). Not a direct measurement of overall crop health.',
      } : null,
      latestProcessed: latestProcessed ? {
        id: latestProcessed.id, mean: latestProcessed.mean, observedAt: latestProcessed.observedAt,
        validPixelPct: latestProcessed.validPixelPct, qualityStatus: latestProcessed.qualityStatus, productId: latestProcessed.id,
      } : null,
      latestUsable: latestUsable ? {
        id: latestUsable.id, mean: latestUsable.mean, observedAt: latestUsable.observedAt,
        validPixelPct: latestUsable.validPixelPct, qualityStatus: latestUsable.qualityStatus, productId: latestUsable.id,
      } : null,
      timeline: observations.map((o) => ({ id: o.id, mean: o.mean, median: o.median, observedAt: o.observedAt, validPixelPct: o.validPixelPct, qualityStatus: o.qualityStatus, resolution: o.resolution })),
      findings,
      config: { MIN_COVERAGE, MIN_SEPARATION_DAYS, REQUIRED_HISTORY, CHANGE_THRESHOLD, provisional: true },
      disclaimer: 'NDVI alone cannot diagnose crop disease, nutrient deficiency, or irrigation shortage. Findings are inspection suggestions, not confirmed diagnoses.',
    });
  } catch (err) {
    logger.error('[Agri] crop-health failed', { error: err.message });
    res.status(500).json({ error: 'Crop health analysis failed: ' + err.message });
  }
});

function round(v, d = 2) { return Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : v; }

// Field agronomic assessment — serves the latest PUBLISHED version only.
// Generation happens exclusively in the background (agri-assessment-runner:
// scheduler refresh, processing-queue completion, boot recovery, or the
// explicit POST below). A GET never generates or publishes an assessment.
router.get('/fields/:id/assessment', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT id FROM agri_fields WHERE id = $1', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Field not found' });
    const av = require('../services/assessment-version');
    const latest = await av.getLatestPublished(req.params.id);
    if (!latest || !latest.assessment) {
      return res.status(404).json({
        error: 'No published assessment available yet',
        code: 'ASSESSMENT_PENDING',
        fieldId: req.params.id,
        version: 'none',
      });
    }
    res.json({
      ...latest.assessment,
      version: latest.version,
      publishedVersion: latest.version,
      fingerprint: latest.fingerprint,
      generatedAt: latest.assessment.generatedAt || latest.generatedAt,
    });
  } catch (err) {
    logger.error('[Agri] assessment read failed', { error: err.message });
    res.status(500).json({ error: 'Assessment failed: ' + err.message });
  }
});

// Explicit assessment generation trigger (operations/manual). Evidence-
// fingerprinted: identical evidence returns the already-published version
// without creating a new one.
router.post('/fields/:id/assessment/generate', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT id FROM agri_fields WHERE id = $1', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Field not found' });
    const runner = require('../services/agri-assessment-runner');
    const result = await runner.generateAssessment(req.params.id, { pool });
    res.json({
      fieldId: req.params.id,
      deduplicated: result.deduplicated,
      version: result.version,
      generatedAt: result.generatedAt,
      fingerprint: result.fingerprint,
    });
  } catch (err) {
    logger.error('[Agri] assessment generation failed', { error: err.message });
    res.status(500).json({ error: 'Assessment generation failed: ' + err.message });
  }
});

// Historical product comparison
router.post('/satellite/compare', async (req, res) => {
  const { productA, productB } = req.body || {};
  if (!productA || !productB) {
    return res.status(400).json({ error: 'productA and productB required' });
  }
  if (productA === productB) {
    return res.status(400).json({ error: 'Cannot compare a product with itself' });
  }

  try {
    const { rows: rowsA } = await pool.query('SELECT * FROM agri_field_index_observations WHERE id = $1', [productA]);
    const { rows: rowsB } = await pool.query('SELECT * FROM agri_field_index_observations WHERE id = $1', [productB]);
    if (rowsA.length === 0 || rowsB.length === 0) {
      return res.status(404).json({ error: 'One or both products not found' });
    }
    const prodA = rowsA[0];
    const prodB = rowsB[0];

    const compatibility = {
      sameField: prodA.field_id === prodB.field_id,
      sameIndexType: prodA.index_type === prodB.index_type,
      sameResolution: prodA.spatial_resolution_m === prodB.spatial_resolution_m,
      sameCalculationMethod: prodA.calculation_method === prodB.calculation_method,
    };

    const isCompatible = compatibility.sameField && compatibility.sameIndexType && compatibility.sameResolution;

    const comparison = {
      productA: {
        id: prodA.id,
        observedAt: prodA.observed_at,
        mean: prodA.mean_value,
        median: prodA.median_value,
        min: prodA.min_value,
        max: prodA.max_value,
        std: prodA.std_value,
        validPixels: prodA.valid_pixel_pct,
        cloudPixels: prodA.cloud_pixel_pct,
      },
      productB: {
        id: prodB.id,
        observedAt: prodB.observed_at,
        mean: prodB.mean_value,
        median: prodB.median_value,
        min: prodB.min_value,
        max: prodB.max_value,
        std: prodB.std_value,
        validPixels: prodB.valid_pixel_pct,
        cloudPixels: prodB.cloud_pixel_pct,
      },
      compatibility,
      isCompatible,
      difference: isCompatible ? {
        meanDelta: (prodB.mean_value || 0) - (prodA.mean_value || 0),
        medianDelta: (prodB.median_value || 0) - (prodA.median_value || 0),
        minDelta: (prodB.min_value || 0) - (prodA.min_value || 0),
        maxDelta: (prodB.max_value || 0) - (prodA.max_value || 0),
      } : null,
      reason: isCompatible
        ? 'Products are compatible for comparison (same field, index type, and resolution)'
        : 'Products are not compatible: ' + Object.entries(compatibility).filter(([k,v]) => !v).map(([k]) => k).join(', '),
    };

    res.json(comparison);
  } catch (err) {
    logger.error('[Agri] Compare failed', { error: err.message });
    res.status(500).json({ error: 'Comparison failed: ' + err.message });
  }
});

// NDVI difference raster between two stored products
router.post('/satellite/diff', async (req, res) => {
  const { productA, productB } = req.body || {};
  if (!productA || !productB) {
    return res.status(400).json({ error: 'productA and productB required' });
  }
  if (productA === productB) {
    return res.status(400).json({ error: 'Cannot compare a product with itself' });
  }

  try {
    // Load both products from DB
    const { rows: rowsA } = await pool.query('SELECT * FROM agri_field_index_observations WHERE id = $1', [productA]);
    const { rows: rowsB } = await pool.query('SELECT * FROM agri_field_index_observations WHERE id = $1', [productB]);
    if (rowsA.length === 0 || rowsB.length === 0) {
      return res.status(404).json({ error: 'One or both products not found' });
    }
    const prodA = rowsA[0];
    const prodB = rowsB[0];

    // Verify same field
    if (prodA.field_id !== prodB.field_id) {
      return res.status(400).json({ error: 'Products must belong to the same field' });
    }

    // Get field geometry
    const fieldResult = await pool.query('SELECT boundary_geojson FROM agri_fields WHERE id = $1', [prodA.field_id]);
    if (fieldResult.rows.length === 0) {
      return res.status(404).json({ error: 'Field not found' });
    }

    // Resolve file paths (strictly inside the managed storage root)
    const fs = require('fs');
    const sentinel2 = require('../services/sentinel2-processing');
    const fileA = sentinel2.resolveProductPath(prodA.id);
    const fileB = sentinel2.resolveProductPath(prodB.id);
    if (!fileA || !fileB || !fs.existsSync(fileA) || !fs.existsSync(fileB)) {
      return res.status(404).json({ error: 'One or both product files are missing' });
    }

    // Call Python diff processing
    const PERN_AI_URL = process.env.PERN_AI_URL || 'http://localhost:8000';
    const diffResponse = await fetch(`${PERN_AI_URL}/v1/agriculture/ndvi-diff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tiff_a_path: fileA,
        tiff_b_path: fileB,
        field_geojson: fieldResult.rows[0].boundary_geojson,
      }),
    });

    if (!diffResponse.ok) {
      const errText = await diffResponse.text();
      return res.status(500).json({ error: 'Diff processing failed', detail: errText });
    }

    const diffResult = await diffResponse.json();
    res.json({
      productA: prodA.id,
      productB: prodB.id,
      fieldId: prodA.field_id,
      ...diffResult,
    });
  } catch (err) {
    logger.error('[Agri] Diff failed', { error: err.message });
    res.status(500).json({ error: 'Diff failed: ' + err.message });
  }
});

// Helper: calculate bounding box from GeoJSON polygon
function calculateBbox(geojson) {
  const coords = geojson?.coordinates?.[0] || [];
  if (coords.length === 0) return [-180, -90, 180, 90];
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  for (const [lng, lat] of coords) {
    minLng = Math.min(minLng, lng);
    minLat = Math.min(minLat, lat);
    maxLng = Math.max(maxLng, lng);
    maxLat = Math.max(maxLat, lat);
  }
  return [minLng, minLat, maxLng, maxLat];
}

// ============================================================
// SATELLITE ACQUISITIONS
// ============================================================

router.get('/satellite/acquisitions', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM agri_satellite_acquisitions ORDER BY acquisition_date DESC LIMIT 100');
    res.json(rows);
  } catch (err) { logger.error('[Agri] acquisitions list failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

router.post('/satellite/acquisitions', async (req, res) => {
  const { id, provider, mission, collection, product_id, processing_level, acquisition_date, cloud_cover_pct, spatial_resolution_m, crs, processing_version, source_url, quality_flags, metadata } = req.body || {};
  if (!id || !provider || !mission || !product_id || !acquisition_date) {
    return res.status(400).json({ error: 'id, provider, mission, product_id, and acquisition_date required' });
  }
  try {
    await pool.query(
      `INSERT INTO agri_satellite_acquisitions (id, provider, mission, collection, product_id, processing_level, acquisition_date, cloud_cover_pct, spatial_resolution_m, crs, processing_version, source_url, quality_flags, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       ON CONFLICT (provider, product_id) DO UPDATE SET
         cloud_cover_pct = EXCLUDED.cloud_cover_pct, quality_flags = EXCLUDED.quality_flags, metadata = EXCLUDED.metadata, retrieved_at = NOW()`,
      [id, provider, mission, collection || null, product_id, processing_level || null, acquisition_date, cloud_cover_pct || null, spatial_resolution_m || null, crs || null, processing_version || null, source_url || null, JSON.stringify(quality_flags || []), JSON.stringify(metadata || {})]
    );
    res.json({ success: true, id });
  } catch (err) { logger.error('[Agri] acquisition create failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

// ============================================================
// FIELD INDEX OBSERVATIONS
// ============================================================

router.get('/fields/:id/indices', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM agri_field_index_observations WHERE field_id = $1 ORDER BY observed_at DESC LIMIT 100', [req.params.id]);
    res.json(rows);
  } catch (err) { logger.error('[Agri] indices list failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

router.post('/fields/:id/indices', async (req, res) => {
  const { id, acquisition_id, index_type, mean_value, median_value, min_value, max_value, std_value, valid_pixel_pct, cloud_pixel_pct, calculation_method, spatial_resolution_m, observed_at } = req.body || {};
  if (!id || !acquisition_id || !index_type || !observed_at) {
    return res.status(400).json({ error: 'id, acquisition_id, index_type, and observed_at required' });
  }
  try {
    await pool.query(
      `INSERT INTO agri_field_index_observations (id, field_id, acquisition_id, index_type, mean_value, median_value, min_value, max_value, std_value, valid_pixel_pct, cloud_pixel_pct, calculation_method, spatial_resolution_m, observed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       ON CONFLICT (field_id, acquisition_id, index_type) DO UPDATE SET
         mean_value = EXCLUDED.mean_value, median_value = EXCLUDED.median_value, min_value = EXCLUDED.min_value,
         max_value = EXCLUDED.max_value, std_value = EXCLUDED.std_value, valid_pixel_pct = EXCLUDED.valid_pixel_pct,
         cloud_pixel_pct = EXCLUDED.cloud_pixel_pct, calculation_method = EXCLUDED.calculation_method`,
      [id, req.params.id, acquisition_id, index_type, mean_value || null, median_value || null, min_value || null, max_value || null, std_value || null, valid_pixel_pct || null, cloud_pixel_pct || null, calculation_method || null, spatial_resolution_m || null, observed_at]
    );
    // Same-date redundancy (Sentinel-2 multi-tile): keep only the best
    // observation per (field_id, index_type, local date of observed_at).
    try {
      const dedup = require('../services/agri-observation-dedup').dedupeFieldIndexObservations(req.params.id, pool);
      const result = await dedup;
      if (result.removedCount > 0) {
        require('../services/agri-assessment-runner').generateAssessment(req.params.id, { pool })
          .catch((e) => logger.warn('[Agri] post-dedup reassessment failed', { error: e.message }));
      }
    } catch (e) { logger.warn('[Agri] dedup failed', { error: e.message }); }
    res.json({ success: true, id });
  } catch (err) { logger.error('[Agri] index create failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

// Manual same-date dedup for a field's index observations.
router.post('/fields/:id/dedupe-index-observations', async (req, res) => {
  try {
    const dedup = require('../services/agri-observation-dedup').dedupeFieldIndexObservations(req.params.id, pool);
    const result = await dedup;
    if (result.removedCount > 0) {
      require('../services/agri-assessment-runner').generateAssessment(req.params.id, { pool })
        .catch((e) => logger.warn('[Agri] post-dedup reassessment failed', { error: e.message }));
    }
    res.json({ fieldId: req.params.id, ...result });
  } catch (err) { logger.error('[Agri] dedup failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

// Source health for a field
router.get('/fields/:id/source-health', async (req, res) => {
  try {
    const fieldId = req.params.id;
    const cache = require('../services/source-health-cache');
    const cached = cache.get(fieldId);
    if (cached) {
      return res.json({ ...cached, cached: true });
    }
    const inflight = cache.getInflight(fieldId);
    if (inflight) {
      try { return res.json({ ...(await inflight), cached: true }); }
      catch (e) { return res.status(502).json({ error: e.message }); }
    }

    const compute = (async () => {
      const { rows } = await pool.query('SELECT * FROM agri_fields WHERE id = $1', [fieldId]);
      if (rows.length === 0) {
        const err = new Error('Field not found');
        err.status = 404;
        throw err;
      }
      const field = rows[0];
      const { buildSourceHealth } = require('../services/source-health');

      let center = null;
      try {
        const coords = field.boundary_geojson?.coordinates?.[0];
        if (Array.isArray(coords) && coords.length > 0) {
          center = [coords.reduce((s, c) => s + c[1], 0) / coords.length, coords.reduce((s, c) => s + c[0], 0) / coords.length];
        }
      } catch { /* ignore */ }

      let weather = null;
      if (center) {
        try {
          const [lat, lng] = center;
          const wr = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m&timezone=auto&forecast_days=1`);
          if (wr.ok) weather = await wr.json();
        } catch { /* ignore */ }
      }

      const { rows: prodRows } = await pool.query(
        'SELECT id, observed_at FROM agri_field_index_observations WHERE field_id = $1', [fieldId]);
      const products = prodRows.map(r => ({ id: r.id, observedAt: r.observed_at }));

      let soil = null;
      try {
        const base = selfBaseUrl(req);
        const texRes = await fetch(`${base}/api/soil/fields/${fieldId}/texture?depth=0-5`);
        if (texRes.ok) { const t = await texRes.json(); if (t.fractions?.sand?.mean != null) soil = t; }
      } catch { /* ignore */ }

      let wapor = null;
      // Prefer the latest persisted WaPOR observation (actual ingested evidence)
      // over a live period probe: the catalog order is arbitrary and a newly
      // listed period may not be published yet.
      try {
        const { rows: wRows } = await pool.query(
          `SELECT period_start, period_end, mean_value, measure_unit
             FROM agri_wapor_observations
            WHERE field_id = $1 AND mapset_code = 'L2-AETI-D'
            ORDER BY period_start DESC NULLS LAST, ingested_at DESC LIMIT 1`, [fieldId]);
        const r = wRows[0];
        if (r && r.mean_value !== null && r.period_start && r.period_end) {
          const fmt = (d) => {
            const dt = d instanceof Date ? d : new Date(d);
            return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
          };
          wapor = { aeti: { mean: Number(r.mean_value), unit: r.measure_unit || 'mm/day', period: `${fmt(r.period_start)}?${fmt(r.period_end)}` } };
        }
      } catch { /* wapor observations table optional */ }
      if (!wapor) {
        try {
          const base = selfBaseUrl(req);
          const perRes = await fetch(`${base}/api/wapor/mapsets/L2-AETI-D/periods`);
          const per = await perRes.json();
          // Provider ordering is not guaranteed: use the newest published period.
          const latest = require('../services/agri-wapor-ingestion').latestPeriod(per.periods || []);
          if (latest) {
            const stRes = await fetch(`${base}/api/wapor/fields/${fieldId}/stats`, {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ mapsetCode: 'L2-AETI-D', rasterCode: latest.code }),
            });
            const st = await stRes.json();
            if (stRes.ok && typeof st.statistics?.mean === 'number') {
              wapor = { aeti: { mean: st.statistics.mean, unit: st.measureUnit, period: `${st.period?.startDate}?${st.period?.endDate}` } };
            }
          }
        } catch { /* ignore */ }
      }

      // pern-ai availability comes from its actual health endpoint, never
      // from an assumption: a failed probe is reported as unavailable.
      let perAiAvailable = false;
      try {
        const aiBase = process.env.PERN_AI_URL || 'http://localhost:8000';
        const aiRes = await fetch(`${aiBase}/health`, { signal: AbortSignal.timeout(5000) });
        perAiAvailable = aiRes.ok;
      } catch { /* pern-ai unavailable */ }

      const report = buildSourceHealth({ field, weather, products, soil, wapor, perAiAvailable });
      return report;
    })();

    cache.setInflight(fieldId, compute);
    try {
      const result = await compute;
      cache.set(fieldId, result);
      res.json(result);
    } catch (e) {
      res.status(e.status || 502).json({ error: e.message });
    } finally {
      cache.clearInflight(fieldId);
    }
  } catch (err) {
    logger.error('[Agri] source-health failed', { error: err.message });
    res.status(500).json({ error: 'Source health failed: ' + err.message });
  }
});
// Forecast contract (multi-horizon)
router.get('/fields/:id/forecast', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM agri_fields WHERE id = $1', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Field not found' });
    const field = rows[0];

    let center = null;
    try {
      const coords = field.boundary_geojson?.coordinates?.[0];
      if (Array.isArray(coords) && coords.length > 0) {
        center = [coords.reduce((s, c) => s + c[1], 0) / coords.length, coords.reduce((s, c) => s + c[0], 0) / coords.length];
      }
    } catch { /* ignore */ }

    const horizons = {
      immediate: { available: false, horizon: '0-16 days', description: 'Operational weather forecast', data: null },
      medium: { available: false, horizon: '30-90 days', description: 'Subseasonal outlook', data: null },
      seasonal: { available: false, horizon: '3-12 months', description: 'Seasonal climate outlook', data: null },
    };

    // Immediate: Open-Meteo 7-day (real)
    if (center) {
      try {
        const [lat, lng] = center;
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}` +
          `&current=temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m` +
          `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,weather_code&timezone=auto&forecast_days=7`;
        const wr = await fetch(url);
        if (wr.ok) {
          horizons.immediate.available = true;
          horizons.immediate.data = await wr.json();
        }
      } catch { /* unavailable */ }
    }

    res.json({
      fieldId: field.id,
      fieldName: field.name,
      generatedAt: new Date().toISOString(),
      horizons,
      note: 'Only the immediate horizon is populated from a verified weather provider. Medium and seasonal horizons require verified subseasonal/seasonal forecast sources.',
    });
  } catch (err) {
    logger.error('[Agri] forecast failed', { error: err.message });
    res.status(500).json({ error: 'Forecast failed: ' + err.message });
  }
});

// Orchestrator status
router.get('/orchestrator/status', (req, res) => {
  try {
    const agriOrch = require('../services/agri-orchestrator');
    res.json({ status: 'ok', agriculture: agriOrch.getStatus() });
  } catch (err) {
    res.status(500).json({ error: 'Orchestrator status failed', detail: err.message });
  }
});

// Scheduler job states (protected operational endpoint)
router.get('/scheduler/status', async (req, res) => {
  try {
    const states = require('../services/agri-scheduler').getJobStates();
    let queue = null;
    try { queue = await require('../services/agri-processing-queue').getQueueStats(pool); } catch { /* table may not exist yet */ }
    res.json({ generatedAt: new Date().toISOString(), jobs: states, queue });
  } catch (err) {
    res.status(500).json({ error: 'Scheduler status unavailable', detail: err.message });
  }
});

// Controlled invocation of the ACTUAL scheduled STAC discovery function
// (same code path as the 6h cron job): live provider query -> acquisition
// persistence -> automatic processing-job enqueue.
router.post('/scheduler/run-discovery', async (req, res) => {
  try {
    const scheduler = require('../services/agri-scheduler');
    const summary = await scheduler.runSentinelDiscovery(pool);
    res.json(summary);
  } catch (err) {
    res.status(500).json({ error: 'Sentinel discovery run failed', detail: err.message });
  }
});

// Satellite processing queue: list jobs, enqueue, and drain on demand
// (the scheduler drains automatically every minute). All three routes are
// tenant-scoped: a job belongs to the field's owner, and a tenant-triggered
// drain only claims jobs of that tenant's fields.
router.get('/satellite/processing-jobs', async (req, res) => {
  try {
    const queue = require('../services/agri-processing-queue');
    const fieldId = req.query.fieldId || null;
    if (fieldId) {
      const denied = await checkFieldAccess(req, fieldId);
      if (denied) return res.status(denied.status).json({ error: denied.error });
    }
    const scope = readScopeOrg(req);
    const jobs = await queue.listJobs(pool, { fieldId, limit: req.query.limit || 50, organizationId: scope });
    const counts = await queue.getQueueStats(pool, fieldId, scope);
    res.json({ counts, jobs });
  } catch (err) {
    res.status(500).json({ error: 'Processing jobs unavailable', detail: err.message });
  }
});

router.post('/satellite/processing-jobs', async (req, res) => {
  const { fieldId, acquisitionId } = req.body || {};
  if (!fieldId || !acquisitionId) {
    return res.status(400).json({ error: 'fieldId and acquisitionId required' });
  }
  try {
    const access = await resolveFieldOrg(req, fieldId);
    if (access.status) return res.status(access.status).json({ error: access.error });
    const queue = require('../services/agri-processing-queue');
    // The job carries its owning org (payload), so it can be audited and is
    // never mistaken for another tenant's work.
    const { job, created } = await queue.enqueueJob(pool, {
      fieldId,
      acquisitionId,
      payload: { source: 'manual-api', organizationId: access.org },
    });
    if (!job) return res.status(404).json({ error: 'Could not enqueue job (field or acquisition not found)' });
    res.status(created ? 201 : 200).json({ job, created });
  } catch (err) {
    res.status(500).json({ error: 'Failed to enqueue processing job', detail: err.message });
  }
});

router.post('/satellite/processing-jobs/run', async (req, res) => {
  try {
    const queue = require('../services/agri-processing-queue');
    // A tenant-triggered drain only processes its own fields' jobs. Global
    // callers (admin/demo) and the scheduler keep processing every tenant.
    const summary = await queue.processPendingJobs(pool, { limit: 5, organizationId: readScopeOrg(req) });
    res.json(summary);
  } catch (err) {
    res.status(500).json({ error: 'Processing run failed', detail: err.message });
  }
});

// Assessment version (lightweight, for frontend polling). Read-only:
// reports the latest published version and whether satellite processing
// is pending for the field. Never generates anything.
router.get('/fields/:id/assessment-version', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT id FROM agri_fields WHERE id = $1', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Field not found' });
    const av = require('../services/assessment-version');
    const latest = await av.getLatestPublished(req.params.id);
    let processingPending = false;
    try {
      const counts = await require('../services/agri-processing-queue').getQueueStats(pool, req.params.id);
      processingPending = counts.pending + counts.running > 0;
    } catch { /* queue table may not exist yet */ }
    res.json({
      fieldId: req.params.id,
      version: latest ? latest.version : 'none',
      generatedAt: latest ? latest.generatedAt : null,
      fingerprint: latest ? latest.fingerprint : null,
      hasPublished: !!latest,
      processingPending,
    });
  } catch (err) {
    res.status(500).json({ error: 'Version check failed', detail: err.message });
  }
});

// Full-season forecast: explicit run (persists run + values).
router.post('/fields/:id/forecast/run', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT id FROM agri_fields WHERE id = $1', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Field not found' });
    const svc = require('../services/agri-forecast');
    const result = await svc.runForecast({ fieldId: req.params.id, pool });
    res.json(result);
  } catch (err) { logger.error('[Agri] forecast run failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

// List persisted forecast runs.
router.get('/forecasts', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT id, field_id, horizon, origin_at, model_version, method FROM agri_forecast_runs ORDER BY origin_at DESC');
    const runs = await Promise.all(rows.map(async (r) => {
      const cnt = await pool.query('SELECT COUNT(*)::int AS n FROM agri_forecast_values WHERE run_id = $1', [r.id]);
      return { ...r, valueCount: cnt.rows[0] ? cnt.rows[0].n : 0 };
    }));
    res.json(runs);
  } catch (err) { logger.error('[Agri] forecast list failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

// Forecast values for a run.
router.get('/forecasts/:runId', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT id, run_id, target_time, horizon, value, lower_bound, upper_bound FROM agri_forecast_values WHERE run_id = $1 ORDER BY target_time', [req.params.runId]);
    res.json({ runId: req.params.runId, values: rows });
  } catch (err) { logger.error('[Agri] forecast values failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

// Annual agricultural intelligence: live computation for a field.
router.get('/fields/:id/annual', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT id FROM agri_fields WHERE id = $1', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Field not found' });
    const svc = require('../services/agri-annual-intelligence');
    const summaries = await svc.computeFieldAnnualSummaries({ fieldId: req.params.id, pool });
    res.json({ fieldId: req.params.id, summaries });
  } catch (err) { logger.error('[Agri] annual summary failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

// Annual agricultural intelligence: persist (upsert) for a field.
router.post('/fields/:id/annual/run', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT id FROM agri_fields WHERE id = $1', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Field not found' });
    const svc = require('../services/agri-annual-intelligence');
    const summaries = await svc.runAnnualIntelligence({ fieldId: req.params.id, pool });
    res.json({ fieldId: req.params.id, summaries });
  } catch (err) { logger.error('[Agri] annual run failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

// All persisted annual summaries.
router.get('/annual', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT id, field_id, year, ndvi_mean, ndvi_obs_count, ndvi_valid_coverage, ndvi_slope, seasons_count, harvest_yield_kg, insights FROM agri_annual_summaries ORDER BY field_id, year');
    res.json({ summaries: rows });
  } catch (err) { logger.error('[Agri] annual list failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

// Crop simulation (AquaCropOSPy, experimental/uncalibrated): read-only
// lifecycle status with input-completeness checks.
router.get('/fields/:id/crop-sim/status', async (req, res) => {
  try {
    const svc = require('../services/agri-crop-simulation');
    const status = await svc.getSimulationStatus({ fieldId: req.params.id, pool });
    if (!status) return res.status(404).json({ error: 'Field not found' });
    res.json(status);
  } catch (err) { logger.error('[Agri] crop-sim status failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

// Crop simulation: execute a run and persist it (Simulated outputs only).
router.post('/fields/:id/crop-sim/run', async (req, res) => {
  try {
    const svc = require('../services/agri-crop-simulation');
    const { season_id, scenario } = req.body || {};
    const result = await svc.runSimulation({ fieldId: req.params.id, pool, seasonId: season_id || null, scenario: scenario || null });
    if (!result) return res.status(404).json({ error: 'Field not found' });
    res.json(result);
  } catch (err) { logger.error('[Agri] crop-sim run failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

// All persisted simulation runs (optionally filtered by field).
router.get('/crop-sim/runs', async (req, res) => {
  try {
    const fieldId = req.query.fieldId || null;
    const { rows } = fieldId
      ? await pool.query('SELECT id, field_id, season_id, engine, engine_version, scenario, status, created_at FROM agri_sim_runs WHERE field_id = $1 ORDER BY created_at DESC', [fieldId])
      : await pool.query('SELECT id, field_id, season_id, engine, engine_version, scenario, status, created_at FROM agri_sim_runs ORDER BY created_at DESC');
    res.json({ runs: rows });
  } catch (err) { logger.error('[Agri] crop-sim runs list failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

// Daily simulated series for a run.
router.get('/crop-sim/runs/:runId', async (req, res) => {
  try {
    const runRes = await pool.query('SELECT id, field_id, season_id, engine, engine_version, scenario, status, inputs, outputs, created_at FROM agri_sim_runs WHERE id = $1', [req.params.runId]);
    if (runRes.rows.length === 0) return res.status(404).json({ error: 'Simulation run not found' });
    const { rows } = await pool.query('SELECT dap, sim_date, canopy_cover, biomass, dry_yield FROM agri_sim_daily WHERE run_id = $1 ORDER BY dap', [req.params.runId]);
    res.json({ run: runRes.rows[0], daily: rows });
  } catch (err) { logger.error('[Agri] crop-sim run get failed', { error: err.message }); res.status(500).json({ error: err.message }); }
});

module.exports = router;
