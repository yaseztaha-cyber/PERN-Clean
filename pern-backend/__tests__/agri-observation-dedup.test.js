import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

const { dedupeFieldIndexObservations } = require('../services/agri-observation-dedup');

function makePool(rows) {
  const deleted = [];
  return {
    query: async (sql, params) => {
      if (/^SELECT id, index_type/.test(sql)) {
        return { rows: rows.map((r) => ({ ...r })) };
      }
      if (/^DELETE/.test(sql)) {
        deleted.push(params[0]);
        return { rows: [] };
      }
      return { rows: [] };
    },
    deleted,
  };
}

describe('dedupeFieldIndexObservations', () => {
  it('keeps the best observation per (field_id, index_type, local date)', async () => {
    const rows = [
      { id: 'a', index_type: 'NDVI', observed_at: '2026-12-18T06:32:59.024Z', valid_pixel_pct: '62.39', quality_status: 'partial' },
      { id: 'b', index_type: 'NDVI', observed_at: '2026-12-18T06:44:41.025Z', valid_pixel_pct: '96.73', quality_status: 'usable' },
      { id: 'c', index_type: 'NDVI', observed_at: '2026-12-19T06:44:41.025Z', valid_pixel_pct: '80.00', quality_status: 'usable' },
    ];
    const pool = makePool(rows);
    const res = await dedupeFieldIndexObservations('f1', pool);
    expect(res.kept.sort()).toEqual(['b', 'c']);
    expect(res.removed.sort()).toEqual(['a']);
    expect(res.removedCount).toBe(1);
    expect(pool.deleted).toEqual([['a']]);
  });

  it('prefers usable over partial even with lower coverage', async () => {
    const rows = [
      { id: 'low', index_type: 'NDVI', observed_at: '2026-12-18T06:32:59.024Z', valid_pixel_pct: '95.00', quality_status: 'insufficient' },
      { id: 'high', index_type: 'NDVI', observed_at: '2026-12-18T06:44:41.025Z', valid_pixel_pct: '30.00', quality_status: 'usable' },
    ];
    const pool = makePool(rows);
    const res = await dedupeFieldIndexObservations('f1', pool);
    expect(res.kept).toEqual(['high']);
    expect(res.removed).toEqual(['low']);
  });

  it('keeps all observations when dates differ', async () => {
    const rows = [
      { id: 'a', index_type: 'NDVI', observed_at: '2026-12-18T06:32:59.024Z', valid_pixel_pct: '50', quality_status: 'usable' },
      { id: 'b', index_type: 'NDVI', observed_at: '2026-12-19T06:32:59.024Z', valid_pixel_pct: '50', quality_status: 'usable' },
    ];
    const pool = makePool(rows);
    const res = await dedupeFieldIndexObservations('f1', pool);
    expect(res.kept.sort()).toEqual(['a', 'b']);
    expect(res.removed).toEqual([]);
    expect(res.removedCount).toBe(0);
  });

  it('groups by local date when pg returns Date objects', async () => {
    const rows = [
      { id: 'x1', index_type: 'NDVI', observed_at: new Date('2026-12-18T06:32:59'), valid_pixel_pct: '62.39', quality_status: 'partial' },
      { id: 'x2', index_type: 'NDVI', observed_at: new Date('2026-12-18T06:44:41'), valid_pixel_pct: '96.73', quality_status: 'usable' },
      { id: 'x3', index_type: 'NDVI', observed_at: new Date('2026-12-19T06:44:41'), valid_pixel_pct: '80.00', quality_status: 'usable' },
    ];
    const pool = makePool(rows);
    const res = await dedupeFieldIndexObservations('f1', pool);
    expect(res.kept.sort()).toEqual(['x2', 'x3']);
    expect(res.removed.sort()).toEqual(['x1']);
  });

  it('is a no-op when there is nothing to remove', async () => {
    const rows = [
      { id: 'a', index_type: 'NDVI', observed_at: '2026-12-18T06:32:59.024Z', valid_pixel_pct: '50', quality_status: 'usable' },
    ];
    const pool = makePool(rows);
    const res = await dedupeFieldIndexObservations('f1', pool);
    expect(res.removed).toEqual([]);
    expect(res.removedCount).toBe(0);
  });
});
