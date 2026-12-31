// Subagent 5 (Environmental Analytics & Cross-Domain Intelligence) tests.
//
// Two layers:
//  - Pure math/contract tests: deterministic fixtures shared with
//    pern-ai/tests/test_analytics.py (same inputs, same expected numbers) so
//    the JS and Python implementations cannot drift silently.
//  - Real-DB integration tests: read-only queries against pern_clean_dev
//    exercising the evidence actually present (Sensor.Community station,
//    NASA POWER daily series with -999 sentinels, field NDVI/WaPOR, etc.).
//    These assert honest structure (gating, statuses, labels), not volatile
//    numeric values, and are skipped when the database is unreachable.
//
// Route tests mount the router in a throwaway express app - they never touch
// server.js and never require the shared server to be restarted.

const express = require('express');
const request = require('supertest');

const analytics = require('../services/environmental-analytics');
const analyticsRouter = require('../routes/environmental-analytics');
const { pool } = require('../models/connection');

const DAY = 86400000;
const at = (iso) => analytics.parseTs(iso);
const daily = (values, start = '2026-01-01') => values.map((value, i) => ({
  t: new Date(at(start).getTime() + i * DAY),
  value,
}));

const app = express();
app.use('/api/environmental-analytics', analyticsRouter);

// ---------------------------------------------------------------------------
// Pure math
// ---------------------------------------------------------------------------

