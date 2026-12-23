// Environmental ingestion/evidence completion tests.
//
// Hermetic: provider HTTP is stubbed and the PostgreSQL pool's query method is
// replaced with a mock, so no network or database is required. The same real
// evidence module and environmental router are exercised end to end.

const express = require('express');
const request = require('supertest');

const { pool } = require('../models/connection');
const normalizer = require('../services/data-normalizer');
const power = require('../services/sources/power-source');
const sensorCommunity = require('../services/sources/sensor-community-source');
const evidence = require('../services/environmental-evidence');
const environmentalRouter = require('../routes/environmental');

const queryMock = vi.fn();
const originalQuery = pool.query;

// Adapters capture credential env vars at module load. Re-require a fresh
// instance so a test can control that environment without depending on which
// module was loaded first.
function freshRequire(modulePath) {
  const resolved = require.resolve(modulePath);
  delete require.cache[resolved];
  return require(modulePath);
}

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/environmental', environmentalRouter);
  return app;
}

// Represents a persisted external_readings row exactly as pg would return it
// (NUMERIC comes back as a string, timestamps as Date).
function evidenceRow(overrides = {}) {
  return {
    id: 1,
    source_type: 'power',
    source_id: 'power_1',
    timestamp: new Date('2026-12-19T00:00:00Z'),
    parameters: {},
    raw_response: {},
    data_quality: '0.900',
    provenance: 'external_observation',
    latitude: 30.04,
    longitude: 31.23,
    geo_scope: 'regional',
    station_id: null,
    station_name: null,
    observed_at: null,
    retrieved_at: null,
    time_precision: 'unknown',
    is_simulated: false,
    ...overrides,
  };
}

