// PERN-Clean Subagent D (Agriculture) verification tests.
//
// Locks the clean-workspace storage contract and the stored-product path
// containment for the agriculture routes:
//  - raster products are read from the managed storage root (storageDir()),
//    never from the backend source tree or the original workspace;
//  - a product id can never resolve outside that root (TIFF, PNG, diff);
//  - internal self-calls use the host the request reached, never a guessed
//    port that could belong to another backend;
//  - missing products are honest 404s.
//
// No real database or network access: the shared pool's query is swapped for
// route-level contract tests (same pattern as agri-completion.test.js).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);

const express = require('express');
const request = require('supertest');
const conn = require('../models/connection');
const sentinel2 = require('../services/sentinel2-processing');
const agricultureRouter = require('../routes/agriculture');

const originalPoolQuery = conn.pool.query;
const originalStorageEnv = process.env.AGRI_SATELLITE_STORAGE_DIR;
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const MANAGED_STORAGE = path.join(PROJECT_ROOT, 'storage', 'satellite');

let tempRoots = [];

function makeTempStorage() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pern-clean-d-'));
  tempRoots.push(dir);
  process.env.AGRI_SATELLITE_STORAGE_DIR = dir;
  return dir;
}

function writeTiff(dir, productId, bytes = 120) {
  const buf = Buffer.alloc(bytes);
  buf[0] = 0x49; buf[1] = 0x49; buf[2] = 0x2a; buf[3] = 0x00;
  const file = path.join(dir, productId + '.tif');
  fs.writeFileSync(file, buf);
  return file;
}

function appWith(mounts, user) {
  const app = express();
  app.use(express.json());
  if (user) app.use((req, _res, next) => { req.user = user; next(); });
  for (const [mount, router] of mounts) app.use(mount, router);
  return app;
}

const agriApp = () => appWith([['/api/agriculture', agricultureRouter]]);

// Registry + owning field for a stored product.
function registryPool(fieldId = 'field-test-002') {
  conn.pool.query = vi.fn(async (sql) => {
    if (sql.includes('FROM agri_field_index_observations')) return { rows: [{ field_id: fieldId }] };
    if (sql.includes('FROM agri_fields')) return { rows: [{ owner_org: 'default' }] };
    return { rows: [] };
  });
}

afterEach(() => {
  conn.pool.query = originalPoolQuery;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (originalStorageEnv === undefined) delete process.env.AGRI_SATELLITE_STORAGE_DIR;
  else process.env.AGRI_SATELLITE_STORAGE_DIR = originalStorageEnv;
  for (const dir of tempRoots) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  tempRoots = [];
});

describe('storageDir: managed storage tree', () => {
  it('defaults to <project root>/storage/satellite (not the backend source tree)', () => {
    delete process.env.AGRI_SATELLITE_STORAGE_DIR;
    const dir = sentinel2.storageDir();
    expect(dir).toBe(MANAGED_STORAGE);
    expect(dir.startsWith(PROJECT_ROOT + path.sep)).toBe(true);
    expect(dir).not.toMatch(/pern-backend[\\/]storage/);
  });

  it('honors AGRI_SATELLITE_STORAGE_DIR as an absolute resolved path', () => {
    const tmp = makeTempStorage();
    expect(sentinel2.storageDir()).toBe(path.resolve(tmp));
  });
});

describe('resolveProductPath: containment inside the storage root', () => {
  it('resolves a plain product id inside the root', () => {
    const tmp = makeTempStorage();
    expect(sentinel2.resolveProductPath('s2-field-1-abc_DEF-123')).toBe(path.join(path.resolve(tmp), 's2-field-1-abc_DEF-123.tif'));
  });

  it.each([
    '../../outside',
    '..\\..\\outside',
    'sub/dir/product',
    'sub\\dir\\product',
    '..',
    '',
    null,
    'C:evil',
  ])('rejects escaping id %j', (bad) => {
    makeTempStorage();
    expect(sentinel2.resolveProductPath(bad)).toBeNull();
  });

  it('never resolves outside an explicitly provided root', () => {
    const root = path.resolve(os.tmpdir(), 'pern-clean-d-root');
    const resolved = sentinel2.resolveProductPath('product-1', root);
    expect(resolved.startsWith(root + path.sep)).toBe(true);
    expect(sentinel2.resolveProductPath('../product-1', root)).toBeNull();
  });
});

