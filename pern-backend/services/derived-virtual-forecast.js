/**
 * Derived Virtual Sensor Forecasting Service
 * 
 * Implements formula-derived virtual sensor forecasting by:
 * 1. Loading registered virtual sensor formulas and dependencies
 * 2. Retrieving physical input forecasts
 * 3. Aligning timestamps
 * 4. Applying the actual registered formula
 * 5. Validating outputs
 * 6. Returning with provenance
 */

const logger = require('../utils/logger');
const { forecastResult } = require('./ai-forecast-client');

// Virtual sensor registry - mirrors frontend formulas
// Each entry defines: id, name, unit, formula (as JS function), required inputs, output range
const VIRTUAL_SENSOR_REGISTRY = {
  vhi: {
    id: 'vhi',
    name: 'Heat Index',
    unit: 'degC',
    formula: (inputs) => {
      const T = inputs.tmp; // temperature degC
      const RH = inputs.hum; // relative humidity %
      if (T == null || RH == null) return null;
      // Mirrors frontend estimateHeatIndex (tier1.ts) EXACTLY (P11-W1 parity):
      // Rothfusz 9-coefficient regression in degF with NWS adjustments.
      // The previous metric-coefficient form was algebraically identical
      // WITHOUT the adjustments but diverged where they apply (measured
      // -0.34degC at 32C/10%RH) and had no low/high-RH adjustment at all.
      // NWS rule: below 80 degF the heat index equals the air temperature
      // (no null gate at any temperature — frontend <20C gate removed P11-W1).
      const T_F = T * 9 / 5 + 32;
      let HI_F;
      if (T_F < 80) {
        HI_F = T_F;
      } else {
        HI_F = -42.379 + 2.04901523*T_F + 10.14333127*RH
          - 0.22475541*T_F*RH - 0.00683783*T_F*T_F - 0.05481717*RH*RH
          + 0.00122874*T_F*T_F*RH + 0.00085282*T_F*RH*RH - 0.00000199*T_F*T_F*RH*RH;
        if (RH < 13 && T_F >= 80 && T_F <= 112) {
          HI_F -= ((13 - RH) / 4) * Math.sqrt((17 - Math.abs(T_F - 95)) / 17);
        }
        if (RH > 85 && T_F >= 80 && T_F <= 87) {
          HI_F += ((RH - 85) / 10) * ((87 - T_F) / 5);
        }
      }
      return Math.round((HI_F - 32) * 5 / 9 * 1e10) / 1e10;
    },
    inputs: ['tmp', 'hum'],
    outputRange: [-50, 80],
    limitations: ['Requires calibrated temperature and humidity sensors', 'Rothfusz regression applies at T >= 80degF; below 80degF heat index equals air temperature (NWS rule)'],
    category: 'A',
  },
  vat: {
    id: 'vat',
    name: 'Apparent Temperature',
    unit: 'degC',
    formula: (inputs) => {
      const T = inputs.tmp;
      const RH = inputs.hum;
      const V = inputs.wind || 0;
      if (T == null || RH == null) return null;
      // Steadman apparent temperature
      const e = (RH / 100) * 6.105 * Math.exp(17.27 * T / (237.7 + T));
      const at = T + 0.33 * e - 0.7 * V - 4.0;
      return at;
    },
    inputs: ['tmp', 'hum', 'wind'],
    optionalInputs: ['wind'],
    outputRange: [-50, 80],
    limitations: ['Wind speed optional (defaults to 0)', 'Requires calibrated temperature and humidity'],
    category: 'A',
  },
  vwbgt: {
    id: 'vwbgt',
    // P11-W1 reconciliation: BOM sWBGT (frontend) is authoritative, NOT the
    // previous backend Stull+globe form. Rationale: Stull (2011) yields wet-bulb
    // temperature only, and the backend's Tg = T + 0.0175*SR - 0.2 was an
    // invented "simplified globe" — neither supports a sun-exposed ISO 7243
    // WBGT claim from tmp+hum(+solar). The BOM simplified WBGT is a published
    // shade/indoor approximation from Ta + vapour pressure alone, i.e. exactly
    // the inputs available. One definition both sides: this formula.
    name: 'WBGT (shade, est.)',
    unit: 'degC',
    formula: (inputs) => {
      const T = inputs.tmp;
      const RH = inputs.hum;
      if (T == null || RH == null) return null;
      // BOM sWBGT = 0.567*Ta + 0.393*e_a + 3.94 (mirrors tier1.ts exactly;
      // frontend clamps to [-5,45], backend range-checks to the same range —
      // metadata typicalRange [-5,40] is descriptive, not a hard bound:
      // genuine values reach 41.4 at 35C/80%RH).
      const wbgt = 0.567 * T + 0.393 * (RH / 100 * 6.105 * Math.exp(17.27 * T / (237.7 + T))) + 3.94;
      return wbgt;
    },
    inputs: ['tmp', 'hum'],
    outputRange: [-5, 45],
    limitations: ['BOM simplified WBGT (sWBGT) — shade/indoor approximation only; NO globe term', 'Does NOT support sun-exposed ISO 7243 WBGT (requires globe + natural wet-bulb sensors)', 'NOT Stull 2011 (wet-bulb only)', 'Requires calibrated temperature and humidity sensors'],
    category: 'A',
  },
  // --- P11-W1: frontend-only Tier-1 estimators promoted to backend ---
  // Formulas mirror tier1.ts exactly (frontend clamps/rounds the display
  // value; backend returns the raw value and range-checks outputRange,
  // taken from frontend metadata.ts typicalRange).
  vdp: {
    id: 'vdp',
    name: 'Dew Point',
    unit: 'degC',
    formula: (inputs) => {
      const T = inputs.tmp;
      const RH = inputs.hum;
      if (T == null || RH == null) return null;
      // Magnus (Alduchov & Eskridge 1996), a=17.27, b=237.7 — as tier1.ts
      const a = 17.27, b = 237.7;
      const gamma = (a * T) / (b + T) + Math.log(RH / 100);
      return (b * gamma) / (a - gamma);
    },
    inputs: ['tmp', 'hum'],
    outputRange: [-40, 50],
    limitations: ['Requires calibrated temperature and humidity sensors', 'Magnus formula (Alduchov & Eskridge 1996); frontend clamps display to [-80,50], backend rejects outside metadata typicalRange [-40,50]'],
    category: 'A',
  },
  vfp: {
    id: 'vfp',
    name: 'Frost Point',
    unit: 'degC',
    formula: (inputs) => {
      const T = inputs.tmp;
      const RH = inputs.hum;
      if (T == null || RH == null) return null;
      // Ice-phase Magnus, a=21.874, b=265.5 — as tier1.ts
      const a = 21.874, b = 265.5;
      const gamma = (a * T) / (b + T) + Math.log(RH / 100);
      return (b * gamma) / (a - gamma);
    },
    inputs: ['tmp', 'hum'],
    outputRange: [-80, 50],
    limitations: ['Requires calibrated temperature and humidity sensors', 'Ice-phase Magnus inversion; output meaningful in the T <= 0degC domain (frontend computes at any T)', 'Frontend clamps display to [-100,50], backend rejects outside metadata typicalRange [-80,50]'],
    category: 'A',
  },
  vcb: {
    id: 'vcb',
    name: 'Cloud Base',
    unit: 'm',
    formula: (inputs) => {
      const T = inputs.tmp;
      const RH = inputs.hum;
      if (T == null || RH == null) return null;
      // Zb = 125*(T - Td), Td by Magnus as vdp, floored at 0 — as tier1.ts
      const a = 17.27, b = 237.7;
      const g = (a * T) / (b + T) + Math.log(RH / 100);
      const dp = (b * g) / (a - g);
      return Math.max(0, (T - dp) * 125);
    },
    inputs: ['tmp', 'hum'],
    outputRange: [0, 6000],
    limitations: ['Requires calibrated temperature and humidity sensors', 'ICAO lapse-rate approximation via dew-point depression (well-mixed convective layers only; not a measured ceiling)'],
    category: 'A',
  },
  vvpd: {
    id: 'vvpd',
    name: 'Vapor Pressure Deficit',
    unit: 'kPa',
    formula: (inputs) => {
      const T = inputs.tmp;
      const RH = inputs.hum;
      if (T == null || RH == null) return null;
      const es = 0.6108 * Math.exp(17.27 * T / (T + 237.3));
      const ea = es * (RH / 100);
      const vpd = es - ea;
      return vpd;
    },
    inputs: ['tmp', 'hum'],
    outputRange: [0, 10],
    limitations: ['Requires calibrated temperature and humidity sensors'],
    category: 'A',
  },
  vah: {
    id: 'vah',
    name: 'Absolute Humidity',
    unit: 'g/m³',
    formula: (inputs) => {
      const T = inputs.tmp;
      const RH = inputs.hum;
      if (T == null || RH == null) return null;
      const es = 6.112 * Math.exp(17.67 * T / (T + 243.5)); // hPa
      // rho_w = 2.1674 * e_a[hPa] / (273.15+T) with RH in %: the 2.1674
      // factor already absorbs the /100 percent conversion (216.74*e[kPa]).
      // Dividing RH by 100 first (previous code) made values 100x too
      // small (0.115 g/m3 at 25C/50% instead of ~11.5). Mirrors the
      // frontend estimator in virtual-sensor-estimators/tier1.ts.
      const ah = (es * RH * 2.1674) / (273.15 + T);
      return ah;
    },
    inputs: ['tmp', 'hum'],
    outputRange: [0, 50],
    limitations: ['Requires calibrated temperature and humidity sensors'],
    category: 'A',
  },
};

