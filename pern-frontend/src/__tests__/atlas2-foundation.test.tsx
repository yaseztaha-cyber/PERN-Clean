/**
 * Atlas 2.0 W2 — MapLibre foundation tests.
 * ---------------------------------------------------------------------------
 * maplibre-gl is fully mocked (constructor + stateful source/layer store), so
 * these run in jsdom without WebGL. Coverage:
 *   - pure catalogue → descriptor mapping (xyz/raster/geojson + unsupported)
 *   - LayerManager sync/diff/remove/reorder/opacity/visibility/error isolation
 *   - MapCanvas mount options, layer sync, unmount cleanup, context loss,
 *     style-load fallback, coordinate events
 *   - Atlas2 page loading / error / WebGL states, counts, basemap switching
 */

import { describe, it, expect, vi, beforeEach, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';

// ---------------------------------------------------------------------------
// maplibre-gl mock (hoisted so vi.mock factory can reference it).
// ---------------------------------------------------------------------------
const mapMock = vi.hoisted(() => {
  const instances: any[] = [];

  const MapCtor = vi.fn(function (this: any, options: any) {
    this.options = options;
    this.handlers = new Map<string, Array<(event?: any) => void>>();
    this._layers = new Map<string, any>();
    this._sources = new Map<string, any>();

    this.on = vi.fn((type: string, handler: (event?: any) => void) => {
      if (!this.handlers.has(type)) this.handlers.set(type, []);
      this.handlers.get(type)!.push(handler);
      return this;
    });
    this.off = vi.fn();
    this.once = vi.fn();
    this.emit = (type: string, event?: any) => {
      for (const handler of this.handlers.get(type) ?? []) handler(event);
    };

    this.remove = vi.fn(() => {
      this.removed = true;
      this._layers.clear();
      this._sources.clear();
    });
    this.resize = vi.fn();
    this.zoomIn = vi.fn();
    this.zoomOut = vi.fn();
    this.getCanvas = vi.fn(() => ({ addEventListener: vi.fn(), removeEventListener: vi.fn() }));

    this.addSource = vi.fn((id: string, spec: any) => {
      this._sources.set(id, spec);
      return this;
    });
    this.getSource = vi.fn((id: string) => this._sources.get(id));
    this.removeSource = vi.fn((id: string) => this._sources.delete(id));

    this.addLayer = vi.fn((spec: any) => {
      this._layers.set(spec.id, spec);
      return this;
    });
    this.getLayer = vi.fn((id: string) => this._layers.get(id));
    this.removeLayer = vi.fn((id: string) => this._layers.delete(id));
    this.moveLayer = vi.fn();
    this.setPaintProperty = vi.fn((id: string, key: string, value: unknown) => {
      const layer = this._layers.get(id);
      if (layer) {
        layer.paint = { ...(layer.paint ?? {}), [key]: value };
      }
    });
    this.setLayoutProperty = vi.fn((id: string, key: string, value: unknown) => {
      const layer = this._layers.get(id);
      if (layer) {
        layer.layout = { ...(layer.layout ?? {}), [key]: value };
      }
    });
    this.setStyle = vi.fn();

    instances.push(this);
  });

  return { instances, MapCtor };
});

vi.mock('maplibre-gl', () => ({ Map: mapMock.MapCtor }));

// Shared api-client mock.
vi.mock('../lib/api-client', () => ({ apiClient: { get: vi.fn() } }));

import { apiClient } from '../lib/api-client';
import { MapCanvas } from '../components/atlas2/MapCanvas';
import { LayerManager } from '../components/atlas2/LayerManager';
import Atlas2 from '../pages/Atlas2';
import {
  mapAtlasLayer,
  applyLayerState,
  toRasterTiles,
  stableSourceId,
  type LayerDescriptor,
} from '../components/atlas2/layerMapping';
import { detectWebGLSupportFrom, shouldFallbackStyle } from '../components/atlas2/mapLifecycle';
import {
  BUILTIN_BASEMAPS,
  OSM_RASTER_STYLE,
  OPENFREEMAP_LIBERTY_URL,
  normalizeW3Style,
  mergeBasemaps,
  discoverW3Basemaps,
} from '../components/atlas2/basemaps';

const getLayers = vi.mocked(apiClient.get);

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------
const polygon = (lon: number, lat: number) => ({
  type: 'Polygon',
  coordinates: [
    [
      [lon, lat],
      [lon + 0.1, lat],
      [lon + 0.1, lat + 0.1],
      [lon, lat + 0.1],
      [lon, lat],
    ],
  ],
});

const LAYERS = [
  {
    id: 'base-street', name: 'Street basemap', category: 'basemap', provider: 'OSM',
    vizType: 'xyz', url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '© OSM', status: 'operational', defaultVisible: true,
  },
  {
    id: 'base-satellite', name: 'Satellite', category: 'basemap', provider: 'Esri',
    vizType: 'xyz', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: '© Esri', status: 'operational', defaultVisible: false,
  },
  {
    id: 'sensors-live', name: 'Physical sensors (live)', category: 'sensors', provider: 'PERN',
    vizType: 'geojson-points', endpoint: '/api/devices/locations/all',
    status: 'operational', defaultVisible: true, attribution: 'PERN',
  },
  {
    id: 'agriculture-fields', name: 'Agricultural fields', category: 'agriculture', provider: 'PERN',
    vizType: 'geojson-polygons', endpoint: '/api/atlas/fields',
    status: 'operational', defaultVisible: false, attribution: 'PERN',
  },
  {
    id: 'soil-properties', name: 'Soil properties', category: 'soil', provider: 'ISRIC',
    vizType: 'wms', url: 'https://maps.isric.org/mapserv?map=/map/sg20.vrt', wmsLayers: 'sand',
    status: 'operational', defaultVisible: false,
  },
  {
    id: 'ndvi-raster', name: 'NDVI raster', category: 'vegetation', provider: 'Sentinel Hub',
    vizType: 'raster-image', endpoint: '/api/atlas/raster/{id}/preview',
    status: 'operational', defaultVisible: false,
  },
  {
    id: 'sentinel2-ndvi', name: 'Sentinel-2 NDVI', category: 'vegetation', provider: 'Copernicus',
    vizType: 'geotiff', endpoint: '/api/agriculture/satellite/process',
    status: 'credentials_required', defaultVisible: false,
  },
  {
    id: 'water-stations', name: 'Water stations', category: 'water', provider: 'PERN',
    vizType: 'geojson-points', endpoint: null, status: 'not_configured', defaultVisible: false,
  },
  {
    id: 'inline-events', name: 'Inline events', category: 'evidence', provider: 'PERN',
    vizType: 'geojson-points', status: 'operational', defaultVisible: true,
    data: {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: { id: 'e1' }, geometry: { type: 'Point', coordinates: [31.2, 30.05] } },
      ],
    },
  },
];

