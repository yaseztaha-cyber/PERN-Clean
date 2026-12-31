/**
 * Atlas 2.0 — MapLibre GL React lifecycle boundary.
 * ---------------------------------------------------------------------------
 * This is the ONLY file in the foundation that imports the maplibre-gl runtime
 * (LayerManager imports types only). It owns:
 *   - map construction/destruction (new Map / map.remove on unmount)
 *   - ResizeObserver-driven map.resize() (plus a window resize fallback)
 *   - WebGL support detection and the unsupported fallback UI
 *   - webglcontextlost/restored handling with an onError callback + retry
 *   - remote-style failure → one automatic swap to the OSM raster style
 *   - declarative layer sync through LayerManager
 *   - a throttled coordinate readout callback
 *
 * The component is controlled: pass `basemap` and `layers`; it never fetches
 * the catalogue itself.
 */

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Map as MapLibreMap } from 'maplibre-gl';
import type { Map as MapInstance, MapOptions, StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

import { LayerManager } from './LayerManager';
import type { LayerDescriptor } from './layerMapping';
import { OSM_BASEMAP_ID, OSM_RASTER_STYLE, type BasemapOption } from './basemaps';
import {
  DEFAULT_CENTER,
  DEFAULT_ZOOM,
  detectWebGLSupport,
  normalizeMapError,
  shouldFallbackStyle,
  type Coordinates,
  type MapCanvasError,
} from './mapLifecycle';

export interface MapCanvasProps {
  /** Active basemap option (style URL or inline style object). */
  basemap: BasemapOption;
  /** Declarative overlay descriptors, synced without rebuilding the map. */
  layers?: LayerDescriptor[];
  center?: [number, number];
  zoom?: number;
  minZoom?: number;
  maxZoom?: number;
  /**
   * Explicit WebGL support override. When omitted the component probes a
   * canvas context once. Tests pass `true`/`false` deterministically.
   */
  webglSupported?: boolean;
  /** Milliseconds before a non-loading basemap style falls back. 0 disables. */
  styleTimeoutMs?: number;
  className?: string;
  style?: CSSProperties;
  testId?: string;
  onMapReady?: (map: MapInstance) => void;
  onCoordinates?: (coordinates: Coordinates | null) => void;
  onError?: (error: MapCanvasError) => void;
  /** Notified after the canvas itself swaps to the OSM fallback style. */
  onBasemapFallback?: (basemapId: string) => void;
}

const overlayBase: CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 24,
  textAlign: 'center',
};

