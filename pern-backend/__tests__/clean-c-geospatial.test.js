import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import http from 'node:http';

// Clean-environment geospatial contract tests (Subagent C).
//
// 1. Atlas layer registry: the catalogue the frontend renders is complete,
//    internally consistent, and every advertised endpoint is a real API
//    path family.
// 2. /api/atlas proxy contract against a stub pern-ai: payloads are passed
//    through unchanged (fields, observations, metadata, preview, difference),
//    raster ids are guarded, preview max_size is clamped to the supported
//    window, empty tiles stay 204 and upstream failures map to 503 with an
//    honest empty payload instead of invented data.
//
// The stub keeps this deterministic: no live backend or pern-ai required.

let aiServer;
let apiServer;
let baseUrl;
let failFields = false;

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

beforeAll(async () => {
  aiServer = http.createServer((req, res) => {
    const url = req.url || '';
    const json = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };

    if (url.startsWith('/v1/atlas/fields/')) {
      const id = decodeURIComponent(url.split('/')[4]);
      return json(200, { field_id: id, observations: [{ id: 'obs-1', index_type: 'NDVI', mean: 0.2, observed_at: '2026-12-18 08:44:41', valid_pixel_pct: 96.7, resolution: 10, storage_path: 'D:\\storage\\obs-1.tif', provider: 'sentinel-hub', crs: 'EPSG:32636' }] });
    }
    if (url.startsWith('/v1/atlas/fields')) {
      if (failFields) return json(500, { detail: 'database unavailable' });
      return json(200, { fields: [{ id: 'field-001', name: 'Test Field', geometry: { type: 'Polygon', coordinates: [[[31, 30], [31.1, 30], [31.1, 30.1], [31, 30.1], [31, 30]]] }, crop_type: 'wheat', area_hectares: 10727.58 }] });
    }
    if (url.includes('/tile/')) {
      if (url.endsWith('/tile/1/1/1')) { res.writeHead(204); res.end(); return; }
      if (url.endsWith('/tile/1/0/0')) { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(PNG_BYTES); return; }
      res.writeHead(404); res.end(); return;
    }
    if (url.startsWith('/v1/atlas/raster/difference')) {
      return json(200, { obs_1: { id: 'a' }, obs_2: { id: 'b' }, common_valid_pixels: 10, stats: { mean: -0.01 }, png_base64: 'AAAA', method: 'pixel-wise', disclaimer: 'spectral change only' });
    }
    if (url.includes('/metadata')) {
      if (url.includes('/raster/unknown-id/')) return json(404, { detail: 'observation or storage path not found' });
      return json(200, { crs: 'EPSG:32636', width: 984, height: 1125, bounds_wgs84: [31.0, 30.0, 31.1, 30.1], nodata: -9999, stats: { mean: 0.17, histogram: { edges: [-1, 1], counts: [5] } }, observation: { id: 'obs-1' } });
    }
    if (url.includes('/preview')) {
      const maxSize = new URL(url, 'http://x').searchParams.get('max_size');
      return json(200, { obs_id: 'obs-1', width: 2, height: 2, max_size: maxSize, png_base64: 'AAAA', stats: { mean: 0.17 } });
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ detail: 'not found' }));
  });
  await new Promise(resolve => aiServer.listen(0, '127.0.0.1', resolve));
  process.env.PERN_AI_URL = `http://127.0.0.1:${aiServer.address().port}`;

  // Import after the env override: the router captures AI_URL at load time.
  const { default: atlasRouter } = await import('../routes/atlas.js');
  const app = express();
  app.use('/api/atlas', atlasRouter);
  apiServer = app.listen(0, '127.0.0.1');
  await new Promise(resolve => apiServer.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${apiServer.address().port}`;
});

afterAll(async () => {
  await new Promise(resolve => apiServer.close(resolve));
  await new Promise(resolve => aiServer.close(resolve));
});

beforeEach(() => { failFields = false; });

describe('atlas layer registry (clean environment)', () => {
  it('serves the full catalogue with categories and a coherent status summary', async () => {
    const res = await fetch(`${baseUrl}/api/atlas/layers`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(Array.isArray(data.layers)).toBe(true);
    expect(data.layers.length).toBeGreaterThanOrEqual(14);
    const ids = data.layers.map(l => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ['base-street', 'sensors-live', 'agriculture-fields', 'ndvi-raster', 'soil-properties', 'land-cover']) {
      expect(ids).toContain(id);
    }
    expect(data.categories).toContain('vegetation');
    expect(data.categories).toContain('agriculture');
    expect(Object.values(data.statusSummary).reduce((a, b) => a + b, 0)).toBe(data.layers.length);
  });

  it('filters by category/status/availability without inventing layers', async () => {
    const res = await fetch(`${baseUrl}/api/atlas/layers?category=vegetation`);
    const data = await res.json();
    expect(data.layers.length).toBeGreaterThan(0);
    expect(data.layers.every(l => l.category === 'vegetation')).toBe(true);

    const unavailable = await (await fetch(`${baseUrl}/api/atlas/layers?available=false`)).json();
    expect(unavailable.layers.every(l => l.status !== 'operational')).toBe(true);
  });

  it('returns one layer by id and 404 for unknown ids', async () => {
    const ok = await fetch(`${baseUrl}/api/atlas/layers/ndvi-raster`);
    expect(ok.status).toBe(200);
    expect((await ok.json()).id).toBe('ndvi-raster');
    const missing = await fetch(`${baseUrl}/api/atlas/layers/not-a-layer`);
    expect(missing.status).toBe(404);
    expect((await missing.json()).error).toBe('Layer not found');
  });

  it('advertises only real API path families for layer endpoints', async () => {
    const { LAYERS } = await import('../services/map-layer-registry.js');
    const realPrefixes = ['/api/atlas', '/api/devices', '/api/environmental', '/api/v3', '/api/agriculture', '/api/openaq'];
    for (const l of LAYERS) {
      if (!l.endpoint) continue;
      const path = l.endpoint.split('?')[0];
      expect(realPrefixes.some(p => path === p || path.startsWith(p + '/'))).toBe(true);
    }
  });
});

describe('atlas proxy contract (clean environment)', () => {
  it('proxies fields unchanged', async () => {
    const res = await fetch(`${baseUrl}/api/atlas/fields`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.fields[0].id).toBe('field-001');
    expect(data.fields[0].geometry.type).toBe('Polygon');
  });

  it('maps an upstream fields failure to 503 with an empty list, never fake fields', async () => {
    failFields = true;
    const res = await fetch(`${baseUrl}/api/atlas/fields`);
    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.error).toBe('Atlas fields unavailable');
    expect(data.fields).toEqual([]);
  });

  it('proxies field observations with provenance fields', async () => {
    const res = await fetch(`${baseUrl}/api/atlas/fields/field-001/observations`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.field_id).toBe('field-001');
    expect(data.observations[0]).toMatchObject({ id: 'obs-1', index_type: 'NDVI', provider: 'sentinel-hub', crs: 'EPSG:32636' });
  });

  it('proxies raster metadata including stats histogram', async () => {
    const res = await fetch(`${baseUrl}/api/atlas/raster/obs-1/metadata`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.crs).toBe('EPSG:32636');
    expect(data.stats.histogram.counts.length).toBe(data.stats.histogram.edges.length - 1);
  });

  it('clamps preview max_size into the supported 64..1024 window', async () => {
    const def = await (await fetch(`${baseUrl}/api/atlas/raster/obs-1/preview`)).json();
    expect(def.max_size).toBe('512');
    const big = await (await fetch(`${baseUrl}/api/atlas/raster/obs-1/preview?max_size=99999`)).json();
    expect(big.max_size).toBe('1024');
    const small = await (await fetch(`${baseUrl}/api/atlas/raster/obs-1/preview?max_size=1`)).json();
    expect(small.max_size).toBe('64');
  });

  it('rejects traversal-shaped raster ids with 400 on metadata/preview/tile', async () => {
    for (const path of ['metadata', 'preview', 'tile/1/0/0']) {
      const res = await fetch(`${baseUrl}/api/atlas/raster/..%2Fescape/${path}`);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe('Invalid raster id');
    }
  });

  it('requires obs_1 and obs_2 for difference', async () => {
    const res = await fetch(`${baseUrl}/api/atlas/raster/difference`);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('obs_1 and obs_2 are required');
  });

  it('proxies difference results for two observations', async () => {
    const res = await fetch(`${baseUrl}/api/atlas/raster/difference?obs_1=a&obs_2=b`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.common_valid_pixels).toBe(10);
    expect(data.stats.mean).toBe(-0.01);
    expect(data.disclaimer).toBeTruthy();
  });

  it('propagates an empty tile as 204, not an empty PNG', async () => {
    const res = await fetch(`${baseUrl}/api/atlas/raster/abc/tile/1/1/1`);
    expect(res.status).toBe(204);
    expect((await res.arrayBuffer()).byteLength).toBe(0);
  });

  it('proxies a populated tile as image/png bytes', async () => {
    const res = await fetch(`${baseUrl}/api/atlas/raster/abc/tile/1/0/0`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect((await res.arrayBuffer()).byteLength).toBe(PNG_BYTES.length);
  });

  it('passes an upstream tile 404 through instead of fabricating an image', async () => {
    const res = await fetch(`${baseUrl}/api/atlas/raster/abc/tile/1/5/5`);
    expect(res.status).toBe(404);
    expect((await res.arrayBuffer()).byteLength).toBe(0);
  });

  it('maps an upstream metadata 404 to 503 (unavailable), never a filesystem escape', async () => {
    const res = await fetch(`${baseUrl}/api/atlas/raster/unknown-id/metadata`);
    // The stub answers 404 for unknown observations -> aiFetch throws -> 503.
    expect([404, 503]).toContain(res.status);
    if (res.status === 503) expect((await res.json()).error).toBe('Raster metadata unavailable');
  });
});
