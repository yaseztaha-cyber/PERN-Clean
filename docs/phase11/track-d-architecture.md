# Track D — Architecture / Readiness Audit: Estimators & Forecasts → N ML Virtual Sensors

Scope: read-only inspection of `PERN-Clean/` only (this file is the sole write).
Question: can the current estimator/forecast stack support **N independent ML
virtual sensors** (each defined, trained, versioned, served, evaluated,
displayed) without per-sensor bespoke plumbing?

## Executive verdict

**The forecast half is production-shaped; the virtual-sensor half is not.**
PERN has one genuinely reusable core — the contract-validated `ForecastResult`
(JS + Python mirrors), artifact-backed per-variable serving with conditional
conformal intervals, a locked-holdout experiment/registry tool
(`model_lab`), and honest non-ok semantics. Around that core sit **three
disconnected virtual-sensor definitions** (frontend “computed” indices,
frontend “estimated” tiers, backend derived formulas), **three disconnected
model registries** (DB `model_registry`, file-based `model_lab`, env-fixed
`.joblib` paths), an ungraded frontend confidence score, and a drift library
that nothing operational calls. Supporting N *trained* virtual sensors
requires a common model contract + registry-driven serving + a two-track
evaluation harness; most of the parts exist, none is wired end-to-end for
virtual sensors.

| Component | Verdict |
|---|---|
| ForecastResult contract (JS+Py) | **Ready** — single honesty rules, kind separation, mirrored validators |
| pern-ai forecast serving/artifact | **Ready for fixed variables; not generic** — env-fixed artifacts, no registry-driven loading |
| Backend derived-formula forecast (N=5) | **Partial** — honest composition, hardcoded `formulaVersion 1.0`, envelope ≠ calibrated interval |
| Frontend computed indices (10) | **Partial** — formula-only, duplicated elsewhere, ungraded confidence |
| Frontend estimated tiers (21) | **Partial** — rich metadata/evidence gates, browser-only, illustrative R² anchors, diverges from backend |
| `model_lab` (experiments + file registry) | **Strong but unserved** — locked holdout, dataset sha, cards, status gates; artifacts never loaded by serving |
| DB `model_registry` + research promotion | **Dormant** — schema + champion/promotion logic, 0 rows (per phase docs), disconnected from `model_lab`/serving |
| Evaluation (forecast) | **Ready** — benchmark suite, metrics, CV/backtest, published-benchmark endpoints |
| Evaluation (virtual sensors) | **Partial** — FE mask-and-recompute + evidence gates, BE eligibility counts, Python pair-count audit; no unified runner |
| Uncertainty / conformal (forecast) | **Ready** — conditional conformal, CQR, split/grouped, inflation, evaluated-vs-holdout coverage split |
| Uncertainty (virtual sensors) | **Absent** — `conf()%` heuristics only; derived-forecast envelope explicitly uncalibrated |
| Calibration interfaces | **Absent as a generic interface** — MOS + conformal qhats in forecast artifacts; device offset/multiplier is a separate concept |
| Drift monitoring | **Library ready, operationally orphaned** — PSI/CUSUM used only by tests; per-request z-hint only on `/v1/confidence` |
| Frontend estimator contract | **Partial** — 3 incompatible result shapes; `data-provider` computes only the “computed” set, pages compute estimates locally |

## 1. Current architecture map

There is no single “virtual sensor” system. There are four surfaces over
overlapping physics, plus a forecast-serving stack in pern-ai:

```
physical readings ─┬─ FE lib/virtual-sensors.ts        “computed” 10 indices (formulas)
                   ├─ FE lib/virtual-sensor-estimators/ “estimated” 21, tiers 1–4 (formulas)
                   │     └─ FE lib/virtual-sensor-unified.ts (flatten both, drops fields)
                   └─ BE services/derived-virtual-forecast.js  5 formulas (subset, re-implemented)
                         ├─ nowcast: assessEligibilityFromReadings (same-record counts + latest value)
                         └─ forecast: generateDerivedForecastFromPern
                               └─ BE services/ai-forecast-client.js getTaskForecast()
                                    ├─ POST pern-ai /v1/forecast       (temperature artifact only)
                                    └─ POST pern-ai /v1/forecast/tasks  (MultiVariableForecastEngine)
                                          └─ app/forecasting/{tasks,engine,build}.py
                                          └─ app/ml/forecast.py ForecastEngine (anomaly/MOS/ensemble)
experiments: pern-ai/experiments/*.py + models/model_lab/* (file registry)   [not connected to serving]
registries:  DB model_registry (research-engine.js, empty) | model_lab/*.json | env .joblib paths
```

### 1.1 How a sensor is defined, trained, versioned, served, evaluated, displayed

