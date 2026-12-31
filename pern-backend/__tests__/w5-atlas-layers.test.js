// W5: atlas layer-registry filters (category/status/available pre-existing;
// vizType + q search added Cycle 8). Registry-level tests only — no server.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { listLayers, categories } = require('../services/map-layer-registry');

describe('W5 atlas layer filters', () => {
  it('returns the full catalogue with no filters', () => {
    expect(listLayers({}).length).toBeGreaterThan(10);
    expect(listLayers()).toBeTruthy();
  });

  it('filters by category (existing contract preserved)', () => {
    const veg = listLayers({ category: 'vegetation' });
    expect(veg.length).toBeGreaterThan(0);
    expect(veg.every(l => l.category === 'vegetation')).toBe(true);
  });

  it('filters by vizType', () => {
    const wms = listLayers({ vizType: 'wms' });
    expect(wms.map(l => l.id).sort()).toEqual(['land-cover', 'soil-properties']);
  });

  it('searches id/name/provider/category case-insensitively with q', () => {
    expect(listLayers({ q: 'NDVI' }).every(l => /ndvi/i.test(`${l.id} ${l.name}`))).toBe(true);
    expect(listLayers({ q: 'ndvi' }).length).toBe(listLayers({ q: 'NDVI' }).length);
    expect(listLayers({ q: 'isric' }).map(l => l.id)).toEqual(['soil-properties']);
    expect(listLayers({ q: '  ' }).length).toBe(listLayers({}).length);
  });

  it('combines vizType + q + available', () => {
    const out = listLayers({ vizType: 'wms', q: 'soil', available: 'true' });
    expect(out.map(l => l.id)).toEqual(['soil-properties']);
    expect(listLayers({ q: 'no-such-layer-xyz' })).toEqual([]);
    expect(listLayers({ available: 'false' }).every(l => l.status !== 'operational')).toBe(true);
  });

  it('categories list is unchanged', () => {
    expect(categories()).toContain('vegetation');
    expect(categories()).toContain('basemap');
  });
});
