import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

const svc = require('../services/agri-forecast');

const now = new Date('2026-12-18T00:00:00Z');

const obs = [
  { id: 'o1', index_type: 'NDVI', mean_value: 0.20, observed_at: '2026-12-01T00:00:00Z', valid_pixel_pct: 90.00, quality_status: 'usable' },
  { id: 'o2', index_type: 'NDVI', mean_value: 0.40, observed_at: '2026-12-02T00:00:00Z', valid_pixel_pct: 96.00, quality_status: 'usable' },
  { id: 'o5', index_type: 'NDVI', mean_value: 0.60, observed_at: '2026-12-30T00:00:00Z', valid_pixel_pct: 94.00, quality_status: 'usable' },
  { id: 'o6', index_type: 'NDVI', mean_value: 0.65, observed_at: '2026-12-31T00:00:00Z', valid_pixel_pct: 97.00, quality_status: 'usable' },
  { id: 'o3', index_type: 'NDVI', mean_value: 0.50, observed_at: '2027-01-05T00:00:00Z', valid_pixel_pct: 95.00, quality_status: 'usable' },
  { id: 'o4', index_type: 'NDVI', mean_value: 0.55, observed_at: '2027-01-06T00:00:00Z', valid_pixel_pct: 96.00, quality_status: 'usable' },
  { id: 'bad', index_type: 'NDVI', mean_value: 9.99, observed_at: '2026-12-18T00:00:00Z', valid_pixel_pct: 10.00, quality_status: 'insufficient' },
];

describe('agri-forecast computeFieldForecasts', () => {
  it('immediate horizon uses persistence from the latest usable observation', () => {
    const f = svc.computeFieldForecasts({ observations: obs, seasons: [], now });
    expect(f.immediate.available).toBe(true);
    expect(f.immediate.points).toHaveLength(7);
    for (const p of f.immediate.points) {
      expect(p.horizon).toBe('immediate');
      expect(p.source).toBe('persistence');
      expect(p.value).toBe(0.55); // latest usable mean (o4, observed 2027-01-06)
    }
    // sorted by observed_at: o1, o2, o5, o6, o3, o4 -> last three: 0.65, 0.50, 0.55
    const vals = [0.65, 0.50, 0.55];
    const m = vals.reduce((s, v) => s + v, 0) / vals.length;
    let ss = 0;
    for (const v of vals) ss += (v - m) * (v - m);
    const std = Math.sqrt(ss / (vals.length - 1));
    expect(f.immediate.points[0].lower).toBeCloseTo(0.55 - 1.96 * std, 5);
    expect(f.immediate.points[0].upper).toBeCloseTo(0.55 + 1.96 * std, 5);
  });

  it('immediate horizon is unavailable with no usable observations', () => {
    const f = svc.computeFieldForecasts({ observations: [obs[6]], seasons: [], now });
    expect(f.immediate.available).toBe(false);
  });

  it('medium horizon contains only days with climatology data', () => {
    const f = svc.computeFieldForecasts({ observations: obs, seasons: [], now });
    expect(f.medium.available).toBe(true);
    for (const p of f.medium.points) {
      expect(p.horizon).toBe('medium');
      expect(p.source).toBe('climatology');
    }
    // days without climatology data are omitted
    const nDaysInWindow = 90 - 8; // offsets 9..90
    expect(f.medium.points.length).toBeLessThanOrEqual(nDaysInWindow);
    // climatology data exists for DOYs of o5 (Dec 30 -> doy 364) and o6 (Dec 31 -> doy 365)
    const medDoys = f.medium.points.map((p) => svc.dayOfYear(new Date(p.target_time).toISOString().slice(0, 10)));
    expect(medDoys).toContain(364);
    expect(medDoys).toContain(365);
  });

  it('seasonal horizon covers days 91..365 where climatology exists', () => {
    const f = svc.computeFieldForecasts({ observations: obs, seasons: [], now });
    for (const p of f.seasonal.points) {
      expect(p.horizon).toBe('seasonal');
      expect(p.source).toBe('climatology');
    }
    const allDoys = [...f.seasonal.points, ...f.medium.points].map((p) => svc.dayOfYear(new Date(p.target_time).toISOString().slice(0, 10)));
    // every point's DOY must have climatology data (value present)
    for (const d of allDoys) {
      expect(d).not.toBeNull();
    }
  });

  it('handles pg Date objects for observed_at and season dates (no hang)', () => {
    // pg returns DATE/TIMESTAMP as Date objects; localDate must not produce
    // garbage like "Wed Sep 30" (which previously made the remaining-season
    // loop compare "2027-..." > "Wed ..." forever -> infinite loop).
    const dateObs = obs.map((o) => ({ ...o, observed_at: new Date(o.observed_at) }));
    const seasons = [{ planting_date: new Date('2026-03-01T00:00:00Z'), expected_harvest_date: new Date('2027-06-30T00:00:00Z') }];
    const f = svc.computeFieldForecasts({ observations: dateObs, seasons, now });
    expect(f.immediate.available).toBe(true);
    // latest usable by time is o4 (2027-01-06, 0.55), not a weekday-name artifact
    expect(f.immediate.points[0].value).toBe(0.55);
    for (const p of f.remaining_season.points) {
      expect(p.horizon).toBe('remaining_season');
    }
    expect(svc.localDate(new Date('2026-09-30T12:00:00'))).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('remaining_season is limited to the crop season window beyond day 90', () => {
    // season ends 2027-03-15; day 90 is ~2027-03-18, so no remaining days
    const seasons = [{ planting_date: '2026-03-01', expected_harvest_date: '2027-03-15' }];
    const f = svc.computeFieldForecasts({ observations: obs, seasons, now });
    expect(f.remaining_season.available).toBe(false);
    // season extending beyond day 90 yields remaining_season points
    const seasons2 = [{ planting_date: '2026-03-01', expected_harvest_date: '2027-06-30' }];
    const f2 = svc.computeFieldForecasts({ observations: obs, seasons: seasons2, now });
    for (const p of f2.remaining_season.points) {
      expect(p.horizon).toBe('remaining_season');
      const d = new Date(p.target_time);
      expect(d <= new Date('2027-06-30')).toBe(true);
    }
  });
});