| Surface | Defined | Trained? | Versioned | Served | Evaluated | Displayed |
|---|---|---|---|---|---|---|
| **A. FE computed** `lib/virtual-sensors.ts` (10: AQI, WQI, EHI-adjacent indices…) | Hand-written TS functions over `Record<string,number>`; `VIRTUAL_SENSOR_METADATA`; returns `VirtualSensorResult{id,value,unit,category,inputs[],formula,confidence,…}` | No — EPA/literature formulas | None (code edits) | In-browser only; `data-provider.tsx` recomputes (debounced 100 ms) on every physical change | Unit tests; no accuracy harness | Dashboard via `data-provider` context state (`virtualSensors[]`) |
| **B. FE estimated** `lib/virtual-sensor-estimators/` (21: tier1 tmp+hum … tier4 water) | `ALL_ESTIMATORS` function list + parallel `ESTIMATOR_METADATA{id,tier,requiredInputs,typicalRange,rSquared(illustrative)}`; returns `EstimatedSensor` (adds `tier,citation,realSensor`) | No — formulas/proxies; `vph` explicitly disabled/null (not identifiable) | None; `status.ts` audit table is documentation, not a version field | In-browser only; pages call `computeEstimatedSensors(physical)` directly — **not** `data-provider` (which computes only surface A) | `validation.ts` mask-and-recompute vs real key (6 estimators only: `ESTIMATE_REAL_KEY`), evidence gates in `status.ts` (n<3 none, 3–29 exploratory, 30–99 preliminary, ≥100 candidate), `reward.ts` gates — all client-side over caller-supplied readings, no temporal split, no provenance filter inside `validateEstimates` | `VirtualSensors.tsx`, `Sensors.tsx`; confidence from `conf()` — documented in code as *ungraded, not a calibrated probability* |
| **C. BE derived** `derived-virtual-forecast.js` (5: `vhi,vat,vwbgt,vvpd,vah`, all `category:'A'`) | Hardcoded `VIRTUAL_SENSOR_REGISTRY` with inline JS `formula`, `inputs`, `optionalInputs`, `outputRange`, `limitations`; comment: “mirrors frontend formulas” | No | **`formulaVersion:'1.0'` hardcoded** for every sensor/version (lines 331, 439, 455, 498) | `routes/derived-forecast.js`: `GET /sensors`, `GET /sensors/:id`, `POST /generate`, `POST /evaluate`, `GET /eligibility` (auth-required). `POST /generate` uses **caller-supplied** `inputForecasts`; the PERN-composed path `generateDerivedForecastFromPern` is reached via `routes/forecast.js`, not this router | `assessEligibilityFromReadings`: pure same-record eligibility (required inputs present in one row, no cross-device/time joining), per-input coverage, freshness from row timestamp only, `quality.validated:false` always (no physical counterpart key) — this is *feasibility*, not accuracy | `DerivedVirtualForecastPanel.tsx` (on Predictions page); note it posts **hardcoded illustrative inputs** (`tmp=28,hum=55,wind=3,solar=600`) to `/generate` — a demo affordance that must not be read as a site forecast |
| **D. pern-ai forecast tasks** `app/forecasting/` + `app/ml/forecast.py` | `TASKS` registry (`tasks.py`): task→variable/unit/domain/server/source/requires/aliases. `virtual_sensor` task explicitly states pern-ai never serves it — backend composes it | **Yes** — `build.py` fits per-variable records from labelled CSVs (anomaly+harmonic normals+rho, or persistence fallback if span <300 d); temperature artifact (`build_forecast_artifact.py`, referenced in `forecast.py`) adds per-site MOS + gated LightGBM quantile ensemble | Artifact-level: `version:1`, `build_ts` used as model version at serving (`pern.{var}.{method}` @ build_ts); horizons actually in artifact only | `POST /v1/forecast` (temp, legacy shape) + `POST /v1/forecast/tasks` (contract shape); loaded once from env paths `PERN_AI_MODEL`, `PERN_AI_FORECAST_ARTIFACT`, `PERN_AI_MULTIVARIATE_ARTIFACT` (`models/*.joblib`) | Build-time held-out cal/eval split (60/40 per site), coverage vs nominal flagged as limitation, metrics stored in artifact; `benchmark_suite.py`, `backtest.py`, `cv.py`; `GET /v1/benchmark` serves static `models/benchmark.json` | Backend `ai-forecast-client.js` re-validates every payload through `forecastResult()` (variable-mismatch refused, dishonest payload → `unavailable`); FE Predictions page labels learned vs baseline |

**Duplication with divergence (load-bearing finding).** Surfaces A/B/C
re-implement the same physics three times with no shared source and no parity
contract: e.g. backend `vwbgt` = Stull wet-bulb + simplified globe term
(0.7·Tw+0.2·Tg+0.1·T, range −20…50, inputs `tmp,hum,solar`) vs FE `vwbgt` =
BOM shade sWBGT `0.567·Ta+0.393·e_a+3.94`, **no globe term** (range −5…45,
inputs `tmp,hum`). Backend `vhi` uses metric-coefficient Rothfusz with no
NWS humidity adjustments; FE computes in °F with adjustments and a `T<20→null`
guard. The backend `vah` comment explicitly tracks a past 100× bug fix that
had to be mirrored by hand into `tier1.ts`. Any ML migration that picks one
surface as truth must first freeze a parity table — today the “same” sensor id
can legitimately return different numbers in browser vs backend.

### 1.2 Backend derived forecast in detail (the reusable pattern)

