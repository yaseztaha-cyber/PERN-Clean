// Environmental analytics API (read-only).
//
// Serves the scientific layer over persisted PERN evidence: time-series
// aggregation, trends, seasonal profiles, distributions, coverage,
// historical comparisons, geographic summaries, temporal overlays,
// cross-domain association with explicit gating, anomaly detection and the
// derived-indicator catalog. The frontend consumes these results and never
// recomputes authoritative science itself.
//
// Every quantity-shaping endpoint returns AnalyticsResult-shaped payloads
// (docs/intelligence/CONTRACTS.md): method, inputs, quality, limitations and
// evidence references are always present, and `value` is null whenever the
// inputs are incompatible or insufficient (with a documented reason).
//
// Mount (in server.js, next to the other /api routes):
//   app.use('/api/environmental-analytics', require('./routes/environmental-analytics'));

const express = require('express');
const router = express.Router();
const logger = require('../utils/logger');
const analytics = require('../services/environmental-analytics');
const evidence = require('../services/environmental-evidence');
const missingData = require('../services/missing-data');

const fail = (res, what, err) => {
  if (err.status === 400) return res.status(400).json({ error: err.message });
  logger.error(`[EnvironmentalAnalytics] ${what} failed`, { error: err.message });
  return res.status(500).json({ error: `Environmental analytics ${what} unavailable`, detail: err.message });
};

const bad = (message) => {
  const e = new Error(message);
  e.status = 400;
  return e;
};

function parseDateParam(raw, name) {
  if (raw === undefined || raw === null || raw === '') return null;
  const d = analytics.parseTs(raw);
  if (!d) throw bad(`${name} must be an ISO date/time`);
  return d;
}

function requireParam(req, name) {
  const v = req.query[name];
  if (v === undefined || v === null || String(v).trim() === '') throw bad(`${name} is required`);
  return String(v);
}

function requireRange(req) {
  const from = parseDateParam(req.query.from, 'from');
  const to = parseDateParam(req.query.to, 'to');
  if (from && to && from > to) throw bad('from must be <= to');
  return { from, to };
}

function parseBboxParam(raw) {
  return evidence.parseBbox(raw); // throws a 400-status error when malformed
}

function parseCsv(raw) {
  if (!raw) return undefined;
  const list = String(raw).split(',').map((s) => s.trim()).filter(Boolean);
  return list.length ? list : undefined;
}

// "name:minLng,minLat,maxLng,maxLat;name2:..." -> [{name, bbox}]
function parseRegions(raw) {
  if (!raw) throw bad('regions is required (name:minLng,minLat,maxLng,maxLat;...)');
  const out = [];
  for (const chunk of String(raw).split(';').map((s) => s.trim()).filter(Boolean)) {
    const idx = chunk.indexOf(':');
    if (idx <= 0) throw bad('each region must be name:minLng,minLat,maxLng,maxLat');
    const name = chunk.slice(0, idx);
    const bbox = parseBboxParam(chunk.slice(idx + 1));
    if (!bbox) throw bad('each region needs a bbox');
    out.push({ name, bbox });
  }
  return out;
}

function parseThreshold(raw) {
  if (raw === undefined || raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0 || n > 10) throw bad('threshold must be a number in (0, 10]');
  return n;
}

function parseResolutionParam(req) {
  if (req.query.resolution === undefined || req.query.resolution === '') return undefined;
  return analytics.normalizeResolution(req.query.resolution, undefined);
}

router.get('/contract', (req, res) => {
  res.json(analytics.CONTRACT);
});

router.get('/indicators', (req, res) => {
  res.json({
    version: analytics.ANALYTICS_VERSION,
    indicators: analytics.INDICATORS,
    cross_domain_pairs: Object.fromEntries(
      Object.entries(analytics.CROSS_DOMAIN_PAIRS).map(([k, v]) => [k, { name: v.name, meaning: v.meaning, caveats: v.caveats }])
    ),
    method_notes: analytics.METHOD_NOTES,
  });
});

router.get('/availability', async (req, res) => {
  try {
    res.json(await analytics.listAvailability());
  } catch (err) { fail(res, 'availability', err); }
});

router.get('/timeseries', async (req, res) => {
  try {
    const source = requireParam(req, 'source');
    const variable = requireParam(req, 'variable');
    const { from, to } = requireRange(req);
    res.json(await analytics.timeseries({
      source, variable, from, to,
      resolution: parseResolutionParam(req),
      statistic: req.query.statistic === 'median' ? 'median' : 'mean',
      bbox: parseBboxParam(req.query.bbox),
      station: req.query.station,
    }));
  } catch (err) { fail(res, 'timeseries', err); }
});

router.get('/trend', async (req, res) => {
  try {
    const source = requireParam(req, 'source');
    const variable = requireParam(req, 'variable');
    const { from, to } = requireRange(req);
    res.json(await analytics.trend({
      source, variable, from, to,
      resolution: parseResolutionParam(req),
      bbox: parseBboxParam(req.query.bbox),
      station: req.query.station,
    }));
  } catch (err) { fail(res, 'trend', err); }
});

