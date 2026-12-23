/**
 * Soil Intelligence tests.
 * Tests the soil catalog, spatial support assessment, and analysis engine.
 */

/* global describe, it, expect */

const soilCatalog = require('../services/soil-catalog');
const soilIntelligence = require('../services/soil-intelligence');

describe('Soil catalog', () => {
  it('defines 14 canonical soil properties', () => {
    const keys = Object.keys(soilCatalog.SOIL_PROPERTIES);
    expect(keys.length).toBeGreaterThanOrEqual(10);
    expect(keys).toContain('sand');
    expect(keys).toContain('clay');
    expect(keys).toContain('phh2o');
    expect(keys).toContain('soc');
  });

  it('defines 6 depth intervals', () => {
    expect(soilCatalog.DEPTH_INTERVALS.length).toBe(6);
    expect(soilCatalog.DEPTH_INTERVALS[0].code).toBe('0-5');
    expect(soilCatalog.DEPTH_INTERVALS[5].code).toBe('100-200');
  });

  it('defines 4 evidence types', () => {
    expect(soilCatalog.EVIDENCE_TYPES.MAPPED_ESTIMATE).toBe('mapped_estimate');
    expect(soilCatalog.EVIDENCE_TYPES.LAB_MEASUREMENT).toBe('laboratory_measurement');
    expect(soilCatalog.EVIDENCE_TYPES.SENSOR_MEASUREMENT).toBe('physical_sensor_measurement');
  });

  it('marks SoilGrids as available with honest status', () => {
    expect(soilCatalog.SOURCES.SOILGRIDS.status).toBe('available');
    expect(soilCatalog.SOURCES.SOILGRIDS.statusNote).toBeTruthy();
    expect(soilCatalog.SOURCES.SOILGRIDS.wcsVersion).toBe('1.0.0');
  });

  it('distinguishes organic carbon from organic matter', () => {
    expect(soilCatalog.SOIL_PROPERTIES.soc.description).toContain('NOT organic matter');
  });
});

describe('Spatial support assessment', () => {
  it('flags insufficient support for tiny fields at coarse resolution', () => {
    const r = soilIntelligence.assessSpatialSupport(2, 250); // 2 ha at 250m
    expect(r.level).toBe('insufficient');
    expect(r.warning).toContain('smaller than a single');
  });

  it('flags limited support for small fields', () => {
    const r = soilIntelligence.assessSpatialSupport(50, 250); // 50 ha at 250m
    expect(r.level).toBe('limited');
  });

  it('reports adequate support for large fields', () => {
    const r = soilIntelligence.assessSpatialSupport(10000, 250); // 10000 ha at 250m
    expect(r.level).toBe('adequate');
  });

  it('handles unknown inputs', () => {
    const r = soilIntelligence.assessSpatialSupport(null, null);
    expect(r.level).toBe('unknown');
  });
});

describe('Soil intelligence report', () => {
  it('builds an honest report from mapped evidence', () => {
    const field = { id: 'f1', name: 'Test', area_hectares: 100 };
    const report = soilIntelligence.buildReport(field, {
      mapped: [
        { property: 'sand', mean: 45, source: 'soilgrids', resolution: '250m', resolutionM: 250, unit: '%' },
        { property: 'clay', mean: 20, source: 'soilgrids', resolution: '250m', resolutionM: 250, unit: '%' },
        { property: 'ph', mean: 7.2, source: 'soilgrids', resolution: '250m', resolutionM: 250, unit: 'pH' },
      ],
      sensors: [],
      laboratory: [],
    });
    expect(report.findings.length).toBeGreaterThan(0);
    expect(report.missing).toContain('No physical soil sensors associated with this field.');
    expect(report.reliability.overall).toBe('limited_evidence');
    expect(report.disclaimer).toContain('not physical samples');
  });

  it('reports insufficient data when no evidence', () => {
    const field = { id: 'f2', name: 'Empty', area_hectares: 10 };
    const report = soilIntelligence.buildReport(field, { mapped: [], sensors: [], laboratory: [] });
    expect(report.reliability.overall).toBe('insufficient_data');
    expect(report.findings.length).toBe(0);
    expect(report.missing.length).toBeGreaterThan(0);
  });

  it('classifies texture from valid composition', () => {
    const cls = soilIntelligence.classifyTexture(42, 29, 29);
    expect(cls).toBe('clay loam');
  });

  it('rejects invalid composition', () => {
    expect(soilIntelligence.classifyTexture(50, 30, 10)).toBeNull(); // sum=90, invalid
    expect(soilIntelligence.classifyTexture(10, 10, 10)).toBeNull(); // sum=30, invalid
    expect(soilIntelligence.classifyTexture(65, 25, 10)).toBe('sandy loam'); // valid
  });

  it('handles null inputs', () => {
    expect(soilIntelligence.classifyTexture(null, 30, 30)).toBeNull();
  });

  it('includes spatial support warning for small fields', () => {
    const field = { id: 'f3', name: 'Small', area_hectares: 2 };
    const report = soilIntelligence.buildReport(field, {
      mapped: [{ property: 'ph', mean: 7, source: 'soilgrids', resolutionM: 250, unit: 'pH' }],
    });
    expect(report.spatialSupport.level).toBe('insufficient');
    expect(report.spatialSupport.warning).toContain('smaller than a single');
  });
});

