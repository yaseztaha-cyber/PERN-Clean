/**
 * Atlas 2.0 W7 — pure formatting / parsing helpers for workspace components.
 *
 * No React, no fetch, no map engine. Coordinate order across the workspace is
 * deliberately `lat, lng` for human input/readout (matching the existing
 * EnvironmentalAtlas inspector and Explorer.parseAoiParams), while GeoJSON
 * and most APIs use `lng, lat`. Conversion happens at the API/map boundary in
 * the future page, not inside these presentational components.
 */

export interface LatLng {
  lat: number;
  lng: number;
}

export type CoordParseResult =
  | { ok: true; value: LatLng; warning?: string }
  | { ok: false; error: string };

const LAT_RANGE = 'Latitude must be between -90 and 90.';
const LNG_RANGE = 'Longitude must be between -180 and 180.';

/**
 * Parse the coordinate-search box. Accepts the same human forms users paste:
 *   "30.0444, 31.2357" | "30.0444 31.2357" | "30.0444;31.2357"
 *   "30.0444 N, 31.2357 E" | "N30.0444 E31.2357"
 *
 * Unlike Explorer.parseAoiParams (which intentionally rejects 0,0 for AOI
 * deep links because Null Island is an ambiguous sentinel), an explicit
 * coordinate search honours a typed 0,0 but returns a warning the UI can show.
 */
export function parseCoordinateInput(raw: string): CoordParseResult {
  const text = String(raw ?? '').trim();
  if (!text) return { ok: false, error: 'Enter coordinates, e.g. 30.0444, 31.2357.' };

  // Normalise hemisphere letters into signed decimals.
  const hemiPrefix = /^([NS])\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*([EW])\s*(-?\d+(?:\.\d+)?)$/i.exec(text);
  if (hemiPrefix) {
    const lat = Number(hemiPrefix[2]) * (hemiPrefix[1].toUpperCase() === 'S' ? -1 : 1);
    const lng = Number(hemiPrefix[4]) * (hemiPrefix[3].toUpperCase() === 'W' ? -1 : 1);
    return validate(lat, lng);
  }

  const hemiSuffix = /^(-?\d+(?:\.\d+)?)\s*°?\s*([NS])\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*°?\s*([EW])$/i.exec(text);
  if (hemiSuffix) {
    const lat = Number(hemiSuffix[1]) * (hemiSuffix[2].toUpperCase() === 'S' ? -1 : 1);
    const lng = Number(hemiSuffix[3]) * (hemiSuffix[4].toUpperCase() === 'W' ? -1 : 1);
    return validate(lat, lng);
  }

  const parts = text.split(/[,;\s]+/).filter(Boolean);
  if (parts.length !== 2) {
    return { ok: false, error: 'Expected two numbers: latitude and longitude.' };
  }
  const lat = Number(parts[0]);
  const lng = Number(parts[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { ok: false, error: 'Coordinates must be valid numbers.' };
  }
  return validate(lat, lng);
}

function validate(lat: number, lng: number): CoordParseResult {
  if (lat < -90 || lat > 90) return { ok: false, error: LAT_RANGE };
  if (lng < -180 || lng > 180) return { ok: false, error: LNG_RANGE };
  const warning = lat === 0 && lng === 0
    ? '0,0 is Null Island — an explicit search, but rarely a field location.'
    : undefined;
  return { ok: true, value: { lat, lng }, warning };
}

/** Decimal-degree readout with a fixed precision (default 5 ≈ 1 m). */
export function formatCoordinate(lat: number | null | undefined, lng: number | null | undefined, digits = 5): string {
  if (lat === null || lat === undefined || lng === null || lng === undefined || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return '—';
  }
  return `${lat.toFixed(digits)}, ${lng.toFixed(digits)}`;
}

/** Localised calendar date; returns the fallback for missing/invalid input. */
export function formatDate(iso: string | null | undefined, fallback = 'Not reported'): string {
  if (!iso) return fallback;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? fallback : d.toLocaleDateString();
}

/** Localised date + time; the raw ISO is always kept on <time dateTime>. */
export function formatDateTime(iso: string | null | undefined, fallback = 'Not reported'): string {
  if (!iso) return fallback;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return fallback;
  return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function formatNumber(value: number | string | null | undefined, digits = 2, fallback = 'n/a'): string {
  if (value === null || value === undefined || value === '') return fallback;
  const n = typeof value === 'string' ? Number(value) : value;
  return Number.isFinite(n) ? n.toFixed(digits) : String(value);
}

/** Area in hectares with thousands separators; null-safe. */
export function formatHectares(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'n/a';
  return `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })} ha`;
}

export function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 1;
  return Math.min(1, Math.max(0, v));
}

/**
 * Compute a shared time domain from extents + periods. Returns null when no
 * valid dated item exists — callers then render the honest empty state
 * instead of an arbitrary "today minus 30 days" axis.
 */
export function computeTimeDomain(
  extents: { start: string; end: string }[],
  periods: { start: string; end?: string | null }[],
): { t0: number; t1: number } | null {
  const times: number[] = [];
  for (const e of extents) {
    const s = Date.parse(e.start);
    const en = Date.parse(e.end);
    if (Number.isFinite(s)) times.push(s);
    if (Number.isFinite(en)) times.push(en);
  }
  for (const p of periods) {
    const s = Date.parse(p.start);
    const en = p.end ? Date.parse(p.end) : NaN;
    if (Number.isFinite(s)) times.push(s);
    if (Number.isFinite(en)) times.push(en);
  }
  if (times.length === 0) return null;
  return { t0: Math.min(...times), t1: Math.max(...times) };
}

/** Percentage position on a domain; collapses to centre for an instant domain. */
export function timePercent(t: number, t0: number, t1: number): number {
  if (t1 === t0) return 50;
  return ((t - t0) / (t1 - t0)) * 100;
}