router.get('/seasonal', async (req, res) => {
  try {
    const source = requireParam(req, 'source');
    const variable = requireParam(req, 'variable');
    const { from, to } = requireRange(req);
    res.json(await analytics.seasonal({ source, variable, from, to, station: req.query.station, bbox: parseBboxParam(req.query.bbox) }));
  } catch (err) { fail(res, 'seasonal', err); }
});

router.get('/distribution', async (req, res) => {
  try {
    const source = requireParam(req, 'source');
    const variable = requireParam(req, 'variable');
    const { from, to } = requireRange(req);
    res.json(await analytics.distribution({ source, variable, from, to, station: req.query.station, bbox: parseBboxParam(req.query.bbox) }));
  } catch (err) { fail(res, 'distribution', err); }
});

router.get('/coverage', async (req, res) => {
  try {
    const source = requireParam(req, 'source');
    const variable = requireParam(req, 'variable');
    const { from, to } = requireRange(req);
    res.json(await analytics.coverage({ source, variable, from, to, resolution: parseResolutionParam(req), station: req.query.station, bbox: parseBboxParam(req.query.bbox) }));
  } catch (err) { fail(res, 'coverage', err); }
});

// Missing-data analysis: distinguishes absent buckets, invalid samples and
// undated entries. Read-only, deterministic, no interpolation/fabrication.
router.get('/missing-data', async (req, res) => {
  try {
    const source = requireParam(req, 'source');
    const variable = requireParam(req, 'variable');
    const { from, to } = requireRange(req);
    const resolution = parseResolutionParam(req) || 'day';
    const { points, skipped } = await analytics.fetchExternalSeries({
      source, variable, from, to,
      bbox: parseBboxParam(req.query.bbox),
      station: req.query.station,
    });
    const report = missingData.analyzeMissingData(points, resolution);
    res.json({
      kind: 'missing_data_analysis',
      source,
      variable,
      resolution,
      from: from ? analytics.toNaiveIso(from) : null,
      to: to ? analytics.toNaiveIso(to) : null,
      skipped_records: skipped,
      ...report,
      evidence: analytics.evidenceOf(points, variable),
      generated_at: new Date().toISOString(),
    });
  } catch (err) { fail(res, 'missing-data', err); }
});

router.get('/compare', async (req, res) => {
  try {
    const source = requireParam(req, 'source');
    const variable = requireParam(req, 'variable');
    const { from, to } = requireRange(req);
    const periodA = req.query.period_a_from || req.query.period_a_to
      ? { start: parseDateParam(req.query.period_a_from, 'period_a_from'), end: parseDateParam(req.query.period_a_to, 'period_a_to') }
      : null;
    const periodB = req.query.period_b_from || req.query.period_b_to
      ? { start: parseDateParam(req.query.period_b_from, 'period_b_from'), end: parseDateParam(req.query.period_b_to, 'period_b_to') }
      : null;
    if ((periodA && (!periodA.start || !periodA.end)) || (periodB && (!periodB.start || !periodB.end))) {
      throw bad('explicit periods need both from and to');
    }
    const windowDays = req.query.window_days ? Number(req.query.window_days) : undefined;
    if (windowDays !== undefined && (!Number.isFinite(windowDays) || windowDays <= 0 || windowDays > 3660)) throw bad('window_days must be in (0, 3660]');
    const reference = req.query.reference === 'same_period_last_year' ? 'same_period_last_year' : 'previous_period';
    res.json(await analytics.historicalComparison({ source, variable, from, to, periodA, periodB, windowDays, reference, station: req.query.station, bbox: parseBboxParam(req.query.bbox) }));
  } catch (err) { fail(res, 'compare', err); }
});

router.get('/geography', async (req, res) => {
  try {
    const variable = requireParam(req, 'variable');
    const { from, to } = requireRange(req);
    res.json(await analytics.geographicSummary({ variable, source: req.query.source, from, to }));
  } catch (err) { fail(res, 'geography', err); }
});

router.get('/overlay', async (req, res) => {
  try {
    const variable = requireParam(req, 'variable');
    const { from, to } = requireRange(req);
    const resolution = analytics.normalizeResolution(req.query.resolution, 'day');
    res.json(await analytics.temporalOverlay({
      variable, sources: parseCsv(req.query.sources), from, to, resolution,
    }));
  } catch (err) { fail(res, 'overlay', err); }
});

router.get('/regions', async (req, res) => {
  try {
    const variable = requireParam(req, 'variable');
    const regions = parseRegions(req.query.regions);
    const { from, to } = requireRange(req);
    res.json(await analytics.compareRegions({ variable, source: req.query.source, regions, from, to }));
  } catch (err) { fail(res, 'regions', err); }
});