`generateDerivedForecastFromPern(sensorId,{latitude,longitude,horizon,targetDate,observations})`:

1. Unknown sensor / missing coordinates → contract `unavailable` (no number).
2. For each **required** input only (`requiredInputsOf` excludes
   `optionalInputs`), map sensor key → forecast variable
   (`INPUT_FORECAST_VARIABLES: tmp→temperature, hum→humidity, wind→wind,
   solar→solar_radiation`) and call `ai-forecast-client.getTaskForecast`.
   Optional inputs (`wind` for `vat`, `solar` for `vwbgt`) are defaulted to 0
   by the formulas and flagged in limitations — this fixed a permanent
   `insufficient_data` bug, documented in-code.
3. Any required input non-`ok` → `insufficient_data` (or `unavailable` if all
   are), missing variables named. Never throws for missing data.
4. Center = formula over input centers, range-checked against `outputRange`.
5. Interval = min/max of formula over the 3^k input-interval corners
   (`_corners`) — explicitly labelled *“deterministic range over input
   bounds, NOT a calibrated coverage guarantee.”*
6. `model.kind='learned'` only if **every** input forecast is learned, else
   `baseline`; `model.id='virtual:{sensorId}'`, `version='1.0'`, `metrics:null`.

This is the right composition pattern (typed inputs, honest degradation,
provenance with per-input model/status). Its limits are genericity, not
honesty: input variables are a hardcoded 4-entry map, there is no forecast
task for `solar_radiation` at all, horizons are whatever the input artifacts
carry, and applying a *static* formula to *forecast* inputs silently assumes
the formula is valid over the forecast distribution (no drift/validity check
beyond output range).

### 1.3 Forecast task routing — the contrast architecture

`ai-forecast-client.js` is the strongest interface in the system and the
template any virtual-sensor contract should copy:

- **Task routing by variable:** temperature → `POST /v1/forecast`
  (single-artifact `ForecastEngine`); all other internal variables
  (`humidity, precipitation, wind, pm25, pm10, no2`) → `POST
  /v1/forecast/tasks` (`MultiVariableForecastEngine`, variable in request
  **and** response, mismatch refused).
- **One contract builder:** `forecastResult()` (JS) mirrors
  `make_forecast_result()` (Python `tasks.py`) and `validate_forecast_result()`:
  non-`ok` ⇒ no numbers + reason; `ok` ⇒ finite center, interval both-or-neither
  and containing center; `external` kind requires `external:` id space and
  forbids PERN metrics; internal kinds forbid `external:` ids.
- **Kind honesty:** `ensemble→learned/trained-ml`, `nwp_mos→learned/traditional-ml-mos`,
  everything else→`baseline/statistical-baseline`; external Open-Meteo always
  `kind:external`, simulated provider rows refused.
- **Never throws:** transport failure → `unavailable` with `reason_code`
  (`engine_unreachable`, `no_artifact`, `invalid_payload`, …); 5-min/50-entry
  cache for the legacy temperature path only.
- **Catalog honesty:** `listForecastTasks()` reports `servedInternally:false`
  for `virtual_sensor` and `ndvi` rather than implying availability.

`MultiVariableForecastEngine` (`forecasting/engine.py`) serves anomaly-mode
variables by delegating to the temperature `ForecastEngine` per variable, and
persistence-mode variables with month-grouped split-conformal widths;
physical-domain clamping (humidity ≤100, PM ≥0, NDVI ∈[−1,1]) with limitation
notes; nearest-site distance >0.5° flagged as spatial extrapolation; evaluated
coverage vs calibration-holdout coverage kept as **separate** provenance fields
(a cycle-8 lesson: precip evaluated 0.52–0.68 vs nominal 0.90 while holdout
read 0.93 — now surfaced, not hidden).

### 1.4 Registries & artifacts — three of them, none serving virtual sensors

1. **DB `model_registry`** (`database/migrations/0001_baseline.sql:1178`,
   also `CREATE TABLE IF NOT EXISTS` in `pern-backend/models/connection.js:1130`):
   `id, org_id, model_type, target_variable, version(int), artifact_path,
   training_dataset_hash, metrics jsonb, status('candidate'), champion,
   approved_by/at`. Used **only** by `pern-backend/services/research-engine.js`
   (register → `candidate`; `promoteModel` gates: metrics present, MAE below
   target-aware threshold (default 0.5·target_std or per-variable defaults),
   benchmark evidence, reproducibility status, dataset hash; champion demotes
   previous champion per target). Phase docs repeatedly verify **0 rows** —
   dormant by design (“stays empty unless a candidate beats baselines on
   locked holdout”). No serving code reads it. `artifact_path` is a bare
   string; there is no feature-schema, preprocessing, calibration, or
   uncertainty field.
