# STATUS — `o3-biascorr` (Stage 4 W4 atmospheric track)

- **Model:** `o3-biascorr` — Egypt CAMS O₃ grid bias correction (`grid_bias_correction`; serving target µg/m³ per spec).
- **Date:** 2026-12-31 (Stage 4, W4).
- **Scope:** `D:\YASEZ_HOME\projects\PERN-Clean\` only. **Docs-only:** W4 wrote no
  code/DB/manifest/artifact/registry rows and ran no O₃ experiment. Evidence:
  read-only Temp pg probes (`w4-atmos-probe.cjs`, `w4-unit-forensics.cjs`) and
  two keyless Open-Meteo GET checks (AQ units; archive radiation variables).
- **Prior briefs:** `model_portfolio/models/o3-biascorr/{MODEL_SPECIFICATION,DATA_READINESS,ARENA_BRIEF}.md`; plan `models/NO2_O3_DEVELOPMENT_PLAN.md`.

> ## One-line status
> **`o3-biascorr`: BLOCKED / DATA_INSUFFICIENT — 0 station O₃ labels, 0 pairs, 0
> stations (empty v2 manifest); 95 trusted timed CAMS/OM O₃ predictor rows (W4;
> was 94) plus a proven historical O₃ + radiation path, but the ppb↔µg/m³ audit
> and the day/night + daily-max-8h protocol are unresolved.
>
> **No O₃ experiment ran in Stage 4 W4.**

> **No experiment claim.** The only Stage-4 study is the orchestrator's
> single-station **PM2.5** temporal study
> (`stage4/experiments/pm25-cairo-temporal-bias-study/REPORT.md`); O₃ appears
> there only as a PM2.5 feature column. It is not an O₃ result.

---

## 1. Current real data counts (W4 read-only verification)

Probe against `pern_clean_dev`, 2026-12-30 ~22:25–22:40 UTC; live ingestion may
move grid counts by a row or two. `external_readings` total **1,930**.

### 1.1 O₃ label side

| Fact | W4 probe | Frozen W5 / v2 manifest |
|---|---:|---:|
| Station-scope O₃ labels (any class) | **0** | 0 |
| v2 manifest raw / eligible pairs / stations | not rebuilt by W4 (docs-only) | **0 / 0 / 0** (`o3-manifest-v2.json`; empty-pairs sha256 `e3b0c442…b855`) |
| Sensor.Community O₃ key | **0** (PM-only device) | 0 |
| OpenAQ station 1621200 parameter keys | **pm25 only (717 rows)** — no o3 sensor | PM2.5-only backfill |
| Physical `sensor_readings` / `device_readings` o3-key rows | **2 / 0** (ESP32-Cairo-001 test burst; not a reference series) | 2 / 0 |
| Legacy OpenAQ regional rows with o3 key (no time/station) | **106** | 106 |
| WAQI rows with o3 key (untimed; IAQI/index constrained) | **114** | 114 |

The 106/114 undated regional rows (raw bare `o3: 34` snapshots) are
`geo_scope=regional`, untrusted, `observed_at=NULL` — context plane, never
labels.

### 1.2 O₃ predictor side

| Source | Rows with o3 | Timed | Trusted + timed + finite (W4) |
|---|---:|---:|---:|
| `sentinel_5p` (CAMS/OM) | 229 | 221 | **95** (103 `external_observation`, 95 timed; 126 `unknown` excluded) |
| `cams` | 96 | 0 | 0 |
| `waqi` | 114 | 0 | 0 |
| OpenAQ legacy | 106 | 0 | 0 |

`environmental_stations` = 0, `model_registry` = 0. No historical
(`*hist*`/era5) rows in the DB; the W3 historical layer is file/cache based.

---

## 2. Unit audit — ppb vs µg/m³ (O₃-specific precondition)

Same three-layer split as NO₂, with O₃ constants:

1. **Open-Meteo / CAMS API: µg/m³.** W4 live GET re-confirmed
   `hourly_units.ozone = "μg/m³"` (2025-02-02/03, `cams_europe`); Stage-3
   full-window range **1–110 µg/m³** over 744 h. The adapter tags leaves
   `ug/m3`; `raw_response` retains raw values (sampled `o3 9`, `50 µg/m³`).
2. **Persisted canonical `parameters`: ppb.** `data-normalizer.js` →
   `lib/units.js` canonicalizes O₃ to **ppb** (`CANONICAL_UNITS.o3='ppb'`,
   molar mass **47.998** g/mol, molar volume 24.45 L/mol at 25 °C). W4
   samples: `o3 9 µg/m³ → 4.58 ppb` ✓ and `50 → 25.47 ppb` ✓; stored timed
   range **0.51–44.00 ppb**, each row carrying `source_unit:'ug/m3'`.
3. **Manifest vs serving contract:** v2 config `canonicalUnit:'ppb'` matches
   stored `parameters`; the model spec serving target is **µg/m³**. No pair has
   ever been produced, so the end-to-end path is untested.

**Required decisions before pairing:**

- Pick one training canonical unit (ppb matching storage, or µg/m³ matching
  the spec) and convert explicitly at the boundary; report both units
  consistently. Formula: `ppb = µg/m³ × 24.45 / 47.998`.
- The library conversion is **fixed 25 °C**, not T/P-aware; any actual-T/P
  conversion is new train/serve-shared code.
- **OpenAQ O₃ is often reported in ppm or ppb** (W3 recon §7.1); v3 per-value
  units must drive conversion (ppm→ppb ×1000), and ambiguous rows rejected.
- Legacy/WAQI bare values are **assumed ppb** (`unit_source:'assumed'`) and
  excluded regardless.
- **Averaging/product definition:** hourly nowcast vs regulatory **daily
  maximum 8-hour mean (MDA8)**. If MDA8 is the product, aggregate from
  verified hourly labels with a declared timezone/rolling-window rule; never
  mix MDA8 labels with hourly rows, and never compute the target-day MDA8 as
  a same-row feature (leakage).

---

## 3. Target-specific gate

- **Task-specific bias-correction gate:** **≥ 10 eligible Class A/B stations ×
  ≥ 20 paired times/station** (≥ 200 pairs), ≥ 30 distinct days, **with
  diurnal coverage — suggest ≥ 8 daytime and ≥ 8 nighttime pairs per station**,
  and the primary skill assessment on **daytime local 09:00–18:00** (exact
  timezone rule declared; Egypt is UTC+2 with no DST since 2023).
- **Spatial claim:** ≥ 2 held-out stations with ≥ 20 later test pairs each;
  fewer stations ⇒ station-MOS only.
- **Shared manifest gate:** 500 pairs / 20 stations also reported; reconcile
  thresholds at consolidation.
- **Performance:** beat direct CAMS O₃ on combined holdout (MAE primary,
  paired-bootstrap 95 % CI ΔMAE < 0, suggested ≥ 5 % margin) **and demonstrate
  incremental value over the strong train-only diurnal climatology** (if the
  model cannot beat both raw CAMS and climatology, no promotion). Report
  daytime/nighttime separately, high-O₃-tail bias, per-station/class/season.

Current position: **0 against every element**. CAMS O₃ is comparatively
skilful regionally (Track C §3.1), so the bar is intentionally high.

---

## 4. Exact missing data

1. **All ground-truth O₃ stations** (OpenAQ O₃ locations — globally sparse
   outside Europe; WAQI Data Platform concentrations; EEAA — O₃ is officially
   named but station lists/history/units are unpublished).
2. **O₃ v3 manifest** with unit/averaging audit, pairs, checksums, exclusions.
3. **10 × 20 diurnal matrix** (day/night balance, ≥30 days, multi-season —
   current grid window is Nov–Dec only; summer high-O₃ season absent).
4. **An operational radiation source or an explicit omission decision.**
   The current plane has **0 `light`/solar rows**; temperature is not an
   acceptable silent proxy. The historical archive *can* supply radiation for
   past windows (§5), but a live nowcast needs an operational source (e.g. the
   Open-Meteo weather forecast radiation fields) that is not ingested today.
5. Land-use/coast/chemistry covariates (coast distance, urban/NOx proximity);
   neighbor O₃ series; registry wiring (`environmental_stations` = 0).
6. Historical CAMS archive alignment if historical labels are acquired.

---

## 5. What the W3 historical predictor path can provide for O₃

- **Variable:** `ozone` on the AQ endpoint, `--aq-vars ozone`; source unit
  **µg/m³** (§2). Proven Cairo 2025 window: 744/744, **1–110 µg/m³**.
- **Chemistry co-predictors:** `nitrogen_dioxide` (titration), PM/AOD and the
  other CAMS gases in the same cache.
- **Meteorology:** temp (photochemistry driver), RH, wind speed/direction,
  pressure/precip via the archive.
- **Radiation — newly verified by W4:** the Archive API accepts
  `shortwave_radiation` and `diffuse_radiation` (W/m²); a W4 live check for
  2025-02-02/03 returned **48/48 non-null** for both. The generic fetcher
  passes arbitrary names through `--met-vars`, e.g.
  `--vars met --met-vars temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,shortwave_radiation,diffuse_radiation`.
  This closes the *historical* radiation gap for any acquired label window;
  it does not provide a live inference feed.
- **Domain/depth:** `cams_europe` (0.1°, hourly, Cairo at southern edge; back
  to 2013) vs `cams_global` (0.4°, 3 h-native; needed for southern Egypt;
  pre-Aug-2022 nulls).
- **No labels:** the 2025 Cairo window has no O₃ station measurements
  (1621200 PM2.5-only). Predictor reconstruction is not an O₃ dataset until
  O₃ labels exist; derive fetch dates from those labels.
- **Product consistency:** archive/reanalysis-era CAMS vs live OM product
  differences must be recorded and checked.

---

## 6. Baseline design (identical splits; none run)

From the O₃ brief §9:

1. **Direct CAMS O₃** (`direct_grid`) — strong incumbent.
2. **Nearest station O₃** (`nearest_station`).
3. **IDW O₃** (`inverse_distance_weighting`).
4. **Train-only climatology** — month×hour O₃ normal (O₃ has a strong,
   learnable diurnal/seasonal cycle; this is a demanding baseline) and
   optional train-only CAMS-residual bias climatology.
5. Persistence optional.

Method ladder: linear/hour-stratified bias → quantile/CDF calibration for
high-O₃ tails → met-conditioned GBM/RF under spatial blocks → residual
IDW/kriging only with station density. Station-ID only inside labelled MOS.

---

## 7. Feature schema sketch

| Group | Feature | Source / field | Status |
|---|---|---|---|
| Grid primary | `cams_o3` | `sentinel_5p.parameters.o3` (stored ppb + `source_unit=ug/m3`) / historical `ozone` (µg/m³) | 95 trusted timed rows; history proven |
| Chemistry | `cams_no2` (titration), `cams_pm25/pm10`, AOD | same record/cache | present |
| Meteorology | temp, RH, wind speed/dir→u/v, pressure, precip; boundary-layer if sourced | POWER/OM; archive for history | wind direction missing in 2026 plane |
| Radiation | `shortwave_radiation`, `diffuse_radiation`, sunshine | Archive API (historical, verified); operational forecast feed needed live | **absent in DB**; historical path proven |
| Calendar | `hour_sin/cos`, `doy_sin/cos`, weekend | derived | available |
| Neighbors | nearest/IDW/regional O₃ (target excluded) | stations | absent |
| Land/chemistry | coast distance, urban/NOx proximity, land cover | external GIS | absent |
| Forbidden | station ID in spatial model, memorized coords, concurrent target, future/reanalysis CAMS, same-day MDA8 as an hourly feature, temperature-proxied "radiation", simulated rows | — | banned |

---

## 8. Validation design (protocol; not executed)

1. **Dataset contract:** O₃ v3 manifest with unit audit, hourly-vs-MDA8
   declaration, timezone/daytime rule, 60-min/25-km backward alignment,
   checksums/exclusions; `leakage.check_pair_dataset` archived.
2. **Split:** `splits.station_time_holdout(...)` + city/coastal blocks
   (Cairo/Delta/Alexandria); whole multi-day photochemical episodes assigned
   to one side; chronological; **locked daytime subset for the primary metric
   plus full-24 h reporting**; third conformal split.
3. **Metrics:** MAE/RMSE/bias in the declared unit (other unit parenthetical),
   daytime vs nighttime, MDA8 if declared, high-tail bias, optional
   threshold-exceedance precision/recall as secondary only, per
   station/class/season; paired-bootstrap ΔMAE CI; n/stations/span/snapshot.
4. **Leakage:** no future/reanalysis CAMS; MDA8 label window must not pair
   with post-window hourly features; radiation as-of prediction time only
   (forecast radiation allowed for a nowcast only if issued before t;
   reanalysis radiation is not available at inference); target label excluded
   from features; train-only transforms.
5. **Uncertainty:** split-conformal (min 30, nominal 0.90); day/night, season
   and high-tail coverage reported separately; tail under-coverage stated.
6. **Acceptance:** gate + unit/averaging audit; beat CAMS **and** climatology;
   day/night and tail residuals; all baselines; leakage/masking/coverage;
   reproducible bundle; model card with unit audit, MDA8 definition, daytime
   window/timezone, radiation decision, spatial-vs-MOS boundary and seasonal
   scope (no annual claim from one season).

---

## 9. Concrete next action

1. **Acquire O₃ reference stations** through the W2 sequence (keyed OpenAQ
   sensor audit — `o3` is in the backfill allow-list but 1621200 is PM2.5-only;
   WAQI Data Platform; reviewed EEAA request — O₃ named). Treat acquisition
   risk as high (sparse O₃ networks outside Europe).
2. **Pre-decide the unit + averaging protocol** (ppb vs µg/m³; hourly vs
   MDA8; daytime window/timezone; fixed-25 °C vs T/P conversion) before the v3
   manifest is built.
3. **Resolve radiation sourcing:** for any historical label window, use the
   W3 fetcher with `--met-vars` including `shortwave_radiation` (verified
   available); for live serving, open a separate ingestion task for an
   operational radiation product — do not ship temperature as a proxy.
4. On first A/B O₃ data: build the O₃ v3 manifest, verify the 10×20
   day/night matrix and ≥2 holdout stations, reconcile with 500/20, then run
   `arena/prompts/O3_BIASCORR.md`. Do not fetch/score grid-only O₃ as an
   experiment.

---

## 10. Evidence index

- O₃ brief trio + `models/NO2_O3_DEVELOPMENT_PLAN.md` §5/§6.
- W4 probes: `%TEMP%/opencode/w4-atmos-probe.cjs`, `w4-unit-forensics.cjs`,
  `w4-live-units.cjs` (radiation + units check).
- W2 expansion `stage4/data/EGYPT_AIR_QUALITY_EXPANSION.md` §2 · W3
  reconstruction `stage4/data/HISTORICAL_RECONSTRUCTION.md` §2.3/§7.1 ·
  Stage-3 proof `data/egypt/HISTORICAL_PREDICTOR_EXPANSION.md` §4.3/§9.
- Code: `services/station-alignment.js` (`POLLUTANT_CONFIGS.o3`),
  `lib/units.js` (O₃ mass 47.998; ppb canonical),
  `services/data-normalizer.js`, `services/sources/sentinel5p-source.js`,
  `scripts/fetch-historical-predictors.js` (`--met-vars`),
  `pern-ai/app/virtual_sensors/{splits,leakage,metrics,uncertainty,baselines}.py`.