const layersResponse = { layers: LAYERS, categories: ['basemap', 'sensors', 'water'] };

// ResizeObserver + rAF stubs (jsdom has neither in this setup).
const observers: any[] = [];
class ResizeObserverMock {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
  constructor() {
    observers.push(this);
  }
}

beforeAll(() => {
  (globalThis as any).ResizeObserver = ResizeObserverMock;
  (window as any).requestAnimationFrame = (cb: FrameRequestCallback) => {
    cb(0);
    return 1;
  };
  (window as any).cancelAnimationFrame = vi.fn();
});

beforeEach(() => {
  vi.clearAllMocks();
  mapMock.instances.length = 0;
  observers.length = 0;
  getLayers.mockResolvedValue(layersResponse as any);
});

afterEach(() => {
  cleanup();
});

function lastMap(): any {
  return mapMock.instances[mapMock.instances.length - 1];
}

function statefulMapForManager() {
  const layers = new Map<string, any>();
  const sources = new Map<string, any>();
  return {
    addSource: vi.fn((id: string, spec: any) => sources.set(id, spec)),
    getSource: vi.fn((id: string) => sources.get(id)),
    removeSource: vi.fn((id: string) => sources.delete(id)),
    addLayer: vi.fn((spec: any) => layers.set(spec.id, spec)),
    getLayer: vi.fn((id: string) => layers.get(id)),
    removeLayer: vi.fn((id: string) => layers.delete(id)),
    moveLayer: vi.fn(),
    setPaintProperty: vi.fn((id: string, key: string, value: unknown) => {
      const layer = layers.get(id);
      if (layer) layer.paint = { ...(layer.paint ?? {}), [key]: value };
    }),
    setLayoutProperty: vi.fn((id: string, key: string, value: unknown) => {
      const layer = layers.get(id);
      if (layer) layer.layout = { ...(layer.layout ?? {}), [key]: value };
    }),
  } as any;
}

