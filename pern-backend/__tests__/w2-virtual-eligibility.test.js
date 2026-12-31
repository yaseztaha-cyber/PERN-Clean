/**
 * Phase 9 W2 — virtual-sensor derivation & eligibility regressions.
 *
 * Covers the root causes documented in docs/phase9/W2_PROGRESS.md:
 *  1. vat/vwbgt optional inputs (wind/solar) must not gate eligibility —
 *     their formulas default them to 0; only required inputs are demanded.
 *  2. vah (absolute humidity) was 100x too small (double /100 conversion).
 *  3. vhi below 80F must return air temperature (NWS rule), not the
 *     polynomial extrapolation.
 *  4. Eligibility assessment is same-record only, reports timestamps
 *     solely from row fields, and a hum-less seed flood in the assessed
 *     window yields no_eligible_records (window semantics the route now
 *     labels via tableTotalRows/windowTruncated).
 *  5. /api/derived-forecast/eligibility route: default limit 2000, whole
 *     table totals reported, truncation flagged honestly.
 *
 * No live DB/service touched: connection.query is stubbed (the route
 * requires models/connection lazily per request, so spying works).
 */
const request = require('supertest');
const express = require('express');
const jwt = require('jsonwebtoken');

const derivedForecast = require('../services/derived-virtual-forecast');
const connection = require('../models/connection');

const TOKEN = jwt.sign({ sub: 'w2-user', role: 'admin' }, process.env.JWT_SECRET);
const authed = (req) => req.set('Authorization', `Bearer ${TOKEN}`);

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/derived-forecast', require('../routes/derived-forecast'));
  return app;
}

describe('W2 formula derivation fixes', () => {
  it('vah returns physically correct absolute humidity (g/m3)', () => {
    // 25C/50% saturation AH ~23 g/m3, so 50% RH ~ 11.5 g/m3.
    const r25 = derivedForecast.applyFormula('vah', { tmp: 25, hum: 50 });
    expect(r25.error).toBeUndefined();
    expect(r25.value).toBeCloseTo(11.51, 1);
    const r30 = derivedForecast.applyFormula('vah', { tmp: 30, hum: 60 });
    expect(r30.value).toBeCloseTo(18.21, 1);
  });

  it('vhi below 80F returns air temperature, in-range matches Rothfusz', () => {
    expect(derivedForecast.applyFormula('vhi', { tmp: 20, hum: 50 }).value).toBe(20);
    expect(derivedForecast.applyFormula('vhi', { tmp: 25, hum: 50 }).value).toBe(25);
    expect(derivedForecast.applyFormula('vhi', { tmp: 30, hum: 60 }).value)
      .toBeCloseTo(32.83, 1);
  });

  it('vat and vwbgt compute from tmp+hum alone (wind/solar optional)', () => {
    expect(derivedForecast.requiredInputsOf(derivedForecast.getVirtualSensor('vat')))
      .toEqual(['tmp', 'hum']);
    expect(derivedForecast.requiredInputsOf(derivedForecast.getVirtualSensor('vwbgt')))
      .toEqual(['tmp', 'hum']);
    expect(derivedForecast.applyFormula('vat', { tmp: 30, hum: 60 }).error).toBeUndefined();
    expect(derivedForecast.applyFormula('vwbgt', { tmp: 30, hum: 60 }).error).toBeUndefined();
  });

  it('an explicitly supplied non-finite optional input is still rejected', () => {
    const r = derivedForecast.applyFormula('vat', { tmp: 30, hum: 60, wind: 'fast' });
    expect(r.error).toBe('invalid_value');
    expect(r.input).toBe('wind');
  });

  it('generateDerivedForecast defaults optional inputs and labels them', async () => {
    const result = await derivedForecast.generateDerivedForecast('vat', {
      horizon: 1,
      inputForecasts: { tmp: { '2026-01-01T00:00:00Z': 30 }, hum: { '2026-01-01T00:00:00Z': 60 } },
    });
    expect(result.predictions).toHaveLength(1);
    expect(result.predictions[0].value).toBeCloseTo(
      derivedForecast.applyFormula('vat', { tmp: 30, hum: 60 }).value, 10);
    expect(result.predictions[0].defaultedInputs).toEqual(['wind']);
  });

  it('generateDerivedForecastFromPern does not require wind/solar forecasts', async () => {
    const stubClient = {
      getTaskForecast: async ({ variable }) => ({
        status: 'ok',
        variable,
        center: variable === 'temperature' ? 30 : 60,
        lower: variable === 'temperature' ? 28 : 55,
        upper: variable === 'temperature' ? 32 : 65,
        model: { id: 'stub', kind: 'baseline' },
      }),
    };
    for (const id of ['vat', 'vwbgt']) {
      const result = await derivedForecast.generateDerivedForecastFromPern(id, {
        horizon: 1, latitude: 30.05, longitude: 31.25, forecastClient: stubClient,
      });
      expect(result.status).toBe('ok');
      expect(result.provenance.optionalInputsDefaulted).toEqual(
        derivedForecast.optionalInputsOf(derivedForecast.getVirtualSensor(id)));
    }
  });
});