beforeAll(() => { pool.query = queryMock; });
afterAll(() => { pool.query = originalQuery; });
beforeEach(() => { queryMock.mockReset(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('NASA POWER missing-value sentinels', () => {
  it('maps -999 fills to null in a daily series and keeps real measurements', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        properties: {
          parameter: {
            T2M: { 20261220: -999, 20261221: 25.5 },
            T2M_MAX: { 20261220: -999, 20261221: 30 },
            T2M_MIN: { 20261220: -999, 20261221: 18 },
            PRECTOTCORR: { 20261220: -999, 20261221: 0 },
            RH2M: { 20261220: -999, 20261221: -999 },
            WS2M: { 20261220: -999, 20261221: 3.2 },
          },
        },
      }),
    }));

    const rows = await power.fetchDailySeries(30, 31, new Date('2026-12-20'), new Date('2026-12-21'));

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      temperature: null, temperature_max: null, temperature_min: null,
      precipitation: null, humidity: null, wind_speed: null,
    });
    expect(rows[1]).toMatchObject({
      temperature: 25.5, temperature_max: 30, temperature_min: 18,
      precipitation: 0, humidity: null, wind_speed: 3.2,
    });
    expect(JSON.stringify(rows)).not.toContain('-999');
  });

  it('never surfaces an all-fill day as the latest observation', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        properties: {
          parameter: {
            // Newest day is entirely missing; the day before has data.
            T2M: { 20261220: 20, 20261221: -999 },
            PRECTOTCORR: { 20261220: 1.2, 20261221: -999 },
          },
        },
      }),
    }));

    const sample = await power.fetchByGeo(30, 31);

    expect(sample.temperature).toBe(20);
    expect(sample.precipitation).toBe(1.2);
    expect(sample.timestamp.toISOString().slice(0, 10)).toBe('2026-12-20');
  });

  it('falls back to flagged simulation when every value is a fill', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ properties: { parameter: { T2M: { 20261221: -999 }, RH2M: { 20261221: -999 } } } }),
    }));

    const sample = await power.fetchByGeo(30, 31);

    expect(sample.simulated).toBe(true);
    expect(JSON.stringify(sample)).not.toContain('-999');
  });

  it('does not mutate the caller-provided start date on the fallback path', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const start = new Date('2026-12-01');
    const startMs = start.getTime();
    await power.fetchDailySeries(30, 31, start, new Date('2026-12-03'));
    expect(start.getTime()).toBe(startMs);
  });

  it('detects numeric and quoted sentinels but not real values', () => {
    expect(normalizer.isMissingValue(-999)).toBe(true);
    expect(normalizer.isMissingValue('-999')).toBe(true);
    expect(normalizer.isMissingValue(-9999)).toBe(true);
    expect(normalizer.isMissingValue(null)).toBe(true);
    expect(normalizer.isMissingValue(0)).toBe(false);
    expect(normalizer.isMissingValue(12.5)).toBe(false);
    expect(normalizer.isMissingValue('12.5')).toBe(false);
  });

  it('drops sentinels during normalization while keeping zero-valued measurements', () => {
    const out = normalizer.normalize({
      temperature: -999,
      humidity: { value: '-999', unit: '%' },
      precipitation: 0,
      pm25: 12,
    });
    expect(out.temperature).toBeUndefined();
    expect(out.humidity).toBeUndefined();
    expect(out.precipitation.value).toBe(0);
    expect(out.pm25.value).toBe(12);
  });

  it('refuses to persist a reading whose parameters are all fills', async () => {
    const gi = require('../services/global-ingestion');
    const db = require('../db');
    vi.spyOn(gi, '_fetchAdapter').mockResolvedValue({ temperature: -999, latitude: 30, longitude: 31 });
    const save = vi.spyOn(db, 'saveExternalReading').mockResolvedValue({});
    vi.spyOn(db, 'upsertGlobalDataSource').mockResolvedValue({});
    const source = gi.registerSource({ id: 'power', name: 'NASA POWER', priority: 1, frequency: 60 });

    const out = await gi.fetchFromSource(source, 30, 31);

    expect(out).toBeNull();
    expect(save).not.toHaveBeenCalled();
    expect(source.last_error_kind).toBe('no_usable_data');
    expect(gi._classifyFailure('power', new Error('adapter returned no usable measurements')))
      .toBe('no_usable_data');
  });

  it('schedules multi-hour cadences in the hour field, not as minute steps', () => {
    const gi = require('../services/global-ingestion');
    expect(gi._cronExpression(15)).toBe('*/15 * * * *');
    expect(gi._cronExpression(30)).toBe('*/30 * * * *');
    expect(gi._cronExpression(60)).toBe('0 */1 * * *');
    // `*/180` / `*/360` in the minute field would run hourly, not 3/6-hourly.
    expect(gi._cronExpression(180)).toBe('0 */3 * * *');
    expect(gi._cronExpression(360)).toBe('0 */6 * * *');
  });
});

describe('evidence parameter cleaning', () => {
  it('removes sentinel, temporal and null pseudo-measurements', () => {
    expect(evidence.cleanParameters({
      a: -999,
      b: { value: -999, unit: 'C' },
      c: { value: '-999' },
      d: 0,
      e: { value: 0 },
      f: { value: null },
      acq_date: { value: 2026 },
      g: 12.5,
    })).toEqual({
      d: { value: 0, unit: '' },
      e: { value: 0 },
      g: { value: 12.5, unit: '' },
    });
  });

  it('recursively scrubs sentinels from raw provider payloads', () => {
    expect(evidence.scrubSentinels({
      temperature: -999,
      pm25: 5,
      nested: { humidity: '-999', ok: 2 },
      date: '2026-12-05',
    })).toEqual({
      temperature: null,
      pm25: 5,
      nested: { humidity: null, ok: 2 },
      date: '2026-12-05',
    });
  });
});

