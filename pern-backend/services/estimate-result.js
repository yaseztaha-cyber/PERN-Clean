/**
 * EstimateResult contract (Phase 11 W4).
 *
 * Mirrors the honesty rules of forecastResult() in ai-forecast-client.js:
 *   - non-ok  => no number. Here the builder NULLS OUT value/lower/upper
 *     instead of throwing (a supplied number is suppressed, and the
 *     suppression is recorded in limitations). Picked over throw so that
 *     inference adapters can degrade without exception plumbing.
 *   - ok      => finite value; interval both-or-neither and containing it.
 *     Dishonest ok combinations are programmer error and DO throw.
 *   - uncertainty present-but-uncalibrated must say so via `calibrated`.
 *
 * Two shapes, never merged:
 *   predictNow()      same-reading nowcast estimate (no horizon allowed)
 *   predictForecast() horizon estimate; wrapDerivedForecast() only adapts
 *                     an EXISTING ForecastResult (e.g. from
 *                     derived-virtual-forecast.generateDerivedForecastFromPern)
 *                     into this envelope — it never recomputes a formula.
 */
'use strict';

const ESTIMATE_STATUSES = Object.freeze([
  'ok', 'insufficient_inputs', 'ineligible_location', 'unsupported_target',
  'model_unavailable', 'inference_failed', 'experimental',
]);
const ESTIMATE_KINDS = Object.freeze([
  'ml_spatial_estimate', 'ml_estimate', 'formula_derived', 'experimental',
]);
const DEPLOYMENT_STATUSES = Object.freeze([
  'research', 'experimental', 'validated_pending_deployment', 'deployed',
  'degraded', 'rejected', 'unknown',
]);

function finiteOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function strOrNull(v) { return v === null || v === undefined || v === '' ? null : String(v); }
function arr(v) { return Array.isArray(v) ? [...v] : []; }

function normalizeUncertainty(u, statusIsOk) {
  if (!u || typeof u !== 'object') return null;
  if (!statusIsOk) return null; // non-ok carries no interval numbers at all
  const lower = finiteOrNull(u.lower);
  const upper = finiteOrNull(u.upper);
  if ((lower === null) !== (upper === null)) {
    throw new Error('uncertainty interval must be both-or-neither (lower/upper)');
  }
  return {
    lower, upper,
    method: strOrNull(u.method),
    calibrated: u.calibrated === undefined ? null : Boolean(u.calibrated),
    coverage: finiteOrNull(u.coverage),
    evaluated_coverage: finiteOrNull(u.evaluated_coverage),
    note: strOrNull(u.note),
  };
}

function estimateResult(fields = {}) {
  const status = fields.status || 'ok';
  const kind = fields.kind ?? null;
  if (!ESTIMATE_STATUSES.includes(status)) throw new Error(`unknown estimate status '${status}'`);
  if (kind !== null && !ESTIMATE_KINDS.includes(kind)) throw new Error(`unknown estimate kind '${kind}'`);
  const deploymentStatus = fields.deployment_status ?? fields.deploymentStatus ?? null;
  if (deploymentStatus !== null && !DEPLOYMENT_STATUSES.includes(deploymentStatus)) {
    throw new Error(`unknown deployment_status '${deploymentStatus}'`);
  }

  const isOk = status === 'ok';
  let value = finiteOrNull(fields.value);
  const limitations = arr(fields.limitations).filter(Boolean).map(String);
  const suppressed = !isOk && value !== null;
  if (!isOk) {
    if (suppressed) limitations.push('a value was supplied for a non-ok estimate and was suppressed (value=null)');
    value = null;
  }

  let uncertainty = normalizeUncertainty(fields.uncertainty, isOk);
  if (isOk) {
    if (value === null) throw new Error('an ok estimate needs a finite value');
    if (uncertainty && uncertainty.lower !== null && !(uncertainty.lower <= value && value <= uncertainty.upper)) {
      throw new Error('uncertainty interval must contain the value');
    }
    if (!uncertainty) limitations.push('no calibrated interval is attached to this result');
    else if (uncertainty.calibrated === false) limitations.push('uncertainty interval is not calibrated');
  } else {
    uncertainty = null;
    const reason = strOrNull(fields.reason) || `estimate status '${status}'`;
    if (!limitations.includes(reason)) limitations.push(reason);
  }

  let eligibility;
  if (fields.eligibility && typeof fields.eligibility === 'object') {
    eligibility = {
      eligible: fields.eligibility.eligible === undefined ? null : Boolean(fields.eligibility.eligible),
      reason: strOrNull(fields.eligibility.reason),
    };
  } else {
    eligibility = { eligible: isOk ? true : false, reason: isOk ? null : (strOrNull(fields.reason) || status) };
  }
  if (status === 'ineligible_location') eligibility.eligible = false;
  if (isOk && eligibility.eligible === false) {
    throw new Error('an ok estimate must not declare eligible=false');
  }

  const mode = fields.mode ?? null;
  if (mode !== null && !['nowcast', 'forecast'].includes(mode)) throw new Error(`unknown estimate mode '${mode}'`);

  const estimateTime = fields.estimate_time || fields.estimateTime || new Date().toISOString();
  if (Number.isNaN(Date.parse(estimateTime))) throw new Error('estimate_time must be a parseable timestamp');

  const result = {
    mode,
    status,
    kind,
    model_id: strOrNull(fields.model_id ?? fields.modelId),
    model_version: fields.model_version ?? fields.modelVersion ?? null,
    target: strOrNull(fields.target),
    value,
    unit: strOrNull(fields.unit),
    estimate_time: estimateTime,
    horizon: fields.horizon === undefined ? null : finiteOrNull(fields.horizon),
    target_date: strOrNull(fields.target_date ?? fields.targetDate),
    input_coverage: fields.input_coverage ?? fields.inputCoverage ?? null,
    sources: arr(fields.sources),
    provenance: fields.provenance && typeof fields.provenance === 'object' ? { ...fields.provenance } : {},
    uncertainty,
    eligibility,
    limitations,
    deployment_status: deploymentStatus,
  };
  if (fields.reason && !isOk) result.reason = String(fields.reason);
  if (fields.site) {
    result.site = {
      latitude: finiteOrNull(fields.site.latitude),
      longitude: finiteOrNull(fields.site.longitude),
      field_id: fields.site.field_id ?? null,
    };
  }
  return result;
}

