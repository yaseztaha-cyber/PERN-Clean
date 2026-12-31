/**
 * WAQI Source Adapter (v3)
 * World Air Quality Index — government station network.
 * Real HTTP fetch when WAQI_API_KEY is set, deterministic simulation otherwise.
 * https://aqicn.org/api/
 */
const logger = require('../../utils/logger');

// Read at call time so env changes (tests, config reload) take effect and a
// missing key is never cached as configured.
function _apiKey() {
  return String(process.env.WAQI_API_KEY || '').trim();
}

// WAQI uses "-" (and occasionally other non-numeric sentinels) for unavailable
// values. Only finite numbers may pass through — never a sentinel string.
function _finiteNumber(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function configStatus() {
  return _apiKey()
    ? { configured: true, apiKeyEnv: 'WAQI_API_KEY' }
    : {
      configured: false,
      apiKeyEnv: 'WAQI_API_KEY',
      reason: 'WAQI_API_KEY is not set; live WAQI requests cannot be made',
    };
}

function _simulate(lat, lng) {
  const urbanFactor = Math.min(1, Math.max(0.1,
    (Math.abs(lat - 30) < 5 && (Math.abs(lng - 31) < 3)) ? 0.9 : 0.5
  ));
  return {
    simulated: true,
    pm25: 15 + urbanFactor * 40,
    pm10: 25 + urbanFactor * 60,
    o3: 30 + (1 - urbanFactor) * 40,
    no2: 10 + urbanFactor * 30,
    so2: 2 + urbanFactor * 10,
    co: 200 + urbanFactor * 300,
    aqi: Math.round(20 + urbanFactor * 80),
    temperature: 22 + (1 - urbanFactor) * 8,
    humidity: 40 + urbanFactor * 30,
    pressure: 1000 + Math.round(Math.random() * 20),
    wind: Math.round(Math.random() * 20),
  };
}

function _normalize(raw) {
  return {
    simulated: raw.simulated === true,
    pm25: raw.pm25 ?? null,
    pm10: raw.pm10 ?? null,
    o3: raw.o3 ?? null,
    no2: raw.no2 ?? null,
    so2: raw.so2 ?? null,
    co: raw.co ?? null,
    aqi: raw.aqi ?? null,
    temperature: raw.temperature ?? null,
    humidity: raw.humidity ?? null,
    pressure: raw.pressure ?? null,
    wind: raw.wind ?? null,
  };
}

/**
 * WAQI iaqi entries for pollutants are sub-indices (IAQI), NOT concentrations.
 * They are declared with unit 'iaqi' so nothing downstream mistakes them for
 * µg/m³ or ppb values. Meteorological iaqi entries (t/h/p/w) are real
 * measurements; WAQI reports wind in m/s (aqicn.org display convention).
 */
function _iaqi(iaqi, key, unit) {
  const n = _finiteNumber(iaqi[key]?.v);
  return n === null ? null : { value: n, unit };
}

function _parseTime(d) {
  const iso = d?.time?.iso;
  if (iso && Number.isFinite(Date.parse(iso))) {
    return { timestamp: new Date(iso).toISOString(), observed_at: new Date(iso).toISOString(), time_precision: 'hour' };
  }
  const s = d?.time?.s;
  // time.s is station-local wall time with no offset of its own; WAQI carries
  // the offset separately in time.tz (e.g. "+02:00"). Appending "Z" would
  // silently shift observed_at by the station offset — apply tz when present
  // and valid, otherwise report unknown rather than fabricating UTC.
  const tz = String(d?.time?.tz || '').trim();
  if (s && /^[+-]\d{2}:\d{2}$/.test(tz) && /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}$/.test(String(s).trim())) {
    const parsed = `${String(s).trim().replace(' ', 'T')}${tz}`;
    if (Number.isFinite(Date.parse(parsed))) {
      const iso = new Date(parsed).toISOString();
      return { timestamp: iso, observed_at: iso, time_precision: 'hour' };
    }
  }
  return { timestamp: null, observed_at: null, time_precision: 'unknown' };
}

