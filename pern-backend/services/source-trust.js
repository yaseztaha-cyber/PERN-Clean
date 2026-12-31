// Source trust, health and provenance diagnostics for persisted environmental evidence.
//
// What this module is for
// -----------------------
// The product must never blur together physical measurements, official
// stations, satellite-derived products, regional model output, virtual
// estimates, historical archives, forecasts and simulations. This module:
//
//   1. classifies each source_type into an evidence class (what it actually is);
//   2. reports per-source health: persisted records, time metadata (observation
//      vs retrieval vs record timestamp - never substituted for each other),
//      spatial scope, station identity, coordinates, simulated flag, freshness
//      and provider runtime state;
//   3. audits provenance problems (missing metadata, invalid coordinates,
//      temporal fields served as measurements, duplicate records, future-dated
//      observations) without ever modifying or deleting a row.
//
// Honesty rules:
//   - Freshness is only claimed from an observation time. Retrieval time is
//     reported separately as delivery time, never as observation time.
//   - A missing credential/provider yields an unavailable status, never data.
//   - Ages are computed in SQL against the database clock (the same clock that
//     wrote the rows), not by mixing naive wall-clock timestamps with the
//     process clock.
//   - The audit is diagnostic: duplicates are flagged, not resolved.

const { pool } = require('../models/connection');

// Evidence classes describe the nature of the data, not its quality.
const EVIDENCE_TAXONOMY = {
  in_situ_station: {
    label: 'In-situ station',
    description: 'Physical measurement from a fixed station operated by an institution (relayed by an aggregator when applicable).',
    physical: true, modeled: false,
  },
  in_situ_sensor: {
    label: 'In-situ sensor',
    description: 'Physical measurement from a (often low-cost) deployed or citizen sensor; calibration quality varies.',
    physical: true, modeled: false,
  },
  satellite_derived: {
    label: 'Satellite-derived',
    description: 'Retrieval or index computed from satellite radiances; not an in-situ measurement and not representative of a single point.',
    physical: false, modeled: true,
  },
  regional_model: {
    label: 'Regional model output',
    description: 'Gridded model/assimilation product (reanalysis, air-quality model); modeled values at regional support.',
    physical: false, modeled: true,
  },
  nwp_forecast: {
    label: 'Numerical weather prediction',
    description: 'Forecast for a future time from a weather model; the timestamp is the target time, not an observation.',
    physical: false, modeled: true,
  },
  field_observation: {
    label: 'Field/satellite index',
    description: 'Field-level index derived from satellite acquisitions (e.g. NDVI) or agro-hydrological model products (WaPOR).',
    physical: false, modeled: true,
  },
  virtual_estimate: {
    annotation: true,
    label: 'Virtual estimate',
    description: 'Estimated by a PERN virtual sensor or model; never a direct measurement.',
    physical: false, modeled: true,
  },
  simulated: {
    label: 'Simulated',
    description: 'Synthetic value (simulator, demo or test); must never be presented as an observation.',
    physical: false, modeled: true,
  },
  unknown: {
    label: 'Unknown provenance',
    description: 'The source is not registered in the evidence taxonomy; nothing about its nature is assumed.',
    physical: false, modeled: false,
  },
};

