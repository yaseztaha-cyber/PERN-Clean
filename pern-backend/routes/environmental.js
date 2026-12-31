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
const sourceTrust = require('../services/source-trust');
const investigation = require('../services/environmental-investigation');

function ingestionRuntime() {
  try {
    const ingestion = require('../services/global-ingestion');
    if (ingestion && typeof ingestion.getStats === 'function') {
      const stats = ingestion.getStats();
      return { available: true, ...stats, scheduler_running: stats.scheduler_running === true };
    }
  } catch (err) {
    return { available: false, error: err.message, scheduler_running: false, last_run: null, sources: {} };
  }
  return { available: false, scheduler_running: false, last_run: null, sources: {} };
}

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
    const { source, from, to, limit, bbox } = req.query;
    res.json(await evidence.listEvents({ source: source || undefined, from, to, limit, bbox }));
  } catch (err) { fail(res, 'events', err); }
});

// Data trust & operational diagnostics (read-only). No composite scores.
// Freshness is based on observation time; retrieval time is reported separately.
router.get('/source-health', async (req, res) => {
  try {
    res.json(await sourceTrust.sourceHealth({ runtime: ingestionRuntime() }));
  } catch (err) { fail(res, 'source-health', err); }
});

router.get('/provenance-audit', async (req, res) => {
  try {
    res.json(await sourceTrust.provenanceAudit());
  } catch (err) { fail(res, 'provenance-audit', err); }
});

router.get('/trust-summary', async (req, res) => {
  try {
    res.json(await sourceTrust.trustSummary({ runtime: ingestionRuntime() }));
  } catch (err) { fail(res, 'trust-summary', err); }
});

// Operational diagnostics: source health + ingestion runtime + provenance audit
// summary. Missing credentials/providers are reported as unavailable/missing
// config, never as fabricated observations.
router.get('/diagnostics', async (req, res) => {
  try {
    const runtime = ingestionRuntime();
    const [health, audit] = await Promise.all([
      sourceTrust.sourceHealth({ runtime }),
      sourceTrust.provenanceAudit(),
    ]);
    res.json({
      kind: 'environmental_diagnostics',
      generated_at: new Date().toISOString(),
      runtime,
      source_health: health,
      provenance_audit: {
        generated_at: audit.generated_at,
        summary: audit.summary,
        duplicate_groups: audit.duplicate_groups.slice(0, 20),
        limitations: audit.limitations,
      },
      limitations: [
        'Diagnostics describe persisted evidence and the current process runtime; they do not trigger provider fetches.',
        'A missing credential or unavailable provider is reported as unavailable/missing config, never as fabricated data.',
        'Observation freshness and retrieval delivery are reported separately and are not interchangeable.',
      ],
    });
  } catch (err) { fail(res, 'diagnostics', err); }
});

// Investigation scope accepts lat/lon/radius_km plus Explorer spellings
// (lng=, r_deg= degrees, ?area=lat,lon[,radius_km]); see normalizeProfileRequest.
const scopeArgs = (src = {}) => investigation.normalizeProfileRequest(src);

// Cross-domain environmental investigation for a location/window. Deterministic,
// evidence-grounded; no AI narrative, no causal claims, no merged supports.
router.get('/investigation', async (req, res) => {
  try { res.json(await investigation.investigate(scopeArgs(req.query))); }
  catch (err) { fail(res, 'investigation', err); }
});

router.get('/investigation/context', async (req, res) => {
  try { res.json(await investigation.buildContext(scopeArgs(req.query))); }
  catch (err) { fail(res, 'investigation-context', err); }
});

// Structured environmental brief: main findings, supporting observations,
// geo/time coverage, sources, uncertainty, missing information, limitations.
router.get('/investigation/brief', async (req, res) => {
  try { res.json(await investigation.buildEnvironmentalBrief(scopeArgs(req.query))); }
  catch (err) { fail(res, 'investigation-brief', err); }
});

// W1 Area Intelligence profile: only domains with persisted evidence become
// sections (with source class, units, scopes, observation window); absent
// domains are listed as availability notes, never rendered as data.
router.get('/investigation/profile', async (req, res) => {
  try { res.json(await investigation.buildAreaProfile(scopeArgs(req.query))); }
  catch (err) { fail(res, 'investigation-profile', err); }
});

// Conversational investigation: deterministic answers grounded in an
// investigation bundle over persisted evidence. Causal/forecast/regulatory
// asks are refused explicitly; absent evidence yields an explicit inability
// statement. No LLM narration, no invented numbers.
async function investigationAnswer(req, res) {
  try {
    const src = { ...(req.query || {}), ...(req.body || {}) };
    res.json(await investigation.answerInvestigationQuestion({
      question: src.question,
      ...scopeArgs(src),
    }));
  } catch (err) { fail(res, 'investigation-answer', err); }
}
router.get('/investigation/answer', investigationAnswer);
router.post('/investigation/answer', investigationAnswer);

module.exports = router;