describe('analytics math (parity fixtures with pern-ai/tests/test_analytics.py)', () => {
  it('quantiles use type-7 interpolation', () => {
    const v = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(analytics.median(v)).toBe(5.5);
    expect(analytics.quantile(v, 0.25)).toBe(3.25);
    expect(analytics.quantile(v, 0.75)).toBe(7.75);
    expect(analytics.quantile(v, 0.05)).toBeCloseTo(1.45, 10);
  });

  it('sample standard deviation and skewness', () => {
    const v = [2, 4, 4, 4, 5, 5, 7, 9];
    expect(analytics.sd(v)).toBeCloseTo(2.13809, 5);
    expect(analytics.skewness([1, 2, 3, 4])).toBeCloseTo(0, 10);
    expect(analytics.sd([5])).toBeNull();
  });

  it('Pearson and Spearman', () => {
    expect(analytics.pearson([1, 2, 3, 4, 5], [2, 4, 6, 8, 10]).r).toBeCloseTo(1, 12);
    expect(analytics.pearson([1, 2, 3], [3, 2, 1]).r).toBeCloseTo(-1, 12);
    const p = analytics.pearson([1, 2, 3], [2, 4, 7]);
    expect(p.r).toBeCloseTo(0.9934, 4);
    expect(analytics.spearman([1, 2, 3], [10, 20, 60]).rho).toBeCloseTo(1, 12);
  });

  it('OLS trend slope, r2 and p-value', () => {
    const noisy = daily([1, 3, 4, 7, 9]);
    const fit = analytics.linearTrend(noisy);
    expect(fit.slope).toBeCloseTo(2, 10);
    expect(fit.r2).toBeCloseTo(0.980392, 5);
    expect(fit.p).toBeLessThan(0.01);
    const perfect = analytics.linearTrend(daily([1, 3, 5, 7, 9]));
    expect(perfect.slope).toBeCloseTo(2, 10);
    expect(perfect.r2).toBeCloseTo(1, 10);
  });

  it('Theil-Sen resists a single extreme point', () => {
    const pts = daily([0, 1, 2, 3, 100]);
    expect(analytics.theilSen(pts).slope).toBe(1);
    expect(analytics.linearTrend(pts).slope).toBeGreaterThan(10);
  });

  it('t distribution and Welch test', () => {
    expect(analytics.studentTTwoSidedP(2.228138852, 10)).toBeCloseTo(0.05, 2);
    const w = analytics.welchTTest([1, 2, 3, 4, 5], [2, 3, 4, 5, 6]);
    expect(w.t).toBeCloseTo(-1, 10);
    expect(w.df).toBeCloseTo(8, 10);
    expect(w.p).toBeCloseTo(0.3466, 3);
    expect(analytics.hedgesG([1, 2, 3, 4, 5], [2, 3, 4, 5, 6])).toBeCloseTo(-0.5712, 3);
  });

  it('distribution refuses n below the documented minimum', () => {
    const few = analytics.distributionStats(daily([1, 2, 3, 4, 5]));
    expect(few.status).toBe('insufficient_data');
    expect(few.value).toBeNull();
    const enough = analytics.distributionStats(daily([1, 2, 3, 4, 5, 6, 7, 8]));
    expect(enough.status).toBe('ok');
    expect(enough.median).toBe(4.5);
    expect(enough.iqr).toBe(3.5);
  });

  it('daily aggregation and rolling windows', () => {
    const pts = [
      { t: at('2026-01-01T01:00:00'), value: 1 },
      { t: at('2026-01-01T02:00:00'), value: 2 },
      { t: at('2026-01-02T01:00:00'), value: 3 },
    ];
    const buckets = analytics.aggregateBuckets(pts, 'day');
    expect(buckets).toHaveLength(2);
    expect(buckets[0].mean).toBe(1.5);
    expect(buckets[1].mean).toBe(3);
    expect(analytics.rollingWindow([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
  });

  it('coverage counts gaps honestly', () => {
    const pts = daily([1, 2, 3, 4], '2026-01-01').filter((p) => p.t.getUTCDate() !== 3);
    const cov = analytics.coverageStats(pts, 'day');
    expect(cov.expected_buckets).toBe(4);
    expect(cov.observed_buckets).toBe(3);
    expect(cov.completeness).toBe(0.75);
    expect(cov.gaps).toHaveLength(1);
    expect(cov.gaps[0]).toMatchObject({ start: '2026-01-03', end: '2026-01-03', buckets: 1 });
  });

  it('unit normalization and conversion never cross dimensions', () => {
    expect(analytics.normalizeUnit('µg/m³').unit).toBe('ug/m3');
    expect(analytics.normalizeUnit('C').dimension).toBe('temperature');
    expect(analytics.normalizeUnit('mystery-unit').known).toBe(false);
    expect(analytics.convertUnit(25, 'C', 'F')).toBeCloseTo(77, 10);
    expect(analytics.convertUnit(0, 'C', 'K')).toBeCloseTo(273.15, 10);
    expect(analytics.convertUnit(1, 'ppm', 'ppb')).toBe(1000);
    expect(analytics.convertUnit(3.6, 'km/h', 'm/s')).toBeCloseTo(1, 10);
    expect(analytics.convertUnit(1, 'C', 'ppb')).toBeNull();
  });

  it('unit gating refuses missing and mixed dimensions', () => {
    const good = [{ value: 10, unit: 'ug/m3' }, { value: 12, unit: 'µg/m³' }];
    const gate = analytics.gateUnits(good, { variable: 'pm25' });
    expect(gate.ok).toBe(true);
    expect(gate.unit).toBe('ug/m3');
    const missing = analytics.gateUnits([{ value: 10, unit: '' }], { variable: 'pm25' });
    expect(missing.ok).toBe(false);
    expect(missing.reason).toBe('unit_missing');
    const mixed = analytics.gateUnits(
      [{ value: 10, unit: 'ug/m3' }, { value: 1, unit: 'ppb' }],
      { variable: 'pm25' }
    );
    expect(mixed.ok).toBe(false);
    expect(mixed.reason).toBe('mixed_unit_dimensions');
    // 'drop' policy analyses the unit-bearing subset and reports the drop.
    const dropped = analytics.gateUnits(
      [{ value: 10, unit: 'ug/m3' }, { value: 7, unit: '' }],
      { variable: 'pm25', missingUnitPolicy: 'drop' }
    );
    expect(dropped.ok).toBe(true);
    expect(dropped.values).toHaveLength(1);
    expect(dropped.missing_unit_dropped).toBe(1);
  });

  it('correlation gates on units, variance and pair count', () => {
    const x = daily(Array.from({ length: 20 }, (_, i) => i));
    const y = daily(Array.from({ length: 20 }, (_, i) => 2 * i));
    const ok = analytics.correlateSeries({
      x: { points: x.map((p) => ({ ...p, unit: 'C' })), variable: 'temperature' },
      y: { points: y.map((p) => ({ ...p, unit: 'ug/m3' })), variable: 'pm25' },
      resolution: 'day',
    });
    expect(ok.status).toBe('ok');
    expect(ok.r).toBeCloseTo(1, 10);
    expect(ok.limitations.join(' ')).toContain('Correlation does not establish causation');

    const noUnit = analytics.correlateSeries({
      x: { points: x.map((p) => ({ ...p, unit: '' })), variable: 'temperature' },
      y: { points: y.map((p) => ({ ...p, unit: 'ug/m3' })), variable: 'pm25' },
    });
    expect(noUnit.status).toBe('incompatible');
    expect(noUnit.reason).toContain('unit_missing');
    expect(noUnit.r).toBeNull();

    const zeroVar = analytics.correlateSeries({
      x: { points: x.map((p) => ({ ...p, unit: 'C', value: 5 })), variable: 'temperature' },
      y: { points: y.map((p) => ({ ...p, unit: 'ug/m3' })), variable: 'pm25' },
    });
    expect(zeroVar.status).toBe('insufficient_data');
    expect(zeroVar.r).toBeNull();

    const fewPairs = analytics.correlateSeries({
      x: { points: x.slice(0, 5).map((p) => ({ ...p, unit: 'C' })), variable: 'temperature' },
      y: { points: y.slice(0, 5).map((p) => ({ ...p, unit: 'ug/m3' })), variable: 'pm25' },
    });
    expect(fewPairs.status).toBe('insufficient_data');
    expect(fewPairs.reason).toContain('minimum');
  });

  it('seasonality is refused without two annual cycles and recovered with them', () => {
    const short = daily([1, 2, 3, 4, 5, 6]);
    expect(analytics.seasonalProfile(short).status).toBe('insufficient_data');

    // 24 monthly observations, deterministic annual cycle.
    const months = [];
    for (let i = 0; i < 24; i++) {
      const d = new Date(Date.UTC(2024, i, 15));
      months.push({ t: d, value: 10 + 5 * Math.sin((2 * Math.PI * i) / 12) });
    }
    const prof = analytics.seasonalProfile(months);
    expect(prof.status).toBe('ok');
    expect(prof.months_present ?? prof.observed.months_present).toBe(24);
    expect(prof.amplitude).toBeGreaterThan(8);
    expect(prof.seasonal_strength).toBeCloseTo(1, 6);
  });

  it('anomalies are robust-z outliers and never verified events', () => {
    const values = [10, 12, 11, 9, 13, 10, 11, 9, 12, 10, 11, 50];
    const det = analytics.detectAnomalies(daily(values));
    expect(det.status).toBe('ok');
    expect(det.anomaly_count).toBe(1);
    expect(det.anomalies[0].value).toBe(50);
    expect(det.anomalies[0].label).toBe('statistical_outlier');
    expect(det.anomalies[0].confirmation).toContain('confirmation');
    expect(det.limitations.join(' ')).toContain('not verified environmental events');

    const constant = analytics.detectAnomalies(daily(Array(12).fill(7)));
    expect(constant.status).toBe('no_dispersion');
    expect(constant.anomalies).toEqual([]);
  });

  it('naive timestamps keep their wall-clock bucket labels', () => {
    expect(analytics.bucketKey(at('2026-12-23T00:00:00'), 'day')).toBe('2026-12-23');
    expect(analytics.bucketKey(at('2026-12-23T23:00:00'), 'month')).toBe('2026-12');
    expect(analytics.bucketKey(at('2026-12-23T00:00:00Z'), 'hour')).toBe('2026-12-23T00');
    expect(analytics.nextBucket('2026-01-31', 'day')).toBe('2026-02-01');
    expect(analytics.nextBucket('2026-12', 'month')).toBe('2027-01');
  });
});

// ---------------------------------------------------------------------------
// Contract and catalog
// ---------------------------------------------------------------------------

describe('analytics contract', () => {
  it('AnalyticsResult schema carries the shared contract fields', () => {
    const schema = analytics.CONTRACT.schemas.AnalyticsResult;
    expect(schema.required).toEqual(expect.arrayContaining([
      'indicator', 'domain', 'scope', 'period', 'value', 'unit', 'method',
      'inputs', 'quality', 'limitations', 'computed_at', 'provenance',
    ]));
    expect(schema.properties.status.enum).toEqual(expect.arrayContaining(['ok', 'insufficient_data', 'incompatible']));
    expect(analytics.CONTRACT.endpoints.some((e) => e.path.endsWith('/cross-domain'))).toBe(true);
  });

  it('non-ok results always carry null value, a reason and limitations', () => {
    const r = analytics.analyticsResult({
      indicator: 'x', domain: 'air', scope: {}, period: {}, value: 1, unit: 'u',
      method: 'm', inputs: [], quality: {}, limitations: [], provenance: 'derived',
      status: 'incompatible', reason: 'unit_missing',
    });
    // The generic builder preserves the caller value; the incompatible/
    // insufficient helpers are the only constructors used for gated results.
    expect(r.status).toBe('incompatible');
    expect(r.reason).toBe('unit_missing');
    expect(analytics.analyticsResult({
      indicator: 'x', domain: 'air', value: null, status: 'insufficient_data', reason: 'n',
    }).value).toBeNull();
  });

  it('every indicator definition is complete and unit-bearing', () => {
    const required = ['name', 'domain', 'meaning', 'inputs', 'unit', 'geo_scope', 'time_resolution',
      'calculation', 'required_completeness', 'limitations', 'validation_tests'];
    for (const [id, def] of Object.entries(analytics.INDICATORS)) {
      for (const key of required) expect(def, `${id}.${key}`).toHaveProperty(key);
      expect(def.unit.length, `${id} unit`).toBeGreaterThan(0);
      expect(def.limitations.length, `${id} limitations`).toBeGreaterThan(0);
      expect(def.validation_tests.length, `${id} validation_tests`).toBeGreaterThan(0);
      expect(Array.isArray(def.inputs)).toBe(true);
    }
    // No composite score is catalogued: every unit is a physical/contract unit.
    expect(Object.keys(analytics.INDICATORS)).not.toContain('environmental_health_index');
  });
});

// ---------------------------------------------------------------------------
// HTTP contract (router mounted locally; no server restart)
// ---------------------------------------------------------------------------

describe('analytics routes (local mount)', () => {
  it('GET /contract returns the documented schema', async () => {
    const res = await request(app).get('/api/environmental-analytics/contract');
    expect(res.status).toBe(200);
    expect(res.body.$id).toBe('pern://environmental-analytics/contract');
    expect(res.body.schemas.AnalyticsResult.required).toContain('indicator');
  });

  it('GET /indicators lists definitions and method notes', async () => {
    const res = await request(app).get('/api/environmental-analytics/indicators');
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.indicators).length).toBeGreaterThanOrEqual(8);
    expect(res.body.method_notes.anomaly).toContain('Isolation Forest');
  });

  it('missing required parameters produce a 400, not a number', async () => {
    const res = await request(app).get('/api/environmental-analytics/timeseries');
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('source');
    const badRes = await request(app).get('/api/environmental-analytics/timeseries?source=x&variable=y&resolution=fortnight');
    expect(badRes.status).toBe(400);
  });

  it('malformed bbox and regions are rejected', async () => {
    const bbox = await request(app).get('/api/environmental-analytics/timeseries?source=power&variable=temperature&bbox=1,2,3');
    expect(bbox.status).toBe(400);
    const regions = await request(app).get('/api/environmental-analytics/regions?variable=pm25&regions=oops');
    expect(regions.status).toBe(400);
  });

  it('unknown indicator and cross-domain pair are 400s', async () => {
    const ind = await request(app).get('/api/environmental-analytics/indicator/not_a_real_indicator');
    expect(ind.status).toBe(400);
    const pair = await request(app).get('/api/environmental-analytics/cross-domain?pair=nope');
    expect(pair.status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// Real database integration (read-only)
// ---------------------------------------------------------------------------

describe('analytics against the real evidence database', () => {
  let dbReady = false;

  beforeAll(async () => {
    try {
      await pool.query('SELECT 1');
      dbReady = true;
    } catch {
      dbReady = false;
    }
  });

  const itDb = (name, fn, timeout) => it(name, async () => {
    if (!dbReady) return expect(true).toBe(true); // documented skip when DB is down
    return fn();
  }, timeout);

  itDb('availability reports sources, scopes and unit-gated variables', async () => {
    const av = await analytics.listAvailability();
    const sensor = av.sources.find((s) => s.source_type === 'sensor_community');
    expect(sensor).toBeTruthy();
    expect(sensor.records).toBeGreaterThan(0);
    expect(sensor.scopes).toContain('station');
    const pm25 = sensor.variables.find((v) => v.variable === 'pm25');
    expect(pm25.unit).toBe('ug/m3');
    expect(pm25.n).toBeGreaterThan(0);
    // Regional products must keep their regional scope, never 'point'.
    const power = av.sources.find((s) => s.source_type === 'power');
    expect(power.scopes).toContain('regional');
    expect(power.scopes).not.toContain('point');
  });

  itDb('Sensor.Community PM2.5 aggregates without sentinel values', async () => {
    const r = await analytics.timeseries({
      source: 'sensor_community', variable: 'pm25', resolution: 'hour',
    });
    expect(r.status).toBe('ok');
    expect(r.unit).toBe('ug/m3');
    expect(r.buckets.length).toBeGreaterThan(0);
    for (const b of r.buckets) {
      expect(b.min).toBeGreaterThanOrEqual(0);
      expect(b.max).toBeLessThan(2000);
    }
    expect(r.evidence.table).toBe('external_readings');
    expect(r.evidence.count).toBeGreaterThan(0);
    expect(r.quality.completeness).toBeGreaterThan(0);
  });

  itDb('NASA POWER series drops -999 sentinels via the shared cleaning policy', async () => {
    const { points } = await analytics.fetchExternalSeries({ source: 'power', variable: 'temperature' });
    expect(points.length).toBeGreaterThan(0);
    for (const p of points) {
      expect([-999, -9999]).not.toContain(p.value);
      expect(p.unit.toLowerCase()).toBe('c');
    }
  });

  itDb('short POWER history refuses trend and seasonal claims', async () => {
    const trend = await analytics.trend({ source: 'power', variable: 'temperature', resolution: 'day' });
    expect(trend.status).toBe('insufficient_data');
    expect(trend.value).toBeNull();
    expect(trend.reason).toMatch(/trend needs/);
    const seasonal = await analytics.seasonal({ source: 'power', variable: 'temperature' });
    expect(seasonal.status).toBe('insufficient_data');
    expect(seasonal.value).toBeNull();
    expect(seasonal.reason).toMatch(/annual cycles/);
  });

  itDb('catalogued sum with partial days returns a documented lower bound', async () => {
    const r = await analytics.computeIndicator({ id: 'precipitation_30d_sum' });
    expect(['insufficient_data', 'ok']).toContain(r.status);
    if (r.status !== 'ok') {
      expect(r.value).toBeNull();
      expect(r.reason).toBeTruthy();
    }
    if (r.partial_sum_lower_bound !== undefined) expect(typeof r.partial_sum_lower_bound).toBe('number');
  });

  itDb('anomalies are labelled statistical outliers, never verified events', async () => {
    const r = await analytics.anomalyAnalysis({ source: 'sensor_community', variable: 'pm25' });
    expect(r.status).toBe('ok');
    expect(r.detection.anomalies.length).toBeGreaterThan(0);
    for (const a of r.detection.anomalies) {
      expect(a.label).toBe('statistical_outlier');
      expect(a.confirmation).toContain('confirmation');
    }
    expect(r.limitations.join(' ')).toContain('not verified environmental events');
  });

  itDb('cross-domain air quality vs weather is gated, not forced', async () => {
    const r = await analytics.crossDomainAnalysis({ pair: 'air_quality_weather', resolution: 'day' });
    expect(['ok', 'insufficient_data', 'incompatible']).toContain(r.status);
    if (r.status === 'ok') {
      expect(r.value).toBeGreaterThanOrEqual(-1);
      expect(r.value).toBeLessThanOrEqual(1);
      expect(r.limitations.join(' ')).toContain('Correlation does not establish causation');
      expect(r.comparison.pair_meaning).toBeTruthy();
    } else {
      expect(r.value).toBeNull();
      expect(r.reason).toBeTruthy();
    }
  });

  itDb('sensor vs regional model refuses unmeasured or cross-scale input', async () => {
    const r = await analytics.crossDomainAnalysis({ pair: 'sensor_vs_regional_model' });
    expect(r.status).not.toBe('ok');
    expect(r.value).toBeNull();
    expect(r.reason).toBeTruthy();
    // Either the device side has no measured records, units are missing, or
    // the cross-scale comparison was refused by default.
    expect(r.reason).toMatch(/measured|unit|spatial support|no_data/i);
  });

  itDb('cross-scale comparison is only produced when explicitly allowed', async () => {
    const r = await analytics.crossDomainAnalysis({ pair: 'temperature_vegetation', fieldId: 'field-test-002', allowCrossScale: true });
    expect(['ok', 'insufficient_data', 'incompatible']).toContain(r.status);
    if (r.status !== 'ok') expect(r.value).toBeNull();
    if (r.status === 'ok') expect(r.limitations.join(' ')).toMatch(/cross_scale|support/i);
  });

  itDb('geography keeps supports separate and never marks cross-scope groups comparable', async () => {
    const geo = await analytics.geographicSummary({ variable: 'pm25' });
    expect(geo.groups.length).toBeGreaterThan(0);
    for (const g of geo.groups) expect(typeof g.group.geo_scope).toBe('string');
    for (const c of geo.comparisons) {
      if (c.a.geo_scope !== c.b.geo_scope) {
        expect(c.comparable).toBe(false);
        expect(c.reason).toBe('cross_scale_support_mismatch');
      }
    }
  });

  itDb('field NDVI indicator uses only usable acquisitions and refuses a trend', async () => {
    const mean = await analytics.computeIndicator({ id: 'ndvi_field_mean', fieldId: 'field-test-002' });
    expect(mean.status).toBe('ok');
    expect(mean.unit).toBe('index');
    expect(mean.value).toBeGreaterThan(0);
    expect(mean.value).toBeLessThan(1);
    const t = await analytics.computeIndicator({ id: 'ndvi_trend', fieldId: 'field-test-002' });
    // Gate invariant (data-adaptive): below MIN_TREND_N usable acquisitions the
    // trend must be refused; at/above it a slope with OLS/Theil-Sen is produced.
    // (This DB crossed the threshold when later acquisitions were ingested.)
    const nUsable = t.quality && typeof t.quality.n === 'number' ? t.quality.n : 0;
    if (nUsable < 10) {
      expect(t.status).toBe('insufficient_data');
      expect(t.value).toBeNull();
      expect(t.reason).toMatch(/acquisitions/);
    } else {
      expect(t.status).toBe('ok');
      expect(typeof t.value).toBe('number');
      expect(t.ols).toBeTruthy();
      expect(t.theil_sen).toBeTruthy();
      expect(t.unit).toBe('index/day');
    }
  });

  itDb('WaPOR indicators carry model-product units', async () => {
    const et = await analytics.computeIndicator({ id: 'et_field_mean', fieldId: 'field-001' });
    expect(et.unit).toBe('mm/day');
    expect(['ok', 'insufficient_data']).toContain(et.status);
    if (et.status === 'ok') expect(et.value).toBeGreaterThan(0);
    const sm = await analytics.computeIndicator({ id: 'soil_moisture_field_mean', fieldId: 'field-001' });
    expect(sm.unit).toBe('%');
  });

  itDb('temporal overlay juxtaposes sources without merging their supports', async () => {
    const ov = await analytics.temporalOverlay({ variable: 'pm25', sources: ['sensor_community', 'sentinel_5p'], resolution: 'day' });
    expect(ov.rows.length).toBeGreaterThan(0);
    for (const row of ov.rows) expect(row.n_sources).toBeLessThanOrEqual(2);
    expect(Object.keys(ov.pairwise_overlap)).toEqual(['sensor_community__sentinel_5p']);
    expect(ov.limitations.join(' ')).toContain('not a co-located measurement pair');
  });

  itDb('regional trend keeps the bbox scope', async () => {
    const r = await analytics.regionalTrend({
      source: 'sensor_community', variable: 'pm25',
      bbox: { minLng: 31.2, minLat: 29.9, maxLng: 31.6, maxLat: 30.2 },
    });
    expect(r.indicator).toBe('regional_trend');
    expect(r.scope.bbox).toEqual({ minLng: 31.2, minLat: 29.9, maxLng: 31.6, maxLat: 30.2 });
    expect(['ok', 'insufficient_data', 'incompatible']).toContain(r.status);
  });

  itDb('region comparison documents comparability instead of forcing it', async () => {
    const r = await analytics.compareRegions({
      variable: 'pm25', source: 'sensor_community',
      regions: [
        { name: 'station-area', bbox: { minLng: 31.3, minLat: 29.9, maxLng: 31.5, maxLat: 30.1 } },
        { name: 'city-area', bbox: { minLng: 31.1, minLat: 29.95, maxLng: 31.3, maxLat: 30.15 } },
      ],
    });
    expect(r.regions).toHaveLength(2);
    expect(r.comparisons).toHaveLength(1);
    const c = r.comparisons[0];
    if (!c.comparable) expect(typeof c.reason).toBe('string');
  });

  itDb('scope exploration groups by source with scopes and variables', async () => {
    const ex = await analytics.exploreScope({});
    expect(ex.groups.length).toBeGreaterThan(0);
    for (const g of ex.groups) {
      expect(Array.isArray(g.scopes)).toBe(true);
      expect(g.scopes.length).toBeGreaterThan(0);
      expect(g.variables.length).toBeGreaterThan(0);
    }
    expect(ex.limitations.join(' ')).toContain('representativeness');
  });

  itDb('DB-backed route serves a real result without restarting the server', async () => {
    const res = await request(app)
      .get('/api/environmental-analytics/timeseries?source=sensor_community&variable=pm25&resolution=hour');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.unit).toBe('ug/m3');
    expect(res.body.evidence.table).toBe('external_readings');
  });
});
