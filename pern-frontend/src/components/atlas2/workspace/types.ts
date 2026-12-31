/**
 * Atlas 2.0 W7 — workspace view-model contract
 * --------------------------------------------
 * These types describe ONLY what the isolated workspace components render.
 * They are deliberately independent of any map engine (the current app uses
 * Leaflet 1.9.4 + react-leaflet 5; the Atlas 2.0 foundation may introduce
 * MapLibre — see docs/atlas2/ATLAS_2_EXECUTION.md). No map instance, fetch
 * client, or router is imported here: the future Atlas2 page (W2/INT scope)
 * maps API responses into these descriptors and owns all side effects.
 *
 * Truthfulness rule (mirrors docs/atlas2/ATLAS_2_EXECUTION.md and the W6
 * event-timeline contract): components never invent observations, extents,
 * coordinates, quality scores or provenance. Absent data is an explicit
 * empty/unknown state, never a fabricated value.
 */

/* ============================ toolbar / tools ============================ */

/**
 * Pointer/tool modes owned by the workspace shell. `select` is the default
 * inspect mode; the rest are measurement/AOI authoring modes surfaced by
 * both AtlasToolbar and AoiTools (the shell keeps one source of truth).
 */
export type AtlasToolId =
  | 'select'
  | 'measure-distance'
  | 'measure-area'
  | 'draw-point'
  | 'draw-line'
  | 'draw-polygon'
  | 'draw-rectangle';

export type ToolKind = 'navigate' | 'measure' | 'draw';

export interface BasemapDescriptor {
  /** Registry layer id, e.g. `base-street` / `base-satellite` (VERIFIED). */
  id: string;
  label: string;
  provider?: string | null;
  status?: LayerStatus;
  /** Optional preview image; when absent the catalogue renders a token tile. */
  thumbnail?: string | null;
  attribution?: string | null;
}

export interface ToolbarSearchResult {
  id: string;
  label: string;
  kind: 'place' | 'layer' | 'field' | 'station' | 'event' | 'investigation' | 'bookmark';
  detail?: string | null;
}

/* ============================== layer tree =============================== */

export type LayerStatus =
  | 'operational'
  | 'loading'
  | 'not_configured'
  | 'credentials_required'
  | 'error';

/** Mirrors the `vizType` vocabulary in services/map-layer-registry.js. */
export type LayerKind =
  | 'basemap'
  | 'xyz'
  | 'wms'
  | 'geojson-points'
  | 'geojson-polygons'
  | 'raster-image'
  | 'geotiff'
  | 'event'
  | 'aoi'
  | 'annotation';

export interface LayerMeta {
  resolution?: string | null;
  coverage?: string | null;
  updateFreq?: string | null;
  units?: string | null;
  attribution?: string | null;
  requiresCredentials?: string[];
  /** Feature count when the shell has one (stations, events, fields…). */
  count?: number | null;
}

export interface LayerItemDescriptor {
  id: string;
  name: string;
  kind?: LayerKind;
  category?: string;
  provider?: string | null;
  status?: LayerStatus;
  visible: boolean;
  /** 0..1. Basemaps typically hide the opacity slider. */
  opacity: number;
  removable?: boolean;
  /** False hides the up/down reorder controls (e.g. fixed basemap group). */
  reorderable?: boolean;
  meta?: LayerMeta;
}

export interface LayerGroupDescriptor {
  id: string;
  label: string;
  /** Initial collapse state; the tree keeps collapse state internally. */
  collapsed?: boolean;
  /** Optional master visibility for the whole group (indeterminate aware). */
  visible?: boolean;
  layers: LayerItemDescriptor[];
}

/* ============================ feature inspector =========================== */

export type FeatureKind = 'station' | 'raster' | 'aoi' | 'event';

/**
 * Classification vocabulary is the one enforced by
 * buildEventTimeline() in pern-backend/services/map-layer-registry.js:
 *  - verifiable            persisted non-simulated point detection
 *  - candidate             statistical anomaly / unverified satellite detect
 *  - satellite_observation stored raster/NDVI observation (not an event)
 *  - user_drawn            AOI/geometry authored in this workspace
 *  - derived               client/backend-derived geometry (buffer, diff…)
 */
export type Classification =
  | 'verifiable'
  | 'candidate'
  | 'satellite_observation'
  | 'user_drawn'
  | 'derived'
  | 'unknown';

/**
 * Provenance block shown for every feature type. All fields are optional at
 * the type level because upstream records differ, but the inspector renders
 * only what is actually known and labels missing values as `not reported` —
 * it never fills gaps with plausible-looking defaults.
 */
