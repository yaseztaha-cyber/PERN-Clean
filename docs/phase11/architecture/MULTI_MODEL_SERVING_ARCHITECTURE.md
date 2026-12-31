# Multi-Model Serving Architecture — Up to 17 Independent Virtual-Sensor Models

Phase 11 · Stage 3 · W8 (Serving Architecture)
Date: 2026-12-30
Workspace: `D:\YASEZ_HOME\projects\PERN-Clean` only. Baseline `main` @ `4757804`
(per `PHASE_11_STAGE_3_EXECUTION.md`).

**Status: PROPOSAL / DOCS-ONLY.** This file is the sole W8 write. No code,
migration, route, package, or frontend file was changed, and no command mutated
the database. Every file/table/column/route named below as "future" is a
recommendation for a later implementation stage, not a claim that it exists.

Companion documents:

- `docs/phase11/track-d-architecture.md` — the audit this design extends
  (its §3 contract proposal and §4 adoption path are the basis here).
- `docs/phase11/PHASE_11_STAGE_2_REPORT.md` §8/§10 — what is actually delivered
  and the open blockers.
- `docs/phase11/VIRTUAL_SENSOR_INVENTORY.md` — the 31-id formula estate and
  data-availability evidence.
- `docs/phase11/PHASE_11_STAGE_3_EXECUTION.md` — the ≤17-track portfolio ledger
  (W5 atmospheric 6, W6 land/radiation 6, W7 water ≤6).
- `docs/intelligence/CONTRACTS.md` §3/§5 — `ForecastResult` and `ModelMetadata`.

---

## 0. Executive summary

PERN already owns every hard honesty primitive needed for multi-model serving:
the contract-validated `EstimateResult` envelope, a seven-state registry
service with promotion gates, a locked-holdout research registry
(`model_lab`), split-conformal uncertainty and PSI/CUSUM drift libraries, and
an additive migration discipline. What is missing is the **serving spine**:

1. **One runtime registry.** Today there are three disconnected model
   registries (DB `model_registry` at **0 rows**, the file-based `model_lab`
   registry whose artifacts nothing loads, and three env-fixed `.joblib`
   paths in `main.py`). The DB table also has **two incompatible status
   machines** writing it. Target: `model_lab` stays the **research** system of record; the
   DB registry becomes the **serving** system of record, with one row per
   artifact **version**, checksum-pinned bundles, and one reconciled state
   machine. A new additive `model_portfolio` table carries the ≤17-track
   roster/planning axis so the empty registry is never faked into placeholder
   "models".
2. **One generic inference route.** `POST /api/virtual-sensors/estimate`
   accepts `{model_id, version?, mode, location, inputs, ...}` and always
   returns the existing `EstimateResult` shape — for learned spatial models,
   bias-correction models, and (via adapters) the incumbent formulas alike.
   `predictNow` (same-reading nowcast) and `predictForecast` (horizon) stay
   separate shapes, exactly as `services/estimate-result.js` already enforces.
3. **One artifact contract.** Versioned, self-describing bundles at
   `pern-ai/models/virtual_sensors/<model_id>/<version>/` containing the model
   in a safe format (ONNX or skops preferred; hash-pinned reviewed joblib only
   as a last resort), `manifest.json`, `feature_schema.json`,
   `preprocess.json`, `calibration.json`, a drift reference profile, model
   card, and `SHA256SUMS`. **No unreviewed artifact is ever auto-loaded.**
4. **Independent lifecycle per model.** Each `model_id` has its own version
   sequence, champion pointer, rollback history, uncertainty calibration, and
   drift state. Adding model #17 must add **data rows + a bundle**, never a
   code branch, route, or dashboard.
5. **One frontend area, not 17 dashboards.** The existing `/virtual-sensors`
   page gains a single "Model Intelligence" tab: one searchable/filterable
   table of all tracks with honest `deployed / experimental / blocked /
   degraded / rejected` grouping, a detail drawer (versions, metrics,
   uncertainty, drift, card, rollback), and one schema-driven estimate tester.
   Blocked tracks show their data gate and evidence; they never show invented
   metrics or numbers.

**The governing reality is unchanged:** `model_registry` has 0 rows, there are
**0 ML virtual sensors**, and every Stage-3 candidate track is data-blocked
(PM2.5/NO2/O3 have 0 eligible station-aligned pairs against the 500-pair /
20-station gate; water/light/soil tracks have effectively no reference data).
This architecture makes the first real model a configuration-and-bundle
operation; it does not manufacture one.

### Key decisions at a glance

| Decision | Recommendation |
|---|---|
| Research system of record | `pern-ai/models/model_lab/*.json` + runs/cards/artifacts (unchanged role) |
| Serving system of record | DB `model_registry` (versions) + new `model_portfolio` (roster), migration `0005` additive |
| Public inference API | **NEW** `POST /api/virtual-sensors/estimate` (backend BFF, auth + contract + logging) |
| Python inference API | **NEW** `POST /v1/virtual-sensors/estimate` + `GET /v1/virtual-sensors/models` (bundle loader) |
| Artifact root (runtime) | `pern-ai/models/virtual_sensors/<model_id>/<version>/` |
| Artifact distribution/checksums | Extend existing `storage/models/MANIFEST.sha256` convention; per-bundle `SHA256SUMS` |
| Safe formats | ONNX (`onnxruntime`) or skops first; reviewed + hash-pinned joblib only with isolated loading |
| Status machine | Reconcile on the W4 seven states + additive `canary`/`retired`; map `candidate→experimental`, `champion→deployed` |
| Champion scope | Per `model_key` (not per target variable); explicit `model_id` always required by the estimate route |
| Uncertainty | Reuse `app/virtual_sensors/uncertainty.py` split-conformal; `<30` calibration ⇒ no interval |
| Drift | Reuse `app/virtual_sensors/drift.py` PSI/CUSUM over a new `model_prediction_log`; snapshots table |
| Frontend | One new tab on existing `VirtualSensors.tsx`; table + drawer + schema-driven tester |
| Number of models | ≤17 is a **portfolio cap**, not an architecture constant; the design supports any N |

---

## 1. Current state — what actually exists (verified 2026-12-30)

### 1.1 The three model/artifact registries

Track D §1.4 established the "three registries" finding; re-verified against
the current tree:

**(A) DB `public.model_registry` — dormant, 0 rows, two status machines.**

Schema from `database/migrations/0001_baseline.sql:1178-1193` (14 columns):

```
id VARCHAR(100) PK, org_id VARCHAR(100) DEFAULT 'default',
model_type VARCHAR(50) NOT NULL, target_variable VARCHAR(100) NOT NULL,
version INTEGER NOT NULL DEFAULT 1, artifact_path VARCHAR(500),
training_dataset_hash VARCHAR(128), metrics JSONB DEFAULT '{}',
status VARCHAR(30) DEFAULT 'candidate', champion BOOLEAN DEFAULT false,
approved_by VARCHAR(100), approved_at TIMESTAMP,
created_at TIMESTAMP DEFAULT now(), updated_at TIMESTAMP DEFAULT now()
```

- Index `idx_model_registry_target ON (target_variable, status)`
  (`0001:3082`). No `CHECK` constraint on `status` — the enum lives only in
  code.
- Duplicate `CREATE TABLE IF NOT EXISTS model_registry (...)` DDL in
  `pern-backend/models/connection.js:1130-1145` (same 14 columns).
- `virtual_sensor_research.model_id` FK → `model_registry.id`
  (`0001:3492`); the research scaffold table itself is empty
  (`0001:1813-1826`: target, sensor_type, formula, input_features jsonb,
  uncertainty_method, validation_status default `unvalidated`, provenance).
- Stage 2 final DB probe: **`model_registry` = 0 rows**
  (`PHASE_11_STAGE_2_REPORT.md` §4 line 65).

Two code paths already write this table with **incompatible status
vocabularies**:

| Writer | Statuses it writes | Wired? |
|---|---|---|
| `pern-backend/services/research-engine.js` `registerModel` (`:664`, INSERT at `:689`, status `'candidate'`); `promoteModel` (`:702`, gates at `:714-878`, demote old champion → `'retired'` at `:889`, set `'champion'` at `:896`) | `candidate`, `champion`, `retired` | **Yes** — `routes/research.js`: `POST /api/research/models/register` (`:195`), `GET /api/research/models` (`:206`), `POST /api/research/models/:id/promote` supervisor/admin (`:217`) |
| `pern-backend/services/model-registry-service.js` (91 lines): `DEPLOYMENT_STATUSES` = `research, experimental, validated_pending_deployment, deployed, degraded, rejected, unknown`; `VALID_TRANSITIONS` (`:8-16`); `evaluatePromotionCriteria` (`:23-42`: target, integer version, artifact_path, dataset hash, metrics object, status `validated_pending_deployment`, not already champion); class `ModelRegistryService` with `listModels/getModel/transitionStatus/promoteToDeployed` | the seven W4 states | **No** — grep shows the only importer is `__tests__/p11-w4-registry-estimate.test.js`. No route mounts it; nothing constructs it with a pool |

The vocabularies do not intersect (`candidate/champion/retired` are absent
from the W4 enum; `deployed/experimental/...` are absent from research-engine).
Any consolidation must reconcile this rather than add a third machine.

**(B) File `model_lab` registry — strong research core, unserved.**

Root `pern-ai/models/model_lab/` (`app/model_lab.py:688-692`):

- `datasets.json` (2 datasets), `runs.json` (5 runs), `models.json`
  (**2 entries**), `retrain_history.json`, `cards/*.md` (2),
  `artifacts/*.joblib` (4 ridge artifacts on disk), and
  `public_registry.json` (sanitized snapshot).
- The two models are **temperature forecast** experiments, not virtual
  sensors: `nasa_power_t2m_h1_ridge` v1 **rejected** (locked-test RMSE worse
  than persistence) and `..._random_forest` v1 **experimental** (better than
  persistence but not the pre-registered selection; descriptive only).
- Lab status machine (`model_lab.py:678`, `:1124-1128`):
  `experimental → validated → production` plus `rejected`, with
  `rejected → experimental`; `validated/production` require MAE+RMSE,
  `n_test ≥ 30` (`MIN_VALIDATION_ROWS`), baseline comparison, existing card;
  `production` additionally requires `approved_by` + `deployment_decision`.
- Artifact dump (`run_experiment_job`, `:959-970`) stores a joblib dict
  `{model, selected, features, target, horizon, config, run_id,
  dataset_record, dataset_sha256}`. It records the **dataset** sha256 but
  **not the artifact's own checksum**.
- `public_registry_snapshot` (`:1163-1218`) exports only
  validated/production models with `n_test ≥ 30`. Verified on disk:
  **`models: 0, runs: 5, datasets: 2`** — the snapshot is empty by design.
- **No serving code loads `model_lab/artifacts/*.joblib`.** The only
  `joblib.load`/engine-load sites are the fixed forecast artifacts in
  `app/main.py` (`:87`, `ForecastEngine.load` `:191`,
  `MultiVariableForecastEngine.load` `:205`).

**(C) Env-fixed forecast artifacts — production-shaped but not generic.**

`pern-ai/app/main.py:25-29`:

```
PERN_AI_MODEL                       -> models/artifact.joblib
PERN_AI_FORECAST_ARTIFACT           -> models/forecast_artifact.joblib
PERN_AI_MULTIVARIATE_ARTIFACT       -> models/forecast_multivariate.joblib
PERN_AI_BENCHMARK                   -> models/benchmark.json
```

Lazy singletons (`_load_artifact` `:81`, `_load_forecast_engine` `:186`,
`_load_multivariate_engine` `:200`), no hot-swap, no per-model directory, no
artifact hash verification at load. `air_artifact.joblib` also exists on disk
(and in the storage manifest) but is referenced only by the
`experiments/inference_check.py` probe, not by a serving route. Version is the
in-pickle `version`/`build_ts`.

