/**
 * Subagent F (Operations) completion suite.
 *
 * Covers:
 *  - advanced_alert_rules: validation, condition evaluation (numeric ranges,
 *    clock windows, sustained durations), execution, dedup, cooldown, tenant
 *    isolation, execution logging
 *  - alert history lifecycle: generation, dedup probe, acknowledgement,
 *    resolution, tenant-scoped reads/stats
 *  - tenant isolation on device/alert/automation reads and writes
 *  - canonical MQTT sensor keys (dO/wT) are never lowercased
 *  - notification dispatcher channel contract
 */

const request = require('supertest');
const express = require('express');

const db = require('../db');
const { pool } = require('../models/connection');
const alertEngine = require('../services/alert-engine');
const advancedAlertEngine = require('../services/advanced-alert-engine');
const automationEngine = require('../services/automation-engine');
const dispatcher = require('../services/notification-dispatcher');

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function makeApp(router, mount, user = { sub: 'user-1', role: 'viewer' }, orgId = 'org-a') {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = user;
    req.userId = user.sub;
    req.orgId = orgId;
    next();
  });
  app.use(mount, router);
  return app;
}

const advRule = (overrides = {}) => ({
  id: 'aar-test-1',
  name: 'test advanced rule',
  conditions: [{ sensor: 'pm25', operator: '>', value: 10 }],
  logic: 'AND',
  action: { type: 'notification', severity: 'warning' },
  cooldown_minutes: 0,
  enabled: true,
  organization_id: 'org-a',
  ...overrides,
});

function mockAdvancedDeps(rules = []) {
  return {
    load: vi.spyOn(db, 'getAdvancedAlertRules').mockResolvedValue(rules),
    org: vi.spyOn(db, 'getDeviceOrganization').mockResolvedValue('org-a'),
    dedup: vi.spyOn(db, 'findOpenAlertByDedupKey').mockResolvedValue(null),
    trigger: vi.spyOn(db, 'triggerAlert').mockResolvedValue({ id: 101 }),
    log: vi.spyOn(db, 'logAdvancedAlertExecution').mockResolvedValue(undefined),
  };
}

beforeEach(() => {
  advancedAlertEngine.reloadRules([]);
  advancedAlertEngine.clearCooldowns();
  advancedAlertEngine.markDirty();
  alertEngine.reloadRules([]);
  alertEngine.clearCooldowns();
  alertEngine._lastEmptyLoad = 0;
  automationEngine.reloadRules([]);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  dispatcher.setWsBroadcaster(null, null);
});

// ---------------------------------------------------------------------------
// 1. Advanced alert rules
// ---------------------------------------------------------------------------

describe('advanced alert rule validation', () => {
  const { validateRule } = advancedAlertEngine;

  it('accepts a sensor rule and a time-window rule', () => {
    expect(validateRule(advRule())).toEqual({ valid: true, errors: [] });
    expect(validateRule(advRule({
      conditions: [{ type: 'time', start: '22:00', end: '06:00', days: [1, 2, 3] }],
    }))).toEqual({ valid: true, errors: [] });
  });

  it('rejects rules that could never execute', () => {
    expect(validateRule({ name: 'x', conditions: [] }).valid).toBe(false);
    expect(validateRule(advRule({ name: '' })).valid).toBe(false);
    expect(validateRule(advRule({ logic: 'XOR' })).valid).toBe(false);
    expect(validateRule(advRule({ conditions: [{ sensor: 'pm25', operator: '~', value: 1 }] })).valid).toBe(false);
    expect(validateRule(advRule({ conditions: [{ sensor: 'pm25', operator: '>', value: 'abc' }] })).valid).toBe(false);
    expect(validateRule(advRule({ conditions: [{ sensor: 'pm25', operator: 'between', value: 'nope' }] })).valid).toBe(false);
    expect(validateRule(advRule({ conditions: [{ type: 'time', start: '25:00', end: '06:00' }] })).valid).toBe(false);
    expect(validateRule(advRule({ conditions: [{ type: 'time', start: '22:00', end: '06:00', days: [7] }] })).valid).toBe(false);
    expect(validateRule(advRule({ conditions: [{ sensor: 'pm25', operator: '>', value: 1, for_minutes: 9999 }] })).valid).toBe(false);
    expect(validateRule(advRule({ action: 'ntfy' })).valid).toBe(false);
  });

  it('caps the number of conditions', () => {
    const many = Array.from({ length: advancedAlertEngine.MAX_CONDITIONS + 1 },
      () => ({ sensor: 'pm25', operator: '>', value: 1 }));
    expect(validateRule(advRule({ conditions: many })).valid).toBe(false);
  });
});

