// General environmental observations, read-only.
//
// Exposes the persisted multi-source evidence in external_readings
// (WAQI, OpenAQ, Sensor.Community, NASA FIRMS, Sentinel-5P, NASA POWER,
// CAMS, Open-Meteo) plus the source registry. Spatial scope is explicit per record:
// 'station' means provider-supplied station identity, 'regional' means a
// gridded/model product at the deployment region, 'point' means a genuine
// located detection/observation. These are never interchangeable.
//
// `last_fetch` in the registry is a fetch time, not an observation time.

const express = require('express');
const router = express.Router();
const logger = require('../utils/logger');
const evidence = require('../services/environmental-evidence');

const fail = (res, what, err) => {
  if (err.status === 400) return res.status(400).json({ error: err.message });
  logger.error(`[Environmental] ${what} failed`, { error: err.message });
  return res.status(500).json({ error: `Environmental ${what} unavailable`, detail: err.message });
};

router.get('/sources', async (req, res) => {
  try { res.json(await evidence.listSources()); } catch (err) { fail(res, 'sources', err); }
});

router.get('/readings', async (req, res) => {
  try {
    const { source, limit, offset, scope, since, until, station, bbox } = req.query;
    res.json(await evidence.listReadings({ source, limit, offset, scope, since, until, station, bbox }));
  } catch (err) { fail(res, 'readings', err); }
});

router.get('/latest', async (req, res) => {
  try { res.json(await evidence.latestPerSource()); } catch (err) { fail(res, 'latest', err); }
});

// Mapped environmental events: genuine point detections only (real
// coordinates, non-simulated). Empty is a valid, honest answer.
router.get('/events', async (req, res) => {
  try {
    const { source, from, to, limit } = req.query;
    res.json(await evidence.listEvents({ source: source || undefined, from, to, limit }));
  } catch (err) { fail(res, 'events', err); }
});

module.exports = router;
