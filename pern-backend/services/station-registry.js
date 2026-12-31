/**
 * Stage 2 W5 — Canonical station registry service.
 *
 * Owns the station identity plane added by database/migrations/0004:
 *   environmental_stations        canonical station per (provider, provider_station_id)
 *   station_identity_candidates   possible-duplicate pairs for HUMAN review only
 *   station_variable_mappings     provider variable/unit -> canonical (seeded SQL)
 *
 * Rules (hard):
 *  - NEVER auto-merge. proposeIdentityCandidates() only inserts candidate rows
 *    with review_status='unreviewed' and approved_by/at NULL; stations are never
 *    updated/merged/deleted here. reviewCandidate() records a human decision on
 *    the candidate row only — it does not merge either.
 *  - No invented coordinates. Missing/one-sided/null-island coords are stored as
 *    latitude=longitude=NULL with coord_provenance='missing'; a partial pair or
 *    an out-of-range coordinate is an explicit error, not a silent fix-up.
 *  - This registry stores MAPPINGS, not rewritten history. mapObservationValue()
 *    converts only via documented conversions in ../lib/units (convertValue);
 *    when no validated conversion exists it returns the ORIGINAL value+unit with
 *    preserved_original=true. Existing external_readings rows are never touched.
 *
 * Pool is injectable (createStationRegistry(pool)) so tests run against a fake
 * in-memory pool; the default export lazily uses the real connection pool.
 */
const { CANONICAL_UNITS, ASSUMED_SOURCE_UNITS, convertValue, normalizeUnit, unitFor } = require('../lib/units');
const { haversineKm } = require('./station-alignment');

const COORD_PROVENANCES = Object.freeze(['provider_reported', 'provider_station_registry', 'manual_survey', 'derived_geocode', 'missing', 'unknown']);
const QUALITY_CLASSES = Object.freeze(['reference', 'regulatory', 'low_cost_citizen', 'sensor_community', 'grid_product', 'unknown']);
const STATUSES = Object.freeze(['active', 'inactive', 'retired']);

/**
 * Canonical variable dictionary (mirrors the station_variable_mappings seed).
 * Canonical units come from lib/units CANONICAL_UNITS, except wind_direction
 * ('deg'), which lib/units does not carry — identity only, no angular conversion.
 * provider_variants lists unit variants with their DOCUMENTED conversion kind;
 * 'none_documented' means: preserve the original value+unit.
 */
const VARIABLE_DICTIONARY = Object.freeze({
  pm25: { canonical_unit: unitFor('pm25'), provider_variants: [
    { provider_unit: 'ug/m3', conversion_kind: 'identity' },
    { provider_unit: 'mg/m3', conversion_kind: 'scale' }] },
  pm10: { canonical_unit: unitFor('pm10'), provider_variants: [
    { provider_unit: 'ug/m3', conversion_kind: 'identity' },
    { provider_unit: 'mg/m3', conversion_kind: 'scale' }] },
  no2: { canonical_unit: unitFor('no2'), provider_variants: [
    { provider_unit: 'ppb', conversion_kind: 'identity' },
    { provider_unit: 'ug/m3', conversion_kind: 'molar_ppb_ugm3' },
    { provider_unit: 'ppm', conversion_kind: 'scale' }] },
  o3: { canonical_unit: unitFor('o3'), provider_variants: [
    { provider_unit: 'ppb', conversion_kind: 'identity' },
    { provider_unit: 'ug/m3', conversion_kind: 'molar_ppb_ugm3' },
    { provider_unit: 'ppm', conversion_kind: 'scale' }] },
  co: { canonical_unit: unitFor('co'), provider_variants: [
    { provider_unit: 'ppb', conversion_kind: 'identity' },
    { provider_unit: 'ppm', conversion_kind: 'scale' },
    { provider_unit: 'ug/m3', conversion_kind: 'molar_ppb_ugm3' }] },
  so2: { canonical_unit: unitFor('so2'), provider_variants: [
    { provider_unit: 'ppb', conversion_kind: 'identity' },
    { provider_unit: 'ug/m3', conversion_kind: 'molar_ppb_ugm3' },
    { provider_unit: 'ppm', conversion_kind: 'scale' }] },
  temperature: { canonical_unit: unitFor('temperature'), provider_variants: [
    { provider_unit: 'C', conversion_kind: 'identity' },
    { provider_unit: 'F', conversion_kind: 'none_documented' }] },
  humidity: { canonical_unit: unitFor('humidity'), provider_variants: [
    { provider_unit: '%', conversion_kind: 'identity' }] },
  wind_speed: { canonical_unit: unitFor('wind_speed'), provider_variants: [
    { provider_unit: 'm/s', conversion_kind: 'identity' },
    { provider_unit: 'km/h', conversion_kind: 'scale' }] },
  wind_direction: { canonical_unit: 'deg', provider_variants: [
    { provider_unit: 'deg', conversion_kind: 'identity' },
    { provider_unit: 'rad', conversion_kind: 'none_documented' }] },
});

