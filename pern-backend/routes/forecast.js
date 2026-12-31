/**
 * Forecast task routes (ForecastResult contract, docs/intelligence/CONTRACTS.md §3).
 *
 * Mounts under /api/forecast:
 *   GET  /tasks                 task catalog (no invented availability)
 *   POST /run                   variable forecast via pern-ai (temperature today)
 *   POST /external              Open-Meteo NWP rows, always kind "external"
 *   POST /virtual-sensor        derived virtual-sensor estimate from PERN inputs
 *   POST /field/:fieldId/ndvi    field NDVI forecast from persisted observations
 *
 * Internal PERN forecasts and external provider forecasts are returned as
 * separate, individually labeled results; nothing is fabricated when a
 * service or artifact is missing.
 */
const express = require('express');
const { authenticateToken } = require('../auth');
const { sendError } = require('../middleware/error-handler');
const forecastClient = require('../services/ai-forecast-client');
const derivedForecast = require('../services/derived-virtual-forecast');
const agriForecast = require('../services/agri-forecast');
const logger = require('../utils/logger');

const router = express.Router();

const NDVI_HORIZONS = ['immediate', 'medium', 'seasonal', 'remaining_season'];

function runHttpStatus(result) {
  if (result.status === 'ok') return 200;
  if (result.status === 'insufficient_data') return 422;
  const code = result.provenance && result.provenance.reason_code;
  if (code === 'unsupported_variable' || code === 'invalid_input') return 422;
  return 503;
}

// GET /api/forecast/tasks
router.get('/tasks', authenticateToken, (req, res) => {
  res.json({
    tasks: forecastClient.listForecastTasks(),
    external_providers: Object.entries(forecastClient.EXTERNAL_PROVIDERS)
      .map(([provider, rec]) => ({ provider, model_id: rec.modelId,
        version: rec.version, supplies: rec.supplies })),
  });
});

// POST /api/forecast/run
router.post('/run', authenticateToken, async (req, res) => {
  try {
    const body = req.body || {};
    if (!forecastClient.normalizeVariable(body.variable)) {
      return sendError(res, Object.assign(new Error(`unknown forecast variable '${body.variable}'`),
        { code: 'VALIDATION_ERROR' }), 400);
    }
    const result = await forecastClient.getTaskForecast(body);
    res.status(runHttpStatus(result)).json(result);
  } catch (error) {
    logger.error('[Forecast] run error', { error: error.message });
    sendError(res, Object.assign(new Error('Forecast failed'), { code: 'INTERNAL_ERROR' }), 500);
  }
});

// POST /api/forecast/external
router.post('/external', authenticateToken, async (req, res) => {
  try {
    const body = req.body || {};
    if (!Number.isFinite(parseFloat(body.latitude)) || !Number.isFinite(parseFloat(body.longitude))) {
      return sendError(res, Object.assign(new Error('latitude and longitude are required'),
        { code: 'VALIDATION_ERROR' }), 400);
    }
    const results = await forecastClient.getExternalForecast(body);
    const available = results.some((r) => r.status === 'ok');
    res.status(available ? 200 : 503).json({ available, results });
  } catch (error) {
    logger.error('[Forecast] external error', { error: error.message });
    sendError(res, Object.assign(new Error('External forecast failed'), { code: 'INTERNAL_ERROR' }), 500);
  }
});

// POST /api/forecast/virtual-sensor
router.post('/virtual-sensor', authenticateToken, async (req, res) => {
  try {
    const body = req.body || {};
    if (!derivedForecast.getVirtualSensor(body.sensorId)) {
      return sendError(res, Object.assign(new Error(`unknown virtual sensor '${body.sensorId}'`),
        { code: 'NOT_FOUND' }), 404);
    }
    if (!Number.isFinite(parseFloat(body.latitude)) || !Number.isFinite(parseFloat(body.longitude))) {
      return sendError(res, Object.assign(new Error('latitude and longitude are required'),
        { code: 'VALIDATION_ERROR' }), 400);
    }
    const result = await derivedForecast.generateDerivedForecastFromPern(body.sensorId, {
      horizon: body.horizon,
      targetDate: body.target_date,
      latitude: parseFloat(body.latitude),
      longitude: parseFloat(body.longitude),
      fieldId: body.field_id,
      observations: body.observations,
    });
    res.status(result.status === 'ok' ? 200
      : (result.status === 'insufficient_data' ? 422 : 503)).json(result);
  } catch (error) {
    logger.error('[Forecast] virtual sensor error', { error: error.message });
    sendError(res, Object.assign(new Error('Virtual-sensor forecast failed'),
      { code: 'INTERNAL_ERROR' }), 500);
  }
});

