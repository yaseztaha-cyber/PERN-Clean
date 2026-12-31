# STATUS — `no2-biascorr` (Stage 4 W4 atmospheric track)

- **Model:** `no2-biascorr` — Egypt CAMS NO₂ grid bias correction (`grid_bias_correction`; serving target µg/m³ per spec).
- **Date:** 2026-12-31 (Stage 4, W4).
- **Scope:** `D:\YASEZ_HOME\projects\PERN-Clean\` only. **Docs-only:** W4 wrote no
  code/DB/manifest/artifact/registry rows and ran no NO₂ experiment. Evidence:
  one `BEGIN READ ONLY` Temp pg probe (`%TEMP%\opencode\w4-atmos-probe.cjs`,
  `w4-unit-forensics.cjs`) and one keyless Open-Meteo GET contract check.
- **Prior briefs:** `model_portfolio/models/no2-biascorr/{MODEL_SPECIFICATION,DATA_READINESS,ARENA_BRIEF}.md`; plan `models/NO2_O3_DEVELOPMENT_PLAN.md`.

> ## One-line status
> **`no2-biascorr`: BLOCKED / DATA_INSUFFICIENT — 0 station NO₂ labels, 0 pairs,
> 0 stations (v2 manifest empty); 95 trusted timed CAMS/OM NO₂ predictor rows
> (W4; was 94) and a proven historical NO₂ predictor path, but the ppb↔µg/m³
> unit contract must be settled before any pair is trusted.
>
> **No NO₂ experiment ran in Stage 4 W4.**

> **No experiment claim.** The only Stage-4 study is the orchestrator's
> single-station **PM2.5** temporal study
> (`stage4/experiments/pm25-cairo-temporal-bias-study/REPORT.md`); NO₂ appears
> there only as one of many PM2.5 features. It is not a NO₂ result.

---

## 1. Current real data counts (W4 read-only verification)

Probe against `pern_clean_dev`, 2026-12-30 ~22:25–22:40 UTC; live ingestion may
move grid counts by a row or two. `external_readings` total **1,930**.

### 1.1 NO₂ label side

| Fact | W4 probe | Frozen W5 / v2 manifest |
|---|---:|---:|
| Station-scope NO₂ labels (any class) | **0** | 0 |
| v2 manifest raw / eligible pairs / stations | not rebuilt by W4 (docs-only) | **0 / 0 / 0** (`no2-manifest-v2.json`, 2026-12-30T18:03Z; empty-pairs sha256 `e3b0c442…b855`) |
| Sensor.Community NO₂ key | **0** (PM-only device) | 0 |
| OpenAQ station 1621200 parameter keys | **pm25 only (717 rows)** — no no2 sensor | PM2.5-only backfill |
| Physical `sensor_readings` / `device_readings` no2-key rows | **2 / 0** (ESP32-Cairo-001 test burst; not a reference series) | 2 / 0 |
| Legacy OpenAQ regional rows with no2 key (no time/station) | **106** | 106 |
| WAQI rows with no2 key (untimed; IAQI/index constrained) | **114** | 114 |

The 106 legacy OpenAQ and 114 WAQI rows are the same undated regional snapshot
family (raw bare numbers, e.g. `no2: 37`), `geo_scope=regional`, untrusted
provenance, `observed_at = NULL`; they are grid/context-plane rows, never
labels.

### 1.2 NO₂ predictor side

| Source | Rows with no2 | Timed | Trusted + timed + finite (W4) |
|---|---:|---:|---:|
| `sentinel_5p` (CAMS/OM) | 229 | 221 | **95** (103 `external_observation`, 95 timed; 126 `unknown` excluded) |
| `cams` | 96 | 0 | 0 |
| `waqi` | 114 | 0 | 0 |
| OpenAQ legacy | 106 | 0 | 0 |

`environmental_stations` = 0, `model_registry` = 0. No historical
(`*hist*`/era5) rows in the DB; the W3 historical layer is file/cache based.

---

## 2. Unit audit — ppb vs µg/m³ (NO₂-specific precondition)

This is the unresolved blocker the brief flagged; the W4 probe adds first-hand
storage forensics. **Three layers must not be conflated:**

1. **Open-Meteo / CAMS API (source): µg/m³.** Re-confirmed by W4 live GET
   (2025-02-02/03, `domains=cams_europe`): `hourly_units.nitrogen_dioxide =
   "μg/m³"`. The Stage-3 full-window transcript gives 7.6–102.1 µg/m³ over
   744 h. The adapter `services/sources/sentinel5p-source.js` tags each gas
   leaf `{ value, unit: 'ug/m3' }` and `raw_response` retains those raw values
   (sampled: `no2 57.6 µg/m³`).
2. **Persisted canonical `parameters`: ppb.** Ingestion runs
   `services/data-normalizer.js normalize()` → `lib/units.js`
   `toCanonical/convertValue`; the canonical gas unit is **ppb**
   (`CANONICAL_UNITS.no2='ppb'`). W4 sampled current rows:
   `parameters.no2 = { value: 30.61, unit: 'ppb', source_unit: 'ug/m3' }`,
   and stored timed range **6.54–45.00 ppb**. The conversion verifies
   arithmetically at the library's fixed reference conditions:
   `ppb = µg/m³ × 24.45 / 46.0055` → 57.6 × 24.45 / 46.0055 = **30.61** ✓
   (also 49.3→26.20, 12.3→6.54). `raw_response` keeps the original µg/m³.
3. **Manifest / model contract: split today.** The v2 NO₂ config sets
   `canonicalUnit: 'ppb'` (`station-alignment.js` `POLLUTANT_CONFIGS.no2`),
   which matches the **stored `parameters` layer**; the model specification
   declares the **serving target µg/m³**. No pair has ever been produced, so
   the end-to-end conversion (label unit → manifest canonical → serving unit)
   is untested.

**Audit decisions required before the first NO₂ pair is trusted:**

- Declare one training canonical unit. Options: (a) keep the manifest at ppb
  (matches storage and `lib/units`) and convert to µg/m³ only at the
  EstimateResult/serving boundary; or (b) set the v3 manifest to µg/m³ and
  convert stored ppb back with the same constants. Either is defensible;
  mixing is not. Report both consistently in metrics.
- The implemented conversion uses a **fixed 25 °C / 24.45 L/mol molar volume**
  and NO₂ molar mass 46.0055 g/mol. The model spec's "temperature/pressure-aware
  conversion" is **not what the current library does**; a T/P-aware path would
  be new code and must be applied identically at train and serve. Do not
  silently assume actual ambient T/P.
- **OpenAQ reference NO₂ may arrive in ppb, ppm or µg/m³ per measurement**
  (v3 per-value units); OpenAQ ppm→ppb is ×1000, then ppb↔µg/m³ via the
  formula above. Reject unit-ambiguous rows; never relabel.
- Legacy 106/114 rows carry **no declared unit**; the normalizer tags their
  canonical ppb as `unit_source:'assumed'`. They are excluded anyway
  (undated/regional/untrusted) and must never be used to validate conversion.
- Declare averaging (hourly vs regulatory; NO₂ also has annual/hourly limit
  contexts) before pairing.

---

## 3. Target-specific gate

Two thresholds are on record and must be reconciled at portfolio
consolidation:

- **Task-specific bias-correction gate (Stage-3 W5 proposal):**
  **≥ 10 distinct eligible Class A/B stations × ≥ 20 paired times per station**
  (≥ 200 pairs total), spanning **≥ 30 distinct days**, covering traffic peak
  windows, with declared units/averaging; **≥ 2 held-out stations with ≥ 20
  test pairs each in a later period** for the spatial claim.
- **Shared manifest gate:** ≥ 500 eligible pairs AND ≥ 20 stations
  (`DATA_GATE` in `station-alignment.js`; the v2 manifest reports against it).
- Fewer stations ⇒ **station-specific MOS only**, typed and reported as such,
  never as `no2-biascorr` spatial generalization.
- **Performance:** beat direct CAMS NO₂ on the combined station+time holdout —
  primary MAE (µg/m³ or ppb, declared), paired-bootstrap 95 % CI ΔMAE < 0,
  suggested ≥ 5 % margin; report peak-hour MAE separately and per
  station/site-class/hour/day-type/season.

Current position: **0 against every element**.

---

## 4. Exact missing data

1. **All ground-truth NO₂ observations** with stable station id, coordinates,
   per-value unit, averaging and UTC timestamps (OpenAQ NO₂ locations, WAQI
   Data Platform concentrations, EEAA — NO₂/NOx is officially named in the
   EEAA pollutant menu per W2 §2).
2. A **NO₂ v3 manifest** with pairs, sha256, exclusions and the unit/averaging
   audit (the v2 manifest exists but is empty and its unit story is §2).
3. The **10 × 20 matrix** (and reconciliation with 500/20), including ≥2
   holdout stations and traffic-peak coverage.
4. **Traffic/road/land-use/NOx covariates** — the scientifically important
   urban-gradient predictors; absent today, so CAMS+met can learn only broad
   urban/rural bias.
5. Neighbor-station NO₂ series; `environmental_stations` ingestion (0 rows).
6. Historical CAMS archive alignment **if historical labels are acquired**
   (the 2025 Cairo grid window exists as a predictor cache but has no NO₂
   labels — 1621200 is PM2.5-only).
7. Wind direction in the current 2026 plane (0 rows; reconstructable from the
   archive for past windows).

---

## 5. What the W3 historical predictor path can provide for NO₂

- **Variable:** `nitrogen_dioxide` on the Open-Meteo AQ endpoint (CAMS),
  `--vars aq --aq-vars nitrogen_dioxide`; source unit **µg/m³** (§2).
- **Proven Cairo 2025 window:** 744/744 h non-null, 7.6–102.1 µg/m³ (Stage-3
  transcript); the orchestrator's `predictors.json` already contains the
  series (used only as a PM2.5 feature).
- **Met block:** temperature/RH/precip/wind speed/**wind direction**
  (744/744) via `--vars met`; optional boundary-layer/other archive variables
  can be passed through `--met-vars` after a smoke check.
- **Domain/depth:** `cams_europe` 0.1° hourly back to 2013 at Cairo (default,
  pinned in the fetcher); `cams_global` 0.4°/3 h-native for locations outside
  the Europe domain (Upper Egypt; pre-Aug-2022 null-filled).
- **Critical limitation:** the path reconstructs **predictors only**. It does
  not create NO₂ labels, and the only label window currently in the DB
  (717 PM2.5 rows) has no NO₂ counterpart. It becomes useful when NO₂
  reference data for some station/window is acquired; fetch dates must be
  derived from those labels (W3 recon §7.2), with lag padding if needed.
- **Train/serve consistency:** historical rows may be CAMS reanalysis/archived
  analysis while live rows come through the current OM product; record domain
  and product metadata and report any distribution shift.

---

## 6. Baseline design (identical splits; none run)

From the NO₂ brief §9 and `virtual_sensors/baselines.py`:

1. **Direct CAMS NO₂** (`direct_grid`) — the incumbent to beat.
2. **Nearest station NO₂** (`nearest_station`).
3. **IDW NO₂** (`inverse_distance_weighting`, target station excluded).
4. **Train-only climatology** — month×hour×day-type normal (traffic diurnal/
   weekly cycle) and/or train-only CAMS-residual bias climatology.
5. Persistence optional.

Method ladder once labels exist: linear/hour-stratified bias
(`truth = a + b·cams` or additive hour/season bias) → quantile/CDF
calibration → met-conditioned GBM/HistGB/RF under spatial-block validation →
residual IDW/kriging only if station density supports it. Station-ID features
are allowed **only** inside a labelled station-MOS experiment.

---

## 7. Feature schema sketch

| Group | Feature | Source / field | Status |
|---|---|---|---|
| Grid primary | `cams_no2` | `sentinel_5p.parameters.no2` (stored ppb + `source_unit=ug/m3`) or historical `nitrogen_dioxide` (µg/m³) | 95 trusted timed rows; history proven |
| Chemistry | `cams_o3`, `cams_pm25/pm10`, AOD | same record/cache | present |
| Meteorology | temp, RH, wind speed, wind dir → u/v, pressure, precip; boundary-layer proxy if sourced | POWER/OM; archive for history | direction missing in 2026 plane |
| Calendar | `hour_sin/cos`, `dow`/weekend, `doy_sin/cos` | derived | available |
| Neighbors | nearest/IDW/regional NO₂ (target excluded) | station network | absent |
| Land use/traffic | road density/distance, urban fraction, population, NOx inventory | external GIS/inventory | **absent** |
| Forbidden | station ID in spatial model, memorized coords, concurrent target NO₂, future/reanalysis CAMS, simulated/seeded rows, grid-as-label | — | banned |

All transforms (scalers, imputers, climatology, quantile maps) fit on train
only; missing features degrade with explicit masks.

---

## 8. Validation design (protocol; not executed)

1. **Dataset contract:** v3 NO₂ manifest with the §2 unit audit, declared
   averaging, 60-min/25-km backward-only alignment, dedupe, checksums and
   exclusion reasons; archive `leakage.check_pair_dataset`.
2. **Split:** `splits.station_time_holdout(...)` (held-out whole stations AND
   later cutoff; isolation gap; assertions for no station overlap and strict
   chronology) + city/spatial blocks (Greater Cairo vs Alexandria/Delta);
   temporal-only MOS reported separately; third disjoint conformal split.
3. **Metrics:** MAE/RMSE/bias in the declared unit (report the other unit
   parenthetically with the exact conversion), peak vs off-peak MAE, bias by
   bin/station/class/hour/day-type/season, residual quantiles; paired
   bootstrap ΔMAE CI; n/stations/span/snapshot on every number.
4. **Leakage:** no future CAMS; the co-located grid cell is a legitimate
   predictor but the target station's own NO₂ never enters features; no
   station-ID in the spatial model; train-only transforms.
5. **Uncertainty:** split-conformal (min 30 calibration points, nominal 0.90),
   separate calibration/evaluated coverage, per-station/class/hour coverage;
   street-canyon representativeness error is outside the conformal guarantee.
6. **Acceptance:** gate + unit audit; beat direct CAMS with CI and ≥5 %
   suggested margin; peak-hour non-degradation; all baselines; subgroup
   residuals; leakage/masking/coverage; reproducible bundle and model card
   stating spatial vs MOS scope and the traffic-covariate absence.

---

## 9. Concrete next action

1. **Settle the unit decision in writing before acquisition lands** (manifest
   canonical ppb vs µg/m³; serving conversion; fixed 25 °C constants vs a new
   T/P-aware helper; OpenAQ per-value unit handling) — a docs/spec change owned
   by the alignment/model owners, not a W4 code edit.
2. **Acquire NO₂ reference stations** via the W2 sequence: keyed OpenAQ
   `/locations/{id}` sensor audit (allow-list already includes `no2`, but
   1621200 is PM2.5-only and the other three are unverified), WAQI token +
   Data Platform raw concentrations, and the reviewed EEAA request (NO₂ named).
3. On first A/B NO₂ ingestion: build the NO₂ v3 manifest with unit/averaging
   audit, verify the 10×20 matrix and ≥2 holdout stations, reconcile with
   500/20, then run `arena/prompts/NO2_BIASCORR.md`.
4. If labels carry a historical window, reconstruct NO₂ + met (incl. wind
   direction) with the W3 fetcher using label-derived dates and the correct
   domain; do not fetch 2025 NO₂ predictors speculatively as an experiment —
   without labels they are not a dataset.

---

## 10. Evidence index

- NO₂ brief trio + `models/NO2_O3_DEVELOPMENT_PLAN.md` §4/§6.
- W4 probes: `%TEMP%/opencode/w4-atmos-probe.cjs`, `w4-unit-forensics.cjs`,
  `w4-live-units.cjs` (outputs alongside in Temp).
- W2 expansion `stage4/data/EGYPT_AIR_QUALITY_EXPANSION.md` §2/§3/§4 · W3
  reconstruction `stage4/data/HISTORICAL_RECONSTRUCTION.md` §2.3/§7.1 ·
  Stage-3 proof `data/egypt/HISTORICAL_PREDICTOR_EXPANSION.md` §4.3/§9.
- Code: `services/station-alignment.js` (`POLLUTANT_CONFIGS.no2`, gate),
  `lib/units.js` (ppb canonical; masses; 24.45 L/mol),
  `services/data-normalizer.js` (`normalize`, `source_unit`),
  `services/sources/sentinel5p-source.js`,
  `scripts/build-alignment-dataset.js`,
  `pern-ai/app/virtual_sensors/{splits,leakage,metrics,uncertainty,baselines}.py`.
