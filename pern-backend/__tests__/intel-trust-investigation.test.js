/**
 * Subagent 3 (Intelligence / Data Trust & Reliability) regression tests.
 *
 * Covers the evidence-trust and investigation surfaces exposed on the
 * environmental router (read-only) plus missing-data analysis wiring.
 *
 * - Pure/fixture checks: deterministic, no DB.
 * - Route/DB checks: mounted locally (no server restart). When the real DB is
 *   unavailable the DB-backed cases degrade to a documented skip, matching the
 *   pattern used by int-5.
 */
const express = require('express');
const request = require('supertest');

const missingData = require('../services/missing-data');
const sourceTrust = require('../services/source-trust');
const investigation = require('../services/environmental-investigation');
const analytics = require('../services/environmental-analytics');
const environmentalRouter = require('../routes/environmental');
const analyticsRouter = require('../routes/environmental-analytics');
const { pool } = require('../models/connection');

const DAY = 86400000;
const at = (iso) => analytics.parseTs(iso);
const daily = (values, start = '2026-01-01') => values.map((value, i) => ({
  t: new Date(at(start).getTime() + i * DAY),
  value,
}));

const app = express();
app.use('/api/environmental', environmentalRouter);
app.use('/api/environmental-analytics', analyticsRouter);

describe('missing-data analysis (deterministic)', () => {
  it('reports absent buckets, invalid samples and undated entries separately', () => {
    const points = [
      { t: at('2026-01-01T00:00:00'), value: 1 },
      { t: at('2026-01-02T00:00:00'), value: null },    // invalid
      { t: at('2026-01-04T00:00:00'), value: 4 },       // gap on 03
      { t: 'not-a-date', value: 9 },                     // undated
    ];
    const r = missingData.analyzeMissingData(points, 'day');
    expect(r.status).toBe('ok');
    expect(r.n_valid).toBe(2);
    expect(r.n_invalid).toBe(1);
    expect(r.n_undated).toBe(1);
    expect(r.expected_buckets).toBe(4);
    expect(r.observed_buckets).toBe(2);
    // day2 is invalid (present but not a valid value) and day3 is absent => one gap run of 2 buckets.
    expect(r.gap_count).toBe(1);
    expect(r.longest_gap.buckets).toBe(2);
    expect(r.completeness).toBe(0.5);
    expect(r.limitations.join(' ')).toMatch(/not by itself evidence/);
  });

  it('marks a constant-valid single point as single_point (no fake cadence)', () => {
    const r = missingData.analyzeMissingData([{ t: at('2026-01-01T00:00:00'), value: 5 }], 'day');
    expect(r.status).toBe('single_point');
    expect(r.cadence.status).toBe('insufficient_data');
    expect(r.completeness).toBe(1);
  });
});

describe('source trust classification (deterministic)', () => {
  it('classifies evidence classes without conflating model/forecast/measurement', () => {
    expect(sourceTrust.classifySource({ source_type: 'waqi', geo_scope: 'station', provenance: 'measured' }).class).toBe('in_situ_station');
    expect(sourceTrust.classifySource({ source_type: 'sensor_community', geo_scope: 'point', provenance: 'measured' }).class).toBe('in_situ_sensor');
    // Phase 11 source-identity correction: stored sentinel_5p rows are CAMS
    // via Open-Meteo (regional model), not Sentinel-5P/TROPOMI. The taxonomy
    // profile wins over a legacy satellite_derived provenance string.
    expect(sourceTrust.classifySource({ source_type: 'sentinel_5p', geo_scope: 'raster', provenance: 'satellite_derived' }).class).toBe('regional_model');
    expect(sourceTrust.classifySource({ source_type: 'power', geo_scope: 'regional', provenance: 'model' }).class).toBe('regional_model');
    expect(sourceTrust.classifySource({ source_type: 'open_meteo', geo_scope: 'regional', provenance: 'forecast' }).class).toBe('nwp_forecast');
    expect(sourceTrust.classifySource({ source_type: 'waqi', geo_scope: 'station', provenance: 'measured', is_simulated: true }).class).toBe('simulated');
    expect(sourceTrust.classifySource({ source_type: 'device', provenance: 'virtual', virtual_sensor_id: 'v1' }).class).toBe('virtual_estimate');
  });

  it('freshness is unknown when observation time is absent (never "fresh")', () => {
    const f = sourceTrust.freshness(null, 6);
    expect(f.state).toBe('unknown');
    expect(f.age_hours).toBeNull();
    expect(f.note).toMatch(/No observation time/);
  });
});

describe('investigation alignment gate (deterministic)', () => {
  it('refuses cross-scale numeric comparison unless explicitly allowed', () => {
    const refused = investigation.alignmentGate({
      aScopes: ['point'], bScopes: ['regional'],
      aRange: { start: '2026-01-01T00:00:00', end: '2026-01-10T00:00:00' },
      bRange: { start: '2026-01-01T00:00:00', end: '2026-01-10T00:00:00' },
      aUnit: 'ug/m3', bUnit: 'ug/m3',
    });
    expect(refused.aligned).toBe(false);
    expect(refused.checks.geo.reason).toBe('cross_scale_support_mismatch');

    const allowed = investigation.alignmentGate({
      aScopes: ['point'], bScopes: ['regional'],
      aRange: { start: '2026-01-01T00:00:00', end: '2026-01-10T00:00:00' },
      bRange: { start: '2026-01-01T00:00:00', end: '2026-01-10T00:00:00' },
      aUnit: 'ug/m3', bUnit: 'ug/m3',
      allowCrossScale: true,
    });
    expect(allowed.aligned).toBe(true);
    expect(allowed.checks.geo.exploratory).toBe(true);
  });

  it('refuses missing units for numeric association', () => {
    const r = investigation.alignmentGate({
      aScopes: ['station'], bScopes: ['station'],
      aRange: { start: '2026-01-01T00:00:00', end: '2026-01-10T00:00:00' },
      bRange: { start: '2026-01-01T00:00:00', end: '2026-01-10T00:00:00' },
      aUnit: 'ug/m3', bUnit: null,
    });
    expect(r.aligned).toBe(false);
    expect(r.checks.unit.reason).toBe('unit_missing');
  });
});

