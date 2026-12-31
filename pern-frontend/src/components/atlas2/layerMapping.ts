/**
 * Atlas 2.0 — pure catalogue → MapLibre descriptor mapping.
 * ---------------------------------------------------------------------------
 * This module is intentionally free of any `maplibre-gl` import (runtime or
 * type). It turns the existing `GET /api/atlas/layers` catalogue contract
 * (`vizType: xyz | wms | geojson-points | geojson-polygons | geotiff |
 * raster-image | ...`) into declarative {@link LayerDescriptor} objects that
 * {@link LayerManager} can sync into a MapLibre map, plus explicit
 * {@link UnsupportedLayer} records for anything the foundation cannot render.
 *
 * Keeping the mapping pure means it is unit-testable without WebGL, the
 * maplibre-gl package, or the DOM, and means a bad catalogue record can never
 * crash the map: every input is narrowed and every failure is returned as
 * data (`{ ok: false }`) instead of thrown.
 *
 * Tag: mapping rules derived from `pern-backend/services/map-layer-registry.js`
 * and `routes/atlas.js` (VERIFIED 2026-12-31).
 */

/** MapLibre layer types the foundation knows how to describe. */
export type AtlasLayerType =
  | 'raster'
  | 'fill'
  | 'line'
  | 'circle'
  | 'symbol'
  | 'heatmap'
  | 'fill-extrusion';

/**
 * The subset of a catalogue layer record the mapper reads. The registry has
 * more fields (legend, coverage, ...); the index signature keeps the mapper
 * tolerant of backend additions.
 */
export interface AtlasLayerRecord {
  id: string;
  name?: string;
  category?: string;
  provider?: string;
  /** Existing contract field (preferred). */
  vizType?: string;
  /** Forward-compatible alias: a future registry may send `type`. */
  type?: string;
  url?: string | null;
  /** Explicit XYZ tile templates (forward-compatible). */
  tiles?: string[];
  tileUrlTemplate?: string | null;
  wmsLayers?: string;
  endpoint?: string | null;
  status?: string;
  attribution?: string;
  defaultVisible?: boolean;
  opacity?: number;
  minZoom?: number;
  maxZoom?: number;
  /** Inline GeoJSON payloads (FeatureCollection / Feature / geometry / array). */
  data?: unknown;
  geojson?: unknown;
  featureCollection?: unknown;
  features?: unknown;
  /** Direct GeoJSON document URL. */
  geojsonUrl?: string;
  [key: string]: unknown;
}

/** Plain source specification; LayerManager casts at the maplibre boundary. */
export type SourceSpec = Record<string, unknown>;

/**
 * Declarative layer descriptor. Mirrors the stable MapLibre layer shape
 * (`id` / `type` / `source` / `paint` / `layout`) and adds an optional stable
 * `sourceId` plus the originating catalogue id.
 */
export interface LayerDescriptor {
  /** MapLibre layer id (stable across syncs; suffixed for multi-layer records). */
  id: string;
  type: AtlasLayerType;
  /** MapLibre source id (string) or an inline source specification object. */
  source: string | SourceSpec;
  /** Stable source id used when `source` is an inline spec. */
  sourceId?: string;
  paint?: Record<string, unknown>;
  layout?: Record<string, unknown>;
  minzoom?: number;
  maxzoom?: number;
  metadata?: Record<string, unknown>;
  /** Originating catalogue layer id (one catalogue layer can yield several descriptors). */
  atlasLayerId?: string;
  /** Cartographic base opacity before the user opacity multiplier is applied. */
  baseOpacity?: number;
}

export type UnsupportedReason =
  | 'UNSUPPORTED_VIZ_TYPE'
  | 'NOT_CONFIGURED'
  | 'CREDENTIALS_REQUIRED'
  | 'MISSING_TILE_URL'
  | 'NON_TILE_RASTER_SOURCE'
  | 'GEOJSON_ADAPTER_REQUIRED'
  | 'MISSING_GEOJSON_DATA'
  | 'INVALID_GEOJSON';

