# Arena Brief — `pm25-spatial` (PM2.5 Spatial Estimation)

Date: 2026-12-30 · Stage 3 W5 · Companion prompt:
`docs/phase11/arena/prompts/PM25_SPATIAL.md`.
Supersedes nothing: the Stage-1 `arena/PM25_SPATIAL_MODEL_BRIEF.md` remains
valid as the process template; this file carries the Stage-3 portfolio
contract and the latest real counts.

## Status: **DATA_INSUFFICIENT / BLOCKED — do not train on current data**

The Arena run's first required action is a data gate. If the gate is unmet
(it is, per §2), the only accepted output is an honest
`BLOCKED / DATA_INSUFFICIENT` result with exact counts and missing data.
**No synthetic labels. No grid-as-truth. No registry writes.**

## 1. Identity

- **model_id:** `pm25-spatial` (alias `vs-pm25-spatial`).
- **Target / units:** PM2.5 mass concentration, **µg/m³**, at a point with
  no PM2.5 monitor; hourly slot (reference averaging period undeclared —
  must be resolved from provider metadata, never assumed).
- **Type:** **`spatial_estimation`** — distinct from `grid_bias_correction`
  (correcting the CAMS cell to a co-located station) and from
  `sensor_calibration` (correcting a specific low-cost device from co-located
  reference pairs). A CAMS-calibration rung may sit inside this model, but
  the product claim is estimation at unmonitored points.
- **Intended use:** background/area PM2.5 exposure estimation, virtual-sensor
  cards, network gap-fill. Not kerbside truth, not forecasting, not device
  calibration.
- **Egypt scope:** Egypt-first, Greater Cairo initial AOI; Egypt has only
  **4 OpenAQ PM2.5 stations** (2 Class A AirNow, 2 Class C AirGradient),
  only `1621200` has PERN rows; WAQI token absent; Sensor.Community live
  Cairo bbox = 0. Dust-season and urban-gradient limitations apply.

## 2. Real current data counts (2026-12-30)

| Item | Count |
|---|---:|
| Class-A PM2.5 labels (station 1621200, 2025-02-02→03-03Z) | **717 / 1 station / 0 aligned** |
| Class-C SC station 92531 current-window rows (29 timed) | 291 finite; 26 targets at manifest build |
| v2 manifest raw aligned pairs / **eligible pairs** | 2 / **0** |
| Eligible stations (v2) | **0** (1 raw Class C) |
| Trusted timed CAMS/OM PM2.5 predictor rows | **94** (of 228 `sentinel_5p`; 220 timed) |
| Other grid raw rows | cams 96, waqi 114 (both `observed_at` null) |
| `external_readings` total (W5 probe / Stage-2 final / v2 scan) | 1,923 / 1,917 / 1,200 |
| `model_registry` / `environmental_stations` rows | **0 / 0** |

The 717 labels cannot align: **2025-02/03 labels vs 2026-11/12 grid
predictors** → zero time overlap. Full provenance and exclusions:
[`DATA_READINESS.md`](./DATA_READINESS.md) and
`docs/phase11/data/manifests/pm25-manifest-v2.json`.

## 3. Predictor identity

The grid is **CAMS via Open-Meteo AQ** (`sentinel5p-source.js`,
`pm2_5→pm25` µg/m³), **not** Sentinel-5P/TROPOMI. Simulated-fallback rows are
excluded. CAMS is predictor and baseline, never truth.

## 4. Proposed inference-time features

CAMS PM2.5 (+ optional co-pollutants/AOD) at P; temperature/RH/wind
speed/precip/pressure (wind **direction** absent — source or drop); neighbor
station aggregates (nearest, IDW, distance/count, trailing mean — target
station excluded); hour/day-of-year/season; optional land-use/road covariates
(**not ingested** — claims limited without them). Banned: station ID,
memorized raw coordinates under weak validation, concurrent target, future
CAMS, simulated/seeded/unknown rows. Missing inputs degrade explicitly
(CAMS-only or `insufficient_inputs`), never zero-fill.

## 5. Baselines (identical splits; all four reported)

1. **Direct CAMS** (`baselines.direct_grid`) — incumbent to beat.
2. **Nearest station** (`nearest_station`, declared max age/distance).
3. **IDW** (`inverse_distance_weighting`, power 2).
4. **Climatology** — train-only month×hour regional/station normal; optional
   PM-ratio climatology.

Persistence optional. Today only direct CAMS is computable and it has no
labels to score; the others are `not_evaluable`, not zero.

## 6. Gate (target-specific, PM2.5)

- **≥500 eligible A/B aligned pairs AND ≥20 distinct eligible stations**
  (unchanged; current 0/0; shortfall 500/20).
