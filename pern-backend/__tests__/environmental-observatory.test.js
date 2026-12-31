// Live contract tests for the general environmental observation API.
// Requires the clean backend running on :3101 (same convention as the Atlas tests).
import { describe, it, expect } from 'vitest';

const BASE = process.env.PERN_TEST_BASE_URL || 'http://localhost:3101';

describe('general environmental observations (live)', () => {
  it('GET /api/environmental/sources returns persisted source summaries and registry', async () => {
    const res = await fetch(`${BASE}/api/environmental/sources`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(Array.isArray(data.sources)).toBe(true);
    expect(data.sources.length).toBeGreaterThan(0);
    for (const s of data.sources) {
      expect(typeof s.source_type).toBe('string');
      expect(s.readings).toBeGreaterThan(0);
      expect(s.last_at).toBeTruthy();
    }
    expect(Array.isArray(data.registry)).toBe(true);
  });

  it('GET /api/environmental/latest returns one row per source without sentinel values', async () => {
    const res = await fetch(`${BASE}/api/environmental/latest`);
    expect(res.status).toBe(200);
    const rows = await res.json();
    expect(Array.isArray(rows)).toBe(true);
    const seen = new Set();
    for (const r of rows) {
      expect(seen.has(r.source_type)).toBe(false);
      seen.add(r.source_type);
      expect(r.timestamp).toBeTruthy();
      for (const p of Object.values(r.parameters || {})) {
        // NASA POWER encodes missing data as -999: it must be filtered out.
        if (typeof p?.value === 'number') expect([-999, -9999]).not.toContain(p.value);
      }
    }
  });

  it('GET /api/environmental/readings filters by source and clamps the limit', async () => {
    const res = await fetch(`${BASE}/api/environmental/readings?source=sentinel_5p&limit=2`);
    expect(res.status).toBe(200);
    const rows = await res.json();
    expect(rows.length).toBeLessThanOrEqual(2);
    for (const r of rows) expect(r.source_type).toBe('sentinel_5p');
    const huge = await fetch(`${BASE}/api/environmental/readings?limit=100000`).then(r => r.json());
    expect(huge.length).toBeLessThanOrEqual(200);
  });
});
