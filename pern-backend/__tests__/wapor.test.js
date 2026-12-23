/**
 * FAO WaPOR v3 client tests.
 * Uses mocked fetch to test catalog pagination, parsing, and error handling.
 */

/* global describe, it, expect, beforeEach, vi */

const waporClient = require('../services/wapor-client');

describe('WaPOR v3 client', () => {
  beforeEach(() => {
    global.fetch = vi.fn();
  });

  it('discovers mapsets with pagination', async () => {
    const page1 = {
      response: {
        items: [
          { code: 'L2-AETI-D', caption: 'AETI', measureUnit: 'mm/day', scale: 0.1, offset: 0, tags: [] },
        ],
        links: [{ rel: 'next', href: 'https://example.com/page1' }],
      },
    };
    const page2 = {
      response: {
        items: [
          { code: 'L2-RSM-D', caption: 'RSM', measureUnit: '%', scale: 1, offset: 0, tags: [] },
        ],
        links: [],
      },
    };

    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => page1 })
      .mockResolvedValueOnce({ ok: true, json: async () => page2 });

    const mapsets = await waporClient.discoverMapsets({ onlyKnown: false });
    expect(mapsets.length).toBe(2);
    expect(mapsets[0].code).toBe('L2-AETI-D');
    expect(mapsets[1].code).toBe('L2-RSM-D');
  });

  it('filters to known products when onlyKnown is true', async () => {
    const page = {
      response: {
        items: [
          { code: 'L2-AETI-D', caption: 'AETI', measureUnit: 'mm/day', scale: 0.1, offset: 0, tags: [] },
          { code: 'UNKNOWN-CODE', caption: 'Unknown', measureUnit: 'x', scale: 1, offset: 0, tags: [] },
        ],
        links: [],
      },
    };
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => page });

    const mapsets = await waporClient.discoverMapsets({ onlyKnown: true });
    expect(mapsets.length).toBe(1);
    expect(mapsets[0].code).toBe('L2-AETI-D');
  });

  it('handles provider errors gracefully', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 503, statusText: 'Service Unavailable' });

    await expect(waporClient.discoverMapsets()).rejects.toThrow('503');
  });

  it('finds available periods for a mapset', async () => {
    const page = {
      response: {
        items: [
          {
            code: 'WAPOR-3.L2-AETI-D.2025-04-D2',
            dimensions: [{ member: { startDate: '2025-04-11', endDate: '2025-04-20' } }],
            downloadUrl: 'https://example.com/raster.tif',
            measureUnit: 'mm/day',
            scale: 0.1,
            offset: 0,
          },
        ],
        links: [],
      },
    };
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => page });

    const periods = await waporClient.findAvailablePeriods('L2-AETI-D');
    expect(periods.length).toBe(1);
    expect(periods[0].startDate).toBe('2025-04-11');
    expect(periods[0].endDate).toBe('2025-04-20');
    expect(periods[0].downloadUrl).toContain('raster.tif');
  });

  it('filters periods by date range', async () => {
    const page = {
      response: {
        items: [
          {
            code: 'WAPOR-3.L2-AETI-D.2025-04-D1',
            dimensions: [{ member: { startDate: '2025-04-01', endDate: '2025-04-10' } }],
            downloadUrl: 'https://example.com/r1.tif',
            measureUnit: 'mm/day', scale: 0.1, offset: 0,
          },
          {
            code: 'WAPOR-3.L2-AETI-D.2025-05-D1',
            dimensions: [{ member: { startDate: '2025-05-01', endDate: '2025-05-10' } }],
            downloadUrl: 'https://example.com/r2.tif',
            measureUnit: 'mm/day', scale: 0.1, offset: 0,
          },
        ],
        links: [],
      },
    };
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => page });

    const periods = await waporClient.findAvailablePeriods('L2-AETI-D', { startDate: '2025-05-01' });
    expect(periods.length).toBe(1);
    expect(periods[0].startDate).toBe('2025-05-01');
  });

  it('checks coverage intersection', () => {
    const extent = { wgs84: [-10, 20, 40, 40] };
    expect(waporClient.isCovered(extent, 30, 15)).toBe(true);
    expect(waporClient.isCovered(extent, 30, 50)).toBe(false);
    expect(waporClient.isCovered(null, 30, 15)).toBe(true); // unknown → assume covered
  });
});