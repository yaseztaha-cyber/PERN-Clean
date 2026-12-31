/**
 * W1 Area Intelligence profile helpers (Phase 9, deterministic, no DB):
 * - request normalization accepts Explorer spellings (lng, r_deg, ?area=)
 * - formatAreaProfile renders sections only for domains with evidence
 * - savedInvestigationPayload / reopenInvestigationArgs round-trip the
 *   W7 contract (POST /api/reports/investigations payload shape)
 * - watchlistLocationItem builds a valid W7 watchlist location item
 * - route-level bad-scope rejection on GET /investigation/profile
 */
const express = require('express');
const request = require('supertest');

const investigation = require('../services/environmental-investigation');
const environmentalRouter = require('../routes/environmental');

describe('W1 normalizeProfileRequest', () => {
  it('accepts lng alias and radius_km', () => {
    const r = investigation.normalizeProfileRequest({ lat: '30.04', lng: '31.23', radius_km: '25' });
    expect(r).toMatchObject({ lat: 30.04, lon: 31.23, radiusKm: 25 });
  });
  it('converts r_deg (Explorer degrees) to km explicitly, never treats bare r as km', () => {
    const r = investigation.normalizeProfileRequest({ lat: 30, lon: 31, r_deg: 0.15 });
    expect(r.radiusKm).toBeCloseTo(0.15 * 111.32, 5);
  });
  it('parses ?area=lat,lon,radius_km deep link and explicit params win', () => {
    const r = investigation.normalizeProfileRequest({ area: '30.04,31.23,10' });
    expect(r).toMatchObject({ lat: 30.04, lon: 31.23, radiusKm: 10 });
    const r2 = investigation.normalizeProfileRequest({ area: '30,31,10', radius_km: '5' });
    expect(r2.radiusKm).toBe(5);
  });
  it('rejects bad coordinates, bad area, and bad window with status 400', () => {
    expect(() => investigation.normalizeProfileRequest({ lat: 999, lon: 31 })).toThrow(/lat/);
    try { investigation.normalizeProfileRequest({ lat: 999, lon: 31 }); } catch (e) { expect(e.status).toBe(400); }
    expect(() => investigation.normalizeProfileRequest({ area: 'north' })).toThrow(/area/);
    expect(() => investigation.normalizeProfileRequest({ lat: 30, lon: 31, from: '2026-02-01', to: '2026-01-01' })).toThrow(/from/);
    expect(() => investigation.normalizeProfileRequest({ lat: 30, lon: 31, domains: 'bogus' })).toThrow(/domain/);
  });
  it('defaults radius to the investigation default when omitted', () => {
    const r = investigation.normalizeProfileRequest({ lat: 30, lon: 31 });
    expect(r.radiusKm).toBe(25);
  });
});