describe('advanced condition evaluation', () => {
  const { evaluateCondition, evaluateTimeCondition, evaluateSensorCondition, resolveSensorKey } = advancedAlertEngine;

  it('evaluates numeric operators and ranges', () => {
    expect(evaluateSensorCondition({ sensor: 'pm25', operator: '>', value: 10 }, { pm25: 11 }).passed).toBe(true);
    expect(evaluateSensorCondition({ sensor: 'pm25', operator: '>=', value: 10 }, { pm25: 10 }).passed).toBe(true);
    expect(evaluateSensorCondition({ sensor: 'pm25', operator: '<', value: 10 }, { pm25: 9 }).passed).toBe(true);
    expect(evaluateSensorCondition({ sensor: 'pm25', operator: '==', value: 10 }, { pm25: 10 }).passed).toBe(true);
    expect(evaluateSensorCondition({ sensor: 'pm25', operator: '!=', value: 10 }, { pm25: 11 }).passed).toBe(true);
    expect(evaluateSensorCondition({ sensor: 'pm25', operator: 'between', value: [20, 30] }, { pm25: 25 }).passed).toBe(true);
    expect(evaluateSensorCondition({ sensor: 'pm25', operator: 'between', value: '20,30' }, { pm25: 31 }).passed).toBe(false);
    expect(evaluateSensorCondition({ sensor: 'pm25', operator: 'outside', value: [20, 30] }, { pm25: 31 }).passed).toBe(true);
  });

  it('never matches a missing or non-numeric value', () => {
    expect(evaluateSensorCondition({ sensor: 'pm25', operator: '>', value: 0 }, {}).passed).toBe(false);
    expect(evaluateSensorCondition({ sensor: 'pm25', operator: '>', value: 0 }, { pm25: 'n/a' }).passed).toBe(false);
  });

  it('resolves dO/wT aliases without renaming the stored keys', () => {
    const sensors = { dO: 5.5, wT: 21 };
    expect(resolveSensorKey('do', sensors)).toBe('dO');
    expect(resolveSensorKey('wt', sensors)).toBe('wT');
    expect(resolveSensorKey('dO', sensors)).toBe('dO');
    expect(evaluateSensorCondition({ sensor: 'do', operator: '<', value: 6 }, sensors).passed).toBe(true);
    expect(Object.keys(sensors)).toEqual(['dO', 'wT']);
  });

  it('evaluates clock windows including midnight wrap and weekday filters', () => {
    const mondayLate = new Date(2026, 0, 5, 23, 30); // Monday
    expect(evaluateTimeCondition({ start: '22:00', end: '06:00' }, mondayLate).passed).toBe(true);
    expect(evaluateTimeCondition({ start: '22:00', end: '06:00' }, new Date(2026, 0, 5, 12, 0)).passed).toBe(false);
    expect(evaluateTimeCondition({ start: '09:00', end: '17:00' }, new Date(2026, 0, 5, 10, 0)).passed).toBe(true);
    expect(evaluateTimeCondition({ start: '22:00', end: '06:00', days: [1] }, mondayLate).passed).toBe(true);
    expect(evaluateTimeCondition({ start: '22:00', end: '06:00', days: [2] }, mondayLate).passed).toBe(false);
  });

  it('normalizes HTML-escaped operators', () => {
    expect(evaluateCondition({ sensor: 'pm25', operator: '&gt;', value: 10 }, { sensors: { pm25: 11 } }).passed).toBe(true);
  });
});

