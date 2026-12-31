// Phase 9 W4 — environmental analytics brief + contract completeness.
//
// Pure formatter tests (no DB), router tests with the service method
// stubbed (no DB, no server.js), and a real-DB route test that skips
// honestly when pern_clean_dev is unreachable (same pattern as int-5).

const express = require('express');
const request = require('supertest');

const analytics = require('../services/environmental-analytics');
const analyticsRouter = require('../routes/environmental-analytics');
const { pool } = require('../models/connection');

const app = express();
app.use('/api/environmental-analytics', analyticsRouter);

const DAY = 86400000;
const at = (iso) => analytics.parseTs(iso);
const dailyPoints = (values, start = '2026-01-01') => values.map((value, i) => ({
  t: new Date(at(start).getTime() + i * DAY), value, bucket: `d${i}`,
}));

function fakeInsight(overrides = {}) {
  return {
    kind: 'insight', indicator: 'environmental_insight', domain: 'air',
    source: 'sensor_community', variable: 'pm25', resolution: 'day',
    scope: { field_id: null, bbox: null, lat: 30, lon: 31 },
    period: { start: '2026-01-01T00:00:00.000Z', end: '2026-01-20T00:00:00.000Z' },
    unit: 'ug/m3', status: 'ok',
    findings: [
      { type: 'trend', title: 'Trend', statement: 'slope x', method: 'ols', n: 20, unit: 'ug/m3/day', status: 'ok', evidence: null, limitations: [] },
      { type: 'seasonal', title: 'Seasonal', statement: 'not computed', method: 'monthly', n: 20, unit: 'ug/m3', status: 'insufficient_data', evidence: null, limitations: [] },
    ],
    limitations: ['pack limitation'],
    evidence: { table: 'external_readings', count: 20 },
    components: {
      change_detection: {
        status: 'ok', value: 5, unit: 'ug/m3', method: 'pettitt_x',
        strata: [{
          group: { geo_scope: 'station', station_id: 's1', location: '30,31' },
          n_records: 20, n_buckets: 20,
          pettitt: { status: 'ok', detected: true, split_at: '2026-01-11T00:00:00.000Z', p: 0.01, median_before: 10, median_after: 15, median_difference: 5 },
          anomaly_runs: { status: 'ok', run_count: 1 },
        }],
      },
      missing_data: {
        status: 'ok', resolution: 'day', completeness: 0.95, missing_frac: 0.05,
        expected_buckets: 20, observed_buckets: 19, gap_count: 1, longest_gap: { start: '2026-01-05', end: '2026-01-05', buckets: 1 },
        n_valid: 20, n_invalid: 0, n_undated: 0, cadence: { regularity: 'regular' },
      },
    },
    ...overrides,
  };
}

describe('W4 formatEnvironmentalAnalyticsBrief (pure)', () => {
  it('separates ok main findings from unsupported supporting findings', () => {
    const brief = analytics.formatEnvironmentalAnalyticsBrief(fakeInsight());
    expect(brief.kind).toBe('environmental_analytics_brief');
    expect(brief.status).toBe('ok');
    expect(brief.main_findings).toHaveLength(1);
    expect(brief.main_findings[0].type).toBe('trend');
    expect(brief.supporting_findings).toHaveLength(1);
    expect(brief.supporting_findings[0].type).toBe('seasonal');
    expect(brief.finding_count).toBe(2);
    expect(brief.ok_finding_count).toBe(1);
    expect(brief.causal_claim).toBe(false);
    expect(brief.evidence.table).toBe('external_readings');
  });

  it('summarises change detection and missing data without inventing strata', () => {
    const brief = analytics.formatEnvironmentalAnalyticsBrief(fakeInsight());
    expect(brief.change_detection.strata_count).toBe(1);
    expect(brief.change_detection.detected).toBe(true);
    expect(brief.change_detection.detected_strata_count).toBe(1);
    expect(brief.change_detection.strata[0].pettitt.median_difference).toBe(5);
    expect(brief.change_detection.strata[0].anomaly_runs.run_count).toBe(1);
    expect(brief.missing_data.completeness).toBe(0.95);
    expect(brief.missing_data.gap_count).toBe(1);
    expect(brief.missing_data.cadence_regularity).toBe('regular');
  });

  it('is honest when no finding is supported', () => {
    const brief = analytics.formatEnvironmentalAnalyticsBrief(fakeInsight({
      findings: [{ type: 'trend', title: 'Trend', statement: 'no', method: 'm', n: 0, unit: '', status: 'insufficient_data', limitations: [] }],
      components: {},
    }));
    expect(brief.status).toBe('insufficient_data');
    expect(brief.main_findings).toEqual([]);
    expect(brief.reason).toMatch(/no supported findings/);
    expect(brief.change_detection).toBeNull();
    expect(brief.missing_data).toBeNull();
  });

  it('propagates incompatible status from the insight pack', () => {
    const brief = analytics.formatEnvironmentalAnalyticsBrief(fakeInsight({
      status: 'incompatible',
      findings: [{ type: 'incompatible', title: 'Inputs incompatible', statement: 'unit_missing: x', method: 'unit_gating', n: 3, unit: '', status: 'incompatible', limitations: [] }],
      components: {},
    }));
    expect(brief.status).toBe('incompatible');
    expect(brief.main_findings).toEqual([]);
    expect(brief.reason).toMatch(/unit_missing/);
  });

  it('handles a missing insight pack without throwing', () => {
    const brief = analytics.formatEnvironmentalAnalyticsBrief(null);
    expect(brief.status).toBe('insufficient_data');
    expect(brief.main_findings).toEqual([]);
    expect(brief.causal_claim).toBe(false);
  });
});

