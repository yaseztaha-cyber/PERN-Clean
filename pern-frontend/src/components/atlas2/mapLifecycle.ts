/**
 * Atlas 2.0 — framework-free map lifecycle helpers.
 * ---------------------------------------------------------------------------
 * WebGL support detection, MapLibre error normalisation and the style
 * fallback decision live here (no `maplibre-gl` import) so they can be unit
 * tested in jsdom and reused by MapCanvas.
 */

export const DEFAULT_CENTER: [number, number] = [30.05, 31.05]; // Cairo / Nile Delta, matches legacy Atlas
export const DEFAULT_ZOOM = 11;

export interface Coordinates {
  lat: number;
  lng: number;
}

export type MapCanvasErrorKind =
  | 'webgl-context-lost'
  | 'style-load-failed'
  | 'map-error'
  | 'layer-error';

export type MapCanvasError =
  | { kind: 'webgl-context-lost'; message: string; original?: unknown }
  | { kind: 'style-load-failed'; message: string; fallbackApplied: boolean; original?: unknown }
  | { kind: 'map-error'; message: string; original?: unknown }
  | {
      kind: 'layer-error';
      message: string;
      layerId?: string;
      sourceId?: string;
      phase?: string;
      original?: unknown;
    };

/**
 * Testable core of WebGL detection. `getContext` is injected so tests can
 * simulate every outcome without a real canvas/WebGL implementation.
 */
export function detectWebGLSupportFrom(getContext: (type: string) => unknown): boolean {
  try {
    for (const type of ['webgl2', 'webgl', 'experimental-webgl']) {
      const context = getContext(type);
      if (context && typeof (context as WebGLRenderingContext).getParameter === 'function') {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

/** Detect a usable WebGL context in the current browser/jsdom environment. */
export function detectWebGLSupport(): boolean {
  try {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return false;
    const canvas = document.createElement('canvas');
    return detectWebGLSupportFrom((type) =>
      (canvas as HTMLCanvasElement).getContext(type as 'webgl2') as unknown,
    );
  } catch {
    return false;
  }
}

/** Extract a human-readable message from MapLibre's `{ error: { message } }` events. */
export function normalizeMapError(event: unknown): { message: string; original: unknown } {
  if (event instanceof Error) return { message: event.message, original: event };
  if (event && typeof event === 'object') {
    const record = event as { error?: unknown; message?: unknown };
    if (record.error instanceof Error) return { message: record.error.message, original: event };
    if (record.error && typeof (record.error as { message?: unknown }).message === 'string') {
      return { message: (record.error as { message: string }).message, original: event };
    }
    if (typeof record.message === 'string' && record.message.trim()) {
      return { message: record.message, original: event };
    }
  }
  return { message: 'Unknown map error', original: event };
}

/**
 * Before the first style has loaded, any map error is a basemap/style/network
 * failure (no overlay layers exist yet), so the canvas may swap to the
 * built-in OSM raster style exactly once. After the style is ready, errors are
 * layer/source errors and must not replace the basemap.
 */
export function shouldFallbackStyle(input: { styleReady: boolean; fallbackUsed: boolean }): boolean {
  return !input.styleReady && !input.fallbackUsed;
}

/** Format a coordinate pair for the HUD readout. */
export function formatCoordinates(coords: Coordinates | null | undefined): string {
  if (!coords || !Number.isFinite(coords.lat) || !Number.isFinite(coords.lng)) {
    return 'lat — · lng —';
  }
  return `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`;
}
