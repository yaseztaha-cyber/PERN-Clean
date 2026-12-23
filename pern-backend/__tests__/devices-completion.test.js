/**
 * Devices / Sensors / Operations completion suite.
 *
 * Regression coverage for concrete defects fixed in:
 *  - services/alert-engine.js   (HTML-escaped operators never matched; the
 *    lazy rule load could never fire on the first reading)
 *  - routes/alerts.js           (UI severity vocabulary rejected with 400;
 *    saved/deleted rules never reached the running engine; range operators
 *    silently created dead rules)
 *  - routes/automation-rules.js (creating/deleting one rule reloaded the
 *    engine from the empty in-memory array and disabled every other rule)
 *  - services/notification-dispatcher.js (string channels iterated as
 *    single characters; TWILIO_FROM_NUMBER ignored)
 *  - models/device.js           (partial device upsert reset name/type and
 *    dropped region; health check capped valid samples at 1)
 */

const request = require('supertest');
const express = require('express');

const mqttMock = vi.hoisted(() => {
  const client = {
    connected: true,
    on: vi.fn(),
    subscribe: vi.fn(),
    publish: vi.fn(),
    end: vi.fn(),
  };
  return { client, connect: vi.fn(() => client) };
});
const mqttLib = { connect: (...args) => mqttMock.connect(...args) };

const db = require('../db');
const { pool } = require('../models/connection');
const alertEngine = require('../services/alert-engine');
const automationEngine = require('../services/automation-engine');
const dispatcher = require('../services/notification-dispatcher');
const alertsRouter = require('../routes/alerts');
const automationRulesRouter = require('../routes/automation-rules');
const fieldSensorsRouter = require('../routes/field-sensors');
const { normalizeDeviceConfig } = require('../services/device-config');
const MqttAdapter = require('../protocols/mqtt-adapter');
const deviceSimulator = require('../device-simulator');

function makeApp(router, mount, role = 'supervisor', orgId = 'org-a') {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { sub: 'u1', role };
    req.orgId = orgId;
    next();
  });
  app.use(mount, router);
  return app;
}

const alertRule = (overrides = {}) => ({
  id: 'test-alert-1',
  name: 'test alert',
  sensor: 'pm25',
  operator: '>',
  threshold: 10,
  severity: 'warning',
  enabled: true,
  ...overrides,
});

describe('alert engine execution', () => {
  beforeEach(() => {
    alertEngine.reloadRules([]);
    alertEngine.clearCooldowns();
    alertEngine._lastEmptyLoad = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    alertEngine.reloadRules([]);
    alertEngine.clearCooldowns();
    alertEngine._lastEmptyLoad = 0;
  });

  it('matches an operator persisted by the sanitizer as &gt;', async () => {
    alertEngine.reloadRules([alertRule({ operator: '&gt;' })]);
    const trigger = vi.spyOn(db, 'triggerAlert').mockResolvedValue({ id: 9 });

    await alertEngine.evaluateAlertRules({ device: 'd1', sensors: { pm25: 50 } });

    expect(trigger).toHaveBeenCalledWith(expect.objectContaining({
      alertRuleId: 'test-alert-1',
      value: 50,
    }));
  });

  it('loads rules from the database on the first reading when empty', async () => {
    const load = vi.spyOn(db, 'getAlertRules').mockResolvedValue([alertRule({ id: 'lazy-1', sensor: 'tmp', threshold: 80 })]);
    const trigger = vi.spyOn(db, 'triggerAlert').mockResolvedValue({ id: 3 });

    await alertEngine.evaluateAlertRules({ device: 'd1', sensors: { tmp: 99 } });

    expect(load).toHaveBeenCalledTimes(1);
    expect(trigger).toHaveBeenCalledWith(expect.objectContaining({ alertRuleId: 'lazy-1' }));
  });

  it('evaluateCondition normalizes escaped operators directly', () => {
    expect(alertEngine.evaluateCondition(5, '&gt;', 3)).toBe(true);
    expect(alertEngine.evaluateCondition(5, '&lt;', 3)).toBe(false);
  });
});

