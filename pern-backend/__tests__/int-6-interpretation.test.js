/**
 * Subagent 6 - Environmental Interpretation & Decision Intelligence.
 *
 * Deterministic tests use an injected query runner (fixture rows shaped like
 * external_readings / sensor_readings / global_data_sources) so every finding
 * is reproducible. One live test runs against the real isolated database when
 * it is reachable and only asserts contract properties + evidence resolvability,
 * never values that depend on the current dataset.
 *
 * LLM calls are always mocked; no provider key or network is used.
 */

import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import express from 'express';
import request from 'supertest';

const interp = require('../services/environmental-interpretation');
const llmClient = require('../services/llm-client');
const aiCopilot = require('../services/ai-copilot');
const aiService = require('../services/ai-service');
const chatbot = require('../routes/chatbot');
const db = require('../db');
const { pool } = require('../models/connection');
const router = require('../routes/interpretation');

/* ------------------------------------------------------------------ fixtures */

const NOW = '2026-12-20T00:00:00.000Z';
const HOUR = 3600000;
const hoursBefore = (h) => new Date(Date.parse(NOW) - h * HOUR).toISOString();

function extRow(id, source, parameters, time, overrides = {}) {
  return {
    id,
    source_type: source,
    source_id: `${source}-${id}`,
    timestamp: time,
    parameters,
    data_quality: 0.8,
    provenance: 'external_observation',
    latitude: null,
    longitude: null,
    geo_scope: 'regional',
    station_id: null,
    station_name: null,
    observed_at: time,
    retrieved_at: time,
    time_precision: 'instant',
    is_simulated: false,
    ...overrides,
  };
}

function deviceRow(id, deviceId, sensors, time) {
  return {
    id, device_id: deviceId, sensors,
    created_at: time, provenance: 'measured', source_type: 'measured',
    quality_status: 'valid', data_quality: 0.9,
    latitude: 30.05, longitude: 31.2,
    observed_at: time, event_ts: time,
  };
}

function buildFixture() {
  const external = [];
  let id = 1;

  // CAMS regional pm25 series: a clear recent rise.
  [10, 11, 12, 13, 14, 15, 40, 42, 44].forEach((value, i) => {
    external.push(extRow(id++, 'cams', { pm25: { value, unit: 'ug/m3' } }, hoursBefore(8 - i)));
  });

  // Satellite station series with a late spike (baseline has real variance).
  [10, 12, 9, 11, 13, 10, 12, 9, 11, 13, 10, 40].forEach((value, i) => {
    external.push(extRow(id++, 'sentinel_5p', { pm25: { value, unit: 'ug/m3' } }, hoursBefore(11 - i)));
  });

  // Two stations of the same network, same parameter, same time window.
  external.push(extRow(id++, 'waqi', { pm25: { value: 35, unit: 'ug/m3' } }, hoursBefore(1), {
    geo_scope: 'station', station_id: 'STA-A', station_name: 'Cairo-A',
    latitude: 30.05, longitude: 31.2,
  }));
  external.push(extRow(id++, 'waqi', { pm25: { value: 70, unit: 'ug/m3' } }, hoursBefore(1), {
    geo_scope: 'station', station_id: 'STA-B', station_name: 'Giza-B',
    latitude: 30.1, longitude: 31.1,
  }));

  // Stale satellite source: latest observation 8 days before NOW.
  [0, 1, 2].forEach((i) => {
    external.push(extRow(id++, 'nasa_firms', { brightness: { value: 330 + i, unit: 'K' } }, hoursBefore(200 - i)));
  });

  // Simulated record: must never feed a measurement finding.
  external.push(extRow(id++, 'openaq', { pm25: { value: 999, unit: 'ug/m3' } }, hoursBefore(1), {
    is_simulated: true, provenance: 'simulated',
  }));

  // Unknown geospatial scope on a majority of records.
  [20, 21, 22, 23, 24].forEach((value, i) => {
    external.push(extRow(id++, 'power', { temperature: { value, unit: 'C' } }, hoursBefore(5 - i), {
      geo_scope: 'unknown',
    }));
  });

  // Declining reported quality.
  [0.9, 0.9, 0.9, 0.3, 0.3, 0.3].forEach((quality, i) => {
    external.push(extRow(id++, 'sensor_community', { pm10: { value: 10 + i, unit: 'ug/m3' } }, hoursBefore(6 - i), {
      data_quality: quality, geo_scope: 'station', station_id: 'SC-1',
    }));
  });

  // Long station history (three weeks) so the historical-shift rule can run.
  [50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 80, 82, 84].forEach((value, i) => {
    external.push(extRow(id++, 'openaq', { pm25: { value, unit: 'ug/m3' } }, hoursBefore(24 * 20 - i * 24), {
      geo_scope: 'station', station_id: 'LONG-1', station_name: 'Long-record station',
    }));
  });

  const device = [5, 6, 5, 6, 5, 6, 20, 22].map((value, i) =>
    deviceRow(500 + i, 'dev-1', { pm25: value, hum: 50 }, hoursBefore(8 - i)));

  const registry = [
    { id: 1, name: 'WAQI', type: 'govt', country: 'Egypt', active: true, last_fetch: hoursBefore(24 * 10) },
    { id: 2, name: 'Retired satellite', type: 'satellite', country: null, active: false, last_fetch: hoursBefore(48) },
    { id: 3, name: 'Fresh source', type: 'nwp', country: null, active: true, last_fetch: hoursBefore(1) },
  ];

  return { external, device, registry };
}