function getRegistry() {
  return VIRTUAL_SENSOR_REGISTRY;
}

function getVirtualSensor(id) {
  return VIRTUAL_SENSOR_REGISTRY[id] || null;
}

function getEligibleVirtualSensors() {
  return Object.values(VIRTUAL_SENSOR_REGISTRY).filter(s => s.category === 'A');
}

// Inputs a formula truly cannot run without. Registry `inputs` also lists
// an optional compensation term (vat: wind) whose formula already defaults
// it to 0 — applyFormula previously demanded every listed input, so vat
// could NEVER compute from tmp+hum alone despite its own limitations text
// saying "optional (defaults to 0)". (vwbgt's former optional solar term
// was removed in P11-W1 — BOM sWBGT has no solar/globe term.)
function requiredInputsOf(sensor) {
  const optional = new Set((sensor && sensor.optionalInputs) || []);
  return ((sensor && sensor.inputs) || []).filter((i) => !optional.has(i));
}

function optionalInputsOf(sensor) {
  return (sensor && sensor.optionalInputs) || [];
}

function resolveDependencies(sensorId, visited = new Set()) {
  const sensor = getVirtualSensor(sensorId);
  if (!sensor) return { error: 'unknown_sensor', sensorId };
  
  if (visited.has(sensorId)) {
    return { error: 'circular_dependency', sensorId, cycle: [...visited, sensorId] };
  }
  
  visited.add(sensorId);
  const deps = [];
  for (const input of sensor.inputs) {
    if (VIRTUAL_SENSOR_REGISTRY[input]) {
      const subDeps = resolveDependencies(input, new Set(visited));
      if (subDeps.error) return subDeps;
      deps.push({ input, type: 'virtual', sensor: subDeps });
    } else {
      deps.push({ input, type: 'physical' });
    }
  }
  
  return { sensor, dependencies: deps };
}

