// Cross-domain environmental investigation.
//
// Connects what the product already stores - observations, source metadata,
// map features and field records - into one inspectable bundle for a location
// and time window:
//
//   context      which domains (air, weather, land, water, agriculture) have
//                evidence near the point, with what spatial support and class;
//   alignment    whether two domain series may be compared at all (geo support,
//                temporal overlap, stated units) - refusal is a result;
//   series       per-domain profiles: coverage, missing-data analysis,
//                distribution and a split-half change test;
//   features     mapped events in the area (unverified detections stay labeled);
//   findings     deterministic, evidence-grounded statements. Every number in
//                a finding appears in its evidence array, enforced by the same
//                guard the interpretation service uses.
//
// Honesty rules: no domain is invented from absence; different spatial
// supports are never merged into one number; correlation is never causation;
// cross-scale association requires an explicit flag and stays labeled.

const analytics = require('./environmental-analytics');
const evidence = require('./environmental-evidence');
const interpretation = require('./environmental-interpretation');
const sourceTrust = require('./source-trust');
const missingData = require('./missing-data');
const { pool } = require('../models/connection');

const INVESTIGATION_VERSION = '1.0.0';
const BRIEF_VERSION = '1.0.0';
const SUPPORTED_EVENT_SOURCES = ['nasa_firms'];
const DOMAINS = ['air', 'weather', 'land', 'water', 'agriculture'];
const DEFAULT_RADIUS_KM = 25;
const MAX_RADIUS_KM = 200;
const CONTEXT_ROW_LIMIT = 5000;
const SERIES_ROW_LIMIT = 2000;
const MAX_SERIES = 6;
const MAX_ASSOCIATIONS = 5;
const MIN_CHANGE_N = 6; // total valid points for a split-half change test
const MIN_CHANGE_SIDE = 3;

// Parameter -> domain(s). A parameter can serve more than one domain (NDVI is
// both a land-cover and an agricultural signal); each domain count is
// independent and nothing is double-counted inside one domain.
const PARAMETER_DOMAINS = {
  pm25: ['air'], pm10: ['air'], no2: ['air'], so2: ['air'], o3: ['air'], co: ['air'],
  aqi: ['air'], aerosol_index: ['air'], ch4: ['air'], black_carbon: ['air'], dust: ['air'],
  temperature: ['weather'], temperature_max: ['weather'], temperature_min: ['weather'],
  humidity: ['weather'], pressure: ['weather'], wind: ['weather'], wind_speed: ['weather'],
  wind_direction: ['weather'], precipitation: ['weather'], precipitation_today: ['weather'],
  dew_point: ['weather'], solar_radiation: ['weather'], cloud_cover: ['weather'], visibility: ['weather'],
  ndvi: ['land', 'agriculture'], evi: ['land', 'agriculture'], savi: ['land', 'agriculture'],
  lai: ['land', 'agriculture'], land_cover: ['land'],
  soil_moisture: ['water', 'agriculture'], aeti: ['water'], et: ['water'], rsm: ['water', 'agriculture'],
  discharge: ['water'], water_level: ['water'],
};

function domainsOfParameter(param) {
  return PARAMETER_DOMAINS[String(param || '').toLowerCase()] || [];
}

function badRequest(message) {
  const e = new Error(message);
  e.status = 400;
  return e;
}

function haversineKm(a, b) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

function bboxAround(lat, lon, radiusKm) {
  const dLat = radiusKm / 111.32;
  const cos = Math.max(0.01, Math.cos((lat * Math.PI) / 180));
  const dLon = radiusKm / (111.32 * cos);
  return {
    minLat: Math.max(-90, lat - dLat),
    maxLat: Math.min(90, lat + dLat),
    minLng: Math.max(-180, lon - dLon),
    maxLng: Math.min(180, lon + dLon),
  };
}

function validateScope({ lat, lon, radiusKm }) {
  const la = Number(lat);
  const lo = Number(lon);
  const r = radiusKm === undefined || radiusKm === null || radiusKm === '' ? DEFAULT_RADIUS_KM : Number(radiusKm);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) throw badRequest('lat and lon are required numbers');
  if (la < -90 || la > 90 || lo < -180 || lo > 180) throw badRequest('lat must be in [-90, 90] and lon in [-180, 180]');
  if (!Number.isFinite(r) || r <= 0 || r > MAX_RADIUS_KM) throw badRequest(`radius_km must be in (0, ${MAX_RADIUS_KM}]`);
  return { lat: la, lon: lo, radiusKm: r };
}

function parseWindow(from, to) {
  const f = from ? analytics.parseTs(from) : null;
  const t = to ? analytics.parseTs(to) : null;
  if (from && !f) throw badRequest('from must be an ISO date/time');
  if (to && !t) throw badRequest('to must be an ISO date/time');
  if (f && t && f > t) throw badRequest('from must be <= to');
  return { from: f, to: t };
}

function parseDomains(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const list = String(raw).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const bad = list.filter((d) => !DOMAINS.includes(d));
  if (bad.length) throw badRequest(`unknown domain(s): ${bad.join(', ')}; choose from ${DOMAINS.join(', ')}`);
  return list.length ? [...new Set(list)] : null;
}

// ---------------------------------------------------------------------------
// Field association (read-only geometry, never a sensor claim)
// ---------------------------------------------------------------------------

function pointInRing(ring, lon, lat) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function pointInGeometry(geom, lon, lat) {
  if (!geom || !geom.type) return false;
  if (geom.type === 'Feature') return pointInGeometry(geom.geometry, lon, lat);
  const polys = geom.type === 'Polygon' ? [geom.coordinates]
    : geom.type === 'MultiPolygon' ? geom.coordinates
      : null;
  if (!polys) return false;
  for (const poly of polys) {
    if (!Array.isArray(poly) || !poly.length) continue;
    // Outer ring contains and no hole contains (GeoJSON ring order: outer first).
    if (pointInRing(poly[0], lon, lat) && !poly.slice(1).some((hole) => pointInRing(hole, lon, lat))) return true;
  }
  return false;
}

async function fieldsAtPoint(lat, lon) {
  try {
    const { rows } = await pool.query('SELECT id, name, crop_type, boundary_geojson FROM agri_fields ORDER BY id');
    return rows.filter((r) => pointInGeometry(r.boundary_geojson, lon, lat))
      .map((r) => ({ field_id: r.id, name: r.name, crop_type: r.crop_type, association: 'stored field boundary contains the requested point' }));
  } catch {
    return [];
  }
}

async function fieldEvidence(fieldIds, from, to) {
  if (!fieldIds.length) return [];
  const out = [];
  const fromSql = from ? analytics.toSqlNaive(from) : null;
  const toSql = to ? analytics.toSqlNaive(to) : null;
  try {
    const idx = await pool.query(
      `SELECT field_id, index_type, count(*)::int AS n,
              to_char(min(observed_at), 'YYYY-MM-DD"T"HH24:MI:SS') AS first_at,
              to_char(max(observed_at), 'YYYY-MM-DD"T"HH24:MI:SS') AS last_at,
              avg(mean_value)::float8 AS mean_value
       FROM agri_field_index_observations
       WHERE field_id = ANY($1)
         AND ($2::timestamp IS NULL OR observed_at >= $2::timestamp)
         AND ($3::timestamp IS NULL OR observed_at <= $3::timestamp)
       GROUP BY field_id, index_type ORDER BY field_id, index_type`,
      [fieldIds, fromSql, toSql]
    );
    for (const r of idx.rows) {
      out.push({
        source_type: 'agri_field_index', variable: r.index_type, domain_hint: ['agriculture', 'land'],
        field_id: r.field_id, n: r.n, first_at: r.first_at, last_at: r.last_at,
        mean_value: r.mean_value === null ? null : Number(r.mean_value), table: 'agri_field_index_observations',
      });
    }
  } catch { /* field index table unavailable: report no field evidence, never invent it */ }
  try {
    const wapor = await pool.query(
      `SELECT field_id, product_variable, measure_unit, count(*)::int AS n,
              to_char(min(period_start), 'YYYY-MM-DD"T"HH24:MI:SS') AS first_at,
              to_char(max(period_end), 'YYYY-MM-DD"T"HH24:MI:SS') AS last_at,
              avg(mean_value)::float8 AS mean_value
       FROM agri_wapor_observations
       WHERE field_id = ANY($1) AND mean_value IS NOT NULL
         AND ($2::timestamp IS NULL OR period_end >= $2::timestamp)
         AND ($3::timestamp IS NULL OR period_start <= $3::timestamp)
       GROUP BY field_id, product_variable, measure_unit ORDER BY field_id, product_variable`,
      [fieldIds, fromSql, toSql]
    );
    for (const r of wapor.rows) {
      out.push({
        source_type: 'wapor', variable: r.product_variable, domain_hint: ['water', 'agriculture'],
        field_id: r.field_id, n: r.n, first_at: r.first_at, last_at: r.last_at,
        mean_value: r.mean_value === null ? null : Number(r.mean_value), unit: r.measure_unit,
        table: 'agri_wapor_observations',
      });
    }
  } catch { /* WaPOR table unavailable: honest empty */ }
  return out;
}

