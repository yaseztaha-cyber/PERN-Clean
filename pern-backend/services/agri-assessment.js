/**
 * PERN Agronomic Assessment Engine
 * Reusable, explainable field assessment.
 *
 * Produces structured findings (metric + severity + values + thresholds),
 * a prioritised recommendation set, a data-quality/confidence score and a
 * missing-information list. All prose is localised in the frontend; this
 * service owns the evaluation logic, thresholds and severity decisions.
 *
 * IMPORTANT: crop thresholds below are GENERAL AGRONOMIC REFERENCE ranges,
 * flagged `requires_expert_validation`. They are NOT a validated local
 * agronomic database. The engine reports `insufficient_data` when a
 * crop-specific profile is unavailable rather than inventing numbers.
 */

const MS_DAY = 86400000;

// ── Crop reference profiles (general reference, requires expert validation) ──
// Each range is a transparent reference; `validation_status` marks maturity.
const CROP_PROFILES = {
  wheat: {
    label: 'Wheat',
    temp: { optimalMin: 15, optimalMax: 25, stressHigh: 30, frostLow: -2 },
    soilMoisture: { low: 0.18, high: 0.35 },
    humidityDisease: { min: 70, tempMin: 15, tempMax: 25 },
    et0High: 6,
    rainHeavy: 25,
    windStrong: 40,
    validation_status: 'requires_expert_validation',
    source: 'General agronomic reference (wheat); requires local validation',
    version: '1.0',
  },
  maize: {
    label: 'Maize / Corn',
    temp: { optimalMin: 18, optimalMax: 27, stressHigh: 32, frostLow: 0 },
    soilMoisture: { low: 0.20, high: 0.35 },
    humidityDisease: { min: 75, tempMin: 18, tempMax: 28 },
    et0High: 7,
    rainHeavy: 30,
    windStrong: 45,
    validation_status: 'requires_expert_validation',
    source: 'General agronomic reference (maize); requires local validation',
    version: '1.0',
  },
  rice: {
    label: 'Rice',
    temp: { optimalMin: 20, optimalMax: 30, stressHigh: 35, frostLow: 10 },
    soilMoisture: { low: 0.25, high: 0.45 },
    humidityDisease: { min: 80, tempMin: 20, tempMax: 32 },
    et0High: 8,
    rainHeavy: 40,
    windStrong: 50,
    validation_status: 'requires_expert_validation',
    source: 'General agronomic reference (rice); requires local validation',
    version: '1.0',
  },
  tomato: {
    label: 'Tomato',
    temp: { optimalMin: 18, optimalMax: 27, stressHigh: 30, frostLow: 10 },
    soilMoisture: { low: 0.22, high: 0.40 },
    humidityDisease: { min: 70, tempMin: 18, tempMax: 27 },
    et0High: 6,
    rainHeavy: 25,
    windStrong: 40,
    validation_status: 'requires_expert_validation',
    source: 'General agronomic reference (tomato); requires local validation',
    version: '1.0',
  },
  potato: {
    label: 'Potato',
    temp: { optimalMin: 15, optimalMax: 22, stressHigh: 28, frostLow: 2 },
    soilMoisture: { low: 0.20, high: 0.38 },
    humidityDisease: { min: 75, tempMin: 15, tempMax: 22 },
    et0High: 5,
    rainHeavy: 25,
    windStrong: 40,
    validation_status: 'requires_expert_validation',
    source: 'General agronomic reference (potato); requires local validation',
    version: '1.0',
  },
  cotton: {
    label: 'Cotton',
    temp: { optimalMin: 20, optimalMax: 30, stressHigh: 35, frostLow: 5 },
    soilMoisture: { low: 0.18, high: 0.35 },
    humidityDisease: { min: 80, tempMin: 20, tempMax: 32 },
    et0High: 8,
    rainHeavy: 30,
    windStrong: 45,
    validation_status: 'requires_expert_validation',
    source: 'General agronomic reference (cotton); requires local validation',
    version: '1.0',
  },
  soybean: {
    label: 'Soybean',
    temp: { optimalMin: 18, optimalMax: 28, stressHigh: 32, frostLow: 5 },
    soilMoisture: { low: 0.20, high: 0.38 },
    humidityDisease: { min: 75, tempMin: 18, tempMax: 30 },
    et0High: 7,
    rainHeavy: 30,
    windStrong: 45,
    validation_status: 'requires_expert_validation',
    source: 'General agronomic reference (soybean); requires local validation',
    version: '1.0',
  },
  barley: {
    label: 'Barley',
    temp: { optimalMin: 12, optimalMax: 22, stressHigh: 28, frostLow: -3 },
    soilMoisture: { low: 0.16, high: 0.32 },
    humidityDisease: { min: 70, tempMin: 12, tempMax: 22 },
    et0High: 5,
    rainHeavy: 25,
    windStrong: 40,
    validation_status: 'requires_expert_validation',
    source: 'General agronomic reference (barley); requires local validation',
    version: '1.0',
  },
};

