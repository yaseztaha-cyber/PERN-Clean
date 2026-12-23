import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

const express = require('express');
const request = require('supertest');

const conn = require('../models/connection');
const db = require('../db');
const runner = require('../services/agri-assessment-runner');
const forecast = require('../services/agri-forecast');
const sentinel2 = require('../services/sentinel2-processing');
const assessment = require('../services/agri-assessment');
const waporClient = require('../services/wapor-client');

// Swap the shared pool's query implementation for route-level contract tests
// (no real database access). Restored after each test.
const originalPoolQuery = conn.pool.query;
afterEach(() => {
  conn.pool.query = originalPoolQuery;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function appWith(mounts) {
  const app = express();
  app.use(express.json());
  for (const [path, router] of mounts) app.use(path, router);
  return app;
}

function appWithUser(mounts, user) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  for (const [path, router] of mounts) app.use(path, router);
  return app;
}

describe('assessment runner: crop season evidence', () => {
  it('loadLatestSeason issues valid SQL (no DESC inside COALESCE) and returns the season', async () => {
    const queries = [];
    const pool = {
      query: vi.fn(async (sql) => {
        queries.push(sql);
        // pg rejects `COALESCE(planting_date, created_at DESC) DESC` - the
        // exact regression this test locks (the error used to be swallowed).
        if (/COALESCE\([^)]*DESC\)/.test(sql)) throw new Error('syntax error at or near "DESC"');
        return { rows: [{ id: 's1', crop_type: 'wheat', planting_date: '2026-03-01' }] };
      }),
    };
    const season = await runner.loadLatestSeason(pool, 'f1');
    expect(season).toEqual(expect.objectContaining({ id: 's1', crop_type: 'wheat' }));
    expect(queries[0]).toMatch(/ORDER BY COALESCE\(planting_date, created_at\) DESC/);
  });

  it('loadLatestSeason returns null when the seasons table is unavailable', async () => {
    const pool = { query: vi.fn(async () => { throw new Error('relation does not exist'); }) };
    expect(await runner.loadLatestSeason(pool, 'f1')).toBeNull();
  });
});

describe('forecast persistence rows', () => {
  it('uses unique value ids when seasonal and remaining_season overlap', () => {
    // now = 2026-07-01 and a season ending 2027-02-01 make the remaining-season
    // window overlap the seasonal window for climatology-covered days.
    const now = new Date('2026-07-01T00:00:00Z');
    const observations = [
      { id: 'o1', mean_value: 0.2, observed_at: '2025-12-01T00:00:00Z', quality_status: 'usable' },
      { id: 'o2', mean_value: 0.3, observed_at: '2025-12-30T00:00:00Z', quality_status: 'usable' },
      { id: 'o3', mean_value: 0.4, observed_at: '2026-01-05T00:00:00Z', quality_status: 'usable' },
    ];
    const seasons = [{ planting_date: '2026-03-01', expected_harvest_date: '2027-02-01' }];
    const forecasts = forecast.computeFieldForecasts({ observations, seasons, now });
    expect(forecasts.seasonal.points.length).toBeGreaterThan(0);
    expect(forecasts.remaining_season.points.length).toBeGreaterThan(0);

    const rows = forecast.buildForecastValueRows('run-1', forecasts);
    const ids = rows.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    const seasonalDates = rows.filter((r) => r.horizon === 'seasonal').map((r) => r.targetTime);
    const remainingDates = rows.filter((r) => r.horizon === 'remaining_season').map((r) => r.targetTime);
    // The two horizons genuinely share target days - the id must disambiguate.
    expect(seasonalDates.some((d) => remainingDates.includes(d))).toBe(true);
  });
});