// ---------------------------------------------------------------------------
// Alignment gating
// ---------------------------------------------------------------------------

/**
 * Decide whether two evidence series may be compared.
 * Geo support must match (local/area/regional/global) unless explicitly
 * allowed; time ranges must overlap; both sides must carry a stated unit.
 * Returns every check with its reason - a refusal is a documented result.
 */
function alignmentGate({ aScopes = [], bScopes = [], aRange = {}, bRange = {}, aUnit = null, bUnit = null, allowCrossScale = false, minOverlapMs = 3600000, requireUnits = true } = {}) {
  const supportsOf = (scopes) => new Set((scopes.length ? scopes : ['unknown']).map((s) => evidenceSupport(s)));
  const a = supportsOf(aScopes);
  const b = supportsOf(bScopes);
  const checks = {};

  if (a.has('unknown') || b.has('unknown')) {
    checks.geo = { ok: false, reason: 'scope_unknown', detail: 'Spatial support is unknown for at least one side.' };
  } else {
    const shared = [...a].filter((s) => b.has(s));
    if (shared.length) {
      checks.geo = { ok: true, support: shared[0], a_supports: [...a], b_supports: [...b] };
    } else if (allowCrossScale) {
      checks.geo = {
        ok: true, support: 'cross_scale', exploratory: true,
        reason: `supports differ (${[...a].join('/')} vs ${[...b].join('/')})`,
        a_supports: [...a], b_supports: [...b],
      };
    } else {
      checks.geo = {
        ok: false, reason: 'cross_scale_support_mismatch',
        detail: `supports differ (${[...a].join('/')} vs ${[...b].join('/')}); pass allow_cross_scale=true for a labelled exploratory comparison`,
        a_supports: [...a], b_supports: [...b],
      };
    }
  }

  const aStart = aRange.start ? analytics.parseTs(aRange.start) : null;
  const aEnd = aRange.end ? analytics.parseTs(aRange.end) : null;
  const bStart = bRange.start ? analytics.parseTs(bRange.start) : null;
  const bEnd = bRange.end ? analytics.parseTs(bRange.end) : null;
  if (!aStart || !aEnd || !bStart || !bEnd) {
    checks.time = { ok: true, state: 'unknown', overlap_ms: null, detail: 'One side has no bounded time range; overlap cannot be proven.' };
  } else {
    const overlap = Math.min(aEnd, bEnd) - Math.max(aStart, bStart);
    checks.time = overlap >= minOverlapMs
      ? { ok: true, state: 'overlap', overlap_ms: overlap }
      : { ok: false, state: 'no_overlap', overlap_ms: Math.max(0, overlap), reason: 'no_temporal_overlap' };
  }

  if (!requireUnits) {
    checks.unit = { ok: true, state: 'not_applicable', detail: 'Context alignment only; units are gated when a statistical comparison is attempted.' };
  } else if (!aUnit || !bUnit) {
    checks.unit = { ok: false, reason: 'unit_missing', detail: 'Both sides need a stated unit for a numeric association.' };
  } else {
    checks.unit = { ok: true, a_unit: aUnit, b_unit: bUnit };
  }

  const aligned = Object.values(checks).every((c) => c.ok);
  const reasons = Object.entries(checks).filter(([, c]) => !c.ok).map(([k, c]) => `${k}:${c.reason || 'not_aligned'}`);
  return { aligned, checks, reasons };
}