/** Same-reading nowcast. A horizon/target_date here is programmer error. */
function predictNow(fields = {}) {
  if (fields.horizon !== undefined && fields.horizon !== null
      || fields.target_date !== undefined && fields.target_date !== null
      || fields.targetDate !== undefined && fields.targetDate !== null) {
    throw new Error('predictNow is a nowcast shape: horizon/target_date belong to predictForecast');
  }
  return estimateResult({ ...fields, mode: 'nowcast', horizon: null, target_date: null });
}

const FORECAST_STATUS_MAP = Object.freeze({
  ok: 'ok',
  insufficient_data: 'insufficient_inputs',
  unavailable: 'model_unavailable',
  unsupported_variable: 'unsupported_target',
  invalid_input: 'insufficient_inputs',
  invalid_payload: 'inference_failed',
});

/**
 * Build a forecast-mode EstimateResult from an existing ForecastResult.
 * Pure adaptation: center->value, lower/upper->uncertainty (uncalibrated
 * envelope unless caller states otherwise), model->model_id/version.
 * Non-ok forecasts stay non-ok and carry no value (null-out rule).
 */
function predictForecast(fields = {}) {
  if (fields.forecastResult) return wrapDerivedForecast(fields.forecastResult, fields);
  return estimateResult({ ...fields, mode: 'forecast' });
}

function wrapDerivedForecast(forecast, opts = {}) {
  if (!forecast || typeof forecast !== 'object') throw new Error('wrapDerivedForecast needs a ForecastResult');
  const mapped = FORECAST_STATUS_MAP[forecast.status] || 'inference_failed';
  const isOk = mapped === 'ok';
  let uncertainty = null;
  if (isOk && forecast.lower !== null && forecast.lower !== undefined
      && forecast.upper !== null && forecast.upper !== undefined) {
    uncertainty = {
      lower: forecast.lower, upper: forecast.upper,
      method: opts.uncertaintyMethod || 'derived_envelope',
      // A deterministic corner envelope is explicitly NOT calibrated
      // (derived-virtual-forecast.js). Never upgrade it silently.
      calibrated: opts.uncertaintyCalibrated === true,
      note: opts.uncertaintyNote || 'deterministic range over input bounds, NOT a calibrated coverage guarantee',
    };
  }
  return estimateResult({
    mode: 'forecast',
    status: mapped,
    kind: opts.kind || (forecast.model?.kind === 'learned' ? 'formula_derived' : 'formula_derived'),
    model_id: opts.model_id || forecast.model?.id || null,
    model_version: opts.model_version ?? forecast.model?.version ?? null,
    target: opts.target || forecast.variable || null,
    value: isOk ? forecast.center : forecast.center,
    unit: opts.unit || forecast.unit || null,
    estimate_time: forecast.issued_at || opts.estimate_time,
    horizon: forecast.horizon ?? null,
    target_date: opts.target_date || null,
    input_coverage: opts.input_coverage ?? null,
    sources: opts.sources || [],
    provenance: {
      ...(opts.provenance || {}),
      source_forecast_status: forecast.status,
      source_forecast_provenance: forecast.provenance || null,
      source_model: forecast.model || null,
    },
    uncertainty,
    eligibility: opts.eligibility,
    limitations: [...(opts.limitations || []), ...(forecast.limitations || [])],
    deployment_status: opts.deployment_status ?? null,
    reason: forecast.reason || (isOk ? null : `source forecast status '${forecast.status}'`),
    site: forecast.site || opts.site,
  });
}

function validateEstimateResult(r) {
  const errors = [];
  if (!r || typeof r !== 'object') return { valid: false, errors: ['result must be an object'] };
  if (!ESTIMATE_STATUSES.includes(r.status)) errors.push(`bad status '${r.status}'`);
  if (r.kind !== null && r.kind !== undefined && !ESTIMATE_KINDS.includes(r.kind)) errors.push(`bad kind '${r.kind}'`);
  if (r.status !== 'ok' && r.value !== null && r.value !== undefined) errors.push('non-ok estimate must carry value=null');
  if (r.status === 'ok' && finiteOrNull(r.value) === null) errors.push('ok estimate needs a finite value');
  if (r.uncertainty) {
    const { lower, upper } = r.uncertainty;
    if ((lower == null) !== (upper == null)) errors.push('uncertainty interval must be both-or-neither');
    else if (lower != null && r.value != null && !(lower <= r.value && r.value <= upper)) errors.push('uncertainty interval must contain the value');
  }
  if (r.mode === 'nowcast' && (r.horizon != null || r.target_date != null)) errors.push('nowcast shape must not carry horizon/target_date');
  return { valid: errors.length === 0, errors };
}

module.exports = {
  ESTIMATE_STATUSES, ESTIMATE_KINDS, DEPLOYMENT_STATUSES,
  estimateResult, predictNow, predictForecast, wrapDerivedForecast, validateEstimateResult,
};