const fixtureInv = {
  kind: 'environmental_investigation',
  version: '1.0.0',
  generated_at: '2026-01-02T00:00:00.000Z',
  request: {
    center: { lat: 30.04, lon: 31.23 }, radius_km: 25,
    bbox: { minLat: 29.8, maxLat: 30.3, minLng: 31, maxLng: 31.5 },
    from: null, to: null, domains: ['air', 'weather', 'land', 'water', 'agriculture'],
    allow_cross_scale: false,
  },
  context: {
    present_domains: ['air', 'weather'],
    absent_domains: ['land', 'water', 'agriculture'],
    fields: [],
    counts: { records: 3, sources: 2, bbox_only: 0, without_coordinates: 0, without_parameters: 0, simulated_excluded: 0 },
    domains: [
      {
        domain: 'air', available: true, records: 2,
        sources: [{ source_type: 'waqi', class: 'in_situ_station', records: 2, variables: ['pm25'], scopes: ['station'] }],
        variables: ['pm25'], variable_counts: { pm25: 2 }, scopes: ['station'], supports: ['local'],
        class_mix: { in_situ_station: 2 }, time: { first_at: '2026-01-01T00:00:00', last_at: '2026-01-01T12:00:00' },
      },
      {
        domain: 'weather', available: true, records: 1,
        sources: [{ source_type: 'open_meteo', class: 'nwp_forecast', records: 1, variables: ['temperature'], scopes: ['regional'] }],
        variables: ['temperature'], variable_counts: { temperature: 1 }, scopes: ['regional'], supports: ['regional'],
        class_mix: { nwp_forecast: 1 }, time: { first_at: '2026-01-01T00:00:00', last_at: '2026-01-01T00:00:00' },
      },
      { domain: 'land', available: false, records: 0, sources: [], variables: [], scopes: [], supports: [], class_mix: {}, time: { first_at: null, last_at: null }, reason: 'no persisted land-domain records in area' },
      { domain: 'water', available: false, records: 0, sources: [], variables: [], scopes: [], supports: [], class_mix: {}, time: { first_at: null, last_at: null }, reason: 'no persisted water-domain records in area' },
      { domain: 'agriculture', available: false, records: 0, sources: [], variables: [], scopes: [], supports: [], class_mix: {}, time: { first_at: null, last_at: null }, reason: 'no persisted agriculture-domain records in area' },
    ],
  },
  series: [{
    domain: 'air', source: 'waqi', variable: 'pm25', unit: 'ug/m3', n: 2, resolution: 'hour',
    scopes: ['station'], provenance: ['measured'], first_at: '2026-01-01T00:00:00', last_at: '2026-01-01T12:00:00',
    missing_data: { status: 'ok', completeness: 1, gap_count: 0 },
    distribution: { status: 'ok', n: 2, mean: 20, median: 20, min: 10, max: 30, sd: 10, iqr: 10 },
    change: { status: 'insufficient_data' }, evidence: [{ ref: 'waqi pm25' }],
  }],
  cross_domain: [],
  features: { source: 'nasa_firms', events: [], note: 'Thermal-anomaly detections (unverified), not confirmed fires.' },
  findings: [{
    kind: 'domain_presence', domain: 'air', confidence_state: 'verified',
    finding: 'Air-domain evidence is present: 2 records from 1 source(s).',
    evidence: [{ ref: 'external_readings/sensor_readings (domain count)', value: 2, unit: 'records', source: 'waqi', time: '2026-01-01T12:00:00' }],
    method: 'count_of_persisted_evidence_grouped_by_domain',
    uncertainty: { level: 'low', note: 'Counts describe stored evidence.' },
    limitations: [], next_steps: [], withheld: false, violations: [],
  }],
  summary: { by_confidence: { verified: 1 } },
  limitations: ['Presence in the requested area does not make two sources comparable: spatial support is kept separate.'],
  provenance_legend: {},
};

describe('W1 formatAreaProfile (pure)', () => {
  const profile = investigation.formatAreaProfile(fixtureInv);
  it('renders sections only for present domains, absent ones as notes', () => {
    expect(profile.kind).toBe('area_intelligence_profile');
    expect(profile.sections.map((s) => s.domain)).toEqual(['air', 'weather']);
    expect(profile.absent_sections.map((s) => s.domain)).toEqual(['land', 'water', 'agriculture']);
    expect(profile.absent_sections[0].reason).toMatch(/land/);
  });
  it('carries source class labels, units, scopes and observation window; no fabricated retrieval time', () => {
    const air = profile.sections[0];
    expect(air.source_classes).toEqual([expect.objectContaining({ key: 'in_situ_station', label: 'In-situ station' })]);
    expect(air.units).toEqual([{ source: 'waqi', variable: 'pm25', unit: 'ug/m3' }]);
    expect(air.geographic_scopes).toEqual(['station']);
    expect(air.observation_window.first_at).toBe('2026-01-01T00:00:00');
    expect(air.retrieval_time).toBeNull();
    const weather = profile.sections[1];
    expect(weather.source_classes[0].label).toBe('Numerical weather prediction');
  });
  it('keeps findings and points at the W7 persist endpoints', () => {
    expect(profile.findings).toHaveLength(1);
    expect(profile.persist.save_investigation).toBe('/api/reports/investigations');
    expect(profile.persist.add_watchlist_item).toBe('/api/reports/watchlists/:id/items');
    expect(profile.location.center).toEqual({ lat: 30.04, lon: 31.23 });
  });
});