function evidenceSupport(scope) {
  const s = String(scope || 'unknown').toLowerCase();
  if (['point', 'station', 'field'].includes(s)) return 'local';
  if (['area', 'raster'].includes(s)) return 'area';
  if (s === 'regional') return 'regional';
  if (s === 'global') return 'global';
  return 'unknown';
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

function recordDomains(parameters) {
  const set = new Set();
  for (const key of Object.keys(parameters || {})) for (const d of domainsOfParameter(key)) set.add(d);
  return [...set];
}

function summarizeGroups(entries) {
  const byDomain = new Map();
  for (const e of entries) {
    for (const domain of e.domains) {
      if (!byDomain.has(domain)) byDomain.set(domain, []);
      byDomain.get(domain).push(e);
    }
  }
  return byDomain;
}

function groupSummary(domain, list) {
  const sources = new Map();
  for (const e of list) {
    const key = e.source_type;
    if (!sources.has(key)) sources.set(key, { source_type: key, class: e.class.key, records: 0, variables: new Set(), scopes: new Set() });
    const g = sources.get(key);
    g.records += 1;
    for (const v of e.variables) g.variables.add(v);
    g.scopes.add(e.geo_scope);
  }
  const times = list.map((e) => e.t).filter(Boolean).sort((a, b) => a - b);
  const classes = {};
  const variableCounts = {};
  for (const e of list) {
    classes[e.class.key] = (classes[e.class.key] || 0) + 1;
    for (const v of e.variables) variableCounts[v] = (variableCounts[v] || 0) + 1;
  }
  return {
    domain,
    available: true,
    records: list.length,
    sources: [...sources.values()].map((s) => ({ ...s, variables: [...s.variables].sort(), scopes: [...s.scopes].sort() })),
    variables: [...new Set(list.flatMap((e) => e.variables))].sort(),
    variable_counts: variableCounts,
    scopes: [...new Set(list.map((e) => e.geo_scope))].sort(),
    supports: [...new Set(list.map((e) => e.class.support))].sort(),
    class_mix: classes,
    time: {
      first_at: times.length ? analytics.toNaiveIso(times[0]) : null,
      last_at: times.length ? analytics.toNaiveIso(times[times.length - 1]) : null,
    },
  };
}

const CONTEXT_LIMITATIONS = [
  'Presence in the requested area does not make two sources comparable: spatial support is kept separate.',
  'Regional model output and satellite products are not point measurements, and Open-Meteo rows are forecasts, not observations.',
  'Absence of a domain in the window is not evidence that nothing happened there: providers may be unavailable or not ingested.',
  'Records without coordinates cannot be placed in the area and are not counted here.',
];

async function buildContext({ lat, lon, radiusKm, from, to, domains, allowCrossScale = false } = {}) {
  const center = validateScope({ lat, lon, radiusKm });
  const window = parseWindow(from, to);
  const wanted = parseDomains(domains);
  const bbox = bboxAround(center.lat, center.lon, center.radiusKm);

  const rows = await analytics.fetchExternalRecords({
    bbox, from: window.from, to: window.to, limit: CONTEXT_ROW_LIMIT,
  });
  let deviceRows = [];
  try {
    deviceRows = await interpretation.loadDeviceRows({
      since: window.from ? analytics.toNaiveIso(window.from) : null,
      until: window.to ? analytics.toNaiveIso(window.to) : null,
      bbox, limit: 500,
    });
  } catch { deviceRows = []; }

  const entries = [];
  let withoutParameters = 0;
  let simulatedExcluded = 0;
  let bboxOnly = 0;
  let withoutCoordinates = 0;

  for (const r of rows) {
    const vars = Object.keys(r.parameters || {});
    if (!vars.length) { withoutParameters++; continue; }
    if (r.is_simulated) { simulatedExcluded++; continue; }
    const domainsHit = recordDomains(r.parameters);
    if (!domainsHit.length) { withoutParameters++; continue; }
    let inRadius = null;
    if (Number.isFinite(r.latitude) && Number.isFinite(r.longitude)) {
      inRadius = haversineKm({ lat: center.lat, lon: center.lon }, { lat: r.latitude, lon: r.longitude }) <= center.radiusKm;
      if (!inRadius) bboxOnly++;
    } else {
      withoutCoordinates++;
    }
    entries.push({
      table: r.table, id: r.id, source_type: r.source_type, t: r.t, variables: vars,
      domains: domainsHit, geo_scope: r.geo_scope, latitude: r.latitude, longitude: r.longitude,
      station_id: r.station_id, provenance: r.provenance, is_simulated: r.is_simulated,
      class: sourceTrust.classifySource(r), in_radius: inRadius,
    });
  }
  for (const r of deviceRows) {
    const vars = Object.keys(r.parameters || {});
    const t = analytics.parseTs(r.time);
    if (!vars.length || !t) continue;
    if (r.is_simulated) { simulatedExcluded++; continue; }
    const domainsHit = recordDomains(r.parameters);
    if (!domainsHit.length) continue;
    entries.push({
      table: r.table, id: r.id, source_type: r.source_type, t, variables: vars,
      domains: domainsHit, geo_scope: r.geo_scope, latitude: r.latitude, longitude: r.longitude,
      station_id: r.station_id, provenance: r.provenance, is_simulated: r.is_simulated,
      class: sourceTrust.classifySource({ ...r, source_type: 'device' }), in_radius: null,
    });
  }

  const fields = await fieldsAtPoint(center.lat, center.lon);
  const fieldRows = await fieldEvidence(fields.map((f) => f.field_id), window.from, window.to);

  const byDomain = summarizeGroups(entries);
  const domainSummaries = [];
  for (const domain of DOMAINS) {
    if (wanted && !wanted.includes(domain)) continue;
    const list = byDomain.get(domain) || [];
    if (list.length) domainSummaries.push(groupSummary(domain, list));
    else {
      domainSummaries.push({
        domain, available: false, records: 0, sources: [], variables: [], scopes: [], supports: [], class_mix: {},
        time: { first_at: null, last_at: null },
        reason: `no persisted ${domain}-domain records with usable parameters in the requested area and window`,
      });
      const fieldHits = fieldRows.filter((f) => (f.domain_hint || []).includes(domain));
      if (fieldHits.length) {
        const last = domainSummaries[domainSummaries.length - 1];
        last.available = true;
        last.records = fieldHits.reduce((s, f) => s + f.n, 0);
        last.sources = fieldHits.map((f) => ({ source_type: f.source_type, class: 'field_observation', records: f.n, variables: [f.variable], scopes: ['field'] }));
        last.variables = [...new Set(fieldHits.map((f) => f.variable))].sort();
        last.variable_counts = Object.fromEntries(last.variables.map((v) => [v, fieldHits.filter((f) => f.variable === v).reduce((s, f) => s + f.n, 0)]));
        last.scopes = ['field'];
        last.supports = ['local'];
        last.class_mix = { field_observation: last.records };
        last.time = {
          first_at: fieldHits.map((f) => f.first_at).filter(Boolean).sort()[0] || null,
          last_at: fieldHits.map((f) => f.last_at).filter(Boolean).sort().pop() || null,
        };
        last.reason = 'field-level records associated through the stored field boundary; no external-reading records in this area';
      }
    }
  }

  const present = domainSummaries.filter((d) => d.available);
  const alignment = [];
  for (let i = 0; i < present.length; i++) {
    for (let j = i + 1; j < present.length; j++) {
      const a = present[i];
      const b = present[j];
      const gate = alignmentGate({
        aScopes: a.scopes, bScopes: b.scopes, aRange: a.time, bRange: b.time,
        allowCrossScale, requireUnits: false,
      });
      alignment.push({
        a: a.domain, b: b.domain,
        aligned: gate.aligned,
        geo: gate.checks.geo,
        time: gate.checks.time,
        reasons: gate.reasons,
      });
    }
  }

  return {
    kind: 'cross_domain_context',
    version: INVESTIGATION_VERSION,
    generated_at: new Date().toISOString(),
    request: {
      center: { lat: center.lat, lon: center.lon },
      radius_km: center.radiusKm,
      bbox,
      from: window.from ? analytics.toNaiveIso(window.from) : null,
      to: window.to ? analytics.toNaiveIso(window.to) : null,
      domains: wanted || DOMAINS,
      allow_cross_scale: allowCrossScale,
    },
    counts: {
      records: entries.length,
      sources: new Set(entries.map((e) => e.source_type)).size,
      bbox_only: bboxOnly,
      without_coordinates: withoutCoordinates,
      without_parameters: withoutParameters,
      simulated_excluded: simulatedExcluded,
    },
    domains: domainSummaries,
    present_domains: present.map((d) => d.domain),
    absent_domains: domainSummaries.filter((d) => !d.available).map((d) => d.domain),
    fields,
    alignment,
    limitations: [...CONTEXT_LIMITATIONS],
  };
}

// ---------------------------------------------------------------------------
// Series profiling
// ---------------------------------------------------------------------------

function pickVariable(domainSummary) {
  return Object.entries(domainSummary.variable_counts || {})
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || null;
}

function pickSource(domainSummary, variable) {
  return domainSummary.sources
    .filter((s) => s.variables.includes(variable))
    .sort((a, b) => b.records - a.records || a.source_type.localeCompare(b.source_type))[0]?.source_type || null;
}

function splitHalfChange(points, unit) {
  const valid = (points || []).filter((p) => p.t instanceof Date && Number.isFinite(p.value)).sort((a, b) => a.t - b.t);
  if (valid.length < MIN_CHANGE_N) {
    return {
      status: 'insufficient_data', reason: `change needs >= ${MIN_CHANGE_N} valid points; have ${valid.length}`,
      n: valid.length, before_mean: null, after_mean: null, delta: null, p: null, confidence_state: 'insufficient_evidence',
    };
  }
  const mid = Math.floor(valid.length / 2);
  const before = valid.slice(0, mid);
  const after = valid.slice(mid);
  if (before.length < MIN_CHANGE_SIDE || after.length < MIN_CHANGE_SIDE) {
    return {
      status: 'insufficient_data', reason: `each half needs >= ${MIN_CHANGE_SIDE} points`,
      n: valid.length, before_mean: null, after_mean: null, delta: null, p: null, confidence_state: 'insufficient_evidence',
    };
  }
  const a = before.map((p) => p.value);
  const b = after.map((p) => p.value);
  const test = analytics.welchTTest(a, b);
  const p = test ? test.p : null;
  return {
    status: 'ok',
    method: 'split_half_welch_t_test',
    n: valid.length,
    n_before: a.length,
    n_after: b.length,
    before_mean: analytics.mean(a),
    after_mean: analytics.mean(b),
    delta: analytics.mean(b) - analytics.mean(a),
    unit: unit || '',
    p,
    // Autocorrelated environmental series inflate significance: a significant
    // result is provisional, never a verified step change.
    confidence_state: p !== null && p < 0.05 ? 'provisional' : 'insufficient_evidence',
    limitations: [
      'Split-half comparison assumes independent samples; autocorrelated series inflate significance.',
      'A difference between halves is not a causal attribution.',
    ],
  };
}

async function profileSeries({ source, variable, domain, bbox, from, to, scopes }) {
  const { points, skipped } = await analytics.fetchExternalSeries({
    source, variable, bbox, from, to, limit: SERIES_ROW_LIMIT,
  });
  const unit = points.find((p) => p.unit)?.unit || '';
  const resolution = points.length ? analytics.inferResolution(points) : 'day';
  const coverage = points.length ? analytics.coverageStats(points, resolution) : null;
  const missing = missingData.analyzeMissingData(points, resolution);
  const dist = points.length ? analytics.distributionStats(points) : null;
  const change = splitHalfChange(points, unit);
  return {
    domain, source, variable, unit,
    n: points.length,
    skipped_records: skipped,
    scopes: scopes || [...new Set(points.map((p) => p.geo_scope))].sort(),
    provenance: [...new Set(points.map((p) => p.provenance))].sort(),
    resolution,
    first_at: points.length ? analytics.toNaiveIso(points[0].t) : null,
    last_at: points.length ? analytics.toNaiveIso(points[points.length - 1].t) : null,
    coverage,
    missing_data: {
      status: missing.status,
      completeness: missing.completeness,
      missing_frac: missing.missing_frac,
      gaps: missing.gaps.length,
      gap_count: missing.gap_count,
      longest_gap: missing.longest_gap,
      cadence: missing.cadence,
      limitations: missing.limitations.slice(0, 2),
    },
    distribution: dist && dist.status === 'ok' ? {
      status: dist.status, n: dist.n, mean: dist.mean, median: dist.median,
      sd: dist.sd, iqr: dist.iqr, min: dist.min, max: dist.max,
    } : { status: dist ? dist.status : 'no_data', reason: dist ? dist.reason : 'no points', value: null },
    change,
    evidence: analytics.evidenceOf(points, variable),
    points_for_association: points,
  };
}

// ---------------------------------------------------------------------------
// Grounded findings
// ---------------------------------------------------------------------------

function makeFinding(raw) {
  const guarded = interpretation.enforceEvidenceConsistency({
    finding: raw.finding,
    evidence: raw.evidence,
    context: raw.context || { geo: 'requested area', time: 'requested window' },
    method: raw.method,
    uncertainty: raw.uncertainty || { level: 'unknown', note: 'See limitations.' },
    limitations: raw.limitations || [],
    next_steps: raw.next_steps || [],
    confidence_state: raw.confidence_state,
    domain: raw.domain || 'cross',
    kind: raw.kind,
  });
  return { ...guarded.result, withheld: guarded.withheld, violations: guarded.violations };
}

function fmt(v) {
  if (!Number.isFinite(v)) return 'n/a';
  return Number.isInteger(v) ? String(v) : String(analytics.round(v, 2));
}

function ev(ref, value, unit, source, time) {
  const t = time instanceof Date ? analytics.toNaiveIso(time) : (time || null);
  return { ref, value, unit: unit || '', source: source || 'persisted evidence', time: t };
}

function domainFindings(context) {
  const out = [];
  for (const d of context.domains.filter((x) => x.available)) {
    const n = d.records;
    const s = d.sources.length;
    out.push(makeFinding({
      kind: 'domain_presence', domain: d.domain, confidence_state: 'verified',
      finding: `${d.domain[0].toUpperCase()}${d.domain.slice(1)}-domain evidence is present: ${fmt(n)} records from ${fmt(s)} source(s).`,
      evidence: [
        ev('external_readings/sensor_readings (domain count)', n, 'records', d.sources.map((x) => x.source_type).join('+'), d.time.last_at),
        ev('distinct sources', s, 'sources', d.sources.map((x) => x.source_type).join('+'), d.time.last_at),
      ],
      method: 'count_of_persisted_evidence_grouped_by_domain',
      uncertainty: { level: s > 1 ? 'medium' : 'low', note: 'Counts describe stored evidence, not measurement accuracy.' },
      limitations: ['Presence is not agreement: sources keep their own spatial support and units.'],
    }));
  }
  if (!context.present_domains.length) {
    out.push(makeFinding({
      kind: 'no_evidence', domain: 'cross', confidence_state: 'insufficient_evidence',
      finding: 'No persisted environmental evidence with usable parameters was found for the requested area and window.',
      evidence: [],
      method: 'count_of_persisted_evidence',
      uncertainty: { level: 'unknown', note: 'Absence of stored evidence is not evidence of absence in the environment.' },
      limitations: ['Providers may be unavailable, unconfigured or not ingested for this area.'],
      next_steps: ['Check source availability and ingestion status before drawing conclusions.'],
    }));
  }
  return out;
}

function seriesFindings(series) {
  const out = [];
  for (const s of series) {
    if (s.change.status === 'ok' && s.change.p !== null) {
      const before = analytics.round(s.change.before_mean, 2);
      const after = analytics.round(s.change.after_mean, 2);
      const p = analytics.round(s.change.p, 2);
      const unit = s.unit || 'value';
      out.push(makeFinding({
        kind: 'change', domain: s.domain, confidence_state: s.change.confidence_state,
        finding: `${s.variable} (${unit}) changed from ${fmt(before)} to ${fmt(after)} between the first and second half of the window (Welch p ${fmt(p)}).`,
        evidence: [
          ev(`${s.source} first-half mean`, before, unit, s.source, s.first_at),
          ev(`${s.source} second-half mean`, after, unit, s.source, s.last_at),
          ev('Welch two-sided p', p, 'p-value', s.source, s.last_at),
          ev('points before split', s.change.n_before, 'points', s.source, null),
          ev('points after split', s.change.n_after, 'points', s.source, null),
        ],
        method: 'split_half_welch_t_test',
        uncertainty: { level: s.change.confidence_state === 'provisional' ? 'medium' : 'high', note: 'Autocorrelation can inflate significance; this is not a causal attribution.' },
        limitations: s.change.limitations,
        next_steps: s.change.confidence_state === 'provisional' ? ['Inspect the underlying records before acting on the change.'] : [],
      }));
    }
    if (s.missing_data.status === 'ok' && s.missing_data.completeness < 1) {
      const pct = analytics.round(s.missing_data.completeness * 100, 1);
      const gaps = s.missing_data.gap_count;
      const longest = s.missing_data.longest_gap ? s.missing_data.longest_gap.buckets : 0;
      out.push(makeFinding({
        kind: 'data_quality', domain: s.domain, confidence_state: 'verified',
        finding: `${s.variable} coverage is ${fmt(pct)} percent at ${s.resolution} resolution with ${fmt(gaps)} gap run(s); the longest gap spans ${fmt(longest)} bucket(s).`,
        evidence: [
          ev(`${s.source} completeness`, pct, 'percent', s.source, s.last_at),
          ev('gap runs', gaps, 'gaps', s.source, null),
          ev('longest gap', longest, `buckets`, s.source, null),
        ],
        method: 'calendar_bucket_coverage',
        uncertainty: { level: 'low', note: 'Coverage counts buckets with a valid record; within-bucket density is not measured.' },
        limitations: ['An absent bucket may be a provider outage or a scheduled non-observation: the cause is not observable from the series.'],
      }));
    }
  }
  return out;
}

function associationFindings(associations) {
  const out = [];
  for (const a of associations) {
    if (a.status === 'refused') {
      out.push(makeFinding({
        kind: 'association', domain: 'cross', confidence_state: 'verified',
        finding: `${a.a} and ${a.b} evidence was not compared: ${a.reason_text}.`,
        evidence: [],
        method: 'alignment_gate',
        uncertainty: { level: 'unknown', note: 'A refusal is a documented result, not a missing value.' },
        limitations: ['Merging different spatial supports would produce a number that describes neither source.'],
      }));
      continue;
    }
    if (a.status !== 'ok') {
      out.push(makeFinding({
        kind: 'association', domain: 'cross', confidence_state: 'insufficient_evidence',
        finding: `${a.a} and ${a.b} series could not be associated: ${a.reason_text}.`,
        evidence: [],
        method: 'unit_and_time_gated_correlation',
        uncertainty: { level: 'high', note: 'Too few aligned pairs for a statistical association.' },
        limitations: a.limitations || [],
      }));
      continue;
    }
    const r = analytics.round(a.r, 2);
    const n = a.n_pairs;
    out.push(makeFinding({
      kind: 'association', domain: 'cross', confidence_state: 'provisional',
      finding: `${a.a} and ${a.b} series are statistically associated at ${a.resolution} resolution: Pearson r ${fmt(r)} over ${fmt(n)} aligned pairs.`,
      evidence: [
        ev('Pearson r', r, 'dimensionless', `${a.x_source}~${a.y_source}`, a.last_at),
        ev('aligned pairs', n, 'pairs', `${a.x_source}~${a.y_source}`, a.last_at),
      ],
      method: 'unit_and_time_gated_correlation',
      uncertainty: { level: 'high', note: 'Correlation does not establish causation, and shared seasonality can produce it.' },
      limitations: a.limitations || [],
      next_steps: ['Look for a mechanism and independent evidence before treating the association as meaningful.'],
    }));
  }
  return out;
}

function featureFindings(features, eventFocus = null) {
  if (!features.events.length) {
    if (!eventFocus) return [];
    return [makeFinding({
      kind: 'event_count', domain: 'events', confidence_state: 'insufficient_evidence',
      finding: `No persisted ${eventFocus} detections were found in the requested area and window.`,
      evidence: [],
      method: 'count_of_point_detections',
      uncertainty: { level: 'unknown', note: 'An empty event query is not proof that no events occurred.' },
      limitations: ['Satellite detections depend on overpass timing, cloud cover, and ingestion availability.'],
      next_steps: ['Check source availability and expand the time window if needed.'],
    })];
  }
  const n = features.events.length;
  return [makeFinding({
    kind: 'event_count', domain: 'events', confidence_state: 'verified',
    finding: `${features.source || eventFocus || 'nasa_firms'} thermal detections in the area: ${fmt(n)} (unverified satellite detections, not confirmed fires).`,
    evidence: [ev(`${features.source || 'nasa_firms'} detections`, n, 'detections', features.source || 'nasa_firms', features.events[0].observed_at || features.events[0].timestamp)],
    method: 'count_of_point_detections',
    uncertainty: { level: 'high', note: 'A thermal anomaly is not a confirmed fire; detections include industrial and other heat sources.' },
    limitations: ['Detections are satellite pixels/centroids, not incident perimeters.'],
  })];
}

// ---------------------------------------------------------------------------
// Investigation
// ---------------------------------------------------------------------------

/**
 * Full investigation bundle for a location and window. Every step degrades
 * honestly: an unavailable provider or table yields a documented gap, never a
 * fabricated series.
 */
function normalizeVariable(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const cleaned = String(raw).trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 64);
  if (!cleaned) throw badRequest('variable must be a parameter name');
  return cleaned;
}