export interface Provenance {
  /** Source key, e.g. `openaq`, `sensor_community`, `nasa_firms`. */
  source?: string | null;
  /** Provider/source record id (source_id / station id / obs id). */
  sourceId?: string | null;
  /** Human provider name, e.g. `OpenAQ`, `Copernicus/Sentinel Hub`. */
  provider?: string | null;
  licence?: string | null;
  attribution?: string | null;
  /** Observation/acquisition time (ISO). Distinct from retrieval time. */
  observedAt?: string | null;
  /** When PERN retrieved/ingested the record (ISO). Never shown as obs time. */
  retrievedAt?: string | null;
  /** Upstream time precision, e.g. `hour`, `day`, `acq_date`. */
  timePrecision?: string | null;
  /** Provider quality score as stored (scale varies by source). */
  quality?: number | string | null;
  /** Explicit, source-aware quality label; preferred over raw `quality`. */
  qualityLabel?: string | null;
  classification?: Classification;
  method?: string | null;
  crs?: string | null;
  units?: string | null;
  /** Source-declared or PERN-declared limitations / caveats. */
  limitations?: string[];
}

export interface FeatureBase {
  id: string;
  kind: FeatureKind;
  title: string;
  subtitle?: string | null;
  coordinates?: { lat: number; lng: number } | null;
  provenance: Provenance;
}

export interface StationReading {
  variable: string;
  value: number | string | null;
  unit?: string | null;
  observedAt?: string | null;
}

/** A monitoring station / device / sensor point. */
export interface StationFeature extends FeatureBase {
  kind: 'station';
  stationType?: string | null;
  status?: string | null;
  /** `station` (provider station), `regional` (gridded/model), `point`. */
  geoScope?: 'station' | 'regional' | 'point' | string | null;
  readings?: StationReading[];
}

/** A raster product / stored acquisition (NDVI, WMS product, difference). */
export interface RasterFeature extends FeatureBase {
  kind: 'raster';
  product?: string | null;
  variable?: string | null;
  resolution?: string | null;
  validPixelPct?: number | null;
  bands?: string[];
  extent?: { west: number; south: number; east: number; north: number } | null;
  stats?: Record<string, number | string | null> | null;
}

/** An area/line/point geometry: user-drawn, a registered field, or import. */
export interface AoiFeature extends FeatureBase {
  kind: 'aoi';
  geometryType: 'Point' | 'LineString' | 'Polygon' | 'Rectangle';
  origin: 'drawn' | 'registered_field' | 'imported' | 'measurement';
  areaHectares?: number | null;
  areaKm2?: number | null;
  lengthKm?: number | null;
  perimeterKm?: number | null;
  vertexCount?: number | null;
  fieldId?: string | null;
  cropType?: string | null;
  createdAt?: string | null;
}

/** A timeline event, anomaly candidate, or satellite detection. */
export interface EventFeature extends FeatureBase {
  kind: 'event';
  eventType?: string | null;
  variable?: string | null;
  value?: number | string | null;
  zScore?: number | null;
  confidence?: number | string | null;
}

export type SelectedFeature = StationFeature | RasterFeature | AoiFeature | EventFeature;

/* ============================== timeline ================================= */

/**
 * One reported temporal extent. Extents are REAL coverage windows derived
 * from persisted records (stored observations, event rows, acquisition
 * search results). The timeline draws exactly these segments — it never
 * stretches a segment into an uninterrupted "continuous" history.
 */
export interface TemporalExtent {
  id: string;
  label: string;
  start: string; // ISO 8601
  end: string; // ISO 8601; equal to start for an instant
  kind: 'observations' | 'acquisitions' | 'events' | 'forecast' | 'coverage' | 'investigation';
  count?: number | null;
  source?: string | null;
}

/**
 * A discrete selectable period (one stored observation date, one acquisition
 * window, one event bucket). Rendered as a marker/segment inside the axis
 * domain computed from the extents — never as invented daily ticks.
 */
export interface AvailablePeriod {
  id: string;
  /** ISO start (instant when `end` omitted). */
  start: string;
  end?: string | null;
  label?: string | null;
  status?: 'stored' | 'available' | 'forecast' | 'gap' | 'candidate';
  count?: number | null;
}

/* ============================== saved items ============================== */

/**
 * Saved-map / investigation / bookmark row as shown in the left panel.
 * Investigations map to the EXISTING /api/reports/investigations contract;
 * saved maps and bookmarks have no backend yet and are PROPOSED (see doc).
 */
export interface SavedItemDescriptor {
  id: string;
  label: string;
  kind: 'map' | 'investigation' | 'bookmark' | 'watchlist';
  updatedAt?: string | null;
  meta?: string | null;
  /** Investigations carry a server status (open/closed/…). */
  status?: string | null;
}