function fakeQueryRunner(fixture = buildFixture()) {
  const calls = [];
  const fn = async (sql, params = []) => {
    calls.push({ sql, params });
    if (/FROM external_readings/.test(sql)) return { rows: fixture.external };
    if (/FROM sensor_readings/.test(sql)) return { rows: fixture.device };
    if (/FROM global_data_sources/.test(sql)) return { rows: fixture.registry };
    throw new Error(`unexpected SQL in test: ${sql}`);
  };
  fn.calls = calls;
  return fn;
}

function forecast(overrides = {}) {
  return {
    task: 'temperature',
    variable: 'temperature',
    unit: 'C',
    horizon: 1,
    issued_at: '2026-12-20T00:00:00.000Z',
    model: { id: 'pern-forecast', version: '1', kind: 'learned' },
    center: 24.1,
    lower: 22.8,
    upper: 25.4,
    baseline: { name: 'persistence', value: 23 },
    metrics: { mae: 1.8, rmse: 2.2, mase: 0.8 },
    status: 'ok',
    limitations: [],
    ...overrides,
  };
}

function app() {
  const a = express();
  a.use(express.json());
  a.use('/api/interpretation', router);
  return a;
}

afterEach(() => {
  interp.resetQueryRunner();
  interp.resetDigestCache();
});

/* ------------------------------------------------------------------- classes */

describe('evidence provenance classes', () => {
  it('never conflates measurements, satellite products, models, forecasts and predictions', () => {
    const cls = (row) => interp.classifyExternalRow(row);
    expect(cls({ source_type: 'waqi', geo_scope: 'station' })).toBe('physical_observation');
    expect(cls({ source_type: 'sentinel_5p', geo_scope: 'regional' })).toBe('satellite_derived');
    expect(cls({ source_type: 'cams', geo_scope: 'regional' })).toBe('regional_model');
    expect(cls({ source_type: 'power', geo_scope: 'regional' })).toBe('regional_model');
    expect(cls({ source_type: 'open_meteo', geo_scope: 'regional' })).toBe('external_forecast');
    expect(cls({ source_type: 'virtual_sensor', geo_scope: 'point' })).toBe('virtual_sensor_estimate');
    expect(cls({ source_type: 'ai_briefing' })).toBe('ai_interpretation');
    expect(cls({ source_type: 'cams', is_simulated: true })).toBe('simulated');
  });

  it('classifies forecasts by declared model kind, not by optimism', () => {
    expect(interp.classifyForecast({ model: { kind: 'learned' } })).toBe('internal_prediction');
    expect(interp.classifyForecast({ model: { kind: 'external' } })).toBe('external_forecast');
    expect(interp.classifyForecast({ model: { kind: 'baseline' } })).toBe('deterministic_calculation');
    expect(interp.classifyForecast({})).toBe('unknown');
  });

  it('maps variables to domain-specific rules without forcing identical thresholds', () => {
    expect(interp.domainForParam('pm25', 'cams')).toBe('air');
    expect(interp.domainForParam('temperature', 'power')).toBe('weather');
    expect(interp.domainForParam('ph', 'sensor_readings')).toBe('water');
    expect(interp.domainForParam('ndvi', 'sentinel_5p')).toBe('land');
    const air = interp.thresholdFor('pm25');
    const temp = interp.thresholdFor('temperature');
    const ph = interp.thresholdFor('ph');
    expect(air.minAbs).not.toBe(temp.minAbs);
    expect(ph.minAbs).toBeGreaterThan(0);
  });
});

