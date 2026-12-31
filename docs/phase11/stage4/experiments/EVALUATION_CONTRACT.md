# W8 — Unified Experiment Evaluation Contract

**Phase 11 · Stage 4 · Evaluation & Model Intelligence contracts**
Date: 2026-12-31 · Owner: W8 (docs + optional pure helper)
Status: **Contract frozen for orchestrator integration. No route, UI, DB
migration, or shared service is changed by this document.**

Reference implementation:
`pern-ai/app/virtual_sensors/report.py::build_experiment_report`
(schema `1.0`; tests `pern-ai/tests/test_p11_s4_report.py`, 14 tests).

This contract defines the **single JSON shape** for a per-model (and per-study)
evaluation report across Phase 11 virtual sensors. It is the evaluation-side
counterpart of `MODEL_INTELLIGENCE_CONTRACT.md` and the data that later feeds
the Model Intelligence drawer.

---

## 1. Purpose and scope

One report answers, for one experiment/dataset:

1. **What data** was used — dataset id, `n`, stations, period, target/unit,
   checksums and provenance.
2. **How it was split** — temporal / station / combined holdout, counts,
   cutoff, isolation gap, invariants.
3. **What was compared** — `baselines[]` and `candidates[]`, each with the
   same five metrics `MAE / RMSE / bias / R²` and optional artifact/uncertainty.
4. **Where the errors sit** — residual quantiles, diurnal profile, subgroup
   (per-station / site-class / concentration-bin) metrics.
5. **Whether the evaluation is trustworthy** — leakage audit, independent
   uncertainty coverage, artifact checksums.
6. **What was decided** — a generic, **pre-registered-criteria** acceptance
   object plus optional human approval.

The contract covers two report *kinds* with the same schema:

- **Promotion / validation reports** (`experiment_kind` e.g.
  `station_time_holdout`) for a canonical `vs-*` model key. These require the
  full evidence set before any registry promotion.
- **Exploratory study reports** (e.g. `temporal_bias_study`, the Cairo study).
  `model_key` may be `null`; the report is **research evidence only**, never a
  production model and never a `model_registry` row.

### Non-goals for W8

- No evaluation route/endpoint, no UI, no DB writes, no registry promotion.
- No change to the orchestrator-owned Cairo study files
  (`experiments/pm25_cairo_temporal/run_study.py`,
  `stage4/experiments/pm25-cairo-temporal-bias-study/{results.json,REPORT.md}`).
  This contract **maps** those results; it does not regenerate them.
- No universal numeric thresholds (see §3).

---

## 2. Reuse of the W5/W6 evaluation core

The report is an assembly layer over the existing, tested modules — it does
**not** reimplement their math:

| Report section | Source module |
|---|---|
| `metrics.{mae,rmse,bias,r2,n}` | `virtual_sensors/metrics.py` (`mae`, `rmse`, `bias`, `r2`) |
| `residual` quantiles | `metrics.residual_summary` |
| `subgroups.*` | `metrics.per_group_metrics` |
| split counts / invariants | `virtual_sensors/splits.py` (`temporal_holdout`, `station_holdout`, `station_time_holdout`) |
| `leakage` | `virtual_sensors/leakage.py::check_pair_dataset` |
| `uncertainty` coverage | `virtual_sensors/uncertainty.py` (`SplitConformalUncertainty.evaluate_coverage`, `empirical_coverage`) |
| drift (later, post-report) | `virtual_sensors/drift.py` — not part of a static experiment report |

`report.py` adds only: result normalisation (predictions **or** precomputed
metric blocks), comparison deltas, diurnal grouping, JSON-safe coercion, and
the threshold-free acceptance engine.

---

## 3. The one rule about thresholds: there are no universal thresholds

This contract deliberately defines **no global pass numbers**. Acceptance
criteria are **per track and pre-registered before test access**, because the
gates differ by target, data plane and claim:

- The PM2.5 **spatial** track has a specific volume gate — **≥500 eligible
  A/B pairs AND ≥20 stations** — plus a predeclared practical margin
  (the PM2.5 brief suggests ≥5% relative MAE reduction with a paired bootstrap
  CI below zero). That gate is **track-specific**, not a schema default.
