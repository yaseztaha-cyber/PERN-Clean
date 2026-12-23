const express = require('express');
const router = express.Router();
const { listLayers, getLayer, categories, statusSummary } = require('../services/map-layer-registry');
const rateLimiter = require('../middleware/rate-limiter');
const { sendError } = require('../middleware/error-handler');

const limiter = rateLimiter(60000, 120);
const AI_URL = process.env.PERN_AI_URL || 'http://localhost:8000';
const TIMEOUT = parseInt(process.env.PERN_AI_TIMEOUT_MS || '15000', 10);

// Raster/observation IDs are internal identifiers — reject anything that
// is not a plain [A-Za-z0-9_-] token before it reaches pern-ai or the FS.
function rasterIdGuard(req, res, next) {
  if (!/^[A-Za-z0-9_-]+$/.test(req.params.id || '')) {
    return res.status(400).json({ error: 'Invalid raster id' });
  }
  return next();
}

async function aiFetch(path, timeoutMs) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs || TIMEOUT);
  try {
    const res = await fetch(`${AI_URL}${path}`, { signal: controller.signal });
    if (!res.ok) throw new Error(`pern-ai HTTP ${res.status}`);
    return res.json();
  } finally { clearTimeout(t); }
}

router.get('/layers', limiter, async (req, res) => {
  try {
    const filters = { category: req.query.category, status: req.query.status, available: req.query.available };
    res.json({ layers: listLayers(filters), categories: categories(), statusSummary: statusSummary() });
  } catch (err) { sendError(res, err); }
});

router.get('/layers/:id', limiter, async (req, res) => {
  try {
    const layer = getLayer(req.params.id);
    if (!layer) return res.status(404).json({ error: 'Layer not found' });
    res.json(layer);
  } catch (err) { sendError(res, err); }
});

router.get('/categories', limiter, async (req, res) => {
  try { res.json({ categories: categories() }); }
  catch (err) { sendError(res, err); }
});

// Agriculture fields (proxied from pern-ai, backed by shared PostgreSQL).
// These survey queries can exceed the global 4s PERN_AI_TIMEOUT_MS under
// load (cold connection + threadpool queueing), so they get explicit
// generous timeouts like preview/difference.
router.get('/fields', limiter, async (req, res) => {
  try { res.json(await aiFetch('/v1/atlas/fields', 60000)); }
  catch (err) { res.status(503).json({ error: 'Atlas fields unavailable', detail: err.message, fields: [] }); }
});

router.get('/fields/:id/observations', limiter, async (req, res) => {
  try { res.json(await aiFetch(`/v1/atlas/fields/${encodeURIComponent(req.params.id)}/observations`, 60000)); }
  catch (err) { res.status(503).json({ error: 'Atlas observations unavailable', detail: err.message, observations: [] }); }
});

router.get('/raster/:id/metadata', limiter, rasterIdGuard, async (req, res) => {
  try { res.json(await aiFetch(`/v1/atlas/raster/${encodeURIComponent(req.params.id)}/metadata`, 60000)); }
  catch (err) { res.status(503).json({ error: 'Raster metadata unavailable', detail: err.message }); }
});

router.get('/raster/:id/preview', limiter, rasterIdGuard, async (req, res) => {
  try {
    const maxSize = Math.max(64, Math.min(1024, parseInt(req.query.max_size || '512', 10) || 512));
    const data = await aiFetch(`/v1/atlas/raster/${encodeURIComponent(req.params.id)}/preview?max_size=${maxSize}`, 120000);
    res.json(data);
  } catch (err) { res.status(503).json({ error: 'Raster preview unavailable', detail: err.message }); }
});

router.get('/raster/difference', limiter, async (req, res) => {
  const { obs_1, obs_2 } = req.query;
  if (!obs_1 || !obs_2) return res.status(400).json({ error: 'obs_1 and obs_2 are required' });
  try {
    const q = new URLSearchParams({ obs_1, obs_2 }).toString();
    res.json(await aiFetch('/v1/atlas/raster/difference?' + q, 180000));
  } catch (err) { res.status(503).json({ error: 'Raster difference unavailable', detail: err.message }); }
});

router.get('/raster/:id/tile/:z/:x/:y', limiter, rasterIdGuard, async (req, res) => {
  const { id, z, x, y } = req.params;
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 60000);
  try {
    const url = AI_URL + '/v1/atlas/raster/' + encodeURIComponent(id) + '/tile/' + z + '/' + x + '/' + y;
    const r = await fetch(url, { signal: controller.signal });
    // Tiles outside the raster extent are "no content", not an empty PNG:
    // an empty image/png body renders as a broken tile in Leaflet.
    if (r.status === 204) { res.status(204).end(); return; }
    if (!r.ok) { res.status(r.status).end(); return; }
    const buf = Buffer.from(await r.arrayBuffer());
    res.set('Content-Type', r.headers.get('content-type') || 'image/png');
    res.send(buf);
  } catch (err) { res.status(503).end(); }
  finally { clearTimeout(t); }
});

module.exports = router;