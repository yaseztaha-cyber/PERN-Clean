import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { assessField } = require('../services/agri-assessment');

const baseField = {
  id: 'f1', name: 'Test', crop_type: 'wheat', crop_variety: null,
  area_hectares: 2, planting_date: '2024-11-01',
  boundary_geojson: { type: 'Polygon', coordinates: [[[31, 30], [31.01, 30], [31.01, 30.01], [31, 30.01], [31, 30]]] },
};

function weather({ temp = 20, humidity = 50, wind = 10, rain = 0, soilMoisture = 0.28, soilTemp = 15, tMax = 22, tMin = 12, rainTotal = 0, et0 = 3 } = {}) {
  return {
    current: { time: new Date().toISOString(), temperature_2m: temp, relative_humidity_2m: humidity, wind_speed_10m: wind, precipitation: rain },
    daily: { time: ['2024-11-01'], temperature_2m_max: [tMax], temperature_2m_min: [tMin], precipitation_sum: [rainTotal], weather_code: [0], et0_fao_evapotranspiration: [et0] },
    hourly: { time: ['2024-11-01T00:00'], soil_temperature_0cm: [soilTemp], soil_moisture_0_to_1cm: [soilMoisture] },
  };
}

describe('agri-assessment engine', () => {
  it('Scenario A: healthy wheat conditions → healthy', () => {
    const r = assessField({ field: baseField, weather: weather(), products: [], productStats: {} });
    expect(r.status).toBe('healthy');
    expect(r.findings.some(f => f.metric === 'temp_favorable')).toBe(true);
  });

  it('Scenario B: water stress (low moisture + high ET0) → warning + water_deficit rec', () => {
    const r = assessField({ field: baseField, weather: weather({ soilMoisture: 0.10, et0: 7 }), products: [], productStats: {} });
    expect(r.status).toBe('warning');
    expect(r.findings.some(f => f.metric === 'water_deficit')).toBe(true);
    expect(r.recommendations.some(x => x.metric === 'water_deficit')).toBe(true);
  });

  it('Scenario C: high humidity + suitable temp → humidity_disease (no disease diagnosis)', () => {
    const r = assessField({ field: baseField, weather: weather({ humidity: 85, temp: 20 }), products: [], productStats: {} });
    expect(r.findings.some(f => f.metric === 'humidity_disease')).toBe(true);
    // Must not claim confirmed disease — metric is a pressure indicator only
    const f = r.findings.find(x => x.metric === 'humidity_disease');
    expect(f.severity).toBe('warning');
  });

  it('Scenario E: missing NDVI → vegetation_missing + rec, no fabricated values', () => {
    const r = assessField({ field: baseField, weather: weather(), products: [], productStats: {} });
    const v = r.findings.find(f => f.metric === 'vegetation_missing');
    expect(v).toBeTruthy();
    expect(v.value).toBeNull();
    expect(r.recommendations.some(x => x.metric === 'vegetation_missing')).toBe(true);
  });

  it('Scenario F: incomplete profile (no crop) → insufficient_data or lower confidence', () => {
    const r = assessField({ field: { ...baseField, crop_type: null, planting_date: null }, weather: weather(), products: [], productStats: {} });
    expect(['insufficient_data', 'monitor']).toContain(r.status);
    expect(r.confidence).not.toBe('high');
    expect(r.dataQuality.missing).toContain('crop');
  });

  it('no crop profile → no crop-specific thresholds invented (temp_no_profile)', () => {
    const r = assessField({ field: { ...baseField, crop_type: 'unobtainium' }, weather: weather({ temp: 45 }), products: [], productStats: {} });
    expect(r.findings.some(f => f.metric === 'temp_no_profile')).toBe(true);
    expect(r.cropProfile).toBeNull();
  });

  it('NDVI trend computed from multiple products', () => {
    const products = [
      { id: 'p1', observedAt: '2024-11-01T00:00:00Z' },
      { id: 'p2', observedAt: '2024-12-01T00:00:00Z' },
    ];
    const productStats = { p1: { stats: { mean: 0.3 } }, p2: { stats: { mean: 0.5 } } };
    const r = assessField({ field: baseField, weather: weather(), products, productStats });
    const trend = r.findings.find(f => f.metric === 'vegetation_trend');
    expect(trend).toBeTruthy();
    expect(trend.to).toBe(0.5);
  });
});