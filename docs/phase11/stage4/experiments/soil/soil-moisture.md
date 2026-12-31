# Stage 4 W5 Experiment Track — `soil-moisture`

| Field | Value |
|---|---|
| `model_id` | **`soil-moisture`** |
| Target | Volumetric soil water content **θ, m³/m³**, depth-declared (primary **0–10 cm**, daily mean) |
| Track type | `environmental_regression` — fusion / bias-correction / downscaling of model moisture to a depth-specified point/field estimate |
| Stage 3 sources | [`model_portfolio/models/soil-moisture/`](../../../model_portfolio/models/soil-moisture/) (`MODEL_SPECIFICATION.md`, `DATA_READINESS.md`, `ARENA_BRIEF.md`); Arena prompt [`arena/prompts/SOIL_MOISTURE.md`](../../../arena/prompts/SOIL_MOISTURE.md) |
| Stage 4 ownership | `stage4/experiments/soil/soil-moisture.md` (W5 row, [`PHASE_11_STAGE_4_EXECUTION.md`](../../../PHASE_11_STAGE_4_EXECUTION.md)) |
| Doc date | 2026-12-31 (Cairo local); fresh audit probes run 2026-12-30T22:21–22:30Z |
| **Status** | **Egypt/PERN: `DATA_INSUFFICIENT` — RESEARCH-ONLY externally. No experiment was run in Stage 4 W5; no model, metrics, artifact, or registry row exists.** |

> **One-line verdict:** PERN still holds **0 measured soil-moisture labels and 0
> eligible pairs**; the only stored moisture values are **4 WaPOR RSM product
> rows** (fraction-like values stored with unit `%`) plus ephemeral Open-Meteo
> model θ copied into assessment findings. Model/satellite moisture products are
> **predictors and baselines only — never labels**. The only authorized ML work
> is a frozen, non-Egypt ISMN transferability study, and even that has **not
> been started** (no frozen manifest, no extraction, no results). This document
> is the audited data record, the no-distillation rule, the target-specific
> gate, the feature/inference contract, the grouped-validation design, and the
> exact acquisition list. It contains **no fabricated experiment or metric**.

---

## 0. What W5 actually did (action log)

Docs-first W5. The only actions beyond reading Stage 3 evidence were **read-only
audit probes** and **keyless GET verification**; nothing was trained, written to
the DB, or added to `model_registry`.

| Action | When (UTC) | Form | Writes? |
|---|---|---|---|
| Re-ran W6 read-only DB probe (`w6-soil-rad-probe.js`, `w6-probe3.js`, `w6-probe4.js`) plus two W5 follow-up probes (`w5-soil-extra*.js`, kept in the Temp dir, **outside the repo**) against `pern_clean_dev` (PostgreSQL 16.9, user `pern`, via `pern-backend/models/connection.js`) | 2026-12-30 22:21–22:25Z | Every session set `default_transaction_read_only=on`; SELECT only; aggregates/key shapes, no user data | **No DB writes** |
| Live Open-Meteo GETs (forecast + archive soil variables, radiation name check) | 2026-12-30 22:30Z | Keyless HTTPS GET | None |
| This document + `soil-temp.md` | 2026-12-31 | Docs under `docs/phase11/stage4/experiments/soil/` only | **Only these two repo files** |

The dev server's ingestion was live during the audit (counts drifted upward
between the W6 probe at ~21:05Z and the W5 probe at 22:21Z). The soil verdict is
unchanged; both snapshots are shown below so the drift is visible rather than
silently overwritten.

**No Stage 4 soil experiment script, dataset, manifest, `results.json`, or
artifact exists.** `pern-ai/experiments/` contains only the pre-existing
`pm25_cairo_temporal/`, `openaq_multicity/`, `nasa_power_t2m/`, `w1_multivar/`,
`repro_check/` work — there is **no soil directory**. The only Stage 4
experiment result on disk is the orchestrator-owned PM2.5 study
([`../pm25-cairo-temporal-bias-study/REPORT.md`](../pm25-cairo-temporal-bias-study/REPORT.md)),
a different target; its numbers must not be borrowed for soil.

---

## 1. Real data audit (fresh W5 counts, reconciled with W6)

### 1.1 Estate counts

| Asset | W6 probe 2026-12-30 ~21:05Z | **W5 re-count 22:21Z** | Soil relevance |
|---|---:|---:|---|
| `external_readings` | 1,923 | **1,930** | 0 soil-moisture keys (§1.2) |
| `sensor_readings` | 17 | **17** | Air-only keys; span 2026-11-16 21:46 → 11-17 00:25 (+02), one ~2.5 h bench window |
| `device_readings` | 1,903 | **1,911** | Air-only keys; provenance `unknown` 1,899 / `measured` 12 (measured span 2026-11-17 → 12-23) |
| `agri_assessment_versions` | 88 | **89** | Findings embed model θ copies (§1.4) |
| `agri_fields` | 2 | **2** | One effective location (§1.5) |
| `agri_farms` | n/c | **1** (`farm-001` "Test Farm") | Single farm |
| `agri_field_sensor_assignments` | 2 | **2** | Both `unassigned`, no coordinates (§1.2) |
| `agri_field_index_observations` (NDVI) | 23 | **23** | Vegetation feature only |
| `agri_wapor_observations` | 12 (RSM 4) | **12 (RSM 4)** | Product, not truth (§1.3) |
| `agri_satellite_acquisitions` | 102 | **102** | S2A/B/C + 2 hub records, 2024-09-07 → 2026-12-28 |
| `agri_crop_seasons` | 2 | **2** | Test seasons, inconsistent state (§1.5) |
| `agri_management_events` | 0 (W6 cited) | **0** | No irrigation records |
| `virtual_sensors` | n/c | **11** | Source breakdown: `sensor_community` 3, `openaq` 2, and `cams/nasa_firms/open_meteo/power/sentinel_5p/waqi` 1 each — all air/atmospheric; **none soil** |
| `model_registry` | 0 | **0** | No registered model |