describe('agriculture routes: field CRUD status codes', () => {
  const router = require('../routes/agriculture');
  const app = appWith([['/api/agriculture', router]]);

  it('PUT on a missing field is 404 (not a false success)', async () => {
    conn.pool.query = vi.fn(async () => ({ rows: [] }));
    const res = await request(app).put('/api/agriculture/fields/missing-field').send({ name: 'x' });
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Field not found');
  });

  it('DELETE on a missing field is 404 (not a false success)', async () => {
    conn.pool.query = vi.fn(async () => ({ rows: [] }));
    const res = await request(app).delete('/api/agriculture/fields/missing-field');
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Field not found');
  });

  it('PUT/DELETE on an existing field still succeed', async () => {
    conn.pool.query = vi.fn(async () => ({ rows: [{ id: 'field-1' }] }));
    expect((await request(app).put('/api/agriculture/fields/field-1').send({ name: 'x' })).status).toBe(200);
    expect((await request(app).delete('/api/agriculture/fields/field-1')).status).toBe(200);
  });
});

describe('agriculture routes: crop-health comparison partner', () => {
  const router = require('../routes/agriculture');
  const app = appWith([['/api/agriculture', router]]);

  it('compares the latest usable observation with the previous usable one', async () => {
    conn.pool.query = vi.fn(async (sql) => {
      if (sql.includes('FROM agri_field_index_observations')) {
        return {
          rows: [
            { id: 'A', index_type: 'NDVI', mean_value: 0.2, observed_at: '2026-11-01T00:00:00Z', valid_pixel_pct: 90, quality_status: 'usable' },
            { id: 'B', index_type: 'NDVI', mean_value: 0.4, observed_at: '2026-12-01T00:00:00Z', valid_pixel_pct: 95, quality_status: 'usable' },
            { id: 'C', index_type: 'NDVI', mean_value: 0.05, observed_at: '2026-12-02T00:00:00Z', valid_pixel_pct: 10, quality_status: 'insufficient' },
          ],
        };
      }
      return { rows: [] };
    });
    const res = await request(app).get('/api/agriculture/fields/f1/crop-health');
    expect(res.status).toBe(200);
    expect(res.body.latest.id).toBe('B');
    const improvement = res.body.findings.find((f) => f.type === 'vegetation_improvement');
    expect(improvement).toBeTruthy();
    // Previously the insufficient row C was used as the comparison partner.
    expect(improvement.evidence.previousProductId).toBe('A');
    expect(improvement.evidence.latestProductId).toBe('B');
  });
});

describe('agriculture routes: field mutation access control', () => {
  const router = require('../routes/agriculture');
  const viewer = { id: 'user-outsider', role: 'viewer' };

  // Pool stub: the field belongs to org-a and mutations affect one row.
  function fieldPool() {
    const calls = [];
    conn.pool.query = vi.fn(async (sql) => {
      calls.push(sql);
      if (sql.includes('SELECT owner_org FROM agri_fields')) return { rows: [{ owner_org: 'org-a' }] };
      if (sql.includes('UPDATE agri_fields') || sql.includes('DELETE FROM agri_fields')) return { rows: [{ id: 'field-1' }] };
      return { rows: [] };
    });
    return calls;
  }

  it('rejects PUT from a caller outside the owning organization', async () => {
    const calls = fieldPool();
    vi.spyOn(db, 'isOrganizationMember').mockResolvedValue(false);
    const res = await request(appWithUser([['/api/agriculture', router]], viewer))
      .put('/api/agriculture/fields/field-1').send({ name: 'x' });
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/Access denied/);
    expect(calls.some((s) => s.includes('UPDATE agri_fields'))).toBe(false);
  });

  it('rejects DELETE from a caller outside the owning organization', async () => {
    const calls = fieldPool();
    vi.spyOn(db, 'isOrganizationMember').mockResolvedValue(false);
    const res = await request(appWithUser([['/api/agriculture', router]], viewer))
      .delete('/api/agriculture/fields/field-1');
    expect(res.status).toBe(403);
    expect(calls.some((s) => s.includes('DELETE FROM agri_fields'))).toBe(false);
  });

  it('allows PUT and DELETE for a member of the owning organization', async () => {
    fieldPool();
    vi.spyOn(db, 'isOrganizationMember').mockResolvedValue(true);
    const app = appWithUser([['/api/agriculture', router]], viewer);
    expect((await request(app).put('/api/agriculture/fields/field-1').send({ name: 'x' })).status).toBe(200);
    expect((await request(app).delete('/api/agriculture/fields/field-1')).status).toBe(200);
  });

  it('preserves the demo bypass (no membership lookup)', async () => {
    fieldPool();
    const member = vi.spyOn(db, 'isOrganizationMember').mockResolvedValue(false);
    const demoUser = { id: 'demo-user', role: 'viewer', demo: true };
    const app = appWithUser([['/api/agriculture', router]], demoUser);
    expect((await request(app).put('/api/agriculture/fields/field-1').send({ name: 'x' })).status).toBe(200);
    expect((await request(app).delete('/api/agriculture/fields/field-1')).status).toBe(200);
    expect(member).not.toHaveBeenCalled();
  });

  it('keeps 404 for a nonexistent field (before any org decision)', async () => {
    conn.pool.query = vi.fn(async () => ({ rows: [] }));
    const member = vi.spyOn(db, 'isOrganizationMember').mockResolvedValue(true);
    const app = appWithUser([['/api/agriculture', router]], viewer);
    expect((await request(app).put('/api/agriculture/fields/missing').send({ name: 'x' })).status).toBe(404);
    expect((await request(app).delete('/api/agriculture/fields/missing')).status).toBe(404);
    expect(member).not.toHaveBeenCalled();
  });
});

