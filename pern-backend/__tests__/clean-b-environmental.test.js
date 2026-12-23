// Subagent B (Environmental Data) — clean rebuild regression tests.
//
// Hermetic: provider HTTP and the PostgreSQL pool are stubbed. Covers
//   - Open-Meteo registered as a scheduled ingestion source (and only once),
//   - OpenAQ missing-key handling (skip + health status, no simulation),
//   - provider health / freshness / retry recovery bookkeeping,
//   - feature-ETL consuming Open-Meteo without a second scheduler,
//   - SoilGrids availability caching and honest failure degradation,
//   - /api/environmental read filters, pagination, empty states, DB failure.
const express = require('express');
const request = require('supertest');

const { pool } = require('../models/connection');
const db = require('../db');
const globalIngestion = require('../services/global-ingestion');
const trustEngine = require('../services/trust-engine');
const evidence = require('../services/environmental-evidence');
const environmentalRouter = require('../routes/environmental');
const featureEtl = require('../services/feature-etl');
const soilgrids = require('../services/soilgrids-client');
const openaq = require('../services/sources/openaq-source');
const openMeteo = require('../services/sources/open-meteo-source');
const power = require('../services/sources/power-source');
const cams = require('../services/sources/cams-source');

const withEnv = async (name, value, fn) => {
  const previous = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  try {
    return await fn();
  } finally {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  }
};

const stubPersistence = () => ({
  upsert: vi.spyOn(db, 'upsertGlobalDataSource').mockResolvedValue({}),
  lastFetch: vi.spyOn(db, 'setSourceLastFetch').mockResolvedValue({}),
  virtual: vi.spyOn(db, 'createVirtualSensor').mockResolvedValue({}),
  save: vi.spyOn(db, 'saveExternalReading').mockResolvedValue({}),
  trust: vi.spyOn(trustEngine, 'computeConfidenceWithAI').mockResolvedValue({}),
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Open-Meteo scheduled ingestion', () => {
  afterEach(() => {
    globalIngestion.stopScheduler();
  });

  it('registers exactly one cron job per source (Open-Meteo included) and is idempotent', () => {
    vi.spyOn(db, 'upsertGlobalDataSource').mockResolvedValue({});

    const firstCount = globalIngestion.startScheduler();
    const firstJobs = [...globalIngestion.getJobs()].sort();

    expect(firstCount).toBe(firstJobs.length);
    expect(new Set(firstJobs).size).toBe(firstJobs.length);
    expect(firstJobs).toContain('open_meteo');
    expect(globalIngestion.getSourceDefinitions().map((s) => s.id)).toContain('open_meteo');
    // Feature ETL is an on-demand consumer, never a second cron producer.
    expect(firstJobs.some((j) => /feature|etl/i.test(j))).toBe(false);

    const secondCount = globalIngestion.startScheduler();
    expect(secondCount).toBe(firstCount);
    expect([...globalIngestion.getJobs()].sort()).toEqual(firstJobs);
    expect(globalIngestion.getStats().scheduler_running).toBe(true);
  });

  it('persists a real Open-Meteo forecast through the ingestion pipeline', async () => {
    const stubs = stubPersistence();
    const fetchSpy = vi.spyOn(openMeteo, 'fetchByGeo').mockResolvedValue({
      latitude: 30.5,
      longitude: 31.2,
      timestamp: new Date('2026-12-24T00:00:00Z'),
      temperature: 21.5,
      temperature_max: 26,
      temperature_min: 15,
      precipitation: 0,
      nwp_lead_hours: 24,
    });
    const source = globalIngestion.registerSource({ id: 'open_meteo', name: 'Open-Meteo', priority: 2, frequency: 360 });

    const out = await globalIngestion.fetchFromSource(source, 30.5, 31.2);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(out).not.toBeNull();
    expect(out.source_type).toBe('open_meteo');
    expect(out.geo_scope).toBe('regional');
    expect(out.provenance).toBe('forecast');
    // Lead time is temporal metadata, not a measurement.
    expect(out.parameters.nwp_lead_hours).toBeUndefined();
    expect(out.parameters.temperature.value).toBe(21.5);
    expect(stubs.save).toHaveBeenCalledTimes(1);
    expect(globalIngestion.getStats().sources.open_meteo.status).toBe('ok');
  });

  it('refuses simulated Open-Meteo output instead of persisting it', async () => {
    const stubs = stubPersistence();
    vi.spyOn(openMeteo, 'fetchByGeo').mockResolvedValue({ simulated: true, temperature: 20, latitude: 30.5, longitude: 31.2 });
    const source = globalIngestion.registerSource({ id: 'open_meteo', name: 'Open-Meteo', priority: 2, frequency: 360 });

    const out = await globalIngestion.fetchFromSource(source, 30.5, 31.2);

    expect(out).toBeNull();
    expect(stubs.save).not.toHaveBeenCalled();
    const health = globalIngestion.getStats().sources.open_meteo;
    expect(health.status).toBe('unavailable');
    expect(health.kind).toBe('synthetic_fallback');
  });

  it('refuses a forecast row that carries only lead time, not a measurement', async () => {
    const stubs = stubPersistence();
    vi.spyOn(openMeteo, 'fetchByGeo').mockResolvedValue({
      latitude: 30.5, longitude: 31.2, temperature: null, precipitation: null, nwp_lead_hours: 24,
    });
    const source = globalIngestion.registerSource({ id: 'open_meteo', name: 'Open-Meteo', priority: 2, frequency: 360 });

    const out = await globalIngestion.fetchFromSource(source, 30.5, 31.2);

    expect(out).toBeNull();
    expect(stubs.save).not.toHaveBeenCalled();
    expect(globalIngestion.getStats().sources.open_meteo.kind).toBe('no_usable_data');
  });
});