function validateInput(value, sensorId) {
  if (value == null || !Number.isFinite(value)) return { valid: false, reason: 'invalid_value' };
  return { valid: true };
}

function applyFormula(sensorId, inputs) {
  const sensor = getVirtualSensor(sensorId);
  if (!sensor) return { error: 'unknown_sensor' };
  
  // Validate all REQUIRED inputs (optional inputs may be absent; the
  // formulas default them). An optional input that IS supplied must still
  // be a finite number — silently defaulting explicit bad data would hide
  // a broken upstream feed.
  for (const input of requiredInputsOf(sensor)) {
    if (!(input in inputs)) {
      return { error: 'missing_input', input };
    }
    const v = inputs[input];
    if (v == null || !Number.isFinite(v)) {
      return { error: 'invalid_value', input };
    }
    const validation = validateInput(v, sensorId);
    if (!validation.valid) {
      return { error: validation.reason, input };
    }
  }
  for (const input of optionalInputsOf(sensor)) {
    if (input in inputs && inputs[input] != null && !Number.isFinite(inputs[input])) {
      return { error: 'invalid_value', input };
    }
  }
  
  try {
    const result = sensor.formula(inputs);
    if (result == null || !Number.isFinite(result)) {
      return { error: 'formula_returned_invalid' };
    }
    if (result < sensor.outputRange[0] || result > sensor.outputRange[1]) {
      return { error: 'output_out_of_range', value: result, range: sensor.outputRange };
    }
    return { value: result, unit: sensor.unit };
  } catch (err) {
    return { error: 'formula_execution_error', message: err.message };
  }
}

