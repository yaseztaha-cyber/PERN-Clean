# Model Specification — `pm25-spatial`

Portfolio: Phase 11 Stage 3 W5 — Atmospheric ML portfolio briefs.
Date: 2026-12-30. Scope: `D:\YASEZ_HOME\projects\PERN-Clean\` only.
DOCS-ONLY: this file creates no code, no artifact, no DB row. The original
protected workspace is read-only.

> **Status: `DATA_INSUFFICIENT` / `BLOCKED`.** Gate (≥500 eligible A/B pairs
> **and** ≥20 eligible stations) is unmet on both axes: **0 eligible pairs,
> 0 eligible stations** in the v2 manifest; the 717 Class-A labels that exist
> are from **1 station** in a **2025-02→03** window that cannot align to the
> **2026-11→12** grid-predictor window. **No training, no promotion,
> `model_registry` stays 0 rows.** The Arena prompt is a blocked-handoff prompt,
> not authorization to train on today's data.

## 1. Identity card

| Field | Value |
|---|---|
| Unique `model_id` | **`pm25-spatial`** |
| Inventory / brief aliases | `vs-pm25-spatial`; Stage-1 `PM25_SPATIAL_MODEL_BRIEF.md` / `PM25_ARENA_PROMPT.md` |
| Display name | Egypt PM2.5 spatial background estimator |
| Target variable | PM2.5 mass concentration |
| Target unit | **µg/m³** (`ug/m3`, canonical in alignment config) |
| Target time base | Hourly slot in config (`averagingPeriod: "1h"`); **actual reference averaging period undeclared — see §6** |
| Model type | **`spatial_estimation`** (point estimate at an unmonitored location from neighbor stations + grid + meteorology) |
| Serving mode | `predictNow` nowcast (same-time estimate); forecast mode out of scope for v1 |
| EstimateResult `kind` | `ml_spatial_estimate` |
| Registry `model_type` (proposed) | `virtual_sensor_spatial` |
| Deployment status today | `research` (no artifact; not registered) |
| `model_registry` rows for this id | **0** (table total 0, verified 2026-12-30) |
| Arena prompt | `docs/phase11/arena/prompts/PM25_SPATIAL.md` (blocked-handoff) |

## 2. Intended use

Estimate **background/area PM2.5 concentration at a point in Egypt with no
reference-grade PM2.5 monitor**, for exposure mapping, virtual-sensor cards,
and gap-filling of the air-quality network. The output is an estimated
**background** concentration, not a kerbside/street-canyon measurement and not
a replacement for a regulatory monitor.

Out of scope (explicitly):

- Relaying the CAMS grid value unchanged — that is an external product, not a
  virtual sensor (Track C §0).
- Calibrating a PERN-owned low-cost optical sensor against a co-located
  reference (RH/artefact correction) — that is **`sensor_calibration`**, a
  different task with different data (co-located pairs), and must not be
  relabelled as this spatial model.
- Forecasting future PM2.5 horizons (the forecast stack already owns
  `pm25` forecasting; this is a same-time spatial estimate).
- Claiming street-level hot-spot accuracy the grid cannot resolve.

## 3. Egypt scope

Initial geographic scope is the **Arab Republic of Egypt**, with the Greater
Cairo AOI as the first validation region (existing grid cell
`3004_3124` ≈ 30.0444 N, 31.2357 E; Stage-1 probe station 92531 at
30.008 N / 31.424 E; AirNow Cairo station 1621200 at 30.04147 N / 31.23289 E).

Egypt network reality (Stage 2, re-verified by the W5 read-only probe):

- OpenAQ Egypt inventory = **4 PM2.5 stations total**: 2 AirNow government
  Class A (`1621200` Cairo, `352828`) and 2 AirGradient Class C
  (`6528506`, `6552064`). Only `1621200` has backfilled rows in PERN.
- WAQI: credential-blocked (`WAQI_API_KEY` absent); IAQI is an index, not
  concentration, and must not be converted by invented formulas.
- Sensor.Community live Cairo bbox probe = **0 stations**; the only station in
  the DB (`92531`) is historical/Class C.
- Egypt-specific failure regimes must be reported: spring dust (Khamasin)
  events stress CAMS PM; urban traffic gradients; Nile Delta humidity/RH
  effects on low-cost sensors (relevant only to the separate calibration task).

If the 20-station gate cannot be met inside Egypt under current keys, the
documented re-entry path is a **declared multi-country regional scope
expansion** (Stage 2 report §12) with per-country/per-site-class reporting;
the model card must state exactly which geographies the holdout covered.

## 4. Task-type distinction (three different products)

| Type | Question answered | Labels | Inputs | This model? |
|---|---|---|---|---|
| **`spatial_estimation`** | What is the concentration at point P where no sensor sits? | Reference stations across space/time | Neighbor stations + grid at P + met + (future) land use | **YES — `pm25-spatial`** |
| `grid_bias_correction` | What would the reference say at a grid cell the model already covers? | Station vs co-located grid pairs | Grid value + met; correction learned at stations | A candidate rung inside this model (linear/quantile CAMS calibration), but the product is spatial estimation |
| `sensor_calibration` | What is the true concentration for *this specific low-cost device's* raw signal? | Co-located sensor↔reference pairs | Device raw output + RH/T | NO — different dataset, unit of deployment, and claim |

The three must not be pooled, and a per-station CAMS correction (which needs
no neighbor network) must not be presented as evidence of spatial
generalization to ungauged points.

## 5. Data status (summary; full counts in `DATA_READINESS.md`)

- **717 genuine Class-A hourly PM2.5 labels**, **1 station** (`1621200`,
  AirNow/Cairo), observed **2025-02-02 → 2025-03-03 23:00Z** (Stage 2 text
  describes the provider window as 2025-02-02→03-04).
- **0 eligible aligned pairs** and **0 eligible stations** in
  `docs/phase11/data/manifests/pm25-manifest-v2.json` (generated
  2026-12-30T18:03Z from 1,200 rows): 2 raw pairs from Class-C station
  `92531`, both excluded by the A/B quality gate.
- Root cause of the 717-label mismatch: labels are **2025**; every stored
  grid product covers **2026-11→12**; direct time-overlap join = 0.
- Grid predictor plane exists: `sentinel_5p` (**CAMS via Open-Meteo AQ**,
  *not* Sentinel-5P/TROPOMI) 228 rows / 220 timed / **94 trusted timed
  finite-PM2.5 rows**; plus `cams` 96 and `waqi` 114 raw rows without
  `observed_at`.
- W5 verification probe (SELECT-only, 2026-12-30): `external_readings`
  1,923 rows (live ingestion drifted +6 vs the Stage-2 final 1,917:
  Sensor.Community 296→299, POWER 258→261); the PM2.5 verdict is unchanged.

## 6. Target definition and unresolved time base

- Quantity: PM2.5 mass concentration in µg/m³ at background scale.
- The alignment config declares `averagingPeriod: "1h"` but **0/296 station
  candidates and 0/904 grid candidates declare a real averaging period**;
  non-strict mode treats undeclared periods as compatible. The 717 AirNow
  rows are hourly measurements; the CAMS/OM slot is hourly. The v3 manifest
  must record the provider-declared averaging period per source and run
  strict averaging for the verified subset. **Do not silently assume hourly
  or daily** (inherited blocker from the Stage-1 brief §1).
- Point-vs-grid representativeness: at kerbside sites the grid cell cannot
  represent the point; claims are restricted to the site classes represented
  in holdout (expected: urban background/residential first).

## 7. Proposed inference-time features

All features must be available at prediction time at a point with no target
sensor. Availability is audited against the current DB/code.

| Group | Feature | Source / derivation | Required? | Available in PERN today? |
|---|---|---|---|---|
| Grid | `cams_pm25` at/nearest P, as-of slot ≤ t | CAMS via Open-Meteo (`sentinel5p-source.js`, `pm2_5→pm25`, µg/m³) | Required primary | Yes (recent/current slots; historical archive unverified) |
| Grid co-pollutants | `cams_pm10`, `cams_no2`, `cams_o3`, `cams_so2`, `cams_co`, AOD | Same adapter | Optional | Yes (same row set) |
| Meteorology | temperature, RH, wind speed, precipitation, pressure at P | Open-Meteo/POWER plane | Required-ish | Partial: 220 timed POWER rows; forecast path exists; **`wind_direction` = 0 rows — source explicitly or drop, never fabricate** |
| Neighbor stations | nearest value, IDW mean (power 2), distance to nearest reporting station, count within radius, trailing station mean | Alignment/neighbor builder (`buildNeighborFeatures`) | Core spatial signal | **No aligned live series today**; only 1 Class-C station in current window |
| Time | hour-of-day, day-of-year/season, weekend flag | Derived from t | Required | Yes once timestamps exist |
| Land use | urban fraction, road density/proximity, population, elevation | External LULC/roads — **not ingested** | Optional (needed for LUR claims) | **No** — without it expect only urban/rural-bias learning; say so |
| Persistence | latest grid/regional value and trailing change | Derived from grid history | Optional | Partial (grid history short) |

Explicitly **forbidden as features**: target station ID; raw coordinates used
as memorization keys without spatial-block validation; any concurrent target
value at P; future/reanalysis CAMS slots after t; simulated-fallback rows;
`copilot-seeded`/demo/unknown-provenance rows; the target station's own
observation in neighbor aggregates (the aligner already excludes it).

Missing-input behavior must be declared per feature group: no neighbor
stations ⇒ model degrades to CAMS+met and the result carries a limitation and
wider/absent interval; missing CAMS ⇒ `insufficient_inputs` (or a
neighbor-only path only if that path was separately validated). Never
silently zero-fill.

## 8. Method ladder (complexity must be earned on holdout)

1. **Baselines first** (§9).
2. Per-station and regional **linear / quantile calibration of CAMS**
   (MOS-style bias correction) — simplest defensible rung.
3. **IDW / ordinary or universal kriging of CAMS residuals** where station
   density supports it (it does not today).
4. **Gradient boosting / random-forest land-use regression** on CAMS + met +
   neighbor aggregates + land-use covariates, **only under spatial-block
   validation** (trees otherwise memorize station identity and interpolate
   poorly to ungauged points).
5. Optional: spatiotemporal residual models. No deep model without data
   volume that justifies it.

Selection rule: promote the simplest rung whose locked-holdout performance is
not statistically worse than more complex rungs.

## 9. Baselines (identical splits, same alignment)

All four are required in the evaluation report; the reusable implementations
already exist in `pern-ai/app/virtual_sensors/baselines.py`.

1. **Direct CAMS** (`direct_grid`) — raw CAMS PM2.5 at the held-out point;
   the incumbent to beat.
2. **Nearest station** (`nearest_station`) — most recent value from the
   nearest *different* reporting station, with declared max-age/distance.
3. **IDW** (`inverse_distance_weighting`, power 2 default) — distance-weighted
   neighbor mean, target station excluded.
4. **Climatology** — train-only month × hour-of-day (optionally smoothed
   day-of-week) station/regional normal; at ungauged points a train-only
   spatial climatology surface; never fit on test rows. The existing
   `pm10_ratio_climatology` helper is an additional optional rung where a
   legitimate co-pollutant ratio exists.

Persistence (latest observed/grid value) is an optional fifth baseline.
**Today only direct CAMS is computable, and it has no labels to score
against**; nearest/IDW/climatology are reported as `not_evaluable` on the
current plane, never as zero error.

## 10. Target-specific acceptance gate

**Volume gate (unchanged from Stage 1/2, PM2.5-specific):**

- **≥500 eligible aligned pairs AND ≥20 distinct eligible (Class A/B)
  stations**, independently, after quality/unit/averaging exclusions.
- Pairs must span the time periods/seasons the model will claim; a few days
  of one season cannot support an Egypt-wide product.
- The v2 manifest currently reports **0 / 0**; shortfall **500 pairs,
  20 stations**. This gate is not lowered by this brief.

**Validation-design gate:** the combined spatial+temporal split must be
feasible with non-empty train/test and at least ~5 held-out stations with
multiple test times each; otherwise the spatial claim is not testable and
training stops.

**Performance gate (all required):**

1. Beats **direct CAMS** on the locked combined holdout under identical
   conditions: primary metric **MAE** (µg/m³); the paired bootstrap 95% CI
   for `MAE_model − MAE_CAMS` must lie below 0, with a predeclared practical
   margin (suggested ≥5% relative MAE reduction, frozen before test access).
2. Report RMSE and bias (pred−true), bias by concentration bin, station, site
   class, and season; R² only where variance is meaningful.
3. Compared on the same splits to nearest-station, IDW, and climatology; a
   model that beats CAMS but loses badly to IDW in dense regions must say so.
4. No promotion if pooled improvement hides failure at an entire station
   class (e.g. all traffic or all dust-season points).

## 11. Spatial + temporal holdout design

Use `pern-ai/app/virtual_sensors/splits.py` (already implemented and tested):

- **Combined `station_time_holdout`**: test = whole held-out stations **and**
  t ≥ cutoff; train = remaining stations **and** t < cutoff. Rows from
  held-out stations before the cutoff and train stations after it form the
  isolation gap (used by neither side). Invariants asserted by code:
  no station appears on both sides; `max(train t) < min(test t)`.
- **Spatial blocks**: assign stations to folds by geographic block /
  leave-region-out (not random station hashing alone) so neighboring
  stations do not leak the same local field; report per held-out station and
  per site class (urban background / traffic / industrial / rural).
- **Temporal cutoff**: chronological latest window (suggested 20–30% of time
  or an explicit season/year boundary); strict boundary handling moves
  shared-timestamp rows to train. No random row splits on autocorrelated
  hourly data.
- Secondary diagnostics: leave-one-station-out cross-validation for
  stability, and temporal-only holdout at known stations (answers a different
  question — temporal transfer, not ungauged-point estimation).
- Calibration set for uncertainty is a **third**, disjoint split
  (train/calibration/locked-test), never the test set.

## 12. Leakage rules (audit must be written down)

Enforced/checked by `station-alignment.js` and
`app/virtual_sensors/leakage.py` (`check_pair_dataset`):

1. Predictor time ∈ `[targetTime − 60 min, targetTime]` (no future
   predictor; CAMS slot ≤ now; never use future reanalysis as if available).
2. Station-scope predictor whose `stationId` equals the target is excluded;
   neighbor aggregates exclude the target station and target row.
3. No station-ID feature and no tight-coordinate memorization for spatial
   claims unless spatial-block holdout proves generalization.
4. No target-derived feature (same-time target, target lag at P, label
   statistics computed across the split boundary).
5. No simulated-fallback, `is_simulated`, `copilot-seeded`, `demo_readings`,
   or unknown-provenance rows in labels or training features.
6. No grid output used as label (CAMS is predictor/baseline only).
7. Climatology, ratios, scalers, imputers, and hyperparameter selection fit
   on train (and calibration) only; test touched once.
8. Deduplicate `(station_id, observed_at, pollutant)`; the missing unique
   constraint is a known ingestion risk (Stage 2 §10).
9. Unit harmonization uses adapter-declared per-value units; gas conversions
   need T/P and must be documented (matters for co-pollutant features).

## 13. Uncertainty

- Preferred method: **split-conformal intervals** via
  `pern-ai/app/virtual_sensors/uncertainty.py`
  (`SplitConformalUncertainty`, `MIN_CALIBRATION_N = 30`, default nominal
  coverage 0.90, finite-sample qhat from `app.ml.conformal`).
- Calibration set disjoint from train and locked test. Report
  **calibration coverage** and **evaluated holdout coverage separately**
  (the forecast track's cycle-8 lesson: they can diverge sharply).
- Below 30 calibration points the module refuses intervals
  (`insufficient_calibration`, lower/upper null) — do not invent widths.
- Conformal marginal coverage assumes exchangeability; station holdout and
  dust-season shift violate it. Report **per-station and per-season
  coverage**, and treat intervals as not guaranteeing kerbside
  representativeness or systematic dust bias. Group/block conformal is a
  documented future improvement.
- Serving shape follows `EstimateResult.uncertainty`: both bounds or neither,
  interval contains the value, `method`, `calibrated`, `coverage` (target),
  `evaluated_coverage`, `note`.

## 14. Metrics and reporting

Primary MAE/RMSE/bias in µg/m³; residual quantiles via
`metrics.residual_summary`; per-station via `per_group_metrics`; R² guarded
for zero variance. Every number carries n pairs, n stations, time span,
site-class mix, and the manifest snapshot id. Training-set fit is a
diagnostic only. Frontend illustrative R² anchors are explicitly **not**
validation (Inventory §2).

## 15. Artifact and serving interface (target contract; nothing built this wave)

**Artifact bundle** (proposed per-model version directory; current repo only
has `pern-ai/models/model_lab/artifacts/*.joblib` and env-fixed joblibs —
this layout is the W8-facing target, not an existing path):

```
pern-ai/models/virtual_sensors/pm25-spatial/<version>/
  model.joblib            # fitted estimator (or .txt for linear)
  feature_schema.json     # name, source key, unit, required/optional, lag/window, transform
  preprocessing.json      # unit canonicalization, imputation, scaling, clamping, missing policy
  calibration.json        # conformal qhat, n_cal, coverage target, method
  eval_report.json        # split meta, baselines, metrics, per-station residuals, coverage
  dataset_ref.json        # manifest path, snapshot id, pairs sha256, row count, window
  model_card.md
  artifact.sha256
```

**Registry** (`model_registry`, currently 0 rows): `id='pm25-spatial'`,
`model_type='virtual_sensor_spatial'`, `target_variable='pm25'`, integer
`version`, `artifact_path`, `training_dataset_hash` (= manifest pairs
sha256), `metrics` JSONB, `status='candidate'`, `champion=false`. Rows are
written only through the promotion path
(`model-registry-service.js` criteria: target, version, artifact, dataset
hash, metrics, `validated_pending_deployment`, not champion). This brief
does **not** authorize a registry write.

**Serving envelope**: `services/estimate-result.js` `predictNow({...})` with
`model_id:'pm25-spatial'`, `model_version`, `target:'pm25'`,
`unit:'ug/m3'`, `kind:'ml_spatial_estimate'`, finite `value`, conformal
`uncertainty`, `eligibility`, `limitations[]`, `sources[]`, `provenance`,
`deployment_status`. Non-ok statuses (`insufficient_inputs`,
`model_unavailable`, `ineligible_location`, `inference_failed`, …) carry
`value=null` and a reason — never a suppressed fake number. W8 owns the
multi-model serving route; this model must adapt to it rather than create a
parallel path.

**Reusable code (already present, do not duplicate)**:
`app/virtual_sensors/{splits,baselines,metrics,leakage}.py`,
`app/virtual_sensors/uncertainty.py`, `app/virtual_sensors/drift.py`
(PSI/feature + prediction drift; zero production callers today).

## 16. Model card requirements (mandatory before any promotion)

1. Model id/version, type (`spatial_estimation`), exact target, unit,
   averaging period (or explicit "undeclared" limitation).
2. Intended use, out-of-scope uses, Egypt geographic + site-class validity
   domain, and the holdout geography actually tested.
3. Training/validation data: manifest snapshot id, pairs sha256, n pairs,
   n stations, window, per-source provenance, exclusions, quality classes.
4. Feature schema with inference-time availability and missing-input policy.
5. Algorithm, hyperparameters, seeds, software/code commit, one-command
   reproduction from the manifest.
6. Baseline comparison table (direct CAMS, nearest, IDW, climatology) on
   identical splits with Δ and confidence intervals.
7. Split protocol: cutoff, held-out stations/blocks, isolation gap,
   calibration split; per-station/per-class/per-season residual tables/plots.
8. Uncertainty method, calibration n, target vs evaluated coverage,
   subgroup coverage.
9. Leakage audit result (`check_pair_dataset` + manual items §12).
10. Known limitations: representativeness/kerbside, dust seasons, sparse
    network, short history, undeclared averaging, no land-use covariates,
    grid latency/reanalysis distinction.
11. Drift/retraining triggers (PSI/CUSUM thresholds to be frozen at
    promotion), attribution (OpenAQ/AirNow US Public Domain,
    Sensor.Community CC, CAMS via Open-Meteo), and deployment status
    (`candidate`/`research`, never self-declared `deployed`).

## 17. Exact blockers and re-entry conditions

Missing today (exact):

1. **500 eligible pairs** (have 0 eligible; 2 raw Class-C pairs excluded).
2. **20 eligible stations** (have 0 eligible; 1 Class-C raw station;
   1 Class-A station whose labels are time-incompatible).
3. **Historical grid predictors for 2025-02→03** (CAMS/ERA5/OM archive
   alignment) OR accumulation of current-window Class-A labels over time.
4. Station-registry wiring into ingestion (`environmental_stations` is
   0 rows; service/migration 0004 ready but no writer).
5. Declared averaging periods and resolved unit/averaging compatibility.
6. Land-use/road covariates for any LUR rung; neighbor-station live series.

Re-entry: a v3 (or later) manifest showing ≥500 A/B pairs across ≥20 stations
with spatial+ temporal holdout feasibility, historical predictor alignment
(or a current label window overlapping the grid window), and a clean leakage
audit. Then execute `arena/prompts/PM25_SPATIAL.md`; until then the correct
Arena result is **BLOCKED / DATA_INSUFFICIENT**.

## 18. Evidence index

- `docs/phase11/PHASE_11_STAGE_2_REPORT.md` §§4, 6, 10, 12
- `docs/phase11/data/manifests/pm25-manifest-v2.json` (+ `pm25-pairs-v2.jsonl`, empty; sha256 `e3b0c442…b855`)
- `docs/phase11/data/acquisition/PM25_DATA_READINESS.md`
- `docs/phase11/data/pm25-manifest.json` + `pm25-pairs.jsonl` (Stage-1 immutable, 2 pairs)
- `docs/phase11/arena/PM25_SPATIAL_MODEL_BRIEF.md`, `PM25_ARENA_PROMPT.md`
- `docs/phase11/VIRTUAL_SENSOR_INVENTORY.md` §§5, 7–8, 11
- `docs/phase11/track-c-full.md` §3.1 (PM2.5), §6
- `docs/phase11/track-b-data.md` §§1.2, 2.2, 3.2
- `docs/phase11/data/acquisition/STATION_ALIGNMENT_SPEC.md`
- `pern-backend/services/station-alignment.js`, `services/estimate-result.js`, `services/model-registry-service.js`
- `pern-ai/app/virtual_sensors/{splits,baselines,metrics,leakage,uncertainty,drift}.py`
- W5 Stage-3 read-only DB verification probe (SELECT only, 2026-12-30): 1,923 `external_readings`; 717 OpenAQ PM2.5 rows at station 1621200, 2025-02-02→2025-03-03T23:00Z; 94 trusted timed CAMS PM2.5 rows; `model_registry`=0, `environmental_stations`=0.