**Existing checksum convention (reuse, don't reinvent):**
`storage/models/MANIFEST.sha256` is a sha256sum-format manifest of the managed
artifact copies (e.g. `9720c8bc… forecast_artifact.joblib`), and
`.gitignore:30-40` keeps `storage/models/*` and `pern-ai/models/*.joblib` out
of Git while committing `MANIFEST.sha256`. Grep shows **no code currently
verifies that manifest** — the future bundle loader is the natural verifier.
`model_lab/` is entirely untracked by Git (0 tracked files).

**Formula catalogs are a fourth, non-ML surface** (Track D §1.1): 31 unique
frontend ids (8 Tier-1 + 5 Tier-2 + 4 Tier-3 + 4 Tier-4 estimators + 9
composites + `bod`; 2 Tier-4 disabled) and 5 backend derived formulas
(`vhi, vat, vwbgt, vvpd, vah`) hardcoded in
`services/derived-virtual-forecast.js` with literal `formulaVersion '1.0'`.
These are **formula specs**, not rows in any model registry, and are not part
of the ≤17 ML track count.

### 1.2 `EstimateResult` — the contract exists and is tested, but unwired

`pern-backend/services/estimate-result.js` (238 lines) already provides the
target envelope:

- Statuses (`:22-25`): `ok, insufficient_inputs, ineligible_location,
  unsupported_target, model_unavailable, inference_failed, experimental`.
- Kinds (`:26-28`): `ml_spatial_estimate, ml_estimate, formula_derived,
  experimental`.
- Deployment statuses (`:29-32`): the same seven as the registry service.
- `predictNow(fields)` (`:145`) — **throws** if `horizon`/`target_date`
  supplied (nowcast/forecast separation enforced by construction).
- `predictForecast(fields)` (`:169`) and `wrapDerivedForecast()` (`:174`)
  adapting an existing `ForecastResult` without recomputing formulas.
- Honesty rules: non-ok ⇒ supplied value suppressed to `null` and recorded in
  `limitations` (`:73-77`); ok ⇒ finite value required; uncertainty interval
  both-or-neither and containing the value (`:80-86`); `validateEstimateResult`
  (`:219-233`) for re-validation of inbound payloads.
- Output fields (`:113-140`): `mode, status, kind, model_id, model_version,
  target, value, unit, estimate_time, horizon, target_date, input_coverage,
  sources, provenance, uncertainty{lower,upper,method,calibrated,coverage,
  evaluated_coverage,note}, eligibility{eligible,reason}, limitations,
  deployment_status`, optional `reason`, `site{latitude,longitude,field_id}`.

Tests: `pern-backend/__tests__/p11-w4-registry-estimate.test.js` — 11 tests
(6 registry lifecycle + 5 contract). **No route or service imports
`estimate-result.js` today** (grep: only its test). The only live
virtual-sensor inference route is
`POST /api/forecast/virtual-sensor` (`routes/forecast.js:79-105`), which
accepts `{sensorId, latitude, longitude, horizon, target_date, observations,
field_id}`, dispatches the five derived formulas via
`generateDerivedForecastFromPern`, and maps `ok→200`,
`insufficient_data→422`, else `503`.

One additive gap to note for later: `normalizeUncertainty`
(`estimate-result.js:42-58`) keeps only `lower, upper, method, calibrated,
coverage, evaluated_coverage, note`. The Python conformal wrapper also emits
`coverage_target`, `calibration_n`, `alpha`, `status`
(`app/virtual_sensors/uncertainty.py:199-209`); those fields are currently
dropped by the JS builder unless carried under `provenance`. A future stage
should extend the uncertainty whitelist additively (or explicitly map
`calibration_n` into `provenance`).

### 1.3 Reusable ML virtual-sensor libraries (W5/W6) — built, tested, orphaned

`pern-ai/app/virtual_sensors/` (package `__init__` exports splits/baselines/
metrics/leakage only):

| Module | Reusable surface |
|---|---|
| `splits.py` | `temporal_holdout`, `station_holdout`, `station_time_holdout`; assertions for no station overlap / no temporal leakage |
| `baselines.py` | `direct_grid`, `nearest_station`, `inverse_distance_weighting`, `fit_pm10_ratio`/`Pm10RatioClimatology` |
| `metrics.py` | `mae, rmse, bias, r2`, `metric_block_virtual`, `per_group_metrics(_from_records)`, `residual_summary` |
| `leakage.py` | `check_pair_dataset` (future features, same-station leakage, target-derived names, duplicate station-time) |
| `uncertainty.py` | `SplitConformalUncertainty` (fit/predict/attach; `MIN_CALIBRATION_N=30`; honest `insufficient_calibration`; `empirical_coverage` separate from calibration) |
| `drift.py` | `check_feature_drift`, `check_prediction_drift` over `app.ml.drift` PSI/CUSUM; `MIN_DRIFT_N=30`; status `ok/warn/alert/insufficient_data`; thresholds inherited: PSI moderate 0.10 / severe 0.25, CUSUM H=5 |

Tests: `pern-ai/tests/test_p11_w5_w6_eval_uncertainty.py` (9 tests).
Neither module has a production caller (drift docstring states this
explicitly, `drift.py:10-16`). `model_lab.run_temporal_experiment` remains the
forecast-shaped experiment runner (60/20/20 temporal split, train-only
fitting, locked test, split-conformal qhat).

### 1.4 Serving path and frontend state

- Backend `server.js` mounts (relevant): `/api/research` (`:679`),
  `/api/public` (`:682`), `/api/derived-forecast` (`:685`), `/api/v3`
  (`:688`, contains the **pin-registry** `/virtual-sensors` CRUD — a different
  concept), `/api/environmental` (`:691`), `/api/forecast` (`:697`). There is
  **no top-level `/api/virtual-sensors` mount** — the proposed path is free,
  but must be documented as distinct from `/api/v3/virtual-sensors` (GPS pin
  management).
- Backend→AI transport: `services/ai-forecast-client.js`, `AI_URL =
  PERN_AI_URL || http://localhost:8000` (`.env.example:13` sets
  `http://localhost:8013`; `run_server.py` defaults to 8013), timeout
  `PERN_AI_TIMEOUT_MS` default 4000 ms (`.env.example` sets 30000). It is the
  template for a never-throwing, reason-coded, contract-revalidating client.
- Frontend `pages/VirtualSensors.tsx` (≈400+ lines): `PageBar` with two tabs
  `overview | compare` (`:344`, `:381-390`); Overview renders stat cards,
  tier cards, estimator cards, client-side `validateEstimates` mask/recompute
  over fetched readings, and a scenario tester; Compare is
  `CompareVirtualSensors.tsx`. API client methods exist only for derived
  forecast (`api-client.ts:323-326`) and research models
  (`:405-414`); **no registry/estimate methods**. Stage 2 report §10.4: the
  W8 ML-status panel was not built and "no fake ML state is shown —
  VirtualSensors still presents formulas/proxies only."
- `requirements.txt` contains scikit-learn + LightGBM but **no `skops`, no
  `onnxruntime`, no `onnx`**. Joblib arrives transitively with sklearn.

### 1.5 Data reality — why every track below is currently blocked

From the Stage 2 report and inventory (no new probes were run for this doc):

- PM2.5: **0 eligible A/B aligned pairs, 0 qualifying stations**; the 717
  Class-A OpenAQ labels (Cairo #1621200, Feb–Mar 2025) cannot join the
  Nov–Dec 2026 grid window. Gate unchanged: **≥500 eligible pairs AND ≥20
  stations**. NO2/O3: 0 pairs. Egypt has 4 OpenAQ PM2.5 stations total.
- Tier-2 MQ proxies: 0 canonical `mq` target pairs; Tier-3 light: `light` key
  absent; Tier-4 water: 0 co-occurring `wT/dO/ph/tds` rows; soil: 12 WaPOR
  observations; seeded `copilot-seeded` device rows are excluded from truth.
- Therefore the honest effective state of every Stage-3 candidate is
  `blocked_data` / `research`, and the only deployed "virtual sensors" are the
  five deterministic backend formulas (and the browser-side formula estate).

### 1.6 Exists vs missing (the implementation gap list)

| Capability | Exists today | Missing for ≤17-model serving |
|---|---|---|
| Result contract | `estimate-result.js` + tests; `ForecastResult` precedent | Route wiring; Python mirror; preserve `calibration_n` |
| Registry service | W4 state machine + promotion criteria + tests | Route mount; version allocation; checksum/schema gates; reconcile research-engine statuses |
| DB schema | `model_registry` 14 cols + target index + research FK; 0 rows | `model_key`, checksum/format/framework, feature schema, preprocess/modes/uncertainty/serving columns; portfolio, events, prediction-log, drift tables |
| Research registry | `model_lab` datasets/runs/models/cards + locked holdout | Artifact sha256; bundle export; promotion sync; serving hand-off |
| Artifact loading | Env-fixed joblib singletons; `MANIFEST.sha256` convention | Registry-driven loader; hash verification; safe formats; per-model version dirs; cache invalidation |
| Generic inference | One formula-only route (`/api/forecast/virtual-sensor`) | `/api/virtual-sensors/estimate` + pern-ai bundle endpoint + runtime dispatch |
| Feature/preprocess spec | Flat `features[]` strings; preprocessing in TS/Python code | Versioned schema + preprocess documents shipped per bundle and enforced at serve time |
| Uncertainty | Conformal wrapper + tests; JS contract fields | Calibration artifacts in bundles; attach path; coverage display |
| Drift | PSI/CUSUM wrappers + tests | Prediction/actual log, reference profiles, scheduled job, snapshots, status regression |
| Evaluation | Splits/baselines/metrics/leakage + 9 tests | Persisted runner producing promotion records; incumbent-formula baselines |
| Rollback | Champion demote/promote SQL in research-engine | Version history/events, rollback endpoint + UI, cache/pointer switch procedure |
| Frontend | Formula pages, tabs, estimator metadata/evidence gates | Model Intelligence table/detail/tester, registry client, blocked/empty states |

---

## 2. Target architecture

### 2.1 Principle: `model_lab` = research, `model_registry` = serving

```
RESEARCH PLANE (pern-ai, offline)                    SERVING PLANE (online)
─────────────────────────────────                    ─────────────────────────────────────────────
CSV/DB datasets ──► model_lab.run_temporal_experiment
 (sha256 manifest)   splits/baselines/metrics/leakage
                     conformal calibration
                            │ locked test passes + card + human approval
                            ▼
              packaging.py (FUTURE): build immutable bundle
              models/virtual_sensors/<id>/<v>/
              + manifest/feature_schema/preprocess/calibration
              + SHA256SUMS + safe-format export (skops/ONNX)
                            │ register version (checksum, schema, metrics,
                            │ validation, status) via backend service
                            ▼
                                   DB model_portfolio (roster/planning axis)
                                   DB model_registry  (artifact versions + state machine)
                                   DB model_registry_events (audit/rollback)
                                            │
              browser / API client          │ champion or explicit version
                    │                       ▼
                    │            pern-backend (BFF, :3101)
                    │            routes/virtual-sensor-estimates.js (FUTURE)
                    │             • auth/org • status gate • contract validate
                    │             • formula runtime OR AI client • prediction log
                    │                       │ HTTP (PERN_AI_URL :8013)
                    │                       ▼
                    │            pern-ai app/main.py (FUTURE routes)
                    │             /v1/virtual-sensors/models
                    │             /v1/virtual-sensors/estimate
                    │             bundle_registry: verify hashes → safe load
                    │             feature_assembly + preprocess → predict
                    │             conformal attach → EstimateResult dict
                    ▼
        VirtualSensors.tsx — ONE "Model Intelligence" tab
        table (≤17 rows) + detail drawer + schema-driven tester

  OBSERVABILITY (FUTURE): model_prediction_log ──► drift_job (PSI/CUSUM)
                                   └──► model_drift_snapshots ──► degraded / retrain decision
```

Boundaries:

- **`model_lab` never serves.** It remains the experiment/audit tool:
  datasets, runs, locked holdout metrics, cards, retrain decisions. Its
  artifacts are *candidates*, not deployments.
- **The DB registry never runs experiments.** It stores reviewed, servable
  versions and their governance state. A row is created only by an explicit
  registration/promotion action with a verified bundle — never as a training
  side effect (the PM2.5 brief §10.6 already states this rule).
- **The backend is the only public inference authority.** It owns auth, org
  scoping, status gating, the JS `EstimateResult` contract, prediction logging,
  and rollback. pern-ai is an internal compute service that loads bundles it
  is pointed at; it does not own promotion state (defense in depth: its
  loader still verifies checksums and the bundle's own status).
- **The portfolio table is not a model registry.** It holds the intended ≤17
  tracks and their data gates so the UI can honestly render "blocked" rows
  before any artifact exists. It must never contain metrics or artifact
  pointers for models that do not exist.

### 2.2 Identity model

Three identifiers, kept distinct to avoid the Track-D id-collision problem:

1. **`model_key`** — stable string identity of one independent model, e.g.
   `vs-pm25-spatial`, `vs-no2-biascorr`. One portfolio row; many registry
   versions. The Stage-3 `vs-*` ids from the W5/W6/W7 ledgers are the
   canonical ML namespace (final roster/ids are owned by the W1
   `model_portfolio/model_portfolio.json` deliverable; the registry treats
   `model_key` as an opaque stable string).
2. **`version`** — integer, allocated per `model_key`
   (`max(version)+1`), immutable once registered. The existing
   `model_registry.version` column is reused.
3. **Legacy estimator ids** — the 31 frontend ids (`vpm25`, `vwbgt`, …) and
   the five backend formula ids are **not** `vs-*` models. When formulas are
   exposed through the generic route they use the existing provenance
   namespace **`virtual:<sensorId>`** (Track D §1.2 records that derived
   forecasts already emit `model.id = 'virtual:{sensorId}'`), e.g.
   `virtual:vwbgt`. The portfolio row for an ML challenger carries
   `incumbent_formula_id` (e.g. `vpm25`) so the formula is the explicit
   baseline, not the same identity.

A model is "independent" when it has its own target, feature schema, artifact,
version sequence, calibration, metrics, and drift profile. Two pollutants
never share one model (the NO2/O3 plan §1 already prohibits a pooled NO2/O3
model); the same rule applies across all 17 tracks.

### 2.3 Reconciled status state machine

One machine for **registry versions** (the serving axis). It extends the
existing W4 `DEPLOYMENT_STATUSES` rather than inventing a new vocabulary, and
adds two states the lifecycle requires (`canary`, `retired`):

```
                register bundle
 research ───────────────────────► experimental
    ▲                                  │  │
    │                                  │  └──► rejected ──► research (rework)
    │                                  ▼
    │                       validated_pending_deployment
    │                                  │
    │                    ┌─────────────┴──────────────┐
    │                    ▼                            ▼
    │                 canary ──► deployed ◄────── (rollback to prior version)
    │                    │          │  ▲
    │                    │          ▼  │ (recovery)
    │                    │       degraded
    │                    │          │
    └────────────────────┴──────────┴──► retired (superseded / rolled back)
```

Canonical states and meaning:

| State | Meaning | Serves production traffic? |
|---|---|---|
| `research` | Portfolio/lab work; no complete reviewed bundle | No |
| `experimental` | Bundle exists and passed smoke checks; not validated for promotion | Only explicit opt-in (researcher role / `allow_experimental`) |
| `validated_pending_deployment` | Gates + card + checksums complete; human approval pending | No |
| `canary` | Approved; shadow or small-percentage traffic | Canary slice only |
| `deployed` | Champion version for its `model_key` | Yes (default) |
| `degraded` | Was deployed; drift/health regression detected | Policy: keep serving last-good with warning, or fail to baseline — never silently serve a bad number |
| `rejected` | Failed locked holdout / review / integrity | No |
| `retired` | Superseded or rolled back; retained immutable for audit and re-activation | No (but a retired prior version may be re-deployed by rollback) |

Transition table (future `model-registry-service.js`
`VALID_TRANSITIONS` replacement):

```
research:                    [experimental, rejected]
experimental:                [validated_pending_deployment, rejected, research]
validated_pending_deployment:[canary, deployed, rejected]
canary:                      [deployed, rejected, retired]
deployed:                    [degraded, retired]
degraded:                    [deployed, retired, rejected]
retired:                     [deployed]          # explicit rollback re-activation
rejected:                    [research]
```

Every transition writes a row to `model_registry_events`
(`from_status,to_status,reason,approved_by,created_at`) and is exposed in the
model detail. **Rollback is a status+pointer operation, not an artifact
rebuild** (§5).

Mapping the two existing writers onto this machine (needed when a future
stage reconciles `research-engine.js`; the table currently has 0 rows so no
data migration of status values is required):

| Existing value | Source | Canonical mapping |
|---|---|---|
| `candidate` | research-engine register | `experimental` if a verified artifact exists, else `research` |
| `champion` | research-engine promote | `deployed` (with `champion=true`) |
| `retired` | research-engine demote | `retired` (unchanged) |
| W4 `deployed/degraded/rejected/...` | model-registry-service | unchanged |
| `unknown` | W4 read-side fallback | retained for unrecognized DB values; never written by new code |
| model_lab `experimental` | lab | `experimental` (after bundle sync) |
| model_lab `validated` | lab | `validated_pending_deployment` |
| model_lab `production` | lab | `deployed` only after DB approval/promotion — lab status alone never serves |

Two semantic corrections to make in the future service:

- **Champion scope is `model_key`, not `target_variable`.** Today
  `research-engine.promoteModel` demotes *every* champion with the same
  target (`:888-892`). With multiple independent models per target
  (`vs-pm25-spatial` vs a future `vs-pm25-met`), that would demote sibling
  models. Demote the previous champion of the same `model_key` only.
- **Version allocation is per `model_key`.** `registerModel` currently
  defaults `version=1` for every row (`:673`, `:694`). The future service
  allocates `COALESCE(MAX(version),0)+1` within the key and enforces
  `UNIQUE(model_key, version)`.

### 2.4 Registry schema evolution — migration `0005` (proposal, additive only)

Following the `0004` conventions (`CREATE TABLE IF NOT EXISTS`, additive
`ALTER ... ADD COLUMN IF NOT EXISTS`, new indexes, no drops, ledger
checksum). The actual SQL is a future-stage deliverable; the design is fixed
here so backend/AI/frontend can build against it.

**(a) Extend `model_registry` into the per-version serving table.**

```sql
-- Stable model identity grouping the version rows (existing id stays the PK
-- and the virtual_sensor_research FK target).
ALTER TABLE public.model_registry
  ADD COLUMN IF NOT EXISTS model_key              VARCHAR(100),
  ADD COLUMN IF NOT EXISTS artifact_format       VARCHAR(20),   -- onnx|skops|joblib|formula_js
  ADD COLUMN IF NOT EXISTS artifact_framework    VARCHAR(60),    -- onnxruntime|skops|sklearn|lightgbm|none
  ADD COLUMN IF NOT EXISTS artifact_sha256       CHAR(64),       -- hash of the loadable artifact file
  ADD COLUMN IF NOT EXISTS bundle_manifest_sha256 CHAR(64),      -- hash of manifest.json
  ADD COLUMN IF NOT EXISTS bundle_uri            VARCHAR(500),   -- relative bundle dir, e.g. virtual_sensors/vs-pm25-spatial/3
  ADD COLUMN IF NOT EXISTS feature_schema        JSONB,          -- or feature_schema_version + file in bundle
  ADD COLUMN IF NOT EXISTS feature_schema_version VARCHAR(40),
  ADD COLUMN IF NOT EXISTS preprocess_version    VARCHAR(40),
  ADD COLUMN IF NOT EXISTS modes                 JSONB DEFAULT '["nowcast"]', -- ["nowcast"] | ["forecast"] | both
  ADD COLUMN IF NOT EXISTS uncertainty_spec      JSONB,
  ADD COLUMN IF NOT EXISTS serving_runtime       VARCHAR(40),    -- pern_ai_bundle|backend_formula|backend_compose
  ADD COLUMN IF NOT EXISTS status_reason         TEXT,
  ADD COLUMN IF NOT EXISTS status_changed_at     TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deployed_at           TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS created_by            VARCHAR(100);

-- Backfill identity for any pre-existing rows (0 at time of writing).
UPDATE public.model_registry SET model_key = id WHERE model_key IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_model_registry_key_version
  ON public.model_registry (model_key, version);
CREATE INDEX IF NOT EXISTS idx_model_registry_key_status
  ON public.model_registry (model_key, status, champion);
-- At most one champion per model_key (partial unique index).
CREATE UNIQUE INDEX IF NOT EXISTS uq_model_registry_one_champion
  ON public.model_registry (model_key) WHERE champion = true;
```

`artifact_path` (existing) remains the legacy pointer; `bundle_uri` +
`artifact_sha256` are the reviewed, verified path for new versions. The W4
promotion criteria gain checks for `artifact_sha256`, `feature_schema`,
`preprocess_version`, and a verified bundle manifest.

**(b) New `model_portfolio` — the ≤17-track roster/planning axis.**

```sql
CREATE TABLE IF NOT EXISTS public.model_portfolio (
  model_key              VARCHAR(100) PRIMARY KEY,           -- vs-pm25-spatial ...
  display_name           VARCHAR(200) NOT NULL,
  domain                 VARCHAR(60) NOT NULL,               -- atmospheric|land_radiation|water|formula
  target_variable        VARCHAR(100) NOT NULL,
  target_unit            VARCHAR(40),
  model_class            VARCHAR(60),                        -- spatial_estimation|grid_bias_correction|proxy|formula
  modes                  JSONB NOT NULL DEFAULT '["nowcast"]',
  incumbent_formula_id   VARCHAR(100),                       -- e.g. vpm25 / vdo
  baseline_ids           JSONB DEFAULT '[]',                  -- cams_direct, nearest_station, idw, persistence ...
  portfolio_status       VARCHAR(40) NOT NULL DEFAULT 'planned',
                         -- planned|blocked_data|in_research|candidate_ready|deployed|sunset
  blocker_code           VARCHAR(60),                         -- DATA_INSUFFICIENT|NO_REFERENCE_DATA|IDENTIFIABILITY|...
  readiness              JSONB DEFAULT '{}',                  -- {eligible_pairs, stations, gate_pairs, gate_stations, ...}
  evidence_docs          JSONB DEFAULT '[]',                 -- relative doc paths
  owner                  VARCHAR(100),
  sort_order             INTEGER DEFAULT 0,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

The future `0005` seed is generated from the W1 portfolio JSON + the §8 roster
and the Stage-2 readiness numbers. Seeding planning rows is **not** seeding
models: no artifact, metrics, version, or champion exists until the real
promotion flow creates `model_registry` rows.

**(c) Audit, prediction log, drift snapshots.**

```sql
CREATE TABLE IF NOT EXISTS public.model_registry_events (
  id BIGSERIAL PRIMARY KEY,
  model_key VARCHAR(100) NOT NULL, model_version INTEGER,
  from_status VARCHAR(40), to_status VARCHAR(40) NOT NULL,
  reason TEXT, approved_by VARCHAR(100), request_id VARCHAR(100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_mre_key ON public.model_registry_events (model_key, created_at DESC);

CREATE TABLE IF NOT EXISTS public.model_prediction_log (
  id BIGSERIAL PRIMARY KEY,
  org_id VARCHAR(100) NOT NULL DEFAULT 'default',
  model_key VARCHAR(100) NOT NULL, model_version INTEGER,
  mode VARCHAR(20) NOT NULL, request_id VARCHAR(100), request_hash CHAR(64),
  site_lat DOUBLE PRECISION, site_lon DOUBLE PRECISION, field_id VARCHAR(100),
  feature_vector JSONB,                 -- ordered assembled features used
  inputs_redacted JSONB,                -- caller inputs minus secrets
  result_status VARCHAR(40) NOT NULL,
  value DOUBLE PRECISION, unit VARCHAR(40), uncertainty JSONB,
  deployment_status VARCHAR(40), latency_ms INTEGER,
  actual_value DOUBLE PRECISION, actual_unit VARCHAR(40), actual_at TIMESTAMPTZ,
  residual DOUBLE PRECISION,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_mpl_model_time ON public.model_prediction_log (model_key, model_version, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mpl_actuals ON public.model_prediction_log (model_key, created_at) WHERE actual_value IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.model_drift_snapshots (
  id BIGSERIAL PRIMARY KEY,
  model_key VARCHAR(100) NOT NULL, model_version INTEGER,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  window_start TIMESTAMPTZ, window_end TIMESTAMPTZ,
  n_reference INTEGER, n_current INTEGER,
  overall_status VARCHAR(30) NOT NULL,   -- ok|warn|alert|insufficient_data
  feature_reports JSONB, prediction_report JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_mds_key ON public.model_drift_snapshots (model_key, checked_at DESC);
```

Retention for `model_prediction_log` should follow the existing
`services/data-retention.js` policy family (observation-time vs ingestion-time
caveat from Stage 2 §9 applies here too: log `created_at` is serve time;
`actual_at` is the observation time).

### 2.5 Registry-driven loading and artifact safety

**Loader rule (non-negotiable):** the serving loader may load a bundle only
when ALL hold:

1. `model_key` + `version` resolve to a `model_registry` row in a
   servable status (`deployed`, `canary`, or `experimental` under explicit
   opt-in).
2. The bundle directory exists under the configured root and its
   `manifest.json` parses with a supported `bundle_schema_version`.
3. Every file listed in `SHA256SUMS` verifies, and the artifact hash equals
   BOTH `manifest.artifact.sha256` and the DB `artifact_sha256` (the DB value
   is the promotion-time pin; a mismatch fails closed →
   `model_unavailable`, never a best-effort load).
4. The manifest `model_id/version/target` match the request and the DB row
   (no relabeling — same principle as the forecast variable-mismatch refusal
   in `ai-forecast-client.js:353-362`).
5. The artifact format is allowed by configuration. `joblib` is disabled by
   default for new bundles unless an explicit allowlist + isolated loader is
   configured.

**Why joblib/pickle is risky:** unpickling executes arbitrary code; a
tampered or dependency-confused artifact is remote code execution in the AI
service. The existing forecast `.joblib` files are trusted because they were
built in-repo and are hash-managed; the multi-model future has more authors,
more artifacts, and a promotion boundary, so the default must tighten.

**Format preference:**

| Format | When | Safety / trade-off |
|---|---|---|
| **ONNX** (`model.onnx` + `onnxruntime`) | Preferred for sklearn/LightGBM tree models and any model exportable via `skl2onnx`/`onnxmltools` | Data-only graph + weights; no Python object execution; cross-language; pin `onnxruntime` version; validate input/output names against `feature_schema` |
| **skops** (`model.skops`) | sklearn pipelines where ONNX export is lossy/unavailable | Persistence format designed to avoid arbitrary code; use `skops.io.load(..., trusted=...)` with an explicit reviewed type list; still verify hash |
| **JSON formula spec** | Formula/derived models (`serving_runtime=backend_formula`) | No executable artifact; expression/AST evaluated by existing JS formula code; versioned like any bundle |
| **joblib (last resort)** | Only for models that cannot export yet (e.g. custom Python estimators) | Hash-pinned + reviewed + signed; load in a separate low-privilege worker/container with no network and a read-only model mount; never load from `model_lab/artifacts` directly in the request path; promotion copies into the versioned bundle |

`skops`/`onnxruntime` are **not** in `requirements.txt` today; adding them
(and export tooling) is a future code change with a locked environment — this
doc does not assume they are installed.

**Caching:** loaded bundles are cached in-process keyed by
`(model_key, version, artifact_sha256)` (immutable content means no stale
cache). Rollback/version switch needs no cache eviction of old versions; the
new `(key, version)` is a new cache entry. An explicit
`POST /v1/virtual-sensors/reload` (admin/internal) may clear entries; TTL is a
secondary guard. The current env-fixed singletons remain for the forecast
stack and are not disturbed.

---

## 3. Per-model feature schema, preprocessing version, and artifact layout

### 3.1 Bundle directory layout (the requested path)

```
pern-ai/models/virtual_sensors/
└── <model_id>/                         # e.g. vs-pm25-spatial
    ├── registry.json                   # OPTIONAL local index of versions (offline introspection only;
    │                                   #   DB remains authority; never used to promote)
    ├── 1/                              # immutable released version directory
    │   ├── manifest.json               # required: identity, format, hashes refs, metrics, validation, status
    │   ├── model.onnx                  # preferred artifact (or model.skops / model.joblib)
    │   ├── feature_schema.json         # ordered feature contract (§3.2)
    │   ├── preprocess.json             # preprocessing spec, preprocess_version (§3.3)
    │   ├── calibration.json            # conformal qhat / method / coverage / n (§6)
    │   ├── reference_profile.json      # drift reference distributions (§6.2)
    │   ├── card.md                     # model card (copied from model_lab cards / arena brief)
    │   └── SHA256SUMS                  # sha256sum lines for every file in this dir
    ├── 2/
    │   └── ...
    └── <version>/ ...
```

Rules:

- A version directory is **write-once**. A changed artifact gets a new
  version directory and a new registry row; files are never overwritten in
  place (the Stage-1 immutable-manifest discipline).
- The same bundle is copied to managed storage
  `storage/models/virtual_sensors/<model_id>/<version>/` and covered by an
  extended `storage/models/MANIFEST.sha256` (existing convention), giving the
  Git-ignored binaries a reviewable, checksummed distribution channel.
- The DB stores the relative `bundle_uri` and the two hashes; it does not
  store the artifact bytes.
- Windows path note: the runtime root is resolved from a new env var
  `PERN_AI_VIRTUAL_SENSOR_MODEL_ROOT` defaulting to
  `pern-ai/models/virtual_sensors` (the codebase already handles Windows
  serving via `run_server.py`; avoid symlink-based "current" pointers — use
  explicit versions).

### 3.2 `feature_schema.json` — the per-model input contract

The schema is the single document that lets one generic route serve 17
different models. It replaces the flat `features[]` string list in
`model_lab.models.json` for serving purposes (the lab list remains the
training record).

Concrete example for `vs-pm25-spatial` v1 (illustrative — real feature
selection is fixed by the future locked experiment, not by this doc):

```json
{
  "schema_version": "fs-v1",
  "model_id": "vs-pm25-spatial",
  "target": { "key": "pm25", "unit": "ug/m3" },
  "feature_order": [
    "n_neighbors", "dist_nearest_km", "idw_pm25",
    "cams_pm25", "temperature", "humidity", "wind_speed",
    "doy_sin", "doy_cos", "lat", "lon"
  ],
  "features": [
    {
      "name": "n_neighbors",
      "source": "station_neighbors",
      "derivation": "count(valid station readings within max_km)",
      "type": "integer", "unit": "count", "required": true,
      "window": { "type": "same_reading", "max_age_minutes": 180 },
      "params": { "max_km": 50, "k_min": 2, "k_max": 5 }
    },
    {
      "name": "dist_nearest_km",
      "source": "station_neighbors",
      "derivation": "haversine_min",
      "type": "float", "unit": "km", "required": true
    },
    {
      "name": "idw_pm25",
      "source": "station_neighbors",
      "derivation": "inverse_distance_weighting(power=2)",
      "type": "float", "unit": "ug/m3", "required": true,
      "reuse": "app.virtual_sensors.baselines.inverse_distance_weighting"
    },
    {
      "name": "cams_pm25",
      "source": "external_grid",
      "provider": "cams_via_openmeteo",
      "type": "float", "unit": "ug/m3", "required": false,
      "missing_policy": "null_and_flag"
    },
    { "name": "temperature", "source": "request_or_station", "key": "temperature",
      "unit": "C", "required": true, "window": { "type": "same_reading" } },
    { "name": "humidity", "source": "request_or_station", "key": "humidity",
      "unit": "%", "required": true },
    { "name": "wind_speed", "source": "request_or_station", "key": "wind_speed",
      "unit": "m/s", "required": true },
    { "name": "doy_sin", "source": "calendar", "derivation": "sin(2*pi*doy/365.25)", "required": true },
    { "name": "doy_cos", "source": "calendar", "derivation": "cos(2*pi*doy/365.25)", "required": true },
    { "name": "lat", "source": "location", "required": true },
    { "name": "lon", "source": "location", "required": true }
  ],
  "mode_rules": {
    "nowcast": "only features available at/before observed_at; no forecast products unless issued before observed_at",
    "forecast": "forecast-origin features allowed; horizon/target_date required"
  },
  "missing_policy": {
    "required": "reject with status insufficient_inputs and name every missing feature",
    "optional": "null + record in input_coverage; never impute with invented values"
  }
}
```

Schema field semantics:

- `source` tells the future feature assembler **where** a value comes from:
  `request` (caller `inputs`), `location`, `calendar`, `station_neighbors`
  (resolved server-side from canonical stations/readings), `external_grid`
  (CAMS/Open-Meteo etc.), `device_history` (lag/rolling), or `derived`.
- `window` makes same-reading vs lag/rolling/neighbor semantics explicit —
  this is the serving counterpart of `model_lab`'s trailing lag/roll features
  and the `assessEligibilityFromReadings` same-record rule. Cross-device or
  future-time joins are prohibited unless the schema explicitly declares
  them.
- `unit` is mandatory for physical features and checked against the canonical
  dictionary in `0004_station_registry.sql` / `lib/units.js`; a value arriving
  in a non-canonical unit is converted only through the validated conversion
  table, otherwise preserved and flagged (never silently relabelled).
- `feature_order` is authoritative: the assembler emits the exact ordered
  vector the model was trained on (the joblib dict already stores `features`;
  the bundle schema promotes that list to a contract).

### 3.3 `preprocess.json` — versioned preprocessing

Train/serve skew is prevented by shipping the preprocessing **as data** with
the version, instead of re-implementing it per surface (Track D §1.6). Example
`preprocess_version: "pp-v1"`:

```json
{
  "preprocess_version": "pp-v1",
  "schema_version": "pp-v1",
  "sentinel_values": [-999, -9999],
  "non_finite_policy": "drop_feature_value_then_missing_policy",
  "unit_canonicalization": "database.station_variable_mappings + pern-backend/lib/units.js CANONICAL_UNITS",
  "steps": [
    "drop sentinel and non-finite values",
    "convert declared units via validated mapping; unknown units preserved + flagged",
    "filter neighbor readings by max_age_minutes and quality_class in ('A','B') unless schema allows C",
    "compute declared derivations (IDW, haversine, calendar encodings) using versioned baseline functions",
    "assemble vector in feature_schema.feature_order",
    "apply artifact-embedded fitted transforms (scaler/imputer) from the bundle; never refit at serve time"
  ],
  "ema_mad_clamp": { "enabled": false,
    "note": "sensor-pipeline EMA/MAD/clamp is a live-device path; spatial nowcast v1 consumes stored canonical readings. If enabled for a device model, alpha/window/clamp bounds are pinned here and must match training." },
  "training_grid_policy": "model_lab._site_frames floor+mean-aggregate+reindex for time-series tracks; spatial tracks use station-alignment pair construction",
  "leakage_rules": ["no future timestamps", "target station excluded from its own neighbor features", "no same-day reanalysis proxy treated as issued forecast"]
}
```

The fitted pieces (scaler means, imputer values, qhat, normals) stay inside
the artifact or `calibration.json`; `preprocess.json` describes the
**policy/order/parameters**. The preprocessing version is recorded on every
prediction log row and in `EstimateResult.provenance.preprocess_version`.

### 3.4 `manifest.json` — the bundle contract

```json
{
  "bundle_schema_version": 1,
  "model_id": "vs-pm25-spatial",
  "version": 3,
  "target": "pm25",
  "unit": "ug/m3",
  "modes": ["nowcast"],
  "kind": "ml_spatial_estimate",
  "runtime": "pern_ai_bundle",
  "status_at_packaging": "validated_pending_deployment",
  "artifact": {
    "file": "model.onnx",
    "format": "onnx",
    "framework": "onnxruntime",
    "framework_version": ">=1.20",
    "sha256": "<64-hex>"
  },
  "feature_schema_file": "feature_schema.json",
  "feature_schema_version": "fs-pm25-spatial-v2",
  "preprocess_file": "preprocess.json",
  "preprocess_version": "pp-v1",
  "calibration_file": "calibration.json",
  "reference_profile_file": "reference_profile.json",
  "card_file": "card.md",
  "dataset_version": "pm25-aligned-v3@<sha12>",
  "training_dataset_sha256": "<64-hex>",
  "training_run_id": "run_xxxxxxxxxxxxxxxx",
  "metrics": { "mae": null, "rmse": null, "bias": null, "r2": null, "n_test": 0 },
  "validation": { "protocol": "station_time_holdout", "n_test": 0, "n_stations": 0 },
  "baseline_comparison": { "baseline": "cams_direct", "delta_mae": null, "delta_rmse": null },
  "created_at": "2026-12-30T00:00:00Z",
  "created_by": "model_lab packaging (manual promotion)",
  "checksums_file": "SHA256SUMS"
}
```

`metrics`/`validation` are copied verbatim from the locked experiment record;
a bundle may not be packaged as validated without them (mirrors
`validate_model_metadata` gates: MAE+RMSE, `n_test ≥ 30`, baseline
comparison, existing card). For the current data reality these fields would
be null/0 and such a bundle cannot pass promotion — which is exactly the
intended block.

---

## 4. One generic inference route

### 4.1 Route inventory (future stage)

Backend (mount near `server.js:685-697`, one new line):

| Method & path | Auth | Purpose |
|---|---|---|
| `POST /api/virtual-sensors/estimate` | `authenticateToken` | **The one inference route**; returns `EstimateResult` |
| `GET /api/virtual-sensors/models` | `authenticateToken` | Portfolio roster + current version/champion/drift summary |
| `GET /api/virtual-sensors/models/:modelKey` | `authenticateToken` | Detail: portfolio, versions, metrics, events, drift, card |
| `GET /api/virtual-sensors/models/:modelKey/versions` | `authenticateToken` | Immutable version list |
| `POST /api/virtual-sensors/models/:modelKey/rollback` | `requireRole('supervisor','admin')` | Roll back champion to a prior version (§5) |
| `GET /api/virtual-sensors/models/:modelKey/predictions` | `authenticateToken` | Recent logged predictions/actuals (detail drawer) |

These are deliberately under `/api/virtual-sensors`, **not**
`/api/v3/virtual-sensors` (the existing pin/coverage/schedule CRUD over the
`virtual_sensors` location table). API-client base is `/api`
(`api-client.ts:9`), so frontend calls use `/virtual-sensors/...`.

pern-ai (additive routes in `app/main.py`):

| Method & path | Purpose |
|---|---|
| `GET /v1/virtual-sensors/models` | Introspect locally available verified bundles (filesystem truth; no DB) |
| `POST /v1/virtual-sensors/estimate` | Bundle load + feature assembly + predict + uncertainty; returns an EstimateResult-shaped dict |
| `POST /v1/virtual-sensors/drift/evaluate` | Stateless PSI/CUSUM evaluation over supplied reference/current windows (backend persists snapshots) |

### 4.2 Request contract

`POST /api/virtual-sensors/estimate`

```json
{
  "model_id": "vs-pm25-spatial",
  "version": 3,
  "mode": "nowcast",
  "location": { "latitude": 30.0415, "longitude": 31.2329, "field_id": null },
  "observed_at": "2026-12-30T10:00:00Z",
  "inputs": {
    "temperature": 21.4,
    "humidity": 58,
    "wind_speed": 3.1,
    "neighbors": [
      { "station_id": "openaq:1621200", "latitude": 30.04147, "longitude": 31.23289,
        "pm25": 42.1, "observed_at": "2026-12-30T09:00:00Z", "quality_class": "A" }
    ]
  },
  "horizon": null,
  "target_date": null,
  "options": { "include_uncertainty": true, "allow_experimental": false, "explain": false }
}
```

Rules (enforced by a future request validator, mirroring
`predictNow`/`predictForecast`):

- `model_id` required non-empty string. `version` optional — omitted means the
  champion `deployed` version; an explicit version may target `canary` or
  (with `options.allow_experimental` + researcher role) `experimental`.
- `mode` ∈ `nowcast|forecast`, default `nowcast`.
  - `nowcast`: `horizon` and `target_date` MUST be absent/null (the JS builder
    already throws otherwise; the route converts that to a 422 contract error
    rather than a 500).
  - `forecast`: `horizon` (integer steps in the model's declared frequency)
    and/or `target_date` required according to the model schema.
- `location.latitude/longitude` finite and in range unless the model schema
  declares a device-bound model that resolves location server-side; `field_id`
  is accepted for field-scoped models.
- `inputs` is an object keyed by feature source keys. Server-resolvable
  features (`station_neighbors`, `external_grid`, `calendar`,
  `device_history`) may be omitted by the client and assembled by the backend
  or pern-ai using the schema; caller-supplied values never override
  server-resolved canonical observations silently (they are recorded as
  overrides in provenance).
- Unknown input keys are ignored-with-warning (recorded), not fatal; missing
  **required** features produce `insufficient_inputs` naming every missing
  key.

### 4.3 Response contract — always `EstimateResult`

The response body is exactly the object built by
`estimate-result.js` (`estimateResult/predictNow/predictForecast`), so the
frontend has one parser and the honesty rules are enforced server-side:

- non-ok ⇒ `value = null`, `uncertainty = null`, reason + limitations;
- ok ⇒ finite value, unit, and a valid interval or an explicit "no calibrated
  interval" limitation;
- `model_id/model_version/target/mode/deployment_status` always populated when
  a model row resolved; `provenance` carries bundle hash, schema/preprocess
  versions, dataset version, calibration n, request id, and serving hop.

**HTTP status mapping** (extends the existing forecast route convention
`forecast.js:98-99`):

| Situation | HTTP | EstimateResult `status` |
|---|---|---|
| Successful estimate (deployed or experimental-with-opt-in) | 200 | `ok` (or `experimental` status when served from an experimental version — see note) |
| Missing/invalid inputs, bad coordinates, nowcast carrying horizon | 422 | `insufficient_inputs` / `ineligible_location` / `unsupported_target` |
| Unknown `model_id` | 404 | (standard error envelope; no model exists) |
| Model exists but no servable version (blocked/rejected/retired/status gate) | 409 | `model_unavailable` |
| pern-ai unreachable / artifact hash mismatch / contract validation failure / inference exception | 503 | `model_unavailable` or `inference_failed` |
| Auth failure / insufficient role | 401/403 | standard auth envelope |

Note on `status: 'experimental'`: the contract enum includes it. The
recommended mapping is to keep the estimate `status: 'ok'` when the computation
succeeds and carry the lifecycle in `deployment_status: 'experimental'`
(plus a prominent limitation), because `status` describes the *estimate
validity* while `deployment_status` describes the *model lifecycle*. The
`experimental` estimate status remains available for cases where the model
itself declares the output experimental. The frontend badge reads
`deployment_status` first.

### 4.4 `predictNow` vs `predictForecast` — no merged shape

The two modes stay separate exactly as `estimate-result.js:144-172` already
encodes:

- **Nowcast** (`mode:'nowcast'`): estimates a value at/near `observed_at`
  from same-reading or trailing-window inputs. No horizon. Spatial
  interpolation, grid bias correction at the current hour, and MQ-proxy
  estimation are nowcast models. The feature schema's `mode_rules.nowcast`
  forbids future/forecast-origin features — this is the serving-time
  counterpart of the lab's anti-leakage rule (same-day reanalysis proxies are
  excluded from candidate training in `model_lab.py:8-13`).
- **Forecast** (`mode:'forecast'`): horizon/target-date output. Time-series
  virtual sensors and formula composition over forecast inputs use this
  shape; formula composition continues to reuse
  `generateDerivedForecastFromPern` and `wrapDerivedForecast` (which adapts an
  existing `ForecastResult` and never recomputes a formula). A learned
  forecast model is just a bundle whose manifest declares
  `modes:["forecast"]` and whose schema declares horizon features.
- A model may declare both modes, but one request is one mode; the route
  dispatches to `predictNow` or `predictForecast` accordingly and the builder
  rejects cross-mode fields.

### 4.5 Runtime dispatch

The registry row's `serving_runtime` selects the adapter; the route itself has
no per-model branches:

1. `pern_ai_bundle` — call the new AI client
   (`services/virtual-sensor-estimate-client.js`, modeled on
   `ai-forecast-client.js`: fetch + timeout + `AbortSignal`, never throws,
   maps transport failures to `model_unavailable` with reason codes
   `engine_unreachable | no_artifact | checksum_mismatch | invalid_payload`,
   re-validates through `validateEstimateResult`).
2. `backend_formula` — future adapter wrapping the existing derived-formula
   registry and the Stage-1 parity formulas; builds the result with
   `predictNow` (same-record inputs) and `kind:'formula_derived'`,
   `uncertainty.method:'none'` unless the existing corner envelope is
   propagated (then explicitly `calibrated:false`, as
   `wrapDerivedForecast` already does).
3. `backend_compose` — the existing forecast-composition path
   (`generateDerivedForecastFromPern` + `predictForecast`), for horizon
   outputs of the five formulas.

The legacy `POST /api/forecast/virtual-sensor` remains untouched in the target
state; the generic route is an additional entry point that can internally
reuse the same service functions. Deprecating the legacy route is a later,
separate decision after parity tests (Track D Phase 0).

### 4.6 Contract examples

**Example A — successful deployed nowcast (spatial PM2.5).**

Request:

```http
POST /api/virtual-sensors/estimate
Authorization: Bearer <token>
Content-Type: application/json
```

```json
{
  "model_id": "vs-pm25-spatial",
  "mode": "nowcast",
  "location": { "latitude": 30.0415, "longitude": 31.2329 },
  "observed_at": "2026-12-30T10:00:00Z",
  "inputs": {
    "temperature": 21.4,
    "humidity": 58,
    "wind_speed": 3.1,
    "neighbors": [
      { "station_id": "openaq:1621200", "latitude": 30.04147, "longitude": 31.23289,
        "pm25": 42.1, "observed_at": "2026-12-30T09:00:00Z", "quality_class": "A" },
      { "station_id": "sc:92531", "latitude": 30.06, "longitude": 31.25,
        "pm25": 35.4, "observed_at": "2026-12-30T09:30:00Z", "quality_class": "C" }
    ]
  }
}
```

Response `200` (numbers here are **contract illustration only** — no such
deployed model exists today; the real route would return Example D):

```json
{
  "mode": "nowcast",
  "status": "ok",
  "kind": "ml_spatial_estimate",
  "model_id": "vs-pm25-spatial",
  "model_version": 3,
  "target": "pm25",
  "value": 38.6,
  "unit": "ug/m3",
  "estimate_time": "2026-12-30T10:00:02.412Z",
  "horizon": null,
  "target_date": null,
  "input_coverage": {
    "required_present": 8,
    "required_total": 8,
    "optional_present": 1,
    "optional_total": 1,
    "missing": [],
    "neighbors_used": 2,
    "neighbors_required_min": 2,
    "neighbor_quality_classes": ["A", "C"]
  },
  "sources": ["openaq:1621200", "sc:92531", "cams_via_openmeteo"],
  "provenance": {
    "request_id": "req_01J...",
    "served_by": "pern-ai:/v1/virtual-sensors/estimate",
    "bundle_uri": "virtual_sensors/vs-pm25-spatial/3",
    "artifact_sha256": "9f2c1a7e4b6d8f0a2c5e9b1d3f7a0c4e6b8d2f5a9c1e3b7d0f2a4c6e8b1d3f5",
    "feature_schema_version": "fs-pm25-spatial-v2",
    "preprocess_version": "pp-v1",
    "dataset_version": "pm25-aligned-v3@e3b0c44298fc",
    "training_run_id": "run_545ddbc0fb01e625",
    "calibration_n": 412,
    "neighbor_max_age_minutes": 180
  },
  "uncertainty": {
    "lower": 31.2,
    "upper": 46.0,
    "method": "split_conformal",
    "calibrated": true,
    "coverage": 0.9,
    "evaluated_coverage": 0.887,
    "note": "Split-conformal interval from held-out calibration residuals; marginal coverage at 0.90 under exchangeability. Not a per-reading probability."
  },
  "eligibility": { "eligible": true, "reason": null },
  "limitations": [
    "Background-class spatial estimate; kerbside representativeness error is irreducible from regional stations.",
    "One neighbor is quality class C (community sensor); A/B-only policy would reduce coverage."
  ],
  "deployment_status": "deployed",
  "site": { "latitude": 30.0415, "longitude": 31.2329, "field_id": null }
}
```

**Example B — missing required inputs (non-ok, no number).**

Request: same model, `inputs: { "temperature": 21.4 }` and no neighbors.

Response `422`:

```json
{
  "mode": "nowcast",
  "status": "insufficient_inputs",
  "kind": "ml_spatial_estimate",
  "model_id": "vs-pm25-spatial",
  "model_version": 3,
  "target": "pm25",
  "value": null,
  "unit": "ug/m3",
  "estimate_time": "2026-12-30T10:05:00.000Z",
  "horizon": null,
  "target_date": null,
  "input_coverage": {
    "required_present": 2,
    "required_total": 8,
    "missing": ["neighbors[>=2 within 50 km]", "humidity", "wind_speed"]
  },
  "sources": [],
  "provenance": {
    "bundle_uri": "virtual_sensors/vs-pm25-spatial/3",
    "preprocess_version": "pp-v1",
    "feature_schema_version": "fs-pm25-spatial-v2"
  },
  "uncertainty": null,
  "eligibility": {
    "eligible": false,
    "reason": "missing required inputs: neighbors (need >=2 within 50 km), humidity, wind_speed"
  },
  "limitations": [
    "missing required inputs: neighbors (need >=2 within 50 km), humidity, wind_speed"
  ],
  "deployment_status": "deployed",
  "reason": "missing required inputs: neighbors (need >=2 within 50 km), humidity, wind_speed",
  "site": { "latitude": 30.0415, "longitude": 31.2329, "field_id": null }
}
```

**Example C — forecast mode (bias-correction / time-series shape).**

```json
{
  "model_id": "vs-no2-biascorr",
  "version": 1,
  "mode": "forecast",
  "location": { "latitude": 30.04, "longitude": 31.23 },
  "target_date": "2026-12-31",
  "horizon": 1,
  "inputs": { "cams_no2_forecast": 38.2, "temperature": 19.0, "humidity": 64, "wind_speed": 2.2 }
}
```

Response `200` (shape; again illustrative — this model is blocked today):

```json
{
  "mode": "forecast",
  "status": "ok",
  "kind": "ml_estimate",
  "model_id": "vs-no2-biascorr",
  "model_version": 1,
  "target": "no2",
  "value": 31.7,
  "unit": "ppb",
  "estimate_time": "2026-12-30T10:10:00Z",
  "horizon": 1,
  "target_date": "2026-12-31",
  "input_coverage": { "required_present": 4, "required_total": 4, "missing": [] },
  "sources": ["cams_via_openmeteo"],
  "provenance": {
    "artifact_sha256": "<hash>",
    "preprocess_version": "pp-v1",
    "feature_schema_version": "fs-no2-biascorr-v1",
    "source_forecast_status": "ok"
  },
  "uncertainty": {
    "lower": 24.9, "upper": 38.5, "method": "split_conformal",
    "calibrated": true, "coverage": 0.9, "evaluated_coverage": null,
    "note": "Marginal conformal interval; evaluated coverage pending independent eval window."
  },
  "eligibility": { "eligible": true, "reason": null },
  "limitations": ["Bias correction learned on station-truth pairs; no NO2 aligned pairs exist in PERN yet."],
  "deployment_status": "experimental",
  "site": { "latitude": 30.04, "longitude": 31.23, "field_id": null }
}
```

**Example D — the real response today for any `vs-*` track (blocked).**

`POST /api/virtual-sensors/estimate` with `model_id:"vs-no2-biascorr"` →
`409`:

```json
{
  "mode": "nowcast",
  "status": "model_unavailable",
  "kind": "ml_estimate",
  "model_id": "vs-no2-biascorr",
  "model_version": null,
  "target": "no2",
  "value": null,
  "unit": "ppb",
  "estimate_time": "2026-12-30T10:15:00Z",
  "horizon": null,
  "target_date": null,
  "input_coverage": null,
  "sources": [],
  "provenance": {
    "registry_versions": 0,
    "portfolio_status": "blocked_data",
    "blocker_code": "DATA_INSUFFICIENT",
    "gate": { "eligible_pairs": 0, "required_pairs": 500, "stations": 0, "required_stations": 20 },
    "evidence_doc": "docs/phase11/data/acquisition/NO2_DATA_READINESS.md"
  },
  "uncertainty": null,
  "eligibility": { "eligible": false, "reason": "model has no servable version: 0 eligible aligned pairs (gate 500/20)" },
  "limitations": [
    "model has no servable version: 0 eligible aligned pairs (gate 500/20)",
    "no artifact, metrics, or calibration exist for this track; this is a planning row, not a model"
  ],
  "deployment_status": "research",
  "reason": "model has no servable version: 0 eligible aligned pairs (gate 500/20)",
  "site": { "latitude": 30.04, "longitude": 31.23, "field_id": null }
}
```

**Example E — formula model through the same route (future adapter).**

`model_id:"virtual:vwbgt"`, `mode:"nowcast"`,
`inputs:{tmp:28, hum:55, solar:600}` returns
`kind:"formula_derived"`, `deployment_status:"deployed"`,
`uncertainty.method:"none"` (or the explicitly uncalibrated corner envelope),
with the existing WBGT formula and its parity-tested result. The route is
identical; only `serving_runtime` differs.

---

## 5. Independent versioning and rollback

### 5.1 Version model

- Each `model_key` has an independent integer sequence starting at 1.
- A registry version row is immutable after promotion: metrics, hashes,
  schema, and status history are append-only; a status change updates the
  row's status columns AND appends an event.
- The artifact directory `<model_id>/<version>/` is write-once and
  checksummed. Deleting old versions is a storage-retention decision, never a
  rollback prerequisite; keep at least the last known-good and the prior
  champion per model.
- The champion pointer is `model_registry.champion` (one true per
  `model_key` via the partial unique index in §2.4). The estimate route
  resolves an omitted `version` to that row.

### 5.2 Rollback procedure (future endpoint + UI)

`POST /api/virtual-sensors/models/:modelKey/rollback`
`{ "version": 2, "reason": "drift alert / regression" }` (supervisor/admin):

1. Load current champion (e.g. v3, `deployed`) and target version v2
   (must be `retired` or previously `deployed`, with verified bundle
   hashes).
2. Re-verify v2 bundle `SHA256SUMS` + DB hash before pointing traffic at it.
3. In one transaction: set v3 `champion=false, status='retired'` (reason
   recorded), set v2 `champion=true, status='deployed', deployed_at=now()`,
   insert two `model_registry_events` rows (v3 `deployed→retired`, v2
   `retired→deployed` with the same rollback `request_id`).
4. No artifact move, no model reload of v2 if cached; next request resolves
   champion v2 and loads/caches its bundle. In-flight v3 requests finish
   against the immutable v3 directory.
5. The drift/incident record links the rollback; `record_retrain`
   (`model_lab.py:1144`) remains the research-side decision log and can
   reference the same incident.

Rollback is per model: rolling back `vs-pm25-spatial` never touches
`vs-no2-biascorr` or any formula. There is no global "model version".

### 5.3 Shadow and canary

- **Shadow:** a challenger version is registered `experimental`/`canary`,
  invoked asynchronously alongside the champion for sampled requests, and
  its output logged (`model_prediction_log` with the challenger version and
  `result_status='shadow'`) but never returned. This reuses the prediction
  log as the comparison substrate (Track D Phase 5).
- **Canary:** when a serving slice is implemented, the route selects the
  canary version for a deterministic hash of `request_id`/org/location at the
  configured percentage; responses carry `deployment_status:'canary'` and
  provenance version. Until traffic splitting exists, `canary` means
  "explicit-version/internal callers only" — do not imply a percentage that
  the router does not implement.
- Promotion to `deployed` requires the W4 criteria plus: verified checksums,
  feature/preprocess schema present, calibration status known, and (for
  challengers of an incumbent formula or grid product) locked-test
  improvement over that baseline under identical splits (PM2.5 brief
  acceptance condition 3).

---

## 6. Uncertainty and drift — per model

### 6.1 Uncertainty

- Each bundle's `manifest.uncertainty_spec` declares the method:
  `split_conformal | conditional_conformal | cqr | quantile |
  formula_envelope | none`.
- For learned nowcast models, packaging fits
  `app/virtual_sensors/uncertainty.py::SplitConformalUncertainty` on the
  **calibration slice only** (the lab already computes split-conformal qhat,
  `model_lab.py:92-102, 390-427`), and writes `calibration.json`:

```json
{
  "method": "split_conformal",
  "coverage_target": 0.9,
  "alpha": 0.1,
  "calibration_n": 412,
  "qhat": 6.38,
  "calibrated": true,
  "eval_coverage": null,
  "note": "Marginal coverage under exchangeability; not a per-reading probability."
}
```

- At serve time the inference module attaches
  `uncertainty.uncertainty_dict()` output mapped into the JS contract:
  `lower/upper = center ± qhat`, `method`, `calibrated`,
  `coverage = coverage_target`, `evaluated_coverage` from the latest
  independent eval, and the honesty `note`. If `calibration_n < 30` or the
  file is absent, the result carries **no interval** and the limitation
  "no calibrated interval is attached" — never a zero-width or heuristic
  interval. The frontend `conf()` percentages remain explicitly ungraded
  formula scores and must not be rendered as calibrated coverage.
- Formula models keep `method:'none'`; the deterministic corner envelope
  stays labelled uncalibrated exactly as `wrapDerivedForecast` does today.
- Coverage is reported in two distinct fields, never merged: calibration
  coverage (optimistic by construction) vs evaluated/holdout coverage
  (`uncertainty.py:217-247` `evaluate_coverage`; the forecast stack's
  cycle-8 lesson about 0.52–0.68 evaluated vs 0.90 nominal applies verbatim).

### 6.2 Prediction logging and actuals

Every estimate request (all statuses) writes one `model_prediction_log` row
(§2.4c) after the response is built; logging failure is isolated and never
fails the request (same principle as ingestion `_persist` isolation in W6).
The log stores the ordered `feature_vector`, result, uncertainty, latency,
and request hash — not raw auth material. When a later ground-truth reading
arrives for the same target/location/time window (canonical station
observations, or a real sensor key for device models), a future matcher
fills `actual_value/actual_at/residual`; matching rules reuse the station
alignment time/space tolerances and never use seeded/simulated rows as truth.

### 6.3 Drift

- Packaging writes `reference_profile.json`: per-feature reference
  quantiles/histogram edges (training or calibration window), prediction
  distribution, and residual scale — the inputs
  `check_feature_drift`/`check_prediction_drift` need without shipping raw
  training data.
- A scheduled job (future; backend scheduler calling
  `POST /v1/virtual-sensors/drift/evaluate`, or a Python job using the
  existing psycopg pattern from `model_lab.audit_db`) compares the trailing
  window of `model_prediction_log` against the profile:
  - per feature PSI via `check_feature_drift`;
  - prediction PSI and residual CUSUM via `check_prediction_drift`;
  - fewer than 30 finite points on either side ⇒
    `insufficient_data` (no verdict, no alert — the W6 guard).
- Results persist to `model_drift_snapshots`; the model detail shows the
  latest status, PSI/CUSUM values, n windows, and reasons.
- **State regression is deliberate:** an `alert` snapshot raises a UI/ops
  warning and opens a retrain decision; automatic transition
  `deployed→degraded` occurs only under a configured persistence policy
  (e.g. alert in k consecutive windows) and is recorded as an event. The
  system never auto-rejects or auto-retrains; `record_retrain` stays a
  human decision. Recovery is `degraded→deployed` after review or rollback.
- Drift is per model: each version carries its own reference profile; a new
  champion resets the comparison baseline.

---

## 7. Frontend — one unified Virtual Sensor Intelligence area

### 7.1 Information architecture: one page, not 17 dashboards

Extend the existing `/virtual-sensors` route and `VirtualSensors.tsx` rather
than adding 17 pages/routes/nav entries. The page keeps its current
**Overview** (formula cards, live scenario tester) and **Compare** tabs and
adds one tab:

```
Virtual Sensor Estimation
[ Overview ] [ Compare ] [ Model Intelligence ]      ← NEW third tab
```

(If the team later prefers a dedicated route, it should still be one
`/virtual-sensors/models` page with the same table+detail components; the
component design below is route-agnostic. Do not add per-model routes in
`App.tsx`.)

The Model Intelligence tab is a **master–detail workspace**: a single table
of the whole portfolio and one drawer/detail panel for the selected row.
There is no per-model dashboard and no hardcoded model list in components —
rows come from `GET /api/virtual-sensors/models` (portfolio LEFT JOIN latest
registry version + drift).

### 7.2 Effective status grouping

The table computes one UI state per track from portfolio + registry + drift:

| UI group | Derivation | Badge tone |
|---|---|---|
| **Deployed** | champion version `deployed` and latest drift ≠ alert | emerald |
| **Experimental** | latest version in `experimental`/`validated_pending_deployment`/`canary` | amber/cyan |
| **Degraded** | champion `deployed` but drift `alert` or recent inference failures | rose |
| **Blocked** | portfolio `blocked_data`/`planned` with **0 servable versions** | slate |
| **Rejected / Retired** | latest terminal governance state (no champion) | rose/slate |

Counts in the summary strip are computed from the same payload (e.g.
"17 tracks · 0 deployed · 0 experimental · 17 blocked · 0 degraded"). With
the current database this honestly renders **0 deployed / 0 experimental /
all blocked** — the empty ML state the Stage-2 W8 panel was supposed to
preserve.

### 7.3 Table columns and detail sections

Table columns (density-aware, horizontal scroll on small screens):

- Model (`display_name` + `model_key`), domain, target/unit, class
- Mode(s) (nowcast/forecast icons)
- Status badge (group + raw state)
- Champion version (`v3` or `—`)
- Key metrics (`MAE`, `RMSE`, `n_test`) — **only real values**; `—` otherwise
- Baseline delta (e.g. vs CAMS / incumbent formula), shown only when present
- Uncertainty (`conformal 90%` / `none` / `—`)
- Drift (`ok/warn/alert/insufficient_data/—` with PSI on hover)
- Data readiness (`0/500 pairs · 0/20 stations` mini-progress with honest
  zero state)
- Updated time; row click opens detail

Detail drawer sections (all data-driven):

1. **Identity & status:** model key, target, domain, class, modes,
   incumbent formula, portfolio blocker + evidence-doc links, status history
   timeline (`model_registry_events`).
2. **Versions & rollback:** version table (version, status, metrics,
   checksum short-hash, created/approved by, deployed time); "Roll back to
   this version" button only for supervisor/admin and only on prior
   deployed/retired versions, with reason prompt and confirmation.
3. **Performance:** metrics + baseline comparison + per-group/per-station
   metrics when available; locked split description; never show the
   frontend's illustrative `rSquared` anchors as model validation (the
   inventory already labels them illustrative).
4. **Uncertainty:** method, coverage target, calibration n, evaluated
   coverage, mean width, the honesty note.
5. **Drift:** latest snapshot status, PSI/CUSUM, n windows, trend sparkline
   from snapshot history; `insufficient_data` shown as "not enough logged
   points (≥30 required)" — not as "no drift".
6. **Feature schema & preprocessing:** read-only table from
   `feature_schema.json` (name, source, unit, required, window/derivation)
   and `preprocess_version` + steps; artifact hash and bundle URI.
7. **Model card & limitations:** rendered markdown card; limitations listed
   verbatim (including data-coverage caveats).
8. **Estimate tester** (§7.4).
9. **Recent predictions:** small table from the predictions endpoint with
   status, value, latency, and actual/residual when joined.

### 7.4 One schema-driven estimate tester

Instead of 17 hand-built forms, the tester renders inputs from the selected
model's `feature_schema`:

- one field per `request` feature (number input with unit, required marker,
  range from schema);
- structured editors for `station_neighbors` (add/remove station rows) and
  optional JSON mode for advanced callers;
- mode toggle (Nowcast/Forecast) that shows/hides horizon/target-date;
- location fields prefilled from the page's current location when available;
- submit → `POST /virtual-sensors/estimate`; render the returned
  `EstimateResult` with the same result card used elsewhere (value + unit,
  interval with explicit calibrated/uncalibrated label, eligibility,
  limitations, provenance, model/version).
- For **blocked** tracks the tester is replaced by the blocker panel and
  gate/evidence links (no request is sent; the route would 409 anyway).
- For **experimental** versions the tester shows an "Experimental — not for
  operational decisions" gate and sends `allow_experimental` only for
  authorized roles.
- Formula rows can use the same tester with their simpler schema (or the
  existing scenario controls), proving the generic UX before any ML bundle
  exists.

### 7.5 No-fake-numbers and resilience rules

- `null`/missing metrics render as `—` / "not evaluated", never `0`.
- A blocked portfolio row must not carry metric, artifact, or confidence
  values; the UI types should make those optional and the empty state
  explicit.
- If the new endpoints do not exist (older backend / 404), the tab renders
  the existing honest unavailable panel ("Model registry API is not available
  in this build") and leaves the formula tabs fully functional — no invented
  registry, no fallback to hardcoded model status. This is the Stage-2 W8
  rule carried forward.
- The ungraded formula `conf()` percentage stays visually distinct from
  calibrated conformal coverage (different label and component); do not merge
  them into one "AI confidence" number.
- All new strings follow the `useI18n()` + English-fallback pattern already
  used in `VirtualSensors.tsx`.

### 7.6 Wireframe

```
┌ PageBar: Virtual Sensor Estimation   [Overview][Compare][Model Intelligence] ┐
├ Summary strip: 17 tracks │ 0 deployed │ 0 experimental │ 17 blocked │ 0 drift ┤
├ Filters: [domain ▾][status ▾][search model…]              [Refresh]           ┤
├ Model table ────────────────────────────────────────────────────────────────┤
│ Model                 Target  Status     Ver  MAE/RMSE  Uncert  Drift  Data  │
│ vs-pm25-spatial       pm25    BLOCKED    —    —         —       —      0/500 │
│ vs-no2-biascorr       no2     BLOCKED    —    —         —       —      0/500 │
│ vs-do                 dO      BLOCKED    —    —         —       —      0 pairs│
│ virtual:vwbgt (formula) temp  DEPLOYED    1.0  n/a       none    —      formula│
│ ...                                                                            │
└──────────────────────────────────────────────────────────────────────────────┘
        │ row click
        ▼
┌ Detail drawer: vs-pm25-spatial ──────────────────────────────────────────────┐
│ [Blocked: DATA_INSUFFICIENT] 0 eligible pairs / 0 stations (gate 500 / 20)  │
│ Evidence: PM25_DATA_READINESS.md · STATION_ALIGNMENT_SPEC.md                 │
│ Tabs: Overview │ Versions(0) │ Performance │ Uncertainty │ Drift │ Schema   │
│       │ Card │ Test estimate │ Predictions                                  │
│ Test estimate (disabled while blocked; enabled for deployed/experimental):   │
│   schema-generated form → EstimateResult card (value/interval/limitations)  │
└──────────────────────────────────────────────────────────────────────────────┘
```

### 7.7 API-client methods to add in the future stage

Documented here for the orchestrator/frontend worker (not edited now),
following the existing `api-client.ts` class style:

```ts
getVirtualSensorModels(params?: { domain?: string; status?: string }):
  Promise<ModelPortfolioRow[]>;
getVirtualSensorModel(modelKey: string): Promise<ModelDetail>;
getVirtualSensorModelVersions(modelKey: string): Promise<ModelVersionRow[]>;
estimateVirtualSensor(body: EstimateRequest): Promise<EstimateResult>;
rollbackVirtualSensorModel(modelKey: string, body: { version: number; reason: string }):
  Promise<ModelVersionRow>;
getVirtualSensorPredictions(modelKey: string, params?: { limit?: number }):
  Promise<ModelPredictionRow[]>;
getVirtualSensorDrift(modelKey: string): Promise<ModelDriftSnapshot[]>;
```

Types should mirror `estimate-result.js` output exactly (a shared
`EstimateResult` TS type is the successor to the three incompatible shapes
noted in Track D gap #10).

---

## 8. The ≤17-track roster (capacity plan, not a claim of models)

The Stage 3 ledger lists 18 candidate track names across W5/W6/W7; W7 scopes
water to "only defensible ones" and W1 owns the authoritative
`model_portfolio/model_portfolio.json`. The admitted portfolio is **≤17**.
The architecture imposes no limit in code — the number is a planning cap.
Every row below is **blocked by data today** (Stage 2 evidence); none has an
artifact, registry row, or metrics. IDs are proposed canonical `vs-*` keys
consistent with the existing `vs-pm25-spatial` / `vs-no2-biascorr` /
`vs-o3-biascorr` names in `docs/phase11/models/` and `arena/`.

| # | Proposed `model_key` | Target / unit | Domain | Class / mode | Incumbent baseline/formula | Current blocker (evidence) |
|---:|---|---|---|---|---|---|
| 1 | `vs-pm25-spatial` | pm25 µg/m³ | atmospheric | spatial estimation / nowcast | CAMS direct, nearest station, IDW; formula proxy `vpm25` | 0 eligible pairs, 0 A/B stations; label/grid time-window mismatch; gate 500/20 |
| 2 | `vs-pm10-spatial` | pm10 µg/m³ | atmospheric | spatial / nowcast | CAMS, IDW, `pm10_ratio_climatology` (exists in `baselines.py`) | Same alignment gate; PM10 station truth absent |
| 3 | `vs-no2-biascorr` | no2 ppb | atmospheric | grid bias correction / nowcast+forecast | raw CAMS; proxy `vno2` | 0 aligned NO2 pairs |
| 4 | `vs-o3-biascorr` | o3 ppb | atmospheric | grid bias correction / nowcast+forecast | raw CAMS | 0 aligned O3 pairs |
| 5 | `vs-co-est` | co ppb | atmospheric | point/spatial estimate / nowcast | MQ proxy `vco2`/CO formulas; CAMS CO | No station CO truth; MQ-135 cross-sensitivity |
| 6 | `vs-so2-est` | so2 ppb | atmospheric | point/spatial estimate / nowcast | CAMS SO2 | No aligned pairs/reference stations |
| 7 | `vs-soil-moisture` | soil moisture (vol frac) | land/radiation | spatial/product fusion / nowcast | WaPOR/SMAP product direct | 12 WaPOR obs; no in-situ probe labels |
| 8 | `vs-soil-temp` | soil temperature °C | land | spatial / nowcast | ERA5-Land soil temp | No probe reference series |
| 9 | `vs-et` | ET mm/day | land/radiation | estimate / nowcast+forecast | FAO-56 formula `vet`; weather-path ET | No flux-tower/lysimeter labels; formula path already exists |
| 10 | `vs-irradiance` | solar W/m² | radiation | estimate / forecast | CAMS radiation product; lux proxy `vsolar` | No ground pyranometer labels; `light` key absent |
| 11 | `vs-uv` | UV index | radiation | estimate / nowcast | CAMS UV; lux proxy `vuv` | No UV reference; no light input |
| 12 | `vs-ppfd` | PPFD µmol/m²/s | radiation | estimate / nowcast | lux proxy `vppfd` | No PAR sensor labels; `light` key absent |
| 13 | `vs-do` | dissolved O₂ mg/L | water | nowcast estimator | formula `vdo` (Tier-4) | 0 co-occurring wT/ph/tds/dO rows; no sonde truth |
| 14 | `vs-turbidity` | turbidity NTU | water | nowcast estimator | formula `vtb` (disabled in lab audit) | 0 water reference pairs |
| 15 | `vs-water-temp` | water temp °C | water | nowcast/forecast | formula `wT` inputs | 0 water sensor rows |
| 16 | `vs-ph` | pH | water | nowcast (only if identifiable) | `vph` **disabled by design** | pH not identifiable from cheap set; needs calibrated sonde |
| 17 | `vs-ec` | EC µS/cm | water | nowcast | — | No EC reference data |
| 18 | `vs-nitrate` | nitrate mg/L | water | nowcast | `vnh3` is an NH₃-fraction-of-TAN formula, **not** nitrate | No nitrate/TAN reference; different analyte |

Admission rule for each row (same as PM2.5 brief §10 and inventory §11):
real aligned/reference data at the track's gate, temporal + spatial
holdout where spatial claims are made, leakage audit, baseline-beating
locked test, model card, and human approval. Until then the row exists only
in `model_portfolio` with its blocker — never in `model_registry` and never
with a number in the UI.

The five deployed backend formulas (`virtual:vhi`, `virtual:vat`,
`virtual:vwbgt`, `virtual:vvpd`, `virtual:vah`) and the wider FE formula
estate are **not** rows 1–18; they are the formula runtime/baseline layer
(§4.5) and remain governed by the Stage-1 parity work (W1).

---

## 9. Phased implementation plan (for future stages — nothing implemented now)

Effort is sequenced so each phase is independently testable and shippable
without fake models. File paths are exact proposals against the current tree.

### Phase M0 — Contract freeze and roster (docs + decisions only)

- Finalize the W1 `model_portfolio/model_portfolio.json` roster (≤17) and
  reconcile the §8 ids with W5/W6/W7 docs.
- Resolve Track-D Phase-0 formula parity: authoritative formula per colliding
  id (`vwbgt` shade vs globe; `vhi` guards), real `formulaVersion` stamping.
- Freeze the `EstimateResult` JSON contract as the single inference response
  (this doc + `estimate-result.js`); decide the `calibration_n` passthrough
  (extend `normalizeUncertainty` whitelist or map into `provenance`).
- Exit: roster JSON + parity table + contract sign-off. No runtime change.

### Phase M1 — Serving registry and read-only model intelligence UI

**Database (new migration, orchestrator/migration owner):**

- ADD `database/migrations/0005_model_serving_registry.sql` — §2.4 tables,
  columns, indexes, and portfolio seed generated from the W1 JSON + Stage-2
  readiness counts. Additive only; verify with `scripts/migrate.js` on the dev
  DB; record ledger checksum.

**Backend:**

- CHANGE `pern-backend/services/model-registry-service.js` — reconciled
  status/transition tables (§2.3), `model_key` version allocation,
  `listPortfolio/getPortfolio`, `listVersions`, `getChampion`,
  `registerVersion` (hash + schema + preprocess gates), `recordEvent`,
  `rollbackChampion`, drift-state update. Keep all existing exported names
  working for the current test.
- ADD `pern-backend/services/model-portfolio-service.js` (if portfolio queries
  outgrow the registry service) — roster + readiness merge.
- ADD `pern-backend/routes/virtual-sensor-estimates.js` — **read endpoints
  only** in this phase: `GET /models`, `GET /models/:key`,
  `GET /models/:key/versions`, `GET /models/:key/predictions` (empty log
  table), `GET /models/:key/drift`.
- CHANGE `pern-backend/server.js` — one mount line near `:685-697`:
  `app.use('/api/virtual-sensors', require('./routes/virtual-sensor-estimates'));`
  (orchestrator-owned file; coordinate the edit).
- CHANGE `pern-backend/services/research-engine.js` — **later in this phase
  or M2**: delegate status writes to the reconciled service or map
  `candidate/champion/retired`; scope champion demotion to `model_key`
  (`:888-900`). Until changed, document that `/api/research/models` and the
  new read API share the table but not the state machine.
- ADD `pern-backend/__tests__/p11-s3-w8-registry-serving.test.js` — fake pool:
  key/version uniqueness, champion partial unique behavior, transition
  legality incl. rollback, portfolio-left-join summary, status grouping,
  checksum/schema promotion gates, legacy status mapping.

**Frontend:**

- ADD `pern-frontend/src/components/virtual-sensors/ModelIntelligenceTab.tsx`,
  `ModelRegistryTable.tsx`, `ModelDetailDrawer.tsx`,
  `VersionHistory.tsx`, `DriftPanel.tsx` (read-only in M1).
- CHANGE `pern-frontend/src/pages/VirtualSensors.tsx` — add the third tab
  (`activeTab` union at `:344`, `TabBar` items at `:386-389`).
- CHANGE `pern-frontend/src/lib/api-client.ts` — §7.7 read methods.
- ADD frontend test (e.g.
  `src/__tests__/p11-s3-w8-model-intelligence.test.tsx`) — renders 17 blocked
  rows from a fixture, zero deployed, detail blocker/evidence, and the
  endpoint-missing unavailable state; `tsc --noEmit` + build clean.
- Exit: the page shows the real roster and the real empty registry; no
  inference yet; backend full suite green.

### Phase M2 — Generic estimate route + formula runtime (contract end-to-end, zero ML)

**Backend:**

- ADD `pern-backend/services/virtual-sensor-estimate-client.js` — pern-ai
  client modeled on `ai-forecast-client.js` (timeout, reason codes, never
  throws, `validateEstimateResult` re-validation).
- ADD `pern-backend/services/model-serving-service.js` — request validation,
  model/version resolution, status gate, runtime dispatch, prediction-log
  write (failure-isolated), HTTP/status mapping (§4.3).
- CHANGE `routes/virtual-sensor-estimates.js` — add `POST /estimate` and
  `POST /models/:key/rollback` (rollback may land in M4; route can 501 until
  then).
- ADD formula adapter(s): wrap `services/derived-virtual-forecast.js`
  (`assessEligibilityFromReadings`, `generateDerivedForecast`,
  `generateDerivedForecastFromPern`) behind `model_id = virtual:<id>` using
  `predictNow`/`predictForecast`; reuse parity-tested formulas.
- ADD `pern-backend/__tests__/p11-s3-w8-estimate-route.test.js` — contract
  examples A–E with fake pool/client: ok interval containment, non-ok
  null-out, nowcast/horizon rejection, 404/409/422/503 mapping, hash mismatch
  → `model_unavailable`, dishonest AI payload refused, prediction log written
  on all statuses, formula adapter parity.
- Exit: one route serves the five formulas under the unified contract;
  legacy route still green; no ML bundle required.

**pern-ai (can be built in parallel; no bundle exists yet):**

- ADD `pern-ai/app/virtual_sensors/bundle_registry.py` — root resolution,
  manifest parse, `SHA256SUMS` verification, DB-expected-hash comparison
  input, safe loaders (ONNX/skops; gated joblib), `(key,version,hash)` cache,
  `list_bundles()`.
- ADD `pern-ai/app/virtual_sensors/feature_assembly.py` — schema-driven
  extraction (request/location/calendar), neighbor/grid resolver interfaces,
  ordered vector + `input_coverage` + missing-key reporting; preprocess
  application from `preprocess.json`.
- ADD `pern-ai/app/virtual_sensors/inference.py` — `predict_now` /
  `predict_forecast` dispatch, artifact predict, conformal attach, and the
  Python EstimateResult dict mirroring `estimate-result.js` field names and
  honesty rules (or a shared JSON-schema test with the JS validator).
- ADD `pern-ai/app/virtual_sensors/estimate_schemas.py` — pydantic request
  models (mode/horizon cross-field validation).
- CHANGE `pern-ai/app/main.py` — add `GET /v1/virtual-sensors/models` and
  `POST /v1/virtual-sensors/estimate` (additive; existing routes untouched).
- ADD `pern-ai/tests/test_p11_s3_w8_bundle_inference.py` — synthetic
  test-only bundle (clearly labelled, like the W5 fixtures): hash tamper
  refusal, schema ordering, missing-feature status, nowcast/forecast rules,
  conformal insufficient-calibration, contract parity with JS.
- Exit: AI service can serve a synthetic fixture bundle in tests; production
  model dir remains empty.

### Phase M3 — First real ML model (`vs-pm25-spatial`) only after the data gate

Precondition (unchanged from Stage 2/PM2.5 brief): v3 aligned manifest with
≥500 eligible A/B pairs across ≥20 stations (or documented scope expansion),
historical predictor coverage, station registry wired into ingestion.

- ADD `pern-ai/app/virtual_sensors/packaging.py` — convert a selected
  `model_lab` run into the §3 bundle: write manifest/feature schema/
  preprocess/calibration/reference profile/card, export ONNX or skops
  (CHANGE `pern-ai/requirements.txt` to add `onnxruntime`/`skops` + export
  tooling, with a locked environment), compute artifact + manifest +
  `SHA256SUMS` hashes, copy to `storage/models/virtual_sensors/...` and
  extend `storage/models/MANIFEST.sha256`. **No automatic promotion.**
- CHANGE `pern-ai/app/model_lab.py` — record artifact sha256 at dump time
  (`:959-970`) and link run→bundle; keep research role.
- Register the version through the M1 service as
  `experimental → validated_pending_deployment` with locked metrics,
  baseline delta vs CAMS/IDW/nearest, card, and approver; shadow via the
  prediction log; then canary/deploy.
- Frontend: wire `EstimateTester.tsx` + result card + uncertainty panel;
  enable the row only when a servable version exists.
- Exit: real `EstimateResult` for PM2.5 spatial with verified bundle,
  calibrated interval (or explicit uncalibrated), and logged predictions.

### Phase M4 — Drift, rollback UI, lifecycle automation

- ADD drift evaluation path: `pern-ai/app/virtual_sensors/drift_job.py` or
  stateless `/v1/virtual-sensors/drift/evaluate`; backend scheduled job
  reading `model_prediction_log`, writing `model_drift_snapshots`;
  persistence policy for `deployed→degraded`; alert surfacing.
- Frontend: `DriftPanel` history, rollback dialog + version actions,
  predictions/actuals table.
- Backend: rollback endpoint transaction (§5.2); retention policy extension
  for the new tables; k8s artifact volume + env
  (`PERN_AI_VIRTUAL_SENSOR_MODEL_ROOT`) in `k8s/ai-deployment.yaml` +
  `configmap.yaml` (future ops change; `PERN_AI_URL` already set there).
- Exit: kill-switch rollback demonstrated on a test bundle; drift alert
  demonstrated on synthetic windows only (test-labelled), never claimed on
  absent production data.

### Phase M5 — Scale to the remaining admitted tracks

- For each of the ≤17 tracks whose data gate passes: run the W5 harness,
  package, register, shadow, promote — **no new route, page, or loader
  code**. Track-specific work is limited to feature schema/preprocess
  documents, bundle, card, and portfolio readiness updates.
- Formula parity completion (W1) can be registered as `virtual:*` formula
  versions in parallel, giving the table deployed rows even while ML tracks
  remain blocked — clearly labelled as formulas, not ML.

### 9.1 Exact file change inventory (future stage)

| Action | File | Phase |
|---|---|---|
| ADD | `database/migrations/0005_model_serving_registry.sql` | M1 |
| CHANGE | `pern-backend/services/model-registry-service.js` | M1 |
| ADD | `pern-backend/services/model-portfolio-service.js` (optional) | M1 |
| ADD | `pern-backend/routes/virtual-sensor-estimates.js` | M1/M2 |
| CHANGE | `pern-backend/server.js` (one mount line) | M1 |
| CHANGE | `pern-backend/services/research-engine.js` (status reconciliation, champion scope) | M1+ |
| CHANGE | `pern-backend/services/estimate-result.js` (uncertainty passthrough, optional) | M2 |
| ADD | `pern-backend/services/virtual-sensor-estimate-client.js` | M2 |
| ADD | `pern-backend/services/model-serving-service.js` | M2 |
| ADD | `pern-backend/__tests__/p11-s3-w8-registry-serving.test.js` | M1 |
| ADD | `pern-backend/__tests__/p11-s3-w8-estimate-route.test.js` | M2 |
| ADD | `pern-ai/app/virtual_sensors/bundle_registry.py` | M2 |
| ADD | `pern-ai/app/virtual_sensors/feature_assembly.py` | M2 |
| ADD | `pern-ai/app/virtual_sensors/inference.py` | M2 |
| ADD | `pern-ai/app/virtual_sensors/estimate_schemas.py` | M2 |
| ADD | `pern-ai/app/virtual_sensors/packaging.py` | M3 |
| ADD | `pern-ai/app/virtual_sensors/drift_job.py` | M4 |
| CHANGE | `pern-ai/app/main.py` (2–3 additive routes) | M2/M4 |
| CHANGE | `pern-ai/app/model_lab.py` (artifact hash + bundle hook) | M3 |
| CHANGE | `pern-ai/requirements.txt` (skops/onnxruntime) | M3 |
| ADD | `pern-ai/tests/test_p11_s3_w8_bundle_inference.py` | M2 |
| ADD | `pern-frontend/src/components/virtual-sensors/ModelIntelligenceTab.tsx` | M1 |
| ADD | `pern-frontend/src/components/virtual-sensors/ModelRegistryTable.tsx` | M1 |
| ADD | `pern-frontend/src/components/virtual-sensors/ModelDetailDrawer.tsx` | M1 |
| ADD | `pern-frontend/src/components/virtual-sensors/EstimateTester.tsx` | M2/M3 |
| ADD | `pern-frontend/src/components/virtual-sensors/DriftPanel.tsx` | M1/M4 |
| CHANGE | `pern-frontend/src/pages/VirtualSensors.tsx` (third tab) | M1 |
| CHANGE | `pern-frontend/src/lib/api-client.ts` (§7.7 methods + types) | M1/M2 |
| ADD | frontend `p11-s3-w8-*` test(s) | M1+ |
| CHANGE (ops) | `k8s/ai-deployment.yaml`, `k8s/configmap.yaml`, artifact PVC | M4 |
| DATA | `storage/models/virtual_sensors/...` + `MANIFEST.sha256` extension | M3+ |

No file in this table was modified for the present document.

### 9.2 Test strategy summary

- **Contract parity:** one shared set of EstimateResult examples (§4.6)
  validated by both the JS validator and a Python mirror test; dishonest
  payloads (half interval, non-ok number, nowcast horizon, variable/target
  mismatch) refused on both sides.
- **Registry:** fake-pool unit tests for state transitions, champion
  uniqueness, version allocation, rollback transaction, and legacy status
  mapping (the existing `p11-w4` suite stays green).
- **Bundle safety:** tampered hash, missing file, wrong model id, unsupported
  format, and joblib-disabled refusal tests with synthetic fixtures only.
- **Route:** supertest-style tests following `__tests__/int-3-forecast.test.js`
  mounting pattern; never require a live DB or pern-ai (inject fakes).
- **Frontend:** table grouping from fixtures, blocked detail, schema form
  rendering, result card honesty, endpoint-missing state; `tsc --noEmit`,
  vitest, and production build.
- **Regression gates from the ledger:** backend 1576 tests, frontend 300,
  pern-ai 331 at Stage-2 baseline — future stages must not regress these.

---

## 10. Risks and open questions

1. **Data gate remains the critical path.** Architecture cannot create
   labels; M3 is blocked until station alignment/historical predictors land.
   The UI must keep saying so.
2. **Status-machine reconciliation ownership.** `research-engine.js` is
   existing, tested code with its own promotion gates; merging it with the W4
   service must be a careful future change (or an explicit anti-corruption
   mapping layer) to avoid breaking `/api/research/models`.
3. **Artifact format choice per model.** ONNX export of custom LightGBM
   quantile/multi-output pipelines may be lossy; skops trusted-type lists need
   maintenance; joblib isolation may be required for the first PM2.5 model.
   Decide per bundle at M3, never silently pickle.
4. **pern-ai ↔ DB authority.** Recommendation: backend owns DB writes and
   promotion; pern-ai stays bundle/stateless. A Python drift job needing DB
   write access should call a backend endpoint rather than grow a second
   writer. `model_lab.audit_db` already has read-only psycopg precedent.
5. **Artifact storage in production.** Local directories work for one replica
   (`run_server.py`, workers=1); multi-replica k8s needs a shared PVC or
   object storage with the same hash verification. The existing
   `storage/models` manifest convention is the seed of a release process.
6. **Formula/ML identity and parity.** Until the `vwbgt`/`vhi` divergences are
   resolved (W1), exposing formulas through the generic route must preserve
   their current behavior and provenance; do not use the new route to
   silently pick a winner.
7. **Prediction-log volume and privacy.** Feature vectors may contain
   location/device data; apply existing retention and org scoping; redact
   caller secrets; consider sampling for shadow traffic.
8. **Calibration exchangeability.** Conformal guarantees assume
   calibration/future exchangeability; spatial models violate this under
   station shift. Report per-station/per-stratum coverage (the W5
   `per_group_metrics` helper exists) and widen/flag rather than claiming
   nominal coverage everywhere.

---

## Appendix A — Evidence index (paths inspected for this document)

Backend (`pern-backend/`):

- `services/estimate-result.js` (full; statuses `:22-32`, normalization
  `:42-58`, builder `:60-142`, `predictNow :145`, `predictForecast :169`,
  `wrapDerivedForecast :174`, validator `:219`)
- `services/model-registry-service.js` (full; transitions `:8-16`, criteria
  `:23-42`, service `:44-89`)
- `services/research-engine.js` (`registerModel :664-700`,
  `promoteModel :702-903`, champion/retired SQL `:888-900`,
  `listModels :905-926`)
- `services/ai-forecast-client.js` (`AI_URL :17`, `forecastResult :154-220`,
  multivariate forwarding/validation `:307-396`)
- `routes/forecast.js` (`POST /virtual-sensor :79-105`),
  `routes/research.js` (model routes `:195-217`), `server.js` (mounts
  `:679-697`)
- `models/connection.js` (duplicate `model_registry` DDL `:1130-1145`)
- `__tests__/p11-w4-registry-estimate.test.js` (11 tests)

Database:

- `database/migrations/0001_baseline.sql` (`model_registry :1178-1193`,
  index `:3082`, `virtual_sensor_research :1813-1826`, FK `:3488-3492`,
  `virtual_sensors :1833-1844`)
- `database/migrations/0004_station_registry.sql` (full; additive pattern,
  19 variable mappings, checksum ledger column)

pern-ai:

- `app/model_lab.py` (full; registries `:659-738`, validation/gates
  `:1025-1068`, status machine `:1111-1141`, artifact dump `:959-970`,
  public snapshot `:1163-1218`, CLI)
- `app/main.py` (env artifact paths `:25-29`, loaders `:81-87,186-207`,
  forecast routes `:225-290`)
- `app/virtual_sensors/{__init__,splits,baselines,metrics,leakage,
  uncertainty,drift}.py`
- `tests/test_p11_w5_w6_eval_uncertainty.py` (9 tests)
- `models/model_lab/{models.json (2 entries), runs.json (5), datasets.json
  (2), public_registry.json (0 exported models)}`; `models/model_lab/artifacts/`
- `requirements.txt`; `run_server.py` (port 8013)

Frontend (`pern-frontend/`):

- `src/pages/VirtualSensors.tsx` (tabs `:344,381-390`; estimator usage
  `:10,244-313`), `src/pages/CompareVirtualSensors.tsx`
- `src/lib/api-client.ts` (base `/api :9`; derived methods `:323-326`;
  research model methods `:405-414`)
- `src/lib/virtual-sensor-estimators/metadata.ts` (21 estimator metadata
  rows), `src/App.tsx` (route `:196`)

Docs / config / storage:

- `docs/phase11/track-d-architecture.md` (full; gap table §2, contract §3,
  phases §4, evidence appendix)
- `docs/phase11/PHASE_11_STAGE_2_REPORT.md` (§4 counts, §8 delivered,
  §10 blockers incl. missing W8 ML panel)
- `docs/phase11/PHASE_11_STAGE_3_EXECUTION.md` (≤17 tracks; W5/W6/W7
  ownership; W8 deliverable path)
- `docs/phase11/VIRTUAL_SENSOR_INVENTORY.md` (31 ids; pair counts; §10
  architecture summary; §11 validation standard)
- `docs/phase11/arena/PM25_SPATIAL_MODEL_BRIEF.md` (acceptance gates §10)
- `docs/phase11/models/NO2_O3_DEVELOPMENT_PLAN.md` (per-pollutant
  independence; blockers)
- `docs/intelligence/CONTRACTS.md` (ForecastResult §3, ModelMetadata §5)
- `.env.example` (`PORT=3101`, `PERN_AI_URL=http://localhost:8013`),
  `package.json` (`dev:ai` port 8013), `k8s/{configmap,ai-deployment}.yaml`
- `.gitignore` (`storage/models/*`, `pern-ai/models/*.joblib`);
  `storage/models/MANIFEST.sha256` (existing sha256 manifest convention)
