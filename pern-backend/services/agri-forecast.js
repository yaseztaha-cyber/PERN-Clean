// Full-season forecasting for agricultural fields (evidence-based horizons).
//
// Distinct horizons, each labeled with its evidence source:
//  - immediate: next 7 days (persistence from the latest usable NDVI
//    observation; uncertainty from the spread of recent observation means).
//  - medium: days 8..90 (seasonal climatology by day-of-year from
//    historical NDVI observations).
//  - seasonal: days 91..365 (climatology by day-of-year, extended).
//  - remaining_season: days within the crop season window that are not
//    covered by immediate/medium; climatology values with normal
//    uncertainty intervals (probabilistic outlook).
//
// Nothing is forecast beyond the evidence: a horizon is only "available"
// when the required evidence exists. Missing climatology for a day-of-year
// yields no point for that day (honest unavailable, not a fabricated value).

function localDate(iso) {
  if (!iso) return null;
  // pg returns DATE/TIMESTAMP columns as Date objects; use local components
  // (String(Date).slice(0,10) would yield e.g. "Wed Sep 30").
  if (iso instanceof Date) {
    const y = iso.getFullYear();
    const m = String(iso.getMonth() + 1).padStart(2, '0');
    const d = String(iso.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(iso).slice(0, 10);
}

function dayOfYear(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || '');
  if (!m) return null;
  return Math.floor((Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(+m[1], 0, 1)) / 86400000) + 1;
}

function datePlusDays(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function isUsable(r) {
  return (r.quality_status === 'usable' || r.quality_status === 'partial') &&
    r.mean_value !== null && r.mean_value !== undefined;
}

function usableObservations(rows) {
  return (rows || []).filter(isUsable);
}

function buildClimatology(observations) {
  const byDoy = new Map();
  for (const o of observations) {
    const doy = dayOfYear(localDate(o.observed_at));
    if (doy === null) continue;
    if (!byDoy.has(doy)) byDoy.set(doy, { sum: 0, sumSq: 0, count: 0 });
    const e = byDoy.get(doy);
    const v = Number(o.mean_value);
    e.sum += v;
    e.sumSq += v * v;
    e.count += 1;
  }
  function valueFor(doy) {
    const e = byDoy.get(doy);
    if (!e || e.count === 0) return null;
    const mean = e.sum / e.count;
    let std = null;
    if (e.count >= 2) {
      const variance = e.sumSq / e.count - mean * mean;
      std = Math.sqrt(Math.max(0, variance));
    }
    return { mean, std, count: e.count };
  }
  return { valueFor };
}

function immediateHorizon({ observations, nowDateStr }) {
  const usable = usableObservations(observations);
  if (usable.length === 0) {
    return { available: false, reason: 'no usable observations' };
  }
  const ts = (v) => (v instanceof Date ? v.getTime() : new Date(v).getTime());
  const sorted = [...usable].sort((a, b) => ts(a.observed_at) - ts(b.observed_at));
  const last = sorted[sorted.length - 1];
  const mean = Number(last.mean_value);
  let std = null;
  if (sorted.length >= 2) {
    const vals = sorted.slice(-3).map((r) => Number(r.mean_value));
    const m = vals.reduce((s, v) => s + v, 0) / vals.length;
    let ss = 0;
    for (const v of vals) ss += (v - m) * (v - m);
    std = Math.sqrt(ss / (vals.length - 1));
  }
  const points = [];
  for (let i = 1; i <= 7; i++) {
    points.push({
      target_time: datePlusDays(nowDateStr, i) + 'T00:00:00Z',
      value: mean,
      lower: std === null ? null : mean - 1.96 * std,
      upper: std === null ? null : mean + 1.96 * std,
      source: 'persistence',
      horizon: 'immediate',
      evidence: [last.id],
    });
  }
  return {
    available: true,
    points,
    summary: { method: 'persistence', source: last.id, uncertaintyMethod: 'normal-interval-from-recent-observation-std' },
  };
}

// Climatology horizon: one point per day in (startOffset, endOffset] relative
// to nowDateStr, using the day-of-year climatology. Days without climatology
// data are omitted (no fabricated values).
function climatologyHorizon({ climatology, nowDateStr, startOffset, endOffset, horizonName }) {
  const points = [];
  for (let off = startOffset + 1; off <= endOffset; off++) {
    const d = datePlusDays(nowDateStr, off);
    const entry = climatology.valueFor(dayOfYear(d));
    if (!entry) continue;
    points.push({
      target_time: d + 'T00:00:00Z',
      value: entry.mean,
      lower: entry.std === null ? null : entry.mean - 1.96 * entry.std,
      upper: entry.std === null ? null : entry.mean + 1.96 * entry.std,
      source: 'climatology',
      horizon: horizonName,
      evidence: [],
    });
  }
  return {
    available: points.length > 0,
    points,
    summary: { method: 'day-of-year climatology', days: points.length, horizon: horizonName },
  };
}

function seasonWindow(seasons) {
  const ends = [];
  for (const s of seasons || []) {
    if (s.planting_date && s.expected_harvest_date) {
      ends.push({ start: localDate(s.planting_date), end: localDate(s.expected_harvest_date) });
    }
  }
  if (ends.length === 0) return null;
  return ends[ends.length - 1];
}

// Days within the crop season window that lie beyond day 90 (i.e. not
// covered by immediate/medium). Uses the climatology with normal
// uncertainty intervals (probabilistic outlook).
function remainingSeasonHorizon({ climatology, nowDateStr, season }) {
  if (!season) return { available: false, reason: 'no crop season window' };
  const points = [];
  for (let off = 91; off <= 366; off++) {
    const d = datePlusDays(nowDateStr, off);
    if (d > season.end) break;
    const entry = climatology.valueFor(dayOfYear(d));
    if (!entry) continue;
    points.push({
      target_time: d + 'T00:00:00Z',
      value: entry.mean,
      lower: entry.std === null ? null : entry.mean - 1.96 * entry.std,
      upper: entry.std === null ? null : entry.mean + 1.96 * entry.std,
      source: 'climatology',
      horizon: 'remaining_season',
      evidence: [],
    });
  }
  return { available: points.length > 0, points, summary: { method: 'day-of-year climatology with normal interval', days: points.length } };
}

// Compute all horizons for a field from persisted evidence.
function computeFieldForecasts({ observations, seasons, now }) {
  const usable = usableObservations(observations || []);
  const nowDateStr = localDate(now && now.toISOString ? now.toISOString() : now) || new Date().toISOString().slice(0, 10);
  const immediate = immediateHorizon({ observations: usable, nowDateStr });
  const climatology = buildClimatology(usable);
  const medium = climatologyHorizon({ climatology, nowDateStr, startOffset: 8, endOffset: 90, horizonName: 'medium' });
  const seasonal = climatologyHorizon({ climatology, nowDateStr, startOffset: 91, endOffset: 365, horizonName: 'seasonal' });
  const season = seasonWindow(seasons);
  const remaining = remainingSeasonHorizon({ climatology, nowDateStr, season });
  return {
    immediate,
    medium,
    seasonal,
    remaining_season: remaining,
    notes: [
      'immediate: persistence from the latest usable NDVI observation',
      'medium: day-of-year climatology from historical NDVI observations',
      'seasonal: day-of-year climatology extended to 365 days',
      'remaining_season: climatology for days within the crop season window beyond day 90 (normal interval)',
    ],
  };
}

// Load evidence for a field and compute all horizons (no persistence).
async function computeFieldForecastsFromDb({ fieldId, pool }) {
  const obsRes = await pool.query(
    'SELECT id, index_type, mean_value, observed_at, valid_pixel_pct, quality_status FROM agri_field_index_observations WHERE field_id = $1 ORDER BY observed_at ASC',
    [fieldId]
  );
  const seasonRes = await pool.query('SELECT * FROM agri_crop_seasons WHERE field_id = $1', [fieldId]);
  const now = new Date();
  return computeFieldForecasts({ observations: obsRes.rows, seasons: seasonRes.rows, now });
}

// Flatten available horizons into value rows. Ids are unique per
// (horizon, target_time): seasonal and remaining_season can legitimately
// cover the same calendar day, and agri_forecast_values.id is the primary key.
function buildForecastValueRows(runId, forecasts) {
  const horizons = ['immediate', 'medium', 'seasonal', 'remaining_season'];
  const rows = [];
  for (const h of horizons) {
    const hz = forecasts[h];
    if (!hz || !hz.available) continue;
    for (const p of hz.points) {
      rows.push({
        id: `${runId}-${h}-${p.target_time}`,
        horizon: h,
        targetTime: p.target_time,
        value: p.value,
        lower: p.lower,
        upper: p.upper,
      });
    }
  }
  return rows;
}

// Persist a forecast run (run + values) for a field.
async function runForecast({ fieldId, pool }) {
  const forecasts = await computeFieldForecastsFromDb({ fieldId, pool });
  const now = new Date();
  const runId = 'frc-' + fieldId + '-' + now.getTime();
  await pool.query(
    'INSERT INTO agri_forecast_runs (id, field_id, horizon, origin_at, model_version, method) VALUES ($1, $2, $3, $4, $5, $6)',
    [runId, fieldId, 'full', now.toISOString(), 'pern-forecast-1', 'persistence+climatology']
  );
  const rows = buildForecastValueRows(runId, forecasts);
  for (const r of rows) {
    await pool.query(
      'INSERT INTO agri_forecast_values (id, run_id, target_time, horizon, value, lower_bound, upper_bound) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [r.id, runId, r.targetTime, r.horizon, r.value, r.lower, r.upper]
    );
  }
  return {
    runId,
    horizons: Object.fromEntries(['immediate', 'medium', 'seasonal', 'remaining_season'].map((h) => [h, { available: forecasts[h] ? forecasts[h].available : false }])),
  };
}

module.exports = {
  localDate,
  dayOfYear,
  datePlusDays,
  isUsable,
  usableObservations,
  buildClimatology,
  immediateHorizon,
  climatologyHorizon,
  remainingSeasonHorizon,
  seasonWindow,
  computeFieldForecasts,
  computeFieldForecastsFromDb,
  buildForecastValueRows,
  runForecast,
};