async function generateDerivedForecast(sensorId, options = {}) {
  const sensor = getVirtualSensor(sensorId);
  if (!sensor) {
    return { eligible: false, reason: 'unknown_sensor', sensorId };
  }
  
  const depResolution = resolveDependencies(sensorId);
  if (depResolution.error) {
    return { eligible: false, reason: depResolution.error, details: depResolution };
  }
  
  const horizon = options.horizon || 1;
  const forecastOrigin = options.forecastOrigin || new Date().toISOString();
  
  // For now, we need input forecasts. Since the physical forecast service
  // only supports temperature, we'll handle the case where inputs are provided
  // directly (for testing/evaluation) or return eligibility status.
  
  const inputForecasts = options.inputForecasts || null;
  
  if (!inputForecasts) {
    // No input forecasts provided - return eligibility status
    const physicalInputs = sensor.inputs.filter(i => !VIRTUAL_SENSOR_REGISTRY[i]);
    const virtualInputs = sensor.inputs.filter(i => VIRTUAL_SENSOR_REGISTRY[i]);
    
    return {
      eligible: true,
      sensorId,
      name: sensor.name,
      unit: sensor.unit,
      category: 'A',
      requiredInputs: requiredInputsOf(sensor),
      optionalInputs: optionalInputsOf(sensor),
      physicalInputs,
      virtualInputs,
      dependencies: depResolution.dependencies,
      supportedHorizons: [1, 7, 30],
      limitations: sensor.limitations,
      forecastMethod: 'derived_input_forecast',
      message: 'Derived forecasting requires input forecasts for: ' + sensor.inputs.join(', '),
      forecastOrigin,
      horizon,
    };
  }
  
  // Align timestamps and apply formula
  const results = [];
  const required = requiredInputsOf(sensor);
  const optional = optionalInputsOf(sensor);
  // Get timestamps from the first REQUIRED input that has forecasts
  // (optional inputs must not gate eligibility — see requiredInputsOf).
  const firstInput = required.find(i => inputForecasts[i]);
  const timestamps = firstInput ? Object.keys(inputForecasts[firstInput]).sort() : [];

  for (const ts of timestamps) {
    const inputs = {};
    let allInputsAvailable = true;
    const inputProvenance = {};
    const defaultedInputs = [];

    for (const input of required) {
      if (inputForecasts[input] && inputForecasts[input][ts] != null && Number.isFinite(inputForecasts[input][ts])) {
        inputs[input] = inputForecasts[input][ts];
        inputProvenance[input] = { forecasted: true, timestamp: ts };
      } else {
        allInputsAvailable = false;
        break;
      }
    }

    if (!allInputsAvailable) continue;

    for (const input of optional) {
      if (inputForecasts[input] && inputForecasts[input][ts] != null && Number.isFinite(inputForecasts[input][ts])) {
        inputs[input] = inputForecasts[input][ts];
        inputProvenance[input] = { forecasted: true, timestamp: ts };
      } else {
        defaultedInputs.push(input);
        inputProvenance[input] = { forecasted: false, defaulted: true, timestamp: ts };
      }
    }

    const formulaResult = applyFormula(sensorId, inputs);
    if (formulaResult.error) {
      results.push({ timestamp: ts, error: formulaResult.error, inputs });
      continue;
    }

    results.push({
      timestamp: ts,
      value: formulaResult.value,
      unit: formulaResult.unit,
      inputs,
      inputProvenance,
      ...(defaultedInputs.length ? { defaultedInputs } : {}),
    });
  }
  
  return {
    eligible: true,
    sensorId,
    name: sensor.name,
    unit: sensor.unit,
    forecastOrigin,
    horizon,
    formulaVersion: '1.0',
    provenance: {
      formulaId: sensorId,
      inputs: sensor.inputs,
      dependencyGraph: depResolution.dependencies,
    },
    predictions: results,
    limitations: sensor.limitations,
  };
}