describe('advanced alert engine evaluation', () => {
  it('triggers an alert with tenant, severity and dedup key, and logs the execution', async () => {
    const deps = mockAdvancedDeps();
    advancedAlertEngine.reloadRules([advRule({ action: { severity: 'HIGH' } })]);

    const summary = await advancedAlertEngine.evaluate({ device: 'dev-a', sensors: { pm25: 42 } });

    expect(summary.triggered).toBe(1);
    expect(deps.trigger).toHaveBeenCalledWith(expect.objectContaining({
      alertRuleId: 'aar-test-1',
      deviceId: 'dev-a',
      sensor: 'pm25',
      value: 42,
      severity: 'high',
      dedupKey: 'aar:aar-test-1:dev-a:pm25',
      organizationId: 'org-a',
    }));
    expect(deps.log).toHaveBeenCalledWith(expect.objectContaining({
      ruleId: 'aar-test-1',
      triggered: true,
      deduplicated: false,
      alertHistoryId: 101,
    }));
  });

  it('supports OR logic and AND logic', async () => {
    const deps = mockAdvancedDeps();
    const conditions = [
      { sensor: 'pm25', operator: '>', value: 100 },
      { sensor: 'co2', operator: '>', value: 400 },
    ];
    advancedAlertEngine.reloadRules([advRule({ logic: 'AND', conditions })]);
    await advancedAlertEngine.evaluate({ device: 'dev-a', sensors: { pm25: 10, co2: 900 } });
    expect(deps.trigger).not.toHaveBeenCalled();

    advancedAlertEngine.reloadRules([advRule({ logic: 'OR', conditions })]);
    await advancedAlertEngine.evaluate({ device: 'dev-a', sensors: { pm25: 10, co2: 900 } });
    expect(deps.trigger).toHaveBeenCalledTimes(1);
  });

  it('deduplicates against an unresolved alert in the cooldown window', async () => {
    const deps = mockAdvancedDeps();
    deps.dedup.mockResolvedValue({ id: 77 });
    advancedAlertEngine.reloadRules([advRule({ cooldown_minutes: 15 })]);

    const summary = await advancedAlertEngine.evaluate({ device: 'dev-a', sensors: { pm25: 42 } });

    expect(summary.deduplicated).toBe(1);
    expect(deps.trigger).not.toHaveBeenCalled();
    expect(deps.log).toHaveBeenCalledWith(expect.objectContaining({
      deduplicated: true,
      alertHistoryId: 77,
    }));
  });

  it('honors the in-process cooldown between evaluations', async () => {
    const deps = mockAdvancedDeps();
    advancedAlertEngine.reloadRules([advRule({ cooldown_minutes: 15 })]);

    await advancedAlertEngine.evaluate({ device: 'dev-a', sensors: { pm25: 42 } });
    const second = await advancedAlertEngine.evaluate({ device: 'dev-a', sensors: { pm25: 43 } });

    expect(deps.trigger).toHaveBeenCalledTimes(1);
    expect(second.skipped).toBe(1);
  });

  it('never evaluates a disabled rule', async () => {
    const deps = mockAdvancedDeps();
    advancedAlertEngine.reloadRules([advRule({ enabled: false })]);

    const summary = await advancedAlertEngine.evaluate({ device: 'dev-a', sensors: { pm25: 42 } });

    expect(summary.evaluated).toBe(0);
    expect(deps.trigger).not.toHaveBeenCalled();
  });

  it('never evaluates another tenant\'s rule', async () => {
    const deps = mockAdvancedDeps();
    deps.org.mockResolvedValue('org-a');
    advancedAlertEngine.reloadRules([advRule({ organization_id: 'org-b' })]);

    const summary = await advancedAlertEngine.evaluate({ device: 'dev-a', sensors: { pm25: 42 } });

    expect(summary.evaluated).toBe(0);
    expect(deps.trigger).not.toHaveBeenCalled();
  });

  it('is a no-op for simulated provenance', async () => {
    const deps = mockAdvancedDeps();
    advancedAlertEngine.reloadRules([advRule()]);

    const summary = await advancedAlertEngine.evaluate({
      device: 'dev-a', provenance: 'simulated', sensors: { pm25: 42 },
    });

    expect(summary.triggered).toBe(0);
    expect(deps.trigger).not.toHaveBeenCalled();
  });

  it('drops invalid rules at load time instead of evaluating them', async () => {
    vi.spyOn(db, 'getAdvancedAlertRules').mockResolvedValue([
      advRule({ id: 'bad', conditions: [] }),
      advRule({ id: 'good' }),
    ]);
    advancedAlertEngine.markDirty();

    const loaded = await advancedAlertEngine.loadRules(true);

    expect(loaded.map(r => r.id)).toEqual(['good']);
  });

  it('matches a time-window condition against the reading timestamp', async () => {
    const deps = mockAdvancedDeps();
    advancedAlertEngine.reloadRules([advRule({
      conditions: [
        { sensor: 'pm25', operator: '>', value: 10 },
        { type: 'time', start: '22:00', end: '06:00' },
      ],
      logic: 'AND',
    })]);
    const timestamp = new Date(2026, 0, 5, 23, 30).getTime();

    const inWindow = await advancedAlertEngine.evaluate({ device: 'dev-a', timestamp, sensors: { pm25: 42 } });
    expect(inWindow.triggered).toBe(1);

    advancedAlertEngine.clearCooldowns();
    const outOfWindow = await advancedAlertEngine.evaluate({
      device: 'dev-a', timestamp: new Date(2026, 0, 5, 12, 0).getTime(), sensors: { pm25: 42 },
    });
    expect(outOfWindow.triggered).toBe(0);
    expect(deps.trigger).toHaveBeenCalledTimes(1);
  });

  it('requires a sustained duration before triggering for_minutes conditions', async () => {
    const rule = advRule({
      conditions: [{ sensor: 'pm25', operator: '>', value: 10, for_minutes: 5 }],
    });
    // The rule snapshot expires after LOAD_TTL_MS; keep the mocked loader in
    // sync so the time jump only exercises the sustain state.
    const deps = mockAdvancedDeps([rule]);
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 5, 10, 0, 0));
    advancedAlertEngine.reloadRules([rule]);

    const first = await advancedAlertEngine.evaluate({ device: 'dev-a', sensors: { pm25: 42 } });
    expect(first.triggered).toBe(0);

    vi.setSystemTime(new Date(2026, 0, 5, 10, 6, 0));
    const second = await advancedAlertEngine.evaluate({ device: 'dev-a', sensors: { pm25: 42 } });
    expect(second.triggered).toBe(1);
    expect(deps.trigger).toHaveBeenCalledTimes(1);
  });
});