describe('agriculture routes: stored product access control', () => {
  const router = require('../routes/agriculture');
  const PRODUCT = 'sh-field-test-002-2024-12-01-2024-12-31';
  const viewer = { id: 'user-outsider', role: 'viewer' };

  function registryPool() {
    conn.pool.query = vi.fn(async (sql) => {
      if (sql.includes('FROM agri_field_index_observations')) return { rows: [{ field_id: 'field-test-002' }] };
      if (sql.includes('FROM agri_fields')) return { rows: [{ owner_org: 'org-a' }] };
      return { rows: [] };
    });
  }

  it('rejects a non-member on the TIFF product route', async () => {
    registryPool();
    vi.spyOn(db, 'isOrganizationMember').mockResolvedValue(false);
    const res = await request(appWithUser([['/api/agriculture', router]], viewer))
      .get(`/api/agriculture/satellite/products/${PRODUCT}`);
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/Access denied/);
  });

  it('rejects a non-member on the PNG product route', async () => {
    registryPool();
    vi.spyOn(db, 'isOrganizationMember').mockResolvedValue(false);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const res = await request(appWithUser([['/api/agriculture', router]], viewer))
      .get(`/api/agriculture/satellite/products/${PRODUCT}/png?statsOnly=1`);
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/Access denied/);
    // Rejected before any raster conversion work is attempted.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('still serves the TIFF to an authorized member', async () => {
    registryPool();
    vi.spyOn(db, 'isOrganizationMember').mockResolvedValue(true);
    const res = await request(appWithUser([['/api/agriculture', router]], viewer))
      .get(`/api/agriculture/satellite/products/${PRODUCT}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/image\/tiff/);
  });

  it('still serves the PNG conversion to an authorized member', async () => {
    registryPool();
    vi.spyOn(db, 'isOrganizationMember').mockResolvedValue(true);
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ width: 984, height: 1125 }) })));
    const res = await request(appWithUser([['/api/agriculture', router]], viewer))
      .get(`/api/agriculture/satellite/products/${PRODUCT}/png?statsOnly=1`);
    expect(res.status).toBe(200);
    expect(res.body.width).toBe(984);
  });
});

describe('agriculture routes: source-health WaPOR freshness', () => {
  const router = require('../routes/agriculture');
  const app = appWith([['/api/agriculture', router]]);

  it('reports the latest persisted WaPOR observation instead of an arbitrary live period', async () => {
    const fetchUrls = [];
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      fetchUrls.push(String(url));
      if (String(url).includes('open-meteo')) {
        return { ok: true, json: async () => ({ current: { time: '2026-12-23T15:00', temperature_2m: 20 } }) };
      }
      if (String(url).includes('/api/soil/')) {
        return { ok: true, json: async () => ({ fractions: { sand: { mean: 40 }, silt: { mean: 30 }, clay: { mean: 30 } } }) };
      }
      throw new Error('unexpected fetch: ' + url);
    }));
    conn.pool.query = vi.fn(async (sql) => {
      if (sql.includes('FROM agri_fields')) {
        return { rows: [{ id: 'f-sh-1', name: 'F', boundary_geojson: { type: 'Polygon', coordinates: [[[31, 30], [31.1, 30], [31.1, 30.1], [31, 30.1], [31, 30]]] } }] };
      }
      if (sql.includes('FROM agri_wapor_observations')) {
        return { rows: [{ period_start: new Date(2026, 11, 1), period_end: new Date(2026, 11, 10), mean_value: '0.315715', measure_unit: 'mm/day' }] };
      }
      return { rows: [] };
    });

    const res = await request(app).get('/api/agriculture/fields/f-sh-1/source-health');
    expect(res.status).toBe(200);
    const wapor = res.body.sources.find((s) => s.source === 'wapor');
    expect(wapor.available).toBe(true);
    expect(wapor.observationDate).toBe('2026-12-01');
    expect(wapor.usable).toBe(true);
    // Persisted evidence exists: no live WaPOR period probe is needed.
    expect(fetchUrls.some((u) => u.includes('/api/wapor/'))).toBe(false);
    // The pern-ai health probe failed (fetch threw): reported as unavailable,
    // never assumed available.
    const pernAi = res.body.sources.find((s) => s.source === 'pern_ai');
    expect(pernAi.available).toBe(false);
    expect(pernAi.freshness).toBe('unavailable');
  });

  it('reports pern_ai available only when its health probe succeeds', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      const u = String(url);
      if (u.endsWith('/health')) return { ok: true, json: async () => ({ status: 'ok', service: 'pern-ai' }) };
      if (u.includes('open-meteo')) return { ok: true, json: async () => ({ current: { time: '2026-12-23T15:00' } }) };
      if (u.includes('/api/soil/')) return { ok: true, json: async () => ({ fractions: { sand: { mean: 40 } } }) };
      throw new Error('unexpected fetch: ' + u);
    }));
    conn.pool.query = vi.fn(async (sql) => {
      if (sql.includes('FROM agri_fields')) {
        return { rows: [{ id: 'f-sh-2', name: 'F', boundary_geojson: { type: 'Polygon', coordinates: [[[31, 30], [31.1, 30], [31.1, 30.1], [31, 30.1], [31, 30]]] } }] };
      }
      return { rows: [] };
    });
    const res = await request(app).get('/api/agriculture/fields/f-sh-2/source-health');
    expect(res.status).toBe(200);
    const pernAi = res.body.sources.find((s) => s.source === 'pern_ai');
    expect(pernAi.available).toBe(true);
    expect(pernAi.freshness).toBe('current');
  });

  it('reports pern_ai unavailable when the health probe returns a non-OK status', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      const u = String(url);
      if (u.endsWith('/health')) return { ok: false, status: 503, json: async () => ({ error: 'down' }) };
      if (u.includes('open-meteo')) return { ok: true, json: async () => ({ current: { time: '2026-12-23T15:00' } }) };
      if (u.includes('/api/soil/')) return { ok: true, json: async () => ({ fractions: { sand: { mean: 40 } } }) };
      throw new Error('unexpected fetch: ' + u);
    }));
    conn.pool.query = vi.fn(async (sql) => {
      if (sql.includes('FROM agri_fields')) {
        return { rows: [{ id: 'f-sh-3', name: 'F', boundary_geojson: { type: 'Polygon', coordinates: [[[31, 30], [31.1, 30], [31.1, 30.1], [31, 30.1], [31, 30]]] } }] };
      }
      return { rows: [] };
    });
    const res = await request(app).get('/api/agriculture/fields/f-sh-3/source-health');
    expect(res.status).toBe(200);
    expect(res.body.sources.find((s) => s.source === 'pern_ai').available).toBe(false);
  });
});

describe('wapor routes: period cache identity', () => {
  const router = require('../routes/wapor');
  const app = appWith([['/api/wapor', router]]);

  it('date-filtered period requests are not served from the unfiltered cache', async () => {
    const findPeriods = vi.spyOn(waporClient, 'findAvailablePeriods').mockImplementation(async (code, options = {}) => ([{
      code: options.startDate ? 'filtered-period' : 'unfiltered-period',
      startDate: options.startDate || '2026-01-01',
    }]));
    const first = await request(app).get('/api/wapor/mapsets/TEST-MS-1/periods');
    expect(first.body.periods[0].code).toBe('unfiltered-period');
    const second = await request(app).get('/api/wapor/mapsets/TEST-MS-1/periods?startDate=2025-04-01&endDate=2025-04-30');
    expect(second.body.periods[0].code).toBe('filtered-period');
    expect(findPeriods).toHaveBeenLastCalledWith('TEST-MS-1', expect.objectContaining({ startDate: '2025-04-01', endDate: '2025-04-30' }));
  });

  it('returns periods newest-first regardless of provider order', async () => {
    vi.spyOn(waporClient, 'findAvailablePeriods').mockResolvedValue([
      { code: 'old', startDate: '2024-01-01' },
      { code: 'new', startDate: '2026-01-01' },
      { code: 'mid', startDate: '2025-01-01' },
    ]);
    const res = await request(app).get('/api/wapor/mapsets/TEST-MS-2/periods');
    expect(res.body.periods.map((p) => p.code)).toEqual(['new', 'mid', 'old']);
  });
});

describe('wapor routes: statistics cache', () => {
  const router = require('../routes/wapor');
  const app = appWith([['/api/wapor', router]]);

  const raster = {
    code: 'raster-1', downloadUrl: 'https://example.test/r.tif', scale: 0.1, offset: 0,
    noDataValue: -9999, startDate: '2025-04-11', endDate: '2025-04-20', measureUnit: 'mm/day',
  };
  const okAiResponse = {
    ok: true,
    json: async () => ({ valid_pixels: 10, total_pixels: 10, nodata_pixels: 0, coverage_pct: 100, resolution_m: 100, scale: 0.1, offset: 0, stats: { mean: 2.5 } }),
  };

  function statsPool() {
    conn.pool.query = vi.fn(async (sql) => {
      if (sql.includes('FROM agri_fields')) return { rows: [{ boundary_geojson: { type: 'Polygon', coordinates: [[[31, 30], [31.1, 30], [31.1, 30.1], [31, 30.1], [31, 30]]] }, name: 'F' }] };
      return { rows: [] };
    });
  }

  it('does not cache a failed zonal-statistics result', async () => {
    vi.spyOn(waporClient, 'findAvailablePeriods').mockResolvedValue([raster]);
    statsPool();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({ error: 'pern-ai down' }) })
      .mockResolvedValueOnce(okAiResponse);
    vi.stubGlobal('fetch', fetchMock);

    const body = { mapsetCode: 'L2-AETI-D', rasterCode: 'raster-1' };
    const first = await request(app).post('/api/wapor/fields/f-negcache/stats').send(body);
    expect(first.status).toBe(502);
    const second = await request(app).post('/api/wapor/fields/f-negcache/stats').send(body);
    expect(second.status).toBe(200);
    expect(second.body.statistics.mean).toBe(2.5);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('caches a successful zonal-statistics result', async () => {
    vi.spyOn(waporClient, 'findAvailablePeriods').mockResolvedValue([raster]);
    statsPool();
    const fetchMock = vi.fn().mockResolvedValue(okAiResponse);
    vi.stubGlobal('fetch', fetchMock);

    const body = { mapsetCode: 'L2-AETI-D', rasterCode: 'raster-1' };
    expect((await request(app).post('/api/wapor/fields/f-poscache/stats').send(body)).status).toBe(200);
    expect((await request(app).post('/api/wapor/fields/f-poscache/stats').send(body)).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('agri-assessment: current-hour soil moisture', () => {
  const field = {
    id: 'f1', name: 'Test', crop_type: 'wheat', area_hectares: 2,
    boundary_geojson: { type: 'Polygon', coordinates: [[[31, 30], [31.01, 30], [31.01, 30.01], [31, 30.01], [31, 30]]] },
  };

  it('uses the hourly value matching current.time, not the first hour of the day', () => {
    const weather = {
      current: { time: '2026-12-18T14:15', temperature_2m: 20, relative_humidity_2m: 50, wind_speed_10m: 5, precipitation: 0 },
      daily: { temperature_2m_max: [22], temperature_2m_min: [12], precipitation_sum: [0], et0_fao_evapotranspiration: [3] },
      hourly: {
        time: ['2026-12-18T00:00', '2026-12-18T14:00'],
        soil_temperature_0cm: [10, 15],
        soil_moisture_0_to_1cm: [0.05, 0.30],
      },
    };
    const r = assessment.assessField({ field, weather, products: [], productStats: {} });
    const water = r.findings.find((f) => f.category === 'water');
    expect(water.metric).toBe('water_favorable');
    expect(water.value).toBe(0.30);
  });

  it('falls back to the first hourly value when hourly.time is absent', () => {
    const weather = {
      current: { time: '2026-12-18T14:15', temperature_2m: 20, relative_humidity_2m: 50, wind_speed_10m: 5, precipitation: 0 },
      daily: { temperature_2m_max: [22], temperature_2m_min: [12], precipitation_sum: [0], et0_fao_evapotranspiration: [3] },
      hourly: { soil_temperature_0cm: [10], soil_moisture_0_to_1cm: [0.30] },
    };
    const r = assessment.assessField({ field, weather, products: [], productStats: {} });
    expect(r.findings.find((f) => f.category === 'water').value).toBe(0.30);
  });
});

describe('sentinel2-processing: acquisition identity', () => {
  it('returns the real acquisition id when the product already exists under another id', async () => {
    const pool = {
      query: vi.fn(async (sql) => {
        if (sql === 'SELECT id, acquisition_date FROM agri_satellite_acquisitions WHERE id = $1') return { rows: [] };
        if (sql.includes('INSERT INTO agri_satellite_acquisitions')) return { rows: [] }; // ON CONFLICT DO NOTHING
        if (sql.includes('WHERE id = $1 OR product_id = $1')) return { rows: [{ id: 'real-acq-id', acquisition_date: '2026-12-18T00:00:00Z' }] };
        return { rows: [] };
      }),
    };
    const acq = await sentinel2.ensureAcquisition(pool, {
      acquisitionId: 'other-id', productId: 's2-f1-scene', observedAt: new Date('2026-12-18T00:00:00Z'), composite: false,
    });
    expect(acq.id).toBe('real-acq-id');
    expect(acq.existed).toBe(true);
  });

  it('returns the existing acquisition on the fast path', async () => {
    const pool = {
      query: vi.fn(async () => ({ rows: [{ id: 'acq-1', acquisition_date: '2026-12-01T00:00:00Z' }] })),
    };
    const acq = await sentinel2.ensureAcquisition(pool, { acquisitionId: 'acq-1', productId: 'p', observedAt: new Date(), composite: false });
    expect(acq).toEqual({ id: 'acq-1', acquisitionDate: '2026-12-01T00:00:00Z', existed: true });
  });
});
