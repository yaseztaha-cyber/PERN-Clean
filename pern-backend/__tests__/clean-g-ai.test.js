// Subagent G (AI & Research) completion tests.
//
// Scope: end-to-end grounding with a mocked transport, the client-context
// boundary, inherited anti-invention rules, and provider error paths
// (no key / timeout / 429 / malformed JSON).
//
// The LLM provider is a local HTTP server that records every request body and
// replies with canned OpenAI-compatible payloads, so the real llm-client /
// ai-copilot / root-cause / rule-generator / ai-service code runs end to end
// without network or a real key. The DB module is monkey-patched per test.
// No secret is ever set to a real value or printed.

const http = require('http');
const aiProvider = require('../services/ai-provider');
const llmClient = require('../services/llm-client');
const db = require('../db');
const aiCopilot = require('../services/ai-copilot');
const aiService = require('../services/ai-service');
const rootCause = require('../services/root-cause');
const ruleGenerator = require('../services/rule-generator');
const chatbot = require('../routes/chatbot');
const aiCache = require('../services/ai-cache');

const PROVIDER_ENV_KEYS = ['AI_PROVIDER', 'AI_MODEL', 'AI_BASE_URL', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'LLM_TIMEOUT_MS'];
// Fixture-only key; never a real credential and never printed in assertions.
const FAKE_KEY = 'sk-testfixture000000000000000000000000000000000000';

const realDbFns = {
  getRecentReadings: db.getRecentReadings,
  getDeviceReadings: db.getDeviceReadings,
  getDevices: db.getDevices,
  getAlerts: db.getAlerts,
};

let savedEnv = {};
let provider;
let providerUrl;
let handler;
let received;

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => { data += chunk; });
    req.on('end', () => resolve(data));
  });
}

function completion(content) {
  return {
    status: 200,
    json: {
      model: 'mock-model',
      choices: [{ message: { role: 'assistant', content } }],
      usage: { prompt_tokens: 11, completion_tokens: 7 },
    },
  };
}

beforeAll(async () => {
  provider = http.createServer(async (req, res) => {
    const raw = await readBody(req);
    let body = null;
    try { body = JSON.parse(raw); } catch { /* recorded as raw */ }
    received.push({ url: req.url, body, raw });
    const out = handler ? handler(body, received.length) : completion('{"answer":"ok","confidence":0.1}');
    if (out.hang) return; // never respond: exercises the client timeout
    res.writeHead(out.status || 200, { 'Content-Type': 'application/json' });
    res.end(out.raw !== undefined ? out.raw : JSON.stringify(out.json));
  });
  await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
  providerUrl = `http://127.0.0.1:${provider.address().port}/v1`;
});

afterAll(async () => {
  if (provider) {
    provider.closeAllConnections?.();
    await new Promise((resolve) => provider.close(resolve));
  }
});

beforeEach(() => {
  savedEnv = {};
  for (const k of PROVIDER_ENV_KEYS) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
  process.env.AI_PROVIDER = 'openrouter';
  process.env.AI_BASE_URL = providerUrl;
  process.env.OPENROUTER_API_KEY = FAKE_KEY;
  handler = null;
  received = [];
  aiCache.clearCache();
  db.getRecentReadings = async () => [];
  db.getDeviceReadings = async () => [];
  db.getDevices = async () => [];
  db.getAlerts = async () => [];
});