// ---------------------------------------------------------------------------
// 1. Pure mapping functions
// ---------------------------------------------------------------------------
describe('atlas2 layer mapping (pure)', () => {
  it('maps an xyz catalogue layer to a raster descriptor with expanded {s} hosts', () => {
    const result = mapAtlasLayer(LAYERS[0]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.role).toBe('basemap');
    expect(result.descriptors).toHaveLength(1);
    const descriptor = result.descriptors[0];
    expect(descriptor.type).toBe('raster');
    expect(descriptor.id).toBe('base-street');
    expect(descriptor.sourceId).toBe('atlas-src-base-street');
    const source = descriptor.source as { tiles: string[] };
    expect(source.tiles).toEqual([
      'https://a.tile.openstreetmap.org/{z}/{x}/{y}.png',
      'https://b.tile.openstreetmap.org/{z}/{x}/{y}.png',
      'https://c.tile.openstreetmap.org/{z}/{x}/{y}.png',
    ]);
    expect(descriptor.layout?.visibility).toBe('visible');
    expect(descriptor.paint?.['raster-opacity']).toBe(1);
  });

  it('maps inline geojson-points to a circle descriptor and polygons to fill+line sharing a source', () => {
    const points = mapAtlasLayer(LAYERS[8]);
    expect(points.ok).toBe(true);
    if (points.ok) {
      expect(points.descriptors).toHaveLength(1);
      const d = points.descriptors[0];
      expect(d.type).toBe('circle');
      expect(d.sourceId).toBe('atlas-src-inline-events');
      const source = d.source as { type: string; data: { type: string } };
      expect(source.type).toBe('geojson');
      expect(source.data.type).toBe('FeatureCollection');
    }

    const polygons = mapAtlasLayer({
      id: 'fields', vizType: 'geojson-polygons', defaultVisible: true,
      data: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: polygon(31, 30) }] },
    });
    expect(polygons.ok).toBe(true);
    if (polygons.ok) {
      expect(polygons.descriptors.map((d) => d.type)).toEqual(['fill', 'line']);
      expect(polygons.descriptors[0].sourceId).toBe(polygons.descriptors[1].sourceId);
      expect(polygons.descriptors[0].id).toBe('fields__fill');
      expect(polygons.descriptors[1].id).toBe('fields__line');
    }
  });

  it('reports endpoint-only geojson, wms, raster-image, geotiff and not_configured as unsupported', () => {
    const byId = Object.fromEntries(LAYERS.map((l) => [l.id, l]));
    const cases: Array<[string, string]> = [
      ['sensors-live', 'GEOJSON_ADAPTER_REQUIRED'],
      ['agriculture-fields', 'GEOJSON_ADAPTER_REQUIRED'],
      ['soil-properties', 'UNSUPPORTED_VIZ_TYPE'],
      ['ndvi-raster', 'NON_TILE_RASTER_SOURCE'],
      ['sentinel2-ndvi', 'CREDENTIALS_REQUIRED'],
      ['water-stations', 'NOT_CONFIGURED'],
    ];
    for (const [id, reason] of cases) {
      const result = mapAtlasLayer(byId[id]);
      expect(result.ok, `${id} should be unsupported`).toBe(false);
      if (result.ok === true) continue;
      expect(result.unsupported.reason).toBe(reason);
      expect(result.unsupported.atlasLayerId).toBe(id);
    }
  });

  it('never throws on null/undefined/garbage input', () => {
    for (const garbage of [null, undefined, {}, 'nope', 42, []]) {
      const result = mapAtlasLayer(garbage);
      expect(result.ok).toBe(false);
      if (result.ok === false) expect(result.unsupported.reason).toBeTruthy();
    }
  });

  it('applyLayerState toggles visibility and applies type-aware opacity', () => {
    const raster = mapAtlasLayer({ id: 'r', vizType: 'xyz', url: 'https://x/{z}/{x}/{y}.png' });
    if (!raster.ok) throw new Error('expected raster');
    const hidden = applyLayerState(raster.descriptors[0], { visible: false, opacity: 0.5 });
    expect(hidden.layout?.visibility).toBe('none');
    expect(hidden.paint?.['raster-opacity']).toBe(0.5);

    const fill = mapAtlasLayer({
      id: 'f', vizType: 'geojson-polygons',
      data: { type: 'FeatureCollection', features: [] },
    });
    if (!fill.ok) throw new Error('expected fill');
    const dimmed = applyLayerState(fill.descriptors[0], { opacity: 0.5 });
    // fill base opacity 0.3 × user multiplier 0.5
    expect(dimmed.paint?.['fill-opacity']).toBeCloseTo(0.15, 5);
  });

  it('exposes stable source ids and {s} tile expansion helpers', () => {
    expect(stableSourceId('my layer!')).toBe('atlas-src-my_layer');
    expect(toRasterTiles('https://tile.example/{z}/{x}/{y}.png')).toHaveLength(1);
    expect(toRasterTiles('https://{s}.tile.example/{z}/{x}/{y}.png')).toHaveLength(3);
  });

  it('detectWebGLSupportFrom distinguishes null and real contexts', () => {
    expect(detectWebGLSupportFrom(() => null)).toBe(false);
    expect(detectWebGLSupportFrom(() => {
      throw new Error('no context');
    })).toBe(false);
    const fakeGl = { getParameter: () => 'WebGL' };
    expect(detectWebGLSupportFrom(() => fakeGl)).toBe(true);
  });

  it('fallback policy only triggers before the first style load and only once', () => {
    expect(shouldFallbackStyle({ styleReady: false, fallbackUsed: false })).toBe(true);
    expect(shouldFallbackStyle({ styleReady: true, fallbackUsed: false })).toBe(false);
    expect(shouldFallbackStyle({ styleReady: false, fallbackUsed: true })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 2. LayerManager
// ---------------------------------------------------------------------------
describe('LayerManager', () => {
  function descriptor(over: Partial<LayerDescriptor> & { id: string }): LayerDescriptor {
    return {
      type: 'circle',
      sourceId: `src-${over.id}`,
      source: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      paint: { 'circle-radius': 5 },
      layout: { visibility: 'visible' },
      ...over,
    } as LayerDescriptor;
  }

  it('adds sources/layers, updates paint in place, removes and reorders', () => {
    const map = statefulMapForManager();
    const manager = new LayerManager(map);

    const a = descriptor({ id: 'a', type: 'circle' });
    const b = descriptor({ id: 'b', type: 'line', paint: { 'line-width': 2 } });
    const report = manager.sync([a, b]);
    expect(report.added).toEqual(['a', 'b']);
    expect(map.addSource).toHaveBeenCalledTimes(2);
    expect(map.addLayer).toHaveBeenCalledTimes(2);

    // Paint change → setPaintProperty, no layer re-add.
    const a2 = descriptor({ id: 'a', type: 'circle', paint: { 'circle-radius': 9 } });
    manager.sync([a2, b]);
    expect(map.setPaintProperty).toHaveBeenCalledWith('a', 'circle-radius', 9);
    expect(map.addLayer).toHaveBeenCalledTimes(2);

    // Reorder [a,b] top-down algorithm: b to top, then a before b.
    map.moveLayer.mockClear();
    manager.reorder(['a', 'b']);
    expect(map.moveLayer.mock.calls.map((c: unknown[]) => [c[0], c[1]])).toEqual([
      ['b', undefined],
      ['a', 'b'],
    ]);

    // Removal drops layers and their owned sources.
    const removal = manager.sync([]);
    expect(removal.removed.sort()).toEqual(['a', 'b']);
    expect(map.removeLayer).toHaveBeenCalledWith('a');
    expect(map.removeLayer).toHaveBeenCalledWith('b');
    expect(map.removeSource).toHaveBeenCalledWith('src-a');
    expect(map.removeSource).toHaveBeenCalledWith('src-b');
  });

  it('shares one source across fill+line descriptors', () => {
    const map = statefulMapForManager();
    const manager = new LayerManager(map);
    const shared = { type: 'geojson' as const, data: { type: 'FeatureCollection' as const, features: [] } };
    manager.sync([
      descriptor({ id: 'fields__fill', type: 'fill', sourceId: 'shared-src', source: shared, paint: { 'fill-color': '#f00' } }),
      descriptor({ id: 'fields__line', type: 'line', sourceId: 'shared-src', source: shared, paint: { 'line-color': '#000' } }),
    ]);
    expect(map.addSource).toHaveBeenCalledTimes(1);
    expect(map.addLayer).toHaveBeenCalledTimes(2);
  });

  it('setVisibility/setOpacity use the correct MapLibre properties', () => {
    const map = statefulMapForManager();
    const manager = new LayerManager(map);
    manager.sync([descriptor({ id: 'a', type: 'raster', source: { type: 'raster', tiles: [] } })]);
    expect(manager.setVisibility('a', false)).toBe(true);
    expect(map.setLayoutProperty).toHaveBeenCalledWith('a', 'visibility', 'none');
    expect(manager.setOpacity('a', 0.42)).toBe(true);
    expect(map.setPaintProperty).toHaveBeenCalledWith('a', 'raster-opacity', 0.42);
    // Unknown layer type / missing layer → false, never throws.
    expect(manager.setOpacity('missing', 0.5)).toBe(false);
  });

  it('isolates addLayer failures into the sync report', () => {
    const map = statefulMapForManager();
    map.addLayer.mockImplementationOnce(() => {
      throw new Error('style not loaded');
    });
    const manager = new LayerManager(map);
    const report = manager.sync([descriptor({ id: 'broken' })]);
    expect(report.errors).toHaveLength(1);
    expect(report.errors[0].message).toContain('style not loaded');
  });
});

// ---------------------------------------------------------------------------
// 3. MapCanvas lifecycle
// ---------------------------------------------------------------------------
describe('MapCanvas', () => {
  it('constructs MapLibre with the free style + attribution and removes it on unmount', async () => {
    const onReady = vi.fn();
    const { unmount } = render(
      <MapCanvas basemap={BUILTIN_BASEMAPS[0]} layers={[]} webglSupported onMapReady={onReady} />,
    );

    await waitFor(() => expect(mapMock.instances).toHaveLength(1));
    const map = lastMap();
    expect(map.options.style).toBe(OPENFREEMAP_LIBERTY_URL);
    expect(map.options.attributionControl).toBeTruthy();
    expect(map.options.container).toBeInstanceOf(HTMLElement);
    expect(onReady).toHaveBeenCalledWith(map);
    expect(observers).toHaveLength(1);
    expect(observers[0].observe).toHaveBeenCalled();

    // Style load with no descriptors must not add layers.
    map.emit('style.load', { type: 'style.load' });
    expect(map.addLayer).not.toHaveBeenCalled();

    unmount();
    expect(map.remove).toHaveBeenCalledTimes(1);
    expect(observers[0].disconnect).toHaveBeenCalled();
  });

  it('syncs descriptors after style.load and applies later visibility changes', async () => {
    const point = mapAtlasLayer(LAYERS[8]);
    if (!point.ok) throw new Error('fixture should map');
    const descriptor = point.descriptors[0];

    const { rerender } = render(
      <MapCanvas basemap={BUILTIN_BASEMAPS[0]} layers={[descriptor]} webglSupported />,
    );
    const map = lastMap();
    map.emit('style.load', { type: 'style.load' });

    await waitFor(() => expect(map.addLayer).toHaveBeenCalled());
    expect(map.addSource).toHaveBeenCalledWith(
      descriptor.sourceId,
      expect.objectContaining({ type: 'geojson' }),
    );
    expect(map.addLayer.mock.calls[0][0].id).toBe(descriptor.id);

    const hidden = applyLayerState(descriptor, { visible: false });
    rerender(<MapCanvas basemap={BUILTIN_BASEMAPS[0]} layers={[hidden]} webglSupported />);
    await waitFor(() =>
      expect(map.setLayoutProperty).toHaveBeenCalledWith(descriptor.id, 'visibility', 'none'),
    );
  });

  it('renders the WebGL fallback and never constructs a map when unsupported', () => {
    render(<MapCanvas basemap={BUILTIN_BASEMAPS[0]} webglSupported={false} />);
    expect(screen.getByTestId('atlas2-webgl-unsupported')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/webgl/i);
    expect(mapMock.instances).toHaveLength(0);
  });

  it('shows the context-lost overlay, reports onError, and recreates on retry', async () => {
    const onError = vi.fn();
    render(<MapCanvas basemap={BUILTIN_BASEMAPS[0]} webglSupported onError={onError} />);
    const first = lastMap();

    first.emit('webglcontextlost', { originalEvent: { preventDefault: vi.fn() } });
    expect(await screen.findByTestId('atlas2-context-lost')).toBeTruthy();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ kind: 'webgl-context-lost' }));

    fireEvent.click(screen.getByRole('button', { name: /reload map/i }));
    await waitFor(() => expect(mapMock.instances).toHaveLength(2));
    expect(first.remove).toHaveBeenCalled();
  });

  it('falls back to the OSM raster style on a pre-load style error', () => {
    const onError = vi.fn();
    const onFallback = vi.fn();
    render(
      <MapCanvas
        basemap={BUILTIN_BASEMAPS[0]}
        webglSupported
        styleTimeoutMs={0}
        onError={onError}
        onBasemapFallback={onFallback}
      />,
    );
    const map = lastMap();
    map.emit('error', { error: { message: 'Failed to fetch stylesheet' } });

    expect(map.setStyle).toHaveBeenCalledWith(OSM_RASTER_STYLE);
    expect(onFallback).toHaveBeenCalledWith('osm-raster');
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'style-load-failed', fallbackApplied: true }),
    );
  });

  it('emits throttled coordinates and null on mouseout', () => {
    const onCoordinates = vi.fn();
    render(<MapCanvas basemap={BUILTIN_BASEMAPS[0]} webglSupported onCoordinates={onCoordinates} />);
    const map = lastMap();

    map.emit('mousemove', { lngLat: { lat: 30.12345, lng: 31.54321 } });
    expect(onCoordinates).toHaveBeenCalledWith({ lat: 30.12345, lng: 31.54321 });

    map.emit('mouseout');
    expect(onCoordinates).toHaveBeenLastCalledWith(null);
  });
});