describe('provider configuration, health, freshness and recovery', () => {
  it('skips OpenAQ when OPENAQ_API_KEY is absent: missing_config health, no simulation', async () => {
    await withEnv('OPENAQ_API_KEY', undefined, async () => {
      const stubs = stubPersistence();
      const fetchSpy = vi.spyOn(openaq, 'fetchByLocation');
      const sourceDef = globalIngestion.getSourceDefinitions().find((s) => s.id === 'openaq');
      expect(sourceDef.skipWhenUnconfigured).toBe(true);
      const source = globalIngestion.registerSource(sourceDef);

      const out = await globalIngestion.fetchFromSource(source, 30, 31);

      expect(out).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(stubs.save).not.toHaveBeenCalled();
      expect(openaq.configStatus()).toMatchObject({ configured: false, apiKeyEnv: 'OPENAQ_API_KEY' });

      const health = globalIngestion.getStats().sources.openaq;
      expect(health.configured).toBe(false);
      expect(health.status).toBe('unavailable');
      expect(health.kind).toBe('missing_config');
      expect(health.last_error).toMatch(/not configured/);
    });
  });

  it('reports OpenAQ configuration by env name only, never the key value', async () => {
    await withEnv('OPENAQ_API_KEY', 'unit-test-secret-value', async () => {
      const status = openaq.configStatus();
      expect(status).toEqual({ configured: true, apiKeyEnv: 'OPENAQ_API_KEY' });
      expect(JSON.stringify(status)).not.toContain('unit-test-secret-value');
    });
  });

  it('recovers health after an outage: failure is classified, success resets it', async () => {
    const stubs = stubPersistence();
    const fetchSpy = vi.spyOn(power, 'fetchByGeo');
    const source = globalIngestion.registerSource({ id: 'power', name: 'NASA POWER', priority: 1, frequency: 60 });

    fetchSpy.mockRejectedValueOnce(new Error('fetch failed: TimeoutError'));
    const failed = await globalIngestion.fetchFromSource(source, 30, 31);
    expect(failed).toBeNull();
    expect(source.status).toBe('unavailable');
    expect(source.last_error_kind).toBe('timeout');
    expect(source.consecutive_failures).toBeGreaterThan(0);

    fetchSpy.mockResolvedValueOnce({ latitude: 30, longitude: 31, temperature: 24.5 });
    const recovered = await globalIngestion.fetchFromSource(source, 30, 31);

    expect(recovered).not.toBeNull();
    expect(source.status).toBe('ok');
    expect(source.last_error).toBeNull();
    expect(source.last_error_kind).toBeNull();
    expect(source.consecutive_failures).toBe(0);
    expect(source.last_success).toBeTruthy();
    expect(stubs.save).toHaveBeenCalledTimes(1);

    const health = globalIngestion.getStats().sources.power;
    expect(health.configured).toBe(true);
    expect(health.fresh).toBe(true);
    expect(health.age_minutes).toBe(0);
  });
});