`n/c` = not separately counted by that probe. Source mix of the 1,930 external
rows at W5: `openaq` 823 (717 timed station labels), `sentinel_5p` 229,
`sensor_community` 303, `power` 262, `waqi` 114, `cams` 96, `nasa_firms` 100,
`open_meteo` 3. None of these sources carries a soil-moisture parameter.

### 1.2 Ground-truth side: zero measured θ

| Possible label source | W5 result | Label? |
|---|---|---|
| `sensor_readings` JSON keys | `tmp`, `hum`, `mq135_raw`, `dust_raw`, `ph_*`, `tds_*`, `pm10`, `pm25`, `co2`, `no2`, `o3`, `dht22_ok`, `subagentf_alert_probe` — **no `sm`/`soil`/`moist` key** (the only moisture key is air `hum`) | No |
| `device_readings` JSON keys | Same families plus canonical `ph`, `tds`; **no soil key** | No (bulk also non-`measured` provenance) |
| `agri_field_sensor_assignments` | 2 rows: `field-001` ↔ `subagentf-live-dev` assigned 2026-12-23 16:11:31 and unassigned 1.7 s later; `field-test-002` ↔ `dev-org-a` assigned 2026-12-05 02:11:14 and unassigned 2.0 s later; `latitude/longitude` NULL on both | No — test assignment artifacts; no deployed probe |
| Soil/lab/gravimetric tables | `information_schema` scan for table names `%soil%/%probe%/%moist%/%irrigation%/%lab%/%gravim%`: **0 tables**. Only soil-named column in the agri plane is `agri_fields.soil_type` (NULL on both rows) | No |
| `agri_management_events` | **0 rows** | No irrigation labels/context |
| `demo_readings` / seeded / simulated rows | Present in the estate per Stage 2/3 audits | **Never labels** |

### 1.3 Product / predictor side (not labels)

**WaPOR RSM — the only stored soil-moisture product.** Exact W5 rows
(`agri_wapor_observations`, `product_variable='rsm'`):

| field | period code | dekad | mean | median | stored unit | res | valid px |
|---|---|---|---:|---:|---|---:|---:|
| `field-001` | `WAPOR-3.L2-RSM-D.2026-12-D1` | 2026-12-01→10 | **0.603123** | 0.597 | `%` | 108.70 m | 100% |
| `field-001` | `…2026-12-D2` | 2026-12-11→20 | **0.486817** | 0.483 | `%` | 108.70 m | 100% |
| `field-test-002` | same D1 | same | **0.603123** | 0.597 | `%` | 108.70 m | 100% |
| `field-test-002` | same D2 | same | **0.486817** | 0.483 | `%` | 108.70 m | 100% |

The numeric range 0.487–0.603 is **fraction-like (0–1)** while
`measure_unit` is `%` (`wapor-client.js:14-18` maps `L2-RSM-D` to unit `%`).
The scale/offset/unit must be verified against WaPOR v3 product metadata before
any threshold, conversion, or absolute-θ use. RSM is a **relative root-zone
moisture index from the WaPOR ETLook/model-assimilation chain**, not measured
θ, and it is not an absolute volumetric value. The two fields have
**byte-identical RSM statistics** (and AETI/NPP) — they are one effective
location (§1.5).

**Open-Meteo model θ — fetched live, never persisted as a series.**

- Forecast call in the assessment runner
  (`pern-backend/services/agri-assessment-runner.js:152-155`) requests
  `hourly=soil_temperature_0cm,soil_moisture_0_to_1cm` plus met. W5 live GET at
  30.044/31.236, 2026-12-30T22:30Z: current `soil_moisture_0_to_1cm = 0.143`
  with unit `m³/m³`. The forecast API also serves
  `soil_moisture_1_to_3cm`, `3_to_9cm`, `9_to_27cm`, `27_to_81cm` (all
  W5-verified present, units `m³/m³`).
- The runner extracts the current-hour value
  (`agri-assessment.js:188`) and uses it for `water_*` findings, but the hourly
  arrays are **not stored**; `input_evidence.weatherValues` persists only
  `temp/humidity/wind/precip`. The 3 persisted `open_meteo` external rows
  contain only `temperature`, `temperature_max/min`, `precipitation` — no soil
  keys.
- Archive (ERA5-Land-backed), W5-verified for 2024-09-01→02 (inclusive, 48
  hourly slots): `soil_moisture_0_to_7cm` = 0.045 and
  `soil_moisture_7_to_28cm` = 0.113 in the first hours, units `m³/m³`, hourly
  series returned for the window. These are **reanalysis model values**, usable
  as historical predictors/baselines only.

**Other predictors.** SoilGrids 250 m statics (sand/silt/clay, bdod, soc, cec,
ph, N, `wv0010` field-capacity proxy, `wv1500` wilting-point proxy;
`wv003` map missing per `soil-catalog.js:50-52`) are fetched live and summarized
into `input_evidence.soilValues` on assessments — **static mapped estimates**,
not dynamic moisture. NDVI 23 rows / 2 fields (14 usable, 9 partial under the
≥80%/≥50% pixel policy as counted in Stage 3; W5 grouping shows 6 usable + 4
partial for field-001 and 8 usable + 5 partial for field-test-002). POWER met
is degraded by the fill-marker trap (§1.6).

### 1.4 Assessment findings are copies, not observations

W5 finding distribution (JSONB lateral scan of all 89 versions):

- **71 `water_deficit` findings** with unit `m³/m³`, values **0.086–0.103**,
  spanning **71 distinct assessment versions and both fields**, generated
  2026-12-17 → 12-30. Each is the Open-Meteo current-hour model θ copied into
  derived assessment JSON by `agri-assessment.js:249-261` (the W6 range was
  0.087–0.094 / 70 findings; the range widened with new assessment runs).
- A text search for the literal string `soil_moisture` inside
  `assessment`/`input_evidence` returns **0** — the variable name and hourly
  series are not persisted; only the finding value/unit are.
