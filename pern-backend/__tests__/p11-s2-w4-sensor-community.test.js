// Stage 2 W4 — Sensor.Community quality classification (Class C never counts
// toward the production gate; B requires documented co-location+calibration,
// which the SC payload never carries; D for simulated/unknown provenance).
const sc = require('../services/sources/sensor-community-source');
const { classifyCommunityStation } = sc;

describe('p11-s2-w4 classifyCommunityStation defaults', () => {
  it('defaults an identified low-cost station to class C, never production-gate eligible', () => {
    const r = classifyCommunityStation({
      sensorTypes: ['SDS011'], hasCoords: true, hasDeviceId: true, uptimeEvidence: true,
    });
    expect(r.quality_class).toBe('C');
    expect(r.class).toBe('C');
    expect(String(r)).toBe('C');
    expect(r.production_gate_eligible).toBe(false);
    expect(r.counts_toward_production_gate).toBe(false);
    expect(r.quality_evidence.join(' ')).toMatch(/community_low_cost/);
  });

  it('bare/empty input defaults to C', () => {
    expect(classifyCommunityStation().quality_class).toBe('C');
    expect(classifyCommunityStation({}).quality_class).toBe('C');
  });

  it('SPS30/BME280 sensor types do not upgrade beyond C', () => {
    const r = classifyCommunityStation({
      sensorTypes: ['SPS30', 'BME280'], hasCoords: true, hasDeviceId: true, uptimeEvidence: { days: 90 },
    });
    expect(r.quality_class).toBe('C');
    expect(r.production_gate_eligible).toBe(false);
  });
});

describe('p11-s2-w4 class B requires documented evidence', () => {
  it('B only with BOTH documented co-location and calibration metadata', () => {
    const r = classifyCommunityStation({
      sensorTypes: ['SDS011'], hasCoords: true, hasDeviceId: true, uptimeEvidence: true,
      coLocationEvidence: 'co-located with reference station X 2026-01-01..2026-02-01',
      calibrationEvidence: 'calibration report CAL-1 against reference analyser',
    });
    expect(r.quality_class).toBe('B');
    expect(r.production_gate_eligible).toBe(true);
  });

  it('only one of co-location/calibration stays C', () => {
    expect(classifyCommunityStation({
      hasDeviceId: true, hasCoords: true, coLocationEvidence: 'co-located somewhere',
    }).quality_class).toBe('C');
    expect(classifyCommunityStation({
      hasDeviceId: true, hasCoords: true,
      calibrationEvidence: { report: 'CAL-1', referenceStationId: 'ref-9' },
    }).quality_class).toBe('C');
  });
});

describe('p11-s2-w4 class D and missing identity', () => {
  it('D for simulated rows and explicit simulated/unknown provenance', () => {
    expect(classifyCommunityStation({ simulated: true, hasDeviceId: true, hasCoords: true }).quality_class).toBe('D');
    expect(classifyCommunityStation({ provenance: 'simulated', hasDeviceId: true, hasCoords: true }).quality_class).toBe('D');
    expect(classifyCommunityStation({ provenance: 'unknown', hasDeviceId: true, hasCoords: true }).quality_class).toBe('D');
    expect(classifyCommunityStation({ provenance: 'unknown' }).counts_toward_production_gate).toBe(false);
  });

  it('D for a row with neither device id nor coords; missing device id alone stays C with evidence', () => {
    expect(classifyCommunityStation({ hasDeviceId: false, hasCoords: false }).quality_class).toBe('D');
    const missingId = classifyCommunityStation({
      sensorTypes: ['SDS011'], hasDeviceId: false, hasCoords: true,
    });
    expect(missingId.quality_class).toBe('C');
    expect(missingId.quality_evidence).toContain('missing_device_id');
    expect(missingId.production_gate_eligible).toBe(false);
    const missingCoords = classifyCommunityStation({
      sensorTypes: ['SDS011'], hasDeviceId: true, hasCoords: false,
    });
    expect(missingCoords.quality_evidence).toContain('missing_coords');
  });
});