2. **File `model_lab` registry** (`pern-ai/app/model_lab.py`, root
   `pern-ai/models/model_lab/`): `datasets.json` (manifest: path+sha256+rows+
   target+source+provenance+stats), `runs.json` (locked-holdout run records),
   `models.json` (`ModelMetadata`: model_id, version, target, features[],
   dataset_version, metrics{mae,rmse,bias,mase,r2}, validation{protocol∈
   temporal/spatial/locked_holdout, n_test≥30 for validated/production},
   status∈experimental/validated/production/rejected with a legal-transition
   table, approved_by + deployment_decision required for production,
   baseline_comparison, card_path), `retrain_history.json` (manual
   promoted/rejected/skipped decisions), `cards/*.md`, `artifacts/<run>_<model>.joblib`,
   `public_registry.json` (sanitized snapshot: only validated/production with
   n_test≥30). Currently 2 model entries (both NASA-POWER temperature h=1:
   ridge `rejected`, random_forest `experimental` — neither promoted, correctly).
   **No serving path loads `model_lab/artifacts/*.joblib`** (grep: `joblib.load`
   occurs only for the three env-fixed artifacts in `main.py`/`forecast.py`/`engine.py`).
3. **Env-fixed artifacts** (`pern-ai/models/*.joblib`): `artifact.joblib`
   (confidence/quantile model), `forecast_artifact.joblib` (temperature),
   `forecast_multivariate.joblib`, `air_artifact.joblib` — flat directory,
   fixed filenames, version = artifact `version`/`build_ts` inside the pickle.
   No per-model directory, no hash recorded for the artifact itself
   (`model_lab` records dataset sha256 but not artifact sha256), pickle
   coupling to sklearn/LightGBM classes in `app/ml/models.py`.

Versioning summary: forecasts = build timestamp; model_lab = integer version
in JSON; DB = integer version + champion flag; derived formulas = literal
`'1.0'`; FE estimators = none. Four schemes, no mapping between them.

### 1.5 Experiments & evaluation layout

- No top-level `experiments/`; it lives at **`pern-ai/experiments/`**:
  one-off scripts + outputs (`run_*_experiments.py`, `audit_dataset*.py`,
  `w1_*.py`, `*_feasibility.json/md`, `*_audit*.json`, `MODEL_CARD_*.md`,
  `repro_check/`). Negative-result discipline is real (sensor-community PM:
  “model_registry stays empty”, model cards state experimental/not promoted).
- `model_lab.run_temporal_experiment`: per-site 60/20/20 temporal split (or
  chronological-row split, or geographic holdout), features strictly
  origin-and-earlier (lags/rolling trailing, target-calendar known-in-advance,
  **same-day target covariates deliberately excluded** — ERA5 `nwp_mean` is a
  reanalysis proxy, not an issued forecast), normals/ρ/MASE-denominator fit on
  train only, candidate selected by calibration RMSE, refit on train+calib,
  evaluated **once** on locked test; split-conformal qhat carried from the
  train-only model's calibration residuals (refit honesty documented).
  Candidates: ridge/RF/HistGB/LightGBM(+quantile). **Forecast-shaped**:
  assumes a time series per site, a horizon in steps, seasonal machinery.
- Virtual-sensor evaluation exists in three partial forms that never meet:
  (i) FE `validateEstimates` mask-and-recompute (same-reading, in-browser,
  evidence-gated, no time split); (ii) BE `assessEligibilityFromReadings`
  (feasibility counts only, `validated:false`); (iii) Python
  `model_lab.count_virtual_pairs`/`audit_db` (pair counts by provenance from
  DB rows — the same 6 estimators as FE, incl. disabled `vph/vtb`).
  `reward.ts scoreCandidate/gateDecision/paretoCompare` is a client-side
  acceptance-gate implementation waiting for a harness to feed it.
- Forecast evaluation is the mature track: `app/ml/{metrics,cv,backtest,
  benchmark_suite,quantile_ensemble}.py` (point + coverage/width/CRPS/pinball,
  skill score, walk-forward conformal folds), endpoints `GET /v1/benchmark`
  (static JSON), backend `GET /api/public/benchmarks` (published runs only,
  never starts a job), `routes/research.js` benchmark CRUD/publish/run,
  `services/ai-benchmark-client.js`. Nothing equivalent exists for nowcast
  virtual sensors (no persisted prediction-vs-actual log, no scheduled re-eval).

### 1.6 Preprocessing — present in three places, specified in none

- FE live path only: `sensor-pipeline.ts` (per-key EMA α∈[0.2,0.4], MAD
  modified-Z outlier flagging, hard range clamping) applied in `data-provider`
  to MQTT data; module state is in-memory and resets on live-mode toggles.
  Hydrated/API readings and page-level estimator calls bypass it.
- BE: no preprocessing — eligibility/forecast paths consume raw stored rows
  (`_finite` check only); plausible-value ranges live as formula `outputRange`
  (reject, not repair).
- Python training: `model_lab._site_frames` reindexes to a regular grid
  (floor timestamps, mean-aggregate duplicates, gaps stay NaN — never
  fabricated), trailing lags/rolls, `StandardScaler` inside candidate pipelines.
  `model_lab` artifacts store the flat `features[]` list; forecast artifacts
  embed normals/qhat tables. **No versioned preprocessing spec** (sentinel
  −999 handling, unit canonicalisation, EMA/clamp policy, lag windows) travels
  with any model as data — it is code, re-implemented per surface. Unit
  conventions are currently enforced by comments + per-call conversions
  (e.g. CO ppb→ppm in `calculateAQI`), which is exactly what breaks at N models.

