/**
 * Phase 11 W3 — Station <-> grid alignment (pure functions, no I/O).
 *
 * Aligns station observations (ground-truth candidates) to grid/model
 * predictor series. CAMS/grid values are PREDICTORS, never station truth.
 *
 * Ground-truth rules (station target):
 *  - provenance must be trusted; simulated / unknown / missing / forecast /
 *    seeded (copilot-seeded, *seed*, *simulat*) rows are excluded.
 *  - if geoScope is declared it must be a point scope ('station'/'point');
 *    'regional' grid rows are not station truth.
 *  - observed time (UTC), coordinates, finite non-negative value and a
 *    declared, convertible unit are required.
 *
 * Units: only documented conversions in ../lib/units are applied
 * (ug/m3 spellings; ppb<->ug/m3 and ppm<->ppb via per-pollutant molar
 * conversion at 25 C / 24.45 L/mol; mg/m3<->ug/m3). If convertValue()
 * returns null for the target canonical unit, the observation is REJECTED
 * (reason unit_missing_or_mismatch) — values are never silently relabelled.
 * Particulates (pm25/pm10) have no molar ppb conversion, so ppb PM is rejected.
 *
 * Leakage rule (stated): a predictor is eligible only when
 *   targetTime - maxTimeDeltaMin <= predictorTime <= targetTime
 * i.e. predictorTime <= targetTime (+ 0 <= window), and never in the future
 * relative to the target. Grid rows after the target are never used.
 *
 * Stage 2 (W7) extensions, all backward compatible:
 *  - Per-pollutant configs (POLLUTANT_CONFIGS): pm25/no2/o3 are configured
 *    independently (canonical unit, averaging period, time/distance windows,
 *    eligible quality classes). Overrides never mutate the shared defaults.
 *  - Quality-class gating (classifyQualityClass): only Class A/B *labels*
 *    (targets) count as eligible for the 500-pair/20-station gate. Class C
 *    (community, e.g. sensor_community) targets are still aligned as
 *    `rawPairsBeforeQualityGate` but excluded from eligible counts/pairs.
 *    Class D / simulated / seeded are excluded outright. Precedence:
 *    explicit qualityClass/evidenceClass > simulated/seeded (D) >
 *    community source (C) > reference/official (A) > trusted provenance (B).
 *  - Averaging-period compatibility: when both sides declare an averaging
 *    period they must match (normalized: '60min'==​'1h'); with
 *    `strictAveraging:true` an undeclared period is also rejected. Undeclared
 *    (the current DB state) is recorded, not silently assumed equal.
 *  - Leakage guard beyond time: a grid/neighbour predictor carrying the
 *    target's own stationId (or id) is never used for that target, and
 *    neighbour-station features always exclude the target station itself.
 *  - Spatial sensitivity: spatialToleranceSensitivity() reports pair counts
 *    at 10/25/50 km for the same inputs/config.
 */
const { normalizeUnit, convertValue, unitFor } = require('../lib/units');

const TRUSTED_PROVENANCE = new Set([
  'external_observation', 'measured', 'physical', 'official', 'reference', 'station',
]);
const SEEDED_RE = /copilot-seeded|seed|simulat/i;

// Stage-2 gate (unchanged from Stage 1): applied per pollutant.
const DATA_GATE = Object.freeze({ minPairs: 500, minStations: 20 });

const POLLUTANT_CONFIGS = Object.freeze({
  pm25: Object.freeze({
    pollutant: 'pm25', canonicalUnit: 'ug/m3', averagingPeriod: '1h',
    maxTimeDeltaMin: 60, maxDistanceKm: 25, eligibleQualityClasses: Object.freeze(['A', 'B']),
    strictAveraging: false,
  }),
  no2: Object.freeze({
    pollutant: 'no2', canonicalUnit: 'ppb', averagingPeriod: '1h',
    maxTimeDeltaMin: 60, maxDistanceKm: 25, eligibleQualityClasses: Object.freeze(['A', 'B']),
    strictAveraging: false,
  }),
  o3: Object.freeze({
    pollutant: 'o3', canonicalUnit: 'ppb', averagingPeriod: '1h',
    maxTimeDeltaMin: 60, maxDistanceKm: 25, eligibleQualityClasses: Object.freeze(['A', 'B']),
    strictAveraging: false,
  }),
});