function _mapFeed(d) {
  const iaqi = d.iaqi || {};
  const t = _parseTime(d);
  const idxNumber = _finiteNumber(d.idx);
  const stationId = idxNumber === null ? null : String(idxNumber);
  return {
    station_id: stationId,
    source_id: stationId ? `waqi_${stationId}` : undefined,
    // Headline `aqi` is the max IAQI across pollutants; which pollutant drives
    // it is dominentpol (WAQI's spelling). Carried so consumers never assume
    // the headline AQI (or any iaqi value) is a PM2.5 concentration.
    dominant_pollutant: typeof d.dominentpol === 'string' && d.dominentpol.trim() ? d.dominentpol.trim() : null,
    ...(t.timestamp ? { timestamp: t.timestamp, observed_at: t.observed_at, time_precision: t.time_precision } : {}),
    pm25: _iaqi(iaqi, 'pm25', 'iaqi'),
    pm10: _iaqi(iaqi, 'pm10', 'iaqi'),
    o3: _iaqi(iaqi, 'o3', 'iaqi'),
    no2: _iaqi(iaqi, 'no2', 'iaqi'),
    so2: _iaqi(iaqi, 'so2', 'iaqi'),
    co: _iaqi(iaqi, 'co', 'iaqi'),
    aqi: _finiteNumber(d.aqi),
    temperature: _iaqi(iaqi, 't', 'C'),
    humidity: _iaqi(iaqi, 'h', '%'),
    pressure: _iaqi(iaqi, 'p', 'hPa'),
    wind: _iaqi(iaqi, 'w', 'm/s'),
  };
}

async function fetchByGeo(lat, lng) {
  const key = _apiKey();
  if (!key) {
    logger.debug('[WAQI] No API key, using simulated data');
    return { ..._normalize(_simulate(lat, lng)), simulation_reason: 'WAQI_API_KEY is not set' };
  }
  try {
    const res = await fetch(`https://api.waqi.info/feed/geo:${lat};${lng}/?token=${key}`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`WAQI HTTP ${res.status}`);
    const body = await res.json();
    if (body.status !== 'ok' || !body.data) throw new Error(`WAQI status: ${body.status}`);
    const d = body.data;
    // Provider station coordinates/identity, not the requested point.
    return {
      latitude: _finiteNumber(d.city?.geo?.[0]),
      longitude: _finiteNumber(d.city?.geo?.[1]),
      station_name: d.city?.name || null,
      ..._mapFeed(d),
    };
  } catch (err) {
    logger.warn('[WAQI] fetch failed, falling back to simulation', { error: err.message });
    return { ..._normalize(_simulate(lat, lng)), simulation_reason: err.message };
  }
}

async function fetchByCity(city) {
  const key = _apiKey();
  // B6: no-key / failure previously redirected to Cairo coordinates, silently
  // simulating Cairo for arbitrary cities. Simulate neutrally with no
  // coordinates instead (a city's real coords are unknown offline).
  if (!key) return { ..._normalize(_simulate(NaN, NaN)), simulation_reason: 'WAQI_API_KEY is not set' };
  try {
    const res = await fetch(`https://api.waqi.info/feed/${encodeURIComponent(city)}/?token=${key}`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`WAQI HTTP ${res.status}`);
    const body = await res.json();
    if (body.status !== 'ok' || !body.data) throw new Error(`WAQI status: ${body.status}`);
    const d = body.data;
    return {
      latitude: _finiteNumber(d.city?.geo?.[0]),
      longitude: _finiteNumber(d.city?.geo?.[1]),
      station_name: d.city?.name || null,
      ..._mapFeed(d),
    };
  } catch (err) {
    logger.warn('[WAQI] fetchByCity failed, simulating neutral values', { error: err.message });
    return { ..._normalize(_simulate(NaN, NaN)), simulation_reason: err.message };
  }
}

module.exports = {
  id: 'waqi',
  baseTrust: 0.85,
  frequencyMinutes: 15,
  configStatus,
  isConfigured: () => Boolean(_apiKey()),
  fetchByGeo,
  fetchByCity,
};
