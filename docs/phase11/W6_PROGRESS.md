# Phase 11 W6 — Uncertainty, Calibration & Drift Progress

Status: IN PROGRESS
Scope: `pern-ai/app/virtual_sensors/{uncertainty,drift}.py` (NEW, reuse `app/ml/conformal.py` + `app/ml/drift.py`), `pern-ai/tests/test_p11_w6_uncertainty.py` (NEW).
No production caller wiring this wave. Heuristic confidence != calibrated interval (labelled explicitly).

## Sources read
- `docs/phase11/PHASE_11_EXECUTION.md` W6 row (line 33): conformal reuse, calibration coverage, drift wiring.
- `docs/phase11/track-d-architecture.md`: uncertainty/drift rows — virtual-sensor uncertainty Absent (`conf()%` heuristics only), drift library ready but operationally orphaned (PSI/CUSUM tests only), EstimateResult uncertainty contract shape.
- `pern-ai/app/ml/conformal.py`: `quantile_residual_intervals` (split conformal on |residual|), CQR, grouped/conditional conformal — REUSE, do not duplicate.
- `pern-ai/app/ml/drift.py`: `population_stability_index`, `feature_psi`, `residual_cusum`, `drift_summary` (PSI_SEVERE=0.25, PSI_MODERATE=0.1) — REUSE.
- Forecasting uncertainty usage: `app/ml/forecast.py`, `app/forecasting/{build,engine}.py`, `app/model_lab.py:split_conformal_qhat` — noted, not modified.

## Plan
- [ ] `uncertainty.py`: split-conformal wrapper, coverage helper, <30 calibration guard, EstimateResult-aligned uncertainty dict.
- [ ] `drift.py`: feature/prediction drift wrappers over PSI/CUSUM with ok|warn|alert|insufficient_data.
- [ ] Tests: synthetic-known-distribution conformal coverage, width ordering, insufficient-calibration guard, drift fires/quiet.
- [ ] Run targeted pytest; record results here.

## Results
- (pending)

## Integration points (not wired this wave)
- (pending)

---

# Stage 2 W6 — Ingestion Reliability (appended)

Scope owned: `pern-backend/services/global-ingestion.js`, NEW `pern-backend/services/ingestion-runs.js`, tests `pern-backend/__tests__/p11-s2-w6-ingestion-reliability.test.js`. `server.js` and `services/sources/*.js` READ-ONLY this wave (adapter fixes documented below for W2/W3/W4). No server restart, no DB changes.

## Audit (pre-change `global-ingestion.js` + `server.js` scheduler wiring)

| Question | Finding |
|---|---|
| Incremental checkpoints? | **No.** Registry health (`last_success`, `consecutive_failures`) was an in-memory `Map` only; restart lost it. No per-provider watermark (`last_observed_at`) existed. |
| Idempotency / dedupe on re-run? | **No.** `models/data.js#saveExternalReading` is a plain `INSERT`; `external_readings` (migrations/0001) has only the `id` PK — no unique constraint on `(source_type, source_id, observed_at)`. `normalizeReading` fell back to `` `${type}_${Date.now()}` `` ids, so re-runs of deterministic providers (e.g. NASA FIRMS) inserted duplicates. |
| Per-source failure isolation? | **Mostly.** `fetchFromSource` caught adapter errors, so one provider failing did not abort `runGlobalScan`'s sequential loop. Hazards: `registerSource` called `db.upsertGlobalDataSource` un-awaited (sync throw/unhandled rejection could abort the scan); `_persist` failures (DB/MQTT) thrown inside the try flipped an accepted reading to "unavailable"; trust-engine failure did the same after persist. Array adapter results were truncated to element `[0]` (retrieved rows silently dropped). |
| Timeouts? | **Adapter-only.** Each `sources/*.js` adapter sets its own `AbortSignal.timeout` (8–25s), but the engine had none — a hanging adapter blocked the sequential scan and its cron job indefinitely. |
| Run logging? | **Per-source only** (`fetched in Xms` / `unavailable {kind}`). `runGlobalScan` returned `sources_queried/responded/readings/unavailable_sources` — no retrieved/accepted/rejected/duplicate counts, no window, no per-provider reasons. |
| Source-health reflection? | **Yes, in-memory.** `getStats()` already exposed status/kind/configured(boolean)/age/fresh/consecutive_failures from the registry. |
| Run-ledger table? | **None exists** in the schema (checked `database/migrations/0001_baseline.sql`). Per task, no table was created — durable runs/checkpoints need a W5 migration (below). |

`server.js` wiring (READ-ONLY, no change needed): `setMqttClient` at startup, and after `db.initDatabase()` it calls `globalIngestion.startScheduler()` gated by `ENABLE_INGESTION !== 'false'`; `stopScheduler()` on shutdown. Ledger recording happens inside the engine, so no new mount is required. Optional future mounts (not done, not owned): `globalIngestion.setDedupePool(db.pool)` to enable the DB-side dedupe probe in production, and a read route for the ledger (e.g. `GET /v3/ingestion/runs`) in routes/server.js.