describe('W4 contract documents every mounted analytics route used by the brief', () => {
  it('lists /missing-data and /brief', () => {
    const paths = analytics.CONTRACT.endpoints.map((e) => e.path);
    expect(paths).toContain('/api/environmental-analytics/missing-data');
    expect(paths).toContain('/api/environmental-analytics/brief');
    expect(paths).toContain('/api/environmental-analytics/change-detection');
    expect(paths).toContain('/api/environmental-analytics/insight');
    const briefEntry = analytics.CONTRACT.endpoints.find((e) => e.path.endsWith('/brief'));
    expect(briefEntry.params.source).toBe('required');
    expect(briefEntry.response).toContain('causal_claim=false');
  });
});

describe('W4 GET /brief route (service stubbed)', () => {
  const original = analytics.environmentalBriefAnalysis;
  afterEach(() => { analytics.environmentalBriefAnalysis = original; });

  it('requires source and variable (400, not a fabricated brief)', async () => {
    const res = await request(app).get('/api/environmental-analytics/brief');
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('source');
  });

  it('rejects a bad window_days and a bad resolution with 400', async () => {
    const badWindow = await request(app).get('/api/environmental-analytics/brief?source=x&variable=pm25&window_days=99999');
    expect(badWindow.status).toBe(400);
    const badRes = await request(app).get('/api/environmental-analytics/brief?source=x&variable=pm25&resolution=fortnight');
    expect(badRes.status).toBe(400);
  });

  it('returns the brief envelope from the service', async () => {
    analytics.environmentalBriefAnalysis = async (args) => ({
      kind: 'environmental_analytics_brief', status: 'ok',
      source: args.source, variable: args.variable,
      main_findings: [], supporting_findings: [], causal_claim: false,
    });
    const res = await request(app).get('/api/environmental-analytics/brief?source=sensor_community&variable=pm25&resolution=day');
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('environmental_analytics_brief');
    expect(res.body.source).toBe('sensor_community');
  });
});

describe('W4 Pettitt parity fixture (shared shape with Python)', () => {
  it('detects a level shift in a 20-bucket daily series', () => {
    const pts = dailyPoints([...Array(10).fill(10), ...Array(10).fill(20)]);
    const r = analytics.pettittChangePoint(pts);
    expect(r.status).toBe('ok');
    expect(r.detected).toBe(true);
    expect(r.median_before).toBe(10);
    expect(r.median_after).toBe(20);
    expect(r.direction).toBe('increase_after_split');
  });

  it('refuses fewer than 12 buckets honestly', () => {
    const r = analytics.pettittChangePoint(dailyPoints([1, 2, 3, 4, 5]));
    expect(r.status).toBe('insufficient_data');
    expect(r.value).toBeNull();
    expect(r.n).toBe(5);
  });
});

describe('W4 GET /brief against the real evidence database (read-only)', () => {
  let dbReady = false;
  beforeAll(async () => {
    try { await pool.query('SELECT 1'); dbReady = true; } catch { dbReady = false; }
  });
  const itDb = (name, fn) => it(name, async () => {
    if (!dbReady) return expect(true).toBe(true); // documented skip when DB is down
    return fn();
  });

  itDb('brief for a present series returns a documented envelope', async () => {
    const res = await request(app).get('/api/environmental-analytics/brief?source=sensor_community&variable=pm25&resolution=day');
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('environmental_analytics_brief');
    expect(res.body.causal_claim).toBe(false);
    expect(['ok', 'insufficient_data', 'incompatible']).toContain(res.body.status);
    expect(Array.isArray(res.body.main_findings)).toBe(true);
    expect(Array.isArray(res.body.limitations)).toBe(true);
    if (res.body.change_detection) {
      expect(typeof res.body.change_detection.strata_count).toBe('number');
    }
  });
});
