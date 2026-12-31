/**
 * Atlas 2.0 — MapLibre foundation page.
 * ---------------------------------------------------------------------------
 * Composition only:
 *   - useAtlasLayers() loads GET /api/atlas/layers and yields descriptors
 *   - MapCanvas owns the MapLibre lifecycle and declarative layer sync
 *   - Atlas2Overlay is the minimal HUD (basemaps, counts, layers, coordinates)
 *
 * Mounted by the orchestrator in App.tsx (W2 must not edit App.tsx). See
 * docs/atlas2/MAPLIBRE_INTEGRATION_NOTES.md for the exact route snippet.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapCanvas } from '../components/atlas2/MapCanvas';
import { Atlas2Overlay } from '../components/atlas2/Atlas2Overlay';
import { useAtlasLayers } from '../components/atlas2/useAtlasLayers';
import {
  BUILTIN_BASEMAPS,
  DEFAULT_BASEMAP_ID,
  dedupeBasemaps,
  discoverW3Basemaps,
  mergeBasemaps,
  type BasemapOption,
} from '../components/atlas2/basemaps';
import type { Coordinates, MapCanvasError } from '../components/atlas2/mapLifecycle';
import '../components/atlas2/atlas2.css';

export interface Atlas2PageProps {
  /**
   * Explicit W3 style options (preferred wiring when the W3 registry is
   * imported by the orchestrator). When omitted the page lazily discovers
   * `components/atlas2/styles/index.*` and otherwise uses the two built-ins.
   */
  basemaps?: BasemapOption[];
  /** Force WebGL support on/off (tests / constrained embeds). */
  webglSupported?: boolean;
  /** Render chrome-less fixed-to-viewport (for a standalone route). */
  flush?: boolean;
  className?: string;
}

interface ZoomApi {
  zoomIn: () => void;
  zoomOut: () => void;
}

export default function Atlas2({ basemaps: basemapsProp, webglSupported, flush = false, className }: Atlas2PageProps) {
  const atlas = useAtlasLayers();

  // null = W3 discovery still pending; [] = no W3 registry found.
  const [discoveredBasemaps, setDiscoveredBasemaps] = useState<BasemapOption[] | null>(null);
  useEffect(() => {
    if (basemapsProp && basemapsProp.length > 0) return undefined; // explicit wiring wins
    let alive = true;
    discoverW3Basemaps()
      .then((discovered) => {
        if (alive) setDiscoveredBasemaps(discovered);
      })
      .catch(() => {
        if (alive) setDiscoveredBasemaps([]);
      });
    return () => {
      alive = false;
    };
  }, [basemapsProp]);

  // Explicit prop → use as-is. W3 registry present → W3 styles plus the
  // guaranteed built-in fallback. Otherwise exactly the two built-ins.
  const basemapOptions = useMemo<BasemapOption[]>(() => {
    if (basemapsProp && basemapsProp.length > 0) return dedupeBasemaps(basemapsProp);
    if (discoveredBasemaps && discoveredBasemaps.length > 0) {
      return mergeBasemaps({ w3: discoveredBasemaps });
    }
    return BUILTIN_BASEMAPS;
  }, [basemapsProp, discoveredBasemaps]);

  const [basemapId, setBasemapId] = useState<string>(DEFAULT_BASEMAP_ID);
  const userPickedBasemap = useRef(false);

  // Auto-select the first W3/explicit style once it arrives, unless the user
  // has already chosen a basemap.
  useEffect(() => {
    if (userPickedBasemap.current) return;
    if (basemapsProp && basemapsProp.length > 0) setBasemapId(basemapsProp[0].id);
    else if (discoveredBasemaps && discoveredBasemaps.length > 0) setBasemapId(discoveredBasemaps[0].id);
  }, [basemapsProp, discoveredBasemaps]);

  const activeBasemap = useMemo(
    () => basemapOptions.find((option) => option.id === basemapId) ?? BUILTIN_BASEMAPS[0],
    [basemapOptions, basemapId],
  );

  const [coordinates, setCoordinates] = useState<Coordinates | null>(null);
  const [mapError, setMapError] = useState<MapCanvasError | null>(null);
  const [zoomApi, setZoomApi] = useState<ZoomApi | null>(null);

  const handleBasemapChange = useCallback((id: string) => {
    userPickedBasemap.current = true;
    setBasemapId(id);
    setMapError(null);
  }, []);

  // The canvas reports its automatic OSM fallback here so the switcher state
  // matches what is actually on screen.
  const handleBasemapFallback = useCallback((id: string) => {
    userPickedBasemap.current = true;
    setBasemapId(id);
  }, []);

  const shellClassName = ['atlas2-shell', flush ? 'atlas2-shell--flush' : '', className ?? '']
    .filter(Boolean)
    .join(' ');

  return (
    <div className={shellClassName} data-testid="atlas2-page">
      <h1 className="sr-only">Atlas 2.0 — MapLibre environmental map</h1>
      <MapCanvas
        basemap={activeBasemap}
        layers={atlas.descriptors}
        webglSupported={webglSupported}
        onCoordinates={setCoordinates}
        onError={setMapError}
        onBasemapFallback={handleBasemapFallback}
        onMapReady={(map) =>
          setZoomApi({
            zoomIn: () => map.zoomIn(),
            zoomOut: () => map.zoomOut(),
          })
        }
      />
      <Atlas2Overlay
        loading={atlas.loading}
        error={atlas.error}
        onRetry={atlas.refetch}
        items={atlas.items}
        unsupported={atlas.unsupported}
        totalCount={atlas.layers.length}
        basemaps={basemapOptions}
        basemapId={activeBasemap.id}
        onBasemapChange={handleBasemapChange}
        coordinates={coordinates}
        onToggleLayer={atlas.toggleLayer}
        onOpacityChange={atlas.setLayerOpacity}
        onZoomIn={zoomApi?.zoomIn}
        onZoomOut={zoomApi?.zoomOut}
        zoomAvailable={zoomApi !== null}
        mapError={mapError}
        onDismissMapError={() => setMapError(null)}
      />
    </div>
  );
}
