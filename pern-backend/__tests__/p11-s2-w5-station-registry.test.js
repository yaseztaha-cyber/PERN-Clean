/**
 * Stage 2 W5 — canonical station registry (p11-s2-w5).
 * Fake in-memory pool only: no DB. Covers upsert idempotency (same
 * (provider, provider_station_id) -> same canonical id, no null-overwrite),
 * identity candidates created WITHOUT merging, manual-only review, and
 * variable-mapping correctness (documented conversions only; original
 * value+unit preserved otherwise).
 */
import { describe, it, expect } from 'vitest';

const registry = require('../services/station-registry');
const { createStationRegistry, mapObservationValue, normalizeStationInput, resolveMapping, VARIABLE_DICTIONARY } = registry;

function makeFakePool() {
  const stations = new Map(); // key provider|provider_station_id
  const candidates = new Map(); // key a|b
  let nextStation = 1; let nextCandidate = 1;
  const coalesce = (inc, cur) => (inc !== null && inc !== undefined ? inc : cur);
  return {
    stations, candidates,
    async query(sql, params = []) {
      if (/INSERT INTO environmental_stations/.test(sql)) {
        const [provider, psid, org, name, lat, lon, prov, elev, qc, calib, status, first, last, attr] = params;
        const key = `${provider}|${psid}`;
        const existing = stations.get(key);
        if (!existing) {
          const row = { canonical_station_id: nextStation++, provider, provider_station_id: psid, organization_id: org || 'default', name, latitude: lat, longitude: lon, coord_provenance: prov, elevation: elev, quality_class: qc || 'unknown', calibration_evidence: calib, status: status || 'active', first_seen: first, last_seen: last, attribution: attr };
          stations.set(key, row); return { rows: [row] };
        }
        existing.organization_id = coalesce(org, existing.organization_id);
        existing.name = coalesce(name, existing.name);
        existing.latitude = coalesce(lat, existing.latitude);
        existing.longitude = coalesce(lon, existing.longitude);
        if (lat !== null) existing.coord_provenance = prov;
        existing.elevation = coalesce(elev, existing.elevation);
        existing.quality_class = coalesce(qc, existing.quality_class);
        existing.status = coalesce(status, existing.status);
        existing.attribution = coalesce(attr, existing.attribution);
        if (new Date(last) > new Date(existing.last_seen)) existing.last_seen = last;
        return { rows: [existing] };
      }
      if (/INSERT INTO station_identity_candidates/.test(sql)) {
        const [a, b, dist, rationale, conf] = params;
        const key = `${a}|${b}`;
        if (candidates.has(key)) return { rows: [] }; // ON CONFLICT DO NOTHING
        const row = { id: nextCandidate++, station_a_id: a, station_b_id: b, distance_km: dist, rationale, confidence: conf, review_status: 'unreviewed', approved_by: null, approved_at: null };
        candidates.set(key, row); return { rows: [row] };
      }
      if (/UPDATE station_identity_candidates/.test(sql)) {
        const [id, decision, reviewer] = params;
        const row = [...candidates.values()].find((c) => c.id === id);
        if (!row || row.review_status !== 'unreviewed') return { rows: [] };
        row.review_status = decision;
        row.approved_by = decision === 'approved' ? reviewer : null;
        row.approved_at = decision === 'approved' ? new Date() : null;
        return { rows: [row] };
      }
      if (/FROM station_identity_candidates/.test(sql)) {
        return { rows: [...candidates.values()].filter((c) => !params[0] || c.review_status === params[0]) };
      }
      if (/FROM environmental_stations/.test(sql) && /provider_station_id = \$2/.test(sql)) {
        const row = stations.get(`${params[0]}|${params[1]}`); return { rows: row ? [row] : [] };
      }
      if (/FROM environmental_stations/.test(sql)) {
        let rows = [...stations.values()];
        if (/status =/.test(sql)) rows = rows.filter((r) => r.status === params[0]);
        return { rows };
      }
      if (/FROM station_variable_mappings/.test(sql)) return { rows: [] };
      throw new Error(`fake pool: unhandled SQL: ${sql}`);
    },
  };
}

describe('p11-s2-w5 station upsert', () => {
  it('is idempotent on (provider, provider_station_id) and never null-overwrites', async () => {
    const svc = createStationRegistry(makeFakePool());
    const a = await svc.upsertStation({ provider: 'waqi', provider_station_id: 'st-1', name: 'Cairo', latitude: 30.0444, longitude: 31.2357, last_seen: '2026-01-01T00:00:00Z' });
    const b = await svc.upsertStation({ provider: 'waqi', provider_station_id: 'st-1', name: null, latitude: null, longitude: null, last_seen: '2026-01-02T00:00:00Z' });
    expect(b.canonical_station_id).toBe(a.canonical_station_id);
    expect(b.name).toBe('Cairo'); // null did not overwrite
    expect(b.latitude).toBe(30.0444);
    expect(new Date(b.last_seen).toISOString()).toBe('2026-01-02T00:00:00.000Z');
    const c = await svc.upsertStation({ provider: 'openaq', provider_station_id: 'st-1' });
    expect(c.canonical_station_id).not.toBe(a.canonical_station_id); // provider is part of identity
  });

  it('stores missing coords as NULL + provenance missing, and rejects partial/out-of-range coords', async () => {
    expect(normalizeStationInput({ provider: 'cams', provider_station_id: 'g1' })).toMatchObject({ latitude: null, longitude: null, coordProvenance: 'missing' });
    expect(normalizeStationInput({ provider: 'cams', provider_station_id: 'g1', latitude: 0, longitude: 0 }).coordProvenance).toBe('missing');
    expect(() => normalizeStationInput({ provider: 'x', provider_station_id: '1', latitude: 30 })).toThrow(/together/);
    expect(() => normalizeStationInput({ provider: 'x', provider_station_id: '1', latitude: 91, longitude: 0 })).toThrow(/out of range/);
    expect(() => normalizeStationInput({ provider_station_id: '1' })).toThrow(/provider is required/);
  });
});

