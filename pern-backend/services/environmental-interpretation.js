/**
 * PERN Environmental Interpretation & Decision Intelligence.
 *
 * Turns persisted environmental evidence into evidence-backed interpretations
 * that follow the shared contract in docs/intelligence/CONTRACTS.md
 * (InterpretationResult):
 *
 *   finding -> evidence -> context -> method -> uncertainty -> limitations
 *           -> next_steps -> confidence_state
 *
 * Design rules enforced here:
 *  - Every finding is produced by a named rule over actual records. There is
 *    no generic "AI alert": a rule that fires must attach the records (or the
 *    exact reproducible aggregate query) that support it.
 *  - Every number in the interpretive prose (finding / method /
 *    uncertainty.note / limitations / next_steps) must also appear in the
 *    evidence array (values or units). `evidenceViolations` checks this and
 *    interpretations that fail are withheld instead of served.
 *  - Provenance classes are explicit and never interchangeable: a regional
 *    model product is not a station measurement, an external forecast is not
 *    a PERN prediction, and simulated rows are never evidence.
 *  - Forecasts are interpreted as model output. A weak or unvalidated
 *    forecast can never become a confident recommendation.
 *
 * Database access goes through `pool` by default, but `setQueryRunner` allows
 * tests to inject a deterministic query runner (same (sql, params) shape).
 */

const logger = require('../utils/logger');
const { pool } = require('../models/connection');
const { cleanParameters, GEO_SCOPES } = require('./environmental-evidence');
const llmClient = require('./llm-client');

const VERSION = 'pern-interpretation-1.0';
const DAY_MS = 86400000;

const DOMAINS = ['air', 'weather', 'events', 'land', 'water', 'agriculture', 'cross'];
const FINDING_KINDS = [
  'change', 'unusual_pattern', 'geographic_difference', 'historical_shift',
  'event_count_change', 'data_quality', 'source_availability', 'forecast',
  'forecast_revision',
];
const UNCERTAINTY_LEVELS = ['low', 'medium', 'high', 'unknown'];
const CONFIDENCE_STATES = ['verified', 'provisional', 'insufficient_evidence'];

/* ---------------------------------------------------------------------------
 * Evidence provenance classes
 * ------------------------------------------------------------------------- */

// The eight classes the platform must distinguish, plus explicit states for
// simulated and unknown records. A class describes HOW a value came to exist,
// not how much we like it.
const EVIDENCE_CLASSES = {
  physical_observation: 'physical observation (in-situ measurement)',
  satellite_derived: 'satellite-derived product',
  regional_model: 'regional model / reanalysis',
  external_forecast: 'external forecast',
  internal_prediction: 'internal PERN prediction',
  virtual_sensor_estimate: 'virtual-sensor estimate',
  deterministic_calculation: 'deterministic calculation',
  ai_interpretation: 'AI interpretation',
  simulated: 'simulated data (never evidence)',
  unknown: 'unknown provenance',
};

const CLASS_KEYS = Object.keys(EVIDENCE_CLASSES);

function evidenceClassLabel(key) {
  return EVIDENCE_CLASSES[key] || EVIDENCE_CLASSES.unknown;
}

// Digit-free human labels: they are safe to use inside guarded prose.
const SOURCE_LABELS = {
  cams: 'the regional air-quality model',
  power: 'the reanalysis weather product',
  sentinel_5p: 'the satellite trace-gas product',
  nasa_firms: 'the satellite fire-detection product',
  waqi: 'the WAQI ground-station network',
  openaq: 'the OpenAQ ground-station network',
  sensor_community: 'the Sensor.Community network',
  open_meteo: 'the external weather forecast',
  open_meteo_forecast: 'the external weather forecast',
  virtual_sensor: 'the virtual-sensor layer',
  pern_ai: 'the PERN AI service',
  sensor_readings: 'the field sensors',
  external_readings: 'the external evidence store',
};

function sourceLabel(sourceType) {
  return SOURCE_LABELS[String(sourceType || '')] || 'the data source';
}

function classifyExternalRow(row) {
  const src = String(row?.source_type || '').toLowerCase();
  if (row?.is_simulated) return 'simulated';
  if (/^ai_|_ai$|llm/.test(src)) return 'ai_interpretation';
  if (/^virtual|virtual_sensor/.test(src)) return 'virtual_sensor_estimate';
  if (/open[_-]?meteo/.test(src)) return 'external_forecast';
  if (/^pern_|forecast|prediction/.test(src)) return 'internal_prediction';
  if (src === 'nasa_firms' || src === 'sentinel_5p') return 'satellite_derived';
  if (src === 'cams' || src === 'power') return 'regional_model';
  if (['waqi', 'openaq', 'sensor_community'].includes(src)) return 'physical_observation';
  if (['point', 'station'].includes(row?.geo_scope)) return 'physical_observation';
  if (['raster'].includes(row?.geo_scope)) return 'satellite_derived';
  if (['regional', 'global', 'area'].includes(row?.geo_scope)) return 'regional_model';
  return 'unknown';
}

function classifyDeviceRow(row) {
  if (row?.provenance === 'simulated') return 'simulated';
  const st = String(row?.source_type || '').toLowerCase();
  if (st === 'virtual' || st === 'derived' || st === 'estimated') return 'virtual_sensor_estimate';
  if (st === 'prediction' || st === 'forecast' || st === 'model') return 'internal_prediction';
  return 'physical_observation';
}

function classifyForecast(forecast) {
  const kind = String(forecast?.model?.kind || '').toLowerCase();
  if (kind === 'external') return 'external_forecast';
  if (kind === 'baseline') return 'deterministic_calculation';
  if (kind === 'learned') return 'internal_prediction';
  return 'unknown';
}

/* ---------------------------------------------------------------------------
 * Domain rules (air / weather / events / land / water / agriculture)
 * ------------------------------------------------------------------------- */

// Domain-specific, not identical: each domain has its own parameter set,
// absolute/relative change floors and staleness budget. Shared parameters
// (e.g. NDVI in land and agriculture) take the most conservative floor.
const DOMAIN_RULES = {
  air: {
    label: 'Air quality',
    params: ['pm25', 'pm10', 'no2', 'so2', 'o3', 'co', 'ch4', 'aqi', 'aerosol_index'],
    minAbsChange: { pm25: 3, pm10: 5, no2: 4, so2: 3, o3: 8, co: 0.3, ch4: 10, aqi: 10, aerosol_index: 0.1 },
    minRelChange: 0.15,
    zThreshold: 3,
    staleDays: 2,
  },
  weather: {
    label: 'Weather',
    params: ['temperature', 'temperature_max', 'temperature_min', 'humidity', 'precipitation', 'precipitation_today', 'pressure', 'wind', 'wind_speed'],
    minAbsChange: { temperature: 1.5, temperature_max: 1.5, temperature_min: 1.5, humidity: 10, precipitation: 1, precipitation_today: 2, pressure: 2, wind: 2, wind_speed: 2 },
    minRelChange: 0.1,
    zThreshold: 3,
    staleDays: 2,
  },
  events: {
    label: 'Environmental events',
    params: ['brightness', 'frp', 'confidence'],
    minAbsChange: { brightness: 5, frp: 2, confidence: 10 },
    minRelChange: 0.5,
    zThreshold: 3,
    staleDays: 3,
  },
  land: {
    label: 'Land surface',
    params: ['ndvi', 'sm', 'brightness', 'aerosol_index'],
    minAbsChange: { ndvi: 0.05, sm: 0.03, brightness: 5, aerosol_index: 0.1 },
    minRelChange: 0.1,
    zThreshold: 3,
    staleDays: 7,
  },
  water: {
    label: 'Water quality',
    params: ['ph', 'dO', 'tds', 'tb', 'wT', 'precipitation'],
    minAbsChange: { ph: 0.2, dO: 0.5, tds: 20, tb: 1, wT: 1, precipitation: 1 },
    minRelChange: 0.1,
    zThreshold: 3,
    staleDays: 3,
  },
  agriculture: {
    label: 'Agriculture',
    params: ['ndvi', 'sm', 'precipitation', 'temperature'],
    minAbsChange: { ndvi: 0.05, sm: 0.03, precipitation: 1, temperature: 1.5 },
    minRelChange: 0.1,
    zThreshold: 3,
    staleDays: 7,
  },
};

const DOMAIN_ORDER = ['events', 'air', 'weather', 'water', 'land', 'agriculture'];

function domainsForParam(param) {
  return DOMAIN_ORDER.filter((d) => DOMAIN_RULES[d].params.includes(param));
}

// Normalize a variable/parameter name across the API surfaces (ForecastResult
// says "temperature" or "PM2.5", external_readings stores "pm25").
const PARAM_ALIASES = {
  'pm2.5': 'pm25', pm2_5: 'pm25', 'pm 2.5': 'pm25',
  pm25: 'pm25', pm10: 'pm10', no2: 'no2', so2: 'so2', o3: 'o3', co: 'co', co2: 'co2', ch4: 'ch4',
  temp: 'temperature', t2m: 'temperature', '2m_temperature': 'temperature',
  rh: 'humidity', relative_humidity: 'humidity',
  ws: 'wind_speed', wind: 'wind_speed',
  precip: 'precipitation', rainfall: 'precipitation', rain: 'precipitation',
  ndvi: 'ndvi', soil_moisture: 'sm', sm: 'sm',
};

function canonicalParameter(param) {
  const raw = String(param || '').toLowerCase().trim();
  if (!raw) return '';
  if (PARAM_ALIASES[raw]) return PARAM_ALIASES[raw];
  const compact = raw.replace(/\s+/g, ' ').replace(/[^a-z0-9_. ]/g, '');
  if (PARAM_ALIASES[compact]) return PARAM_ALIASES[compact];
  return compact.replace(/[^a-z0-9_]/g, '');
}

function domainForParam(param, sourceType) {
  const domains = domainsForParam(param);
  if (domains.length === 1) return domains[0];
  if (domains.length > 1) {
    // Prefer the domain whose source family fits (e.g. FIRMS -> events).
    const src = String(sourceType || '').toLowerCase();
    if (src === 'nasa_firms' && domains.includes('events')) return 'events';
    if (/open[_-]?meteo|power/.test(src) && domains.includes('weather')) return 'weather';
    if (['waqi', 'openaq', 'sensor_community', 'cams', 'sentinel_5p'].includes(src) && domains.includes('air')) return 'air';
    return domains[0];
  }
  const src = String(sourceType || '').toLowerCase();
  if (src === 'nasa_firms') return 'events';
  if (/open[_-]?meteo|power/.test(src)) return 'weather';
  if (['waqi', 'openaq', 'sensor_community', 'cams', 'sentinel_5p'].includes(src)) return 'air';
  return 'cross';
}

function thresholdFor(param) {
  let minAbs = 0;
  let minRel = 0.1;
  let z = 3;
  for (const d of domainsForParam(param)) {
    const rule = DOMAIN_RULES[d];
    minAbs = Math.max(minAbs, rule.minAbsChange[param] || 0);
    minRel = Math.max(minRel, rule.minRelChange || 0.1);
    z = Math.min(z, rule.zThreshold || 3);
  }
  return { minAbs, minRel, z };
}

function staleDaysFor(evidenceClass, domain) {
  const byClass = {
    physical_observation: 2,
    satellite_derived: 3,
    regional_model: 2,
    external_forecast: 1,
    internal_prediction: 1,
    virtual_sensor_estimate: 2,
    deterministic_calculation: 2,
    unknown: 7,
  };
  const domainDays = domain && DOMAIN_RULES[domain] ? DOMAIN_RULES[domain].staleDays : null;
  return Math.max(byClass[evidenceClass] || 3, domainDays || 0);
}

/* ---------------------------------------------------------------------------
 * Small numeric / text helpers
 * ------------------------------------------------------------------------- */

function finiteNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function round(value, digits = 2) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const factor = 10 ** digits;
  const r = Math.round((n + Number.EPSILON) * factor) / factor;
  return Object.is(r, -0) ? 0 : r;
}

// The only number formatter used for values that appear both in evidence and
// in prose. Sharing it is what makes the evidence-consistency guard exact.
function fmt(value) {
  const r = round(value);
  return r === null ? 'unknown' : String(r);
}

function mean(values) {
  if (!values.length) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function stdev(values) {
  if (values.length < 2) return null;
  const m = mean(values);
  const variance = values.reduce((a, b) => a + (b - m) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

function unique(list) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (item === null || item === undefined || item === '') continue;
    const key = String(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function toIso(value) {
  if (value === null || value === undefined || value === '') return null;
  let d;
  if (value instanceof Date) d = value;
  else if (typeof value === 'number') d = new Date(value);
  else d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function haversineKm(a, b) {
  if (![a?.lat, a?.lon, b?.lat, b?.lon].every((v) => Number.isFinite(v))) return null;
  const R = 6371;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function scopeGroup(scope) {
  if (scope === 'point' || scope === 'station') return 'point/station';
  if (scope === 'raster') return 'raster';
  if (scope === 'regional' || scope === 'global' || scope === 'area') return 'regional';
  return 'unknown scope';
}

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

const TIMEOUT = Symbol('timeout');

// Bounds optional lookups (grounding context) so a slow/unavailable database
// degrades to "no context" instead of blocking an AI answer.
function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(TIMEOUT), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/* ---------------------------------------------------------------------------
 * Evidence-consistency guard
 * ------------------------------------------------------------------------- */

// Numbers embedded in identifiers (pm25, no2, sentinel_5p, v2 ...) are names,
// not quantities. ISO timestamps are references. Both are removed before
// tokenizing so only real quantitative claims are checked.
function stripReferences(text) {
  return String(text)
    .replace(/\b\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?\b/g, ' ')
    .replace(/\b[a-zA-Z][a-zA-Z0-9]*(?:_[a-zA-Z0-9]+)+\b/g, (m) => (/[0-9]/.test(m) ? ' ' : m))
    .replace(/\b(?:pm2\.5|pm25|pm10|no2|so2|o3|co2|ch4|aqi|v\d+)\b/gi, ' ');
}

const NUMBER_TOKEN = /(?<![A-Za-z0-9_.])[-+]?\d+(?:\.\d+)?(?![A-Za-z0-9_])/g;

function numericTokens(text) {
  if (!text) return [];
  // Collapse thousands separators first ("1,234" is one quantity, not "1"
  // and "234"): otherwise a comma-grouped invented number could slip past
  // the guard as two individually-backed fragments.
  const stripped = stripReferences(text).replace(/(\d),(?=\d{3}(?:\D|$))/g, '$1');
  return stripped.match(NUMBER_TOKEN) || [];
}

function numbersInUnit(unit) {
  return numericTokens(unit || '');
}

function evidenceNumbers(evidence) {
  const allowed = [];
  for (const entry of Array.isArray(evidence) ? evidence : []) {
    const v = Number(entry?.value);
    if (Number.isFinite(v)) allowed.push(v);
    for (const token of numbersInUnit(entry?.unit)) {
      const n = Number(token);
      if (Number.isFinite(n)) allowed.push(n);
    }
  }
  return allowed;
}

function numberIsAllowed(token, allowed) {
  const n = Number(token);
  if (!Number.isFinite(n)) return false;
  const tol = (a) => 1e-9 * Math.max(1, Math.abs(a));
  return allowed.some((a) => Math.abs(a - n) <= tol(a));
}

// Returns the numeric tokens in the interpretive prose that do not appear in
// the evidence array (values or units). An empty array means consistent.
function evidenceViolations(result) {
  if (!result || typeof result !== 'object') return [];
  const texts = [
    result.finding,
    result.method,
    result.uncertainty?.note,
    ...(Array.isArray(result.limitations) ? result.limitations : []),
    ...(Array.isArray(result.next_steps) ? result.next_steps : []),
  ];
  const allowed = evidenceNumbers(result.evidence);
  const violations = [];
  for (const text of texts) {
    for (const token of numericTokens(text)) {
      if (!numberIsAllowed(token, allowed)) violations.push(token);
    }
  }
  return unique(violations);
}

// Numeric tokens in `text` that are absent from `allowed` (a list of numbers
// already present in evidence/facts). Rounding allowance: a token may quote
// an allowed value rounded to the token's own precision (e.g. evidence 12.345
// quoted as "12.3" or "12"), because rounding a real value is not inventing
// one. A token that matches no allowed value at any such rounding is unbacked
// and must cause rejection/fallback in LLM narration paths (copilot,
// root-cause), which reuse this helper instead of accepting prose verbatim.
function unbackedNumbers(text, allowed = []) {
  const allowedNums = (Array.isArray(allowed) ? allowed : [])
    .map((v) => finiteNumber(v)).filter((v) => v !== null);
  const bad = [];
  for (const token of numericTokens(text)) {
    const n = Number(token);
    const decimals = token.includes('.') ? token.split('.')[1].length : 0;
    const tol = 0.5 * (10 ** -decimals) + 1e-9;
    const backed = allowedNums.some((a) => Math.abs(a - n) <= tol + 1e-9 * Math.max(1, Math.abs(a)));
    if (!backed && !bad.includes(token)) bad.push(token);
  }
  return bad;
}

// Safety net: an interpretation that cannot be reconciled with its evidence is
// never served as a normal finding.
function enforceEvidenceConsistency(result) {
  const violations = evidenceViolations(result);
  if (violations.length === 0) return { result, violations, withheld: false };
  logger.warn('[Interpretation] withholding interpretation with unbacked numbers', {
    kind: result.kind, domain: result.domain, count: violations.length,
  });
  const domainLabel = DOMAIN_RULES[result.domain]?.label || 'Environmental';
  const allowed = evidenceNumbers(result.evidence);
  // The withheld replacement must itself be clean: drop any original
  // limitation that still carries an unbacked number, rather than echoing
  // the offending prose back to the caller.
  const cleanLimitations = (Array.isArray(result.limitations) ? result.limitations : [])
    .filter((line) => typeof line === 'string' && unbackedNumbers(line, allowed).length === 0);
  return {
    violations,
    withheld: true,
    result: {
      finding: `${domainLabel} pattern detected in persisted evidence; the generated interpretation was withheld because it could not be fully reconciled with its evidence.`,
      evidence: Array.isArray(result.evidence) ? result.evidence : [],
      context: result.context || { geo: 'unknown', time: 'unknown' },
      method: 'Evidence-consistency guard applied: interpretive numbers are only emitted when they appear in the evidence array.',
      uncertainty: { level: 'unknown', note: 'Interpretation withheld by the evidence-consistency guard.' },
      limitations: unique([
        ...cleanLimitations,
        'The generating rule produced a quantitative claim without matching evidence; treat it as a rule defect.',
      ]),
      next_steps: ['Inspect the listed evidence records and recompute the interpretation.'],
      confidence_state: 'insufficient_evidence',
      domain: result.domain || 'cross',
      kind: result.kind || 'change',
    },
  };
}

/* ---------------------------------------------------------------------------
 * Evidence-grounding audit (W5)
 *
 * The numeric guard proves every quoted number exists in evidence; this audit
 * proves the *provenance claims* around those numbers are also supported:
 *  - simulated rows cited as measurement evidence (blocking, except the
 *    deliberate data_quality finding that counts simulated rows);
 *  - finding prose claiming a source family (satellite / measured / virtual /
 *    external forecast / internal prediction) that no evidence entry has
 *    (blocking);
 *  - unknown provenance, missing observation time or missing unit (warnings:
 *    confidence is capped at provisional, never verified).
 * Warnings/blocking are digit-free codes so the audit output itself can never
 * introduce an unbacked number into served prose.
 * ------------------------------------------------------------------------- */

function evidenceClassOf(entry) {
  if (entry && CLASS_KEYS.includes(entry.evidence_class)) return entry.evidence_class;
  const source = String(entry?.source || '');
  for (const [key, label] of Object.entries(EVIDENCE_CLASSES)) {
    if (source.includes(label)) return key;
  }
  return 'unknown';
}

const PROVENANCE_CLAIMS = [
  { pattern: /\bsatellite\b/i, classes: ['satellite_derived'], code: 'unsupported_satellite_claim' },
  { pattern: /\b(?:measured|in-situ|ground[- ]station|physical observation)\b/i, classes: ['physical_observation'], code: 'unsupported_measurement_claim' },
  { pattern: /\bvirtual(?:[- ]sensor)?\s+(?:estimate|sensor)\b/i, classes: ['virtual_sensor_estimate'], code: 'unsupported_virtual_claim' },
  { pattern: /\bexternal forecast\b/i, classes: ['external_forecast'], code: 'unsupported_external_forecast_claim' },
  { pattern: /\binternal (?:PERN )?prediction\b/i, classes: ['internal_prediction'], code: 'unsupported_internal_prediction_claim' },
];

function auditEvidenceGrounding(result) {
  const evidence = Array.isArray(result?.evidence) ? result.evidence : [];
  const classes = evidence.map(evidenceClassOf);
  const warnings = [];
  const blocking = [];

  if (!evidence.length) {
    if (result?.confidence_state && result.confidence_state !== 'insufficient_evidence') warnings.push('no_evidence_entries');
  }
  for (let i = 0; i < evidence.length; i++) {
    const entry = evidence[i] || {};
    const cls = classes[i];
    if (cls === 'simulated' && result?.kind !== 'data_quality' && !blocking.includes('simulated_cited_as_evidence')) {
      blocking.push('simulated_cited_as_evidence');
    }
    if (cls === 'unknown' && !warnings.includes('unknown_provenance')) warnings.push('unknown_provenance');
    const hasTime = Boolean(entry.time || entry.observed_at);
    if (!hasTime && !warnings.includes('missing_observation_time')) warnings.push('missing_observation_time');
    if (!entry.unit && !warnings.includes('missing_unit')) warnings.push('missing_unit');
    if (!entry.ref && !warnings.includes('missing_evidence_ref')) warnings.push('missing_evidence_ref');
  }

  const findingText = typeof result?.finding === 'string' ? result.finding : '';
  // The deliberate simulated-count data_quality finding cites ONLY simulated
  // rows precisely to disclaim them ("excluded from every measurement
  // finding"); its source label may still contain words like "ground-station".
  // That is a disclaimer, not a measurement claim over the cited evidence.
  const simulatedDisclaimerOnly = result?.kind === 'data_quality'
    && classes.length > 0 && classes.every((c) => c === 'simulated');
  for (const claim of simulatedDisclaimerOnly ? [] : PROVENANCE_CLAIMS) {
    if (claim.pattern.test(findingText) && !classes.some((c) => claim.classes.includes(c))) {
      if (!blocking.includes(claim.code)) blocking.push(claim.code);
    }
  }
  return { warnings, blocking, evidence_classes: unique(classes) };
}

// Applies the audit to a numerically-consistent result: blocking issues withhold
// (insufficient_evidence, digit-free prose); warnings cap verified at provisional.
function applyGroundingAudit(result) {
  const audit = auditEvidenceGrounding(result);
  if (audit.blocking.length === 0 && audit.warnings.length === 0) {
    return { result: { ...result, evidence_grounding: audit }, audit, withheld: false };
  }
  if (audit.blocking.length > 0) {
    logger.warn('[Interpretation] withholding interpretation with unsupported provenance claims', {
      kind: result.kind, domain: result.domain, blocking: audit.blocking,
    });
    const domainLabel = DOMAIN_RULES[result.domain]?.label || 'Environmental';
    const allowed = evidenceNumbers(result.evidence);
    const cleanLimitations = (Array.isArray(result.limitations) ? result.limitations : [])
      .filter((line) => typeof line === 'string' && unbackedNumbers(line, allowed).length === 0);
    return {
      audit,
      withheld: true,
      result: {
        finding: `${domainLabel} pattern detected in persisted evidence; the generated interpretation was withheld because its provenance claims are not supported by the cited evidence classes.`,
        evidence: Array.isArray(result.evidence) ? result.evidence : [],
        context: result.context || { geo: 'unknown', time: 'unknown' },
        method: 'Evidence-grounding audit applied: provenance claims in the finding must match the structured evidence classes of the cited records.',
        uncertainty: { level: 'unknown', note: 'Interpretation withheld by the evidence-grounding audit.' },
        limitations: unique([
          ...cleanLimitations,
          'The generating rule claimed a provenance that its evidence does not support; treat it as a rule defect.',
        ]),
        next_steps: ['Inspect the listed evidence records and recompute the interpretation.'],
        confidence_state: 'insufficient_evidence',
        domain: result.domain || 'cross',
        kind: result.kind || 'change',
        evidence_grounding: audit,
      },
    };
  }
  const capped = result.confidence_state === 'verified' ? 'provisional' : result.confidence_state;
  return {
    audit,
    withheld: false,
    result: {
      ...result,
      confidence_state: capped,
      limitations: unique([
        ...(Array.isArray(result.limitations) ? result.limitations : []),
        'Some cited evidence lacks full provenance, observation-time or unit metadata; confidence is capped and the finding is not verified.',
      ]),
      evidence_grounding: audit,
    },
  };
}

/* ---------------------------------------------------------------------------
 * Query layer (injectable for deterministic tests)
 * ------------------------------------------------------------------------- */

const defaultQuery = (text, params) => pool.query(text, params);
let queryRunner = defaultQuery;

function setQueryRunner(fn) {
  queryRunner = typeof fn === 'function' ? fn : defaultQuery;
}

function resetQueryRunner() {
  queryRunner = defaultQuery;
}

async function runQuery(text, params = []) {
  return queryRunner(text, params);
}

function clampInt(value, def, min, max) {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(Math.max(n, min), max);
}

const EXTERNAL_COLUMNS = `id, source_type, source_id, timestamp, parameters, data_quality, provenance,
  latitude, longitude, geo_scope, station_id, station_name, observed_at, retrieved_at,
  time_precision, is_simulated`;

async function loadExternalRows({ source, since, until, bbox, limit } = {}) {
  const where = [];
  const params = [];
  if (source) { params.push(source); where.push(`source_type = $${params.length}`); }
  if (since) { params.push(since); where.push(`COALESCE(observed_at, timestamp) >= $${params.length}`); }
  if (until) { params.push(until); where.push(`COALESCE(observed_at, timestamp) <= $${params.length}`); }
  if (bbox) {
    params.push(bbox.minLat, bbox.maxLat, bbox.minLng, bbox.maxLng);
    where.push(`latitude BETWEEN $${params.length - 3} AND $${params.length - 2}`);
    where.push(`longitude BETWEEN $${params.length - 1} AND $${params.length}`);
  }
  params.push(clampInt(limit, 1000, 1, 5000));
  const sql = `SELECT ${EXTERNAL_COLUMNS} FROM external_readings
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY COALESCE(observed_at, timestamp) ASC NULLS LAST, id ASC
    LIMIT $${params.length}`;
  const { rows } = await runQuery(sql, params);
  return (rows || []).map(normalizeExternalRow);
}

async function loadDeviceRows({ since, until, bbox, limit } = {}) {
  const where = [];
  const params = [];
  if (since) { params.push(since); where.push(`COALESCE(observed_at, event_ts, created_at) >= $${params.length}`); }
  if (until) { params.push(until); where.push(`COALESCE(observed_at, event_ts, created_at) <= $${params.length}`); }
  if (bbox) {
    params.push(bbox.minLat, bbox.maxLat, bbox.minLng, bbox.maxLng);
    where.push(`latitude BETWEEN $${params.length - 3} AND $${params.length - 2}`);
    where.push(`longitude BETWEEN $${params.length - 1} AND $${params.length}`);
  }
  params.push(clampInt(limit, 500, 1, 2000));
  const sql = `SELECT id, device_id, sensors, created_at, provenance, source_type, quality_status,
      data_quality, latitude, longitude, observed_at, event_ts
    FROM sensor_readings
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY COALESCE(observed_at, event_ts, created_at) ASC NULLS LAST, id ASC
    LIMIT $${params.length}`;
  const { rows } = await runQuery(sql, params);
  return (rows || []).map(normalizeDeviceRow);
}

async function loadRegistryRows() {
  const { rows } = await runQuery('SELECT id, name, type, country, active, last_fetch FROM global_data_sources ORDER BY id');
  return rows || [];
}

function normalizeExternalRow(row) {
  return {
    table: 'external_readings',
    id: Number(row.id),
    source_type: String(row.source_type || 'unknown'),
    source_id: row.source_id || null,
    time: toIso(row.observed_at) || toIso(row.timestamp),
    timestamp: toIso(row.timestamp),
    retrieved_at: toIso(row.retrieved_at),
    geo_scope: GEO_SCOPES.has(row.geo_scope) ? row.geo_scope : 'unknown',
    latitude: finiteNumber(row.latitude),
    longitude: finiteNumber(row.longitude),
    station_id: row.station_id || null,
    station_name: row.station_name || null,
    quality: finiteNumber(row.data_quality),
    is_simulated: Boolean(row.is_simulated),
    provenance: row.provenance || 'unknown',
    parameters: cleanParameters(row.parameters),
    evidence_class: classifyExternalRow(row),
  };
}

function normalizeDeviceRow(row) {
  const sensors = row.sensors && typeof row.sensors === 'object' ? row.sensors : {};
  const parameters = {};
  for (const [key, value] of Object.entries(sensors)) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      parameters[key] = { value, unit: '' };
    } else if (value && typeof value === 'object' && Number.isFinite(Number(value.value))) {
      parameters[key] = { value: Number(value.value), unit: typeof value.unit === 'string' ? value.unit : '' };
    }
  }
  return {
    table: 'sensor_readings',
    id: Number(row.id),
    source_type: 'sensor_readings',
    source_id: row.device_id || null,
    device_id: row.device_id || null,
    time: toIso(row.observed_at) || toIso(row.event_ts) || toIso(row.created_at),
    timestamp: toIso(row.event_ts) || toIso(row.created_at),
    retrieved_at: null,
    geo_scope: Number.isFinite(finiteNumber(row.latitude)) && Number.isFinite(finiteNumber(row.longitude)) ? 'point' : 'unknown',
    latitude: finiteNumber(row.latitude),
    longitude: finiteNumber(row.longitude),
    station_id: row.device_id || null,
    station_name: row.device_id || null,
    quality: finiteNumber(row.data_quality),
    is_simulated: row.provenance === 'simulated',
    provenance: row.provenance || 'unknown',
    parameters,
    evidence_class: classifyDeviceRow(row),
  };
}

async function loadEvidenceBundle(options = {}) {
  const since = options.since ? String(options.since) : null;
  const until = options.until ? String(options.until) : null;
  const bbox = options.bbox || null;
  const limit = options.limit;
  const external = await loadExternalRows({ source: options.source, since, until, bbox, limit });
  let device = [];
  try {
    device = options.includeDevices === false ? [] : await loadDeviceRows({ since, until, bbox, limit });
  } catch (err) {
    logger.warn('[Interpretation] device evidence unavailable', { error: err.message });
  }
  let registry = [];
  try {
    registry = await loadRegistryRows();
  } catch (err) {
    logger.warn('[Interpretation] source registry unavailable', { error: err.message });
  }
  return { external, device, registry, window: { since, until } };
}

/* ---------------------------------------------------------------------------
 * Series construction and window statistics
 * ------------------------------------------------------------------------- */

function stationKeyOf(row) {
  if (row.station_id) return `station:${row.station_id}`;
  if (row.station_name) return `station:${row.station_name}`;
  if (row.device_id) return `device:${row.device_id}`;
  if (row.geo_scope === 'point' && row.latitude !== null && row.longitude !== null) {
    return `point:${round(row.latitude, 3)},${round(row.longitude, 3)}`;
  }
  return `source:${row.source_type}`;
}

function buildSeries(rows) {
  const map = new Map();
  for (const row of rows) {
    if (!row.time || row.evidence_class === 'simulated') continue;
    for (const [param, entry] of Object.entries(row.parameters || {})) {
      const value = finiteNumber(entry?.value);
      if (value === null) continue;
      const unit = typeof entry.unit === 'string' ? entry.unit : '';
      const station = stationKeyOf(row);
      const key = `${row.table}|${row.source_type}|${station}|${param}`;
      let series = map.get(key);
      if (!series) {
        series = {
          key, table: row.table, source: row.source_type, station, param, unit,
          points: [], evidenceClass: row.evidence_class, geoScope: row.geo_scope,
          unitConflict: false,
        };
        map.set(key, series);
      }
      if (series.unit && unit && series.unit !== unit) series.unitConflict = true;
      if (!series.unit && unit) series.unit = unit;
      if (row.geo_scope !== 'unknown') series.geoScope = row.geo_scope;
      series.points.push({
        id: row.id, time: row.time, value, unit, quality: row.quality,
        latitude: row.latitude, longitude: row.longitude,
        station: row.station_name || row.station_id || row.device_id || null,
        row,
      });
    }
  }

  const out = [];
  for (const series of map.values()) {
    if (series.unitConflict || series.points.length === 0) continue;
    series.points.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : a.id - b.id));
    // Collapse duplicate (time, value) ingestion artifacts: n must describe
    // distinct observations, not repeated fetches of the same record.
    const seen = new Set();
    series.points = series.points.filter((p) => {
      const k = `${p.time}|${p.value}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    out.push(series);
  }
  return out;
}

function windowStats(points) {
  const values = points.map((p) => p.value);
  const qualities = points.map((p) => p.quality).filter((q) => q !== null);
  return {
    n: points.length,
    mean: mean(values),
    sd: stdev(values),
    min: Math.min(...values),
    max: Math.max(...values),
    firstTime: points[0].time,
    lastTime: points[points.length - 1].time,
    quality: qualities.length ? mean(qualities) : null,
  };
}

function splitWindows(points, ratio = 1 / 3, minSide = 3, maxRecent = 12) {
  const n = points.length;
  if (n < minSide * 2) return null;
  const k = Math.min(maxRecent, Math.max(minSide, Math.floor(n * ratio)));
  const recent = points.slice(n - k);
  const prior = points.slice(n - 2 * k, n - k);
  if (prior.length < minSide || recent.length < minSide) return null;
  return { prior, recent, k };
}

/* ---------------------------------------------------------------------------
 * Interpretation builders
 * ------------------------------------------------------------------------- */

function anchorEvidence(point) {
  if (!point) return null;
  return {
    ref: `${point.row.table}:${point.id}`,
    value: round(point.value),
    unit: point.unit || '',
    source: `${point.row.source_type} (${evidenceClassLabel(point.row.evidence_class)})`,
    time: point.time,
    // Structured provenance (W5): class/time/scope are machine-readable, not
    // only embedded in the human-readable source string.
    evidence_class: CLASS_KEYS.includes(point.row.evidence_class) ? point.row.evidence_class : 'unknown',
    observed_at: point.time || null,
    retrieved_at: point.row.retrieved_at || null,
    geo_scope: point.row.geo_scope || 'unknown',
    station: point.row.station_name || point.row.station_id || point.row.device_id || null,
  };
}

function aggregateEvidence(series, points, stat, value) {
  const from = points[0].time;
  const to = points[points.length - 1].time;
  const station = series.station && !series.station.startsWith('source:')
    ? `&station=${encodeURIComponent(series.station)}`
    : '';
  return {
    ref: `${series.table}?source_type=${encodeURIComponent(series.source)}${station}&parameter=${encodeURIComponent(series.param)}&from=${from}&to=${to}&stat=${stat}&n=${points.length}`,
    value: round(value),
    unit: series.unit || '',
    source: `${series.source} (${evidenceClassLabel(series.evidenceClass)}) ${stat}`,
    time: to,
    evidence_class: CLASS_KEYS.includes(series.evidenceClass) ? series.evidenceClass : 'unknown',
    observed_at: to || null,
    retrieved_at: null,
    geo_scope: series.geoScope || 'unknown',
  };
}

function derivedEvidence(name, value, unit, time, evidenceClass = 'deterministic_calculation') {
  return {
    ref: `derived:${name}`,
    value: round(value),
    unit: unit || '',
    source: 'deterministic calculation',
    time: time || null,
    evidence_class: CLASS_KEYS.includes(evidenceClass) ? evidenceClass : 'deterministic_calculation',
    observed_at: time || null,
    retrieved_at: null,
  };
}

function geoContext(rows) {
  const sources = unique(rows.map((r) => r.source_type)).slice(0, 3).map(sourceLabel);
  const scopes = unique(rows.map((r) => r.geo_scope)).filter((s) => s && s !== 'unknown');
  const stations = unique(rows.map((r) => r.station_name || r.station_id || r.device_id)).slice(0, 3);
  return [
    sources.join(' + '),
    scopes.length ? scopes.join('/') : 'geospatial scope unknown',
    stations.length ? stations.join('; ') : null,
  ].filter(Boolean).join(' · ');
}

function timeContext(points) {
  if (!points || points.length === 0) return 'unknown';
  return `${points[0].time} to ${points[points.length - 1].time}`;
}

function assessSeriesUncertainty({ nRecent, nPrior, evidenceClass, quality, z }) {
  let score = 0;
  if (nRecent < 3 || nPrior < 3) score += 2;
  else if (nRecent + nPrior < 8) score += 1;
  if (['regional_model', 'satellite_derived', 'external_forecast'].includes(evidenceClass)) score += 1;
  if (evidenceClass === 'unknown') score += 2;
  if (quality !== null && quality < 0.4) score += 1;
  if (z !== null && Math.abs(z) < 1) score += 1;
  const level = score >= 3 ? 'high' : score >= 1 ? 'medium' : 'low';
  const notes = {
    low: 'Multiple consistent observations from a directly measured source.',
    medium: 'Limited sample size or a modelled/remote source; treat as indicative.',
    high: 'Sparse, modelled or noisy evidence; the pattern needs independent confirmation.',
  };
  return { level, note: notes[level] };
}

function seriesConfidence({ uncertainty, evidenceClass, quality, nTotal }) {
  if (nTotal < 6) return 'provisional';
  if (uncertainty === 'low' && ['physical_observation', 'deterministic_calculation'].includes(evidenceClass)
    && (quality === null || quality >= 0.5)) return 'verified';
  return 'provisional';
}

function finalizeFinding(input) {
  const result = {
    finding: input.finding,
    evidence: input.evidence.filter(Boolean),
    context: input.context,
    method: input.method,
    uncertainty: input.uncertainty,
    limitations: unique(input.limitations || []),
    next_steps: unique(input.nextSteps || []),
    confidence_state: input.confidence,
    domain: input.domain,
    kind: input.kind,
    ...(input.extras || {}),
  };
  const consistent = enforceEvidenceConsistency(result);
  if (consistent.withheld) return consistent.result;
  return applyGroundingAudit(consistent.result).result;
}

function seriesChangeInterpretation(series) {
  const windows = splitWindows(series.points);
  if (!windows) return null;
  const prior = windowStats(windows.prior);
  const recent = windowStats(windows.recent);
  if (prior.mean === null || recent.mean === null) return null;
  const delta = recent.mean - prior.mean;
  const threshold = thresholdFor(series.param);
  const required = Math.max(threshold.minAbs, threshold.minRel * Math.abs(prior.mean));
  if (!(required > 0) || Math.abs(delta) < required) return null;

  const pooledSd = (() => {
    if (prior.sd === null && recent.sd === null) return null;
    return Math.sqrt(((prior.sd || 0) ** 2 + (recent.sd || 0) ** 2) / 2);
  })();
  const z = pooledSd && pooledSd > 0 ? delta / pooledSd : null;
  const domain = domainForParam(series.param, series.source);
  const label = DOMAIN_RULES[domain]?.label || 'Environmental';
  const direction = delta > 0 ? 'increased' : 'decreased';
  const unit = series.unit ? ` ${series.unit}` : '';
  const finding = `${label}: ${series.param} from ${sourceLabel(series.source)} ${direction} from ${fmt(prior.mean)} to ${fmt(recent.mean)}${unit} between the preceding and recent windows.`;
  const quality = mean([prior.quality, recent.quality].filter((q) => q !== null));
  const uncertainty = assessSeriesUncertainty({
    nRecent: recent.n, nPrior: prior.n, evidenceClass: series.evidenceClass, quality, z,
  });
  const evidence = [
    aggregateEvidence(series, windows.prior, 'mean', prior.mean),
    aggregateEvidence(series, windows.recent, 'mean', recent.mean),
    anchorEvidence(windows.prior[windows.prior.length - 1]),
    anchorEvidence(windows.recent[windows.recent.length - 1]),
  ];
  if (z !== null) evidence.push(derivedEvidence(`z(${series.key})`, z, 'sigma', recent.lastTime));

  return finalizeFinding({
    domain, kind: 'change', finding, evidence,
    context: { geo: geoContext(series.points.map((p) => p.row)), time: timeContext(series.points) },
    method: 'Recent third of the series compared with the immediately preceding window of equal size; statistic = difference of window means; meaningfulness requires the larger of the domain absolute floor and the domain relative floor applied to the prior mean. Duplicate (time, value) records are collapsed and simulated records are excluded.',
    uncertainty,
    limitations: [
      'The comparison is descriptive, not causal; windows may straddle diurnal, seasonal or synoptic cycles.',
      ...(series.evidenceClass === 'regional_model' || series.evidenceClass === 'satellite_derived'
        ? ['The source is a modelled or remote product, not a point measurement.'] : []),
      ...(quality === null ? ['Provider data quality is not independently verified.'] : []),
    ],
    nextSteps: [
      'Inspect the referenced records in both windows.',
      'Cross-check the same parameter against an independent source before acting.',
      ...(series.evidenceClass === 'regional_model' || series.evidenceClass === 'satellite_derived'
        ? ['Compare with a ground station to separate a regional signal from a local one.'] : []),
    ],
    confidence: seriesConfidence({ uncertainty: uncertainty.level, evidenceClass: series.evidenceClass, quality, nTotal: series.points.length }),
  });
}

function unusualPatternInterpretation(series) {
  if (series.points.length < 10) return null;
  // Scan recent points against everything before them: a spike is meaningful
  // even when the very latest value has already returned to normal.
  const scanStart = Math.max(8, series.points.length - 10);
  let best = null;
  for (let i = scanStart; i < series.points.length; i++) {
    const baseline = series.points.slice(0, i);
    if (baseline.length < 8) continue;
    const m = mean(baseline.map((p) => p.value));
    const sd = stdev(baseline.map((p) => p.value));
    if (m === null || sd === null || sd <= 0) continue;
    const z = (series.points[i].value - m) / sd;
    if (!best || Math.abs(z) > Math.abs(best.z)) {
      best = { point: series.points[i], baseline, m, sd, z };
    }
  }
  if (!best) return null;
  const threshold = thresholdFor(series.param);
  if (Math.abs(best.z) < threshold.z) return null;
  const { point: last } = best;
  const m = best.m;
  const sd = best.sd;
  const z = best.z;
  const baseline = best.baseline;

  const domain = domainForParam(series.param, series.source);
  const label = DOMAIN_RULES[domain]?.label || 'Environmental';
  const unit = series.unit ? ` ${series.unit}` : '';
  const finding = `${label}: a recent ${series.param} value ${fmt(last.value)}${unit} from ${sourceLabel(series.source)} is ${fmt(z)}σ from the preceding baseline mean ${fmt(m)} (SD ${fmt(sd)}).`;
  const quality = mean(series.points.map((p) => p.quality).filter((q) => q !== null));
  const uncertainty = assessSeriesUncertainty({
    nRecent: 1, nPrior: baseline.length, evidenceClass: series.evidenceClass, quality, z,
  });
  const evidence = [
    anchorEvidence(last),
    aggregateEvidence(series, baseline, 'mean', m),
    aggregateEvidence(series, baseline, 'sd', sd),
    derivedEvidence(`z(${series.key})`, z, 'sigma', last.time),
  ];

  return finalizeFinding({
    domain, kind: 'unusual_pattern', finding, evidence,
    context: { geo: geoContext([last.row]), time: timeContext(series.points) },
    method: 'A candidate value from the most recent observations compared with the mean and sample standard deviation of all preceding observations of the same series; z = (candidate - baseline mean) / baseline SD. Requires a non-zero baseline SD; the largest absolute z in the recent window is reported.',
    uncertainty,
    limitations: [
      'A single extreme value can be an environmental event, a sensor fault or an ingestion error; this finding does not distinguish them.',
      'Baseline statistics assume the preceding window is representative.',
      ...(series.evidenceClass === 'regional_model' || series.evidenceClass === 'satellite_derived'
        ? ['The source is a modelled or remote product, not a point measurement.'] : []),
    ],
    nextSteps: [
      'Inspect the flagged record and its retrieval time.',
      'Check neighbouring records and an independent source for the same period.',
      'Check device/source health to rule out a sensor or ingestion fault.',
    ],
    confidence: 'provisional',
  });
}

function historicalShiftInterpretation(series) {
  if (series.points.length < 14) return null;
  const spanDays = (Date.parse(series.points[series.points.length - 1].time) - Date.parse(series.points[0].time)) / DAY_MS;
  if (!(spanDays >= 7)) return null;
  const k = Math.min(10, Math.max(3, Math.ceil(series.points.length * 0.15)));
  const baselinePoints = series.points.slice(0, -k);
  const recentPoints = series.points.slice(-k);
  if (baselinePoints.length < 7 || recentPoints.length < 3) return null;
  const baseline = windowStats(baselinePoints);
  const recent = windowStats(recentPoints);
  const delta = recent.mean - baseline.mean;
  const threshold = thresholdFor(series.param);
  const required = Math.max(threshold.minAbs, threshold.minRel * Math.abs(baseline.mean));
  if (!(required > 0) || Math.abs(delta) < required) return null;

  const domain = domainForParam(series.param, series.source);
  const label = DOMAIN_RULES[domain]?.label || 'Environmental';
  const direction = delta > 0 ? 'higher' : 'lower';
  const unit = series.unit ? ` ${series.unit}` : '';
  const finding = `${label}: recent ${series.param} from ${sourceLabel(series.source)} is ${direction} than its earlier baseline (${fmt(recent.mean)} versus ${fmt(baseline.mean)}${unit}).`;
  const quality = mean([baseline.quality, recent.quality].filter((q) => q !== null));
  const uncertainty = assessSeriesUncertainty({
    nRecent: recent.n, nPrior: baseline.n, evidenceClass: series.evidenceClass, quality, z: null,
  });
  const evidence = [
    aggregateEvidence(series, baselinePoints, 'mean', baseline.mean),
    aggregateEvidence(series, recentPoints, 'mean', recent.mean),
    anchorEvidence(baselinePoints[baselinePoints.length - 1]),
    anchorEvidence(recentPoints[recentPoints.length - 1]),
  ];

  return finalizeFinding({
    domain, kind: 'historical_shift', finding, evidence,
    context: { geo: geoContext(series.points.map((p) => p.row)), time: timeContext(series.points) },
    method: 'Most recent observations compared with the mean of all earlier observations in the persisted record; the earlier window is the historical reference, not a seasonal normal.',
    uncertainty,
    limitations: [
      'The baseline is the available record, not a climatological normal; seasonality and changing source coverage can produce the same shift.',
      'Descriptive difference only; no attribution is implied.',
      ...(series.evidenceClass === 'regional_model' || series.evidenceClass === 'satellite_derived'
        ? ['The source is a modelled or remote product, not a point measurement.'] : []),
    ],
    nextSteps: [
      'Inspect the baseline and recent records referenced in the evidence.',
      'Check whether source coverage, station identity or instrument changed between the windows.',
    ],
    confidence: 'provisional',
  });
}

function geographicDifferenceInterpretations(seriesList) {
  const groups = new Map();
  for (const series of seriesList) {
    if (!series.points.length) continue;
    const last = series.points[series.points.length - 1];
    const key = `${series.param}|${series.unit}|${scopeGroup(series.geoScope)}`;
    let group = groups.get(key);
    if (!group) { group = new Map(); groups.set(key, group); }
    const station = series.station || `source:${series.source}`;
    const existing = group.get(station);
    if (!existing || existing.time < last.time) {
      group.set(station, { series, point: last, time: last.time });
    }
  }

  const out = [];
  for (const [key, stations] of groups) {
    if (stations.size < 2) continue;
    const entries = [...stations.values()].sort((a, b) => (a.time < b.time ? 1 : -1));
    const a = entries[0];
    const b = entries[1];
    if (Math.abs(Date.parse(a.time) - Date.parse(b.time)) > 6 * 3600000) continue;
    const distance = haversineKm(
      { lat: a.point.latitude, lon: a.point.longitude },
      { lat: b.point.latitude, lon: b.point.longitude },
    );
    if (distance !== null && distance < 1) continue; // same location, duplicate identity
    const diff = a.point.value - b.point.value;
    const threshold = thresholdFor(a.series.param);
    const required = Math.max(threshold.minAbs, threshold.minRel * Math.abs(mean([a.point.value, b.point.value])));
    if (!(required > 0) || Math.abs(diff) < required) continue;

    const domain = domainForParam(a.series.param, a.series.source);
    const label = DOMAIN_RULES[domain]?.label || 'Environmental';
    const unit = a.series.unit ? ` ${a.series.unit}` : '';
    const finding = `${label}: two ${scopeGroup(a.series.geoScope)} locations report ${a.series.param} of ${fmt(a.point.value)} and ${fmt(b.point.value)}${unit} within the same time window (difference ${fmt(diff)}${unit}).`;
    const evidence = [
      anchorEvidence(a.point),
      anchorEvidence(b.point),
      derivedEvidence(`difference(${a.series.param})`, diff, a.series.unit, a.time),
    ];
    if (distance !== null) evidence.push(derivedEvidence(`distance(${a.point.id},${b.point.id})`, distance, 'km', a.time));

    out.push(finalizeFinding({
      domain, kind: 'geographic_difference', finding, evidence,
      context: { geo: geoContext([a.point.row, b.point.row]), time: `${b.time} to ${a.time}` },
      method: 'Latest value per station for the same parameter, unit and spatial-scope class within a six-hour tolerance; difference = first station minus second station; haversine distance between coordinates when both are known. Stations closer than one kilometre are treated as the same location.',
      uncertainty: {
        level: 'high',
        note: 'Different sites, instruments and calibration states; the difference is not a controlled comparison.',
      },
      limitations: [
        'Spatial representativeness differs between sites; a station is not an area average.',
        'Instrument type, calibration and height may differ between stations.',
        'The comparison is descriptive, not causal.',
      ],
      nextSteps: [
        'Inspect both referenced station records and their metadata.',
        'Check elevations, instrument types and calibration dates before comparing.',
      ],
      confidence: 'provisional',
    }));
  }
  return out;
}

function eventCountInterpretations(rows) {
  const firms = rows.filter((r) => r.source_type === 'nasa_firms' && r.time && r.evidence_class !== 'simulated');
  if (firms.length < 6) return [];
  const byDay = new Map();
  for (const row of firms) {
    const day = row.time.slice(0, 10);
    byDay.set(day, (byDay.get(day) || 0) + 1);
  }
  const days = [...byDay.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (days.length < 4) return [];
  const counts = days.map(([, c]) => c);
  const latest = counts[counts.length - 1];
  const prior = counts.slice(0, -1);
  const m = mean(prior);
  const sd = stdev(prior);
  if (m === null || sd === null || sd <= 0) return [];
  const z = (latest - m) / sd;
  if (z < 3) return [];

  const latestRows = firms.filter((r) => r.time.slice(0, 10) === days[days.length - 1][0]);
  const anchor = latestRows[latestRows.length - 1];
  const evidence = [
    {
      ref: `nasa_firms?group_by=day&stat=count&day=${days[days.length - 1][0]}`,
      value: latest,
      unit: 'detections',
      source: 'nasa_firms (satellite-derived product) daily count',
      time: anchor.time,
      evidence_class: 'satellite_derived',
      observed_at: anchor.time,
      retrieved_at: anchor.retrieved_at || null,
      geo_scope: anchor.geo_scope || 'unknown',
    },
    {
      ref: `nasa_firms?group_by=day&stat=mean&from=${days[0][0]}&to=${days[days.length - 2][0]}&n=${days.length - 1}`,
      value: round(m),
      unit: 'detections',
      source: 'nasa_firms (satellite-derived product) prior daily mean',
      time: `${days[days.length - 2][0]}T00:00:00.000Z`,
      evidence_class: 'satellite_derived',
      observed_at: `${days[days.length - 2][0]}T00:00:00.000Z`,
      retrieved_at: null,
    },
    derivedEvidence('z(daily fire detections)', z, 'sigma', anchor.time),
    anchorEvidence({
      id: anchor.id, value: latest, unit: 'detections', time: anchor.time, row: anchor,
    }),
  ];

  return [finalizeFinding({
    domain: 'events', kind: 'event_count_change',
    finding: `Environmental events: the most recent day has ${latest} fire detections versus a preceding daily mean of ${fmt(m)} (z = ${fmt(z)}).`,
    evidence,
    context: { geo: geoContext(latestRows), time: `${days[0][0]} to ${days[days.length - 1][0]}` },
    method: 'Daily detection counts from persisted satellite detections; latest day compared with the mean and sample SD of all preceding days; z = (latest - mean) / SD.',
    uncertainty: { level: 'medium', note: 'Detection counts depend on satellite overpass and cloud cover, not only on fire activity.' },
    limitations: [
      'Satellite detection counts are not burned area or fire intensity.',
      'Overpass timing and cloud cover can change counts without any change in fire activity.',
    ],
    nextSteps: [
      'Inspect the latest detections and their coordinates.',
      'Compare with the previous days and with ground reports before concluding an escalation.',
    ],
    confidence: 'provisional',
  })];
}

function dataQualityInterpretations(bundle, now) {
  const out = [];
  const bySource = new Map();
  for (const row of bundle.external) {
    if (!bySource.has(row.source_type)) bySource.set(row.source_type, []);
    bySource.get(row.source_type).push(row);
  }

  for (const [source, rowsRaw] of bySource) {
    const rows = rowsRaw.filter((r) => r.time && !r.is_simulated).sort((a, b) => (a.time < b.time ? -1 : 1));
    if (!rows.length) continue;
    const latest = rows[rows.length - 1];
    const ageDays = round((now.getTime() - Date.parse(latest.time)) / DAY_MS, 1);
    const domain = domainForParam(Object.keys(latest.parameters || {})[0] || '', source);
    const staleDays = staleDaysFor(latest.evidence_class, domain);

    if (ageDays !== null && ageDays > staleDays) {
      out.push(finalizeFinding({
        domain, kind: 'source_availability',
        finding: `Source availability: the latest observation for ${sourceLabel(source)} is ${fmt(ageDays)} days old.`,
        evidence: [
          {
            ref: `external_readings?source_type=${encodeURIComponent(source)}&order_by=COALESCE(observed_at,timestamp)&direction=desc&limit=1&as_of=${now.toISOString()}`,
            value: ageDays, unit: 'days',
            source: `${source} (${evidenceClassLabel(latest.evidence_class)}) latest observation age`,
            time: latest.time,
            evidence_class: latest.evidence_class,
            observed_at: latest.time,
            retrieved_at: latest.retrieved_at || null,
            geo_scope: latest.geo_scope || 'unknown',
          },
          anchorEvidence({
            id: latest.id, value: Object.values(latest.parameters || {})[0]?.value, unit: Object.values(latest.parameters || {})[0]?.unit,
            time: latest.time, row: latest,
          }),
        ].filter((e) => e && e.value !== null && e.value !== undefined && Number.isFinite(Number(e.value))),
        context: { geo: geoContext([latest]), time: `${latest.time} to ${now.toISOString()}` },
        method: 'Age of the latest persisted record for the source compared with the staleness budget for its evidence class and domain; age = evaluation time minus observation time.',
        uncertainty: { level: 'low', note: 'Availability is directly observable from persisted records.' },
        limitations: [
          'A stale source may still be healthy but idle; this finding only says no new evidence was persisted.',
          'Retrieval time is not observation time; the age uses the observation timestamp.',
        ],
        nextSteps: [
          'Check the source registry fetch status and the ingestion logs for this source.',
          'Inspect the latest record before assuming the source stopped reporting.',
        ],
        confidence: 'verified',
      }));
    }

    const qualityRows = rows.filter((r) => r.quality !== null);
    if (qualityRows.length >= 4) {
      const half = Math.floor(qualityRows.length / 2);
      const earlier = qualityRows.slice(0, half);
      const recent = qualityRows.slice(half);
      const earlierMean = mean(earlier.map((r) => r.quality));
      const recentMean = mean(recent.map((r) => r.quality));
      if (earlierMean !== null && recentMean !== null && earlierMean - recentMean >= 0.15) {
        out.push(finalizeFinding({
          domain, kind: 'data_quality',
          finding: `Data quality: reported quality for ${sourceLabel(source)} fell from ${fmt(earlierMean)} to ${fmt(recentMean)} between the earlier and recent halves of the window.`,
          evidence: [
            {
              ref: `external_readings?source_type=${encodeURIComponent(source)}&stat=mean_quality&half=earlier&from=${earlier[0].time}&to=${earlier[earlier.length - 1].time}&n=${earlier.length}`,
              value: round(earlierMean), unit: 'quality score',
              source: `${source} (${evidenceClassLabel(earlier[0].evidence_class)}) earlier-half mean quality`,
              time: earlier[earlier.length - 1].time,
              evidence_class: earlier[0].evidence_class,
              observed_at: earlier[earlier.length - 1].time,
              retrieved_at: null,
            },
            {
              ref: `external_readings?source_type=${encodeURIComponent(source)}&stat=mean_quality&half=recent&from=${recent[0].time}&to=${recent[recent.length - 1].time}&n=${recent.length}`,
              value: round(recentMean), unit: 'quality score',
              source: `${source} (${evidenceClassLabel(recent[0].evidence_class)}) recent-half mean quality`,
              time: recent[recent.length - 1].time,
              evidence_class: recent[0].evidence_class,
              observed_at: recent[recent.length - 1].time,
              retrieved_at: null,
            },
          ],
          context: { geo: geoContext(rows.slice(0, 3)), time: `${rows[0].time} to ${latest.time}` },
          method: 'Provider-reported data_quality split into earlier and recent halves by observation order; difference of means compared with a fixed materiality floor.',
          uncertainty: { level: 'medium', note: 'Quality scores are provider-reported and may reflect different scoring methodology over time.' },
          limitations: [
            'A change in the provider scoring method can look like a change in data quality.',
            'The split by observation order is not a controlled before/after comparison.',
          ],
          nextSteps: [
            'Inspect recent records and their quality metadata.',
            'Check whether the provider changed its quality policy or station set.',
          ],
          confidence: 'provisional',
        }));
      }
    }

    const unknownScope = rows.filter((r) => r.geo_scope === 'unknown').length;
    if (rows.length >= 5 && unknownScope / rows.length >= 0.5) {
      const share = unknownScope / rows.length;
      out.push(finalizeFinding({
        domain, kind: 'data_quality',
        finding: `Geospatial metadata: a majority of ${sourceLabel(source)} records carry unknown geospatial scope.`,
        evidence: [{
          ref: `external_readings?source_type=${encodeURIComponent(source)}&geo_scope=unknown&stat=share&n=${rows.length}`,
          value: round(share, 3), unit: 'fraction',
          source: `${source} (${evidenceClassLabel(latest.evidence_class)}) unknown-scope share`,
          time: latest.time,
          evidence_class: latest.evidence_class,
          observed_at: latest.time,
          retrieved_at: latest.retrieved_at || null,
          geo_scope: 'unknown',
        }],
        context: { geo: geoContext(rows.slice(0, 3)), time: `${rows[0].time} to ${latest.time}` },
        method: 'Count of records whose persisted geo_scope is unknown divided by all records of the source in the window.',
        uncertainty: { level: 'low', note: 'Scope labels are persisted metadata and can be counted directly.' },
        limitations: ['Unknown scope does not mean the source is wrong, only that its spatial meaning is not recorded.'],
        nextSteps: ['Inspect the source ingestion mapping for geospatial scope.'],
        confidence: 'verified',
      }));
    }

    const simulated = rowsRaw.filter((r) => r.is_simulated).length;
    if (simulated > 0) {
      out.push(finalizeFinding({
        domain, kind: 'data_quality',
        finding: `Provenance: ${sourceLabel(source)} returned simulated records; they are excluded from every measurement finding.`,
        evidence: [{
          ref: `external_readings?source_type=${encodeURIComponent(source)}&is_simulated=true`,
          value: simulated, unit: 'records', source: `${source} simulated rows`, time: latest.time,
          evidence_class: 'simulated', observed_at: latest.time, retrieved_at: latest.retrieved_at || null,
        }],
        context: { geo: geoContext(rows.slice(0, 3)), time: `${rows[0].time} to ${latest.time}` },
        method: 'Count of rows explicitly flagged is_simulated.',
        uncertainty: { level: 'low', note: 'The flag is persisted per record.' },
        limitations: ['Legacy rows may predate the simulation flag and be classified as unknown instead.'],
        nextSteps: ['Check which ingestion adapter produced the simulated rows.'],
        confidence: 'verified',
      }));
    }
  }
  return out;
}

function registryInterpretations(bundle, now) {
  const out = [];
  for (const reg of bundle.registry) {
    const lastFetch = toIso(reg.last_fetch);
    const active = reg.active !== false;
    const typeWord = String(reg.type || 'data').replace(/[^a-z_]/gi, '').toLowerCase() || 'data';
    if (active && lastFetch) {
      const ageDays = round((now.getTime() - Date.parse(lastFetch)) / DAY_MS, 1);
      if (ageDays !== null && ageDays > 7) {
        out.push(finalizeFinding({
          domain: 'cross', kind: 'source_availability',
          finding: `Source registry: a registered ${typeWord} source has not fetched new data for ${fmt(ageDays)} days.`,
          evidence: [{
            ref: `global_data_sources:${reg.id}`, value: ageDays, unit: 'days since last fetch',
            source: `source registry (${reg.name})`, time: lastFetch,
            evidence_class: 'deterministic_calculation', observed_at: lastFetch, retrieved_at: lastFetch,
          }],
          context: { geo: `${typeWord} source${reg.country ? ` · ${reg.country}` : ''}`, time: `${lastFetch} to ${now.toISOString()}` },
          method: 'Age of the registry last_fetch value compared with a fixed staleness budget; last_fetch is a fetch time, not an observation time.',
          uncertainty: { level: 'low', note: 'The registry timestamp is directly observable.' },
          limitations: ['A stale fetch timestamp may reflect a scheduler outage rather than a data outage.'],
          nextSteps: ['Check the ingestion scheduler for this source.', 'Inspect the latest persisted record for the source.'],
          confidence: 'verified',
        }));
      }
    }
    if (!active && lastFetch) {
      out.push(finalizeFinding({
        domain: 'cross', kind: 'source_availability',
        finding: 'Source registry: a registered source is marked inactive although it has a recorded fetch history.',
        evidence: [{
          ref: `global_data_sources:${reg.id}`, value: 0, unit: 'active flag',
          source: `source registry (${reg.name})`, time: lastFetch,
          evidence_class: 'deterministic_calculation', observed_at: lastFetch, retrieved_at: lastFetch,
        }],
        context: { geo: `${typeWord} source${reg.country ? ` · ${reg.country}` : ''}`, time: lastFetch },
        method: 'Registry active flag read directly; a zero value means inactive.',
        uncertainty: { level: 'low', note: 'The flag is directly observable.' },
        limitations: ['Inactive may be an intentional decommission; no inference about data validity is made.'],
        nextSteps: ['Confirm whether the source was intentionally decommissioned.'],
        confidence: 'verified',
      }));
    }
  }
  return out;
}

/* ---------------------------------------------------------------------------
 * Forecast interpretation
 * ------------------------------------------------------------------------- */

function sanitizeString(value, max = 120) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function normalizeForecast(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw badRequest('forecast must be an object');
  const supplied = (v) => v !== undefined && v !== null && v !== '';
  const center = finiteNumber(raw.center);
  const lower = finiteNumber(raw.lower);
  const upper = finiteNumber(raw.upper);
  if (supplied(raw.center) && center === null) throw badRequest('forecast.center must be a finite number');
  if (supplied(raw.lower) && lower === null) throw badRequest('forecast.lower must be a finite number');
  if (supplied(raw.upper) && upper === null) throw badRequest('forecast.upper must be a finite number');
  const horizon = finiteNumber(raw.horizon);
  if (supplied(raw.horizon) && horizon === null) throw badRequest('forecast.horizon must be a finite number');
  const statusRaw = sanitizeString(raw.status, 30).toLowerCase();
  const status = ['ok', 'insufficient_data', 'unavailable'].includes(statusRaw)
    ? statusRaw : (center === null ? 'unavailable' : 'ok');
  if (center === null && status === 'ok') throw badRequest('forecast.center must be a finite number when status is ok');
  if ((lower === null) !== (upper === null)) throw badRequest('forecast.lower and forecast.upper must be supplied together');
  if (lower !== null && upper !== null) {
    if (lower > upper) throw badRequest('forecast.lower must be <= forecast.upper');
    if (center !== null && (center < lower || center > upper)) throw badRequest('forecast.center must lie inside [lower, upper]');
  }
  const model = raw.model && typeof raw.model === 'object' ? raw.model : {};
  const kindRaw = sanitizeString(model.kind, 20).toLowerCase();
  const baseline = raw.baseline && typeof raw.baseline === 'object' && finiteNumber(raw.baseline.value) !== null
    ? { name: sanitizeString(raw.baseline.name, 40) || 'baseline', value: finiteNumber(raw.baseline.value) }
    : null;
  const metrics = raw.metrics && typeof raw.metrics === 'object' ? raw.metrics : {};
  return {
    task: sanitizeString(raw.task, 60) || 'unknown',
    variable: sanitizeString(raw.variable, 80) || sanitizeString(raw.task, 60) || 'unknown',
    unit: sanitizeString(raw.unit, 30),
    site: {
      latitude: finiteNumber(raw.site?.latitude),
      longitude: finiteNumber(raw.site?.longitude),
      field_id: sanitizeString(raw.site?.field_id, 80) || null,
    },
    horizon,
    issued_at: toIso(raw.issued_at),
    model: {
      id: sanitizeString(model.id, 100) || 'unknown',
      version: sanitizeString(model.version, 60) || 'unknown',
      kind: ['learned', 'baseline', 'external'].includes(kindRaw) ? kindRaw : 'unknown',
    },
    center, lower, upper,
    baseline,
    metrics: {
      mae: finiteNumber(metrics.mae),
      rmse: finiteNumber(metrics.rmse),
      mase: finiteNumber(metrics.mase),
    },
    status,
    limitations: Array.isArray(raw.limitations)
      ? raw.limitations.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim().slice(0, 300)).slice(0, 8)
      : [],
  };
}

function benchmarkStatus(forecast) {
  if (!forecast || forecast.status !== 'ok' || forecast.center === null) return 'unavailable';
  const mase = forecast.metrics?.mase;
  if (mase === null || mase === undefined) return 'unvalidated';
  if (mase < 1) return 'beats_baseline';
  if (Math.abs(mase - 1) < 1e-9) return 'matches_baseline';
  return 'worse_than_baseline';
}

function intervalUncertainty(center, lower, upper) {
  if (center === null || lower === null || upper === null) {
    return { level: 'unknown', relative_width: null, note: 'No calibrated interval was supplied, so the uncertainty cannot be quantified.' };
  }
  const width = upper - lower;
  const scale = Math.max(Math.abs(center), 1e-9);
  const relative = width / scale;
  const level = relative <= 0.2 ? 'low' : relative <= 0.5 ? 'medium' : 'high';
  const notes = {
    low: 'The supplied interval is narrow relative to the central estimate; coverage is still a model claim, not a guarantee.',
    medium: 'The supplied interval is moderately wide relative to the central estimate.',
    high: 'The supplied interval is wide relative to the central estimate; the forecast is not precise.',
  };
  return { level, relative_width: round(relative, 4), note: notes[level] };
}

function forecastDomain(variable, task) {
  const v = String(variable || task || '').toLowerCase();
  if (/pm|no2|so2|o3|co2|air|aqi|ch4|aerosol/.test(v)) return 'air';
  if (/temp|humidity|wind|rain|precip|pressure|weather/.test(v)) return 'weather';
  if (/ndvi|soil|land/.test(v)) return 'land';
  if (/water|ph|do\b|tds|turbidity/.test(v)) return 'water';
  if (/yield|crop|agri/.test(v)) return 'agriculture';
  if (/fire|event/.test(v)) return 'events';
  return 'cross';
}

function interpretForecast(rawForecast, { observed = null, previous = null, now = new Date() } = {}) {
  const forecast = normalizeForecast(rawForecast);
  const domain = forecastDomain(forecast.variable, forecast.task);
  const evidenceClass = classifyForecast(forecast);
  const benchmark = benchmarkStatus(forecast);
  const uncertaintyInfo = intervalUncertainty(forecast.center, forecast.lower, forecast.upper);
  const issuedTime = forecast.issued_at;
  const refBase = `forecast:${forecast.model.id}@${issuedTime || 'issued-at-unknown'}`;
  const classLabel = evidenceClassLabel(evidenceClass);
  const unit = forecast.unit ? ` ${forecast.unit}` : '';
  const evidence = [];

  const push = (suffix, value, evUnit, source, time) => {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return;
    evidence.push({
      ref: `${refBase}${suffix}`,
      value: round(value),
      unit: evUnit || '',
      source: source || classLabel,
      time: time || issuedTime || null,
      evidence_class: evidenceClass,
      observed_at: time || issuedTime || null,
      retrieved_at: null,
    });
  };

  push(':center', forecast.center, forecast.unit, `${classLabel} center (${forecast.model.id} v${forecast.model.version})`);
  push(':lower', forecast.lower, forecast.unit, `${classLabel} lower bound`);
  push(':upper', forecast.upper, forecast.unit, `${classLabel} upper bound`);
  push(':horizon', forecast.horizon, 'horizon', `${classLabel} horizon`);
  if (forecast.baseline) push(':baseline', forecast.baseline.value, forecast.unit, `${forecast.baseline.name} baseline`);
  if (forecast.metrics.mase !== null) push(':mase', forecast.metrics.mase, 'MASE', 'benchmark metric (supplied)');
  if (forecast.metrics.mae !== null) push(':mae', forecast.metrics.mae, forecast.unit, 'benchmark metric (supplied)');
  if (observed && observed.value !== undefined) {
    evidence.push({
      ref: observed.ref || 'observation:unknown',
      value: round(observed.value),
      unit: observed.unit || forecast.unit || '',
      source: observed.source || 'latest matching observation',
      time: observed.time || null,
      evidence_class: CLASS_KEYS.includes(observed.evidence_class) ? observed.evidence_class : evidenceClassOf(observed),
      observed_at: observed.time || observed.observed_at || null,
      retrieved_at: observed.retrieved_at || null,
      geo_scope: observed.geo_scope || 'unknown',
    });
  }
  if (previous && previous.center !== null && previous.center !== undefined) {
    push(':previous-center', previous.center, forecast.unit, `${classLabel} previously issued center`);
    if (forecast.center !== null) {
      evidence.push({
        ref: `derived:revision(${forecast.model.id})`,
        value: round(forecast.center - previous.center),
        unit: forecast.unit || '',
        source: 'deterministic calculation',
        time: issuedTime || null,
        evidence_class: 'deterministic_calculation',
        observed_at: issuedTime || null,
        retrieved_at: null,
      });
    }
  }
  if (uncertaintyInfo.relative_width !== null) {
    evidence.push({
      ref: `derived:relative_width(${forecast.model.id})`,
      value: uncertaintyInfo.relative_width,
      unit: 'fraction',
      source: 'deterministic calculation',
      time: issuedTime || null,
      evidence_class: 'deterministic_calculation',
      observed_at: issuedTime || null,
      retrieved_at: null,
    });
  }

  // Predicted change is a derived quantity and therefore explicit evidence,
  // never a number that only exists in prose.
  let deltaVsBaseline = null;
  if (forecast.baseline && forecast.center !== null) {
    deltaVsBaseline = forecast.center - forecast.baseline.value;
    evidence.push({
      ref: `derived:delta_vs_baseline(${forecast.model.id})`,
      value: round(deltaVsBaseline),
      unit: forecast.unit || '',
      source: 'deterministic calculation',
      time: issuedTime || null,
      evidence_class: 'deterministic_calculation',
      observed_at: issuedTime || null,
      retrieved_at: null,
    });
  }
  const observedComparable = observed && observed.value !== undefined && forecast.center !== null
    && ((!forecast.unit && !observed.unit) || forecast.unit === observed.unit);
  let deltaVsObserved = null;
  if (observedComparable) {
    deltaVsObserved = forecast.center - observed.value;
    evidence.push({
      ref: `derived:delta_vs_observed(${forecast.model.id})`,
      value: round(deltaVsObserved),
      unit: forecast.unit || observed.unit || '',
      source: 'deterministic calculation',
      time: issuedTime || null,
      evidence_class: 'deterministic_calculation',
      observed_at: issuedTime || null,
      retrieved_at: null,
    });
  }

  let finding;
  if (forecast.status !== 'ok' || forecast.center === null) {
    finding = `${classLabel} for ${forecast.variable} is not usable: the forecast engine reported ${forecast.status}.`;
  } else {
    finding = `${classLabel} for ${forecast.variable} at the requested site`;
    if (forecast.horizon !== null) finding += ` (horizon ${fmt(forecast.horizon)})`;
    finding += `: center ${fmt(forecast.center)}${unit}`;
    if (forecast.lower !== null && forecast.upper !== null) {
      finding += `, interval ${fmt(forecast.lower)} to ${fmt(forecast.upper)}`;
    }
    if (forecast.baseline) finding += `, ${forecast.baseline.name} baseline ${fmt(forecast.baseline.value)}`;
    if (deltaVsBaseline !== null) finding += `, change versus baseline ${fmt(deltaVsBaseline)}`;
    if (observed && observed.value !== undefined) finding += `, latest matching observation ${fmt(observed.value)}`;
    if (deltaVsObserved !== null) finding += `, change versus latest observation ${fmt(deltaVsObserved)}`;
    if (previous && previous.center !== null && previous.center !== undefined) {
      finding += `, previous issued center ${fmt(previous.center)}`;
    }
    if (forecast.metrics.mase !== null) finding += `, supplied MASE ${fmt(forecast.metrics.mase)}`;
    finding += '.';
  }

  const limitations = unique([
    'A forecast is model output, not an observation.',
    'Interval coverage depends on the model calibration; an interval is not a guarantee.',
    ...(benchmark === 'unvalidated' ? ['No benchmark metric was supplied; this forecast is unvalidated.'] : []),
    ...(benchmark === 'worse_than_baseline' ? ['Supplied metrics do not show an improvement over the reference baseline.'] : []),
    ...(evidenceClass === 'external_forecast' ? ['External provider forecast; it is not a PERN prediction.'] : []),
    ...(observed && observed.value !== undefined && !observedComparable
      ? ['The matching observation uses a different unit and was not compared numerically.'] : []),
    ...(forecast.status !== 'ok' ? [`The forecast engine reported status ${forecast.status}; no usable prediction is available.`] : []),
    ...forecast.limitations,
  ]);

  const nextSteps = unique([
    'Compare with the latest matching observation and its uncertainty before use.',
    'Inspect the model card and validation protocol for this forecast.',
    ...(benchmark === 'unvalidated' ? ['Treat as experimental until a locked-holdout benchmark is published.'] : []),
    ...(evidenceClass === 'external_forecast' ? ['Cross-check the provider forecast against PERN evidence.'] : []),
  ]);

  const confidence = forecast.status !== 'ok' || forecast.center === null
    ? 'insufficient_evidence'
    : (benchmark === 'beats_baseline' && forecast.lower !== null && forecast.upper !== null ? 'provisional' : 'provisional');

  return finalizeFinding({
    domain,
    kind: previous ? 'forecast_revision' : 'forecast',
    finding,
    evidence,
    context: {
      geo: `forecast site${forecast.site.field_id ? ` · field ${forecast.site.field_id}` : ''} · ${uncertaintyInfo.level} interval uncertainty`,
      time: issuedTime || 'issue time not supplied',
    },
    method: 'Forecast fields read directly from the supplied ForecastResult; interval uncertainty = (upper - lower) / |center|; benchmark status from supplied MASE against the unit baseline. No value is inferred when the forecast omits it.',
    uncertainty: { level: uncertaintyInfo.level, note: uncertaintyInfo.note },
    limitations,
    nextSteps,
    confidence,
    extras: {
      model: { id: forecast.model.id, version: forecast.model.version, kind: forecast.model.kind },
      benchmark_status: benchmark,
    },
  });
}

/* ---------------------------------------------------------------------------
 * Public: findings / decision support
 * ------------------------------------------------------------------------- */

// Latest persisted observation for a forecast variable, taken from the
// evidence already loaded for this request (no extra query, no client input).
function latestObservationFromRows(rows, variable) {
  const key = canonicalParameter(variable);
  if (!key) return null;
  const sorted = rows
    .filter((r) => r.time && r.evidence_class !== 'simulated' && r.parameters?.[key])
    .sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : b.id - a.id));
  const row = sorted[0];
  if (!row) return null;
  const entry = row.parameters[key];
  const value = finiteNumber(entry?.value);
  if (value === null) return null;
  return {
    ref: `${row.table}:${row.id}`,
    value,
    unit: typeof entry.unit === 'string' ? entry.unit : '',
    source: `${row.source_type} (${evidenceClassLabel(row.evidence_class)})`,
    time: row.time,
    evidence_class: row.evidence_class,
    observed_at: row.time,
    retrieved_at: row.retrieved_at || null,
    geo_scope: row.geo_scope || 'unknown',
  };
}

async function buildFindings(options = {}) {
  const now = options.now ? new Date(options.now) : new Date();
  if (Number.isNaN(now.getTime())) throw badRequest('now must be an ISO date/time');
  const domain = options.domain && options.domain !== 'cross' ? options.domain : null;
  if (options.domain && !DOMAINS.includes(options.domain)) throw badRequest(`domain must be one of ${DOMAINS.join(', ')}`);
  const kinds = Array.isArray(options.kinds) && options.kinds.length
    ? options.kinds.filter((k) => FINDING_KINDS.includes(k))
    : null;
  if (Array.isArray(options.kinds) && options.kinds.length && kinds.length !== options.kinds.length) {
    throw badRequest(`kinds must be a subset of ${FINDING_KINDS.join(', ')}`);
  }

  const bundle = await loadEvidenceBundle({
    source: options.source,
    since: options.since,
    until: options.until,
    bbox: options.bbox,
    // Evidence depth is separate from the number of interpretations returned:
    // a small page of findings still needs enough rows to compute windows.
    limit: options.evidenceLimit === undefined || options.evidenceLimit === null ? 5000 : options.evidenceLimit,
    includeDevices: options.includeDevices,
  });

  const allRows = [...bundle.external, ...bundle.device];
  const series = buildSeries(allRows);
  const interpretations = [];

  for (const s of series) {
    for (const builder of [seriesChangeInterpretation, unusualPatternInterpretation, historicalShiftInterpretation]) {
      const result = builder(s);
      if (result) interpretations.push(result);
    }
  }
  interpretations.push(...geographicDifferenceInterpretations(series));
  interpretations.push(...eventCountInterpretations(bundle.external));
  interpretations.push(...dataQualityInterpretations(bundle, now));
  interpretations.push(...registryInterpretations(bundle, now));

  if (Array.isArray(options.forecasts) && options.forecasts.length) {
    const grouped = new Map();
    for (const raw of options.forecasts) {
      const f = normalizeForecast(raw);
      const key = `${f.task}|${f.variable}|${f.site.latitude}|${f.site.longitude}|${f.horizon}`;
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(f);
    }
    for (const group of grouped.values()) {
      group.sort((a, b) => String(a.issued_at || '').localeCompare(String(b.issued_at || '')));
      for (let i = 0; i < group.length; i++) {
        interpretations.push(interpretForecast(group[i], {
          previous: i > 0 ? group[i - 1] : null,
          observed: latestObservationFromRows(allRows, group[i].variable),
          now,
        }));
      }
    }
  }

  const filtered = interpretations
    .filter((i) => !domain || i.domain === domain || i.domain === 'cross')
    .filter((i) => !kinds || kinds.includes(i.kind))
    .sort((a, b) => {
      const rank = { verified: 0, provisional: 1, insufficient_evidence: 2 };
      const byConfidence = (rank[a.confidence_state] ?? 3) - (rank[b.confidence_state] ?? 3);
      if (byConfidence !== 0) return byConfidence;
      const kindRank = { unusual_pattern: 0, change: 1, event_count_change: 2, historical_shift: 3, geographic_difference: 4, forecast_revision: 5, forecast: 6, data_quality: 7, source_availability: 8 };
      return (kindRank[a.kind] ?? 9) - (kindRank[b.kind] ?? 9);
    });

  const limit = clampInt(options.limit, 50, 1, 200);
  const page = filtered.slice(0, limit);
  const count = (state) => page.filter((i) => i.confidence_state === state).length;

  return {
    generatedAt: now.toISOString(),
    version: VERSION,
    domain: options.domain || 'cross',
    window: { since: options.since || null, until: options.until || null },
    interpretations: page,
    summary: {
      returned: page.length,
      verified: count('verified'),
      provisional: count('provisional'),
      insufficient_evidence: count('insufficient_evidence'),
      grounding_warnings: page.filter((i) => (i.evidence_grounding?.warnings || []).length > 0).length,
      grounding_blocked: page.filter((i) => (i.evidence_grounding?.blocking || []).length > 0).length,
    },
    provenance_legend: EVIDENCE_CLASSES,
    limitations: [
      'Findings describe persisted evidence; absence of a finding is not proof that nothing changed.',
      'Thresholds are domain reference rules, not regulatory determinations.',
    ],
  };
}

/**
 * Decision-support wrapper: the same traceable interpretations, grouped by how
 * much confidence the evidence supports. Only findings that warrant follow-up
 * carry suggested investigations; verified facts and insufficient-evidence
 * items are not turned into actions.
 */
async function buildDecisionSupport(options = {}) {
  const result = await buildFindings(options);
  const dedupeByFinding = (list) => {
    const seen = new Set();
    return list.filter((item) => {
      if (seen.has(item.finding)) return false;
      seen.add(item.finding);
      return true;
    });
  };
  const withFollowUp = result.interpretations.filter((i) => i.next_steps.length > 0);
  return {
    ...result,
    decision_support: {
      // Follow-up is suggested only for provisional findings; verified facts
      // need no investigation and insufficient evidence needs more data first.
      investigate: dedupeByFinding(withFollowUp.filter((i) => i.confidence_state === 'provisional').map((i) => ({
        finding: i.finding,
        confidence_state: i.confidence_state,
        next_steps: i.next_steps,
        evidence_refs: i.evidence.map((e) => e.ref),
      }))),
      collect_more_evidence: dedupeByFinding(withFollowUp.filter((i) => i.confidence_state === 'insufficient_evidence').map((i) => ({
        finding: i.finding,
        next_steps: i.next_steps,
        evidence_refs: i.evidence.map((e) => e.ref),
      }))),
      no_action_needed: result.interpretations.filter((i) => i.confidence_state === 'verified').map((i) => i.finding),
    },
  };
}

/* ---------------------------------------------------------------------------
 * Public: observability / grounding digest
 * ------------------------------------------------------------------------- */

async function findLatestObservation(param, { limit = 1 } = {}) {
  const key = canonicalParameter(param);
  if (!key) return null;
  const candidates = [];
  try {
    const { rows } = await runQuery(
      `SELECT id, source_type, parameters, station_name, geo_scope, retrieved_at,
         COALESCE(observed_at, timestamp) AS obs_time
       FROM external_readings WHERE parameters ? $1
       ORDER BY COALESCE(observed_at, timestamp) DESC NULLS LAST, id DESC LIMIT $2`,
      [key, clampInt(limit, 1, 1, 5)],
    );
    for (const row of rows || []) {
      const entry = row.parameters?.[key];
      const value = finiteNumber(entry?.value);
      if (value === null) continue;
      candidates.push({
        ref: `external_readings:${row.id}`,
        value, unit: entry.unit || '',
        source: `${row.source_type} (${evidenceClassLabel(classifyExternalRow(row))})`,
        time: toIso(row.obs_time),
        evidence_class: classifyExternalRow(row),
        observed_at: toIso(row.obs_time),
        retrieved_at: toIso(row.retrieved_at) || null,
        geo_scope: GEO_SCOPES.has(row.geo_scope) ? row.geo_scope : 'unknown',
      });
    }
  } catch (err) {
    logger.warn('[Interpretation] observation lookup failed', { error: err.message });
  }
  try {
    const { rows } = await runQuery(
      `SELECT id, device_id, sensors, COALESCE(observed_at, event_ts, created_at) AS obs_time
       FROM sensor_readings WHERE sensors ? $1
       ORDER BY COALESCE(observed_at, event_ts, created_at) DESC NULLS LAST, id DESC LIMIT $2`,
      [key, clampInt(limit, 1, 1, 5)],
    );
    for (const row of rows || []) {
      const entry = row.sensors?.[key];
      const value = finiteNumber(typeof entry === 'object' ? entry?.value : entry);
      if (value === null) continue;
      candidates.push({
        ref: `sensor_readings:${row.id}`,
        value, unit: typeof entry === 'object' ? entry?.unit || '' : '',
        source: `field sensors (${evidenceClassLabel('physical_observation')})`,
        time: toIso(row.obs_time),
        evidence_class: 'physical_observation',
        observed_at: toIso(row.obs_time),
        retrieved_at: null,
        geo_scope: 'point',
      });
    }
  } catch (err) {
    logger.warn('[Interpretation] device observation lookup failed', { error: err.message });
  }
  candidates.sort((a, b) => String(b.time || '').localeCompare(String(a.time || '')));
  return candidates[0] || null;
}

const digestCache = { at: 0, value: null, ttlMs: 60000 };

function resetDigestCache() {
  digestCache.at = 0;
  digestCache.value = null;
}

/**
 * Compact latest-per-source evidence summary for AI grounding prompts.
 * Deliberately excludes database ids and raw timestamps beyond the date so a
 * prompt cannot leak record identifiers, and labels every value with its
 * provenance class.
 */
async function latestEvidenceDigest({ force = false, now = Date.now() } = {}) {
  if (!force && digestCache.value && now - digestCache.at < digestCache.ttlMs) return digestCache.value;
  try {
    const result = await withTimeout(runQuery(
      `SELECT DISTINCT ON (source_type) id, source_type, parameters, geo_scope, provenance,
         is_simulated, station_name, COALESCE(observed_at, timestamp) AS obs_time
       FROM external_readings
       ORDER BY source_type, COALESCE(observed_at, timestamp) DESC NULLS LAST, id DESC`,
    ), 2000);
    if (result === TIMEOUT) return [];
    const { rows } = result;
    const digest = (rows || []).map((row) => {
      const params = cleanParameters(row.parameters);
      const entries = Object.entries(params)
        .filter(([, v]) => finiteNumber(v?.value) !== null)
        .slice(0, 6)
        .map(([name, v]) => ({ name, value: round(v.value), unit: typeof v.unit === 'string' ? v.unit : '' }));
      return {
        source: row.source_type,
        source_class: classifyExternalRow(row),
        geo_scope: GEO_SCOPES.has(row.geo_scope) ? row.geo_scope : 'unknown',
        station: row.station_name || null,
        observed_date: toIso(row.obs_time)?.slice(0, 10) || null,
        parameters: entries,
      };
    }).filter((d) => d.parameters.length > 0);
    digestCache.value = digest;
    digestCache.at = now;
    return digest;
  } catch (err) {
    logger.warn('[Interpretation] evidence digest unavailable', { error: err.message });
    return [];
  }
}

/* ---------------------------------------------------------------------------
 * Public: grounded AI narration
 * ------------------------------------------------------------------------- */

/**
 * Ask the LLM to narrate an existing InterpretationResult. The narrative is a
 * candidate only: it is accepted solely if every number it mentions already
 * exists in the interpretation's evidence. The deterministic finding is never
 * replaced by unvalidated model prose.
 */
async function narrateInterpretation(interpretation, { callJSON = llmClient.callJSON } = {}) {
  if (!interpretation || typeof interpretation !== 'object' || !interpretation.finding) {
    throw badRequest('interpretation with a finding is required');
  }
  const evidence = Array.isArray(interpretation.evidence) ? interpretation.evidence : [];

  // W5: the supplied interpretation is itself untrusted. Refuse to narrate an
  // interpretation whose own prose numbers are absent from its evidence, whose
  // provenance claims are unsupported, or which cites no evidence at all —
  // otherwise a fabricated finding would be echoed as deterministic truth.
  const suppliedViolations = evidenceViolations(interpretation);
  const suppliedAudit = auditEvidenceGrounding(interpretation);
  if (!evidence.length || suppliedViolations.length || suppliedAudit.blocking.length) {
    return {
      available: true,
      accepted: false,
      llm_rejected: false,
      provenance: 'ai_interpretation',
      reason: !evidence.length
        ? 'the supplied interpretation cites no evidence; narration refused'
        : suppliedViolations.length
          ? 'the supplied interpretation contains numbers absent from its evidence; narration refused'
          : 'the supplied interpretation makes provenance claims its evidence does not support; narration refused',
      ...(suppliedViolations.length ? { unbacked_numbers: suppliedViolations } : {}),
      ...(suppliedAudit.blocking.length ? { grounding_blocking: suppliedAudit.blocking } : {}),
      summary: null,
      next_steps: [],
      evidence_refs: unique(evidence.map((e) => e?.ref).filter(Boolean)),
    };
  }

  const allowed = evidence.map((e) => ({ value: e.value, unit: e.unit }));

  const systemPrompt = `You are an environmental interpretation assistant.
Summarize the supplied finding for an operator using ONLY the supplied evidence.
Strict rules:
- Never introduce a number that is not present in the evidence values.
- Never present a model, forecast or estimate as a measurement.
- Do not give instructions to act; suggest investigations only.
- If the evidence is insufficient, say so plainly instead of speculating.
Return STRICT JSON only: { "summary": "short factual summary", "next_steps": ["investigation", ...] }`;

  const userPrompt = `Finding: ${interpretation.finding}
Evidence values: ${JSON.stringify(allowed)}
Evidence records: ${JSON.stringify(evidence.map((e) => ({ ref: e.ref, source: e.source, time: e.time })))}
Context: ${JSON.stringify(interpretation.context || {})}
Uncertainty: ${JSON.stringify(interpretation.uncertainty || {})}
Limitations: ${JSON.stringify(interpretation.limitations || [])}
Confidence state: ${interpretation.confidence_state}`;

  const { data, meta } = await callJSON({ system: systemPrompt, user: userPrompt, temperature: 0.1, maxTokens: 400 });
  if (meta?.error || !data || typeof data.summary !== 'string' || !data.summary.trim()) {
    return {
      available: false,
      accepted: false,
      provenance: 'ai_interpretation',
      reason: meta?.error || 'empty or malformed LLM response',
      summary: null,
      next_steps: [],
    };
  }

  const nextSteps = Array.isArray(data.next_steps)
    ? data.next_steps.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim().slice(0, 300)).slice(0, 4)
    : [];
  const candidate = {
    finding: data.summary.trim().slice(0, 1200),
    method: interpretation.method,
    uncertainty: interpretation.uncertainty,
    limitations: interpretation.limitations,
    next_steps: nextSteps,
    evidence,
  };
  const evidenceRefs = unique(evidence.map((e) => e?.ref).filter(Boolean));
  const violations = evidenceViolations(candidate);
  if (violations.length) {
    return {
      available: true,
      accepted: false,
      llm_rejected: true,
      unbacked_numbers: violations,
      provenance: 'ai_interpretation',
      reason: 'the narrative contained numbers that are not present in the evidence',
      summary: null,
      next_steps: [],
      evidence_refs: evidenceRefs,
    };
  }

  return {
    available: true,
    accepted: true,
    llm_rejected: false,
    provenance: 'ai_interpretation',
    summary: candidate.finding,
    next_steps: nextSteps,
    evidence_refs: evidenceRefs,
    model: meta?.model || null,
  };
}

module.exports = {
  VERSION,
  DAY_MS,
  DOMAINS,
  FINDING_KINDS,
  UNCERTAINTY_LEVELS,
  CONFIDENCE_STATES,
  EVIDENCE_CLASSES,
  CLASS_KEYS,
  DOMAIN_RULES,
  evidenceClassLabel,
  classifyExternalRow,
  classifyDeviceRow,
  classifyForecast,
  domainsForParam,
  domainForParam,
  canonicalParameter,
  thresholdFor,
  numericTokens,
  evidenceNumbers,
  evidenceViolations,
  unbackedNumbers,
  enforceEvidenceConsistency,
  evidenceClassOf,
  auditEvidenceGrounding,
  applyGroundingAudit,
  setQueryRunner,
  resetQueryRunner,
  loadExternalRows,
  loadDeviceRows,
  loadRegistryRows,
  buildSeries,
  splitWindows,
  windowStats,
  benchmarkStatus,
  intervalUncertainty,
  normalizeForecast,
  interpretForecast,
  buildFindings,
  buildDecisionSupport,
  findLatestObservation,
  latestEvidenceDigest,
  resetDigestCache,
  narrateInterpretation,
};