/* ------------------------------------------------------------------ findings */

describe('findings engine (fixture evidence)', () => {
  it('emits only findings backed by a real event, never generic alerts', async () => {
    interp.setQueryRunner(fakeQueryRunner({ external: [], device: [], registry: [] }));
    const empty = await interp.buildFindings({ now: NOW });
    expect(empty.interpretations).toEqual([]);
    expect(empty.summary.returned).toBe(0);
  });

  it('does not report a change or anomaly for a constant series', async () => {
    const external = Array.from({ length: 8 }, (_, i) =>
      extRow(i + 1, 'cams', { pm25: { value: 20, unit: 'ug/m3' } }, hoursBefore(8 - i)));
    interp.setQueryRunner(fakeQueryRunner({ external, device: [], registry: [] }));
    const result = await interp.buildFindings({ now: NOW });
    expect(result.interpretations.filter((i) => i.kind === 'change')).toEqual([]);
    expect(result.interpretations.filter((i) => i.kind === 'unusual_pattern')).toEqual([]);
  });

  it('produces contract-shaped interpretations for change, anomaly, geography, availability and quality', async () => {
    interp.setQueryRunner(fakeQueryRunner());
    const result = await interp.buildFindings({ now: NOW, limit: 100 });
    expect(result.interpretations.length).toBeGreaterThan(0);

    const kinds = new Set(result.interpretations.map((i) => i.kind));
    expect(kinds.has('change')).toBe(true);
    expect(kinds.has('unusual_pattern')).toBe(true);
    expect(kinds.has('geographic_difference')).toBe(true);
    expect(kinds.has('source_availability')).toBe(true);
    expect(kinds.has('data_quality')).toBe(true);
    expect(kinds.has('historical_shift')).toBe(true);

    for (const i of result.interpretations) {
      for (const key of ['finding', 'evidence', 'context', 'method', 'uncertainty', 'limitations', 'next_steps', 'confidence_state']) {
        expect(i).toHaveProperty(key);
      }
      expect(Array.isArray(i.evidence)).toBe(true);
      expect(i.evidence.length).toBeGreaterThan(0);
      expect(interp.CONFIDENCE_STATES).toContain(i.confidence_state);
      expect(interp.UNCERTAINTY_LEVELS).toContain(i.uncertainty.level);
      expect(i.context.geo).toBeTruthy();
      expect(i.context.time).toBeTruthy();
      // The contract's core invariant: no interpretive number outside evidence.
      expect(interp.evidenceViolations(i)).toEqual([]);
    }
  });

  it('attaches inspectable refs (table:id or reproducible aggregate) to every evidence entry', async () => {
    interp.setQueryRunner(fakeQueryRunner());
    const result = await interp.buildFindings({ now: NOW, limit: 30 });
    for (const i of result.interpretations) {
      for (const e of i.evidence) {
        expect(typeof e.ref).toBe('string');
        expect(e.ref.length).toBeGreaterThan(3);
        expect(e.ref).toMatch(/^(external_readings|sensor_readings|global_data_sources|derived|forecast|nasa_firms)/);
        expect(typeof e.source).toBe('string');
      }
    }
  });

  it('never cites a simulated record as measurement evidence', async () => {
    interp.setQueryRunner(fakeQueryRunner());
    const result = await interp.buildFindings({ now: NOW, limit: 100 });
    const simulatedId = 27; // assigned by buildFixture ordering: the is_simulated openaq row
    const refs = result.interpretations.flatMap((i) => i.evidence.map((e) => e.ref));
    expect(refs).not.toContain(`external_readings:${simulatedId}`);
    const simFinding = result.interpretations.find((i) => /simulated/.test(i.finding));
    expect(simFinding).toBeTruthy();
    expect(simFinding.confidence_state).toBe('verified');
  });

  it('filters by domain while keeping cross-domain facts', async () => {
    interp.setQueryRunner(fakeQueryRunner());
    const result = await interp.buildFindings({ now: NOW, domain: 'air', limit: 100 });
    expect(result.interpretations.length).toBeGreaterThan(0);
    for (const i of result.interpretations) expect(['air', 'cross']).toContain(i.domain);
    expect(result.interpretations.some((i) => i.domain === 'events')).toBe(false);
  });

  it('does not turn verified facts into actions in decision support', async () => {
    interp.setQueryRunner(fakeQueryRunner());
    const ds = await interp.buildDecisionSupport({ now: NOW, limit: 100 });
    for (const item of ds.decision_support.no_action_needed) {
      expect(typeof item).toBe('string');
    }
    for (const item of ds.decision_support.investigate) {
      expect(item.next_steps.length).toBeGreaterThan(0);
      expect(item.evidence_refs.length).toBeGreaterThan(0);
      // Investigations, not actuator commands.
      expect(item.next_steps.join(' ')).not.toMatch(/turn on|switch on|activate|set .* to/i);
    }
  });
});

