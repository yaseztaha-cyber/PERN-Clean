// W5 Cycle 8: pure filter/geospatial helpers behind the completed map filters.
// Explorer exposes the backend /environmental/readings contract
// (source/scope/since/until/station/bbox); GlobalSensorMap must never show a
// misleading 0 average or the midnight wind hour; RealSensorMap combines
// source + search.
import { describe, it, expect, vi } from 'vitest';

vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }: any) => <div>{children}</div>,
  TileLayer: () => null,
  Marker: ({ children }: any) => <div>{children}</div>,
  Popup: ({ children }: any) => <div>{children}</div>,
  Rectangle: () => null,
  useMap: () => ({ flyTo: vi.fn(), getZoom: () => 10 }),
  useMapEvents: () => null,
}));

vi.mock('leaflet', () => {
  const L: any = {
    Icon: { Default: { prototype: {}, mergeOptions: vi.fn() } },
    divIcon: vi.fn(() => ({})),
    tileLayer: { wms: vi.fn(() => ({ addTo: vi.fn(), remove: vi.fn() })) },
    layerGroup: vi.fn(() => ({ addTo: vi.fn(), remove: vi.fn() })),
    circle: vi.fn(() => ({ addTo: vi.fn() })),
    polyline: vi.fn(() => ({ addTo: vi.fn() })),
    circleMarker: vi.fn(() => ({ addTo: vi.fn() })),
    marker: vi.fn(() => ({ bindPopup: vi.fn() })),
    markerClusterGroup: vi.fn(() => ({ addLayer: vi.fn(), addTo: vi.fn(), removeLayer: vi.fn() })),
    point: vi.fn((x: number, y: number) => ({ x, y })),
  };
  return { default: L, ...L };
});

vi.mock('leaflet.markercluster', () => ({}));

import { bboxForAoi, parseAoiParams, buildReadingsQuery, EXPLORER_RADII } from '../pages/Explorer';
import { avgDisplay, pickWindHourIndex, escapePopupHtml } from '../components/GlobalSensorMap';
import { filterRealSensors } from '../pages/RealSensorMap';

describe('Explorer AOI bbox', () => {
  it('is minLng,minLat,maxLng,maxLat around the point', () => {
    expect(bboxForAoi(30, 31, 0.15)).toEqual([30.85, 29.85, 31.15, 30.15]);
  });
  it('clamps to valid lat/lng ranges at the poles/antimeridian', () => {
    const b = bboxForAoi(89.9, 179.9, 0.5);
    expect(b[1]).toBeGreaterThanOrEqual(-90);
    expect(b[3]).toBeLessThanOrEqual(90);
    expect(b[2]).toBeLessThanOrEqual(180);
  });
  it('falls back to the default radius for invalid radii', () => {
    expect(bboxForAoi(0, 0, NaN)).toEqual([-0.15, -0.15, 0.15, 0.15]);
  });
});

describe('Explorer URL AOI params', () => {
  it('parses valid lat/lng/r', () => {
    expect(parseAoiParams(new URLSearchParams('lat=30.1&lng=31.2&r=0.5'))).toEqual({ lat: 30.1, lng: 31.2, radius: 0.5 });
  });
  it('rejects missing/out-of-range coordinates', () => {
    expect(parseAoiParams(new URLSearchParams('lat=999&lng=31'))).toBeNull();
    expect(parseAoiParams(new URLSearchParams('lng=31'))).toBeNull();
    expect(parseAoiParams(new URLSearchParams('lat=abc&lng=31'))).toBeNull();
  });
  it('defaults radius for missing/unsupported r', () => {
    expect(parseAoiParams(new URLSearchParams('lat=1&lng=2'))?.radius).toBe(0.15);
    expect(parseAoiParams(new URLSearchParams('lat=1&lng=2&r=7'))?.radius).toBe(0.15);
    expect(EXPLORER_RADII).toContain(parseAoiParams(new URLSearchParams('lat=1&lng=2&r=1'))!.radius);
  });
});

describe('Explorer readings query (backend contract)', () => {
  const bbox: [number, number, number, number] = [30.9, 29.9, 31.3, 30.2];
  it('omits empty filters, always sends bbox + limit', () => {
    const q = new URLSearchParams(buildReadingsQuery({ bbox }));
    expect(q.get('source')).toBeNull();
    expect(q.get('scope')).toBeNull();
    expect(q.get('station')).toBeNull();
    expect(q.get('since')).toBeNull();
    expect(q.get('bbox')).toBe('30.9000,29.9000,31.3000,30.2000');
    expect(q.get('limit')).toBe('30');
  });
  it('sends source/scope/station/since/until when set', () => {
    const q = new URLSearchParams(buildReadingsQuery({
      bbox, source: 'openaq', scope: 'station', station: ' 92531 ',
      since: '2026-12-20T00:00', until: '2026-12-26T00:00',
    }));
    expect(q.get('source')).toBe('openaq');
    expect(q.get('scope')).toBe('station');
    expect(q.get('station')).toBe('92531');
    expect(q.get('since')).toBe(new Date('2026-12-20T00:00').toISOString());
    expect(q.get('until')).toBe(new Date('2026-12-26T00:00').toISOString());
  });
  it('ignores invalid dates instead of throwing', () => {
    const q = new URLSearchParams(buildReadingsQuery({ bbox, since: 'not-a-date', until: '' }));
    expect(q.get('since')).toBeNull();
    expect(q.get('until')).toBeNull();
  });
});

describe('GlobalSensorMap helpers', () => {
  it('avgDisplay never reports a fake 0 for missing data', () => {
    expect(avgDisplay([])).toBe('—');
    expect(avgDisplay([0])).toBe('0');
    expect(avgDisplay([10, 20])).toBe('15');
    expect(avgDisplay([1.26], 1)).toBe('1.3');
  });
  it('pickWindHourIndex selects the current hour, not midnight', () => {
    const times = ['2026-12-26T00:00', '2026-12-26T01:00', '2026-12-26T02:00', '2026-12-26T03:00'];
    expect(pickWindHourIndex(times, new Date('2026-12-26T02:37:00'))).toBe(2);
    expect(pickWindHourIndex(times, new Date('2026-12-25T23:00:00'))).toBe(0);
  });
  it('escapePopupHtml neutralises external names', () => {
    expect(escapePopupHtml('<img src=x onerror="a">&')).not.toContain('<img');
    expect(escapePopupHtml('a & b')).toBe('a &amp; b');
  });
});

describe('RealSensorMap filter combination', () => {
  const list = [
    { id: 'd1', name: 'Roof Unit', source: 'device' },
    { id: 'openaq-Cairo', name: 'Cairo (OpenAQ)', source: 'openaq' },
    { id: 'd2', name: 'Field Node', source: 'device' },
  ];
  it('combines source filter with search', () => {
    expect(filterRealSensors(list, 'device', 'field').map(s => s.id)).toEqual(['d2']);
    expect(filterRealSensors(list, 'openaq', '').map(s => s.id)).toEqual(['openaq-Cairo']);
    expect(filterRealSensors(list, 'all', 'ROOF').map(s => s.id)).toEqual(['d1']);
    expect(filterRealSensors(list, 'device', 'cairo')).toEqual([]);
  });
});
