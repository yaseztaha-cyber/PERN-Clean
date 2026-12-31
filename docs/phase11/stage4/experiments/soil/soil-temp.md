# Stage 4 W5 Experiment Track — `soil-temp`

| Field | Value |
|---|---|
| `model_id` | **`soil-temp`** (spawn alias `soil-temperature`) |
| Target | Soil temperature **T_s, °C**, at a declared depth (primary **5–10 cm** / ERA5-Land **0–7 cm** layer; secondary 10–30 cm). Surface `0 cm` skin is a different quantity |
| Track type | `grid_bias_correction` + **depth transfer** (surface/model layer → agronomic depth) |
| Stage 3 sources | [`model_portfolio/models/soil-temp/`](../../../model_portfolio/models/soil-temp/) (`MODEL_SPECIFICATION.md`, `DATA_READINESS.md`, `ARENA_BRIEF.md`); Arena prompt [`arena/prompts/SOIL_TEMP.md`](../../../arena/prompts/SOIL_TEMP.md) |
| Stage 4 ownership | `stage4/experiments/soil/soil-temp.md` (W5 row, [`PHASE_11_STAGE_4_EXECUTION.md`](../../../PHASE_11_STAGE_4_EXECUTION.md)) |
| Doc date | 2026-12-31 (Cairo local); fresh audit probes 2026-12-30T22:21–22:30Z |
| **Status** | **Egypt/PERN: `DATA_INSUFFICIENT` — RESEARCH-ONLY externally. No experiment was run in Stage 4 W5; no model, metrics, artifact, or registry row exists.** |

> **One-line verdict:** PERN stores **0 measured soil-temperature rows and 0
> soil-temperature series**. The Open-Meteo `soil_temperature_0cm` value is
> fetched live, read into a local variable, and used for **one completeness
> boolean** — it is neither emitted as a finding nor persisted; the 71 stored
> °C findings are **air** temperature. Model soil-temperature layers
> (Open-Meteo/ERA5-Land) are predictors and the incumbent baseline, **never
> labels**. The only authorized ML work is a frozen, non-Egypt ISMN-T
> bias-correction/depth-transfer study, **not started**. This document is the
> audited record, the no-distillation rule, the target-specific gate, the
> feature/inference contract, grouped validation design, and exact acquisition
> list. **No experiment or metric is fabricated.**

---

## 0. What W5 actually did (action log)

Docs-first W5. Beyond reading Stage 3 evidence, the only actions were read-only
DB probes and keyless API GETs; nothing was trained, written to the DB, or
registered.

| Action | When (UTC) | Form | Writes? |
|---|---|---|---|
| Re-ran W6 read-only probes (`w6-soil-rad-probe.js`, `w6-probe3.js`, `w6-probe4.js`) + W5 follow-ups (`w5-soil-extra*.js`, Temp dir outside repo) against `pern_clean_dev` (PostgreSQL 16.9, user `pern`) | 2026-12-30 22:21–22:25Z | `default_transaction_read_only=on`; SELECT only | No DB writes |
| Live Open-Meteo GETs (forecast/archive soil-T names and values; radiation name check) | 2026-12-30 22:30Z | Keyless HTTPS GET | None |
| This document + `soil-moisture.md` | 2026-12-31 | Docs only under `docs/phase11/stage4/experiments/soil/` | **Only these two repo files** |

Live ingestion drifted counts between the W6 (~21:05Z) and W5 (22:21Z) probes;
the soil-temperature verdict is unchanged. **There is no soil-temp experiment
script, dataset, manifest, or `results.json`** under `pern-ai/experiments/` or
`stage4/experiments/`; the only Stage 4 result on disk is the orchestrator's
single-station PM2.5 study, which is unrelated and must not be borrowed.

---

## 1. Real data audit (fresh W5 counts, reconciled with W6)

### 1.1 Estate counts relevant to this target

