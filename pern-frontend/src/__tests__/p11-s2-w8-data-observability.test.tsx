import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { mergeProviderHealth, pollutantSampleCounts, configuredState, FRESHNESS_BASIS_LABEL } from '../pages/DataSources';

// Stage-2 W8 — Data Observability. Pure-logic tests for the helpers exported
// from DataSources.tsx, plus source-text honesty assertions (house style).

const healthRow = (over: any = {}) => ({
  source_type: 'waqi', class: { key: 'in_situ_station', label: 'In-situ station', physical: true, modeled: false, note: null },
  readings: 120, simulated: 3, unknown_provenance: 5,
  station_identity: { records: 100, distinct_stations: 7 },
  time: { basis: 'observed_at', last_observed_at: '2026-12-30T10:00:00', last_retrieved_at: '2026-12-30T11:00:00', last_record_at: '2026-12-30T10:00:00' },
  freshness: { state: 'current', age_hours: 1, note: null }, delivery: { state: 'current', age_hours: 0.5 },
  availability: { persisted: true, registry_active: true, runtime: null },
  limitations: ['No observed_at on any record: observation freshness is unknown.'],
  ...over,
});

describe('p11-s2-w8 mergeProviderHealth', () => {
  it('keeps raw/simulated/distinct-station counts separate and labelled by field', () => {
    const [p] = mergeProviderHealth([healthRow()], [{ source_type: 'waqi', status: 'configured_credential' }]);
    expect(p.rawReadings).toBe(120);
    expect(p.simulated).toBe(3);
    expect(p.unknownProvenance).toBe(5);
    expect(p.distinctStations).toBe(7);
    expect(p.classLabel).toBe('In-situ station');
    expect(p.configured).toBe('configured_credential');
    expect(p.freshnessBasis).toBe('observed_at');
    expect(p.lastObservedAt).toContain('2026-12-30');
    expect(p.limitations).toHaveLength(1);
  });

  it('missing credential wins over persisted rows (persisted != available)', () => {
    const [p] = mergeProviderHealth([healthRow()], [{ source_type: 'waqi', status: 'unavailable_missing_credential' }]);
    expect(p.configured).toBe('unavailable_missing_credential');
    expect(p.rawReadings).toBe(120); // raw still reported, not hidden, not upgraded
  });

  it('falls back to runtime.configured, then to unknown — never guesses', () => {
    expect(configuredState(undefined, healthRow({ availability: { persisted: true, registry_active: null, runtime: { status: 'ok', configured: false } } }))).toBe('not_configured');
    expect(configuredState(undefined, healthRow())).toBe('unknown');
    expect(configuredState({ source_type: 'x', status: 'something_else' }, undefined)).toBe('unknown');
  });

  it('evidence-only provider (health null) shows raw from persisted, stations unknown', () => {
    const [p] = mergeProviderHealth(null, [{ source_type: 'cams', status: 'configured_keyless', persisted: { readings: 42 } }]);
    expect(p.rawReadings).toBe(42);
    expect(p.distinctStations).toBeNull();
    expect(p.simulated).toBeNull();
    expect(p.freshnessBasis).toBe('none');
  });

  it('null/null input merges to empty, empty input does not fabricate rows', () => {
    expect(mergeProviderHealth(null, null)).toEqual([]);
    expect(mergeProviderHealth([], [])).toEqual([]);
    expect(mergeProviderHealth(undefined, undefined)).toEqual([]);
  });
});

describe('p11-s2-w8 pollutantSampleCounts', () => {
  it('counts parameter keys in the sample, excludes temporal keys and nulls', () => {
    const out = pollutantSampleCounts([
      { parameters: { pm25: 12, no2: 3, acq_date: '2026-01-01', timestamp: 1 } },
      { parameters: { pm25: 20, pm10: null } },
      { parameters: null },
      {},
    ]);
    expect(out).toEqual([
      { parameter: 'pm25', sample_count: 2 },
      { parameter: 'no2', sample_count: 1 },
    ]);
  });
  it('empty sample yields empty, not zeroes per pollutant', () => {
    expect(pollutantSampleCounts([])).toEqual([]);
  });
});

describe('p11-s2-w8 freshness basis labels stay honest', () => {
  it('timestamp basis is explicitly NOT equivalent to observed_at', () => {
    expect(FRESHNESS_BASIS_LABEL.timestamp).toContain('not equivalent');
    expect(FRESHNESS_BASIS_LABEL.none).toContain('unknown');
    expect(FRESHNESS_BASIS_LABEL.observed_at).toContain('observed_at');
  });
});

describe('p11-s2-w8 DataSources wires existing endpoints only', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../pages/DataSources.tsx'), 'utf8');
  it('calls source-health and provider-evidence, not the unbuilt coverage endpoint', () => {
    expect(src).toContain("'/environmental/source-health'");
    expect(src).toContain("'/reports/provider-evidence'");
    expect(src).not.toContain("'/environmental/coverage'");
  });
  it('labels raw counts and keeps counts-meaning caption + honest error state', () => {
    expect(src).toContain('Stored readings (raw)');
    expect(src).toContain('dataSources.countsMeaning');
    expect(src).toContain('providerEvidenceUnavailable');
    expect(src).toContain('NOT valid, eligible-paired, or unique-station');
  });
  it('no fake coverage numbers: sample counts are labelled sample-only', () => {
    expect(src).toContain('Pollutants in latest-readings sample only (not coverage)');
    expect(src).toContain('COVERAGE_API_SPEC.md');
  });
});

describe('p11-s2-w8 TrustDashboard broken-control fix', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../pages/TrustDashboard.tsx'), 'utf8');
  it('Recalibrate no longer POSTs an empty readings payload', () => {
    expect(src).not.toContain('readings: []');
    expect(src).not.toContain('/trust/recalibrate');
    expect(src).toContain('Refresh scores');
  });
  it('error envelopes are not treated as score maps', () => {
    expect(src).toContain('!scoresData.error');
  });
});
