// Geographic and temporal semantics for environmental evidence.
// Pure unit tests: no network, no database.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

const normalizer = require('../services/data-normalizer');
const firms = require('../services/sources/nasa-firms-source');

describe('coordinate validation', () => {
  it('accepts in-range coordinates', () => {
    expect(normalizer.validateCoordinates(30.04, 31.23)).toEqual({ status: 'valid', latitude: 30.04, longitude: 31.23 });
    expect(normalizer.validateCoordinates('30.008', '31.424').status).toBe('valid');
  });
  it('rejects out-of-range coordinates', () => {
    expect(normalizer.validateCoordinates(91, 31).status).toBe('invalid');
    expect(normalizer.validateCoordinates(30, -181).status).toBe('invalid');
  });
  it('rejects null-island placeholders', () => {
    expect(normalizer.validateCoordinates(0, 0).status).toBe('invalid');
  });
  it('rejects non-numeric coordinates', () => {
    expect(normalizer.validateCoordinates('abc', 'def').status).toBe('invalid');
  });
  it('reports missing coordinates as missing, not invalid', () => {
    expect(normalizer.validateCoordinates(null, undefined).status).toBe('missing');
  });
});

describe('geographic scope classification', () => {
  it('classifies provider sensor locations as stations', () => {
    expect(normalizer.classifyScope('sensor_community', 'valid')).toBe('station');
  });
  it('classifies gridded/model products as regional', () => {
    expect(normalizer.classifyScope('cams', 'valid')).toBe('regional');
    expect(normalizer.classifyScope('sentinel_5p', 'valid')).toBe('regional');
    expect(normalizer.classifyScope('power', 'valid')).toBe('regional');
  });
  it('only calls station networks stations when station identity exists', () => {
    expect(normalizer.classifyScope('waqi', 'valid')).toBe('regional');
    expect(normalizer.classifyScope('waqi', 'valid', { stationId: 'A123' })).toBe('station');
  });
  it('classifies FIRMS detections as points but simulated values as regional', () => {
    expect(normalizer.classifyScope('nasa_firms', 'valid')).toBe('point');
    expect(normalizer.classifyScope('nasa_firms', 'valid', { isSimulated: true })).toBe('regional');
  });
  it('never assigns a scope without valid coordinates', () => {
    expect(normalizer.classifyScope('waqi', 'missing')).toBe('unknown');
    expect(normalizer.classifyScope('waqi', 'invalid')).toBe('unknown');
  });
});

describe('normalization preserves temporal truth', () => {
  it('never coerces a date string into a numeric parameter', () => {
    const out = normalizer.normalize({ acq_date: '2026-12-05', frp: 14.93 });
    expect(out.acq_date).toBeUndefined();
    expect(out.frp.value).toBe(14.93);
  });
  it('keeps valid numeric parameters', () => {
    const out = normalizer.normalize({ pm25: { value: 12.5, unit: 'ug/m3' } });
    expect(out.pm25.value).toBe(12.5);
  });
});

describe('normalizeReading / toDBRow carry geography and time', () => {
  it('persists scope, coordinates, observed time and precision', () => {
    const r = normalizer.normalizeReading({
      source_type: 'nasa_firms', source_id: 'evt-1',
      latitude: 30.1, longitude: 31.2,
      timestamp: '2026-12-05T10:30:00Z',
      observed_at: '2026-12-05T10:30:00Z', time_precision: 'instant',
      parameters: { frp: 12 }, raw_response: {},
    });
    expect(r.geo_scope).toBe('point');
    expect(r.observed_at).toBe('2026-12-05T10:30:00.000Z');
    expect(r.time_precision).toBe('instant');
    const row = normalizer.toDBRow(r);
    expect(row.latitude).toBe(30.1);
    expect(row.longitude).toBe(31.2);
    expect(row.geoScope).toBe('point');
    expect(row.observedAt).toBe('2026-12-05T10:30:00.000Z');
    expect(row.isSimulated).toBe(false);
  });
  it('drops invalid coordinates instead of storing them', () => {
    const r = normalizer.normalizeReading({
      source_type: 'waqi', source_id: 'w1',
      latitude: 123, longitude: 31, parameters: {}, raw_response: {},
    });
    expect(r.latitude).toBeNull();
    expect(r.geo_scope).toBe('unknown');
  });
  it('marks simulated input explicitly', () => {
    const r = normalizer.normalizeReading({
      source_type: 'nasa_firms', source_id: 's1',
      latitude: 30, longitude: 31, is_simulated: true, parameters: {}, raw_response: {},
    });
    expect(r.is_simulated).toBe(true);
    expect(r.geo_scope).toBe('regional');
  });
});

describe('FIRMS acquisition time reconstruction', () => {
  it('combines acq_date and HHMM acq_time as UTC', () => {
    expect(firms.parseObservationTime('2026-12-05', '1030')).toEqual({ timestamp: '2026-12-05T10:30:00Z', precision: 'instant' });
    expect(firms.parseObservationTime('2026-12-05', '930')).toEqual({ timestamp: '2026-12-05T09:30:00Z', precision: 'instant' });
  });
  it('keeps date-only records day-precision instead of inventing a time', () => {
    expect(firms.parseObservationTime('2026-12-05', null)).toEqual({ timestamp: '2026-12-05T00:00:00Z', precision: 'day' });
  });
  it('rejects a year-only value instead of treating it as a date', () => {
    expect(firms.parseObservationTime('2026', '1030').precision).toBe('unknown');
    expect(firms.parseObservationTime('2026', '1030').timestamp).toBeNull();
  });
});
