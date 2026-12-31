/**
 * PERN Interpretation & Decision-Support API.
 *
 * Exposes the InterpretationResult contract (docs/intelligence/CONTRACTS.md)
 * for the frontend:
 *   - deterministic findings over persisted evidence
 *   - forecast interpretation (never a confident recommendation when weak)
 *   - decision-support grouping
 *   - the interpretation schema/legend
 *   - optionally narrated summaries of an existing interpretation (the
 *     narrative is accepted only when its numbers already exist in evidence)
 *
 * Mount in server.js (not edited here):
 *   app.use('/api/interpretation', require('./routes/interpretation'));
 */

const express = require('express');
const router = express.Router();
const interpretation = require('../services/environmental-interpretation');
const { parseBbox } = require('../services/environmental-evidence');
const rateLimiter = require('../middleware/rate-limiter');
const logger = require('../utils/logger');
const { sendError } = require('../middleware/error-handler');

const SCHEMA_VERSION = 'interpretation-1.0';

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400, code: 'VALIDATION_ERROR' });
}

function parseTimeParam(raw, name) {
  if (raw === undefined || raw === null || raw === '') return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) throw badRequest(`${name} must be an ISO date/time`);
  return d.toISOString();
}

function parseRange(since, until) {
  const from = parseTimeParam(since, 'since');
  const to = parseTimeParam(until, 'until');
  if (from && to && from > to) throw badRequest('since must be <= until');
  return { since: from, until: to };
}

function parseKinds(raw) {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const list = Array.isArray(raw) ? raw : String(raw).split(',');
  return list.map((s) => String(s).trim()).filter(Boolean);
}

function parseLimit(raw) {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) throw badRequest('limit must be a positive integer');
  return Math.min(Math.floor(n), 200);
}

function parseForecasts(raw) {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) throw badRequest('forecasts must be an array');
  if (raw.length > 20) throw badRequest('at most 20 forecasts per request');
  return raw;
}

function selectionFrom(input = {}) {
  const { since, until } = parseRange(input.since, input.until);
  return {
    domain: input.domain,
    source: typeof input.source === 'string' && input.source.trim() ? input.source.trim().slice(0, 50) : undefined,
    since,
    until,
    bbox: parseBbox(input.bbox),
    limit: parseLimit(input.limit),
    kinds: parseKinds(input.kinds),
    includeDevices: input.includeDevices === undefined || input.includeDevices === null
      ? undefined
      : input.includeDevices !== false && input.includeDevices !== 'false',
    forecasts: parseForecasts(input.forecasts),
  };
}

function fail(res, err, fallback) {
  if (err && err.status === 400) {
    return sendError(res, Object.assign(err, { code: err.code || 'VALIDATION_ERROR' }), 400);
  }
  logger.error(`[Interpretation] ${fallback}`, { error: err && err.message });
  return sendError(res, Object.assign(new Error(fallback), { code: 'INTERNAL_ERROR' }), 500);
}

// Deterministic, evidence-backed findings over the persisted DB.
router.get('/findings', async (req, res) => {
  try {
    const selection = selectionFrom(req.query);
    res.json(await interpretation.buildFindings(selection));
  } catch (err) {
    fail(res, err, 'Interpretation findings unavailable');
  }
});

// Same engine with a JSON body: filters plus optional ForecastResult objects
// to interpret. Raw evidence rows are deliberately NOT accepted from clients.
router.post('/findings', async (req, res) => {
  try {
    const selection = selectionFrom(req.body || {});
    res.json(await interpretation.buildFindings(selection));
  } catch (err) {
    fail(res, err, 'Interpretation findings unavailable');
  }
});

// Decision support: findings grouped into investigate / collect more evidence
// / no action needed. Never turns every finding into an action.
router.get('/decision-support', async (req, res) => {
  try {
    const selection = selectionFrom(req.query);
    res.json(await interpretation.buildDecisionSupport(selection));
  } catch (err) {
    fail(res, err, 'Decision support unavailable');
  }
});

