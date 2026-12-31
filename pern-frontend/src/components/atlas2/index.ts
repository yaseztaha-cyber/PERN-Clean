/**
 * Atlas 2.0 MapLibre foundation — public surface for the orchestrator and
 * future W3/W7/W8 workers. The page itself lives at `src/pages/Atlas2.tsx`.
 */

export { MapCanvas, default as MapCanvasDefault } from './MapCanvas';
export type { MapCanvasProps } from './MapCanvas';

export { LayerManager } from './LayerManager';
export type { LayerManagerOptions, SyncReport, LayerSyncError } from './LayerManager';

export { useAtlasLayers } from './useAtlasLayers';
export type { UseAtlasLayersResult, UseAtlasLayersOptions, AtlasLayerItem } from './useAtlasLayers';

export { Atlas2Overlay } from './Atlas2Overlay';
export type { Atlas2OverlayProps } from './Atlas2Overlay';

export {
  mapAtlasLayer,
  mapAtlasLayers,
  applyLayerState,
  normalizeGeoJson,
  stableSourceId,
  toRasterTiles,
  isTileTemplate,
  isBasemapRecord,
  opacityPaintProperty,
  effectiveOpacity,
  clamp01,
} from './layerMapping';
export type {
  AtlasLayerRecord,
  LayerDescriptor,
  MappedLayer,
  MappedLayerSuccess,
  MappedLayerFailure,
  UnsupportedLayer,
  UnsupportedReason,
  AtlasLayerType,
} from './layerMapping';

export {
  BUILTIN_BASEMAPS,
  DEFAULT_BASEMAP_ID,
  OFM_BASEMAP_ID,
  OSM_BASEMAP_ID,
  OPENFREEMAP_LIBERTY_URL,
  OSM_RASTER_TILE_URL,
  OSM_RASTER_STYLE,
  catalogueBasemapToOption,
  normalizeW3Style,
  mergeBasemaps,
  dedupeBasemaps,
  discoverW3Basemaps,
} from './basemaps';
export type { BasemapOption, BasemapSource, MergeBasemapsInput } from './basemaps';

export {
  DEFAULT_CENTER,
  DEFAULT_ZOOM,
  detectWebGLSupport,
  detectWebGLSupportFrom,
  normalizeMapError,
  shouldFallbackStyle,
  formatCoordinates,
} from './mapLifecycle';
export type { Coordinates, MapCanvasError, MapCanvasErrorKind } from './mapLifecycle';