/* ------------------------------------------------------------------ forecasts */

describe('forecast interpretation', () => {
  it('labels an internal prediction with model identity in evidence and a provisional state', () => {
    const r = interp.interpretForecast(forecast());
    expect(r.finding).toMatch(/internal PERN prediction/);
    expect(r.confidence_state).toBe('provisional');
    expect(r.evidence.map((e) => e.source).join(' ')).toContain('pern-forecast');
    expect(interp.evidenceViolations(r)).toEqual([]);
    // Benchmark status is explicit, never implied by the model's own claim.
    expect(interp.benchmarkStatus(interp.normalizeForecast(forecast()))).toBe('beats_baseline');
  });

  it('keeps an unvalidated forecast uncertain instead of confident', () => {
    const raw = forecast({ metrics: {}, lower: null, upper: null });
    const r = interp.interpretForecast(raw);
    expect(interp.benchmarkStatus(interp.normalizeForecast(raw))).toBe('unvalidated');
    expect(r.confidence_state).toBe('provisional');
    expect(r.uncertainty.level).toBe('unknown');
    expect(r.limitations.join(' ')).toMatch(/unvalidated/);
    expect(r.next_steps.join(' ')).toMatch(/experimental/);
  });

  it('marks an unavailable forecast as insufficient evidence and makes no recommendation', () => {
    const r = interp.interpretForecast(forecast({ status: 'unavailable', center: null, lower: null, upper: null, metrics: {} }));
    expect(r.confidence_state).toBe('insufficient_evidence');
    expect(r.finding).toMatch(/not usable/);
    expect(r.next_steps.join(' ')).not.toMatch(/turn on|switch|activate/i);
  });

  it('keeps external forecasts labelled external, never PERN predictions', () => {
    const r = interp.interpretForecast(forecast({ model: { id: 'gfs', version: 'x', kind: 'external' } }));
    expect(r.finding).toMatch(/external forecast/);
    expect(r.finding).not.toMatch(/internal PERN prediction/);
    expect(r.limitations.join(' ')).toMatch(/not a PERN prediction/);
  });

  it('rejects inconsistent intervals instead of silently repairing them', () => {
    expect(() => interp.normalizeForecast(forecast({ lower: 30, upper: 20 }))).toThrow(/lower/);
    expect(() => interp.normalizeForecast(forecast({ lower: null }))).toThrow(/together/);
    expect(() => interp.normalizeForecast(forecast({ center: 99 }))).toThrow(/inside/);
  });

  it('never invents a unit or a missing bound', () => {
    const r = interp.interpretForecast(forecast({ unit: undefined, lower: null, upper: null }));
    expect(r.finding).not.toMatch(/ug\/m3|µg\/m³|°C/);
    expect(r.evidence.some((e) => e.unit === 'ug/m3')).toBe(false);
  });

  it('carries model identity, benchmark status and predicted change as structured fields', () => {
    const r = interp.interpretForecast(forecast(), {
      observed: { ref: 'external_readings:1', value: 23.5, unit: 'C', source: 'waqi (physical observation)', time: '2026-12-19T23:00:00.000Z' },
    });
    expect(r.model).toEqual({ id: 'pern-forecast', version: '1', kind: 'learned' });
    expect(r.benchmark_status).toBe('beats_baseline');
    expect(r.finding).toMatch(/change versus baseline/);
    expect(r.finding).toMatch(/change versus latest observation/);
    expect(r.evidence.some((e) => e.ref.startsWith('derived:delta_vs_baseline'))).toBe(true);
    expect(r.evidence.some((e) => e.ref.startsWith('derived:delta_vs_observed'))).toBe(true);
    expect(interp.evidenceViolations(r)).toEqual([]);
  });

  it('interprets a forecast revision against the previous issue', () => {
    const first = forecast({ center: 20, lower: 18, upper: 22, issued_at: '2026-12-19T00:00:00.000Z' });
    const second = forecast({ center: 26, lower: 24, upper: 28, issued_at: '2026-12-20T00:00:00.000Z' });
    const r = interp.interpretForecast(second, { previous: interp.normalizeForecast(first) });
    expect(r.kind).toBe('forecast_revision');
    expect(r.finding).toMatch(/previous issued center/);
    expect(r.evidence.map((e) => e.ref).join(' ')).toContain('previous-center');
    expect(interp.evidenceViolations(r)).toEqual([]);
  });
});