// Interpret one ForecastResult (contract §3) against the latest matching
// observation when one exists. The forecast is labelled with its model kind:
// external provider forecasts are never mixed with internal PERN models.
router.post('/forecast', async (req, res) => {
  try {
    const body = req.body || {};
    const raw = body.forecast && typeof body.forecast === 'object' ? body.forecast : body;
    const forecast = interpretation.normalizeForecast(raw);
    const observed = await interpretation.findLatestObservation(forecast.variable);
    const result = interpretation.interpretForecast(raw, { observed });
    res.json({
      generatedAt: new Date().toISOString(),
      schema_version: SCHEMA_VERSION,
      observed,
      benchmark_status: interpretation.benchmarkStatus(forecast),
      interpretation: result,
    });
  } catch (err) {
    fail(res, err, 'Forecast interpretation failed');
  }
});

// Grounded narration of an existing interpretation. Rate-limited because it
// may call an LLM; the deterministic interpretation is unchanged and the
// narrative is rejected if it introduces numbers absent from the evidence.
router.post('/narrate', rateLimiter(60000, 15), async (req, res) => {
  try {
    const raw = req.body?.interpretation && typeof req.body.interpretation === 'object'
      ? req.body.interpretation
      : req.body;
    if (!raw || typeof raw !== 'object' || typeof raw.finding !== 'string') {
      throw badRequest('an interpretation object with a finding is required');
    }
    const narration = await interpretation.narrateInterpretation(raw);
    res.json({
      generatedAt: new Date().toISOString(),
      schema_version: SCHEMA_VERSION,
      deterministic_interpretation: raw,
      narration,
    });
  } catch (err) {
    fail(res, err, 'Interpretation narration failed');
  }
});

// Contract/legend for the frontend: one consistent shape across domains.
router.get('/schema', (req, res) => {
  res.json({
    schema_version: SCHEMA_VERSION,
    contract: 'InterpretationResult',
    contract_path: 'docs/intelligence/CONTRACTS.md',
    shape: ['finding', 'evidence', 'context', 'method', 'uncertainty', 'limitations', 'next_steps', 'confidence_state'],
    extensions: {
      domain: interpretation.DOMAINS.filter((d) => d !== 'cross'),
      kind: interpretation.FINDING_KINDS,
      forecast_fields: {
        model: '{ id, version, kind }',
        benchmark_status: 'beats_baseline|matches_baseline|worse_than_baseline|unvalidated|unavailable',
      },
    },
    evidence_entry: {
      ref: 'table:id or reproducible aggregate query',
      value: 'number',
      unit: 'string (may be empty when the source record carries no unit)',
      source: 'human-readable source label incl. class in parentheses',
      time: 'ISO|null (observation time reference)',
      evidence_class: 'structured provenance class key (see evidence_classes)',
      observed_at: 'ISO|null observation time',
      retrieved_at: 'ISO|null retrieval time when the row carries one',
      geo_scope: 'persisted geospatial scope when known',
    },
    grounding_audit: 'Every finding carries evidence_grounding {warnings, blocking, evidence_classes}. Blocking issues (simulated rows cited as measurement evidence, or a provenance claim in the finding unsupported by the cited classes) withhold the finding as insufficient_evidence; warnings (unknown provenance, missing time/unit) cap verified at provisional.',
    evidence_classes: interpretation.EVIDENCE_CLASSES,
    uncertainty_levels: interpretation.UNCERTAINTY_LEVELS,
    confidence_states: interpretation.CONFIDENCE_STATES,
    domains: interpretation.DOMAINS,
    domain_rules: Object.fromEntries(
      Object.entries(interpretation.DOMAIN_RULES).map(([key, rule]) => [key, {
        label: rule.label,
        parameters: rule.params,
        absolute_change_floors: rule.minAbsChange,
        relative_change_floor: rule.minRelChange,
        anomaly_z_threshold: rule.zThreshold,
        staleness_budget_days: rule.staleDays,
      }]),
    ),
    policies: {
      numeric_claims: 'Every number in finding/method/uncertainty.note/limitations/next_steps must also appear in evidence values or units.',
      context: 'context.geo and context.time are references (place and time), not quantitative claims.',
      provenance: 'Evidence classes are never interchangeable: model products, forecasts, predictions, virtual estimates and AI interpretations are not measurements.',
      forecast: 'Forecasts are model output. Unvalidated or weak forecasts stay provisional and never become recommendations.',
      simulated: 'is_simulated records are excluded from every measurement finding.',
      grounding: 'Provenance claims in finding prose must match the structured evidence_class values cited; unsupported claims are withheld, and narration is refused for supplied interpretations that are themselves unbacked or evidence-free.',
    },
  });
});

module.exports = router;