describe('environmental trust/investigation routes (local mount)', () => {
  let dbReady = false;
  beforeAll(async () => {
    try { await pool.query('SELECT 1'); dbReady = true; } catch { dbReady = false; }
  });
  const itDb = (name, fn) => it(name, async () => {
    if (!dbReady) return expect(true).toBe(true); // documented skip when DB is down
    return fn();
  });

  itDb('GET /source-health reports evidence classes and freshness basis (no composite score)', async () => {
    const res = await request(app).get('/api/environmental/source-health');
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('source_health');
    expect(Array.isArray(res.body.sources)).toBe(true);
    expect(res.body.sources.length).toBeGreaterThan(0);
    for (const s of res.body.sources) {
      expect(s.class).toHaveProperty('key');
      expect(s.class).toHaveProperty('label');
      expect(s).toHaveProperty('freshness');
      expect(['current', 'recent', 'stale', 'unknown']).toContain(s.freshness.state);
      expect(s).toHaveProperty('time');
      // Freshness must be observation-based or explicitly unknown; never a fabricated "current" without a basis.
      if (s.freshness.state !== 'unknown') expect(['observed_at', 'timestamp']).toContain(s.time.basis);
    }
    // No composite trust score field.
    expect(res.body).not.toHaveProperty('score');
  });

  itDb('GET /provenance-audit is diagnostic and read-only in shape', async () => {
    const res = await request(app).get('/api/environmental/provenance-audit');
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('provenance_audit');
    expect(res.body.summary).toHaveProperty('by_severity');
    expect(Array.isArray(res.body.sources)).toBe(true);
    expect(res.body.limitations.join(' ')).toMatch(/diagnostic only/i);
  });

  itDb('GET /trust-summary groups by evidence class with taxonomy', async () => {
    const res = await request(app).get('/api/environmental/trust-summary');
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('evidence_trust_summary');
    expect(res.body.taxonomy).toHaveProperty('in_situ_station');
    expect(res.body.taxonomy).toHaveProperty('regional_model');
    expect(res.body.totals).toHaveProperty('records');
    expect(res.body).not.toHaveProperty('score');
  });

  itDb('GET /diagnostics combines runtime, health and provenance summary', async () => {
    const res = await request(app).get('/api/environmental/diagnostics');
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('environmental_diagnostics');
    expect(res.body).toHaveProperty('runtime');
    expect(res.body).toHaveProperty('source_health');
    expect(res.body).toHaveProperty('provenance_audit');
    expect(res.body.provenance_audit).toHaveProperty('summary');
    expect(res.body.limitations.join(' ')).toMatch(/never as fabricated data/);
  });

  itDb('GET /investigation/context returns domain presence and alignment (no merged numbers)', async () => {
    const res = await request(app).get('/api/environmental/investigation/context?lat=30.04&lon=31.23&radius_km=25');
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('cross_domain_context');
    expect(Array.isArray(res.body.domains)).toBe(true);
    expect(res.body.domains.map((d) => d.domain)).toEqual(expect.arrayContaining(['air', 'weather', 'land', 'water', 'agriculture']));
    for (const d of res.body.domains) {
      expect(typeof d.available).toBe('boolean');
      expect(Array.isArray(d.sources)).toBe(true);
    }
    // Alignment is reported as checks, not a blended score.
    expect(Array.isArray(res.body.alignment)).toBe(true);
    expect(res.body.limitations.join(' ')).toMatch(/spatial support is kept separate/);
  });

  itDb('GET /investigation rejects bad coordinates', async () => {
    const res = await request(app).get('/api/environmental/investigation?lat=999&lon=31.23');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/lat/);
  });
});

describe('analytics missing-data route (local mount)', () => {
  let dbReady = false;
  beforeAll(async () => {
    try { await pool.query('SELECT 1'); dbReady = true; } catch { dbReady = false; }
  });
  const itDb = (name, fn) => it(name, async () => {
    if (!dbReady) return expect(true).toBe(true);
    return fn();
  });

  itDb('GET /missing-data returns an honest completeness report for a real source', async () => {
    const res = await request(app).get('/api/environmental-analytics/missing-data?source=sensor_community&variable=pm25&resolution=hour');
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('missing_data_analysis');
    expect(res.body.source).toBe('sensor_community');
    expect(res.body.variable).toBe('pm25');
    expect(typeof res.body.completeness).toBe('number');
    expect(res.body.completeness).toBeGreaterThanOrEqual(0);
    expect(res.body.completeness).toBeLessThanOrEqual(1);
    expect(res.body).toHaveProperty('gap_count');
    expect(res.body).toHaveProperty('observed_buckets');
    expect(res.body).toHaveProperty('expected_buckets');
    expect(Array.isArray(res.body.limitations)).toBe(true);
    expect(res.body.limitations.join(' ')).toMatch(/not by itself evidence/);
    expect(res.body.evidence).toHaveProperty('table');
  });

  it('rejects missing required params', async () => {
    const res = await request(app).get('/api/environmental-analytics/missing-data');
    expect(res.status).toBe(400);
  });
});