/** Independent per-pollutant config (fresh copy; overrides never leak across pollutants). */
function getPollutantConfig(pollutant = 'pm25', overrides = {}) {
  const base = POLLUTANT_CONFIGS[pollutant] || {
    pollutant, canonicalUnit: unitFor(pollutant), averagingPeriod: '1h',
    maxTimeDeltaMin: 60, maxDistanceKm: 25, eligibleQualityClasses: ['A', 'B'], strictAveraging: false,
  };
  return {
    ...base,
    ...overrides,
    pollutant,
    canonicalUnit: overrides.canonicalUnit ?? base.canonicalUnit,
    eligibleQualityClasses: overrides.eligibleQualityClasses
      ? [...overrides.eligibleQualityClasses] : [...base.eligibleQualityClasses],
    averagingPeriod: normalizeAveragingPeriod(overrides.averagingPeriod ?? base.averagingPeriod),
  };
}

/** '60min'/'1hour' -> '1h', '24hour' -> '24h'; null when undeclared. */
function normalizeAveragingPeriod(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number' && Number.isFinite(v)) return `${v}m`;
  const s = String(v).trim().toLowerCase().replace(/\s+/g, '');
  const m = s.match(/^(\d+(?:\.\d+)?)(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)?$/);
  if (m) {
    const n = Number(m[1]);
    const u = m[2] || 'm';
    if (u.startsWith('h')) return n === 1 ? '1h' : `${n}h`;
    if (u.startsWith('d')) return `${n}d`;
    if (n === 60) return '1h';
    return `${n}m`;
  }
  if (s === 'instant' || s === 'now') return 'instant';
  return s;
}

/** Both-or-neither rule: declared-vs-declared must match; strict also rejects undeclared. */
function averagingCompatible(targetPeriod, predictorPeriod, config = {}) {
  const t = normalizeAveragingPeriod(targetPeriod);
  const p = normalizeAveragingPeriod(predictorPeriod);
  if (config.strictAveraging && (t === null || p === null)) return false;
  if (t !== null && p !== null && t !== p) return false;
  if (config.averagingPeriod) {
    const want = normalizeAveragingPeriod(config.averagingPeriod);
    if (t !== null && t !== want) return false;
    if (p !== null && p !== want) return false;
  }
  return true;
}

/**
 * Quality class for an observation: 'A' reference/official, 'B' trusted
 * non-community, 'C' community, 'D' simulated/seeded/untrusted. Explicit
 * qualityClass/evidenceClass fields win over source-derived classification.
 */
function classifyQualityClass(obs) {
  if (!obs || typeof obs !== 'object') return 'D';
  const explicit = obs.qualityClass ?? obs.quality_class ?? obs.dataQualityClass
    ?? obs.evidenceClass ?? obs.evidence_class ?? null;
  if (explicit !== null && explicit !== undefined && explicit !== '') {
    const s = String(explicit).trim().toUpperCase();
    if (['A', 'B', 'C', 'D'].includes(s)) return s;
    if (/^CLASS[_ -]?([ABCD])$/.test(s)) return s.match(/([ABCD])$/)[1];
    const low = s.toLowerCase();
    if (low.includes('community')) return 'C';
    if (low.includes('simulat') || low.includes('seed')) return 'D';
    if (low.includes('reference') || low.includes('official') || low.includes('regulatory')) return 'A';
    if (low.includes('trusted') || low.includes('verified')) return 'B';
  }
  if (isSeededOrSimulated(obs)) return 'D';
  const src = String(obs.source ?? obs.sourceType ?? obs.source_type ?? obs.source_id ?? '').toLowerCase();
  if (src.includes('community')) return 'C';
  const prov = String(obs.provenance ?? '').toLowerCase();
  if (prov === 'reference' || prov === 'official' || /reference|official|regulatory/.test(src)) return 'A';
  if (TRUSTED_PROVENANCE.has(prov)) return 'B';
  return 'D';
}