- A **single-station temporal study** (Cairo) cannot even evaluate the
  500/20 spatial gate; applying it would be a category error.
- Water/soil/radiation tracks use target-appropriate independent-reference
  holdouts and baseline superiority, not the air-quality pair gate.

Therefore:

- `build_experiment_report()` contains **no numeric gate constants**.
- With no `acceptance_criteria`, the decision is always `not_evaluated`.
- A criterion the helper cannot evaluate from supplied evidence yields
  `passed: null` → overall `inconclusive`, never an automatic pass.
- A machine pre-check is **not** promotion. Final acceptance and registry
  promotion remain human/governance actions (W1 service + approver).

---

## 4. Schema `1.0` — top-level structure

```jsonc
{
  "schema_version": "1.0",
  "report_id": "string — stable id of this report (defaults to experiment_id)",
  "experiment_id": "string — stable study/experiment id",
  "model_key": "vs-pm25-spatial | null (null for non-promotion studies)",
  "experiment_kind": "holdout_comparison | temporal_bias_study | station_holdout | station_time_holdout | ...",
  "generated_at": "ISO-8601 supplied by the caller; the helper reads no clock",

  "dataset":   { /* §5 */ },
  "holdout":   { /* §6 */ },

  "baselines":  [ /* ResultReport §7 */ ],
  "candidates": [ /* ResultReport §7 */ ],
  "primary_result": "name of the result residual/diurnal/subgroups describe",
  "comparison": { /* §8 */ },

  "residual":   { /* §9 */ } | null,
  "diurnal":    [ /* §9 */ ] | null,
  "subgroups":  { /* §9 */ },

  "uncertainty": { /* §10 */ } | null,
  "leakage":     { /* §11 */ } | null,
  "artifacts":   [ /* §12 */ ],
  "diagnostics": { /* optional free-form study diagnostics */ } | null,

  "acceptance": { /* §13 */ },
  "provenance": { "generator": "...report.build_experiment_report",
                  "schema_version": "1.0", "code_version": { } | null },
  "notes": ["..."]
}
```

**Null semantics (non-negotiable):** `null` / `{}` means *not evaluated or not
available*, never zero. A metric that could not be computed is `null`; an
empty subgroup map is `{}`; an absent leakage audit is `leakage: null` (not
`{ok:true}`).

The document is strict-JSON safe: non-finite floats are serialised as `null`
and NumPy values are coerced. `json.dumps(report, allow_nan=False)` must
succeed.

---

## 5. `dataset`

| Field | Type | Meaning |
|---|---|---|
| `dataset_id` | string | Immutable dataset snapshot id, e.g. `pm25-cairo-2025-v1` |
| `n` | integer \| null | **Total aligned rows in the experiment dataset** (not the test count). When `y_true` is test-only, pass `n` explicitly via `dataset`. |
| `n_stations` | integer \| null | Distinct stations represented |
| `stations` | string[] | Station ids (may be `[]` for gridded-only studies) |
| `period` | `{start,end,field}` \| null | Observed-time coverage; `field` names the time column (`observed_at`, `ts`, …) |
| `target` | `{name,unit,averaging?}` | Target variable and **declared unit/averaging** |
| `checksum` | string \| null | Dataset manifest/JSONL sha256 (or manifest checksum reference) |
| `files` | object | Optional `{filename: sha256}` map from the dataset manifest |
| `provenance` | string/object | Sources, quality classes, exclusions, simulated/seeded exclusion statement |
| `eligible_pairs`, `eligible_stations`, `gate_pairs`, `gate_stations` | integer | Optional gate accounting for air tracks (the portfolio readiness source) |

`n` (dataset size) differs deliberately from `metrics.n` (finite paired points
actually scored, usually the locked test slice) and from
`holdout.test_n` (rows assigned to test before non-finite filtering).

---

## 6. `holdout`

The helper accepts a `splits.Split` object or a plain dict. A normalised
Split-derived object contains:

