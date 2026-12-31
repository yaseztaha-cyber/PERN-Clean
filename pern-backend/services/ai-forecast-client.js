/**
 * PERN v4.0 — AI Forecast Client
 * Calls the pern-ai ForecastEngine (POST /v1/forecast) for calibrated
 * multi-horizon temperature forecasts with conditional-conformal intervals.
 * Never throws: on any failure it returns null so the caller can degrade
 * gracefully to the heuristic frontend forecast.
 *
 * Forecast task results follow the shared ForecastResult contract
 * (docs/intelligence/CONTRACTS.md §3):
 *   - internal PERN models are `kind: "learned" | "baseline"`,
 *   - external provider output is always `kind: "external"` with an
 *     `external:` model id and is never mixed with PERN predictions,
 *   - unsupported variables/horizons carry no number and state a reason.
 */
const logger = require('../utils/logger');

const AI_URL = process.env.PERN_AI_URL || 'http://localhost:8000';
const TIMEOUT_MS = parseInt(process.env.PERN_AI_TIMEOUT_MS || '4000', 10);
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX = 50;

const cache = new Map();
let lastError = null;
let lastSuccessAt = null;

// Variables forwarded to pern-ai. Temperature goes to POST /v1/forecast
// (single-artifact ForecastEngine); every other variable goes to
// POST /v1/forecast/tasks (MultiVariableForecastEngine), whose request and
// response both identify the variable. Responses are contract-validated and
// a variable mismatch is refused, so a temperature forecast can never be
// relabeled as humidity. When the multivariate artifact is not loaded,
// pern-ai answers an honest unavailable result, which is passed through.
const INTERNAL_VARIABLES = Object.freeze([
  'temperature', 'humidity', 'precipitation', 'wind', 'pm25', 'pm10', 'no2',
]);

const VARIABLE_META = Object.freeze({
  temperature: { task: 'temperature', unit: 'degC', aliases: ['temp'] },
  humidity: { task: 'humidity', unit: '%', aliases: ['relative_humidity', 'rh'] },
  precipitation: { task: 'precipitation', unit: 'mm', aliases: ['rain', 'precip'] },
  wind: { task: 'wind', unit: 'm/s', aliases: ['wind_speed'] },
  pm25: { task: 'pm25', unit: 'ug/m3', aliases: ['pm2.5'] },
  pm10: { task: 'pm10', unit: 'ug/m3', aliases: [] },
  no2: { task: 'no2', unit: 'ug/m3', aliases: ['nitrogen_dioxide'] },
});

// External providers keep their own id space so a provider forecast can
// never be presented as a PERN model.
const EXTERNAL_PROVIDERS = Object.freeze({
  'open-meteo': {
    modelId: 'external:open-meteo',
    version: 'forecast-api-v1',
    sourceId: 'open-meteo',
    supplies: ['temperature', 'precipitation'],
  },
});

const EXTERNAL_ROW_FIELDS = {
  temperature: 'temperature',
  precipitation: 'precipitation',
  humidity: 'humidity',
  wind: 'wind_speed',
};

function normalizeVariable(variable) {
  const key = String(variable || 'temperature').trim().toLowerCase();
  for (const [name, meta] of Object.entries(VARIABLE_META)) {
    if (key === name || meta.aliases.includes(key)) return name;
  }
  return null;
}

function key(input) {
  return `${input.latitude},${input.longitude}|${input.horizon}|${input.target_date}`;
}

async function getForecast(input = {}) {
  const lat = parseFloat(input.latitude);
  const lng = parseFloat(input.longitude);
  const horizon = Number(input.horizon);
  const target_date = input.target_date;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(horizon) || !target_date) {
    lastError = 'invalid forecast input (need latitude, longitude, horizon, target_date)';
    return null;
  }

  const cacheKey = key({ latitude: lat, longitude: lng, horizon, target_date });
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

  try {
    const res = await fetch(`${AI_URL}/v1/forecast`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        latitude: lat,
        longitude: lng,
        horizon,
        target_date,
        obs_temperature: input.obs_temperature,
        nwp_temperature: input.nwp_temperature,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`pern-ai HTTP ${res.status}`);
    const data = await res.json();
    // Additive provenance for product UI (Predictions calibrated cards):
    // a baseline must never render with the same label as a trained model.
    const classification = classifyForecastMethod(data.method);
    data.kind = classification.kind;
    data.source_class = classification.sourceClass;
    cache.set(cacheKey, { value: data, at: Date.now() });
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    lastError = null;
    lastSuccessAt = Date.now();
    return data;
  } catch (err) {
    lastError = err.message;
    logger.warn('[ForecastClient] pern-ai forecast unavailable', { error: err.message });
    return null;
  }
}

