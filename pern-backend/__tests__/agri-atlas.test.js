import { describe, it, expect } from 'vitest';

// Live contract tests for the integrated Environmental Atlas routes.
// Require backend (:3101) + pern-ai (:8013) running with shared PostgreSQL.
describe('environmental atlas integration (live)', () => {
  const BASE = process.env.PERN_TEST_BASE_URL || 'http://localhost:3101';

  it('GET /api/atlas/layers returns the layer catalogue', async () => {
    const res = await fetch(`${BASE}/api/atlas/layers`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.layers.length).toBeGreaterThanOrEqual(14);
    expect(data.layers.some(l => l.id === 'ndvi-raster')).toBe(true);
    expect(data.categories).toContain('vegetation');
  });

  it('GET /api/atlas/fields returns registered fields', async () => {
    const res = await fetch(`${BASE}/api/atlas/fields`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.fields.length).toBeGreaterThan(0);
    expect(data.fields[0]).toHaveProperty('geometry');
  });

  it('GET /api/atlas/fields/:id/observations returns real observations', async () => {
    const res = await fetch(`${BASE}/api/atlas/fields/field-test-002/observations`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.observations.length).toBeGreaterThan(0);
    const dec2024 = data.observations.find(o => o.id === 'sh-field-test-002-2024-12-01-2024-12-31');
    expect(dec2024).toBeDefined();
    expect(Number(dec2024.mean)).toBeCloseTo(0.160469, 3);
  });

  it('raster metadata comes from the stored GeoTIFF', async () => {
    const res = await fetch(`${BASE}/api/atlas/raster/sh-field-test-002-2024-12-01-2024-12-31/metadata`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.crs).toBe('EPSG:32636');
    expect(data.stats.coverage_pct).toBeGreaterThan(90);
  }, 60000);

  it('path traversal in raster id is rejected with 400', async () => {
    const res = await fetch(`${BASE}/api/atlas/raster/..%2F..%2Fetc%2Fpasswd/metadata`);
    expect(res.status).toBe(400);
  });

  it('unknown raster id is 404, not a filesystem escape', async () => {
    const res = await fetch(`${BASE}/api/atlas/raster/nonexistent-obs-1/metadata`);
    expect([404, 503]).toContain(res.status);
  });
});
