import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

const { computeAnnualSummaries } = require('../services/agri-annual-intelligence');

describe('computeAnnualSummaries', () => {
  it('aggregates usable NDVI observations per calendar year', () => {
    const observations = [
      { id: 'a', mean_value: 0.16, observed_at: '2024-06-01T00:00:00Z', valid_pixel_pct: 91.81, quality_status: 'usable' },
      { id: 'b', mean_value: 0.20, observed_at: '2026-06-01T00:00:00Z', valid_pixel_pct: 90.00, quality_status: 'usable' },
      { id: 'c', mean_value: 0.40, observed_at: '2026-07-01T00:00:00Z', valid_pixel_pct: 96.00, quality_status: 'usable' },
      { id: 'd', mean_value: 9.99, observed_at: '2026-08-01T00:00:00Z', valid_pixel_pct: 5.00, quality_status: 'insufficient' },
    ];
    const seasons = [
      { planting_date: '2026-03-01', expected_harvest_date: '2026-09-30', actual_harvest_date: '2026-09-28', harvest_yield_kg: 4200 },
    ];
    const summaries = computeAnnualSummaries({ observations, seasons });
    expect(summaries).toHaveLength(2);
    const y2024 = summaries.find((s) => s.year === 2024);
    expect(y2024.ndviMean).toBeCloseTo(0.16, 5);
    expect(y2024.ndviObsCount).toBe(1);
    expect(y2024.ndviValidCoverage).toBeCloseTo(91.81, 2);
    expect(y2024.ndviSlope).toBeNull();
    const y2026 = summaries.find((s) => s.year === 2026);
    expect(y2026.ndviMean).toBeCloseTo(0.30, 5); // mean of 0.20 and 0.40
    expect(y2026.ndviObsCount).toBe(2);
    expect(y2026.ndviValidCoverage).toBeCloseTo(93.0, 1);
    expect(y2026.ndviSlope).not.toBeNull();
    expect(y2026.seasonsCount).toBe(1);
    expect(y2026.harvestYieldKg).toBeCloseTo(4200, 1);
    // insufficient observation excluded
    expect(y2026.ndviObsCount).toBe(2);
    // insights are evidence-linked
    expect(y2026.insights.length).toBeGreaterThan(0);
    for (const i of y2026.insights) {
      expect(typeof i.text).toBe('string');
      expect(i.evidence).toBeDefined();
    }
  });

  it('returns a no-evidence summary for years with nothing', () => {
    const summaries = computeAnnualSummaries({ observations: [], seasons: [] });
    expect(summaries).toEqual([]);
  });
});