## 2. Gaps vs supporting N independent ML virtual sensors

| # | Capability needed for N ML sensors | Today | Gap severity |
|---|---|---|---|
| 1 | **Standardized model interface** | 3 estimator shapes (FE computed, FE estimated, BE derived) + `ForecastResult`; signatures are `(Record<string,number>)→T\|null` with per-sensor bespoke guards | **Blocking** — N ML models would mean N hand-written serving wrappers |
| 2 | **Feature schema** (name, source key, unit, required/optional, window/lag, transform) | `requiredInputs:string[]` (BE/FE metadata) carries no unit/window/transform; Python side has flat `features[]` strings only | Blocking — a model cannot be served or validated from its registry entry alone |
| 3 | **Preprocessing contract** | EMA/MAD/clamp (FE live only), grid-reindex (Python train only), raw rows (BE) — none versioned or attached to a model | High — train/serve skew by construction |
| 4 | **Artifact registry + serving** | 3 registries (§1.4); serving loads 3 env-fixed files at import; `model_lab` artifacts unservable; no per-model version directory/hash | Blocking — adding model N+1 still requires code + env changes |
| 5 | **Symmetric nowcast + forecast modes** | Nowcast = FE/BE formulas on same-reading inputs; forecast = pern-ai time-series models. No model declares which mode(s) it supports | High — most virtual sensors are nowcasts; forecast machinery assumes horizon/seasonality |
| 6 | **Evaluation harness** | Forecast track mature; virtual track = eligibility counts + in-browser mask-recompute + DB pair counts, none producing a registry-grade benchmark record (dataset_version, n, metrics, baseline delta, card) automatically | Blocking for promotion discipline |
| 7 | **Uncertainty contract** | Forecast: conditional conformal/CQR everywhere. Virtual: `conf()`∈[20,96] ungraded integer; derived envelope explicitly uncalibrated | High — displays already render both as “confidence” |
| 8 | **Calibration (model)** | No calibrator interface. Three unrelated meanings coexist: device offset/multiplier (`SensorCalibration` page — sensor correction), MOS linear recalibration (forecast artifact, per-site coef), conformal width calibration (qhat tables). No bias/isotonic recalibration module for estimators | High — ML sensors will need bias correction per deployment domain |
| 9 | **Monitoring / drift** | `drift.py` (PSI + residual CUSUM + `drift_summary`) has tests but **zero operational callers** (grep: only `tests/test_drift.py` + a PDF script). `/v1/confidence` has a per-request z-score hint + interval widening (`_drift_check/_adapt_interval`) that no virtual sensor uses. No scheduled job, no persisted drift state, no alert→retrain trigger; `retrain_history` is manual CLI entries | High — silent degradation is the default failure mode |
| 10 | **Frontend contract** | `VirtualSensorResult` vs `EstimatedSensor` vs `ForecastResult` vs panel-local shape; unified flatten drops interval/evidence/provenance; `data-provider` exposes only surface A state, pages recompute B locally from `data.physical` | Medium-high — every new sensor kind needs UI plumbing in ≥2 places |
| 11 | **Identity & provenance** | Sensor ids collide across surfaces with different formulas (§1.1 WBGT); provenance exists on readings and forecast results but not on FE estimates; `virtual_sensors` DB table is a *location/source* registry (`source_type`, grid_cell), unrelated to estimators | Medium-high — “which model produced this number?” is unanswerable for FE estimates |
| 12 | **Lifecycle/promotion** | `model_lab` status machine + DB champion logic both exist and are good; they don't talk to each other or to serving. No shadow/canary serving anywhere | Medium — promotion currently = choosing a filename |

What is **not** a gap: honesty plumbing. Non-ok-without-numbers, kind
separation, provenance on forecasts, evidence gates that refuse to compute
metrics at n<3, and “registry stays empty” discipline are ahead of most
codebases. The proposal below therefore *extends* the forecast contract
rather than replacing it.

## 3. Proposed common contract (conceptual — no implementation)

### 3.1 `VirtualSensorModel` — one spec, two execution modes

Every virtual sensor, formula or ML, is a registered spec with this shape
(fields marked ★ already exist somewhere in the codebase):

```
spec:
  id:            "vpm25"                     ★ (stable across surfaces)
  version:       integer, bumped per artifact ★ (model_lab) — replaces literal '1.0'
  kind:          formula | learned | hybrid | external   (mirror ForecastResult kinds;
                 external keeps the external: id-space rule)
  target:        {key, unit, typical_range, physical_bounds}   ★ partial today
  modes:         [nowcast] | [forecast] | both        NEW — explicit, never assumed
  inputs:        [ {key, unit, required, window:{type: same_reading|lag|rolling,
                                             steps, freq}, transform?} ]   NEW (schema, §3.2)
  preprocess:    {sentinel_values, unit_canonicalisation, ema?, clamp_policy,
                  gap_policy}  — referenced by id/version, shared    NEW
  artifact:      {path, sha256, framework, trained_at, dataset_version}  ★ partial (path+dataset sha in model_lab; add artifact sha)
  uncertainty:   {method: none|interval_envelope|split_conformal|conditional_conformal|cqr|quantile,
                  alpha, calibrated_on: dataset_version, evaluated_coverage, holdout_coverage}  ★ fields exist in forecast provenance
  calibration:   {method: none|mos_linear|bias_offset|isotonic, params_ref}  NEW (§3.4)
  validity:      {input_ranges, domain: sites|latlon_box|global, superseded_by?}  ★ partial (outputRange/limitations)
  evaluation:    {protocol: mask_recompute|temporal|spatial|locked_holdout, n, metrics{...},
                  baseline_delta, status, evidence_level}   ★ pieces exist in 3 places
  serving:       {runtime: formula_js | pern_ai | backend_compose, endpoint}  NEW
```