describe('alert rules route', () => {
  afterEach(() => vi.restoreAllMocks());

  it('accepts the UI severity vocabulary and stores lowercase canonical values', async () => {
    const save = vi.spyOn(db, 'saveAlertRule').mockResolvedValue();
    const reload = vi.spyOn(alertEngine, 'loadRules').mockResolvedValue();

    const res = await request(makeApp(alertsRouter, '/alerts'))
      .post('/alerts/rules')
      .send({ name: 'n', sensor: 'tmp', operator: '&gt;', threshold: 30, severity: 'Warning' });

    expect(res.status).toBe(200);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning', operator: '>' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('rejects range operators instead of silently saving a rule that can never match', async () => {
    const save = vi.spyOn(db, 'saveAlertRule').mockResolvedValue();

    const res = await request(makeApp(alertsRouter, '/alerts'))
      .post('/alerts/rules')
      .send({ name: 'range', sensor: 'tmp', operator: 'between', threshold: 10, threshold_max: 20 });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(save).not.toHaveBeenCalled();
  });

  it('reloads the engine after deleting a rule', async () => {
    vi.spyOn(db, 'getAlertRules').mockResolvedValue([{ id: 'ar-1' }]);
    const del = vi.spyOn(db, 'deleteAlertRule').mockResolvedValue();
    const reload = vi.spyOn(alertEngine, 'loadRules').mockResolvedValue();

    const res = await request(makeApp(alertsRouter, '/alerts')).delete('/alerts/rules/ar-1');

    expect(res.status).toBe(200);
    expect(del).toHaveBeenCalledWith('ar-1');
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('automation rules route keeps the engine in sync', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    automationEngine.reloadRules([]);
  });

  it('creating a rule reloads from the database instead of clobbering other rules', async () => {
    const app = makeApp(automationRulesRouter, '/automation', 'supervisor');
    app.set('automationRules', []);
    const save = vi.spyOn(db, 'saveAutomationRule').mockResolvedValue();
    vi.spyOn(automationEngine, 'loadRulesFromDatabase').mockImplementation(async () => {
      // The database is the source of truth: it holds the pre-existing rules
      // plus the one just saved, so a reload must keep all three.
      automationEngine.rules = [
        { id: 'db-1', enabled: true },
        { id: 'db-2', enabled: true },
        { id: 'new-1', enabled: true },
      ];
    });
    const reload = vi.spyOn(automationEngine, 'reloadRules');

    const res = await request(app)
      .post('/automation/rules')
      .send({ id: 'new-1', name: 'new', sensor: 'tmp', operator: '&gt;', threshold: 5, enabled: true });

    expect(res.status).toBe(200);
    expect(res.body.operator).toBe('>');
    expect(save).toHaveBeenCalled();
    expect(automationEngine.loadRulesFromDatabase).toHaveBeenCalled();
    // Nothing was missing from the DB snapshot, so no in-memory merge ran.
    expect(reload).not.toHaveBeenCalled();
    expect(automationEngine.rules.map(r => r.id)).toEqual(['db-1', 'db-2', 'new-1']);
  });

  it('deleting a rule reloads from the database', async () => {
    const app = makeApp(automationRulesRouter, '/automation', 'admin');
    app.set('automationRules', [{ id: 'r1', enabled: true }]);
    const del = vi.spyOn(db, 'deleteAutomationRule').mockResolvedValue();
    const load = vi.spyOn(automationEngine, 'loadRulesFromDatabase').mockResolvedValue();

    const res = await request(app).delete('/automation/rules/r1');

    expect(res.status).toBe(200);
    expect(del).toHaveBeenCalledWith('r1');
    expect(load).toHaveBeenCalled();
  });
});

describe('notification dispatcher', () => {
  it('treats a channels string as one channel, not one channel per character', async () => {
    const results = await dispatcher.dispatch({ title: 't', message: 'm', channels: 'definitely-unknown' });
    expect(results).toEqual([{ channel: 'definitely-unknown', sent: false, reason: 'unknown-channel' }]);
  });

  it('counts TWILIO_FROM_NUMBER as SMS configuration', () => {
    const snapshot = {
      sid: process.env.TWILIO_ACCOUNT_SID,
      token: process.env.TWILIO_AUTH_TOKEN,
      from: process.env.TWILIO_FROM,
      fromNumber: process.env.TWILIO_FROM_NUMBER,
    };
    process.env.TWILIO_ACCOUNT_SID = 'AC-test';
    process.env.TWILIO_AUTH_TOKEN = 'token-test';
    delete process.env.TWILIO_FROM;
    process.env.TWILIO_FROM_NUMBER = '+10000000000';
    try {
      expect(dispatcher.getChannelStatus().sms.configured).toBe(true);
    } finally {
      const restore = (key, value) => {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      };
      restore('TWILIO_ACCOUNT_SID', snapshot.sid);
      restore('TWILIO_AUTH_TOKEN', snapshot.token);
      restore('TWILIO_FROM', snapshot.from);
      restore('TWILIO_FROM_NUMBER', snapshot.fromNumber);
    }
  });
});

describe('field-sensor association routes', () => {
  const realQuery = pool.query;
  afterEach(() => { pool.query = realQuery; });

  it('falls back to sensor_readings when device_readings has no rows', async () => {
    pool.query = async (sql) => {
      if (/FROM device_readings/.test(sql)) return { rows: [] };
      if (/FROM sensor_readings/.test(sql)) {
        return { rows: [{ id: 7, device_id: 'd1', sensors: { tmp: 20 }, created_at: '2026-01-01T00:00:00Z' }] };
      }
      return { rows: [] };
    };

    const res = await request(makeApp(fieldSensorsRouter, '/field-sensors'))
      .get('/field-sensors/devices/d1/readings');

    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ id: 7, deviceId: 'd1', sensors: { tmp: 20 }, recordedAt: '2026-01-01T00:00:00Z' }]);
  });

  it('field readings include the latest reading per assigned device', async () => {
    pool.query = async (sql) => {
      if (/FROM agri_field_sensor_assignments/.test(sql)) {
        return {
          rows: [{
            device_id: 'd1', name: 'D1', type: 'ESP32', last_seen: new Date().toISOString(),
            latest_sensors: { pm25: 12 }, latest_recorded_at: '2026-01-01T00:00:00Z',
          }],
        };
      }
      return { rows: [] };
    };

    const res = await request(makeApp(fieldSensorsRouter, '/field-sensors'))
      .get('/field-sensors/fields/f1/readings');

    expect(res.status).toBe(200);
    expect(res.body.devices[0]).toMatchObject({
      deviceId: 'd1',
      latestReading: { pm25: 12 },
      recordedAt: '2026-01-01T00:00:00Z',
    });
  });
});