/* --------------------------------------------------------------- numeric guard */

describe('evidence-consistency guard', () => {
  it('accepts generated interpretations and rejects an invented number', () => {
    const base = interp.interpretForecast(forecast());
    expect(interp.evidenceViolations(base)).toEqual([]);

    const fabricated = { ...base, finding: `${base.finding} Exposure risk is 87 percent.` };
    const violations = interp.evidenceViolations(fabricated);
    expect(violations).toContain('87');

    const enforced = interp.enforceEvidenceConsistency(fabricated);
    expect(enforced.withheld).toBe(true);
    expect(enforced.result.confidence_state).toBe('insufficient_evidence');
    expect(enforced.result.finding).toMatch(/withheld/);
    expect(interp.evidenceViolations(enforced.result)).toEqual([]);
  });

  it('ignores identifier digits and ISO timestamps but not quantities', () => {
    expect(interp.numericTokens('pm25 and no2 at 2026-12-20T00:00:00.000Z')).toEqual([]);
    expect(interp.numericTokens('rose 12.5 ug/m3')).toContain('12.5');
  });
});

/* ---------------------------------------------------------------- AI narration */

describe('grounded narration (mocked LLM)', () => {
  const realCallJSON = llmClient.callJSON;
  afterEach(() => { llmClient.callJSON = realCallJSON; });

  it('accepts a narrative whose numbers already exist in the evidence', async () => {
    llmClient.callJSON = async () => ({
      data: { summary: 'The forecast center is 24.1 C with an interval of 22.8 to 25.4.', next_steps: ['Compare with the latest observation.'] },
      meta: { error: null, model: 'mock-model' },
    });
    const out = await interp.narrateInterpretation(interp.interpretForecast(forecast()));
    expect(out.accepted).toBe(true);
    expect(out.provenance).toBe('ai_interpretation');
    expect(out.summary).toContain('24.1');
  });

  it('rejects a narrative that invents a number and keeps the deterministic finding', async () => {
    llmClient.callJSON = async () => ({
      data: { summary: 'The forecast center is 24.1 C and the confidence is 96 percent.', next_steps: [] },
      meta: { error: null, model: 'mock-model' },
    });
    const out = await interp.narrateInterpretation(interp.interpretForecast(forecast()));
    expect(out.accepted).toBe(false);
    expect(out.summary).toBeNull();
    expect(out.reason).toMatch(/numbers/);
  });

  it('degrades honestly when the LLM is unavailable', async () => {
    llmClient.callJSON = async () => ({ data: null, meta: { error: 'OPENROUTER_API_KEY not configured', model: null } });
    const out = await interp.narrateInterpretation(interp.interpretForecast(forecast()));
    expect(out.available).toBe(false);
    expect(out.accepted).toBe(false);
    expect(out.reason).toContain('not configured');
  });
});

