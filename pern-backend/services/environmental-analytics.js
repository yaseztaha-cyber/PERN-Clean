// Environmental analytics: scientific aggregation, cross-domain comparison,
// anomaly detection, derived indicators and geographic/temporal exploration
// over persisted PERN evidence.
//
// Design rules (docs/intelligence/CONTRACTS.md):
// - Every published quantity is an AnalyticsResult carrying method, inputs,
//   quality, limitations, provenance and inspectable evidence references.
// - Units, geography, temporal support and missingness are gated BEFORE a
//   number is produced. Incompatible inputs return status
//   'incompatible' (or 'insufficient_data') with a documented reason and
//   value null - never a silent number.
// - Correlation is association, never causation. Anomalies are statistical
//   outliers, never verified environmental events. No accuracy claim is made
//   without labelled validation data.
// - No composite scores: indicators are physical quantities with units.
// - Regional/gridded products are never represented as point measurements.
//
// Timestamps in this deployment are stored as naive wall-clock values
// (timestamp without time zone). Analytics treats them as UTC labels without
// timezone conversion, so a bucket label always equals the stored value. The
// calendar components are what matter; this is documented in every result
// that depends on daily/monthly bucketing.

'use strict';

const { pool } = require('../models/connection');
const evidence = require('./environmental-evidence');

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const ANALYTICS_VERSION = 'env-analytics/1.0';

const MIN_DISTRIBUTION_N = 8; // below this, spread/quantiles are not reported
const MIN_TREND_N = 10; // buckets required for a trend
const MIN_TREND_SPAN_DAYS = 5; // a "trend" over 2 days is noise
const MIN_CORR_PAIRS = 12; // paired buckets required for a correlation
const MIN_CORR_COMPLETENESS = 0.7; // fraction of overlapping buckets with pairs
const MIN_PERIOD_N = 5; // per period in a historical comparison
const MIN_SEASONAL_SPAN_MONTHS = 24; // two annual cycles
const MIN_SEASONAL_MONTHS_PRESENT = 18; // of the 24
const MIN_SEASONAL_N = 24;
const ANOMALY_Z_THRESHOLD = 3.5; // modified (median/MAD) z
const ANOMALY_MAX_RETURNED = 100;
const MIN_CHANGE_BUCKETS = 12; // Pettitt change-point needs at least this many buckets
const MIN_CHANGE_SEGMENT = 4; // and at least this many buckets on each side of a split
const MAX_SERIES_ROWS = 50000;
const NDVI_MIN_VALID_PCT = 50; // below this the field observation is not usable

const RESOLUTIONS = ['hour', 'day', 'week', 'month'];

const METHOD_NOTES = {
  timestamps:
    'Database timestamps are naive wall-clock values; they are labelled as UTC without timezone conversion so bucket labels match stored values.',
  correlation:
    'Pearson r with Fisher-z 95% interval; Spearman rho as a rank check. Association only: observational data, no confounder control, no causal claim.',
  trend:
    'OLS slope per day with t-based two-sided p-value and Theil-Sen robust slope. A detectable trend (p<0.05) is a statistical statement about this series, not a forecast or a causal attribution.',
  anomaly:
    'Modified z-score using median and scaled MAD (1.4826*MAD) on seasonal residuals when >=2 annual cycles exist, else on the global median. Threshold |z|>=3.5. Isolation Forest is intentionally NOT used: series are short (<100 points per source), unlabeled, and its contamination assumption cannot be validated here; median/MAD is deterministic, interpretable and requires no training. Outliers are statistical, not verified environmental events.',
  aggregation:
    'Records are aggregated exactly as stored (provider duplicates are not deduplicated). Mean/median are intensive; sum is extensive and only complete when the bucket is fully covered.',
  units:
    'Values are compared only within one physical dimension. Missing units are never assumed; a dimensionless variable (NDVI, AQI, aerosol index) is the only case where an empty unit is accepted.',
  geography:
    'point/station/field supports are local; regional/raster products are area supports. Cross-support comparisons are refused unless explicitly requested, and are then labelled cross_scale_exploratory.',
  seasonality:
    'A seasonal profile requires at least 24 months of span with 18 months present and >=24 observations. Short records (weeks) cannot support seasonal claims.',
  change_detection:
    'Pettitt nonparametric change-point test on calendar-bucket means: U_k sums sign(x_i - x_j) across the split, the split maximising |U_k| (with >=4 buckets each side) is reported, and the approximate two-sided p-value is 2*exp(-6K^2/(n^3+n^2)). It is run per station/location stratum, never on a pooled multi-station series, because pooling different stations can manufacture an apparent shift. A non-significant best split is descriptive only, not a detected change.',
  anomaly_runs:
    'Bucket means are screened with the same modified-z (median/MAD, |z|>=3.5) rule as record anomalies; maximal runs of consecutive flagged buckets in the same direction are reported as runs. A run is a statistical pattern in this series, not a verified environmental episode.',
  spatial_comparison:
    'Pairwise Mann-Whitney U (two-sided, normal approximation with tie correction, no continuity correction) between station/location strata of the same variable, unit dimension and spatial support. P-values are exploratory and unadjusted for multiple comparisons; they are not causal and do not validate either station. Strata sharing the same rounded location but differing in station_id labelling are flagged (same_rounded_location): that split may be a labelling/provenance artifact rather than two distinct sites. A p that rounds to 0 at 6 decimals is reported as p < 1e-6, never as exactly impossible.',
};

const CAUSATION_NOTE = 'Correlation does not establish causation.';

// ---------------------------------------------------------------------------
// Numeric helpers
// ---------------------------------------------------------------------------

function round(n, digits = 6) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function finite(x) {
  return typeof x === 'number' && Number.isFinite(x);
}

function mean(values) {
  const v = values.filter(finite);
  if (!v.length) return null;
  return v.reduce((a, b) => a + b, 0) / v.length;
}

function median(values) {
  const v = values.filter(finite).slice().sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

// Type-7 quantile (the numpy/pandas default) so JS and Python agree exactly.
function quantile(values, p) {
  const v = values.filter(finite).slice().sort((a, b) => a - b);
  if (!v.length) return null;
  if (p <= 0) return v[0];
  if (p >= 1) return v[v.length - 1];
  const h = (v.length - 1) * p;
  const lo = Math.floor(h);
  const hi = Math.min(lo + 1, v.length - 1);
  const frac = h - lo;
  return v[lo] * (1 - frac) + v[hi] * frac;
}

// Sample standard deviation (ddof=1). One observation has no spread.
function sd(values) {
  const v = values.filter(finite);
  if (v.length < 2) return null;
  const m = mean(v);
  const ss = v.reduce((a, b) => a + (b - m) ** 2, 0);
  return Math.sqrt(ss / (v.length - 1));
}

function mad(values) {
  const v = values.filter(finite);
  const m = median(v);
  if (m === null) return null;
  return median(v.map((x) => Math.abs(x - m)));
}

// Adjusted Fisher-Pearson skewness (matches pandas/numpy bias-corrected form
// used by the Python analytics module).
function skewness(values) {
  const v = values.filter(finite);
  const n = v.length;
  if (n < 3) return null;
  const m = mean(v);
  const s = sd(v);
  if (!s) return null;
  const sum = v.reduce((a, b) => a + ((b - m) / s) ** 3, 0);
  return (n / ((n - 1) * (n - 2))) * sum;
}

// ---------------------------------------------------------------------------
// Statistics: OLS, Theil-Sen, Pearson/Spearman, Welch, t distribution
// ---------------------------------------------------------------------------

function linearTrend(points) {
  // points: [{t: Date, value: number}] sorted or not
  const pts = points.filter((p) => p && p.t instanceof Date && finite(p.value)).slice()
    .sort((a, b) => a.t - b.t);
  const n = pts.length;
  if (n < 2) return null;
  const t0 = pts[0].t.getTime();
  const xs = pts.map((p) => (p.t.getTime() - t0) / 86400000);
  const ys = pts.map((p) => p.value);
  const mx = mean(xs);
  const my = mean(ys);
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (xs[i] - mx) ** 2;
    sxy += (xs[i] - mx) * (ys[i] - my);
    syy += (ys[i] - my) ** 2;
  }
  if (!sxx) return { n, slope: null, intercept: null, r2: null, se: null, t: null, p: null, span_days: xs[n - 1] - xs[0], reason: 'no_temporal_spread' };
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  const r2 = syy ? (sxy * sxy) / (sxx * syy) : null;
  const df = n - 2;
  let se = null;
  let t = null;
  let p = null;
  if (df > 0) {
    const sse = Math.max(0, syy - slope * sxy);
    const s2 = sse / df;
    se = Math.sqrt(s2 / sxx);
    if (se > 0) {
      t = slope / se;
      p = studentTTwoSidedP(t, df);
    }
  }
  return {
    n,
    slope: round(slope),
    slope_per: 'day',
    intercept: round(intercept),
    r2: round(r2),
    se: round(se),
    t: round(t),
    p: round(p),
    span_days: round(xs[n - 1] - xs[0]),
    direction: slope > 0 ? 'increasing' : slope < 0 ? 'decreasing' : 'flat',
  };
}

function theilSen(points) {
  const pts = points.filter((p) => p && p.t instanceof Date && finite(p.value)).slice()
    .sort((a, b) => a.t - b.t);
  const n = pts.length;
  if (n < 3) return null;
  // O(n^2) is fine for the bucket counts served here (n<=400 cap).
  const capped = n > 400 ? pts.slice(-400) : pts;
  const t0 = capped[0].t.getTime();
  const xs = capped.map((p) => (p.t.getTime() - t0) / 86400000);
  const ys = capped.map((p) => p.value);
  const slopes = [];
  for (let i = 0; i < xs.length; i++) {
    for (let j = i + 1; j < xs.length; j++) {
      const dx = xs[j] - xs[i];
      if (dx > 0) slopes.push((ys[j] - ys[i]) / dx);
    }
  }
  if (!slopes.length) return null;
  slopes.sort((a, b) => a - b);
  return {
    n: capped.length,
    slope: round(median(slopes)),
    slope_per: 'day',
    ci95: [round(quantile(slopes, 0.025)), round(quantile(slopes, 0.975))],
    method: 'theil_sen_median_pairwise_slope',
  };
}

function pearson(x, y) {
  const n = Math.min(x.length, y.length);
  if (n < 2) return { r: null, n };
  const xs = x.slice(0, n);
  const ys = y.slice(0, n);
  const mx = mean(xs);
  const my = mean(ys);
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
    sxy += (xs[i] - mx) * (ys[i] - my);
  }
  if (!sxx || !syy) return { r: null, n, reason: !sxx ? 'x_no_variance' : 'y_no_variance' };
  const r = sxy / Math.sqrt(sxx * syy);
  return { r, n };
}

function ranks(values) {
  const idx = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const out = new Array(values.length);
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1].v === idx[i].v) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[idx[k].i] = avg;
    i = j + 1;
  }
  return out;
}

function spearman(x, y) {
  const n = Math.min(x.length, y.length);
  if (n < 3) return { rho: null, n };
  const rx = ranks(x.slice(0, n));
  const ry = ranks(y.slice(0, n));
  const { r } = pearson(rx, ry);
  return { rho: r, n };
}

function fisherCI(r, n, z = 1.959963984540054) {
  if (!finite(r) || n < 4 || Math.abs(r) >= 1) return null;
  const zr = 0.5 * Math.log((1 + r) / (1 - r));
  const se = 1 / Math.sqrt(n - 3);
  const lo = Math.tanh(zr - z * se);
  const hi = Math.tanh(zr + z * se);
  return [round(lo), round(hi)];
}

function correlationPValue(r, n) {
  if (!finite(r) || n < 3) return null;
  if (Math.abs(r) >= 1) return 0;
  const t = r * Math.sqrt((n - 2) / (1 - r * r));
  return studentTTwoSidedP(t, n - 2);
}

function logGamma(x) {
  const cof = [
    76.18009172947146, -86.50532032941677, 24.01409824083091,
    -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5,
  ];
  let y = x;
  const tmp = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) ser += cof[j] / ++y;
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