describe('geographic validation', () => {
  it('derives coordinate status with the same policy as ingest', () => {
    expect(evidence.deriveCoordStatus(null, 31)).toBe('missing');
    expect(evidence.deriveCoordStatus('', 31)).toBe('missing');
    expect(evidence.deriveCoordStatus(undefined, undefined)).toBe('missing');
    expect(evidence.deriveCoordStatus(0, 0)).toBe('invalid'); // Null Island
    expect(evidence.deriveCoordStatus(91, 31)).toBe('invalid');
    expect(evidence.deriveCoordStatus(30, -181)).toBe('invalid');
    expect(evidence.deriveCoordStatus('abc', 31)).toBe('invalid');
    expect(evidence.deriveCoordStatus(30.04, 31.23)).toBe('valid');
    expect(evidence.deriveCoordStatus('30.04', '31.23')).toBe('valid');
  });

  it('classifies station scope only when provider identity exists', () => {
    const reading = (over = {}) => normalizer.normalizeReading({
      source_type: 'waqi', source_id: 'w1', latitude: 30, longitude: 31,
      parameters: { pm25: 12 }, raw_response: {}, ...over,
    });
    expect(reading().geo_scope).toBe('regional');
    expect(reading({ station_name: 'Cairo' }).geo_scope).toBe('station');
    expect(reading({ station_id: 'A1' }).geo_scope).toBe('station');
    expect(reading({ latitude: null }).geo_scope).toBe('unknown');
  });

  it('parses valid bbox and rejects malformed, out-of-range or inverted ones', () => {
    expect(evidence.parseBbox('30,30,32,32')).toEqual({ minLng: 30, minLat: 30, maxLng: 32, maxLat: 32 });
    expect(evidence.parseBbox(undefined)).toBeNull();
    for (const bad of ['1,2,3', 'a,b,c,d', '0,-91,1,2', '0,0,181,2', '32,30,30,32', '30,32,32,30']) {
      let err;
      try { evidence.parseBbox(bad); } catch (e) { err = e; }
      expect(err, `bbox ${bad} should be rejected`).toBeTruthy();
      expect(err.status).toBe(400);
    }
  });

  it('clamps limits to the documented default and maximum', () => {
    expect(evidence.clampLimit(undefined)).toBe(30);
    expect(evidence.clampLimit('5')).toBe(5);
    expect(evidence.clampLimit('100000')).toBe(200);
    expect(evidence.clampLimit('abc')).toBe(30);
    expect(evidence.clampLimit('-3')).toBe(30);
    expect(evidence.clampLimit('5', 10, 20)).toBe(5);
  });
});

describe('adapter station identity', () => {
  it('keeps Sensor.Community provider station identity and coordinates', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [{
        id: 99,
        sensor: { id: 1234 },
        location: { city: 'Cairo', latitude: '30.1', longitude: '31.2' },
        sensordatavalues: [
          { value_type: 'P2', value: '12.5' },
          { value_type: 'P1', value: '20.1' },
        ],
      }],
    }));

    const rows = await sensorCommunity.fetchByBox(31, 30, 32, 31);

    expect(rows[0]).toMatchObject({
      station_id: '1234', station_name: 'Cairo', latitude: '30.1', longitude: '31.2',
    });
    expect(rows[0].pm25).toBe(12.5);
    expect(rows[0].pm10).toBe(20.1);
  });

  it('uses OpenAQ station identity and station coordinates, not the requested point', async () => {
    const old = process.env.OPENAQ_API_KEY;
    process.env.OPENAQ_API_KEY = 'test-key';
    try {
      const openaq = freshRequire('../services/sources/openaq-source');
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          results: [{
            id: 777,
            name: 'Cairo Station',
            coordinates: { latitude: 30.11, longitude: 31.22 },
            parameters: [{ parameter: { name: 'pm25', units: 'ug/m3' }, lastValue: 8.5 }],
          }],
        }),
      }));

      const out = await openaq.fetchByLocation(30, 31);

      expect(out).toMatchObject({
        station_id: '777', station_name: 'Cairo Station', latitude: 30.11, longitude: 31.22,
      });
      expect(out.pm25).toEqual({ value: 8.5, unit: 'ug/m3' });
    } finally {
      if (old === undefined) delete process.env.OPENAQ_API_KEY;
      else process.env.OPENAQ_API_KEY = old;
    }
  });

  it('uses WAQI city identity and coordinates when a key is configured', async () => {
    const old = process.env.WAQI_API_KEY;
    process.env.WAQI_API_KEY = 'test-key';
    try {
      const waqi = freshRequire('../services/sources/waqi-source');
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          status: 'ok',
          data: { aqi: 55, city: { name: 'Cairo', geo: [30.05, 31.25] }, iaqi: { pm25: { v: 10 }, t: { v: 22 } } },
        }),
      }));

      const out = await waqi.fetchByGeo(30, 31);

      expect(out).toMatchObject({ station_name: 'Cairo', latitude: 30.05, longitude: 31.25 });
      expect(out.pm25).toEqual({ value: 10, unit: 'iaqi' });
      expect(out.temperature).toEqual({ value: 22, unit: 'C' });
    } finally {
      if (old === undefined) delete process.env.WAQI_API_KEY;
      else process.env.WAQI_API_KEY = old;
    }
  });

  it('gives repeated FIRMS detections a stable dedup key', async () => {
    const old = process.env.NASA_FIRMS_API_KEY;
    delete process.env.NASA_FIRMS_API_KEY;
    try {
      const firms = freshRequire('../services/sources/nasa-firms-source');
      const csv = 'latitude,longitude,acq_date,acq_time,satellite,frp,bright_ti4,confidence\n'
        + '30.12345,31.23456,2026-12-05,1030,VIIRS-SNPP,12.5,350.1,0.8\n';
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, text: async () => csv }));

      const first = await firms.fetchFires(30, 31);
      const second = await firms.fetchFires(30, 31);

      expect(first[0].source_id).toBe(second[0].source_id);
      expect(first[0].source_id).toMatch(/^nasa_firms_2026-12-05_1030_/);
      expect(first[0].observed_at).toBe('2026-12-05T10:30:00Z');
      expect(first[0].time_precision).toBe('instant');
    } finally {
      if (old === undefined) delete process.env.NASA_FIRMS_API_KEY;
      else process.env.NASA_FIRMS_API_KEY = old;
    }
  });
});

