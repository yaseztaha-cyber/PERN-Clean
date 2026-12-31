/**
 * Atlas 2.0 — basemap registry.
 * ---------------------------------------------------------------------------
 * Two guaranteed, free, no-API-key built-ins ship here:
 *   1. OpenFreeMap "liberty" vector style (hosted style URL).
 *   2. OpenStreetMap raster tiles as an inline MapLibre style object, used as
 *      the automatic fallback when the remote style cannot be fetched.
 *
 * W3 (Cartography) owns `components/atlas2/styles/**`. When that registry
 * exists it is discovered lazily ({@link discoverW3Basemaps}) and its style
 * ids are wired into the same switcher; until then the switcher renders the
 * two built-ins. Consumers can also pass W3 styles explicitly via the
 * `basemaps` prop of `Atlas2`.
 *
 * No runtime `maplibre-gl` import here: styles are plain data and are cast to
 * MapLibre's `StyleSpecification` only inside MapCanvas.
 */

import { toRasterTiles, type AtlasLayerRecord } from './layerMapping';

export const OFM_BASEMAP_ID = 'ofm-liberty';
export const OSM_BASEMAP_ID = 'osm-raster';
export const DEFAULT_BASEMAP_ID = OFM_BASEMAP_ID;

export const OPENFREEMAP_LIBERTY_URL = 'https://tiles.openfreemap.org/styles/liberty';
export const OSM_RASTER_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const OSM_ATTRIBUTION = '© OpenStreetMap contributors';

export type BasemapSource = 'builtin' | 'w3' | 'catalogue' | 'external';

export interface BasemapOption {
  /** Stable style id (W3 ids are preserved verbatim). */
  id: string;
  label: string;
  /** MapLibre style URL or inline style specification object. */
  style: string | Record<string, unknown>;
  source: BasemapSource;
  attribution?: string;
  description?: string;
}

/**
 * Inline raster style used both as the second switcher entry and as the
 * automatic fallback when the OpenFreeMap style fails to load.
 */
export const OSM_RASTER_STYLE: Record<string, unknown> = {
  version: 8,
  name: 'OpenStreetMap raster (Atlas 2 fallback)',
  sources: {
    'osm-raster': {
      type: 'raster',
      tiles: [OSM_RASTER_TILE_URL],
      tileSize: 256,
      maxzoom: 19,
      attribution: OSM_ATTRIBUTION,
    },
  },
  layers: [
    {
      id: 'osm-raster-base',
      type: 'raster',
      source: 'osm-raster',
    },
  ],
};

export const BUILTIN_BASEMAPS: BasemapOption[] = [
  {
    id: OFM_BASEMAP_ID,
    label: 'Liberty',
    style: OPENFREEMAP_LIBERTY_URL,
    source: 'builtin',
    attribution: 'OpenFreeMap · OpenMapTiles · © OpenStreetMap contributors',
    description: 'OpenFreeMap Liberty vector style (free, no key).',
  },
  {
    id: OSM_BASEMAP_ID,
    label: 'OSM raster',
    style: OSM_RASTER_STYLE,
    source: 'builtin',
    attribution: OSM_ATTRIBUTION,
    description: 'OpenStreetMap standard raster tiles, also used as the offline-ish fallback.',
  },
];

/**
 * Convert a legacy catalogue `xyz` basemap record (base-street /
 * base-satellite) into an inline raster style. Returns null for non-xyz or
 * url-less records. The `{s}` Leaflet subdomain token is expanded into
 * explicit tile hosts.
 */
export function catalogueBasemapToOption(layer: AtlasLayerRecord): BasemapOption | null {
  if (!layer || layer.vizType !== 'xyz' || typeof layer.url !== 'string' || layer.url.length === 0) {
    return null;
  }
  const tiles = toRasterTiles(layer.url);
  if (tiles.length === 0) return null;
  const sourceId = `catalogue-${layer.id}`;
  return {
    id: `catalogue:${layer.id}`,
    label: layer.name || layer.id,
    source: 'catalogue',
    attribution: layer.attribution,
    description: `${layer.provider ?? 'Catalogue'} XYZ basemap`,
    style: {
      version: 8,
      name: layer.name || layer.id,
      sources: {
        [sourceId]: {
          type: 'raster',
          tiles,
          tileSize: 256,
          maxzoom: 19,
          ...(layer.attribution ? { attribution: layer.attribution } : {}),
        },
      },
      layers: [{ id: `${sourceId}-layer`, type: 'raster', source: sourceId }],
    },
  };
}

/**
 * Build an inline raster style from W3 catalog tile templates, optionally
 * with a second transparent label/reference overlay (Esri Canvas pattern).
 */
export function rasterCatalogToStyle(entry: {
  id: string;
  rasterTiles: string[];
  rasterLabelTiles?: string[];
  rasterTileSize?: number;
  attribution?: string;
}): Record<string, unknown> {
  const tileSize = typeof entry.rasterTileSize === 'number' ? entry.rasterTileSize : 256;
  const sources: Record<string, unknown> = {
    raster: {
      type: 'raster',
      tiles: entry.rasterTiles,
      tileSize,
      ...(entry.attribution ? { attribution: entry.attribution } : {}),
    },
  };
  const layers: Array<Record<string, unknown>> = [{ id: 'raster-base', type: 'raster', source: 'raster' }];
  if (Array.isArray(entry.rasterLabelTiles) && entry.rasterLabelTiles.length > 0) {
    sources['raster-labels'] = { type: 'raster', tiles: entry.rasterLabelTiles, tileSize };
    layers.push({ id: 'raster-labels', type: 'raster', source: 'raster-labels' });
  }
  return { version: 8, name: entry.id, sources, layers };
}