const SEVERITY_RANK = { good: 0, unknown: 1, monitor: 2, warning: 3, critical: 4 };

function num(v) {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function daysSince(iso, now) {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return Math.floor((now - t) / MS_DAY);
}

function freshnessForAge(days, staleDays) {
  if (days === null) return 'noDate';
  if (days <= 1) return 'current';
  if (days > staleDays) return 'stale';
  return 'historical';
}

// Pick the value of an Open-Meteo hourly array at the current hour.
// hourly.time entries share the local timezone/format of current.time
// (YYYY-MM-DDTHH:mm). Falls back to the first entry when no hour matches.
function hourlyAtCurrent(hourly, key, currentTime) {
  const arr = hourly?.[key];
  if (!Array.isArray(arr) || arr.length === 0) return null;
  const times = hourly.time;
  const hour = currentTime ? String(currentTime).slice(0, 13) : null;
  if (hour && Array.isArray(times)) {
    const idx = times.findIndex((t) => String(t).slice(0, 13) === hour);
    if (idx >= 0 && arr[idx] !== undefined && arr[idx] !== null) return arr[idx];
  }
  return arr[0];
}

/**
 * Assess a field.
 * @param {object} args
 * @param {object} args.field  { id, name, crop_type, crop_variety, area_hectares, planting_date, boundary_geojson, metadata }
 * @param {object} args.weather Open-Meteo payload (current/daily/hourly) or null
 * @param {Array}  args.products [{ id, observedAt, resolution }]
 * @param {object} args.productStats { [productId]: { stats, width, height, crs } }
 * @param {object} [args.soil] { textureClass, sand, silt, clay, ph, nitrogen, bdod, cec }
 * @param {object} [args.wapor] { aeti, rsm, npp } each { mean, unit, period }
 * @param {number} [args.now]
 */
function assessField({ field, weather, products = [], productStats = {}, soil = null, wapor = null, now = Date.now() }) {
  const findings = [];
  const recommendations = [];
  const missing = [];
  const notes = [];
  const freshness = [];

  const cropId = (field.crop_type || '').toLowerCase();
  const profile = CROP_PROFILES[cropId] || null;
  const hasProfile = !!profile;
  const validationStatus = profile ? profile.validation_status : 'no_crop_profile';

  const current = weather?.current || null;
  const daily = weather?.daily || null;
  const hourly = weather?.hourly || null;

  const temp = num(current?.temperature_2m);
  const humidity = num(current?.relative_humidity_2m);
  const wind = num(current?.wind_speed_10m);
  const rainNow = num(current?.precipitation);
  const soilTemp = num(hourlyAtCurrent(hourly, 'soil_temperature_0cm', current?.time));
  const soilMoisture = num(hourlyAtCurrent(hourly, 'soil_moisture_0_to_1cm', current?.time));

  const tMaxArr = (daily?.temperature_2m_max || []).map(num).filter(v => v !== null);
  const tMinArr = (daily?.temperature_2m_min || []).map(num).filter(v => v !== null);
  const rainArr = (daily?.precipitation_sum || []).map(num).filter(v => v !== null);
  const et0Arr = (daily?.et0_fao_evapotranspiration || []).map(num).filter(v => v !== null);

  const forecastMax = tMaxArr.length ? Math.max(...tMaxArr) : null;
  const forecastMin = tMinArr.length ? Math.min(...tMinArr) : null;
  const rainTotal = rainArr.length ? rainArr.reduce((s, v) => s + v, 0) : null;
  const et0Total = et0Arr.length ? et0Arr.reduce((s, v) => s + v, 0) : null;
  const weatherTime = current?.time || null;
  const weatherAge = daysSince(weatherTime, now);
  const weatherFresh = freshnessForAge(weatherAge, 2);

  // ── Data completeness ──
  const checks = [
    { key: 'weather', ok: !!current },
    { key: 'forecast', ok: tMaxArr.length > 0 },
    { key: 'soil', ok: soilMoisture !== null || soilTemp !== null },
    { key: 'crop', ok: !!cropId },
    { key: 'area', ok: num(field.area_hectares) !== null },
    { key: 'planting_date', ok: !!field.planting_date },
    { key: 'ndvi', ok: products.length > 0 },
    { key: 'crop_profile', ok: hasProfile },
  ];
  const present = checks.filter(c => c.ok).length;
  const completeness = Math.round((present / checks.length) * 100);
  checks.filter(c => !c.ok).forEach(c => missing.push(c.key));

  const hasBoundary = !!(field.boundary_geojson && field.boundary_geojson.coordinates && field.boundary_geojson.coordinates[0]);
  const area = num(field.area_hectares);
  if (area !== null && hasBoundary && area > 100000) {
    notes.push('area_geometry_mismatch');
  }
  if (!hasBoundary) notes.push('no_boundary');
  if (!field.planting_date) notes.push('no_planting_date');

  // ── Temperature rules ──
  if (temp !== null && hasProfile) {
    const p = profile.temp;
    if (temp >= p.stressHigh) {
      findings.push(mkFinding('temp_heat', 'critical', 'temperature', temp, '°C', p.stressHigh, weatherTime, weatherFresh, 'high'));
      recommendations.push(mkRec('temp_heat', 'immediate', 'high'));
    } else if (forecastMax !== null && forecastMax >= p.stressHigh) {
      findings.push(mkFinding('temp_heat_forecast', 'warning', 'temperature', forecastMax, '°C', p.stressHigh, null, 'forecast', 'medium'));
      recommendations.push(mkRec('temp_heat_forecast', 'within_24h', 'medium'));
    } else if (temp < p.frostLow || (forecastMin !== null && forecastMin < p.frostLow)) {
      const v = temp < p.frostLow ? temp : forecastMin;
      findings.push(mkFinding('temp_frost', 'warning', 'temperature', v, '°C', p.frostLow, weatherTime, weatherFresh, 'medium'));
      recommendations.push(mkRec('temp_frost', 'within_24h', 'medium'));
    } else if (temp >= p.optimalMin && temp <= p.optimalMax) {
      findings.push(mkFinding('temp_favorable', 'good', 'temperature', temp, '°C', null, weatherTime, weatherFresh, 'high'));
    } else {
      findings.push(mkFinding('temp_outside', 'monitor', 'temperature', temp, '°C', null, weatherTime, weatherFresh, 'medium'));
    }
  } else if (temp !== null && !hasProfile) {
    findings.push(mkFinding('temp_no_profile', 'unknown', 'temperature', temp, '°C', null, weatherTime, weatherFresh, 'low'));
  }

  // ── Water / moisture rules ──
  if (hasProfile && soilMoisture !== null) {
    const sm = profile.soilMoisture;
    if (soilMoisture < sm.low && (et0Total === null || et0Total >= profile.et0High)) {
      findings.push(mkFinding('water_deficit', 'warning', 'water', soilMoisture, 'm³/m³', sm.low, weatherTime, 'current', 'low'));
      recommendations.push(mkRec('water_deficit', 'within_3d', 'low'));
    } else if (soilMoisture < sm.low) {
      findings.push(mkFinding('water_low', 'monitor', 'water', soilMoisture, 'm³/m³', sm.low, weatherTime, 'current', 'low'));
      recommendations.push(mkRec('water_low', 'within_7d', 'low'));
    } else if (soilMoisture > sm.high) {
      findings.push(mkFinding('water_excess', 'monitor', 'water', soilMoisture, 'm³/m³', sm.high, weatherTime, 'current', 'low'));
    } else {
      findings.push(mkFinding('water_favorable', 'good', 'water', soilMoisture, 'm³/m³', null, weatherTime, 'current', 'low'));
    }
  } else if (soilMoisture !== null && !hasProfile) {
    findings.push(mkFinding('water_no_profile', 'unknown', 'water', soilMoisture, 'm³/m³', null, weatherTime, 'current', 'low'));
  }

  // Heavy rainfall (crop-agnostic but threshold from profile if present)
  const heavyRainThreshold = profile ? profile.rainHeavy : 40;
  if (rainTotal !== null && rainTotal >= heavyRainThreshold) {
    findings.push(mkFinding('rain_heavy', 'warning', 'water', rainTotal, 'mm', heavyRainThreshold, null, 'forecast', 'medium'));
    recommendations.push(mkRec('rain_heavy', 'within_24h', 'medium'));
  }

  // ── Humidity / disease-pressure rules ──
  if (hasProfile && humidity !== null && temp !== null) {
    const hd = profile.humidityDisease;
    if (humidity >= hd.min && temp >= hd.tempMin && temp <= hd.tempMax) {
      findings.push(mkFinding('humidity_disease', 'warning', 'humidity', humidity, '%', hd.min, weatherTime, weatherFresh, 'low'));
      recommendations.push(mkRec('humidity_disease', 'within_3d', 'low'));
    } else if (humidity >= hd.min) {
      findings.push(mkFinding('humidity_elevated', 'monitor', 'humidity', humidity, '%', hd.min, weatherTime, weatherFresh, 'low'));
    }
  } else if (humidity !== null && !hasProfile) {
    // No crop-specific disease rule → do not diagnose; just note elevated humidity factually
    if (humidity >= 85) findings.push(mkFinding('humidity_high_no_profile', 'monitor', 'humidity', humidity, '%', 85, weatherTime, weatherFresh, 'low'));
  }

  // ── Wind rules ──
  const windThreshold = profile ? profile.windStrong : 50;
  if (wind !== null && wind >= windThreshold) {
    findings.push(mkFinding('wind_strong', 'monitor', 'wind', wind, 'km/h', windThreshold, weatherTime, weatherFresh, 'medium'));
    recommendations.push(mkRec('wind_strong', 'routine', 'medium'));
  }

  // ── Vegetation / NDVI ──
  const withStats = products
    .map(p => ({ p, stats: productStats[p.id]?.stats }))
    .filter(x => x.stats && typeof x.stats.mean === 'number')
    .sort((a, b) => (Date.parse(a.p.observedAt || '') || 0) - (Date.parse(b.p.observedAt || '') || 0));

  if (withStats.length === 0) {
    findings.push(mkFinding('vegetation_missing', 'unknown', 'vegetation', null, null, null, null, products.length ? 'historical' : 'unavailable', 'high'));
    recommendations.push(mkRec('vegetation_missing', 'within_7d', 'high'));
  } else {
    const latest = withStats[withStats.length - 1];
    const ageDays = daysSince(latest.p.observedAt, now);
    const fLabel = freshnessForAge(ageDays, 180);
    const mean = latest.stats.mean;
    findings.push(mkFinding('vegetation_available', fLabel === 'stale' ? 'monitor' : 'good', 'vegetation', mean, 'NDVI', null, latest.p.observedAt, fLabel, 'medium'));
    if (withStats.length >= 2) {
      const first = withStats[0].stats.mean;
      const delta = mean - first;
      findings.push(mkFinding('vegetation_trend', 'unknown', 'vegetation', delta, 'NDVI', null, latest.p.observedAt, fLabel, 'low', { from: first, to: mean, fromDate: withStats[0].p.observedAt, toDate: latest.p.observedAt }));
      if (fLabel === 'stale') recommendations.push(mkRec('vegetation_stale', 'within_7d', 'medium'));
    }
    if (fLabel === 'stale') findings.push(mkFinding('vegetation_stale', 'monitor', 'vegetation', null, null, null, latest.p.observedAt, fLabel, 'high'));
  }

  // ── Soil context (SoilGrids mapped estimates) ──
  if (soil) {
    if (soil.textureClass) {
      findings.push(mkFinding('soil_texture', 'unknown', 'soil', null, null, null, null, 'historical', 'high',
        { textureClass: soil.textureClass, sand: soil.sand, silt: soil.silt, clay: soil.clay }));
    }
    if (typeof soil.ph === 'number') {
      findings.push(mkFinding('soil_ph', 'unknown', 'soil', soil.ph, 'pH', null, null, 'historical', 'high'));
    }
    if (typeof soil.bdod === 'number') {
      findings.push(mkFinding('soil_bdod', 'unknown', 'soil', soil.bdod, 'kg/dm³', null, null, 'historical', 'high'));
    }
    if (typeof soil.cec === 'number') {
      findings.push(mkFinding('soil_cec', 'unknown', 'soil', soil.cec, 'cmol/kg', null, null, 'historical', 'high'));
    }
    if (typeof soil.nitrogen === 'number') {
      findings.push(mkFinding('soil_nitrogen', 'unknown', 'soil', soil.nitrogen, 'g/kg', null, null, 'historical', 'high'));
    }
    freshness.push({ source: 'SoilGrids', label: 'historical', detail: 'Mapped model estimates' });
  }

  // ── WaPOR water & productivity (satellite-derived, historical) ──
  if (wapor) {
    if (wapor.aeti && typeof wapor.aeti.mean === 'number') {
      findings.push(mkFinding('wapor_aeti', 'unknown', 'water', wapor.aeti.mean, wapor.aeti.unit || 'mm/day', null, wapor.aeti.period || null, 'historical', 'medium'));
      freshness.push({ source: 'WaPOR AETI', label: 'historical', detail: wapor.aeti.period || '' });
    }
    if (wapor.rsm && typeof wapor.rsm.mean === 'number') {
      findings.push(mkFinding('wapor_rsm', 'unknown', 'water', wapor.rsm.mean, wapor.rsm.unit || '%', null, wapor.rsm.period || null, 'historical', 'medium'));
      freshness.push({ source: 'WaPOR RSM', label: 'historical', detail: wapor.rsm.period || '' });
    }
    if (wapor.npp && typeof wapor.npp.mean === 'number') {
      findings.push(mkFinding('wapor_npp', 'unknown', 'vegetation', wapor.npp.mean, wapor.npp.unit || 'gC/m²/day', null, wapor.npp.period || null, 'historical', 'medium'));
      freshness.push({ source: 'WaPOR NPP', label: 'historical', detail: wapor.npp.period || '' });
    }
  }

  // ── Cross-source: NDVI trend + water context (temporal compatibility enforced) ──
  const ndviTrendFinding = findings.find(f => f.metric === 'vegetation_trend');
  const hasWaterSignal = wapor && (wapor.rsm || wapor.aeti);
  const parsePeriodStart = (p) => {
    if (!p || !p.period) return null;
    const t = Date.parse(String(p.period).split('→')[0]);
    return Number.isNaN(t) ? null : t;
  };
  const ndviDate = ndviTrendFinding?.toDate ? Date.parse(ndviTrendFinding.toDate) : null;
  const waterDate = wapor ? (parsePeriodStart(wapor.aeti) || parsePeriodStart(wapor.rsm)) : null;
  const TEMPORAL_TOLERANCE_MS = 90 * MS_DAY;
  const temporallyCompatible = ndviDate !== null && waterDate !== null && Math.abs(ndviDate - waterDate) <= TEMPORAL_TOLERANCE_MS;
  if (ndviTrendFinding && typeof ndviTrendFinding.value === 'number' && ndviTrendFinding.value < 0) {
    if (hasWaterSignal && temporallyCompatible) {
      findings.push(mkFinding('cross_ndvi_water', 'monitor', 'cross', ndviTrendFinding.value, 'NDVI', null, null, 'historical', 'low',
        { ndviDelta: ndviTrendFinding.value, water: hasWaterSignal }));
      recommendations.push(mkRec('cross_ndvi_water', 'within_7d', 'low'));
    } else if (hasWaterSignal && !temporallyCompatible) {
      findings.push(mkFinding('cross_not_comparable', 'unknown', 'cross', ndviTrendFinding.value, 'NDVI', null, null, 'historical', 'low',
        { ndviDelta: ndviTrendFinding.value, reason: 'temporal_mismatch' }));
    } else {
      findings.push(mkFinding('cross_ndvi_only', 'monitor', 'cross', ndviTrendFinding.value, 'NDVI', null, null, 'historical', 'low',
        { ndviDelta: ndviTrendFinding.value }));
    }
  }

  // ── Data-quality findings ──
  if (!current) {
    findings.push(mkFinding('weather_missing', 'unknown', 'data', null, null, null, null, 'unavailable', 'high'));
    recommendations.push(mkRec('weather_missing', 'routine', 'high'));
  } else if (weatherFresh === 'stale') {
    findings.push(mkFinding('weather_stale', 'monitor', 'data', null, null, null, weatherTime, 'stale', 'high'));
  }
  if (!hasProfile && cropId) {
    findings.push(mkFinding('crop_profile_missing', 'unknown', 'data', null, null, null, null, 'noDate', 'high'));
    recommendations.push(mkRec('crop_profile_missing', 'routine', 'high'));
  }
  if (!field.planting_date) {
    findings.push(mkFinding('planting_date_missing', 'unknown', 'data', null, null, null, null, 'noDate', 'high'));
  }

  // ── Overall status ──
  // `unknown` findings mark a dimension that cannot be assessed; they do not
  // by themselves degrade the status when other dimensions are conclusive.
  let maxSev = 'good';
  for (const f of findings) {
    if (f.severity === 'unknown') continue;
    if ((SEVERITY_RANK[f.severity] || 0) > (SEVERITY_RANK[maxSev] || 0)) maxSev = f.severity;
  }
  // Confidence caps: low completeness or unvalidated thresholds cap at monitor.
  let confidence = completeness >= 75 ? 'high' : completeness >= 50 ? 'medium' : 'low';
  if (validationStatus === 'requires_expert_validation' && confidence === 'high') confidence = 'medium';

  let status;
  if (completeness < 38) status = 'insufficient_data';
  else if (maxSev === 'critical') status = 'critical';
  else if (maxSev === 'warning') status = (confidence === 'low') ? 'monitor' : 'warning';
  else if (maxSev === 'monitor') status = 'monitor';
  else if (maxSev === 'good') status = (confidence === 'low') ? 'insufficient_data' : 'healthy';
  else status = 'insufficient_data';

  // Without a crop-specific profile, crop health cannot be assessed — never
  // report "healthy" from weather alone.
  if (!hasProfile) status = 'insufficient_data';

  // ── Sort recommendations by severity → urgency ──
  const urgencyRank = { immediate: 0, within_24h: 1, within_3d: 2, within_7d: 3, routine: 4 };
  recommendations.sort((a, b) => {
    const sa = SEVERITY_RANK[severityForMetric(findings, a.metric)] || 0;
    const sb = SEVERITY_RANK[severityForMetric(findings, b.metric)] || 0;
    if (sa !== sb) return sb - sa;
    return (urgencyRank[a.urgency] || 9) - (urgencyRank[b.urgency] || 9);
  });

  return {
    field: {
      id: field.id,
      name: field.name,
      crop: cropId || null,
      cropVariety: field.crop_variety || null,
      areaHectares: area,
      hasBoundary,
      plantingDate: field.planting_date || null,
    },
    status,
    confidence,
    completeness,
    cropProfile: hasProfile ? { label: profile.label, validationStatus, source: profile.source, version: profile.version } : null,
    summary: buildSummary(status, findings, hasProfile, cropId),
    findings,
    recommendations: recommendations.slice(0, 6),
    dataQuality: {
      completeness,
      confidence,
      missing,
      notes,
      checks,
    },
    methodology: {
      thresholdsSource: 'General agronomic reference ranges — require expert validation',
      validationStatus,
      version: 'agri-assessment/1.0',
    },
    generatedAt: new Date(now).toISOString(),
    dataFreshness: {
      weather: weatherFresh,
      weatherTime,
      vegetation: withStats.length ? freshnessForAge(daysSince(withStats[withStats.length - 1].p.observedAt, now), 180) : (products.length ? 'historical' : 'unavailable'),
    },
  };
}

function mkFinding(metric, severity, category, value, unit, threshold, time, freshness, confidence, extra = {}) {
  return { metric, severity, category, value, unit, threshold, time, freshness, confidence, ...extra };
}
function mkRec(metric, urgency, confidence) {
  return { metric, urgency, confidence };
}
function severityForMetric(findings, metric) {
  const f = findings.find(x => x.metric === metric);
  return f ? f.severity : 'unknown';
}
function buildSummary(status, findings, hasProfile, cropId) {
  const top = findings
    .filter(f => f.severity === 'warning' || f.severity === 'critical')
    .map(f => f.metric);
  const crop = cropId || 'field';
  if (status === 'insufficient_data') return `Insufficient data to assess ${crop}.`;
  if (top.length > 0) return `Assessment: ${status}. Key concerns: ${top.slice(0, 3).join(', ')}.`;
  return `Assessment: ${status}. No critical concerns from available evidence.`;
}

module.exports = { assessField, CROP_PROFILES };