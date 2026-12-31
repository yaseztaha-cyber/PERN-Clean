/**
 * Atlas 2.0 W8 — deterministic synthetic point fixtures for performance
 * benchmarking.
 *
 * ⚠️  SYNTHETIC FIXTURE — NOT REAL OBSERVATIONS.
 * These points are generated from a fixed-seed PRNG inside a Cairo / Nile
 * Delta bounding box so that render throughput (10k / 100k points), memory
 * and frame-rate can be compared across runs and across the Leaflet →
 * MapLibre migration. They MUST NOT be rendered or labelled as measured
 * environmental data, MUST NOT be sent to the backend, and MUST NOT be used
 * to validate scientific / data-correctness behaviour.
 *
 * The module is framework-agnostic and uses only erasable TypeScript syntax
 * (interfaces + type annotations), so it can be imported by:
 *   - the Playwright spec (Playwright transform),
 *   - the future Atlas 2 benchmark harness page (Vite),
 *   - Node's native type stripping (Node >= 22.6 / 23.6+).
 *
 * It is intentionally located OUTSIDE src/ so Vitest
 * (`include: src/**\/*.test.*`) and the app `tsc` project (`include: ["src"]`)
 * never collect it.
 */

export const FIXTURE_LABEL = 'SYNTHETIC_FIXTURE' as const;

/** Default Cairo / Nile-Delta-ish bounding box (WGS84 degrees). */
export const DEFAULT_BBOX = {
  minLat: 30.0,
  maxLat: 31.15,
  minLng: 30.55,
  maxLng: 31.75,
} as const;

export const POINT_COUNTS = {
  '10k': 10_000,
  '100k': 100_000,
} as const;

export type PointCountPreset = keyof typeof POINT_COUNTS;

export interface SyntheticPoint {
  /** Stable deterministic id, e.g. "fx-000042". */
  id: string;
  lat: number;
  lng: number;
  /** Deterministic pseudo-measurement in a nominal 0..100 range. NOT data. */
  value: number;
  /** One of a fixed set of synthetic categories. */
  category: string;
}

export interface PointFixtureMeta {
  /** Always SYNTHETIC_FIXTURE — guards against accidental use as real data. */
  label: typeof FIXTURE_LABEL;
  count: number;
  seed: number;
  bbox: typeof DEFAULT_BBOX;
  generator: 'mulberry32-uniform-v1';
  /**
   * Schema of the point payload. The fixture deliberately carries no
   * generation timestamp so two runs with the same seed are byte-identical.
   */
  schema: 'atlas2-bench-points/1';
}

export interface PointFixture {
  meta: PointFixtureMeta;
  points: SyntheticPoint[];
}

export interface GenerateOptions {
  seed?: number;
  bbox?: { minLat: number; maxLat: number; minLng: number; maxLng: number };
  /** Id prefix, useful when multiple batches coexist. */
  idPrefix?: string;
}

const CATEGORIES = ['air', 'water', 'soil', 'vegetation', 'hazards'] as const;

/**
 * Small, fast, deterministic 32-bit PRNG (mulberry32). Same seed → same
 * sequence on every machine and Node/browser version.
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

/**
 * Generate `count` synthetic points. Pure and deterministic for a fixed
 * (count, seed, bbox). The default seed is shared by the benchmark so the
 * 10k and 100k runs draw from the same sequence prefix.
 */
export function generatePoints(count: number, options: GenerateOptions = {}): SyntheticPoint[] {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError(`generatePoints: count must be a non-negative integer, got ${String(count)}`);
  }
  const seed = options.seed ?? 1337;
  const bbox = options.bbox ?? DEFAULT_BBOX;
  const prefix = options.idPrefix ?? 'fx';
  const rand = mulberry32(seed);
  const latSpan = bbox.maxLat - bbox.minLat;
  const lngSpan = bbox.maxLng - bbox.minLng;
  const points: SyntheticPoint[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const lat = round6(bbox.minLat + rand() * latSpan);
    const lng = round6(bbox.minLng + rand() * lngSpan);
    const value = round6(rand() * 100);
    const category = CATEGORIES[Math.floor(rand() * CATEGORIES.length)];
    points[i] = {
      id: `${prefix}-${String(i).padStart(6, '0')}`,
      lat,
      lng,
      value,
      category,
    };
  }
  return points;
}

/** Generate a labelled fixture object (preferred over a bare array). */
export function generatePointFixture(count: number, options: GenerateOptions = {}): PointFixture {
  return {
    meta: {
      label: FIXTURE_LABEL,
      count,
      seed: options.seed ?? 1337,
      bbox: options.bbox ?? DEFAULT_BBOX,
      generator: 'mulberry32-uniform-v1',
      schema: 'atlas2-bench-points/1',
    },
    points: generatePoints(count, options),
  };
}

/** Minimal GeoJSON FeatureCollection shape (avoids a @types/geojson dep). */
export interface GeoJsonFeatureCollection {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    geometry: { type: 'Point'; coordinates: [number, number] };
    properties: { id: string; value: number; category: string; fixture: typeof FIXTURE_LABEL };
  }>;
}

/**
 * Convert points to a GeoJSON FeatureCollection in lng/lat order (RFC 7946).
 * Every feature is tagged `fixture: SYNTHETIC_FIXTURE` so a harness can never
 * confuse it with real observations.
 */
export function toGeoJSON(points: readonly SyntheticPoint[]): GeoJsonFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: points.map((p) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
      properties: { id: p.id, value: p.value, category: p.category, fixture: FIXTURE_LABEL },
    })),
  };
}

/** Resolve a CLI/spec count argument ("10k" | "10000" | 10000) to an integer. */
export function resolveCount(value: string | number): number {
  if (typeof value === 'number') return value;
  const v = String(value).trim().toLowerCase();
  if (v in POINT_COUNTS) return POINT_COUNTS[v as PointCountPreset];
  if (v.endsWith('k')) {
    const n = Number(v.slice(0, -1));
    if (Number.isFinite(n)) return Math.round(n * 1000);
  }
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) throw new RangeError(`Unrecognised point count: ${String(value)}`);
  return Math.round(n);
}
