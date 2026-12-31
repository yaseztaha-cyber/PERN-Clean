/**
 * OpenAQ Source Adapter (v3)
 * Government-aggregated air quality measurements.
 * Real HTTP fetch with optional OPENAQ_API_KEY, simulated fallback otherwise.
 * https://docs.openaq.org/
 */
const logger = require('../../utils/logger');

// Read at call time: a key set after this module is loaded (tests, config
// reload) must take effect, and a missing key must never be cached as "live".
function _apiKey() {
  return process.env.OPENAQ_API_KEY || '';
}

/**
 * Configuration state, names only (never the value). The ingestion engine
 * uses isConfigured() to skip OpenAQ honestly when the key is absent instead
 * of producing synthetic rows.
 */
function configStatus() {
  return _apiKey()
    ? { configured: true, apiKeyEnv: 'OPENAQ_API_KEY' }
    : {
      configured: false,
      apiKeyEnv: 'OPENAQ_API_KEY',
      reason: 'OPENAQ_API_KEY is not set; OpenAQ ingestion is skipped (no synthetic data is persisted)',
    };
}

function _simulate(lat, lng) {
  const urbanFactor = Math.min(1, Math.max(0.1,
    (Math.abs(lat - 30) < 5 && Math.abs(lng - 31) < 3) ? 0.9 : 0.5
  ));
  return {
    simulated: true,
    pm25: 15 + urbanFactor * 40,
    pm10: 25 + urbanFactor * 60,
    no2: 10 + urbanFactor * 30,
    o3: 30 + (1 - urbanFactor) * 40,
    so2: 2 + urbanFactor * 10,
    co: 200 + urbanFactor * 300,
  };
}

function _normalize(raw) {
  return {
    simulated: raw.simulated === true,
    pm25: raw.pm25 ?? null,
    pm10: raw.pm10 ?? null,
    no2: raw.no2 ?? null,
    o3: raw.o3 ?? null,
    so2: raw.so2 ?? null,
    co: raw.co ?? null,
  };
}

const PARAM_MAP = {
  pm25: 'pm25', pm10: 'pm10', no2: 'no2', o3: 'o3', so2: 'so2', co: 'co',
};

// OpenAQ v3 rejects coordinates searches wider than 25 km (HTTP 422
// "radius must be 25000 or less"). The old 50 km default made every
// fetchByLocation fail, so no OpenAQ evidence was ever ingested even with a
// valid key. Clamp in the adapter: callers keep their preferred search radius
// and the API's hard limit is enforced in one place.
const MAX_RADIUS_M = 25000;

function _measurement(value, units) {
  const n = parseFloat(value);
  if (!Number.isFinite(n)) return null;
  // OpenAQ returns per-measurement units (µg/m³, ppb, ppm, …). When present
  // they are declared so the normalizer can convert to canonical units; when
  // absent the unit stays undeclared rather than guessed.
  return { value: n, unit: units || null };
}

// A v3 location lists its sensors as `sensors[]` (id + parameter name/units);
// the measurement value itself comes from `GET /v3/locations/{id}/latest`.
function _sensorMeta(location) {
  const meta = new Map();
  for (const s of location?.sensors || []) {
    const name = s?.parameter?.name || s?.name;
    if (s?.id !== undefined && s?.id !== null && name) {
      meta.set(String(s.id), { name, units: s?.parameter?.units || s?.units || null });
    }
  }
  return meta;
}