// Source profiles: evidence class + expected delivery cadence. Cadence is a
// freshness yardstick, not a claim that data must arrive that often.
const SOURCE_PROFILES = {
  waqi: {
    class: 'in_situ_station', registryName: 'WAQI', expectedHours: 3,
    note: 'Aggregator of government stations; station identity and coordinates belong to the provider feed.',
  },
  openaq: {
    class: 'in_situ_station', registryName: 'OpenAQ', expectedHours: 6,
    note: 'Aggregator; may relay reference stations and low-cost sensors. Check station metadata per record.',
  },
  sensor_community: {
    class: 'in_situ_sensor', registryName: 'Sensor.Community', expectedHours: 2,
    note: 'Citizen low-cost sensors; calibration and siting are not certified.',
  },
  nasa_firms: {
    class: 'satellite_derived', registryName: 'NASA FIRMS', expectedHours: 24,
    note: 'Thermal-anomaly detections, not confirmed fires. Coordinates are detection centroids.',
  },
  sentinel_5p: {
    // Source-identity correction (Phase 11): stored sentinel_5p records are
    // CAMS via the Open-Meteo Air Quality API, NOT Sentinel-5P/TROPOMI
    // retrievals. Class corrected satellite_derived -> regional_model; the
    // source_type id is preserved for historical-record compatibility.
    class: 'regional_model', registryName: 'CAMS (via Open-Meteo AQ)', expectedHours: 30,
    note: 'CAMS modeled AQ via Open-Meteo (not Sentinel-5P TROPOMI retrievals); regional model product at grid support.',
  },
  power: {
    class: 'regional_model', registryName: 'NASA POWER', expectedHours: 30,
    note: 'Reanalysis/assimilation product at regional grid support; not a station measurement.',
  },
  cams: {
    class: 'regional_model', registryName: 'CAMS', expectedHours: 24,
    note: 'Regional air-quality model output; not an observation.',
  },
  open_meteo: {
    class: 'nwp_forecast', registryName: 'Open-Meteo', expectedHours: 12,
    note: 'Forecast rows: the record timestamp is the target time, not an observation time.',
  },
  wapor: {
    class: 'field_observation', registryName: 'WaPOR', expectedHours: 24 * 10,
    note: 'FAO agro-hydrological model products at field support; model-derived.',
  },
  agri_field_index: {
    class: 'field_observation', registryName: null, expectedHours: 24 * 8,
    note: 'Field-level satellite index observations (e.g. NDVI); valid-pixel fraction limits usability.',
  },
  device: {
    class: 'in_situ_sensor', registryName: null, expectedHours: 1,
    note: 'PERN-deployed device readings; provenance column distinguishes measured from derived.',
  },
};

const LOCAL_SCOPES = new Set(['point', 'station', 'field']);
const SCOPE_SUPPORT = {
  point: { support: 'local', label: 'Point' },
  station: { support: 'local', label: 'Station' },
  field: { support: 'local', label: 'Field' },
  area: { support: 'area', label: 'Area' },
  raster: { support: 'area', label: 'Raster' },
  regional: { support: 'regional', label: 'Regional' },
  global: { support: 'global', label: 'Global' },
  unknown: { support: 'unknown', label: 'Unknown' },
};

function profileOf(sourceType) {
  return SOURCE_PROFILES[sourceType] || null;
}

/**
 * Classify one evidence record. The `is_simulated` flag always wins: a
 * simulated row is never classified as a measurement. A virtual-sensor row is
 * an estimate. Unknown sources stay unknown.
 */
function classifySource(record = {}) {
  const sourceType = String(record.source_type || 'unknown');
  const profile = profileOf(sourceType);
  const provenance = String(record.provenance || 'unknown').toLowerCase();
  const scope = String(record.geo_scope || 'unknown').toLowerCase();
  const reasons = [];

  let key = profile ? profile.class : 'unknown';
  if (!profile) reasons.push(`source_type "${sourceType}" is not in the evidence taxonomy`);
  if (record.virtual_sensor_id !== undefined && record.virtual_sensor_id !== null) {
    key = 'virtual_estimate';
    reasons.push('row belongs to a virtual sensor');
  }
  if (provenance === 'virtual' || provenance === 'estimated') {
    key = 'virtual_estimate';
    reasons.push(`provenance is "${provenance}"`);
  }
  if (provenance === 'forecast' && key !== 'nwp_forecast') {
    key = 'nwp_forecast';
    reasons.push('provenance is forecast: the timestamp is a target time');
  }
  if (record.is_simulated === true) {
    key = 'simulated';
    reasons.push('is_simulated is true');
  }
  const def = EVIDENCE_TAXONOMY[key];
  return {
    class: key,
    label: def.label,
    description: def.description,
    physical: def.physical,
    modeled: def.modeled,
    source_type: sourceType,
    geo_scope: scope,
    support: (SCOPE_SUPPORT[scope] || SCOPE_SUPPORT.unknown).support,
    provenance,
    is_simulated: record.is_simulated === true,
    reasons,
    note: profile ? profile.note : null,
  };
}

function supportOf(scope) {
  return (SCOPE_SUPPORT[String(scope || 'unknown').toLowerCase()] || SCOPE_SUPPORT.unknown);
}

function toChar(expr) {
  return `to_char(${expr}, 'YYYY-MM-DD"T"HH24:MI:SS')`;
}