describe('feature ETL path', () => {
  it('consumes Open-Meteo once and skips a simulated NWP sample', async () => {
    vi.spyOn(power, 'fetchByGeo').mockResolvedValue({ latitude: 30.5, longitude: 31.2, temperature: 25 });
    vi.spyOn(openaq, 'fetchByLocation').mockResolvedValue({ latitude: 30.5, longitude: 31.2, pm25: { value: 10, unit: 'ug/m3' } });
    vi.spyOn(cams, 'fetchByLocation').mockResolvedValue({ latitude: 30.5, longitude: 31.2, pm25: { value: 8, unit: 'ug/m3' } });
    const nwpSpy = vi.spyOn(openMeteo, 'fetchByGeo').mockResolvedValue({
      latitude: 30.5, longitude: 31.2, timestamp: new Date('2026-12-24T00:00:00Z'),
      temperature: 20, nwp_lead_hours: 24,
    });
    const save = vi.spyOn(db, 'saveFeatureVector').mockResolvedValue({});

    const summary = await featureEtl.runFeatureEtl({ points: [[30.5, 31.2]], snapshot: 'clean-b-nwp' });

    expect(nwpSpy).toHaveBeenCalledTimes(1);
    expect(summary.written).toBe(4);
    expect(summary.skippedSimulated).toBe(0);
    const nwpRow = save.mock.calls.map((c) => c[0]).find((r) => r.feature_group === 'nwp');
    expect(nwpRow.source_id).toBe('open-meteo');

    save.mockClear();
    openMeteo.fetchByGeo.mockResolvedValueOnce({ latitude: 30.5, longitude: 31.2, simulated: true, temperature: 20 });
    const second = await featureEtl.runFeatureEtl({ points: [[30.5, 31.2]], snapshot: 'clean-b-nwp-sim' });

    expect(second.written).toBe(3);
    expect(second.skippedSimulated).toBe(1);
    expect(save.mock.calls.map((c) => c[0]).some((r) => r.feature_group === 'nwp')).toBe(false);
  });
});