describe('alert engine wiring: advanced rules run from the ingest entry point', () => {
  it('evaluates advanced rules inside evaluateAlertRules (canonical dO alias)', async () => {
    vi.spyOn(db, 'getAlertRules').mockResolvedValue([]);
    vi.spyOn(db, 'getAdvancedAlertRules').mockResolvedValue([
      advRule({ id: 'aar-wire', organization_id: 'default', conditions: [{ sensor: 'do', operator: '<', value: 6 }] }),
    ]);
    vi.spyOn(db, 'getDeviceOrganization').mockResolvedValue('default');
    vi.spyOn(db, 'findOpenAlertByDedupKey').mockResolvedValue(null);
    const trigger = vi.spyOn(db, 'triggerAlert').mockResolvedValue({ id: 5 });
    vi.spyOn(db, 'logAdvancedAlertExecution').mockResolvedValue();

    alertEngine.reloadRules([]);
    alertEngine._lastEmptyLoad = 0;
    advancedAlertEngine.clearCooldowns();
    advancedAlertEngine.markDirty();

    await alertEngine.evaluateAlertRules({ device: 'dev-x', sensors: { dO: 5 } });

    expect(trigger).toHaveBeenCalledWith(expect.objectContaining({ alertRuleId: 'aar-wire', sensor: 'do' }));
  });

  it('does not run an org-b simple rule on an org-a device', async () => {
    vi.spyOn(advancedAlertEngine, 'evaluate').mockResolvedValue({});
    vi.spyOn(db, 'getDeviceOrganization').mockResolvedValue('org-a');
    const trigger = vi.spyOn(db, 'triggerAlert').mockResolvedValue({ id: 1 });

    alertEngine.reloadRules([{
      id: 'sr-1', name: 'x', sensor: 'pm25', operator: '>', threshold: 10,
      enabled: true, organization_id: 'org-b',
    }]);
    await alertEngine.evaluateAlertRules({ device: 'dev-a', sensors: { pm25: 99 } });
    expect(trigger).not.toHaveBeenCalled();

    alertEngine.reloadRules([{
      id: 'sr-1', name: 'x', sensor: 'pm25', operator: '>', threshold: 10,
      enabled: true, organization_id: 'org-a',
    }]);
    await alertEngine.evaluateAlertRules({ device: 'dev-a', sensors: { pm25: 99 } });
    expect(trigger).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// 2. Alert history lifecycle (generation → dedup → ack → resolve → stats)
// ---------------------------------------------------------------------------

describe('alert history lifecycle model', () => {
  it('triggerAlert stamps dedup key and organization', async () => {
    const calls = [];
    vi.spyOn(pool, 'query').mockImplementation(async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{ id: 1 }] };
    });

    const row = await db.triggerAlert({
      alertRuleId: 'aar-1', deviceId: 'dev-a', sensor: 'pm25', value: 50,
      severity: 'warning', message: 'm', dedupKey: 'k1', organizationId: 'org-a',
    });

    expect(row).toEqual({ id: 1 });
    const insert = calls.filter(c => /INSERT INTO alert_history/.test(c.sql)).pop();
    expect(insert.sql).toContain('dedup_key');
    expect(insert.sql).toContain('organization_id');
    expect(insert.params).toEqual(expect.arrayContaining(['k1', 'org-a']));
  });

  it('findOpenAlertByDedupKey only looks at unresolved alerts', async () => {
    const calls = [];
    vi.spyOn(pool, 'query').mockImplementation(async (sql, params) => {
      calls.push({ sql, params });
      if (/SELECT id, triggered_at FROM alert_history/.test(sql)) return { rows: [{ id: 9 }] };
      return { rows: [] };
    });
    const since = new Date('2026-01-01T00:00:00Z');

    const row = await db.findOpenAlertByDedupKey('k1', since);

    expect(row.id).toBe(9);
    const select = calls.find(c => /SELECT id, triggered_at FROM alert_history/.test(c.sql));
    expect(select.sql).toMatch(/COALESCE\(resolved, false\) = false/);
    expect(select.params).toEqual(['k1', since]);
  });

  it('resolveAlertHistory closes the alert and scopes the write by org', async () => {
    const calls = [];
    vi.spyOn(pool, 'query').mockImplementation(async (sql, params) => {
      calls.push({ sql, params });
      if (/UPDATE alert_history/.test(sql)) return { rows: [{ id: 5, resolved: true }] };
      return { rows: [] };
    });

    const row = await db.resolveAlertHistory('5', 'user-1', 'org-a');

    expect(row).toEqual({ id: 5, resolved: true });
    const update = calls.find(c => /UPDATE alert_history\s+SET resolved/.test(c.sql));
    expect(update.sql).toContain('resolved = true');
    expect(update.sql).toContain('organization_id = $3');
    expect(update.params).toEqual(['5', 'user-1', 'org-a']);
  });

  it('getAlertHistory scopes reads by organization', async () => {
    const calls = [];
    vi.spyOn(pool, 'query').mockImplementation(async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [] };
    });

    await db.getAlertHistory({ limit: 10, orgId: 'org-a', resolved: false });

    const select = calls.find(c => /SELECT \* FROM alert_history/.test(c.sql));
    expect(select.sql).toContain('organization_id = $');
    expect(select.sql).toContain('COALESCE(resolved, false) = $');
    expect(select.params).toEqual(expect.arrayContaining(['org-a', false]));
  });

  it('getAlertStats reports resolved and unresolved counts per org', async () => {
    const calls = [];
    vi.spyOn(pool, 'query').mockImplementation(async (sql, params) => {
      calls.push({ sql, params });
      if (/GROUP BY severity/.test(sql)) {
        return { rows: [
          { severity: 'critical', acknowledged: true, resolved: true, count: 2 },
          { severity: 'warning', acknowledged: false, resolved: false, count: 3 },
        ] };
      }
      return { rows: [] };
    });

    const stats = await db.getAlertStats('org-a', 7);

    expect(stats.total).toBe(5);
    expect(stats.resolved).toBe(2);
    expect(stats.unresolved).toBe(3);
    expect(stats.acknowledged).toBe(2);
    expect(stats.unacknowledged).toBe(3);
    expect(stats.bySeverity).toEqual({ critical: 2, warning: 3 });
    const group = calls.find(c => /GROUP BY severity/.test(c.sql));
    expect(group.params).toEqual(['org-a', 7]);
  });

  it('logAdvancedAlertExecution persists the execution record', async () => {
    const calls = [];
    vi.spyOn(pool, 'query').mockImplementation(async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [] };
    });

    await db.logAdvancedAlertExecution({
      ruleId: 'aar-1', organizationId: 'org-a', deviceId: 'dev-a',
      triggered: true, deduplicated: false, alertHistoryId: 3,
      conditionResults: [{ passed: true }],
    });

    const insert = calls.find(c => /INSERT INTO advanced_alert_rule_logs/.test(c.sql));
    expect(insert).toBeTruthy();
    expect(insert.params[0]).toBe('aar-1');
    expect(insert.params[1]).toBe('org-a');
    expect(insert.params[3]).toBe(true);
    expect(insert.params[4]).toBe(false);
    expect(insert.params[5]).toBe(3);
    expect(JSON.parse(insert.params[6])).toEqual([{ passed: true }]);
  });

  it('saveAlertRule never reassigns an existing rule to another tenant', async () => {
    const calls = [];
    vi.spyOn(pool, 'query').mockImplementation(async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [] };
    });

    await db.saveAlertRule({
      id: 'ar-1', name: 'r', sensor: 'pm25', operator: '>', threshold: 10,
      organization_id: 'org-b',
    });

    const upsert = calls.find(c => /INSERT INTO alert_rules/.test(c.sql));
    expect(upsert.sql).toContain('WHERE alert_rules.organization_id IS NULL OR alert_rules.organization_id = EXCLUDED.organization_id');
  });
});