describe('device config normalization', () => {
  it('does not turn the string "false" into an enabled sensor', () => {
    const { config } = normalizeDeviceConfig({ sensors: { pm25: 'false', tmp: 'true', hum: 0 } });
    expect(config.sensors).toEqual({ pm25: false, tmp: true, hum: false });
  });
});

describe('MQTT adapter client ownership', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('closes its own fallback client on disconnect', () => {
    const adapter = new MqttAdapter();
    adapter.connect(mqttLib);
    expect(mqttMock.connect).toHaveBeenCalledTimes(1);
    expect(adapter.ownsClient).toBe(true);

    adapter.disconnect();

    expect(mqttMock.client.end).toHaveBeenCalledWith(true);
    expect(adapter.client).toBeNull();
  });

  it('never closes the shared server client on disconnect', () => {
    const shared = { connected: true, on: vi.fn(), publish: vi.fn(), end: vi.fn() };
    const adapter = new MqttAdapter();
    adapter.setClient(shared);

    adapter.disconnect();

    expect(shared.end).not.toHaveBeenCalled();
  });

  it('closes the fallback client when a shared client is adopted', () => {
    const adapter = new MqttAdapter();
    adapter.connect(mqttLib);
    const shared = { connected: true, on: vi.fn() };

    adapter.setClient(shared);

    expect(mqttMock.client.end).toHaveBeenCalledWith(true);
    expect(adapter.client).toBe(shared);
    expect(adapter.ownsClient).toBe(false);
  });
});

describe('device simulator sensor keys', () => {
  it('normalizes lowercase aliases to the documented canonical casing', () => {
    // dO/wT are the keys used by frontend SENSOR_TYPES, lib/units.js and
    // rule-generator VALID_SENSORS; lowercase aliases map up to them.
    expect(deviceSimulator.canonicalSensorKey('do')).toBe('dO');
    expect(deviceSimulator.canonicalSensorKey('wt')).toBe('wT');
    expect(deviceSimulator.canonicalSensorKey('dO')).toBe('dO');
    expect(deviceSimulator.canonicalSensorKey('pm25')).toBe('pm25');
  });

  it('emits canonical water keys, never lowercase variants', () => {
    for (const device of deviceSimulator.DEVICES) {
      const keys = Object.keys(deviceSimulator.buildSensors(device));
      expect(keys).not.toContain('do');
      expect(keys).not.toContain('wt');
      if (device.id === 'ESP32-Cairo-001') {
        expect(keys).toEqual(expect.arrayContaining(['dO', 'wT']));
      }
    }
  });
});