## Implemented

- **`services/ingestion-runs.js` (NEW)** — append-only in-memory run ledger (bounded 500 runs, FIFO) + per-provider checkpoints derived from runs (`last_run_id/at`, `last_success_at`, max-ever `last_observed_at` — never rewinds, `in_memory_only: true`). One structured `[IngestionRun] completed` log line per run. Optional async `setSink()` hook for a future W5 table writer; sink failures are caught and never break ingestion. No credential values anywhere — `configured` is boolean only.
- **Idempotency guard** in `global-ingestion.js`: dedupe key `provider + provider source_id/event_id (station_id fallback) + observed_at|timestamp + sorted parameter names`, checked **before insert** against (a) an in-memory seen-set (FIFO cap 20k, key added only after a successful persist so failed inserts stay retryable) and (b) an optional DB probe (`setDedupePool(pool)`: `SELECT 1 FROM external_readings WHERE source_type=$1 AND source_id=$2 AND observed_at=$3`) that fails open on pool errors. Rows with no provider identity return a null key and are never guessed at. Duplicate rows are not persisted/republished/trust-scored and do not mark the source unavailable. Schema limits documented in code: parameters live in one jsonb blob with no unique constraint, so parameter-level dedupe is the in-memory key; DB probe matches row identity only.
- **Per-run structured summary** returned by `runGlobalScan` (`run`, `counts` — additive; legacy keys unchanged) and recorded for scheduler + single fetches (`trigger: scan|scheduler|single`, `window {latitude, longitude}`, per-provider `retrieved/accepted/rejected/duplicates/failures`, `failure_kinds`, capped `reasons`, `duration_ms`, checkpoint, totals, `status ok|partial|failed`). `getStats()` gained additive `last_run_summary`, `recent_runs`, `checkpoints`.
- **Failure isolation hardening:** engine-level fetch timeout (`PERN_INGESTION_TIMEOUT_MS`, default 30s, classified `timeout`); array results fully processed with per-row isolation (retrieved counts all rows, no `[0]` truncation); `_persist` isolates DB/virtual-sensor/MQTT side effects and reports `persist_failed` honestly (model `null` = not stored); trust scoring isolated post-persist; `registerSource`/`setSourceLastFetch` DB writes guarded; `runGlobalScan` guards registration and fetch per source; scheduler fetches record runs and log instead of swallowing silently. Public `fetchFromSource` contract preserved (normalized | null; duplicates carry `duplicate: true`).

## Adapter fixes needed (W2/W3/W4-owned — NOT edited here)

Dedupe only engages when an adapter supplies a stable identity. Currently supplying `source_id`: WAQI (station-based, when station id present), OpenAQ, Sensor.Community, NASA FIRMS. **No `source_id` found in POWER, CAMS, Sentinel-5P, Open-Meteo** — their rows get generated `Date.now()` ids and cannot dedupe. Recommended deterministic ids: POWER = geo + observation date; CAMS = geo + valid time; Sentinel-5P = product/scene id; Open-Meteo = geo + forecast timestamp. Also worth confirming WAQI always sets `observed_at` (it sets station-based `source_id` but dedupe strength depends on a stable observation time).

## W5 migration needed (documented, not created)

```sql
CREATE TABLE ingestion_runs (run_id text PRIMARY KEY, trigger text, started_at timestamptz,
  finished_at timestamptz, duration_ms int, window_lat double precision, window_lng double precision,
  totals jsonb, status text, providers jsonb);
CREATE TABLE ingestion_checkpoints (provider text PRIMARY KEY, last_run_id text,
  last_success_at timestamptz, last_observed_at timestamptz, updated_at timestamptz DEFAULT now());
CREATE UNIQUE INDEX external_readings_dedupe_uq ON external_readings
  (source_type, source_id, observed_at) WHERE source_id IS NOT NULL AND observed_at IS NOT NULL;
```
Plus wiring `runLedger.setSink(...)` (and `setDedupePool(db.pool)`) at startup — a `server.js` change for the orchestrator/W5, deliberately not made here.

## Verification

- `node --check` clean on both owned service files.
- `p11-s2-w6-ingestion-reliability.test.js` (15 tests, fake adapter/DB pool/trust): re-run dedupe, key variation, no-identity null key, DB probe + fail-open, persist-failure retry, array counts, checkpoint monotonicity, scheduler/scan isolation, hanging-adapter timeout, trust/MQTT isolation, scan summary shape, registration-failure survival.
- Targeted suites green: `p11-s2-w6-*` + `ops-7-platform` + `environmental-ingestion-completion` (79 passed); adjacent `provenance` + `honest-fallbacks` + `data-fabric` (88 passed).
