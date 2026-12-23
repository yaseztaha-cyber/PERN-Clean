import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

const svc = require('../services/agri-crop-simulation');

const field = {
  id: 'f1',
  boundary_geojson: {
    type: 'Polygon',
    coordinates: [[[31.0, 30.0], [31.1, 30.0], [31.1, 30.1], [31.0, 30.1], [31.0, 30.0]]],
  },
};

const season = {
  id: 's1',
  field_id: 'f1',
  crop_type: 'wheat',
  planting_date: '2026-03-01',
  expected_harvest_date: '2026-09-30',
  actual_harvest_date: null,
};

describe('agri-crop-simulation assessInputs', () => {
  it('maps known crops and rejects unknown crops', () => {
    expect(svc.mapCrop('wheat')).toBe('Wheat');
    expect(svc.mapCrop('Maize')).toBe('Maize');
    expect(svc.mapCrop('rice')).toBe('PaddyRice');
    expect(svc.mapCrop('unknown-crop-xyz')).toBeNull();
    expect(svc.mapCrop(null)).toBeNull();
  });

  it('reports ready when all inputs are present', () => {
    const a = svc.assessInputs({ field, season, pythonPath: '/venv/python.exe' });
    expect(a.ready).toBe(true);
    expect(a.aquacropCrop).toBe('Wheat');
    expect(a.plantingDate).toBe('2026-03-01');
    expect(a.harvestEndDate).toBe('2026-09-30');
  });

  it('reports not ready without a season', () => {
    const a = svc.assessInputs({ field, season: null, pythonPath: '/venv/python.exe' });
    expect(a.ready).toBe(false);
    expect(a.checks.find((c) => c.name === 'crop_season').ok).toBe(false);
  });

  it('reports not ready without an engine interpreter', () => {
    const a = svc.assessInputs({ field, season, pythonPath: null });
    expect(a.ready).toBe(false);
    expect(a.checks.find((c) => c.name === 'simulation_engine').ok).toBe(false);
  });

  it('reports not ready for an unmapped crop', () => {
    const a = svc.assessInputs({ field, season: { ...season, crop_type: 'unknown-crop-xyz' }, pythonPath: '/venv/python.exe' });
    expect(a.ready).toBe(false);
    expect(a.checks.find((c) => c.name === 'crop_mapping').ok).toBe(false);
  });

  it('handles pg Date objects for season dates', () => {
    const a = svc.assessInputs({
      field,
      season: { ...season, planting_date: new Date('2026-03-01T00:00:00'), expected_harvest_date: new Date('2026-09-30T00:00:00') },
      pythonPath: '/venv/python.exe',
    });
    expect(a.plantingDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(a.harvestEndDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('agri-crop-simulation getSimulationStatus', () => {
  function mockPool(fieldRow, seasonRow) {
    return {
      query: async (sql) => {
        if (/FROM agri_fields/.test(sql)) return { rows: fieldRow ? [fieldRow] : [] };
        if (/FROM agri_crop_seasons/.test(sql)) return { rows: seasonRow ? [seasonRow] : [] };
        return { rows: [] };
      },
    };
  }

  it('returns configured_uncalibrated or insufficient_inputs honestly', async () => {
    const ready = await svc.getSimulationStatus({ fieldId: 'f1', pool: mockPool(field, season) });
    expect(ready.fieldId).toBe('f1');
    expect(['configured_uncalibrated', 'insufficient_inputs', 'not_configured']).toContain(ready.status);
    const noSeason = await svc.getSimulationStatus({ fieldId: 'f1', pool: mockPool(field, null) });
    expect(noSeason.status).not.toBe('configured_uncalibrated');
    expect(noSeason.ready).toBe(false);
  });

  it('returns null for a missing field', async () => {
    const r = await svc.getSimulationStatus({ fieldId: 'nope', pool: mockPool(null, null) });
    expect(r).toBeNull();
  });
});