describe('SoilGrids availability caching', () => {
  beforeEach(() => {
    soilgrids.clearCache();
  });

  it('memoizes a successful availability probe and honours force refresh', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => '<WCS_Capabilities><name>sand_0-5cm_mean</name></WCS_Capabilities>',
    });
    vi.stubGlobal('fetch', fetchMock);

    const first = await soilgrids.checkAvailability('sand.map');
    const second = await soilgrids.checkAvailability('sand.map');

    expect(first).toEqual({ available: true, detail: 'WCS 1.0.0 GetCapabilities succeeded' });
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await soilgrids.checkAvailability('sand.map', { force: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('degrades a failing provider honestly: unavailable detail, cached briefly, never thrown', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED'));
    vi.stubGlobal('fetch', fetchMock);

    const result = await soilgrids.checkAvailability('clay.map');

    expect(result).toEqual({ available: false, detail: 'connect ECONNREFUSED' });
    expect(await soilgrids.checkAvailability('clay.map')).toEqual(result);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('discovery caches every property probe and isolates one failing property', async () => {
    const fetchMock = vi.fn(async (url) => {
      if (String(url).includes('sand.map')) throw new Error('sand provider down');
      return {
        ok: true,
        text: async () => '<WCS_Capabilities><name>coverage_a</name><name>coverage_b</name></WCS_Capabilities>',
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    const first = await soilgrids.discoverAllProperties();
    const callsAfterFirst = fetchMock.mock.calls.length;

    const sand = first.find((p) => p.key === 'sand');
    expect(sand.available).toBe(false);
    expect(sand.availabilityDetail).toBe('sand provider down');
    expect(first.filter((p) => p.available).length).toBeGreaterThan(0);
    expect(first.find((p) => p.available).coverageCount).toBe(2);

    const second = await soilgrids.discoverAllProperties();
    expect(fetchMock.mock.calls.length).toBe(callsAfterFirst);
    expect(second.map((p) => p.key)).toEqual(first.map((p) => p.key));
  });
});

describe('/api/environmental read API', () => {
  const queryMock = vi.fn();
  const originalQuery = pool.query;

  beforeAll(() => { pool.query = queryMock; });
  afterAll(() => { pool.query = originalQuery; });
  beforeEach(() => { queryMock.mockReset(); });

  const makeApp = () => {
    const app = express();
    app.use(express.json());
    app.use('/api/environmental', environmentalRouter);
    return app;
  };

  const evidenceRow = (overrides = {}) => ({
    id: 1,
    source_type: 'power',
    source_id: 'power_1',
    timestamp: new Date('2026-12-19T00:00:00Z'),
    parameters: { temperature: { value: 25, unit: 'C' } },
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
  });

  it('applies source/scope/station/time/bbox filters plus limit and offset pagination', async () => {
    queryMock.mockResolvedValue({ rows: [] });

    const res = await request(makeApp()).get(
      '/api/environmental/readings?source=power&scope=regional&station=ST1'
      + '&since=2026-12-01T00:00:00Z&until=2026-12-05T00:00:00Z'
      + '&bbox=30,29,32,32&limit=2&offset=4'
    );

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
    const [sql, params] = queryMock.mock.calls[0];
    expect(sql).toContain('source_type = $1');
    expect(sql).toContain('geo_scope = $2');
    expect(sql).toContain('(station_id = $3 OR station_name = $3)');
    expect(sql).toContain('timestamp >= $4');
    expect(sql).toContain('timestamp <= $5');
    expect(sql).toContain('latitude BETWEEN $6 AND $7');
    expect(sql).toContain('longitude BETWEEN $8 AND $9');
    expect(sql).toContain('LIMIT $10');
    expect(sql).toContain('OFFSET $11');
    // Stable ordering so offset pages cannot repeat/skip rows on ties.
    expect(sql).toContain('ORDER BY timestamp DESC, id DESC');
    expect(params).toEqual([
      'power', 'regional', 'ST1',
      '2026-12-01T00:00:00.000Z', '2026-12-05T00:00:00.000Z',
      29, 32, 30, 32, 2, 4,
    ]);
  });

  it('omits OFFSET when no offset is requested (existing contract unchanged)', async () => {
    queryMock.mockResolvedValue({ rows: [] });
    await request(makeApp()).get('/api/environmental/readings?source=power&bbox=30,30,32,32&limit=2');
    const [sql, params] = queryMock.mock.calls[0];
    expect(sql).toContain('LIMIT $6');
    expect(sql).not.toContain('OFFSET');
    expect(params).toEqual(['power', 30, 32, 30, 32, 2]);
  });

  it('serves clean rows and empty states honestly', async () => {
    queryMock.mockResolvedValue({ rows: [evidenceRow()] });
    const latest = await request(makeApp()).get('/api/environmental/latest');
    expect(latest.status).toBe(200);
    expect(latest.body).toHaveLength(1);
    expect(typeof latest.body[0].data_quality).toBe('number');

    queryMock.mockResolvedValue({ rows: [] });
    const emptyReadings = await request(makeApp()).get('/api/environmental/readings?source=unknown_provider');
    expect(emptyReadings.status).toBe(200);
    expect(emptyReadings.body).toEqual([]);

    const emptyEvents = await request(makeApp()).get('/api/environmental/events');
    expect(emptyEvents.status).toBe(200);
    expect(emptyEvents.body).toEqual([]);
  });

  it('rejects invalid filters with 400 before touching the database', async () => {
    const app = makeApp();
    for (const url of [
      '/api/environmental/readings?scope=bogus',
      '/api/environmental/readings?bbox=32,30,30,32',
      '/api/environmental/readings?since=2026-12-10T00:00:00Z&until=2026-12-01T00:00:00Z',
      '/api/environmental/readings?since=notadate',
    ]) {
      const res = await request(app).get(url);
      expect(res.status, url).toBe(400);
    }
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('reports a database/provider failure as a 500 envelope instead of fake data', async () => {
    queryMock.mockRejectedValue(new Error('db down'));
    for (const [url, what] of [
      ['/api/environmental/sources', 'sources'],
      ['/api/environmental/readings', 'readings'],
      ['/api/environmental/latest', 'latest'],
      ['/api/environmental/events', 'events'],
    ]) {
      const res = await request(makeApp()).get(url);
      expect(res.status, url).toBe(500);
      expect(res.body.error).toBe(`Environmental ${what} unavailable`);
      expect(res.body.detail).toBe('db down');
    }
  });

  it('is read-only: every endpoint only issues SELECT statements', async () => {
    queryMock.mockResolvedValue({ rows: [] });
    const app = makeApp();
    for (const url of ['/api/environmental/sources', '/api/environmental/readings', '/api/environmental/latest', '/api/environmental/events']) {
      const res = await request(app).get(url);
      expect(res.status, url).toBe(200);
    }
    for (const [sql] of queryMock.mock.calls) {
      expect(String(sql).trim().slice(0, 6).toUpperCase()).toBe('SELECT');
      expect(String(sql)).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);
    }
  });
});

describe('environmental evidence pagination helper', () => {
  it('clamps offset to a non-negative integer', () => {
    expect(evidence.clampOffset(undefined)).toBe(0);
    expect(evidence.clampOffset('-5')).toBe(0);
    expect(evidence.clampOffset('abc')).toBe(0);
    expect(evidence.clampOffset('7')).toBe(7);
  });
});
