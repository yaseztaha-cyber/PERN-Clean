# Model Specification — `so2-est`

Portfolio: Phase 11 Stage 3 W5 — Atmospheric ML portfolio briefs.
Date: 2026-12-30. Scope: `D:\YASEZ_HOME\projects\PERN-Clean\` only.
DOCS-ONLY: no code/artifact/DB changes; original workspace read-only.

> ## SCREENING DECISION: **REJECTED for current Arena/model development.**
>
> **Status: `DATA_INSUFFICIENT` + scientifically non-identifiable under the
> current predictor set. No Arena prompt is issued for `so2-est`
> (`arena/prompts/` intentionally contains no `SO2_EST.md`).**
>
> Reasons (all required; see §5 and `DATA_READINESS.md` for exact counts):
> 1. **Zero ground-truth SO2 labels** — no station-scope SO2 row exists in
>    PERN; no SO2 alignment manifest exists.
> 2. **No usable predictor matrix for a defensible field model** — raw CAMS/OM
>    SO2 grid rows exist (228 total / 94 trusted timed), but there is no
>    aligned/validated predictor dataset, no source/activity inventory, no
>    plume/transport predictor, and **no true Sentinel-5P/TROPOMI SO2 column
>    retrieval** (the stored `sentinel_5p` feed is CAMS via Open-Meteo, a
>    model product, not satellite columns). The dispatch phrase "0 labels and
>    no predictor" is precise at the *usable-model* level: raw grid leaves are
>    not an aligned, inference-complete predictor set.
> 3. **Identifiability / false-precision risk** — surface SO2 is
>    plume-dominated (industry, ports, power, smelters). A smooth regional
>    regression over sparse/absent stations would fabricate a continuous
>    field where the physics is point-source plumes (Track C §3.1, class C).
>
> This is not "never model SO2"; it is "not a portfolio Arena candidate under
> current data". A **named source-region pilot** with reference stations or a
> measurement campaign, source inventory, transport/column predictors, and
> an alignment manifest can re-screen it (§17).

## 1. Identity card

| Field | Value |
|---|---|
| Unique `model_id` | **`so2-est`** |
| Track C alias | SO2 CAMS→ground candidate, Track C §3.1/§4 (**class C research**) |
| Display name | SO2 source-region estimation / bias correction (proposed) |
| Target variable | Sulphur dioxide (SO₂) concentration |
| Target unit | **µg/m³** (adapter declaration; OpenAQ may use ppb — conversion audit required) |
| Target time base | Hourly convention; averaging undeclared |
| Intended type if revived | **`grid_bias_correction`** for a source-region product; a plume/source model would be a separate type |
| Serving mode (future) | `predictNow` nowcast |
| EstimateResult `kind` (future) | `ml_estimate` |
| Registry `model_type` (proposed) | `virtual_sensor_biascorr` |
| Deployment status today | **`rejected` at screening** (no artifact; `model_registry` = 0) |
| Arena prompt | **None — deliberately skipped (rejection decision)** |

## 2. Intended use (conditional)

If re-admitted after a source-region data campaign: estimate SO2
concentration **within a declared industrial/port source region** (e.g.
Alexandria port/industrial corridor, Suez/Ain Sokhna, Helwan) for screening
and exposure, with explicit plume-vs-background labelling. A general
Egypt-wide smooth SO2 virtual field is **not** an intended use under current
predictors.

Out of scope now: any trained SO2 model; relaying CAMS SO2 as a PERN virtual
sensor; claiming nationwide SO2 spatial coverage; device calibration (no SO2
sensors exist).

## 3. Egypt scope

Egypt source regions are the only defensible initial scope: Mediterranean
ports (Alexandria), Suez Canal industrial/port corridor, Greater Cairo
industrial zones, and power/heavy-industry sites. Nationwide background SO2
is expected to be low and dominated by elevated plumes; a country-wide
interpolation would be mostly extrapolation. No SO2 reference station is
ingested for any region.

## 4. Task-type distinction

- **`grid_bias_correction`** (conditional future form): CAMS SO2 →
  station SO2 at co-located sites; requires station labels.
- `spatial_estimation`: neighbor-driven field — impossible without an SO2
  network and scientifically misleading for plumes at low density.
- `sensor_calibration`: device raw signal — no SO2 devices in PERN.
- A future **plume/source model** (source inventory + wind/transport +
  optionally TROPOMI columns) is a distinct research product, not a smooth
  spatial estimator.

## 5. Data status (summary; exact counts in `DATA_READINESS.md`)

- Station-scope SO2 labels: **0** (Sensor.Community has no SO2 key; OpenAQ
  SO2 = 106 legacy rows with no `observed_at`/`station_id`, regional scope;
  physical `so2` key count 0).
- Grid SO2 raw rows: `sentinel_5p` 228 (220 timed; **94 trusted timed
  finite**), `cams` 96, `waqi` 114, OpenAQ legacy 106 — all predictor-plane
  products, never labels.
- No SO2 manifest, no aligned pairs, no station registry rows.
- No TROPOMI SO2 column retrieval ingested; `sentinel_5p` naming is legacy
  debt for a CAMS/OM model feed.

## 6. Target definition and units

SO2 mass concentration µg/m³ (or ppb with T/P conversion; SO2 molar mass
64.07 g/mol). Declare hourly vs 24 h regulatory averaging. Plume
measurements are highly variable at sub-hour scales; time tolerance and
grid representativeness must be stricter than for regional PM.

## 7. Proposed inference-time features (future pilot)

| Group | Features | Availability today |
|---|---|---|
| Grid | CAMS SO2 (+ aerosol index, NO2, met) | Raw rows exist; no aligned dataset |
| Source inventory | stack/port/power locations, emissions, fuel type | **Absent** |
| Transport | wind speed/direction, boundary layer, stability | Wind speed exists; **wind direction 0 rows**; BL/stability absent |
| Satellite columns | TROPOMI SO2 column | **Not ingested** (would be a new source/adapter) |
| Neighbor stations | nearest/IDW SO2 | No stations |
| Time | hour, season, working-day/operations calendar | Derivable; operations calendar absent |

Without source/transport/column features the model has no mechanism to
resolve plumes and would learn only broad grid bias — which is not enough to
justify a new virtual sensor over relaying CAMS.

## 8. Method ladder (only after re-admission)

Per-source-region linear/quantile CAMS correction → met/source-conditioned
GBM under spatial-block validation → plume-aware dispersion/statistical
hybrid or residual kriging only with dense campaign data. A smooth
nationwide LUR is explicitly not the target.

## 9. Baselines (required in any future evaluation)

1. **Direct CAMS SO2** (`direct_grid`) — incumbent.
2. **Nearest station SO2** (`nearest_station`).
3. **IDW SO2** (`inverse_distance_weighting`) — expected to perform poorly
   for plumes; that result is informative.
4. **Climatology** — train-only month×hour normal and CAMS-bias climatology.
5. For a plume pilot: source-distance/wind-sector climatology as an
   additional baseline.

Today none are scoreable (no labels).

## 10. Gate (conditional)

- **General spatial/bias-correction product:** same
  **≥10 stations × ≥20 paired times/station** matrix (≥200 pairs), ≥30 days,
  ≥2 held-out stations × ≥20 later test pairs, plus source-class coverage.
- **Source-region pilot alternative:** a predeclared corridor with either
  ≥5 reference/campaign sites × ≥4 weeks of paired hourly data **or** the
  10×20 matrix, plus the source/transport/column predictors in §7.
- Shared manifest gate 500/20 remains the platform readiness reference.
- Performance: beat direct CAMS SO2 on held-out data (MAE primary;
  bootstrap CI ΔMAE < 0; suggested ≥5% margin) **and** demonstrate
  source-region value (wind-sector/source-distance residual structure
  improved); otherwise reject.

## 11. Holdout design (future)

Combined `station_time_holdout`; for plumes, hold out whole source regions
or wind sectors and whole episodes (never random hours); report per site,
source class, wind sector, and episode; third conformal split. A model that
only interpolates between co-located campaign sites has not demonstrated
source-region transfer.

## 12. Leakage rules

Standard rules apply (no future CAMS/reanalysis; target label excluded from
features; no station-ID in spatial model; no grid-as-label; train-only
transforms; dedupe; unit audit; `check_pair_dataset`). SO2-specific:
wind-sector/source features must be forecast/as-of at prediction time;
post-hoc source attribution or same-episode plume labels must not be encoded
as features; campaign data must be split by site and episode, not by row.

## 13. Uncertainty

Split-conformal (min 30 calibration points, nominal 0.90) only if enough
pairs exist; plume tails are strongly non-exchangeable — report
episode/wind-sector coverage and expect marginal intervals to under-cover
extremes; no interval below minimum n; EstimateResult both-bounds-or-neither.

## 14. Metrics and acceptance

MAE/RMSE/bias; high-concentration/episode metrics; per-site/source/wind-sector
residuals; false-precision check (predictions far from sources must not show
unjustified spatial detail). Acceptance additionally requires the model to
beat direct CAMS and to add source-aware value; failure ⇒ remain rejected.

## 15. Artifact interface (only if revived and accepted)

Bundle `pern-ai/models/virtual_sensors/so2-est/<version>/` with model,
feature schema, preprocessing (unit conversion), calibration, eval report,
dataset ref, card, sha256. Registry: `id='so2-est'`,
`model_type='virtual_sensor_biascorr'`, `target_variable='so2'`,
`training_dataset_hash`, metrics, `status='candidate'`. Serving via
`predictNow` with `kind:'ml_estimate'` or non-ok null. W8 owns routing.
**No artifact or registry row is created in Stage 3.**

## 16. Model card requirements (future)

Standard sections plus: source-region definition and source inventory;
plume-vs-background scope; wind-sector/episode validation; column-data
provenance if used; explicit non-applicability away from sources;
ppb/µg-m³ audit; spatial vs MOS vs plume-model claim boundary.

## 17. Exact missing data and re-entry conditions

Missing today:

1. **All SO2 ground truth** (0 station rows; 0 physical SO2).
2. **SO2 alignment manifest/pairs** (no builder config for SO2).
3. **Source/activity inventory and wind direction / boundary-layer
   predictors.**
4. **True SO2 column retrievals** (TROPOMI) if a plume/column approach is
   pursued — new ingestion required.
5. Unit/averaging declarations; station-registry wiring; neighbor series.

Re-entry path: (a) acquire reference/campaign SO2 in a named source region;
(b) ingest source inventory + wind/transport (and optionally TROPOMI
columns); (c) build an SO2 manifest meeting the §10 gate with site+episode
holdout; (d) re-screen as `grid_bias_correction` or a distinct plume model;
(e) only then write an Arena prompt. Until then the absence of an Arena
prompt is the intended deliverable.

## 18. Evidence index

Track C §3.1 SO2 (class C), §4 matrix, §5 · Track B §2.1 (physical so2 = 0),
§2.2 (544 SO2 grid rows) · W5 read-only probe 2026-12-30 (sentinel 228/220/94;
cams 96; waqi 114; openaq 106; station SO2 0) · Stage-2 report §4 ·
`sentinel5p-source.js` (CAMS identity; SO2 mapping) ·
`VIRTUAL_SENSOR_INVENTORY.md` §7/§9 · `STATION_ALIGNMENT_SPEC.md`.