| Asset | W6 ~21:05Z | **W5 22:21Z** | Soil-T relevance |
|---|---:|---:|---|
| `sensor_readings` | 17 | **17** | Air `tmp`/`hum` only; no soil-T key; one ~2.5 h bench window 2026-11-16/17 (+02) |
| `device_readings` | 1,903 | **1,911** | Same air key families; provenance `unknown` 1,899 / `measured` 12 |
| `agri_field_sensor_assignments` | 2 | **2** | Both `unassigned` within ~1–2 s; no coordinates |
| `agri_assessment_versions` | 88 | **89** | °C findings are **air** temperature (§1.2) |
| `agri_fields` / `agri_farms` | 2 / n/c | **2 / 1** | One effective location (§1.4) |
| `agri_crop_seasons` / `agri_management_events` | 2 / 0 | **2 / 0** | Test seasons; no irrigation events |
| `agri_wapor_observations` | 12 | **12** | No temperature product (AETI/RSM/NPP only) |
| `external_readings` | 1,923 | **1,930** | 0 soil-temperature keys; 3 `open_meteo` rows store air T/precip only |
| `model_registry` | 0 | **0** | No registered model |

A full key enumeration of `sensor_readings` and `device_readings` shows
`tmp`, `hum`, `mq135_*`, `dust_*`, `ph_*`, `tds_*`, `pm*`, `co2`, `no2`, `o3`,
`dht22_ok`, `subagentf_alert_probe` — **no `soil_temp`/`st`/probe temperature
key**. The only temperature measurement is air `tmp`. An information-schema
scan finds no soil/probe/lab tables and no soil-temperature column (the only
soil column is the NULL `agri_fields.soil_type`).

### 1.2 The fetched soil-T value is not stored and not turned into a finding

- The runner requests it:
  `agri-assessment-runner.js:155` —
  `hourly=soil_temperature_0cm,soil_moisture_0_to_1cm`.
- The assessment extracts only the current-hour value:
  `agri-assessment.js:187` —
  `const soilTemp = num(hourlyAtCurrent(hourly, 'soil_temperature_0cm', current?.time));`
- Its **only** use is the completeness check at
  `agri-assessment.js:207`:
  `{ key: 'soil', ok: soilMoisture !== null || soilTemp !== null }`.
  There is **no soil-temperature finding, threshold rule, evidence field, or
  persisted hourly array**. `input_evidence.weatherValues` stores only
  `temp/humidity/wind/precip`.
- Therefore the 71 stored °C findings are all **air** temperature
  (`temperature_2m`, `agri-assessment.js:183,227-243`):

| Finding metric | W5 n | Value range (°C) | W6 n |
|---|---:|---|---:|
| `temp_outside` | **57** | 8.4 – 25.7 | 56 |
| `temp_favorable` | **14** | 16.5 – 23.5 | 14 |

Air temperature is a different variable and must never be relabelled as soil
temperature.

### 1.3 Model soil-T products available to code (not labels)

W5 live verification at 30.044/31.236 (2026-12-30T22:30Z):

- **Forecast** current `soil_temperature_0cm = 11.2 °C`; hourly layer names
  `soil_temperature_0cm`, `_6cm`, `_18cm`, `_54cm` all present with unit °C.
  (W6 at 21:15Z recorded current 11.7 °C and 00Z layer values
  12.5 / 13.8 / 16.5 / 18.2 °C at 0 / 6 / 18 / 54 cm — the strong night-time
  depth gradient that makes surface ≠ root-zone temperature.)
- **Archive** (ERA5-Land-backed), W5-verified for 2024-09-01→02 (inclusive,
  48 hourly slots): first values `soil_temperature_0_to_7cm` 31.0/30.0 °C and
  `soil_temperature_7_to_28cm` 35.4/35.2 °C, units °C, hourly series returned
  for the window (W6 reported 72/72 h non-null over 2024-09-01→03). The archive
  API does **not** resolve the forecast-style `soil_temperature_0cm` name
  (W6: null/undefined unit) — backfill must use the depth-range names
  `0_to_7cm` / `7_to_28cm`.
- **ERA5-Land native** layers 0–7 / 7–28 / 28–100 / 100–289 cm via CDS (token
  absent) — not ingested.
