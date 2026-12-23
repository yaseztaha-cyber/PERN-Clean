// Annual agricultural intelligence, derived from persisted evidence
// (usable NDVI observations + crop seasons). No model, no invented values:
// every summary and insight is computed from the evidence and each
// insight is linked to the evidence it came from.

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

function isUsable(r) {
  return (r.quality_status === 'usable' || r.quality_status === 'partial') &&
    r.mean_value !== null && r.mean_value !== undefined;
}

function usableObservations(rows) {
  return (rows || []).filter(isUsable);
}

// Least-squares slope of y over x (x = index for simplicity).
function slopeOf(ys) {
  if (ys.length < 2) return null;
  const n = ys.length;
  const mx = ys.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - (n - 1) / 2) * (ys[i] - mx);
    den += (i - (n - 1) / 2) * (i - (n - 1) / 2);
  }
  if (den === 0) return null;
  return num / den;
}

function yearOf(iso) {
  const d = localDate(iso);
  if (!d) return null;
  return parseInt(d.slice(0, 4), 10);
}

function computeAnnualSummaries({ observations, seasons }) {
  const usable = usableObservations(observations || []);
  const byYear = new Map();
  for (const o of usable) {
    const y = yearOf(o.observed_at);
    if (y === null) continue;
    if (!byYear.has(y)) byYear.set(y, []);
    byYear.get(y).push(o);
  }

  // seasons grouped by planting year
  const seasonYears = new Map();
  for (const s of seasons || []) {
    const pd = localDate(s.planting_date);
    if (!pd) continue;
    const y = parseInt(pd.slice(0, 4), 10);
    if (!seasonYears.has(y)) seasonYears.set(y, []);
    seasonYears.get(y).push(s);
  }

  // harvest yields grouped by actual harvest year
  const harvestByYear = new Map();
  for (const s of seasons || []) {
    if (!s.actual_harvest_date || s.harvest_yield_kg === null || s.harvest_yield_kg === undefined) continue;
    const y = yearOf(s.actual_harvest_date);
    if (y === null) continue;
    if (!harvestByYear.has(y)) harvestByYear.set(y, []);
    harvestByYear.get(y).push(s);
  }

  const years = new Set([...byYear.keys(), ...seasonYears.keys(), ...harvestByYear.keys()]);
  const summaries = [];
  for (const y of [...years].sort((a, b) => a - b)) {
    const obs = byYear.get(y) || [];
    const n = obs.length;
    let ndviMean = null;
    let validCoverage = null;
    if (n > 0) {
      const vals = obs.map((o) => Number(o.mean_value));
      ndviMean = vals.reduce((s, v) => s + v, 0) / n;
      const covs = obs.map((o) => Number(o.valid_pixel_pct)).filter((v) => Number.isFinite(v));
      if (covs.length > 0) validCoverage = covs.reduce((s, v) => s + v, 0) / covs.length;
    }
    const slope = n > 0 ? slopeOf(obs.map((o) => Number(o.mean_value))) : null;

    const seasonsCount = (seasonYears.get(y) || []).length;
    const harvestYields = (harvestByYear.get(y) || []).map((s) => Number(s.harvest_yield_kg)).filter((v) => Number.isFinite(v));
    const harvestYield = harvestYields.length > 0 ? harvestYields.reduce((s, v) => s + v, 0) / harvestYields.length : null;

    const insights = [];
    if (n > 0) {
      insights.push({
        text: `NDVI mean ${ndviMean.toFixed(4)} across ${n} usable observation${n === 1 ? '' : 's'} in ${y}.`,
        evidence: { year: y, ndviObsCount: n, ndviMean, ndviValidCoverage: validCoverage },
      });
      if (validCoverage !== null) {
        insights.push({ text: `Average valid pixel coverage ${validCoverage.toFixed(2)}%.`, evidence: { year: y, ndviValidCoverage: validCoverage } });
      }
      if (slope !== null) {
        insights.push({ text: `NDVI trend ${slope >= 0 ? '+' : ''}${slope.toFixed(4)} per observation index over the year.`, evidence: { year: y, ndviSlope: slope } });
      }
    }
    if (seasonsCount > 0) {
      insights.push({ text: `${seasonsCount} crop season${seasonsCount === 1 ? '' : 's'} recorded for ${y} (planting date basis).`, evidence: { year: y, seasonsCount } });
    }
    if (harvestYield !== null) {
      insights.push({ text: `Harvest recorded in ${y}: average harvest yield ${harvestYield.toFixed(1)} kg.`, evidence: { year: y, harvestYieldKg: harvestYield } });
    }
    if (insights.length === 0) {
      insights.push({ text: `No usable NDVI observations or crop seasons for ${y}.`, evidence: { year: y } });
    }

    summaries.push({
      year: y,
      ndviMean,
      ndviObsCount: n,
      ndviValidCoverage: validCoverage,
      ndviSlope: slope,
      seasonsCount,
      harvestYieldKg: harvestYield,
      insights,
    });
  }
  return summaries;
}

// Load evidence for a field and compute annual summaries (no persistence).
async function computeFieldAnnualSummaries({ fieldId, pool }) {
  const obsRes = await pool.query(
    'SELECT id, index_type, mean_value, observed_at, valid_pixel_pct, quality_status FROM agri_field_index_observations WHERE field_id = $1 ORDER BY observed_at ASC',
    [fieldId]
  );
  const seasonRes = await pool.query('SELECT * FROM agri_crop_seasons WHERE field_id = $1', [fieldId]);
  return computeAnnualSummaries({ observations: obsRes.rows, seasons: seasonRes.rows });
}

// Persist annual summaries (upsert on (field_id, year)).
async function runAnnualIntelligence({ fieldId, pool }) {
  const summaries = await computeFieldAnnualSummaries({ fieldId, pool });
  for (const s of summaries) {
    const id = 'ann-' + fieldId + '-' + s.year;
    await pool.query(
      `INSERT INTO agri_annual_summaries (id, field_id, year, ndvi_mean, ndvi_obs_count, ndvi_valid_coverage, ndvi_slope, seasons_count, harvest_yield_kg, insights)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (id) DO UPDATE SET
         ndvi_mean = EXCLUDED.ndvi_mean, ndvi_obs_count = EXCLUDED.ndvi_obs_count,
         ndvi_valid_coverage = EXCLUDED.ndvi_valid_coverage, ndvi_slope = EXCLUDED.ndvi_slope,
         seasons_count = EXCLUDED.seasons_count, harvest_yield_kg = EXCLUDED.harvest_yield_kg, insights = EXCLUDED.insights`,
      [id, fieldId, s.year, s.ndviMean, s.ndviObsCount, s.ndviValidCoverage, s.ndviSlope, s.seasonsCount, s.harvestYieldKg, JSON.stringify(s.insights)]
    );
  }
  return summaries;
}

module.exports = { computeAnnualSummaries, computeFieldAnnualSummaries, runAnnualIntelligence };
