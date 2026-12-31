/**
 * Phase 11 W1 — Tier-1 parity: backend registry twins the frontend Tier-1
 * estimators (tier1.ts) exactly.
 *
 * Expected values below were COMPUTED from the frontend formulas in
 * pern-frontend/src/lib/virtual-sensor-estimators/tier1.ts (Magnus dew/frost
 * point, ICAO cloud base, BOM sWBGT, Rothfusz-in-F + NWS adjustments) —
 * not guessed and not copied from backend output. Backend returns raw
 * (unrounded) values; frontend clamps + rounds for display, so agreement
 * is asserted raw (toBeCloseTo) AND after frontend rounding.
 *
 * Decisions locked here:
 *  - vdp/vfp/vcb promoted frontend-only -> backend (P11-W1 task 1);
 *    outputRange = frontend metadata.ts typicalRange.
 *  - vwbgt: BOM sWBGT shade-only is authoritative on BOTH sides. The old
 *    backend Stull wet-bulb + invented globe (0.7Tw+0.2Tg+0.1T) overclaimed
 *    a sun-exposed WBGT from tmp/hum — deleted (task 2).
 *  - vhi: NWS rule (HI = T below 80F) at every temperature, no <20C null
 *    gate (frontend gate removed P11-W1); backend mirrors the frontend
 *    imperial Rothfusz + NWS adjustments, not the metric-coefficient form
 *    (which diverged by 0.34C at 32C/10%RH where the low-RH adjustment
 *    applies) (task 3).
 */
const derivedForecast = require('../services/derived-virtual-forecast');

const round = (v, n) => { const p = 10 ** n; return Math.round(v * p) / p; };

// [tmp, hum, { id: [rawExpected, frontendRounded, decimals] }]
const SAMPLES = [
  [25, 50, {
    vdp: [13.842291, 13.8, 1], vfp: [15.265306, 15.3, 1], vcb: [1394.7136, 1395, 0],
    vwbgt: [24.321052, 24.3, 1], vhi: [25, 25, 1],
  }],
  [30, 60, {
    vdp: [21.369887, 21.4, 1], vfp: [22.51398, 22.5, 1], vcb: [1078.7641, 1079, 0],
    vwbgt: [30.921313, 30.9, 1], vhi: [32.832032, 32.8, 1],
  }],
  [35, 80, {
    vdp: [31.016704, 31.0, 1], vfp: [31.569994, 31.6, 1], vcb: [497.912, 498, 0],
    vwbgt: [41.39659, 41.4, 1], vhi: [56.546649, 56.5, 1],
  }],
  [0, 80, {
    vdp: [-3.032115, -3.0, 1], vfp: [-2.681098, -2.7, 1], vcb: [379.0144, 379, 0],
    vwbgt: [5.859412, 5.9, 1], vhi: [0, 0, 1],
  }],
  [-10, 70, {
    vdp: [-14.417423, -14.4, 1], vfp: [-13.947297, -13.9, 1], vcb: [552.1778, 552, 0],
    vwbgt: [-0.943346, -0.9, 1], vhi: [-10, -10, 1],
  }],
];

describe('P11-W1 registry promotion (vdp/vfp/vcb)', () => {
  it('registry contains vdp, vfp, vcb with frontend units/inputs/outputRange', () => {
    const reg = derivedForecast.getRegistry();
    for (const id of ['vdp', 'vfp', 'vcb']) expect(reg[id]).toBeDefined();
    expect(reg.vdp.name).toBe('Dew Point');
    expect(reg.vdp.unit).toBe('degC');
    expect(reg.vdp.inputs).toEqual(['tmp', 'hum']);
    expect(reg.vdp.outputRange).toEqual([-40, 50]); // metadata typicalRange
    expect(reg.vfp.name).toBe('Frost Point');
    expect(reg.vfp.unit).toBe('degC');
    expect(reg.vfp.inputs).toEqual(['tmp', 'hum']);
    expect(reg.vfp.outputRange).toEqual([-80, 50]); // metadata typicalRange
    expect(reg.vcb.name).toBe('Cloud Base');
    expect(reg.vcb.unit).toBe('m');
    expect(reg.vcb.inputs).toEqual(['tmp', 'hum']);
    expect(reg.vcb.outputRange).toEqual([0, 6000]); // metadata typicalRange
    expect(
      derivedForecast.getEligibleVirtualSensors().map((s) => s.id),
    ).toEqual(expect.arrayContaining(['vdp', 'vfp', 'vcb']));
    for (const id of ['vdp', 'vfp', 'vcb']) {
      expect(derivedForecast.requiredInputsOf(reg[id])).toEqual(['tmp', 'hum']);
      expect(derivedForecast.applyFormula(id, { tmp: 25 }).error).toBe('missing_input');
    }
  });

  it('new sensors are eligible on same-record tmp+hum readings', () => {
    const assessed = derivedForecast.assessEligibilityFromReadings(
      [{ device_id: 'x', sensors: { tmp: 25, hum: 50 } }],
      { derivedAt: '2026-12-30T00:00:00.000Z' });
    expect(assessed.eligibleSensorIds).toEqual(
      expect.arrayContaining(['vdp', 'vfp', 'vcb', 'vhi', 'vwbgt', 'vvpd', 'vah', 'vat']));
    expect(assessed.sensors.find((s) => s.id === 'vdp').latestValue).toBeCloseTo(13.842291, 4);
  });
});