describe('stored product routes: managed storage root', () => {
  const PRODUCT = 's2-field-test-002-20261221-R064-T36RTU';

  it('serves the TIFF from storageDir()', async () => {
    const tmp = makeTempStorage();
    const file = writeTiff(tmp, PRODUCT);
    registryPool();
    const res = await request(agriApp()).get(`/api/agriculture/satellite/products/${PRODUCT}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/image\/tiff/);
    expect(Buffer.from(res.body).length).toBe(fs.statSync(file).size);
  });

  it('PNG stats conversion reads the TIFF from storageDir() and calls pern-ai with that path', async () => {
    const tmp = makeTempStorage();
    const file = writeTiff(tmp, PRODUCT);
    registryPool();
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ width: 984, height: 1125 }) }));
    vi.stubGlobal('fetch', fetchMock);
    const res = await request(agriApp()).get(`/api/agriculture/satellite/products/${PRODUCT}/png?statsOnly=1`);
    expect(res.status).toBe(200);
    expect(res.body.width).toBe(984);
    const [url, opts] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(/\/v1\/agriculture\/raster-to-png$/);
    expect(JSON.parse(opts.body).tiff_path).toBe(file);
  });

  it('missing product file is an honest 404', async () => {
    makeTempStorage();
    registryPool();
    const res = await request(agriApp()).get('/api/agriculture/satellite/products/absent-product');
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Product not found');
  });

  it('rejects path traversal ids on TIFF and PNG routes', async () => {
    makeTempStorage();
    registryPool();
    const app = agriApp();
    expect((await request(app).get('/api/agriculture/satellite/products/..%2F..%2Fsecret')).status).toBe(400);
    expect((await request(app).get('/api/agriculture/satellite/products/..%5C..%5Csecret/png?statsOnly=1')).status).toBe(400);
  });

  it('metadata for an unknown product is an honest 404', async () => {
    conn.pool.query = vi.fn(async () => ({ rows: [] }));
    const res = await request(agriApp()).get('/api/agriculture/satellite/products/unknown-product/metadata');
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Product not found');
  });
});

describe('diff route: product ids from the registry cannot escape storage', () => {
  function productRows(idA, idB) {
    conn.pool.query = vi.fn(async (sql, params) => {
      if (sql.includes('FROM agri_field_index_observations')) {
        if (params[0] === idA) return { rows: [{ id: idA, field_id: 'field-1', index_type: 'NDVI' }] };
        if (params[0] === idB) return { rows: [{ id: idB, field_id: 'field-1', index_type: 'NDVI' }] };
        return { rows: [] };
      }
      if (sql.includes('FROM agri_fields')) {
        return { rows: [{ boundary_geojson: { type: 'Polygon', coordinates: [[[31, 30], [31.1, 30], [31.1, 30.1], [31, 30.1], [31, 30]]] } }] };
      }
      return { rows: [] };
    });
  }

  it('passes paths inside the storage root to pern-ai', async () => {
    const tmp = makeTempStorage();
    writeTiff(tmp, 'prod-a');
    writeTiff(tmp, 'prod-b');
    productRows('prod-a', 'prod-b');
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ mean_delta: 0.1 }) }));
    vi.stubGlobal('fetch', fetchMock);
    const res = await request(agriApp()).post('/api/agriculture/satellite/diff').send({ productA: 'prod-a', productB: 'prod-b' });
    expect(res.status).toBe(200);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.tiff_a_path).toBe(path.join(path.resolve(tmp), 'prod-a.tif'));
    expect(body.tiff_b_path).toBe(path.join(path.resolve(tmp), 'prod-b.tif'));
  });

  it('refuses a registry id that would resolve outside the root', async () => {
    const tmp = makeTempStorage();
    const root = path.join(tmp, 'storage');
    fs.mkdirSync(root);
    process.env.AGRI_SATELLITE_STORAGE_DIR = root;
    // A TIFF that exists *outside* the managed root must never be read.
    const outside = path.join(tmp, 'outside-d.tif');
    fs.writeFileSync(outside, Buffer.from([0x49, 0x49, 0x2a, 0x00]));
    productRows('..\\outside-d', 'prod-b');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const res = await request(agriApp()).post('/api/agriculture/satellite/diff').send({ productA: '..\\outside-d', productB: 'prod-b' });
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('source-health: self-calls use the reached host, never a guessed port', () => {  it('queries the soil route on the request host', async () => {
    const urls = [];
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      urls.push(String(url));
      if (String(url).includes('open-meteo')) return { ok: true, json: async () => ({ current: { time: '2026-12-23T15:00' } }) };
      if (String(url).includes('/api/soil/')) return { ok: true, json: async () => ({ fractions: { sand: { mean: 40 } } }) };
      return { ok: true, json: async () => ({}) };
    }));
    conn.pool.query = vi.fn(async (sql) => {
      if (sql.includes('FROM agri_fields')) {
        return { rows: [{ id: 'f-clean-d', name: 'F', boundary_geojson: { type: 'Polygon', coordinates: [[[31, 30], [31.1, 30], [31.1, 30.1], [31, 30.1], [31, 30]]] } }] };
      }
      if (sql.includes('FROM agri_wapor_observations')) {
        return { rows: [{ period_start: new Date(2026, 11, 1), period_end: new Date(2026, 11, 10), mean_value: '0.3', measure_unit: 'mm/day' }] };
      }
      return { rows: [] };
    });
    const res = await request(agriApp()).get('/api/agriculture/fields/f-clean-d/source-health');
    expect(res.status).toBe(200);
    const soilUrl = urls.find((u) => u.includes('/api/soil/'));
    expect(soilUrl).toBeTruthy();
    expect(soilUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/soil\//);
    expect(urls.some((u) => u.includes(':3100'))).toBe(false);
  });
});

describe('WaPOR ingestion: internal API base is never guessed', () => {
  const waporIngest = require('../services/agri-wapor-ingestion');

  it('reports unavailable without PERN_BASE_URL/PORT instead of calling a guessed port', async () => {
    const savedBase = process.env.PERN_BASE_URL;
    const savedPort = process.env.PORT;
    delete process.env.PERN_BASE_URL;
    delete process.env.PORT;
    try {
      const fetchJson = vi.fn();
      const res = await waporIngest.ingestFieldProduct({ query: vi.fn() }, 'field-1', 'L2-AETI-D', { fetchJson });
      expect(res.status).toBe('unavailable');
      expect(fetchJson).not.toHaveBeenCalled();
    } finally {
      if (savedBase !== undefined) process.env.PERN_BASE_URL = savedBase;
      if (savedPort !== undefined) process.env.PORT = savedPort;
    }
  });

  it('uses the configured port when set', async () => {
    const savedBase = process.env.PERN_BASE_URL;
    const savedPort = process.env.PORT;
    delete process.env.PERN_BASE_URL;
    process.env.PORT = '3999';
    try {
      const urls = [];
      const fetchJson = vi.fn(async (url) => { urls.push(String(url)); return { periods: [] }; });
      const res = await waporIngest.ingestFieldProduct({ query: vi.fn() }, 'field-1', 'L2-AETI-D', { fetchJson });
      expect(res.status).toBe('no-period');
      expect(urls[0]).toMatch(/^http:\/\/localhost:3999\/api\/wapor\/mapsets\/L2-AETI-D\/periods$/);
    } finally {
      if (savedBase !== undefined) process.env.PERN_BASE_URL = savedBase;
      if (savedPort !== undefined) process.env.PORT = savedPort;
      else delete process.env.PORT;
    }
  });
});