- Air-temperature history is degraded by the same POWER fill trap: of **262**
  POWER rows, **218/220 dated rows are `-999` fills** (2026-11-13 → 12-19);
  40 undated rows (2026-12-20 → 27) plus 2 dated duplicates are real. The
  current adapter cleans `-999` (`power-source.js:34-43`); the bad rows
  predate/bypass that path.
- Context predictors: SoilGrids texture/BD/SOC (live + assessment evidence),
  NDVI 23 rows, WaPOR RSM 4 rows (moisture-state proxy with the fraction/unit
  caveat), radiation available from the archive but **not requested or stored
  by PERN adapters** (W5 verified archive `shortwave_radiation` W/m² works
  alongside `temperature_2m`; an invalid variable name such as an unverified
  ET0 archive name can cause the whole `hourly` block to be omitted — pin names
  at extraction).

### 1.4 Fields and pairing

Same two test fields as the moisture track: `field-001` and
`field-test-002`, both wheat, all agronomic metadata NULL, ~10.7 kha, first
polygon coordinate `[31, 30]`, identical WaPOR statistics; one farm; two
inconsistent test seasons; zero management events. They are **one effective
location**. Measured soil-T labels in PERN: **0**; eligible pairs: **0**;
field-grouped validation is impossible on the current estate.

---

## 2. Why model soil temperature cannot be labels (no distillation)

The defensible ML hypothesis is **(a) systematic bias correction** of a model
soil-T layer and **(b) depth transfer** from the surface/0–7 cm layer to the
5–10 / 10–30 cm depth agronomy rules need, using air temperature, radiation,
season, texture, moisture state, and cover. It is validated against **in-situ
soil-temperature holdout**.

| Source | What it is | Feature / baseline? | Label for measured soil-T? |
|---|---|---|---|
| ISMN in-situ soil temperature (networks that report it) | Probe measurements with depth + QC | **Yes — the only reference label** | **Yes** |
| Open-Meteo `soil_temperature_*` | NWP model-layer output | Yes — **incumbent baseline/feature** | **No** |
| ERA5-Land soil temperature | Reanalysis model output | Yes — baseline/feature | **No** |
| Air temperature (`temperature_2m`, PERN °C findings) | A different physical variable | Feature (and cheap regression baseline) | **No — never relabel as soil T** |
| Assessment JSON / findings | Derived rules on air T; soil-T value not even persisted | Nothing for training | **No** |
| Simulated / seeded rows | Synthetic | Never | **Never** |

Training `ERA5-Land T_s → ERA5-Land T_s` (or Open-Meteo 0 cm → Open-Meteo
0 cm) is **model-to-model emulation / distillation**, not soil-temperature
estimation skill. A run is void if it (1) fits against model layers and reports
measured-soil accuracy, (2) treats air-T findings as soil labels, (3) silently
scores a 0 cm skin product against a 20 cm probe, (4) uses random row splits or
pooled-only scores, or (5) reports foreign ISMN skill as Egypt validation. If
ISMN-T access, variable availability, or depth metadata are insufficient, the
correct outcome is **BLOCKED / DATA_INSUFFICIENT with the exact missing step**.

The duplication warning from Track C §3.2 stands: if the "virtual sensor" only
re-serves Open-Meteo/ERA5-Land soil temperature at a point, its value-add is
≈ 0 and the correct action is to **serve the product**, not ship an ML wrapper.

---

## 3. Target, depth, and unit contract

- **Quantity:** bulk soil temperature at depth, °C — not surface radiometric
  temperature and not air temperature.
- **Primary target:** **5–10 cm** (or the ERA5-Land **0–7 cm** layer as the
  nearest model support); secondary **10–30 cm**. The forecast `0 cm` layer is
  a **skin** quantity with a large diurnal amplitude and must not be scored as
  the same target as a 10/20 cm probe.
- **Time base:** hourly for diurnal/surface claims; **daily mean/min/max** is
  the robust v1 for depth layers. Freeze before extraction.