- These rows are **derived outputs of a model product**, duplicated across
  assessment versions, and must never be counted as labels, as a time series,
  or as independent observations.

### 1.5 The "two fields" are one effective location

`agri_fields` (W5):

| id | name | crop | soil_type / irrigation / water_source | area_ha | first polygon coordinate |
|---|---|---|---|---:|---|
| `field-001` | Test Field | wheat | all NULL | 10,727.5818 | `[31, 30]` |
| `field-test-002` | Area Test Field | wheat | all NULL | 10,702.4077 | `[31, 30]` |

Both polygons' first coordinate is `[31, 30]` (≈30.0 N, 31.0 E), and stored
areas are **10,727.58 / 10,702.41 ha** (~10.7 kha — implausibly large for test
fields). **Every WaPOR product statistic is identical to 6 decimals** across
them. One farm (`farm-001`). Geometry-note audit (W5): the code emits
`area_geometry_mismatch` only when `area_hectares > 100,000`
(`agri-assessment.js:220-222`); the stored values are below that threshold, and
a full-history scan of all 89 assessment JSONs found **0**
`area_geometry_mismatch` and **0** `no_boundary` notes (the Stage 3 "geometry
mismatch" concern is about the underlying test geometry/scale — identical first
coordinates, implausible area, identical product stats — not a currently emitted
runner flag; PostGIS is not installed in this dev DB, so polygon area was not
recomputed). `agri_crop_seasons` has 2 wheat rows (both `winter_wheat`,
planting 2026-03-01, expected harvest 2026-09-30); field-001 has actual harvest
2026-09-28 / stage `harvested`, while field-test-002 remains `vegetative`
past its expected harvest — internally inconsistent test data. The runner
merges `field.planting_date || season.planting_date`
(`agri-assessment-runner.js:115-123`); the 39 historical
`planting_date_missing` notes/findings were generated 2026-12-05→21 (last
2026-12-21), before the current season dates were reflected, and no such note
appears after 2026-12-21. Consequence: **field-grouped validation on the current
estate has n = 1 effective location and 0 labels** — it cannot satisfy any
spatial gate.

### 1.6 POWER fill-marker trap (predictor quality)

W5 crosstab of `external_readings WHERE source_type='power'` (**262 rows**):

| `observed_at` | Value state (temperature) | Rows | Window |
|---|---|---:|---|
| not null | **`-999` fill** | **218** | observed_at 2026-11-13 → 12-19 (daily midnight) |
| not null | real | 2 | 2026-11-16 18:09 (two near-duplicate rows) |
| null | real | 40 | `timestamp` 2026-12-20 → 12-27 02:00 |
| null | `-999` fill | 2 | timestamps 2026-12-22/23 |

So **218 of 220 dated rows (99.1%) are `-999` fill markers**; only ~42 rows
carry real values and most are undated (`observed_at` NULL). The current
`power-source.js` `_cleanNumber` maps `-999/-9999` via `isMissingValue` to null
(`power-source.js:34-43`), so the 218 rows entered through an older/different
persistence path; root cause is not assigned. Feature building must treat
`-999` as missing and must not count raw POWER row totals as valid history.

### 1.7 Pairing status

Same-record `(moisture predictor, measured θ label)` pairs in PERN: **0**,
because the label side is empty. Temporal overlap between any future external
label set and PERN predictors is not a current question; for the external
research track, predictors are extracted independently at ISMN station
coordinates/times from public sources.

---

## 2. Why model products cannot be labels (the no-distillation rule)

A learned soil-moisture model is defensible only as a **calibration / fusion /
downscaling map from model/satellite moisture and ancillary fields to
*measured* θ at held-out sites**. The label must be an in-situ observation
(probe or gravimetric) with depth and QC metadata.

| Source | What it actually is | May be a feature / baseline? | May be the label for a "measured θ" claim? |
|---|---|---|---|
| ISMN station probes / gravimetric samples | In-situ measurements with QC flags and depth intervals | Yes — **the reference label** (external research track) | **Yes, the only label class** |
| WaPOR RSM (`L2-RSM-D`) | Model-assimilated relative root-zone moisture index, dekadal 100 m | Yes (relative/anomaly comparator; feature after unit verification) | **No** |
| Open-Meteo θ (forecast + archive) | NWP / ERA5-Land reanalysis model-layer output | Yes — **incumbent grid baseline and feature** | **No** |
| ERA5-Land native θ | Reanalysis model output (0.1°, 4 layers to 289 cm) | Yes — baseline/feature | **No** |
| SMAP L3/L4 | Satellite radiometer **retrieval** (a model/inversion product), ~9 km | Yes — baseline/feature | **No** |
| Assessment-JSON `water_deficit` values | Copies of Open-Meteo current-hour θ inside derived findings | No for training (duplicated derived output); at most an audit trail | **No** |
| Air humidity / precipitation | Different variables | Features only | **No** |
| Simulated / `demo_readings` / seeded rows | Synthetic | Never | **Never** |

**The circularity trap.** Training `ERA5-Land θ → ERA5-Land θ` (or WaPOR RSM →
WaPOR RSM, or Open-Meteo θ → the same Open-Meteo θ copied into findings)
demonstrates only **model-to-model agreement / product emulation**. It contains
zero information about real soil moisture and would be reported as
distillation, not estimation skill. This is the same cross-cutting ban the
portfolio applies to CAMS→grid PM2.5. Concretely, a W5/Arena run is **void** if
it:

1. fits against WaPOR RSM, SMAP, ERA5-Land, or Open-Meteo θ and reports the
   result as measured soil-moisture accuracy;
2. uses assessment-finding values as labels (they are Open-Meteo copies);
3. reports random-row or pooled-only scores that hide site/network identity
   memorization;
4. presents non-Egypt ISMN skill as Egypt validation; or
5. fabricates Egypt station/field counts, pairs, or metrics.