export function MapCanvas(props: MapCanvasProps) {
  const {
    basemap,
    layers,
    center = DEFAULT_CENTER,
    zoom = DEFAULT_ZOOM,
    minZoom,
    maxZoom,
    webglSupported,
    styleTimeoutMs = 8000,
    className,
    style,
    testId = 'atlas2-map-canvas',
  } = props;

  // Probe once; an explicit prop (tests/embedders) wins.
  const [detectedSupported] = useState<boolean>(() => detectWebGLSupport());
  const supported = webglSupported ?? detectedSupported;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapInstance | null>(null);
  const managerRef = useRef<LayerManager | null>(null);

  const appliedBasemapId = useRef<string>(basemap.id);
  const styleLoadedRef = useRef(false);
  const fallbackUsedRef = useRef(false);
  const watchdogRef = useRef<number | null>(null);
  const coordsFrameRef = useRef(0);
  const lastCoordinatesRef = useRef<Coordinates | null>(null);

  const [contextLost, setContextLost] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  // Always-fresh callbacks/layers without re-running the map creation effect.
  const callbacksRef = useRef(props);
  callbacksRef.current = props;
  const layersRef = useRef(layers);
  layersRef.current = layers;

  // -------------------------------------------------------------------------
  // Map creation / destruction (runs once per support flag or manual retry).
  // -------------------------------------------------------------------------
  useEffect(() => {
    if (!supported) return undefined;
    const container = containerRef.current;
    if (!container) return undefined;

    let disposed = false;
    let resizeObserver: ResizeObserver | null = null;
    let resizeFrame = 0;

    const options: MapOptions = {
      container,
      style: basemap.style as StyleSpecification | string,
      center,
      zoom,
      attributionControl: { compact: true },
      ...(minZoom !== undefined ? { minZoom } : {}),
      ...(maxZoom !== undefined ? { maxZoom } : {}),
    };

    const map = new MapLibreMap(options);
    mapRef.current = map;
    const manager = new LayerManager(map, {
      onError: (message, context) =>
        callbacksRef.current.onError?.({ kind: 'layer-error', message, ...context }),
    });
    managerRef.current = manager;
    appliedBasemapId.current = basemap.id;
    styleLoadedRef.current = false;
    fallbackUsedRef.current = false;

    const clearWatchdog = () => {
      if (watchdogRef.current !== null) {
        window.clearTimeout(watchdogRef.current);
        watchdogRef.current = null;
      }
    };

    const armWatchdog = () => {
      clearWatchdog();
      if (!styleTimeoutMs || styleTimeoutMs <= 0) return;
      watchdogRef.current = window.setTimeout(() => {
        if (disposed || styleLoadedRef.current || fallbackUsedRef.current) return;
        fallbackUsedRef.current = true;
        try {
          map.setStyle(OSM_RASTER_STYLE as StyleSpecification);
          appliedBasemapId.current = OSM_BASEMAP_ID;
          callbacksRef.current.onBasemapFallback?.(OSM_BASEMAP_ID);
          callbacksRef.current.onError?.({
            kind: 'style-load-failed',
            message: 'Basemap style did not load in time; switched to the OSM raster fallback.',
            fallbackApplied: true,
          });
        } catch {
          /* map may already be torn down */
        }
      }, styleTimeoutMs);
    };
    armWatchdog();

    const handleStyleLoad = () => {
      if (disposed) return;
      styleLoadedRef.current = true;
      clearWatchdog();
      // setStyle replaces every custom layer/source; drop stale bookkeeping
      // and re-sync the current descriptors onto the fresh style.
      manager.reset();
      manager.sync(layersRef.current ?? []);
    };

    const handleMapError = (event: unknown) => {
      const { message, original } = normalizeMapError(event);
      if (shouldFallbackStyle({ styleReady: styleLoadedRef.current, fallbackUsed: fallbackUsedRef.current })) {
        fallbackUsedRef.current = true;
        try {
          map.setStyle(OSM_RASTER_STYLE as StyleSpecification);
          appliedBasemapId.current = OSM_BASEMAP_ID;
          callbacksRef.current.onBasemapFallback?.(OSM_BASEMAP_ID);
          callbacksRef.current.onError?.({ kind: 'style-load-failed', message, fallbackApplied: true, original });
        } catch (fallbackError) {
          callbacksRef.current.onError?.({
            kind: 'map-error',
            message: `${message}; raster fallback also failed: ${normalizeMapError(fallbackError).message}`,
            original,
          });
        }
      } else {
        callbacksRef.current.onError?.({ kind: 'map-error', message, original });
      }
    };

    const handleContextLost = (event: unknown) => {
      const contextEvent = event as { originalEvent?: { preventDefault?: () => void } } | null;
      contextEvent?.originalEvent?.preventDefault?.();
      if (!disposed) setContextLost(true);
      callbacksRef.current.onError?.({
        kind: 'webgl-context-lost',
        message: 'The map WebGL context was lost.',
        original: event,
      });
    };

    const handleContextRestored = () => {
      if (!disposed) setContextLost(false);
    };

    const handleMouseMove = (event: unknown) => {
      const mouseEvent = event as { lngLat?: { lat: number; lng: number } } | null;
      const lngLat = mouseEvent?.lngLat;
      if (!lngLat || !Number.isFinite(lngLat.lat) || !Number.isFinite(lngLat.lng)) return;
      lastCoordinatesRef.current = { lat: lngLat.lat, lng: lngLat.lng };
      if (coordsFrameRef.current) return;
      coordsFrameRef.current = window.requestAnimationFrame(() => {
        coordsFrameRef.current = 0;
        callbacksRef.current.onCoordinates?.(lastCoordinatesRef.current);
      });
    };

    const handleMouseOut = () => {
      if (coordsFrameRef.current) {
        window.cancelAnimationFrame(coordsFrameRef.current);
        coordsFrameRef.current = 0;
      }
      callbacksRef.current.onCoordinates?.(null);
    };

    map.on('style.load', handleStyleLoad);
    map.on('error', handleMapError);
    map.on('webglcontextlost', handleContextLost);
    map.on('webglcontextrestored', handleContextRestored);
    map.on('mousemove', handleMouseMove);
    map.on('mouseout', handleMouseOut);

    // Container resize → map.resize (MapLibre's own trackResize covers window
    // resize only; the atlas layout animates/reshapes its container).
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        if (resizeFrame) window.cancelAnimationFrame(resizeFrame);
        resizeFrame = window.requestAnimationFrame(() => {
          if (!disposed) {
            try {
              map.resize();
            } catch {
              /* context lost / removed */
            }
          }
        });
      });
      resizeObserver.observe(container);
    }
    const handleWindowResize = () => {
      try {
        map.resize();
      } catch {
        /* noop */
      }
    };
    window.addEventListener('resize', handleWindowResize);

    callbacksRef.current.onMapReady?.(map);

    return () => {
      disposed = true;
      clearWatchdog();
      if (coordsFrameRef.current) window.cancelAnimationFrame(coordsFrameRef.current);
      if (resizeFrame) window.cancelAnimationFrame(resizeFrame);
      window.removeEventListener('resize', handleWindowResize);
      resizeObserver?.disconnect();
      try {
        map.remove();
      } catch {
        /* context may already be lost */
      }
      // MapLibre owns this div's children; clear any canvas/control leftovers
      // so a StrictMode remount or retry starts from an empty container.
      try {
        container.replaceChildren();
      } catch {
        /* noop */
      }
      mapRef.current = null;
      managerRef.current = null;
    };
    // Initial camera + style are read once; later basemap changes go through
    // the dedicated effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supported, reloadNonce]);

  // -------------------------------------------------------------------------
  // Controlled basemap switches (setStyle wipes custom layers; style.load
  // handler re-syncs them).
  // -------------------------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    if (appliedBasemapId.current === basemap.id) return undefined;

    appliedBasemapId.current = basemap.id;
    styleLoadedRef.current = false;
    let cancelled = false;

    const timeout = window.setTimeout(() => {
      if (cancelled || styleLoadedRef.current || fallbackUsedRef.current) return;
      fallbackUsedRef.current = true;
      try {
        map.setStyle(OSM_RASTER_STYLE as StyleSpecification);
        appliedBasemapId.current = OSM_BASEMAP_ID;
        callbacksRef.current.onBasemapFallback?.(OSM_BASEMAP_ID);
      } catch {
        /* noop */
      }
    }, styleTimeoutMs);

    try {
      map.setStyle(basemap.style as StyleSpecification | string);
    } catch (error) {
      window.clearTimeout(timeout);
      try {
        map.setStyle(OSM_RASTER_STYLE as StyleSpecification);
        appliedBasemapId.current = OSM_BASEMAP_ID;
        callbacksRef.current.onBasemapFallback?.(OSM_BASEMAP_ID);
        callbacksRef.current.onError?.({
          kind: 'style-load-failed',
          message: `setStyle failed: ${normalizeMapError(error).message}`,
          fallbackApplied: true,
        });
      } catch {
        /* noop */
      }
    }

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [basemap, styleTimeoutMs]);

  // -------------------------------------------------------------------------
  // Declarative layer updates while the style stays loaded.
  // -------------------------------------------------------------------------
  useEffect(() => {
    if (!styleLoadedRef.current || !managerRef.current) return;
    managerRef.current.sync(layers ?? []);
  }, [layers]);

  const handleRetry = () => {
    setContextLost(false);
    setReloadNonce((nonce) => nonce + 1);
  };

  return (
    <div
      className={className}
      data-testid={testId}
      style={{ position: 'absolute', inset: 0, ...style }}
    >
      {supported ? (
        <div
          ref={containerRef}
          data-testid="atlas2-map-container"
          style={{ position: 'absolute', inset: 0 }}
        />
      ) : (
        <div
          data-testid="atlas2-webgl-unsupported"
          role="alert"
          style={{
            ...overlayBase,
            background:
              'repeating-linear-gradient(45deg, #0f172a, #0f172a 12px, #111c33 12px, #111c33 24px)',
            color: '#e2e8f0',
          }}
        >
          <div style={{ maxWidth: 420 }}>
            <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}>WebGL is unavailable</div>
            <p style={{ fontSize: 13, lineHeight: 1.6, color: '#b6c4d8', margin: 0 }}>
              Atlas 2.0 needs a WebGL-capable browser or device to render MapLibre maps. Enable
              hardware acceleration or try a current version of Chrome, Edge, Firefox or Safari.
              The catalogue and layer controls remain available, but the map surface cannot start.
            </p>
          </div>
        </div>
      )}

      {supported && contextLost && (
        <div
          data-testid="atlas2-context-lost"
          role="alert"
          style={{ ...overlayBase, background: 'rgba(7, 12, 24, 0.82)', zIndex: 20 }}
        >
          <div style={{ maxWidth: 380 }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: '#f8fafc', marginBottom: 6 }}>
              Map graphics context lost
            </div>
            <p style={{ fontSize: 12.5, lineHeight: 1.6, color: '#b6c4d8', margin: '0 0 14px' }}>
              The browser reset the map&apos;s WebGL context (often after GPU memory pressure or a
              driver reset). Reload the map to continue.
            </p>
            <button
              type="button"
              onClick={handleRetry}
              style={{
                appearance: 'none',
                border: '1px solid rgba(56,189,248,0.5)',
                background: 'rgba(14,165,233,0.18)',
                color: '#e0f2fe',
                borderRadius: 8,
                padding: '8px 16px',
                fontSize: 13,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Reload map
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default MapCanvas;
