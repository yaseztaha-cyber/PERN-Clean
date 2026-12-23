// Deep-link contract for the Environmental Atlas: links like
// #/atlas?field=<id> (emitted by Agriculture.tsx and Explorer.tsx) must
// select the field and load its observations, mirroring Agriculture.
//
// The page is a Leaflet map page, so the map primitives are mocked the same
// way as in global-sensor-map.test.tsx; everything else is the real code.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';

vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }: any) => <div data-testid="leaflet-map">{children}</div>,
  TileLayer: () => null,
  Marker: ({ children }: any) => <div>{children}</div>,
  Popup: ({ children }: any) => <div>{children}</div>,
  ImageOverlay: () => null,
  GeoJSON: () => null,
  useMap: () => ({ addLayer: vi.fn(), removeLayer: vi.fn() }),
  useMapEvents: () => null,
}));

vi.mock('leaflet', () => {
  const L: any = {
    icon: vi.fn(() => ({})),
    tileLayer: { wms: vi.fn(() => ({ addTo: vi.fn(), remove: vi.fn() })) },
  };
  return { default: L, ...L };
});

vi.mock('../lib/api-client', () => ({ apiClient: { get: vi.fn() } }));

import { apiClient } from '../lib/api-client';
import EnvironmentalAtlas from '../pages/EnvironmentalAtlas';

const LAYERS = [
  { id: 'base-street', name: 'Street basemap', category: 'basemap', provider: 'OSM', vizType: 'xyz', url: 'https://tile/{z}/{x}/{y}.png', status: 'operational', coverage: 'global', updateFreq: 'continuous', attribution: 'OSM', defaultVisible: true, legend: { type: 'none' } },
  { id: 'agriculture-fields', name: 'Agricultural fields', category: 'agriculture', provider: 'PERN', vizType: 'geojson-polygons', endpoint: '/api/atlas/fields', status: 'operational', coverage: 'registered fields', updateFreq: 'on registration', attribution: 'PERN', defaultVisible: false, legend: { type: 'none' } },
  { id: 'ndvi-raster', name: 'Sentinel-2 NDVI raster', category: 'vegetation', provider: 'Sentinel Hub', vizType: 'raster-image', endpoint: '/api/atlas/raster/{id}/preview', status: 'operational', coverage: 'field extent', updateFreq: '5-day revisit', attribution: 'Copernicus', defaultVisible: false, legend: { type: 'gradient', min: -1, max: 1, stops: ['#8b4513', '#ffff00', '#006400'], label: 'NDVI' } },
];

const polygon = (lon: number, lat: number) => ({
  type: 'Polygon',
  coordinates: [[[lon, lat], [lon + 0.1, lat], [lon + 0.1, lat + 0.1], [lon, lat + 0.1], [lon, lat]]],
});

const FIELDS = [
  { id: 'field-001', name: 'Test Field', geometry: polygon(31.0, 30.0), crop_type: 'wheat', area_hectares: 10 },
  { id: 'field-002', name: 'Other Field', geometry: polygon(31.2, 30.2), crop_type: 'rice', area_hectares: 5 },
];

const OBS = [{ id: 'obs-1', index_type: 'NDVI', mean: 0.2, observed_at: '2026-12-18T00:00:00Z', valid_pixel_pct: 96, resolution: 10, storage_path: 'x.tif' }];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
    if (url === '/atlas/layers') return { layers: LAYERS, categories: ['agriculture', 'basemap', 'vegetation'] } as any;
    if (url === '/atlas/fields') return { fields: FIELDS } as any;
    if (url === '/atlas/fields/field-001/observations') return { observations: OBS } as any;
    if (url === '/atlas/fields/field-002/observations') return { observations: OBS } as any;
    if (url === '/devices/locations/all') return [] as any;
    throw new Error('unexpected request ' + url);
  });
});

describe('EnvironmentalAtlas field deep link', () => {
  it('selects the linked field and loads its observations', async () => {
    window.location.hash = '#/atlas?field=field-001';
    render(<EnvironmentalAtlas />);
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith('/atlas/fields/field-001/observations'));
    expect(await screen.findByText('NDVI observations')).toBeTruthy();
    // The linked field is the selected one, not merely the first in the list.
    expect(screen.getByText('Test Field (field-001)').closest('button')?.className).toContain('border-[var(--emerald)]');
  });

  it('selects a non-first field by id (not just the first entry)', async () => {
    window.location.hash = '#/atlas?field=field-002';
    render(<EnvironmentalAtlas />);
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith('/atlas/fields/field-002/observations'));
    const btn = (await screen.findByText('Other Field (field-002)')).closest('button');
    expect(btn?.className).toContain('border-[var(--emerald)]');
    expect(vi.mocked(apiClient.get).mock.calls.some(([url]) => url === '/atlas/fields/field-001/observations')).toBe(false);
  });

  it('does not auto-select or fetch fields without a deep link', async () => {
    window.location.hash = '#/atlas';
    render(<EnvironmentalAtlas />);
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith('/atlas/layers'));
    expect(vi.mocked(apiClient.get).mock.calls.some(([url]) => url === '/atlas/fields')).toBe(false);
    expect(vi.mocked(apiClient.get).mock.calls.some(([url]) => String(url).includes('/observations'))).toBe(false);
  });
});