describe('W1 saved-investigation payload + reopen round-trip', () => {
  it('requires a title and defaults status to open', () => {
    expect(investigation.savedInvestigationPayload(fixtureInv, {}).error).toMatch(/title/);
    expect(investigation.savedInvestigationPayload(fixtureInv, { title: 'x', status: 'bogus' }).error).toMatch(/status/);
  });
  it('builds a W7-compatible payload from an investigation bundle', () => {
    const p = investigation.savedInvestigationPayload(fixtureInv, { title: 'Cairo air check', locationLabel: 'Cairo' });
    expect(p.error).toBeUndefined();
    expect(p.value).toMatchObject({ title: 'Cairo air check', location_label: 'Cairo', status: 'open', variable: null, period_start: null, period_end: null });
    expect(p.value.parameters).toMatchObject({ lat: 30.04, lon: 31.23, radius_km: 25, allow_cross_scale: false, investigation_version: '1.0.0' });
    expect(p.value.parameters.domains).toEqual(['air', 'weather', 'land', 'water', 'agriculture']);
  });
  it('reopens a saved row back to investigate() args', () => {
    const p = investigation.savedInvestigationPayload({ lat: 30, lng: 31, radius_km: 10, from: '2026-01-01', to: '2026-01-07', variable: 'pm25', domains: 'air' }, { title: 't' });
    const reopened = investigation.reopenInvestigationArgs({ ...p.value, parameters: JSON.stringify(p.value.parameters) });
    expect(reopened.error).toBeUndefined();
    expect(reopened.value).toMatchObject({ lat: 30, lon: 31, radiusKm: 10, from: '2026-01-01', to: '2026-01-07', variable: 'pm25' });
    expect(reopened.value.domains).toEqual(['air']); // saved as array; investigate() accepts it
  });
  it('refuses to reopen legacy rows without coordinates instead of guessing a point', () => {
    const r = investigation.reopenInvestigationArgs({ title: 'old', device_id: 'ESP32-1', variable: 'pm25', parameters: {} });
    expect(r.error).toMatch(/lat\/lon/);
    expect(r.value).toBeUndefined();
  });
});

describe('W1 watchlist location item', () => {
  it('builds a location item with coordinate metadata', () => {
    const item = investigation.watchlistLocationItem({ lat: 30.04, lng: 31.23, radius_km: 25, label: 'Cairo' });
    expect(item.error).toBeUndefined();
    expect(item.value).toMatchObject({ item_type: 'location', item_ref: '30.04,31.23', label: 'Cairo' });
    expect(item.value.metadata).toEqual({ lat: 30.04, lon: 31.23, radius_km: 25 });
  });
  it('rejects invalid coordinates', () => {
    expect(investigation.watchlistLocationItem({ lat: 999, lon: 31 }).error).toMatch(/lat/);
  });
});

describe('W1 GET /investigation/profile route guards (no DB needed)', () => {
  const app = express();
  app.use('/api/environmental', environmentalRouter);
  it('400s on out-of-range latitude via lng alias path', async () => {
    const res = await request(app).get('/api/environmental/investigation/profile?lat=999&lng=31.23');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/lat/);
  });
  it('400s on malformed area deep link', async () => {
    const res = await request(app).get('/api/environmental/investigation/profile?area=north');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/area/);
  });
  it('400s on the existing investigation route through the same normalization', async () => {
    const res = await request(app).get('/api/environmental/investigation?lat=999&lng=31.23');
    expect(res.status).toBe(400);
  });
});
