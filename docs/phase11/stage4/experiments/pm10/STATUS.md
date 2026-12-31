# STATUS — `pm10-spatial` (Stage 4 W4 atmospheric track)

- **Model:** `pm10-spatial` — Egypt PM10 spatial background estimator (µg/m³, `spatial_estimation`).
- **Date:** 2026-12-31 (Stage 4, W4 — atmospheric model track advancement).
- **Scope:** `D:\YASEZ_HOME\projects\PERN-Clean\` only. **Docs-only:** no code, DB,
  manifest, artifact, registry or experiment file was written in the repo by W4.
  The only W4 execution was a `BEGIN READ ONLY` SELECT probe from the approved
  Temp directory (`%TEMP%\opencode\w4-atmos-probe.cjs`) plus two keyless GET
  contract checks. The original/protected workspace was not touched.
- **Prior briefs:** `docs/phase11/model_portfolio/models/pm10-spatial/{MODEL_SPECIFICATION,DATA_READINESS,ARENA_BRIEF}.md` (2026-12-30).

> ## One-line status
> **`pm10-spatial`: BLOCKED / DATA_INSUFFICIENT — 0 Class A/B labels, 0 eligible
> pairs/stations, no PM10 manifest; the only station PM10 is Class-C SC #92531
> (33 timed rows in the W4 probe vs 29 at W5, still gate-ineligible); the W3
> historical path supplies PM10 predictors (µg/m³) but no PM10 labels.
>
> **No PM10 experiment ran in Stage 4 W4.**

> **No experiment claim.** Stage 4's only executed study is the orchestrator's
> single-station **PM2.5** temporal bias study
> (`stage4/experiments/pm25-cairo-temporal-bias-study/REPORT.md`). Its PM10
> feature importance is a PM2.5-study diagnostic, **not** a PM10 result. No
> PM10 model was trained, scored, or registered by W4.

---

## 1. Current real data counts (W4 read-only verification)

Probe: read-only transaction against `pern_clean_dev`, 2026-12-30 ~22:25 UTC
(live ingestion was still running; counts can drift by a few rows per cycle).
`external_readings` total **1,930** (W5 brief: 1,923; Stage-2 report: 1,917).

### 1.1 PM10 label side

| Fact | W4 probe (2026-12-30/31) | W5 frozen brief (2026-12-30) |
|---|---:|---:|
| Class A/B PM10 labels | **0** | 0 |
| Eligible aligned PM10 pairs / stations | **0 / 0** (no PM10 manifest/config exists) | 0 / 0 |
| SC source rows carrying finite `pm10` | **295** | 291 |
| SC rows with `station_id` (92531) + pm10 | **63** | 59 |
| SC #92531 timed, distinct-hour PM10 rows | **33** (range stored 2026-12-25 20:57 → 12-30 23:58; values 0–41.47 µg/m³) | **29** |
| OpenAQ legacy rows with pm10 key (no time/station, regional, untrusted) | **106** | 106 |
| Physical `sensor_readings` / `device_readings` pm10-key rows | **2 / 3** (test/integration bursts, not a reference series) | 2 / 3 |

Interpretation of the drift: the SC device keeps ingesting (source total
296→303 rows; timed 26→33). The **33 timed rows are all at one Class-C
community station** (`sensor_community` → quality class C regardless of
`provenance='external_observation'`), so the eligible A/B count is unchanged at
**0**. The 33 label-hours overlap the current grid window (unlike the 2025 PM2.5
labels), so a future PM10 alignment config could emit *raw* cross-source pairs
at this one station — but no PM10 alignment has been run, **no pair count is
claimed**, and Class-C pairs are excluded from the gate.

### 1.2 PM10 predictor side (grid plane — never labels)

| Source | Rows with pm10 | Timed | Trusted + timed + finite (W4) |
|---|---:|---:|---:|
| `sentinel_5p` (CAMS via Open-Meteo; misnomer preserved) | 229 | 221 | **95** (103 `external_observation` rows, 95 timed; 126 `unknown`-provenance rows excluded) |
| `cams` (ADS-style adapter) | 96 | 0 | 0 |
| `waqi` (IAQI/index-constrained, no token) | 114 | 0 | 0 |
| OpenAQ legacy regional | 106 | 0 | 0 |

Frozen v2-era figure in the PM10 readiness doc: 228 / 220 / **94**; the +1 is a
newly ingested hourly grid row (max `observed_at` 2026-12-31 00:00). Grid PM10
stays a predictor/baseline only.

### 1.3 Registry / station tables

`environmental_stations` = **0**, `model_registry` = **0** (both re-verified).
No `*hist*` / `era5` / `cams_europe` source types exist in `external_readings`:
the Stage-4 W3 historical layer is a **file/cache fetcher**, not a DB writer,
and the orchestrator's 2025 dataset is file-based under
`stage4/data/pm25-cairo-2025/`.

---

## 2. Target-specific gate

Adopted unchanged from the PM2.5 spatial gate (PM10 is a spatial-estimation
product, not a bias-correction-only product):

- **Volume: ≥ 500 eligible Class A/B aligned pairs AND ≥ 20 distinct eligible
  stations** — an AND; current **0 / 0**.
- **Averaging compatibility declared before pairing:** SC P1 PM10 is an
  optical hourly-ish signal; CAMS PM10 is an hourly model slot; regulatory PM10
  is commonly a **24 h mean**. Hourly labels must not be mixed with daily
  targets. The v2 run recorded 0/296 station and 0/904 grid averaging
  declarations.
- **Dust coverage:** the labeled window must contain enough dust episodes to
  support a dust-regime claim; if none, report dust failure modes only. Whole
  dust episodes must stay on one side of the split.
- **Performance:** beat **direct CAMS PM10** on the combined station+time
  holdout — primary MAE (µg/m³), paired-bootstrap 95 % CI for ΔMAE < 0,
  suggested ≥ 5 % relative margin; RMSE/bias and per-station/class/season/
  dust-regime breakdowns; all baselines on identical splits.

The gas-style 10-station × 20-times minimum is not the PM10 gate, but note the
current position (1 Class-C station, 0 A/B) fails every weaker threshold too.

---

## 3. Exact missing data

1. **Any Class A/B reference PM10 station** in Egypt (EEAA names PM10 on its
   public pollutant menu — W2 expansion §2 — but publishes no station list,
   units, history or API; OpenAQ's four Egypt locations are PM2.5-inventoried
   and 1621200 returned PM2.5 only).
2. **A PM10 alignment config + manifest.** `POLLUTANT_CONFIGS` in
   `services/station-alignment.js` and the builder's `POLLUTANTS` list
   (`scripts/build-alignment-dataset.js:23`) cover **pm25/no2/o3 only**; no
   `pm10-manifest-v*.json` exists.
3. **≥ 500 pairs / ≥ 20 stations** with declared hourly-vs-daily averaging and
   unit verification (PM10 has no molar ppb conversion; both OM and the SC
   adapter use µg/m³).
4. **Dust-event and land-use predictors** (bare soil, roads, urban fraction,
   elevation); an independent dust-event feed (FIRMS is fire, not dust, and
   its 100 rows are quarantined).
5. **Neighbor-station PM10 series** for nearest/IDW/kriging;
   `environmental_stations` ingestion wiring (table empty).
6. **Wind direction** in the stored 2026 plane (0 rows per W5); the historical
   archive can supply it for past windows (§4).
7. **Historical/current window overlap for A/B labels** — the Class-C SC window
   overlaps the grid but cannot satisfy the label requirement.

Acquisition detail (W2 expansion): the OpenAQ backfill allow-list is
`new Set(['pm25','no2','o3'])` (`backfill-openaq-stations.js:44`), so **pm10
cannot be pulled by the current script even where a sensor exists**; adding it
is a separate reviewed code+test change with a unit/averaging audit, not a docs
action. WAQI JSON is IAQI (not concentration); raw PM10 concentrations need the
WAQI Data Platform or another reference source.

---

## 4. What the W3 historical predictor path can provide for PM10

The Stage-4 W3 generic fetcher
(`pern-backend/scripts/fetch-historical-predictors.js`, documented in
`stage4/data/HISTORICAL_RECONSTRUCTION.md`) reproduces the Stage-3 proof
(`data/egypt/HISTORICAL_PREDICTOR_EXPANSION.md`).

- **Variable:** Open-Meteo Air Quality `pm10` (CAMS), requested with
  `--vars aq --aq-vars pm10`; unit **µg/m³ verbatim** from `hourly_units`
  (re-confirmed by W4 live GET on 2025-02-02/03: `pm10: μg/m³`).
- **Proven Cairo window (2025-02-02 → 03-04, 744 h):** 744/744 non-null,
  full-window range **11.3–141.2 µg/m³** (Stage-3 transcript §9). The
  orchestrator's cached `stage4/data/pm25-cairo-2025/predictors.json` already
  contains this PM10 series as a PM2.5-study feature matrix.
- **Meteorology:** the archive endpoint supplies temperature/RH/precip/wind
  speed **and wind direction** (744/744 in the proven window; the current 2026
  POWER plane lacks direction), plus optional `shortwave_radiation` (not a
  core PM10 driver).
- **Geography caveat (important for dust):** at Cairo the default resolves to
  `cams_europe` (0.1°, ~11 km, hourly; cell 30.0/31.2, ~5.6 km). For Upper
  Egypt / western desert dust-source regions, forced `cams_europe` returns
  HTTP 400 (`No data is available for this location`, verified at Aswan
  24.09 N) — use `--aq-domain cams_global` (0.4°, native 3-hourly, hourly axis
  resampled; archive begins Aug 2022).
- **What it does NOT provide:** PM10 **labels**. The only 2025 Cairo station
  (1621200) has a PM2.5 sensor only; the 2025 reconstructed PM10 series is a
  predictor with nothing to predict against for PM10. The path becomes useful
  for PM10 only **after** PM10 reference labels for some station/window are
  acquired (EEAA delivery, OpenAQ PM10 sensor, WAQI Data Platform, campaign),
  at which point the same fetcher is run per station coordinate over the
  label-derived window (W3 recon §7.2: derive dates from labels, pad for
  lags). Treat reconstructed CAMS as a retrospective model product, not an
  observation, and check train/serve product consistency (archive/reanalysis
  vs the live OM product).

---

## 5. Baseline design (identical splits; none run by W4)

Reuse `pern-ai/app/virtual_sensors/baselines.py` and the PM10 brief §9:

1. **Direct CAMS PM10** (`direct_grid`) — incumbent; the model must beat the
   product it corrects.
2. **Nearest station PM10** (`nearest_station`) — evaluable only once ≥2
   stations exist.
3. **Inverse-distance weighting** (`inverse_distance_weighting`, power
   parameter, target station excluded).
4. **Train-only climatology** — month×hour PM10 normal; optionally a
   PM2.5↔PM10 ratio baseline via `pm10_ratio_climatology` (ratio-of-means
   fitted on train only; note the helper's default direction is
   target~`pm10`, so for a PM10 target set `predictor_field` explicitly to a
   legitimate inference-time PM2.5 input such as grid PM2.5 — never the
   target station's concurrent PM2.5 if that changes the product definition).
5. Persistence optional.

Today only direct CAMS is computable and it is **unscorable without labels**;
the other baselines are `not_evaluable`. No baseline number may be reported
until a gated dataset exists.

---

## 6. Feature schema sketch (inference-time only)

| Group | Feature | Source / field | Status today |
|---|---|---|---|
| Grid primary | `cams_pm10` | `sentinel_5p.parameters.pm10.value` (µg/m³) or historical cache `pm10` | 95 trusted timed rows; archive path proven |
| Grid co-pollutants | `cams_pm25`, `cams_no2`, `cams_o3`, `cams_co`, `cams_so2`, AOD | same record / cache | present; PM2.5/PM10 ratio candidate |
| Meteorology | `temp_c`, `rh_pct`, `wind_speed_kmh`, `wind_dir_deg` → `wind_u/wind_v`, `precip_mm`, pressure | POWER/OM plane; archive for history | direction 0 rows in 2026 plane; archive complete for 2025 |
| Calendar | `hour_sin/cos`, `doy_sin/cos`, `is_weekend` | derived UTC | available |
| Dust/season | antecedent dryness, wind-run; dust-event flag | independent ingested source only | **absent** — do not invent from PM10 itself |
| Neighbors | `pm10_nearest`, `pm10_idw`, station count/radius, trailing regional mean (target excluded) | station network | absent (1 Class-C station) |
| Land use | bare-soil/urban fraction, roads, elevation | external GIS | **not ingested** |
| Forbidden | station ID, memorized coords without block proof, concurrent target PM10, future CAMS/reanalysis, simulated/seeded rows, target-derived dust flags | — | banned |

Missing inputs must degrade explicitly (null + mask), never be filled from the
target or from simulated fallback.

---

## 7. Validation design (protocol; not executed)

1. **Manifest first:** extend the alignment config/builder to PM10 with
   canonical µg/m³, declared averaging rule, 60-min/25-km backward-only match
   (`station-alignment.js`), checksums and exclusion accounting; archive
   `leakage.check_pair_dataset` output.
2. **Split:** `splits.station_time_holdout(rows, station_field, time_field,
   test_frac=0.3, test_stations=..., cutoff=...)` — held-out whole stations
   **and** later period with an isolation gap; spatial blocks / leave-region-
   out (Cairo vs Delta vs coast vs Upper Egypt); whole dust episodes assigned
   to one side; chronological only (no random hourly splits). With one
   station, only temporal MOS is possible and must be labelled MOS, not
   spatial.
3. **Metrics:** `metrics.mae/rmse/bias/r2` + `per_group_metrics` by station,
   site class, season, dust vs normal, concentration bin; paired-bootstrap CI
   on ΔMAE; every number carries n, stations, span, snapshot.
4. **Leakage:** no future predictors; target station excluded from neighbor
   features; no ID/coordinate memorization; train-only scalers/imputers/
   climatology; dedupe; unit/averaging audit.
5. **Uncertainty:** `uncertainty.SplitConformalUncertainty` (min 30 calibration
   points, nominal 0.90) on a third disjoint split; dust-tail
   non-exchangeability stated; event-specific coverage reported.
6. **Acceptance:** gate met; beat direct CAMS with CI; all baselines; subgroup
   residuals; leakage audit; masking; coverage; reproducible bundle + model
   card (averaging declaration and dust counts/performance mandatory).
   Failure to beat CAMS ⇒ no ship/register/claim.

---

## 8. Concrete next action

**Primary (acquisition owner; the only gate-moving work):** run the W2
Stage-4 acquisition sequence for PM10 — (a) keyed
`GET /v3/locations/{id}` sensor audit for OpenAQ 1621200/352828/6528506/6552064
recording whether any carries a **pm10** sensor with units; (b) WAQI token +
Data Platform raw-concentration request; (c) EEAA data request (PM10 is
officially named). Do **not** add `pm10` to the backfill allow-list without a
separate reviewed code+test change and unit/averaging audit.

**Then (data engineering):** once any A/B PM10 source is ingested with stable
identity/time/units, add the PM10 pollutant config + manifest, verify the
500/20 gate and averaging compatibility, and only then execute the PM10 Arena
prompt (`docs/phase11/arena/prompts/PM10_SPATIAL.md`). If PM10 labels arrive for
a historical window, reconstruct predictors with
`fetch-historical-predictors.js` using `cams_europe` for northern Egypt and
`cams_global` for Upper Egypt/desert coordinates.

**No-label preparation W4 did not perform:** no training, no grid-to-grid
"experiment", no scoring of the 33 Class-C rows. Grid-only PM10 values are
predictors, never labels.

---

## 9. Evidence index

- PM10 brief trio: `model_portfolio/models/pm10-spatial/` · Arena prompt
  `arena/prompts/PM10_SPATIAL.md`.
- W4 DB probe: `%TEMP%/opencode/w4-atmos-probe.cjs` (READ ONLY; output
  `w4-atmos-out-utf8.json`); unit forensics `w4-unit-forensics.cjs`; live
  contract check `w4-live-units.cjs` (2026-12-30 ~22:40 UTC).
- Stage-4 ledger `PHASE_11_STAGE_4_EXECUTION.md` · W2 expansion
  `stage4/data/EGYPT_AIR_QUALITY_EXPANSION.md` §2/§4 · W3 reconstruction
  `stage4/data/HISTORICAL_RECONSTRUCTION.md` §2.3/§7 · Stage-3 proof
  `data/egypt/HISTORICAL_PREDICTOR_EXPANSION.md` §4.3/§9.
- Code: `services/station-alignment.js` (gate/configs),
  `scripts/build-alignment-dataset.js`, `lib/units.js`,
  `services/data-normalizer.js`, `services/sources/sentinel5p-source.js`,
  `scripts/backfill-openaq-stations.js:44`,
  `pern-ai/app/virtual_sensors/{splits,leakage,metrics,uncertainty,baselines}.py`.
