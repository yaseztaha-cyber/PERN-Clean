# Model Specification — `pm10-spatial`

Portfolio: Phase 11 Stage 3 W5 — Atmospheric ML portfolio briefs.
Date: 2026-12-30. Scope: `D:\YASEZ_HOME\projects\PERN-Clean\` only.
DOCS-ONLY: no code, artifact, or DB changes; original workspace read-only.

> **Status: `DATA_INSUFFICIENT` / `BLOCKED`.** There is **no PM10 alignment
> manifest**, **0 Class A/B PM10 labels**, and therefore **0 eligible aligned
> pairs / 0 eligible stations**. The only current-window PM10 station values
> are Class-C Sensor.Community rows (station 92531). The PM2.5 gate
> (≥500 pairs / ≥20 stations) is adopted unchanged for PM10. No training, no
> registry row; the Arena prompt is a blocked-handoff prompt.

## 1. Identity card

| Field | Value |
|---|---|
| Unique `model_id` | **`pm10-spatial`** |
| Inventory / Track C alias | PM10 CAMS→ground candidate, Track C §3.1 (provisional A*); no prior `vs-` id |
| Display name | Egypt PM10 spatial background estimator |
| Target variable | PM10 mass concentration |
| Target unit | **µg/m³** (`ug/m3`) |
| Target time base | Hourly config convention inherited from PM alignment; **PM10 averaging period undeclared — must be verified** |
| Model type | **`spatial_estimation`** |
| Serving mode | `predictNow` nowcast |
| EstimateResult `kind` | `ml_spatial_estimate` |
| Registry `model_type` (proposed) | `virtual_sensor_spatial` |
| Deployment status today | `research` (no artifact; `model_registry` = 0 rows) |
| Arena prompt | `docs/phase11/arena/prompts/PM10_SPATIAL.md` (blocked-handoff) |

## 2. Intended use

Estimate **background/area PM10 at unmonitored Egyptian points** for exposure
mapping, dust-event situational awareness, and virtual-sensor cards. PM10 is
especially relevant in Egypt because of mineral dust (spring Khamasin
episodes, desert dust intrusions) and coarse traffic/road dust.

Out of scope: relaying CAMS PM10 unchanged; calibrating a specific
Sensor.Community P1/P2 low-cost PM sensor (that is **`sensor_calibration`**,
including RH artefact correction — a separate co-location product);
kerbside-scale claims; forecasting.

## 3. Egypt scope

Egypt-first, Greater Cairo initial AOI; dust-source regions (Western/Eastern
deserts, Nile Delta, industrial/port cities) must be represented in holdout
before any national claim. Current in-DB station reality: one Class-C
Sensor.Community station (`92531`, 30.008 N/31.424 E) reports PM10; the
106 legacy OpenAQ rows carry a PM10 key but have no timestamps/station
identity; the 717-row AirNow backfill was **PM2.5 only** (backfill
`ALLOWED_PARAMS = pm25,no2,o3`, and the single location returned PM2.5).
Egypt-wide OpenAQ PM10 station coverage is not separately verified and must
be audited before scoping acquisition.

## 4. Task-type distinction

- **`spatial_estimation` (this model):** infer PM10 at a point without a PM10
  sensor from grid + neighbors + met (+ future land use).
- `grid_bias_correction`: learn CAMS-PM10→station-PM10 correction at
  co-located stations; a possible first rung, not the whole product.
- `sensor_calibration`: map a specific low-cost device's raw PM10/PM2.5
  signal to a reference using co-located pairs and RH; different labels,
  deployment unit, and claim. Do not merge.

## 5. Data status (summary; counts in `DATA_READINESS.md`)

- **Class A/B PM10 labels: 0.** Current-window station PM10 exists only on
  Class-C SC station 92531 (291 finite PM10 rows; 29 with `observed_at` at
  the W5 probe, 2026-12-25→30).
- 106 legacy OpenAQ rows contain PM10 but have `observed_at = null`,
  `station_id = null`, `geo_scope=regional`, unknown provenance — not
  alignable labels.
- Grid PM10 predictor plane exists: `sentinel_5p` CAMS/OM 228 rows / 220
  timed / **94 trusted timed finite-PM10 rows**; `cams` 96 and `waqi` 114
  raw rows without timestamps.
- **No `pm10-manifest-v2.json` exists**; the alignment builder currently
  configures pm25/no2/o3 only. The PM2.5 manifest's 2 raw pairs are PM2.5
  pairs; although the same SC rows carry PM10, PM10 pairs were not emitted or
  checksummed and must not be quoted as a PM10 count. Eligible PM10 pairs are
  0 by construction (no A/B labels).

## 6. Target definition and time base

PM10 mass concentration µg/m³ at background scale. Declare per-source
averaging (hourly vs 24 h): dust PM10 is often reported as 24 h means and
regulatory limits use daily averaging; mixing hourly labels with daily
regulatory targets is prohibited. The v3 PM10 manifest must state the
averaging rule and run strict compatibility. Point-vs-grid
representativeness is poor near dust roads/kerbsides; output is background
unless holdout proves otherwise.

## 7. Proposed inference-time features

| Group | Features | Availability today |
|---|---|---|
| CAMS grid | `pm10` primary; `pm25`, AOD, co-pollutants optional | 94 trusted timed rows; archive unverified |
| Meteorology | wind speed (dust transport), precipitation, RH, T, pressure; **wind direction absent (0 rows) — source or drop** | POWER 220 timed rows; forecast path exists |
| Neighbor PM10 stations | nearest, IDW, count/radius, trailing mean (target excluded) | Not available as aligned series (1 Class-C station) |
| Co-pollutant ratio | CAMS PM2.5/PM10 ratio; optional train-only PM2.5/PM10 ratio climatology where a legitimate PM2.5 input exists | Grid PM2.5 exists; station PM2.5 at target changes product definition |
| Dust/season | hour, day-of-year, dust-event flag (only from an ingested source — do not invent), antecedent dryness/wind | Time derivable; dust-event feed absent (FIRMS is fire, not dust) |
| Land use | bare-soil fraction, urban fraction, roads, elevation | **Not ingested** |

Forbidden: station ID, memorized coordinates without spatial-block proof,
concurrent target PM10 at P, future CAMS/reanalysis, simulated/seeded rows,
target-station neighbor leakage. Missing inputs degrade explicitly.

## 8. Method ladder

Linear/quantile CAMS-PM10 calibration → residual IDW/kriging (only where
station density supports) → GBM/RF land-use/dust-regime regression under
spatial-block validation. Dust regimes may justify regime-stratified
calibration (normal vs dust-event) **only if enough labeled dust events
exist in holdout**; otherwise report dust failure modes rather than fitting
a regime model on a handful of episodes.

## 9. Baselines (identical splits)

1. **Direct CAMS PM10** (`direct_grid`) — incumbent.
2. **Nearest PM10 station** (`nearest_station`).
3. **IDW PM10** (`inverse_distance_weighting`).
4. **Climatology** — train-only month×hour PM10 normal; the existing
   `pm10_ratio_climatology` helper provides a train-only PM2.5→PM10 ratio
   baseline where PM2.5 is a legitimate predictor.

Persistence optional. Today only direct CAMS is computable and unscorable;
the rest are `not_evaluable`.

## 10. Target-specific gate

- **Volume: ≥500 eligible A/B aligned pairs AND ≥20 distinct eligible
  stations** (same spatial-estimation gate as PM2.5; current 0/0).
- Averaging compatibility declared (hourly vs daily) before pairing.
- Holdout feasibility: several held-out stations with repeated test times
  spanning both normal and dust conditions; if the labeled window contains no
  dust events, no dust-skill claim is allowed.
- Performance: beat direct CAMS PM10 on combined holdout — primary MAE,
  paired-bootstrap 95% CI for ΔMAE below 0, suggested ≥5% relative margin;
  RMSE/bias and per-station/class/season/dust-regime breakdowns; all four
  baselines on identical splits.

## 11. Spatial + temporal holdout

Same combined design as PM2.5: `station_time_holdout` (held-out stations AND
later time cutoff; isolation gap; no station overlap; strict time
ordering), spatial blocks/leave-region-out, chronological split, per-station
residuals, third disjoint conformal-calibration split. Dust events must not
be split randomly across train/test (event leakage): assign whole dust
episodes to one side and report event-level metrics.

## 12. Leakage rules

Same nine rules as `pm25-spatial` §12 (no future predictors, same-station
exclusion, no ID/coordinate memorization, no target-derived features, no
simulated/seeded rows, no grid-as-label, train-only fitted transforms,
dedupe, unit/averaging harmonization). Additional PM10 rule: a dust-event
label/flag derived from the same target observation is not a feature; event
features must come from independent forecasts/observations available at
inference time. Run `leakage.check_pair_dataset`.

## 13. Uncertainty

Split-conformal (`uncertainty.py`, min 30 calibration points, nominal 0.90),
separate calibration vs evaluated coverage, per-station/season/event
coverage; refuse intervals below minimum n. Dust-event tails are
non-exchangeable with routine conditions — marginal conformal intervals will
under-cover extremes; state this and report event-specific coverage rather
than hiding it. Serve via `EstimateResult.uncertainty`.

## 14. Metrics

MAE/RMSE/bias (µg/m³) primary; bias by concentration bin (including high-dust
tail), station, site class, season, and dust-event vs normal; residual
quantiles; R² guarded. Every metric carries n, stations, span, snapshot.

## 15. Artifact interface

Proposed bundle: `pern-ai/models/virtual_sensors/pm10-spatial/<version>/`
with `model.joblib`, `feature_schema.json`, `preprocessing.json`,
`calibration.json`, `eval_report.json`, `dataset_ref.json`, `model_card.md`,
`artifact.sha256`. Registry (only post-promotion):
`id='pm10-spatial'`, `model_type='virtual_sensor_spatial'`,
`target_variable='pm10'`, `training_dataset_hash`, metrics,
`status='candidate'`. Serving via `predictNow` with
`kind='ml_spatial_estimate'`, `target:'pm10'`, `unit:'ug/m3'`, or non-ok
`value=null`. Reuse the `app/virtual_sensors/*` modules; W8 owns routing.

## 16. Model card requirements

Same mandatory sections as `pm25-spatial` §16, plus: declared averaging
period (hourly/daily), dust-event definition and event counts in each split,
performance in dust vs normal regimes, and explicit statement of whether the
product is background-only or event-capable.

## 17. Exact blockers / re-entry

Missing: any Class A/B PM10 labels; a PM10 alignment manifest; ≥20 stations
and ≥500 pairs; declared averaging; historical/current window overlap;
neighbor series; land-use/dust predictors; registry wiring. Re-entry: PM10
manifest v1 (or v3 family) meeting the gate with dust-season coverage, then
execute `arena/prompts/PM10_SPATIAL.md`.

## 18. Evidence index

Stage-2 report §§4/6 · Track C §3.1 PM10 · Track B §2.2 (828 same-record
PM10 grid-plane rows — not labels) · W5 read-only probe (2026-12-30: SC 291
PM10 rows/29 timed; sentinel 228/220/94; OpenAQ PM10 106 legacy undated) ·
`PM25_DATA_READINESS.md` (shared pipeline) · `STATION_ALIGNMENT_SPEC.md` ·
`baselines.py` (`pm10_ratio_climatology`) · `estimate-result.js` ·
`model-registry-service.js`.
