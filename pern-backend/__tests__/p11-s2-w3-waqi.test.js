/**
 * Stage 2 W3 — WAQI source honesty (p11-s2-w3).
 * Fixtures only: no live token, no live HTTP. WAQI `iaqi.*.v` values are
 * individual pollutant AQI sub-indices (dimensionless), NOT concentrations;
 * the headline `aqi` is the max IAQI. Neither may be labelled µg/m³.
 */
const waqi = require('../services/sources/waqi-source');
const normalizer = require('../services/data-normalizer');

const FEED = {
  status: 'ok',
  data: {
    idx: 12345,
    aqi: 87,
    dominentpol: 'pm25',
    city: { name: 'Cairo (fixture)', geo: [30.05, 31.25] },
    time: { iso: '2026-12-30T10:00:00+02:00' },
    iaqi: {
      pm25: { v: 87 },
      pm10: { v: 54 },
      o3: { v: 40 },
      t: { v: 21 },
      h: { v: 45 },
      p: { v: 1013 },
      w: { v: 3 },
    },
  },
};

function stubFeed(body) {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => body });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('p11-s2-w3 WAQI honesty', () => {
  const savedKey = process.env.WAQI_API_KEY;

  afterEach(() => {
    if (savedKey === undefined) delete process.env.WAQI_API_KEY;
    else process.env.WAQI_API_KEY = savedKey;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('configStatus is honestly unavailable without a token (live probe equivalent)', () => {
    delete process.env.WAQI_API_KEY;
    expect(waqi.configStatus()).toEqual({
      configured: false,
      apiKeyEnv: 'WAQI_API_KEY',
      reason: 'WAQI_API_KEY is not set; live WAQI requests cannot be made',
    });
    expect(waqi.isConfigured()).toBe(false);
  });

  it('blank/whitespace token counts as unconfigured, not configured', () => {
    process.env.WAQI_API_KEY = '   ';
    expect(waqi.configStatus().configured).toBe(false);
    expect(waqi.isConfigured()).toBe(false);
  });

  it('simulated fallback is self-labelled and makes no HTTP call without a token', async () => {
    delete process.env.WAQI_API_KEY;
    const fetchMock = stubFeed(FEED);
    const out = await waqi.fetchByGeo(30.0444, 31.2357);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(out.simulated).toBe(true);
    expect(out.simulation_reason).toMatch(/WAQI_API_KEY is not set/);
    expect(out.station_id).toBeUndefined();
    expect(out.latitude).toBeUndefined();
  });

  it('live failure falls back labelled, never as a real station reading', async () => {
    process.env.WAQI_API_KEY = 'test-key-fixture';
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down (fixture)')));
    const out = await waqi.fetchByGeo(30.0444, 31.2357);
    expect(out.simulated).toBe(true);
    expect(out.simulation_reason).toMatch(/network down/);
    expect(out.station_id).toBeUndefined();
  });

  it('iaqi pm25 stays an IAQI index (unit iaqi), never a µg/m³ concentration; headline aqi ≠ pm25', async () => {
    process.env.WAQI_API_KEY = 'test-key-fixture';
    stubFeed(FEED);
    const out = await waqi.fetchByGeo(30.0, 31.0);
    expect(out.simulated).toBeUndefined();
    expect(out.pm25).toEqual({ value: 87, unit: 'iaqi' });
    expect(out.pm25.unit).not.toBe('ug/m3');
    expect(out.aqi).toBe(87); // headline index, kept separate under `aqi`
    expect(out.dominant_pollutant).toBe('pm25');
    expect(out.temperature).toEqual({ value: 21, unit: 'C' });
    expect(out.wind).toEqual({ value: 3, unit: 'm/s' });
    // Station identity/coords come from the provider, not the request point.
    expect(out.station_id).toBe('12345');
    expect(out.source_id).toBe('waqi_12345');
    expect(out.station_name).toBe('Cairo (fixture)');
    expect(out.latitude).toBe(30.05);
    expect(out.longitude).toBe(31.25);
    expect(out.observed_at).toBe('2026-12-30T08:00:00.000Z');
  });

  it('downstream normalizer preserves iaqi unit (does not relabel as µg/m³)', async () => {
    process.env.WAQI_API_KEY = 'test-key-fixture';
    stubFeed(FEED);
    const out = await waqi.fetchByGeo(30.0, 31.0);
    const reading = normalizer.normalizeReading({
      source_type: 'waqi', source_id: out.source_id,
      latitude: out.latitude, longitude: out.longitude,
      timestamp: out.timestamp, observed_at: out.observed_at,
      station_id: out.station_id, station_name: out.station_name,
      parameters: out, raw_response: out,
    });
    expect(reading.parameters.pm25.value).toBe(87);
    expect(reading.parameters.pm25.unit).toBe('iaqi'); // never relabelled ug/m3
    expect(reading.station_id).toBe('12345');
    expect(reading.geo_scope).toBe('station');
  });

  it('WAQI "-" sentinels become null, never string values', async () => {
    process.env.WAQI_API_KEY = 'test-key-fixture';
    stubFeed({
      status: 'ok',
      data: {
        idx: 999,
        aqi: '-',
        city: { name: 'Fixture', geo: ['-', null] },
        iaqi: { pm25: { v: '-' }, t: { v: '-' } },
      },
    });
    const out = await waqi.fetchByGeo(30.0, 31.0);
    expect(out.aqi).toBeNull();
    expect(out.pm25).toBeNull();
    expect(out.temperature).toBeNull();
    expect(out.latitude).toBeNull();
    expect(out.station_id).toBe('999');
  });

  it('time.s without iso uses WAQI time.tz offset, never fabricated UTC', async () => {
    process.env.WAQI_API_KEY = 'test-key-fixture';
    stubFeed({
      status: 'ok',
      data: {
        idx: 7, aqi: 40,
        city: { name: 'Fixture', geo: [30.05, 31.25] },
        time: { s: '2026-12-30 10:00:00', tz: '+02:00' },
        iaqi: { pm25: { v: 40 } },
      },
    });
    const out = await waqi.fetchByGeo(30.0, 31.0);
    expect(out.observed_at).toBe('2026-12-30T08:00:00.000Z');
  });

  it('time.s with no tz reports unknown time instead of inventing UTC', async () => {
    process.env.WAQI_API_KEY = 'test-key-fixture';
    stubFeed({
      status: 'ok',
      data: {
        idx: 7, aqi: 40,
        city: { name: 'Fixture', geo: [30.05, 31.25] },
        time: { s: '2026-12-30 10:00:00' },
        iaqi: { pm25: { v: 40 } },
      },
    });
    const out = await waqi.fetchByGeo(30.0, 31.0);
    expect(out.timestamp).toBeUndefined();
    expect(out.observed_at).toBeUndefined();
  });

  it('fetchByCity without a token simulates neutrally with no claimed coordinates', async () => {
    delete process.env.WAQI_API_KEY;
    const fetchMock = stubFeed(FEED);
    const out = await waqi.fetchByCity('Paris');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(out.simulated).toBe(true);
    expect(out.latitude).toBeUndefined();
    expect(out.longitude).toBeUndefined();
  });
});
