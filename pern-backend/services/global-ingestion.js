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
const waqi = require('./sources/waqi-source');
const openaq = require('./sources/openaq-source');
const sensorCommunity = require('./sources/sensor-community-source');
const nasaFirms = require('./sources/nasa-firms-source');
const sentinel5p = require('./sources/sentinel5p-source');
const power = require('./sources/power-source');
const cams = require('./sources/cams-source');
const openMeteo = require('./sources/open-meteo-source');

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
    db.upsertGlobalDataSource({
      name: entry.name, type: entry.type, apiEndpoint: entry.api_endpoint,
      country: entry.country, active: entry.active,
      confidenceWeight: entry.base_trust, priority: entry.priority,
    });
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
    const msg = (err && err.message) || '';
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

  async fetchFromSource(source, lat, lng) {
    const start = Date.now();
    const markUnavailable = (err) => {
      // Honest failure path (F-05/F-08): a provider that yields nothing is
      // recorded as unavailable. NOTHING is synthesized, persisted,
      // republished, or trust-scored on its behalf.
      const kind = this._classifyFailure(source.id, err);
      source.status = 'unavailable';
      source.last_error_kind = kind;
      source.last_error = (err && err.message) || 'adapter returned no data';
      source.last_fetch = new Date().toISOString();
      source.consecutive_failures = (source.consecutive_failures || 0) + 1;
      logger.warn(`[Ingestion] ${source.id} unavailable`, { kind, error: source.last_error });
    };
    // Missing credentials are not an outage: a source that declares it must
    // be skipped (OpenAQ) is never called, so no adapter simulation is even
    // generated, and the reason is reported as missing_config.
    if (source.skipWhenUnconfigured && !this._isConfigured(source.id)) {
      markUnavailable(new Error(`${source.id}: provider not configured (missing credentials)`));
      return null;
    }
    try {
      let data = await this._fetchAdapter(source.id, lat, lng);
      if (Array.isArray(data)) {
        data = data[0] || null;
      }
      if (!data || data.simulated === true) {
        // Adapters flag their own synthetic output. Synthesized rows are
        // NEVER persisted or republished as observations (F-05/F-08).
        markUnavailable(new Error(data ? 'adapter returned synthetic data' : 'adapter returned no data'));
        return null;
      }
      const normalized = this.normalizeReading(source.id, { ...data, latitude: data.latitude ?? lat, longitude: data.longitude ?? lng }, lat, lng);
      normalized.provenance = SOURCE_PROVENANCE[source.id] || 'external_observation';
      // A row whose parameters were all provider fills (e.g. POWER -999) is
      // not evidence: refuse to persist/republish an empty observation.
      if (Object.keys(normalized.parameters).length === 0) {
        markUnavailable(new Error('adapter returned no usable measurements'));
        return null;
      }
      source.last_fetch = new Date().toISOString();
      source.last_success = source.last_fetch;
      source.status = 'ok';
      source.last_error = null;
      source.last_error_kind = null;
      source.consecutive_failures = 0;
      db.setSourceLastFetch(source.name);
      this.normalizedReadings.push(normalized);
      if (this.normalizedReadings.length > this.MAX_READINGS) {
        this.normalizedReadings.splice(0, this.normalizedReadings.length - this.MAX_READINGS);
      }
      this._persist(normalized, data);
      // Trust scoring for the source type (AI-learned confidence w/ heuristic fallback)
      await trustEngine.computeConfidenceWithAI(source.id, normalized, this.normalizedReadings.slice(-5));
      logger.info(`[Ingestion] ${source.id} fetched in ${Date.now() - start}ms`);
      return normalized;
    } catch (err) {
      markUnavailable(err);
      return null;
    }
  }

  _persist(normalized, rawData) {
    db.saveExternalReading(normalizer.toDBRow(normalized));
    if (normalized.latitude !== null && normalized.longitude !== null) {
      db.createVirtualSensor({
        sourceType: normalized.source_type,
        latitude: normalized.latitude,
        longitude: normalized.longitude,
        gridCell: `${Math.round(normalized.latitude * 100)}_${Math.round(normalized.longitude * 100)}`,
        parameters: Object.keys(normalized.parameters),
        sourceId: normalized.source_id,
      });
    }
    if (this.mqttClient) {
      const topic = `pern/global/${normalized.source_type}/data`;
      this.mqttClient.publish(topic, JSON.stringify(normalized), { qos: 0 });
    }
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
      station_id: data.station_id || null,
      station_name: data.station_name || null,
      is_simulated: data.simulated === true,
      parameters: data,
      raw_response: data,
      source_quality: SOURCES.find(s => s.id === sourceType)?.baseTrust || 0.5,
    });
  }

  async runGlobalScan(lat, lng) {
    const results = [];
    const unavailable = [];
    for (const sourceDef of SOURCES) {
      const source = this.registerSource(sourceDef);
      const data = await this.fetchFromSource(source, lat, lng);
      if (data) results.push(data);
      else unavailable.push({ id: source.id, kind: source.last_error_kind || 'unavailable' });
    }
    this.lastRunAt = new Date().toISOString();
    return { sources_queried: SOURCES.length, sources_responded: results.length, readings: results, unavailable_sources: unavailable, timestamp: this.lastRunAt };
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
          this.fetchFromSource(source, resolvedLat, resolvedLng).catch(() => {});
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