If ISMN access/redistribution or coverage cannot be completed, the correct
deliverable is **BLOCKED / DATA_INSUFFICIENT with the exact failed step** —
never a model trained on grid products and relabelled.

---

## 3. Target, depth, and unit contract

- **Target variable:** volumetric water content θ, **m³/m³** (fraction). Percent
  volume is display-only with explicit ×100; relative saturation and mm of
  water are different quantities.
- **Primary target depth:** **0–10 cm**, daily mean for v1. Secondary layers
  10–30 / 30–60 cm only when labels support them. A version must state whether
  it estimates a **point** or a **field-area mean**; these differ under
  irrigation heterogeneity.
- **Depth-support table (verified names):**

| Source | Depth support | Nature |
|---|---|---|
| Open-Meteo forecast | 0–1, 1–3, 3–9, 9–27, 27–81 cm (`soil_moisture_*`), W5-verified | Model layer |
| Open-Meteo archive / ERA5-Land | 0–7, 7–28 cm W5-verified; deeper ERA5-Land layers exist natively but Open-Meteo names must be re-verified before use | Reanalysis layer |
| SMAP L3 Enhanced | ~0–5 cm skin sensing | Retrieval |
| WaPOR RSM | Root-zone **relative** index, dekadal | Model index |
| Typical probes / gravimetric | 5, 10, 20, 30, 60 cm point/depth samples | **Measurement** |
| SoilGrids statics | 0–5, 5–15, 15–30, 30–60, 60–100, 100–200 cm intervals (`soil-catalog.js:21-28`) | Static mapped estimate |

- **Depth harmonization must be frozen before pairing**, choosing one of:
  (a) nearest-depth with a declared tolerance; (b) weighted layer averaging;
  (c) explicit multi-depth output. W5 suggested default for the 0–10 cm target:
  depth-weighted average of probe layers whose support intersects 0–10 cm; use
  a single nearest probe only when its depth midpoint is within ±2.5 cm of the
  target midpoint. This is a **proposed pre-registration rule**, not a result.
  Never silently compare a 0–1 cm model value to a 30 cm probe.
- **WaPOR RSM** stays relative/anomaly-only unless a documented, soil-specific
  transform is calibrated against measured θ; never rescale it to absolute
  m³/m³ by assumption.
- **QC metadata retained:** sensor type (capacitance/TDR/gravimetric), quality
  flags, frozen periods (foreign networks), irrigation flags where available.

---

## 4. Target-specific gate (explicit N)

No gate below is met today. Thresholds inherit the Stage 3 W6 proposal
(`MODEL_SPECIFICATION.md` §11), with the depth-metadata and season rules made
explicit for Stage 4. Numbers marked **[W5 proposal]** are pre-registration
suggestions the orchestrator/agronomy owner may adjust before data collection;
they are not measured results.

### 4.1 Egypt operational-service gate (before any PERN deployment claim)

| Gate dimension | Required minimum | Current estate | Met? |
|---|---|---|---|
| Distinct instrumented fields | **≥3 genuinely separate fields** with distinct coordinates/polygons, across **≥2 farms or irrigation regimes** | 2 field rows, 1 farm, identical first coordinate and WaPOR stats = **1 effective location**; regime NULL | **No** |
| Probe depths | **Multi-depth probes per field at 10 / 30 / 60 cm** (or declared equivalents), point or field-mean design stated | 0 probes; 2 test assignments already unassigned | **No** |
| Seasons | **≥1 complete cropping season per field** (planting → harvest) overlapping the probe record; **≥2 seasons/field recommended [W5 proposal]** to enable a temporal holdout | 2 test season rows with inconsistent stage/harvest dates; **zero probe overlap** | **No** |
| Depth metadata | **100% of label rows** carry `depth_top_cm`, `depth_bottom_cm` (or a declared layer code mapped to the SoilGrids intervals), sensor type, QC flag, and field/farm id; rows with unknown depth are excluded; target depth declared per model version | 0 labels | **No (nothing to annotate)** |
| Paired volume after QC | **≥2,000 hourly OR ≥180 daily paired records per field** (Stage 3 proposal) | 0 pairs | **No** |
| Calibration | Gravimetric calibration samples per field/depth (suggested ≥4 rounds spanning dry-down and post-irrigation, triplicate cores at each depth **[W5 proposal]**) | None | **No** |
| Management context | Irrigation event records (amount/method/time) ingested, **or** an explicit no-irrigation-information limitation carried on every estimate | `agri_management_events` = 0 | **No** |
| Validation | Field-grouped + temporal holdout (§7); beats depth-matched raw Open-Meteo/ERA5 product on Egypt fields; bias/MAE limits frozen with agronomy owners | Cannot run | **No** |
| Uncertainty | Calibrated intervals on a disjoint calibration split (n ≥ 30) | No labels | **No** |
| Registry/contract | W8 `EstimateResult`/registry path; `model_registry` promotion only through reconciled lifecycle | Registry 0; soil kinds not in enum (§6.3) | **No** |

### 4.2 External research gate (the only ML track currently authorized)

1. **Frozen public-data manifest** with ISMN network/station/depth selection,
   time span, QC policy, unit/depth harmonization, exclusions, extraction-code
   version, and file checksums.
2. **Scale floor (W6 proposal): ≥5 networks, ≥30 stations, ≥1 full annual cycle
   per included network**, with depth-matched predictor extraction and non-empty
   leave-one-network-out folds. If coverage falls short, **report the shortfall
   and stop** — do not relax the floor after seeing scores.
3. **Skill test:** the learned model beats the depth-matched raw model product
   (baseline B1, §5) on locked grouped holdout; paired-bootstrap 95% CI for
   `MAE_model − MAE_baseline` entirely below 0, with a predeclared practical
   margin (suggested **≥5% relative MAE reduction**). Report MAE, RMSE, bias,
   unbiased RMSE, Pearson and anomaly correlation, each with n / stations /
   networks / span.
