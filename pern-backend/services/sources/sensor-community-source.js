/**
 * Sensor.Community Source Adapter (v3)
 * Citizen-science PM sensor network (no auth required).
 * Real HTTP fetch with simulated fallback.
 * https://github.com/opendata-stuttgart/sensors-software
 *
 * Stage 2 W4 quality gate (docs/phase11/W4_PROGRESS.md):
 *  - Community low-cost rows are Class C by DEFAULT and NEVER count toward
 *    the production gate. Class B requires documented co-location AND
 *    calibration metadata supplied by the caller; the Sensor.Community
 *    filter payload carries no such metadata, so this adapter never emits
 *    B on its own. Simulated / explicitly-unknown-provenance rows are D.
 *  - Sensor-type and device identity are captured when the payload carries
 *    them (never invented): device id from `sensor.id` (falling back to the
 *    reading `id`), sensor type names from `sensor.sensor_type` /
 *    `sensor_type` fields when present.
 *  - Coordinates are the device-registry location submitted to
 *    Sensor.Community (`location.latitude/longitude`), NOT a GPS fix; the
 *    payload carries no GPS accuracy, so none is claimed.
 *  - Implausible values (non-finite, negative, or beyond sensor-plausible
 *    ranges) are nulled and flagged in `quality_flags`, not passed through.
 */
const logger = require('../../utils/logger');

// Sensor-plausible ranges (low-cost optical PM sensors saturate ~1000 ug/m3;
// values outside are treated as implausible, not as measurements).
const VALUE_RANGES = {
  pm25: [0, 1000],
  pm10: [0, 1000],
  temperature: [-40, 60],
  humidity: [0, 100],
  pressure: [300, 1200],
};

function _simulate(lat, lng) {
  const urbanFactor = Math.min(1, Math.max(0.1,
    (Math.abs(lat - 30) < 5 && Math.abs(lng - 31) < 3) ? 0.9 : 0.5
  ));
  return {
    simulated: true,
    pm25: 12 + urbanFactor * 35,
    pm10: 20 + urbanFactor * 50,
    temperature: 22 + Math.random() * 8,
    humidity: 40 + Math.random() * 30,
    pressure: 1000 + Math.round(Math.random() * 15),
  };
}

function _sanitizeValue(name, value) {
  if (value == null) return { value: null, flag: null };
  const n = typeof value === 'number' ? value : parseFloat(value);
  const range = VALUE_RANGES[name];
  if (!Number.isFinite(n)) return { value: null, flag: `implausible_${name}` };
  if (range && (n < range[0] || n > range[1])) return { value: null, flag: `implausible_${name}` };
  return { value: n, flag: null };
}

function _normalize(raw) {
  const out = { simulated: raw.simulated === true };
  const flags = [];
  for (const key of Object.keys(VALUE_RANGES)) {
    const { value, flag } = _sanitizeValue(key, raw[key] ?? null);
    out[key] = value;
    if (flag) flags.push(flag);
  }
  if (flags.length) out.quality_flags = flags;
  return out;
}

function _parseTimestamp(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let normalized = raw.trim();
  if (!normalized.includes('T')) normalized = normalized.replace(' ', 'T');
  if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized)) normalized += 'Z';
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function _sensorTypeName(raw) {
  if (raw == null) return null;
  if (typeof raw === 'string') return raw.trim() || null;
  return raw.name || raw.sensor_type || raw.type || null;
}

function _captureSensorTypes(item) {
  const found = [];
  const add = (v) => {
    const name = _sensorTypeName(v);
    if (name && !found.includes(name)) found.push(name);
  };
  add(item.sensor_type);
  add(item.sensor?.sensor_type);
  add(item.sensor?.sensorType);
  add(item.sensor?.type);
  add(item.sensorType);
  // Per-reading entries sometimes carry their own sensor_type label.
  for (const s of item.sensordatavalues || []) add(s.sensor_type);
  return found;
}

function _documented(value) {
  if (!value) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value).length > 0;
  return value === true;
}