// ---------------------------------------------------------------------------
// 4. Atlas2 page composition + data hook
// ---------------------------------------------------------------------------
describe('Atlas2 page', () => {
  it('loads the catalogue, shows counts/unsupported, toggles layers and switches basemaps', async () => {
    render(<Atlas2 basemaps={BUILTIN_BASEMAPS} webglSupported />);

    // Honest loading state first.
    expect(screen.getByTestId('atlas2-loading')).toBeTruthy();

    const count = await screen.findByTestId('atlas2-layer-count');
    await waitFor(() => expect(count.textContent).toContain('9 catalogue'));
    expect(count.textContent).toMatch(/1\/1 layers on map/);
    expect(screen.getAllByTestId('atlas2-unsupported-item')).toHaveLength(6);

    // Two built-in basemap buttons (explicit prop → no W3 discovery).
    expect(screen.getByRole('button', { name: /liberty/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^OSM raster$/ })).toBeTruthy();

    // The default-visible inline layer renders as an active eye toggle.
    const eye = screen.getByRole('button', { name: /hide inline events/i });
    expect(eye.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(eye);
    await waitFor(() => expect(eye.getAttribute('aria-pressed')).toBe('false'));

    // Basemap switch drives map.setStyle.
    fireEvent.click(screen.getByRole('button', { name: /^OSM raster$/ }));
    await waitFor(() => expect(lastMap().setStyle).toHaveBeenCalled());

    // Coordinate readout placeholder is present.
    expect(screen.getByTestId('atlas2-coordinates').textContent).toContain('lat');
  });

  it('shows the error state and retries the fetch', async () => {
    getLayers.mockRejectedValueOnce(new Error('Atlas service unavailable'));
    render(<Atlas2 basemaps={BUILTIN_BASEMAPS} webglSupported />);

    const errorBox = await screen.findByTestId('atlas2-error');
    expect(errorBox.textContent).toContain('Atlas service unavailable');

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    await waitFor(() =>
      expect(screen.getByTestId('atlas2-layer-count').textContent).toContain('9 catalogue'),
    );
    expect(getLayers).toHaveBeenCalledTimes(2);
  });

  it('renders the WebGL unsupported state at page level', async () => {
    render(<Atlas2 basemaps={BUILTIN_BASEMAPS} webglSupported={false} />);
    expect(await screen.findByTestId('atlas2-webgl-unsupported')).toBeTruthy();
  });

  it('wires discovered W3 style ids into the switcher when a W3 catalog exists', async () => {
    // Warm the lazy glob modules first: under this heavy mocked test file the
    // first dynamic import can exceed the inner waitFor budget; module cache
    // makes the page effect's own discovery resolve immediately afterwards.
    const discovered = await discoverW3Basemaps();
    expect(discovered.some((b) => b.id === 'minimal-science')).toBe(true);
    // No basemaps prop → real import.meta.glob discovery of styles/**.
    render(<Atlas2 webglSupported />);

    // The overlay renders buttons while <=3 options exist and swaps to a
    // <select> once discovery widens the list — re-query each poll.
    await waitFor(() =>
      expect(screen.getByLabelText('Basemap style').querySelector('option[value="minimal-science"]')).toBeTruthy(),
      { timeout: 15000 },
    );
    const select = screen.getByLabelText('Basemap style') as HTMLSelectElement;
    expect(select.value).toBe('ofm-liberty');

    fireEvent.change(select, { target: { value: 'minimal-science' } });
    await waitFor(() => expect(lastMap().setStyle).toHaveBeenCalled());
    const styleArg = lastMap().setStyle.mock.calls.at(-1)?.[0];
    expect(styleArg).toMatchObject({ version: 8 });
  }, 20000);
});

// ---------------------------------------------------------------------------
// 5. W3 style normalisation / merge (pure seam)
// ---------------------------------------------------------------------------
describe('W3 basemap seam', () => {
  it('normalizes W3 BasemapCatalogEntry shapes and merges with built-ins', () => {
    const w3 = normalizeW3Style({
      id: 'minimal-science',
      label: 'Minimal Science',
      styleObject: { version: 8, sources: {}, layers: [] },
      attribution: 'PERN',
    });
    expect(w3?.source).toBe('w3');
    expect(w3?.style).toMatchObject({ version: 8 });

    const raster = normalizeW3Style({
      id: 'esri-imagery',
      label: 'Esri',
      rasterTiles: ['https://example/{z}/{y}/{x}'],
      rasterLabelTiles: ['https://example/labels/{z}/{y}/{x}'],
    });
    expect(raster?.style).toMatchObject({ version: 8 });
    const style = raster!.style as { sources: Record<string, unknown>; layers: unknown[] };
    expect(Object.keys(style.sources)).toEqual(['raster', 'raster-labels']);
    expect(style.layers).toHaveLength(2);

    const merged = mergeBasemaps({ w3: [w3!] });
    // W3 first, built-ins appended, duplicate ofm-liberty de-duplicated.
    expect(merged[0].id).toBe('minimal-science');
    expect(merged.some((b) => b.id === 'ofm-liberty')).toBe(true);
    expect(merged.some((b) => b.id === 'osm-raster')).toBe(true);
  });
});
