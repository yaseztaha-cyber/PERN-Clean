/**
 * Subagent 3 (Forecasting & Predictive Model Engineering) integration tests.
 *
 * Covers the ForecastResult contract path end to end with stubbed HTTP:
 *   - ai-forecast-client maps pern-ai payloads into contract results,
 *   - external Open-Meteo rows stay strictly separate (kind "external"),
 *   - derived virtual sensors only compute from compatible PERN inputs,
 *   - the /api/forecast router maps statuses to HTTP honestly,
 *   - field NDVI forecasts map to results and persist through the existing
 *     agri_forecast_runs/values schema.
 *
 * No live service or database is touched: fetch is stubbed and the route's
 * pool comes from app.locals.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');

const forecastClient = require('../services/ai-forecast-client');
const derivedForecast = require('../services/derived-virtual-forecast');

const TOKEN = jwt.sign({ sub: 'int-3-user', role: 'admin' }, process.env.JWT_SECRET);
const authed = (req) => req.set('Authorization', `Bearer ${TOKEN}`);

const SAMPLE = {
  horizon_days: 7,
  method: 'anomaly',
  center: 26.4,
  lower: 21.3,
  upper: 31.5,
  width: 10.2,
  coverage: 0.93,
  confidence: 82.4,
  site_index: 0,
  bin_key: 'm08|v0|a1',
  alpha: 0.04,
  inflation: 1.1825,
  rho: 0.998,
  target_std: 3.0,
  model_version: '1',
  served_ts: '2026-12-23T00:00:00+00:00',
  latitude: 30.0,
  longitude: 31.5,
  target_date: '2026-12-30',
  metrics: { mae: null, rmse: 1.79, mase: null },
  supported_horizons: [1, 7, 30],
};

const OPEN_METEO_BODY = {
  daily: {
    time: ['2026-12-23', '2026-12-24', '2026-12-25'],
    temperature_2m_mean: [20.5, 21.5, 22.5],
    temperature_2m_max: [25, 26, 27],
    temperature_2m_min: [14, 15, 16],
    precipitation_sum: [0, 0.4, 2.1],
  },
};

function jsonResponse(body) {
  return { ok: true, json: async () => body };
}

function makeApp(pool) {
  const app = express();
  app.use(express.json());
  if (pool) app.locals.pool = pool;
  app.use('/api/forecast', require('../routes/forecast'));
  return app;
}

function makePool() {
  const inserts = [];
  return {
    inserts,
    query: async (sql, params) => {
      if (/FROM agri_field_index_observations/.test(sql)) {
        return {
          rows: [
            { id: 'o1', index_type: 'NDVI', mean_value: 0.30, observed_at: '2026-12-01T00:00:00Z', valid_pixel_pct: 90, quality_status: 'usable' },
            { id: 'o2', index_type: 'NDVI', mean_value: 0.35, observed_at: '2026-12-10T00:00:00Z', valid_pixel_pct: 90, quality_status: 'usable' },
            { id: 'o3', index_type: 'NDVI', mean_value: 0.42, observed_at: '2026-12-18T00:00:00Z', valid_pixel_pct: 90, quality_status: 'usable' },
          ],
        };
      }
      if (/FROM agri_crop_seasons/.test(sql)) return { rows: [] };
      if (/^INSERT/.test(sql)) inserts.push({ sql, params });
      return { rows: [] };
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  forecastClient.resetCache();
});

describe('ai-forecast-client ForecastResult mapping', () => {
  it('maps a served pern-ai temperature payload to a contract baseline result', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(SAMPLE)));
    const result = await forecastClient.getTaskForecast({
      variable: 'temperature', latitude: 30.0, longitude: 31.5,
      horizon: 7, target_date: '2026-12-30', obs_temperature: 26.0,
    });
    expect(result.task).toBe('temperature');
    expect(result.variable).toBe('temperature');
    expect(result.unit).toBe('degC');
    expect(result.horizon).toBe(7);
    expect(result.status).toBe('ok');
    expect(result.center).toBeCloseTo(26.4);
    expect(result.lower).toBeLessThan(result.center);
    expect(result.upper).toBeGreaterThan(result.center);
    expect(result.model.kind).toBe('baseline'); // anomaly center
    expect(result.model.id).toBe('pern.temperature.anomaly');
    expect(result.baseline).toEqual({ name: 'persistence', value: 26.0 });
    expect(result.metrics.rmse).toBeCloseTo(1.79);
    expect(result.provenance.supported_horizons).toEqual([1, 7, 30]);
  });

  it('labels NWP+MOS and ensemble centers as learned models', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ ...SAMPLE, method: 'nwp_mos' })));
    const mos = await forecastClient.getTaskForecast({
      variable: 'temperature', latitude: 30.0, longitude: 31.5, horizon: 7, target_date: '2026-12-30',
    });
    expect(mos.model.kind).toBe('learned');
    expect(mos.model.id).toBe('pern.temperature.nwp_mos');
  });

  it('refuses unknown variables locally and never relabels a temperature payload as humidity', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const unknown = await forecastClient.getTaskForecast({
      variable: 'co2', latitude: 30.0, longitude: 31.5, horizon: 1, target_date: '2026-12-24',
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(unknown.status).toBe('unavailable');
    expect(unknown.center).toBeNull();
    expect(unknown.reason).toContain("unknown forecast variable 'co2'");

    // W1 multivariate contract: humidity is forwarded to /v1/forecast/tasks
    // with an explicit variable, and a mismatched payload is refused rather
    // than presented as a humidity prediction.
    fetchMock.mockResolvedValue(jsonResponse({ ...SAMPLE, task: 'humidity', variable: 'temperature' }));
    const mismatch = await forecastClient.getTaskForecast({
      variable: 'humidity', latitude: 30.0, longitude: 31.5, horizon: 1, target_date: '2026-12-24',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain('/v1/forecast/tasks');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).task).toBe('humidity');
    expect(mismatch.status).toBe('unavailable');
    expect(mismatch.center).toBeNull();
    expect(mismatch.reason).toContain('does not match requested');
  });

  it('reports an unreachable engine as unavailable, never a fabricated number', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const result = await forecastClient.getTaskForecast({
      variable: 'temperature', latitude: 30.0, longitude: 31.5, horizon: 1, target_date: '2026-12-24',
    });
    expect(result.status).toBe('unavailable');
    expect(result.center).toBeNull();
    expect(result.reason).toContain('offline');
  });

  it('reports a missing artifact as unavailable with the engine detail', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      method: 'unavailable', center: null,
      detail: 'no forecast artifact at models/forecast_artifact.joblib',
    })));
    const result = await forecastClient.getTaskForecast({
      variable: 'temperature', latitude: 30.0, longitude: 31.5, horizon: 1, target_date: '2026-12-24',
    });
    expect(result.status).toBe('unavailable');
    expect(result.reason).toContain('no forecast artifact');
  });

  it('rejects an unknown variable without calling pern-ai', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const result = await forecastClient.getTaskForecast({ variable: 'co2' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.status).toBe('unavailable');
  });
});

describe('external provider forecasts stay separate', () => {
  it('labels Open-Meteo rows as external with their own model id space', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(OPEN_METEO_BODY)));
    const results = await forecastClient.getExternalForecast({
      provider: 'open-meteo', variable: 'temperature', latitude: 30.0, longitude: 31.5, days: 3,
    });
    expect(results).toHaveLength(3);
    for (const result of results) {
      expect(result.model.kind).toBe('external');
      expect(result.model.id).toBe('external:open-meteo');
      expect(result.metrics).toEqual({ mae: null, rmse: null, mase: null });
      expect(result.baseline).toBeNull();
      expect(result.status).toBe('ok');
    }
    expect(results.map((r) => r.center)).toEqual([20.5, 21.5, 22.5]);
    expect(results.map((r) => r.horizon)).toEqual([0, 1, 2]);
  });

  it('serves provider precipitation without inventing an interval', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(OPEN_METEO_BODY)));
    const results = await forecastClient.getExternalForecast({
      provider: 'open-meteo', variable: 'precipitation', latitude: 30.0, longitude: 31.5, days: 3,
    });
    expect(results.map((r) => r.center)).toEqual([0, 0.4, 2.1]);
    expect(results[0].lower).toBeNull();
    expect(results[0].upper).toBeNull();
  });

  it('reports variables the adapter does not supply as insufficient_data', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(OPEN_METEO_BODY)));
    const results = await forecastClient.getExternalForecast({
      provider: 'open-meteo', variable: 'humidity', latitude: 30.0, longitude: 31.5, days: 3,
    });
    expect(results).toHaveLength(3);
    for (const result of results) {
      expect(result.status).toBe('insufficient_data');
      expect(result.center).toBeNull();
      expect(result.reason).toContain('did not supply humidity');
    }
  });

  it('is unavailable (not simulated) when the provider is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('dns down')));
    const results = await forecastClient.getExternalForecast({
      provider: 'open-meteo', variable: 'temperature', latitude: 30.0, longitude: 31.5,
    });
    expect(results).toHaveLength(1);
    expect(results[0].model.kind).toBe('external');
    expect(results[0].status).toBe('unavailable');
    expect(results[0].reason).toContain('Open-Meteo fetch failed');
    expect(results[0].center).toBeNull();
  });
});

describe('derived virtual-sensor estimation needs compatible inputs', () => {
  const forecastFor = (values) => ({
    getTaskForecast: async ({ variable }) => values[variable],
  });
  const okInput = (variable, center, lower, upper, kind = 'learned') => ({
    task: variable, variable, status: 'ok', center, lower, upper,
    model: { id: `pern.${variable}.test`, version: 'test', kind },
  });

  it('computes the registered formula when every input forecast is available', async () => {
    const client = forecastFor({
      temperature: okInput('temperature', 30, 29, 31),
      humidity: okInput('humidity', 60, 50, 70),
    });
    const result = await derivedForecast.generateDerivedForecastFromPern('vhi', {
      latitude: 30.0, longitude: 31.0, horizon: 1, forecastClient: client,
    });
    expect(result.task).toBe('virtual_sensor');
    expect(result.status).toBe('ok');
    expect(result.center).toBeCloseTo(32.83, 1);
    expect(result.lower).toBeLessThanOrEqual(result.center);
    expect(result.upper).toBeGreaterThanOrEqual(result.center);
    expect(result.model.kind).toBe('learned');
    expect(result.provenance.formulaId).toBe('vhi');
    expect(result.provenance.inputs).toHaveLength(2);
  });

  it('returns insufficient_data naming the missing input instead of guessing', async () => {
    const client = forecastFor({
      temperature: okInput('temperature', 30, 29, 31),
      humidity: { task: 'humidity', variable: 'humidity', status: 'unavailable',
        center: null, lower: null, upper: null,
        model: { id: null, version: null, kind: null }, reason: 'no artifact' },
    });
    const result = await derivedForecast.generateDerivedForecastFromPern('vhi', {
      latitude: 30.0, longitude: 31.0, horizon: 1, forecastClient: client,
    });
    expect(result.status).toBe('insufficient_data');
    expect(result.center).toBeNull();
    expect(result.reason).toContain('humidity');
  });

  it('is unavailable for an unknown sensor', async () => {
    const result = await derivedForecast.generateDerivedForecastFromPern('nope', {});
    expect(result.status).toBe('unavailable');
    expect(result.reason).toContain('unknown virtual sensor');
  });
});

describe('POST /api/forecast routes', () => {
  it('lists the task catalog without inventing support', async () => {
    const res = await authed(request(makeApp()).get('/api/forecast/tasks'));
    expect(res.status).toBe(200);
    const byVariable = Object.fromEntries(res.body.tasks.map((t) => [t.variable, t]));
    expect(byVariable.temperature.servedInternally).toBe(true);
    // W1: multivariate variables are routed to each named /v1/forecast/tasks
    // endpoint; missing artifacts still return an honest unavailable result.
    expect(byVariable.humidity.servedInternally).toBe(true);
    expect(byVariable.humidity.endpoint).toBe('/v1/forecast/tasks');
    expect(byVariable.temperature.endpoint).toBe('/v1/forecast');
    expect(byVariable.virtual_sensor.task).toBe('virtual_sensor');
    expect(res.body.external_providers[0].model_id).toBe('external:open-meteo');
  });

  it('requires authentication', async () => {
    const res = await request(makeApp()).get('/api/forecast/tasks');
    expect(res.status).toBe(401);
  });

  it('serves a temperature ForecastResult and 422s an unsupported variable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(SAMPLE)));
    const app = makeApp();
    const ok = await authed(request(app).post('/api/forecast/run')).send({
      variable: 'temperature', latitude: 30.0, longitude: 31.5,
      horizon: 7, target_date: '2026-12-30',
    });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('ok');
    expect(ok.body.task).toBe('temperature');

    const unsupported = await authed(request(app).post('/api/forecast/run')).send({
      variable: 'co2', latitude: 30.0, longitude: 31.5,
      horizon: 1, target_date: '2026-12-24',
    });
    expect(unsupported.status).toBe(400);
    expect(unsupported.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('400s an unknown variable and 503s an unreachable engine', async () => {
    const app = makeApp();
    const unknown = await authed(request(app).post('/api/forecast/run')).send({ variable: 'co2' });
    expect(unknown.status).toBe(400);

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const down = await authed(request(app).post('/api/forecast/run')).send({
      variable: 'temperature', latitude: 30.0, longitude: 31.5,
      horizon: 1, target_date: '2026-12-24',
    });
    expect(down.status).toBe(503);
    expect(down.body.status).toBe('unavailable');
  });

  it('serves external rows labeled external and 400s without coordinates', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(OPEN_METEO_BODY)));
    const app = makeApp();
    const ok = await authed(request(app).post('/api/forecast/external')).send({
      provider: 'open-meteo', variable: 'temperature', latitude: 30.0, longitude: 31.5, days: 3,
    });
    expect(ok.status).toBe(200);
    expect(ok.body.available).toBe(true);
    expect(ok.body.results.every((r) => r.model.kind === 'external')).toBe(true);

    const bad = await authed(request(app).post('/api/forecast/external')).send({ variable: 'temperature' });
    expect(bad.status).toBe(400);
  });

  it('422s a virtual-sensor request whose humidity input is not served', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(SAMPLE)));
    const res = await authed(request(makeApp()).post('/api/forecast/virtual-sensor')).send({
      sensorId: 'vhi', latitude: 30.0, longitude: 31.0, horizon: 1,
    });
    expect(res.status).toBe(422);
    expect(res.body.status).toBe('insufficient_data');
    expect(res.body.reason).toContain('humidity');
  });

  it('404s an unknown virtual sensor', async () => {
    const res = await authed(request(makeApp()).post('/api/forecast/virtual-sensor')).send({
      sensorId: 'nope', latitude: 30.0, longitude: 31.0,
    });
    expect(res.status).toBe(404);
  });

  it('maps field NDVI horizons to results and persists through the existing schema', async () => {
    const pool = makePool();
    const res = await authed(request(makeApp(pool)).post('/api/forecast/field/field-1/ndvi'))
      .send({ latitude: 30.0, longitude: 31.0, persist: true });
    expect(res.status).toBe(200);
    expect(res.body.field_id).toBe('field-1');
    expect(res.body.results).toHaveLength(4);

    const immediate = res.body.results.find((r) => r.provenance && r.provenance.horizon_group === 'immediate');
    expect(immediate.task).toBe('ndvi');
    expect(immediate.status).toBe('ok');
    expect(immediate.center).toBe(0.42); // latest usable NDVI persistence
    expect(immediate.model.kind).toBe('baseline');
    expect(immediate.provenance.n_points).toBe(7);

    const unavailable = res.body.results.filter((r) => r.status === 'insufficient_data');
    expect(unavailable.length).toBeGreaterThan(0);
    expect(unavailable[0].center).toBeNull();
    expect(unavailable[0].reason).toContain('NDVI');

    expect(res.body.persisted).not.toBeNull();
    const runInsert = pool.inserts.find((i) => /INSERT INTO agri_forecast_runs/.test(i.sql));
    expect(runInsert.params[4]).toBe('pern-forecast-1');
    expect(pool.inserts.some((i) => /INSERT INTO agri_forecast_values/.test(i.sql))).toBe(true);
  });
});