describe('W2 same-record eligibility assessment', () => {
  const eligRow = {
    device_id: 'pern-esp32-01', provenance: null,
    observed_at: '2026-11-24T16:22:50.808Z', created_at: '2026-11-24T16:22:52.210Z',
    sensors: { tmp: 27.41, hum: 54.2 },
  };
  const seedRow = (i) => ({
    device_id: 'copilot-seeded', recorded_at: '2026-12-27T00:00:00.000Z',
    sensors: { co2: 800, pm25: 20, tmp: 28 },
  });

  it('counts same-record tmp+hum rows and derives latest value from that row', () => {
    const assessed = derivedForecast.assessEligibilityFromReadings(
      [seedRow(1), eligRow], { derivedAt: '2026-12-28T00:00:00.000Z' });
    expect(assessed.eligibleSensorIds).toEqual(expect.arrayContaining(['vhi', 'vat', 'vwbgt', 'vvpd', 'vah']));
    const vhi = assessed.sensors.find((s) => s.id === 'vhi');
    expect(vhi.eligibleRows).toBe(1);
    // seedRow carries tmp (no hum); eligRow carries both → only hum is ever missing.
    expect(vhi.missingByInput).toEqual({ tmp: 0, hum: 1 });
    expect(vhi.latestValue).toBeCloseTo(28.13, 1);
    expect(vhi.latestInputObservationAt).toBe('2026-11-24T16:22:50.808Z');
    expect(vhi.latestInputObservationField).toBe('observed_at');
    expect(vhi.quality.freshness).toBe('stale');
    const vah = assessed.sensors.find((s) => s.id === 'vah');
    expect(vah.latestValue).toBeCloseTo(14.28, 1);
  });

  it('never fuses inputs across records: tmp-only + hum-only rows are ineligible', () => {
    const assessed = derivedForecast.assessEligibilityFromReadings([
      { device_id: 'a', sensors: { tmp: 30 } },
      { device_id: 'a', sensors: { hum: 60 } },
    ]);
    const vhi = assessed.sensors.find((s) => s.id === 'vhi');
    expect(vhi.eligibleRows).toBe(0);
    expect(vhi.status).toBe('no_eligible_records');
    expect(vhi.latestValue).toBeNull();
  });

  it('reports unknown freshness (no fabricated timestamp) when rows carry none', () => {
    const assessed = derivedForecast.assessEligibilityFromReadings(
      [{ device_id: 'x', sensors: { tmp: 30, hum: 60 } }],
      { derivedAt: '2026-12-28T00:00:00.000Z' });
    const vhi = assessed.sensors.find((s) => s.id === 'vhi');
    expect(vhi.eligibleRows).toBe(1);
    expect(vhi.latestInputObservationAt).toBeNull();
    expect(vhi.quality.freshness).toBe('unknown');
    expect(vhi.quality.ageSeconds).toBeNull();
  });

  it('window semantics: a hum-less seed flood crowding out eligible rows yields no_eligible_records', () => {
    // Mirrors the live device_readings shape: latest-500 window is all
    // copilot-seeded rows; the 13 eligible rows are older (route now
    // flags this with windowTruncated instead of hiding it).
    const window = Array.from({ length: 500 }, (_, i) => seedRow(i));
    const assessed = derivedForecast.assessEligibilityFromReadings(window);
    expect(assessed.eligibleSensorIds).toEqual([]);
    expect(assessed.sensors.every((s) => s.status === 'no_eligible_records')).toBe(true);
  });
});

describe('W2 eligibility route window honesty', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  function stubQuery({ readings, total }) {
    return vi.spyOn(connection, 'query').mockImplementation(async (sql, params) => {
      if (sql.includes('count(*)')) return { rows: [{ n: total }] };
      stubQuery.lastLimit = params && params[0];
      return { rows: readings };
    });
  }

  const readingRows = [
    { device_id: 'copilot-seeded', sensors: { co2: 800, pm25: 20, tmp: 28 },
      provenance: null, observed_at: null, recorded_at: '2026-12-27T00:00:00.000Z' },
    { device_id: 'pern-esp32-01', sensors: { tmp: 27.41, hum: 54.2 },
      provenance: null, observed_at: '2026-11-24T16:22:50.808Z', recorded_at: '2026-11-24T16:22:52.210Z' },
  ];

  it('defaults to limit 2000 and reports whole-table totals', async () => {
    stubQuery({ readings: readingRows, total: 1735 });
    const res = await authed(request(makeApp()).get('/api/derived-forecast/eligibility'));
    expect(res.status).toBe(200);
    expect(res.body.limit).toBe(2000);
    expect(stubQuery.lastLimit).toBe(2000);
    const dr = res.body.sources.find((s) => s.table === 'device_readings');
    expect(dr.tableTotalRows).toBe(1735);
    expect(dr.windowTruncated).toBe(true);
    expect(dr.eligibleSensorIds).toEqual(expect.arrayContaining(['vhi', 'vah']));
    expect(res.body.windowNote).toMatch(/latest `limit` rows/);
  });

  it('windowTruncated is false and windowNote null when the window covers the table', async () => {
    stubQuery({ readings: readingRows, total: 2 });
    const res = await authed(request(makeApp()).get('/api/derived-forecast/eligibility?limit=5'));
    expect(res.status).toBe(200);
    expect(res.body.limit).toBe(5);
    expect(res.body.sources.every((s) => s.windowTruncated === false)).toBe(true);
    expect(res.body.windowNote).toBeNull();
  });

  it('clamps limit to 10000', async () => {
    stubQuery({ readings: readingRows, total: 2 });
    const res = await authed(request(makeApp()).get('/api/derived-forecast/eligibility?limit=999999'));
    expect(res.body.limit).toBe(10000);
  });
});
