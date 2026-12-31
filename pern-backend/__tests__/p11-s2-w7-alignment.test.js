// Stage 2 W7 — station-alignment extensions + v2 manifest checksum stability.
const crypto = require('crypto');
const {
  alignStationToGrid, getPollutantConfig, classifyQualityClass,
  averagingCompatible, assessReadiness, buildNeighborFeatures,
  spatialToleranceSensitivity, normalizeObservation,
} = require('../services/station-alignment');
const { serializePairs, sha256Hex } = require('../scripts/build-alignment-dataset');

const T = '2026-12-27T22:30:00.000Z';
// lat offset ~0.1deg = ~11km (within 25, outside 10)
function target(over = {}) {
  return {
    id: 1, source: 'openaq', source_type: over.source_type, provenance: 'external_observation',
    geoScope: 'station', observedAt: T, latitude: 30.0, longitude: 31.0,
    stationId: 'S1', station_id: 'S1',
    parameters: { pm25: { value: 12, unit: 'ug/m3' }, no2: { value: 20, unit: 'ppb' }, o3: { value: 30, unit: 'ppb' } },
    qualityFlags: [], ...over,
  };
}
function grid(over = {}) {
  return {
    id: 100, source: 'sentinel_5p', provenance: 'external_observation', geoScope: 'regional',
    observedAt: '2026-12-27T22:00:00.000Z', latitude: 30.1, longitude: 31.0,
    parameters: { pm25: { value: 40, unit: 'ug/m3' }, no2: { value: 9, unit: 'ppb' }, o3: { value: 25, unit: 'ppb' } },
    qualityFlags: [], ...over,
  };
}

describe('p11-s2-w7 per-pollutant configs', () => {
  it('pm25/no2/o3 configured independently', () => {
    expect(getPollutantConfig('pm25').canonicalUnit).toBe('ug/m3');
    expect(getPollutantConfig('no2').canonicalUnit).toBe('ppb');
    expect(getPollutantConfig('o3').canonicalUnit).toBe('ppb');
    const a = getPollutantConfig('pm25', { maxDistanceKm: 10 });
    expect(a.maxDistanceKm).toBe(10);
    expect(getPollutantConfig('pm25').maxDistanceKm).toBe(25); // override does not mutate default
    expect(getPollutantConfig('no2').maxDistanceKm).toBe(25);
  });
  it('aligns each pollutant against its own config', () => {
    expect(alignStationToGrid([target()], [grid()], { pollutant: 'pm25' }).pairs).toHaveLength(1);
    expect(alignStationToGrid([target()], [grid()], { pollutant: 'no2' }).pairs[0].targetValue).toBe(20);
    expect(alignStationToGrid([target()], [grid()], { pollutant: 'o3' }).pairs[0].target.unit).toBe('ppb');
  });
});

describe('p11-s2-w7 quality-class gating', () => {
  it('classifies A/B/C/D', () => {
    expect(classifyQualityClass({ source: 'sensor_community', provenance: 'external_observation' })).toBe('C');
    expect(classifyQualityClass({ source: 'sentinel_5p', provenance: 'external_observation' })).toBe('B');
    expect(classifyQualityClass({ source: 'ref', provenance: 'reference' })).toBe('A');
    expect(classifyQualityClass({ source: 'x', provenance: 'external_observation', is_simulated: true })).toBe('D');
    expect(classifyQualityClass({ qualityClass: 'A', source: 'sensor_community' })).toBe('A'); // explicit wins
  });
  it('Class A/B labels eligible; C community excluded from eligible counts but kept raw; D excluded', () => {
    const ok = alignStationToGrid([target()], [grid()], { pollutant: 'pm25' });
    expect(ok.pairs).toHaveLength(1); expect(ok.eligibleTargetObs).toBe(1);

    const comm = alignStationToGrid(
      [target({ source: 'sensor_community', source_type: 'sensor_community' })], [grid()], { pollutant: 'pm25' });
    expect(comm.pairs).toHaveLength(0);
    expect(comm.eligibleTargetObs).toBe(0);
    expect(comm.rawEligibleTargetObs).toBe(1);
    expect(comm.rawPairsBeforeQualityGate).toHaveLength(1); // raw alignment preserved, gate-excluded
    expect(comm.exclusions.quality_class_C_community_excluded_from_eligible).toBe(1);
    expect(comm.qualityClassCounts.C).toBe(1);

    const sim = alignStationToGrid([target({ is_simulated: true })], [grid()], { pollutant: 'pm25' });
    expect(sim.pairs).toHaveLength(0);
    expect(sim.exclusions.simulated_or_seeded_excluded).toBe(1);
  });
});

