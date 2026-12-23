import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import http from 'node:http';

// Atlas completion contract tests.
//
// 1. Layer registry invariants: every advertised endpoint is a real mounted
//    API path family, WMS layers carry both url + layers, XYZ layers carry a
//    full {z}/{x}/{y} template.
// 2. The /api/atlas proxy contract against a stub pern-ai: raster ids are
//    guarded, empty tiles stay 204 (not an empty 200 image/png), and the
//    difference endpoint rejects missing parameters with 400.
//
// The stub keeps this deterministic: no live backend or pern-ai required.

let aiServer;
let apiServer;
let baseUrl;

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

beforeAll(async () => {
  // Stub pern-ai: empty tile -> 204, populated tile -> PNG, preview -> JSON.
  aiServer = http.createServer((req, res) => {
    const url = req.url || '';
    if (url.includes('/tile/')) {
      if (url.endsWith('/tile/1/1/1')) { res.writeHead(204); res.end(); return; }
      if (url.endsWith('/tile/1/0/0')) {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(PNG_BYTES);
        return;
      }
      res.writeHead(404); res.end(); return;
    }
    if (url.includes('/metadata') && url.includes('/unknown-id/')) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ detail: 'observation or storage path not found' }));
      return;
    }
    if (url.includes('/preview') || url.includes('/metadata')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ obs_id: 'abc', width: 2, height: 2, png_base64: 'AAAA' }));
      return;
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

describe('atlas layer registry', () => {
  it('has unique ids and complete core metadata', async () => {
    const { LAYERS } = await import('../services/map-layer-registry.js');
    const ids = LAYERS.map(l => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const l of LAYERS) {
      expect(l.id).toBeTruthy();
      expect(l.name).toBeTruthy();
      expect(l.category).toBeTruthy();
      expect(l.status).toBeTruthy();
      expect(l.legend).toBeTruthy();
    }
  });

  it('only advertises real API path families', async () => {
    const { LAYERS } = await import('../services/map-layer-registry.js');
    // Route prefixes mounted in server.js (see app.use('/api', ...) list).
    const realPrefixes = ['/api/atlas', '/api/devices', '/api/environmental', '/api/v3', '/api/agriculture', '/api/openaq'];
    for (const l of LAYERS) {
      if (!l.endpoint) continue;
      expect(l.endpoint.startsWith('/api/')).toBe(true);
      const path = l.endpoint.split('?')[0];
      expect(realPrefixes.some(p => path === p || path.startsWith(p + '/'))).toBe(true);
    }
  });

  it('WMS layers carry url + layer name; XYZ layers carry a full tile template', async () => {
    const { LAYERS } = await import('../services/map-layer-registry.js');
    for (const l of LAYERS.filter(x => x.vizType === 'wms')) {
      expect(l.url).toBeTruthy();
      expect(l.wmsLayers).toBeTruthy();
    }
    for (const l of LAYERS.filter(x => x.vizType === 'xyz')) {
      expect(l.url).toContain('{z}');
      expect(l.url).toContain('{x}');
      expect(l.url).toContain('{y}');
    }
  });

  it('filters and status summary agree with the catalogue', async () => {
    const { LAYERS, listLayers, categories, statusSummary } = await import('../services/map-layer-registry.js');
    expect(listLayers()).toHaveLength(LAYERS.length);
    expect(listLayers({ category: 'vegetation' }).every(l => l.category === 'vegetation')).toBe(true);
    expect(categories()).toContain('vegetation');
    const summary = statusSummary();
    const total = Object.values(summary).reduce((a, b) => a + b, 0);
    expect(total).toBe(LAYERS.length);
  });
});

describe('atlas proxy contract', () => {
  it('propagates an empty tile as 204, not an empty PNG', async () => {
    const res = await fetch(`${baseUrl}/api/atlas/raster/abc/tile/1/1/1`);
    expect(res.status).toBe(204);
    expect((await res.arrayBuffer()).byteLength).toBe(0);
  });

  it('proxies a populated tile as image/png', async () => {
    const res = await fetch(`${baseUrl}/api/atlas/raster/abc/tile/1/0/0`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect((await res.arrayBuffer()).byteLength).toBe(PNG_BYTES.length);
  });

  it('proxies preview JSON', async () => {
    const res = await fetch(`${baseUrl}/api/atlas/raster/abc/preview?max_size=64`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ obs_id: 'abc', png_base64: 'AAAA' });
  });

  it('rejects a traversal-shaped raster id with 400', async () => {
    const res = await fetch(`${baseUrl}/api/atlas/raster/..%2Fescape/preview`);
    expect(res.status).toBe(400);
  });

  it('rejects a difference request without obs_1/obs_2 with 400', async () => {
    const res = await fetch(`${baseUrl}/api/atlas/raster/difference`);
    expect(res.status).toBe(400);
  });

  it('maps an upstream 404 for metadata to 503 (unavailable), never a filesystem escape', async () => {
    const res = await fetch(`${baseUrl}/api/atlas/raster/unknown-id/metadata`);
    // The stub answers 404 for the unknown observation -> aiFetch throws -> 503.
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe('Raster metadata unavailable');
  });
});
