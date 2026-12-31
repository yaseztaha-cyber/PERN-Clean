/**
 * Subagent 7 (Remaining Platform Functionality & Integration) suite.
 *
 * Covers the gaps this subagent verified/fixed:
 *  - Open-Meteo scheduled ingestion persists forecast-provenance evidence and
 *    reports source health/freshness (no synthetic persistence)
 *  - OpenAQ: configured key is used, the 25 km API radius limit is enforced,
 *    latest station values/time are read, provider failures are classified,
 *    and a missing key is reported honestly
 *  - SoilGrids availability probes are cached (success + failure) and can be
 *    refreshed
 *  - MQTT: topic namespace helper + automation actuator ownership gate
 *  - Advanced alert rules execute from the ingest entry point with DB-shaped
 *    rows (JSON string conditions)
 *  - Reports: real JSON/CSV/PDF artifacts with provenance and tenant scoping
 *  - Protocol status: frontend map contract + adapter list + MQTT namespace
 */

// node-fetch is a CJS function. Returning the function itself (with a
// `default` self-reference for ESM interop) keeps the ntfy call off the network.
vi.mock('node-fetch', () => {
  const fn = vi.fn().mockResolvedValue({ ok: true });
  fn.default = fn;
  return fn;
});

const request = require('supertest');
const express = require('express');

const db = require('../db');
const { pool } = require('../models/connection');
const globalIngestion = require('../services/global-ingestion');
const trustEngine = require('../services/trust-engine');
const openMeteo = require('../services/sources/open-meteo-source');
const openaq = require('../services/sources/openaq-source');
const soilgrids = require('../services/soilgrids-client');
const mqttTopics = require('../protocols/mqtt-topics');
const automationEngine = require('../services/automation-engine');
const alertEngine = require('../services/alert-engine');
const advancedAlertEngine = require('../services/advanced-alert-engine');

async function withEnv(name, value, fn) {
  const old = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  try {
    return await fn();
  } finally {
    if (old === undefined) delete process.env[name];
    else process.env[name] = old;
  }
}

