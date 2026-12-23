/**
 * AI provider resolution.
 * Supports OpenRouter (default) and Groq (OpenAI-compatible, free tier).
 *
 * Env (all optional):
 *   AI_PROVIDER   = 'openrouter' | 'groq'   (auto-detected from key prefix if unset)
 *   AI_BASE_URL   = override the chat-completions base URL
 *   AI_MODEL      = model id (provider-specific)
 *   OPENROUTER_API_KEY / GROQ_API_KEY
 *
 * Auto-detection: a key beginning with "gsk_" is treated as Groq, otherwise
 * OpenRouter. This lets a Groq key placed in OPENROUTER_API_KEY work without
 * any .env change.
 *
 * Resolution is dynamic (getters re-read process.env on each access) so a
 * key/model configured after this module is first required — e.g. dotenv
 * loaded later, or tests setting env — is honoured by callers that read
 * the provider per-request. Callers that snapshot a value at import time
 * (llm-client) still capture whatever was configured at their import.
 * Whitespace-only values count as unset. An unrecognised AI_PROVIDER value
 * falls back to key-prefix auto-detection rather than silently assuming
 * OpenRouter. `apiKeyVar` names the env var the active key actually came
 * from, so "not configured" errors can name the right variable; the key
 * value itself is never exposed beyond the existing `apiKey` property
 * that server-side callers already use to authenticate.
 */

const DEFAULT_MODELS = {
  openrouter: 'nvidia/nemotron-3-super-120b-a12b:free',
  groq: 'qwen/qwen3.8-27b', // Groq-hosted model available on this key (llama-3.3-70b-versatile is not served for this account)
};

const DEFAULT_BASE_URLS = {
  openrouter: 'https://openrouter.ai/api/v1',
  groq: 'https://api.groq.com/openai/v1',
};

const KNOWN_PROVIDERS = new Set(['openrouter', 'groq']);

function envValue(name) {
  const raw = process.env[name];
  if (typeof raw !== 'string') return '';
  return raw.trim();
}

function resolve() {
  const groqKey = envValue('GROQ_API_KEY');
  const openrouterKey = envValue('OPENROUTER_API_KEY');

  let provider = envValue('AI_PROVIDER').toLowerCase();
  if (!KNOWN_PROVIDERS.has(provider)) {
    const anyKey = groqKey || openrouterKey;
    provider = anyKey.startsWith('gsk_') ? 'groq' : 'openrouter';
  }
  const isGroq = provider === 'groq';

  // Preserve the historical fallback order: the provider's own var first,
  // then the other provider's var (so a Groq key stored in
  // OPENROUTER_API_KEY still works). Track which var supplied the key.
  let apiKey = '';
  let apiKeyVar = null;
  const candidates = isGroq
    ? [['GROQ_API_KEY', groqKey], ['OPENROUTER_API_KEY', openrouterKey]]
    : [['OPENROUTER_API_KEY', openrouterKey], ['GROQ_API_KEY', groqKey]];
  for (const [name, value] of candidates) {
    if (value) { apiKey = value; apiKeyVar = name; break; }
  }

  const baseUrl = (envValue('AI_BASE_URL') || DEFAULT_BASE_URLS[provider]).replace(/\/+$/, '');
  const model = envValue('AI_MODEL') || DEFAULT_MODELS[provider];

  return { provider, baseUrl, apiKey, apiKeyVar, model };
}

const config = { isConfigured: () => !!resolve().apiKey };

for (const key of ['provider', 'baseUrl', 'apiKeyVar', 'model']) {
  Object.defineProperty(config, key, {
    enumerable: true,
    get: () => resolve()[key],
  });
}

// The key stays readable via `.apiKey` (server-side callers authenticate
// with it) but is non-enumerable, so JSON.stringify(aiProvider), object
// spreads and logger dumps can never print the secret by accident.
Object.defineProperty(config, 'apiKey', {
  enumerable: false,
  get: () => resolve().apiKey,
});

module.exports = config;
