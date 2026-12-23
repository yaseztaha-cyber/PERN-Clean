/**
 * Regression: the Calibration page crashed with
 * "Cannot read properties of null (reading 'offset')".
 *
 * - getDeviceMetadata must never surface a null-valued column or a
 *   calibration entry with a null/non-finite offset (normalized to 0,
 *   multiplier to 1) and must round-trip config calibration entries
 *   top-level.
 * - upsertDeviceMetadata must persist posted per-sensor calibration
 *   entries (previously silently dropped while answering success) with
 *   null offsets normalized.
 */

const { pool } = require('../models/connection');
const db = require('../db');

describe('device calibration metadata null-safety', () => {
  const realQuery = pool.query;
  afterEach(() => { pool.query = realQuery; });

  it('getDeviceMetadata strips null columns and normalizes null calibration offsets', async () => {
    pool.query = async () => ({
      rows: [{
        device_id: 'esp32-lab-001',
        firmware_version: null,
        location_lat: null,
        location_lng: null,
        config: {
          pm25: { offset: null, multiplier: null, lastCalibrated: '2026-01-01' },
          temperature: { offset: '1.5', multiplier: 2 },
          interval: 15000,
        },
      }],
    });

    const meta = await db.getDeviceMetadata('esp32-lab-001');

    // Null columns are absent, so entry.offset access cannot throw.
    expect(meta).not.toHaveProperty('location_lat');
    expect(meta).not.toHaveProperty('location_lng');
    expect(meta).not.toHaveProperty('firmware_version');
    expect(meta.pm25).toEqual({ offset: 0, multiplier: 1, lastCalibrated: '2026-01-01' });
    expect(meta.temperature).toEqual({ offset: 1.5, multiplier: 2 });
    // Non-calibration config keys are not promoted top-level.
    expect(meta).not.toHaveProperty('interval');
  });

  it('upsertDeviceMetadata persists posted calibration entries with normalized values', async () => {
    const calls = [];
    pool.query = async (sql, params) => {
      calls.push({ sql, params });
      if (/SELECT config/.test(sql)) return { rows: [{ config: { pm25: { offset: 2, multiplier: 1 } } }] };
      return { rows: [] };
    };

    await db.upsertDeviceMetadata({
      device_id: 'esp32-lab-001',
      pm25: { offset: null, multiplier: null },
      temperature: { offset: 1.2, multiplier: 1.1 },
      notCalibration: 'ignored',
      interval: 5000,
    });

    const insert = calls.find(c => /INSERT INTO device_metadata/.test(c.sql));
    expect(insert).toBeTruthy();
    const config = JSON.parse(insert.params[6]);
    // Existing entry merged, new ones normalized, non-calibration keys dropped.
    expect(config.pm25).toEqual({ offset: 0, multiplier: 1 });
    expect(config.temperature).toEqual({ offset: 1.2, multiplier: 1.1 });
    expect(config).not.toHaveProperty('notCalibration');
    expect(config).not.toHaveProperty('interval');
  });
});
