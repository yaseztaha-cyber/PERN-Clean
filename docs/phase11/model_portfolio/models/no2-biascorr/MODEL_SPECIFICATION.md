# Model Specification — `no2-biascorr`

Portfolio: Phase 11 Stage 3 W5 — Atmospheric ML portfolio briefs.
Date: 2026-12-30. Scope: `D:\YASEZ_HOME\projects\PERN-Clean\` only.
DOCS-ONLY: no code/artifact/DB changes; original workspace read-only.

> **Status: `DATA_INSUFFICIENT` / `BLOCKED`.** The NO2 v2 manifest reports
> **0 raw pairs, 0 eligible pairs, 0 stations**; no station in PERN reports
> NO2. The grid side exists (**94 trusted timed CAMS/OM NO2 predictor rows**).
> No training, no registry row; the Arena prompt is a blocked-handoff prompt.

## 1. Identity card

| Field | Value |
|---|---|
| Unique `model_id` | **`no2-biascorr`** |
| Inventory / plan aliases | `vs-no2-biascorr`; formerly pooled as `vs-no2-o3-biascorr` (split into independent models per `models/NO2_O3_DEVELOPMENT_PLAN.md`) |
| Display name | Egypt CAMS NO2 grid bias correction |
| Target variable | Nitrogen dioxide (NO₂) concentration |
| Target unit | **µg/m³** for the serving target; **unit-harmonization blocker**: v2 alignment config declares canonical `ppb` while stored CAMS/OM leaves are `ug/m3` and OpenAQ gases may arrive in ppb/ppm/µg/m³ (see §6) |
| Target time base | Hourly config convention; reference averaging period **undeclared** (0/296 stations) |
| Model type | **`grid_bias_correction`** (learn CAMS grid NO2 → station-truth correction) |
| Serving mode | `predictNow` nowcast at/near a grid point |
| EstimateResult `kind` | `ml_estimate` |
| Registry `model_type` (proposed) | `virtual_sensor_biascorr` |
| Deployment status today | `research`; `model_registry` = 0 rows |
| Arena prompt | `docs/phase11/arena/prompts/NO2_BIASCORR.md` (blocked-handoff) |

## 2. Intended use

Correct the **CAMS regional-model NO2 value** to the concentration a
reference station would report at the same place/time in Egypt, reducing
systematic model bias (urban NO2 under-prediction, traffic-gradient
smoothing, seasonal chemistry errors). Output is a bias-corrected grid/area
estimate at the grid's representativeness scale — **not** a street-canyon
field.

Out of scope:

- Relaying raw CAMS unchanged (external product, not a virtual sensor).
- A pooled NO2+O3 model (drivers, diurnal cycles, station density differ;
  each pollutant has its own model/gate/card).
- `sensor_calibration` of MQ-series NO2/CO2 proxy devices (co-location task;
  the MQ-135 proxy is scientifically fragile and has 0 validation pairs).
- Dense urban hotspot mapping without land-use/road predictors and dense
  stations — CAMS+met alone mostly learns urban/rural bias.

## 3. Egypt scope

Egypt-first; Greater Cairo (high traffic density, street-canyon effects) is
the primary initial region; Alexandria and Nile Delta urban centers
secondary. NO2 is strongly traffic/urban-gradient driven, so
point-vs-grid representativeness is worse than for PM. Egypt reference NO2
stations are not present in PERN today; acquisition likely depends on WAQI
token (many Cairo stations), OpenAQ NO2 locations, or EEAA data. Any
multi-country expansion must be declared with per-region reporting.

## 4. Task-type distinction

- **`grid_bias_correction` (this model):** labels = station NO2; primary
  predictor = co-located CAMS NO2; the learned object is the grid-to-truth
  residual/bias. Spatial generalization is claimed only when whole stations
  are held out.
- `spatial_estimation`: estimates at unmonitored points primarily from
  neighbor stations + grid + covariates (the PM models). Bias correction is a
  possible first rung there; here it is the defining task.
- `sensor_calibration`: device-specific raw-signal→reference mapping from
  co-located pairs; different data and deployment unit.

A correction fitted and evaluated on the same stations (temporal holdout
only) is a **station MOS** product, not a spatial bias-correction model; the
two claims must be reported separately.

## 5. Data status (summary; full counts in `DATA_READINESS.md`)

- NO2 v2 manifest (generated 2026-12-30T18:03Z from 1,200 rows):
  raw targets 0, raw pairs 0, eligible pairs 0, stations 0; exclusions
  include `missing_or_nonfinite_value: 26` (the 26 observed SC rows carry
  PM only).
- W5 read-only probe (2026-12-30): **no station-scope NO2 rows exist**
  (Sensor.Community has no NO2 key; OpenAQ NO2 = 106 legacy rows with no
  `observed_at`/`station_id`, regional scope).
- Grid NO2: `sentinel_5p` 228 rows / 220 timed / **94 trusted timed finite
  NO2**; `cams` 96 and `waqi` 114 raw untimed rows; OpenAQ legacy 106.
- Grid values are predictors/baselines, never labels.

## 6. Unit and time-base blocker (NO2-specific)

The v2 NO2 config sets `canonicalUnit: "ppb"` while the CAMS/OM adapter
stores NO2 in **µg/m³** (`sentinel5p-source.js` comment and mapping), and
OpenAQ gas measurements may be ppb/ppm/µg/m³ with per-value units. No
conversion/audit is recorded because zero pairs were produced. Before any
NO2 pair is trusted, the v3 manifest must: (a) declare the target canonical
unit (recommend µg/m³ to match storage and Egyptian regulatory reporting,
or ppb with an explicit conversion); (b) convert ppb↔µg/m³ using the
adapter-declared units plus temperature/pressure and the correct molar mass;
(c) reject unit-ambiguous rows; (d) declare averaging (hourly vs
8-hour/daily regulatory means).

## 7. Proposed inference-time features

| Group | Features | Availability today |
|---|---|---|
| Grid | CAMS NO2 at P (primary), CAMS O3/PM/AOD co-pollutants | 94 trusted timed rows; archive unverified |
| Meteorology | T, RH, wind speed, boundary-layer/proxy if available, pressure, precipitation | POWER/OM plane; **wind direction absent (0 rows)** — source or drop |
| Time | hour-of-day (traffic peaks), day-of-week, season | Derivable |
| Neighbor stations | Nearest/IDW NO2, regional NO2 mean (target excluded) | No NO2 stations ingested |
| Land use/traffic | road density/distance, urban fraction, population, traffic/NOx inventory | **Absent** — scientifically important for NO2; without it expect only urban/rural bias learning |
| Chemistry context | CAMS O3, VOC proxies (none), fire/FIRMS (quarantined events only) | Partial |

Banned: station ID as a feature for spatial claims; memorized coordinates
without block validation; concurrent station NO2 at the target; future CAMS
slots/reanalysis; simulated/seeded/unknown rows; grid output as label.

## 8. Method ladder

1. Per-station and regional **linear bias correction** (`truth = a + b·cams`
   or additive bias by hour/season).
2. **Quantile/CDF calibration** for conditional bias and extremes.
3. **Meteorology-conditioned correction** (GBM/HistGB/RF) under
   spatial-block validation.
4. Residual spatial interpolation (kriging/IDW) only where station density
   supports it.
Station-ID features are allowed **only** for an explicitly labelled
station-MOS product evaluated with temporal holdout at known stations — never
for the spatial-generalization claim.

## 9. Baselines (identical splits)

1. **Direct CAMS NO2** (`direct_grid`) — the incumbent; the model must beat
   the product it corrects.
2. **Nearest station** NO2 (`nearest_station`).
3. **IDW** NO2 (`inverse_distance_weighting`).
4. **Climatology** — train-only month×hour×day-type NO2 normal (traffic
   diurnal/weekly cycle); optionally CAMS-bias climatology (mean residual by
   hour/season fitted on train only).

Persistence optional. Today only direct CAMS exists and it is unscorable
without labels; the others are `not_evaluable`.

## 10. Target-specific gate

The shared alignment manifest still reports against the uniform
**500 pairs / 20 stations** pipeline gate. For the **grid-bias-correction
task** this portfolio defines a task-specific minimum (Stage 3 W5 proposal,
flagged for orchestrator reconciliation with the manifest gate):

- **≥10 distinct eligible (Class A/B) stations AND ≥20 eligible paired times
  per station** (a 10 × 20 matrix; ≥200 pairs total), spanning ≥30 distinct
  days and the traffic peak windows, with declared units/averaging.
- **Spatial product:** the 10 stations must support a station-held-out
  evaluation (≥2 held-out stations with ≥20 test pairs each in a later
  period). If fewer stations exist, only **station-specific MOS** is
  scientifically defensible and it is typed/reported as such, not as this
  spatial model.
- **Performance:** beat direct CAMS NO2 on the combined station+time holdout
  under identical conditions — primary MAE (µg/m³), paired-bootstrap 95% CI
  for ΔMAE below 0, suggested ≥5% relative margin; also report bias and RMSE;
  compare nearest/IDW/climatology; per-station, site-class (traffic/urban
  background/industrial/rural), hour-of-day, day-type, and season breakdowns.
- The model must not degrade traffic-peak estimates (report peak-hour MAE
  separately).

## 11. Spatial + temporal holdout

Use `splits.station_time_holdout`: test = held-out whole stations AND
t ≥ cutoff; train = remaining stations AND t < cutoff; isolation gap;
assertions for no station overlap and strict chronology. Add spatial blocks
(Greater Cairo clusters vs other cities) and leave-one-city/region-out.
Temporal-only holdout at known stations is reported separately as the MOS
evaluation. No random splits on hourly autocorrelated rows. Third disjoint
split for conformal calibration.

## 12. Leakage rules

Same core rules: predictor time ≤ target time within tolerance; no future
CAMS/reanalysis; target station excluded from neighbor features; no
station-ID in the spatial model; no target-derived features; no simulated/
seeded/unknown rows; no grid-as-label; train-only climatology/scalers/
imputers/hyperparameters; dedupe station-time; unit conversion audited;
archive `leakage.check_pair_dataset` output. For bias correction specifically:
the co-located CAMS cell at the target point is a legitimate predictor (it is
not a station observation); the target station's own measurement is the label
and must never enter features.

## 13. Uncertainty

Split-conformal via `uncertainty.py` (min 30 calibration points, nominal
0.90); calibration vs evaluated coverage separate; per-station/site-class/
hour coverage (NO2 errors are strongly diurnal and site-class dependent);
refuse intervals below minimum n; note that conformal marginal guarantees do
not cover systematic street-canyon representativeness error. Serve via
`EstimateResult.uncertainty` (both bounds or neither).

## 14. Metrics

MAE/RMSE/bias in µg/m³ (or ppb if the manifest canonicalizes ppb — report
both consistently); peak-hour and off-peak breakdowns; bias by concentration
bin, station, class, day-type, season; residual quantiles; R² guarded. Every
number carries n pairs, n stations, span, snapshot id.

## 15. Artifact interface

Bundle: `pern-ai/models/virtual_sensors/no2-biascorr/<version>/` with
`model.joblib`, `feature_schema.json`, `preprocessing.json` (incl. unit
conversion constants), `calibration.json`, `eval_report.json`,
`dataset_ref.json`, `model_card.md`, `artifact.sha256`. Registry
(post-promotion only): `id='no2-biascorr'`,
`model_type='virtual_sensor_biascorr'`, `target_variable='no2'`,
`training_dataset_hash`, metrics, `status='candidate'`. Serving via
`predictNow` with `kind:'ml_estimate'`, `target:'no2'`, declared unit, or
non-ok null. Reuse `app/virtual_sensors/*`; W8 owns the route.

## 16. Model card requirements

Standard card sections (identity/type/unit/averaging, use/scope, data
snapshot+hash+counts, unit-conversion audit, features/missing policy, method/
seeds, baseline table+CIs, split protocol, per-station/class/hour residuals,
coverage, leakage, limitations, drift, attribution) plus explicit statement
of whether the validated product is spatial generalization or station MOS,
and the land-use/traffic-covariate absence limitation.

## 17. Exact blockers / re-entry

Missing: **all ground-truth NO2** (0 station rows); NO2 alignment pairs;
≥10 stations ×20 times (and the 500/20 pipeline gate reconciliation);
unit/averaging resolution; traffic/land-use covariates; neighbor series;
registry wiring; historical grid archive if historical labels are acquired.
Re-entry: NO2 v3 manifest meeting the gate with unit audit and holdout
feasibility, then execute `arena/prompts/NO2_BIASCORR.md`.

## 18. Evidence index

`models/NO2_O3_DEVELOPMENT_PLAN.md` §§3–4, 6–7 · NO2 v2 manifest +
`NO2_DATA_READINESS.md` · Stage-2 report §6 · Track C §3.1 NO2, §6 ·
Track B §2.2 (544 NO2 grid-plane rows) · W5 probe 2026-12-30 ·
`STATION_ALIGNMENT_SPEC.md` (ppb config) · `sentinel5p-source.js` (µg/m³) ·
`estimate-result.js` · `model-registry-service.js`.
