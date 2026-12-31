// Shared environmental-evidence queries over persisted external_readings.
//
// One implementation serves the /api/environmental routes and the legacy
// /api/v3/ingestion/readings endpoint (which must not report an empty
// in-memory dataset while persisted evidence exists).
//
// Semantics preserved: provider sentinel "missing" values are filtered from
// parameters; coordinates are only those persisted (validated at ingest);
// observation time (observed_at), retrieval time (retrieved_at) and the
// record timestamp are distinct and never substituted for one another.

const { pool } = require('../models/connection');
// One sentinel/coordinate policy shared with the ingestion normalizer so
// evidence and persistence cannot drift apart.
const { MISSING_SENTINELS, isMissingValue, validateCoordinates } = require('./data-normalizer');

const GEO_SCOPES = new Set(['point', 'station', 'area', 'raster', 'regional', 'global', 'unknown']);

const COLUMNS = `id, source_type, source_id, timestamp, parameters, raw_response, data_quality, provenance,
  latitude, longitude, geo_scope, station_id, station_name, observed_at, retrieved_at, time_precision, is_simulated`;

// Legacy FIRMS rows carry a coerced date as a pseudo-measurement
// (acq_date: 2026 from the pre-fix normalizer). Temporal fields are not
// parameters and must not be served as measurements.
const TEMPORAL_PARAM_KEYS = new Set(['acq_date', 'acq_time', 'timestamp', 'observed_at', 'date', 'time']);

function cleanParameters(params) {
  if (!params || typeof params !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(params)) {
    if (TEMPORAL_PARAM_KEYS.has(k)) continue;
    // Bare-number legacy entries: keep (wrapped) instead of silently
    // dropping the measurement; sentinel numbers are still filtered.
    if (typeof v === 'number') {
      if (isMissingValue(v)) continue;
      out[k] = { value: v, unit: '' };
      continue;
    }
    if (!v || typeof v !== 'object') continue;
    // Missing fills (including null and quoted "-999") are not measurements.
    if (isMissingValue(v.value)) continue;
    out[k] = v;
  }
  return out;
}

// Same coordinate policy as ingest (ranges, Null Island, blank strings):
// one implementation, two entry points.
function deriveCoordStatus(latitude, longitude) {
  return validateCoordinates(latitude, longitude).status;
}

// Recursively replace provider "missing" fills in a raw payload with null so
// a sentinel can never be mistaken for a measurement by an API consumer.
function scrubSentinels(value) {
  if (Array.isArray(value)) return value.map(scrubSentinels);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = scrubSentinels(v);
    return out;
  }
  if (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) {
    return isMissingValue(value) ? null : value;
  }
  return value;
}

// bbox = "minLng,minLat,maxLng,maxLat". Returns null when absent; throws a
// 400-status error on malformed/out-of-range/inverted input.
function parseBbox(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const parts = String(raw).split(',').map((s) => s.trim());
  const bad = () => { const e = new Error('bbox must be minLng,minLat,maxLng,maxLat within valid ranges'); e.status = 400; throw e; };
  if (parts.length !== 4 || parts.some((p) => p === '')) bad();
  const [minLng, minLat, maxLng, maxLat] = parts.map(Number);
  if (![minLng, minLat, maxLng, maxLat].every(Number.isFinite)) bad();
  if (minLat < -90 || maxLat > 90 || minLng < -180 || maxLng > 180) bad();
  if (minLng > maxLng || minLat > maxLat) bad();
  return { minLng, minLat, maxLng, maxLat };
}

function assertRange(fromIso, toIso, fromName, toName) {
  if (fromIso && toIso && fromIso > toIso) {
    const e = new Error(`${fromName} must be <= ${toName}`); e.status = 400; throw e;
  }
}

function cleanRow(r) {
  return {
    ...r,
    parameters: cleanParameters(r.parameters),
    raw_response: scrubSentinels(r.raw_response),
    // pg returns NUMERIC as a string; the evidence contract is numeric.
    data_quality: r.data_quality === null || r.data_quality === undefined ? r.data_quality : Number(r.data_quality),
  };
}