function makeApp(router, mount, user = { sub: 'u1', role: 'viewer' }, orgId = 'org-a') {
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

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// 1. Open-Meteo ingestion
// ---------------------------------------------------------------------------

describe('Open-Meteo scheduled ingestion', () => {
  function mockIngestDb() {
    vi.spyOn(db, 'upsertGlobalDataSource').mockResolvedValue({});
    vi.spyOn(db, 'setSourceLastFetch').mockResolvedValue({});
    vi.spyOn(db, 'createVirtualSensor').mockResolvedValue({ id: 1 });
    vi.spyOn(trustEngine, 'computeConfidenceWithAI').mockResolvedValue(0.8);
    return vi.spyOn(db, 'saveExternalReading').mockResolvedValue({ id: 1 });
  }

  it('persists forecast-provenance evidence and marks the source fresh', async () => {
    const save = mockIngestDb();
    vi.spyOn(openMeteo, 'fetchByGeo').mockResolvedValue({
      latitude: 30.0444, longitude: 31.2357, timestamp: '2026-12-24T00:00:00.000Z',
      simulated: false, temperature: 19.2, temperature_max: 26.9, precipitation: 0,
    });
    const source = globalIngestion.registerSource(
      globalIngestion.getSourceDefinitions().find(s => s.id === 'open_meteo')
    );

    const normalized = await globalIngestion.fetchFromSource(source, 30.0444, 31.2357);

    expect(normalized).not.toBeNull();
    expect(normalized.provenance).toBe('forecast');
    expect(normalized.parameters.temperature).toMatchObject({ value: 19.2 });
    expect(save).toHaveBeenCalledWith(expect.objectContaining({
      sourceType: 'open_meteo', provenance: 'forecast',
    }));
    const health = globalIngestion.getStats().sources.open_meteo;
    expect(health.status).toBe('ok');
    expect(health.fresh).toBe(true);
    expect(health.consecutive_failures).toBe(0);
  });

  it('never persists adapter simulation', async () => {
    const save = mockIngestDb();
    vi.spyOn(openMeteo, 'fetchByGeo').mockResolvedValue({ simulated: true, temperature: 20 });
    const source = globalIngestion.registerSource(
      globalIngestion.getSourceDefinitions().find(s => s.id === 'open_meteo')
    );

    const result = await globalIngestion.fetchFromSource(source, 30, 31);

    expect(result).toBeNull();
    expect(save).not.toHaveBeenCalled();
    const health = globalIngestion.getStats().sources.open_meteo;
    expect(health.status).toBe('unavailable');
    expect(health.kind).toBe('synthetic_fallback');
    expect(health.consecutive_failures).toBeGreaterThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------------
// 2. OpenAQ
// ---------------------------------------------------------------------------

describe('OpenAQ adapter', () => {
  it('clamps the search radius to 25 km and reads latest station values', async () => {
    await withEnv('OPENAQ_API_KEY', 'test-key', async () => {
      const urls = [];
      vi.stubGlobal('fetch', vi.fn(async (url) => {
        urls.push(String(url));
        if (String(url).includes('/v3/locations?')) {
          return {
            ok: true,
            json: async () => ({
              results: [{
                id: 777, name: 'Cairo Station',
                coordinates: { latitude: 30.11, longitude: 31.22 },
                sensors: [{ id: 9, parameter: { name: 'pm25', units: 'µg/m³' } }],
              }],
            }),
          };
        }
        if (String(url).includes('/v3/locations/777/latest')) {
          return {
            ok: true,
            json: async () => ({
              results: [{ sensorsId: 9, value: 12.5, datetime: { utc: '2026-12-23T10:00:00Z' } }],
            }),
          };
        }
        throw new Error(`unexpected url ${url}`);
      }));

      const out = await openaq.fetchByLocation(30, 31, 50);

      expect(urls[0]).toContain('radius=25000');
      expect(urls[0]).not.toContain('radius=50000');
      expect(out).toMatchObject({
        station_id: '777', station_name: 'Cairo Station',
        latitude: 30.11, longitude: 31.22,
        timestamp: '2026-12-23T10:00:00.000Z', time_precision: 'hour',
      });
      expect(out.pm25).toEqual({ value: 12.5, unit: 'µg/m³' });
      expect(out.simulated).toBeUndefined();
    });
  });

  it('reports the provider failure so health is classified by cause', async () => {
    await withEnv('OPENAQ_API_KEY', 'test-key', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('OpenAQ HTTP 429')));

      const out = await openaq.fetchByLocation(30, 31);

      expect(out.simulated).toBe(true);
      expect(out.simulation_reason).toContain('429');
      expect(globalIngestion._classifyFailure(
        'openaq', new Error(`adapter fell back to synthetic data: ${out.simulation_reason}`)
      )).toBe('rate_limited');
    });
  });

  it('is skipped honestly when no key is configured', async () => {
    await withEnv('OPENAQ_API_KEY', undefined, async () => {
      expect(openaq.configStatus()).toMatchObject({ configured: false, apiKeyEnv: 'OPENAQ_API_KEY' });
      const out = await openaq.fetchByLocation(30, 31);
      expect(out.simulated).toBe(true);
    });
  });
});

// ---------------------------------------------------------------------------
// 3. SoilGrids
// ---------------------------------------------------------------------------

describe('SoilGrids availability caching', () => {
  afterEach(() => soilgrids.clearCache());

  it('caches a successful probe and refreshes on force', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, text: async () => '<WCS_Capabilities/>' });
    vi.stubGlobal('fetch', fetchMock);
    soilgrids.clearCache();

    const first = await soilgrids.checkAvailability('sand.map');
    const cached = await soilgrids.checkAvailability('sand.map');
    expect(first).toEqual(cached);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const refreshed = await soilgrids.checkAvailability('sand.map', { force: true });
    expect(refreshed.available).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns unavailable instead of throwing when the provider is down', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ENOTFOUND maps.isric.org')));
    soilgrids.clearCache();

    await expect(soilgrids.checkAvailability('sand.map')).resolves.toMatchObject({ available: false });
  });
});

// ---------------------------------------------------------------------------
// 4. MQTT namespace + actuator ownership
// ---------------------------------------------------------------------------

describe('MQTT topic namespace', () => {
  it('defaults to the shared historical root', () => {
    expect(mqttTopics.topicRoot({})).toBe('pern');
    expect(mqttTopics.isIsolated({})).toBe(false);
  });

  it('builds namespaced topics from PERN_MQTT_TOPIC_ROOT', async () => {
    await withEnv('PERN_MQTT_TOPIC_ROOT', 'pern-clean', async () => {
      expect(mqttTopics.isIsolated()).toBe(true);
      expect(mqttTopics.sensorDataWildcard()).toBe('pern-clean/sensors/+/data');
      expect(mqttTopics.deviceCommand('d1', 'fan')).toBe('pern-clean/devices/d1/actuators/fan/command');
      expect(mqttTopics.isOwnTopic('pern-clean/devices/d1/status')).toBe(true);
      expect(mqttTopics.isOwnTopic('pern/devices/d1/status')).toBe(false);
    });
  });

  it('never builds malformed topics from an invalid override', () => {
    expect(mqttTopics.normalizeRoot('bad root!')).toBe('pern');
    expect(mqttTopics.normalizeRoot('/pern-clean/')).toBe('pern-clean');
  });
});