- **Depth support:** probes commonly 5/10/20/30 cm; forecast layers 0/6/18/54
  cm; archive/ERA5-Land ranges 0–7/7–28/28–100/100–289 cm. Choose and freeze
  one rule — nearest-depth tolerance, weighted layer average, or explicit
  multi-depth output. W5 suggested default for the 5–10 cm target:
  depth-weighted average of probe layers intersecting 5–10 cm; nearest single
  probe only when its midpoint is within ±2.5 cm of the target midpoint
  **[W5 proposal]**.
- **Freeze/thaw:** rare in the Egypt footprint but present in foreign arid
  networks; flag frozen periods and do not extrapolate freeze behaviour to
  Egypt.
- **Unit token:** contract/registry **`C`** (ASCII, per Stage 3 spec §10);
  display **°C**.

---

## 4. Target-specific gate (explicit N)

No gate is met today. Thresholds inherit the Stage 3 W6 proposal; the
depth-metadata, season, and pair-volume rules are made explicit. Pair-volume
numbers for temperature **[W5 proposal]** inherit the shared multi-depth probe
campaign volume from the moisture gate (one station yields both θ and T); the
orchestrator/agronomy owner freezes them before collection.

### 4.1 Egypt operational-service gate

| Gate dimension | Required minimum | Current estate | Met? |
|---|---|---|---|
| Distinct instrumented fields | **≥3 genuinely separate fields** across **≥2 farms or irrigation regimes** | 2 rows / 1 farm / one effective location; regime NULL | **No** |
| Probe depths | **Multi-depth temperature probes at 10 / 30 / 60 cm** (or declared equivalents), with the 5–10 cm seed/root zone represented | 0 probes; assignments unassigned | **No** |
| Seasons | **≥1 complete cropping season per field** overlapping the record; **≥2 seasons/field recommended [W5 proposal]** for temporal holdout | 2 inconsistent test seasons; no probe overlap | **No** |
| Depth metadata | **100% of label rows** carry `depth_top_cm`, `depth_bottom_cm` (or declared layer code), sensor type, QC flag, field/farm id; unknown-depth rows excluded; target depth/time base declared per version | 0 labels | **No** |
| Paired volume after QC | **≥2,000 hourly or ≥180 daily paired records per field [W5 proposal, shared with θ]** | 0 pairs | **No** |
| Calibration / siting | Probe calibration and shading/installation metadata; irrigation events or explicit no-info limitation | None; `agri_management_events` = 0 | **No** |
| Validation | Field-grouped + temporal holdout; beats **both** the depth-matched raw model layer and the air-T regression on Egypt fields; diurnal metrics for hourly claims | Cannot run | **No** |
| Uncertainty | Calibrated conformal intervals on a disjoint split (n ≥ 30) | No labels | **No** |
| Registry/contract | W8 `EstimateResult` path; reconciled registry lifecycle | Registry 0; soil-T kind not in enum (§6.3) | **No** |

### 4.2 External research gate (only ML track currently authorized)

1. **Frozen ISMN-T manifest:** only networks that actually report soil
   temperature (variable availability is **not** enumerated by the ISMN network
   list — verify per network at download); stations, depths, span, QC,
   depth mapping, exclusions, code version, checksum.
2. **Scale floor (W6 proposal): ≥5 networks, ≥30 stations, ≥1 full annual cycle
   per network**, non-empty LONO folds; report any shortfall and stop rather
   than relaxing after scores.
3. **Skill test:** beats the depth-matched raw model soil-T layer on locked
   grouped holdout; paired-bootstrap 95% CI for `MAE_model − MAE_baseline`
   below 0 with a predeclared practical margin (suggested **≥10% relative MAE
   reduction**, reflecting the strong incumbent). Report MAE, RMSE, bias (°C),
   plus min/max and **diurnal-phase / night-day error** for hourly surface
   targets, each with n/sites/networks/span.
4. Residuals by network/station/depth/season/irrigation regime; leakage audit;
   reproducibility; model card with the non-Egypt limitation and the
   irrigation-cooling, residue/mulch, shallow-groundwater, and salinity caveats.