export interface UnsupportedLayer {
  atlasLayerId: string;
  name: string;
  vizType: string;
  status?: string;
  reason: UnsupportedReason;
  detail: string;
}

export interface MappedLayerSuccess {
  ok: true;
  layer: AtlasLayerRecord;
  role: 'overlay' | 'basemap';
  descriptors: LayerDescriptor[];
}

export interface MappedLayerFailure {
  ok: false;
  layer: AtlasLayerRecord | null;
  unsupported: UnsupportedLayer;
}

export type MappedLayer = MappedLayerSuccess | MappedLayerFailure;

export interface MapAtlasLayerOptions {
  /** Map `credentials_required` records anyway (their URLs usually still 401). */
  includeUnavailable?: boolean;
}

// ---------------------------------------------------------------------------
// Small pure helpers
// ---------------------------------------------------------------------------

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function clamp01(value: unknown, fallback = 1): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(1, Math.max(0, n));
}

/**
 * Stable, URL-safe MapLibre source id for a catalogue layer. Source ids must
 * stay identical across syncs or MapLibre treats every update as a new source.
 */
export function stableSourceId(atlasLayerId: string): string {
  const safe = String(atlasLayerId ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `atlas-src-${safe || 'layer'}`;
}

/** True when a URL contains the XYZ placeholders MapLibre raster sources need. */
export function isTileTemplate(url: unknown): url is string {
  return typeof url === 'string' && url.includes('{z}') && url.includes('{x}') && url.includes('{y}');
}

/**
 * Expand Leaflet-style `{s}` subdomain placeholders into the `a`/`b`/`c`
 * tile hosts MapLibre expects as an explicit `tiles` array. Templates without
 * `{s}` return a single-element array. Named `{x}/{y}/{z}` tokens work in any
 * path order (the Esri `.../{z}/{y}/{x}` template is fine).
 */
export function toRasterTiles(url: string): string[] {
  if (typeof url !== 'string' || url.length === 0) return [];
  if (url.includes('{s}')) {
    return ['a', 'b', 'c'].map((sub) => url.replace(/\{s\}/g, sub));
  }
  return [url];
}

const OPACITY_PAINT_BY_TYPE: Partial<Record<AtlasLayerType, string>> = {
  raster: 'raster-opacity',
  fill: 'fill-opacity',
  line: 'line-opacity',
  circle: 'circle-opacity',
  heatmap: 'heatmap-opacity',
  'fill-extrusion': 'fill-extrusion-opacity',
};

/** Map a MapLibre layer type to its opacity paint property (null = none). */
export function opacityPaintProperty(type: string | undefined | null): string | null {
  if (!type) return null;
  return OPACITY_PAINT_BY_TYPE[type as AtlasLayerType] ?? null;
}

/**
 * Cartographic base opacity per geometry family. Polygons are fills at ~30%
 * even at the user's 100% multiplier so they never become opaque slabs; the
 * user slider scales this base value. Raster/line layers are already opaque
 * by design.
 */
const BASE_OPACITY_BY_TYPE: Record<string, number> = {
  raster: 1,
  fill: 0.3,
  line: 1,
  circle: 0.9,
  heatmap: 1,
  'fill-extrusion': 1,
  symbol: 1,
};

export function baseOpacityFor(type: string): number {
  return BASE_OPACITY_BY_TYPE[type] ?? 1;
}

/** Final paint opacity = cartographic base × user multiplier, rounded. */
export function effectiveOpacity(type: string, userOpacity: unknown): number {
  const value = baseOpacityFor(type) * clamp01(userOpacity, 1);
  return Math.round(value * 10000) / 10000;
}

/** Catalogue basemap records are controlled by the basemap switcher, not the overlay stack. */
export function isBasemapRecord(record: Pick<AtlasLayerRecord, 'id' | 'category'> | null | undefined): boolean {
  if (!record) return false;
  return record.category === 'basemap' || /^base[-_]/i.test(String(record.id));
}

// ---------------------------------------------------------------------------
// GeoJSON normalisation (pure)
// ---------------------------------------------------------------------------

const GEOMETRY_TYPES = new Set([
  'Point', 'MultiPoint', 'LineString', 'MultiLineString',
  'Polygon', 'MultiPolygon', 'GeometryCollection',
]);

/**
 * Coerce common shapes (FeatureCollection, Feature, bare geometry, geometry
 * array, feature array) into a GeoJSON FeatureCollection. Returns null when
 * the value is not recognisable GeoJSON. Never throws.
 */
export function normalizeGeoJson(value: unknown): Record<string, unknown> | null {
  if (Array.isArray(value)) {
    const features = value
      .map((item) => {
        if (isRecord(item) && item.type === 'Feature' && item.geometry) return item;
        if (isRecord(item) && typeof item.type === 'string' && GEOMETRY_TYPES.has(item.type)) {
          return { type: 'Feature', properties: {}, geometry: item };
        }
        return null;
      })
      .filter(Boolean);
    return features.length > 0 ? { type: 'FeatureCollection', features } : null;
  }

  if (!isRecord(value)) return null;

  if (value.type === 'FeatureCollection' && Array.isArray(value.features)) {
    return value as Record<string, unknown>;
  }
  if (value.type === 'Feature' && isRecord(value.geometry)) {
    return { type: 'FeatureCollection', features: [value] };
  }
  if (typeof value.type === 'string' && GEOMETRY_TYPES.has(value.type)) {
    return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: value }] };
  }
  return null;
}