// ---------------------------------------------------------------------------
// 3. Tenant isolation on routes
// ---------------------------------------------------------------------------

describe('tenant isolation: devices', () => {
  const devicesRouter = require('../routes/devices');
  const viewerApp = () => makeApp(devicesRouter, '/api/devices', { sub: 'u1', role: 'viewer' }, 'org-a');
  const adminApp = () => makeApp(devicesRouter, '/api/devices', { sub: 'admin', role: 'admin' }, 'org-a');

  it('device list is scoped for members and unscoped for admins', async () => {
    const list = vi.spyOn(db, 'getDevices').mockResolvedValue([]);
    await request(viewerApp()).get('/api/devices');
    expect(list).toHaveBeenLastCalledWith('org-a');
    await request(adminApp()).get('/api/devices');
    expect(list).toHaveBeenLastCalledWith(null);
  });

  it('cross-tenant device subresource reads answer 404 without touching data', async () => {
    vi.spyOn(db, 'getDevice').mockResolvedValue({ id: 'dev-b', organization_id: 'org-b' });
    const readings = vi.spyOn(db, 'getDeviceReadings').mockResolvedValue([]);

    const res = await request(viewerApp()).get('/api/devices/dev-b/readings');

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(readings).not.toHaveBeenCalled();
  });

  it('cross-tenant device updates are denied before any write', async () => {
    vi.spyOn(db, 'getDevice').mockResolvedValue({ id: 'dev-b', organization_id: 'org-b' });
    const upsert = vi.spyOn(db, 'upsertDevice').mockResolvedValue({});

    const res = await request(makeApp(devicesRouter, '/api/devices', { sub: 'u1', role: 'operator' }, 'org-a'))
      .put('/api/devices/dev-b').send({ name: 'hijacked' });

    expect(res.status).toBe(404);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('device creation stamps the server-side tenant', async () => {
    const upsert = vi.spyOn(db, 'upsertDevice').mockResolvedValue({});
    const res = await request(makeApp(devicesRouter, '/api/devices', { sub: 'u1', role: 'operator' }, 'org-a'))
      .post('/api/devices')
      .send({ id: 'dev-new', name: 'New', type: 'ESP32' });
    expect(res.status).toBe(200);
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ id: 'dev-new', organization_id: 'org-a' }));
  });

  it('getDevice applies the org filter in SQL when scoped', async () => {
    const query = vi.spyOn(pool, 'query').mockResolvedValue({ rows: [] });
    await db.getDevice('dev-a', 'org-a');
    expect(query).toHaveBeenCalledWith(expect.stringContaining('organization_id = $2'), ['dev-a', 'org-a']);
  });
});