5. Research report + candidate artifact only; no PERN deployment or registry
   write.

---

## 5. Baselines (identical grouped splits; simplest first)

| ID | Baseline | Repo status |
|---|---|---|
| **B0a** | **Train-only climatology** (site DOY × optional hour normal) and **persistence** | No generic climatology function in `baselines.py` (only PM-specific ratio); must be added in the future experiment workspace, fit on train only |
| **B0b** | **Air-temperature regression** — train-only linear model on T2m (and Tmax/Tmin); the classic cheap soil-T estimate | Not implemented; experiment code. Air T is a predictor, never a label |
| **B1** | **Raw depth-matched model soil T** (Open-Meteo 0 cm for surface; ERA5-Land/archive 0–7 / 7–28 cm for depth) — **the incumbent to beat** | `baselines.direct_grid(row, grid_field=...)` provides the identity-grid predictor; the soil-T field mapping is experiment config |
| **B2** | **Analytical heat-damping / diffusion model** forced by air T, with texture-derived parameters (optional physics baseline) | Not implemented |
| **B3** | SMAP-style products are not thermal and do not apply here; no satellite soil-T baseline is currently ingested (LST products would be a separate skin-temperature source, not a depth-T label) | — |

A learned model that cannot beat B1 (and ideally B0b) on held-out sites should
not ship as ML; the correct action is to ingest/serve the model layer or the
air-T regression. Method ladder: linear/quantile bias + depth correction (with
optional diurnal harmonics) → GAM/ridge with energy/moisture/texture/cover →
RF/HistGBM only under grouped validation → sequence models only with
multi-season label volume.

---

## 6. Feature / inference contract

### 6.1 Feature contract

| Group | Canonical feature | Unit | Source / depth / window | In PERN today? |
|---|---|---|---|---|
| Model soil T | `tsoil_model_0cm`, `_6cm`, `_18cm`, `_54cm` (forecast) | °C | Open-Meteo forecast hourly | Live GET; only 0 cm requested by runner; not stored |
| Reanalysis soil T | `tsoil_era5_0_7`, `_7_28` | °C | Archive/ERA5-Land (training history) | Not ingested; names W5-verified |
| Air thermal state | `t2m`, `tmax`, `tmin`, recent means, degree-days | °C | Open-Meteo / POWER | Partial (POWER fill trap) |
| Energy | `shortwave_radiation` (W/m²), radiation sums, ET0 | W/m², mm | Open-Meteo archive/forecast | **Not requested/stored**; archive radiation name W5-verified |
| Moisture state | model θ layers, WaPOR RSM (unit caveat), antecedent precip | m³/m³, index, mm | Open-Meteo/WaPOR/POWER | Partial; θ ephemeral; RSM 4 rows |
| Soil statics | sand/silt/clay, BD, SOC, texture, `wv0010/wv1500` | various | SoilGrids via `soil-catalog.js` | Live + assessment evidence |
| Cover | NDVI, residue, crop stage | index | Sentinel-2 plane + seasons | NDVI yes (23); residue no |
| Time | hour (sin/cos), DOY, season | — | derived | Yes |
| Irrigation | event amount/method, hours since irrigation | mm, h | `agri_management_events` | **0 rows** |

**Forbidden:** target probe value/lags at held-out sites in transfer mode;
site/network/field IDs as features for spatial claims; future reanalysis slots;
air temperature relabelled as soil temperature; simulated/seeded rows; `-999`
fills as real; assessment findings as labels.

### 6.2 Inference payload and output

```json
{
  "model_id": "soil-temp",
  "field_id": "field-001",
  "lat": 30.044, "lon": 31.236,
  "target_depth_cm": [5, 10],
  "time_base": "daily_mean",
  "estimate_time": "2026-12-31T00:00:00Z",
  "features": { "tsoil_model_0_7": 21.4, "t2m": 19.8, "shortwave_radiation": 0, "...": "..." }
}
```

*Schema illustration only: the numeric values are request-shape placeholders,
not predictions, measurements, or experiment results; the only real probe
values are those cited in §1.*

Output via `services/estimate-result.js` `predictNow`:

- `model_id: "soil-temp"`, `target: "soil_temperature"`, finite `value` or
  non-ok with `value: null`;
- unit token **`C`** (display °C); depth/time base in metadata/model card;
- `insufficient_inputs` when no depth-matched model layer and air-T fallback
  inputs are available (no simulated inference fallback), `model_unavailable`
  for a missing artifact, `experimental` for research artifacts;
- `deployment_status: "research"` until the Egypt gate passes; no registry
  write.

### 6.3 Contract gap

`estimate-result.js:26-28` allows only
`ml_spatial_estimate | ml_estimate | formula_derived | experimental`. The
Stage 3 proposed kind **`ml_soil_temperature_estimate` is absent from the enum
and from all backend code** (W5 grep: 0 matches). Until the W8/contract
workstream extends the enum (shared-file change outside W5 ownership), emit
**`kind: "ml_estimate"` with `target: "soil_temperature"`** (or
`experimental` for Arena). Registry promotion additionally waits on the W1
reconciliation of the two incompatible `model_registry` status machines.

### 6.4 Uncertainty

`SplitConformalUncertainty` from
`pern-ai/app/virtual_sensors/uncertainty.py` (`MIN_CALIBRATION_N = 30`); no
interval below 30 disjoint calibration points. Report calibration vs evaluated
holdout coverage separately; network-shift exchangeability failure is a
documented limitation.

---

## 7. Validation design — grouped by field / station / network

**No validation numbers exist or can be produced from PERN today.** Reuse the
existing harness; do not duplicate it.

### 7.1 Egypt track (blocked)

- Whole-field groups keyed `field_id`: leave-one-field-out via
  `splits.station_holdout(rows, station_field="field_id", test_stations=[fid])`;
  temporal isolation via `temporal_holdout` or combined
  `station_time_holdout`. The current two rows are one effective location and
  have no labels, so this is a future design only.
- Per-field/depth/season tables via `metrics.per_group_metrics`; for hourly
  surface targets add day/night and diurnal-phase error (experiment code; not
  in the current metrics module).

### 7.2 External research track (runnable only after ACQ-ST-01)

- **LONO primary:** loop networks with
  `station_holdout(rows, station_field="network_id", test_stations=[net])`.
- **Within-network:** `station_holdout(..., station_field="station_id")`;
  **temporal:** `temporal_holdout` / `station_time_holdout` (earlier years →
  later year/season).
- Calibration split disjoint from train/test.
- `leakage.check_pair_dataset(rows, spatial=True, ...)` before scoring;
  train-only preprocessing; no random row splits.
- Metrics `mae/rmse/bias/per_group_metrics/residual_summary`; paired-bootstrap
  ΔMAE CI and diurnal metrics are future experiment code with fixed seeds —
  not existing results.

### 7.3 Report contract for a future run

Any future soil-temperature study report must conform to the W8
[`../EVALUATION_CONTRACT.md`](../EVALUATION_CONTRACT.md) schema `1.0`
(`report.py::build_experiment_report`): checksummed dataset, split invariants,
baselines + candidates on the identical locked split, leakage dict, disjoint
calibration coverage, and pre-registered track-specific criteria. The contract
has no universal thresholds and names soil tracks as independent-reference
holdout + baseline-superiority tasks (its §3), consistent with §4–§5 here. No
soil-temp `*.report.json` exists today; absent sections remain `null`/`{}`
rather than zero-filled.

---

## 8. Exact acquisition list

Legend: **HAVE** in PERN with caveats; **GET** external research acquisition;
**BUILD** physical/engineering prerequisite. W5 sends no data-writing requests
and places no orders.

### 8.1 Already in the estate

