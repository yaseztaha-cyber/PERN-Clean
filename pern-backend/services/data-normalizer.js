/**
 * PERN v3 — Unified Normalization Layer
 * Converts any external source payload into the standard schema consumed
 * by the Data Lake pipeline (external_readings table / ingestion engine).
 *
 * Standard schema:
 * {
 *   source_type: 'waqi' | 'openaq' | 'sensor_community' | 'nasa_firms' | 'sentinel_5p',
 *   source_id: string,
 *   latitude: number, longitude: number,
 *   timestamp: ISO string,
 *   parameters: { pm25: { value, unit, quality? }, ... },
 *   raw_response: object,
 *   source_quality: number (0-1),
 * }
 */
const { toCanonical, ASSUMED_SOURCE_UNITS } = require('../lib/units');

/**
 * Historical label-only unit map. Superseded by lib/units.js; kept exported
 * as ASSUMED_SOURCE_UNITS under its old name for backward compatibility.
 */
const UNITS = ASSUMED_SOURCE_UNITS;

const SKIP_KEYS = new Set([
  'latitude', 'longitude', 'timestamp', 'source_id', 'source_type',
  'simulated', 'name', 'provenance', 'raw_response',
  // Temporal/metadata fields are evidence fields, never measurements. A
  // provider date that reaches normalize() as a bare number previously
  // became a fake parameter (legacy FIRMS rows carry acq_date: 2026).
  'acq_date', 'acq_time', 'observed_at', 'retrieved_at',
  'station_id', 'station_name', 'location', 'sensor_id',
  // Forecast lead time is temporal metadata: the row timestamp already says
  // when the prediction is for. Keeping it as a "measurement" let an all-null
  // forecast row pass the no-usable-measurements guard on a lead number alone.
  'nwp_lead_hours',
]);

// Provider "missing" sentinels (NASA POWER fill values -999/-9999). They are
// not measurements: dropping them here stops all-missing days from being
// persisted as evidence (219/221 legacy POWER rows are entirely -999).
const MISSING_SENTINELS = new Set([-999, -9999]);

/**
 * True when a provider value is a documented "missing" fill (-999 / -9999)
 * instead of a measurement. Numeric strings are accepted because providers
 * are inconsistent about quoting fill values ("-999" vs -999).
 */
function isMissingValue(value) {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string' && value.trim() === '') return true;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && MISSING_SENTINELS.has(n);
}

function numeric(value) {
  if (value === null || value === undefined || value === '') return null;
  // Never coerce date-like strings ("2026-12-05") to numbers: parseFloat
  // would turn them into a year (2026) and silently destroy the date.
  // Dates belong in the temporal fields, not in numeric parameters.
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value.trim())) return null;
  const n = parseFloat(value);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

// ---------------------------------------------------------------- geography
// Spatial evidence types are not interchangeable: a station reading, a
// gridded model cell, a satellite detection and a regional product must never
// collapse into one "point on the map".
const GEO_SCOPES = ['point', 'station', 'area', 'raster', 'regional', 'global', 'unknown'];

function _coordNumber(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') {
    if (v.trim() === '') return null; // whitespace-only is missing, not Number(' ')===0
    return Number(v.trim());
  }
  // Booleans/arrays/objects are not coordinates (Number(true)===1, Number([])===0).
  if (typeof v !== 'number') return NaN;
  return v;
}

function validateCoordinates(latitude, longitude) {
  const lat = _coordNumber(latitude);
  const lng = _coordNumber(longitude);
  if (lat === null || lng === null) return { status: 'missing', latitude: null, longitude: null };
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { status: 'invalid', latitude: null, longitude: null, reason: 'non-numeric' };
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return { status: 'invalid', latitude: null, longitude: null, reason: 'out-of-range' };
  if (lat === 0 && lng === 0) return { status: 'invalid', latitude: null, longitude: null, reason: 'null-island-placeholder' };
  return { status: 'valid', latitude: lat, longitude: lng };
}

function _parseIsoOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Classify what the coordinates actually represent for a source.
 * Only provider-supplied station identity justifies 'station'; gridded,
 * model and satellite products are 'regional' (they are not point
 * measurements at the stored coordinate). Simulated values are regional:
 * they use the deployment centroid, not a real location.
 */