function normalizeEventSource(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const cleaned = String(raw).trim().toLowerCase();
  if (!SUPPORTED_EVENT_SOURCES.includes(cleaned)) {
    throw badRequest(`unsupported event source: ${cleaned}; supported: ${SUPPORTED_EVENT_SOURCES.join(', ')}`);
  }
  return cleaned;
}

async function investigate({ lat, lon, radiusKm, from, to, domains, allowCrossScale = false, variable, event } = {}) {
  const variableFocus = normalizeVariable(variable);
  const eventFocus = normalizeEventSource(event);
  const context = await buildContext({ lat, lon, radiusKm, from, to, domains, allowCrossScale });
  const window = parseWindow(from, to);
  const bbox = context.request.bbox;

  // One representative series per present external domain (field-only domains
  // have no external_readings series and stay in the context).
  const series = [];
  const contextDomains = context.domains.filter((d) => d.available);
  const ranked = contextDomains
    .filter((d) => d.sources.some((s) => s.class !== 'field_observation'))
    .sort((a, b) => b.records - a.records)
    .slice(0, MAX_SERIES);
  for (const d of ranked) {
    // Variable-focused investigation: profile the requested variable when
    // the domain carries it; otherwise record an explicit
    // variable_not_present result instead of silently profiling another
    // variable in its place.
    let variable = pickVariable(d);
    if (variableFocus) {
      if ((d.variable_counts || {})[variableFocus]) {
        variable = variableFocus;
      } else {
        series.push({
          domain: d.domain, source: null, variable: variableFocus, status: 'variable_not_present',
          reason: `no persisted ${variableFocus} records for this domain in the requested area and window`,
          n: 0, limitations: ['A different variable was not substituted: the requested variable has no evidence here.'],
        });
        continue;
      }
    }
    const source = pickSource(d, variable);
    if (!variable || !source) continue;
    try {
      const profile = await profileSeries({
        source, variable, domain: d.domain, bbox, from: window.from, to: window.to, scopes: d.scopes,
      });
      if (profile.n > 0) series.push(profile);
    } catch (err) {
      series.push({
        domain: d.domain, source, variable, status: 'unavailable', reason: err.message,
        n: 0, limitations: ['Series could not be computed from persisted evidence.'],
      });
    }
  }

  const associations = [];
  for (let i = 0; i < series.length && associations.length < MAX_ASSOCIATIONS; i++) {
    for (let j = i + 1; j < series.length && associations.length < MAX_ASSOCIATIONS; j++) {
      const x = series[i];
      const y = series[j];
      if (x.domain === y.domain || !x.points_for_association || !y.points_for_association) continue;
      const gate = alignmentGate({
        aScopes: x.scopes, bScopes: y.scopes,
        aRange: { start: x.first_at, end: x.last_at }, bRange: { start: y.first_at, end: y.last_at },
        aUnit: x.unit || null, bUnit: y.unit || null,
        allowCrossScale,
      });
      const base = {
        a: x.domain, b: y.domain, x_source: x.source, y_source: y.source,
        x_variable: x.variable, y_variable: y.variable,
        gate: { aligned: gate.aligned, checks: gate.checks },
      };
      if (!gate.aligned) {
        associations.push({
          ...base, status: 'refused',
          reason_text: gate.reasons.join(', '),
          limitations: ['Cross-scale or unit-incompatible series are not merged into one correlation.'],
        });
        continue;
      }
      const resolution = x.resolution === y.resolution ? x.resolution : 'day';
      const cmp = analytics.correlateSeries({
        x: { points: x.points_for_association, variable: x.variable, source: x.source },
        y: { points: y.points_for_association, variable: y.variable, source: y.source },
        resolution,
      });
      if (cmp.status !== 'ok') {
        associations.push({
          ...base, status: cmp.status, reason_text: cmp.reason || cmp.status,
          limitations: cmp.limitations || [],
        });
        continue;
      }
      associations.push({
        ...base, status: 'ok', resolution, r: cmp.r, rho: cmp.rho, p: cmp.p,
        n_pairs: cmp.n_pairs, ci95: cmp.ci95, last_at: x.last_at,
        limitations: [...(cmp.limitations || []), 'Correlation does not establish causation.'],
      });
    }
  }

  let features = { source: eventFocus || 'nasa_firms', events: [], note: 'Mapped events are genuine point detections only.' };
  try {
    const events = await evidence.listEvents({
      source: eventFocus || 'nasa_firms',
      from: window.from ? analytics.toNaiveIso(window.from) : undefined,
      to: window.to ? analytics.toNaiveIso(window.to) : undefined,
      bbox,
      limit: 100,
    });
    features = {
      source: eventFocus || 'nasa_firms',
      events: events.map((e) => ({
        id: e.id, observed_at: e.observed_at, timestamp: e.timestamp,
        latitude: e.latitude, longitude: e.longitude,
        parameters: Object.fromEntries(Object.entries(e.parameters || {}).filter(([k]) => ['brightness', 'frp', 'confidence'].includes(k))),
      })),
      note: 'Thermal-anomaly detections (unverified), not confirmed fires.',
    };
  } catch (err) {
    features = { source: eventFocus || 'nasa_firms', events: [], error: err.message, note: 'Event list unavailable; empty is not "no fires".' };
  }

  const findings = [
    ...domainFindings(context),
    ...seriesFindings(series),
    ...associationFindings(associations),
    ...featureFindings(features, eventFocus),
  ];

  return {
    kind: 'environmental_investigation',
    version: INVESTIGATION_VERSION,
    generated_at: new Date().toISOString(),
    request: context.request,
    context,
    series: series.map(({ points_for_association, ...rest }) => rest),
    cross_domain: associations,
    features,
    event_intelligence: eventIntelligence({ features, series, cross_domain: associations, context }),
    findings,
    summary: {
      domains_present: context.present_domains,
      domains_absent: context.absent_domains,
      series_profiled: series.length,
      associations_evaluated: associations.length,
      findings: findings.length,
      findings_withheld: findings.filter((f) => f.withheld).length,
      by_confidence: findings.reduce((acc, f) => {
        acc[f.confidence_state] = (acc[f.confidence_state] || 0) + 1;
        return acc;
      }, {}),
    },
    limitations: [
      ...CONTEXT_LIMITATIONS,
      'Findings summarize persisted evidence with domain reference rules; they are not regulatory determinations.',
      'Statistical association is not causation, and split-half tests assume independent samples.',
      'No AI narrative is generated here: findings are deterministic and every number is traceable to its evidence array.',
    ],
    provenance_legend: sourceTrust.EVIDENCE_TAXONOMY,
  };
}