// ---------------------------------------------------------------- PERN contract
// Contract-shaped derived forecast (docs/intelligence/CONTRACTS.md §3).  The
// formula registry above stays the single source of the formulas; input
// forecasts come from the pern-ai forecast tasks through the forecast client.

const INPUT_FORECAST_VARIABLES = Object.freeze({
  tmp: 'temperature',
  hum: 'humidity',
  wind: 'wind',
  solar: 'solar_radiation', // no forecast task exists for this input
});

function _corners(inputResults) {
  // Bounding envelope of the formula over the input interval corners.  This
  // is a deterministic range over the inputs' bounds, NOT a calibrated
  // coverage guarantee (documented in the result limitations).
  const entries = Object.entries(inputResults);
  if (!entries.length) return null;
  if (entries.some(([, r]) => r.lower == null || r.upper == null || r.center == null)) return null;
  let combos = [[]];
  for (const [input, r] of entries) {
    const levels = [r.lower, r.center, r.upper];
    combos = combos.flatMap((c) => levels.map((level) => [...c, [input, level]]));
  }
  return combos.map((combo) => Object.fromEntries(combo));
}

/**
 * Generate a virtual-sensor ForecastResult from PERN input forecasts.
 * Only computes when every required physical input has an ok forecast for
 * the same horizon/site; otherwise returns insufficient_data with the
 * missing inputs named.  Never throws for missing data.
 */
async function generateDerivedForecastFromPern(sensorId, options = {}) {
  const sensor = getVirtualSensor(sensorId);
  const horizon = Number(options.horizon || 1);
  const targetDate = options.targetDate
    || new Date(Date.now() + horizon * 86400000).toISOString().slice(0, 10);
  const site = {
    latitude: options.latitude ?? null,
    longitude: options.longitude ?? null,
    field_id: options.fieldId ?? null,
  };
  const base = {
    task: 'virtual_sensor',
    variable: sensorId,
    unit: sensor ? sensor.unit : null,
    site,
    horizon,
  };
  const unavailable = (status, reason, extra = {}) => forecastResult({
    ...base,
    ...extra,
    model: extra.model || { id: `virtual:${sensorId}`, version: '1.0', kind: null },
    status,
    reason,
    limitations: [...(sensor ? sensor.limitations : []), reason],
    provenance: extra.provenance || { formulaId: sensorId, reason_code: status },
  });
  if (!sensor) {
    return forecastResult({
      ...base, model: { id: null, version: null, kind: null }, status: 'unavailable',
      reason: `unknown virtual sensor '${sensorId}'`,
      limitations: [`unknown virtual sensor '${sensorId}'`],
    });
  }
  if (!Number.isFinite(Number(site.latitude)) || !Number.isFinite(Number(site.longitude))) {
    return unavailable('unavailable', 'virtual-sensor forecast needs latitude and longitude');
  }

  const client = options.forecastClient || require('./ai-forecast-client');
  const required = requiredInputsOf(sensor);
  const optional = optionalInputsOf(sensor);
  const inputResults = {};
  const missing = [];
  // Only REQUIRED inputs gate a derived forecast. The optional input (wind,
  // vat only) has no forecast task and its formula defaults it to 0;
  // requiring it made vat permanently insufficient_data.
  for (const input of required) {
    const variable = INPUT_FORECAST_VARIABLES[input] || input;
    const result = await client.getTaskForecast({
      variable,
      latitude: site.latitude,
      longitude: site.longitude,
      horizon,
      target_date: targetDate,
      obs_temperature: options.observations && options.observations.temperature,
    });
    inputResults[input] = result;
    if (!result || result.status !== 'ok') {
      missing.push({ input, variable, status: result?.status || 'unavailable',
        reason: result?.reason || null });
    }
  }

  const provenance = {
    formulaId: sensorId,
    formulaVersion: '1.0',
    target_date: targetDate,
    optionalInputsDefaulted: optional,
    inputs: Object.entries(inputResults).map(([input, r]) => ({
      input,
      variable: INPUT_FORECAST_VARIABLES[input] || input,
      status: r ? r.status : 'unavailable',
      model: r ? r.model : null,
      center: r ? r.center : null,
    })),
  };
  if (missing.length) {
    const allUnavailable = missing.length === required.length
      && missing.every((m) => m.status === 'unavailable');
    return forecastResult({
      ...base,
      model: { id: `virtual:${sensorId}`, version: '1.0', kind: null },
      status: allUnavailable ? 'unavailable' : 'insufficient_data',
      reason: `missing compatible input forecasts: ${missing.map((m) => m.variable).join(', ')}`,
      limitations: [...sensor.limitations,
        ...missing.map((m) => `${m.variable}: ${m.status}${m.reason ? ` (${m.reason})` : ''}`)],
      provenance,
    });
  }

  const centers = Object.fromEntries(
    Object.entries(inputResults).map(([input, r]) => [input, r.center]));
  const applied = applyFormula(sensorId, centers);
  if (applied.error) {
    return unavailable('unavailable', `formula rejected compatible inputs: ${applied.error}`,
      { provenance });
  }

  let lower = null;
  let upper = null;
  const corners = _corners(inputResults);
  if (corners) {
    const values = corners
      .map((corner) => sensor.formula(corner))
      .filter((v) => v != null && Number.isFinite(v));
    if (values.length) {
      lower = Math.min(...values);
      upper = Math.max(...values);
    }
  }
  const kinds = Object.values(inputResults).map((r) => r.model?.kind);
  const kind = kinds.every((k) => k === 'learned') ? 'learned' : 'baseline';
  const limitations = [...sensor.limitations];
  if (optional.length) {
    limitations.push(`optional input(s) ${optional.join(', ')} not forecast — formula default 0 applied`);
  }
  if (lower == null) {
    limitations.push('input forecasts carry no interval: no derived interval is attached');
  } else {
    limitations.push('derived interval is the formula envelope over input bounds, '
      + 'not a calibrated coverage guarantee');
  }
  return forecastResult({
    ...base,
    model: { id: `virtual:${sensorId}`, version: '1.0', kind },
    center: applied.value,
    lower,
    upper,
    baseline: null,
    metrics: null,
    status: 'ok',
    limitations,
    provenance,
  });
}