describe('P11-W1 numeric parity with frontend tier1.ts formulas', () => {
  for (const [tmp, hum, expected] of SAMPLES) {
    it(`matches frontend formulas at ${tmp}C/${hum}%RH`, () => {
      for (const [id, [raw, rounded, decimals]] of Object.entries(expected)) {
        const r = derivedForecast.applyFormula(id, { tmp, hum });
        expect(r.error).toBeUndefined();
        expect(r.value).toBeCloseTo(raw, 4);
        // frontend display = round(clamp(raw)); all samples are inside the
        // frontend clamps, so backend value must round to the same number.
        expect(round(r.value, decimals)).toBe(rounded);
      }
    });
  }
});

describe('P11-W1 vwbgt reconciliation (BOM sWBGT shade-only, both sides)', () => {
  it('uses BOM formula, shade name, tmp+hum only — no Stull/globe/solar', () => {
    const s = derivedForecast.getVirtualSensor('vwbgt');
    expect(s.name).toBe('WBGT (shade, est.)');
    expect(s.inputs).toEqual(['tmp', 'hum']);
    expect(derivedForecast.optionalInputsOf(s)).toEqual([]);
    expect(s.outputRange).toEqual([-5, 45]); // frontend clamp
    expect(s.limitations.join(' ')).toMatch(/shade\/indoor/i);
    expect(s.limitations.join(' ')).toMatch(/ISO 7243/);
    // 30C/60%: BOM = 30.921313; deleted Stull+globe form gave 25.757.
    const r = derivedForecast.applyFormula('vwbgt', { tmp: 30, hum: 60 });
    expect(r.value).toBeCloseTo(30.921313, 4);
    expect(r.value).not.toBeCloseTo(25.7569, 1);
    // a stray solar input no longer influences the value
    expect(derivedForecast.applyFormula('vwbgt', { tmp: 30, hum: 60, solar: 900 }).value)
      .toBeCloseTo(r.value, 10);
    // known frontend anchor: 35C/80% -> 41.4 (above metadata typicalRange
    // top of 40, inside the frontend [-5,45] clamp — must not be rejected)
    expect(derivedForecast.applyFormula('vwbgt', { tmp: 35, hum: 80 }).error).toBeUndefined();
  });
});

describe('P11-W1 vhi reconciliation (NWS <80F rule, no <20C null gate)', () => {
  it('returns air temperature below 80F at every temperature, incl. <20C', () => {
    // frontend previously returned null below 20C; gate removed for parity
    expect(derivedForecast.applyFormula('vhi', { tmp: 10, hum: 50 }).value).toBe(10);
    expect(derivedForecast.applyFormula('vhi', { tmp: 18, hum: 60 }).value).toBe(18);
    expect(derivedForecast.applyFormula('vhi', { tmp: -10, hum: 70 }).value).toBe(-10);
    expect(derivedForecast.applyFormula('vhi', { tmp: 20, hum: 50 }).value).toBe(20);
    expect(derivedForecast.applyFormula('vhi', { tmp: 25, hum: 50 }).value).toBe(25);
  });

  it('mirrors frontend Rothfusz + NWS low-RH adjustment (metric form diverged)', () => {
    // 32C/10%: frontend imperial+adjustment = 29.420923; the deleted backend
    // metric-coefficient form (no adjustments) gave 29.765109.
    const r = derivedForecast.applyFormula('vhi', { tmp: 32, hum: 10 });
    expect(r.value).toBeCloseTo(29.420923, 4);
    expect(r.value).not.toBeCloseTo(29.765109, 1);
    // existing anchors unchanged where no adjustment applies
    expect(derivedForecast.applyFormula('vhi', { tmp: 30, hum: 60 }).value)
      .toBeCloseTo(32.832032, 4);
    expect(derivedForecast.applyFormula('vhi', { tmp: 27.41, hum: 54.2 }).value)
      .toBeCloseTo(28.134882, 4);
  });
});