// ---------------------------------------------------------------------------
// Event intelligence (descriptive join only, never causal)
// ---------------------------------------------------------------------------

/**
 * Join mapped event detections with the profiled observation series from
 * the same investigation window. The join is temporal co-occurrence inside
 * one requested window: it records which profiled series (weather, air,
 * land, ...) were observed over the same period and whether their split-half
 * change test found a difference. It never attributes events to a cause,
 * never merges spatial supports, and says so explicitly.
 */
function eventIntelligence(inv) {
  const features = inv?.features || {};
  const series = Array.isArray(inv?.series) ? inv.series : [];
  const associations = Array.isArray(inv?.cross_domain) ? inv.cross_domain : [];
  const joined = series
    .filter((s) => s && s.n > 0)
    .map((s) => ({
      domain: s.domain,
      source: s.source,
      variable: s.variable,
      unit: s.unit || '',
      evidence_class_note: 'series profiled from persisted evidence in the same requested window',
      change: s.change?.status === 'ok' ? {
        before_mean: s.change.before_mean,
        after_mean: s.change.after_mean,
        delta: s.change.delta,
        p: s.change.p,
        unit: s.change.unit || s.unit || '',
      } : { status: s.change?.status || 'not_evaluated' },
      first_at: s.first_at,
      last_at: s.last_at,
      evidence_refs: Array.isArray(s.evidence) ? s.evidence.map((e) => e.ref).filter(Boolean) : [],
    }));
  const limitations = [
    'Co-occurrence in the same requested window is descriptive only; it does not establish that weather, air-quality or land observations caused, predicted or explain the detections.',
    'Event detections remain unverified satellite detections, not confirmed incidents, and retain their own spatial support.',
    'Associations between series stay alignment-gated; refused comparisons are listed, not merged.',
  ];
  if (features.error) {
    return {
      kind: 'event_intelligence', status: 'unavailable', source: features.source || 'nasa_firms',
      event_count: 0, relation: 'none', causal_claim: false,
      detail: `Event detections unavailable: ${features.error}. No event join can be made.`,
      joined_series: joined,
      associations_evaluated: associations.length,
      associations_refused: associations.filter((a) => a.status === 'refused').length,
      limitations,
    };
  }
  const noEvents = !Array.isArray(features.events) || features.events.length === 0;
  return {
    kind: 'event_intelligence',
    status: noEvents ? 'no_detections_in_window' : 'detections_present',
    source: features.source || 'nasa_firms',
    event_count: noEvents ? 0 : features.events.length,
    relation: 'descriptive_temporal_cooccurrence_only',
    causal_claim: false,
    detail: noEvents
      ? 'No detections were persisted in the requested area and window; absence of detections is not proof that no event occurred.'
      : 'Detections and profiled series share the requested window; only co-occurrence is reported.',
    joined_series: joined,
    associations_evaluated: associations.length,
    associations_refused: associations.filter((a) => a.status === 'refused').length,
    limitations,
  };
}