function clampLimit(rawLimit, def = 30, max = 200) {
  const n = parseInt(rawLimit, 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : def;
}

// Offset pagination is additive: existing callers that pass no offset keep the
// exact same SQL (LIMIT $n as the final parameter).
function clampOffset(rawOffset) {
  const n = parseInt(rawOffset, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function parseTime(raw, name) {
  if (raw === undefined || raw === null || raw === '') return null;
  const d = new Date(raw);
  if (isNaN(d.getTime())) {
    const err = new Error(`${name} must be an ISO date/time`);
    err.status = 400;
    throw err;
  }
  return d.toISOString();
}

async function listSources() {
  const { rows } = await pool.query(`
    SELECT source_type,
           COUNT(*)::int AS readings,
           MIN(timestamp) AS first_at,
           MAX(timestamp) AS last_at,
           MAX(observed_at) AS last_observed_at,
           COUNT(*) FILTER (WHERE geo_scope = 'point')::int AS point_readings,
           COUNT(*) FILTER (WHERE geo_scope = 'station')::int AS station_readings,
           COUNT(*) FILTER (WHERE geo_scope = 'regional')::int AS regional_readings,
           COUNT(*) FILTER (WHERE geo_scope = 'unknown')::int AS unknown_scope,
           COUNT(*) FILTER (WHERE geo_scope = 'area')::int AS area_readings,
           COUNT(*) FILTER (WHERE geo_scope = 'raster')::int AS raster_readings,
           COUNT(*) FILTER (WHERE geo_scope = 'global')::int AS global_readings,
           COUNT(*) FILTER (WHERE latitude IS NOT NULL AND longitude IS NOT NULL)::int AS with_coordinates,
           COUNT(*) FILTER (WHERE station_id IS NOT NULL OR station_name IS NOT NULL)::int AS with_station_identity,
           COUNT(*) FILTER (WHERE is_simulated)::int AS simulated
    FROM external_readings
    GROUP BY source_type
    ORDER BY source_type`);
  const reg = await pool.query('SELECT id, name, type, country, active, last_fetch FROM global_data_sources ORDER BY id');
  return { sources: rows, registry: reg.rows };
}

async function listReadings({ source, limit, offset, scope, since, until, station, bbox } = {}) {
  const where = [];
  const params = [];
  if (source) { params.push(source); where.push(`source_type = $${params.length}`); }
  if (scope) {
    const normalizedScope = String(scope).trim().toLowerCase();
    if (!GEO_SCOPES.has(normalizedScope)) { const e = new Error('invalid scope'); e.status = 400; throw e; }
    params.push(normalizedScope); where.push(`geo_scope = $${params.length}`);
  }
  if (station) {
    params.push(station);
    where.push(`(station_id = $${params.length} OR station_name = $${params.length})`);
  }
  const sinceIso = parseTime(since, 'since');
  if (sinceIso) { params.push(sinceIso); where.push(`timestamp >= $${params.length}`); }
  const untilIso = parseTime(until, 'until');
  if (untilIso) { params.push(untilIso); where.push(`timestamp <= $${params.length}`); }
  assertRange(sinceIso, untilIso, 'since', 'until');
  const box = parseBbox(bbox);
  if (box) {
    params.push(box.minLat, box.maxLat, box.minLng, box.maxLng);
    where.push(`latitude BETWEEN $${params.length - 3} AND $${params.length - 2}`,
      `longitude BETWEEN $${params.length - 1} AND $${params.length}`);
  }
  params.push(clampLimit(limit));
  let sql = `SELECT ${COLUMNS} FROM external_readings
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY timestamp DESC, id DESC LIMIT $${params.length}`;
  const offsetN = clampOffset(offset);
  if (offsetN > 0) {
    params.push(offsetN);
    sql += ` OFFSET $${params.length}`;
  }
  const { rows } = await pool.query(sql, params);
  return rows.map(cleanRow);
}

async function latestPerSource() {
  const { rows } = await pool.query(`
    SELECT DISTINCT ON (source_type) ${COLUMNS}
    FROM external_readings
    ORDER BY source_type, timestamp DESC`);
  return rows.map(cleanRow);
}

// Genuine mapped events only: a point scope with real coordinates from a
// non-simulated source. Regional products and ambiguous records never appear.
// bbox (optional) narrows to an area with the same coordinate guards.
async function listEvents({ source = 'nasa_firms', from, to, bbox, limit } = {}) {
  const params = [source];
  // Range + Null-Island guards defend against legacy rows persisted before
  // ingest-time validation existed.
  const where = [`source_type = $1`, 'geo_scope = \'point\'', 'latitude IS NOT NULL', 'longitude IS NOT NULL',
    'latitude BETWEEN -90 AND 90', 'longitude BETWEEN -180 AND 180',
    'NOT (latitude = 0 AND longitude = 0)', 'is_simulated = FALSE'];
  const fromIso = parseTime(from, 'from');
  if (fromIso) { params.push(fromIso); where.push(`COALESCE(observed_at, timestamp) >= $${params.length}`); }
  const toIso = parseTime(to, 'to');
  if (toIso) { params.push(toIso); where.push(`COALESCE(observed_at, timestamp) <= $${params.length}`); }
  assertRange(fromIso, toIso, 'from', 'to');
  const box = parseBbox(bbox);
  if (box) {
    params.push(box.minLat, box.maxLat, box.minLng, box.maxLng);
    where.push(`latitude BETWEEN $${params.length - 3} AND $${params.length - 2}`,
      `longitude BETWEEN $${params.length - 1} AND $${params.length}`);
  }
  params.push(clampLimit(limit, 100, 500));
  const { rows } = await pool.query(
    `SELECT ${COLUMNS} FROM external_readings WHERE ${where.join(' AND ')}
     ORDER BY COALESCE(observed_at, timestamp) DESC LIMIT $${params.length}`,
    params
  );
  return rows.map(cleanRow);
}

// Legacy /api/v3/ingestion/readings response shape (normalized reading).
// Field parity with the in-memory normalized shape served by the same
// endpoint when its buffer is non-empty: coord_status is derived from the
// persisted coordinates (it is not a stored column), and id/station/
// retrieved_at/time_precision are no longer dropped.
async function legacyReadings(sourceType, limit) {
  const rows = await listReadings({ source: sourceType || undefined, limit });
  return rows.map((r) => ({
    id: r.id,
    source_type: r.source_type,
    source_id: r.source_id,
    latitude: r.latitude,
    longitude: r.longitude,
    coord_status: deriveCoordStatus(r.latitude, r.longitude),
    timestamp: r.timestamp,
    parameters: r.parameters,
    raw_response: r.raw_response,
    source_quality: r.data_quality,
    provenance: r.provenance,
    geo_scope: r.geo_scope,
    station_id: r.station_id,
    station_name: r.station_name,
    observed_at: r.observed_at,
    retrieved_at: r.retrieved_at,
    time_precision: r.time_precision,
    is_simulated: r.is_simulated,
  })).reverse();
}

module.exports = {
  MISSING_SENTINELS,
  GEO_SCOPES,
  cleanParameters,
  scrubSentinels,
  clampLimit,
  clampOffset,
  parseBbox,
  deriveCoordStatus,
  listSources,
  listReadings,
  latestPerSource,
  listEvents,
  legacyReadings,
};