4. Residual report by network, station, depth, season, and irrigation regime;
   leakage audit clean; reproducible code + seeds; model card carrying the
   non-Egypt limitation verbatim.
5. Output is a **research report + candidate artifact**, never a PERN
   deployment or registry row.

---

## 5. Baselines (identical grouped splits; simplest first)

All baselines are scored on the **same held-out station/field-times** as the
candidate model. The incumbent to beat is the raw grid/model product; a wrapper
that cannot beat it adds no value and must not ship.

| ID | Baseline | Implementation status in this repo |
|---|---|---|
| **B0** | **Train-only climatology**: site day-of-year mean θ (smoothed); at ungauged sites a regional/network climatology fit on train only. Plus **persistence** (latest observed/model value) as a trivial floor | **Not implemented for soil.** `pern-ai/app/virtual_sensors/baselines.py` currently provides `direct_grid`, `nearest_station`, `inverse_distance_weighting`, and a PM-specific `pm10_ratio_climatology`; there is **no generic DOY-climatology function**. It must be added in the future experiment workspace (train-only), not claimed as existing |
| **B1** | **Raw depth-matched grid/model θ** — Open-Meteo/ERA5-Land layer nearest cell and depth (the incumbent). Use archive layers for historical evaluation, forecast layers only where forecast availability is respected | Available now as a concept; harness helper `baselines.direct_grid(row, grid_field=...)` already exists and returns the co-located grid value unchanged |
| **B2** | **SMAP** L3/L4 nearest-cell θ (only if ACQ-SM-04 is completed; respect retrieval depth ~0–5 cm) | Not ingested |
| **B3** | **WaPOR RSM** compared on **relative-anomaly / rank / correlation terms only** (no absolute θ unless a calibrated transform exists) | 4 stored rows; unit caveat |
| **B4** | **Pedotransfer static estimate** from SoilGrids `wv0010` (field-capacity proxy) / `wv1500` (wilting-point proxy) and texture | Static values available via `soil-catalog.js`; a simple bounded/linear mapping would be experiment code |

Selection rule (Stage 3 method ladder): start with B0/B1; then linear/quantile
depth+bias correction; then texture/antecedent GAM/ridge; then RF/HistGBM
**only under grouped validation** (trees memorize site soil identity); temporal
models only with multi-season label volume. Promote the simplest rung whose
locked grouped-holdout performance is not statistically worse than more complex
rungs.

---

## 6. Feature / inference contract

### 6.1 Feature contract (training and inference parity)

| Group | Canonical feature | Unit | Source / depth / window | Available at PERN inference today? |
|---|---|---|---|---|
| Model θ | `theta_model_*cm` | m³/m³ | Open-Meteo forecast layers 0–1/1–3/3–9/9–27/27–81 cm at field centroid, current + short lag | Live GET only; **not stored**; runner fetches only 0–1 cm |
| Reanalysis θ | `theta_era5_*` | m³/m³ | Archive 0–7/7–28 cm (training history; **not a live feature**) | Not ingested; archive path W5-verified |
| Satellite θ | `theta_smap` | m³/m³ | SMAP 9 km L3/L4 (latency-respecting) | No (Earthdata cred absent) |
| Relative moisture | `rsm_wapor` | fraction-like index | `agri_wapor_observations` L2-RSM-D, dekadal | 4 rows; scale/unit unverified |
| Antecedent water | `precip_sum_1/3/7/14d`, `et0_sum`, `aeti_sum`, `drydown_age_d` | mm, days | Open-Meteo/POWER/WaPOR | Partial; POWER fill trap; ET0 ephemeral; AETI 4 rows/field |
| Soil statics | `sand/silt/clay`, `bulk_density`, `soc`, `cec`, `wv0010`, `wv1500`, `texture_class` | various | SoilGrids 250 m via `soil-catalog.js` | Live API + assessment evidence JSON; no local raster table |
| Vegetation | `ndvi`, optionally EVI/LAI | index | `agri_field_index_observations` (23 rows); Sentinel-2 plane | Yes, sparse history |
| Meteorology | `t2m`, `rh`, `wind`, `vpd` | °C, %, m/s, kPa | Open-Meteo / POWER | Partial (POWER quality; Open-Meteo met persisted in external plane) |
| Season | `doy_sin/cos`, `season`, crop stage | — | derived + `agri_crop_seasons` | Weak/test data |
| Irrigation | `irr_event_*`, `days_since_irr` | mm, days | `agri_management_events` | **0 rows — absent; irrigated-field skill is capped without it** |
| Terrain | elevation/slope/upslope area | m, ° | external DEM | Not ingested |

**Forbidden features:** the target probe value or its lags at held-out sites
when claiming ungauged transfer (site-lag models are a separate, labelled
deployment mode); site/network/field IDs for spatial-generalization claims;
future reanalysis/forecast slots unavailable at prediction time; simulated or
seeded rows; `-999` fills treated as real; assessment-JSON θ copies used as
labels or as independent features (they are the same Open-Meteo source as
`theta_model` and would double-count it).

### 6.2 Inference payload and output

Proposed request (server-side field point; no client-supplied truth):

```json
{
  "model_id": "soil-moisture",
  "field_id": "field-001",
  "lat": 30.044, "lon": 31.236,
  "target_depth_cm": [0, 10],
  "time_base": "daily_mean",
  "estimate_time": "2026-12-31T00:00:00Z",
  "features": { "theta_model_0_1cm": 0.143, "precip_sum_7d": 0.0, "...": "..." }
}
```

*Schema illustration only: numeric values are request-shape placeholders (the
`0.143` happens to equal the W5 live current-hour probe cited in §1.3), not
predictions, labels, or experiment results.*

The serving layer may fetch model θ/met itself (the runner already calls
Open-Meteo) but must persist or explicitly re-fetch the exact feature snapshot
used. Output follows `services/estimate-result.js` `predictNow` (no horizon):

- `model_id: "soil-moisture"`, `target: "soil_moisture"`,
  `value` finite or the result is non-ok with `value: null`;