/**
 * Quality classification for a Sensor.Community station/row (Stage 2 W4).
 *
 * Input: { sensorTypes, hasCoords, hasDeviceId, uptimeEvidence,
 *          simulated/isSimulated, provenance,
 *          coLocationEvidence|hasCoLocationEvidence|coLocatedWithReference|...,
 *          calibrationEvidence|hasCalibrationEvidence|calibration|... }
 *
 * Returns { quality_class, class, quality_evidence, production_gate_eligible,
 *           counts_toward_production_gate } (String(result) === quality_class).
 *  - 'D': simulated/synthetic rows, explicitly unknown/virtual provenance,
 *         or a row with neither a device id nor coordinates (unidentified).
 *  - 'B': ONLY with documented co-location AND calibration metadata. No
 *         Sensor.Community payload path supplies these (none expected).
 *  - 'C': DEFAULT for every other identified community low-cost station,
 *         regardless of sensor type (SDS011/SPS30/BME280/...), coordinates,
 *         or uptime evidence. Class C NEVER counts toward production gate.
 */
function classifyCommunityStation(input = {}) {
  const opts = input && typeof input === 'object' ? input : {};
  const evidence = [];
  const sensorTypes = Array.isArray(opts.sensorTypes) ? opts.sensorTypes.filter(Boolean)
    : (opts.sensorType ? [opts.sensorType] : []);
  const hasCoords = opts.hasCoords === true;
  const hasDeviceId = opts.hasDeviceId === true;
  const coLocation = _documented(opts.coLocationEvidence) || _documented(opts.hasCoLocationEvidence)
    || _documented(opts.co_location_evidence) || _documented(opts.coLocatedWithReference)
    || _documented(opts.colocatedWithReference) || _documented(opts.referenceStationCoLocation);
  const calibration = _documented(opts.calibrationEvidence) || _documented(opts.hasCalibrationEvidence)
    || _documented(opts.calibration_evidence) || _documented(opts.calibration)
    || _documented(opts.calibratedAgainstReference);
  const provenance = opts.provenance == null ? null : String(opts.provenance).toLowerCase();
  const simulated = opts.simulated === true || opts.isSimulated === true || opts.is_simulated === true;

  let qualityClass;
  if (simulated || provenance === 'simulated' || provenance === 'synthetic' || provenance === 'virtual') {
    qualityClass = 'D';
    evidence.push('simulated_or_synthetic_provenance');
  } else if (provenance === 'unknown') {
    qualityClass = 'D';
    evidence.push('explicit_unknown_provenance');
  } else if (opts.hasDeviceId === false && opts.hasCoords === false) {
    qualityClass = 'D';
    evidence.push('unidentified_row_no_device_id_no_coords');
  } else if (coLocation && calibration) {
    qualityClass = 'B';
    evidence.push('documented_colocation_and_calibration_metadata');
  } else {
    qualityClass = 'C';
    evidence.push('community_low_cost_station_no_reference_grade_evidence');
    if (coLocation !== calibration) evidence.push('partial_reference_evidence_insufficient_for_class_b');
    if (!coLocation && !calibration) evidence.push('no_colocation_or_calibration_metadata_in_source_payload');
  }
  if (sensorTypes.length) evidence.push(`sensor_types:${sensorTypes.join(',')}`);
  else evidence.push('sensor_type_not_captured');
  if (!hasDeviceId && opts.hasDeviceId !== undefined) evidence.push('missing_device_id');
  if (!hasCoords && opts.hasCoords !== undefined) evidence.push('missing_coords');
  evidence.push(_documented(opts.uptimeEvidence) ? 'uptime_evidence_present_not_reference_grade' : 'no_uptime_evidence');

  const counts = qualityClass === 'B';
  const result = {
    quality_class: qualityClass,
    class: qualityClass,
    quality_evidence: evidence,
    reasons: evidence,
    production_gate_eligible: counts,
    counts_toward_production_gate: counts,
  };
  result.toString = () => qualityClass;
  result.valueOf = () => qualityClass;
  return result;
}

function _qualityFor(item, { simulated = false, coordsSource = null } = {}) {
  const sensorTypes = simulated ? [] : _captureSensorTypes(item || {});
  const lat = item?.location?.latitude != null ? parseFloat(item.location.latitude) : null;
  const lng = item?.location?.longitude != null ? parseFloat(item.location.longitude) : null;
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng)
    && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
  const stationId = item?.sensor?.id ?? item?.id ?? null;
  const { quality_class, quality_evidence } = classifyCommunityStation({
    sensorTypes,
    hasCoords,
    hasDeviceId: !(stationId === null || stationId === undefined),
    uptimeEvidence: null, // the filter payload carries no uptime field; none invented
    simulated,
    coLocationEvidence: null, // none in source payload — never expected to upgrade
    calibrationEvidence: null,
  });
  return { sensorTypes, coordsSource, quality_class, quality_evidence };
}