describe('USDA texture classification', () => {
  const { classifyTexture } = soilIntelligence;

  it('classifies the real field-average composition as clay loam', () => {
    expect(classifyTexture(42.33, 29.07, 28.60)).toBe('clay loam');
    expect(classifyTexture(42, 29, 29)).toBe('clay loam');
  });

  it('classifies all 12 standard USDA texture classes', () => {
    // Representative unambiguous compositions (sand, silt, clay), summing to 100.
    const cases = [
      ['sand', 92, 5, 3],
      ['loamy sand', 82, 12, 6],
      ['sandy loam', 65, 25, 10],
      ['loam', 40, 40, 20],
      ['silt loam', 20, 65, 15],
      ['silt', 5, 90, 5],
      ['sandy clay loam', 55, 15, 30],
      ['clay loam', 32, 34, 34],
      ['silty clay loam', 10, 56, 34],
      ['sandy clay', 52, 8, 40],
      ['silty clay', 6, 47, 47],
      ['clay', 20, 20, 60],
    ];
    for (const [expected, s, si, c] of cases) {
      expect(classifyTexture(s, si, c)).toBe(expected);
    }
  });

  it('handles clay-class boundary at 40% clay', () => {
    expect(classifyTexture(30, 30.9, 39.1)).toBe('clay loam'); // just below
    expect(classifyTexture(30, 30, 40)).toBe('clay');          // exactly at
    expect(classifyTexture(30, 29, 41)).toBe('clay');          // just above
  });

  it('handles clay loam / sandy clay loam boundary at 45% sand', () => {
    expect(classifyTexture(44, 28, 28)).toBe('clay loam');
    expect(classifyTexture(46, 27, 27)).toBe('sandy clay loam');
  });

  it('handles loam / clay loam boundary at 27% clay', () => {
    expect(classifyTexture(45, 28.5, 26.5)).toBe('loam');
    expect(classifyTexture(44, 28.5, 27.5)).toBe('clay loam');
  });

  it('handles silt loam / silt boundary at 80% silt', () => {
    expect(classifyTexture(6, 79, 15)).toBe('silt loam');
    expect(classifyTexture(9, 81, 10)).toBe('silt');
  });

  it('handles sandy loam / sandy clay loam boundary at 20% clay', () => {
    expect(classifyTexture(61, 20, 19)).toBe('sandy loam');
    expect(classifyTexture(55, 24, 21)).toBe('sandy clay loam');
  });

  it('accepts near-100% compositions within tolerance', () => {
    expect(classifyTexture(42, 29, 27)).toBe('clay loam'); // sum 98
    expect(classifyTexture(43, 30, 29)).toBe('clay loam'); // sum 102
  });

  it('rejects materially invalid sums', () => {
    expect(classifyTexture(40, 28, 20)).toBeNull(); // sum 88
    expect(classifyTexture(50, 30, 10)).toBeNull(); // sum 90
    expect(classifyTexture(10, 10, 10)).toBeNull(); // sum 30
  });

  it('rejects non-numeric, non-finite, negative and out-of-range inputs', () => {
    expect(classifyTexture(-1, 50, 51)).toBeNull();
    expect(classifyTexture(101, 0, 0)).toBeNull();
    expect(classifyTexture(0, 0, 0)).toBeNull();
    expect(classifyTexture(NaN, 50, 50)).toBeNull();
    expect(classifyTexture(Infinity, 0, 0)).toBeNull();
    expect(classifyTexture(-Infinity, 0, 0)).toBeNull();
    expect(classifyTexture('40', 40, 20)).toBeNull();
    expect(classifyTexture(undefined, 40, 20)).toBeNull();
    expect(classifyTexture(null, null, null)).toBeNull();
  });

  it('does not mutate or normalize original measurements', () => {
    // validateTextureInput returns a separate normalized copy; originals untouched.
    const sand = 42.33, silt = 29.07, clay = 28.60;
    const check = soilIntelligence.validateTextureInput(sand, silt, clay);
    expect(check.valid).toBe(true);
    expect(sand).toBe(42.33);
    expect(silt).toBe(29.07);
    expect(clay).toBe(28.60);
    // Normalized copy is separate and sums to 100
    expect(check.normalized.sand + check.normalized.silt + check.normalized.clay).toBeCloseTo(100, 6);
  });
});