// ---------------------------------------------------------------- contract

const CONTRACT_KEYS = [
  'task', 'variable', 'site', 'horizon', 'issued_at', 'model',
  'center', 'lower', 'upper', 'baseline', 'metrics', 'status', 'limitations',
];

/**
 * Source classification for a served pern-ai temperature method. The three
 * classes are never conflated in product UI:
 *   ensemble     -> trained ML (LightGBM quantile ensemble in the artifact)
 *   nwp_mos      -> traditional ML (linear MOS recalibration of external NWP)
 *   anomaly/other-> statistical baseline (seasonal normal + anomaly persistence)
 */
function classifyForecastMethod(method) {
  if (method === 'ensemble') return { kind: 'learned', sourceClass: 'trained-ml' };
  if (method === 'nwp_mos') return { kind: 'learned', sourceClass: 'traditional-ml-mos' };
  return { kind: 'baseline', sourceClass: 'statistical-baseline' };
}

function finiteOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/**
 * Build a contract-valid ForecastResult. Throws only on programmer error
 * (a dishonest combination), never on upstream data.
 */
function forecastResult(fields = {}) {
  const task = fields.task;
  const kind = fields.model?.kind ?? null;
  const modelId = fields.model?.id ?? null;
  const status = fields.status || 'ok';
  let center = finiteOrNull(fields.center);
  let lower = finiteOrNull(fields.lower);
  let upper = finiteOrNull(fields.upper);
  const limitations = [...(fields.limitations || [])].filter(Boolean);

  if (kind === 'external' && !String(modelId || '').startsWith('external:')) {
    throw new Error('external forecasts need an external: model id');
  }
  if (kind !== 'external' && String(modelId || '').startsWith('external:')) {
    throw new Error('internal models must not use the external model id space');
  }
  if (status === 'ok') {
    if (center === null) throw new Error('an ok forecast needs a finite center');
    if ((lower === null) !== (upper === null)) throw new Error('half-open interval');
    if (lower !== null && !(lower <= center && center <= upper)) {
      throw new Error('interval must contain the center');
    }
    if (lower === null) limitations.push('no calibrated interval is attached to this result');
  } else {
    if (center !== null || lower !== null || upper !== null) {
      throw new Error('a non-ok forecast must not carry a number');
    }
    if (!fields.reason) throw new Error('a non-ok forecast needs a reason');
    if (!limitations.includes(fields.reason)) limitations.push(fields.reason);
  }

  const metrics = { mae: null, rmse: null, mase: null };
  for (const metric of Object.keys(metrics)) {
    if (fields.metrics && fields.metrics[metric] !== undefined) {
      metrics[metric] = finiteOrNull(fields.metrics[metric]);
    }
  }

  const result = {
    task,
    variable: fields.variable ?? null,
    unit: fields.unit ?? null,
    site: {
      latitude: finiteOrNull(fields.site?.latitude),
      longitude: finiteOrNull(fields.site?.longitude),
      field_id: fields.site?.field_id ?? null,
    },
    horizon: Number.isFinite(Number(fields.horizon)) ? Number(fields.horizon) : null,
    issued_at: fields.issued_at || new Date().toISOString(),
    model: { id: modelId, version: fields.model?.version ?? null, kind },
    center,
    lower,
    upper,
    baseline: fields.baseline
      ? { name: fields.baseline.name || 'persistence', value: finiteOrNull(fields.baseline.value) }
      : null,
    metrics,
    status,
    limitations,
  };
  if (fields.provenance) result.provenance = fields.provenance;
  if (fields.reason) result.reason = String(fields.reason);
  for (const contractKey of CONTRACT_KEYS) {
    if (!(contractKey in result)) throw new Error(`missing contract key ${contractKey}`);
  }
  return result;
}

function unavailableResult({ task, variable, unit, site, horizon, reason, reasonCode, model }) {
  return forecastResult({
    task, variable, unit, site, horizon,
    model: model || { id: null, version: null, kind: null },
    status: 'unavailable',
    reason,
    limitations: [reason],
    provenance: { reason_code: reasonCode || 'unavailable' },
  });
}

/**
 * Normalize a served /v1/forecast payload into a ForecastResult.
 * Only temperature is accepted today: the endpoint serves the temperature
 * artifact and the payload identifies its method, not its variable.
 */