- Combined holdout must be feasible (several held-out stations with repeated
  test times); otherwise the spatial claim is untestable.
- Performance: beat direct CAMS on locked combined holdout — primary MAE,
  paired-bootstrap 95% CI for ΔMAE entirely < 0, suggested ≥5% relative
  improvement; report RMSE/bias and per-station/class/season breakdowns;
  compare all four baselines on identical splits.

## 7. Spatial + temporal holdout

Use `app/virtual_sensors/splits.py::station_time_holdout`: test = held-out
whole stations AND t ≥ cutoff; train = other stations AND t < cutoff;
isolation-gap rows unused; assertions enforce no station overlap and
`max(train t) < min(test t)`. Add spatial-block/leave-region-out assignment;
chronological cutoff (no random row splits); per-station residuals. A third
disjoint split calibrates uncertainty.

## 8. Leakage rules

Predictor time ≤ target time within 60 min; no future/reanalysis-future
slots; target station excluded from neighbor features; no station-ID
features; no target-derived features; no simulated/seeded/demo/unknown rows;
no grid-as-label; train-only fitting of climatology/scalers/imputers;
deduplicate station-time; run `leakage.check_pair_dataset` and archive the
result.

## 9. Uncertainty

Split-conformal via `app/virtual_sensors/uncertainty.py` (min 30 calibration
points, nominal 0.90); calibration and evaluated coverage reported
separately; no interval below the minimum; per-station/season coverage
because station holdout violates exchangeability; intervals do not cover
kerbside representativeness or dust bias. Serve through
`EstimateResult.uncertainty` (both bounds or neither, contains value).

## 10. Acceptance criteria (all required)

1. v3+ manifest with snapshot id, checksums, units, averaging, exclusions;
   volume gate met.
2. Combined spatial+temporal holdout + clean written leakage audit.
3. Beats direct CAMS per §6 under identical conditions; all baselines
   reported; no failing station class hidden by pooling.
4. Residuals per station/site-class/season; missing-input masking tests.
5. Conformal coverage within predeclared tolerance (or no interval).
6. Reproducible bundle (code commit, snapshot hash, seeds, one command).
7. Model card (§11) complete; artifact + registry contract (§12) followed.
8. Registration only via the promotion gate; this brief writes no registry row.

## 11. Model card requirements

Model id/version/type; exact target/unit/averaging; intended + prohibited
uses; Egypt geography and validated site classes; data snapshot/hash/window/
n/n-stations/exclusions; feature schema + missing policy; algorithm/hyperparams/
seeds; baseline table with Δ + CIs; split protocol and per-station residuals;
uncertainty method and both coverages; leakage audit; limitations
(representativeness, dust, kerbside, sparse network, undeclared averaging,
no land use); drift/retrain triggers; attribution; deployment status.

## 12. Artifact interface

Bundle target: `pern-ai/models/virtual_sensors/pm25-spatial/<version>/`
with `model.joblib`, `feature_schema.json`, `preprocessing.json`,
`calibration.json`, `eval_report.json`, `dataset_ref.json`, `model_card.md`,
`artifact.sha256`. Registry row (only after promotion):
`model_registry(id='pm25-spatial', model_type='virtual_sensor_spatial',
target_variable='pm25', version, artifact_path, training_dataset_hash,
metrics, status='candidate', champion=false)`. Serving via
`estimate-result.js` `predictNow` with `kind:'ml_spatial_estimate'`,
`model_id`, finite value or non-ok `value=null`, conformal uncertainty,
eligibility/limitations/sources/provenance. Reuse
`app/virtual_sensors/{splits,baselines,metrics,leakage,uncertainty,drift}`.
W8 owns the serving route; do not build a parallel one.

## 13. Exact missing data

500 pairs; 20 stations; 2025-window historical grid predictors (or current
labels overlapping the grid window); registry ingestion wiring; declared
averaging periods; land-use covariates; neighbor series; wind direction.
Full list: [`DATA_READINESS.md`](./DATA_READINESS.md) §6.

## 14. Required blocked result if the Arena starts today

Return: status `BLOCKED/DATA_INSUFFICIENT`; the exact counts from §2; the
failed gate axes; the window-mismatch root cause; the exact unblock list;
and make **no** trained-model, metric, artifact, or registry claim. A report
that trains on the 2 raw Class-C pairs, on grid-to-grid pairs, or on
synthetic data is void.

## 15. Evidence

Stage-2 report §§4/6/10/12 · v2 PM2.5 manifest + readiness doc · Stage-1
brief/prompt · Inventory §§5/7/8/11 · Track C §3.1/§6 · Track B §§1.2/2.2/3.2
· Alignment spec · W5 read-only probe (2026-12-30).