describe('provenance and persistence fields', () => {
  const reading = (over = {}) => normalizer.normalizeReading({
    source_type: 'waqi', source_id: 'w1', latitude: 30, longitude: 31,
    parameters: { pm25: 12 }, raw_response: {}, ...over,
  });

  it('defaults real data to external_observation and marks simulations', () => {
    expect(reading().provenance).toBe('external_observation');
    expect(reading({ is_simulated: true }).provenance).toBe('simulated');
    expect(reading({ is_simulated: true }).is_simulated).toBe(true);
    expect(reading({ provenance: 'forecast' }).provenance).toBe('forecast');
    expect(reading({ provenance: 'made-up' }).provenance).toBe('external_observation');
  });

  it('carries geography, observation time, precision and station identity to the DB row', () => {
    const row = normalizer.toDBRow(reading({
      observed_at: '2026-12-05T10:30:00Z',
      time_precision: 'instant',
      station_id: 'A1',
    }));
    expect(row).toMatchObject({
      latitude: 30,
      longitude: 31,
      geoScope: 'station',
      stationId: 'A1',
      observedAt: '2026-12-05T10:30:00.000Z',
      timePrecision: 'instant',
      isSimulated: false,
      provenance: 'external_observation',
    });
  });
});

describe('environmental evidence queries', () => {
  it('legacyReadings keeps the full normalized contract and cleans values', async () => {
    queryMock.mockResolvedValue({
      rows: [evidenceRow({
        parameters: {
          temperature: { value: -999, unit: 'C' },
          humidity: { value: 55, unit: '%' },
          acq_date: { value: 2026 },
          precipitation: -999,
        },
        raw_response: { temperature: -999, nested: { humidity: '-999' }, ok: 4 },
      })],
    });

    const out = await evidence.legacyReadings('power', 5);

    expect(queryMock.mock.calls[0][1]).toEqual(['power', 5]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      id: 1,
      source_type: 'power',
      source_id: 'power_1',
      coord_status: 'valid',
      source_quality: 0.9,
      geo_scope: 'regional',
      is_simulated: false,
    });
    expect(typeof out[0].source_quality).toBe('number');
    expect(out[0].parameters).toEqual({ humidity: { value: 55, unit: '%' } });
    expect(out[0].raw_response).toEqual({ temperature: null, nested: { humidity: null }, ok: 4 });
    for (const key of [
      'id', 'source_type', 'source_id', 'latitude', 'longitude', 'coord_status',
      'timestamp', 'parameters', 'raw_response', 'source_quality', 'provenance',
      'geo_scope', 'station_id', 'station_name', 'observed_at', 'retrieved_at',
      'time_precision', 'is_simulated',
    ]) {
      expect(out[0]).toHaveProperty(key);
    }
  });

  it('legacyReadings reports Null Island coordinates as invalid', async () => {
    queryMock.mockResolvedValue({ rows: [evidenceRow({ latitude: 0, longitude: 0 })] });
    const out = await evidence.legacyReadings();
    expect(out[0].coord_status).toBe('invalid');
  });

  it('GET /sources returns persisted summaries plus the registry', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ source_type: 'power', readings: 3 }] })
      .mockResolvedValueOnce({ rows: [{ id: 7, name: 'NASA POWER' }] });

    const res = await request(makeApp()).get('/api/environmental/sources');

    expect(res.status).toBe(200);
    expect(res.body.sources).toEqual([{ source_type: 'power', readings: 3 }]);
    expect(res.body.registry).toEqual([{ id: 7, name: 'NASA POWER' }]);
  });

  it('GET /readings applies source, bbox and pagination in SQL', async () => {
    queryMock.mockResolvedValue({ rows: [] });

    const res = await request(makeApp())
      .get('/api/environmental/readings?source=power&bbox=30,30,32,32&limit=2');

    expect(res.status).toBe(200);
    const [sql, params] = queryMock.mock.calls[0];
    expect(sql).toContain('source_type = $1');
    expect(sql).toContain('latitude BETWEEN $2 AND $3');
    expect(sql).toContain('longitude BETWEEN $4 AND $5');
    expect(sql).toContain('LIMIT $6');
    expect(params).toEqual(['power', 30, 32, 30, 32, 2]);
  });

  it('GET /readings degrades a non-numeric limit to the default', async () => {
    queryMock.mockResolvedValue({ rows: [] });
    const res = await request(makeApp()).get('/api/environmental/readings?limit=abc');
    expect(res.status).toBe(200);
    expect(queryMock.mock.calls[0][1]).toEqual([30]);
  });

  it('GET /readings rejects invalid scope, inverted bbox and inverted time range', async () => {
    const app = makeApp();
    for (const url of [
      '/api/environmental/readings?scope=bogus',
      '/api/environmental/readings?bbox=32,30,30,32',
      '/api/environmental/readings?since=2026-12-10T00:00:00Z&until=2026-12-01T00:00:00Z',
    ]) {
      const res = await request(app).get(url);
      expect(res.status, url).toBe(400);
    }
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('GET /readings never serves sentinel parameters or raw values', async () => {
    queryMock.mockResolvedValue({
      rows: [evidenceRow({
        parameters: { temperature: { value: -999, unit: 'C' }, humidity: { value: 50, unit: '%' } },
        raw_response: { temperature: -999, humidity: 50 },
      })],
    });

    const res = await request(makeApp()).get('/api/environmental/readings?source=power&limit=1');

    expect(res.status).toBe(200);
    expect(res.body[0].parameters).toEqual({ humidity: { value: 50, unit: '%' } });
    expect(res.body[0].raw_response).toEqual({ temperature: null, humidity: 50 });
    expect(JSON.stringify(res.body)).not.toContain('-999');
  });

  it('GET /latest uses one row per source', async () => {
    queryMock.mockResolvedValue({ rows: [evidenceRow()] });
    const res = await request(makeApp()).get('/api/environmental/latest');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(queryMock.mock.calls[0][0]).toContain('DISTINCT ON (source_type)');
  });

  it('GET /events only queries genuine non-simulated point events with valid coordinates', async () => {
    queryMock.mockResolvedValue({ rows: [] });

    const res = await request(makeApp()).get('/api/environmental/events?source=nasa_firms&limit=5');

    expect(res.status).toBe(200);
    const [sql, params] = queryMock.mock.calls[0];
    expect(sql).toContain("geo_scope = 'point'");
    expect(sql).toContain('latitude IS NOT NULL');
    expect(sql).toContain('NOT (latitude = 0 AND longitude = 0)');
    expect(sql).toContain('is_simulated = FALSE');
    expect(params).toEqual(['nasa_firms', 5]);
  });
});