| ID | Asset | Location | Caveat |
|---|---|---|---|
| HAVE-ST-01 | Forecast soil T call | `agri-assessment-runner.js:155`; extraction `agri-assessment.js:187` | 0 cm only; used for one completeness boolean; not stored/emitted |
| HAVE-ST-02 | Air °C findings 71 | assessment findings `temp_outside` (57) / `temp_favorable` (14) | **Air** temperature; never soil labels |
| HAVE-ST-03 | SoilGrids statics | `soil-catalog.js`; `input_evidence.soilValues` | Static; texture/BD/SOC only |
| HAVE-ST-04 | NDVI 23 / WaPOR RSM 4 | agri index + wapor tables | Cover/moisture context; RSM unit caveat |
| HAVE-ST-05 | POWER met 262 | `external_readings` | 218/220 dated `-999` fills; clean/re-fetch |

### 8.2 External research acquisitions (non-Egypt)

| ID | What | Exact source / endpoint | Auth | Variables / scope | Acceptance check |
|---|---|---|---|---|---|
| **ACQ-ST-01** | **ISMN-T labels** | <https://ismn.earth/> networks <https://ismn.earth/en/networks/> (0 Egypt; verify per-network soil-T variable + depth metadata at download); sign-up via site `/accounts/signup` | Free account; terms vary | In-situ soil T by depth with QC; same analog networks as moisture (§8.4) | Frozen manifest/checksum; depth + QC on every row; LONO folds non-empty |
| **ACQ-ST-02** | Archive soil T + met (predictor & B1) | `https://archive-api.open-meteo.com/v1/archive?latitude={lat}&longitude={lon}&start_date={YYYY-MM-DD}&end_date={YYYY-MM-DD}&hourly=soil_temperature_0_to_7cm,soil_temperature_7_to_28cm,temperature_2m,precipitation&timezone=UTC` (W5-verified) | Keyless | Hourly °C layers + met | Units/coverage checked; deeper layer names verified before use |
| **ACQ-ST-03** | Forecast soil T layers (inference parity) | `https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&hourly=soil_temperature_0cm,soil_temperature_6cm,soil_temperature_18cm,soil_temperature_54cm&forecast_days={n}` (all W5-verified) | Keyless | 0/6/18/54 cm °C hourly | Live 200; units °C; snapshot persistence designed |
| **ACQ-ST-04** | Radiation / energy predictor | Archive `hourly=shortwave_radiation` (W/m², W5-verified with `temperature_2m`); verify `shortwave_radiation_sum`/ET0 names separately — do not mix unverified names into one request | Keyless | Hourly GHI | No null `hourly` block; units recorded |
| **ACQ-ST-05** | Clean air-T history (B0b regression) | POWER point API `…/temporal/daily/point?parameters=T2M,T2M_MAX,T2M_MIN,…&community=AG` (`power-source.js:11-13`) or Open-Meteo archive `temperature_2m` | Keyless | Daily/hourly air T | `-999` filtered; deduped |
| **ACQ-ST-06** | Soil statics | Existing `soil-catalog.js` / SoilGrids WCS + WebDAV | CC-BY 4.0 | Texture/BD/SOC/retention | Depth mapping retained |
| **ACQ-ST-07** | Cover / moisture context | Sentinel-2 NDVI plane; WaPOR RSM (unit verification first); archive θ layers | Existing / keyless | NDVI, RSM, θ | Same caveats as moisture track |

### 8.3 Egypt physical acquisition (only path to an Egypt claim) — BUILD

| ID | Item | Specification |
|---|---|---|
| **ACQ-ST-08** | **Multi-depth soil-T probes** | Same stations as the moisture campaign (ACQ-SM-09): temperature sensors at 10/30/60 cm (many capacitance probes include thermistors), ≤1 h logging, radiation-shielded logger where needed, install/depth/calibration metadata, GPS, field/farm id |
| **ACQ-ST-09** | **Independent temperature reference** | Calibrated reference thermometer for sensor checks; periodic manual depth-temperature readings during calibration rounds |
| **ACQ-ST-10** | **Energy/moisture context** | On-site or nearest-quality radiation/air-T source; irrigation event log (wetting changes soil T); residue/mulch notes |
| **ACQ-ST-11** | **Field metadata + geometry** | Real field boundaries/areas, distinct coordinates, `soil_type`, irrigation regime; correct test polygons |
| **ACQ-ST-12** | **Persistence** | Store probe soil-T series and fetched model soil-T history (today ephemeral). Migration/table work is orchestrator/W1-owned; W5 creates none |