function _mapItem(item) {
  const sensors = item.sensordatavalues || [];
  const val = (type) => {
    const s = sensors.find((x) => x.value_type === type);
    return s && s.value != null ? parseFloat(s.value) : null;
  };
  const stationId = item.sensor?.id !== null && item.sensor?.id !== undefined
    ? String(item.sensor.id)
    : (item.id !== null && item.id !== undefined ? String(item.id) : null);
  const obsAt = _parseTimestamp(item.timestamp);
  const latitude = item.location?.latitude != null ? parseFloat(item.location.latitude) : null;
  const longitude = item.location?.longitude != null ? parseFloat(item.location.longitude) : null;
  const hasCoords = Number.isFinite(latitude) && Number.isFinite(longitude);
  const { sensorTypes, quality_class, quality_evidence } = _qualityFor(item, {
    coordsSource: hasCoords ? 'device_registry' : null,
  });
  return {
    location: item.location?.city || 'Unknown',
    station_id: stationId,
    device_id: stationId,
    sensor_type: sensorTypes[0] || null,
    sensor_types: sensorTypes,
    station_name: item.location?.city || null,
    source_id: stationId && obsAt ? `sc_${stationId}_${obsAt}` : (stationId ? `sc_${stationId}` : undefined),
    ...(obsAt ? { timestamp: obsAt, observed_at: obsAt, time_precision: 'instant' } : {}),
    timestamp_valid: obsAt !== null,
    latitude,
    longitude,
    coords_source: hasCoords ? 'device_registry' : null,
    quality_class,
    quality_evidence,
    ..._normalize({ pm25: val('P2'), pm10: val('P1'), temperature: val('temperature'), humidity: val('humidity'), pressure: val('pressure') }),
  };
}

function _dedupe(readings) {
  const seen = new Set();
  return readings.filter((r) => {
    if (!r.source_id) return true;
    if (seen.has(r.source_id)) return false;
    seen.add(r.source_id);
    return true;
  });
}

function _simulatedRow(lat, lng, reason, coordsSource) {
  const { quality_class, quality_evidence } = classifyCommunityStation({
    sensorTypes: [], hasCoords: true, hasDeviceId: false, uptimeEvidence: null, simulated: true,
  });
  return {
    location: 'Simulated',
    device_id: null,
    sensor_type: null,
    sensor_types: [],
    latitude: lat,
    longitude: lng,
    coords_source: coordsSource,
    quality_class,
    quality_evidence: [...quality_evidence, `simulation_reason_present`],
    ..._normalize(_simulate(lat, lng)),
    simulation_reason: reason,
  };
}

async function fetchByBox(north, south, east, west) {
  try {
    // Real API: GET /airrohr/v1/filter/box={lat1,lon1,lat2,lon2} (the old
    // /box/area/ route no longer exists and always returned 404).
    const res = await fetch(
      `https://data.sensor.community/airrohr/v1/filter/box=${south},${west},${north},${east}`,
      { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) throw new Error(`Sensor.Community HTTP ${res.status}`);
    const data = await res.json();
    const readings = _dedupe((Array.isArray(data) ? data : []).slice(0, 20).map(_mapItem));
    if (readings.length === 0) throw new Error('Sensor.Community no data');
    return readings;
  } catch (err) {
    logger.warn('[Sensor.Community] fetch failed, falling back to simulation', { error: err.message });
    return [_simulatedRow((south + north) / 2, (west + east) / 2, err.message, 'bbox_centre_of_requested_box')];
  }
}

async function fetchByCountry(country = 'EG') {
  try {
    const res = await fetch(
      `https://data.sensor.community/airrohr/v1/filter/country=${country}`,
      { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) throw new Error(`Sensor.Community HTTP ${res.status}`);
    const data = await res.json();
    const readings = _dedupe((Array.isArray(data) ? data : []).slice(0, 20).map(_mapItem));
    if (readings.length === 0) throw new Error('Sensor.Community no data');
    return readings;
  } catch (err) {
    logger.warn('[Sensor.Community] fetchByCountry failed, falling back to simulation', { error: err.message });
    return [_simulatedRow(30, 31, err.message, 'default_country_centre')];
  }
}

module.exports = {
  id: 'sensor_community',
  baseTrust: 0.50,
  frequencyMinutes: 30,
  isConfigured: () => true,
  fetchByBox,
  fetchByCountry,
  classifyCommunityStation,
  classifyCommunityStationDetailed: classifyCommunityStation,
  _mapItem,
  _parseTimestamp,
  _dedupe,
};
