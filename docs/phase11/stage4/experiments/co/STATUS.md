# STATUS — `co-est` (Stage 4 W4 atmospheric track)

- **Model:** `co-est` — Egypt CAMS CO grid-to-point estimator / bias correction (`grid_bias_correction`; serving target µg/m³ per spec).
- **Date:** 2026-12-31 (Stage 4, W4).
- **Scope:** `D:\YASEZ_HOME\projects\PERN-Clean\` only. **Docs-only:** W4 wrote no
  code/DB/manifest/artifact/registry rows and ran no CO experiment. Evidence:
  read-only Temp pg probes (`w4-atmos-probe.cjs`, `w4-unit-forensics.cjs`) and
  one keyless Open-Meteo GET unit check.
- **Prior briefs:** `model_portfolio/models/co-est/{MODEL_SPECIFICATION,DATA_READINESS,ARENA_BRIEF}.md`.

> ## One-line status
> **`co-est`: BLOCKED / DATA_INSUFFICIENT — 0 station CO labels, 0 CO manifest,
> 0 physical `co` rows and 0 MQ validation pairs; 95 trusted timed CAMS/OM CO
> predictor rows (W4; was 94) plus a proven historical CO predictor path, with
> a ppm/ppb/µg-m³ unit audit and a hard CO≠CO₂/MQ boundary.
>
> **No CO experiment ran in Stage 4 W4.**

> **No experiment claim.** The only Stage-4 study is the orchestrator's
> single-station **PM2.5** temporal study
> (`stage4/experiments/pm25-cairo-temporal-bias-study/REPORT.md`); CO appears
> there only as a PM2.5 feature column. It is not a CO result.

---

## 1. Current real data counts (W4 read-only verification)

Probe against `pern_clean_dev`, 2026-12-30 ~22:25–22:40 UTC; live ingestion may
move grid counts by a row or two. `external_readings` total **1,930**.

### 1.1 CO label side

| Fact | W4 probe | W5 brief |
|---|---:|---:|
| Station-scope CO labels | **0** | 0 |
| CO alignment manifest / config | **none** (builder configs pm25/no2/o3 only; no `co` entry) | none |
| Physical `sensor_readings` / `device_readings` CO-key rows | **0 / 0** | 0 / 0 |
| Canonical MQ (`mq`/`co`) validation pairs | **0** | 0 |
| Sensor.Community CO key | **0** (PM-only device) | 0 |
| OpenAQ station 1621200 parameter keys | **pm25 only (717 rows)** — no CO sensor | PM2.5-only backfill |
| Legacy OpenAQ regional rows with co key (no time/station) | **106** | 106 |
| WAQI rows with co key (untimed; IAQI/index constrained) | **114** | 114 |

The 106/114 undated regional rows (raw bare `co: 470` snapshots) are
`geo_scope=regional`, untrusted, `observed_at=NULL` — context plane, never
labels. The `cams` ADS-style adapter maps **no CO** (0 rows); CO grid values
come from the Open-Meteo `sentinel_5p` path only.

### 1.2 CO predictor side

| Source | Rows with co | Timed | Trusted + timed + finite (W4) |
|---|---:|---:|---:|
| `sentinel_5p` (CAMS/OM `carbon_monoxide`) | 229 | 221 | **95** (103 `external_observation`, 95 timed; 126 `unknown` excluded) |
| `waqi` | 114 | 0 | 0 |
| OpenAQ legacy | 106 | 0 | 0 |
| `cams` | **0** (adapter does not map CO) | 0 | 0 |

`environmental_stations` = 0, `model_registry` = 0. No historical
(`*hist*`/era5) rows in the DB; the W3 historical layer is file/cache based.

---

## 2. Identity boundaries — CO vs CO₂ vs MQ proxies (required reading)

Three distinct things are easy to conflate; this model is only the first.

1. **CO = carbon monoxide** (molar mass **28.01 g/mol**), a short-lived primary
   combustion pollutant. This `co-est` target is ambient CO concentration from
   the CAMS CO field + met + time, at **background/regional scale**.
2. **CO₂ = carbon dioxide** is a different molecule, a long-lived greenhouse
   gas, canonically **ppm** in `lib/units.js` (`co2:'ppm'`). Open-Meteo exposes
   CO₂ through the separate **CAMS Greenhouse Gas Forecast** product
   (`carbon_dioxide`, ppm; Stage-3 expansion doc §3.1), **not** the AQ
   `carbon_monoxide` variable. **Never substitute CO₂ for CO**, never join a
   CO₂ sensor/feature to a CO target, and do not let the similar key names
   (`co` vs `co2`) collapse in feature schemas or JSON parsing.
3. **MQ-series metal-oxide sensors (MQ-7 CO-specific; MQ-135 broad
   air-quality/CO₂/NH₃/NOx/alcohol proxy)** are a **`sensor_calibration`**
   problem: device raw signal → reference CO via co-located pairs. PERN has
   **0 physical `co` rows and 0 canonical MQ validation pairs**. That track is
   the Inventory's class-C "CO station ML" item and is **not `co-est`**; it
   must not reuse this grid model's data, features or claims. MQ-135 is not
   CO-specific (cross-sensitivity); an MQ-7 still needs individual calibration
   and RH/temp handling.

Near-source plumes (traffic junctions, generators, industrial stacks) are
outside the defensible scope without source/activity predictors; the model
targets background screening and broad urban-vs-background contrast.

---

## 3. Unit audit — ppm / ppb / µg/m³ (CO-specific)

1. **Open-Meteo / CAMS API: µg/m³.** W4 live GET re-confirmed
   `hourly_units.carbon_monoxide = "μg/m³"` (2025-02-02/03, `cams_europe`);
   Stage-3 full-window range **166–798 µg/m³** over 744 h. The adapter tags
   leaves `ug/m3`; `raw_response` retains raw values (sampled `co 513`,
   `443`, `198`, `295 µg/m³`).
2. **Persisted canonical `parameters`: ppb.** `data-normalizer.js` →
   `lib/units.js` canonicalizes CO to **ppb** (`CANONICAL_UNITS.co='ppb'`).
   W4 samples verify conversion at the fixed 25 °C / 24.45 L/mol constants:
   `ppb = µg/m³ × 24.45 / 28.01` → 513 → **447.80 ppb** ✓, 443 → 386.70 ✓,
   198 → 172.83 ✓; stored timed range **172.83–738.48 ppb**, each with
   `source_unit:'ug/m3'`.
3. **OpenAQ reference CO is commonly reported in ppm** (and sometimes ppb or
   µg/m³ per measurement). Conversion chain: ppm → ppb ×1000;
   `µg/m³ = ppb × 28.01 / 24.45` (or directly
   `µg/m³ = ppm × 1000 × 28.01 / 24.45` at 25 °C). Use the **per-value unit**,
   reject ambiguous rows, and never join ppm labels to µg/m³ predictors as if
   equal. Regulatory CO limits are often expressed in **mg/m³** (8 h) —
   declare the reporting unit; `lib/units` supports mg/m³↔µg/m³ ×1000.
4. **Manifest gap:** there is no CO `POLLUTANT_CONFIGS` entry;
   `getPollutantConfig('co')` falls back to `unitFor('co')` = **ppb** with the
   shared 60-min/25-km windows. The model spec's serving unit is **µg/m³**.
   The v1 CO manifest must settle canonical unit, averaging (hourly vs 8 h),
   and the fixed-25 °C vs T/P-aware conversion question before any pair.
5. Legacy/WAQI bare values are **assumed ppb** (`unit_source:'assumed'`; e.g.
   `co:470`) and excluded regardless.

---

## 4. Target-specific gate

- **Task-specific grid-bias-correction gate:** **≥ 10 eligible Class A/B
  stations × ≥ 20 paired times/station** (≥ 200 pairs), ≥ 30 distinct days,
  **≥ 2 held-out stations × ≥ 20 later test pairs**.
- **Class coverage condition (CO-specific):** the station set must include at
  least one **urban-background** and one **near-source/road/industrial**
  class, **or the claim is explicitly restricted to background conditions**.
  Near-source and background stations must not be pooled into one score.
- **Shared manifest gate:** 500 pairs / 20 stations also reported; reconcile
  at consolidation. Fewer stations ⇒ station-MOS only.
- **Performance:** beat direct CAMS CO on combined holdout (MAE primary,
  paired-bootstrap 95 % CI ΔMAE < 0, suggested ≥ 5 % margin); report bias,
  RMSE, high-tail error, per-station/class/hour/season residuals; compare all
  four baselines. If no candidate beats direct CAMS, **reject** rather than
  promote.

Current position: **0 against every element**. Scientific value is expected to
be limited (CO is short-lived and source-dominated; grid→point downscaling is
weak) — the gate decides, and the id remains a documented research candidate
if acquisition cannot reach it.

---

## 5. Exact missing data

1. **Ground-truth CO stations** (OpenAQ CO locations — sparse globally; WAQI
   Data Platform concentrations; EEAA — CO is officially named but no station
   list/history/units are public; targeted campaigns near traffic/industry).
2. **CO is not in the OpenAQ backfill allow-list**
   (`new Set(['pm25','no2','o3'])`, `backfill-openaq-stations.js:44`): even a
   location with a CO sensor cannot be pulled by the current script. Adding
   `co` (and `pm10`) is a separate reviewed code+test change with the §3 unit
   audit — not a docs action.
3. **CO alignment manifest/config** with pairs, checksums, exclusions, unit
   and averaging audit.
4. **10 × 20 matrix** with background + near-source class coverage (or a
   declared background-only scope).
5. **Source/activity predictors:** traffic, emissions inventory,
   generator/industrial locations, fire radiative power. FIRMS's 100 rows are
   **quarantined** and are not validated CO sources; do not use them as
   confirmed CO truth/features without validation.
6. Wind direction in the current plane (0 rows; archive can supply for past
   windows); neighbor CO series; registry wiring (`environmental_stations`=0).
7. Historical CAMS archive alignment if historical labels are acquired.

---

## 6. What the W3 historical predictor path can provide for CO

- **Variable:** `carbon_monoxide` on the AQ endpoint,
  `--vars aq --aq-vars carbon_monoxide`; source unit **µg/m³** (§3). Proven
  Cairo 2025 window: 744/744 non-null, **166–798 µg/m³** (Stage-3 transcript);
  the orchestrator's `predictors.json` already contains the series (used only
  as a PM2.5 feature).
- **Combustion co-markers:** `nitrogen_dioxide`, `pm2_5`, `pm10`, `sulphur_dioxide`
  in the same CAMS cache.
- **Meteorology:** wind speed/**direction** (direction complete in the
  historical window), temp, RH, pressure/precip via the archive; inversion
  indicators may be derived from met only.
- **Domain/depth:** `cams_europe` 0.1° hourly back to 2013 at Cairo (default);
  `cams_global` 0.4°/3 h-native for locations outside the Europe domain
  (industrial cities/Upper Egypt; pre-Aug-2022 null-filled).
- **No labels:** the 2025 Cairo station is PM2.5-only, so the reconstructed CO
  series has no CO target. The path is useful only after CO reference data for
  a station/window is acquired; derive fetch dates from those labels (W3 recon
  §7.2).
- **Product consistency:** historical retrospective CAMS (possible
  reanalysis/archive) vs the live OM product must be recorded and checked;
  same-family CAMS features against CAMS-derived labels are model-vs-model
  fusion, not independent observation.

---

## 7. Baseline design (identical splits; none run)

From the CO brief §9:

1. **Direct CAMS CO** (`direct_grid`) — incumbent.
2. **Nearest station CO** (`nearest_station`).
3. **IDW CO** (`inverse_distance_weighting`).
4. **Train-only climatology** — month×hour×day-type CO normal and optional
   train-only CAMS-residual bias climatology.
5. Persistence optional.

Method ladder: linear/hour-stratified CAMS CO bias → quantile calibration for
high-CO tails → met-conditioned GBM/RF under spatial blocks → residual
interpolation only if a network materializes. Given source-dominated variance,
complexity is unlikely to beat the simple rung; the gate decides.

---

## 8. Feature schema sketch

| Group | Feature | Source / field | Status |
|---|---|---|---|
| Grid primary | `cams_co` | `sentinel_5p.parameters.co` (stored ppb + `source_unit=ug/m3`) / historical `carbon_monoxide` (µg/m³) | 95 trusted timed rows; history proven |
| Combustion co-markers | `cams_no2`, `cams_pm25/pm10`, `cams_so2` | same record/cache | present |
| Meteorology | wind speed/dir→u/v, temp, RH, pressure, precip; boundary-layer/inversion proxy if sourced | POWER/OM; archive for history | direction missing in 2026 plane |
| Calendar | rush-hour indicators, `hour_sin/cos`, `dow`/weekend, `doy_sin/cos` | derived | available |
| Neighbors | nearest/IDW/regional CO (target excluded) | stations | absent |
| Source/activity | traffic/emissions/industrial/generator locations, FRP | external; FIRMS quarantined | **absent** |
| Forbidden | CO₂/`co2` substitution, MQ raw signal in this grid model, station ID in spatial model, concurrent target, future CAMS, quarantined FIRMS as truth, simulated/seeded/grid-as-label | — | banned |

---

## 9. Validation design (protocol; not executed)

1. **Dataset contract:** CO v1 manifest/config with canonical unit, ppm/ppb/
   µg-m³ conversion audit, hourly-vs-8 h averaging, 60-min/25-km backward
   alignment, dedupe, checksums and exclusions; `leakage.check_pair_dataset`.
2. **Split:** `splits.station_time_holdout(...)` + city blocks (Cairo vs
   Alexandria/Suez/Helwan); whole pollution episodes one side; chronological;
   **background and near-source stations reported as separate strata**; third
   conformal split.
3. **Metrics:** MAE/RMSE/bias in the declared unit; high-tail metrics;
   per-class/hour/season residuals; optional threshold-exceedance diagnostics
   secondary to concentration error; paired-bootstrap ΔMAE CI; n/stations/
   span/snapshot on every number.
4. **Leakage:** no future CAMS; no same-hour activity data unavailable at
   inference; any fire/source feature operational and as-of; target label
   excluded; no station-ID in the spatial model; train-only transforms.
5. **Uncertainty:** split-conformal (min 30, nominal 0.90); CO's heavy-tailed
   near-source events violate exchangeability — intervals are
   background-regime guarantees only; report tail coverage separately.
6. **Acceptance:** manifest + unit audit + gate; beat direct CAMS with CI and
   ≥5 % suggested margin; class-stratified residuals; all baselines; leakage/
   masking/coverage; reproducible bundle; model card with ppm audit,
   background-only vs near-source validity, source-predictor absence, tail
   performance, and the explicit non-relation to MQ-device calibration.

---

## 10. Concrete next action

1. **Acquire CO reference data and settle units together:** keyed OpenAQ
   `/locations/{id}` sensor audit for CO (and units), WAQI Data Platform,
   reviewed EEAA request (CO named); any campaign data must carry per-value
   units and averaging.
2. **Request the allow-list/code change** (orchestrator/backend owner): add
   `co` (and `pm10`) to `ALLOWED_PARAMS` with the unit/averaging audit and
   tests — W4 docs-only does not edit it.
3. **Decide scope:** background-only claim vs requiring background +
   near-source class coverage; record the decision in the future manifest.
4. On first A/B CO ingestion: add the CO pollutant config/manifest, verify the
   10×20 matrix (and 500/20 reconciliation), then run
   `arena/prompts/CO_EST.md`. If acquisition cannot reach the gate, keep
   `co-est` as a documented research candidate and **do not train or register
   it**; route any MQ-device work to the separate `sensor_calibration` track.
5. Historical reconstruction (W3 fetcher, label-derived window, correct
   domain) follows labels — do not fetch/score grid-only CO as an experiment.

---

## 11. Evidence index

- CO brief trio (`co-est`) · Inventory §7 class-C MQ item distinction.
- W4 probes: `%TEMP%/opencode/w4-atmos-probe.cjs`, `w4-unit-forensics.cjs`,
  `w4-live-units.cjs`.
- W2 expansion `stage4/data/EGYPT_AIR_QUALITY_EXPANSION.md` §2 (CO row) · W3
  reconstruction `stage4/data/HISTORICAL_RECONSTRUCTION.md` §2.3/§7.1 ·
  Stage-3 proof `data/egypt/HISTORICAL_PREDICTOR_EXPANSION.md` §3.1/§4.3/§9
  (CO₂ GHG product distinction).
- Code: `services/station-alignment.js` (fallback canonical via `unitFor`),
  `lib/units.js` (CO mass 28.01; `co` ppb, `co2` ppm),
  `services/data-normalizer.js`, `services/sources/sentinel5p-source.js`
  (CO mapping; `cams` adapter lacks it),
  `scripts/backfill-openaq-stations.js:44`,
  `pern-ai/app/virtual_sensors/{splits,leakage,metrics,uncertainty,baselines}.py`.