function toForecastResult(payload, options = {}) {
  const variable = normalizeVariable(options.variable || 'temperature');
  const meta = VARIABLE_META[variable];
  const site = {
    latitude: finiteOrNull(payload.latitude ?? options.latitude),
    longitude: finiteOrNull(payload.longitude ?? options.longitude),
    field_id: options.field_id ?? null,
  };
  const horizon = Number(payload.horizon_days ?? options.horizon);
  const observed = finiteOrNull(options.observed);
  const method = payload.method;
  const kind = method === 'nwp_mos' || method === 'ensemble' ? 'learned' : 'baseline';

  const limitations = [];
  if (kind === 'baseline') {
    limitations.push('baseline center (seasonal normal + anomaly persistence), not a learned model');
  }
  if (method === 'anomaly') {
    limitations.push('no NWP input reached the engine: center is the anomaly-persistence baseline');
  }

  const metrics = {
    mae: finiteOrNull(payload.metrics?.mae),
    rmse: finiteOrNull(payload.metrics?.rmse ?? payload.rmse),
    mase: finiteOrNull(payload.metrics?.mase),
  };

  return forecastResult({
    task: meta.task,
    variable,
    unit: meta.unit,
    site,
    horizon,
    issued_at: payload.served_ts,
    model: {
      id: `pern.${variable}.${method || 'unknown'}`,
      version: payload.model_version ?? null,
      kind,
    },
    center: payload.center,
    lower: payload.lower,
    upper: payload.upper,
    baseline: { name: 'persistence', value: observed },
    metrics,
    status: 'ok',
    limitations,
    provenance: {
      service: 'pern-ai',
      endpoint: '/v1/forecast',
      method,
      bin_key: payload.bin_key ?? null,
      site_index: payload.site_index ?? null,
      alpha: payload.alpha ?? null,
      inflation: payload.inflation ?? null,
      rho: payload.rho ?? null,
      target_std: payload.target_std ?? null,
      nominal_coverage: payload.coverage ?? null,
      confidence: payload.confidence ?? null,
      supported_horizons: payload.supported_horizons ?? null,
    },
  });
}

/**
 * Forward one non-temperature variable to POST /v1/forecast/tasks on
 * pern-ai (MultiVariableForecastEngine). The served payload is already a
 * ForecastResult; it is re-validated through forecastResult() and refused
 * when its variable does not match the request. Never throws.
 */
