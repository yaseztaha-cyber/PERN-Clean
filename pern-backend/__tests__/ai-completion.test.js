// Grounding + error-path tests for the owned AI services:
// ai-provider (config resolution), root-cause (evidence gate + confidence
// caps), rule-generator (rule validation). The LLM client and DB are
// monkey-patched per test — no network, no real provider key, no DB needed.

const aiProvider = require('../services/ai-provider');
const llmClient = require('../services/llm-client');
const db = require('../db');
const rootCause = require('../services/root-cause');
const ruleGenerator = require('../services/rule-generator');

const realIsConfigured = aiProvider.isConfigured;
const realCallJSON = llmClient.callJSON;
const realGetRecentReadings = db.getRecentReadings;
const realGetDeviceReadings = db.getDeviceReadings;
const realGetDevices = db.getDevices;

// Fake key strings are test fixtures only; assertions never print them.
const FAKE_GROQ_KEY = 'gsk_testfixture0000000000000000000000000000000';
const FAKE_ROUTER_KEY = 'sk-or-testfixture000000000000000000000000000000';

const PROVIDER_ENV_KEYS = ['AI_PROVIDER', 'AI_MODEL', 'AI_BASE_URL', 'GROQ_API_KEY', 'OPENROUTER_API_KEY'];
let savedEnv = {};

function clearProviderEnv() {
  for (const k of PROVIDER_ENV_KEYS) delete process.env[k];
}

beforeEach(() => {
  savedEnv = {};
  for (const k of PROVIDER_ENV_KEYS) savedEnv[k] = process.env[k];
  clearProviderEnv();
  db.getRecentReadings = async () => [];
  db.getDeviceReadings = async () => [];
  db.getDevices = async () => [];
});