/* ------------------------------------------------------------- AI grounding */

describe('AI grounding additions', () => {
  it('labels external evidence with provenance classes in the copilot prompt', () => {
    const text = aiCopilot.externalEvidencePrompt([
      { source: 'cams', source_class: 'regional_model', geo_scope: 'regional', observed_date: '2026-12-05', parameters: [{ name: 'pm25', value: 51, unit: 'ug/m3' }] },
      { source: 'waqi', source_class: 'physical_observation', geo_scope: 'station', parameters: [{ name: 'pm25', value: 42, unit: 'ug/m3' }] },
    ]);
    expect(text).toContain('[regional_model]');
    expect(text).toContain('[physical_observation]');
    expect(text).toContain('not interchangeable');
    expect(text).toContain('pm25=51 ug/m3');
  });

  it('renders persisted external evidence in the chatbot system prompt with class labels', () => {
    const prompt = aiService.buildSystemPrompt({
      pm25: 12,
      live: {
        externalEvidence: [{
          source: 'sentinel_5p', source_class: 'satellite_derived', geo_scope: 'regional',
          observed_date: '2026-12-05', parameters: [{ name: 'no2', value: 40, unit: 'ppb' }],
        }],
      },
    });
    expect(prompt).toContain('[satellite_derived]');
    expect(prompt).toContain('never present a forecast, model output or estimate as a measurement');
    expect(prompt).toContain('PM2.5: 12');
  });

  it('lets only the server decide to load external evidence into live context', async () => {
    const realBuild = aiCopilot.buildLiveContext;
    const calls = [];
    aiCopilot.buildLiveContext = async (input) => { calls.push(input); return {}; };
    try {
      await chatbot.withLiveContext({ deviceId: 'd1', includeExternal: false });
      expect(calls[0].includeExternal).toBeUndefined();
      await chatbot.withLiveContext({ deviceId: 'd1' }, { includeExternal: true });
      expect(calls[1].includeExternal).toBe(true);
      expect(calls[1].deviceId).toBe('d1');
    } finally {
      aiCopilot.buildLiveContext = realBuild;
    }
  });

  it('gathers external evidence only when the AI path asks for it', async () => {
    const realDigest = interp.latestEvidenceDigest;
    const realGetRecent = db.getRecentReadings;
    let called = 0;
    interp.latestEvidenceDigest = async () => { called += 1; return []; };
    db.getRecentReadings = async () => [];
    try {
      await aiCopilot.gatherContext({});
      expect(called).toBe(0);
      await aiCopilot.gatherContext({ includeExternal: true });
      expect(called).toBe(1);
    } finally {
      interp.latestEvidenceDigest = realDigest;
      db.getRecentReadings = realGetRecent;
    }
  });
});