// Regularized incomplete beta (Numerical Recipes continued fraction).
function betacf(a, b, x) {
  const MAXIT = 200;
  const EPS = 3e-12;
  const FPMIN = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

function betai(a, b, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return (bt * betacf(a, b, x)) / a;
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

function studentTTwoSidedP(t, df) {
  if (!finite(t) || !finite(df) || df <= 0) return null;
  const x = df / (df + t * t);
  const p = betai(df / 2, 0.5, x);
  return round(Math.min(1, Math.max(0, p)));
}

function welchTTest(a, b) {
  const av = a.filter(finite);
  const bv = b.filter(finite);
  const na = av.length;
  const nb = bv.length;
  if (na < 2 || nb < 2) return null;
  const ma = mean(av);
  const mb = mean(bv);
  const va = sd(av) ** 2;
  const vb = sd(bv) ** 2;
  const se = Math.sqrt(va / na + vb / nb);
  if (!se) return { t: null, df: null, p: null, mean_diff: round(ma - mb), reason: 'zero_variance' };
  const t = (ma - mb) / se;
  const df = (va / na + vb / nb) ** 2 /
    ((va / na) ** 2 / (na - 1) + (vb / nb) ** 2 / (nb - 1));
  return {
    t: round(t),
    df: round(df),
    p: studentTTwoSidedP(t, df),
    mean_diff: round(ma - mb),
    mean_a: round(ma),
    mean_b: round(mb),
    n_a: na,
    n_b: nb,
  };
}

function hedgesG(a, b) {
  const av = a.filter(finite);
  const bv = b.filter(finite);
  if (av.length < 2 || bv.length < 2) return null;
  const na = av.length;
  const nb = bv.length;
  const pooled = Math.sqrt(((na - 1) * sd(av) ** 2 + (nb - 1) * sd(bv) ** 2) / (na + nb - 2));
  if (!pooled) return null;
  const d = (mean(av) - mean(bv)) / pooled;
  const correction = 1 - 3 / (4 * (na + nb) - 9);
  return round(d * correction);
}

// Normal CDF helpers (Abramowitz & Stegun 7.1.26 erf approximation, |eps|<1.5e-7).
function erfApprox(x) {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return sign * y;
}

function normalTwoSidedP(z) {
  if (!finite(z)) return null;
  return round(Math.min(1, Math.max(0, 1 - erfApprox(Math.abs(z) / Math.SQRT2))));
}

// Mann-Whitney U, two-sided normal approximation with tie correction and no
// continuity correction. U_a counts pairs where a > b (ties count 0.5).
// rank_biserial = 2*U_a/(n_a*n_b) - 1, in [-1, 1].
function mannWhitneyU(a, b) {
  const av = a.filter(finite);
  const bv = b.filter(finite);
  const na = av.length;
  const nb = bv.length;
  if (na < 2 || nb < 2) return null;
  const combined = [...av.map((v) => ({ v, side: 0 })), ...bv.map((v) => ({ v, side: 1 }))]
    .sort((x, y) => x.v - y.v);
  let rankSumA = 0;
  let tieSquares = 0;
  let i = 0;
  while (i < combined.length) {
    let j = i;
    while (j + 1 < combined.length && combined[j + 1].v === combined[i].v) j++;
    const avgRank = (i + j) / 2 + 1; // 1-based ranks
    const tieCount = j - i + 1;
    if (tieCount > 1) tieSquares += tieCount ** 3 - tieCount;
    for (let k = i; k <= j; k++) if (combined[k].side === 0) rankSumA += avgRank;
    i = j + 1;
  }
  const n = na + nb;
  const uA = rankSumA - (na * (na + 1)) / 2;
  const uB = na * nb - uA;
  const meanU = (na * nb) / 2;
  const varU = (na * nb / 12) * ((n + 1) - tieSquares / (n * (n - 1)));
  if (!(varU > 0)) {
    return { n_a: na, n_b: nb, u_a: round(uA), u_b: round(uB), z: null, p: null, rank_biserial: null, reason: 'no_variance' };
  }
  const z = (uA - meanU) / Math.sqrt(varU);
  const p = normalTwoSidedP(z);
  return {
    n_a: na,
    n_b: nb,
    u_a: round(uA),
    u_b: round(uB),
    z: round(z),
    p,
    // The erf approximation saturates for large |z|; a rounded p of exactly 0
    // must not be read as "impossible under H0" - report it as < 1e-6.
    p_note: p === 0 ? 'p < 0.000001 (rounded; erf approximation saturates for large |z|)' : null,
    rank_biserial: round((2 * uA) / (na * nb) - 1),
    method: 'mann_whitney_u_normal_approx_tie_corrected',
  };
}

// Pettitt nonparametric single change-point test on an ordered series of
// bucket means [{t, value}]. Searches splits with >= MIN_CHANGE_SEGMENT
// buckets each side. Returns the best split descriptively even when the
// approximate p-value is not significant; `detected` is p < 0.05.
function pettittChangePoint(points) {
  const pts = points.filter((p) => p && p.t instanceof Date && finite(p.value)).slice()
    .sort((a, b) => a.t - b.t);
  const n = pts.length;
  if (n < MIN_CHANGE_BUCKETS) {
    return {
      status: 'insufficient_data', reason: 'n_below_minimum', n,
      required_n: MIN_CHANGE_BUCKETS, required_segment: MIN_CHANGE_SEGMENT, value: null,
    };
  }
  const values = pts.map((p) => p.value);
  if (values.every((v) => v === values[0])) {
    return {
      status: 'no_dispersion', reason: 'all bucket values identical; no change point can be defined',
      n, value: null, detected: false,
    };
  }
  let bestK = -1;
  let bestU = 0;
  for (let k = MIN_CHANGE_SEGMENT; k <= n - MIN_CHANGE_SEGMENT; k++) {
    let u = 0;
    for (let i = 0; i < k; i++) {
      for (let j = k; j < n; j++) {
        const d = values[i] - values[j];
        if (d > 0) u += 1;
        else if (d < 0) u -= 1;
      }
    }
    if (Math.abs(u) > Math.abs(bestU)) { bestU = u; bestK = k; }
  }
  const K = Math.abs(bestU);
  const pApprox = Math.min(1, 2 * Math.exp((-6 * K * K) / (n ** 3 + n ** 2)));
  const before = values.slice(0, bestK);
  const after = values.slice(bestK);
  let gt = 0;
  let lt = 0;
  for (const a of after) for (const b of before) { if (a > b) gt++; else if (a < b) lt++; }
  const pairs = before.length * after.length;
  return {
    status: 'ok',
    method: 'pettitt_nonparametric_change_point',
    n,
    required_segment: MIN_CHANGE_SEGMENT,
    split_index: bestK,
    split_at: toNaiveIso(pts[bestK].t),
    split_bucket: pts[bestK].bucket || null,
    statistic_K: K,
    p: round(pApprox),
    p_method: 'pettitt_approx_2exp(-6K^2/(n^3+n^2))',
    detected: pApprox < 0.05,
    direction: bestU < 0 ? 'increase_after_split' : bestU > 0 ? 'decrease_after_split' : 'none',
    median_before: round(median(before)),
    median_after: round(median(after)),
    median_difference: round(median(after) - median(before)),
    n_before: before.length,
    n_after: after.length,
    prob_after_gt_before: pairs ? round(gt / pairs) : null,
    prob_after_lt_before: pairs ? round(lt / pairs) : null,
  };
}

// Group record-level modified-z flagged buckets into maximal consecutive runs
// in the same direction. Input: aggregateBuckets() output at one resolution.
function detectAnomalyRuns(buckets, resolution = 'day', threshold = ANOMALY_Z_THRESHOLD) {
  const pts = (buckets || []).filter((b) => b && finite(b.mean))
    .map((b) => ({ t: parseTs(b.start) || b.t, value: b.mean, bucket: b.bucket }));
  if (pts.length < MIN_DISTRIBUTION_N) {
    return { status: 'insufficient_data', reason: 'n_below_minimum', n: pts.length, required_n: MIN_DISTRIBUTION_N, runs: [], run_count: 0 };
  }
  const det = detectAnomalies(pts, { threshold });
  if (det.status !== 'ok') return { ...det, runs: [], run_count: 0 };
  const byTime = new Map(pts.map((p, idx) => [p.t.getTime(), { ...p, index: idx }]));
  const flagged = det.anomalies
    .map((a) => byTime.get(parseTs(a.t) ? parseTs(a.t).getTime() : NaN))
    .filter(Boolean)
    .map((p) => {
      const hit = det.anomalies.find((a) => parseTs(a.t).getTime() === p.t.getTime());
      return { ...p, z: hit ? hit.z : null, direction: hit ? hit.direction : null };
    })
    .sort((a, b) => a.index - b.index);
  const runs = [];
  for (const f of flagged) {
    const last = runs[runs.length - 1];
    if (last && f.index === last.end_index + 1 && f.direction === last.direction) {
      last.end_index = f.index;
      last.end_bucket = f.bucket;
      last.end_at = toNaiveIso(f.t);
      last.buckets += 1;
      last.values.push(f.value);
      if (Math.abs(f.z) > Math.abs(last.max_abs_z)) last.max_abs_z = f.z;
    } else {
      runs.push({
        start_index: f.index,
        end_index: f.index,
        start_bucket: f.bucket,
        end_bucket: f.bucket,
        start_at: toNaiveIso(f.t),
        end_at: toNaiveIso(f.t),
        buckets: 1,
        direction: f.direction,
        values: [f.value],
        max_abs_z: f.z,
        label: 'statistical_anomaly_run',
        confirmation: 'requires independent environmental confirmation',
      });
    }
  }
  return {
    status: 'ok',
    method: 'modified_zscore_bucket_runs',
    threshold,
    resolution,
    n_buckets: pts.length,
    baseline: det.baseline,
    run_count: runs.length,
    runs,
    limitations: [
      'Runs are consecutive bucket means flagged against this series own robust baseline; they are not verified environmental episodes.',
      'Breaking a run on direction change is a stated display rule.',
    ],
  };
}

// ---------------------------------------------------------------------------
// Units
// ---------------------------------------------------------------------------

const UNIT_ALIASES = {
  'ug/m3': 'ug/m3', 'ugm3': 'ug/m3', 'ug/m^3': 'ug/m3', 'microg/m3': 'ug/m3', 'ugm-3': 'ug/m3',
  'mg/m3': 'mg/m3',
  'ppb': 'ppb', 'ppbv': 'ppb', 'nmol/mol': 'ppb',
  'ppm': 'ppm', 'ppmv': 'ppm', 'umol/mol': 'ppm',
  'c': 'c', 'degc': 'c', 'celsius': 'c', 'degreec': 'c',
  'k': 'k', 'kelvin': 'k',
  'f': 'f', 'degf': 'f', 'fahrenheit': 'f',
  '%': '%', 'percent': '%', 'pct': '%',
  'm/s': 'm/s', 'ms-1': 'm/s', 'mps': 'm/s',
  'km/h': 'km/h', 'kmh': 'km/h', 'kph': 'km/h',
  'mph': 'mph',
  'hpa': 'hpa', 'pa': 'pa', 'kpa': 'kpa',
  'mm': 'mm', 'cm': 'cm', 'in': 'in', 'inch': 'in',
  'mm/day': 'mm/day', 'mmd-1': 'mm/day',
  'gc/m2/day': 'gc/m2/day', 'gc/m2/d': 'gc/m2/day',
  'mw': 'mw',
  'index': 'index',
};

// dimension + affine transform to the dimension's base unit:
// base = (value - pre) * factor;  value = base / factor + pre
const UNIT_SPECS = {
  'ug/m3': { dimension: 'mass_concentration', pre: 0, factor: 1 },
  'mg/m3': { dimension: 'mass_concentration', pre: 0, factor: 1000 },
  'ppb': { dimension: 'mixing_ratio', pre: 0, factor: 1 },
  'ppm': { dimension: 'mixing_ratio', pre: 0, factor: 1000 },
  'c': { dimension: 'temperature', pre: 0, factor: 1 },
  'k': { dimension: 'temperature', pre: 273.15, factor: 1 },
  'f': { dimension: 'temperature', pre: 32, factor: 5 / 9 },
  '%': { dimension: 'percent', pre: 0, factor: 1 },
  'm/s': { dimension: 'wind_speed', pre: 0, factor: 1 },
  'km/h': { dimension: 'wind_speed', pre: 0, factor: 1 / 3.6 },
  'mph': { dimension: 'wind_speed', pre: 0, factor: 0.44704 },
  'hpa': { dimension: 'pressure', pre: 0, factor: 1 },
  'pa': { dimension: 'pressure', pre: 0, factor: 0.01 },
  'kpa': { dimension: 'pressure', pre: 0, factor: 10 },
  'mm': { dimension: 'precipitation', pre: 0, factor: 1 },
  'cm': { dimension: 'precipitation', pre: 0, factor: 10 },
  'in': { dimension: 'precipitation', pre: 0, factor: 25.4 },
  'mm/day': { dimension: 'evapotranspiration', pre: 0, factor: 1 },
  'gc/m2/day': { dimension: 'carbon_flux', pre: 0, factor: 1 },
  'mw': { dimension: 'power', pre: 0, factor: 1 },
  'index': { dimension: 'dimensionless', pre: 0, factor: 1 },
};

// Expected physical dimension per variable name. A unit from a different
// dimension is refused rather than converted (e.g. pm25 in ppb).
const VARIABLE_DIMENSIONS = {
  pm25: 'mass_concentration', pm10: 'mass_concentration',
  no2: 'mixing_ratio', o3: 'mixing_ratio', so2: 'mixing_ratio', co: 'mixing_ratio', ch4: 'mixing_ratio',
  temperature: 'temperature', temperature_max: 'temperature', temperature_min: 'temperature',
  brightness: 'temperature',
  humidity: 'percent', rsm: 'percent',
  wind: 'wind_speed', wind_speed: 'wind_speed',
  pressure: 'pressure',
  precipitation: 'precipitation', precipitation_today: 'precipitation',
  aqi: 'dimensionless', aerosol_index: 'dimensionless', ndvi: 'dimensionless', confidence: 'dimensionless',
  aeti: 'evapotranspiration', npp: 'carbon_flux',
};

const DIMENSIONLESS_VARIABLES = new Set(['ndvi', 'aqi', 'aerosol_index', 'confidence']);

function normalizeUnit(raw) {
  if (raw === undefined || raw === null) return { unit: '', dimension: 'unknown', known: false };
  const cleaned = String(raw).trim().toLowerCase()
    .replace(/[µμ]/g, 'u').replace(/·/g, '').replace(/\s+/g, '')
    .replace(/³/g, '3').replace(/²/g, '2');
  if (cleaned === '') return { unit: '', dimension: 'unknown', known: false };
  const alias = UNIT_ALIASES[cleaned] || cleaned;
  const spec = UNIT_SPECS[alias];
  if (!spec) return { unit: alias, dimension: 'unknown', known: false };
  return { unit: alias, dimension: spec.dimension, known: true };
}

function convertUnit(value, fromUnit, toUnit) {
  if (!finite(value)) return null;
  const from = normalizeUnit(fromUnit);
  const to = normalizeUnit(toUnit);
  if (!from.known || !to.known || from.dimension !== to.dimension) return null;
  const fs = UNIT_SPECS[from.unit];
  const ts = UNIT_SPECS[to.unit];
  const base = (value - fs.pre) * fs.factor;
  const out = base / ts.factor + ts.pre;
  return Number.isFinite(out) ? out : null;
}

// Gate a series on units before any statistics.
// Returns { ok, unit, dimension, values:[{...point, value}], dropped, reason }.
// missingUnitPolicy 'refuse' (default) rejects a series with unknown units;
// 'drop' analyses the unit-bearing subset and reports how many were dropped.
function gateUnits(points, { variable, targetUnit, missingUnitPolicy = 'refuse' } = {}) {
  const declared = VARIABLE_DIMENSIONS[variable];
  if (!points.length) {
    return { ok: false, reason: 'no_data', detail: `no records for ${variable}`, dropped: 0, values: [] };
  }
  const normalized = points.map((p) => ({ point: p, ...normalizeUnit(p.unit) }));
  const unknown = normalized.filter((p) => !p.known);
  let usable = normalized;
  let missingDropped = 0;
  if (unknown.length) {
    if (declared === 'dimensionless' || DIMENSIONLESS_VARIABLES.has(variable)) {
      // Only dimensionless variables may carry an empty/absent unit.
      const target = targetUnit || 'index';
      const values = normalized.map((p) => ({ ...p.point, value: p.point.value, unit: target }));
      return { ok: true, unit: target, dimension: 'dimensionless', values, dropped: 0 };
    }
    if (missingUnitPolicy === 'drop' && unknown.length < normalized.length) {
      missingDropped = unknown.length;
      usable = normalized.filter((p) => p.known);
    } else {
      return {
        ok: false, reason: 'unit_missing',
        detail: `${unknown.length} of ${points.length} records have no usable unit for ${variable}`,
        dropped: unknown.length, values: [],
      };
    }
  }
  const dimensions = [...new Set(usable.map((p) => p.dimension))];
  if (dimensions.length > 1) {
    return {
      ok: false, reason: 'mixed_unit_dimensions',
      detail: `records mix unit dimensions: ${dimensions.join(', ')}`,
      dropped: points.length, values: [],
    };
  }
  const dimension = dimensions[0];
  if (declared && declared !== dimension) {
    return {
      ok: false, reason: 'unit_dimension_mismatch',
      detail: `${variable} expects ${declared}, records carry ${dimension}`,
      dropped: points.length, values: [],
    };
  }
  const target = targetUnit ? normalizeUnit(targetUnit) : null;
  if (target && (!target.known || target.dimension !== dimension)) {
    return {
      ok: false, reason: 'target_unit_incompatible',
      detail: `target unit ${targetUnit} is not a ${dimension} unit`,
      dropped: points.length, values: [],
    };
  }
  const outUnit = target ? target.unit : usable[0].unit;
  const values = [];
  let dropped = missingDropped;
  for (const p of usable) {
    const converted = target ? convertUnit(p.point.value, p.unit, target.unit) : p.point.value;
    if (!finite(converted)) { dropped++; continue; }
    values.push({ ...p.point, value: converted, unit: outUnit });
  }
  return { ok: true, unit: outUnit, dimension, values, dropped, missing_unit_dropped: missingDropped };
}

// ---------------------------------------------------------------------------
// Time handling (naive wall-clock timestamps)
// ---------------------------------------------------------------------------

function parseTs(text) {
  if (text instanceof Date) return Number.isFinite(text.getTime()) ? text : null;
  if (text === null || text === undefined) return null;
  const s = String(text).trim();
  if (!s) return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?$/);
  if (m) {
    const ms = m[7] ? Math.round(Number('0.' + m[7]) * 1000) : 0;
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0), ms));
  }
  const d = new Date(s); // explicit offset / Z suffix: honour it
  return Number.isFinite(d.getTime()) ? d : null;
}

// Format a parsed timestamp back to its wall-clock ISO label.
function toNaiveIso(d) {
  if (!(d instanceof Date) || !Number.isFinite(d.getTime())) return null;
  return d.toISOString();
}

function toSqlNaive(d) {
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function bucketKey(d, resolution) {
  const y = d.getUTCFullYear();
  const m = pad2(d.getUTCMonth() + 1);
  const day = pad2(d.getUTCDate());
  if (resolution === 'hour') return `${y}-${m}-${day}T${pad2(d.getUTCHours())}`;
  if (resolution === 'day') return `${y}-${m}-${day}`;
  if (resolution === 'month') return `${y}-${m}`;
  // week: Monday-start, keyed by the Monday date
  const dow = d.getUTCDay(); // 0 Sun
  const shift = dow === 0 ? -6 : 1 - dow;
  const monday = new Date(Date.UTC(y, d.getUTCMonth(), d.getUTCDate() + shift));
  return `${monday.getUTCFullYear()}-${pad2(monday.getUTCMonth() + 1)}-${pad2(monday.getUTCDate())}`;
}

function bucketStart(key, resolution) {
  if (resolution === 'month') {
    const [y, m] = key.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, 1));
  }
  if (resolution === 'hour') {
    const [date, hour] = key.split('T');
    const [y, m, d] = date.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d, Number(hour)));
  }
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function nextBucket(key, resolution) {
  const d = bucketStart(key, resolution);
  if (resolution === 'hour') d.setUTCHours(d.getUTCHours() + 1);
  else if (resolution === 'day') d.setUTCDate(d.getUTCDate() + 1);
  else if (resolution === 'week') d.setUTCDate(d.getUTCDate() + 7);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  return bucketKey(d, resolution);
}

function enumerateBuckets(firstKey, lastKey, resolution, cap = 100000) {
  const out = [];
  let k = firstKey;
  while (k && out.length < cap) {
    out.push(k);
    if (k === lastKey) break;
    k = nextBucket(k, resolution);
  }
  return out;
}

function inferResolution(points) {
  const ts = points.map((p) => p.t.getTime()).sort((a, b) => a - b);
  const gaps = [];
  for (let i = 1; i < ts.length; i++) {
    const g = ts[i] - ts[i - 1];
    if (g > 0) gaps.push(g);
  }
  if (!gaps.length) return 'day';
  const med = median(gaps) / 3600000; // hours
  if (med <= 2) return 'hour';
  if (med <= 36) return 'day';
  if (med <= 8 * 24) return 'week';
  return 'month';
}

function normalizeResolution(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const r = String(raw).toLowerCase();
  if (!RESOLUTIONS.includes(r)) {
    const e = new Error(`resolution must be one of ${RESOLUTIONS.join(', ')}`);
    e.status = 400;
    throw e;
  }
  return r;
}

// ---------------------------------------------------------------------------
// Aggregation, rolling statistics, coverage
// ---------------------------------------------------------------------------

