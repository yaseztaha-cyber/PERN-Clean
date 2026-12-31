# Model Specification — `o3-biascorr`

Portfolio: Phase 11 Stage 3 W5 — Atmospheric ML portfolio briefs.
Date: 2026-12-30. Scope: `D:\YASEZ_HOME\projects\PERN-Clean\` only.
DOCS-ONLY: no code/artifact/DB changes; original workspace read-only.

> **Status: `DATA_INSUFFICIENT` / `BLOCKED`.** The O3 v2 manifest reports
> **0 raw pairs, 0 eligible pairs, 0 stations**; no station in PERN reports
> O3. The grid side exists (**94 trusted timed CAMS/OM O3 predictor rows**).
> No training, no registry row; the Arena prompt is a blocked-handoff prompt.

## 1. Identity card

| Field | Value |
|---|---|
| Unique `model_id` | **`o3-biascorr`** |
| Inventory / plan aliases | `vs-o3-biascorr`; formerly pooled `vs-no2-o3-biascorr` (split) |
| Display name | Egypt CAMS O3 grid bias correction |
| Target variable | Ozone (O₃) concentration |
| Target unit | **µg/m³** serving target; **unit blocker**: v2 config canonical `ppb` vs stored CAMS/OM `ug/m3` (see §6) |
| Target time base | Hourly; O3 is strongly diurnal — hourly alignment and daytime evaluation are mandatory |
| Model type | **`grid_bias_correction`** |
| Serving mode | `predictNow` nowcast |
| EstimateResult `kind` | `ml_estimate` |
| Registry `model_type` (proposed) | `virtual_sensor_biascorr` |
| Deployment status today | `research`; `model_registry` = 0 rows |
| Arena prompt | `docs/phase11/arena/prompts/O3_BIASCORR.md` (blocked-handoff) |

## 2. Intended use

Correct the **CAMS regional-model O3 value** to reference-station
concentration at the same place/time in Egypt, addressing photochemical
diurnal bias, seasonal (summer) bias, and coastal/desert regime errors.
Output is a grid-scale corrected background O3 estimate.

Out of scope: raw CAMS relay; pooled NO2/O3 modeling; device calibration;
forecast-horizon O3 (the forecast stack already serves O3? — O3 is not in
the served forecast catalog; this remains a nowcast product); claiming
street-level O3 (O3 is regional/secondary, but titration by NO near traffic
creates local gradients the grid misses).

## 3. Egypt scope

Egypt-first; Greater Cairo, Nile Delta, and Mediterranean coast (Alexandria)
as distinct photochemical/coastal regimes; summer high-O3 season and
spring dust/chemistry interactions must be represented before annual claims.
No O3 reference station is currently ingested; OpenAQ O3 stations are
sparser than PM/NO2 globally and thin outside Europe (Track C §3.1), so
Egypt acquisition risk is high. Multi-country expansion must be declared.

## 4. Task-type distinction

- **`grid_bias_correction` (this model):** CAMS O3 → station O3 residual
  learning.
- `spatial_estimation`: neighbor-driven ungauged mapping (not viable without
  an O3 network; not this id).
- `sensor_calibration`: device raw-signal correction (no O3 sensor data in
  PERN; not this task).

Station-only temporal correction is MOS, not spatial bias correction, and is
reported separately.

## 5. Data status (summary; full counts in `DATA_READINESS.md`)

- O3 v2 manifest: raw targets 0, pairs 0, stations 0;
  `missing_or_nonfinite_value: 26` (observed SC rows are PM-only).
- W5 probe: **no station-scope O3 rows** (SC has no O3 key; OpenAQ O3 = 106
  legacy untimed regional rows).
- Grid O3: `sentinel_5p` 228 / 220 timed / **94 trusted timed finite O3**;
  `cams` 96, `waqi` 114 raw untimed.
- CAMS O3 is comparatively skilful regionally (Track C §3.1) — the bar
  (beat raw CAMS) is genuinely high; that is intentional.

## 6. Unit / time-base blocker

Same as NO2: manifest canonical `ppb` vs stored CAMS µg/m³; OpenAQ may use
ppb/ppm/µg/m³. Conversion needs T/P and O3 molar mass; the v3 manifest must
resolve canonical unit, conversions, and averaging (hourly vs 8-hour
regulatory mean). O3 regulatory metrics often use daily maximum 8-hour
average — if that is the product target, it must be declared and aggregated
from verified hourly labels, not mixed with hourly training rows.

## 7. Proposed inference-time features

| Group | Features | Availability today |
|---|---|---|
| Grid | CAMS O3 (primary), CAMS NO2 (titration/chemistry), PM/AOD | 94 trusted timed rows |
| Meteorology | temperature (photochemistry driver), RH, wind speed, pressure, precipitation; boundary-layer if available | POWER/OM; **wind direction absent** |
| Radiation | solar radiation / sunshine — a real O3 driver | **No `light`/solar key anywhere (0 rows)**; source from an explicit CAMS-radiation/OM product or omit and declare; never silently proxy from temperature |
| Time | hour-of-day, day-of-year, weekend/weekday | Derivable |
| Neighbor O3 | nearest/IDW/regional O3 (target excluded) | No O3 stations |
| Land use/chemistry | urban/NOx proximity, coast distance, land cover | Absent |

Banned: station ID in the spatial model; memorized coordinates; concurrent
target; future/reanalysis CAMS; simulated/seeded rows; grid-as-label;
temperature-only "radiation" fabrication.

## 8. Method ladder

1. Linear/hour-stratified bias correction (O3 bias is strongly diurnal).
2. Quantile/CDF calibration for high-O3 tails.
3. Meteorology-conditioned GBM/RF under spatial-block validation.
4. Residual IDW/kriging only with adequate station density.
Station-ID features only inside a labelled station-MOS experiment.

## 9. Baselines (identical splits)

1. **Direct CAMS O3** — primary incumbent; comparatively strong.
2. **Nearest station O3**.
3. **IDW O3**.
4. **Climatology** — train-only month×hour O3 normal (O3 has a strong,
   learnable diurnal/seasonal cycle; this is a demanding baseline) and
   optional train-only CAMS-bias climatology.

Persistence optional. Today only direct CAMS exists and is unscorable.

## 10. Target-specific gate

- **≥10 distinct eligible stations × ≥20 paired times per station**
  (≥200 pairs), ≥30 distinct days, with **diurnal coverage: each station's
  pairs must span day and night (suggest ≥8 daytime and ≥8 nighttime
  pairs), and the primary skill assessment uses daytime hours
  (local 09:00–18:00, with exact local-timezone rule declared)**.
- ≥2 held-out stations with ≥20 test pairs in a later period for the spatial
  claim; fewer stations ⇒ MOS only.
- Shared manifest gate 500/20 remains in the readiness artifact; reconcile
  thresholds at consolidation.
- Performance: beat direct CAMS O3 on the combined holdout (MAE primary;
  paired-bootstrap 95% CI ΔMAE < 0; suggested ≥5% margin) **and demonstrate
  incremental value over the climatology baseline** (report Δ; if the model
  cannot beat both CAMS and a strong diurnal climatology, no promotion).
  Report daytime and nighttime separately, high-O3-tail bias, per-station/
  class/season residuals.

## 11. Spatial + temporal holdout

Combined `station_time_holdout` + spatial/city/coastal blocks; chronological
cutoff; whole photochemical episodes (multi-day high-O3 regimes) assigned to
one side to avoid episode leakage; daytime-only locked test subset for the
primary metric plus full-24 h reporting; third conformal split. No random
hourly splits.

## 12. Leakage rules

Core rules apply (no future CAMS, target label excluded from features, no
station-ID in spatial model, no target-derived features, no simulated/seeded/
grid-as-label, train-only transforms, dedupe, unit audit,
`check_pair_dataset`). O3-specific: a same-day daily-max-8h label must not be
paired with hourly features from after the label window; when training
hourly, do not include a daily aggregate computed from the target day as a
feature; radiation features must be as-of the prediction time (forecast
radiation allowed for nowcast only if issued before t; reanalysis radiation
is not available at inference and must not be used as a feature without an
operational source).

## 13. Uncertainty

Split-conformal (min 30 calibration points, nominal 0.90); separate
calibration/evaluated coverage; per-station/season/day-night coverage;
high-tail under-coverage explicitly reported; no interval below minimum n;
EstimateResult both-bounds-or-neither.

## 14. Metrics

MAE/RMSE/bias (µg/m³ or ppb consistently); daytime vs nighttime; daily
max-8h if that is the declared product; high-O3 exceedance detection
(optional secondary: precision/recall for threshold exceedance, never
replacing concentration MAE); bias by bin/station/class/season; residual
quantiles; R² guarded. Every number carries n, stations, span, snapshot.

## 15. Artifact interface

Bundle `pern-ai/models/virtual_sensors/o3-biascorr/<version>/` (model,
feature schema, preprocessing incl. unit conversion and timezone/daytime
rule, calibration, eval report, dataset ref, card, sha256). Registry
(post-promotion): `id='o3-biascorr'`,
`model_type='virtual_sensor_biascorr'`, `target_variable='o3'`,
`training_dataset_hash`, metrics, `status='candidate'`. Serving via
`predictNow` with `kind:'ml_estimate'`, declared unit, or non-ok null.
Reuse `app/virtual_sensors/*`; W8 owns routing.

## 16. Model card requirements

Standard sections plus: ppb/µg-m³ audit; hourly vs daily-max-8h product
definition; daytime window/timezone; radiation source decision; day/night
and high-tail performance; spatial vs MOS claim boundary; seasonal coverage
(no annual claim from one season).

## 17. Exact blockers / re-entry

Missing: all O3 ground truth; pairs/manifest; 10×20 diurnal matrix;
unit/averaging resolution; radiation source; land-use/chemistry covariates;
neighbor series; registry wiring; historical archive if old labels acquired.
Re-entry: O3 v3 manifest meeting gate with diurnal/seasonal coverage and unit
audit, then `arena/prompts/O3_BIASCORR.md`.

## 18. Evidence index

`models/NO2_O3_DEVELOPMENT_PLAN.md` §§3, 5–7 · O3 v2 manifest +
`O3_DATA_READINESS.md` · Stage-2 report §6 · Track C §3.1 O3, §6 ·
Track B §2.2 (544 O3 grid rows; 0 light/solar) · W5 probe 2026-12-30 ·
alignment spec · adapter · EstimateResult/registry contracts.