function hasInlineGeoJson(record: AtlasLayerRecord): boolean {
  return !!(
    normalizeGeoJson(record.data) ||
    normalizeGeoJson(record.geojson) ||
    normalizeGeoJson(record.featureCollection) ||
    normalizeGeoJson(record.features)
  );
}

function resolveGeoJsonSource(record: AtlasLayerRecord): { data: unknown } | { url: string } | null {
  const inline =
    normalizeGeoJson(record.data) ||
    normalizeGeoJson(record.geojson) ||
    normalizeGeoJson(record.featureCollection) ||
    normalizeGeoJson(record.features);
  if (inline) return { data: inline };

  if (typeof record.geojsonUrl === 'string' && record.geojsonUrl.trim()) {
    return { url: record.geojsonUrl.trim() };
  }
  if (
    typeof record.url === 'string' &&
    !isTileTemplate(record.url) &&
    /^https?:\/\//i.test(record.url) &&
    /\.(geojson|json)(\?|#|$)/i.test(record.url)
  ) {
    return { url: record.url };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Descriptor builders
// ---------------------------------------------------------------------------

function layerMetadata(record: AtlasLayerRecord, maplibreType: string): Record<string, unknown> {
  return {
    atlasLayerId: record.id,
    atlasVizType: record.vizType ?? record.type ?? null,
    atlasCategory: record.category ?? null,
    atlasProvider: record.provider ?? null,
    maplibreType,
  };
}

function visibilityFor(record: AtlasLayerRecord): 'visible' | 'none' {
  return record.defaultVisible === true ? 'visible' : 'none';
}

function optionalZoom(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function buildRasterDescriptor(record: AtlasLayerRecord, id: string, tiles: string[]): LayerDescriptor {
  const sourceId = stableSourceId(id);
  const source: SourceSpec = {
    type: 'raster',
    tiles,
    tileSize: 256,
    maxzoom: 19,
    ...(record.attribution ? { attribution: record.attribution } : {}),
  };
  return {
    id,
    type: 'raster',
    sourceId,
    source,
    paint: { 'raster-opacity': effectiveOpacity('raster', record.opacity ?? 1) },
    layout: { visibility: visibilityFor(record) },
    minzoom: optionalZoom(record.minZoom),
    maxzoom: optionalZoom(record.maxZoom),
    metadata: layerMetadata(record, 'raster'),
    atlasLayerId: id,
    baseOpacity: 1,
  };
}

function buildGeoJsonDescriptors(record: AtlasLayerRecord, id: string, geo: { data: unknown } | { url: string }): LayerDescriptor[] {
  const sourceId = stableSourceId(id);
  const source: SourceSpec = { type: 'geojson', ...('data' in geo ? { data: geo.data } : { data: geo.url }) };
  const visibility = visibilityFor(record);
  const userOpacity = record.opacity ?? 1;
  const kind = String(record.vizType ?? record.type ?? '').toLowerCase();

  const make = (
    suffix: string,
    type: AtlasLayerType,
    paint: Record<string, unknown>,
  ): LayerDescriptor => ({
    id: suffix ? `${id}__${suffix}` : id,
    type,
    sourceId,
    source,
    paint: { ...paint, [opacityPaintProperty(type) as string]: effectiveOpacity(type, userOpacity) },
    layout: { visibility },
    metadata: layerMetadata(record, type),
    atlasLayerId: id,
    baseOpacity: baseOpacityFor(type),
  });

  if (kind.includes('point')) {
    return [make('', 'circle', {
      'circle-radius': 5,
      'circle-color': '#0ea5e9',
      'circle-stroke-width': 1.5,
      'circle-stroke-color': '#ffffff',
    })];
  }
  if (kind.includes('polygon')) {
    return [
      make('fill', 'fill', { 'fill-color': '#f59e0b' }),
      make('line', 'line', { 'line-color': '#b45309', 'line-width': 1.5 }),
    ];
  }
  if (kind.includes('line')) {
    return [make('', 'line', { 'line-color': '#0ea5e9', 'line-width': 2 })];
  }
  // Generic GeoJSON: emit all three geometry families; MapLibre only draws
  // the geometry each layer type understands, so one source renders anything.
  return [
    make('fill', 'fill', { 'fill-color': '#0ea5e9' }),
    make('line', 'line', { 'line-color': '#0369a1', 'line-width': 1.5 }),
    make('point', 'circle', {
      'circle-radius': 4.5,
      'circle-color': '#0ea5e9',
      'circle-stroke-width': 1.5,
      'circle-stroke-color': '#ffffff',
    }),
  ];
}

interface ResolvedTiles {
  tiles: string[];
}

function resolveRasterTiles(record: AtlasLayerRecord): ResolvedTiles | null {
  if (Array.isArray(record.tiles) && record.tiles.length > 0 && record.tiles.every((t) => typeof t === 'string')) {
    return { tiles: record.tiles as string[] };
  }
  const url = record.url ?? record.tileUrlTemplate;
  if (isTileTemplate(url)) return { tiles: toRasterTiles(url) };
  return null;
}

// ---------------------------------------------------------------------------
// State application (used by the hook so React state drives descriptors)
// ---------------------------------------------------------------------------

/**
 * Return a new descriptor with user visibility/opacity applied. Pure and
 * immutable; the LayerManager diffs the result against the live map.
 */
export function applyLayerState(
  descriptor: LayerDescriptor,
  state: { visible?: boolean; opacity?: number },
): LayerDescriptor {
  const next: LayerDescriptor = {
    ...descriptor,
    paint: { ...(descriptor.paint ?? {}) },
    layout: { ...(descriptor.layout ?? {}) },
  };
  if (state.visible !== undefined) {
    next.layout = { ...next.layout, visibility: state.visible ? 'visible' : 'none' };
  }
  if (state.opacity !== undefined) {
    const property = opacityPaintProperty(descriptor.type);
    if (property) {
      next.paint = { ...next.paint, [property]: effectiveOpacity(descriptor.type, state.opacity) };
    }
  }
  return next;
}

// ---------------------------------------------------------------------------
// Main mapper
// ---------------------------------------------------------------------------

/**
 * Map one catalogue record. Never throws: malformed input becomes an
 * `UNSUPPORTED_VIZ_TYPE`/`INVALID_GEOJSON` failure record.
 */
export function mapAtlasLayer(input: unknown, options: MapAtlasLayerOptions = {}): MappedLayer {
  const record: AtlasLayerRecord = isRecord(input) ? (input as AtlasLayerRecord) : ({} as AtlasLayerRecord);
  const id = typeof record.id === 'string' && record.id.trim() ? record.id.trim() : 'unknown-layer';
  const name = typeof record.name === 'string' && record.name.trim() ? record.name : id;
  const vizType = String(record.vizType ?? record.type ?? '').trim().toLowerCase();
  const status = String(record.status ?? '').trim().toLowerCase();

  const fail = (reason: UnsupportedReason, detail: string): MappedLayerFailure => ({
    ok: false,
    layer: isRecord(input) ? record : null,
    unsupported: { atlasLayerId: id, name, vizType: vizType || 'unknown', status: status || undefined, reason, detail },
  });

  const succeed = (descriptors: LayerDescriptor[]): MappedLayerSuccess => ({
    ok: true,
    layer: record,
    role: isBasemapRecord(record) ? 'basemap' : 'overlay',
    descriptors,
  });

  if (status === 'not_configured') {
    return fail('NOT_CONFIGURED', `“${name}” is marked not_configured in the atlas registry.`);
  }
  if (status === 'credentials_required' && !options.includeUnavailable) {
    return fail('CREDENTIALS_REQUIRED', `“${name}” requires server credentials and is not rendered by the keyless foundation.`);
  }

  // --- Raster / XYZ -------------------------------------------------------
  const rasterKinds = new Set(['xyz', 'raster', 'raster-tiles', 'raster-image', 'geotiff']);
  const resolvedTiles = resolveRasterTiles(record);
  if (rasterKinds.has(vizType) || resolvedTiles) {
    if (resolvedTiles && resolvedTiles.tiles.length > 0) {
      return succeed([buildRasterDescriptor(record, id, resolvedTiles.tiles)]);
    }
    if (vizType === 'raster-image' || vizType === 'geotiff') {
      const target = String(record.endpoint ?? record.url ?? '').slice(0, 160);
      return fail(
        'NON_TILE_RASTER_SOURCE',
        `“${name}” is ${vizType} (${target || 'no url'}) — a preview/COG endpoint, not an XYZ {z}/{x}/{y} template. The W4 raster pipeline supplies tiled imagery.`,
      );
    }
    return fail('MISSING_TILE_URL', `“${name}” is ${vizType || 'raster'} but has no XYZ tile URL or tiles array.`);
  }

  // --- GeoJSON family ------------------------------------------------------
  if (vizType.startsWith('geojson') || hasInlineGeoJson(record)) {
    const geo = resolveGeoJsonSource(record);
    if (geo) {
      try {
        return succeed(buildGeoJsonDescriptors(record, id, geo));
      } catch (error) {
        return fail('INVALID_GEOJSON', `“${name}” GeoJSON could not be converted: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (typeof record.endpoint === 'string' && record.endpoint.trim()) {
      return fail(
        'GEOJSON_ADAPTER_REQUIRED',
        `“${name}” endpoint ${record.endpoint} returns a PERN envelope (not raw GeoJSON); a response adapter is required before it can become a MapLibre source.`,
      );
    }
    return fail('MISSING_GEOJSON_DATA', `“${name}” is a GeoJSON layer but has no inline data, GeoJSON URL, or endpoint.`);
  }

  // --- Everything else (wms, ...) is honestly listed ----------------------
  if (vizType === 'wms') {
    return fail(
      'UNSUPPORTED_VIZ_TYPE',
      `“${name}” is a WMS GetMap layer. The W2 foundation maps xyz/raster/geojson only; a tiled WMS→raster adapter is a planned extension.`,
    );
  }
  return fail(
    'UNSUPPORTED_VIZ_TYPE',
    `vizType “${vizType || 'missing'}” is not supported by the MapLibre foundation (supported: xyz, raster tiles, geojson).`,
  );
}

/** Map a whole catalogue payload; non-array input yields an empty list. */
export function mapAtlasLayers(input: unknown): MappedLayer[] {
  return Array.isArray(input) ? input.map((record) => mapAtlasLayer(record)) : [];
}