// ------------------------------------------------- reading eligibility assess
// Pure assessment over already-fetched reading rows: which derived sensors
// can actually compute from those rows, and why not where they cannot.
// Rows may be flat sensor maps or DB/API shaped ({ sensors, provenance,
// observed_at|timestamp|created_at, device_id|device }). Timestamps are
// reported only when the row carries a parseable one — never fabricated.

function _rowSensors(row) {
  if (!row || typeof row !== 'object') return {};
  if (row.sensors && typeof row.sensors === 'object') return row.sensors;
  return row;
}

function _rowTime(row) {
  const candidates = [
    ['observed_at', row.observed_at ?? row.observedAt],
    ['timestamp', row.timestamp],
    ['created_at', row.created_at ?? row.createdAt],
    ['recorded_at', row.recorded_at ?? row.recordedAt],
  ];
  for (const [field, v] of candidates) {
    if (v == null || v === '') continue;
    if (typeof v === 'number' && Number.isFinite(v)) {
      const ms = v > 1e11 ? v : v * 1000;
      const d = new Date(ms);
      if (!Number.isNaN(d.getTime())) return { iso: d.toISOString(), field };
      continue;
    }
    const s = String(v).trim();
    if (/^\d{10,}$/.test(s)) {
      const d = new Date(Number(s));
      if (!Number.isNaN(d.getTime())) return { iso: d.toISOString(), field };
      continue;
    }
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) return { iso: d.toISOString(), field };
  }
  return null;
}

function _finite(v) {
  return v != null && v !== '' && Number.isFinite(Number(v));
}

/**
 * For each registered derived sensor, count how many of `readings` carry
 * every required input (same-record eligibility, no cross-record/time
 * joining — records from different devices or times are never fused), the
 * per-input missing counts, provenance breakdown of eligible rows, the
 * latest input observation time among eligible rows, and the value the
 * formula produces on the most recent eligible row.
 */