describe('device model lifecycle', () => {
  const realQuery = pool.query;
  afterEach(() => { pool.query = realQuery; });

  it('upsertDevice persists region and preserves omitted fields', async () => {
    let captured = null;
    pool.query = async (sql, params) => {
      captured = { sql, params };
      return { rows: [{ id: 'd1' }] };
    };

    await db.upsertDevice({ id: 'd1', region: 'north' });

    expect(captured.sql).toContain('region');
    // Omitted name/type/status are passed as '' and the SQL keeps the stored
    // column instead of overwriting it with a default.
    expect(captured.sql).toContain('COALESCE(NULLIF($2');
    expect(captured.params[0]).toBe('d1');
    expect(captured.params[1]).toBe('');
    expect(captured.params[3]).toBe('north');
  });

  it('checkDeviceHealth counts every valid reading toward data sufficiency', async () => {
    pool.query = async (sql) => {
      if (/FROM device_readings/.test(sql)) {
        return { rows: [1, 2, 3].map(i => ({ sensors: { tmp: 20 + i }, recorded_at: new Date().toISOString() })) };
      }
      if (/FROM device_health/.test(sql)) return { rows: [] };
      if (/FROM device_metadata/.test(sql)) return { rows: [] };
      if (/FROM devices/.test(sql)) return { rows: [{ id: 'd1', last_seen: new Date() }] };
      return { rows: [] };
    };

    const health = await db.checkDeviceHealth('d1');

    expect(health.connection.state).toBe('ONLINE');
    expect(health.dataSufficiency).toBe('SUFFICIENT');
    expect(health.measurementHealth.state).toBe('HEALTHY');
  });

  it('device list derives status from last_seen while preserving the row shape', async () => {
    pool.query = async () => ({
      rows: [
        { id: 'fresh', name: 'Fresh', type: 'ESP32', status: 'online', last_seen: new Date().toISOString() },
        { id: 'stale', name: 'Stale', type: 'ESP32', status: 'online', last_seen: new Date(Date.now() - 3600_000).toISOString() },
      ],
    });

    const rows = await db.getDevices();

    expect(rows.find(r => r.id === 'fresh').status).toBe('online');
    expect(rows.find(r => r.id === 'stale').status).toBe('offline');
    expect(Object.keys(rows[0]).sort()).toEqual(['id', 'last_seen', 'name', 'status', 'type']);
  });

  it('deriveDeviceStatus never upgrades a non-online status', () => {
    const nowIso = new Date().toISOString();
    expect(db.deriveDeviceStatus('offline', nowIso)).toBe('offline');
    expect(db.deriveDeviceStatus('maintenance', nowIso)).toBe('maintenance');
    expect(db.deriveDeviceStatus('online', null)).toBe('offline');
    expect(db.deriveDeviceStatus('online', nowIso)).toBe('online');
  });

  it('device_readings skips a retried payload but stores a different one', async () => {
    const stored = [];
    let capturedSql = '';
    pool.query = async (sql, params) => {
      capturedSql = sql;
      // Emulate the WHERE NOT EXISTS guard on (device_id, observed_at, sensors).
      const [deviceId, sensors, , , , , observedAt] = params;
      const key = `${deviceId}|${new Date(observedAt).toISOString()}|${JSON.stringify(sensors)}`;
      if (stored.includes(key)) return { rowCount: 0, rows: [] };
      stored.push(key);
      return { rowCount: 1, rows: [] };
    };

    const ts = 1798000000000;
    await db.saveDeviceReading('d1', { tmp: 20 }, { timestamp: ts, provenance: 'measured' });
    await db.saveDeviceReading('d1', { tmp: 20 }, { timestamp: ts, provenance: 'measured' }); // retry
    await db.saveDeviceReading('d1', { tmp: 21 }, { timestamp: ts, provenance: 'measured' }); // new payload

    expect(capturedSql).toContain('WHERE NOT EXISTS');
    expect(stored).toHaveLength(2);
  });

  it('device_readings accepts ISO timestamps for the observed_at key', async () => {
    let capturedParams = null;
    pool.query = async (_sql, params) => {
      capturedParams = params;
      return { rows: [] };
    };

    await db.saveDeviceReading('d1', { tmp: 20 }, { timestamp: '2026-01-01T00:00:00.000Z' });

    expect(capturedParams[6].toISOString()).toBe('2026-01-01T00:00:00.000Z');
  });
});