afterEach(() => {
  aiProvider.isConfigured = realIsConfigured;
  llmClient.callJSON = realCallJSON;
  db.getRecentReadings = realGetRecentReadings;
  db.getDeviceReadings = realGetDeviceReadings;
  db.getDevices = realGetDevices;
  for (const k of PROVIDER_ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

describe('ai-provider resolution', () => {
  it('auto-detects Groq from a gsk_ key and reports the supplying var', () => {
    process.env.GROQ_API_KEY = FAKE_GROQ_KEY;
    expect(aiProvider.provider).toBe('groq');
    expect(aiProvider.isConfigured()).toBe(true);
    expect(aiProvider.apiKeyVar).toBe('GROQ_API_KEY');
    expect(typeof aiProvider.model).toBe('string');
    expect(aiProvider.model.length).toBeGreaterThan(0);
    expect(aiProvider.baseUrl).toContain('groq');
    // The key value itself is never part of the model/baseUrl surface.
    expect(aiProvider.model).not.toContain(FAKE_GROQ_KEY);
  });

  it('lets a Groq key stored in OPENROUTER_API_KEY resolve as Groq', () => {
    process.env.OPENROUTER_API_KEY = FAKE_GROQ_KEY;
    expect(aiProvider.provider).toBe('groq');
    expect(aiProvider.apiKeyVar).toBe('OPENROUTER_API_KEY');
    expect(aiProvider.isConfigured()).toBe(true);
  });

  it('treats whitespace-only keys as unconfigured', () => {
    process.env.GROQ_API_KEY = '   ';
    process.env.OPENROUTER_API_KEY = '';
    expect(aiProvider.isConfigured()).toBe(false);
    expect(aiProvider.apiKey).toBe('');
    expect(aiProvider.apiKeyVar).toBeNull();
  });

  it('falls back to auto-detection for an unknown AI_PROVIDER', () => {
    process.env.AI_PROVIDER = 'bogus-provider';
    process.env.GROQ_API_KEY = FAKE_GROQ_KEY;
    expect(aiProvider.provider).toBe('groq');
  });

  it('honours explicit provider + AI_MODEL/AI_BASE_URL overrides (dynamic resolution)', () => {
    process.env.AI_PROVIDER = 'openrouter';
    process.env.OPENROUTER_API_KEY = FAKE_ROUTER_KEY;
    process.env.AI_MODEL = 'custom/model-1';
    process.env.AI_BASE_URL = 'https://example.invalid/v1/';
    expect(aiProvider.provider).toBe('openrouter');
    expect(aiProvider.apiKeyVar).toBe('OPENROUTER_API_KEY');
    expect(aiProvider.model).toBe('custom/model-1');
    expect(aiProvider.baseUrl).toBe('https://example.invalid/v1');
    // Overrides are read live, not snapshotted at require time.
    process.env.AI_MODEL = 'custom/model-2';
    expect(aiProvider.model).toBe('custom/model-2');
  });
});

describe('root-cause grounding', () => {
  let llmCalls;
  let lastPrompt;

  beforeEach(() => {
    aiProvider.isConfigured = () => true;
    llmCalls = 0;
    lastPrompt = null;
    llmClient.callJSON = async (opts) => {
      llmCalls++;
      lastPrompt = opts;
      return {
        data: { rootCause: 'Possible local emission source', factors: ['traffic peak'], confidence: 0.8, recommendations: ['Cross-check a nearby sensor'] },
        meta: { error: null, model: 'test-model' },
      };
    };
  });

  it('returns insufficient-evidence WITHOUT calling the LLM when there is no value and no readings', async () => {
    const result = await rootCause.analyze({ sensor: 'zzunknown' });
    expect(llmCalls).toBe(0);
    expect(result.confidence).toBe(0);
    expect(result.grounded).toBe(false);
    expect(result.rootCause).toMatch(/Insufficient evidence/);
    expect(result.evidence.readingCount).toBe(0);
    expect(result.factors).toEqual([]);
  });

  it('still gates when the caller supplies an empty history and the DB has no readings for the sensor', async () => {
    db.getRecentReadings = async () => [{ sensors: { tmp: 20 } }, { sensors: { hum: 40 } }];
    const result = await rootCause.analyze({ sensor: 'pm25', history: [] });
    expect(llmCalls).toBe(0);
    expect(result.rootCause).toMatch(/Insufficient evidence/);
  });

  it('passes through a grounded analysis when a current value and history exist', async () => {
    const result = await rootCause.analyze({
      sensor: 'pm25', value: 82.4, threshold: 35,
      history: [{ sensors: { pm25: 20 } }, { sensors: { pm25: 30 } }, { sensors: { pm25: 82.4 } }],
    });
    expect(llmCalls).toBe(1);
    expect(result.confidence).toBeCloseTo(0.8);
    expect(result.grounded).toBe(true);
    expect(result.evidence.currentValue).toBe(82.4);
    expect(result.evidence.recentReadings).toEqual([20, 30, 82.4]);
    expect(result.rootCause).toMatch(/emission/);
  });

  it('caps LLM confidence at 0.4 when only history is present (no current value)', async () => {
    const result = await rootCause.analyze({
      sensor: 'pm25',
      history: [{ sensors: { pm25: 20 } }, { sensors: { pm25: 30 } }, { sensors: { pm25: 40 } }],
    });
    expect(result.confidence).toBeLessThanOrEqual(0.4);
    expect(lastPrompt.system).toMatch(/do not diagnose sensor, hardware, power, or communication failure/i);
  });

  it('caps LLM confidence at 0.4 when only a current value is present (no history)', async () => {
    const result = await rootCause.analyze({ sensor: 'pm25', value: 500 });
    expect(result.confidence).toBeLessThanOrEqual(0.4);
    expect(result.evidence.readingCount).toBe(0);
  });

  it('clamps out-of-range LLM confidence into [0, cap]', async () => {
    llmClient.callJSON = async () => ({
      data: { rootCause: 'x', factors: [], confidence: 47, recommendations: [] },
      meta: { error: null, model: 'test-model' },
    });
    const result = await rootCause.analyze({
      sensor: 'pm25', value: 90,
      history: [{ sensors: { pm25: 10 } }, { sensors: { pm25: 20 } }, { sensors: { pm25: 90 } }],
    });
    expect(result.confidence).toBeLessThanOrEqual(1);
    expect(result.confidence).toBeGreaterThanOrEqual(0);
  });

  it('filters non-string factors/recommendations from the LLM payload', async () => {
    llmClient.callJSON = async () => ({
      data: { rootCause: 'x', factors: [42, ' valid factor ', ''], confidence: 0.5, recommendations: [null, 'check it'] },
      meta: { error: null, model: 'test-model' },
    });
    const result = await rootCause.analyze({ sensor: 'pm25', value: 90, history: [1, 2, 3] });
    expect(result.factors).toEqual(['valid factor']);
    expect(result.recommendations).toEqual(['check it']);
  });

  it('accepts plain-number history entries', async () => {
    const result = await rootCause.analyze({ sensor: 'tmp', value: 39, history: [30, 33, 39] });
    expect(result.evidence.recentReadings).toEqual([30, 33, 39]);
  });

  it('degrades honestly when the LLM call fails', async () => {
    llmClient.callJSON = async () => ({ data: null, meta: { error: 'HTTP 503 provider unavailable', model: 'test-model' } });
    const result = await rootCause.analyze({ sensor: 'pm25', value: 90, history: [{ sensors: { pm25: 90 } }] });
    expect(result.rootCause).toMatch(/AI analysis failed/);
    expect(result.confidence).toBe(0);
    expect(result.factors).toEqual([]);
    expect(Array.isArray(result.references)).toBe(true);
  });

  it('names the missing env var (never a key value) when no provider key is configured', async () => {
    aiProvider.isConfigured = () => false;
    const result = await rootCause.analyze({ sensor: 'pm25', value: 90 });
    expect(result.confidence).toBe(0);
    expect(result.rootCause).toMatch(/not configured/);
    expect(llmCalls).toBe(0);
  });
});

describe('rule-generator grounding', () => {
  const TEXT = 'If PM2.5 goes above 50, turn on the fan';

  function validPayload(overrides = {}) {
    return {
      name: 'PM2.5 fan',
      sensor: 'pm25',
      operator: '>',
      threshold: 50,
      action: { device: 'esp32-lab-001', actuator: 'fan', command: 'on' },
      priority: 7,
      enabled: true,
      ...overrides,
    };
  }

  beforeEach(() => {
    aiProvider.isConfigured = () => true;
    llmClient.callJSON = async () => ({ data: validPayload(), meta: { error: null, model: 'test-model' } });
  });

  it('returns a sanitized rule with LLM-invented extra fields dropped', async () => {
    llmClient.callJSON = async () => ({
      data: { ...validPayload(), injected: 'evil', action: { device: 'esp32-lab-001', actuator: 'fan', command: 'on', topic: 'pern/evil' } },
      meta: { error: null, model: 'test-model' },
    });
    const result = await ruleGenerator.generateRuleFromText(TEXT, {});
    expect(result.success).toBe(true);
    expect(result.rule).toEqual({
      name: 'PM2.5 fan', sensor: 'pm25', operator: '>', threshold: 50,
      action: { device: 'esp32-lab-001', actuator: 'fan', command: 'on' },
      priority: 7, enabled: true,
    });
  });

  it('rejects a rule with no action', async () => {
    const p = validPayload(); delete p.action;
    llmClient.callJSON = async () => ({ data: p, meta: { error: null, model: 'test-model' } });
    const result = await ruleGenerator.generateRuleFromText(TEXT, {});
    expect(result.error).toMatch(/missing an action/);
  });

  it('rejects thresholds outside the physical range for the sensor', async () => {
    llmClient.callJSON = async () => ({ data: validPayload({ threshold: 5000 }), meta: { error: null, model: 'test-model' } });
    expect((await ruleGenerator.generateRuleFromText(TEXT, {})).error).toMatch(/outside the physical range/);

    llmClient.callJSON = async () => ({ data: validPayload({ sensor: 'ph', threshold: 20 }), meta: { error: null, model: 'test-model' } });
    expect((await ruleGenerator.generateRuleFromText(TEXT, {})).error).toMatch(/outside the physical range/);
  });

  it('rejects negative thresholds for non-negative sensors', async () => {
    llmClient.callJSON = async () => ({ data: validPayload({ threshold: -5 }), meta: { error: null, model: 'test-model' } });
    const result = await ruleGenerator.generateRuleFromText(TEXT, {});
    expect(result.error).toMatch(/outside the physical range/);
  });

  it('rejects device ids containing MQTT-topic metacharacters', async () => {
    for (const bad of ['a/b', 'a/#', 'a b', '../evil', 'a+b']) {
      llmClient.callJSON = async () => ({
        data: validPayload({ action: { device: bad, actuator: 'fan', command: 'on' } }),
        meta: { error: null, model: 'test-model' },
      });
      const result = await ruleGenerator.generateRuleFromText(TEXT, {});
      expect(result.error).toMatch(/invalid device/);
    }
  });

  it('requires the device to match the context device when one is supplied', async () => {
    const result = await ruleGenerator.generateRuleFromText(TEXT, { deviceId: 'esp32-other-002' });
    expect(result.error).toMatch(/does not match the context device/);
  });

  it('rejects devices absent from a populated device registry', async () => {
    db.getDevices = async () => [{ id: 'esp32-lab-001', name: 'Lab Node' }];
    llmClient.callJSON = async () => ({
      data: validPayload({ action: { device: 'esp32-ghost-999', actuator: 'fan', command: 'on' } }),
      meta: { error: null, model: 'test-model' },
    });
    const unknown = await ruleGenerator.generateRuleFromText('If PM2.5 goes above 50, turn on the fan on device esp32-ghost-999', {});
    expect(unknown.error).toMatch(/unknown device/);

    llmClient.callJSON = async () => ({ data: validPayload(), meta: { error: null, model: 'test-model' } });

    const known = await ruleGenerator.generateRuleFromText(TEXT, {});
    expect(known.success).toBe(true);
  });

  it('matches the registry by device id only, not by display name', async () => {
    // The automation engine interpolates action.device into the MQTT
    // topic pern/devices/<device>/..., which devices subscribe to by id;
    // a display name must not be accepted as the topic segment.
    db.getDevices = async () => [{ id: 'esp32-lab-001', name: 'LabNode' }];
    llmClient.callJSON = async () => ({
      data: validPayload({ action: { device: 'LabNode', actuator: 'fan', command: 'on' } }),
      meta: { error: null, model: 'test-model' },
    });
    const byName = await ruleGenerator.generateRuleFromText(TEXT, {});
    expect(byName.error).toMatch(/unknown device/);

    llmClient.callJSON = async () => ({ data: validPayload(), meta: { error: null, model: 'test-model' } });
    const byId = await ruleGenerator.generateRuleFromText(TEXT, {});
    expect(byId.success).toBe(true);
  });

  it('degrades to charset-only device checks when the registry is empty', async () => {
    db.getDevices = async () => [];
    const result = await ruleGenerator.generateRuleFromText(TEXT, {});
    expect(result.success).toBe(true);
  });

  it('rejects invalid priority and non-boolean enabled', async () => {
    llmClient.callJSON = async () => ({ data: validPayload({ priority: 99 }), meta: { error: null, model: 'test-model' } });
    expect((await ruleGenerator.generateRuleFromText(TEXT, {})).error).toMatch(/invalid priority/);

    llmClient.callJSON = async () => ({ data: validPayload({ enabled: 'yes' }), meta: { error: null, model: 'test-model' } });
    expect((await ruleGenerator.generateRuleFromText(TEXT, {})).error).toMatch(/invalid enabled/);
  });

  it('defaults priority/enabled when the LLM omits them', async () => {
    const p = validPayload(); delete p.priority; delete p.enabled;
    llmClient.callJSON = async () => ({ data: p, meta: { error: null, model: 'test-model' } });
    const result = await ruleGenerator.generateRuleFromText(TEXT, {});
    expect(result.success).toBe(true);
    expect(result.rule.priority).toBe(5);
    expect(result.rule.enabled).toBe(true);
  });

  it('rejects unknown actuators and missing commands', async () => {
    llmClient.callJSON = async () => ({
      data: validPayload({ action: { device: 'esp32-lab-001', actuator: 'laser', command: 'on' } }),
      meta: { error: null, model: 'test-model' },
    });
    expect((await ruleGenerator.generateRuleFromText(TEXT, {})).error).toMatch(/unknown actuator/);

    llmClient.callJSON = async () => ({
      data: validPayload({ action: { device: 'esp32-lab-001', actuator: 'fan' } }),
      meta: { error: null, model: 'test-model' },
    });
    expect((await ruleGenerator.generateRuleFromText(TEXT, {})).error).toMatch(/invalid command/);
  });

  it('surfaces provider errors without calling the LLM on over-long text', async () => {
    llmClient.callJSON = async () => ({ data: null, meta: { error: 'HTTP 429 rate limited', model: 'test-model' } });
    const errResult = await ruleGenerator.generateRuleFromText(TEXT, {});
    expect(errResult.error).toMatch(/rate limited/);

    let calls = 0;
    llmClient.callJSON = async () => { calls++; return { data: validPayload(), meta: { error: null, model: 't' } }; };
    const longResult = await ruleGenerator.generateRuleFromText('x'.repeat(2001), {});
    expect(longResult.error).toMatch(/at most 2000/);
    expect(calls).toBe(0);
  });

  it('reports the missing provider env var (name only) when unconfigured', async () => {
    aiProvider.isConfigured = () => false;
    const result = await ruleGenerator.generateRuleFromText(TEXT, {});
    expect(result.error).toMatch(/not configured/);
  });
});
