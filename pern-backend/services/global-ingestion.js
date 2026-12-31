/**
 * PERN v3 — Global Data Lake Aggregator Engine
 * Background worker that fetches from all external sources in parallel,
 * normalizes to unified format, applies trust scoring, persists to the
 * external_readings table, and publishes to MQTT for live dashboards.
 */
const cron = require('node-cron');
const logger = require('../utils/logger');
const db = require('../db');
const normalizer = require('./data-normalizer');
const trustEngine = require('./trust-engine');
const mqttTopics = require('../protocols/mqtt-topics');
const waqi = require('./sources/waqi-source');
const openaq = require('./sources/openaq-source');
const sensorCommunity = require('./sources/sensor-community-source');
const nasaFirms = require('./sources/nasa-firms-source');
const sentinel5p = require('./sources/sentinel5p-source');
const power = require('./sources/power-source');
const cams = require('./sources/cams-source');
const openMeteo = require('./sources/open-meteo-source');
const runLedger = require('./ingestion-runs');

// Stage-2 W6 bounds: in-memory dedupe keys are FIFO-capped so a long-lived
// scheduler process cannot grow them without limit.
const MAX_SEEN_DEDUPE_KEYS = 20000;
const DEFAULT_FETCH_TIMEOUT_MS = 30000;

const ADAPTERS = {
  waqi,
  openaq,
  sensor_community: sensorCommunity,
  nasa_firms: nasaFirms,
  sentinel_5p: sentinel5p,
  power,
  cams,
  open_meteo: openMeteo,
  // The adapter module's own id is 'open-meteo'; accept both spellings so a
  // caller can never silently get "no adapter" for the same provider.
  'open-meteo': openMeteo,
};

const SOURCES = [
  { id: 'waqi', name: 'WAQI', adapter: 'waqi', priority: 1, frequency: 15, baseTrust: 0.85, type: 'govt' },
  // OpenAQ declares that a missing key must be reported, never papered over
  // by an adapter's labeled simulation: the engine skips the call entirely.
  { id: 'openaq', name: 'OpenAQ', adapter: 'openaq', priority: 1, frequency: 30, baseTrust: 0.80, type: 'govt', skipWhenUnconfigured: true },
  { id: 'sensor_community', name: 'Sensor.Community', adapter: 'sensor_community', priority: 3, frequency: 30, baseTrust: 0.50, type: 'citizen' },
  { id: 'nasa_firms', name: 'NASA FIRMS', adapter: 'nasa_firms', priority: 2, frequency: 180, baseTrust: 0.80, type: 'satellite' },
  { id: 'sentinel_5p', name: 'Sentinel-5P', adapter: 'sentinel_5p', priority: 1, frequency: 360, baseTrust: 0.90, type: 'satellite' },
  { id: 'power', name: 'NASA POWER', adapter: 'power', priority: 1, frequency: 60, baseTrust: 0.90, type: 'satellite' },
  { id: 'cams', name: 'CAMS', adapter: 'cams', priority: 1, frequency: 60, baseTrust: 0.85, type: 'satellite' },
  // Keyless NWP forecast. Persisted like every other provider reading; the
  // feature-ETL path (services/feature-etl.js) is a separate on-demand
  // consumer, not a second scheduled producer.
  { id: 'open_meteo', name: 'Open-Meteo', adapter: 'open_meteo', priority: 2, frequency: 360, baseTrust: 0.80, type: 'nwp' },
];

// A provider's output is not always an "observation": Open-Meteo rows are
// predictions for a future time, which provenance must say out loud.
const SOURCE_PROVENANCE = { open_meteo: 'forecast', 'open-meteo': 'forecast' };

class GlobalIngestionEngine {
  constructor() {
    this.registry = new Map();
    this.workers = new Map();
    this.normalizedReadings = [];
    this.jobs = new Map();
    this.mqttClient = null;
    this.lastRunAt = null;
    this.MAX_READINGS = 10000;
    // W6: idempotency guard. Keys are added ONLY after a successful persist,
    // so a failed insert can be retried by the next run (see _dedupeInfo).
    this._seenDedupeKeys = new Set();
    this._dedupePool = null;
  }