describe('automation actuator ownership gate', () => {
  const autoRule = (overrides = {}) => ({
    id: 'auto-own-1', name: 'fan rule', sensor: 'pm25', operator: '>', threshold: 10,
    action: { device: 'target-1', actuator: 'fan', command: 'on' },
    enabled: true, organization_id: 'org-a', ...overrides,
  });

  afterEach(() => automationEngine.setMqttClient(null));

  function mockAutomationDeps() {
    vi.spyOn(db, 'getDeviceOrganization').mockResolvedValue('org-a');
    vi.spyOn(db, 'saveAutomationLog').mockResolvedValue();
    vi.spyOn(db, 'triggerAlert').mockResolvedValue({ id: 1 });
    vi.spyOn(db, 'logActuatorCommand').mockResolvedValue();
  }

  it('does not publish to a device that is not registered in this deployment', async () => {
    const publish = vi.fn();
    automationEngine.setMqttClient({ connected: true, publish });
    automationEngine.reloadRules([autoRule()]);
    mockAutomationDeps();
    vi.spyOn(db, 'getDevice').mockResolvedValue(null);

    await automationEngine.evaluateRules({ device: 'src-1', sensors: { pm25: 50 } });

    expect(publish).not.toHaveBeenCalled();
    expect(db.logActuatorCommand).not.toHaveBeenCalled();
  });

  it('does not publish to a device owned by another organization', async () => {
    const publish = vi.fn();
    automationEngine.setMqttClient({ connected: true, publish });
    automationEngine.reloadRules([autoRule({ id: 'auto-own-2' })]);
    mockAutomationDeps();
    vi.spyOn(db, 'getDevice').mockResolvedValue({ id: 'target-1', organization_id: 'org-b' });

    await automationEngine.evaluateRules({ device: 'src-1', sensors: { pm25: 50 } });

    expect(publish).not.toHaveBeenCalled();
  });

  it('publishes to an owned device on the deployment topic', async () => {
    const publish = vi.fn((topic, payload, opts, cb) => { if (cb) cb(null); });
    automationEngine.setMqttClient({ connected: true, publish });
    automationEngine.reloadRules([autoRule({ id: 'auto-own-3' })]);
    mockAutomationDeps();
    vi.spyOn(db, 'getDevice').mockResolvedValue({ id: 'target-1', organization_id: 'org-a' });

    await automationEngine.evaluateRules({ device: 'src-1', sensors: { pm25: 50 } });

    expect(publish).toHaveBeenCalledWith(
      'pern/devices/target-1/actuators/fan/command',
      expect.any(String),
      { qos: 1 },
      expect.any(Function),
    );
    expect(db.logActuatorCommand).toHaveBeenCalled();
    // The automation alert is stamped with the rule's org.
    expect(db.triggerAlert).toHaveBeenCalledWith(expect.objectContaining({ organizationId: 'org-a' }));
  });
});

// ---------------------------------------------------------------------------
// 4b. Actuator command ownership (routes/actuators.js)
// ---------------------------------------------------------------------------

