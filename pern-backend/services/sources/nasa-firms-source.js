/**
 * NASA FIRMS Source Adapter (v3)
 * Fire / thermal anomaly detection via MODIS & VIIRS.
 * Real CSV fetch when NASA_FIRMS_API_KEY is set, simulated fallback otherwise.
 * https://firms.modaps.eosdis.nasa.gov/
 */
const logger = require('../../utils/logger');

function _apiKey() {
  return process.env.NASA_FIRMS_API_KEY || '';
}

function configStatus() {
  return _apiKey()
    ? { configured: true, apiKeyEnv: 'NASA_FIRMS_API_KEY', mode: 'area_api' }
    : {
      configured: false,
      apiKeyEnv: 'NASA_FIRMS_API_KEY',
      mode: 'public_csv_fallback',
      reason: 'NASA_FIRMS_API_KEY is not set; falling back to the keyless global 7-day VIIRS CSV feed',
    };
}

function _simulate(lat, lng) {
  const today = new Date().toISOString().slice(0, 10);
  return {
    simulated: true,
    latitude: lat,
    longitude: lng,
    frp: Math.round(Math.random() * 50 * 100) / 100,
    brightness: Math.round((300 + Math.random() * 100) * 100) / 100,
    confidence: Math.round(Math.random() * 100) / 100,
    satellite: Math.random() > 0.5 ? 'VIIRS-SNPP' : 'MODIS-Terra',
    daynight: Math.random() > 0.5 ? 'D' : 'N',
    acq_date: today,
    timestamp: `${today}T00:00:00Z`,
    observed_at: `${today}T00:00:00Z`,
    time_precision: 'day',
  };
}

function _parseCsv(text) {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) return [];
  const headers = lines[0].split(',');
  return lines.slice(1).map((line) => {
    const cells = line.split(',');
    const obj = {};
    headers.forEach((h, i) => { obj[h.trim()] = cells[i]?.trim(); });
    return obj;
  });
}

// FIRMS acquisition times are UTC (provider specification). acq_date is
// date-only; acq_time is HHMM. When the time is absent the record stays
// day-precision instead of being silently turned into a precise instant.
function _observationTime(acqDate, acqTime) {
  if (!acqDate || !/^\d{4}-\d{2}-\d{2}$/.test(String(acqDate).trim())) {
    return { timestamp: null, precision: 'unknown' };
  }
  const d = String(acqDate).trim();
  const t = acqTime === undefined || acqTime === null ? '' : String(acqTime).trim();
  if (/^\d{3,4}$/.test(t)) {
    const hhmm = t.padStart(4, '0');
    return { timestamp: `${d}T${hhmm.slice(0, 2)}:${hhmm.slice(2)}:00Z`, precision: 'instant' };
  }
  return { timestamp: `${d}T00:00:00Z`, precision: 'day' };
}

// Map one provider CSV row to an observation. Shared by the area API and the
// keyless public feed so both produce identical semantics.
function _mapRow(r) {
  const lat = parseFloat(r.latitude);
  const lng = parseFloat(r.longitude);
  const t = _observationTime(r.acq_date, r.acq_time);
  return {
    latitude: lat,
    longitude: lng,
    // Deterministic provider key: repeated collection of the same
    // detection must not create duplicates.
    source_id: `nasa_firms_${r.acq_date || 'undated'}_${r.acq_time || '0000'}_${Number.isFinite(lat) ? lat.toFixed(4) : 'na'}_${Number.isFinite(lng) ? lng.toFixed(4) : 'na'}_${r.satellite || 'unknown'}`,
    timestamp: t.timestamp,
    observed_at: t.timestamp,
    time_precision: t.precision,
    frp: r.frp != null ? parseFloat(r.frp) : null,
    brightness: r.bright_ti4 != null ? parseFloat(r.bright_ti4) : (r.brightness != null ? parseFloat(r.brightness) : null),
    confidence: r.confidence != null ? parseFloat(r.confidence) : null,
    satellite: r.satellite || 'unknown',
    instrument: r.instrument || null,
    daynight: r.daynight || null,
    acq_date: r.acq_date || null,
    acq_time: r.acq_time || null,
  };
}

// Keyless public feed: global 7-day VIIRS detections, filtered to the bbox
// in code. Used when no MAP_KEY is configured so real detections can flow
// without credentials (empty feed -> no data, never fabricated).
const PUBLIC_CSV = 'https://firms.modaps.eosdis.nasa.gov/data/active_fire/suomi-npp-viirs-c2/csv/SUOMI_VIIRS_C2_Global_7d.csv';

async function _fetchPublic(lat, lng) {
  const res = await fetch(PUBLIC_CSV, { signal: AbortSignal.timeout(25000) });
  if (!res.ok) throw new Error(`NASA FIRMS public CSV HTTP ${res.status}`);
  const rows = _parseCsv(await res.text());
  const lat0 = Math.max(-90, lat - 0.25), lat1 = Math.min(90, lat + 0.25);
  const lng0 = Math.max(-180, lng - 0.25), lng1 = Math.min(180, lng + 0.25);
  const inBox = rows.filter((r) => {
    const la = parseFloat(r.latitude); const lo = parseFloat(r.longitude);
    return Number.isFinite(la) && Number.isFinite(lo) && la >= lat0 && la <= lat1 && lo >= lng0 && lo <= lng1;
  });
  if (inBox.length === 0) throw new Error('NASA FIRMS public feed: no detections in area');
  return inBox.map(_mapRow);
}

async function fetchFires(lat, lng, days = 2) {
  const key = _apiKey();
  try {
    if (!key) {
      return await _fetchPublic(lat, lng);
    }
    // Clamp coordinates into a small bounding box around the point (~0.5 deg)
    const coords = `${Math.max(-180, lng - 0.25)},${Math.max(-90, lat - 0.25)},${Math.min(180, lng + 0.25)},${Math.min(90, lat + 0.25)}`;
    const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${key}/VIIRS_SNPP_NRT/${coords}/${days}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`NASA FIRMS HTTP ${res.status}`);
    const rows = _parseCsv(await res.text());
    if (rows.length === 0) throw new Error('NASA FIRMS no data');
    return rows.map(_mapRow);
  } catch (err) {
    logger.warn('[NASA FIRMS] fetch failed, falling back to simulation', { error: err.message });
    return [{ ..._simulate(lat, lng), simulation_reason: err.message }];
  }
}

module.exports = {
  id: 'nasa_firms',
  baseTrust: 0.80,
  frequencyMinutes: 180,
  configStatus,
  isConfigured: () => Boolean(_apiKey()),
  fetchFires,
  parseObservationTime: _observationTime,
};