function _finiteOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'number' && typeof v !== 'string') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function _parseDateOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isFinite(d.getTime()) ? d : null;
}

/**
 * Validate + normalize a station upsert payload. Throws TypeError with a clear
 * message on identity/coordinate/enum violations; never invents coordinates.
 */
function normalizeStationInput(input = {}) {
  const provider = typeof input.provider === 'string' ? input.provider.trim() : '';
  const providerStationId = typeof (input.provider_station_id ?? input.providerStationId) === 'string'
    ? (input.provider_station_id ?? input.providerStationId).trim() : '';
  if (!provider) throw new TypeError('station provider is required');
  if (!providerStationId) throw new TypeError('provider_station_id is required');

  let latitude = _finiteOrNull(input.latitude ?? input.lat);
  let longitude = _finiteOrNull(input.longitude ?? input.lon ?? input.lng);
  if ((latitude === null) !== (longitude === null)) {
    throw new TypeError('latitude and longitude must be supplied together or both omitted (partial coordinates are never completed)');
  }
  if (latitude !== null && (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180)) {
    throw new TypeError(`coordinates out of range: latitude=${latitude}, longitude=${longitude}`);
  }
  // Null-island (0,0) is a placeholder, not a place — same rule as data-normalizer.
  if (latitude === 0 && longitude === 0) { latitude = null; longitude = null; }

  let coordProvenance = input.coord_provenance ?? input.coordProvenance ?? null;
  if (coordProvenance !== null && !COORD_PROVENANCES.includes(coordProvenance)) {
    throw new TypeError(`invalid coord_provenance ${JSON.stringify(coordProvenance)}; allowed: ${COORD_PROVENANCES.join(', ')}`);
  }
  if (latitude === null) coordProvenance = 'missing';
  else if (coordProvenance === null || coordProvenance === 'missing') coordProvenance = 'provider_reported';

  const qualityClass = input.quality_class ?? input.qualityClass ?? null;
  if (qualityClass !== null && !QUALITY_CLASSES.includes(qualityClass)) {
    throw new TypeError(`invalid quality_class ${JSON.stringify(qualityClass)}; allowed: ${QUALITY_CLASSES.join(', ')}`);
  }
  const status = input.status ?? null;
  if (status !== null && !STATUSES.includes(status)) {
    throw new TypeError(`invalid status ${JSON.stringify(status)}; allowed: ${STATUSES.join(', ')}`);
  }

  const now = new Date();
  const explicitLast = _parseDateOrNull(input.last_seen ?? input.lastSeen);
  const firstSeen = _parseDateOrNull(input.first_seen ?? input.firstSeen) || explicitLast || now;
  const lastSeen = explicitLast || firstSeen;
  if (lastSeen < firstSeen) throw new TypeError('last_seen must not precede first_seen');

  return {
    provider,
    providerStationId,
    organizationId: (input.organization_id ?? input.org ?? input.organizationId ?? null) || null,
    name: input.name ?? null,
    latitude, longitude, coordProvenance,
    elevation: _finiteOrNull(input.elevation),
    qualityClass, calibrationEvidence: input.calibration_evidence ?? input.calibrationEvidence ?? null,
    status, firstSeen, lastSeen,
    attribution: input.attribution ?? null,
  };
}