### 8.4 ISMN analog networks (non-Egypt; re-verify soil-T reporting per network)

Same arid/irrigated analog set as the moisture track, from the W6 network-list
fetch (2026-12-30); station counts are W6-recorded and must be re-verified at
freeze, and **soil-T availability varies by network**:

| Network | Region | W6-listed stations | Regime |
|---|---|---:|---|
| SD_DEM | Sudan | 1 | Arid Nile-basin analog |
| KHOREZM | Uzbekistan | 7 | Irrigated oasis |
| WIT-Network | Pakistan | 13 | Indus irrigation |
| AMMA-CATCH | Sahel (BJ/NE/ML) | 7 | Arid–semi-arid |
| ROMPS | Central Asia | 9 | Dryland |
| TAHMO | Africa | 70 | Dense African network |
| SCAN / USCRN | USA | multiple (verify) | Reference-quality arid sites |
| OZNET / SASMAS / AACES | Australia | multiple (verify) | Semi-arid |
| REMEDHUS / IPE | Spain | multiple (verify) | Rainfed/irrigated Mediterranean |

**Egypt has 0 ISMN networks.** Foreign results are transferability evidence
only, never Egypt validation; the model card must state the exact networks,
depth support, and regimes covered.

---

## 9. Re-entry conditions and blockers

- **Egypt track:** ACQ-ST-08→12 plus the shared field/season/depth gate
  (§4.1); until then no Egypt number, no deployment, no registry row.
- **Research track:** frozen ISMN-T manifest (ACQ-ST-01) + depth-matched
  predictors (ACQ-ST-02→07) meeting §4.2; if soil-T coverage/depth metadata is
  insufficient, report **BLOCKED / DATA_INSUFFICIENT** with the exact failed
  step.
- The correct Stage 4 status is therefore **BLOCKED / DATA_INSUFFICIENT
  (Egypt) with a defined RESEARCH path** — not a wrapper that re-serves the
  model layer and calls it an ML sensor.

## 10. Evidence index

- Stage 3: [`MODEL_SPECIFICATION.md`](../../../model_portfolio/models/soil-temp/MODEL_SPECIFICATION.md),
  [`DATA_READINESS.md`](../../../model_portfolio/models/soil-temp/DATA_READINESS.md),
  [`ARENA_BRIEF.md`](../../../model_portfolio/models/soil-temp/ARENA_BRIEF.md),
  [`arena/prompts/SOIL_TEMP.md`](../../../arena/prompts/SOIL_TEMP.md).
- Stage 3 verdict: [`verification/MODEL_PORTFOLIO_VERIFICATION.md`](../../../verification/MODEL_PORTFOLIO_VERIFICATION.md)
  late-W6 evidence (zero soil keys; model products are predictors only; POWER
  fill trap).
- Track analysis: [`track-c-full.md`](../../../track-c-full.md) §3.2 soil
  temperature (duplication warning; R4 ERA5-Land, R6 ISMN).
- Code (W5-read): `agri-assessment-runner.js:152-155`,
  `agri-assessment.js:183-188,207,227-243`,
  `services/sources/power-source.js:11-43`,
  `services/estimate-result.js:22-32`, `services/soil-catalog.js:21-53`.
- Harness (W5-read): `pern-ai/app/virtual_sensors/{splits,baselines,metrics,leakage,uncertainty}.py`.
- W5 audit artifacts (Temp, outside repo): `w6-soil-rad-probe.js`,
  `w6-probe3.js`, `w6-probe4.js`, `w5-soil-extra*.js` and `w5-*.json`
  summaries; live Open-Meteo GETs 2026-12-30T22:30Z.
- Companion: [`soil-moisture.md`](./soil-moisture.md); EC/salinity is the
  separate **rejected** `soil-ec` track
  ([`soil-ec/MODEL_SPECIFICATION.md`](../../../model_portfolio/models/soil-ec/MODEL_SPECIFICATION.md)).