afterEach(() => {
  Object.assign(db, realDbFns);
  for (const k of PROVIDER_ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

const DB_ROWS = [
  { sensors: { pm25: 18, ph: 7.1, hum: 40 }, recorded_at: '2026-12-23T10:00:00Z' },
  { sensors: { pm25: 42, ph: 7.3, hum: 55 }, recorded_at: '2026-12-23T11:00:00Z' },
];

describe('grounding: DB evidence -> prompt -> answer path (mocked provider)', () => {
  it('feeds only DB-derived evidence to the LLM and returns its grounded answer', async () => {
    db.getRecentReadings = async () => DB_ROWS;
    handler = () => completion('{"answer":"PM2.5 is 42 ug/m3, above the recommended range.","confidence":0.9}');

    const result = await aiCopilot.runCopilot({ question: 'What is the current PM2.5 level?' });

    expect(received).toHaveLength(1);
    const system = received[0].body.messages[0].content;
    const user = received[0].body.messages[1].content;
    // Anti-invention contract is in the prompt.
    expect(system).toMatch(/Never invent numbers or standards/);
    expect(system).toMatch(/ONLY the JSON facts supplied/);
    // Evidence is the latest DB values, and the prompt is confined to them.
    expect(user).toContain('"pm25":42');
    expect(user).toContain('"ph":7.3');
    expect(user).toContain('Base every claim on these facts only.');
    // The answer path uses the LLM narration, still grounded.
    expect(result.answer).toBe('PM2.5 is 42 ug/m3, above the recommended range.');
    expect(result.deterministic).toBe(false);
    expect(result.grounded).toBe(true);
    expect(result.confidence).toBe(0.9);
  });

  it('selects the device-scoped evidence query when a deviceId is supplied', async () => {
    let called = null;
    db.getDeviceReadings = async (deviceId, limit) => {
      called = [deviceId, limit];
      return DB_ROWS;
    };
    db.getRecentReadings = async () => { throw new Error('unscoped query must not run'); };

    const ctx = await aiCopilot.gatherContext({ deviceId: 'esp32-lab-001', limit: 5 });

    expect(called).toEqual(['esp32-lab-001', 5]);
    expect(ctx.current.pm25).toBe(42);
    expect(ctx.readingCount).toBe(2);
  });

  it('falls back to the deterministic evidence answer when the LLM returns malformed JSON', async () => {
    db.getRecentReadings = async () => DB_ROWS;
    handler = () => completion('Sure! The PM2.5 level is probably fine.');

    const result = await aiCopilot.runCopilot({ question: 'What is the air quality right now?' });

    expect(result.deterministic).toBe(true);
    expect(result.confidence).toBeNull();
    // The fallback speaks from DB values only, never from the model's prose.
    expect(result.answer).toContain('42');
    expect(result.answer).not.toContain('probably fine');
  });

  it('does not call the LLM at all when there is no monitoring data', async () => {
    const result = await aiCopilot.runCopilot({ question: 'What is the air quality right now?' });

    expect(received).toHaveLength(0);
    expect(result.grounded).toBe(false);
    expect(result.deterministic).toBe(true);
    expect(result.answer).toMatch(/No monitoring data is available yet/);
  });

  it('degrades to the deterministic answer without a provider key (no request)', async () => {
    delete process.env.OPENROUTER_API_KEY;
    db.getRecentReadings = async () => DB_ROWS;

    const result = await aiCopilot.runCopilot({ question: 'What is the air quality right now?' });

    expect(received).toHaveLength(0);
    expect(result.deterministic).toBe(true);
    expect(result.grounded).toBe(true);
    expect(result.answer).toContain('42');
  });
});

describe('client-context boundary', () => {
  it('drops client-supplied measurements and keeps live DB values in the prompt chain', async () => {
    db.getRecentReadings = async () => DB_ROWS;

    const live = await chatbot.withLiveContext({
      pm25: 987654, // fabricated: must never reach a prompt
      virtualSensors: [{ name: 'AQI', value: 500 }],
      forecast: { center: 123 },
      location: 'Cairo',
      limit: 9999,
    });

    expect(live.pm25).toBe(42);
    expect(live.virtualSensors).toBeUndefined();
    expect(live.forecast).toBeUndefined();
    expect(live.location).toBe('Cairo');

    const prompt = aiService.buildSystemPrompt(live);
    expect(prompt).toContain('PM2.5: 42');
    expect(prompt).not.toContain('987654');
    expect(prompt).not.toContain('123');
  });

  it('accepts only selection inputs and rejects malformed limits', () => {
    expect(chatbot.liveInputFrom({
      deviceId: 'esp32-1',
      limit: -5,
      lat: 30.05,
      lng: 31.2,
      virtualSensors: [],
      pm25: 5,
      location: { nested: true },
    })).toEqual({ deviceId: 'esp32-1', lat: 30.05, lng: 31.2 });

    expect(chatbot.liveInputFrom({ limit: 'abc' })).toEqual({});
    expect(chatbot.liveInputFrom({ limit: 500 })).toEqual({ limit: 200 });
    expect(chatbot.liveInputFrom(null)).toEqual({});
  });
});

describe('anti-invention rules', () => {
  it('states the grounding rules and renders missing values as N/A', () => {
    const prompt = aiService.buildSystemPrompt({ pm25: 12 });
    expect(prompt).toMatch(/Ground every claim in the data above/);
    expect(prompt).toMatch(/Never invent measurements/);
    expect(prompt).toMatch(/insufficient data/i);
    expect(prompt).toContain('PM2.5: 12');
    expect(prompt).toContain('pH: N/A');
    expect(prompt).toContain('Temperature: N/A');
  });

  it('returns insufficient evidence without calling the LLM when nothing is grounded', async () => {
    const result = await rootCause.analyze({ sensor: 'pm25' });

    expect(received).toHaveLength(0);
    expect(result.rootCause).toMatch(/Insufficient evidence/);
    expect(result.confidence).toBe(0);
    expect(result.grounded).toBe(false);
  });

  it('reports no confident root cause when the LLM answer is not JSON', async () => {
    handler = () => completion('The sensor is definitely broken, confidence 0.99.');

    const result = await rootCause.analyze({ sensor: 'pm25', value: 90 });

    expect(result.rootCause).toBe('Unable to determine root cause');
    expect(result.confidence).toBe(0);
    expect(result.factors).toEqual([]);
    expect(result.grounded).toBe(true);
    expect(result.evidence.currentValue).toBe(90);
  });

  it('rejects a generated rule whose threshold is outside the sensor range', async () => {
    handler = () => completion(JSON.stringify({
      name: 'bad ph rule', sensor: 'ph', operator: '>', threshold: 99,
      action: { device: 'default', actuator: 'fan', command: 'on' },
      priority: 5, enabled: true,
    }));

    const result = await ruleGenerator.generateRuleFromText('If pH goes above 99 turn on the fan', {});

    expect(result.error).toMatch(/outside the physical range/);
    expect(result.rule).toBeUndefined();
  });

  it('reports a structured error when rule JSON is malformed', async () => {
    handler = () => completion('Here is your rule: turn the fan on.');

    const result = await ruleGenerator.generateRuleFromText('If PM2.5 goes above 50, turn on the fan', {});

    expect(result.error).toMatch(/Could not generate a valid rule/);
    expect(result.rule).toBeUndefined();
  });
});

describe('provider error paths', () => {
  it('names the provider env var (never a key) when unconfigured', async () => {
    delete process.env.OPENROUTER_API_KEY;
    process.env.AI_PROVIDER = 'groq';

    const result = await llmClient.callLLM({ system: 's', user: 'u' });

    expect(result.content).toBeNull();
    expect(result.error).toContain('GROQ_API_KEY not configured');
    expect(result.error).not.toContain('gsk_');
    expect(received).toHaveLength(0);
  });

  it('treats a whitespace-only key as unset', () => {
    process.env.OPENROUTER_API_KEY = '   ';
    expect(aiProvider.isConfigured()).toBe(false);
  });

  it('retries a 429 and then degrades to an error result', async () => {
    handler = () => ({ status: 429, raw: 'rate limited' });

    const result = await llmClient.callLLM({ system: 's', user: 'u' });

    expect(received).toHaveLength(3); // 3 attempts
    expect(result.content).toBeNull();
    expect(result.error).toMatch(/HTTP 429/);
    expect(result.usage).toBeNull();
  });

  it('aborts on timeout and degrades to an error result', async () => {
    process.env.LLM_TIMEOUT_MS = '150';
    handler = () => ({ hang: true });

    const result = await llmClient.callLLM({ system: 's', user: 'u' });

    expect(result.content).toBeNull();
    expect(result.error).toMatch(/abort/i);
  });

  it('returns no data for a malformed provider JSON body', async () => {
    handler = () => ({ status: 200, raw: '{"choices": [' });

    const { data, meta } = await llmClient.callJSON({ system: 's', user: 'u' });

    expect(data).toBeNull();
    expect(meta.error).toBeTruthy();
    expect(meta.content).toBeNull();
  });

  it('returns no data for a well-formed body without choices', async () => {
    handler = () => ({ status: 200, json: { model: 'mock-model', choices: [] } });

    const { data, meta } = await llmClient.callJSON({ system: 's', user: 'u' });

    expect(data).toBeNull();
    expect(meta.error).toBeNull(); // empty content is not an error, just no data
  });

  it('rejects honestly when the chatbot provider returns no choices', async () => {
    handler = () => ({ status: 200, json: { model: 'mock-model', choices: [] } });

    await expect(aiService.chat({ message: 'hello', context: {} }))
      .rejects.toThrow(/empty choices/);
  });

  it('extracts JSON from fenced and prose-wrapped replies but never invents one', () => {
    expect(llmClient.extractJSON('```json\n{"a": 1}\n```')).toEqual({ a: 1 });
    expect(llmClient.extractJSON('result: {"a": {"b": 2}} done')).toEqual({ a: { b: 2 } });
    expect(llmClient.extractJSON('{"rootCause": "unterminated')).toBeNull();
    expect(llmClient.extractJSON('no json at all')).toBeNull();
    expect(llmClient.extractJSON('')).toBeNull();
    expect(llmClient.extractJSON(null)).toBeNull();
  });
});
