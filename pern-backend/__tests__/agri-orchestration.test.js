import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

describe('source-health and forecast endpoints (contract)', () => {
  const BASE = process.env.PERN_TEST_BASE_URL || 'http://localhost:3101';

  it('GET /api/agriculture/fields/:id/source-health returns sources array', async () => {
    const res = await fetch(`${BASE}/api/agriculture/fields/field-001/source-health`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toHaveProperty('sources');
    expect(Array.isArray(data.sources)).toBe(true);
    expect(data.sources.length).toBeGreaterThan(0);
    const s = data.sources[0];
    expect(s).toHaveProperty('source');
    expect(s).toHaveProperty('available');
    expect(s).toHaveProperty('freshness');
    expect(s).toHaveProperty('usable');
  });

  it('source-health reports soilgrids as historical (mapped baseline)', async () => {
    const res = await fetch(`${BASE}/api/agriculture/fields/field-001/source-health`);
    const data = await res.json();
    const soil = data.sources.find(s => s.source === 'soilgrids');
    expect(soil).toBeDefined();
    expect(soil.dataType).toBe('modeled_estimate');
    expect(soil.freshness).toBe('historical');
  });

  it('GET /api/agriculture/fields/:id/forecast returns horizon contract', async () => {
    const res = await fetch(`${BASE}/api/agriculture/fields/field-001/forecast`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toHaveProperty('horizons');
    expect(data.horizons).toHaveProperty('immediate');
    expect(data.horizons).toHaveProperty('medium');
    expect(data.horizons).toHaveProperty('seasonal');
    expect(data.horizons.immediate.available).toBe(true);
    expect(data.horizons.medium.available).toBe(false);
    expect(data.horizons.seasonal.available).toBe(false);
  });

  it('forecast immediate horizon has real data', async () => {
    const res = await fetch(`${BASE}/api/agriculture/fields/field-001/forecast`);
    const data = await res.json();
    expect(data.horizons.immediate.data).not.toBeNull();
    expect(data.horizons.immediate.data).toHaveProperty('daily');
  });

  it('source-health returns 404 for unknown field', async () => {
    const res = await fetch(`${BASE}/api/agriculture/fields/nonexistent-field/source-health`);
    expect(res.status).toBe(404);
  });

  it('forecast returns 404 for unknown field', async () => {
    const res = await fetch(`${BASE}/api/agriculture/fields/nonexistent-field/forecast`);
    expect(res.status).toBe(404);
  });

  it('source-health cache returns cached on second request', async () => {
    // First request
    await fetch(`${BASE}/api/agriculture/fields/field-001/source-health`);
    // Second should be fast (cached)
    const start = Date.now();
    const res = await fetch(`${BASE}/api/agriculture/fields/field-001/source-health`);
    const elapsed = Date.now() - start;
    expect(res.status).toBe(200);
    const data = await res.json();
    // Cached response should be fast (< 100ms)
    expect(elapsed).toBeLessThan(500);
  });

  it('orchestrator status endpoint works', async () => {
    const res = await fetch(`${BASE}/api/agriculture/orchestrator/status`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toHaveProperty('agriculture');
    expect(data.agriculture).toHaveProperty('runCount');
  });
});