/**
 * Deterministic conversational investigation. Answers strictly from an
 * investigation bundle computed over persisted evidence: factual claims are
 * the bundle's own guarded findings. Causal, forecast and other unsupported
 * asks are refused explicitly instead of being narrated. No LLM is called.
 */
async function answerInvestigationQuestion({ question, ...scope } = {}) {
  if (!question || typeof question !== 'string' || question.trim().length < 3) {
    throw badRequest('question is required (min 3 characters)');
  }
  const q = question.trim().slice(0, 2000);
  const lower = q.toLowerCase();
  const refusals = [];
  if (/\b(caus(ed|e|al|ation)|why did|why is|responsible for|reason (for|behind))\b/.test(lower)) {
    refusals.push('Causal attribution: persisted observations can show co-occurrence and change, but they do not establish a cause. No causal claim is made.');
  }
  if (/\b(forecast|predict|prediction|will (it|pm|temperature|rain)|next (week|month|year))\b/.test(lower)) {
    refusals.push('Forecasting: this investigation describes persisted evidence only and does not forecast future values. Use the forecasting surfaces, which label model output as such.');
  }
  if (/\b(regulat(or|ion|ory)|legal|compliant|compliance|limit value|safe level)\b/.test(lower)) {
    refusals.push('Regulatory determination: the investigation does not issue compliance or safety determinations; findings are descriptive summaries of stored evidence.');
  }

  const inv = await investigate(scope);
  const brief = formatEnvironmentalBrief(inv);
  const findings = Array.isArray(inv.findings) ? inv.findings : [];
  const present = inv.context?.present_domains || [];
  const evidenceRefs = [...new Set(findings.flatMap((f) => (Array.isArray(f.evidence) ? f.evidence.map((e) => e.ref).filter(Boolean) : [])))];
  const uncertaintyLevels = [...new Set(findings.map((f) => f.uncertainty?.level).filter(Boolean))];

  let answer;
  let answered;
  if (!findings.length || !present.length) {
    answered = false;
    answer = 'I cannot characterize environmental conditions for the requested area and window from the available data: no usable persisted evidence was found there. This is an explicit inability statement, not an estimate.';
  } else {
    answered = true;
    const lines = findings.map((f) => `- [${f.confidence_state}] ${f.finding}`);
    answer = [
      'From persisted evidence in the requested area and window (deterministic findings; measured, satellite-derived, modelled and forecast classes are kept distinct in the sources):',
      ...lines,
      `Domains with evidence: ${present.join(', ')}.`.replace(/^- /, ''),
    ].join('\n');
  }

  const missing = brief.missing_information || [];
  if (missing.length) {
    answer += `\nMissing information (${missing.length} item(s)): ${missing.map((m) => m.detail).join(' ')}`;
  }
  if (uncertaintyLevels.length) {
    answer += `\nUncertainty levels present: ${uncertaintyLevels.join(', ')} (see finding-level notes; uncertainty is not a guarantee of accuracy).`;
  }
  if (refusals.length) answer += `\nNot answered: ${refusals.join(' ')}`;

  return {
    kind: 'conversational_investigation',
    version: INVESTIGATION_VERSION,
    generated_at: new Date().toISOString(),
    question: q,
    answered,
    answer,
    refusal_reasons: refusals,
    evidence_refs: evidenceRefs,
    findings,
    findings_withheld: findings.filter((f) => f.withheld).length,
    uncertainty_levels: uncertaintyLevels,
    missing_information: missing,
    event_intelligence: inv.event_intelligence || null,
    limitations: [
      'Answers are assembled deterministically from guarded findings over persisted evidence; no LLM narration is used and no number is introduced beyond the findings.',
      'Measured observations, satellite-derived products, regional models, external forecasts, internal predictions and virtual-sensor estimates are never presented interchangeably.',
      ...(inv.limitations || []),
    ],
    provenance: 'deterministic_from_persisted_evidence',
  };
}

// ---------------------------------------------------------------------------
// Structured environmental brief (pure formatter + async wrapper)
// ---------------------------------------------------------------------------

/**
 * Turn an investigation bundle into a structured, evidence-grounded
 * environmental brief containing:
 *   main_findings, supporting_observations, geo_time_coverage, sources,
 *   uncertainty, missing_information, limitations, next_steps.
 *
 * Pure function so it can be unit-tested deterministically without a DB.
 * Every factual finding keeps its evidence refs, confidence_state, and
 * withheld status. Missing domains, unavailable series, refused alignments,
 * and excluded simulated records are surfaced explicitly instead of omitted.
 */