function num(v) {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// Freshness from an observation age in hours. Unknown age is never "fresh".
function freshness(ageHours, expectedHours) {
  if (ageHours === null || ageHours === undefined || !Number.isFinite(ageHours)) {
    return {
      state: 'unknown', age_hours: null, expected_hours: expectedHours || null,
      note: 'No observation time is available; freshness cannot be claimed.',
    };
  }
  const expected = expectedHours || 24;
  const age = Math.max(0, ageHours);
  const state = age <= expected ? 'current' : age <= expected * 3 ? 'recent' : 'stale';
  return {
    state,
    age_hours: Math.round(age * 100) / 100,
    expected_hours: expected,
    note: state === 'stale'
      ? 'Newest record is older than three expected delivery intervals.'
      : null,
  };
}

function runtimeSnapshot() {
  try {
    const ingestion = require('./global-ingestion');
    const stats = ingestion.getStats();
    return {
      available: true,
      scheduler_running: stats.scheduler_running === true,
      last_run: stats.last_run || null,
      sources: stats.sources || {},
    };
  } catch (err) {
    return { available: false, error: err.message, scheduler_running: false, last_run: null, sources: {} };
  }
}

function registryLookup(registryRows) {
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const map = new Map();
  for (const row of registryRows || []) map.set(norm(row.name), row);
  return (profile) => (profile && profile.registryName ? map.get(norm(profile.registryName)) || null : null);
}

const HEALTH_SQL = `
  SELECT source_type,
         count(*)::int AS readings,
         count(*) FILTER (WHERE is_simulated)::int AS simulated,
         count(*) FILTER (WHERE provenance = 'unknown')::int AS unknown_provenance,
         count(*) FILTER (WHERE observed_at IS NOT NULL)::int AS with_observed_at,
         count(*) FILTER (WHERE retrieved_at IS NOT NULL)::int AS with_retrieved_at,
         count(*) FILTER (WHERE latitude IS NOT NULL AND longitude IS NOT NULL)::int AS with_coordinates,
         count(*) FILTER (WHERE station_id IS NOT NULL OR station_name IS NOT NULL)::int AS with_station_identity,
         count(DISTINCT station_id)::int AS distinct_stations,
         count(*) FILTER (WHERE geo_scope = 'unknown')::int AS unknown_scope,
         ${toChar('min(timestamp)')} AS first_at,
         ${toChar('max(timestamp)')} AS last_at,
         ${toChar('max(observed_at)')} AS last_observed_at,
         ${toChar('max(retrieved_at)')} AS last_retrieved_at,
         EXTRACT(EPOCH FROM (now() - max(observed_at)))::float8 / 3600 AS observed_age_hours,
         EXTRACT(EPOCH FROM (now() - max(retrieved_at)))::float8 / 3600 AS retrieved_age_hours,
         EXTRACT(EPOCH FROM (now() - max(timestamp)))::float8 / 3600 AS timestamp_age_hours,
         array_agg(DISTINCT geo_scope) AS scopes,
         array_agg(DISTINCT provenance) AS provenances
  FROM external_readings
  GROUP BY source_type
  ORDER BY source_type`;

const REGISTRY_SQL = `SELECT id, name, type, country, active, ${toChar('last_fetch')} AS last_fetch
  FROM global_data_sources ORDER BY id`;

/**
 * Per-source health combining persisted evidence, the source registry and
 * (when available) the ingestion engine's runtime state.
 */
async function sourceHealth({ query = (text, params) => pool.query(text, params), runtime = runtimeSnapshot() } = {}) {
  const [{ rows }, registry, deviceRows] = await Promise.all([
    query(HEALTH_SQL),
    query(REGISTRY_SQL).then((r) => r.rows || []).catch(() => []),
    query(`SELECT count(*)::int AS n, count(*) FILTER (WHERE provenance = 'measured')::int AS measured,
                  ${toChar('max(COALESCE(observed_at, recorded_at))')} AS last_at
           FROM device_readings`).then((r) => r.rows[0] || null).catch(() => null),
  ]);

  const registryFor = registryLookup(registry);
  const sources = (rows || []).map((row) => {
    const profile = profileOf(row.source_type);
    const scopes = (row.scopes || []).filter(Boolean).sort();
    const provenances = (row.provenances || []).filter(Boolean).sort();
    const cls = classifySource({
      source_type: row.source_type,
      geo_scope: scopes.length === 1 ? scopes[0] : 'unknown',
      provenance: provenances.length === 1 ? provenances[0] : 'unknown',
    });
    const reg = registryFor(profile);
    const rt = runtime && runtime.sources ? runtime.sources[row.source_type] : null;

    // Observation time is preferred; the record timestamp is a fallback only
    // with an explicit caveat; retrieval time never stands in for either.
    let timeBasis = 'none';
    let ageHours = null;
    if (row.with_observed_at > 0 && num(row.observed_age_hours) !== null) {
      timeBasis = 'observed_at';
      ageHours = num(row.observed_age_hours);
    } else if (profile?.class !== 'nwp_forecast' && num(row.timestamp_age_hours) !== null) {
      timeBasis = 'timestamp';
      ageHours = num(row.timestamp_age_hours);
    }
    const fresh = freshness(ageHours, profile?.expectedHours);
    if (timeBasis === 'timestamp') {
      fresh.note = [
        'Only the record timestamp is available; it may be an ingest time or an observation time and is not equivalent to observed_at.',
        fresh.note,
      ].filter(Boolean).join(' ');
    }
    const delivery = freshness(num(row.retrieved_age_hours), profile?.expectedHours);
    if (delivery.state === 'unknown') {
      delivery.note = 'No retrieval time is available; delivery freshness is unknown.';
    }
    const limitations = [];
    if (profile && !reg) limitations.push('No matching row in global_data_sources; provider availability is unknown from the registry.');
    if (row.with_observed_at === 0) limitations.push('No observed_at on any record: observation freshness is unknown.');
    if (row.with_station_identity === 0 && cls.support === 'local' && row.source_type !== 'device') {
      limitations.push('Local-support source without station identity: records are not attributable to a specific station.');
    }
    if (scopes.includes('unknown')) limitations.push('Some records have unknown spatial scope.');

    return {
      source_type: row.source_type,
      class: { key: cls.class, label: cls.label, physical: cls.physical, modeled: cls.modeled, note: cls.note },
      readings: row.readings,
      simulated: row.simulated,
      unknown_provenance: row.unknown_provenance,
      station_identity: {
        records: row.with_station_identity,
        distinct_stations: row.distinct_stations,
      },
      coordinates: { records: row.with_coordinates },
      scopes,
      provenances: (row.provenances || []).filter(Boolean).sort(),
      time: {
        basis: timeBasis,
        first_record_at: row.first_at || null,
        last_record_at: row.last_at || null,
        last_observed_at: row.last_observed_at || null,
        last_retrieved_at: row.last_retrieved_at || null,
      },
      freshness: fresh,
      delivery,
      availability: {
        persisted: row.readings > 0,
        registry_active: reg ? reg.active === true : null,
        registry_last_fetch: reg ? reg.last_fetch || null : null,
        runtime: rt ? {
          status: rt.status || 'unknown',
          configured: rt.configured,
          last_success: rt.last_success || null,
          consecutive_failures: rt.consecutive_failures || 0,
          last_error: rt.last_error || null,
          last_error_kind: rt.kind || null,
          fresh: rt.fresh === true,
        } : null,
      },
      limitations,
    };
  });

  const registryUnmatched = registry.filter((r) => !Object.values(SOURCE_PROFILES)
    .some((p) => p.registryName && p.registryName.toLowerCase().replace(/[^a-z0-9]/g, '') === String(r.name).toLowerCase().replace(/[^a-z0-9]/g, '')));

  return {
    kind: 'source_health',
    generated_at: new Date().toISOString(),
    sources,
    device_readings: deviceRows ? {
      records: deviceRows.n,
      measured: deviceRows.measured,
      last_at: deviceRows.last_at || null,
      note: 'Device readings live in device_readings; provenance distinguishes measured from derived.',
    } : null,
    registry: {
      rows: registry.length,
      unmatched: registryUnmatched.map((r) => ({ name: r.name, type: r.type, active: r.active })),
      note: 'Registry last_fetch is a fetch time, never an observation time.',
    },
    runtime: {
      available: !!(runtime && runtime.available),
      scheduler_running: !!(runtime && runtime.scheduler_running),
      last_run: (runtime && runtime.last_run) || null,
      error: (runtime && runtime.error) || null,
      note: runtime && runtime.available
        ? 'Runtime state comes from the ingestion engine of this process; an empty registry means the scheduler has not started here.'
        : 'Ingestion runtime state is unavailable in this process; only persisted evidence and the registry are reported.',
    },
    limitations: [
      'Freshness describes data availability, not measurement accuracy.',
      'A source with many rows can still be stale: counts and freshness are separate fields.',
      'Retrieval time is delivery time and is never substituted for observation time.',
      'Absence of a runtime entry is not evidence that a provider is down.',
    ],
  };
}

const AUDIT_SQL = `
  SELECT source_type,
         count(*)::int AS n,
         count(*) FILTER (WHERE observed_at IS NULL)::int AS missing_observed_at,
         count(*) FILTER (WHERE retrieved_at IS NULL)::int AS missing_retrieved_at,
         count(*) FILTER (WHERE provenance IS NULL OR provenance = 'unknown')::int AS unknown_provenance,
         count(*) FILTER (WHERE is_simulated)::int AS simulated,
         count(*) FILTER (WHERE latitude IS NULL OR longitude IS NULL)::int AS missing_coordinates,
         count(*) FILTER (WHERE latitude IS NOT NULL AND longitude IS NOT NULL
           AND (latitude < -90 OR latitude > 90 OR longitude < -180 OR longitude > 180
                OR (latitude = 0 AND longitude = 0)))::int AS invalid_coordinates,
         count(*) FILTER (WHERE geo_scope IS NULL OR geo_scope = 'unknown')::int AS unknown_scope,
         count(*) FILTER (WHERE observed_at > now() + interval '1 day')::int AS future_observed_at,
         count(*) FILTER (WHERE parameters ?| ARRAY['acq_date','acq_time','timestamp','observed_at','date','time'])::int AS temporal_fields_in_parameters,
         count(*) FILTER (WHERE observed_at IS NULL AND retrieved_at IS NULL)::int AS no_time_metadata
  FROM external_readings
  GROUP BY source_type
  ORDER BY source_type`;

const DUPLICATE_SQL = `
  SELECT source_type, COALESCE(station_id, '') AS station_key,
         ${toChar('COALESCE(observed_at, timestamp)')} AS key_time,
         count(*)::int AS n, min(id)::int AS min_id, max(id)::int AS max_id
  FROM external_readings
  GROUP BY source_type, COALESCE(station_id, ''), COALESCE(observed_at, timestamp)
  HAVING count(*) > 1
  ORDER BY n DESC, source_type
  LIMIT 50`;

const ISSUE_RULES = [
  { code: 'invalid_coordinates', severity: 'critical', note: 'Coordinates out of range or Null Island: geolocation is not usable.' },
  { code: 'future_observed_at', severity: 'critical', note: 'observed_at is in the future: a forecast target may have been stored as an observation.' },
  { code: 'temporal_fields_in_parameters', severity: 'warning', note: 'Temporal fields (e.g. acq_date) are present in parameters; the evidence layer filters them so they are never served as measurements.' },
  { code: 'unknown_provenance', severity: 'warning', note: 'provenance is unknown: the record cannot be labelled measured/modeled/forecast.' },
  { code: 'missing_observed_at', severity: 'warning', note: 'No observation time: only the record timestamp is available (not equivalent).' },
  { code: 'no_time_metadata', severity: 'warning', note: 'Neither observation nor retrieval time is stored.' },
  { code: 'unknown_scope', severity: 'warning', note: 'Spatial scope unknown: the record cannot be placed in the point/regional/global hierarchy.' },
  { code: 'missing_retrieved_at', severity: 'info', note: 'No retrieval time: delivery latency is unknown.' },
  { code: 'missing_coordinates', severity: 'info', note: 'No coordinates: the record cannot appear on a map.' },
  { code: 'simulated', severity: 'info', note: 'Simulated rows are labelled; they must never be presented as observations.' },
];

/**
 * Provenance audit: metadata completeness and integrity per source.
 * Read-only; duplicates are grouped and reported with their id ranges.
 */
async function provenanceAudit({ query = (text, params) => pool.query(text, params) } = {}) {
  const [{ rows }, dup] = await Promise.all([query(AUDIT_SQL), query(DUPLICATE_SQL)]);
  const duplicates = (dup.rows || []).map((r) => ({
    source_type: r.source_type,
    station: r.station_key || null,
    time: r.key_time || null,
    records: r.n,
    id_range: [r.min_id, r.max_id],
  }));

  const sources = (rows || []).map((row) => {
    const issues = [];
    for (const rule of ISSUE_RULES) {
      const count = row[rule.code];
      if (count > 0) issues.push({ code: rule.code, severity: rule.severity, count, note: rule.note });
    }
    const dupGroups = duplicates.filter((d) => d.source_type === row.source_type);
    if (dupGroups.length) {
      issues.push({
        code: 'duplicate_records', severity: 'warning',
        count: dupGroups.reduce((s, d) => s + d.records, 0),
        groups: dupGroups.length,
        note: 'Same source, station and effective time repeated. May be provider reposts or true duplicates; flagged, never deleted.',
      });
    }
    return { source_type: row.source_type, records: row.n, issues };
  });

  const bySeverity = { critical: 0, warning: 0, info: 0 };
  for (const s of sources) for (const i of s.issues) bySeverity[i.severity] += i.count;

  return {
    kind: 'provenance_audit',
    generated_at: new Date().toISOString(),
    sources,
    duplicate_groups: duplicates,
    summary: {
      sources: sources.length,
      records: (rows || []).reduce((s, r) => s + r.n, 0),
      by_severity: bySeverity,
      duplicate_groups: duplicates.length,
    },
    limitations: [
      'The audit is diagnostic only: it never modifies or deletes rows.',
      'Duplicate groups may be legitimate provider reposts; they are flagged, not resolved.',
      'A missing observed_at is not the same as a wrong timestamp: ingestion may only know retrieval time.',
      'Counts describe stored metadata, not measurement accuracy.',
    ],
  };
}

/**
 * High-level trust summary: evidence classes present and their record counts,
 * plus registry/runtime availability. No composite score is produced.
 */
async function trustSummary({ query = (text, params) => pool.query(text, params), runtime = runtimeSnapshot() } = {}) {
  const health = await sourceHealth({ query, runtime });
  const byClass = {};
  for (const s of health.sources) {
    const key = s.class.key;
    if (!byClass[key]) byClass[key] = { class: key, label: s.class.label, sources: 0, records: 0 };
    byClass[key].sources += 1;
    byClass[key].records += s.readings;
  }
  return {
    kind: 'evidence_trust_summary',
    generated_at: health.generated_at,
    taxonomy: EVIDENCE_TAXONOMY,
    by_class: byClass,
    sources: health.sources.map((s) => ({
      source_type: s.source_type,
      class: s.class,
      readings: s.readings,
      scopes: s.scopes,
      freshness: s.freshness,
      simulated: s.simulated,
    })),
    totals: {
      sources: health.sources.length,
      records: health.sources.reduce((n, s) => n + s.readings, 0),
      simulated: health.sources.reduce((n, s) => n + s.simulated, 0),
      unknown_provenance: health.sources.reduce((n, s) => n + s.unknown_provenance, 0),
    },
    registry: health.registry,
    runtime: health.runtime,
    limitations: health.limitations,
  };
}

// ---- Provider evidence audit (W7, Phase 9) ----
// Per-source credential/availability classification. Credential *values* are
// never read into the output — only presence (non-empty) is reported.
// Rule: credential present -> configured (a probe result may be attached by
// the caller); credential absent -> 'unavailable_missing_credential' and NO
// probe is ever claimed for that source. Keyless sources are
// 'configured_keyless'. Persisted counts/freshness, when a health snapshot
// is supplied, describe stored rows only — they never upgrade an
// unconfigured source to "available".
const PROVIDER_CREDENTIALS = {
  waqi: { credentialEnv: 'WAQI_API_KEY', requiresCredential: true, skipWhenUnconfigured: false,
    note: 'Adapter simulates when unconfigured; the ingestion engine refuses to persist simulated rows, so absent credential = unavailable.' },
  openaq: { credentialEnv: 'OPENAQ_API_KEY', requiresCredential: true, skipWhenUnconfigured: true,
    note: 'Engine skips OpenAQ entirely when unconfigured (no synthetic rows are generated).' },
  sensor_community: { credentialEnv: null, requiresCredential: false, skipWhenUnconfigured: false, note: 'Keyless public citizen-sensor feed.' },
  nasa_firms: { credentialEnv: 'NASA_FIRMS_API_KEY', requiresCredential: true, skipWhenUnconfigured: false,
    note: 'Credentialed area API unavailable without NASA_FIRMS_API_KEY. The adapter also reports a keyless public-CSV fallback mode; this audit classifies the credentialed path only and does not treat the fallback as FIRMS credential evidence.' },
  sentinel_5p: { credentialEnv: null, requiresCredential: false, skipWhenUnconfigured: false,
    note: 'As wired, this is CAMS modeled AQ via Open-Meteo, not Sentinel-5P TROPOMI retrievals; no credential required for that mode.' },
  power: { credentialEnv: null, requiresCredential: false, skipWhenUnconfigured: false, note: 'Keyless NASA POWER API.' },
  cams: { credentialEnv: 'CAMS_API_KEY', requiresCredential: true, skipWhenUnconfigured: false,
    note: 'Adapter simulates when unconfigured; the ingestion engine refuses to persist simulated rows, so absent credential = unavailable.' },
  open_meteo: { credentialEnv: null, requiresCredential: false, skipWhenUnconfigured: false, note: 'Keyless NWP forecast API; rows are forecasts, not observations.' },
};

function providerEvidence({ env = process.env, health = null, runtime, probes = null } = {}) {
  const rt = runtime !== undefined ? runtime : runtimeSnapshot();
  const healthByType = new Map(((health && health.sources) || []).map((s) => [s.source_type, s]));
  const sources = Object.keys(PROVIDER_CREDENTIALS).map((sourceType) => {
    const cred = PROVIDER_CREDENTIALS[sourceType];
    const profile = SOURCE_PROFILES[sourceType] || null;
    const present = cred.credentialEnv ? Boolean(env && env[cred.credentialEnv]) : null;
    const configured = !cred.requiresCredential || present === true;
    const status = !configured
      ? 'unavailable_missing_credential'
      : (cred.requiresCredential ? 'configured_credential' : 'configured_keyless');
    // A probe may only be reported for a configured source. For an
    // unconfigured source any supplied probe is discarded, never echoed.
    let probe;
    if (!configured) {
      probe = { state: 'not_run', reason: `${cred.credentialEnv} is not set; no live probe was attempted and no data is claimed.` };
    } else if (probes && probes[sourceType]) {
      probe = { state: probes[sourceType].state || 'unknown', checked_at: probes[sourceType].checked_at || null, note: probes[sourceType].note || null, simulated: probes[sourceType].simulated === true };
    } else {
      probe = { state: 'not_run', reason: 'Configured, but no probe result was supplied for this audit; configuration only, not a live check.' };
    }
    const h = healthByType.get(sourceType) || null;
    const runtimeEntry = rt && rt.sources ? rt.sources[sourceType] : null;
    return {
      source_type: sourceType,
      registry_name: profile ? profile.registryName : null,
      evidence_class: profile ? profile.class : 'unknown',
      expected_hours: profile ? profile.expectedHours : null,
      credential: {
        env: cred.credentialEnv,
        required: cred.requiresCredential,
        present,
        skip_when_unconfigured: cred.skipWhenUnconfigured,
      },
      status,
      probe,
      persisted: h ? {
        readings: h.readings,
        simulated: h.simulated,
        freshness: h.freshness ? h.freshness.state : null,
        last_observed_at: (h.time && h.time.last_observed_at) || null,
        last_record_at: (h.time && h.time.last_record_at) || null,
        note: 'Persisted rows describe stored evidence only; they do not imply the provider is currently configured or reachable.',
      } : null,
      runtime: runtimeEntry ? {
        status: runtimeEntry.status || 'unknown',
        configured: runtimeEntry.configured,
        last_success: runtimeEntry.last_success || null,
        consecutive_failures: runtimeEntry.consecutive_failures || 0,
      } : null,
      note: cred.note,
    };
  });
  return {
    kind: 'provider_evidence',
    generated_at: new Date().toISOString(),
    sources,
    runtime: {
      available: Boolean(rt && rt.available),
      scheduler_running: Boolean(rt && rt.scheduler_running),
      last_run: (rt && rt.last_run) || null,
      note: 'Runtime state is per-process: absence of an entry is not evidence a provider is down.',
    },
    limitations: [
      'Credential presence is reported by environment-variable name only; values are never exposed.',
      'A configured source without a probe result has not been live-checked by this audit.',
      'Unconfigured WAQI/CAMS/FIRMS are reported unavailable with no probe attempted, per audit rules.',
      'Persisted-row freshness and current provider availability are separate facts and are reported separately.',
    ],
  };
}

module.exports = {
  EVIDENCE_TAXONOMY,
  SOURCE_PROFILES,
  SCOPE_SUPPORT,
  LOCAL_SCOPES,
  classifySource,
  supportOf,
  freshness,
  sourceHealth,
  provenanceAudit,
  trustSummary,
  runtimeSnapshot,
  PROVIDER_CREDENTIALS,
  providerEvidence,
};