- unit token **`m3/m3`** in the contract/registry (ASCII), display `m³/m³`;
- depth and time base carried in `target`/metadata and the model card;
- `status` one of the existing enum: use **`insufficient_inputs`** when no
  depth-matched model θ/met can be obtained (never a simulated fallback at
  inference), **`model_unavailable`** if the artifact is missing,
  **`experimental`** for any Arena research artifact;
- `deployment_status: "research"` until the Egypt gate passes; no
  `model_registry` write from research work.

### 6.3 Contract gap W5 must not edit around

`estimate-result.js:26-28` currently restricts `kind` to
**`ml_spatial_estimate | ml_estimate | formula_derived | experimental`**. The
Stage 3 spec's proposed kind **`ml_soil_moisture_estimate` is not in the enum
and appears nowhere in backend code** (W5 grep: 0 matches). Until W8/the contract
workstream extends the enum (a shared-file change outside W5 ownership), a soil
result must use **`kind: "ml_estimate"` with `target: "soil_moisture"`** (or
`experimental` for research) — not invent a kind the builder rejects. The
Stage 3 proposed kind remains the target contract after reconciliation. The
Stage 3 verification also flagged two incompatible `model_registry` status
machines (`research-engine.js` vs the unwired `model-registry-service.js`);
registry promotion is blocked on W1 reconciliation regardless of model skill.

### 6.4 Uncertainty

Use `pern-ai/app/virtual_sensors/uncertainty.py`
`SplitConformalUncertainty` (`MIN_CALIBRATION_N = 30`): below 30 disjoint
calibration points it returns `status="insufficient_calibration"` and no
interval — do not fabricate one. Report calibration-set coverage and evaluated
holdout coverage separately; under leave-network-out shift, exchangeability
fails and conformal coverage is a documented limitation, not a guarantee.

---

## 7. Validation design — grouped by field / station / network

**No validation numbers exist or can be produced from PERN today.** The design
below is what a future run must execute; the reusable harness already exists and
must be reused rather than duplicated.

### 7.1 Egypt track (blocked on labels)

- Row key: `field_id` (plus probe depth and time). Splits are **whole-field
  groups**, never random rows:
  - **Leave-one-field-out:** for each field,
    `splits.station_holdout(rows, station_field="field_id", test_stations=[fid], time_field="ts")`
    — the helper's `station_field` accepts any grouping key and its
    `assert_no_station_overlap` guarantees no field crosses sides.
  - **Temporal isolation:** `splits.temporal_holdout(...)` or the combined
    `splits.station_time_holdout(...)` so test is held-out fields **and** later
    times, with an isolation gap.
  - With the current 2 field rows = 1 effective location, even this design is
    pseudo-replication; it becomes valid only after §4.1 fields exist.
- Report per-field MAE/RMSE/bias (`metrics.per_group_metrics` with
  `group_field="field_id"`), per depth and season, plus pooled numbers
  secondary. Irrigated vs rainfed strata where management records allow.

### 7.2 External research track (the only runnable design after ACQ-SM-01)

- **Primary LONO:** for each ISMN network,
  `station_holdout(rows, station_field="network_id", test_stations=[network])`;
  the same helper enforces group disjointness.
- **Within-network spatial blocks:**
  `station_holdout(rows, station_field="station_id")` / explicit held-out
  stations.
- **Temporal cutoff:** train earlier years, test a later year/season via
  `temporal_holdout` / `station_time_holdout`.
- Calibration split disjoint from both train and test for conformal intervals.
- Run `leakage.check_pair_dataset(rows, spatial=True, ...)` before scoring:
  it flags future features, same-station-both-sides, target-derived feature
  names, and duplicate `(station, time)` pairs. Fit scalers/imputers/
  climatology/hyperparameters on train only.
- Metrics: `metrics.mae / rmse / bias / per_group_metrics / residual_summary`.
  The paired-bootstrap ΔMAE CI is **not** in the current harness and must be
  implemented in the future experiment script with a fixed seed; it must not be
  claimed as an existing result.
- No random row splits (autocorrelation + repeated sites inflate skill).

### 7.3 Report contract for a future run

When a soil-moisture study eventually runs, its machine report must conform to
the W8 [`../EVALUATION_CONTRACT.md`](../EVALUATION_CONTRACT.md) schema `1.0`
(`pern-ai/app/virtual_sensors/report.py::build_experiment_report`): checksummed
dataset block, split counts/invariants, baselines **and** candidates with the
same five-key metrics, the full `leakage.check_pair_dataset` dict, disjoint
calibration/evaluation coverage, and pre-registered track-specific acceptance
criteria. The contract sets **no universal numeric thresholds** and explicitly
assigns soil tracks independent-reference holdouts plus baseline superiority
(its §3) — matching §4–§5 here. No `*.report.json` exists for soil today
because no experiment ran; per the contract, absent sections stay `null`/`{}`
(never zero-filled).

---

## 8. Exact acquisition list

Status legend: **HAVE** = already in PERN (with caveat); **GET** = external
acquisition needed before research; **BUILD** = physical/engineering
prerequisite; **BLOCKED** = access/terms dependency. W5 sends no external
requests that write data and places no orders; this is the exact list for the
owning workstreams.

### 8.1 Already in the estate (no acquisition — use with caveats)

| ID | Asset | Exact location | Caveat |
|---|---|---|---|
| HAVE-SM-01 | WaPOR RSM 4 rows | `agri_wapor_observations` where `product_variable='rsm'`, `L2-RSM-D`, 2026-12 D1/D2 | Unit/scale verification; relative product; one location |
| HAVE-SM-02 | NDVI 23 rows | `agri_field_index_observations` | 9 partial; vegetation feature only |
| HAVE-SM-03 | Sentinel-2 acquisitions 102 | `agri_satellite_acquisitions` (S2A/B/C L2A + 2 hub) | Scene metadata; rasters in storage |
| HAVE-SM-04 | SoilGrids statics | `services/soil-catalog.js`; live WCS/WebDAV; assessment `input_evidence.soilValues` | Static mapped estimates; `wv003` map missing |
| HAVE-SM-05 | POWER met 262 rows | `external_readings source_type='power'` | 218/220 dated rows are `-999`; clean/re-fetch |
| HAVE-SM-06 | Open-Meteo forecast call | `agri-assessment-runner.js:152-155` | Only 0–1 cm θ requested; hourly not persisted |
| HAVE-SM-07 | Assessment θ findings 71 | `agri_assessment_versions.assessment->findings` metric `water_deficit` | Open-Meteo copies; never labels |