router.get('/explore', async (req, res) => {
  try {
    const { from, to } = requireRange(req);
    res.json(await analytics.exploreScope({
      bbox: parseBboxParam(req.query.bbox),
      from, to,
      sources: parseCsv(req.query.sources),
    }));
  } catch (err) { fail(res, 'explore', err); }
});

router.get('/cross-domain', async (req, res) => {
  try {
    const pair = requireParam(req, 'pair');
    const { from, to } = requireRange(req);
    const allowCrossScale = String(req.query.allow_cross_scale || '').toLowerCase() === 'true';
    res.json(await analytics.crossDomainAnalysis({
      pair, from, to,
      fieldId: req.query.field_id,
      allowCrossScale,
      resolution: req.query.resolution ? analytics.normalizeResolution(req.query.resolution, 'day') : 'day',
    }));
  } catch (err) { fail(res, 'cross-domain', err); }
});

router.get('/anomalies', async (req, res) => {
  try {
    const source = requireParam(req, 'source');
    const variable = requireParam(req, 'variable');
    const { from, to } = requireRange(req);
    res.json(await analytics.anomalyAnalysis({ source, variable, from, to, threshold: parseThreshold(req.query.threshold), station: req.query.station, bbox: parseBboxParam(req.query.bbox), resolution: parseResolutionParam(req) }));
  } catch (err) { fail(res, 'anomalies', err); }
});

router.get('/regional-trend', async (req, res) => {
  try {
    const source = requireParam(req, 'source');
    const variable = requireParam(req, 'variable');
    const bbox = parseBboxParam(requireParam(req, 'bbox'));
    const { from, to } = requireRange(req);
    res.json(await analytics.regionalTrend({ source, variable, bbox, from, to, resolution: parseResolutionParam(req) }));
  } catch (err) { fail(res, 'regional-trend', err); }
});

// Stratified environmental change detection: Pettitt change-point per
// station/location stratum plus anomaly runs on bucket means.
router.get('/change-detection', async (req, res) => {
  try {
    const source = requireParam(req, 'source');
    const variable = requireParam(req, 'variable');
    const { from, to } = requireRange(req);
    res.json(await analytics.changeDetectionAnalysis({
      source, variable, from, to,
      resolution: parseResolutionParam(req),
      station: req.query.station,
      bbox: parseBboxParam(req.query.bbox),
    }));
  } catch (err) { fail(res, 'change-detection', err); }
});

// Insight pack: explanation-linked findings (statement + method + n +
// evidence refs + limitations) over trend/distribution/comparison/
// seasonal/anomalies/change-detection/missing-data/spatial components.
router.get('/insight', async (req, res) => {
  try {
    const source = requireParam(req, 'source');
    const variable = requireParam(req, 'variable');
    const { from, to } = requireRange(req);
    const windowDays = req.query.window_days ? Number(req.query.window_days) : 14;
    if (!Number.isFinite(windowDays) || windowDays <= 0 || windowDays > 3660) throw bad('window_days must be in (0, 3660]');
    const reference = req.query.reference === 'same_period_last_year' ? 'same_period_last_year' : 'previous_period';
    res.json(await analytics.insightAnalysis({
      source, variable, from, to,
      resolution: parseResolutionParam(req),
      windowDays, reference,
      station: req.query.station,
      bbox: parseBboxParam(req.query.bbox),
    }));
  } catch (err) { fail(res, 'insight', err); }
});

// Environmental analytics brief: concise, evidence-linked summary over the
// insight pack (main findings, per-stratum change detection, missing-data
// summary). No new calculation beyond insightAnalysis; causal_claim=false.
router.get('/brief', async (req, res) => {
  try {
    const source = requireParam(req, 'source');
    const variable = requireParam(req, 'variable');
    const { from, to } = requireRange(req);
    const windowDays = req.query.window_days ? Number(req.query.window_days) : 14;
    if (!Number.isFinite(windowDays) || windowDays <= 0 || windowDays > 3660) throw bad('window_days must be in (0, 3660]');
    const reference = req.query.reference === 'same_period_last_year' ? 'same_period_last_year' : 'previous_period';
    res.json(await analytics.environmentalBriefAnalysis({
      source, variable, from, to,
      resolution: parseResolutionParam(req),
      windowDays, reference,
      station: req.query.station,
      bbox: parseBboxParam(req.query.bbox),
    }));
  } catch (err) { fail(res, 'brief', err); }
});

router.get('/indicator/:id', async (req, res) => {
  try {
    const { from, to } = requireRange(req);
    res.json(await analytics.computeIndicator({
      id: req.params.id,
      source: req.query.source,
      fieldId: req.query.field_id,
      indexType: req.query.index_type,
      resolution: parseResolutionParam(req),
      from, to,
    }));
  } catch (err) { fail(res, 'indicator', err); }
});

module.exports = router;
