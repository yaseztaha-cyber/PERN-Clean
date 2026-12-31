# Model Specification — `co-est`

Portfolio: Phase 11 Stage 3 W5 — Atmospheric ML portfolio briefs.
Date: 2026-12-30. Scope: `D:\YASEZ_HOME\projects\PERN-Clean\` only.
DOCS-ONLY: no code/artifact/DB changes; original workspace read-only.

> **Status: `DATA_INSUFFICIENT` / `BLOCKED`.** There is **no CO alignment
> manifest and 0 station-scope CO labels**; the grid side exists (**94
> trusted timed CAMS/OM CO predictor rows**). Scientific value is expected to
> be limited (CO is short-lived and source-dominated; grid→point
> downscaling is weak). The candidate is **retained** in the portfolio as a
> grid-bias-correction/estimation track with a blocked-handoff Arena prompt;
> no training or registry action is authorized.

## 1. Identity card

| Field | Value |
|---|---|
| Unique `model_id` | **`co-est`** |
| Inventory / Track C aliases | Track C §3.1 CO candidate (class B, feasible-with-preparation); Inventory §7 "CO station ML" (class C, gated on canonical MQ data) — **two different products, see §4** |
| Display name | Egypt CAMS CO grid-to-point estimator / bias correction |
| Target variable | Carbon monoxide (CO) concentration |
| Target unit | **µg/m³** serving target per adapter declaration; **unit audit required** (OpenAQ CO may be ppm/ppb; verify OM `carbon_monoxide` units and convert with T/P) |
| Target time base | Hourly convention; averaging period undeclared |
| Model type | **`grid_bias_correction`** (CAMS CO → station-equivalent concentration; the `-est` id reflects grid-to-point estimation where no neighbor network exists) |
| Serving mode | `predictNow` nowcast |
| EstimateResult `kind` | `ml_estimate` |
| Registry `model_type` (proposed) | `virtual_sensor_biascorr` |
| Deployment status today | `research`; `model_registry` = 0 rows |
| Arena prompt | `docs/phase11/arena/prompts/CO_EST.md` (blocked-handoff) |

## 2. Intended use

Provide a **background-scale, bias-corrected CO estimate** at Egyptian points
for exposure screening and virtual-sensor cards, using the CAMS CO field,
meteorology, and time. CO is a short-lived, primary combustion pollutant;
the defensible claim is regional/background screening and broad
urban-vs-background contrast — **not** precise near-source (traffic junction,
generator, industrial stack) concentrations.

Out of scope:

- Relaying raw CAMS CO unchanged.
- **MQ-series CO/CO2 sensor calibration** (the Inventory's "CO station ML"
  class-C item): that is `sensor_calibration` requiring co-located
  device↔reference pairs and canonical `co`/`mq` data — PERN has **0 physical
  `co` rows** and 0 canonical MQ validation pairs. It is a separate model,
  not `co-est`.
- Near-source plume/hotspot mapping without source/activity predictors.
- Forecasting horizons.

## 3. Egypt scope

Egypt-first; Greater Cairo traffic/combustion and industrial centers
(Alexandria, Suez, Helwan) are the relevant regimes; seasonal
winter inversion and summer dispersion differences should be represented
before annual claims. No CO reference station is currently ingested;
OpenAQ CO-reporting stations are sparse globally (Track C §3.1), so
acquisition risk is high. Any multi-country expansion must be declared.

## 4. Task-type distinction

- **`grid_bias_correction` / grid-to-point estimation (this model):**
  CAMS CO is the primary predictor; station CO is the label; correction is
  learned at co-located stations.
- `spatial_estimation`: neighbor-station interpolation — not viable (no CO
  stations) and not the defining method here.
- `sensor_calibration`: MQ-7/MQ-135 device raw signal → reference CO;
  different labels, different deployment unit, currently 0 pairs. Do not
  merge with this grid model.

A station-only temporal correction is MOS, not a spatial product.

## 5. Data status (summary; counts in `DATA_READINESS.md`)

- **Station-scope CO labels: 0** (no source has station CO; physical `co`
  key count 0; the 717-row OpenAQ backfill was PM2.5-only and the backfill
  parameter allow-list is pm25/no2/o3).
- Grid CO: `sentinel_5p` 228 rows / 220 timed / **94 trusted timed finite
  CO**; `waqi` 114 and OpenAQ legacy 106 raw untimed rows; the `cams`
  adapter does **not** map CO (0 rows).
- No CO alignment manifest exists.
- Track B counted 448 same-record rows containing CO — grid-plane
  co-occurrence, not labels.

## 6. Target definition and units

CO mass concentration (µg/m³; optionally mg/m³ for regulatory comparison —
declare one). Verify the Open-Meteo `carbon_monoxide` unit against the
adapter's µg/m³ comment; OpenAQ CO may be reported in ppm (CO molecular
weight 28.01 g/mol; conversion needs T/P). Declare averaging (hourly vs
8-hour regulatory). Do not pair mixed units.

## 7. Proposed inference-time features

| Group | Features | Availability today |
|---|---|---|
| Grid | CAMS CO (primary), CAMS NO2/PM/AOD as combustion co-markers | 94 trusted timed rows |
| Meteorology | wind speed/direction (direction absent — source or drop), T, RH, pressure, boundary-layer proxy if available, precipitation | POWER/OM plane; 220 timed met rows |
| Time | hour (rush hours), day-of-week, season, inversion indicators derived from met only | Derivable |
| Neighbor CO | nearest/IDW/regional mean (target excluded) | No CO stations |
| Source/activity | traffic, emissions inventory, generator/industrial locations, fire radiative power | **Absent/quarantined** (FIRMS 100 rows quarantined; not a validated CO source) |

Banned: station ID in the spatial model; memorized coordinates; concurrent
target; future/reanalysis CAMS; simulated/seeded/unknown rows; grid-as-label;
using quarantined FIRMS events as confirmed CO sources without validation.

## 8. Method ladder

1. Linear/hour-stratified CAMS CO bias correction.
2. Quantile calibration for high-CO tails.
3. Met-conditioned GBM/RF under spatial-block validation.
4. Residual interpolation only if a station network materializes.
Given CO's source-dominated variance and sparse reference density, complexity
is unlikely to beat the simple rung; the gate decides.

## 9. Baselines (identical splits)

1. **Direct CAMS CO** (`direct_grid`) — incumbent.
2. **Nearest station CO** (`nearest_station`).
3. **IDW CO** (`inverse_distance_weighting`).
4. **Climatology** — train-only month×hour×day-type CO normal and optional
   train-only CAMS-bias climatology.

Persistence optional. Today only direct CAMS exists and is unscorable.

## 10. Target-specific gate

- **Spatial grid-bias-correction gate: ≥10 distinct eligible stations ×
  ≥20 paired times per station** (≥200 pairs), ≥30 distinct days, with
  ≥2 held-out stations × ≥20 later test pairs; the station set must include
  at least one urban-background and one near-source/road/industrial class
  **or the claim is restricted to background conditions**.
- Shared manifest gate 500/20 remains in the readiness artifact; reconcile at
  consolidation.
- Fewer stations ⇒ station-MOS only (separate claim).
- **Performance:** beat direct CAMS CO on the combined holdout (MAE primary;
  paired-bootstrap 95% CI ΔMAE < 0; suggested ≥5% margin); report bias,
  RMSE, high-tail error, per-station/class/hour/season residuals; compare all
  four baselines. If no candidate beats direct CAMS, the model is rejected
  rather than promoted.

## 11. Spatial + temporal holdout

`station_time_holdout` combined design + spatial/city blocks; chronological
cutoff; whole pollution episodes assigned to one side; per-station
residuals; third conformal split. Near-source and background stations must
not be pooled into a single score. No random hourly splits.

## 12. Leakage rules

Core rules: predictor time ≤ target time; no future/reanalysis CAMS; target
label excluded from features; no station-ID in spatial model; no
target-derived features; no simulated/seeded/grid-as-label; train-only
transforms; dedupe; unit audit; `check_pair_dataset` archived. CO-specific:
do not use same-hour traffic/activity data that would not be available at
inference; any fire/source feature must be operational and as-of.

## 13. Uncertainty

Split-conformal (min 30 calibration points, nominal 0.90); calibration vs
evaluated coverage separate; per-station/class coverage; CO's heavy-tailed
near-source events will violate exchangeability — report tail coverage and
state that intervals are background-regime guarantees only. No interval
below minimum n.

## 14. Metrics

MAE/RMSE/bias in declared unit; high-concentration-tail metrics; per-class
and per-hour; residual quantiles; optional threshold-exceedance diagnostics
secondary to concentration error. Every number carries n, stations, span,
snapshot.

## 15. Artifact interface

Bundle `pern-ai/models/virtual_sensors/co-est/<version>/` (model, feature
schema, preprocessing incl. unit conversion, calibration, eval report,
dataset ref, card, sha256). Registry (post-promotion): `id='co-est'`,
`model_type='virtual_sensor_biascorr'`, `target_variable='co'`,
`training_dataset_hash`, metrics, `status='candidate'`. Serving via
`predictNow` with `kind:'ml_estimate'`, declared unit, or non-ok null.
Reuse `app/virtual_sensors/*`; W8 owns routing.

## 16. Model card requirements

Standard sections plus: unit/ppm audit; background-only vs near-source
validity; source/activity predictor absence; tail/episode performance;
spatial vs MOS boundary; explicit non-relation to the MQ-device calibration
track.

## 17. Exact blockers / re-entry

Missing: all CO ground truth; CO manifest; 10×20 matrix; unit resolution;
source/activity predictors; neighbor series; registry wiring; historical
archive if old labels acquired. Re-entry: CO reference ingestion + v1 CO
manifest meeting the gate, then `arena/prompts/CO_EST.md`. If acquisition
cannot reach the gate, keep the id as a documented research candidate and do
not build it.

## 18. Evidence index

Track C §3.1 CO, §4 matrix, §5 · Inventory §7 (CO station ML class C) ·
Track B §§2.1–2.2 (co physical 0; 448 grid rows) · W5 probe 2026-12-30 ·
Stage-2 report §4 · `sentinel5p-source.js` (CO mapping; cams adapter lacks
CO) · `estimate-result.js` · `model-registry-service.js`.