describe('actuator command ownership gate', () => {
  const actuatorsRouter = require('../routes/actuators');

  function actuatorApp(mqttClient = null) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = { sub: 'op-1', role: 'operator' };
      req.userId = 'op-1';
      req.orgId = 'org-a';
      next();
    });
    if (mqttClient) app.set('mqttClient', mqttClient);
    app.use('/api/actuators', actuatorsRouter);
    return app;
  }

  beforeEach(() => {
    vi.spyOn(db, 'logActuatorCommand').mockResolvedValue({});
  });

  it('rejects a device that does not exist with a uniform 404', async () => {
    vi.spyOn(db, 'getDevice').mockResolvedValue(null);
    const publish = vi.fn();
    const res = await request(actuatorApp({ connected: true, publish }))
      .post('/api/actuators/command')
      .send({ deviceId: 'ghost', actuator: 'fan', command: 'on' });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(publish).not.toHaveBeenCalled();
    expect(db.logActuatorCommand).not.toHaveBeenCalled();
  });

  it('rejects a foreign-org device exactly like an unknown one (no existence leak)', async () => {
    vi.spyOn(db, 'getDevice').mockResolvedValue({ id: 'foreign', organization_id: 'org-b' });
    const publish = vi.fn();
    const foreign = await request(actuatorApp({ connected: true, publish }))
      .post('/api/actuators/command')
      .send({ deviceId: 'foreign', actuator: 'fan', command: 'on' });

    db.getDevice.mockResolvedValue(null);
    const unknown = await request(actuatorApp({ connected: true, publish }))
      .post('/api/actuators/command')
      .send({ deviceId: 'unknown', actuator: 'fan', command: 'on' });

    expect(foreign.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(foreign.body.error.code).toBe(unknown.body.error.code);
    expect(foreign.body.error.message).toBe(unknown.body.error.message);
    expect(publish).not.toHaveBeenCalled();
  });

  it('commands an owned device on the deployment topic', async () => {
    vi.spyOn(db, 'getDevice').mockResolvedValue({ id: 'dev-1', organization_id: 'org-a' });
    const publish = vi.fn((topic, payload, opts, cb) => { if (cb) cb(null); });

    const res = await request(actuatorApp({ connected: true, publish }))
      .post('/api/actuators/command')
      .send({ deviceId: 'dev-1', actuator: 'fan', command: 'on' });

    expect(res.status).toBe(200);
    expect(res.body.topic).toBe('pern/devices/dev-1/actuators/fan/command');
    expect(publish).toHaveBeenCalledWith(
      'pern/devices/dev-1/actuators/fan/command', expect.any(String), { qos: 1 }, expect.any(Function),
    );
    expect(db.logActuatorCommand).toHaveBeenCalledWith(expect.objectContaining({ deviceId: 'dev-1', orgId: 'org-a' }));
  });
});

// ---------------------------------------------------------------------------
// 4c. Inbound MQTT channel authorization policy
// ---------------------------------------------------------------------------

describe('inbound MQTT channel authorization', () => {
  const { authorizeInbound, classifyTopic } = require('../protocols/mqtt-inbound-auth');

  const deps = (overrides = {}) => ({
    verifyDeviceApiKey: vi.fn().mockResolvedValue(true),
    getDevice: vi.fn().mockResolvedValue({ id: 'dev-1', organization_id: 'org-a' }),
    ...overrides,
  });

  it('classifies namespaced channels and rejects foreign namespaces', async () => {
    expect(classifyTopic('pern/devices/dev-1/status').kind).toBe('device_status');
    expect(classifyTopic('pern/devices/dev-1/ota/status').kind).toBe('ota_status');
    expect(classifyTopic('pern/devices/dev-1/config/ack').kind).toBe('config_ack');
    expect(classifyTopic('pern/devices/dev-1/actuators/fan/status').kind).toBe('actuator_status');
    const verdict = await authorizeInbound({ topic: 'other/sensors/dev-1/data', payload: {}, deps: deps() });
    expect(verdict).toMatchObject({ accepted: false, reason: 'foreign_namespace' });
  });

  it('keeps the sensor channel rule: key only when ENFORCE_DEVICE_AUTH=true', async () => {
    const open = deps();
    expect((await authorizeInbound({ topic: 'pern/sensors/dev-1/data', payload: {}, env: {}, deps: open })).accepted).toBe(true);
    expect(open.verifyDeviceApiKey).not.toHaveBeenCalled();

    const enforced = deps({ verifyDeviceApiKey: vi.fn().mockResolvedValue(false) });
    const denied = await authorizeInbound({
      topic: 'pern/sensors/dev-1/data', payload: { apiKey: 'bad' },
      env: { ENFORCE_DEVICE_AUTH: 'true' }, deps: enforced,
    });
    expect(denied).toMatchObject({ accepted: false, reason: 'invalid_device_key', deviceId: 'dev-1' });
    expect(enforced.verifyDeviceApiKey).toHaveBeenCalledWith('dev-1', 'bad');
  });

  it.each([
    ['device status', 'pern/devices/dev-1/status'],
    ['heartbeat', 'pern/devices/dev-1/heartbeat'],
    ['actuator status', 'pern/devices/dev-1/actuators/fan/status'],
    ['OTA status', 'pern/devices/dev-1/ota/status'],
    ['config ack', 'pern/devices/dev-1/config/ack'],
  ])('%s from an unregistered device is rejected', async (_label, topic) => {
    const verdict = await authorizeInbound({
      topic, payload: { state: 'on' }, env: {}, deps: deps({ getDevice: vi.fn().mockResolvedValue(null) }),
    });
    expect(verdict).toMatchObject({ accepted: false, reason: 'unknown_device' });
  });

  it('accepts registered-device feedback and requires a key when enforcing', async () => {
    const accepted = await authorizeInbound({ topic: 'pern/devices/dev-1/status', payload: {}, env: {}, deps: deps() });
    expect(accepted).toMatchObject({ accepted: true, channel: 'device_status', deviceId: 'dev-1' });

    const invalid = await authorizeInbound({
      topic: 'pern/devices/dev-1/config/ack', payload: { apiKey: 'bad' },
      env: { ENFORCE_DEVICE_AUTH: 'true' },
      deps: deps({ verifyDeviceApiKey: vi.fn().mockResolvedValue(false) }),
    });
    expect(invalid).toMatchObject({ accepted: false, reason: 'invalid_device_key' });
  });

  it('rejects a payload that claims a different device than the topic', async () => {
    const verdict = await authorizeInbound({
      topic: 'pern/devices/dev-1/actuators/fan/status',
      payload: { device: 'dev-2', state: 'on' },
      env: {}, deps: deps(),
    });
    expect(verdict).toMatchObject({ accepted: false, reason: 'device_mismatch', deviceId: 'dev-1' });
  });
});