| Field | Meaning |
|---|---|
| `method` | `temporal` \| `station` \| `station_time` |
| `train_n`, `test_n` | Positional split sizes |
| `calibration_n` | Third disjoint calibration slice size (conformal); `null` if none |
| `isolation_gap_n` | Rows belonging to neither side in combined station+time splits |
| `cutoff` | Exclusive temporal boundary (from `Split.meta.cutoff`) |
| `test_stations` | Held-out station ids (station / combined modes) |
| `seed` | Deterministic station-ordering seed |
| `time_field`, `station_field` | Fields used |
| `invariants` | Optional `{no_station_overlap, temporal_ordering}` booleans recorded by the runner |
| `meta` | The original `Split.meta` |

A dict passed by a runner may additionally carry `implementation` (e.g. the
Cairo study's inline 70/30 cut) and period arrays. The contract requires the
split to be **chronological and/or whole-station — never random row splits on
autocorrelated data** — and requires the two invariants to hold for any
spatial/temporal claim.

---

## 7. `baselines[]` and `candidates[]` — `ResultReport`

Each entry has the same shape; only `role` differs (`"baseline"` vs
`"candidate"`):

```jsonc
{
  "name": "raw_cams_pm25",          // unique within the report
  "role": "baseline",
  "kind": "grid_direct | nearest_station | idw | climatology | bias_correction | ml | formula | ...",
  "model_id": null,                 // registry id when a version exists
  "model_version": null,
  "deployment_status": null,        // research|experimental|validated_pending_deployment|canary|deployed|degraded|rejected|retired
  "fit_scope": "train_only | train+calib | none",
  "parameters": { },                // optional fitted constants / hyperparameters (e.g. bias shift)
  "metrics": { "n": 216, "mae": 16.547, "rmse": 24.428, "bias": -14.459, "r2": -0.1487 },
  "artifact": { "path": "...", "sha256": "<64 hex>", "format": "onnx|skops|joblib|formula_js" } | null,
  "uncertainty": { /* §10 per-result */ } | null,
  "notes": []
}
```

`metrics` is always the five-key block; unavailable values are `null`
(`R²` is also `null` when truth variance is zero — the degenerate guard).

**Two input modes** (matching what studies can actually persist):

1. **Predictions available** — pass an array-like (or
   `{"predictions": [...]}`) aligned with `y_true`; the helper computes
   metrics and the primary residual/diurnal/subgroups.
2. **Only aggregate metrics available** — pass
   `{"metrics": {...}}`; the block is normalised and passed through. This is
   how the already-run Cairo `results.json` maps in. Prediction-only sections
   stay `null`/`{}` — they are **not** back-filled.

Baselines are first-class and mandatory for any promotion claim: direct grid
(CAMS), nearest station, IDW, train-only ratio climatology, persistence, or
the incumbent formula as appropriate. A candidate is never reported without
the baseline it must beat on the **same locked split**.

---

## 8. `comparison`

The helper computes, for every candidate versus the primary baseline
(default: first `baselines[]` entry):

```jsonc
{
  "candidate": "random_forest",
  "baseline": "raw_cams_pm25",
  "mae":  { "candidate": 13.866, "baseline": 16.547, "absolute": -2.681,
            "relative": 0.1620, "improves": true },
  "rmse": { "...": "same shape; relative = (base-cand)/base for error metrics" },
  "bias": { "candidate": -3.342, "baseline": -14.459, "absolute": 11.117 },
  "r2":   { "candidate": 0.1827, "baseline": -0.1487, "absolute": 0.3314,
            "relative": 2.2286, "improves": true }
}
```

`relative` is a **fraction** (0.162 = 16.2%). For error metrics lower is
better; for R² higher is better. `relative` is `null` when the denominator is
zero/non-positive rather than producing a misleading ratio. These deltas are
the source for the portfolio table's "baseline delta" column.

---

## 9. `residual`, `diurnal`, `subgroups`

These describe the **primary result** (first candidate, else first baseline;
override with `primary_result`) and are computed only when its predictions
are supplied.

**`residual`** — `residual_summary(y, p)` where residual = `pred - true`:

```json
{ "n": 216, "mean": 0.0, "std": 0.0, "mae": 0.0, "rmse": 0.0,
  "quantiles": { "min": null, "q05": null, "q25": null, "median": null,
                 "q75": null, "q95": null, "max": null } }
```

**`diurnal`** — one bucket per observed hour present (0–23), derived from
`timestamps`/`hours`:

```json
[ { "hour": 14, "n": 9, "mae": 0.0, "rmse": 0.0, "bias": 0.0 } ]
```

**`subgroups`** — keyed by dimension; `station` is added automatically from
`groups`, and extra dimensions (site class, concentration bin, season,
region) are passed via `subgroup_dimensions`:

```json
{ "station": { "1621200": { "n": 216, "mae": 0.0, "rmse": 0.0, "bias": 0.0, "r2": 0.0 } },
  "site_class": { "traffic": { "...": "..." } } }
```

A promotion report must show that pooled improvement does **not** hide failure
of an entire station class or concentration bin (PM2.5 brief §10.4).

---

## 10. `uncertainty`

Independent **evaluation-set** coverage, never calibration-set coverage
(which is optimistic by construction). Pass the output of
`SplitConformalUncertainty.evaluate_coverage(X_eval, y_eval)`:

```json
{ "result": "random_forest",
  "method": "split_conformal",
  "status": "ok | insufficient_calibration | insufficient_data",
  "coverage_target": 0.90,
  "empirical_coverage": 0.0,
  "calibration_n": 412,
  "n": 216,
  "mean_width": 0.0,
  "note": "Marginal coverage under exchangeability; not a per-reading probability." }
```

Rules carried from `uncertainty.py`:

- `calibration_n < 30` ⇒ `status="insufficient_calibration"`, no interval;
  the report records `empirical_coverage: null`.
- Calibration, train and locked-test are **three disjoint slices**.
- The frontend heuristic formula `conf()` percentage is **not** coverage and
  must never be merged with this object.
- Per-result uncertainty may also be attached inside a `ResultReport`.

---

## 11. `leakage`

Pass the full dict from `leakage.check_pair_dataset(...)`. The report adds
`passed` (= the module's `ok`). The four flags are:

- `future_features` — feature timestamp after target time;
- `same_station_both_sides` — target station supplies features / station in
  both splits (spatial mode);
- `target_derived_features` — feature name is/derived from the target;
- `duplicate_station_time` — repeated `(station, time)` pairs.

A `null` leakage section means the audit was **not run**; it is not a pass.
For spatial tracks the runner should also record the split invariants
(`assert_no_station_overlap`, `assert_no_temporal_leakage`) in `holdout`.

---

## 12. `artifacts` and checksums

```json
[ { "role": "model_bundle | dataset_manifest | calibration_profile | report_prediction_dump",
    "path": "virtual_sensors/vs-pm25-spatial/3/model.onnx",
    "sha256": "<64 hex>",
    "format": "onnx | skops | joblib | formula_js | json",
    "result": "random_forest" } ]
```

- A registry-bound version **must** carry the loadable artifact sha256 (and
  the future `bundle_manifest_sha256`); the loader pins it against
  `model_registry.artifact_sha256` (architecture §2.5).
- A study with no deployable artifact (Cairo) has `artifacts: []`. The
  dataset itself is checksummed under `dataset.checksum` / `dataset.files`.
- If per-row predictions are persisted to enable residual/diurnal rebuilds,
  store them as a separate checksummed file and reference it here — the
  report JSON itself stays summary-sized.

---

## 13. `acceptance`

```jsonc
{
  "decision": "accepted | rejected | inconclusive | not_evaluated",
  "decision_source": "automated_precheck | human | caller_supplied | none",
  "criteria": { "criteria_id": "pm25-spatial-v1", "version": "1",
                "source": "docs/phase11/model_portfolio/models/pm25-spatial/MODEL_SPECIFICATION.md#10",
                "pre_registered": true },
  "checks": [
    { "id": "beats_cams_mae", "type": "relative_improvement", "required": true,
      "passed": true, "actual": { "relative": 0.162 }, "expected": { "min_relative": 0.05 } }
  ],
  "blocking_failures": [],
  "inconclusive_checks": [],
  "human_approval": null,
  "notes": []
}
```

Decision precedence: any **required** check `false` → `rejected`; otherwise
any required check `null` (evidence missing) → `inconclusive`; all required
`true` → `accepted`; no criteria → `not_evaluated`. A supplied
`human_approval: {decision, approved_by, approved_at, rationale}` with
`accepted|rejected` overrides the machine pre-check and sets
`decision_source="human"`.

### Generic rule catalog (implemented in `report.py`)

| `type` | Key fields | Evaluates |
|---|---|---|
| `leakage_clean` | — | `leakage.passed`; `null` if no audit |
| `min_counts` | `min_n`, `min_stations`, `n_field` | `dataset.n` / `dataset.n_stations` |
| `metric_compare` | `result`, `metric`, `op`, `value`, `absolute` | one metric vs a constant (`op` ∈ `<= >= < > ==`) |
| `relative_improvement` | `candidate`, `baseline`, `metric`, `min_relative`, optional `delta_ci95_high` | relative gain; optional caller-supplied paired-bootstrap CI upper bound `< 0` |
| `coverage_range` | `target`, `tolerance` (or `min/max_coverage`) | `uncertainty.empirical_coverage` |
| `fact_threshold` | `fact`, `op`, `value` against the `facts` mapping | caller-computed facts (worst-group MAE, …) |
| `custom` | caller supplies `passed/actual/expected/detail` | precomputed governance result, embedded verbatim |

Unknown rule types return `passed: null` ("unsupported rule type") — they
never auto-pass. The helper does **not** evaluate expression strings.

---

## 14. Producing a report

### 14.1 With predictions (future full study / promotion)

```python
from app.virtual_sensors import splits, leakage
from app.virtual_sensors.uncertainty import SplitConformalUncertainty
from app.virtual_sensors.report import build_experiment_report

split = splits.station_time_holdout(rows, test_frac=0.3, seed=7)
test = [rows[i] for i in split.test]
y = [r["target"] for r in test]

leak = leakage.check_pair_dataset(rows, spatial=True, time_field="ts")
cov = conformal.evaluate_coverage(X_eval, y_eval)   # third, disjoint slice

report = build_experiment_report(
    experiment_id="vs-pm25-spatial-locked-v1",
    dataset_id="pm25-egypt-v3",
    model_key="vs-pm25-spatial",
    experiment_kind="station_time_holdout",
    generated_at="2026-12-31T12:00:00+00:00",   # caller supplies clock
    y_true=y,
    baselines={"direct_cams": cams_pred, "idw": idw_pred},
    candidates={"ridge": ridge_pred},
    holdout=split, groups=[r["station_id"] for r in test],
    timestamps=[r["ts"] for r in test],
    subgroup_dimensions={"site_class": site_class},
    leakage_result=leak, uncertainty=cov,
    artifacts=[{"role": "model_bundle", "path": "...", "sha256": "..."}],
    acceptance_criteria=PM25_CRITERIA,          # track-specific, pre-registered
    code_version={"git_commit": "...", "dirty": False},
)
```

### 14.2 From an existing metrics-only study (Cairo today)

Pass `{"metrics": {...}}` blocks and a dataset/holdout descriptor; prediction-
only sections remain null. This is the mapping used in §15.

---

## 15. How the Cairo temporal study maps in

**Source (already produced by the orchestrator, read-only for W8):**

- Dataset snapshot: `docs/phase11/stage4/data/pm25-cairo-2025/`
  (`labels.jsonl` 717, `pairs.jsonl` 717, `predictors.json`, `manifest.json`).
- Study: `docs/phase11/stage4/experiments/pm25-cairo-temporal-bias-study/`
  (`results.json`, `REPORT.md`, runner `pern-ai/experiments/pm25_cairo_temporal/run_study.py`).

### 15.1 Verified facts at contract freeze

- `dataset_id = pm25-cairo-2025-v1`; **717** labels = **717** aligned pairs,
  0 unmatched; one station **1621200 "Cairo"**
  (30.04147, 31.23289, OpenAQ/AirNow **Class A**).
- Window **2025-02-02T00:00:00Z → 2025-03-03T23:00:00Z** (hourly).
- Chronological **501 train / 216 test** cut:
  train `2025-02-02T00:00 → 2025-02-22T20:00`,
  test `2025-02-22T21:00 → 2025-03-03T23:00`.
- Manifest file checksums:
  `labels.jsonl 2157e32e8f9388170274a19136757bd16bbb8b3d3e099a42293df16fe14e28fc`,
  `predictors.json ad651bdc2ee66cf493f0ee33d52c6dee9a37708f6b2c784886dbcafc4383a124`,
  `pairs.jsonl 732474971bfe4c2f3db3e7ae9a315a1c87cc79f2aac02677da25e90e158e64aa`.

Test metrics as published (rounded in `results.json`):

| Approach | role | n | MAE | RMSE | bias | R² |
|---|---|---:|---:|---:|---:|---:|
| Raw CAMS PM2.5 | baseline `raw_cams_pm25` | 216 | 16.547 | 24.428 | −14.459 | −0.1487 |
| Mean-bias corrected | baseline `mean_bias_corrected` | 216 | 15.558 | 19.887 | +2.803 | +0.2386 |
| Ridge | candidate `ridge` | 216 | 16.203 | 21.169 | +2.687 | +0.1373 |
| Random forest | candidate `random_forest` | 216 | 13.866 | 20.604 | −3.342 | +0.1827 |

Train mean-bias shift `mean_bias_shift_ugm3 = 17.263` (a fitted parameter).
Published diagnostics: daily MAE for raw CAMS and RF, and RF top-10 feature
importances (top: `pm10 0.3357`, `wind_v 0.2659`, `pm2_5 0.0946`).

### 15.2 Field mapping

| Cairo source | Unified report field |
|---|---|
| `study_id` | `experiment_id` / `report_id` |
| — (contract constant) | `model_key = null`, `experiment_kind = "temporal_bias_study"` |
| `generated_at` | `generated_at` (passed through) |
| `dataset_id` | `dataset.dataset_id` |
| `counts.aligned_pairs` (717) | `dataset.n` |
| `station_id` + manifest `stations[]` | `dataset.stations`, `dataset.n_stations = 1` |
| `counts.train_period[0]` → `counts.test_period[1]` | `dataset.period.{start,end}` (`field="observed_at"`) |
| manifest `target` | `dataset.target` (`pm25`, `ug/m3`, `1h`) |
| manifest `files` | `dataset.files` (checksums) |
| `counts.train/test` + periods | `holdout.{train_n,test_n,train_period,test_period}` with `method="temporal"` and `implementation` note |
| `baselines.raw_cams_pm25` | `baselines[name=raw_cams_pm25].metrics` (`kind="grid_direct"`) |
| `baselines.mean_bias_corrected` (+ shift) | `baselines[name=mean_bias_corrected]`, `parameters.mean_bias_shift_ugm3` |
| `models.ridge`, `models.random_forest` | `candidates[]` with `kind="ml"` |
| `diagnostics` | top-level `diagnostics` (verbatim passthrough) |
| — (not produced) | `residual`, `diurnal`, `subgroups`, `uncertainty`, `leakage`, `artifacts` → `null`/`{}`/`[]` |
| — (no formal decision record) | `acceptance.decision = "not_evaluated"` (see §15.4) |

The raw CAMS baseline prediction is `pairs.jsonl[].features.pm2_5`; truth is
`target_pm25_ugm3`; time is `observed_at` (predictor time
`features`/`predictor_time` is the matching Open-Meteo hour). A future
prediction-persisting runner can therefore rebuild residual/diurnal/subgroups
directly from `pairs.jsonl` + saved predictions.

### 15.3 What the helper computes from those published metrics

Using the precomputed-metrics path, `comparison.deltas` versus
`raw_cams_pm25` yields (full precision before display rounding):

- **Random forest:** MAE 13.866 vs 16.547 → **−2.681 absolute, ≈16.2%
  relative improvement**; RMSE ≈15.7% improvement; R² −0.149 → +0.183.
- **Ridge:** MAE ≈2.1% improvement; RMSE ≈13.3% improvement.
- **Mean-bias correction:** MAE ≈6.0% improvement; RMSE ≈18.6% improvement.

These are descriptive deltas on one locked chronological slice.

### 15.4 Acceptance mapping — deliberately `not_evaluated`

The study's own REPORT.md states an *interpretation rule* ("improvement is
accepted only if a correction lowers test MAE/RMSE versus raw CAMS; R² alone
is not evidence"), but the persisted study contains **no pre-registered
margin, no paired confidence interval, no leakage audit, no conformal
coverage, and no human decision**. The contract therefore maps it to
`acceptance.decision = "not_evaluated"` and records the comparison facts in
`comparison`/`diagnostics`. It must **not** be auto-labelled `accepted` by
the report schema. If the study owner later records a decision, it is added
as `acceptance` (criteria + checks or `human_approval`) without altering the
underlying metrics.

### 15.5 Claim boundary (must travel with every reuse of these numbers)

- **One monitor, one ~30-day Feb–Mar 2025 window.** This is local
  *temporal* bias correction of a grid product; it is **not spatial
  validation** and says nothing about unmonitored Cairo locations.
- The full `vs-pm25-spatial` gate (**≥500 eligible A/B pairs and ≥20
  stations**) remains **unmet** (1 station; the 717 labels are one monitor).
- CAMS is both the baseline and a predictor source; the correction is
  dependent on that product and window. Seasonal/dust-season transfer is
  untested.
- **No artifact is promoted and no `model_registry` row is created.** The
  study is research evidence that may inform a future spatial track; it is
  not that track's model.
- The study's inline `metrics()` and 70/30 index cut pre-date direct use of
  the W5 helpers. They are numerically equivalent in intent (hourly
  timestamps are unique, so the strict-boundary rule in
  `temporal_holdout` changes nothing here), but future studies should call
  `splits`/`metrics`/`leakage`/`uncertainty` and this report builder rather
  than duplicate them. W8 does not modify the already-run orchestrator
  script or its outputs.

---

## 16. Storage, immutability and lifecycle

- Machine report: `docs/phase11/stage4/experiments/<track-or-study>/<experiment_id>.report.json`.
  Human narrative sits beside it as `.md`. The existing Cairo
  `results.json`/`REPORT.md` names are preserved; an eventual unified
  `evaluation-report.json` is an **additive** orchestrator step, not a W8
  file.
- Reports are **immutable evidence**. A re-run with changed data/split gets a
  new `experiment_id`/`report_id` (or new schema-compatible version); do not
  overwrite an accepted report.
- The report is summary-sized. Persist large prediction/residual arrays as
  checksummed artifacts referenced from `artifacts[]`.
- Registry bridge (later): a promoted version's `model_registry.metrics`
  JSONB should store the canonical five-key block (and reference the report
  id); `artifact_sha256`/`bundle_manifest_sha256` carry integrity. The report
  itself remains the richer evidence record (leakage, coverage, subgroups,
  acceptance).
- Schema evolution is additive: new optional keys/minor versions only;
  consumers ignore unknown keys. A breaking change increments
  `schema_version` to `2.0`.

---

## 17. Conformance checklist for a future study runner

- [ ] Real aligned data only; no synthetic/seeded/demo rows in a production
      evidence report (synthetic fixtures are test-only and labelled).
- [ ] Chronological and/or whole-station split via `splits.py`; invariants
      recorded; test touched once.
- [ ] All required baselines scored on the identical locked split.
- [ ] `leakage.check_pair_dataset` run and embedded; target station excluded
      from neighbour features.
- [ ] Calibration is a disjoint third slice; coverage evaluated on test.
- [ ] Residual/diurnal/subgroups computed when predictions are persisted.
- [ ] Dataset + artifact checksums present.
- [ ] Track-specific criteria pre-registered before test access; decision
      recorded by the generic engine or a human — never a hardcoded global
      threshold.
- [ ] `json.dumps(report, allow_nan=False)` succeeds; report validates against
      this schema.