/* --------------------------------------------------------------------- routes */
describe('interpretation routes (mounted at /api/interpretation)', () => {
  it('GET /schema documents the contract, classes, domains and policies', async () => {
    const res = await request(app()).get('/api/interpretation/schema');
    expect(res.status).toBe(200);
    expect(res.body.contract).toBe('InterpretationResult');
    expect(res.body.shape).toContain('confidence_state');
    expect(Object.keys(res.body.evidence_classes)).toEqual(expect.arrayContaining(['physical_observation', 'satellite_derived', 'regional_model', 'external_forecast', 'internal_prediction', 'virtual_sensor_estimate', 'deterministic_calculation', 'ai_interpretation']));
    expect(res.body.domains).toEqual(expect.arrayContaining(['air', 'weather', 'events', 'land', 'water', 'agriculture']));
    expect(res.body.policies.numeric_claims).toMatch(/evidence/);
  });

  it('GET /findings returns the engine result and validates input', async () => {
    interp.setQueryRunner(fakeQueryRunner());
    const ok = await request(app()).get('/api/interpretation/findings?limit=5');
    expect(ok.status).toBe(200);
    expect(Array.isArray(ok.body.interpretations)).toBe(true);
    expect(ok.body.interpretations.length).toBeLessThanOrEqual(5);

    const badDomain = await request(app()).get('/api/interpretation/findings?domain=magic');
    expect(badDomain.status).toBe(400);
    expect(badDomain.body.success).toBe(false);

    const badTime = await request(app()).get('/api/interpretation/findings?since=not-a-date');
    expect(badTime.status).toBe(400);
  });

  it('POST /forecast interprets a ForecastResult and returns benchmark status', async () => {
    interp.setQueryRunner(fakeQueryRunner());
    const res = await request(app())
      .post('/api/interpretation/forecast')
      .send({ forecast: forecast() });
    expect(res.status).toBe(200);
    expect(res.body.benchmark_status).toBe('beats_baseline');
    expect(res.body.interpretation.confidence_state).toBe('provisional');
  });

  it('POST /forecast rejects malformed forecasts with a canonical 400', async () => {
    const res = await request(app()).post('/api/interpretation/forecast').send({ forecast: { center: 'hot' } });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('POST /narrate returns the deterministic interpretation plus a guarded narrative', async () => {
    const realCallJSON = llmClient.callJSON;
    llmClient.callJSON = async () => ({ data: { summary: 'Center 24.1 C.', next_steps: [] }, meta: { error: null, model: 'mock' } });
    try {
      const interpretation = interp.interpretForecast(forecast());
      const res = await request(app()).post('/api/interpretation/narrate').send({ interpretation });
      expect(res.status).toBe(200);
      expect(res.body.deterministic_interpretation.finding).toBe(interpretation.finding);
      expect(res.body.narration.accepted).toBe(true);
    } finally {
      llmClient.callJSON = realCallJSON;
    }
  });
});

/* ------------------------------------------------------------------- live DB */

describe('real persisted database evidence (live, skipped when unavailable)', () => {
  let dbAvailable = false;
  beforeAll(async () => {
    try {
      await pool.query('SELECT 1');
      dbAvailable = true;
    } catch {
      dbAvailable = false;
    }
  });

  it('builds guarded interpretations whose record refs resolve in the database', async () => {
    if (!dbAvailable) return;
    const result = await interp.buildFindings({ limit: 10, evidenceLimit: 2000 });
    expect(Array.isArray(result.interpretations)).toBe(true);
    for (const i of result.interpretations) {
      expect(interp.evidenceViolations(i)).toEqual([]);
      for (const e of i.evidence) {
        const m = /^(external_readings|sensor_readings|global_data_sources):(\d+)$/.exec(e.ref);
        if (!m) continue;
        const table = m[1];
        const id = Number(m[2]);
        const { rows } = await pool.query(`SELECT id FROM ${table} WHERE id = $1`, [id]);
        expect(rows.length).toBe(1);
      }
    }
  });
});