// ---------------------------------------------------------------------------
// 5. Advanced alerts from the ingest entry point (DB-shaped rows)
// ---------------------------------------------------------------------------

describe('advanced alert rules execute from the ingest entry point', () => {
  afterEach(() => {
    advancedAlertEngine.clearCooldowns();
    advancedAlertEngine.reloadRules([]);
    advancedAlertEngine.markDirty();
    alertEngine.reloadRules([]);
    alertEngine.clearCooldowns();
    alertEngine._lastEmptyLoad = 0;
  });

  it('evaluates a DB row whose JSONB conditions arrive as a JSON string', async () => {
    vi.spyOn(db, 'getAlertRules').mockResolvedValue([]);
    vi.spyOn(db, 'getAdvancedAlertRules').mockResolvedValue([{
      id: 'aar-db-1',
      name: 'db shaped rule',
      conditions: JSON.stringify([{ sensor: 'pm25', operator: '>', value: 10 }]),
      logic: 'AND',
      action: JSON.stringify({ severity: 'high' }),
      cooldown_minutes: 15,
      enabled: true,
      organization_id: 'org-a',
    }]);
    vi.spyOn(db, 'getDeviceOrganization').mockResolvedValue('org-a');
    vi.spyOn(db, 'findOpenAlertByDedupKey').mockResolvedValue(null);
    const trigger = vi.spyOn(db, 'triggerAlert').mockResolvedValue({ id: 42 });
    vi.spyOn(db, 'logAdvancedAlertExecution').mockResolvedValue();

    alertEngine._lastEmptyLoad = 0;
    advancedAlertEngine.markDirty();
    await alertEngine.evaluateAlertRules({ device: 'dev-a', sensors: { pm25: 42 } });

    expect(trigger).toHaveBeenCalledWith(expect.objectContaining({
      alertRuleId: 'aar-db-1',
      organizationId: 'org-a',
      dedupKey: 'aar:aar-db-1:dev-a:pm25',
      severity: 'high',
    }));
  });
});

// ===========================================================================
// 6. Reports: real artifacts with provenance
// ===========================================================================