function classifyScope(sourceType, coordStatus, { isSimulated = false, stationId = null, stationName = null } = {}) {
  if (coordStatus !== 'valid') return 'unknown';
  if (isSimulated) return 'regional';
  switch (sourceType) {
    case 'sensor_community': return 'station'; // per-sensor location from the provider
    case 'waqi':
    case 'openaq': return (stationId || stationName) ? 'station' : 'regional'; // station networks; region point without identity
    case 'nasa_firms': return 'point'; // detection location (event footprint point)
    case 'sentinel_5p':
    case 'cams':
    case 'power':
    case 'open-meteo':
    case 'open_meteo': return 'regional'; // gridded/model/forecast products
    case 'soilgrids':
    case 'wapor': return 'raster'; // gridded raster products, not point samples
    // Unlisted sources must not be silently promoted to point detections.
    default: return 'unknown';
  }
}

/**
 * Normalize a parameters object against the canonical unit contract.
 * Accepts bare numbers or `{ value, unit?, quality? }` objects (adapters use
 * the object form to declare provider units). Values are converted to
 * canonical units when a validated conversion exists; otherwise the declared
 * unit travels with the value untouched.
 */
function normalize(params) {
  const out = {};
  for (const [key, raw] of Object.entries(params || {})) {
    if (SKIP_KEYS.has(key)) continue;
    let value = raw;
    let declaredUnit = null;
    let quality;
    if (raw !== null && typeof raw === 'object') {
      value = raw.value;
      declaredUnit = raw.unit ?? null;
      quality = raw.quality;
    }
    const n = numeric(value);
    if (n === null || isMissingValue(n)) continue;
    const c = toCanonical(key, n, declaredUnit);
    const entry = { value: Math.round(c.value * 100) / 100, unit: c.unit };
    if (c.unit_source === 'assumed') entry.unit_source = 'assumed';
    if (c.source_unit && c.source_unit !== c.unit) entry.source_unit = c.source_unit;
    if (quality !== undefined && quality !== null) entry.quality = quality;
    out[key] = entry;
  }
  return out;
}

function normalizeReading(input) {
  const {
    source_type, source_id, latitude, longitude, timestamp,
    parameters = {}, raw_response = {}, source_quality = 0.5,
    observed_at = null, time_precision = 'unknown',
    station_id = null, station_name = null, is_simulated = false,
  } = input;
  const coords = validateCoordinates(latitude, longitude);
  const scopeHint = input.geo_scope_hint;
  // A hint may refine a located record, never invent scope for unlocated or
  // invalid coordinates (previously hint 'point' + null coords persisted).
  const geoScope = scopeHint && GEO_SCOPES.includes(scopeHint) && coords.status === 'valid'
    ? scopeHint
    : classifyScope(source_type, coords.status, { isSimulated: is_simulated, stationId: station_id, stationName: station_name });
  const PROVENANCE_VALUES = ['measured', 'external_observation', 'simulated', 'derived', 'forecast', 'unknown'];
  const declaredProvenance = PROVENANCE_VALUES.includes(input.provenance) ? input.provenance : null;
  return {
    source_type: source_type || 'unknown',
    source_id: source_id || `${source_type || 'unknown'}_${Date.now()}`,
    latitude: coords.latitude,
    longitude: coords.longitude,
    coord_status: coords.status,
    geo_scope: geoScope,
    station_id,
    station_name,
    observed_at: _parseIsoOrNull(observed_at),
    time_precision,
    is_simulated: !!is_simulated,
    timestamp: _parseIsoOrNull(timestamp) || new Date().toISOString(),
    parameters: normalize(parameters),
    raw_response: raw_response || {},
    source_quality: Number.isFinite(source_quality) ? Math.max(0, Math.min(1, source_quality)) : 0.5,
    provenance: declaredProvenance || (is_simulated ? 'simulated' : 'external_observation'),
  };
}

/**
 * Persist-ready payload for the external_readings table.
 */
function toDBRow(reading, virtualSensorId) {
  return {
    sourceType: reading.source_type,
    sourceId: reading.source_id,
    virtualSensorId: virtualSensorId ?? null,
    timestamp: reading.timestamp,
    parameters: reading.parameters,
    rawResponse: reading.raw_response,
    dataQuality: reading.source_quality,
    provenance: reading.provenance || 'external_observation',
    latitude: reading.latitude ?? null,
    longitude: reading.longitude ?? null,
    geoScope: reading.geo_scope || 'unknown',
    stationId: reading.station_id ?? null,
    stationName: reading.station_name ?? null,
    observedAt: reading.observed_at ?? null,
    timePrecision: reading.time_precision || 'unknown',
    isSimulated: !!reading.is_simulated,
  };
}

module.exports = { normalize, normalizeReading, toDBRow, validateCoordinates, classifyScope, GEO_SCOPES, UNITS, MISSING_SENTINELS, isMissingValue };