async function _fetchLatestForLocation(locationId) {
  const res = await fetch(`https://api.openaq.org/v3/locations/${locationId}/latest`, {
    headers: { 'X-API-Key': _apiKey() },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`OpenAQ latest HTTP ${res.status}`);
  const body = await res.json();
  return body.results || [];
}

// Simulation is only ever returned labeled (`simulated: true`): the ingestion
// engine refuses to persist it. `simulation_reason` carries the provider
// failure so health reporting can say *why* the source is unavailable instead
// of a generic "synthetic fallback".
function _simulated(reason, extra = {}) {
  const out = { ...extra, ..._normalize(_simulate(extra.latitude, extra.longitude)) };
  if (reason) out.simulation_reason = reason;
  return out;
}

async function fetchLatest(params = ['pm25', 'pm10', 'no2', 'o3'], country) {
  if (!_apiKey()) {
    logger.debug('[OpenAQ] No API key, using simulated data');
    // B6: simulate NEUTRAL values (no location given → no urban bias).
    // Previously this fabricated Cairo-biased values regardless of `country`.
    return _normalize(_simulate(NaN, NaN));
  }
  try {
    const wanted = new Set((params || []).map((p) => PARAM_MAP[p]).filter(Boolean));
    const qs = new URLSearchParams({ limit: '5' });
    if (country) qs.set('country', country);
    const res = await fetch(`https://api.openaq.org/v3/locations?${qs}`, {
      headers: { 'X-API-Key': _apiKey() },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`OpenAQ HTTP ${res.status}`);
    const locations = (await res.json()).results || [];
    if (locations.length === 0) throw new Error('OpenAQ no results');
    const out = {};
    for (const loc of locations) {
      if (Object.keys(out).length >= wanted.size) break;
      const meta = _sensorMeta(loc);
      let latest;
      try { latest = await _fetchLatestForLocation(loc.id); } catch { continue; }
      for (const r of latest) {
        const info = meta.get(String(r.sensorsId));
        const key = PARAM_MAP[info?.name];
        if (!key || !wanted.has(key) || out[key] !== undefined) continue;
        const m = _measurement(r.value, info?.units);
        if (m) out[key] = m;
      }
    }
    if (Object.keys(out).length === 0) throw new Error('OpenAQ no matching measurements');
    return out;
  } catch (err) {
    logger.warn('[OpenAQ] fetchLatest failed, falling back to simulation', { error: err.message });
    return _simulated(err.message);
  }
}

async function fetchByLocation(lat, lng, radiusKm = 50) {
  if (!_apiKey()) {
    logger.debug('[OpenAQ] No API key, using simulated data');
    return { latitude: lat, longitude: lng, ..._normalize(_simulate(lat, lng)) };
  }
  try {
    const radius = Math.min(Math.round(Number(radiusKm) * 1000) || MAX_RADIUS_M, MAX_RADIUS_M);
    const qs = new URLSearchParams({ limit: '5', radius: String(radius) });
    const res = await fetch(`https://api.openaq.org/v3/locations?${qs}&coordinates=${lat},${lng}`, {
      headers: { 'X-API-Key': _apiKey() },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`OpenAQ HTTP ${res.status}`);
    const body = await res.json();
    const loc = (body.results || [])[0];
    if (!loc) throw new Error('OpenAQ no locations near coordinates');
    // Station identity and station coordinates come from the provider. Using
    // the requested point as the station location would silently relocate the
    // measurement to wherever the caller asked.
    const out = {
      latitude: loc.coordinates?.latitude ?? lat,
      longitude: loc.coordinates?.longitude ?? lng,
      station_id: loc.id !== null && loc.id !== undefined ? String(loc.id) : null,
      station_name: loc.name || null,
      source_id: loc.id !== null && loc.id !== undefined ? `openaq_${loc.id}` : undefined,
    };
    const meta = _sensorMeta(loc);
    let newest = null;
    let newestMs = null;
    let measured = 0;
    // Per-parameter provenance: sensors at one location do not necessarily
    // report at the same instant, so collapsing every parameter onto the
    // single newest timestamp would misdate the others. The row-level
    // observed_at stays the newest provider time; each parameter also
    // carries its own provider time + originating sensor id (preserved in
    // raw_response by the ingestion engine, never treated as a measurement).
    const parameterObservedAt = {};
    const sensorIds = {};
    try {
      const latest = await _fetchLatestForLocation(loc.id);
      for (const r of latest) {
        const info = meta.get(String(r.sensorsId));
        const key = PARAM_MAP[info?.name];
        if (!key || out[key] !== undefined) continue;
        const m = _measurement(r.value, info?.units);
        if (!m) continue;
        out[key] = m;
        measured++;
        if (r.sensorsId !== undefined && r.sensorsId !== null) sensorIds[key] = String(r.sensorsId);
        const utc = _measurementUtc(r);
        if (utc) {
          const ms = Date.parse(utc);
          if (Number.isFinite(ms)) {
            parameterObservedAt[key] = new Date(ms).toISOString();
            if (newestMs === null || ms > newestMs) {
              newestMs = ms;
              newest = new Date(ms).toISOString();
            }
          }
        }
      }
    } catch (err) {
      logger.debug('[OpenAQ] latest measurements unavailable', { error: err.message });
    }
    if (measured === 0) {
      // Some v3 payloads (and older deployments) expose last values directly
      // on the location: parameters[]/sensors[] with lastValue.
      for (const p of [...(loc.parameters || []), ...(loc.sensors || [])]) {
        const name = p?.parameter?.name || p?.parameter || p?.name;
        const key = PARAM_MAP[name];
        if (!key || out[key] !== undefined) continue;
        const m = _measurement(p.lastValue, p?.units || p?.parameter?.units);
        if (!m) continue;
        out[key] = m;
        measured++;
        const sid = p?.id ?? p?.parameter?.id;
        if (sid !== undefined && sid !== null) sensorIds[key] = String(sid);
        // lastValue payloads may carry their own provider time; keep it when
        // present instead of letting the caller stamp retrieval time.
        const utc = _measurementUtc(p);
        if (utc && Number.isFinite(Date.parse(utc))) parameterObservedAt[key] = new Date(utc).toISOString();
      }
    }
    if (Object.keys(parameterObservedAt).length) out.parameter_observed_at = parameterObservedAt;
    if (Object.keys(sensorIds).length) out.sensor_ids = sensorIds;
    if (measured === 0) throw new Error('OpenAQ no usable measurements at location');
    // The latest endpoint reports hourly observations: keep the provider's
    // time so provenance never claims an old measurement is current.
    if (!newest && Object.keys(parameterObservedAt).length) {
      newest = Object.values(parameterObservedAt).sort().pop();
    }
    if (newest) {
      out.timestamp = newest;
      out.observed_at = newest;
      out.time_precision = 'hour';
    }
    return out;
  } catch (err) {
    logger.warn('[OpenAQ] fetchByLocation failed, falling back to simulation', { error: err.message });
    return _simulated(err.message, { latitude: lat, longitude: lng });
  }
}

// Provider observation instant for a v3 measurement-shaped object. Latest
// results use `datetime.utc`; historical sensor measurements use
// `period.datetimeFrom.utc` (the start of the hourly averaging period).
function _measurementUtc(r) {
  return r?.period?.datetimeFrom?.utc || r?.datetime?.utc || r?.datetimeFrom?.utc || null;
}

function _requireKey() {
  if (!_apiKey()) throw new Error('OPENAQ_API_KEY is not set; historical OpenAQ fetch refused (no synthetic data)');
}

// ---------------------------------------------------------------------------
// Historical access (Stage 2 W2). Unlike fetchLatest/fetchByLocation these
// NEVER fall back to simulation: a backfill that fabricates rows is worse
// than one that throws. Errors carry the HTTP status for classification.
// ---------------------------------------------------------------------------

/**
 * Discover locations near a point (v3 radius hard-clamped to 25 km).
 * Returns provider station identity/coords and each sensor's id, parameter
 * name and declared unit — the raw material for per-sensor backfills.
 */
async function discoverLocations({ lat, lng, radiusM = MAX_RADIUS_M, limit = 10 } = {}) {
  _requireKey();
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error('discoverLocations requires finite lat/lng');
  const radius = Math.min(Math.max(1, Math.round(Number(radiusM)) || MAX_RADIUS_M), MAX_RADIUS_M);
  const lim = Math.min(100, Math.max(1, Math.round(Number(limit)) || 10));
  const qs = new URLSearchParams({ limit: String(lim), radius: String(radius) });
  const res = await fetch(`https://api.openaq.org/v3/locations?${qs}&coordinates=${lat},${lng}`, {
    headers: { 'X-API-Key': _apiKey() },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`OpenAQ discover HTTP ${res.status}`);
  const body = await res.json();
  return (body.results || []).map((loc) => ({
    station_id: loc.id !== null && loc.id !== undefined ? String(loc.id) : null,
    station_name: loc.name || null,
    source_id: loc.id !== null && loc.id !== undefined ? `openaq_${loc.id}` : null,
    latitude: loc.coordinates?.latitude ?? null,
    longitude: loc.coordinates?.longitude ?? null,
    sensors: (loc.sensors || [])
      .filter((s) => s?.id !== undefined && s?.id !== null)
      .map((s) => ({
        sensor_id: String(s.id),
        parameter: s?.parameter?.name || s?.name || null,
        unit: s?.parameter?.units || s?.units || null,
      })),
  }));
}

/**
 * Parse one v3 sensor-measurement result into {parameter, value, unit,
 * observed_at}. Returns null when the provider instant or a finite numeric
 * value is absent — callers count that as rejected, never guess a time.
 */
function parseSensorMeasurement(r) {
  const value = parseFloat(r?.value);
  const utc = _measurementUtc(r);
  const ms = utc ? Date.parse(utc) : NaN;
  if (!Number.isFinite(value) || !Number.isFinite(ms)) return null;
  const parameter = r?.parameter?.name || r?.parameter || null;
  if (!parameter) return null;
  return {
    parameter: String(parameter),
    value,
    unit: r?.parameter?.units || r?.units || null,
    observed_at: new Date(ms).toISOString(),
  };
}

async function fetchSensorMeasurementsPage(sensorId, { from, to, limit = 500, page = 1 } = {}) {
  _requireKey();
  if (sensorId === undefined || sensorId === null || sensorId === '') throw new Error('fetchSensorMeasurementsPage requires a sensorId');
  const fromMs = Date.parse(from);
  const toMs = Date.parse(to);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) {
    throw new Error('fetchSensorMeasurementsPage requires a valid [from,to) window');
  }
  const lim = Math.min(1000, Math.max(1, Math.round(Number(limit)) || 500));
  const pg = Math.max(1, Math.round(Number(page)) || 1);
  const qs = new URLSearchParams({
    datetime_from: new Date(fromMs).toISOString(),
    datetime_to: new Date(toMs).toISOString(),
    limit: String(lim),
    page: String(pg),
  });
  const res = await fetch(`https://api.openaq.org/v3/sensors/${encodeURIComponent(sensorId)}/measurements?${qs}`, {
    headers: { 'X-API-Key': _apiKey() },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`OpenAQ sensor measurements HTTP ${res.status}`);
  const body = await res.json();
  return { results: body.results || [], meta: body.meta || null, page: pg, limit: lim };
}

/**
 * Bounded paginated historical fetch for one sensor. Stops on a short page;
 * if `maxPages` full pages are consumed first the result is flagged
 * `truncated` so callers report incomplete coverage instead of hiding it.
 */
async function fetchSensorMeasurements(sensorId, { from, to, limit = 500, maxPages = 10 } = {}) {
  const lim = Math.min(1000, Math.max(1, Math.round(Number(limit)) || 500));
  const cap = Math.min(50, Math.max(1, Math.round(Number(maxPages)) || 10));
  const measurements = [];
  let rawCount = 0;
  for (let page = 1; page <= cap; page++) {
    const { results } = await fetchSensorMeasurementsPage(sensorId, { from, to, limit: lim, page });
    rawCount += results.length;
    for (const r of results) {
      const m = parseSensorMeasurement(r);
      if (m) measurements.push(m);
    }
    if (results.length < lim) return { measurements, rawCount, pages: page, truncated: false };
    if (page === cap) return { measurements, rawCount, pages: page, truncated: true };
  }
  return { measurements, rawCount, pages: cap, truncated: true };
}

module.exports = {
  id: 'openaq',
  baseTrust: 0.80,
  frequencyMinutes: 30,
  configStatus,
  isConfigured: () => configStatus().configured,
  fetchLatest,
  fetchByLocation,
  discoverLocations,
  fetchSensorMeasurements,
  fetchSensorMeasurementsPage,
  parseSensorMeasurement,
  MAX_RADIUS_M,
};