describe('p11-s2-w7 averaging-period compatibility', () => {
  it('normalizes 60min == 1h and rejects declared mismatches', () => {
    expect(averagingCompatible('60min', '1h', {})).toBe(true);
    expect(averagingCompatible('1h', '24h', {})).toBe(false);
    expect(averagingCompatible(null, '1h', {})).toBe(true); // undeclared, non-strict
    expect(averagingCompatible(null, '1h', { strictAveraging: true })).toBe(false);
  });
  it('pair with mismatched declared periods is rejected; matching passes; strict rejects undeclared', () => {
    const t = target({ parameters: { pm25: { value: 12, unit: 'ug/m3', averaging_period: '1h' } } });
    const gBad = grid({ parameters: { pm25: { value: 40, unit: 'ug/m3', averaging_period: '24h' } } });
    const bad = alignStationToGrid([t], [gBad], { pollutant: 'pm25' });
    expect(bad.pairs).toHaveLength(0);
    expect(bad.exclusions.averaging_period_mismatch).toBeGreaterThan(0);

    const gOk = grid({ parameters: { pm25: { value: 40, unit: 'ug/m3', averaging_period: '60min' } } });
    expect(alignStationToGrid([t], [gOk], { pollutant: 'pm25' }).pairs).toHaveLength(1);

    const strict = alignStationToGrid([target()], [grid()], { pollutant: 'pm25', strictAveraging: true });
    expect(strict.pairs).toHaveLength(0);
    expect(strict.exclusions.averaging_period_mismatch).toBeGreaterThan(0);
  });
});

describe('p11-s2-w7 leakage guard', () => {
  it('excludes target station from neighbour features and same-station predictors; excludes future', () => {
    const t = target();
    const sameStationNeighbor = target({ id: 2, observedAt: '2026-12-27T22:15:00.000Z', parameters: { pm25: { value: 99, unit: 'ug/m3' } } });
    const otherStation = target({ id: 3, stationId: 'S2', station_id: 'S2', latitude: 30.05, observedAt: '2026-12-27T22:15:00.000Z', parameters: { pm25: { value: 11, unit: 'ug/m3' } } });
    const norm = normalizeObservation(t, 'pm25', 'target').norm;
    const nb = buildNeighborFeatures(norm, [sameStationNeighbor, otherStation], getPollutantConfig('pm25'));
    expect(nb.excludedTargetStation).toBe(1);
    expect(nb.features.map((f) => f.stationId)).toEqual(['S2']); // target's own 99 never leaks in

    const res = alignStationToGrid([t], [grid()], {
      pollutant: 'pm25', neighborObs: [sameStationNeighbor, otherStation],
    });
    expect(res.pairs[0].neighborFeatures.map((f) => f.stationId)).toEqual(['S2']);
    expect(res.leakageGuard.neighborExcludedTargetStation).toBe(1);
    expect(res.pairs[0].leakageGuard.predictorIsTargetStation).toBe(false);

    const sameStationGrid = grid({ stationId: 'S1', station_id: 'S1' });
    const leaked = alignStationToGrid([t], [sameStationGrid], { pollutant: 'pm25' });
    expect(leaked.pairs).toHaveLength(0);
    expect(leaked.exclusions.leakage_same_station_predictor_only).toBe(1);

    const future = grid({ observedAt: '2026-12-27T23:00:00.000Z' });
    expect(alignStationToGrid([t], [future], { pollutant: 'pm25' }).pairs).toHaveLength(0);
  });
});

describe('p11-s2-w7 spatial sensitivity + readiness gate', () => {
  it('reports pairs at 10/25/50km', () => {
    const s = spatialToleranceSensitivity([target()], [grid()], { pollutant: 'pm25' }); // grid ~11km away
    expect(s['10'].pairs).toBe(0);
    expect(s['25'].pairs).toBe(1);
    expect(s['50'].pairs).toBe(1);
  });
  it('gate is unchanged: 500 pairs / 20 stations per pollutant', () => {
    expect(assessReadiness(500, 20).verdict).toBe('READY');
    expect(assessReadiness(499, 20).verdict).toBe('DATA_INSUFFICIENT');
    expect(assessReadiness(500, 19).verdict).toBe('DATA_INSUFFICIENT');
    expect(assessReadiness(0, 0)).toMatchObject({ shortfall: { pairs: 500, stations: 20 } });
  });
});

describe('p11-s2-w7 manifest checksum stability', () => {
  it('sha256 of serialized pairs is deterministic and input-sensitive', () => {
    const run = () => alignStationToGrid([target()], [grid()], { pollutant: 'pm25', includeSpatialSensitivity: false }).pairs;
    const a = sha256Hex(serializePairs(run()));
    const b = sha256Hex(serializePairs(run()));
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    // independent recomputation matches the stored-form checksum
    const text = serializePairs(run());
    expect(crypto.createHash('sha256').update(text, 'utf8').digest('hex')).toBe(a);
    const diff = alignStationToGrid([target({ parameters: { pm25: { value: 13, unit: 'ug/m3' } } })], [grid()], { pollutant: 'pm25', includeSpatialSensitivity: false }).pairs;
    expect(sha256Hex(serializePairs(diff))).not.toBe(a);
    expect(sha256Hex(serializePairs([]))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});