// Field NDVI horizons mapped to ForecastResult.  The per-day points stay in
// the agriculture endpoints; here each available group is represented by its
// first lead (exact value/bounds for that day) with the group's span in
// provenance.
function ndviForecastResults(forecasts, { fieldId, latitude, longitude }) {
  const now = Date.now();
  const site = { latitude: latitude ?? null, longitude: longitude ?? null, field_id: fieldId };
  return NDVI_HORIZONS.map((name) => {
    const group = forecasts[name];
    if (!group || !group.available || !group.points || group.points.length === 0) {
      return forecastClient.forecastResult({
        task: 'ndvi', variable: 'ndvi', unit: 'index', site, horizon: null,
        model: { id: 'pern.ndvi', version: 'pern-forecast-1', kind: 'baseline' },
        status: 'insufficient_data',
        reason: `no ${name} NDVI forecast: ${(group && group.reason) || 'no evidence'}`,
        limitations: [(group && group.reason) || 'no evidence for this horizon'],
      });
    }
    const first = group.points[0];
    const last = group.points[group.points.length - 1];
    const lead = Math.max(1, Math.round((new Date(first.target_time).getTime() - now) / 86400000));
    const persistence = first.source === 'persistence';
    return forecastClient.forecastResult({
      task: 'ndvi', variable: 'ndvi', unit: 'index', site, horizon: lead,
      model: {
        id: persistence ? 'pern.ndvi.persistence' : 'pern.ndvi.climatology',
        version: 'pern-forecast-1',
        kind: 'baseline',
      },
      center: first.value,
      lower: first.lower,
      upper: first.upper,
      baseline: persistence ? { name: 'persistence', value: first.value } : null,
      metrics: null,
      status: 'ok',
      limitations: [
        `grouped horizon '${name}': this result is the first lead; the remaining `
          + `${group.points.length - 1} days are served by the agriculture field endpoint`,
        'NDVI is an optical index: clouds, mixed pixels and seasonal sampling limit it',
      ],
      provenance: {
        horizon_group: name,
        method: (group.summary && group.summary.method) || first.source,
        n_points: group.points.length,
        first_target_time: first.target_time,
        last_target_time: last.target_time,
        evidence: first.evidence || [],
      },
    });
  });
}

// POST /api/forecast/field/:fieldId/ndvi  { latitude?, longitude?, persist? }
router.post('/field/:fieldId/ndvi', authenticateToken, async (req, res) => {
  try {
    const pool = (req.app.locals && req.app.locals.pool)
      || require('../models/connection').pool;
    const body = req.body || {};
    const forecasts = await agriForecast.computeFieldForecastsFromDb({
      fieldId: req.params.fieldId,
      pool,
    });
    let persisted = null;
    if (body.persist === true) {
      persisted = await agriForecast.runForecast({ fieldId: req.params.fieldId, pool });
    }
    res.json({
      field_id: req.params.fieldId,
      results: ndviForecastResults(forecasts, {
        fieldId: req.params.fieldId,
        latitude: body.latitude != null ? parseFloat(body.latitude) : null,
        longitude: body.longitude != null ? parseFloat(body.longitude) : null,
      }),
      persisted,
    });
  } catch (error) {
    logger.error('[Forecast] NDVI error', { error: error.message });
    sendError(res, Object.assign(new Error('NDVI forecast failed'),
      { code: 'INTERNAL_ERROR' }), 500);
  }
});

module.exports = router;
module.exports.ndviForecastResults = ndviForecastResults;
module.exports.runHttpStatus = runHttpStatus;