function assessEligibilityFromReadings(readings, options = {}) {
  const rows = Array.isArray(readings) ? readings : [];
  const derivedAtIso = options.derivedAt || new Date().toISOString();
  const derivedMs = new Date(derivedAtIso).getTime();
  const sensors = Object.values(VIRTUAL_SENSOR_REGISTRY).map((sensor) => {
    const required = requiredInputsOf(sensor);
    const missingByInput = {};
    for (const k of required) missingByInput[k] = 0;
    const provenanceCounts = {};
    const presentByInput = {};
    for (const k of required) presentByInput[k] = 0;
    let eligibleRows = 0;
    let latest = null; // { time, index, sensors }
    rows.forEach((row, index) => {
      const s = _rowSensors(row);
      for (const k of required) if (_finite(s[k])) presentByInput[k] += 1;
      const missing = required.filter((k) => !_finite(s[k]));
      for (const k of missing) missingByInput[k] = (missingByInput[k] || 0) + 1;
      if (missing.length) return;
      eligibleRows += 1;
      const prov = (row && row.provenance) || 'unknown';
      provenanceCounts[prov] = (provenanceCounts[prov] || 0) + 1;
      const time = _rowTime(row);
      if (!latest || (time && (!latest.time || time.iso >= latest.time.iso)) || (!time && !latest.time)) {
        latest = { time, index, sensors: s };
      }
    });
    let latestValue = null;
    if (latest) {
      const applied = applyFormula(sensor.id, latest.sensors);
      if (!applied.error) latestValue = applied.value;
    }
    const latestRow = latest ? rows[latest.index] : null;
    const latestAt = latest && latest.time ? latest.time.iso : null;
    // Freshness is derived ONLY from the row's own recorded timestamp —
    // never from now(). Unknown timestamp ⇒ 'unknown', not 'fresh'.
    let freshness = 'unknown';
    let ageSeconds = null;
    if (latestAt && Number.isFinite(derivedMs)) {
      ageSeconds = Math.round((derivedMs - new Date(latestAt).getTime()) / 1000);
      freshness = ageSeconds <= 900 ? 'fresh' : ageSeconds <= 86400 ? 'recent' : 'stale';
    }
    const inputAvailability = {};
    for (const k of required) {
      inputAvailability[k] = {
        present: presentByInput[k],
        total: rows.length,
        pct: rows.length ? Math.round((presentByInput[k] / rows.length) * 1000) / 10 : 0,
      };
    }
    return {
      id: sensor.id,
      name: sensor.name,
      unit: sensor.unit,
      requiredInputs: required,
      optionalInputs: optionalInputsOf(sensor),
      eligibleRows,
      totalRows: rows.length,
      missingByInput,
      provenanceCounts,
      latestInputObservationAt: latest && latest.time ? latest.time.iso : null,
      latestInputObservationField: latest && latest.time ? latest.time.field : null,
      latestValue,
      latestInputValues: latest
        ? Object.fromEntries(required.map((k) => [k, latest.sensors[k] ?? null]))
        : null,
      latestProvenance: latestRow ? (latestRow.provenance || 'unknown') : null,
      latestDeviceId: latestRow ? (latestRow.device_id ?? latestRow.device ?? null) : null,
      inputAvailability,
      status: rows.length === 0 ? 'no_readings' : (eligibleRows > 0 ? 'eligible' : 'no_eligible_records'),
      quality: {
        availabilityPct: rows.length ? Math.round((eligibleRows / rows.length) * 1000) / 10 : 0,
        freshness,
        ageSeconds,
        lastUpdateAt: latestAt,
        derivedAt: derivedAtIso,
        // Backend registry outputs (heat index, VPD, …) are deterministic
        // derivations with no same-key physical sensor to mask-validate
        // against; never claim validated.
        validated: false,
        validationNote: 'deterministic derivation of co-located inputs; no physical counterpart key exists for mask-recompute validation',
      },
      limitations: sensor.limitations,
    };
  });
  return {
    // Derivation time is when THIS assessment ran (caller may pin it in tests).
    derivedAt: derivedAtIso,
    totalReadings: rows.length,
    sensors,
    eligibleSensorIds: sensors.filter((s) => s.eligibleRows > 0).map((s) => s.id),
  };
}

module.exports = {
  getRegistry,
  getVirtualSensor,
  getEligibleVirtualSensors,
  requiredInputsOf,
  optionalInputsOf,
  resolveDependencies,
  applyFormula,
  generateDerivedForecast,
  generateDerivedForecastFromPern,
  assessEligibilityFromReadings,
  INPUT_FORECAST_VARIABLES,
  VIRTUAL_SENSOR_REGISTRY,
};