async function getMultivariateTaskForecast(input, variable, common) {
  const meta = VARIABLE_META[variable];
  let payload;
  try {
    const res = await fetch(`${AI_URL}/v1/forecast/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        task: meta.task,
        latitude: common.site.latitude,
        longitude: common.site.longitude,
        horizon: Number(input.horizon),
        target_date: input.target_date,
        observed: finiteOrNull(input.observed ?? input.obs_temperature),
        nwp: input.nwp ?? input.nwp_temperature ?? null,
        field_id: input.field_id ?? null,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    payload = await res.json().catch(() => null);
    if (!res.ok && (!payload || payload.task === undefined)) {
      const detail = Array.isArray(payload?.detail)
        ? 'pern-ai rejected the multivariate forecast request (422)'
        : String(payload?.detail || `pern-ai HTTP ${res.status}`);
      return unavailableResult({
        ...common,
        reason: detail,
        reasonCode: Array.isArray(payload?.detail) ? 'invalid_input' : 'invalid_payload',
      });
    }
  } catch (err) {
    lastError = err.message;
    logger.warn('[ForecastClient] pern-ai multivariate forecast unavailable', { error: err.message });
    return unavailableResult({
      ...common,
      reason: err.message || 'pern-ai multivariate engine unreachable',
      reasonCode: 'engine_unreachable',
    });
  }
  if (!payload || payload.detail !== undefined && payload.task === undefined) {
    return unavailableResult({
      ...common,
      reason: String((payload && payload.detail) || 'pern-ai multivariate engine returned no result'),
      reasonCode: 'no_artifact',
    });
  }
  if (normalizeVariable(payload.variable) !== variable) {
    logger.warn('[ForecastClient] multivariate payload variable mismatch refused', {
      requested: variable, served: payload.variable,
    });
    return unavailableResult({
      ...common,
      reason: `pern-ai multivariate payload variable '${payload.variable}' does not match requested '${variable}'`,
      reasonCode: 'invalid_payload',
    });
  }
  lastError = null;
  lastSuccessAt = Date.now();
  try {
    return forecastResult({
      task: payload.task || meta.task,
      variable,
      unit: payload.unit ?? meta.unit,
      site: payload.site || common.site,
      horizon: payload.horizon ?? common.horizon,
      issued_at: payload.issued_at,
      model: payload.model,
      center: payload.center,
      lower: payload.lower,
      upper: payload.upper,
      baseline: payload.baseline,
      metrics: payload.metrics,
      status: payload.status || 'unavailable',
      limitations: payload.limitations || [],
      reason: payload.reason,
      provenance: {
        ...(payload.provenance || {}),
        service: 'pern-ai',
        endpoint: '/v1/forecast/tasks',
      },
    });
  } catch (err) {
    logger.warn('[ForecastClient] dishonest multivariate payload refused', { error: err.message });
    return unavailableResult({
      ...common,
      reason: `pern-ai multivariate payload failed contract validation: ${err.message}`,
      reasonCode: 'invalid_payload',
    });
  }
}

/**
 * Contract-shaped forecast for one variable/horizon. Never throws.
 */
async function getTaskForecast(input = {}) {
  const variable = normalizeVariable(input.variable);
  const horizon = Number(input.horizon);
  const site = {
    latitude: finiteOrNull(input.latitude),
    longitude: finiteOrNull(input.longitude),
    field_id: input.field_id ?? null,
  };
  const common = {
    task: variable ? VARIABLE_META[variable].task : String(input.variable || 'unknown'),
    variable,
    unit: variable ? VARIABLE_META[variable].unit : null,
    site,
    horizon,
  };
  if (!variable) {
    return unavailableResult({
      ...common,
      reason: `unknown forecast variable '${input.variable}'`,
      reasonCode: 'unsupported_variable',
    });
  }
  if (site.latitude === null || site.longitude === null
      || !Number.isFinite(horizon) || !input.target_date) {
    return unavailableResult({
      ...common,
      reason: 'invalid forecast input (need latitude, longitude, horizon, target_date)',
      reasonCode: 'invalid_input',
    });
  }
  if (!INTERNAL_VARIABLES.includes(variable)) {
    return unavailableResult({
      ...common,
      reason: `pern-ai does not expose a ${variable} forecast endpoint yet `
        + '(POST /v1/forecast serves the temperature artifact only)',
      reasonCode: 'unsupported_variable',
    });
  }

  if (variable !== 'temperature') {
    return getMultivariateTaskForecast(input, variable, common);
  }

  const payload = await getForecast(input);
  if (!payload) {
    return unavailableResult({
      ...common,
      reason: lastError || 'pern-ai forecast engine unreachable',
      reasonCode: 'engine_unreachable',
    });
  }
  if (payload.method === 'unavailable' || payload.center === null || payload.center === undefined) {
    return unavailableResult({
      ...common,
      reason: payload.detail || 'PERN forecast engine has no served artifact',
      reasonCode: 'no_artifact',
      model: { id: `pern.${variable}`, version: payload.model_version ?? null, kind: null },
    });
  }
  try {
    return toForecastResult(payload, {
      variable,
      latitude: site.latitude,
      longitude: site.longitude,
      field_id: site.field_id,
      horizon,
      observed: input.obs_temperature,
    });
  } catch (err) {
    logger.warn('[ForecastClient] dishonest pern-ai payload refused', { error: err.message });
    return unavailableResult({
      ...common,
      reason: `pern-ai payload failed contract validation: ${err.message}`,
      reasonCode: 'invalid_payload',
    });
  }
}

// ------------------------------------------------------- external providers

function externalResult({ provider, variable, site, horizon, center = null,
  status = 'ok', reason = null, reasonCode = null, row = null }) {
  const rec = EXTERNAL_PROVIDERS[provider];
  const limitations = [
    `External NWP provider output (${provider}); not a PERN model.`,
    'No PERN validation metrics or bias correction are attached.',
  ];
  if (status === 'ok') {
    limitations.push('Provider rows carry no uncertainty interval in this adapter.');
  }
  return forecastResult({
    task: VARIABLE_META[variable]?.task || variable,
    variable,
    unit: VARIABLE_META[variable]?.unit || null,
    site,
    horizon,
    model: { id: rec.modelId, version: rec.version, kind: 'external' },
    center,
    lower: null,
    upper: null,
    baseline: null,
    metrics: null,
    status,
    reason,
    limitations,
    provenance: {
      provider,
      source_id: rec.sourceId,
      model_id: rec.modelId,
      retrieved_at: new Date().toISOString(),
      simulated: Boolean(row && row.simulated),
      nwp_lead_hours: row ? row.nwp_lead_hours ?? null : null,
      timestamp: row ? row.timestamp ?? null : null,
      ...(reasonCode ? { reason_code: reasonCode } : {}),
    },
  });
}

/**
 * External forecast rows (Open-Meteo NWP), always labeled kind external.
 * Never falls back to simulated output; a provider failure is unavailable.
 */
async function getExternalForecast(input = {}) {
  const provider = String(input.provider || 'open-meteo');
  const variable = normalizeVariable(input.variable || 'temperature');
  const site = {
    latitude: finiteOrNull(input.latitude),
    longitude: finiteOrNull(input.longitude),
    field_id: input.field_id ?? null,
  };
  const base = { provider, variable: variable || String(input.variable), site, horizon: 1 };
  if (!variable) {
    return [forecastResult({
      task: 'temperature', variable: String(input.variable), site, horizon: 1,
      model: { id: null, version: null, kind: null },
      status: 'unavailable', reason: `unknown forecast variable '${input.variable}'`,
      limitations: ['unknown forecast variable'],
    })];
  }
  if (site.latitude === null || site.longitude === null) {
    return [externalResult({
      ...base, status: 'unavailable', reasonCode: 'invalid_input',
      reason: 'external forecast needs latitude and longitude',
    })];
  }
  if (!EXTERNAL_PROVIDERS[provider]) {
    return [externalResult({
      ...base, status: 'unavailable', reasonCode: 'unsupported_provider',
      reason: `unknown external provider '${provider}'`,
    })];
  }

  const source = require('./sources/open-meteo-source');
  const days = Math.max(1, Math.min(16, parseInt(input.days, 10) || 7));
  let rows;
  try {
    rows = await source.fetchForecast(site.latitude, site.longitude, days);
  } catch (err) {
    logger.warn('[ForecastClient] external forecast unavailable', { error: err.message });
    return [externalResult({
      ...base, status: 'unavailable', reasonCode: 'provider_unreachable',
      reason: `Open-Meteo fetch failed: ${err.message}`,
    })];
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    return [externalResult({
      ...base, status: 'unavailable', reasonCode: 'empty_provider_response',
      reason: 'Open-Meteo returned no forecast rows',
    })];
  }
  const field = EXTERNAL_ROW_FIELDS[variable];
  return rows.map((row, index) => {
    const lead = Number(row.nwp_lead_hours);
    const horizon = Number.isFinite(lead) ? Math.max(0, Math.round(lead / 24)) : index;
    const rowSite = {
      latitude: finiteOrNull(row.latitude ?? site.latitude),
      longitude: finiteOrNull(row.longitude ?? site.longitude),
      field_id: site.field_id,
    };
    if (row.simulated) {
      return externalResult({
        ...base, site: rowSite, horizon, row, status: 'unavailable',
        reasonCode: 'simulated_refused',
        reason: 'simulated provider output refused',
      });
    }
    const value = field ? finiteOrNull(row[field]) : null;
    if (value === null) {
      return externalResult({
        ...base, site: rowSite, horizon, row, status: 'insufficient_data',
        reasonCode: 'variable_not_supplied',
        reason: `Open-Meteo adapter did not supply ${variable} for this lead`,
      });
    }
    return externalResult({ ...base, site: rowSite, horizon, row, center: value });
  });
}

function listForecastTasks() {
  const tasks = Object.entries(VARIABLE_META).map(([variable, meta]) => ({
    task: meta.task,
    variable,
    unit: meta.unit,
    servedInternally: INTERNAL_VARIABLES.includes(variable),
    endpoint: variable === 'temperature' ? '/v1/forecast' : '/v1/forecast/tasks',
  }));
  tasks.push({
    task: 'virtual_sensor', variable: 'virtual_sensor', unit: null,
    servedInternally: false,
    inputs: ['temperature', 'humidity', 'wind'],
  });
  tasks.push({
    task: 'ndvi', variable: 'ndvi', unit: 'index', servedInternally: false,
    inputs: ['field NDVI observations'],
  });
  return tasks;
}

function resetCache() {
  cache.clear();
  lastError = null;
}

module.exports = {
  getForecast,
  getMultivariateTaskForecast,
  getTaskForecast,
  getExternalForecast,
  listForecastTasks,
  normalizeVariable,
  forecastResult,
  resetCache,
  getLastError: () => lastError,
  getLastSuccessAt: () => lastSuccessAt,
  INTERNAL_VARIABLES,
  EXTERNAL_PROVIDERS,
};