function isEligibleLabelClass(obs, config = {}) {
  const allowed = config.eligibleQualityClasses || ['A', 'B'];
  return allowed.includes(classifyQualityClass(obs));
}

/** Gate verdict from eligible counts (gate unchanged: 500 pairs / 20 stations). */
function assessReadiness(eligiblePairs, distinctStations, gate = DATA_GATE) {
  const minPairs = gate.minPairs ?? DATA_GATE.minPairs;
  const minStations = gate.minStations ?? DATA_GATE.minStations;
  const pass = eligiblePairs >= minPairs && distinctStations >= minStations;
  return {
    verdict: pass ? 'READY' : 'DATA_INSUFFICIENT',
    gate: { minPairs, minStations },
    eligiblePairs, distinctStations, passes: pass,
    shortfall: { pairs: Math.max(0, minPairs - eligiblePairs), stations: Math.max(0, minStations - distinctStations) },
  };
}

function normalizeTime(input) {
  if (input === null || input === undefined || input === '') return null;
  if (input instanceof Date) return Number.isFinite(input.getTime()) ? input : null;
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return null;
    // epoch seconds (~1e9) vs milliseconds (~1e12)
    const ms = Math.abs(input) < 1e11 ? input * 1000 : input;
    const d = new Date(ms);
    return Number.isFinite(d.getTime()) ? d : null;
  }
  if (typeof input === 'string') {
    const s = input.trim();
    if (/^\d+$/.test(s)) return normalizeTime(Number(s));
    // Naive ISO timestamps are interpreted as UTC (documented), never local.
    const hasTz = /(Z|[+-]\d{2}:?\d{2})$/i.test(s);
    const iso = /T/.test(s) && !hasTz ? `${s}Z` : s;
    const d = new Date(iso);
    return Number.isFinite(d.getTime()) ? d : null;
  }
  return null;
}

function toFiniteNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const a = toFiniteNumber(lat1), b = toFiniteNumber(lon1);
  const c = toFiniteNumber(lat2), d = toFiniteNumber(lon2);
  if (a === null || b === null || c === null || d === null) return null;
  const R = 6371.0088;
  const rad = Math.PI / 180;
  const dLat = (c - a) * rad, dLon = (d - b) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a * rad) * Math.cos(c * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Extract the nested {value,unit} leaf for `param` or a flat value/unit. */
function extractParam(obs, param) {
  if (!obs || typeof obs !== 'object') return { value: null, unit: null };
  const nested = obs.parameters && typeof obs.parameters === 'object'
    ? obs.parameters[param] : undefined;
  if (nested && typeof nested === 'object') {
    return { value: nested.value, unit: nested.unit ?? nested.source_unit ?? null };
  }
  const mapLeaf = obs.values && typeof obs.values === 'object' ? obs.values[param] : undefined;
  if (mapLeaf && typeof mapLeaf === 'object') {
    return { value: mapLeaf.value, unit: mapLeaf.unit ?? mapLeaf.source_unit ?? null };
  }
  if (mapLeaf !== undefined) return { value: mapLeaf, unit: obs.unit ?? null };
  return { value: obs.value, unit: obs.unit ?? obs.sourceUnit ?? null };
}

function allParams(obs) {
  const out = new Set();
  if (obs && obs.parameters && typeof obs.parameters === 'object') Object.keys(obs.parameters).forEach((k) => out.add(k));
  if (obs && obs.values && typeof obs.values === 'object') Object.keys(obs.values).forEach((k) => out.add(k));
  return [...out];
}

/** Averaging period declared on the obs or its per-param leaf, else null. */
function extractAveragingPeriod(obs, param) {
  if (!obs || typeof obs !== 'object') return null;
  const top = obs.averagingPeriod ?? obs.averaging_period ?? obs.averaging ?? null;
  if (top !== null && top !== undefined && top !== '') return normalizeAveragingPeriod(top);
  const leaf = obs.parameters && typeof obs.parameters === 'object' ? obs.parameters[param] : undefined;
  if (leaf && typeof leaf === 'object') {
    const v = leaf.averagingPeriod ?? leaf.averaging_period ?? leaf.averaging ?? null;
    if (v !== null && v !== undefined && v !== '') return normalizeAveragingPeriod(v);
  }
  const raw = obs.rawResponse && typeof obs.rawResponse === 'object' ? obs.rawResponse : null;
  if (raw) {
    const v = raw.averagingPeriod ?? raw.averaging_period ?? null;
    if (v !== null && v !== undefined && v !== '') return normalizeAveragingPeriod(v);
  }
  return null;
}

function isSeededOrSimulated(obs) {
  const hay = [obs.deviceId, obs.device_id, obs.source, obs.source_id, obs.sourceId, obs.id]
    .filter((v) => typeof v === 'string').join(' ');
  return SEEDED_RE.test(hay) || obs.isSimulated === true || obs.is_simulated === true
    || obs.simulated === true || obs.provenance === 'simulated';
}

/**
 * Validate + normalize one observation for `param`.
 * Returns { ok:true, norm } or { ok:false, reason }.
 * role: 'target' (station truth, strict) | 'predictor' (grid, still no
 * simulated/unknown provenance, needs observed time + coords + unit).
 */
function normalizeObservation(obs, param, role, config = {}) {
  if (!obs || typeof obs !== 'object') return { ok: false, reason: 'malformed_observation' };
  if (isSeededOrSimulated(obs)) return { ok: false, reason: 'simulated_or_seeded_excluded' };

  const provenance = obs.provenance ?? null;
  if (!TRUSTED_PROVENANCE.has(provenance)) {
    return { ok: false, reason: 'provenance_unknown_or_untrusted' };
  }

  const geoScope = obs.geoScope ?? obs.geo_scope ?? null;
  if (role === 'target' && geoScope !== null && geoScope !== undefined
      && !['station', 'point'].includes(String(geoScope).toLowerCase())) {
    return { ok: false, reason: 'target_not_station_scope' };
  }

  // If an observed-time key is present (even null), fetch `timestamp` is
  // NEVER promoted to observation time. Flat `timestamp`/`time` is accepted
  // only for already-normalized inputs that carry no observed-time key.
  const hasObservedKey = 'observedAt' in obs || 'observed_at' in obs;
  const timeRaw = hasObservedKey
    ? (obs.observedAt ?? obs.observed_at ?? null)
    : (obs.time ?? obs.timestamp ?? null);
  const time = normalizeTime(timeRaw);
  if (!time) return { ok: false, reason: 'missing_observed_time' };

  const latitude = toFiniteNumber(obs.latitude ?? obs.lat);
  const longitude = toFiniteNumber(obs.longitude ?? obs.lon ?? obs.lng);
  if (latitude === null || longitude === null
      || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return { ok: false, reason: 'missing_or_invalid_coordinates' };
  }

  if (role === 'target') {
    const stationId = obs.stationId ?? obs.station_id ?? obs.stationName ?? obs.station_name ?? null;
    if (stationId === null || stationId === '') {
      return { ok: false, reason: 'missing_station_identity' };
    }
  }

  const qualityFlags = Array.isArray(obs.qualityFlags) ? obs.qualityFlags
    : Array.isArray(obs.quality_flags) ? obs.quality_flags : [];
  if (qualityFlags.some((f) => ['bad', 'invalid', 'suspect', 'failed'].includes(String(f).toLowerCase()))) {
    return { ok: false, reason: 'quality_flag_excluded' };
  }
  if (obs.qualityStatus && ['bad', 'invalid', 'suspect', 'failed'].includes(String(obs.qualityStatus).toLowerCase())) {
    return { ok: false, reason: 'quality_flag_excluded' };
  }

  const { value: rawValue, unit: rawUnit } = extractParam(obs, param);
  const value = toFiniteNumber(rawValue);
  if (value === null) return { ok: false, reason: 'missing_or_nonfinite_value' };
  if (/^pm\d|^pm/.test(param) && value < 0) return { ok: false, reason: 'value_out_of_range_negative_pm' };

  const canonicalUnit = unitFor(param);
  const sourceUnit = normalizeUnit(rawUnit);
  if (canonicalUnit === null || sourceUnit === null) {
    return { ok: false, reason: 'unit_missing_or_mismatch' };
  }
  const converted = convertValue(value, sourceUnit, canonicalUnit, param);
  if (converted === null || !Number.isFinite(converted)) {
    return { ok: false, reason: 'unit_missing_or_mismatch' };
  }

  // Extra predictor params (grid rows): keep only convertible finite leaves.
  const extraPredictors = [];
  for (const p of allParams(obs)) {
    if (p === param) continue;
    const leaf = extractParam(obs, p);
    const v = toFiniteNumber(leaf.value);
    const cu = unitFor(p);
    if (v === null || cu === null) continue;
    const su = normalizeUnit(leaf.unit);
    if (su === null) continue;
    const cv = convertValue(v, su, cu, p);
    if (cv === null || !Number.isFinite(cv)) continue;
    extraPredictors.push({ param: p, value: cv, unit: cu, sourceUnit: su, sourceValue: v });
  }

  return {
    ok: true,
    norm: {
      raw: obs,
      id: obs.id ?? obs.sourceId ?? obs.source_id ?? null,
      stationId: obs.stationId ?? obs.station_id ?? obs.stationName ?? obs.station_name ?? null,
      source: obs.source ?? obs.sourceType ?? obs.source_type ?? obs.source_id ?? null,
      provenance,
      observedAt: time.toISOString(),
      timeMs: time.getTime(),
      latitude, longitude,
      value: converted,
      unit: canonicalUnit,
      sourceUnit,
      sourceValue: value,
      qualityFlags,
      geoScope,
      extraPredictors,
      qualityClass: classifyQualityClass(obs),
      averagingPeriod: extractAveragingPeriod(obs, param),
    },
  };
}

/**
 * Align station observations to a grid series.
 *
 * @param {Array} stationObs  station observations (ground-truth candidates)
 * @param {Array} gridSeries  grid/model predictor observations
 * @param {object} [options]
 * @param {number} [options.maxTimeDeltaMin=60]  predictor must be within
 *        [target - maxTimeDeltaMin, target] (no future predictors).
 * @param {number} [options.maxDistanceKm=25]
 * @param {string} [options.pollutant='pm25']  target parameter key.
 * @returns {{ pairs: Array, exclusions: Object<string,number>,
 *             predictorExclusions: Object<string,number>,
 *             totalTargetObs: number, eligibleTargetObs: number,
 *             eligibleGridObs: number, window: object }}
 */
/**
 * Neighbour-station features for one normalized target. Excludes the target
 * station itself (leakage guard) and the target row, future rows, rows
 * outside distance/time, and averaging-incompatible rows. Returns
 * { features, excludedTargetStation, excludedOther } for audit counts.
 */
function buildNeighborFeatures(t, neighborObs, config = {}, options = {}) {
  const maxDistanceKm = options.maxDistanceKm ?? config.maxDistanceKm ?? 25;
  const maxTimeDeltaMin = options.maxTimeDeltaMin ?? config.maxTimeDeltaMin ?? 60;
  const pollutant = config.pollutant || options.pollutant || 'pm25';
  const features = [];
  let excludedTargetStation = 0; let excludedOther = 0;
  for (const n of Array.isArray(neighborObs) ? neighborObs : []) {
    const rawId = n && (n.stationId ?? n.station_id ?? n.stationName ?? n.station_name ?? null);
    const sameStation = rawId !== null && t.stationId !== null && String(rawId) === String(t.stationId);
    const sameRow = n && t.id !== null && t.id !== undefined && String(n.id ?? n.source_id ?? '') === String(t.id);
    if (sameStation || sameRow) { excludedTargetStation += 1; continue; }
    const r = normalizeObservation(n, pollutant, 'predictor', config);
    if (!r.ok) { excludedOther += 1; continue; }
    const g = r.norm;
    if (g.stationId !== null && String(g.stationId) === String(t.stationId)) { excludedTargetStation += 1; continue; }
    const dist = haversineKm(t.latitude, t.longitude, g.latitude, g.longitude);
    const dt = (t.timeMs - g.timeMs) / 60000;
    if (dist === null || dist > maxDistanceKm || dt < 0 || dt > maxTimeDeltaMin
        || !averagingCompatible(t.averagingPeriod, g.averagingPeriod, config)) { excludedOther += 1; continue; }
    features.push({
      param: pollutant, value: g.value, unit: g.unit, sourceUnit: g.sourceUnit,
      source: g.source, stationId: g.stationId, observedAt: g.observedAt,
      latitude: g.latitude, longitude: g.longitude, distanceKm: dist, timeDeltaMin: dt,
      provenance: g.provenance, qualityFlags: g.qualityFlags, qualityClass: g.qualityClass,
      averagingPeriod: g.averagingPeriod,
    });
  }
  features.sort((a, b) => a.distanceKm - b.distanceKm || a.timeDeltaMin - b.timeDeltaMin);
  return { features, excludedTargetStation, excludedOther };
}

function alignStationToGrid(stationObs, gridSeries, options = {}) {
  const pollutant = options.pollutant ?? 'pm25';
  const config = getPollutantConfig(pollutant, options);
  const maxTimeDeltaMin = config.maxTimeDeltaMin;
  const maxDistanceKm = config.maxDistanceKm;
  const window = {
    maxTimeDeltaMin,
    maxDistanceKm,
    pollutant,
    averagingPeriod: config.averagingPeriod,
    eligibleQualityClasses: config.eligibleQualityClasses,
    strictAveraging: config.strictAveraging,
    predictorTimeRule: 'targetTime - maxTimeDeltaMin <= predictorTime <= targetTime (no future predictors; hence predictorTime <= targetTime + window)',
  };

  const exclusions = {};
  const bump = (obj, k) => { obj[k] = (obj[k] || 0) + 1; };

  const predictorExclusions = {};
  const eligibleGrid = [];
  for (const g of Array.isArray(gridSeries) ? gridSeries : []) {
    const r = normalizeObservation(g, pollutant, 'predictor', config);
    if (!r.ok) bump(predictorExclusions, r.reason);
    else eligibleGrid.push(r.norm);
  }

  const pairs = [];
  const rawPairsBeforeQualityGate = [];
  const qualityClassCounts = { A: 0, B: 0, C: 0, D: 0 };
  const predictorQualityClassCounts = { A: 0, B: 0, C: 0, D: 0 };
  for (const g of eligibleGrid) predictorQualityClassCounts[g.qualityClass] = (predictorQualityClassCounts[g.qualityClass] || 0) + 1;
  let leakageExcluded = 0; let averagingExcluded = 0; let neighborExcludedTargetStation = 0;
  let rawEligibleTargetObs = 0; let eligibleTargetObs = 0;
  const targets = Array.isArray(stationObs) ? stationObs : [];

  for (const obs of targets) {
    const r = normalizeObservation(obs, pollutant, 'target', config);
    if (!r.ok) { bump(exclusions, r.reason); continue; }
    rawEligibleTargetObs += 1;
    const t = r.norm;
    qualityClassCounts[t.qualityClass] = (qualityClassCounts[t.qualityClass] || 0) + 1;
    const labelEligible = config.eligibleQualityClasses.includes(t.qualityClass);
    if (labelEligible) eligibleTargetObs += 1;
    // Averaging declared on the target must match the pollutant config.
    if (!averagingCompatible(t.averagingPeriod, t.averagingPeriod, { ...config, averagingPeriod: config.averagingPeriod })
        || (config.strictAveraging && t.averagingPeriod === null)) {
      bump(exclusions, 'averaging_period_mismatch'); averagingExcluded += 1; continue;
    }

    let best = null;
    let sawFutureWithinGeoTime = false;
    let sawWithinDistanceOutsideTime = false;
    let sawWithinTimeOutsideDistance = false;
    let sawAnyCandidate = false;
    let sawAveragingMismatch = false;
    let sawSameStationPredictor = false;

    for (const g of eligibleGrid) {
      const dist = haversineKm(t.latitude, t.longitude, g.latitude, g.longitude);
      if (dist === null) continue;
      const timeDeltaMin = (t.timeMs - g.timeMs) / 60000; // >0 predictor is earlier
      const withinDist = dist <= maxDistanceKm;
      const withinTimeAbs = Math.abs(timeDeltaMin) <= maxTimeDeltaMin;
      if (timeDeltaMin < 0 && withinDist && withinTimeAbs) sawFutureWithinGeoTime = true;
      if (withinDist && !withinTimeAbs) sawWithinDistanceOutsideTime = true;
      if (withinTimeAbs && timeDeltaMin >= 0 && !withinDist) sawWithinTimeOutsideDistance = true;
      // Leakage guard: a predictor from the target station itself is never a candidate.
      if (g.stationId !== null && String(g.stationId) === String(t.stationId)) {
        if (withinDist && timeDeltaMin >= 0 && timeDeltaMin <= maxTimeDeltaMin) sawSameStationPredictor = true;
        continue;
      }
      if (!averagingCompatible(t.averagingPeriod, g.averagingPeriod, config)) {
        if (withinDist && timeDeltaMin >= 0 && timeDeltaMin <= maxTimeDeltaMin) sawAveragingMismatch = true;
        continue;
      }
      if (!(withinDist && timeDeltaMin >= 0 && timeDeltaMin <= maxTimeDeltaMin)) continue;
      sawAnyCandidate = true;
      // Best = smallest time delta, then smallest distance (documented).
      if (!best || timeDeltaMin < best.timeDeltaMin
          || (timeDeltaMin === best.timeDeltaMin && dist < best.distanceKm)) {
        best = { grid: g, distanceKm: dist, timeDeltaMin };
      }
    }

    if (!best) {
      if (eligibleGrid.length === 0) bump(exclusions, 'no_eligible_grid_predictor');
      else if (sawAveragingMismatch && !sawAnyCandidate) { bump(exclusions, 'averaging_period_mismatch'); averagingExcluded += 1; }
      else if (sawSameStationPredictor && !sawAnyCandidate) { bump(exclusions, 'leakage_same_station_predictor_only'); leakageExcluded += 1; }
      else if (sawFutureWithinGeoTime && !sawAnyCandidate) bump(exclusions, 'future_predictor_only_no_past_match');
      else if (sawWithinDistanceOutsideTime && !sawWithinTimeOutsideDistance) bump(exclusions, 'outside_time_window');
      else if (sawWithinTimeOutsideDistance && !sawWithinDistanceOutsideTime) bump(exclusions, 'outside_distance');
      else bump(exclusions, 'no_grid_match_in_window');
      continue;
    }

    const g = best.grid;
    const predictors = [{
      param: pollutant, value: g.value, unit: g.unit, sourceUnit: g.sourceUnit,
      source: g.source, observedAt: g.observedAt,
      latitude: g.latitude, longitude: g.longitude,
      distanceKm: best.distanceKm, timeDeltaMin: best.timeDeltaMin,
      provenance: g.provenance, qualityFlags: g.qualityFlags, qualityClass: g.qualityClass,
      averagingPeriod: g.averagingPeriod,
    }];
    for (const e of g.extraPredictors) {
      predictors.push({
        param: e.param, value: e.value, unit: e.unit, sourceUnit: e.sourceUnit,
        source: g.source, observedAt: g.observedAt,
        latitude: g.latitude, longitude: g.longitude,
        distanceKm: best.distanceKm, timeDeltaMin: best.timeDeltaMin,
        provenance: g.provenance, qualityFlags: g.qualityFlags, qualityClass: g.qualityClass,
        averagingPeriod: g.averagingPeriod,
      });
    }
    const neighbor = options.neighborObs
      ? buildNeighborFeatures(t, options.neighborObs, config, options)
      : { features: [], excludedTargetStation: 0, excludedOther: 0 };
    neighborExcludedTargetStation += neighbor.excludedTargetStation;
    const qualityFlags = [...new Set([...(t.qualityFlags || []), ...(g.qualityFlags || [])])];
    const pair = {
      pollutant,
      // Nested canonical shape
      target: {
        value: t.value, unit: t.unit, sourceUnit: t.sourceUnit, sourceValue: t.sourceValue,
        source: t.source, stationId: t.stationId, observedAt: t.observedAt,
        latitude: t.latitude, longitude: t.longitude,
        provenance: t.provenance, qualityFlags: t.qualityFlags, id: t.id,
        qualityClass: t.qualityClass, averagingPeriod: t.averagingPeriod,
      },
      predictors,
      neighborFeatures: neighbor.features,
      leakageGuard: {
        predictorStationId: g.stationId,
        predictorIsTargetStation: g.stationId !== null && String(g.stationId) === String(t.stationId),
        neighborExcludedTargetStation: neighbor.excludedTargetStation,
        neighborExcludedOther: neighbor.excludedOther,
        predictorTimeRule: window.predictorTimeRule,
      },
      averaging: { target: t.averagingPeriod, predictor: g.averagingPeriod, config: config.averagingPeriod, compatible: true },
      qualityClass: { target: t.qualityClass, predictor: g.qualityClass },
      // Flat aliases (brief wording)
      targetValue: t.value, targetUnit: t.unit, targetSource: t.source,
      stationId: t.stationId, targetTime: t.observedAt, targetObservedAt: t.observedAt,
      latitude: t.latitude, longitude: t.longitude,
      predictorValues: predictors.map((p) => p.value),
      predictorSources: predictors.map((p) => p.source),
      predictorTimestamps: predictors.map((p) => p.observedAt),
      distanceKm: best.distanceKm,
      timeDeltaMin: best.timeDeltaMin,
      window,
      units: { target: t.unit, predictor: g.unit, pollutant },
      qualityFlags,
      provenance: { target: t.provenance, predictor: g.provenance },
    };
    if (labelEligible) pairs.push(pair);
    else {
      rawPairsBeforeQualityGate.push(pair);
      bump(exclusions, t.qualityClass === 'C'
        ? 'quality_class_C_community_excluded_from_eligible'
        : `quality_class_${t.qualityClass}_excluded_from_eligible`);
    }
  }

  const result = {
    pairs,
    rawPairsBeforeQualityGate,
    exclusions,
    predictorExclusions,
    totalTargetObs: targets.length,
    rawEligibleTargetObs,
    eligibleTargetObs,
    eligibleGridObs: eligibleGrid.length,
    window,
    config,
    qualityClassCounts,
    predictorQualityClassCounts,
    leakageGuard: {
      sameStationPredictorExclusions: leakageExcluded,
      neighborExcludedTargetStation,
      futurePredictorsExcluded: true,
    },
    averagingExcluded,
  };
  if (options.includeSpatialSensitivity !== false) {
    result.spatialSensitivity = spatialToleranceSensitivity(stationObs, gridSeries, { ...options, includeSpatialSensitivity: false });
  }
  return result;
}

/** Pair counts at 10/25/50 km for identical inputs/config (sensitivity, not selection). */
function spatialToleranceSensitivity(stationObs, gridSeries, options = {}) {
  const out = {};
  for (const km of [10, 25, 50]) {
    const r = alignStationToGrid(stationObs, gridSeries, { ...options, maxDistanceKm: km, includeSpatialSensitivity: false });
    out[String(km)] = {
      maxDistanceKm: km,
      pairs: r.pairs.length,
      rawPairsBeforeQualityGate: r.rawPairsBeforeQualityGate.length,
      eligibleTargetObs: r.eligibleTargetObs,
      distinctStations: new Set(r.pairs.map((p) => String(p.stationId))).size,
      exclusions: r.exclusions,
    };
  }
  return out;
}

module.exports = {
  alignStationToGrid,
  normalizeObservation,
  normalizeTime,
  haversineKm,
  TRUSTED_PROVENANCE,
  POLLUTANT_CONFIGS,
  DATA_GATE,
  getPollutantConfig,
  classifyQualityClass,
  isEligibleLabelClass,
  normalizeAveragingPeriod,
  averagingCompatible,
  extractAveragingPeriod,
  assessReadiness,
  buildNeighborFeatures,
  spatialToleranceSensitivity,
};
