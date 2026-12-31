/**
 * W5 — evidence grounding: structured provenance on evidence entries,
 * provenance-claim audit (blocking simulated/unsupported claims, capping
 * verified on missing class/time/unit), and narration refusal for supplied
 * interpretations that are themselves unbacked. Deterministic; no DB/LLM.
 */
import { describe, it, expect, afterEach } from 'vitest';
import request from 'supertest';
import express from 'express';

const interp = require('../services/environmental-interpretation');
const router = require('../routes/interpretation');

afterEach(() => interp.resetQueryRunner());

function forecast(overrides = {}) {
  return {
    task: 'temperature', variable: 'temperature', unit: 'C', horizon: 1,
    issued_at: '2026-12-20T00:00:00.000Z',
    model: { id: 'pern-forecast', version: '1', kind: 'learned' },
    center: 24.1, lower: 22.8, upper: 25.4,
    baseline: { name: 'persistence', value: 23 },
    metrics: { mae: 1.8, rmse: 2.2, mase: 0.8 },
    status: 'ok', limitations: [],
    ...overrides,
  };
}

function runner(rows) {
  return async (sql) => {
    if (/FROM external_readings/.test(sql)) return { rows: rows.external || [] };
    if (/FROM sensor_readings/.test(sql)) return { rows: rows.device || [] };
    if (/FROM global_data_sources/.test(sql)) return { rows: rows.registry || [] };
    if (/FROM external_readings/.test(sql)) return { rows: [] };
    return { rows: [] };
  };
}