describe('reports route', () => {
  const reportsRouter = require('../routes/reports');

  const reading = {
    id: 1,
    device_id: 'dev-1',
    created_at: '2026-12-23T10:00:00.000Z',
    sensors: { pm25: 12.5, tmp: 22 },
    provenance: 'measured',
    source: 'mqtt',
  };
  const alert = {
    id: 9, triggered_at: '2026-12-23T11:00:00.000Z', device_id: 'dev-1',
    sensor: 'pm25', value: 80, severity: 'high', message: 'PM2.5 high',
    acknowledged: false,
  };

  function mockReportDb(readings = [reading], alerts = [alert]) {
    return {
      readings: vi.spyOn(db, 'getReadingsByDateRange').mockResolvedValue(readings),
      alerts: vi.spyOn(db, 'getAlertHistory').mockResolvedValue(alerts),
    };
  }

  it('returns a structured summary with provenance (JSON)', async () => {
    const deps = mockReportDb();

    const res = await request(makeApp(reportsRouter, '/api/reports'))
      .post('/api/reports/generate')
      .send({ type: 'air', device: 'dev-1' });

    expect(res.status).toBe(200);
    expect(res.body.summary).toMatchObject({
      totalReadings: 1, totalAlerts: 1,
      byProvenance: { measured: 1 }, sources: ['mqtt'],
    });
    expect(res.body.readings[0]).toMatchObject({ device_id: 'dev-1', provenance: 'measured' });
    // Tenant scoping: viewer is confined to its own org.
    expect(deps.readings).toHaveBeenCalledWith(undefined, undefined, 'dev-1', 200, 'org-a');
    expect(deps.alerts).toHaveBeenCalledWith(expect.objectContaining({ orgId: 'org-a', deviceId: 'dev-1' }));
  });

  it('generates a CSV with sensor columns and provenance', async () => {
    mockReportDb();

    const res = await request(makeApp(reportsRouter, '/api/reports'))
      .post('/api/reports/generate')
      .send({ type: 'daily', format: 'csv' });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('.csv');
    const text = res.text;
    expect(text.split('\n')[0]).toBe('"timestamp","device","provenance","source","pm25","tmp"');
    expect(text).toContain('"measured"');
    expect(text).toContain('"12.5"');
  });

  it('generates a real PDF document', async () => {
    mockReportDb();

    const res = await request(makeApp(reportsRouter, '/api/reports'))
      .post('/api/reports/generate')
      .send({ type: 'risk', format: 'pdf' });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    const body = Buffer.isBuffer(res.body) ? res.body : Buffer.from(res.body || '');
    expect(body.slice(0, 4).toString('latin1')).toBe('%PDF');
    expect(body.length).toBeGreaterThan(500);
  });

  it('refuses to generate an empty artifact', async () => {
    mockReportDb([], []);

    const res = await request(makeApp(reportsRouter, '/api/reports'))
      .post('/api/reports/generate')
      .send({ type: 'daily', format: 'pdf' });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('EXPORT_EMPTY');
  });

  it('rejects an unsupported format', async () => {
    const res = await request(makeApp(reportsRouter, '/api/reports'))
      .post('/api/reports/generate')
      .send({ type: 'daily', format: 'xml' });
    expect(res.status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// 7. Protocol status contract + tenant-scoped reading queries
// ---------------------------------------------------------------------------

describe('protocol status route', () => {
  const protocolsRouter = require('../routes/protocols');

  it('answers the frontend map contract and the adapter list', async () => {
    const app = express();
    app.set('mqttClient', { connected: true });
    app.use('/api/protocols', protocolsRouter);

    const res = await request(app).get('/api/protocols/status');

    expect(res.status).toBe(200);
    expect(res.body.protocols).toMatchObject({ HTTP: expect.any(Boolean), WebSocket: expect.any(Boolean), MQTT: true });
    expect(Array.isArray(res.body.adapters)).toBe(true);
    expect(res.body.mqtt).toEqual({ topic_root: 'pern', isolated: false });
  });

  it('surfaces the configured MQTT namespace', async () => {
    await withEnv('PERN_MQTT_TOPIC_ROOT', 'pern-clean', async () => {
      const app = express();
      app.set('mqttClient', { connected: true });
      app.use('/api/protocols', protocolsRouter);
      const res = await request(app).get('/api/protocols/status');
      expect(res.body.mqtt).toEqual({ topic_root: 'pern-clean', isolated: true });
    });
  });
});

describe('system health honesty', () => {
  const systemRouter = require('../routes/system');

  it('reports durable persistence only when PostgreSQL is available', async () => {
    const app = express();
    app.set('mqttClient', null);
    app.use('/', systemRouter);
    const available = vi.spyOn(db, 'isAvailable').mockReturnValue(false);

    const memory = await request(app).get('/api/health');
    expect(memory.status).toBe(200);
    expect(memory.body.persistence).toBe('in-memory');

    available.mockReturnValue(true);
    const postgres = await request(app).get('/api/health');
    expect(postgres.body.persistence).toBe('postgres');
  });
});

describe('tenant-scoped reading history', () => {
  it('adds the device-organization filter when an org is given', async () => {
    const query = vi.spyOn(pool, 'query').mockResolvedValue({ rows: [] });

    await db.getReadingsByDateRange(null, null, null, 10, 'org-a');

    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('organization_id');
    expect(params).toEqual(['org-a', 10]);
  });
});