/**
 * Map one provider observation value to its canonical variable/unit.
 * Uses ONLY lib/units convertValue (documented conversions). Returns the
 * original value+unit untouched when no validated conversion exists.
 */
function mapObservationValue(canonicalVariable, value, providerUnit) {
  const entry = VARIABLE_DICTIONARY[canonicalVariable];
  if (!entry) throw new TypeError(`unknown canonical variable ${JSON.stringify(canonicalVariable)}; allowed: ${Object.keys(VARIABLE_DICTIONARY).join(', ')}`);
  const n = _finiteOrNull(value);
  if (n === null) throw new TypeError(`value for ${canonicalVariable} must be a finite number`);
  const sourceUnit = normalizeUnit(providerUnit) ?? (providerUnit === null || providerUnit === undefined || providerUnit === '' ? null : String(providerUnit).trim());
  if (sourceUnit === null) {
    // Bare legacy numbers: lib/units ASSUMED_SOURCE_UNITS label, flagged assumed.
    const assumed = ASSUMED_SOURCE_UNITS[canonicalVariable] ?? null;
    if (assumed !== null && assumed === entry.canonical_unit) {
      return { canonical_variable: canonicalVariable, value: n, unit: assumed, source_value: n, source_unit: null, converted: false, preserved_original: false, unit_source: 'assumed' };
    }
    return { canonical_variable: canonicalVariable, value: n, unit: '', source_value: n, source_unit: null, converted: false, preserved_original: true, unit_source: 'unknown' };
  }
  const converted = convertValue(n, sourceUnit, entry.canonical_unit, canonicalVariable);
  if (converted === null || !Number.isFinite(converted)) {
    return { canonical_variable: canonicalVariable, value: n, unit: sourceUnit, source_value: n, source_unit: sourceUnit, converted: false, preserved_original: true, unit_source: 'declared' };
  }
  return { canonical_variable: canonicalVariable, value: converted, unit: entry.canonical_unit, source_value: n, source_unit: sourceUnit, converted: converted !== n, preserved_original: false, unit_source: 'declared' };
}