/**
 * Best-effort normalisation of a W3 style-registry entry. Accepts both the
 * generic `{ id, style | styleUrl | url }` shape and the W3
 * `BasemapCatalogEntry` shape (`styleUrl` / `styleObject` / `rasterTiles`).
 */
export function normalizeW3Style(raw: unknown): BasemapOption | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const id =
    typeof record.id === 'string' && record.id
      ? record.id
      : typeof record.styleId === 'string' && record.styleId
        ? record.styleId
        : null;
  if (!id) return null;

  let style: string | Record<string, unknown> | null = null;
  if (typeof record.style === 'string') style = record.style;
  else if (record.style && typeof record.style === 'object') style = record.style as Record<string, unknown>;
  else if (typeof record.styleUrl === 'string') style = record.styleUrl;
  else if (record.styleObject && typeof record.styleObject === 'object') {
    style = record.styleObject as Record<string, unknown>;
  } else if (Array.isArray(record.rasterTiles) && record.rasterTiles.every((t) => typeof t === 'string')) {
    style = rasterCatalogToStyle({
      id,
      rasterTiles: record.rasterTiles as string[],
      rasterLabelTiles: Array.isArray(record.rasterLabelTiles)
        ? (record.rasterLabelTiles as string[])
        : undefined,
      rasterTileSize: typeof record.rasterTileSize === 'number' ? record.rasterTileSize : undefined,
      attribution: typeof record.attribution === 'string' ? record.attribution : undefined,
    });
  } else if (typeof record.url === 'string') style = record.url;

  if (!style) return null;
  return {
    id,
    label:
      typeof record.label === 'string'
        ? record.label
        : typeof record.name === 'string'
          ? record.name
          : id,
    style,
    source: 'w3',
    attribution: typeof record.attribution === 'string' ? record.attribution : undefined,
    description:
      typeof record.description === 'string'
        ? record.description
        : typeof record.suitability === 'string'
          ? record.suitability
          : undefined,
  };
}

function collectStyles(value: unknown, out: BasemapOption[]): void {
  if (!value) return;
  if (Array.isArray(value)) {
    for (const item of value) collectStyles(item, out);
    return;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    // A registry module may export { styles: [...] } / { basemaps: [...] }
    // or the W3 BASEMAP_CATALOG array.
    if (Array.isArray(record.styles)) return collectStyles(record.styles, out);
    if (Array.isArray(record.basemaps)) return collectStyles(record.basemaps, out);
    if (Array.isArray(record.BASEMAP_CATALOG)) return collectStyles(record.BASEMAP_CATALOG, out);
    const option = normalizeW3Style(record);
    if (option) out.push(option);
  }
}

/** De-duplicate basemap options by id; first occurrence wins. */
export function dedupeBasemaps(options: BasemapOption[]): BasemapOption[] {
  const seen = new Set<string>();
  const result: BasemapOption[] = [];
  for (const option of options) {
    if (!option || typeof option.id !== 'string' || seen.has(option.id)) continue;
    seen.add(option.id);
    result.push(option);
  }
  return result;
}

export interface MergeBasemapsInput {
  /** Explicit styles (e.g. passed via Atlas2 props / orchestrator). */
  extra?: BasemapOption[];
  /** Styles discovered from the W3 styles directory. */
  w3?: BasemapOption[];
  /** Legacy catalogue xyz basemaps. */
  catalogue?: BasemapOption[];
}

/**
 * Compose the switcher list. Precedence (first occurrence of an id wins):
 * explicit extra → W3 → built-ins → catalogue. Built-ins are always present
 * so the switcher is never empty and the OSM fallback stays selectable.
 */
export function mergeBasemaps(input: MergeBasemapsInput = {}): BasemapOption[] {
  return dedupeBasemaps([
    ...(input.extra ?? []),
    ...(input.w3 ?? []),
    ...BUILTIN_BASEMAPS,
    ...(input.catalogue ?? []),
  ]);
}

/**
 * Lazily discover a W3 style registry at `components/atlas2/styles/index.*`.
 *
 * Uses Vite's dynamic glob so a not-yet-created W3 directory simply yields
 * zero loaders (no build/type error), and a broken W3 module rejects into a
 * caught promise instead of breaking Atlas2. The expected W3 contract is an
 * `ATLAS_STYLES` / `styles` / default export that is an array (or `{ styles:
 * [...] }`) of `{ id, label?, style | styleUrl | url, attribution? }`.
 */
// Match both a future styles/index.* barrel and the current W3 modules
// (styles/basemapCatalog.ts exports BASEMAP_CATALOG). Lazy loaders mean a
// broken/in-progress W3 module rejects into the caught loop below.
const w3StyleLoaders = import.meta.glob('./styles/**/*.{ts,tsx,js,jsx}') as Record<
  string,
  () => Promise<unknown>
>;

export async function discoverW3Basemaps(): Promise<BasemapOption[]> {
  const loaders = Object.values(w3StyleLoaders);
  if (loaders.length === 0) return [];
  const found: BasemapOption[] = [];
  for (const load of loaders) {
    try {
      const module = (await load()) as Record<string, unknown> | undefined;
      if (!module) continue;
      collectStyles(module.BASEMAP_CATALOG, found);
      collectStyles(module.ATLAS_STYLES, found);
      collectStyles(module.atlasStyles, found);
      collectStyles(module.BASEMAP_STYLES, found);
      collectStyles(module.basemaps, found);
      collectStyles(module.styles, found);
      collectStyles(module.default, found);
    } catch {
      // W3 registry present but unloadable: ignore and keep built-ins.
    }
  }
  return dedupeBasemaps(found);
}