describe('p11-s2-w5 identity candidates (never auto-merge)', () => {
  it('creates unreviewed candidates for near pairs and leaves both stations intact', async () => {
    const pool = makeFakePool();
    const svc = createStationRegistry(pool);
    await svc.upsertStation({ provider: 'waqi', provider_station_id: 'a', name: 'Near', latitude: 30.0, longitude: 31.0 });
    await svc.upsertStation({ provider: 'openaq', provider_station_id: 'b', name: 'Near', latitude: 30.001, longitude: 31.0 }); // ~0.11 km
    await svc.upsertStation({ provider: 'cams', provider_station_id: 'far', latitude: 32.0, longitude: 31.0 });
    const res = await svc.proposeIdentityCandidates({ maxDistanceKm: 1 });
    expect(res.merged).toBe(false);
    expect(res.created).toHaveLength(1);
    expect(res.created[0]).toMatchObject({ review_status: 'unreviewed', approved_by: null, approved_at: null });
    expect(res.created[0].station_a_id).toBeLessThan(res.created[0].station_b_id);
    expect(res.created[0].distance_km).toBeGreaterThan(0);
    expect(pool.stations.size).toBe(3); // nothing merged/deleted
    // Re-running is idempotent (conflict-do-nothing), still one candidate.
    const again = await svc.proposeIdentityCandidates({ maxDistanceKm: 1 });
    expect(again.created).toHaveLength(0);
    expect(pool.candidates.size).toBe(1);
  });

  it('review requires a human reviewer and stamps only the candidate row', async () => {
    const pool = makeFakePool();
    const svc = createStationRegistry(pool);
    await svc.upsertStation({ provider: 'waqi', provider_station_id: 'a', latitude: 30, longitude: 31 });
    await svc.upsertStation({ provider: 'openaq', provider_station_id: 'b', latitude: 30.001, longitude: 31 });
    const { created } = await svc.proposeIdentityCandidates({});
    await expect(svc.reviewCandidate(created[0].id, 'approved', '')).rejects.toThrow(/reviewer is required/);
    const reviewed = await svc.reviewCandidate(created[0].id, 'approved', 'reviewer-1');
    expect(reviewed.review_status).toBe('approved');
    expect(reviewed.approved_by).toBe('reviewer-1');
    expect(reviewed.approved_at).not.toBeNull();
    expect(pool.stations.size).toBe(2); // approval did NOT merge
    expect(await svc.reviewCandidate(created[0].id, 'rejected', 'reviewer-1')).toBeNull(); // no silent re-review
  });
});

describe('p11-s2-w5 variable mapping', () => {
  it('dictionary covers pm25/pm10/no2/o3/co/so2/temperature/humidity/wind_speed/wind_direction', () => {
    expect(Object.keys(VARIABLE_DICTIONARY).sort()).toEqual(['co', 'humidity', 'no2', 'o3', 'pm10', 'pm25', 'so2', 'temperature', 'wind_direction', 'wind_speed']);
  });

  it('applies only documented conversions and preserves originals otherwise', () => {
    // identity
    expect(mapObservationValue('pm25', 12, 'ug/m3')).toMatchObject({ value: 12, unit: 'ug/m3', preserved_original: false });
    // mg/m3 -> ug/m3 x1000 (lib/units)
    expect(mapObservationValue('pm25', 0.012, 'mg/m3')).toMatchObject({ value: 12, unit: 'ug/m3', source_value: 0.012 });
    // ppm -> ppb x1000 for co
    expect(mapObservationValue('co', 1.5, 'ppm')).toMatchObject({ value: 1500, unit: 'ppb' });
    // km/h -> m/s /3.6
    expect(mapObservationValue('wind_speed', 36, 'km/h').value).toBeCloseTo(10);
    // molar ug/m3 -> ppb for no2 (25C, 24.45 L/mol, M=46.0055): 46.0055 ug/m3 == 24.45 ppb
    expect(mapObservationValue('no2', 46.0055, 'ug/m3').value).toBeCloseTo(24.45, 3);
    // NO documented conversion: F temperature and rad wind_direction keep original+unit
    expect(mapObservationValue('temperature', 77, 'F')).toMatchObject({ value: 77, unit: 'F', preserved_original: true });
    expect(mapObservationValue('wind_direction', 1.57, 'rad')).toMatchObject({ value: 1.57, unit: 'rad', preserved_original: true });
    // ppb PM has no molar conversion in lib/units -> preserved, never relabelled
    expect(mapObservationValue('pm25', 5, 'ppb')).toMatchObject({ value: 5, unit: 'ppb', preserved_original: true });
    expect(() => mapObservationValue('pm25', 'x', 'ug/m3')).toThrow(/finite/);
    expect(() => mapObservationValue('bogus', 1, 'ug/m3')).toThrow(/unknown canonical/);
  });

  it('resolveMapping mirrors the seeded table kinds', () => {
    expect(resolveMapping('waqi', 'pm25', 'mg/m3')).toMatchObject({ canonical_variable: 'pm25', canonical_unit: 'ug/m3', conversion_kind: 'scale' });
    expect(resolveMapping('*', 'temperature', 'F')).toMatchObject({ canonical_unit: 'C', conversion_kind: 'none_documented' });
    expect(resolveMapping('*', 'bogus', 'ug/m3')).toBeNull();
  });
});
