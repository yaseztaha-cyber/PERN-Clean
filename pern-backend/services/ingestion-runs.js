/**
 * PERN Stage-2 W6 — Ingestion run ledger.
 *
 * Append-only, in-memory record of ingestion runs plus the per-provider
 * checkpoints derived from them. There is NO `ingestion_runs` table in the
 * current schema (checked `database/migrations/0001_baseline.sql` and the
 * `external_readings` DDL: only `id` PK, no run/checkpoint table and no
 * unique constraint on (source_type, source_id, observed_at)), so this
 * ledger is deliberately in-memory + one structured log line per run.
 * Records survive only for the life of the process; durable persistence is
 * a W5 migration (see docs/phase11/W6_PROGRESS.md §Stage 2 W6). An optional
 * async sink can be attached (`setSink`) so a future table writer plugs in
 * without touching the engine; sink failures never break ingestion.
 *
 * Run-summary contract (no credentials, ever — booleans only):
 * {
 *   run_id, trigger ('scan'|'scheduler'|'single'),
 *   started_at, finished_at, duration_ms, window: { latitude, longitude },
 *   providers: [{ provider, configured (boolean), retrieved, accepted,
 *                 rejected, duplicates, failures,
 *                 failure_kinds: { kind: count }, reasons: [string],
 *                 duration_ms, checkpoint: { last_observed_at } }],
 *   totals: { providers, retrieved, accepted, rejected, duplicates, failures },
 *   status: 'ok' | 'partial' | 'failed',
 * }
 */
const crypto = require('crypto');
const logger = require('../utils/logger');

const MAX_REASONS_PER_PROVIDER = 5;
const MAX_REASON_LENGTH = 200;

function cleanReason(reason) {
  return String(reason == null ? 'unknown' : reason).slice(0, MAX_REASON_LENGTH);
}

class IngestionRunLedger {
  constructor({ maxRuns = 500 } = {}) {
    this.maxRuns = Math.max(1, Math.round(maxRuns) || 500);
    this.runs = [];
    this.checkpoints = new Map(); // provider -> checkpoint (in-memory only)
    this.sink = null;
  }

  /** Attach an optional async persistence sink (future W5 table writer). */
  setSink(sink) {
    this.sink = typeof sink === 'function' ? sink : null;
  }

  newRunId() {
    return `run_${crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`}`;
  }

  /**
   * Append one finished run. Returns the stored (frozen) record.
   * Never throws: a ledger/sink failure must not fail ingestion itself.
   */
  record(summary) {
    try {
      const providers = (summary.providers || []).map((p) => ({
        provider: p.provider,
        configured: p.configured !== false,
        retrieved: p.retrieved || 0,
        accepted: p.accepted || 0,
        rejected: p.rejected || 0,
        duplicates: p.duplicates || 0,
        failures: p.failures || 0,
        failure_kinds: { ...(p.failure_kinds || {}) },
        reasons: (p.reasons || []).slice(0, MAX_REASONS_PER_PROVIDER).map(cleanReason),
        duration_ms: p.duration_ms || 0,
        checkpoint: { last_observed_at: (p.checkpoint && p.checkpoint.last_observed_at) || null },
      }));
      const totals = summary.totals || {};
      const stored = Object.freeze({
        run_id: summary.run_id || this.newRunId(),
        trigger: summary.trigger || 'single',
        started_at: summary.started_at || null,
        finished_at: summary.finished_at || new Date().toISOString(),
        duration_ms: summary.duration_ms || 0,
        window: summary.window || {},
        providers,
        totals: {
          providers: totals.providers != null ? totals.providers : providers.length,
          retrieved: totals.retrieved || 0,
          accepted: totals.accepted || 0,
          rejected: totals.rejected || 0,
          duplicates: totals.duplicates || 0,
          failures: totals.failures || 0,
        },
        status: summary.status || 'ok',
      });
      this.runs.push(stored);
      if (this.runs.length > this.maxRuns) {
        this.runs.splice(0, this.runs.length - this.maxRuns);
      }
      for (const p of providers) this._advanceCheckpoint(stored, p);
      logger.info('[IngestionRun] completed', { run: stored });
      if (this.sink) {
        Promise.resolve()
          .then(() => this.sink(stored))
          .catch((err) => logger.warn('[IngestionRun] sink failed (run kept in memory only)', { error: err && err.message }));
      }
      return stored;
    } catch (err) {
      logger.warn('[IngestionRun] record failed', { error: err && err.message });
      return null;
    }
  }

  _advanceCheckpoint(run, providerSummary) {
    const prev = this.checkpoints.get(providerSummary.provider) || {};
    const observed = providerSummary.checkpoint.last_observed_at;
    const prevObserved = prev.last_observed_at || null;
    this.checkpoints.set(providerSummary.provider, {
      provider: providerSummary.provider,
      last_run_id: run.run_id,
      last_run_at: run.finished_at,
      last_success_at: providerSummary.accepted > 0 ? run.finished_at : (prev.last_success_at || null),
      // Checkpoint only moves forward: a re-run of an older window must not
      // rewind incremental progress.
      last_observed_at: observed && (!prevObserved || Date.parse(observed) > Date.parse(prevObserved))
        ? observed
        : prevObserved,
      last_status: run.status,
      last_outcome: providerSummary.failures > 0 && providerSummary.accepted === 0 && providerSummary.duplicates === 0
        ? 'failed'
        : (providerSummary.accepted > 0 ? 'ok' : (providerSummary.duplicates > 0 ? 'duplicate' : 'no_usable_data')),
      in_memory_only: true,
    });
  }

  /** Newest-first. Optional provider filter and limit. */
  list({ provider, limit } = {}) {
    let out = [...this.runs].reverse();
    if (provider) out = out.filter((r) => r.providers.some((p) => p.provider === provider));
    if (limit != null) out = out.slice(0, Math.max(0, Math.round(limit) || 0));
    return out;
  }

  get(runId) {
    return this.runs.find((r) => r.run_id === runId) || null;
  }

  latest() {
    return this.runs.length ? this.runs[this.runs.length - 1] : null;
  }

  getCheckpoint(provider) {
    const cp = this.checkpoints.get(provider);
    return cp ? { ...cp } : null;
  }

  allCheckpoints() {
    return Array.from(this.checkpoints.values()).map((cp) => ({ ...cp }));
  }

  size() {
    return this.runs.length;
  }

  /** Test/maintenance helper. Production code must not call this. */
  clear() {
    this.runs = [];
    this.checkpoints.clear();
  }
}

module.exports = new IngestionRunLedger();
module.exports.IngestionRunLedger = IngestionRunLedger;