describe('tenant isolation: alerts', () => {
  const alertsRouter = require('../routes/alerts');
  const viewerApp = () => makeApp(alertsRouter, '/api/alerts', { sub: 'user-1', role: 'viewer' }, 'org-a');
  const adminApp = () => makeApp(alertsRouter, '/api/alerts', { sub: 'admin-1', role: 'admin' }, 'org-a');

  it('history reads pass the caller org (null for admins)', async () => {
    const history = vi.spyOn(db, 'getAlertHistory').mockResolvedValue([]);
    await request(viewerApp()).get('/api/alerts/history');
    expect(history).toHaveBeenLastCalledWith(expect.objectContaining({ orgId: 'org-a' }));
    await request(adminApp()).get('/api/alerts/history');
    expect(history).toHaveBeenLastCalledWith(expect.objectContaining({ orgId: null }));
  });

  it('acknowledge answers 404 when the alert does not exist', async () => {
    vi.spyOn(db, 'acknowledgeAlertHistory').mockResolvedValue(null);
    const res = await request(viewerApp()).post('/api/alerts/history/999/acknowledge').send({});
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('resolve is tenant-scoped and answers 404 for a foreign alert', async () => {
    const resolve = vi.spyOn(db, 'resolveAlertHistory').mockResolvedValue(null);
    const denied = await request(viewerApp()).post('/api/alerts/history/5/resolve').send({ note: 'x' });
    expect(denied.status).toBe(404);
    expect(resolve).toHaveBeenLastCalledWith('5', 'user-1', 'org-a');

    resolve.mockResolvedValue({ id: 5, resolved: true });
    const ok = await request(viewerApp()).post('/api/alerts/history/5/resolve').send({});
    expect(ok.status).toBe(200);
    expect(ok.body.alert).toEqual({ id: 5, resolved: true });
  });

  it('legacy alert creation is denied for another tenant\'s device', async () => {
    vi.spyOn(db, 'getDevice').mockResolvedValue({ id: 'dev-b', organization_id: 'org-b' });
    const save = vi.spyOn(db, 'saveAlert').mockResolvedValue({ id: 1 });

    const res = await request(viewerApp()).post('/api/alerts')
      .send({ deviceId: 'dev-b', sensor: 'pm25', level: 'warning', title: 't', detail: 'd' });

    expect(res.status).toBe(404);
    expect(save).not.toHaveBeenCalled();
  });
});

describe('tenant isolation: automation', () => {
  const automationRulesRouter = require('../routes/automation-rules');

  it('a supervisor cannot upsert another tenant\'s rule by id', async () => {
    vi.spyOn(db, 'getAutomationRule').mockResolvedValue({ id: 'r-x', organization_id: 'org-b' });
    const save = vi.spyOn(db, 'saveAutomationRule').mockResolvedValue();

    const res = await request(makeApp(automationRulesRouter, '/api/automation', { sub: 'u1', role: 'supervisor' }, 'org-a'))
      .post('/api/automation/rules')
      .send({ id: 'r-x', name: 'n', sensor: 'tmp', operator: '>', threshold: 1 });

    expect(res.status).toBe(404);
    expect(save).not.toHaveBeenCalled();
  });

  it('own-org saves keep the existing owner and ignore body spoofing', async () => {
    vi.spyOn(db, 'getAutomationRule').mockResolvedValue({ id: 'r-x', organization_id: 'org-a' });
    const save = vi.spyOn(db, 'saveAutomationRule').mockResolvedValue();
    vi.spyOn(automationEngine, 'loadRulesFromDatabase').mockResolvedValue();

    const res = await request(makeApp(automationRulesRouter, '/api/automation', { sub: 'u1', role: 'supervisor' }, 'org-a'))
      .post('/api/automation/rules')
      .send({ id: 'r-x', name: 'n', sensor: 'tmp', operator: '>', threshold: 1, organization_id: 'org-evil' });

    expect(res.status).toBe(200);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ organization_id: 'org-a' }));
  });

  it('the automation engine never runs an org-b rule for an org-a device', async () => {
    vi.spyOn(db, 'getDeviceOrganization').mockResolvedValue('org-a');
    const action = vi.spyOn(automationEngine, 'executeAction').mockResolvedValue();
    automationEngine.reloadRules([{
      id: 'auto-b', name: 'b rule', sensor: 'pm25', operator: '>', threshold: 1,
      enabled: true, organization_id: 'org-b', action: { type: 'ntfy' },
    }]);

    await automationEngine.evaluateRules({ device: 'dev-a', sensors: { pm25: 99 } });
    expect(action).not.toHaveBeenCalled();

    automationEngine.reloadRules([{
      id: 'auto-a', name: 'a rule', sensor: 'pm25', operator: '>', threshold: 1,
      enabled: true, organization_id: 'org-a', action: { type: 'ntfy' },
    }]);
    await automationEngine.evaluateRules({ device: 'dev-a', sensors: { pm25: 99 } });
    expect(action).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// 4. Canonical MQTT sensor keys
// ---------------------------------------------------------------------------

describe('canonical MQTT sensor keys (dO/wT) are preserved', () => {
  const { sanitizeSensors } = require('../lib/sensor-validation');
  const deviceSimulator = require('../device-simulator');
  const MqttAdapter = require('../protocols/mqtt-adapter');

  it('ingest validation keeps mixed-case keys and never renames them', () => {
    const { accepted } = sanitizeSensors({ dO: 7.2, wT: 21.4, pm25: 12 });
    expect(Object.keys(accepted).sort()).toEqual(['dO', 'pm25', 'wT']);
    expect(accepted.dO).toBe(7.2);
    expect(accepted.wT).toBe(21.4);
  });

  it('simulator normalizes lowercase aliases TO the canonical casing', () => {
    expect(deviceSimulator.canonicalSensorKey('do')).toBe('dO');
    expect(deviceSimulator.canonicalSensorKey('wt')).toBe('wT');
    expect(deviceSimulator.canonicalSensorKey('dO')).toBe('dO');
    const sensors = deviceSimulator.buildSensors(deviceSimulator.DEVICES[0]);
    const keys = Object.keys(sensors);
    expect(keys).toContain('dO');
    expect(keys).toContain('wT');
    expect(keys).not.toContain('do');
    expect(keys).not.toContain('wt');
  });

  it('MQTT adapter forwards payload sensor keys untouched', () => {
    const handlers = {};
    const fakeClient = {
      connected: true,
      on: (event, fn) => { (handlers[event] || (handlers[event] = [])).push(fn); },
      subscribe: vi.fn(),
      publish: vi.fn(),
      end: vi.fn(),
    };
    const adapter = new MqttAdapter();
    const received = [];
    adapter.onData(data => received.push(data));
    adapter.connect({ connect: () => fakeClient });
    (handlers.connect || []).forEach(fn => fn());
    (handlers.message || []).forEach(fn => fn(
      'pern/sensors/esp-1/data',
      Buffer.from(JSON.stringify({ sensors: { dO: 6.4, wT: 21.5 } }))
    ));
    adapter.disconnect();

    expect(received).toHaveLength(1);
    expect(received[0].device).toBe('esp-1');
    expect(received[0].sensors).toEqual({ dO: 6.4, wT: 21.5 });
    expect(Object.keys(received[0].sensors)).toEqual(['dO', 'wT']);
  });

  it('simple alert matching resolves lowercase rule aliases against canonical reading keys', () => {
    expect(alertEngine.sensorValue({ dO: 6 }, 'do')).toBe(6);
    expect(alertEngine.sensorValue({ dO: 6 }, 'dO')).toBe(6);
    expect(alertEngine.sensorValue({ wT: 22 }, 'wt')).toBe(22);
  });
});

// ---------------------------------------------------------------------------
// 5. Notification dispatcher
// ---------------------------------------------------------------------------

describe('notification dispatcher verification', () => {
  it('dispatches in-app through the wired broadcaster and records the log', async () => {
    const broadcast = vi.fn();
    dispatcher.setWsBroadcaster(broadcast, () => 2);

    const results = await dispatcher.dispatch({
      title: 't', message: 'm', severity: 'critical', channels: ['in-app'],
    });

    expect(results).toEqual([{ channel: 'in-app', sent: true }]);
    expect(broadcast).toHaveBeenCalledWith('t', 'm', 'critical');
    expect(dispatcher.getWsClientCount()).toBe(2);
    const log = dispatcher.getDispatchLog(1)[0];
    expect(log.title).toBe('t');
    expect(log.channels).toEqual(['in-app']);
    expect(log.results).toEqual([{ channel: 'in-app', sent: true }]);
  });

  it('reports unconfigured channels honestly instead of pretending to send', async () => {
    const results = await dispatcher.dispatch({
      title: 't', message: 'm', channels: ['email', 'slack', 'sms'],
    });
    expect(results).toEqual([
      { channel: 'email', sent: false, reason: 'not-configured' },
      { channel: 'slack', sent: false, reason: 'not-configured' },
      { channel: 'sms', sent: false, reason: 'not-configured' },
    ]);
  });

  it('treats a comma-separated string as a channel list, not characters', async () => {
    dispatcher.setWsBroadcaster(vi.fn(), () => 0);
    const results = await dispatcher.dispatch({
      title: 't', message: 'm', channels: 'in-app, unknown-channel',
    });
    expect(results).toEqual([
      { channel: 'in-app', sent: true },
      { channel: 'unknown-channel', sent: false, reason: 'unknown-channel' },
    ]);
  });

  it('reports channel configuration status', () => {
    const status = dispatcher.getChannelStatus();
    expect(status).toHaveProperty('inApp');
    expect(status).toHaveProperty('ntfy');
    expect(status.email.configured).toBe(Boolean(process.env.SMTP_HOST));
  });
});