function createStationRegistry(pool) {
  if (!pool || typeof pool.query !== 'function') throw new TypeError('createStationRegistry requires a pool with query(text, params)');

  async function upsertStation(input) {
    const s = normalizeStationInput(input);
    const { rows } = await pool.query(
      `INSERT INTO environmental_stations
         (provider, provider_station_id, organization_id, name, latitude, longitude, coord_provenance,
          elevation, quality_class, calibration_evidence, status, first_seen, last_seen, attribution)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT (provider, provider_station_id) DO UPDATE SET
         organization_id = COALESCE(EXCLUDED.organization_id, environmental_stations.organization_id),
         name = COALESCE(EXCLUDED.name, environmental_stations.name),
         latitude = COALESCE(EXCLUDED.latitude, environmental_stations.latitude),
         longitude = COALESCE(EXCLUDED.longitude, environmental_stations.longitude),
         coord_provenance = CASE WHEN EXCLUDED.latitude IS NOT NULL THEN EXCLUDED.coord_provenance ELSE environmental_stations.coord_provenance END,
         elevation = COALESCE(EXCLUDED.elevation, environmental_stations.elevation),
         quality_class = COALESCE(EXCLUDED.quality_class, environmental_stations.quality_class),
         calibration_evidence = COALESCE(EXCLUDED.calibration_evidence, environmental_stations.calibration_evidence),
         status = COALESCE(EXCLUDED.status, environmental_stations.status),
         attribution = COALESCE(EXCLUDED.attribution, environmental_stations.attribution),
         last_seen = GREATEST(environmental_stations.last_seen, EXCLUDED.last_seen),
         updated_at = now()
       RETURNING *`,
      [s.provider, s.providerStationId, s.organizationId, s.name, s.latitude, s.longitude, s.coordProvenance,
       s.elevation, s.qualityClass, s.calibrationEvidence, s.status, s.firstSeen, s.lastSeen, s.attribution],
    );
    return rows[0] || null;
  }

  async function getStation(provider, providerStationId) {
    const { rows } = await pool.query(
      'SELECT * FROM environmental_stations WHERE provider = $1 AND provider_station_id = $2',
      [String(provider), String(providerStationId)],
    );
    return rows[0] || null;
  }

  async function listStations({ provider = null, organizationId = null, status = null, limit = 100 } = {}) {
    const params = []; const clauses = [];
    if (provider) { params.push(provider); clauses.push(`provider = $${params.length}`); }
    if (organizationId) { params.push(organizationId); clauses.push(`organization_id = $${params.length}`); }
    if (status) { params.push(status); clauses.push(`status = $${params.length}`); }
    params.push(limit);
    const { rows } = await pool.query(
      `SELECT * FROM environmental_stations ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''} ORDER BY provider, provider_station_id LIMIT $${params.length}`,
      params,
    );
    return rows;
  }

  /**
   * Propose identity candidates from proximity. Inserts CANDIDATES ONLY
   * (unreviewed, approved_by/at NULL, pairs ordered a<b, ON CONFLICT DO NOTHING).
   * Stations are read, never merged/updated/deleted. Confidence is an explicitly
   * proximity-only heuristic (0.1..0.9): it is NOT confirmation of identity.
   */
  async function proposeIdentityCandidates({ maxDistanceKm = 1, stations = null } = {}) {
    if (!Number.isFinite(maxDistanceKm) || maxDistanceKm <= 0) throw new TypeError('maxDistanceKm must be a positive number');
    const located = stations || (await listStations({ status: 'active', limit: 10000 }))
      .filter((st) => st.latitude !== null && st.latitude !== undefined && st.longitude !== null && st.longitude !== undefined);
    const created = [];
    let considered = 0;
    for (let i = 0; i < located.length; i++) {
      for (let j = i + 1; j < located.length; j++) {
        const a = located[i]; const b = located[j];
        const dist = haversineKm(a.latitude, a.longitude, b.latitude, b.longitude);
        if (dist === null || dist > maxDistanceKm) continue;
        considered++;
        const [lo, hi] = Number(a.canonical_station_id) < Number(b.canonical_station_id) ? [a, b] : [b, a];
        const sameName = Boolean(a.name) && a.name === b.name;
        const confidence = Math.round((0.1 + 0.8 * (1 - dist / maxDistanceKm)) * 10000) / 10000;
        const rationale = `proximity-only candidate: ${dist.toFixed(3)} km apart (threshold ${maxDistanceKm} km); `
          + `providers ${a.provider}/${b.provider}; ids ${a.provider_station_id}/${b.provider_station_id}`
          + (sameName ? '; identical station name' : '') + '; NOT confirmed — human review required, no merge performed';
        const { rows } = await pool.query(
          `INSERT INTO station_identity_candidates (station_a_id, station_b_id, distance_km, rationale, confidence)
           VALUES ($1,$2,$3,$4,$5) ON CONFLICT (station_a_id, station_b_id) DO NOTHING RETURNING *`,
          [lo.canonical_station_id, hi.canonical_station_id, dist, rationale, confidence],
        );
        if (rows[0]) created.push(rows[0]);
      }
    }
    return { created, considered, maxDistanceKm, merged: false };
  }

  async function listCandidates({ reviewStatus = null, limit = 100 } = {}) {
    const params = [];
    let where = '';
    if (reviewStatus) { params.push(reviewStatus); where = `WHERE review_status = $${params.length}`; }
    params.push(limit);
    const { rows } = await pool.query(
      `SELECT * FROM station_identity_candidates ${where} ORDER BY confidence DESC NULLS LAST, id LIMIT $${params.length}`,
      params,
    );
    return rows;
  }

  /**
   * Record a HUMAN decision on a candidate. Approving does not merge stations
   * in this wave — it only stamps the candidate row. Re-review is refused once
   * decided (returns null) so the audit trail cannot be silently rewritten.
   */
  async function reviewCandidate(id, decision, reviewer) {
    if (!['approved', 'rejected'].includes(decision)) throw new TypeError("decision must be 'approved' or 'rejected'");
    if (!reviewer || !String(reviewer).trim()) throw new TypeError('reviewer is required to record a candidate decision');
    const { rows } = await pool.query(
      `UPDATE station_identity_candidates
          SET review_status = $2,
              approved_by = CASE WHEN $2 = 'approved' THEN $3 ELSE NULL END,
              approved_at = CASE WHEN $2 = 'approved' THEN now() ELSE NULL END,
              updated_at = now()
        WHERE id = $1 AND review_status = 'unreviewed'
        RETURNING *`,
      [id, decision, String(reviewer)],
    );
    return rows[0] || null;
  }

  /** DB-backed mapping lookup (provider-specific row wins over '*'), code-constant fallback handled by caller via resolveMapping. */
  async function lookupMapping(provider, providerVariable, providerUnit) {
    const { rows } = await pool.query(
      `SELECT * FROM station_variable_mappings
        WHERE (provider = $1 OR provider = '*') AND provider_variable = $2 AND (provider_unit = $3 OR provider_unit IS NULL)
        ORDER BY (provider = $1) DESC LIMIT 1`,
      [provider || '*', providerVariable, providerUnit ?? null],
    );
    return rows[0] || null;
  }

  return { upsertStation, getStation, listStations, proposeIdentityCandidates, listCandidates, reviewCandidate, lookupMapping };
}

