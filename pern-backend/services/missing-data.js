// Missing-data analysis over an evidence series.
//
// Distinguishes three different kinds of "missing":
//   - absent bucket: no record at all for a calendar bucket (provider outage,
//     scheduled non-observation, filtering - the cause is NOT observable);
//   - present but invalid sample: a record exists but carries no finite value;
//   - undated entry: a record that cannot be placed on the time axis at all.
//
// It also reports gap runs and the delivered sampling cadence, because
// completeness alone is misleading when the cadence is irregular (a series
// with one record per week is "complete" at week resolution but carries much
// less information than an hourly one).
//
// Pure and deterministic: no database access. The Python twin lives in
// pern-ai/app/analytics/missing_data.py and both are locked to the same
// fixtures so they cannot drift silently.

const analytics = require('./environmental-analytics');

const BUCKET_MS = { hour: 3600000, day: 86400000, week: 604800000, month: null };

const LIMITATIONS = [
  'Completeness counts calendar buckets with at least one valid record; it says nothing about within-bucket sampling density.',
  'An absent bucket can mean a provider outage, a scheduled non-observation (e.g. cloud-masked satellite pixels) or a filtering decision: absence of a record is not by itself evidence of a missing measurement.',
  'Gaps are bounded by the first and last valid record; missingness before the first or after the last record is not observable from this series.',
  'Cadence is estimated from delivered timestamps; irregular delivery weakens any fixed-resolution interpretation.',
];

function isFiniteValue(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function gapRuns(expected, present) {
  const gaps = [];
  let start = null;
  let len = 0;
  for (let i = 0; i < expected.length; i++) {
    if (!present.has(expected[i])) {
      if (start === null) start = i;
      len++;
    } else if (start !== null) {
      gaps.push({ start: expected[start], end: expected[i - 1], buckets: len });
      start = null;
      len = 0;
    }
  }
  if (start !== null) gaps.push({ start: expected[start], end: expected[expected.length - 1], buckets: len });
  return gaps;
}

function cadenceProfile(stamps, resolution) {
  const diffs = [];
  for (let i = 1; i < stamps.length; i++) diffs.push(stamps[i] - stamps[i - 1]);
  if (diffs.length < 2) {
    return {
      status: 'insufficient_data',
      reason: 'cadence needs at least 3 distinct timestamps',
      median_ms: null, p25_ms: null, p75_ms: null, dispersion: null,
      regularity: 'unknown', bucket_span: null,
    };
  }
  const sorted = diffs.slice().sort((a, b) => a - b);
  const med = analytics.median(sorted);
  const p25 = analytics.quantile(sorted, 0.25);
  const p75 = analytics.quantile(sorted, 0.75);
  const dispersion = med > 0 ? (p75 - p25) / med : null;
  const bucketMs = BUCKET_MS[resolution];
  return {
    status: 'ok',
    median_ms: med,
    p25_ms: p25,
    p75_ms: p75,
    dispersion: dispersion === null ? null : analytics.round(dispersion, 4),
    // Robust IQR/median dispersion: <= 0.5 behaves like a regular cadence,
    // beyond that the delivered sampling is not a fixed interval.
    regularity: dispersion === null ? 'unknown'
      : dispersion <= 0.5 ? 'regular'
        : dispersion <= 1.5 ? 'moderately_irregular' : 'irregular',
    bucket_span: bucketMs && med > 0 ? analytics.round(med / bucketMs, 4) : null,
  };
}

/**
 * Analyze missingness of a series.
 * @param {Array<{t: Date|string, value: number|null}>} points
 * @param {string} resolution hour|day|week|month (default day)
 */
function analyzeMissingData(points, resolution = 'day') {
  const res = analytics.normalizeResolution(resolution, 'day');
  const valid = [];
  const invalid = [];
  let undated = 0;
  for (const p of Array.isArray(points) ? points : []) {
    const t = analytics.parseTs(p && p.t);
    if (!t) { undated++; continue; }
    if (!isFiniteValue(p.value)) { invalid.push({ t: t.toISOString(), value: p.value === undefined ? null : p.value }); continue; }
    valid.push({ t, value: p.value });
  }
  valid.sort((a, b) => a.t - b.t || a.value - b.value);

  const base = {
    resolution: res,
    n_input: Array.isArray(points) ? points.length : 0,
    n_valid: valid.length,
    n_invalid: invalid.length,
    n_undated: undated,
    invalid_samples: invalid.slice(0, 20),
  };

  if (!valid.length) {
    return {
      ...base,
      status: 'no_data',
      first_bucket: null,
      last_bucket: null,
      expected_buckets: 0,
      observed_buckets: 0,
      completeness: 0,
      missing_frac: 1,
      gaps: [],
      gap_count: 0,
      longest_gap: null,
      duplicate_timestamps: 0,
      cadence: cadenceProfile([], res),
      limitations: LIMITATIONS,
    };
  }

  const keys = [...new Set(valid.map((p) => analytics.bucketKey(p.t, res)))].sort();
  const expected = analytics.enumerateBuckets(keys[0], keys[keys.length - 1], res);
  const present = new Set(keys);
  const gaps = gapRuns(expected, present);
  const longestGap = gaps.reduce((best, g) => (!best || g.buckets > best.buckets ? g : best), null);
  const expectedBuckets = expected.length;
  const completeness = expectedBuckets ? keys.length / expectedBuckets : 0;

  const stamps = [...new Set(valid.map((p) => p.t.getTime()))].sort((a, b) => a - b);
  const duplicateTimestamps = valid.length - stamps.length;
  const limitations = LIMITATIONS.slice();
  if (duplicateTimestamps > 0) {
    limitations.push('Duplicate timestamps are counted once for coverage; they can over-weight one bucket in value-based statistics.');
  }
  if (invalid.length) {
    limitations.push('Records with a non-finite value are reported separately and excluded from coverage; they are not silently treated as absent.');
  }

  return {
    ...base,
    status: valid.length === 1 ? 'single_point' : 'ok',
    first_bucket: keys[0],
    last_bucket: keys[keys.length - 1],
    expected_buckets: expectedBuckets,
    observed_buckets: keys.length,
    completeness: analytics.round(completeness),
    missing_frac: analytics.round(1 - completeness),
    gaps: gaps.slice(0, 50),
    gap_count: gaps.length,
    longest_gap: longestGap,
    duplicate_timestamps: duplicateTimestamps,
    cadence: cadenceProfile(stamps, res),
    limitations,
  };
}

module.exports = { analyzeMissingData, BUCKET_MS, LIMITATIONS };