  /** Optional fake/real pool enabling the DB-side dedupe check. */
  setDedupePool(pool) {
    this._dedupePool = pool && typeof pool.query === 'function' ? pool : null;
  }

  getDedupePool() { return this._dedupePool; }

  /** The run ledger (in-memory; see ingestion-runs.js — no table exists yet). */
  getRunLedger() { return runLedger; }

  getLastRunSummary() { return runLedger.latest(); }

  getCheckpoints() { return runLedger.allCheckpoints(); }

  /** Engine-level fetch timeout (adapters also self-timeout; this bounds a hanging adapter). */
  _fetchTimeoutMs() {
    const n = Number(process.env.PERN_INGESTION_TIMEOUT_MS);
    return Number.isFinite(n) && n > 0 ? n : DEFAULT_FETCH_TIMEOUT_MS;
  }

  _withTimeout(promise, sourceId) {
    const ms = this._fetchTimeoutMs();
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${sourceId}: adapter fetch timeout after ${ms}ms`)), ms);
      if (typeof timer.unref === 'function') timer.unref();
    });
    // Attach a catch so a late adapter rejection after a timeout win is not
    // an unhandled rejection.
    const guarded = Promise.resolve(promise).catch((err) => { throw err; });
    return Promise.race([guarded, timeout]).finally(() => clearTimeout(timer));
  }

  setMqttClient(client) {
    this.mqttClient = client;
  }

  _adapterFor(sourceId) {
    const def = SOURCES.find(s => s.id === sourceId);
    return def ? (ADAPTERS[def.adapter] || null) : null;
  }

  _isConfigured(sourceId) {
    const adapter = this._adapterFor(sourceId);
    return !(adapter && typeof adapter.isConfigured === 'function') || adapter.isConfigured();
  }

  registerSource(source) {
    const id = source.id || `src_${Date.now()}`;
    // Re-registration (every scan, every scheduler start) must not wipe the
    // runtime health of the provider: status/last success/failure counters
    // are state of the source, not of this particular registration.
    const prev = this.registry.get(id) || {};
    const entry = {
      id,
      name: source.name,
      type: source.type || prev.type || 'external',
      api_endpoint: source.url ?? prev.api_endpoint ?? null,
      country: source.country || prev.country || 'global',
      active: source.active !== undefined ? source.active : (prev.active !== undefined ? prev.active : true),
      priority: source.priority || prev.priority || 5,
      base_trust: source.baseTrust || prev.base_trust || 0.5,
      frequency_minutes: source.frequency || prev.frequency_minutes || 60,
      last_fetch: prev.last_fetch || null,
      last_success: prev.last_success || null,
      status: prev.status || null,
      last_error: prev.last_error || null,
      last_error_kind: prev.last_error_kind || null,
      consecutive_failures: prev.consecutive_failures || 0,
      skipWhenUnconfigured: source.skipWhenUnconfigured ?? prev.skipWhenUnconfigured ?? false,
      created_at: prev.created_at || new Date().toISOString(),
    };
    this.registry.set(id, entry);
    // W6 isolation: a DB/registry write failure must never abort a scan or
    // its sibling sources (previously an un-awaited rejection / sync throw
    // here propagated into runGlobalScan's sequential loop).
    try {
      const p = db.upsertGlobalDataSource({
        name: entry.name, type: entry.type, apiEndpoint: entry.api_endpoint,
        country: entry.country, active: entry.active,
        confidenceWeight: entry.base_trust, priority: entry.priority,
      });
      if (p && typeof p.catch === 'function') {
        p.catch((err) => logger.warn(`[Ingestion] upsertGlobalDataSource failed for ${id}`, { error: err && err.message }));
      }
    } catch (err) {
      logger.warn(`[Ingestion] upsertGlobalDataSource failed for ${id}`, { error: err && err.message });
    }
    return entry;
  }

  getSource(id) { return this.registry.get(id) || null; }

  listSources(activeOnly) {
    const all = Array.from(this.registry.values());
    return activeOnly ? all.filter(s => s.active) : all;
  }

  /** Static source definitions (no credentials, no runtime state). */
  getSourceDefinitions() {
    return SOURCES.map(s => ({ ...s }));
  }

  _fetchAdapter(sourceId, lat, lng) {
    const adapter = this._adapterFor(sourceId);
    if (!adapter) return null;
    switch (sourceId) {
      case 'waqi':
        return waqi.fetchByGeo(lat, lng);
      case 'openaq':
        return openaq.fetchByLocation(lat, lng);
      case 'sensor_community':
        return sensorCommunity.fetchByBox(lat + 0.5, lat - 0.5, lng + 0.5, lng - 0.5);
      case 'nasa_firms':
        return nasaFirms.fetchFires(lat, lng);
      case 'sentinel_5p':
        return sentinel5p.fetchSatelliteData(lat, lng);
      case 'power':
        return power.fetchByGeo(lat, lng);
      case 'cams':
        return cams.fetchByLocation(lat, lng);
      case 'open_meteo':
      case 'open-meteo':
        return openMeteo.fetchByGeo(lat, lng);
      default:
        return null;
    }
  }

  /**
   * Failure taxonomy (A6): every provider failure is classified so callers
   * and UIs can distinguish missing config from outages from empty results.
   */
  _classifyFailure(sourceId, err) {
    // An adapter fallback carries the provider's real failure after this
    // prefix; classify the cause, not the word "synthetic".
    const msg = ((err && err.message) || '').replace(/^adapter fell back to synthetic data:\s*/i, '');
    const adapter = this._adapterFor(sourceId);
    if (adapter && typeof adapter.isConfigured === 'function' && !adapter.isConfigured()) {
      return 'missing_config';
    }
    // A configured adapter that yields only simulated rows is distinct from
    // an internal error — the pipeline refused synthetic output (F-05/F-08).
    if (/synthetic/i.test(msg)) return 'synthetic_fallback';
    // Provider responded but every value was a "missing" fill (-999): no
    // evidence, not an outage and not an internal error.
    if (/no usable measurements/i.test(msg)) return 'no_usable_data';
    if (/abort|timeout|timed out|AbortError/i.test(msg)) return 'timeout';
    if (/HTTP 429|rate.?limit|quota/i.test(msg)) return 'rate_limited';
    if (/HTTP 40[13]|unauthori[sz]ed|forbidden|invalid.*key|\b401\b|\b403\b/i.test(msg)) return 'auth_failure';
    if (/HTTP 4\d\d|HTTP 5\d\d|fetch failed|network|ENOTFOUND|ECONN|EAI_AGAIN|empty response|no data/i.test(msg)) return 'service_unavailable';
    return 'internal';
  }

  /**
   * W6 dedupe identity: provider + provider-supplied source_id/event_id (or
   * station_id fallback) + observed_at (or row timestamp) + sorted parameter
   * names. Returns null when the adapter supplied no stable identity — the
   * generated `${type}_${Date.now()}` id can never dedupe honestly, and such
   * rows are documented as adapter fixes (docs/phase11/W6_PROGRESS.md).
   * The external_readings schema has no unique constraint and stores all
   * parameters in one jsonb blob, so parameter-level dedupe is enforced by
   * this in-memory key; the DB check (when a pool is configured) matches the
   * row identity (source_type, source_id, observed_at) only.
   */
  _dedupeInfo(normalized, raw) {
    const providerSourceId = raw && (raw.source_id || raw.event_id);
    const stationId = raw && raw.station_id;
    const identity = providerSourceId || stationId;
    if (!identity) return { key: null, sourceId: null };
    const observed = normalized.observed_at || normalized.timestamp || '';
    const params = Object.keys(normalized.parameters || {}).sort().join(',');
    return {
      key: `${normalized.source_type}|${identity}|${observed}|${params}`,
      sourceId: providerSourceId ? String(providerSourceId) : null,
    };
  }

  dedupeKeyFor(normalized, raw) {
    return this._dedupeInfo(normalized, raw).key;
  }

  _rememberDedupeKey(key) {
    if (!key || this._seenDedupeKeys.has(key)) return;
    this._seenDedupeKeys.add(key);
    while (this._seenDedupeKeys.size > MAX_SEEN_DEDUPE_KEYS) {
      this._seenDedupeKeys.delete(this._seenDedupeKeys.values().next().value);
    }
  }

  async _seenInDb(normalized, providerSourceId) {
    // Fail-open: a dedupe probe failure must not lose a genuine observation.
    if (!this._dedupePool || !providerSourceId) return false;
    try {
      const observed = normalized.observed_at || null;
      const { rows } = observed
        ? await this._dedupePool.query(
          'SELECT 1 FROM external_readings WHERE source_type = $1 AND source_id = $2 AND observed_at = $3 LIMIT 1',
          [normalized.source_type, providerSourceId, observed])
        : await this._dedupePool.query(
          'SELECT 1 FROM external_readings WHERE source_type = $1 AND source_id = $2 LIMIT 1',
          [normalized.source_type, providerSourceId]);
      return Array.isArray(rows) && rows.length > 0;
    } catch (err) {
      logger.warn(`[Ingestion] ${normalized.source_type} dedupe DB probe failed (failing open)`, { error: err && err.message });
      return false;
    }
  }

  async fetchFromSource(source, lat, lng) {
    const { normalized } = await this._fetchFromSourceDetailed(source, lat, lng, { trigger: 'single' });
    return normalized;
  }

  /**
   * Detailed fetch: same return contract as fetchFromSource plus a
   * per-provider run summary (retrieved/accepted/rejected/duplicates/
   * failures). Every adapter row is processed under its own isolation so
   * one bad row/provider cannot abort siblings; array results are no longer
   * truncated to element [0] (retrieved counts them all).
   */
  async _fetchFromSourceDetailed(source, lat, lng, { trigger = 'single', recordRun = true } = {}) {
    const start = Date.now();
    const summary = {
      provider: source.id,
      configured: this._isConfigured(source.id),
      retrieved: 0, accepted: 0, rejected: 0, duplicates: 0, failures: 0,
      failure_kinds: {}, reasons: [], duration_ms: 0,
      checkpoint: { last_observed_at: null },
    };
    const noteFailure = (kind, reason) => {
      summary.failures += 1;
      summary.failure_kinds[kind] = (summary.failure_kinds[kind] || 0) + 1;
      if (summary.reasons.length < 5) summary.reasons.push(String(reason).slice(0, 200));
    };
    const noteRejected = (reason) => {
      summary.rejected += 1;
      if (summary.reasons.length < 5) summary.reasons.push(String(reason).slice(0, 200));
    };
    const markUnavailable = (kind, message) => {
      // Honest failure path (F-05/F-08): NOTHING is synthesized, persisted,
      // republished, or trust-scored on behalf of a failed provider.
      source.status = 'unavailable';
      source.last_error_kind = kind;
      source.last_error = message;
      source.last_fetch = new Date().toISOString();
      source.consecutive_failures = (source.consecutive_failures || 0) + 1;
      logger.warn(`[Ingestion] ${source.id} unavailable`, { kind, error: message });
    };
    const finish = (normalized) => {
      summary.duration_ms = Date.now() - start;
      source.last_outcome = {
        retrieved: summary.retrieved, accepted: summary.accepted,
        rejected: summary.rejected, duplicates: summary.duplicates, failures: summary.failures,
      };
      if (recordRun) {
        this._recordRun({ trigger, startedAtMs: start, window: { latitude: lat, longitude: lng }, providers: [summary] });
      }
      return { normalized, summary };
    };

    // Missing credentials are not an outage: a source that declares it must
    // be skipped (OpenAQ) is never called, so no adapter simulation is even
    // generated, and the reason is reported as missing_config.
    if (source.skipWhenUnconfigured && !this._isConfigured(source.id)) {
      const msg = `${source.id}: provider not configured (missing credentials)`;
      noteFailure('missing_config', msg);
      markUnavailable('missing_config', msg);
      return finish(null);
    }

    let data;
    try {
      data = await this._withTimeout(this._fetchAdapter(source.id, lat, lng), source.id);
    } catch (err) {
      const kind = this._classifyFailure(source.id, err);
      noteFailure(kind, (err && err.message) || 'adapter fetch failed');
      markUnavailable(kind, (err && err.message) || 'adapter fetch failed');
      return finish(null);
    }

    const rows = Array.isArray(data) ? data : [data];
    summary.retrieved = rows.length;
    let firstAccepted = null;
    let firstDuplicate = null;
    let firstFailure = null; // { kind, message } for source-health reflection

    for (const raw of rows) {
      try {
        if (!raw || raw.simulated === true) {
          // Synthesized rows are NEVER persisted/republished (F-05/F-08).
          const reason = raw && raw.simulation_reason
            ? `adapter fell back to synthetic data: ${raw.simulation_reason}`
            : (raw ? 'adapter returned synthetic data' : 'adapter returned no data');
          const kind = this._classifyFailure(source.id, new Error(reason));
          noteRejected(reason);
          if (!firstFailure) firstFailure = { kind, message: reason };
          continue;
        }
        const normalized = this.normalizeReading(source.id, { ...raw, latitude: raw.latitude ?? lat, longitude: raw.longitude ?? lng }, lat, lng);
        normalized.provenance = SOURCE_PROVENANCE[source.id] || 'external_observation';
        // All-fill rows (e.g. POWER -999) are not evidence.
        if (Object.keys(normalized.parameters).length === 0) {
          noteRejected('adapter returned no usable measurements');
          if (!firstFailure) firstFailure = { kind: 'no_usable_data', message: 'adapter returned no usable measurements' };
          continue;
        }
        const observedAt = normalized.observed_at || normalized.timestamp || null;
        if (observedAt && (!summary.checkpoint.last_observed_at || Date.parse(observedAt) > Date.parse(summary.checkpoint.last_observed_at))) {
          summary.checkpoint.last_observed_at = observedAt;
        }
        // Idempotency guard BEFORE insert (in-memory + optional DB probe).
        const info = this._dedupeInfo(normalized, raw);
        const isDuplicate = (info.key && this._seenDedupeKeys.has(info.key))
          || (info.key && await this._seenInDb(normalized, info.sourceId));
        if (isDuplicate) {
          summary.duplicates += 1;
          this._rememberDedupeKey(info.key);
          if (!firstDuplicate) { normalized.duplicate = true; firstDuplicate = normalized; }
          continue;
        }
        const saved = await this._persist(normalized, raw);
        if (!saved) {
          noteRejected('persist_failed: saveExternalReading did not store the row');
          if (!firstFailure) firstFailure = { kind: 'persist_failed', message: 'saveExternalReading did not store the row' };
          continue;
        }
        // Only a stored row is remembered: a later re-run after a persist
        // failure must be able to retry honestly.
        this._rememberDedupeKey(info.key);
        summary.accepted += 1;
        if (!firstAccepted) firstAccepted = normalized;
        this.normalizedReadings.push(normalized);
        if (this.normalizedReadings.length > this.MAX_READINGS) {
          this.normalizedReadings.splice(0, this.normalizedReadings.length - this.MAX_READINGS);
        }
        // Trust scoring is advisory: its failure must not flip an already
        // persisted observation to "unavailable".
        try {
          await trustEngine.computeConfidenceWithAI(source.id, normalized, this.normalizedReadings.slice(-5));
        } catch (err) {
          logger.warn(`[Ingestion] ${source.id} trust scoring failed (reading already persisted)`, { error: err && err.message });
        }
      } catch (err) {
        // Per-row isolation: one malformed row never aborts its siblings.
        const kind = this._classifyFailure(source.id, err);
        noteRejected((err && err.message) || 'row processing failed');
        if (!firstFailure) firstFailure = { kind, message: (err && err.message) || 'row processing failed' };
        logger.warn(`[Ingestion] ${source.id} row rejected`, { kind, error: err && err.message });
      }
    }

    if (summary.accepted > 0 || summary.duplicates > 0) {
      source.last_fetch = new Date().toISOString();
      source.last_success = source.last_fetch;
      source.status = 'ok';
      source.last_error = null;
      source.last_error_kind = null;
      source.consecutive_failures = 0;
      try {
        const p = db.setSourceLastFetch(source.name);
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch { /* health reflection is best-effort */ }
      logger.info(`[Ingestion] ${source.id} fetched in ${Date.now() - start}ms`, {
        retrieved: summary.retrieved, accepted: summary.accepted,
        rejected: summary.rejected, duplicates: summary.duplicates, failures: summary.failures,
      });
    } else {
      markUnavailable(
        firstFailure ? firstFailure.kind : 'service_unavailable',
        firstFailure ? firstFailure.message : 'adapter returned no data');
      if (summary.rejected > 0 && summary.failures === 0) {
        // Rejected-only outcomes still surface their reason/kind in the run.
        summary.failure_kinds[firstFailure ? firstFailure.kind : 'no_usable_data'] = summary.rejected;
      }
    }
    return finish(firstAccepted || firstDuplicate || null);
  }

  _recordRun({ trigger, startedAtMs, window, providers }) {
    const totals = { providers: providers.length, retrieved: 0, accepted: 0, rejected: 0, duplicates: 0, failures: 0 };
    for (const p of providers) {
      totals.retrieved += p.retrieved || 0;
      totals.accepted += p.accepted || 0;
      totals.rejected += p.rejected || 0;
      totals.duplicates += p.duplicates || 0;
      totals.failures += p.failures || 0;
    }
    const status = totals.failures === 0 && totals.rejected === 0 ? 'ok'
      : (totals.accepted > 0 || totals.duplicates > 0 ? 'partial' : 'failed');
    const run = runLedger.record({
      run_id: runLedger.newRunId(),
      trigger,
      started_at: new Date(startedAtMs).toISOString(),
      finished_at: new Date().toISOString(),
      duration_ms: Date.now() - startedAtMs,
      window,
      providers,
      totals,
      status,
    });
    this.lastRunAt = run ? run.finished_at : new Date().toISOString();
    return run;
  }

  /**
   * Persist one normalized row. Each side effect is isolated: virtual-sensor
   * linking and MQTT publish failures never un-store the reading.
   * Returns true when saveExternalReading stored the row (a null model
   * result means the DB layer failed and swallowed the error; `undefined`
   * is preserved as legacy fire-and-forget success).
   */
  async _persist(normalized, rawData) {
    let saved = true;
    try {
      const result = await db.saveExternalReading(normalizer.toDBRow(normalized));
      if (result === null) saved = false;
    } catch (err) {
      saved = false;
      logger.warn(`[Ingestion] ${normalized.source_type} persist failed`, { error: err && err.message });
    }
    if (!saved) return false;
    if (normalized.latitude !== null && normalized.longitude !== null) {
      try {
        const p = db.createVirtualSensor({
          sourceType: normalized.source_type,
          latitude: normalized.latitude,
          longitude: normalized.longitude,
          gridCell: `${Math.round(normalized.latitude * 100)}_${Math.round(normalized.longitude * 100)}`,
          parameters: Object.keys(normalized.parameters),
          sourceId: normalized.source_id,
        });
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch { /* best-effort */ }
    }
    if (this.mqttClient) {
      try {
        const topic = mqttTopics.globalData(normalized.source_type);
        this.mqttClient.publish(topic, JSON.stringify(normalized), { qos: 0 });
      } catch (err) {
        logger.warn(`[Ingestion] ${normalized.source_type} MQTT publish failed`, { error: err && err.message });
      }
    }
    return true;
  }

  // NOTE: the former _simulateSourceData() generator was removed (F-05/F-08).
  // Provider failures are recorded as unavailable; synthesis on behalf of a
  // failed provider is not something this engine does anymore.

  normalizeReading(sourceType, data, lat, lng) {
    // Deterministic provider ids when an adapter supplies one (idempotent
    // ingestion); otherwise a fetch-unique id.
    const sourceId = data.source_id || data.event_id || `${sourceType}_${Date.now()}`;
    return normalizer.normalizeReading({
      source_type: sourceType,
      source_id: String(sourceId),
      latitude: data.latitude ?? lat,
      longitude: data.longitude ?? lng,
      timestamp: data.timestamp || new Date().toISOString(),
      observed_at: data.observed_at || null,
      time_precision: data.time_precision || 'unknown',
       station_id: data.station_id ?? null,
       station_name: data.station_name ?? null,
      is_simulated: data.simulated === true,
      parameters: data,
      raw_response: data,
      source_quality: SOURCES.find(s => s.id === sourceType)?.baseTrust || 0.5,
    });
  }

  async runGlobalScan(lat, lng) {
    const startedAtMs = Date.now();
    const results = [];
    const unavailable = [];
    const providerSummaries = [];
    // W6 failure isolation: sources run sequentially (unchanged cadence),
    // but registration, fetch, and per-row processing are each isolated —
    // one provider throwing can never abort the remaining providers.
    for (const sourceDef of SOURCES) {
      let source;
      try {
        source = this.registerSource(sourceDef);
      } catch (err) {
        const summary = {
          provider: sourceDef.id, configured: this._isConfigured(sourceDef.id),
          retrieved: 0, accepted: 0, rejected: 0, duplicates: 0, failures: 1,
          failure_kinds: { internal: 1 }, reasons: [String(err && err.message).slice(0, 200)],
          duration_ms: 0, checkpoint: { last_observed_at: null },
        };
        providerSummaries.push(summary);
        unavailable.push({ id: sourceDef.id, kind: 'internal' });
        logger.warn(`[Ingestion] ${sourceDef.id} registration failed`, { error: err && err.message });
        continue;
      }
      let detailed;
      try {
        detailed = await this._fetchFromSourceDetailed(source, lat, lng, { trigger: 'scan', recordRun: false });
      } catch (err) {
        // _fetchFromSourceDetailed is designed not to throw; this is a belt-
        // and-braces guard so a defect in one provider still cannot abort.
        const kind = this._classifyFailure(source.id, err);
        providerSummaries.push({
          provider: source.id, configured: this._isConfigured(source.id),
          retrieved: 0, accepted: 0, rejected: 0, duplicates: 0, failures: 1,
          failure_kinds: { [kind]: 1 }, reasons: [String(err && err.message).slice(0, 200)],
          duration_ms: 0, checkpoint: { last_observed_at: null },
        });
        unavailable.push({ id: source.id, kind });
        continue;
      }
      providerSummaries.push(detailed.summary);
      if (detailed.summary.accepted > 0 && detailed.normalized) {
        results.push(detailed.normalized);
      } else if (detailed.summary.accepted === 0 && detailed.summary.duplicates === 0) {
        unavailable.push({ id: source.id, kind: source.last_error_kind || 'unavailable' });
      }
      // Duplicate-only providers are neither readings nor unavailable: they
      // responded honestly with already-stored evidence (counted in `run`).
    }
    const run = this._recordRun({
      trigger: 'scan', startedAtMs,
      window: { latitude: lat, longitude: lng },
      providers: providerSummaries,
    });
    return {
      sources_queried: SOURCES.length,
      sources_responded: results.length,
      readings: results,
      unavailable_sources: unavailable,
      timestamp: this.lastRunAt,
      // W6 structured per-run summary (counts incl. duplicates/failures with
      // reasons; credentials as boolean only). `run` is the ledger record.
      run,
      counts: run ? run.totals : null,
    };
  }

  getStoredReadings(sourceType, limit) {
    let readings = this.normalizedReadings;
    if (sourceType) readings = readings.filter(r => r.source_type === sourceType);
    return readings.slice(-(limit || 100));
  }

  getStats() {
    const bySource = {};
    for (const r of this.normalizedReadings) {
      bySource[r.source_type] = (bySource[r.source_type] || 0) + 1;
    }
    const sources = {};
    const now = Date.now();
    for (const [id, s] of this.registry) {
      const adapter = this._adapterFor(id);
      const configured = !(adapter && typeof adapter.isConfigured === 'function') || adapter.isConfigured();
      const lastSuccessMs = s.last_success ? Date.parse(s.last_success) : null;
      const ageMinutes = Number.isFinite(lastSuccessMs)
        ? Math.max(0, Math.round((now - lastSuccessMs) / 60000))
        : null;
      // A source is stale when its newest success is older than two expected
      // cycles. No success yet is "not fresh", never "fresh".
      const maxAgeMinutes = Math.max(60, (s.frequency_minutes || 60) * 2);
      sources[id] = {
        status: s.status || 'never_fetched',
        kind: s.last_error_kind || null,
        configured,
        last_fetch: s.last_fetch || null,
        last_success: s.last_success || null,
        age_minutes: ageMinutes,
        fresh: ageMinutes !== null && ageMinutes <= maxAgeMinutes,
        consecutive_failures: s.consecutive_failures || 0,
        last_error: s.last_error || null,
      };
    }
    return {
      total_readings: this.normalizedReadings.length,
      registered_sources: this.registry.size,
      by_source: bySource,
      sources,
      last_run: this.lastRunAt,
      scheduler_running: this.jobs.size > 0,
      // W6 (additive): latest structured run summary + in-memory checkpoints
      // (no ingestion_runs table exists yet — see ingestion-runs.js).
      last_run_summary: runLedger.latest(),
      recent_runs: runLedger.list({ limit: 5 }),
      checkpoints: runLedger.allCheckpoints(),
    };
  }

  // ── Scheduler (node-cron) ──
  /**
   * Cron expression for a cadence in minutes. A minute-field step of N only
   * expresses sub-hourly steps: for N > 59 cron matches minute 0 of every
   * hour, so 180/360-minute sources silently ran hourly. Multi-hour cadences
   * belong in the hour field.
   */
  _cronExpression(minutes) {
    const m = Math.max(1, Math.round(minutes));
    if (m < 60) return `*/${m} * * * *`;
    if (m % 60 === 0 && m < 1440) return `0 */${m / 60} * * *`;
    if (m % 1440 === 0) return `0 0 */${m / 1440} * *`;
    // Not exactly expressible: keep an honest nearest-hour cadence.
    return `0 */${Math.max(1, Math.round(m / 60))} * * *`;
  }

  /**
   * One cron job per key. Re-scheduling replaces (and stops) the previous job
   * instead of leaking a second timer for the same source.
   */
  _scheduleJob(key, expr, fn) {
    const existing = this.jobs.get(key);
    if (existing) existing.stop();
    const job = cron.schedule(expr, fn, { scheduled: true });
    this.jobs.set(key, job);
    return job;
  }

  /**
   * B6: the scheduler's coordinates decide which location every external
   * source is fetched for. Explicit args win; otherwise PERN_INGEST_LAT /
   * PERN_INGEST_LNG; otherwise the documented deployment default (Cairo).
   * The active coordinates are always logged so the default is never silent.
   */
  startScheduler(lat, lng) {
    const envLat = Number(process.env.PERN_INGEST_LAT);
    const envLng = Number(process.env.PERN_INGEST_LNG);
    const resolvedLat = Number.isFinite(lat) ? lat : (Number.isFinite(envLat) ? envLat : 30.0444);
    const resolvedLng = Number.isFinite(lng) ? lng : (Number.isFinite(envLng) ? envLng : 31.2357);
    const origin = Number.isFinite(lat) && Number.isFinite(lng) ? 'explicit'
      : (Number.isFinite(envLat) && Number.isFinite(envLng)) ? 'env (PERN_INGEST_LAT/LNG)'
      : 'default deployment region (Cairo) — set PERN_INGEST_LAT/PERN_INGEST_LNG to override';
    logger.info(`[Ingestion] Scheduler fetching for ${resolvedLat}, ${resolvedLng} [${origin}]`);

    for (const sourceDef of SOURCES) {
      this.registerSource(sourceDef);
      const minutes = Math.max(1, sourceDef.frequency || 60);
      this._scheduleJob(sourceDef.id, this._cronExpression(minutes), () => {
        const source = this.registry.get(sourceDef.id);
        if (source && source.active) {
          // W6: scheduler fetches are ledger runs too (trigger 'scheduler'),
          // so source-health/checkpoint reflection covers cron as well as
          // manual scans. Failures are already isolated per provider/row.
          this._fetchFromSourceDetailed(source, resolvedLat, resolvedLng, { trigger: 'scheduler' })
            .catch((err) => logger.warn(`[Ingestion] ${sourceDef.id} scheduled fetch failed`, { error: err && err.message }));
        }
      });
    }
    // Agriculture (Sentinel discovery, source-health, WaPOR, assessments,
    // processing queue) is owned by services/agri-scheduler.js, which
    // server.js starts separately. Registering those jobs here as well ran
    // every one of them twice.
    logger.info(`[Ingestion] Scheduler started with ${this.jobs.size} source jobs`);

    return this.jobs.size;
  }

  stopScheduler() {
    for (const job of this.jobs.values()) job.stop();
    this.jobs.clear();
    logger.info('[Ingestion] Scheduler stopped');
  }

  getJobs() {
    return Array.from(this.jobs.keys());
  }
}

module.exports = new GlobalIngestionEngine();