### 8.2 External research acquisitions (non-Egypt track)

| ID | What | Exact source / endpoint | Auth / cost | Variables, depth, format | Acceptance check |
|---|---|---|---|---|---|
| **ACQ-SM-01** | **ISMN in-situ labels** (moisture; temperature optional for the companion track) | ISMN <https://ismn.earth/>; network list <https://ismn.earth/en/networks/> (fetched 2026-12-30, **0 Egypt networks**); account sign-up via the site's `/accounts/signup` path recorded in the W2 catalogue | Free account; per-network data terms/redistribution vary | Station probe/gravimetric θ with depth intervals, QC flags, sensor type, timestamps; prefer analog networks §8.4 | Frozen manifest + checksum; every row has depth + QC; LONO folds non-empty; terms recorded |
| **ACQ-SM-02** | ERA5-Land-backed archive θ + met (predictor & B1 baseline) | `https://archive-api.open-meteo.com/v1/archive?latitude={lat}&longitude={lon}&start_date={YYYY-MM-DD}&end_date={YYYY-MM-DD}&hourly=soil_moisture_0_to_7cm,soil_moisture_7_to_28cm,soil_temperature_0_to_7cm,soil_temperature_7_to_28cm,temperature_2m,precipitation&timezone=UTC` (names W5-verified; add RH/wind/ET only after verifying each name — an invalid variable can drop the whole hourly block) | Keyless | Hourly θ 0–7 / 7–28 cm, °C layers, met; JSON | Units match `hourly_units`; coverage complete; extraction code/version pinned |
| **ACQ-SM-03** | Forecast θ layers for inference parity | `https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&hourly=soil_moisture_0_to_1cm,soil_moisture_1_to_3cm,soil_moisture_3_to_9cm,soil_moisture_9_to_27cm,soil_moisture_27_to_81cm&forecast_days={n}` (all five W5-verified) | Keyless | 5 depth layers, m³/m³, hourly | Live GET 200; units m³/m³; feature snapshot persisted by future serving work |
| **ACQ-SM-04** | SMAP soil moisture (optional B2 baseline/feature) | NSIDC **SPL3SMP_E v002** Enhanced L3 Radiometer 9 km daily: <https://www.earthdata.nasa.gov/data/catalog/nsidc-cprd-spl3smp-e-002>; Earthdata <https://urs.earthdata.nasa.gov/> | Free Earthdata login; **`EARTHDATA_USER/PASS` absent in PERN env** | ~0–5 cm retrieval, daily, NetCDF/HDF | Credentials supplied; subset over stations; retrieval depth matched; latency respected |
| **ACQ-SM-05** | WaPOR RSM unit/scale metadata + longer history | Catalog `https://data.apps.fao.org/gismgr/api/v2/catalog/workspaces/WAPOR-3`; product `L2-RSM-D`; client `services/wapor-client.js` | Catalog keyless; bulk raster auth **unknown** (verify before bulk pull) | RSM dekadal 100 m; v3 unit/scale/offset docs | Unit question resolved in writing; >2 dekads and >1 location before any field-level use |
| **ACQ-SM-06** | Clean meteorological history | Re-fetch POWER via current adapter: `https://power.larc.nasa.gov/api/temporal/daily/point?parameters=T2M,T2M_MAX,T2M_MIN,PRECTOTCORR,RH2M,WS2M&community=AG&longitude={lon}&latitude={lat}&start={YYYYMMDD}&end={YYYYMMDD}&format=JSON` (`power-source.js:11-13`), **or** Open-Meteo archive met | Keyless | Daily T/RH/wind/precip | `-999/-9999` → null; dedupe against existing rows; no raw fill counted |
| **ACQ-SM-07** | Vegetation/cover history | Existing Sentinel-2 plane (`agri_satellite_acquisitions` 102 scenes; NDVI pipeline); optional MODIS LAI/FPAR MCD15A3H (documented in W2 catalogue) | Existing SH creds / public | NDVI (and LAI) time series | Cloud policy consistent; field aggregation documented |
| **ACQ-SM-08** | Soil static properties | Existing `soil-catalog.js` (SoilGrids WCS `https://maps.isric.org/mapserv`, WebDAV `https://files.isric.org/soilgrids/latest/data`) | CC-BY 4.0 | Texture/BD/SOC/CEC/`wv0010`/`wv1500` | Depth-interval mapping retained |

### 8.3 Egypt physical acquisition (the only path to an Egypt claim) — BUILD

No purchase or deployment was made by W5. The campaign spec to hand to the
agriculture/field team:

| ID | Item | Exact specification |
|---|---|---|
| **ACQ-SM-09** | **Probe stations** | ≥3 genuinely separate fields across ≥2 farms/regimes (§4.1); per field ≥1 logging station with **moisture + temperature sensors at 10 / 30 / 60 cm** (capacitance or TDR), logger ≤1 h interval, solar power + telemetry; record sensor model/serial, calibration, install depth top/bottom, install date, GPS, field/farm id |
| **ACQ-SM-10** | **Gravimetric calibration** | Oven-dry gravimetric sampling kit (auger, cores, tins, balance, oven access); suggested ≥4 rounds/season spanning dry-down and post-irrigation, triplicate samples at each probe depth; derive site-specific θ calibration and QC flags |
| **ACQ-SM-11** | **Irrigation & management records** | Flow meter or event log per field: timestamp, method (flood/drip/spray), amount mm or duration/flow, source; crop season dates and growth stages; fertilizer/tillage optional |
| **ACQ-SM-12** | **Field geometry/metadata correction** | Correct the two test polygons/areas or replace with real field boundaries; set `soil_type`, `irrigation_method`, `water_source`; ensure distinct coordinates so field grouping is meaningful |
| **ACQ-SM-13** | **Persistence for θ/T series** | New time-series storage/ingestion for probe labels **and** fetched model θ/T history (today both are ephemeral/copied). A migration is an orchestrator/W1-owned change — **W5 creates no migration**; the requirement is recorded here |