function aggregateBuckets(points, resolution) {
  const groups = new Map();
  for (const p of points) {
    if (!(p.t instanceof Date) || !finite(p.value)) continue;
    const key = bucketKey(p.t, resolution);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  const buckets = [...groups.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([bucket, pts]) => {
      const values = pts.map((p) => p.value);
      return {
        bucket,
        start: toNaiveIso(bucketStart(bucket, resolution)),
        n: values.length,
        mean: round(mean(values)),
        median: round(median(values)),
        min: round(Math.min(...values)),
        max: round(Math.max(...values)),
        sum: round(values.reduce((a, b) => a + b, 0)),
        sd: round(sd(values)),
      };
    });
  return buckets;
}

function coverageStats(points, resolution) {
  const valid = points.filter((p) => p.t instanceof Date && finite(p.value));
  if (!valid.length) {
    return { n: 0, expected_buckets: 0, observed_buckets: 0, completeness: 0, missing_frac: 1, gaps: [] };
  }
  const keys = [...new Set(valid.map((p) => bucketKey(p.t, resolution)))].sort();
  const expected = enumerateBuckets(keys[0], keys[keys.length - 1], resolution);
  const present = new Set(keys);
  const gaps = [];
  let gapStart = null;
  let gapLen = 0;
  for (let i = 0; i < expected.length; i++) {
    if (!present.has(expected[i])) {
      if (gapStart === null) gapStart = i;
      gapLen++;
    } else if (gapStart !== null) {
      gaps.push({ start: expected[gapStart], end: expected[i - 1], buckets: gapLen });
      gapStart = null;
      gapLen = 0;
    }
  }
  if (gapStart !== null) {
    gaps.push({ start: expected[gapStart], end: expected[expected.length - 1], buckets: gapLen });
  }
  const completeness = expected.length ? keys.length / expected.length : 0;
  return {
    n: valid.length,
    first_bucket: keys[0],
    last_bucket: keys[keys.length - 1],
    expected_buckets: expected.length,
    observed_buckets: keys.length,
    completeness: round(completeness),
    missing_frac: round(1 - completeness),
    gaps: gaps.slice(0, 50),
    gap_count: gaps.length,
  };
}

function rollingWindow(values, window, statistic = 'mean') {
  const w = Math.max(2, Math.floor(window));
  const out = [];
  for (let i = 0; i < values.length; i++) {
    if (i < w - 1) { out.push(null); continue; }
    const slice = values.slice(i - w + 1, i + 1).filter(finite);
    if (slice.length < w) { out.push(null); continue; }
    out.push(statistic === 'median' ? median(slice) : mean(slice));
  }
  return out;
}

function distributionStats(points) {
  const values = points.map((p) => p.value).filter(finite);
  const n = values.length;
  if (n < MIN_DISTRIBUTION_N) {
    return {
      status: 'insufficient_data',
      reason: 'n_below_minimum',
      n,
      required_n: MIN_DISTRIBUTION_N,
      value: null,
    };
  }
  return {
    status: 'ok',
    n,
    value: round(mean(values)),
    mean: round(mean(values)),
    median: round(median(values)),
    sd: round(sd(values)),
    min: round(Math.min(...values)),
    max: round(Math.max(...values)),
    q05: round(quantile(values, 0.05)),
    q25: round(quantile(values, 0.25)),
    q75: round(quantile(values, 0.75)),
    q95: round(quantile(values, 0.95)),
    iqr: round(quantile(values, 0.75) - quantile(values, 0.25)),
    skewness: round(skewness(values)),
    zero_variance: sd(values) === 0,
  };
}

// ---------------------------------------------------------------------------
// Temporal alignment and correlation
// ---------------------------------------------------------------------------

function alignSeries(xPoints, yPoints, resolution) {
  const xb = new Map(aggregateBuckets(xPoints, resolution).map((b) => [b.bucket, b.mean]));
  const yb = new Map(aggregateBuckets(yPoints, resolution).map((b) => [b.bucket, b.mean]));
  const xKeys = [...xb.keys()].sort();
  const yKeys = [...yb.keys()].sort();
  if (!xKeys.length || !yKeys.length) {
    return { pairs: [], n: 0, expected_overlap: 0, completeness: 0, missing_frac: 1 };
  }
  const overlapStart = xKeys[0] > yKeys[0] ? xKeys[0] : yKeys[0];
  const overlapEnd = xKeys[xKeys.length - 1] < yKeys[yKeys.length - 1] ? xKeys[xKeys.length - 1] : yKeys[yKeys.length - 1];
  const expected = overlapStart <= overlapEnd ? enumerateBuckets(overlapStart, overlapEnd, resolution) : [];
  const pairs = [];
  for (const k of expected) {
    if (xb.has(k) && yb.has(k) && finite(xb.get(k)) && finite(yb.get(k))) {
      pairs.push({ bucket: k, x: xb.get(k), y: yb.get(k) });
    }
  }
  const completeness = expected.length ? pairs.length / expected.length : 0;
  return {
    pairs,
    n: pairs.length,
    expected_overlap: expected.length,
    completeness: round(completeness),
    missing_frac: round(1 - completeness),
  };
}

// Unit-gated correlation between two named series.
// Returns a plain comparison object; the caller wraps it in AnalyticsResult.
function correlateSeries({ x, y, resolution = 'day', minPairs = MIN_CORR_PAIRS } = {}) {
  const xGate = gateUnits(x.points || [], { variable: x.variable });
  const yGate = gateUnits(y.points || [], { variable: y.variable });
  const limitations = [];
  let scopeNote = null;
  if (x.scope_note && y.scope_note && x.scope_note !== y.scope_note) scopeNote = `${x.scope_note} vs ${y.scope_note}`;
  const xScopes = [...new Set((x.points || []).map((p) => p.geo_scope).filter(Boolean))];
  const yScopes = [...new Set((y.points || []).map((p) => p.geo_scope).filter(Boolean))];
  const localScopes = new Set(['point', 'station', 'field']);
  const xCross = xScopes.some((s) => !localScopes.has(s));
  const yCross = yScopes.some((s) => !localScopes.has(s));
  const crossScale = (xCross !== yCross) || (xScopes.length && yScopes.length && xScopes[0] !== yScopes[0]);
  if (crossScale) limitations.push(`Spatial support differs (${xScopes.join('/') || 'unknown'} vs ${yScopes.join('/') || 'unknown'}); values are not co-located measurements.`);

  const base = {
    x: { variable: x.variable, source: x.source || null, unit: xGate.unit || null, n: (x.points || []).length, gate: xGate.ok ? 'ok' : xGate.reason },
    y: { variable: y.variable, source: y.source || null, unit: yGate.unit || null, n: (y.points || []).length, gate: yGate.ok ? 'ok' : yGate.reason },
    resolution,
    cross_scale: crossScale,
  };

  if (!xGate.ok || !yGate.ok) {
    const reasons = [];
    if (!xGate.ok) reasons.push(`${x.variable}: ${xGate.reason} (${xGate.detail})`);
    if (!yGate.ok) reasons.push(`${y.variable}: ${yGate.reason} (${yGate.detail})`);
    return {
      ...base, status: 'incompatible', reason: reasons.join('; '),
      r: null, rho: null, p: null, ci95: null, n_pairs: 0, limitations,
    };
  }

  const aligned = alignSeries(xGate.values, yGate.values, resolution);
  if (aligned.n < minPairs) {
    return {
      ...base, status: 'insufficient_data',
      reason: `only ${aligned.n} paired ${resolution} buckets (minimum ${minPairs})`,
      r: null, rho: null, p: null, ci95: null, n_pairs: aligned.n,
      alignment: { expected_overlap: aligned.expected_overlap, completeness: aligned.completeness },
      limitations,
    };
  }
  if (aligned.completeness < MIN_CORR_COMPLETENESS) {
    return {
      ...base, status: 'insufficient_data',
      reason: `paired coverage ${aligned.completeness} of overlapping buckets (minimum ${MIN_CORR_COMPLETENESS})`,
      r: null, rho: null, p: null, ci95: null, n_pairs: aligned.n,
      alignment: { expected_overlap: aligned.expected_overlap, completeness: aligned.completeness },
      limitations,
    };
  }
  const xs = aligned.pairs.map((p) => p.x);
  const ys = aligned.pairs.map((p) => p.y);
  const { r, reason } = pearson(xs, ys);
  if (!finite(r)) {
    return {
      ...base, status: 'insufficient_data', reason: reason || 'no_variance',
      r: null, rho: null, p: null, ci95: null, n_pairs: aligned.n,
      alignment: { expected_overlap: aligned.expected_overlap, completeness: aligned.completeness },
      limitations,
    };
  }
  const { rho } = spearman(xs, ys);
  limitations.push(CAUSATION_NOTE);
  limitations.push(`Observational association at ${resolution} resolution; no confounder control, no lag analysis, no causal inference.`);
  if (crossScale) limitations.push('cross_scale_exploratory: supports differ in spatial extent; treat as exploratory only.');
  return {
    ...base,
    status: 'ok',
    r: round(r),
    rho: round(rho),
    p: correlationPValue(r, aligned.n),
    ci95: fisherCI(r, aligned.n),
    n_pairs: aligned.n,
    alignment: { expected_overlap: aligned.expected_overlap, completeness: aligned.completeness },
    method: 'pearson_r_daily_bucket_means',
    scope_note: scopeNote,
    limitations,
  };
}

// ---------------------------------------------------------------------------
// Seasonality
// ---------------------------------------------------------------------------

function seasonalProfile(points) {
  const valid = points.filter((p) => p.t instanceof Date && finite(p.value));
  if (!valid.length) return { status: 'insufficient_data', reason: 'no_data' };
  const ts = valid.map((p) => p.t.getTime());
  const first = new Date(Math.min(...ts));
  const last = new Date(Math.max(...ts));
  const spanMonths = (last.getUTCFullYear() - first.getUTCFullYear()) * 12 + (last.getUTCMonth() - first.getUTCMonth()) + 1;
  // Distinct calendar months with data (YYYY-MM), not month-of-year: 24 months
  // of history can only ever cover 12 month numbers.
  const monthsPresent = new Set(valid.map((p) => `${p.t.getUTCFullYear()}-${p.t.getUTCMonth() + 1}`)).size;
  const byMonth = new Map();
  for (const p of valid) {
    const k = p.t.getUTCMonth() + 1; // calendar month 1-12
    if (!byMonth.has(k)) byMonth.set(k, []);
    byMonth.get(k).push(p.value);
  }
  const observed = { span_months: spanMonths, months_present: monthsPresent, n: valid.length };
  const required = {
    span_months: MIN_SEASONAL_SPAN_MONTHS,
    months_present: MIN_SEASONAL_MONTHS_PRESENT,
    n: MIN_SEASONAL_N,
  };
  if (spanMonths < MIN_SEASONAL_SPAN_MONTHS || monthsPresent < MIN_SEASONAL_MONTHS_PRESENT || valid.length < MIN_SEASONAL_N) {
    return {
      status: 'insufficient_data',
      reason: 'history_too_short_for_seasonality',
      required,
      observed,
      detail: `Seasonality needs ~2 annual cycles (>=${MIN_SEASONAL_SPAN_MONTHS} months span, >=${MIN_SEASONAL_MONTHS_PRESENT} months present, >=${MIN_SEASONAL_N} observations); the series has ${spanMonths} months span, ${monthsPresent} months present, ${valid.length} observations.`,
    };
  }
  const monthly = [...byMonth.entries()].sort((a, b) => a[0] - b[0])
    .map(([month, values]) => ({ month, n: values.length, median: round(median(values)), mean: round(mean(values)) }));
  const monthMedian = new Map(monthly.map((m) => [m.month, m.median]));
  const residuals = valid.map((p) => p.value - monthMedian.get(p.t.getUTCMonth() + 1));
  const totalVar = sd(valid.map((p) => p.value)) ** 2;
  const residVar = sd(residuals) ** 2;
  const strength = totalVar > 0 ? Math.max(0, Math.min(1, 1 - residVar / totalVar)) : null;
  const medians = monthly.map((m) => m.median);
  const amp = Math.max(...medians) - Math.min(...medians);
  return {
    status: 'ok',
    method: 'monthly_median_climatology',
    monthly,
    amplitude: round(amp),
    phase: {
      max_month: monthly[medians.indexOf(Math.max(...medians))].month,
      min_month: monthly[medians.indexOf(Math.min(...medians))].month,
    },
    seasonal_strength: round(strength),
    residuals: valid.map((p, i) => ({ t: p.t, value: p.value, residual: round(residuals[i]), month: p.t.getUTCMonth() + 1 })),
    required,
    observed,
    limitations: [
      'Monthly medians from a finite record; strength is variance explained, not a significance test.',
      'Seasonal attribution requires >=2 full annual cycles; other drivers (trend, sensor drift) are not separated.',
    ],
  };
}

// ---------------------------------------------------------------------------
// Anomaly detection
// ---------------------------------------------------------------------------

function detectAnomalies(points, { threshold = ANOMALY_Z_THRESHOLD, useSeasonal = 'auto' } = {}) {
  const valid = points.filter((p) => p.t instanceof Date && finite(p.value));
  if (valid.length < MIN_DISTRIBUTION_N) {
    return { status: 'insufficient_data', reason: 'n_below_minimum', n: valid.length, required_n: MIN_DISTRIBUTION_N, anomalies: [], anomaly_count: 0 };
  }
  let baselineMethod = 'global_median_mad';
  let residuals = valid.map((p) => p.value);
  let seasonal = null;
  if (useSeasonal === true || useSeasonal === 'auto') {
    const sp = seasonalProfile(valid);
    if (sp.status === 'ok') {
      seasonal = sp;
      baselineMethod = 'seasonal_month_median_residual';
      const monthMedian = new Map(sp.monthly.map((m) => [m.month, m.median]));
      residuals = valid.map((p) => p.value - monthMedian.get(p.t.getUTCMonth() + 1));
    } else if (useSeasonal === true) {
      return { status: 'insufficient_data', reason: 'seasonality_requested_but_unsupported', detail: sp.detail || sp.reason, anomalies: [], anomaly_count: 0, n: valid.length };
    }
  }
  const center = median(residuals);
  const rawMad = mad(residuals);
  let scale = rawMad !== null ? 1.4826 * rawMad : null;
  let scaleMethod = 'mad_1.4826';
  if (!scale) {
    const q1 = quantile(residuals, 0.25);
    const q3 = quantile(residuals, 0.75);
    scale = (q3 - q1) / 1.349;
    scaleMethod = 'iqr_over_1.349';
  }
  if (!scale) {
    return {
      status: 'no_dispersion', reason: 'all residuals identical; no statistical outlier can be defined',
      n: valid.length, baseline: { center: round(center), scale: 0, method: scaleMethod },
      anomalies: [], anomaly_count: 0,
      limitations: ['A constant series has no statistical baseline for outliers; this is not evidence that no anomaly exists.'],
    };
  }
  const scored = valid.map((p, i) => {
    const z = (residuals[i] - center) / scale;
    return {
      t: p.t, value: p.value, residual: round(residuals[i]), z: round(z),
      direction: z > 0 ? 'above_baseline' : 'below_baseline',
      // Inspectable evidence reference for this record (never fabricated: null when absent).
      evidence_id: p.evidence_id !== undefined && p.evidence_id !== null ? p.evidence_id : (p.id !== undefined ? p.id : null),
      table: p.table || null,
      station_id: p.station_id || null,
      source_type: p.source_type || null,
    };
  });
  const flagged = scored.filter((s) => Math.abs(s.z) >= threshold)
    .sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
  const anomalies = flagged.slice(0, ANOMALY_MAX_RETURNED).map((s) => ({
    ...s,
    label: 'statistical_outlier',
    confirmation: 'requires independent environmental confirmation',
  }));
  return {
    status: 'ok',
    method: `modified_zscore_${baselineMethod}`,
    threshold,
    n: valid.length,
    baseline: { center: round(center), scale: round(scale), method: scaleMethod, unit: valid[0].unit || null },
    anomaly_count: flagged.length,
    returned: anomalies.length,
    anomalies,
    seasonal_used: seasonal ? { amplitude: seasonal.amplitude, strength: seasonal.seasonal_strength } : null,
    limitations: [
      'Outliers are statistical deviations from this series\' own baseline; they are not verified environmental events or instrument faults.',
      'No labelled anomalies exist, so no precision/recall claim is made.',
      'Isolation Forest is intentionally not used for short unlabeled series (see METHOD_NOTES.anomaly).',
    ],
  };
}

// ---------------------------------------------------------------------------
// Data access
// ---------------------------------------------------------------------------

const TS_EXPR = `to_char(COALESCE(observed_at, timestamp), 'YYYY-MM-DD"T"HH24:MI:SS')`;

async function fetchExternalRecords({ source, from, to, bbox, station, limit = MAX_SERIES_ROWS, includeSimulated = false } = {}) {
  const where = [];
  const params = [];
  if (source) { params.push(source); where.push(`source_type = $${params.length}`); }
  if (from) { params.push(toSqlNaive(from)); where.push(`COALESCE(observed_at, timestamp) >= $${params.length}::timestamp`); }
  if (to) { params.push(toSqlNaive(to)); where.push(`COALESCE(observed_at, timestamp) <= $${params.length}::timestamp`); }
  if (bbox) {
    params.push(bbox.minLat, bbox.maxLat, bbox.minLng, bbox.maxLng);
    where.push(`latitude BETWEEN $${params.length - 3} AND $${params.length - 2}`,
      `longitude BETWEEN $${params.length - 1} AND $${params.length}`);
  }
  if (station) {
    params.push(station);
    where.push(`(station_id = $${params.length} OR station_name = $${params.length})`);
  }
  if (!includeSimulated) where.push('is_simulated = FALSE');
  params.push(Math.min(Math.max(1, limit), MAX_SERIES_ROWS));
  const { rows } = await pool.query(
    `SELECT id, source_type, ${TS_EXPR} AS ts, parameters, latitude, longitude, geo_scope,
            station_id, provenance, is_simulated
     FROM external_readings
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY COALESCE(observed_at, timestamp), id
     LIMIT $${params.length}`,
    params
  );
  return rows.map((r) => ({
    id: r.id,
    source_type: r.source_type,
    t: parseTs(r.ts),
    parameters: evidence.cleanParameters(r.parameters),
    latitude: r.latitude === null ? null : Number(r.latitude),
    longitude: r.longitude === null ? null : Number(r.longitude),
    geo_scope: r.geo_scope || 'unknown',
    station_id: r.station_id || null,
    provenance: r.provenance || 'unknown',
    is_simulated: r.is_simulated === true,
    table: 'external_readings',
  })).filter((r) => r.t instanceof Date);
}

function seriesFromRecords(records, variable) {
  const points = [];
  let skipped = 0;
  for (const r of records) {
    const p = r.parameters[variable];
    if (!p || !finite(p.value)) { skipped++; continue; }
    points.push({
      t: r.t,
      value: p.value,
      unit: p.unit || '',
      source_type: r.source_type,
      geo_scope: r.geo_scope,
      latitude: r.latitude,
      longitude: r.longitude,
      station_id: r.station_id,
      provenance: r.provenance,
      table: r.table,
      evidence_id: r.id,
    });
  }
  points.sort((a, b) => a.t - b.t || a.evidence_id - b.evidence_id);
  return { points, skipped };
}

async function fetchExternalSeries({ source, variable, from, to, bbox, station, includeSimulated = false, limit } = {}) {
  const records = await fetchExternalRecords({ source, from, to, bbox, station, includeSimulated, limit });
  return seriesFromRecords(records, variable);
}

async function fetchFieldIndexSeries({ fieldId, indexType = 'NDVI', from, to, minValidPct = NDVI_MIN_VALID_PCT } = {}) {
  const where = ['index_type = $1'];
  const params = [indexType];
  if (fieldId) { params.push(fieldId); where.push(`field_id = $${params.length}`); }
  if (from) { params.push(toSqlNaive(from)); where.push(`observed_at >= $${params.length}::timestamp`); }
  if (to) { params.push(toSqlNaive(to)); where.push(`observed_at <= $${params.length}::timestamp`); }
  const { rows } = await pool.query(
    `SELECT id, field_id, index_type, mean_value::float8 AS mean_value,
            valid_pixel_pct::float8 AS valid_pixel_pct, cloud_pixel_pct::float8 AS cloud_pixel_pct,
            quality_status, spatial_resolution_m::float8 AS spatial_resolution_m,
            to_char(observed_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS ts
     FROM agri_field_index_observations
     WHERE ${where.join(' AND ')}
     ORDER BY observed_at, id`,
    params
  );
  const points = [];
  let excluded = 0;
  for (const r of rows) {
    if (!finite(r.mean_value) || (finite(r.valid_pixel_pct) && r.valid_pixel_pct < minValidPct)) { excluded++; continue; }
    points.push({
      t: parseTs(r.ts),
      value: r.mean_value,
      unit: 'index',
      source_type: 'agri_field_index',
      geo_scope: 'field',
      field_id: r.field_id,
      quality_status: r.quality_status || null,
      valid_pixel_pct: r.valid_pixel_pct,
      spatial_resolution_m: r.spatial_resolution_m,
      index_type: r.index_type,
      table: 'agri_field_index_observations',
      evidence_id: r.id,
    });
  }
  return { points: points.filter((p) => p.t), excluded, total: rows.length, min_valid_pct: minValidPct };
}

async function fetchWaporSeries({ fieldId, variable, from, to, minValidPct = 0 } = {}) {
  const where = ['product_variable = $1', 'mean_value IS NOT NULL'];
  const params = [variable];
  if (fieldId) { params.push(fieldId); where.push(`field_id = $${params.length}`); }
  if (from) { params.push(toSqlNaive(from)); where.push(`period_start >= $${params.length}::timestamp`); }
  if (to) { params.push(toSqlNaive(to)); where.push(`period_start <= $${params.length}::timestamp`); }
  const { rows } = await pool.query(
    `SELECT id, field_id, product_variable, measure_unit, mean_value::float8 AS mean_value,
            valid_pixel_pct::float8 AS valid_pixel_pct, resolution_m::float8 AS resolution_m,
            to_char(period_start, 'YYYY-MM-DD"T"HH24:MI:SS') AS ps,
            to_char(period_end, 'YYYY-MM-DD"T"HH24:MI:SS') AS pe
     FROM agri_wapor_observations
     WHERE ${where.join(' AND ')}
     ORDER BY period_start, id`,
    params
  );
  const points = [];
  let excluded = 0;
  for (const r of rows) {
    if (!finite(r.mean_value) || (finite(r.valid_pixel_pct) && r.valid_pixel_pct < minValidPct)) { excluded++; continue; }
    points.push({
      t: parseTs(r.ps),
      value: r.mean_value,
      unit: r.measure_unit || '',
      source_type: 'wapor',
      geo_scope: 'field',
      field_id: r.field_id,
      period_end: parseTs(r.pe),
      valid_pixel_pct: r.valid_pixel_pct,
      resolution_m: r.resolution_m,
      table: 'agri_wapor_observations',
      evidence_id: r.id,
    });
  }
  return { points: points.filter((p) => p.t), excluded, total: rows.length };
}

async function fetchDeviceSeries({ deviceId, variable, provenance = 'measured', from, to } = {}) {
  const where = [];
  const params = [];
  if (deviceId) { params.push(deviceId); where.push(`device_id = $${params.length}`); }
  if (provenance) { params.push(provenance); where.push(`provenance = $${params.length}`); }
  if (from) { params.push(toSqlNaive(from)); where.push(`COALESCE(observed_at, recorded_at) >= $${params.length}::timestamp`); }
  if (to) { params.push(toSqlNaive(to)); where.push(`COALESCE(observed_at, recorded_at) <= $${params.length}::timestamp`); }
  const { rows } = await pool.query(
    `SELECT id, device_id, sensors, provenance,
            to_char(COALESCE(observed_at, recorded_at), 'YYYY-MM-DD"T"HH24:MI:SS') AS ts,
            latitude, longitude
     FROM device_readings
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY COALESCE(observed_at, recorded_at), id
     LIMIT ${MAX_SERIES_ROWS}`,
    params
  );
  const points = [];
  for (const r of rows) {
    const sensors = r.sensors && typeof r.sensors === 'object' ? r.sensors : {};
    const raw = sensors[variable];
    if (raw === undefined || raw === null) continue;
    const value = typeof raw === 'object' ? raw.value : raw;
    const unit = typeof raw === 'object' ? (raw.unit || '') : '';
    if (!finite(value)) continue;
    points.push({
      t: parseTs(r.ts),
      value,
      unit,
      source_type: 'device',
      geo_scope: 'point',
      device_id: r.device_id,
      provenance: r.provenance,
      latitude: r.latitude === null ? null : Number(r.latitude),
      longitude: r.longitude === null ? null : Number(r.longitude),
      table: 'device_readings',
      evidence_id: r.id,
    });
  }
  return { points: points.filter((p) => p.t) };
}

// ---------------------------------------------------------------------------
// Result builders
// ---------------------------------------------------------------------------

function scopeOf(points, extra = {}) {
  const withLoc = (points || []).filter((p) => finite(p.latitude) && finite(p.longitude));
  return {
    field_id: extra.field_id || (points || []).map((p) => p.field_id).find(Boolean) || null,
    bbox: extra.bbox || null,
    lat: extra.lat !== undefined ? extra.lat : (withLoc.length ? round(mean(withLoc.map((p) => p.latitude)), 4) : null),
    lon: extra.lon !== undefined ? extra.lon : (withLoc.length ? round(mean(withLoc.map((p) => p.longitude)), 4) : null),
  };
}

function periodOf(points, extra = {}) {
  const ts = (points || []).map((p) => p.t.getTime()).filter(Number.isFinite);
  return {
    start: extra.start || (ts.length ? toNaiveIso(new Date(Math.min(...ts))) : null),
    end: extra.end || (ts.length ? toNaiveIso(new Date(Math.max(...ts))) : null),
  };
}

function inputsOf(entries) {
  return entries.filter(Boolean).map((e) => {
    const points = e.points || [];
    const ids = points.map((p) => p.evidence_id).filter((v) => v !== null && v !== undefined);
    const numericIds = ids.filter((v) => typeof v === 'number' && Number.isFinite(v));
    const sources = [...new Set(points.map((p) => p.source_type).filter(Boolean))];
    return {
      source_type: sources.length ? sources.join('+') : (e.source_type || 'unknown'),
      variable: e.variable,
      n: points.length,
      table: points[0] ? points[0].table : (e.table || null),
      first_at: points.length ? toNaiveIso(points[0].t) : null,
      last_at: points.length ? toNaiveIso(points[points.length - 1].t) : null,
      id_range: numericIds.length === ids.length && ids.length ? [Math.min(...numericIds), Math.max(...numericIds)] : null,
    };
  });
}

// Inspectable references: table + id range + a bounded sample (the full set is
// addressable through the range). Never fabricated: empty when no ids exist.
function evidenceOf(points, variable, cap = 5) {
  const withIds = (points || []).filter((p) => p.evidence_id !== null && p.evidence_id !== undefined);
  if (!withIds.length) return null;
  const ids = withIds.map((p) => p.evidence_id);
  const numericIds = ids.filter((v) => typeof v === 'number' && Number.isFinite(v));
  return {
    table: withIds[0].table,
    count: withIds.length,
    id_min: numericIds.length === ids.length ? Math.min(...numericIds) : null,
    id_max: numericIds.length === ids.length ? Math.max(...numericIds) : null,
    sample: withIds.slice(0, cap).map((p) => ({
      id: p.evidence_id,
      timestamp: toNaiveIso(p.t),
      source_type: p.source_type,
      variable,
    })),
    sample_note: `sample capped at ${cap}; full set addressable by id range when ids are numeric`,
  };
}

function analyticsResult({
  indicator, domain, scope, period, value, unit, method, inputs, quality,
  limitations, provenance, status = 'ok', reason, evidence,
}) {
  const q = quality || {};
  const out = {
    indicator,
    domain,
    scope: {
      field_id: scope?.field_id ?? null,
      bbox: scope?.bbox ?? null,
      lat: scope?.lat ?? null,
      lon: scope?.lon ?? null,
    },
    period: { start: period?.start ?? null, end: period?.end ?? null },
    value: value === undefined ? null : value,
    unit: unit || '',
    method: method || 'unspecified',
    inputs: inputs || [],
    quality: {
      n: q.n ?? 0,
      completeness: q.completeness ?? 0,
      missing_frac: q.missing_frac ?? 0,
    },
    limitations: limitations || [],
    computed_at: new Date().toISOString(),
    provenance: provenance || 'derived',
    status,
    analytics_version: ANALYTICS_VERSION,
  };
  if (reason) out.reason = reason;
  if (evidence) out.evidence = evidence;
  return out;
}

function insufficient({ indicator, domain, scope, period, unit, method, inputs, quality, limitations, provenance = 'derived', reason, evidence }) {
  return analyticsResult({
    indicator, domain, scope, period, value: null, unit, method, inputs, quality,
    limitations: [...(limitations || []), `Not computed: ${reason}`],
    provenance, status: 'insufficient_data', reason, evidence,
  });
}

function incompatible({ indicator, domain, scope, period, unit, method, inputs, quality, limitations, provenance = 'derived', reason, evidence }) {
  return analyticsResult({
    indicator, domain, scope, period, value: null, unit, method, inputs, quality,
    limitations: [...(limitations || []), `Inputs incompatible: ${reason}`],
    provenance, status: 'incompatible', reason, evidence,
  });
}

// ---------------------------------------------------------------------------
// Public analytics operations
// ---------------------------------------------------------------------------

function gateToResult({ indicator, domain, variable, gate, points, scope, unitHint, method, extraLimitations = [] }) {
  if (!gate.ok) {
    const result = incompatible({
      indicator, domain, scope, period: periodOf(points), unit: unitHint || '',
      method, inputs: inputsOf([{ variable, points }]),
      quality: { n: points.length, completeness: 0, missing_frac: 1 },
      limitations: extraLimitations,
      reason: `${gate.reason}: ${gate.detail}`,
      evidence: evidenceOf(points, variable),
    });
    return result;
  }
  return null;
}

async function timeseries({ source, variable, from, to, resolution, statistic = 'mean', bbox, station } = {}) {
  const { points, skipped } = await fetchExternalSeries({ source, variable, from, to, bbox, station });
  const scope = scopeOf(points, { bbox });
  const gate = gateUnits(points, { variable, missingUnitPolicy: 'drop' });
  const blocked = gateToResult({
    indicator: 'timeseries_aggregate', domain: domainOfSource(source), variable, gate, points, scope,
    unitHint: '', method: 'bucket_aggregate',
    extraLimitations: [`${skipped} records have no numeric ${variable} value.`, METHOD_NOTES.timestamps],
  });
  if (blocked) return blocked;
  const res = resolution || inferResolution(gate.values);
  const buckets = aggregateBuckets(gate.values, res);
  const cov = coverageStats(gate.values, res);
  const bucketValues = buckets.map((b) => (statistic === 'median' ? b.median : b.mean)).filter(finite);
  const aggregate = statistic === 'median' ? median(bucketValues) : mean(bucketValues);
  return {
    ...analyticsResult({
      indicator: 'timeseries_aggregate',
      domain: domainOfSource(source),
      scope,
      period: periodOf(gate.values),
      value: round(aggregate),
      unit: gate.unit,
      method: `bucket_${statistic}_${res}`,
      inputs: inputsOf([{ variable, points: gate.values }]),
      quality: { n: gate.values.length, completeness: cov.completeness, missing_frac: cov.missing_frac },
      limitations: [
        `Buckets at ${res} resolution; value is the mean of bucket means, full buckets are in "buckets".`,
        `${skipped} records without a numeric ${variable} value were skipped; ${gate.dropped} were dropped by unit gating.`,
        METHOD_NOTES.aggregation,
        METHOD_NOTES.timestamps,
      ],
      provenance: 'external_observation',
      evidence: evidenceOf(gate.values, variable),
    }),
    buckets,
    coverage: cov,
    resolution: res,
  };
}

function domainOfSource(source) {
  if (['sensor_community', 'waqi', 'openaq', 'cams', 'sentinel_5p'].includes(source)) return 'air';
  if (['power', 'open_meteo'].includes(source)) return 'weather';
  if (['nasa_firms'].includes(source)) return 'land';
  return 'cross';
}

async function trend({ source, variable, from, to, resolution, bbox, station } = {}) {
  const { points } = await fetchExternalSeries({ source, variable, from, to, bbox, station });
  const scope = scopeOf(points, { bbox });
  const gate = gateUnits(points, { variable, missingUnitPolicy: 'drop' });
  const blocked = gateToResult({
    indicator: 'trend', domain: domainOfSource(source), variable, gate, points, scope,
    method: 'ols_and_theil_sen', extraLimitations: [METHOD_NOTES.trend],
  });
  if (blocked) return blocked;
  const res = resolution || inferResolution(gate.values);
  const buckets = aggregateBuckets(gate.values, res).filter((b) => finite(b.mean))
    .map((b) => ({ t: bucketStart(b.bucket, res), value: b.mean }));
  const n = buckets.length;
  const span = n > 1 ? (buckets[n - 1].t - buckets[0].t) / 86400000 : 0;
  if (n < MIN_TREND_N || span < MIN_TREND_SPAN_DAYS) {
    return insufficient({
      indicator: 'trend', domain: domainOfSource(source), scope, period: periodOf(gate.values),
      unit: gate.unit, method: 'ols_and_theil_sen',
      inputs: inputsOf([{ variable, points: gate.values }]),
      quality: { n, completeness: coverageStats(gate.values, res).completeness, missing_frac: coverageStats(gate.values, res).missing_frac },
      limitations: [METHOD_NOTES.trend],
      reason: `trend needs >=${MIN_TREND_N} ${res} buckets spanning >=${MIN_TREND_SPAN_DAYS} days; have ${n} buckets over ${round(span)} days`,
      evidence: evidenceOf(gate.values, variable),
    });
  }
  const ols = linearTrend(buckets);
  const ts = theilSen(buckets);
  const cov = coverageStats(gate.values, res);
  return {
    ...analyticsResult({
      indicator: 'trend', domain: domainOfSource(source), scope, period: periodOf(gate.values),
      value: ols.slope, unit: `${gate.unit}/day`,
      method: `ols_slope_per_day_${res}_buckets`,
      inputs: inputsOf([{ variable, points: gate.values }]),
      quality: { n, completeness: cov.completeness, missing_frac: cov.missing_frac },
      limitations: [
        METHOD_NOTES.trend,
        `Trend on ${n} ${res} bucket means, not on raw records; bucket aggregation reduces high-frequency variance.`,
        METHOD_NOTES.timestamps,
      ],
      provenance: 'derived', evidence: evidenceOf(gate.values, variable),
    }),
    slope_per_day: ols.slope,
    ols,
    theil_sen: ts,
    buckets: buckets.length,
    resolution: res,
  };
}

async function seasonal({ source, variable, from, to, station, bbox } = {}) {
  const { points } = await fetchExternalSeries({ source, variable, from, to, station, bbox });
  const scope = scopeOf(points, {});
  const gate = gateUnits(points, { variable, missingUnitPolicy: 'drop' });
  const blocked = gateToResult({ indicator: 'seasonal_profile', domain: domainOfSource(source), variable, gate, points, scope, method: 'monthly_median_climatology' });
  if (blocked) return blocked;
  const profile = seasonalProfile(gate.values);
  const base = {
    indicator: 'seasonal_profile', domain: domainOfSource(source), scope, period: periodOf(gate.values),
    unit: gate.unit, method: 'monthly_median_climatology',
    inputs: inputsOf([{ variable, points: gate.values }]),
    quality: { n: gate.values.length, completeness: coverageStats(gate.values, 'month').completeness, missing_frac: coverageStats(gate.values, 'month').missing_frac },
    limitations: [METHOD_NOTES.seasonality, METHOD_NOTES.timestamps],
    provenance: 'derived', evidence: evidenceOf(gate.values, variable),
  };
  if (profile.status !== 'ok') {
    return insufficient({ ...base, reason: profile.detail || profile.reason });
  }
  return {
    ...analyticsResult({ ...base, value: profile.amplitude, unit: gate.unit }),
    seasonal: {
      amplitude: profile.amplitude,
      phase: profile.phase,
      seasonal_strength: profile.seasonal_strength,
      monthly: profile.monthly,
    },
  };
}

async function distribution({ source, variable, from, to, station, bbox } = {}) {
  const { points } = await fetchExternalSeries({ source, variable, from, to, station, bbox });
  const scope = scopeOf(points, {});
  const gate = gateUnits(points, { variable, missingUnitPolicy: 'drop' });
  const blocked = gateToResult({ indicator: 'distribution', domain: domainOfSource(source), variable, gate, points, scope, method: 'robust_summary' });
  if (blocked) return blocked;
  const stats = distributionStats(gate.values);
  const cov = coverageStats(gate.values, inferResolution(gate.values));
  const base = {
    indicator: 'distribution', domain: domainOfSource(source), scope, period: periodOf(gate.values),
    unit: gate.unit, method: 'mean_sd_quantiles_type7',
    inputs: inputsOf([{ variable, points: gate.values }]),
    quality: { n: gate.values.length, completeness: cov.completeness, missing_frac: cov.missing_frac },
    limitations: [METHOD_NOTES.aggregation, METHOD_NOTES.timestamps],
    provenance: 'derived', evidence: evidenceOf(gate.values, variable),
  };
  if (stats.status !== 'ok') return insufficient({ ...base, reason: `n=${stats.n} below minimum ${stats.required_n} for spread/quantiles` });
  return {
    ...analyticsResult({ ...base, value: stats.mean, unit: gate.unit }),
    distribution: stats,
  };
}

async function coverage({ source, variable, from, to, resolution, station, bbox } = {}) {
  const { points } = await fetchExternalSeries({ source, variable, from, to, station, bbox });
  const scope = scopeOf(points, {});
  const gate = gateUnits(points, { variable, missingUnitPolicy: 'drop' });
  const blocked = gateToResult({ indicator: 'coverage', domain: domainOfSource(source), variable, gate, points, scope, unitHint: 'buckets', method: 'bucket_coverage' });
  if (blocked) return blocked;
  const res = resolution || inferResolution(gate.values);
  const cov = coverageStats(gate.values, res);
  return {
    ...analyticsResult({
      indicator: 'coverage', domain: domainOfSource(source), scope, period: periodOf(gate.values),
      value: cov.completeness, unit: 'fraction', method: `bucket_coverage_${res}`,
      inputs: inputsOf([{ variable, points: gate.values }]),
      quality: { n: gate.values.length, completeness: cov.completeness, missing_frac: cov.missing_frac },
      limitations: [
        'Completeness is the fraction of calendar buckets with at least one valid record between the first and last record; it says nothing about within-bucket sampling.',
        'Expected cadence depends on the chosen resolution; a source sampled daily is 4.2% complete at hourly resolution by construction.',
        METHOD_NOTES.timestamps,
      ],
      provenance: 'derived', evidence: evidenceOf(gate.values, variable),
    }),
    coverage: cov,
    resolution: res,
  };
}

async function historicalComparison({ source, variable, from, to, periodA, periodB, windowDays, reference = 'previous_period', station, bbox } = {}) {
  const { points } = await fetchExternalSeries({ source, variable, from, to, station, bbox });
  const scope = scopeOf(points, {});
  const gate = gateUnits(points, { variable, missingUnitPolicy: 'drop' });
  const blocked = gateToResult({ indicator: 'historical_comparison', domain: domainOfSource(source), variable, gate, points, scope, method: 'welch_t_hedges_g' });
  if (blocked) return blocked;
  const values = gate.values;
  if (!values.length) return insufficient({ indicator: 'historical_comparison', domain: domainOfSource(source), scope, period: periodOf(points), unit: gate.unit, method: 'welch_t_hedges_g', inputs: inputsOf([{ variable, points }]), reason: 'no data' });
  let a;
  let b;
  if (periodA && periodB) {
    a = values.filter((p) => p.t >= periodA.start && p.t <= periodA.end);
    b = values.filter((p) => p.t >= periodB.start && p.t <= periodB.end);
  } else {
    const w = (windowDays || 7) * 86400000;
    const end = to || values[values.length - 1].t;
    a = values.filter((p) => p.t > new Date(end.getTime() - w) && p.t <= end);
    if (reference === 'same_period_last_year') {
      const shift = 365 * 86400000;
      b = values.filter((p) => p.t > new Date(end.getTime() - w - shift) && p.t <= new Date(end.getTime() - shift));
    } else {
      b = values.filter((p) => p.t > new Date(end.getTime() - 2 * w) && p.t <= new Date(end.getTime() - w));
    }
  }
  const av = a.map((p) => p.value);
  const bv = b.map((p) => p.value);
  const periodAInfo = { start: a.length ? toNaiveIso(a[0].t) : null, end: a.length ? toNaiveIso(a[a.length - 1].t) : null, n: av.length, mean: round(mean(av)), median: round(median(av)) };
  const periodBInfo = { start: b.length ? toNaiveIso(b[0].t) : null, end: b.length ? toNaiveIso(b[b.length - 1].t) : null, n: bv.length, mean: round(mean(bv)), median: round(median(bv)) };
  const base = {
    indicator: 'historical_comparison', domain: domainOfSource(source), scope,
    period: { start: periodBInfo.start || (values.length ? toNaiveIso(values[0].t) : null), end: periodAInfo.end || (values.length ? toNaiveIso(values[values.length - 1].t) : null) },
    unit: gate.unit, method: 'welch_t_hedges_g',
    inputs: inputsOf([{ variable, points: values }]),
    quality: { n: av.length + bv.length, completeness: coverageStats(values, inferResolution(values)).completeness, missing_frac: coverageStats(values, inferResolution(values)).missing_frac },
    limitations: [
      'Two-window comparison on observational data; differences may reflect weather, seasonality, instrumentation or sampling, not a treatment effect.',
      'Welch t-test assumes approximately independent observations; autocorrelated series inflate apparent significance.',
      METHOD_NOTES.timestamps,
    ],
    provenance: 'derived', evidence: evidenceOf(values, variable),
  };
  if (av.length < MIN_PERIOD_N || bv.length < MIN_PERIOD_N) {
    return insufficient({ ...base, reason: `each period needs >=${MIN_PERIOD_N} observations (current ${av.length}, reference ${bv.length})`, periodA: periodAInfo, periodB: periodBInfo });
  }
  const welch = welchTTest(av, bv);
  const diff = mean(av) - mean(bv);
  const pct = mean(bv) !== 0 ? round((diff / Math.abs(mean(bv))) * 100) : null;
  return {
    ...analyticsResult({ ...base, value: round(diff), unit: gate.unit }),
    period_a: periodAInfo,
    period_b: periodBInfo,
    difference: round(diff),
    percent_change: pct,
    welch,
    hedges_g: hedgesG(av, bv),
  };
}

// ---------------------------------------------------------------------------
// Anomaly analysis (general variable, not only the pm25 indicator)
// ---------------------------------------------------------------------------

async function anomalyAnalysis({ source, variable, from, to, threshold, station, bbox, resolution } = {}) {
  const { points } = await fetchExternalSeries({ source, variable, from, to, station, bbox });
  const scope = scopeOf(points, {});
  const gate = gateUnits(points, { variable, missingUnitPolicy: 'drop' });
  const blocked = gateToResult({
    indicator: 'anomaly_detection', domain: domainOfSource(source), variable, gate, points, scope,
    method: 'modified_zscore_median_mad',
    extraLimitations: [`${gate.dropped || 0} records dropped (missing unit or non-numeric).`],
  });
  if (blocked) return blocked;
  const det = detectAnomalies(gate.values, { threshold: threshold || ANOMALY_Z_THRESHOLD });
  const cov = coverageStats(gate.values, inferResolution(gate.values));
  return {
    ...analyticsResult({
      indicator: 'anomaly_detection',
      domain: domainOfSource(source),
      scope,
      period: periodOf(gate.values),
      value: det.anomaly_count,
      unit: 'count',
      method: det.method || 'modified_zscore_median_mad',
      inputs: inputsOf([{ variable, points: gate.values }]),
      quality: { n: det.n || gate.values.length, completeness: cov.completeness, missing_frac: cov.missing_frac },
      limitations: det.limitations || [],
      provenance: 'derived',
      status: det.status === 'ok' ? 'ok' : det.status,
      reason: det.status === 'ok' ? undefined : det.reason,
      evidence: evidenceOf(gate.values, variable),
    }),
    detection: det,
    bucket_runs: detectAnomalyRuns(aggregateBuckets(gate.values, resolution || 'day'), resolution || 'day', threshold || ANOMALY_Z_THRESHOLD),
  };
}

// ---------------------------------------------------------------------------
// Stratified change detection and insight pack (W3 cycle 8)
// ---------------------------------------------------------------------------

function stratumKeyOf(p) {
  const located = finite(p.latitude) && finite(p.longitude);
  return `${p.geo_scope || 'unknown'}|${p.station_id || 'no_station'}|${located ? `${round(p.latitude, 3)},${round(p.longitude, 3)}` : 'no_location'}`;
}

function stratifyPoints(points) {
  const groups = new Map();
  for (const p of points || []) {
    const key = stratumKeyOf(p);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  return [...groups.entries()]
    .map(([key, pts]) => {
      const [scope, station, location] = key.split('|');
      return {
        key,
        group: { geo_scope: scope, station_id: station === 'no_station' ? null : station, location: location === 'no_location' ? null : location },
        points: pts,
      };
    })
    .sort((a, b) => b.points.length - a.points.length);
}

async function changeDetectionAnalysis({ source, variable, from, to, resolution = 'day', station, bbox } = {}) {
  const res = normalizeResolution(resolution, 'day');
  const { points, skipped } = await fetchExternalSeries({ source, variable, from, to, station, bbox });
  const scope = scopeOf(points, { bbox });
  const gate = gateUnits(points, { variable, missingUnitPolicy: 'drop' });
  const strata = [];
  const findings = [];
  if (!gate.ok) {
    return {
      ...incompatible({
        indicator: 'environmental_change_detection', domain: domainOfSource(source), scope, period: periodOf(points),
        unit: '', method: 'pettitt_nonparametric_change_point_stratified',
        inputs: inputsOf([{ variable, points }]), quality: { n: points.length, completeness: 0, missing_frac: 1 },
        limitations: [METHOD_NOTES.change_detection], reason: `${gate.reason}: ${gate.detail}`,
        evidence: evidenceOf(points, variable),
      }),
      kind: 'change_detection', source, variable, resolution: res, strata, findings, skipped_records: skipped,
    };
  }
  const cov = coverageStats(gate.values, res);
  for (const stratum of stratifyPoints(gate.values)) {
    const bucketsRaw = aggregateBuckets(stratum.points, res);
    const bucketPoints = bucketsRaw.filter((b) => finite(b.mean))
      .map((b) => ({ t: bucketStart(b.bucket, res), value: b.mean, bucket: b.bucket, n: b.n }));
    const pettitt = pettittChangePoint(bucketPoints);
    const runs = detectAnomalyRuns(bucketsRaw, res);
    const entry = {
      group: stratum.group,
      n_records: stratum.points.length,
      n_buckets: bucketPoints.length,
      first_at: stratum.points.length ? toNaiveIso(stratum.points[0].t) : null,
      last_at: stratum.points.length ? toNaiveIso(stratum.points[stratum.points.length - 1].t) : null,
      pettitt,
      anomaly_runs: runs,
      evidence: evidenceOf(stratum.points, variable),
    };
    strata.push(entry);
    const label = `${stratum.group.geo_scope}${stratum.group.station_id ? ` station ${stratum.group.station_id}` : ''} at ${stratum.group.location || 'no location'}`;
    if (pettitt.status === 'ok') {
      findings.push({
        type: 'change_point',
        title: `Shift test: ${label}`,
        statement: pettitt.detected
          ? `Best split at ${pettitt.split_at} (${pettitt.n_before} buckets before, ${pettitt.n_after} after): median ${pettitt.median_before} -> ${pettitt.median_after} ${gate.unit} (difference ${pettitt.median_difference}); Pettitt p=${pettitt.p}, so a distributional shift at this split is statistically detectable in this stratum.`
          : `Best split at ${pettitt.split_at} (${pettitt.n_before} buckets before, ${pettitt.n_after} after): median ${pettitt.median_before} -> ${pettitt.median_after} ${gate.unit} (difference ${pettitt.median_difference}); Pettitt p=${pettitt.p}, so no shift is statistically detected (the best split is descriptive only).`,
        method: pettitt.method,
        n: pettitt.n,
        unit: gate.unit,
        status: 'ok',
        detected: pettitt.detected,
        evidence: entry.evidence,
        limitations: [METHOD_NOTES.change_detection],
      });
    } else {
      findings.push({
        type: 'change_point',
        title: `Shift test: ${label}`,
        statement: `No change point computed for this stratum: ${pettitt.reason} (n=${pettitt.n} buckets, minimum ${pettitt.required_n || MIN_CHANGE_BUCKETS} with >=${pettitt.required_segment || MIN_CHANGE_SEGMENT} per side).`,
        method: 'pettitt_nonparametric_change_point',
        n: pettitt.n,
        unit: gate.unit,
        status: pettitt.status,
        detected: false,
        evidence: entry.evidence,
        limitations: [METHOD_NOTES.change_detection],
      });
    }
    if (runs.status === 'ok' && runs.run_count > 0) {
      const longest = runs.runs.reduce((best, r) => (r.buckets > best.buckets ? r : best), runs.runs[0]);
      findings.push({
        type: 'anomaly_run',
        title: `Anomaly run: ${label}`,
        statement: `${runs.run_count} run(s) of consecutive flagged ${res} buckets; longest run is ${longest.buckets} bucket(s) from ${longest.start_at} to ${longest.end_at} (${longest.direction}, values ${longest.values.join(', ')} ${gate.unit}). Statistical pattern only.`,
        method: runs.method,
        n: runs.n_buckets,
        unit: gate.unit,
        status: 'ok',
        evidence: entry.evidence,
        limitations: runs.limitations || [],
      });
    }
  }
  const computed = strata.filter((s) => s.pettitt.status === 'ok').sort((a, b) => a.pettitt.p - b.pettitt.p);
  const best = computed[0] || null;
  return {
    ...analyticsResult({
      indicator: 'environmental_change_detection',
      domain: domainOfSource(source),
      scope,
      period: periodOf(gate.values),
      value: best ? best.pettitt.median_difference : null,
      unit: gate.unit,
      method: `pettitt_nonparametric_change_point_stratified_${res}`,
      inputs: inputsOf([{ variable, points: gate.values }]),
      quality: { n: gate.values.length, completeness: cov.completeness, missing_frac: cov.missing_frac },
      limitations: [
        METHOD_NOTES.change_detection,
        METHOD_NOTES.anomaly_runs,
        `${skipped} records without a numeric ${variable} value were skipped; ${gate.dropped || 0} dropped by unit gating.`,
        METHOD_NOTES.timestamps,
      ],
      provenance: 'derived',
      status: best ? 'ok' : 'insufficient_data',
      reason: best ? undefined : `no stratum reaches >=${MIN_CHANGE_BUCKETS} ${res} buckets with >=${MIN_CHANGE_SEGMENT} per side (strata buckets: ${strata.map((s) => s.n_buckets).join(', ') || 'none'})`,
      evidence: evidenceOf(gate.values, variable),
    }),
    kind: 'change_detection',
    source,
    variable,
    resolution: res,
    skipped_records: skipped,
    strata,
    findings,
  };
}

async function insightAnalysis({ source, variable, from, to, resolution, windowDays = 14, reference = 'previous_period', station, bbox } = {}) {
  // Lazy require: missing-data.js requires this module (circular-safe here).
  const missingData = require('./missing-data');
  const res = resolution || 'day';
  const { points, skipped } = await fetchExternalSeries({ source, variable, from, to, station, bbox });
  const fmt = (x) => (x === null || x === undefined ? 'null' : String(round(x, 4)));
  const finding = (type, title, statement, method, n, unit, status, evidence, limitations = [], extra = {}) => ({
    type, title, statement, method, n, unit, status, evidence: evidence || null, limitations, ...extra,
  });
  const baseEnvelope = (gateUnit, findings, components, status, limitations) => ({
    kind: 'insight',
    indicator: 'environmental_insight',
    domain: domainOfSource(source),
    source,
    variable,
    resolution: res,
    scope: scopeOf(points, { bbox }),
    period: periodOf(points),
    unit: gateUnit || '',
    status,
    findings,
    limitations: limitations || [
      'Insight pack summarises the gated endpoints below; it introduces no calculation of its own and no composite score.',
      METHOD_NOTES.timestamps,
    ],
    evidence: evidenceOf(points, variable),
    computed_at: new Date().toISOString(),
    analytics_version: ANALYTICS_VERSION,
    components,
  });

  const gate = gateUnits(points, { variable, missingUnitPolicy: 'drop' });
  if (!gate.ok) {
    return baseEnvelope('', [
      finding('incompatible', 'Inputs incompatible', `No findings computed: ${gate.reason} (${gate.detail}).`, 'unit_gating', points.length, '', 'incompatible', evidenceOf(points, variable)),
    ], { gate: { ok: false, reason: gate.reason, detail: gate.detail } }, 'incompatible');
  }

  const strata = stratifyPoints(gate.values);
  const pooledStrata = strata.filter((s) => s.points.length >= MIN_DISTRIBUTION_N);
  const change = await changeDetectionAnalysis({ source, variable, from, to, resolution: res, station, bbox });
  const trendResult = await trend({ source, variable, from, to, resolution: res, station, bbox });
  const distResult = await distribution({ source, variable, from, to, station, bbox });
  const anomalyResult = await anomalyAnalysis({ source, variable, from, to, station, bbox, resolution: res });
  const compareResult = await historicalComparison({ source, variable, from, to, windowDays, reference, station, bbox });
  const seasonalResult = await seasonal({ source, variable, from, to, station, bbox });
  const tsResult = await timeseries({ source, variable, from, to, resolution: res, station, bbox });
  const geoResult = station ? null : await geographicSummary({ variable, source, from, to });
  const missingReport = missingData.analyzeMissingData(gate.values, res);

  const findings = [];
  if (pooledStrata.length >= 2) {
    findings.push(finding(
      'strata_mixture', 'Pooled series mixes strata',
      `This source pools ${pooledStrata.length} station/location strata with at least ${MIN_DISTRIBUTION_N} records (${pooledStrata.map((s) => `${s.group.geo_scope}${s.group.station_id ? ' ' + s.group.station_id : ''} at ${s.group.location || 'no location'}: n=${s.points.length}`).join('; ')}). Pooled trend/comparison values below mix those strata, so read the per-stratum change-detection findings for a defensible view.`,
      'stratum_grouping_geo_scope_station_rounded_location', gate.values.length, gate.unit, 'ok', evidenceOf(gate.values, variable),
      ['Strata are grouped by geo_scope, station_id and coordinates rounded to 3 decimals (~110 m); grouping is a display/analysis choice, not a measurement.'],
    ));
  }
  if (distResult.status === 'ok' && distResult.distribution) {
    const d = distResult.distribution;
    findings.push(finding(
      'distribution', 'Distribution',
      `Median ${d.median} ${gate.unit} (IQR ${d.q25} to ${d.q75}, mean ${d.mean}, SD ${d.sd}, range ${d.min} to ${d.max}) over n=${d.n} records; skewness ${d.skewness}.`,
      distResult.method, d.n, gate.unit, 'ok', distResult.evidence, distResult.limitations || [],
    ));
  } else {
    findings.push(finding('distribution', 'Distribution', `Distribution not computed: ${distResult.reason || 'insufficient data'}.`, distResult.method || 'robust_summary', (distResult.quality || {}).n || 0, gate.unit, distResult.status || 'insufficient_data', distResult.evidence, distResult.limitations || []));
  }
  if (trendResult.status === 'ok' && trendResult.ols) {
    const o = trendResult.ols;
    const ts = trendResult.theil_sen || {};
    findings.push(finding(
      'trend', 'Trend',
      `OLS slope ${o.slope} ${gate.unit}/day (p=${o.p}, R-squared ${o.r2}, ${o.n} ${res} buckets over ${o.span_days} days); Theil-Sen slope ${ts.slope !== undefined ? ts.slope : 'null'} ${gate.unit}/day with 95% interval ${ts.ci95 ? `[${ts.ci95[0]}, ${ts.ci95[1]}]` : 'null'}. ${o.p !== null && o.p < 0.05 ? 'The OLS slope is statistically distinguishable from zero in this series (not a forecast or causal attribution).' : 'The OLS slope is not statistically distinguishable from zero at the 5% level.'}`,
      trendResult.method, o.n, `${gate.unit}/day`, 'ok', trendResult.evidence, trendResult.limitations || [],
    ));
  } else {
    findings.push(finding('trend', 'Trend', `Trend not computed: ${trendResult.reason || 'insufficient data'}.`, trendResult.method || 'ols_and_theil_sen', (trendResult.quality || {}).n || 0, `${gate.unit}/day`, trendResult.status || 'insufficient_data', trendResult.evidence, trendResult.limitations || []));
  }
  for (const f of change.findings || []) findings.push({ ...f });
  if (anomalyResult.bucket_runs && anomalyResult.bucket_runs.status === 'ok') {
    const br = anomalyResult.bucket_runs;
    if (br.run_count > 0) {
      const longest = br.runs.reduce((best, r) => (r.buckets > best.buckets ? r : best), br.runs[0]);
      findings.push(finding(
        'anomaly_run', 'Pooled anomaly runs',
        `${br.run_count} pooled run(s) of consecutive flagged ${res} buckets; longest is ${longest.buckets} bucket(s) from ${longest.start_at} to ${longest.end_at} (${longest.direction}). If the series pools strata, prefer the per-stratum runs above. Statistical pattern only.`,
        br.method, br.n_buckets, gate.unit, 'ok', anomalyResult.evidence, br.limitations || [],
      ));
    } else {
      findings.push(finding(
        'anomaly_run', 'Pooled anomaly runs',
        `No runs of consecutive flagged ${res} bucket means in the pooled series (n=${br.n_buckets} buckets screened at |z|>=${fmt(br.threshold)}). Record-level outliers are listed in components.anomalies.`,
        br.method, br.n_buckets, gate.unit, 'ok', anomalyResult.evidence, br.limitations || [],
      ));
    }
  }
  if (compareResult.status === 'ok') {
    findings.push(finding(
      'historical_comparison', 'Historical comparison',
      `Recent ${windowDays}-day window mean ${compareResult.period_a ? compareResult.period_a.mean : 'null'} ${gate.unit} (n=${compareResult.period_a ? compareResult.period_a.n : 0}) vs ${reference === 'same_period_last_year' ? 'same period last year' : 'previous window'} mean ${compareResult.period_b ? compareResult.period_b.mean : 'null'} (n=${compareResult.period_b ? compareResult.period_b.n : 0}): difference ${compareResult.difference} ${gate.unit} (${compareResult.percent_change}%); Welch p=${compareResult.welch ? compareResult.welch.p : 'null'}. Observational windows; autocorrelation can inflate significance.`,
      compareResult.method, compareResult.quality ? compareResult.quality.n : 0, gate.unit, 'ok', compareResult.evidence, compareResult.limitations || [],
    ));
  } else {
    findings.push(finding('historical_comparison', 'Historical comparison', `Historical comparison not computed: ${compareResult.reason || 'insufficient data'}.`, compareResult.method || 'welch_t_hedges_g', compareResult.period_a && compareResult.period_b ? compareResult.period_a.n + compareResult.period_b.n : 0, gate.unit, compareResult.status || 'insufficient_data', compareResult.evidence, compareResult.limitations || []));
  }
  if (seasonalResult.status === 'ok' && seasonalResult.seasonal) {
    findings.push(finding(
      'seasonal', 'Seasonal profile',
      `Monthly-median amplitude ${seasonalResult.seasonal.amplitude} ${gate.unit} (seasonal strength ${seasonalResult.seasonal.seasonal_strength}); highest median month ${seasonalResult.seasonal.phase.max_month}, lowest month ${seasonalResult.seasonal.phase.min_month}.`,
      seasonalResult.method, seasonalResult.quality ? seasonalResult.quality.n : 0, gate.unit, 'ok', seasonalResult.evidence, seasonalResult.limitations || [],
    ));
  } else {
    findings.push(finding('seasonal', 'Seasonal profile', `Seasonal profile not computed: ${seasonalResult.reason || 'insufficient history'}`, seasonalResult.method || 'monthly_median_climatology', seasonalResult.quality ? seasonalResult.quality.n : 0, gate.unit, 'insufficient_data', seasonalResult.evidence, seasonalResult.limitations || []));
  }
  findings.push(finding(
    'missing_data', 'Missing-data intelligence',
    `Completeness ${fmt(missingReport.completeness * 100)}% at ${res} resolution (${missingReport.observed_buckets} of ${missingReport.expected_buckets} buckets; ${missingReport.gap_count} gap(s)${missingReport.longest_gap ? `, longest ${missingReport.longest_gap.buckets} bucket(s) from ${missingReport.longest_gap.start} to ${missingReport.longest_gap.end}` : ''}); cadence regularity '${missingReport.cadence ? missingReport.cadence.regularity : 'unknown'}'; ${missingReport.n_invalid} invalid sample(s), ${missingReport.n_undated} undated entr${missingReport.n_undated === 1 ? 'y' : 'ies'}, ${skipped} record(s) without a numeric ${variable} value skipped before analysis.`,
    'bucket_coverage_and_cadence', missingReport.n_valid, 'fraction', missingReport.status === 'no_data' ? 'insufficient_data' : 'ok', evidenceOf(gate.values, variable), missingReport.limitations || [],
  ));
  if (geoResult && geoResult.comparisons) {
    for (const c of geoResult.comparisons) {
      if (!c.mann_whitney || c.mann_whitney.p === null || c.mann_whitney.p === undefined) continue;
      const ga = (geoResult.groups || []).find((g) => JSON.stringify(g.group) === JSON.stringify(c.a));
      const gb = (geoResult.groups || []).find((g) => JSON.stringify(g.group) === JSON.stringify(c.b));
      const labelOf = (g) => `${g ? g.group.geo_scope : '?'}${g && g.group.station_id ? ' ' + g.group.station_id : ''} at ${g && g.group.location ? g.group.location : 'no location'}`;
      findings.push(finding(
        'spatial_comparison', 'Spatial comparison (exploratory)',
        `${labelOf(ga)} (median ${ga ? fmt(ga.median) : 'null'} ${gate.unit}, n=${ga ? ga.n : 0}) vs ${labelOf(gb)} (median ${gb ? fmt(gb.median) : 'null'}, n=${gb ? gb.n : 0}): median difference ${c.median_difference !== null && c.median_difference !== undefined ? c.median_difference : fmt((ga ? ga.median : 0) - (gb ? gb.median : 0))} ${gate.unit}; Mann-Whitney U=${c.mann_whitney.u_a}, p=${c.mann_whitney.p}${c.mann_whitney.p === 0 ? ' (<1e-6, rounded)' : ''} (exploratory, unadjusted for multiple comparisons).${c.same_rounded_location ? ' Both strata share the same rounded location but differ in station_id labelling; this may be a labelling split, not two distinct sites.' : ''}`,
        'mann_whitney_u_normal_approx_tie_corrected', c.mann_whitney.n_a + c.mann_whitney.n_b, gate.unit, 'ok', evidenceOf(gate.values, variable),
        [METHOD_NOTES.spatial_comparison, METHOD_NOTES.geography, ...(c.same_rounded_location ? ['Same rounded location on both sides; station_id labelling differs. Treat as an exploratory labelling-stratum contrast, not a validated inter-station difference.'] : []), ...(c.mann_whitney.p_note ? [c.mann_whitney.p_note] : [])],
      ));
    }
  }

  return baseEnvelope(gate.unit, findings, {
    timeseries: {
      status: tsResult.status, value: tsResult.value, unit: tsResult.unit, method: tsResult.method,
      quality: tsResult.quality, coverage: tsResult.coverage, bucket_count: tsResult.buckets ? tsResult.buckets.length : 0,
      resolution: tsResult.resolution, reason: tsResult.reason || null,
    },
    trend: trendResult,
    distribution: distResult,
    seasonal: seasonalResult,
    comparison: {
      status: compareResult.status, value: compareResult.value, reason: compareResult.reason || null,
      period_a: compareResult.period_a || null, period_b: compareResult.period_b || null,
      difference: compareResult.difference !== undefined ? compareResult.difference : null,
      percent_change: compareResult.percent_change !== undefined ? compareResult.percent_change : null,
      welch: compareResult.welch || null, hedges_g: compareResult.hedges_g !== undefined ? compareResult.hedges_g : null,
      window_days: windowDays, reference,
    },
    anomalies: anomalyResult,
    change_detection: change,
    missing_data: { ...missingReport, skipped_records: skipped },
    geography: geoResult,
    strata: strata.map((s) => ({
      group: s.group, n: s.points.length,
      first_at: s.points.length ? toNaiveIso(s.points[0].t) : null,
      last_at: s.points.length ? toNaiveIso(s.points[s.points.length - 1].t) : null,
    })),
  }, 'ok');
}

// ---------------------------------------------------------------------------
// Environmental analytics brief (Phase 9 W4)
//
// A brief is a summarising view over an existing insight pack: it performs
// NO calculation of its own. Every number in a brief was already computed
// (and gated) by insightAnalysis / changeDetectionAnalysis / missing-data
// analysis; this formatter only separates ok findings from unsupported
// ones and surfaces the change-detection and missing-data summaries, so a
// reader never has to mine the full insight payload. When no finding is
// supported the brief status is 'insufficient_data' with null-free honest
// empty main_findings - never a fabricated statement.
// ---------------------------------------------------------------------------

function formatEnvironmentalAnalyticsBrief(insight) {
  const base = {
    kind: 'environmental_analytics_brief',
    indicator: 'environmental_analytics_brief',
    domain: insight && insight.domain ? insight.domain : 'cross',
    source: insight && insight.source !== undefined ? insight.source : null,
    variable: insight && insight.variable !== undefined ? insight.variable : null,
    resolution: insight && insight.resolution ? insight.resolution : 'day',
    scope: (insight && insight.scope) || { field_id: null, bbox: null, lat: null, lon: null },
    period: (insight && insight.period) || { start: null, end: null },
    unit: (insight && insight.unit) || '',
    computed_at: new Date().toISOString(),
    analytics_version: ANALYTICS_VERSION,
    provenance: 'derived',
    causal_claim: false,
    limitations: [
      'Brief summarises the gated insight pack for this source/variable; it introduces no calculation of its own and no composite score.',
      'Correlation and change-point statements are statistical descriptions of this series only: no causal claim is made.',
      ...(insight && Array.isArray(insight.limitations) ? insight.limitations : []),
    ],
    evidence: (insight && insight.evidence) || null,
  };
  if (!insight || typeof insight !== 'object') {
    return {
      ...base, status: 'insufficient_data', reason: 'no insight pack supplied',
      main_findings: [], supporting_findings: [], finding_count: 0, ok_finding_count: 0,
      change_detection: null, missing_data: null,
    };
  }
  const findings = Array.isArray(insight.findings) ? insight.findings : [];
  const mainFindings = findings.filter((f) => f && f.status === 'ok');
  const supportingFindings = findings.filter((f) => !f || f.status !== 'ok');
  const components = insight.components || {};
  const change = components.change_detection || null;
  const strata = change && Array.isArray(change.strata) ? change.strata : [];
  const detectedStrata = strata.filter((s) => s && s.pettitt && s.pettitt.detected);
  const missing = components.missing_data || null;
  let status = 'ok';
  let reason;
  if (insight.status === 'incompatible') {
    status = 'incompatible';
    reason = (findings[0] && findings[0].statement) || 'inputs incompatible';
  } else if (!mainFindings.length) {
    status = 'insufficient_data';
    reason = 'no supported findings in the insight pack for this source/variable/window';
  }
  const out = {
    ...base,
    status,
    main_findings: mainFindings,
    supporting_findings: supportingFindings,
    finding_count: findings.length,
    ok_finding_count: mainFindings.length,
    change_detection: change ? {
      status: change.status || null,
      value: change.value === undefined ? null : change.value,
      unit: change.unit || base.unit,
      method: change.method || null,
      strata_count: strata.length,
      detected_strata_count: detectedStrata.length,
      detected: detectedStrata.length > 0,
      strata: strata.map((s) => ({
        group: s.group || null,
        n_records: s.n_records === undefined ? null : s.n_records,
        n_buckets: s.n_buckets === undefined ? null : s.n_buckets,
        pettitt: s.pettitt ? {
          status: s.pettitt.status || null,
          detected: Boolean(s.pettitt.detected),
          split_at: s.pettitt.split_at || null,
          p: s.pettitt.p === undefined ? null : s.pettitt.p,
          median_before: s.pettitt.median_before === undefined ? null : s.pettitt.median_before,
          median_after: s.pettitt.median_after === undefined ? null : s.pettitt.median_after,
          median_difference: s.pettitt.median_difference === undefined ? null : s.pettitt.median_difference,
        } : null,
        anomaly_runs: s.anomaly_runs ? {
          status: s.anomaly_runs.status || null,
          run_count: s.anomaly_runs.run_count === undefined ? null : s.anomaly_runs.run_count,
        } : null,
      })),
    } : null,
    missing_data: missing ? {
      status: missing.status || null,
      resolution: missing.resolution || base.resolution,
      completeness: missing.completeness === undefined ? null : missing.completeness,
      missing_frac: missing.missing_frac === undefined ? null : missing.missing_frac,
      expected_buckets: missing.expected_buckets === undefined ? null : missing.expected_buckets,
      observed_buckets: missing.observed_buckets === undefined ? null : missing.observed_buckets,
      gap_count: missing.gap_count === undefined ? null : missing.gap_count,
      longest_gap: missing.longest_gap || null,
      n_valid: missing.n_valid === undefined ? null : missing.n_valid,
      n_invalid: missing.n_invalid === undefined ? null : missing.n_invalid,
      n_undated: missing.n_undated === undefined ? null : missing.n_undated,
      cadence_regularity: missing.cadence ? (missing.cadence.regularity || null) : null,
    } : null,
  };
  if (reason) out.reason = reason;
  return out;
}

async function environmentalBriefAnalysis({ source, variable, from, to, resolution, windowDays = 14, reference = 'previous_period', station, bbox } = {}) {
  const insight = await insightAnalysis({ source, variable, from, to, resolution, windowDays, reference, station, bbox });
  return formatEnvironmentalAnalyticsBrief(insight);
}

// ---------------------------------------------------------------------------
// Geographic / temporal exploration
// ---------------------------------------------------------------------------

async function geographicSummary({ variable, source, from, to } = {}) {
  const { points } = await fetchExternalSeries({ source, variable, from, to });
  const groups = new Map();
  for (const p of points) {
    const located = finite(p.latitude) && finite(p.longitude);
    const key = `${p.geo_scope}|${p.station_id || 'no_station'}|${located ? `${round(p.latitude, 3)},${round(p.longitude, 3)}` : 'no_location'}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  const out = [];
  for (const [key, pts] of [...groups.entries()].sort()) {
    const [scope, station, location] = key.split('|');
    const gate = gateUnits(pts, { variable });
    const values = gate.ok ? gate.values.map((p) => p.value) : [];
    out.push({
      group: { geo_scope: scope, station_id: station === 'no_station' ? null : station, location: location === 'no_location' ? null : location },
      n: pts.length,
      unit: gate.ok ? gate.unit : null,
      gate: gate.ok ? 'ok' : gate.reason,
      first_at: toNaiveIso(pts[0].t),
      last_at: toNaiveIso(pts[pts.length - 1].t),
      mean: round(mean(values)),
      median: round(median(values)),
      min: values.length ? round(Math.min(...values)) : null,
      max: values.length ? round(Math.max(...values)) : null,
      _values: values, // internal only; stripped before return
    });
  }
  // Comparability: same variable+unit dimension and same support class.
  const comparisons = [];
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      const a = out[i];
      const b = out[j];
      const sameUnit = a.unit && b.unit && normalizeUnit(a.unit).dimension === normalizeUnit(b.unit).dimension;
      const sameScope = a.group.geo_scope === b.group.geo_scope;
      const stationConflict = a.group.station_id && b.group.station_id && a.group.station_id !== b.group.station_id;
      const comparable = Boolean(sameUnit && sameScope && !stationConflict && a.n >= MIN_DISTRIBUTION_N && b.n >= MIN_DISTRIBUTION_N);
      let reason = null;
      if (!sameUnit) reason = 'unit_dimension_mismatch';
      else if (!sameScope) reason = 'cross_scale_support_mismatch';
      else if (stationConflict) reason = 'different_station_identity';
      else if (a.n < MIN_DISTRIBUTION_N || b.n < MIN_DISTRIBUTION_N) reason = 'n_below_minimum';
      // Additive exploratory spatial test: same unit dimension + same support,
      // both sides >= MIN_DISTRIBUTION_N, regardless of station identity
      // (comparing different stations is the purpose of a spatial comparison).
      const mwEligible = Boolean(sameUnit && sameScope && a._values.length >= MIN_DISTRIBUTION_N && b._values.length >= MIN_DISTRIBUTION_N);
      // Two strata can share the same rounded location yet differ in
      // station_id labelling (e.g. some records carry a station id, others
      // do not). That split may be a labelling/provenance artifact rather
      // than two distinct sites, so it is flagged, never silently merged.
      const sameRoundedLocation = Boolean(a.group.location && a.group.location === b.group.location);
      comparisons.push({
        a: a.group, b: b.group, comparable,
        reason,
        same_rounded_location: sameRoundedLocation,
        median_difference: comparable ? round(a.median - b.median) : null,
        unit: a.unit || b.unit || null,
        mann_whitney: mwEligible ? mannWhitneyU(a._values, b._values) : null,
        mann_whitney_note: mwEligible
          ? 'Exploratory Mann-Whitney U (normal approximation, tie-corrected); unadjusted for multiple comparisons; not causal.'
          : null,
        note: sameRoundedLocation && mwEligible
          ? 'Same rounded location (3 decimals) but different station_id labelling on the two sides: the split may reflect labelling/provenance rather than two distinct sites. Exploratory only; do not read as a validated station-versus-station difference.'
          : comparable
            ? (a.group.station_id === b.group.station_id ? 'Descriptive difference only; no significance test at this n.' : 'Same station scope but station identity is missing on one side; descriptive difference only.')
            : 'Not comparable under the stated gate.',
      });
    }
  }
  for (const g of out) delete g._values;
  return {
    kind: 'geography',
    indicator: 'geographic_summary',
    domain: domainOfSource(source),
    variable,
    scope: { bbox: null, field_id: null, lat: null, lon: null },
    period: periodOf(points),
    unit: out.find((g) => g.unit)?.unit || '',
    groups: out,
    comparisons,
    limitations: [
      METHOD_NOTES.geography,
      'Coordinates are provider-supplied or deployment coordinates; a station id identifies a station, not an exact instrument location.',
      'Groups are pooled by rounded coordinate (3 decimals, ~110 m) and station id; pooling is a display choice, not a measurement.',
      METHOD_NOTES.timestamps,
    ],
    evidence: evidenceOf(points, variable),
    computed_at: new Date().toISOString(),
    analytics_version: ANALYTICS_VERSION,
  };
}

async function temporalOverlay({ variable, sources, from, to, resolution = 'day' } = {}) {
  const srcList = sources && sources.length ? sources : ['sensor_community', 'power', 'sentinel_5p'];
  const series = {};
  const evidencePoints = [];
  for (const src of srcList) {
    const { points } = await fetchExternalSeries({ source: src, variable, from, to });
    const gate = gateUnits(points, { variable });
    series[src] = {
      n: points.length,
      unit: gate.ok ? gate.unit : null,
      gate: gate.ok ? 'ok' : gate.reason,
      points: gate.ok ? gate.values : [],
    };
    evidencePoints.push(...points);
  }
  const keys = [...new Set(Object.values(series).flatMap((s) => s.points.map((p) => bucketKey(p.t, resolution))))].sort();
  const rows = keys.map((bucket) => {
    const values = {};
    for (const [src, s] of Object.entries(series)) {
      const inBucket = s.points.filter((p) => bucketKey(p.t, resolution) === bucket);
      values[src] = inBucket.length ? round(mean(inBucket.map((p) => p.value))) : null;
    }
    const nSources = Object.values(values).filter((v) => v !== null).length;
    return { bucket, values, n_sources: nSources };
  });
  const overlap = {};
  const names = Object.keys(series);
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const a = names[i];
      const b = names[j];
      overlap[`${a}__${b}`] = rows.filter((r) => r.values[a] !== null && r.values[b] !== null).length;
    }
  }
  return {
    kind: 'temporal_overlay',
    variable,
    resolution,
    series: Object.fromEntries(Object.entries(series).map(([k, v]) => [k, { n: v.n, unit: v.unit, gate: v.gate }])),
    rows,
    pairwise_overlap: overlap,
    period: periodOf(evidencePoints),
    limitations: [
      'Overlay buckets are means per source; sources with different spatial support are juxtaposed, not merged.',
      'A row with values from two sources is not a co-located measurement pair.',
      METHOD_NOTES.timestamps,
    ],
    evidence: evidenceOf(evidencePoints, variable),
    computed_at: new Date().toISOString(),
  };
}

async function regionalTrend({ variable, source, bbox, from, to, resolution } = {}) {
  const result = await trend({ source, variable, bbox, from, to, resolution });
  return { ...result, indicator: 'regional_trend', scope: { ...result.scope, bbox: bbox || null } };
}

async function compareRegions({ variable, source, regions, from, to } = {}) {
  const regionResults = [];
  for (const region of regions) {
    const { points } = await fetchExternalSeries({ source, variable, from, to, bbox: region.bbox });
    const gate = gateUnits(points, { variable });
    const values = gate.ok ? gate.values.map((p) => p.value) : [];
    regionResults.push({
      name: region.name,
      bbox: region.bbox,
      n: points.length,
      unit: gate.ok ? gate.unit : null,
      gate: gate.ok ? 'ok' : gate.reason,
      mean: round(mean(values)),
      median: round(median(values)),
      min: values.length ? round(Math.min(...values)) : null,
      max: values.length ? round(Math.max(...values)) : null,
      first_at: points.length ? toNaiveIso(points[0].t) : null,
      last_at: points.length ? toNaiveIso(points[points.length - 1].t) : null,
    });
  }
  const comparisons = [];
  for (let i = 0; i < regionResults.length; i++) {
    for (let j = i + 1; j < regionResults.length; j++) {
      const a = regionResults[i];
      const b = regionResults[j];
      const sameUnit = a.unit && b.unit && normalizeUnit(a.unit).dimension === normalizeUnit(b.unit).dimension;
      const comparable = Boolean(sameUnit && a.n >= MIN_DISTRIBUTION_N && b.n >= MIN_DISTRIBUTION_N);
      const { points: pa } = await fetchExternalSeries({ source, variable, from, to, bbox: a.bbox });
      const { points: pb } = await fetchExternalSeries({ source, variable, from, to, bbox: b.bbox });
      const ga = gateUnits(pa, { variable });
      const gb = gateUnits(pb, { variable });
      const welch = comparable && ga.ok && gb.ok ? welchTTest(ga.values.map((p) => p.value), gb.values.map((p) => p.value)) : null;
      comparisons.push({
        a: a.name, b: b.name, comparable,
        reason: comparable ? null : (!sameUnit ? 'unit_dimension_mismatch' : 'n_below_minimum'),
        mean_difference: comparable && ga.ok && gb.ok ? round(mean(ga.values.map((p) => p.value)) - mean(gb.values.map((p) => p.value))) : null,
        welch,
        unit: a.unit || b.unit || null,
      });
    }
  }
  return {
    kind: 'region_comparison',
    variable,
    source: source || null,
    regions: regionResults,
    comparisons,
    limitations: [
      'Regions are user-specified bounding boxes; results depend on the box, not on an administrative boundary.',
      'Welch t-test on raw records is descriptive and assumes approximate independence; autocorrelated series inflate significance.',
      METHOD_NOTES.geography,
    ],
    computed_at: new Date().toISOString(),
  };
}

async function exploreScope({ bbox, from, to, sources } = {}) {
  const records = await fetchExternalRecords({ source: undefined, from, to, bbox, includeSimulated: true, limit: MAX_SERIES_ROWS });
  const filtered = sources && sources.length ? records.filter((r) => sources.includes(r.source_type)) : records;
  const bySource = new Map();
  const evidencePoints = [];
  for (const r of filtered) {
    if (!bySource.has(r.source_type)) bySource.set(r.source_type, []);
    const variables = Object.entries(r.parameters).filter(([, v]) => finite(v.value));
    if (!variables.length) continue;
    bySource.get(r.source_type).push(r);
    for (const [variable, v] of variables) {
      evidencePoints.push({ ...r, evidence_id: r.id, variable, value: v.value, unit: v.unit || '' });
    }
  }
  const groups = [];
  for (const [src, recs] of [...bySource.entries()].sort()) {
    const variables = new Map();
    for (const r of recs) {
      for (const [variable, v] of Object.entries(r.parameters)) {
        if (!finite(v.value)) continue;
        if (!variables.has(variable)) variables.set(variable, []);
        variables.get(variable).push({ t: r.t, value: v.value, unit: v.unit || '' });
      }
    }
    groups.push({
      source_type: src,
      records: recs.length,
      simulated: recs.filter((r) => r.is_simulated).length,
      scopes: [...new Set(recs.map((r) => r.geo_scope))].sort(),
      first_at: toNaiveIso(recs[0].t),
      last_at: toNaiveIso(recs[recs.length - 1].t),
      variables: [...variables.entries()].sort().map(([variable, pts]) => {
        const gate = gateUnits(pts, { variable });
        const cov = coverageStats(gate.ok ? gate.values : pts, inferResolution(pts));
        return {
          variable,
          n: pts.length,
          unit: gate.ok ? gate.unit : pts[0]?.unit || '',
          gate: gate.ok ? 'ok' : gate.reason,
          completeness: cov.completeness,
        };
      }),
    });
  }
  return {
    kind: 'scope_summary',
    bbox: bbox || null,
    period: {
      start: filtered.length ? toNaiveIso(filtered[0].t) : null,
      end: filtered.length ? toNaiveIso(filtered[filtered.length - 1].t) : null,
    },
    groups,
    sources: groups.map((g) => g.source_type),
    limitations: [
      'A scope summary reports what records exist in the box; it does not claim representativeness outside it.',
      'Regional products are counted once per record, not area-weighted against point stations.',
      METHOD_NOTES.timestamps,
    ],
    evidence: evidenceOf(evidencePoints, 'mixed'),
    computed_at: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Cross-domain relationships
// ---------------------------------------------------------------------------

const CROSS_DOMAIN_PAIRS = {
  air_quality_weather: {
    name: 'Air quality vs weather (same station/region)',
    x: { kind: 'external', source: 'sensor_community', variable: 'temperature', dimension: 'temperature' },
    y: { kind: 'external', source: 'sensor_community', variable: 'pm25', dimension: 'mass_concentration' },
    meaning: 'Association between local temperature and PM2.5 at the same station.',
    caveats: ['Both values must come from the same station and time window.', 'Meteorology and emissions co-vary; no causal direction is identified from correlations.'],
  },
  air_quality_humidity: {
    name: 'Air quality vs relative humidity (same station/region)',
    x: { kind: 'external', source: 'sensor_community', variable: 'humidity', dimension: 'percent' },
    y: { kind: 'external', source: 'sensor_community', variable: 'pm25', dimension: 'mass_concentration' },
    meaning: 'Association between relative humidity and PM2.5.',
    caveats: ['Humidity affects particle optical measurement; a correlation may be partly instrumental.'],
  },
  temperature_vegetation: {
    name: 'Temperature vs vegetation index (field)',
    x: { kind: 'external', source: 'power', variable: 'temperature', dimension: 'temperature' },
    y: { kind: 'field_index', variable: 'NDVI', field: true },
    meaning: 'Association between regional air temperature and field NDVI across acquisitions.',
    caveats: ['Regional weather product vs field-level satellite index: different spatial support.', 'NDVI responds to many drivers (water, nutrients, management); temperature is one candidate.'],
  },
  precipitation_vegetation: {
    name: 'Precipitation vs vegetation index (field)',
    x: { kind: 'external', source: 'power', variable: 'precipitation', dimension: 'precipitation' },
    y: { kind: 'field_index', variable: 'NDVI', field: true },
    meaning: 'Association between cumulative precipitation and field NDVI.',
    caveats: ['Daily precipitation must be summed, not averaged, over vegetation intervals.', 'Regional rain gauge/grid vs field index: different support and timing.'],
  },
  soil_vegetation: {
    name: 'Soil moisture vs vegetation index (same field)',
    x: { kind: 'wapor', variable: 'rsm', unit: '%' },
    y: { kind: 'field_index', variable: 'NDVI', field: true },
    meaning: 'Association between WaPOR root-zone soil moisture and NDVI on the same field.',
    caveats: ['WaPOR periods (8-10 days) vs instantaneous NDVI acquisitions; temporal aggregation is a compromise.', 'Soil moisture and NDVI are coupled through crop water status, but also share seasonality.'],
  },
  water_flux_field_conditions: {
    name: 'Water fluxes vs field conditions',
    x: { kind: 'wapor', variable: 'aeti', unit: 'mm/day' },
    y: { kind: 'field_index', variable: 'NDVI', field: true },
    meaning: 'Association between actual evapotranspiration and NDVI on the same field.',
    caveats: ['Different time supports (period flux vs instantaneous index).'],
  },
  sensor_vs_regional_model: {
    name: 'Local sensor vs regional air-quality model',
    x: { kind: 'device', variable: 'pm25' },
    y: { kind: 'external', source: 'sentinel_5p', variable: 'pm25', dimension: 'mass_concentration' },
    meaning: 'Agreement between a local PM2.5 sensor and a regional satellite/model product.',
    caveats: ['Point sensor vs regional grid product: the comparison is cross-scale and cannot validate either source.', 'A local sensor needs a stated unit and calibration before use.'],
  },
};

async function crossDomainAnalysis({ pair, from, to, fieldId, allowCrossScale = false, resolution = 'day' } = {}) {
  const def = CROSS_DOMAIN_PAIRS[pair];
  if (!def) {
    const e = new Error(`unknown pair; choose one of ${Object.keys(CROSS_DOMAIN_PAIRS).join(', ')}`);
    e.status = 400;
    throw e;
  }
  const fetchSide = async (side) => {
    if (side.kind === 'external') {
      const { points } = await fetchExternalSeries({ source: side.source, variable: side.variable, from, to });
      return { points, variable: side.variable, source: side.source, unit: points[0]?.unit };
    }
    if (side.kind === 'field_index') {
      const r = await fetchFieldIndexSeries({ fieldId, indexType: side.variable, from, to });
      return { points: r.points, variable: side.variable, source: 'agri_field_index', unit: 'index', excluded: r.excluded };
    }
    if (side.kind === 'wapor') {
      const r = await fetchWaporSeries({ fieldId, variable: side.variable, from, to });
      return { points: r.points, variable: side.variable, source: 'wapor', unit: r.points[0]?.unit };
    }
    if (side.kind === 'device') {
      const r = await fetchDeviceSeries({ variable: side.variable, from, to });
      return { points: r.points, variable: side.variable, source: 'device_readings', unit: r.points[0]?.unit, devices: [...new Set(r.points.map((p) => p.device_id))] };
    }
    throw new Error('bad side kind');
  };
  const x = await fetchSide(def.x);
  const y = await fetchSide(def.y);
  const allPoints = [...x.points, ...y.points];
  const scope = scopeOf(allPoints, { field_id: fieldId || null });
  const xScopes = [...new Set(x.points.map((p) => p.geo_scope).filter(Boolean))];
  const yScopes = [...new Set(y.points.map((p) => p.geo_scope).filter(Boolean))];
  const local = new Set(['point', 'station', 'field']);
  const crossScale = Boolean(
    (xScopes.length && yScopes.length) &&
    (xScopes.some((s) => !local.has(s)) !== yScopes.some((s) => !local.has(s)) || xScopes[0] !== yScopes[0])
  );
  const base = {
    indicator: `cross_domain.${pair}`,
    domain: 'cross',
    scope,
    period: periodOf(allPoints),
    unit: 'dimensionless',
    method: `unit_and_time_gated_correlation_${resolution}`,
    inputs: inputsOf([
      { variable: x.variable, points: x.points, source_type: x.source },
      { variable: y.variable, points: y.points, source_type: y.source },
    ]),
    quality: { n: Math.min(x.points.length, y.points.length), completeness: 0, missing_frac: 1 },
    limitations: [...def.caveats, CAUSATION_NOTE, METHOD_NOTES.timestamps],
    provenance: 'derived',
    evidence: evidenceOf(allPoints, `${x.variable}~${y.variable}`),
  };
  if (crossScale && !allowCrossScale) {
    return incompatible({
      ...base,
      reason: `spatial support differs (${xScopes.join('/') || 'unknown'} vs ${yScopes.join('/') || 'unknown'}); pass allow_cross_scale=true for a labelled exploratory comparison`,
      method: `${base.method}_refused_cross_scale`,
    });
  }
  const comparison = correlateSeries({
    x: { points: x.points, variable: x.variable, source: x.source, scope_note: xScopes.join('/') },
    y: { points: y.points, variable: y.variable, source: y.source, scope_note: yScopes.join('/') },
    resolution,
  });
  const limitations = [...def.caveats, CAUSATION_NOTE, ...(comparison.limitations || [])];
  if (crossScale) limitations.push('cross_scale_exploratory: supports differ; the correlation is not a validation of either product.');
  if (comparison.status !== 'ok') {
    const emptyContext = [];
    if (def.x.kind === 'device' && !x.points.length) emptyContext.push('no device records with provenance "measured" for the requested variable (unknown-provenance device data is excluded)');
    if (def.y.kind === 'device' && !y.points.length) emptyContext.push('no device records with provenance "measured" for the requested variable (unknown-provenance device data is excluded)');
    return analyticsResult({
      ...base,
      value: null,
      unit: 'Pearson r (dimensionless)',
      status: comparison.status,
      reason: [comparison.reason, ...emptyContext].filter(Boolean).join('; '),
      limitations,
      quality: { n: comparison.n_pairs || 0, completeness: comparison.alignment?.completeness ?? 0, missing_frac: comparison.alignment ? round(1 - comparison.alignment.completeness) : 1 },
    });
  }
  return {
    ...analyticsResult({
      ...base,
      value: comparison.r,
      unit: 'Pearson r (dimensionless)',
      quality: { n: comparison.n_pairs, completeness: comparison.alignment.completeness, missing_frac: round(1 - comparison.alignment.completeness) },
      limitations,
    }),
    comparison: {
      x: comparison.x,
      y: comparison.y,
      resolution: comparison.resolution,
      n_pairs: comparison.n_pairs,
      pearson_r: comparison.r,
      spearman_rho: comparison.rho,
      p_value: comparison.p,
      ci95: comparison.ci95,
      alignment: comparison.alignment,
      cross_scale: comparison.cross_scale,
      pair_meaning: def.meaning,
    },
    interpretation: 'Statistical association only. Not evidence that one variable causes the other; see limitations.',
  };
}

// ---------------------------------------------------------------------------
// Derived indicator catalog (definitions + computation)
// ---------------------------------------------------------------------------

const INDICATORS = {
  pm25_daily_mean: {
    name: 'PM2.5 daily mean',
    domain: 'air',
    meaning: 'Mean fine particulate concentration for one calendar day at one station.',
    inputs: [{ table: 'external_readings', variable: 'pm25', unit: 'ug/m3' }],
    unit: 'ug/m3',
    geo_scope: 'station or regional (never merged)',
    time_resolution: 'day',
    calculation: 'Arithmetic mean of valid PM2.5 records per day; sentinel/missing values removed before aggregation.',
    required_completeness: '>= 60% of expected hourly records per day for a representative daily mean',
    limitations: ['Optical sensors are humidity-sensitive and need site calibration.', 'A regional model PM2.5 is not a station measurement.'],
    validation_tests: ['int-5-analytics.test.js: timeseries gating and sentinel filtering', 'test_analytics.py: test_aggregate_daily'],
  },
  pm25_rolling_7d: {
    name: 'PM2.5 7-day rolling mean',
    domain: 'air',
    meaning: 'Trailing 7-day mean of daily PM2.5 means; smooths day-to-day variability.',
    inputs: [{ table: 'external_readings', variable: 'pm25', unit: 'ug/m3' }],
    unit: 'ug/m3',
    geo_scope: 'same as input',
    time_resolution: 'day (window 7)',
    calculation: 'Rolling mean over 7 consecutive daily buckets; a window is emitted only when all 7 buckets exist.',
    required_completeness: '7 of 7 daily buckets',
    limitations: ['Lags real change by up to 6 days.', 'Autocorrelated by construction: do not treat consecutive values as independent.'],
    validation_tests: ['int-5-analytics.test.js: rolling window', 'test_analytics.py: test_rolling_window'],
  },
  temperature_daily_mean: {
    name: 'Temperature daily mean',
    domain: 'weather',
    meaning: 'Mean air temperature for one calendar day at one location/support.',
    inputs: [{ table: 'external_readings', variable: 'temperature', unit: 'C' }],
    unit: 'C',
    geo_scope: 'regional model or station',
    time_resolution: 'day',
    calculation: 'Arithmetic mean of valid temperature records per day.',
    required_completeness: '>= 75% of expected records for a representative daily mean',
    limitations: ['Regional model temperature is an areal value, not a station reading.'],
    validation_tests: ['int-5-analytics.test.js: power temperature series excludes -999', 'test_analytics.py: test_aggregate_daily'],
  },
  precipitation_30d_sum: {
    name: '30-day precipitation total',
    domain: 'weather',
    meaning: 'Cumulative precipitation over a trailing 30-day window.',
    inputs: [{ table: 'external_readings', variable: 'precipitation', unit: 'mm' }],
    unit: 'mm',
    geo_scope: 'regional model',
    time_resolution: 'day (extensive sum)',
    calculation: 'Sum of daily precipitation values over 30 days; only published when >= 80% of days are present (partial sums are lower bounds).',
    required_completeness: '>= 80% of the 30 days',
    limitations: ['Gridded precipitation underestimates local convective events.', 'A partial sum is a lower bound and is labelled as such.'],
    validation_tests: ['int-5-analytics.test.js: sum completeness gate', 'test_analytics.py: test_extensive_sum_gate'],
  },
  ndvi_field_mean: {
    name: 'Field NDVI mean',
    domain: 'agriculture',
    meaning: 'Mean normalized difference vegetation index for a field at one acquisition.',
    inputs: [{ table: 'agri_field_index_observations', variable: 'NDVI', unit: 'index' }],
    unit: 'index',
    geo_scope: 'field',
    time_resolution: 'per acquisition',
    calculation: 'Mean of usable NDVI observations (valid pixel pct >= 50); cloud/insufficient pixels excluded.',
    required_completeness: 'valid_pixel_pct >= 50',
    limitations: ['NDVI saturates in dense canopies.', 'Comparisons across fields require similar acquisition dates and sensors.'],
    validation_tests: ['int-5-analytics.test.js: field index series excludes invalid pixels', 'test_analytics.py: test_indicator_catalog_contract'],
  },
  ndvi_trend: {
    name: 'Field NDVI trend',
    domain: 'agriculture',
    meaning: 'Direction and rate of change of field NDVI over time (index/day).',
    inputs: [{ table: 'agri_field_index_observations', variable: 'NDVI', unit: 'index' }],
    unit: 'index/day',
    geo_scope: 'field',
    time_resolution: 'per acquisition',
    calculation: 'Theil-Sen and OLS slope over usable acquisitions; requires >= 10 acquisitions spanning >= 5 days.',
    required_completeness: '>= 10 usable acquisitions',
    limitations: ['Cloud gaps bias the slope when missingness is seasonal.', 'Phenology is not removed; a trend over weeks mixes growth stage with condition.'],
    validation_tests: ['int-5-analytics.test.js: NDVI trend status on sparse field data', 'test_analytics.py: test_trend_insufficient'],
  },
  et_field_mean: {
    name: 'Actual evapotranspiration (field)',
    domain: 'water',
    meaning: 'Mean actual evapotranspiration for a field over a WaPOR period.',
    inputs: [{ table: 'agri_wapor_observations', variable: 'aeti', unit: 'mm/day' }],
    unit: 'mm/day',
    geo_scope: 'field',
    time_resolution: 'WaPOR period (8-10 days)',
    calculation: 'Mean of WaPOR AETI valid pixels for the period.',
    required_completeness: 'as reported by valid_pixel_pct',
    limitations: ['Model-based estimate, not a flux tower measurement.', 'Periods differ from NDVI acquisition dates.'],
    validation_tests: ['int-5-analytics.test.js: wapor series units', 'test_analytics.py: test_indicator_catalog_contract'],
  },
  soil_moisture_field_mean: {
    name: 'Root-zone soil moisture (field)',
    domain: 'land',
    meaning: 'Mean root-zone soil moisture for a field over a WaPOR period.',
    inputs: [{ table: 'agri_wapor_observations', variable: 'rsm', unit: '%' }],
    unit: '%',
    geo_scope: 'field',
    time_resolution: 'WaPOR period',
    calculation: 'Mean of WaPOR RSM valid pixels for the period.',
    required_completeness: 'as reported by valid_pixel_pct',
    limitations: ['Remote-sensing model estimate with its own footprint and assumptions.', 'Percent is volumetric; do not compare with humidity percent as if the same quantity.'],
    validation_tests: ['int-5-analytics.test.js: wapor series units', 'test_analytics.py: test_indicator_catalog_contract'],
  },
  pm25_anomalies: {
    name: 'PM2.5 statistical anomalies',
    domain: 'air',
    meaning: 'Records deviating from the series\' own robust baseline beyond the threshold.',
    inputs: [{ table: 'external_readings', variable: 'pm25', unit: 'ug/m3' }],
    unit: 'ug/m3',
    geo_scope: 'same as input',
    time_resolution: 'record',
    calculation: 'Modified z-score with median and 1.4826*MAD (seasonal residuals when >= 2 annual cycles exist); |z| >= 3.5.',
    required_completeness: '>= 8 valid records',
    limitations: ['Statistical outlier, not a verified pollution event.', 'No labelled anomalies: no accuracy claim.'],
    validation_tests: ['int-5-analytics.test.js: anomaly labelling and no-dispersion', 'test_analytics.py: test_anomaly_detection'],
  },
  source_completeness: {
    name: 'Source temporal completeness',
    domain: 'cross',
    meaning: 'Fraction of calendar buckets with at least one valid record between first and last record.',
    inputs: [{ table: 'external_readings', variable: 'any', unit: 'fraction' }],
    unit: 'fraction',
    geo_scope: 'same as input',
    time_resolution: 'chosen bucket',
    calculation: 'observed buckets / expected buckets at the chosen resolution.',
    required_completeness: 'not applicable (it is the measure)',
    limitations: ['Bucket presence is not within-bucket completeness.', 'Resolution choice changes the number by construction.'],
    validation_tests: ['int-5-analytics.test.js: coverage gap counting', 'test_analytics.py: test_coverage'],
  },
};

async function computeIndicator({ id, source, fieldId, from, to, resolution, indexType } = {}) {
  const def = INDICATORS[id];
  if (!def) {
    const e = new Error(`unknown indicator; choose one of ${Object.keys(INDICATORS).join(', ')}`);
    e.status = 400;
    throw e;
  }
  switch (id) {
    case 'pm25_daily_mean':
    case 'temperature_daily_mean':
      return timeseries({ source: source || (id.startsWith('pm25') ? 'sensor_community' : 'power'), variable: id.startsWith('pm25') ? 'pm25' : 'temperature', from, to, resolution: resolution || 'day' });
    case 'pm25_rolling_7d': {
      const r = await timeseries({ source: source || 'sensor_community', variable: 'pm25', from, to, resolution: resolution || 'day' });
      return { ...r, indicator: id, rolling_7d: r.buckets ? rollingWindow(r.buckets.map((b) => b.mean), 7) : null };
    }
    case 'precipitation_30d_sum': {
      const r = await timeseries({ source: source || 'power', variable: 'precipitation', from, to, resolution: 'day' });
      if (!r.buckets) return { ...r, indicator: id };
      const last30 = r.buckets.slice(-30);
      const completeness = last30.length / 30;
      const sum = last30.reduce((a, b) => a + b.sum, 0);
      if (completeness < 0.8) {
        return { ...r, indicator: id, value: null, status: 'insufficient_data', reason: `30-day sum needs >=80% daily coverage; have ${last30.length}/30 days`, partial_sum_lower_bound: round(sum) };
      }
      return { ...r, indicator: id, value: round(sum), unit: 'mm', method: 'extensive_sum_30d', partial_sum_lower_bound: round(sum) };
    }
    case 'ndvi_field_mean': {
      const r = await fetchFieldIndexSeries({ fieldId, indexType: indexType || 'NDVI', from, to });
      const gate = gateUnits(r.points, { variable: 'ndvi' });
      return analyticsResult({
        indicator: id, domain: 'agriculture', scope: scopeOf(r.points, { field_id: fieldId || null }), period: periodOf(r.points),
        value: gate.ok ? round(mean(gate.values.map((p) => p.value))) : null, unit: 'index', method: 'mean_usable_acquisitions',
        inputs: inputsOf([{ variable: 'NDVI', points: r.points }]),
        quality: { n: r.points.length, completeness: r.total ? r.points.length / r.total : 0, missing_frac: r.total ? r.excluded / r.total : 1 },
        limitations: [INDICATORS.ndvi_field_mean.limitations[0], `${r.excluded} observations excluded (null mean or valid pixel pct < ${r.min_valid_pct}).`],
        provenance: 'external_observation', status: r.points.length ? 'ok' : 'insufficient_data',
        reason: r.points.length ? undefined : 'no usable NDVI observations',
        evidence: evidenceOf(r.points, 'NDVI'),
      });
    }
    case 'ndvi_trend': {
      const r = await fetchFieldIndexSeries({ fieldId, indexType: indexType || 'NDVI', from, to });
      const points = r.points;
      if (points.length < MIN_TREND_N) {
        return insufficient({
          indicator: id, domain: 'agriculture', scope: scopeOf(points, { field_id: fieldId || null }), period: periodOf(points),
          unit: 'index/day', method: 'theil_sen_and_ols',
          inputs: inputsOf([{ variable: 'NDVI', points }]),
          quality: { n: points.length, completeness: r.total ? points.length / r.total : 0, missing_frac: r.total ? r.excluded / r.total : 1 },
          limitations: INDICATORS.ndvi_trend.limitations,
          reason: `needs >=${MIN_TREND_N} usable acquisitions; have ${points.length}`,
          evidence: evidenceOf(points, 'NDVI'),
        });
      }
      const ols = linearTrend(points);
      return {
        ...analyticsResult({
          indicator: id, domain: 'agriculture', scope: scopeOf(points, { field_id: fieldId || null }), period: periodOf(points),
          value: ols.slope, unit: 'index/day', method: 'ols_slope_per_day',
          inputs: inputsOf([{ variable: 'NDVI', points }]),
          quality: { n: points.length, completeness: r.total ? points.length / r.total : 0, missing_frac: r.total ? r.excluded / r.total : 1 },
          limitations: INDICATORS.ndvi_trend.limitations, provenance: 'derived', evidence: evidenceOf(points, 'NDVI'),
        }),
        ols, theil_sen: theilSen(points),
      };
    }
    case 'et_field_mean': {
      const r = await fetchWaporSeries({ fieldId, variable: 'aeti', from, to });
      return waporIndicator(id, 'water', 'aeti', 'mm/day', r, fieldId);
    }
    case 'soil_moisture_field_mean': {
      const r = await fetchWaporSeries({ fieldId, variable: 'rsm', from, to });
      return waporIndicator(id, 'land', 'rsm', '%', r, fieldId);
    }
    case 'pm25_anomalies': {
      const r = await anomalyAnalysis({ source: source || 'sensor_community', variable: 'pm25', from, to });
      return { ...r, indicator: id };
    }
    case 'source_completeness':
      return coverage({ source, variable: 'pm25', from, to, resolution });
    default: {
      const e = new Error(`indicator ${id} is catalogued but has no computation`);
      e.status = 501;
      throw e;
    }
  }
}

function waporIndicator(id, domain, variable, unit, r, fieldId) {
  const gate = gateUnits(r.points, { variable: variable === 'rsm' ? 'humidity' : 'aeti', targetUnit: unit });
  return {
    ...analyticsResult({
      indicator: id, domain, scope: scopeOf(r.points, { field_id: fieldId || null }), period: periodOf(r.points),
      value: gate.ok ? round(mean(gate.values.map((p) => p.value))) : null,
      unit, method: 'wapor_period_mean',
      inputs: inputsOf([{ variable, points: r.points }]),
      quality: { n: r.points.length, completeness: r.total ? r.points.length / r.total : 0, missing_frac: r.total ? r.excluded / r.total : 1 },
      limitations: ['WaPOR is a model-based remote-sensing product, not an in-situ measurement.', 'One value per period; short records cannot support trend or seasonal claims.'],
      provenance: 'external_observation',
      status: r.points.length ? 'ok' : 'insufficient_data',
      reason: r.points.length ? undefined : 'no WaPOR observations for this field/variable',
      evidence: evidenceOf(r.points, variable),
    }),
    periods: r.points.map((p) => ({ start: toNaiveIso(p.t), end: p.period_end ? toNaiveIso(p.period_end) : null, value: p.value, unit: p.unit })),
  };
}

// ---------------------------------------------------------------------------
// Availability
// ---------------------------------------------------------------------------

async function listAvailability() {
  const records = await fetchExternalRecords({ includeSimulated: true, limit: MAX_SERIES_ROWS });
  const bySource = new Map();
  for (const r of records) {
    if (!bySource.has(r.source_type)) bySource.set(r.source_type, []);
    bySource.get(r.source_type).push(r);
  }
  const sources = [];
  for (const [source, recs] of [...bySource.entries()].sort()) {
    const vars = new Map();
    for (const r of recs) {
      for (const [variable, v] of Object.entries(r.parameters)) {
        if (!finite(v.value)) continue;
        if (!vars.has(variable)) vars.set(variable, []);
        vars.get(variable).push({ t: r.t, value: v.value, unit: v.unit || '' });
      }
    }
    sources.push({
      source_type: source,
      records: recs.length,
      simulated: recs.filter((r) => r.is_simulated).length,
      provenance: [...new Set(recs.map((r) => r.provenance))].sort(),
      scopes: [...new Set(recs.map((r) => r.geo_scope))].sort(),
      first_at: toNaiveIso(recs[0].t),
      last_at: toNaiveIso(recs[recs.length - 1].t),
      variables: [...vars.entries()].sort().map(([variable, pts]) => {
        const gate = gateUnits(pts, { variable });
        return {
          variable,
          n: pts.length,
          unit: gate.ok ? gate.unit : (pts[0].unit || ''),
          dimension: normalizeUnit(pts[0].unit).dimension,
          gate: gate.ok ? 'ok' : gate.reason,
          distinct_values: new Set(pts.map((p) => p.value)).size,
          min: round(Math.min(...pts.map((p) => p.value))),
          max: round(Math.max(...pts.map((p) => p.value))),
        };
      }),
    });
  }
  const agri = await pool.query(`
    SELECT
      (SELECT COUNT(*)::int FROM agri_fields) AS fields,
      (SELECT COUNT(*)::int FROM agri_field_index_observations) AS index_obs,
      (SELECT COUNT(*)::int FROM agri_wapor_observations) AS wapor_obs,
      (SELECT COUNT(*)::int FROM agri_satellite_acquisitions) AS acquisitions`);
  const devices = await pool.query(`
    SELECT device_id, COUNT(*)::int AS readings,
           MIN(COALESCE(observed_at, recorded_at)) AS first_at,
           MAX(COALESCE(observed_at, recorded_at)) AS last_at,
           array_agg(DISTINCT provenance) AS provenance
    FROM device_readings GROUP BY device_id ORDER BY device_id`);
  return {
    kind: 'availability',
    sources,
    agriculture: agri.rows[0],
    devices: devices.rows,
    limitations: [
      'Availability counts stored records; it does not certify that a provider is currently reachable.',
      'A regional source with one coordinate covers an area; counts are records, not independent spatial samples.',
      'Constant series (distinct_values = 1) cannot support correlation or anomaly baselines.',
      METHOD_NOTES.timestamps,
    ],
    computed_at: new Date().toISOString(),
    analytics_version: ANALYTICS_VERSION,
  };
}

// ---------------------------------------------------------------------------
// Typed API contract (JSON schema, documented for the frontend)
// ---------------------------------------------------------------------------

const CONTRACT = {
  $id: 'pern://environmental-analytics/contract',
  version: ANALYTICS_VERSION,
  description:
    'Read-only environmental analytics. Scientific endpoints return AnalyticsResult (docs/intelligence/CONTRACTS.md). Exploration endpoints return documented summary envelopes. No endpoint lets the frontend recompute authoritative science.',
  transport: { format: 'application/json', errors: { shape: { error: 'string', detail: 'string?' }, statuses: [400, 404, 500] } },
  common_fields: {
    limitation_policy: 'Every numeric result lists limitations; every association states that correlation is not causation.',
    evidence_policy: 'Payloads carry table + id range + bounded sample so the UI can open underlying records.',
    null_policy: 'value is null whenever status is not "ok"; a number is never returned for incompatible inputs.',
  },
  schemas: {
    AnalyticsResult: {
      type: 'object',
      required: ['indicator', 'domain', 'scope', 'period', 'value', 'unit', 'method', 'inputs', 'quality', 'limitations', 'computed_at', 'provenance'],
      properties: {
        indicator: { type: 'string' },
        domain: { enum: ['air', 'weather', 'land', 'water', 'agriculture', 'cross'] },
        scope: {
          type: 'object',
          properties: { field_id: { type: ['string', 'null'] }, bbox: { type: ['object', 'null'] }, lat: { type: ['number', 'null'] }, lon: { type: ['number', 'null'] } },
        },
        period: { type: 'object', properties: { start: { type: ['string', 'null'] }, end: { type: ['string', 'null'] } } },
        value: { type: ['number', 'null'], description: 'null unless status == ok' },
        unit: { type: 'string' },
        method: { type: 'string' },
        inputs: { type: 'array', items: { type: 'object', properties: { source_type: { type: 'string' }, variable: { type: 'string' }, n: { type: 'integer' }, table: { type: ['string', 'null'] }, first_at: { type: ['string', 'null'] }, last_at: { type: ['string', 'null'] }, id_range: { type: ['array', 'null'] } } } },
        quality: { type: 'object', properties: { n: { type: 'integer' }, completeness: { type: 'number' }, missing_frac: { type: 'number' } } },
        limitations: { type: 'array', items: { type: 'string' } },
        computed_at: { type: 'string' },
        provenance: { enum: ['measured', 'external_observation', 'derived', 'model', 'unknown'] },
        status: { enum: ['ok', 'insufficient_data', 'incompatible', 'no_dispersion'] },
        reason: { type: 'string' },
        evidence: {
          type: ['object', 'null'],
          properties: { table: { type: 'string' }, count: { type: 'integer' }, id_min: {}, id_max: {}, sample: { type: 'array' }, sample_note: { type: 'string' } },
        },
        analytics_version: { type: 'string' },
      },
    },
    ExplorationResult: {
      type: 'object',
      required: ['kind', 'computed_at'],
      properties: {
        kind: { enum: ['availability', 'geography', 'temporal_overlay', 'scope_summary', 'region_comparison', 'insight', 'change_detection', 'missing_data_analysis', 'environmental_analytics_brief'] },
        groups: { type: 'array' },
        comparisons: { type: 'array' },
        rows: { type: 'array' },
        limitations: { type: 'array', items: { type: 'string' } },
        evidence: { type: ['object', 'null'] },
        computed_at: { type: 'string' },
      },
    },
  },
  endpoints: [
    { method: 'GET', path: '/api/environmental-analytics/contract', description: 'This contract.' },
    { method: 'GET', path: '/api/environmental-analytics/indicators', description: 'Indicator definitions with meaning, inputs, units, scope, resolution, calculation, completeness, limitations, validation tests.' },
    { method: 'GET', path: '/api/environmental-analytics/availability', response: 'Availability envelope', params: {} },
    { method: 'GET', path: '/api/environmental-analytics/timeseries', response: 'AnalyticsResult + buckets + coverage', params: { source: 'external source_type', variable: 'parameter key', from: 'ISO?', to: 'ISO?', resolution: 'hour|day|week|month?', bbox: 'minLng,minLat,maxLng,maxLat?', station: 'station id/name?' } },
    { method: 'GET', path: '/api/environmental-analytics/trend', response: 'AnalyticsResult + ols + theil_sen', params: { source: 'required', variable: 'required', from: 'ISO?', to: 'ISO?', resolution: '?' } },
    { method: 'GET', path: '/api/environmental-analytics/seasonal', response: 'AnalyticsResult + seasonal', params: { source: 'required', variable: 'required' } },
    { method: 'GET', path: '/api/environmental-analytics/distribution', response: 'AnalyticsResult + distribution', params: { source: 'required', variable: 'required', from: '?', to: '?' } },
    { method: 'GET', path: '/api/environmental-analytics/coverage', response: 'AnalyticsResult + coverage', params: { source: 'required', variable: 'required', resolution: '?' } },
    { method: 'GET', path: '/api/environmental-analytics/compare', response: 'AnalyticsResult + period_a + period_b + welch', params: { source: 'required', variable: 'required', window_days: '?', reference: 'previous_period|same_period_last_year', period_a_from: '?', period_a_to: '?', period_b_from: '?', period_b_to: '?' } },
    { method: 'GET', path: '/api/environmental-analytics/geography', response: 'Geography exploration envelope', params: { source: '?', variable: 'required', from: '?', to: '?' } },
    { method: 'GET', path: '/api/environmental-analytics/overlay', response: 'Temporal overlay envelope', params: { variable: 'required', sources: 'comma list?', resolution: '?' } },
    { method: 'GET', path: '/api/environmental-analytics/regions', response: 'Region comparison envelope', params: { variable: 'required', source: '?', regions: 'name:minLng,minLat,maxLng,maxLat;...' } },
    { method: 'GET', path: '/api/environmental-analytics/explore', response: 'Scope summary envelope', params: { bbox: '?', from: '?', to: '?', sources: 'comma list?' } },
    { method: 'GET', path: '/api/environmental-analytics/cross-domain', response: 'AnalyticsResult + comparison', params: { pair: 'air_quality_weather|air_quality_humidity|temperature_vegetation|precipitation_vegetation|soil_vegetation|water_flux_field_conditions|sensor_vs_regional_model', from: '?', to: '?', field_id: '?', allow_cross_scale: 'true|false (default false)', resolution: '?' } },
    { method: 'GET', path: '/api/environmental-analytics/anomalies', response: 'AnalyticsResult + detection', params: { source: 'required', variable: 'required', from: '?', to: '?', threshold: '? (default 3.5)' } },
    { method: 'GET', path: '/api/environmental-analytics/indicator/:id', response: 'AnalyticsResult', params: { source: '?', field_id: '?', from: '?', to: '?' } },
    { method: 'GET', path: '/api/environmental-analytics/regional-trend', response: 'AnalyticsResult', params: { source: 'required', variable: 'required', bbox: 'required', from: '?', to: '?' } },
    { method: 'GET', path: '/api/environmental-analytics/change-detection', response: 'AnalyticsResult + strata (Pettitt per station/location stratum) + anomaly_runs + findings', params: { source: 'required', variable: 'required', from: '?', to: '?', resolution: 'hour|day|week|month? (default day)', station: '?', bbox: '?' } },
    { method: 'GET', path: '/api/environmental-analytics/insight', response: 'Insight envelope: findings[] (each with statement, method, n, unit, status, evidence refs, limitations) + components (trend/distribution/comparison/seasonal/anomalies/change_detection/missing_data/geography)', params: { source: 'required', variable: 'required', from: '?', to: '?', resolution: '?', window_days: '? (default 14)', reference: 'previous_period|same_period_last_year?', station: '?', bbox: '?' } },
    { method: 'GET', path: '/api/environmental-analytics/missing-data', response: 'Missing-data envelope: kind=missing_data_analysis, completeness/gaps/longest_gap/cadence, invalid+undated counts, limitations, evidence', params: { source: 'required', variable: 'required', from: '?', to: '?', resolution: 'hour|day|week|month? (default day)', station: '?', bbox: '?' } },
    { method: 'GET', path: '/api/environmental-analytics/brief', response: 'Brief envelope: kind=environmental_analytics_brief, main_findings (status ok) + supporting_findings, change_detection summary (per-stratum Pettitt + detected count), missing_data summary, causal_claim=false; no calculation beyond the insight pack', params: { source: 'required', variable: 'required', from: '?', to: '?', resolution: '?', window_days: '? (default 14)', reference: 'previous_period|same_period_last_year?', station: '?', bbox: '?' } },
  ],
};

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

module.exports = {
  ANALYTICS_VERSION,
  METHOD_NOTES,
  INDICATORS,
  CROSS_DOMAIN_PAIRS,
  CONTRACT,
  RESOLUTIONS,
  MIN_DISTRIBUTION_N,
  MIN_TREND_N,
  MIN_CORR_PAIRS,
  MIN_SEASONAL_SPAN_MONTHS,
  ANOMALY_Z_THRESHOLD,
  // math
  round, mean, median, quantile, sd, mad, skewness,
  linearTrend, theilSen, pearson, spearman, fisherCI, correlationPValue,
  welchTTest, hedgesG, studentTTwoSidedP, betai,
  mannWhitneyU, normalTwoSidedP, pettittChangePoint, detectAnomalyRuns,
  MIN_CHANGE_BUCKETS, MIN_CHANGE_SEGMENT, stratifyPoints, stratumKeyOf,
  distributionStats, aggregateBuckets, rollingWindow, coverageStats,
  alignSeries, correlateSeries, seasonalProfile, detectAnomalies,
  // units/time
  normalizeUnit, convertUnit, gateUnits, VARIABLE_DIMENSIONS,
  parseTs, toNaiveIso, toSqlNaive, bucketKey, nextBucket, enumerateBuckets, inferResolution, normalizeResolution,
  // data access + operations
  fetchExternalRecords, fetchExternalSeries, seriesFromRecords,
  fetchFieldIndexSeries, fetchWaporSeries, fetchDeviceSeries,
  timeseries, trend, seasonal, distribution, coverage, historicalComparison, anomalyAnalysis,
  changeDetectionAnalysis, insightAnalysis, formatEnvironmentalAnalyticsBrief, environmentalBriefAnalysis,
  geographicSummary, temporalOverlay, regionalTrend, compareRegions, exploreScope,
  crossDomainAnalysis, computeIndicator, listAvailability,
  analyticsResult, evidenceOf, inputsOf, scopeOf, periodOf,
};
