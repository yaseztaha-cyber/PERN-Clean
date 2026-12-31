const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../auth');
const { sendError } = require('../middleware/error-handler');
const derivedForecast = require('../services/derived-virtual-forecast');

// GET /api/derived-forecast/sensors - list eligible virtual sensors
router.get('/sensors', authenticateToken, (req, res) => {
  const sensors = derivedForecast.getEligibleVirtualSensors().map(s => ({
    id: s.id,
    name: s.name,
    unit: s.unit,
    inputs: s.inputs,
    category: s.category,
    limitations: s.limitations,
    outputRange: s.outputRange,
  }));
  res.json({ sensors });
});

// GET /api/derived-forecast/sensors/:id - get virtual sensor details
router.get('/sensors/:id', authenticateToken, (req, res) => {
  const sensor = derivedForecast.getVirtualSensor(req.params.id);
  if (!sensor) {
    return sendError(res, Object.assign(new Error('Unknown virtual sensor'), { code: 'NOT_FOUND' }), 404);
  }
  const depResolution = derivedForecast.resolveDependencies(req.params.id);
  res.json({
    id: sensor.id,
    name: sensor.name,
    unit: sensor.unit,
    inputs: sensor.inputs,
    category: sensor.category,
    limitations: sensor.limitations,
    outputRange: sensor.outputRange,
    dependencies: depResolution.dependencies || depResolution,
  });
});

// POST /api/derived-forecast/generate - generate derived forecast
router.post('/generate', authenticateToken, async (req, res) => {
  const { sensorId, horizon, forecastOrigin, inputForecasts } = req.body || {};
  if (!sensorId) {
    return sendError(res, Object.assign(new Error('sensorId is required'), { code: 'VALIDATION_ERROR' }), 400);
  }
  
  const result = await derivedForecast.generateDerivedForecast(sensorId, {
    horizon: horizon || 1,
    forecastOrigin: forecastOrigin || new Date().toISOString(),
    inputForecasts: inputForecasts || null,
  });
  
  if (!result.eligible) {
    return res.status(422).json(result);
  }
  
  res.json(result);
});

// GET /api/derived-forecast/eligibility?limit=2000
// Server-side eligibility over persisted readings: which derived sensors can
// compute from SAME-RECORD inputs (no cross-device/time joining), with
// per-input coverage, the latest eligible row's values/provenance/device,
// its own recorded timestamp, and freshness vs derivation time. Assesses
// sensor_readings and device_readings separately because their key
// coverage differs in practice (canonical tmp/hum/mq vs co2/pm25/tmp seeds).
// The assessment runs over the latest `limit` rows; `tableTotalRows` and
// `windowTruncated` say so explicitly — a truncated window must never be
// read as whole-table ineligibility (default 500 hid all 13 eligible
// device_readings rows behind 496 newer hum-less seed rows, 2026-12-28).
router.get('/eligibility', authenticateToken, async (req, res) => {
  const limit = Math.min(10000, Math.max(1, parseInt(req.query.limit, 10) || 2000));
  const { query } = require('../models/connection');
  const assess = async (sql, countSql, label) => {
    try {
      const [{ rows }, countRes] = await Promise.all([
        query(sql, [limit]),
        query(countSql, []),
      ]);
      const tableTotalRows = countRes.rows[0] ? Number(countRes.rows[0].n) : null;
      const windowTruncated = tableTotalRows != null && tableTotalRows > rows.length;
      return { source: label, table: label, rows: rows.length,
        tableTotalRows, windowTruncated,
        ...derivedForecast.assessEligibilityFromReadings(rows) };
    } catch (err) {
      return { source: label, table: label, error: err.message, sensors: [], eligibleSensorIds: [] };
    }
  };
  const [sensorReadings, deviceReadings] = await Promise.all([
    assess('SELECT device_id, sensors, provenance, observed_at, created_at FROM sensor_readings ORDER BY COALESCE(observed_at, created_at) DESC LIMIT $1',
      'SELECT count(*)::int AS n FROM sensor_readings', 'sensor_readings'),
    assess('SELECT device_id, sensors, provenance, observed_at, recorded_at FROM device_readings ORDER BY COALESCE(recorded_at, observed_at) DESC LIMIT $1',
      'SELECT count(*)::int AS n FROM device_readings', 'device_readings'),
  ]);
  const windowNote = [sensorReadings, deviceReadings].some((s) => s.windowTruncated)
    ? 'eligibility assessed over the latest `limit` rows per table; tableTotalRows/windowTruncated show whether older rows were excluded'
    : null;
  res.json({ sources: [sensorReadings, deviceReadings], limit, windowNote });
});

// POST /api/derived-forecast/evaluate - evaluate formula on inputs
router.post('/evaluate', authenticateToken, (req, res) => {
  const { sensorId, inputs } = req.body || {};
  if (!sensorId || !inputs) {
    return sendError(res, Object.assign(new Error('sensorId and inputs are required'), { code: 'VALIDATION_ERROR' }), 400);
  }
  
  const result = derivedForecast.applyFormula(sensorId, inputs);
  if (result.error) {
    return res.status(422).json(result);
  }
  res.json(result);
});

module.exports = router;