function formatEnvironmentalBrief(inv) {
  const ctx = inv?.context || {};
  const req = inv?.request || {};
  const domains = Array.isArray(ctx.domains) ? ctx.domains : [];
  const allFindings = Array.isArray(inv?.findings) ? inv.findings : [];
  const allSeries = Array.isArray(inv?.series) ? inv.series : [];
  const associations = Array.isArray(inv?.cross_domain) ? inv.cross_domain : [];

  const mainFindings = allFindings.map((f) => ({
    kind: f.kind,
    domain: f.domain,
    finding: f.finding,
    confidence_state: f.confidence_state,
    uncertainty_level: f.uncertainty?.level || 'unknown',
    evidence_refs: Array.isArray(f.evidence) ? f.evidence.map((e) => e.ref).filter(Boolean) : [],
    evidence_count: Array.isArray(f.evidence) ? f.evidence.length : 0,
    withheld: Boolean(f.withheld),
    method: f.method,
  }));

  const supportingObservations = allSeries
    .filter((s) => s.n > 0)
    .map((s) => ({
      domain: s.domain,
      source: s.source,
      variable: s.variable,
      unit: s.unit || '',
      n: s.n,
      resolution: s.resolution,
      first_at: s.first_at,
      last_at: s.last_at,
      scopes: s.scopes || [],
      provenance: s.provenance || [],
      completeness: s.missing_data?.completeness ?? null,
      gap_count: s.missing_data?.gap_count ?? null,
      distribution: s.distribution?.status === 'ok' ? {
        mean: s.distribution.mean,
        median: s.distribution.median,
        min: s.distribution.min,
        max: s.distribution.max,
        sd: s.distribution.sd,
      } : null,
      evidence_refs: Array.isArray(s.evidence) ? s.evidence.map((e) => e.ref).filter(Boolean) : [],
    }));

  const sourceMap = new Map();
  for (const d of domains.filter((x) => x.available)) {
    for (const s of d.sources || []) {
      const existing = sourceMap.get(s.source_type) || {
        source_type: s.source_type,
        class: s.class,
        records: 0,
        domains: new Set(),
        variables: new Set(),
        scopes: new Set(),
      };
      existing.records += s.records || 0;
      existing.domains.add(d.domain);
      for (const v of s.variables || []) existing.variables.add(v);
      for (const sc of s.scopes || []) existing.scopes.add(sc);
      sourceMap.set(s.source_type, existing);
    }
  }
  const sources = [...sourceMap.values()].map((s) => ({
    source_type: s.source_type,
    class: s.class,
    records: s.records,
    domains: [...s.domains].sort(),
    variables: [...s.variables].sort(),
    scopes: [...s.scopes].sort(),
  })).sort((a, b) => b.records - a.records || a.source_type.localeCompare(b.source_type));

  const missingInformation = [];
  for (const d of domains.filter((x) => !x.available)) {
    missingInformation.push({
      kind: 'absent_domain',
      domain: d.domain,
      detail: d.reason || `No persisted ${d.domain} evidence in the requested area and window.`,
    });
  }
  for (const s of allSeries.filter((x) => x.status === 'variable_not_present' || x.status === 'unavailable')) {
    missingInformation.push({
      kind: s.status,
      domain: s.domain,
      variable: s.variable,
      detail: s.reason || `Series for ${s.variable} is unavailable.`,
    });
  }
  for (const a of associations.filter((x) => x.status === 'refused')) {
    missingInformation.push({
      kind: 'alignment_refused',
      domains: [a.a, a.b],
      detail: a.reason_text || 'Spatial or unit alignment refused.',
    });
  }
  if ((ctx.counts?.without_coordinates || 0) > 0) {
    missingInformation.push({
      kind: 'missing_coordinates',
      count: ctx.counts.without_coordinates,
      detail: `${ctx.counts.without_coordinates} record(s) lacked coordinates and could not be placed in the area.`,
    });
  }
  if ((ctx.counts?.simulated_excluded || 0) > 0) {
    missingInformation.push({
      kind: 'simulated_excluded',
      count: ctx.counts.simulated_excluded,
      detail: `${ctx.counts.simulated_excluded} simulated record(s) were excluded from evidence.`,
    });
  }
  if (inv?.features?.error) {
    missingInformation.push({
      kind: 'events_unavailable',
      source: inv.features.source || 'nasa_firms',
      detail: `Event detections unavailable: ${inv.features.error}.`,
    });
  }

  const timeValues = domains
    .flatMap((d) => [d.time?.first_at, d.time?.last_at])
    .filter(Boolean)
    .sort();
  const geoTimeCoverage = {
    center: req.center || null,
    radius_km: req.radius_km ?? null,
    bbox: req.bbox || null,
    requested_window: { from: req.from || null, to: req.to || null },
    observed_window: {
      first_at: timeValues[0] || null,
      last_at: timeValues[timeValues.length - 1] || null,
    },
    domains_present: ctx.present_domains || [],
    domains_absent: ctx.absent_domains || [],
    records_considered: ctx.counts?.records ?? 0,
    bbox_only_records: ctx.counts?.bbox_only ?? 0,
  };

  const uncertaintyCounts = allFindings.reduce((acc, f) => {
    const level = f.uncertainty?.level || 'unknown';
    acc[level] = (acc[level] || 0) + 1;
    return acc;
  }, {});
  const overallUncertainty = allFindings.length === 0
    ? 'unknown'
    : uncertaintyCounts.high || uncertaintyCounts.unknown
      ? 'high'
      : uncertaintyCounts.medium
        ? 'medium'
        : 'low';

  const confidenceSummary = inv?.summary?.by_confidence || allFindings.reduce((acc, f) => {
    acc[f.confidence_state] = (acc[f.confidence_state] || 0) + 1;
    return acc;
  }, {});

  const limitations = [...new Set([
    ...(Array.isArray(inv?.limitations) ? inv.limitations : []),
    ...(allFindings.filter((f) => f.withheld).length > 0
      ? ['One or more findings were withheld by the evidence-consistency guard and require inspection.']
      : []),
    ...(sources.length === 0
      ? ['No usable evidence was found; this brief cannot characterize environmental conditions for the requested area/window.']
      : []),
  ])];

  const nextSteps = [...new Set([
    ...allFindings.flatMap((f) => (Array.isArray(f.next_steps) ? f.next_steps : [])),
    ...(sources.length === 0 ? ['Check source availability and ingestion diagnostics before retrying.'] : []),
  ])];

  return {
    kind: 'environmental_brief',
    version: BRIEF_VERSION,
    generated_at: inv?.generated_at || new Date().toISOString(),
    request: req,
    status: sources.length === 0 ? 'insufficient_evidence' : (allFindings.some((f) => f.withheld) ? 'partial_withheld' : 'grounded'),
    main_findings: mainFindings,
    supporting_observations: supportingObservations,
    geo_time_coverage: geoTimeCoverage,
    sources,
    uncertainty: {
      overall: overallUncertainty,
      by_level: uncertaintyCounts,
      note: 'Derived deterministically from finding-level uncertainty; never a guarantee of measurement accuracy.',
    },
    missing_information: missingInformation,
    limitations,
    next_steps: nextSteps,
    confidence_summary: confidenceSummary,
    event_intelligence: inv?.event_intelligence || eventIntelligence(inv),
    provenance_legend: inv?.provenance_legend || sourceTrust.EVIDENCE_TAXONOMY,
  };
}

async function buildEnvironmentalBrief(options = {}) {
  const investigation = await investigate(options);
  return formatEnvironmentalBrief(investigation);
}

// ---------------------------------------------------------------------------
// W1 Area Intelligence profile (Phase 9): pure aggregation over an
// investigation bundle + request normalization for Explorer-style links.
// No new data is fetched or invented here: sections exist only for domains
// with persisted evidence, absent domains are availability notes only, and
// retrieval time is reported as null when the bundle does not carry it.
// ---------------------------------------------------------------------------

const PROFILE_VERSION = '1.0.0';
const KM_PER_DEGREE = 111.32;

function parseAreaDeepLink(area) {
  const parts = String(area).split(',').map((s) => s.trim()).filter((s) => s !== '');
  if (parts.length < 2 || parts.length > 3) throw badRequest('area must be "lat,lon" or "lat,lon,radius_km"');
  const [lat, lon, radiusKm] = parts.map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || (parts.length === 3 && !Number.isFinite(radiusKm))) {
    throw badRequest('area must be "lat,lon" or "lat,lon,radius_km" with numeric values');
  }
  return { lat, lon, radiusKm: parts.length === 3 ? radiusKm : undefined };
}

/**
 * Normalize an investigation request from query/body, accepting the
 * Explorer link spellings (lng=, r_deg= degrees) and the ?area= deep link
 * ("lat,lon[,radius_km]") in addition to lat/lon/radius_km. Explorer's
 * bare `r` is degrees and is deliberately NOT read as km: pass r_deg for
 * degrees or radius_km for kilometres. Throws badRequest (status 400).
 */
function normalizeProfileRequest(raw = {}) {
  const src = raw || {};
  let latV = src.lat;
  let lonV = src.lon ?? src.lng;
  let radiusV = src.radius_km ?? src.radiusKm ?? src.radius ?? src.r_km;
  if (src.area !== undefined && src.area !== null && String(src.area).trim() !== '') {
    const a = parseAreaDeepLink(src.area);
    if (latV === undefined || latV === null || latV === '') latV = a.lat;
    if (lonV === undefined || lonV === null || lonV === '') lonV = a.lon;
    if ((radiusV === undefined || radiusV === null || radiusV === '') && a.radiusKm !== undefined) radiusV = a.radiusKm;
  }
  if ((radiusV === undefined || radiusV === null || radiusV === '') && src.r_deg !== undefined && src.r_deg !== null && src.r_deg !== '') {
    const deg = Number(src.r_deg);
    if (!Number.isFinite(deg) || deg <= 0) throw badRequest('r_deg must be a positive number of degrees');
    radiusV = deg * KM_PER_DEGREE;
  }
  const scope = validateScope({ lat: latV, lon: lonV, radiusKm: radiusV });
  parseWindow(src.from || undefined, src.to || undefined);
  parseDomains(src.domains);
  const cross = src.allowCrossScale === true || src.allow_cross_scale === true
    || String(src.allow_cross_scale ?? src.allowCrossScale ?? '').toLowerCase() === 'true';
  return {
    lat: scope.lat, lon: scope.lon, radiusKm: scope.radiusKm,
    from: src.from || undefined, to: src.to || undefined,
    domains: src.domains || undefined,
    variable: src.variable || undefined, event: src.event || undefined,
    allowCrossScale: cross,
  };
}