describe('p11-s2-w4 adapter mapping', () => {
  const item = (over = {}) => ({
    id: 99,
    sensor: { id: 1234, sensor_type: { id: 1, name: 'SDS011' } },
    location: { city: 'Cairo', latitude: '30.1', longitude: '31.2' },
    timestamp: '2026-12-28 10:15:00',
    sensordatavalues: [
      { value_type: 'P2', value: '12.5' },
      { value_type: 'P1', value: '20.1' },
      { value_type: 'temperature', value: '21.0' },
      { value_type: 'humidity', value: '40' },
      { value_type: 'pressure', value: '1013' },
    ],
    ...over,
  });

  it('captures device/sensor-type identity, registry coords, PM, and class C metadata', () => {
    const row = sc._mapItem(item());
    expect(row).toMatchObject({
      station_id: '1234', device_id: '1234', sensor_type: 'SDS011',
      latitude: 30.1, longitude: 31.2, coords_source: 'device_registry',
      pm25: 12.5, pm10: 20.1, quality_class: 'C', timestamp_valid: true,
    });
    expect(row.sensor_types).toContain('SDS011');
    expect(row.source_id).toBe('sc_1234_2026-12-28T10:15:00.000Z');
    expect(row.quality_evidence.join(' ')).toMatch(/no_colocation_or_calibration/);
    // Existing fields unchanged
    expect(row.location).toBe('Cairo');
    expect(row.station_name).toBe('Cairo');
    expect(row.simulated).toBe(false);
  });

  it('invalid timestamp is omitted (never invented), timestamp_valid=false', () => {
    const row = sc._mapItem(item({ timestamp: 'not-a-date' }));
    expect(row.timestamp_valid).toBe(false);
    expect(row.timestamp).toBeUndefined();
    expect(row.observed_at).toBeUndefined();
    expect(row.source_id).toBe('sc_1234');
    expect(sc._parseTimestamp('garbage')).toBeNull();
    expect(sc._parseTimestamp(null)).toBeNull();
    expect(sc._parseTimestamp(12345)).toBeNull();
  });

  it('implausible PM values (negative/huge/non-finite) are nulled and flagged, not passed through', () => {
    const row = sc._mapItem(item({
      sensordatavalues: [
        { value_type: 'P2', value: '-5' },
        { value_type: 'P1', value: '99999' },
        { value_type: 'temperature', value: 'abc' },
        { value_type: 'humidity', value: '150' },
      ],
    }));
    expect(row.pm25).toBeNull();
    expect(row.pm10).toBeNull();
    expect(row.temperature).toBeNull();
    expect(row.humidity).toBeNull();
    expect(row.quality_flags).toEqual(expect.arrayContaining([
      'implausible_pm25', 'implausible_pm10', 'implausible_temperature', 'implausible_humidity',
    ]));
  });

  it('missing device id and coords are captured as null, not fabricated', () => {
    const row = sc._mapItem({ sensordatavalues: [{ value_type: 'P2', value: '3' }] });
    expect(row.station_id).toBeNull();
    expect(row.device_id).toBeNull();
    expect(row.sensor_type).toBeNull();
    expect(row.latitude).toBeNull();
    expect(row.coords_source).toBeNull();
    expect(row.quality_evidence).toContain('missing_device_id');
    expect(row.quality_evidence).toContain('sensor_type_not_captured');
    expect(row.pm25).toBe(3);
  });

  it('dedupes rows by source_id within a fetch and labels the simulated fallback class D', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [item(), item()],
    }));
    const rows = await sc.fetchByBox(31, 30, 32, 31);
    expect(rows).toHaveLength(1);

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const fallback = await sc.fetchByBox(31, 30, 32, 31);
    expect(fallback[0].simulated).toBe(true);
    expect(fallback[0].quality_class).toBe('D');
    expect(fallback[0].device_id).toBeNull();
    expect(fallback[0].coords_source).toBe('bbox_centre_of_requested_box');
  });
});