function resolveMapping(provider, providerVariable, providerUnit) {
  const canonical = providerVariable in VARIABLE_DICTIONARY ? providerVariable : null;
  if (!canonical) return null;
  const unit = normalizeUnit(providerUnit);
  const variant = VARIABLE_DICTIONARY[canonical].provider_variants.find((v) => unit !== null && normalizeUnit(v.provider_unit) === unit)
    || VARIABLE_DICTIONARY[canonical].provider_variants.find((v) => v.conversion_kind === 'identity');
  return { provider: provider || '*', provider_variable: providerVariable, canonical_variable: canonical, provider_unit: providerUnit ?? null, canonical_unit: VARIABLE_DICTIONARY[canonical].canonical_unit, conversion_kind: variant ? variant.conversion_kind : 'none_documented' };
}

let _defaultRegistry = null;
function defaultRegistry() {
  if (!_defaultRegistry) {
    // Lazy: requiring the real pool at module load would break fake-pool tests
    // and CLI-less consumers. models/connection enforces the clean-DB guard.
    const { pool } = require('../models/connection');
    _defaultRegistry = createStationRegistry(pool);
  }
  return _defaultRegistry;
}

module.exports = {
  createStationRegistry,
  normalizeStationInput,
  mapObservationValue,
  resolveMapping,
  haversineKm,
  VARIABLE_DICTIONARY,
  COORD_PROVENANCES,
  QUALITY_CLASSES,
  STATUSES,
  CANONICAL_UNITS,
  upsertStation: (input) => defaultRegistry().upsertStation(input),
  getStation: (provider, id) => defaultRegistry().getStation(provider, id),
  listStations: (opts) => defaultRegistry().listStations(opts),
  proposeIdentityCandidates: (opts) => defaultRegistry().proposeIdentityCandidates(opts),
  listCandidates: (opts) => defaultRegistry().listCandidates(opts),
  reviewCandidate: (id, decision, reviewer) => defaultRegistry().reviewCandidate(id, decision, reviewer),
};