### 8.4 ISMN analog networks to target first (non-Egypt)

From the W6 ISMN network-list fetch (2026-12-30); station counts are as
recorded by Stage 3 and **must be re-verified at manifest freeze** because the
network list does not enumerate variables and counts change:

| Network | Country/region | W6-listed stations | Why analog |
|---|---|---:|---|
| **SD_DEM** | Sudan | 1 | Closest arid Nile-basin setting |
| **KHOREZM** | Uzbekistan | 7 | Irrigated oasis, arid continental |
| **WIT-Network** | Pakistan (Indus) | 13 | Irrigated alluvial agriculture |
| **AMMA-CATCH** | Benin/Niger/Mali | 7 | Sahel arid–semi-arid gradient |
| **ROMPS** | Central Asian drylands | 9 | Dryland rangeland |
| **TAHMO** | Africa (multi-country) | 70 | Dense African station footprint |
| **SCAN / USCRN** | USA | multiple (verify) | Arid/semi-arid reference-quality networks |
| **OZNET / SASMAS / AACES** | Australia | multiple (verify) | Semi-arid monitoring + campaign legacy |
| **REMEDHUS / IPE** | Spain | multiple (verify) | Mediterranean rainfed/irrigated contrast |

**Egypt: 0 ISMN networks** (complete A–Z list checked in W2/W6). Foreign arid
skill is **not** Egypt validation — Nile Delta soils, irrigation schedules,
salinity, shallow groundwater, and cropping systems differ; the model card must
name exactly which networks/regimes the holdout covered.

---

## 9. Re-entry conditions and blockers

The Egypt track unblocks only when ACQ-SM-09→13 produce depth-metadata-complete
labels across the §4.1 field/season gate. The research track unblocks when
ACQ-SM-01→02 (and optionally 04) produce a frozen, checksummed manifest meeting
§4.2. Until then:

- no training on PERN rows (0 labels; product rows are not labels);
- no `model_registry` write (table at 0; dual state-machine risk open);
- no Egypt accuracy number, no deployment, no claim that WaPOR/Open-Meteo/SMAP
  agreement is soil-moisture skill;
- the correct Stage 4 status for this track is **BLOCKED / DATA_INSUFFICIENT
  (Egypt) with a defined RESEARCH path**, not a fabricated experiment.

## 10. Evidence index

- Stage 3: [`MODEL_SPECIFICATION.md`](../../../model_portfolio/models/soil-moisture/MODEL_SPECIFICATION.md)
  (target/depth/gates/contract), [`DATA_READINESS.md`](../../../model_portfolio/models/soil-moisture/DATA_READINESS.md)
  (W6 audit), [`ARENA_BRIEF.md`](../../../model_portfolio/models/soil-moisture/ARENA_BRIEF.md),
  [`arena/prompts/SOIL_MOISTURE.md`](../../../arena/prompts/SOIL_MOISTURE.md).
- Stage 3 verdict: [`verification/MODEL_PORTFOLIO_VERIFICATION.md`](../../../verification/MODEL_PORTFOLIO_VERIFICATION.md)
  "Late W6 evidence" (POWER 218/220 `-999`; WaPOR fraction-like; zero soil keys;
  ISMN 0 Egypt).
- Track analysis: [`track-c-full.md`](../../../track-c-full.md) §3.2 soil
  moisture, references R4 (ERA5-Land), R6 (ISMN), R7 (SMAP).
- Code (W5-read): `pern-backend/services/agri-assessment-runner.js:147-155`
  (Open-Meteo soil request), `agri-assessment.js:187-188,249-264` (θ copy into
  findings), `services/wapor-client.js:14-18` (RSM map/unit),
  `services/soil-catalog.js:21-53` (depth intervals + `wv0010/wv1500`),
  `services/sources/power-source.js:11-43` (params + `-999` cleaning),
  `services/estimate-result.js:22-32` (status/kind enums).
- Harness (W5-read): `pern-ai/app/virtual_sensors/splits.py`
  (`temporal_holdout`, `station_holdout`, `station_time_holdout`),
  `baselines.py` (`direct_grid`, `nearest_station`, `inverse_distance_weighting`,
  `pm10_ratio_climatology`), `metrics.py` (`mae/rmse/bias/per_group_metrics/
  residual_summary`), `leakage.py` (`check_pair_dataset`), `uncertainty.py`
  (`SplitConformalUncertainty`, `MIN_CALIBRATION_N=30`).
- W5 audit artifacts (Temp, outside repo): `w6-soil-rad-probe.js`,
  `w6-probe3.js`, `w6-probe4.js`, `w5-soil-extra.js`, `w5-soil-extra2.js`,
  `w5-notes-check.js`, `w5-notes-history.js`; raw JSON summaries
  `w5-soil-refresh-main.json`, `w5-power.json`, `w5-findings.json`,
  `w5-extra.json`, `w5-extra2.json`, `w5-soil-summary.json`,
  `w5-soil-keys.json` (all probes `SET default_transaction_read_only=on`).
- Companion track: [`soil-temp.md`](./soil-temp.md); EC/salinity is the
  separately **rejected** `soil-ec` track
  ([`soil-ec/MODEL_SPECIFICATION.md`](../../../model_portfolio/models/soil-ec/MODEL_SPECIFICATION.md)).