function classLabel(key) {
  const t = sourceTrust.EVIDENCE_TAXONOMY[key];
  return t ? t.label : (sourceTrust.EVIDENCE_TAXONOMY.unknown?.label || 'Unknown provenance');
}

/** Pure: investigation bundle -> Area Intelligence profile sections. */
function formatAreaProfile(inv) {
  const brief = formatEnvironmentalBrief(inv);
  const ctx = inv?.context || {};
  const req = inv?.request || {};
  const series = Array.isArray(inv?.series) ? inv.series : [];
  const sections = (Array.isArray(ctx.domains) ? ctx.domains : [])
    .filter((d) => d.available)
    .map((d) => ({
      domain: d.domain,
      available: true,
      records: d.records ?? 0,
      observation_window: { first_at: d.time?.first_at || null, last_at: d.time?.last_at || null },
      retrieval_time: null,
      retrieval_note: 'Retrieval/delivery time is not carried in the investigation bundle; use source-health/provenance-audit for freshness basis.',
      geographic_scopes: d.scopes || [],
      supports: d.supports || [],
      source_classes: Object.entries(d.class_mix || {}).map(([key, records]) => ({ key, label: classLabel(key), records })),
      sources: (d.sources || []).map((s) => ({ source_type: s.source_type, class: s.class, class_label: classLabel(s.class), records: s.records, variables: s.variables || [], scopes: s.scopes || [] })),
      variables: d.variables || [],
      units: series.filter((s) => s.domain === d.domain && s.n > 0).map((s) => ({ source: s.source, variable: s.variable, unit: s.unit || '' })),
      series: brief.supporting_observations.filter((s) => s.domain === d.domain),
      availability_note: 'Persisted evidence present in the requested area and window; absence elsewhere is not evidence of absence.',
    }));
  return {
    kind: 'area_intelligence_profile',
    version: PROFILE_VERSION,
    generated_at: inv?.generated_at || new Date().toISOString(),
    request: req,
    status: brief.status,
    location: {
      center: req.center || null,
      radius_km: req.radius_km ?? null,
      bbox: req.bbox || null,
      fields: ctx.fields || [],
    },
    sections,
    absent_sections: (Array.isArray(ctx.domains) ? ctx.domains : []).filter((d) => !d.available)
      .map((d) => ({ domain: d.domain, available: false, reason: d.reason || `No persisted ${d.domain} evidence in the requested area and window.` })),
    findings: brief.main_findings,
    supporting_observations: brief.supporting_observations,
    events: inv?.features || { source: 'nasa_firms', events: [], note: 'No event data in investigation bundle.' },
    event_intelligence: brief.event_intelligence,
    cross_domain: Array.isArray(inv?.cross_domain) ? inv.cross_domain : [],
    uncertainty: brief.uncertainty,
    confidence_summary: brief.confidence_summary,
    missing_information: brief.missing_information,
    limitations: brief.limitations,
    next_steps: brief.next_steps,
    provenance_legend: brief.provenance_legend,
    persist: {
      save_investigation: '/api/reports/investigations',
      add_watchlist_item: '/api/reports/watchlists/:id/items',
      note: 'Save/reopen/delete and watchlist writes go through the tenant+owner-scoped W7 routes; savedInvestigationPayload()/watchlistLocationItem() build their payloads.',
    },
  };
}

async function buildAreaProfile(options = {}) {
  return formatAreaProfile(await investigate(normalizeProfileRequest(options)));
}

function requestFromBundleOrRaw(input) {
  if (input && input.request) {
    const r = input.request;
    return normalizeProfileRequest({
      lat: r.center?.lat, lon: r.center?.lon, radius_km: r.radius_km,
      from: r.from, to: r.to, domains: r.domains, allow_cross_scale: r.allow_cross_scale,
    });
  }
  return normalizeProfileRequest(input || {});
}

/**
 * Build a payload for POST /api/reports/investigations (W7-owned route,
 * service w7-workflows.normalizeInvestigation contract: title required,
 * status open|closed). Pure; returns {value}|{error} like W7 validators.
 */
function savedInvestigationPayload(input, { title, locationLabel, notes, status } = {}) {
  const cleanTitle = String(title || '').trim().slice(0, 300);
  if (!cleanTitle) return { error: 'title is required' };
  const st = status || 'open';
  if (!['open', 'closed'].includes(st)) return { error: 'status must be one of open, closed' };
  let req;
  try { req = requestFromBundleOrRaw(input); } catch (err) { return { error: err.message }; }
  const domainsValue = req.domains === undefined ? null
    : Array.isArray(req.domains) ? req.domains : String(req.domains).split(',').map((s) => s.trim()).filter(Boolean);
  return { value: {
    title: cleanTitle,
    location_label: locationLabel ? String(locationLabel).slice(0, 300) : null,
    device_id: null,
    variable: req.variable || null,
    period_start: req.from || null,
    period_end: req.to || null,
    status: st,
    notes: notes != null ? String(notes).slice(0, 5000) : null,
    parameters: {
      lat: req.lat, lon: req.lon, radius_km: req.radiusKm,
      domains: domainsValue, allow_cross_scale: req.allowCrossScale === true,
      variable: req.variable || null, event: req.event || null,
      investigation_version: INVESTIGATION_VERSION, profile_version: PROFILE_VERSION,
    },
  } };
}

/**
 * Inverse of savedInvestigationPayload: saved row -> investigate() args.
 * Legacy rows without lat/lon in parameters cannot be reopened as an area
 * investigation and return an explicit error instead of a guessed point.
 */
function reopenInvestigationArgs(row) {
  if (!row || typeof row !== 'object') return { error: 'saved investigation row is required' };
  let params = row.parameters;
  if (typeof params === 'string') { try { params = JSON.parse(params); } catch { return { error: 'saved investigation parameters must be valid JSON' }; } }
  if (!params || typeof params !== 'object') return { error: 'saved investigation has no parameters object; cannot reopen as an area investigation' };
  const lat = params.lat ?? params.center?.lat;
  const lon = params.lon ?? params.lng ?? params.center?.lon;
  if (lat === undefined || lat === null || lon === undefined || lon === null) {
    return { error: 'saved investigation parameters do not contain lat/lon; cannot reopen as an area investigation' };
  }
  try {
    return { value: normalizeProfileRequest({
      lat, lon, radius_km: params.radius_km ?? params.radiusKm ?? params.radius,
      from: params.from ?? row.period_start ?? undefined,
      to: params.to ?? row.period_end ?? undefined,
      domains: params.domains ?? undefined,
      variable: params.variable ?? row.variable ?? undefined,
      event: params.event ?? undefined,
      allow_cross_scale: params.allow_cross_scale ?? undefined,
    }) };
  } catch (err) { return { error: err.message }; }
}

/** Build a payload for POST /api/reports/watchlists/:id/items (item_type=location). */
function watchlistLocationItem(input = {}) {
  let req;
  try { req = requestFromBundleOrRaw(input); } catch (err) { return { error: err.message }; }
  const ref = `${req.lat},${req.lon}`;
  return { value: {
    item_type: 'location',
    item_ref: ref,
    label: input.label ? String(input.label).slice(0, 300) : ref,
    metadata: { lat: req.lat, lon: req.lon, radius_km: req.radiusKm },
  } };
}

module.exports = {
  INVESTIGATION_VERSION,
  BRIEF_VERSION,
  PROFILE_VERSION,
  normalizeProfileRequest,
  parseAreaDeepLink,
  formatAreaProfile,
  buildAreaProfile,
  savedInvestigationPayload,
  reopenInvestigationArgs,
  watchlistLocationItem,
  DOMAINS,
  PARAMETER_DOMAINS,
  domainsOfParameter,
  bboxAround,
  haversineKm,
  pointInGeometry,
  alignmentGate,
  evidenceSupport,
  buildContext,
  splitHalfChange,
  investigate,
  eventIntelligence,
  answerInvestigationQuestion,
  formatEnvironmentalBrief,
  buildEnvironmentalBrief,
};