describe('W5 structured provenance on evidence entries', () => {
  it('forecast evidence carries evidence_class, observed_at and unit per entry', () => {
    const r = interp.interpretForecast(forecast(), {
      observed: { ref: 'external_readings:9', value: 23.5, unit: 'C', source: 'waqi (physical observation (in-situ measurement))', time: '2026-12-19T23:00:00.000Z', evidence_class: 'physical_observation' },
    });
    for (const e of r.evidence) {
      expect(interp.CLASS_KEYS).toContain(e.evidence_class);
      expect(e).toHaveProperty('observed_at');
    }
    expect(r.evidence.find((e) => e.ref === 'external_readings:9').evidence_class).toBe('physical_observation');
    expect(r.evidence_grounding.blocking).toEqual([]);
    expect(interp.evidenceViolations(r)).toEqual([]);
  });

  it('findings from persisted rows cite class/time/unit structurally (fixture runner)', async () => {
    const external = [];
    let id = 1;
    for (let i = 0; i < 9; i++) {
      external.push({
        id: id++, source_type: 'waqi', source_id: `w${i}`, timestamp: new Date(Date.parse('2026-12-20T00:00:00Z') - (8 - i) * 3600000).toISOString(),
        parameters: { pm25: { value: [10, 11, 12, 13, 14, 15, 40, 42, 44][i], unit: 'ug/m3' } },
        data_quality: 0.9, provenance: 'external_observation', latitude: 30.05, longitude: 31.2,
        geo_scope: 'station', station_id: 'STA-1', station_name: 'Cairo-A',
        observed_at: new Date(Date.parse('2026-12-20T00:00:00Z') - (8 - i) * 3600000).toISOString(),
        retrieved_at: new Date(Date.parse('2026-12-20T00:00:00Z') - (7 - i) * 3600000).toISOString(),
        time_precision: 'instant', is_simulated: false,
      });
    }
    interp.setQueryRunner(runner({ external }));
    const out = await interp.buildFindings({ now: '2026-12-20T00:00:00.000Z', limit: 20 });
    const change = out.interpretations.find((i) => i.kind === 'change');
    expect(change).toBeTruthy();
    for (const e of change.evidence) {
      // The z-statistic entry is a deterministic calculation over the same
      // physical rows; every row-derived entry must be physical_observation.
      if (/^derived:z\(/.test(e.ref)) {
        expect(e.evidence_class).toBe('deterministic_calculation');
        continue;
      }
      expect(e.evidence_class).toBe('physical_observation');
      expect(e.observed_at).toBeTruthy();
      expect(e.unit).toBe('ug/m3');
    }
    const anchor = change.evidence.find((e) => /^external_readings:\d+$/.test(e.ref));
    expect(anchor.retrieved_at).toBeTruthy();
    expect(anchor.geo_scope).toBe('station');
    expect(out.summary.grounding_blocked).toBe(0);
  });
});

describe('W5 grounding audit', () => {
  const base = {
    finding: 'Air: pm25 measured value is 12 ug/m3.',
    evidence: [{ ref: 'external_readings:1', value: 12, unit: 'ug/m3', source: 'waqi (physical observation (in-situ measurement))', time: '2026-01-01T00:00:00.000Z' }],
    context: { geo: 'station', time: '2026-01-01' },
    method: 'window mean', uncertainty: { level: 'low', note: 'ok' },
    limitations: [], next_steps: [], confidence_state: 'verified', domain: 'air', kind: 'change',
  };

  it('parses class from legacy source strings and passes a supported claim', () => {
    const audit = interp.auditEvidenceGrounding(base);
    expect(audit.blocking).toEqual([]);
    expect(audit.evidence_classes).toContain('physical_observation');
  });

  it('blocks a measurement claim over regional-model evidence', () => {
    const bad = { ...base, evidence: [{ ref: 'external_readings:1', value: 12, unit: 'ug/m3', source: 'cams (regional model / reanalysis)', time: '2026-01-01T00:00:00.000Z', evidence_class: 'regional_model' }] };
    const out = interp.applyGroundingAudit(bad);
    expect(out.withheld).toBe(true);
    expect(out.audit.blocking).toContain('unsupported_measurement_claim');
    expect(out.result.confidence_state).toBe('insufficient_evidence');
    expect(out.result.finding).not.toContain('12');
    expect(interp.evidenceViolations(out.result)).toEqual([]);
  });

  it('blocks simulated rows cited as measurement evidence (non data_quality)', () => {
    const bad = { ...base, finding: 'Air: pm25 is 12 ug/m3.', evidence: [{ ref: 'external_readings:2', value: 12, unit: 'ug/m3', source: 'x simulated rows', time: '2026-01-01T00:00:00.000Z', evidence_class: 'simulated' }] };
    const out = interp.applyGroundingAudit(bad);
    expect(out.withheld).toBe(true);
    expect(out.audit.blocking).toContain('simulated_cited_as_evidence');
  });

  it('caps verified at provisional when entries lack time/unit/class', () => {
    const thin = { ...base, finding: 'Air: pm25 value is 12.', evidence: [{ ref: 'external_readings:3', value: 12, unit: '', source: 'mystery source', time: null }] };
    const out = interp.applyGroundingAudit(thin);
    expect(out.withheld).toBe(false);
    expect(out.result.confidence_state).toBe('provisional');
    expect(out.audit.warnings).toEqual(expect.arrayContaining(['unknown_provenance', 'missing_observation_time', 'missing_unit']));
    expect(out.result.limitations.join(' ')).toMatch(/not verified/);
    expect(interp.evidenceViolations(out.result)).toEqual([]);
  });
});

describe('W5 narration refusal for untrusted supplied interpretations', () => {
  it('refuses when the supplied finding quotes numbers absent from its evidence', async () => {
    const fabricated = {
      finding: 'PM2.5 surged to 888 ug/m3.', method: 'window mean',
      uncertainty: { level: 'low', note: 'ok' }, limitations: [], next_steps: [],
      confidence_state: 'verified',
      evidence: [{ ref: 'external_readings:1', value: 12, unit: 'ug/m3', source: 'waqi (physical observation (in-situ measurement))', time: '2026-01-01T00:00:00.000Z' }],
    };
    let called = false;
    const out = await interp.narrateInterpretation(fabricated, {
      callJSON: async () => { called = true; return { data: { summary: 'surged', next_steps: [] }, meta: {} }; },
    });
    expect(called).toBe(false);
    expect(out.accepted).toBe(false);
    expect(out.summary).toBeNull();
    expect(out.unbacked_numbers).toContain('888');
  });

  it('refuses evidence-free and unsupported-claim interpretations', async () => {
    const empty = await interp.narrateInterpretation(
      { finding: 'Something changed.', method: 'x', uncertainty: { level: 'low', note: 'ok' }, limitations: [], evidence: [] },
      { callJSON: async () => ({ data: { summary: 'x', next_steps: [] }, meta: {} }) },
    );
    expect(empty.accepted).toBe(false);
    expect(empty.reason).toMatch(/no evidence/);

    const claim = await interp.narrateInterpretation(
      { finding: 'Satellite product shows 12 ug/m3.', method: 'x', uncertainty: { level: 'low', note: 'ok' }, limitations: [], evidence: [{ ref: 'external_readings:1', value: 12, unit: 'ug/m3', source: 'cams (regional model / reanalysis)', time: '2026-01-01T00:00:00.000Z', evidence_class: 'regional_model' }] },
      { callJSON: async () => ({ data: { summary: 'x', next_steps: [] }, meta: {} }) },
    );
    expect(claim.accepted).toBe(false);
    expect(claim.grounding_blocking).toContain('unsupported_satellite_claim');
  });

  it('still narrates a clean interpretation', async () => {
    const out = await interp.narrateInterpretation(interp.interpretForecast(forecast()), {
      callJSON: async () => ({ data: { summary: 'Center 24.1 C.', next_steps: [] }, meta: { model: 'mock' } }),
    });
    expect(out.accepted).toBe(true);
  });
});

describe('W5 schema documents grounding', () => {
  it('GET /schema exposes structured evidence fields and the grounding policy', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/interpretation', router);
    const res = await request(app).get('/api/interpretation/schema');
    expect(res.status).toBe(200);
    expect(res.body.evidence_entry.evidence_class).toMatch(/provenance/);
    expect(res.body.evidence_entry.observed_at).toMatch(/observation/);
    expect(res.body.grounding_audit).toMatch(/withhold/);
    expect(res.body.policies.grounding).toMatch(/structured evidence_class/);
  });
});