Execution interface (both modes return the **same result envelope**):

```
predictNow(inputs: same-reading record + provenance/device/time)   -> EstimateResult
predictForecast(task_input: site, horizon, target_date, observed?) -> ForecastResult  ★ existing
EstimateResult = { id, version, kind, value|null, lower|null, upper|null,
                   uncertainty:{...}|null, status: ok|insufficient_data|unavailable,
                   reason?, limitations[], provenance{inputs_used, model, dataset_version,
                   preprocessing_version, derived_at, device_id?, observed_at?} }
```

Rules carried over from `forecastResult()`/`make_forecast_result()` verbatim:
non-ok ⇒ no value; interval both-or-neither and containing the center;
`confidence` may be present only if calibrated (rename FE `conf()` output to
`score_ungraded` until then); external never carries PERN metrics.

**Per-model freedom kept:** the estimator itself — formula text, sklearn/
LightGBM/quantile model, MOS blend, persistence fallback — stays inside the
artifact/spec. What becomes shared is everything around it: input resolution,
preprocessing, mode dispatch, uncertainty attachment, result validation,
logging, and display.

### 3.2 Shared infra vs per-model freedom

| Concern | Shared (build once) | Per-model (spec/artifact) |
|---|---|---|
| Input resolution | Resolver: physical keys → required/optional, same-record join for nowcast (reuse `assessEligibilityFromReadings` semantics: never fuse across devices/times), lag/rolling windows for forecast mode | Which inputs, windows, transforms |
| Preprocessing | One versioned pipeline library (canonical units incl. ppb/ppm class conversions, sentinel −999 drop, optional EMA/MAD/clamp with declared policy, grid reindex for training) — the union of `sensor-pipeline.ts` + `model_lab._site_frames`, expressed as data | Policy choices + params in spec |
| Serving | Registry-driven loader (pern-ai for learned models; backend only composes formulas over forecast tasks, as today) + JS result validator (existing `forecastResult` pattern extended to `EstimateResult`) | Runtime choice declared in spec |
| Uncertainty | Attach/calibrate utilities (`app/ml/conformal.py` already has split/grouped/conditional/CQR — reuse, don't fork), coverage reporting fields | Method + alpha + calibration set |
| Calibration | Calibrator interface `fit(calibration_set) / apply(center, context)` with MOS-linear and bias-offset implementations moved out of the forecast artifact into reusable code (device offset/multiplier stays where it belongs: sensor correction, upstream of models) | Method + fitted params in artifact |
| Evaluation | One harness, two protocols (§3.3), emitting the `evaluation` block + model card + registry entry in a single transaction | Protocol choice, acceptance thresholds (existing `reward.ts` gates / research MAE rule) |
| Monitoring | Drift job over persisted (input, prediction, actual-when-available) logs: PSI per feature + residual CUSUM (existing `drift.py`), writing status that can regress `validated→stale_model` (status text already defined in FE `status.ts`) | Reference window, thresholds |
| Display | FE consumes `EstimateResult/ForecastResult` only; one converter (`virtual-sensor-unified.ts` successor) that preserves interval/evidence/provenance instead of flattening them away | Category bands/labels |

### 3.3 Evaluation: two protocols, one record

- **Nowcast (mask-and-recompute):** generalise FE `validateEstimates` +
  Python `count_virtual_pairs` into a server-side runner: for each paired
  row (target key + all inputs, non-simulated provenance — enforce in the
  runner, not the browser), mask target, predict, accumulate metrics.
  Evidence gates reuse `status.ts` levels verbatim; acceptance reuses
  `reward.ts` `gateDecision` (hard rejections incl. `METRIC_TAMPERING`,
  `E_derived_value` class for pure formulas with no physical target — those
  validate by independent re-implementation/parity tests instead of metrics).
  Temporal split (train/calibration/test by time, or by device for spatial)
  must replace the current all-rows-at-once computation before any
  `validated` claim.
- **Forecast:** reuse `model_lab.run_temporal_experiment` unchanged; a
  virtual sensor in forecast mode is just a target whose inputs may include
  other sensors' forecasts (composition stays in backend, per §1.3).
- Both emit the same registry `evaluation` block: protocol, n, metrics,
  baseline delta (persistence / climatology / incumbent formula),
  dataset_version (sha), card. For ML challengers the incumbent *formula* is
  the baseline that must be beaten — the natural extension of today's
  “beats persistence” rule.

### 3.4 Registry consolidation

Pick **one** primary registry: the file-based `model_lab` is the better core
(dataset sha, runs, cards, status machine, public snapshot, CLI, tests), but
serving needs what DB `model_registry` has (org scoping, champion-per-target,
approval audit). Conceptually: `model_lab` remains the system of record for
experiments/artifacts; a thin sync writes promoted (`validated/production`)
specs into DB `model_registry` (+ `feature_schema`, `preprocess_version`,
`uncertainty`, `calibration`, `modes` jsonb) which backend/pern-ai read at
load time. `research-engine.js` promotion gates stay as the human approval
step; `model_lab.set_model_status` stays the experiment-side gate. Env-fixed
`.joblib` paths become the *bootstrap default* only. Until consolidation,
every new model must be registered in exactly one place by hand — document
which, or drift between registries (already visible: DB empty, file registry
has 2 entries, serving uses neither).

## 4. Phased adoption path (reusing what exists)

- **Phase 0 — Freeze & parity (no new models).** Publish a parity table for
  the 5 ids present on two surfaces (`vhi, vat, vwbgt, vvpd, vah`): pick the
  authoritative formula per id (WBGT shade-vs-globe must be resolved
  explicitly — different quantities, arguably different ids), add cross-
  surface parity tests (the `int-5-analytics` JS↔Python parity pattern
  already exists as precedent). Stamp real `formulaVersion` per sensor.
- **Phase 1 — Contract + adapters.** Add `EstimateResult` validation beside
  `forecastResult()`; wrap existing surfaces as adapters behind the spec
  (§3.1): FE tiers and BE derived formulas become `kind:formula` specs with
  `uncertainty.method:none` (FE `conf()` relabelled ungraded at display).
  `data-provider` learns to expose estimated sensors through the same state
  as computed ones (or pages stop recomputing locally — pick one path).
- **Phase 2 — Registry-driven serving.** Loader keyed by spec id+version
  (pern-ai `/v1/virtual-sensors/{id}` for learned nowcast; backend compose
  path unchanged for derived forecasts). `model_lab` artifacts become
  servable; DB sync per §3.4. Retire env-path-per-model growth.
- **Phase 3 — Evaluation harness.** Server-side mask-recompute runner +
  temporal/device splits; prediction logging (estimate vs actual when a real
  key later arrives) — this log is also the substrate for drift and for
  conformal calibration sets. Wire `reward.ts` gates to harness output.
- **Phase 4 — Uncertainty & calibration.** Conformal attach for nowcast
  models (split-conformal on calibration slice; conditional on temperature/
  humidity bins where data support it — same machinery as forecast qhats,
  stored in artifact). Extract MOS/bias calibrator interface. Derived-
  forecast corner envelope stays labelled uncalibrated until input intervals
  are conformal (they already are, for served variables — the honest upgrade
  is then *propagated* conformal, stated as such, or Monte-Carlo through the
  formula; do not relabel the envelope).
- **Phase 5 — Monitoring & lifecycle.** Scheduled drift job (`drift.py`
  PSI/CUSUM over logged predictions vs reference windows), status regression
  to `STALE_MODEL`, retrain decision recorded via existing
  `record_retrain`/`promoteModel` paths; shadow mode for challengers
  (compute + log, don't display) before champion promotion.
- **Phase 6 — First ML sensors.** Candidates where paired data plausibly
  exists and formulas are weakest (FE tier-2 MQ proxies `vpm25/vco2/vno2`
  with co-located real keys = classic mask-recompute targets; water tier-4
  only where `count_virtual_pairs` shows eligible pairs). Each enters as
  `experimental`, must beat the incumbent formula on locked data, and stays
  unserved until Phase-3/4 evidence exists. `vph`-class non-identifiable
  targets remain disabled regardless of model class — the interface must
  allow `status: unsupported_inputs` as a first-class outcome.

Reuse map: contract validators ← `forecastResult`/`tasks.py`; conformal ←
`app/ml/conformal.py` + `forecasting/build.py` records; experiment runner ←
`model_lab.run_temporal_experiment`; eligibility semantics ←
`assessEligibilityFromReadings`; evidence gates ← FE `status.ts`/`reward.ts`;
drift ← `app/ml/drift.py` (needs callers, not code); benchmark publishing ←
`/api/public/benchmarks` pattern; preprocessing ← `sensor-pipeline.ts` +
`_site_frames` (needs unification as data, Phase 1).

## 5. Readiness verdict per component (detail)

- **ForecastResult contract — Ready.** Mirrored JS/Python validators with
  identical honesty invariants; the only contract in the system that can
  carry a new model kind without redesign (add `EstimateResult` beside it,
  don't fork it).
- **pern-ai forecast serving — Ready (fixed set), Not ready (generic).**
  Artifact introspection (`supported_horizons/tasks/metadata`), honest
  non-ok results, coverage separation are exemplary; loading is 3 hardcoded
  env files, one lazily-cached singleton each, no hot-swap, no registry.
- **Backend derived forecast — Partial.** Composition logic, optional-input
  handling and corner envelope are correct and well-documented; blocked on
  genericity (4-var hardcoded map, no solar task), versioning (`'1.0'`
  literal), and the parallel legacy `/generate` path that accepts raw
  client inputs (the panel's hardcoded demo inputs show the display risk).
- **FE computed indices — Partial.** Scientifically grounded formulas
  (EPA AQI multi-pollutant), graceful nulls; but formula-only surface with
  heuristic confidence (`coverage·55 + weight·30 + 15`), duplicated in BE for
  the overlapping subset.
- **FE estimated tiers — Partial, best-documented weak surface.**
  Metadata/audit/evidence/reward machinery is unusually honest (illustrative
  R² labelled as such, `vph` disabled with reasoning, `STALE_MODEL` defined);
  yet execution is browser-only, validation is in-browser over unfiltered
  caller rows, confidence is ungraded, and WBGT/heat-index diverge from BE.
- **model_lab — Strong, unserved.** The closest thing to the needed
  registry+evaluation core; limitations are scope (forecast-shaped runner,
  CSV datasets, manual retrain records, no artifact sha, no serving loader)
  not quality. Its 2 registered models being experimental/rejected is the
  governance working as intended.
- **DB model_registry — Dormant.** Complete schema + promotion evidence
  checks; zero rows; no reader in serving; schema duplicated in
  `connection.js`. Value is the promotion-gate design, reusable in §3.4.
- **Evaluation — Ready (forecast) / Partial (virtual).** Forecast:
  benchmark suite, CV/backtest, metrics incl. CRPS/pinball/skill, three
  benchmark endpoints. Virtual: three partial implementations (§1.5) that
  collectively contain all needed semantics but no runner producing a
  promotion-grade record.
- **Uncertainty — Ready (forecast) / Absent (virtual).** Conditional
  conformal with per-method tables, CQR ensemble intervals, inflation with
  holdout checks, evaluated-vs-holdout coverage honesty. Virtual sensors
  have no interval at all; the derived-forecast envelope is honestly
  labelled but is not a substitute.
- **Calibration interfaces — Absent (generic), present (embedded).**
  MOS coefficients and conformal qhats are embedded in forecast artifacts;
  device offset/multiplier is a separate sensor-correction feature. No
  `fit/apply` calibrator abstraction exists to reuse for ML virtual sensors.
- **Drift/monitoring — Orphaned.** `drift.py` is complete and tested;
  operational drift exists only as a per-request z-hint on `/v1/confidence`
  that widens intervals. No scheduled evaluation, persistence, alerting, or
  retrain trigger for any model, forecast or virtual.
- **Frontend contract — Partial.** Rich display metadata, but three result
  shapes, estimates computed page-locally instead of via `data-provider`,
  unified flattening that drops provenance/evidence/interval, and two
  different “confidence” semantics (`conf()` vs forecast calibrated
  coverage) rendered side by side.

## Appendix — evidence index (paths inspected)

Backend: `pern-backend/services/derived-virtual-forecast.js` (registry,
`resolveDependencies`, `applyFormula`, `generateDerivedForecast`,
`generateDerivedForecastFromPern`, `assessEligibilityFromReadings`),
`routes/derived-forecast.js` (+ `/eligibility` window semantics),
`services/ai-forecast-client.js` (`getTaskForecast` routing,
`forecastResult` contract, external providers), `routes/forecast.js:90`
(composed path caller), `services/research-engine.js:670-926`
(`model_registry` register/promote/list), `models/connection.js:1130`
(duplicate DDL), `database/migrations/0001_baseline.sql:1178`.
pern-ai: `app/forecasting/{tasks,engine,build}.py`, `app/ml/forecast.py`,
`app/ml/{conformal,metrics,drift,cv,backtest,benchmark_suite,quantile_ensemble}.py`,
`app/model_lab.py` (full: experiments, file registries, status machine,
public snapshot), `app/main.py` (env artifact loading, drift hint, benchmark
endpoint), `models/*.{joblib,json}` + `models/model_lab/{datasets,runs,models,
retrain_history,public_registry}.json` (2 models: 1 rejected, 1 experimental),
`experiments/` (scripts, audits, model cards, repro_check).
Frontend: `src/lib/virtual-sensors.ts`, `src/lib/virtual-sensor-estimators.ts`
+ `virtual-sensor-estimators/{types,tier1..4,metadata,index,validation,status,reward}.ts`,
`src/lib/virtual-sensor-unified.ts`, `src/lib/data-provider.tsx`
(computed-only state), `src/lib/sensor-pipeline.ts`,
`src/components/DerivedVirtualForecastPanel.tsx` (hardcoded demo inputs),
`src/pages/{VirtualSensors,Sensors,Predictions}.tsx` consumers,
`src/lib/api-client.ts:323-326` derived-forecast calls.
Grep-only confirmations: `model_registry` usage (above + 0-row phase docs);
`drift` callers (tests only); `.joblib` load sites (3 env artifacts only);
`generateDerivedForecastFromPern` callers (`routes/forecast.js` + tests);
benchmark endpoints (`/v1/benchmark`, `/api/public/benchmarks`,
`routes/research.js`).


