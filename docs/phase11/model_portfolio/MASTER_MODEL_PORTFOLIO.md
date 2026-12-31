# MASTER MODEL PORTFOLIO — Phase 11 Stage 3, W1 (ML Model Portfolio Architect)

Date: 2026-12-30 · Owner: **W1 Portfolio** · Workspace: `D:\YASEZ_HOME\projects\PERN-Clean\` only
(original workspace read-only; **docs-only — no code, DB, commit, push, `.env`, or server action**).
Machine-readable companion: [`model_portfolio.json`](./model_portfolio.json) (same directory).

Baseline: PERN-Clean `main` @ `4757804`; Stage-2 final verification
(backend 1576/1576 · frontend 300/300 + tsc/build 0 · pern-ai 331 passed).
Evidence base: `VIRTUAL_SENSOR_INVENTORY.md` + `.json`,
`PHASE_11_STAGE_2_REPORT.md`, `track-a-implementation.md`, `track-c-full.md`,
`track-c-discovery.md`, `track-d-architecture.md`, Stage-2 v2 manifests/readiness
docs, and the Stage-3 ownership ledger (`PHASE_11_STAGE_3_EXECUTION.md`).

> **Honesty banner — read before any planning use.**
> PERN has **0 trained ML virtual sensors**, **0 `model_registry` rows**, and
> **0 eligible station-aligned training pairs** for every air target as of the
> Stage-2 v2 manifests (2026-12-30). The 717 genuine Class-A PM2.5 labels cover
> **one station, 2025-02-02 → 2025-03-04**, and cannot time-join the 2026 grid
> window. Every model in this portfolio therefore has
> `dataset_status = DATA_INSUFFICIENT`, `training_status = NOT_STARTED`,
> `deployment_status = NOT_STARTED`. A/B/C/D below is a **feasibility class**,
> **not** a readiness or permission to train. **No model may be trained,
> registered, or displayed as ML until its own gate passes on real pairs.**

---

## 0. How to read this portfolio

### 0.1 Five-way classification of the existing 31 ids

Each existing frontend sensor id is assigned exactly one primary class:

| Class | Meaning | ML today? |
|---|---|---|
| **formula** | Deterministic physics/empirical arithmetic; no fitted parameters, no artifact | No |
| **composite** | Project/EPA weighted score built from other readings; a formula, but a *score*, not a measured quantity | No |
| **proxy** | Correlation/rescaling proxy (MQ-135, lux) or a disabled proxy attempt; unvalidated | No |
| **external** | An external product relayed at a point (grid/model/satellite/static map); PERN adds no learned mapping | No |
| **ML** | A fitted model (artifact + dataset + validation) mapping predictors → reference truth | **None of the 31** |

The 11 DB `virtual_sensors` pins and the ingested source products are the
**external** plane (§2.2); they are instances/products, not members of the 31
frontend ids.

### 0.2 Feasibility classes for the screened ML targets

Gate definitions (carried from `track-c-full.md` §0, reconciled with Stage 2):

- **A — feasible-now.** Reference labels aligned/ingested **and** inference
  predictors present **and** the volume gate met. **Today: none.**
- **B — feasible-with-preparation.** No new hardware or research breakthrough;
  a known preparation (station alignment + historical predictor backfill,
  reference ingestion, unit/averaging harmonization, land-use covariates)
  unblocks it. **B does NOT mean current Egypt data suffices** — the shared
  20-station / 500-pair gate may additionally need a WAQI token or a documented
  multi-country scope expansion (Stage-2 report §10.1); that is an operator
  scope/credential decision, not a scientific unknown.
- **C — research / pilot.** Scientifically plausible, but a site-specific
  calibration, a new reference network/pipeline, or an open method question
  must be resolved first. Tracked as a portfolio option with explicit
  re-entry triggers; **no fake ML is built in the meantime**.
- **D — not recommended as ML.** Non-identifiable from available predictors,
  reference/predictor gate fails fundamentally, or the "model" would merely
  reformat/relabel an existing deterministic formula or external product.
  Kept as formula/external/disabled; **do not revive under an ML label**.

### 0.3 Score rubric (0–5; higher is better except burden)

Ten sub-scores are recorded per candidate (the task's nine dimensions split
spatial and temporal coverage for continuity with the inventory JSON):

| Key | Dimension | 0 | 5 |
|---|---|---|---|
| `scientific_defensibility` | Physical/statistical legitimacy of target + method | non-identifiable | mature, well-published |
| `user_value` | Decision value to PERN users (air/agri/water) | none | high-frequency decision support |
| `egypt_reference_availability` | Egypt-local reference labels/stations usable now or via documented no-hardware ingestion | none | dense official network + history |
| `predictor_availability` | Inference predictors present in PERN today | none | all required features live |
| `paired_potential` | Reachable aligned (predictor, reference) pairs after documented prep — **a potential score, NOT a pair count** | none conceivable | gate reachable from existing/archive data |
| `spatial_coverage` | Spatial extent/density for mapping and leave-location-out validation | single point | dense network + covariates |
| `temporal_coverage` | Time depth/seasons/diurnal coverage reachable | none | multi-year, all seasons |
| `inference_feasibility` | Features available at serving time without leakage/future data; latency/uptime | impossible | already fetched, robust |
| `validation_feasibility` | Reference holdouts, baselines, and harness feasibility | no truth source | natural station+time holdout, clear baselines |
| `complexity_burden` | **BURDEN, reversed polarity:** 0 = trivial, 5 = heaviest build/ops/data burden. **Never sum/average it with the goodness scores.** | trivial | new sensing + new raster pipeline + heavy ops |

Class is **gate-based, not score-sum-based**: a single failed identifiability or
duplication gate yields D regardless of total. Scores are decision support for
sequencing, not a promotion metric.

### 0.4 Hard data gate (unchanged from Stage 2)

For every supervised air-quality model: **≥ 500 eligible A/B aligned pairs
AND ≥ 20 distinct qualifying stations**, plus temporal + spatial holdout,
baseline-beating, leakage audit, and declared averaging/units. Below the gate
the model is not trained and the claim is not shrunk after the fact. Other
domains use target-appropriate analogues (independent reference holdout +
baseline superiority), never synthetic labels.

---

## 1. Executive summary

- **Existing estate:** 31 unique frontend sensor ids — **10 deterministic
  formulas + 9 composite scores + 11 proxy/disabled estimators + 1 weak formula
  (`bod`)** under the five-way view (§2 reconciles the inventory's official
  19-derived / 12-proxy counting). **0 are ML.** Backend has 5 formula twins;
  DB has 11 external-product pins; `model_registry` = 0 rows;
  `virtual_sensor_research` = 0 rows.
- **Screened universe:** the 19 Stage-3 candidate ids. **13 selected into the
  portfolio (4 B + 9 C), 6 rejected as D.** 13 ≤ 17 cap. The 13 span all five
  requested domains: **air 6, soil 2, agriculture 1, radiation 1, water 3**.
- **No A-class target exists today.** All 13 are
  `DATA_INSUFFICIENT / NOT_STARTED / NOT_STARTED`. B-class air tracks are
  pipeline-ready *designs* blocked by the shared station-alignment data gate;
  C-class tracks additionally need reference acquisition or new predictor
  pipelines.
- **Rejected (D):** `ph` (non-identifiable from DO/wT/TDS — keep `vph`
  disabled), `ec-water` (no lithology/flow/effluent predictors or labels),
  `nitrate` (no catchment predictors/labels; monthly references cannot pair),
  `soil-ec` (SoilGrids has no EC and a global product already exists —
  reformatting static maps is not ML), `uv` and `ppfd` as **independent** ML
  targets (deterministic spectral derivatives of irradiance + zenith/ozone;
  use external UV product / conversion formulas).
- **Cross-cutting rejections (not in the 19 but explicitly required):**
  composite-score ML (the 9 indices are weights, not learnable physical
  targets), MQ-135 proxy ML without co-located labels (`vno2/vco2/vpm25/vaqi`),
  grid-relay/reformatting as ML, and model→model distillation (training on
  CAMS/WaPOR/ERA5/SoilGrids output and calling the grid product "truth").
- **Top priorities:** (1) `pm25-spatial`; (2) `no2-biascorr`; (3)
  `o3-biascorr`; (4) `pm10-spatial` — all four ride one shared
  station-alignment + historical-predictor pipeline and must beat raw CAMS on
  held-out stations. Land/radiation quick wins are **formula/external
  ingestion first** (FAO-56 ET from POWER met; radiation/UV product ingest),
  with the ML tracks kept as conditional C options. Water ML starts only after
  a named water-body pilot supplies co-located sonde/lab series and water
  reflectance/mask processing.
- **First deployable ML remains PM2.5 spatial/corrected — only after the
  Stage-2 §12 re-entry conditions.** The interim deliverables are formulas,
  parity, data plumbing, and external products — not ML.

### 1.1 Portfolio counts at a glance

| Feasibility class | Selected | Rejected | Total screened |
|---|---:|---:|---:|
| A feasible-now | 0 | — | 0 |
| B preparation | 4 | — | 4 |
| C research/pilot | 9 | — | 9 |
| D not recommended | — | 6 | 6 |
| **Total** | **13** | **6** | **19** |

| Domain | Selected ids | Count |
|---|---|---:|
| air | `pm25-spatial`, `no2-biascorr`, `o3-biascorr`, `pm10-spatial`, `co-est`, `so2-est` | 6 |
| soil | `soil-moisture`, `soil-temp` | 2 |
| agriculture | `et-ml` | 1 |
| radiation | `solar-irradiance` | 1 |
| water | `water-temp`, `do`, `turbidity` | 3 |

---

## 2. Review of all 31 existing sensor ids

### 2.1 Row-level classification (the required "review all 31")

"BE twin" means the same id is also implemented in
`pern-backend/services/derived-virtual-forecast.js` (5 ids). No id below is an
ML model; the last column gives the portfolio relationship.

| # | id | Display name | Plane(s) | Five-way class | Status today | ML disposition / linked portfolio target |
|---:|---|---|---|---|---|---|
| 1 | `vhi` | Heat Index | FE T1 + BE twin | formula | implemented_constrained; 13 stale pairs | Keep formula; reconcile FE °F gate vs BE (Stage-1 parity done). No ML. |
| 2 | `vat` | Apparent Temperature | FE T1 + BE twin | formula | implemented_constrained | Keep formula; optional wind default documented. No ML. |
| 3 | `vwbgt` | WBGT | FE T1 + BE twin | formula | **divergent formulas** (FE BOM shade sWBGT vs BE Stull+globe) | Keep as **two explicitly named quantities/ids**; parity reconciliation, not ML. |
| 4 | `vvpd` | Vapor Pressure Deficit | FE T1 + BE twin | formula | implemented_constrained | Keep FAO-56 formula. No ML. |
| 5 | `vah` | Absolute Humidity | FE T1 + BE twin | formula | implemented_constrained (100× bug fixed) | Keep formula. No ML. |
| 6 | `vdp` | Dew Point | FE T1 only | formula | implemented_constrained | Keep Magnus formula; backend promotion is parity work. |
| 7 | `vfp` | Frost Point | FE T1 only | formula | implemented_constrained | Keep ice-Magnus formula. No ML. |
| 8 | `vcb` | Cloud Base | FE T1 only | formula | implemented_constrained | Keep lapse-rate estimate; label as estimate. No ML. |
| 9 | `vdo` | DO saturation | FE T4 | formula | experimental; 0 pairs | Keep **saturation polynomial** as formula; **not** actual DO. Actual-DO ML = `do` (C), a different target. |
| 10 | `vnh3` | NH₃ fraction of TAN | FE T4 | formula | experimental; 0 pairs | Keep Emerson equilibrium **fraction** formula; absolute NH₃ needs measured TAN — no ML target now. |
| 11 | `vno2` | NO₂ (MQ-135 proxy) | FE T2 | proxy | experimental; canonical `mq` = 0 rows | **Reject MQ-proxy ML without co-location labels.** Grid path = `no2-biascorr` (B), unrelated to this resistance proxy. |
| 12 | `vepd` | Pollution Density proxy | FE T2 | proxy | experimental; no unit/reference | Keep labelled project proxy; **never** turn a project score into an "ML score". |
| 13 | `vco2` | CO₂ (MQ-135 proxy) | FE T2 | proxy | experimental; 0 pairs | Reject MQ-proxy ML now; CO₂ ≠ CO. `co-est` is the CAMS-CO grid track, not this id. |
| 14 | `vaqi` | AQI (MQ estimate) | FE T2 | proxy | experimental | Keep distinct from EPA composite `aqi`; no ML on MQ without calibration labels. |
| 15 | `vpm25` | PM2.5 (MQ proxy) | FE T2 | proxy | experimental; gas sensor cannot identify particulate mass | Reject MQ→PM ML; the defensible PM2.5 ML is `pm25-spatial` (station/grid), a different product. |
| 16 | `vuv` | UV Index (lux proxy) | FE T3 | proxy | experimental; `light` = 0 rows | **Reject independent UV ML**; use external UV product / irradiance+zenith formula. |
| 17 | `vsolar` | Solar Radiation (lux efficacy proxy) | FE T3 | proxy | experimental; 0 light rows | Replace path with external radiation ingest + clear-sky formula; conditional `solar-irradiance` bias-correction ML only after pyranometer labels. |
| 18 | `vet` | ET (Hargreaves + lux-Ra proxy) | FE T3 | proxy | experimental; 0 light rows | **Formula-first:** FAO-56 PM/Hargreaves from POWER/Open-Meteo met; `et-ml` is C and deferred until flux/lysimeter truth. |
| 19 | `vppfd` | PPFD (lux conversion) | FE T3 | proxy | experimental; spectrum-dependent | **Reject independent PPFD ML**; deterministic conversion from irradiance/PAR; keep formula with spectrum caveat. |
| 20 | `vph` | pH | FE T4 | proxy (disabled) | **disabled — returns null** | **D: do not revive** (pH not identifiable from DO/wT/TDS). No ML can fix missing predictors. |
| 21 | `vtb` | Turbidity (TDS proxy) | FE T4 | proxy (disabled) | **disabled — returns null** | TDS ≠ optical scattering. The defensible ML route is `turbidity` (Sentinel-2 water reflectance + samples), not this proxy. |
| 22 | `bod` | BOD (DO-deficit proxy) | FE composite file | formula (weak empirical) | experimental; 0 pairs | Keep experimental formula; BOD₅ needs 5-day incubation. No ML without BOD lab labels + drivers. |
| 23 | `aqi` | EPA AQI composite | FE computed | composite | implemented_constrained | Keep deterministic EPA formula; **no composite-score ML**. Consumes pm25/pm10/no2/o3/so2/co. |
| 24 | `wqi` | Water Quality Index | FE computed | composite | implemented_constrained; not NSF-WQI | Keep project weighting, labelled; no ML on the score itself. |
| 25 | `risk` | Environmental Risk Score | FE computed | composite | implemented_constrained; project weights | Keep as transparent weighted score; do not "learn" the score from itself. |
| 26 | `thermal` | Thermal Comfort Index (°F family) | FE computed | composite | implemented_constrained; unit divergence vs `vhi` | Reconcile units/labelling; formula, not ML. |
| 27 | `indoor` | Indoor Air Score | FE computed | composite | implemented_constrained | Keep rule-based score; ML only if indoor reference outcomes are collected. |
| 28 | `corrosion` | Corrosion Index | FE computed | composite | implemented_constrained; not LSI/CCPP | Label project-defined; a real corrosion model needs LSI/CCPP chemistry inputs. |
| 29 | `agri` | Agricultural Suitability | FE computed | composite | implemented_constrained; crop-agnostic | Keep score; do not ML-fit a project weighting. |
| 30 | `eutro` | Eutrophication Risk | FE computed | composite | implemented_constrained; TDS-proxies N/P | Keep labelled risk score; real eutrophication ML needs N/P/chl-a labels (see `nitrate` rejection). |
| 31 | `exposure` | Human Exposure Index | FE computed | composite | implemented_constrained; no time-activity model | Keep score; exposure ML would need time-activity + concentration fields, not score fitting. |

**Count reconciliation.** Five-way view: **formula 11** (10 Tier-1/Tier-4
deterministic ids + `bod` as a weak empirical formula), **composite 9**,
**proxy 11** (9 active correlation proxies + `vph`/`vtb` disabled) = 31.
The inventory's official plane-A/B/C counting is **19 derived indicators**
(8 Tier-1 + `vdo`/`vnh3` + 9 composites) and **12 experimental proxies**
(5 MQ + 4 light + `bod` + 2 disabled). Both are correct; the difference is
whether `bod` is counted as a weak formula or an experimental proxy. The
architectural conclusion is identical: **every one of the 31 is hand-written
arithmetic; 0 are learned; 2 are correctly disabled.**

### 2.2 The external plane is not part of the 31 and is not ML

| External product | PERN state (Stage 2) | Correct classification |
|---|---|---|
| CAMS via Open-Meteo AQ (`sentinel_5p` misnomer) | 228 rows (220 timed); pm25/pm10/no2/o3/so2/co | external grid model — **predictor + baseline**, never truth |
| CAMS ADS (`cams`) | 96 rows, 0 timed in window | external grid model |
| OpenAQ stations | 823 rows; **717 Class-A PM2.5 labels, 1 station, 2025-02→03**; 106 legacy undated | external in-situ reference (labels) |
| Sensor.Community | 296 rows; 1 station id `92531`; Class C | external low-cost in-situ (raw-only, gate-excluded) |
| WAQI | 114 rows, 0 timed; IAQI index units; key absent | external index feed — not concentration labels |
| NASA POWER | 258 rows (220 timed); **T2M/Tmax/Tmin/PRECTOT/RH2M/WS2M only — no solar parameter requested** | external gridded meteorology |
| Open-Meteo daily | 2 rows; temp/precip only in adapter | external NWP/archive |
| SoilGrids 2.0 | static 250 m properties (no EC/salinity) | external static product |
| WaPOR v3 | 12 field observations (AETI/RSM/NPP dekadal) | external satellite/model product |
| Sentinel-2 NDVI | 23 field observations / 2 fields; 102 acquisitions | external derived index product |
| DB `virtual_sensors` pins | 11 rows / 8 source types; 0 linked external rows | external-source registry instances |

Relaying any of these unchanged is **external**, not a virtual sensor
(Track C §0). Learning a calibration/downscaling/fusion from predictors to
**independent reference truth** is the ML boundary this portfolio manages.

---

## 3. Data reality snapshot (the only numbers the scores use)

Source: Stage-2 report §3–6 + v2 manifests (generated 2026-12-30T18:03Z) +
Inventory §4–5. SELECT-only evidence; no new probes were run by W1.

**`external_readings` = 1,917 rows**

| Source | Rows | Timed / station | Window / content |
|---|---:|---|---|
| `openaq` | 823 | 717 with station_id+observed_at | **717 Class-A PM2.5, station Cairo #1621200 (30.04147,31.23289), 2025-02-02→03-04**; 106 legacy undated |
| `sensor_community` | 296 | 56 station / 26 timed | station `92531` (30.008,31.424), 2026-12; Class C |
| `power` | 258 | 220 timed | 2026-11-13→12-19; met only (no irradiance variable) |
| `sentinel_5p` (CAMS/OM) | 228 | 220 timed | 2026-11-13→12-29; grid AQ |
| `waqi` | 114 | 0 timed | index units; credential-blocked |
| `nasa_firms` | 100 | — | quarantined fire events |
| `cams` | 96 | 0 timed | grid AQ |
| `open_meteo` | 2 | 2 | daily temp/precip |

Other planes: `sensor_readings` 17 (13 tmp+hum same-record);
`device_readings` 1,799 (1,782 copilot-seeded unknown-provenance — excluded
from truth); canonical `mq`/`light`/`wT`/`dO` = **0 rows**; canonical
`ph`/`tds` = 2 rows total, never co-occurring; `agri_field_index_observations`
23 NDVI / 2 fields; `agri_wapor_observations` 12;
`agri_satellite_acquisitions` 102; `demo_readings` 40 simulated (excluded).

**Alignment gate results (v2 manifests, 25 km / ±60 min, A/B labels only):**

| Target | Raw pairs | Eligible pairs | Eligible stations | Verdict |
|---|---:|---:|---:|---|
| PM2.5 | 2 (Class-C SC station, excluded) | **0** | **0** | DATA_INSUFFICIENT |
| NO2 | 0 | **0** | **0** | DATA_INSUFFICIENT |
| O3 | 0 | **0** | **0** | DATA_INSUFFICIENT |

The 717 PM2.5 labels cannot join the 2026 grid window (2025 vs 2026);
historical CAMS/ERA5 predictor backfill is the documented fix (Stage-2 §10.2).
Egypt OpenAQ inventory = **4 PM2.5 stations total** (2 AirNow A, 2 AirGradient
C). `environmental_stations` = 0 rows (registry table exists, no writer yet).

**Consequence for scoring:** `paired_potential` scores the *reachable*
situation after named preparation; the machine field
`data_evidence.current_eligible_pairs` is **0 for every model**, and no score
is a hidden pair estimate.

---

## 4. Screening matrix — all 19 candidates scored

Scores 0–5 per §0.3. `burden` is reversed (5 = heaviest) and is **not** summed.
Class is gate-based. "Folder" is the Stage-3 W5/W6/W7 ownership directory
(`PHASE_11_STAGE_3_EXECUTION.md`); W1 owns only this file + JSON.

| model_id (folder) | Domain / type | sci | user | egypt | pred | pair-pot | spatial | temporal | infer | valid | burden | Class | Pri |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|
| `pm25-spatial` (pm25-spatial) | air / spatial_estimation | 4 | 5 | 3 | 3 | 2 | 2 | 2 | 4 | 3 | 3 | **B** | 1 |
| `no2-biascorr` (no2-biascorr) | air / grid_bias_correction | 4 | 4 | 1 | 4 | 1 | 2 | 2 | 4 | 3 | 3 | **B** | 2 |
| `o3-biascorr` (o3-biascorr) | air / grid_bias_correction | 4 | 3 | 1 | 4 | 1 | 2 | 2 | 4 | 3 | 3 | **B** | 3 |
| `pm10-spatial` (pm10-spatial) | air / spatial_estimation | 4 | 4 | 1 | 3 | 1 | 2 | 2 | 4 | 3 | 3 | **B** † | 4 |
| `soil-moisture` (soil-moisture) | soil / environmental_regression | 4 | 4 | 2 | 3 | 1 | 2 | 2 | 3 | 2 | 3 | **C** | 5 |
| `soil-temp` (soil-temp) | soil / grid_bias_correction | 4 | 3 | 1 | 4 | 1 | 2 | 2 | 4 | 2 | 2 | **C** | 6 |
| `solar-irradiance` (irradiance) | radiation / grid_bias_correction | 3 | 4 | 2 | 2 | 0 | 2 | 2 | 3 | 2 | 3 | **C** ‡ | 7 |
| `et-ml` (et) | agriculture / environmental_regression | 3 | 4 | 2 | 3 | 0 | 1 | 2 | 3 | 1 | 3 | **C** § | 8 |
| `water-temp` (water-temp) | water / environmental_regression | 3 | 3 | 1 | 1 | 0 | 1 | 1 | 2 | 2 | 4 | **C** | 9 |
| `do` (do) | water / environmental_regression | 2 | 5 | 0 | 1 | 0 | 1 | 1 | 1 | 1 | 4 | **C** | 10 |
| `turbidity` (turbidity) | water / environmental_regression | 3 | 4 | 0 | 1 | 0 | 1 | 1 | 1 | 2 | 5 | **C** | 11 |
| `co-est` (co-est) | air / grid_bias_correction | 3 | 2 | 1 | 3 | 1 | 2 | 2 | 3 | 2 | 3 | **C** | 12 |
| `so2-est` (so2-est) | air / grid_bias_correction | 3 | 2 | 1 | 3 | 1 | 2 | 2 | 3 | 2 | 4 | **C** | 13 |
| `soil-ec` (soil-ec — no W6 folder) | soil / environmental_regression | 3 | 3 | 1 | 2 | 0 | 2 | 1 | 2 | 1 | 4 | **D** | — |
| `uv` (uv) | radiation / nowcast_estimation | 2 | 2 | 1 | 1 | 0 | 2 | 2 | 2 | 1 | 3 | **D** | — |
| `ppfd` (ppfd) | radiation / nowcast_estimation | 2 | 3 | 1 | 1 | 0 | 1 | 2 | 2 | 1 | 2 | **D** | — |
| `ph` (ph) | water / nowcast_estimation | 1 | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 2 | **D** | — |
| `ec-water` (ec) | water / environmental_regression | 2 | 3 | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 3 | **D** | — |
| `nitrate` (nitrate) | water / environmental_regression | 2 | 3 | 0 | 0 | 0 | 1 | 0 | 1 | 1 | 4 | **D** | — |

† `pm10-spatial` is **B conditional**: Track C rated PM10 A\* alongside PM2.5
on shared CAMS+SC evidence; post-Stage-2 it is demoted for the same alignment
failure, and it additionally lacks any ingested Class-A PM10 label. It stays B
because the fix is the same parameterized OpenAQ/alignment preparation; it
**downgrades to C** if the PM10 location/parameter audit finds no A/B PM10
reference stations in scope. The 26 observed SC station rows do carry pm10
(Class C, gate-excluded).

‡ `solar-irradiance` is **C conditional**: a legitimate grid→point
bias-correction target *only after* a radiation grid product is ingested and
ground pyranometer/atlas labels exist. Today PERN ingests **no radiation
variable at all** (POWER adapter requests T2M/Tmax/Tmin/PRECTOT/RH2M/WS2M
only; Open-Meteo daily requests temp/precip). A model trained on a radiation
grid product alone is rejected as reformatting.

§ `et-ml` is **C with formula-first directive**: the immediate deliverable is
FAO-56 Penman–Monteith/Hargreaves from POWER/Open-Meteo meteorology (a formula
upgrade of `vet`); ML ET requires flux/lysimeter truth (WaPOR AETI is a
product baseline, not labels).

**Why no A:** the A gate requires aligned labels + live predictors + volume;
every target fails the pair/station gate (air) or has no reference rows at all
(soil/water/radiation). **Why B ≠ trainable now:** B describes the preparation
path; the Stage-2 §12 Arena NO-GO and the 500/20 gate remain in force.

---

## 5. Selected model cards (13)

Each card mirrors one `portfolio[]` object in `model_portfolio.json`. Input
availability is stated for PERN **today**; "to add" means preparation work,
not an existing feature. Baseline ids match
`pern-ai/app/virtual_sensors/baselines.py` where applicable.

### 5.1 `pm25-spatial` — PM2.5 Spatial Estimation at Unmonitored Points · B · P1

- **Target:** background/area PM2.5 mass concentration, **µg/m³**, at a point
  with no PM2.5 sensor; averaging period **undeclared** (manifest config 1h,
  non-strict — must be fixed before training). **Domain:** air.
  **Type:** `spatial_estimation`. **Related ids:** incumbent proxy `vpm25`
  (MQ-135, different product — gas resistance cannot identify particulate
  mass); consumer composite `aqi`; grid source `sentinel_5p`/CAMS.
  Inventory id: `vs-pm25-spatial`. Stage-3 folder: `pm25-spatial`.
- **Proposed inputs:** CAMS/OM `pm25` at point (ingested, exclude simulated
  fallback); neighbor-station PM2.5 aggregates — nearest, IDW mean, distance
  to nearest reporter, count in radius (**pipeline to build; target station
  excluded from its own neighbors**); temperature/RH/wind/precip/pressure
  (POWER/Open-Meteo; `wind_direction` has 0 rows — source or drop, never
  fabricate); hour/day-of-year; land-use/road/urban covariates (**to add**).
  Banned: target station id, raw coordinates as memorization keys without
  spatial-block validation, concurrent target, future CAMS slots, seeded/
  simulated rows.
- **Reference requirements:** OpenAQ/WAQI/Sensor.Community A/B station series
  with stable `station_id`, coords, units, observed_at, averaging period.
  Current: **717 Class-A labels / 1 station / 2025 window; 0 eligible aligned
  pairs**; Egypt ceiling 4 PM2.5 stations. Historical CAMS/ERA5 predictor
  backfill for 2025 (W3 probe) and/or WAQI token / regional scope expansion
  needed for the 500-pair/20-station gate.
- **Baselines (identical splits):** `direct_grid` (raw CAMS),
  `nearest_station`, `idw`; then per-station/regional linear or quantile
  calibration; `pm10_ratio_climatology` only where PM10 exists. Must beat raw
  CAMS on held-out stations or do not ship.
- **Validation:** combined leave-station-out/spatial-block **and** temporal
  holdout (no random splits); MAE/RMSE/bias primary, bias by concentration
  bin/site class/season; per-station residuals; leakage audit; conformal
  intervals only with holdout coverage reported separately; masking tests for
  missing neighbors/CAMS.
- **Scores:** sci4 user5 egypt3 pred3 pair-pot2 spatial2 temporal2 infer4
  validation3 burden3.
- **Statuses:** arena brief **BRIEF_AND_PROMPT_EXIST_BLOCKED**
  (`arena/PM25_SPATIAL_MODEL_BRIEF.md`, `PM25_ARENA_PROMPT.md`); dataset
  **DATA_INSUFFICIENT** (0 eligible pairs); training **NOT_STARTED**;
  deployment **NOT_STARTED** (no serving route; `model_registry` 0 rows).
- **Re-entry:** Stage-2 §12 four conditions — WAQI token or ≥20-station
  region; station registry wired to ingestion; historical predictors aligned
  to label window; v3 manifest ≥500 A/B pairs across ≥20 stations with
  station-held-out feasibility.

### 5.2 `no2-biascorr` — CAMS NO₂ Grid Bias Correction · B · P2

- **Target:** NO₂ concentration at an unmonitored point (canonical unit
  **ppb** per station dictionary; µg/m³ conversion needs T/P), averaging
  period undeclared. **Domain:** air. **Type:** `grid_bias_correction`.
  **Related ids:** proxy `vno2` (MQ-135 — not the same product); consumer
  `aqi`. Inventory id `vs-no2-o3-biascorr` split per
  `models/NO2_O3_DEVELOPMENT_PLAN.md` (pooling pollutants prohibited).
  Folder: `no2-biascorr`.
- **Proposed inputs:** CAMS `no2` at point (94 eligible grid predictors in
  v2); temperature/RH/wind; hour/season; land-use/road-density/urban-fraction
  (**to add — scientifically important for the traffic gradient**; without it
  the model learns mostly urban/rural bias and must say so). Bans as §5.1.
- **Reference requirements:** OpenAQ NO₂ stations (external network exists);
  **0 NO₂ station rows in PERN today** (the 26 observed SC rows carry PM
  only); unit harmonization ppb↔µg/m³; same alignment pipeline as PM2.5.
  Egypt NO₂ station availability under current key is unverified and likely
  sparse → scope/credential decision may be required.
- **Baselines:** raw CAMS NO₂ (`direct_grid`), persistence, per-site linear
  calibration. Candidate order: linear/quantile → GBM/RF only under
  spatial-block validation.
- **Validation:** station + temporal holdout; per-site-class residuals
  (traffic/urban-background/rural); unit-conversion audit; independent gate
  from O3/PM.
- **Scores:** sci4 user4 egypt1 pred4 pair-pot1 spatial2 temporal2 infer4
  validation3 burden3.
- **Statuses:** arena **PLAN_EXISTS_BLOCKED** (NO2/O3 plan §4); dataset
  **DATA_INSUFFICIENT** (0 pairs, 0 stations); training/deployment
  **NOT_STARTED**.
- **Re-entry:** NO2 v3 manifest meeting 500/20 (or documented regional scope),
  land-use covariates or explicit urban/rural-bias limitation, beat raw CAMS
  NO₂ on held-out stations.

### 5.3 `o3-biascorr` — CAMS O₃ Grid Bias Correction · B · P3

- **Target:** O₃ concentration at point (canonical **ppb**), with mandatory
  **hourly alignment and daytime-only evaluation** (photochemical/diurnal).
  **Domain:** air. **Type:** `grid_bias_correction`. **Related ids:** no
  existing O₃ estimator; consumer `aqi`. Folder `o3-biascorr`.
- **Proposed inputs:** CAMS `o3`; temperature (photochemistry driver), RH,
  wind; hour/season; **radiation is a real driver but PERN stores no radiation
  key** — source an explicit radiation product or omit and declare; never
  proxy radiation silently from temperature.
- **Reference requirements:** OpenAQ O₃ stations (sparser than PM/NO₂,
  especially outside Europe); **0 O₃ station rows**; volume audit required
  before scoping. CAMS O₃ is comparatively skilful, so beating it is a
  genuinely high bar.
- **Baselines:** raw CAMS O₃, persistence, per-site linear/quantile
  calibration.
- **Validation:** station + temporal holdout; **day/night and seasonal
  residual splits**; daytime primary metric; leakage audit.
- **Scores:** sci4 user3 egypt1 pred4 pair-pot1 spatial2 temporal2 infer4
  validation3 burden3.
- **Statuses:** arena **PLAN_EXISTS_BLOCKED** (plan §5); dataset
  **DATA_INSUFFICIENT**; training/deployment **NOT_STARTED**.
- **Re-entry:** O3 v3 manifest with sufficient hourly pairs/stations across
  seasons; explicit radiation decision; beats raw CAMS O₃ on daytime
  station-held-out evaluation. NO2's result has no bearing on this gate.

### 5.4 `pm10-spatial` — PM10 Spatial Estimation · B (conditional) · P4

- **Target:** PM10 mass concentration, **µg/m³**, at unmonitored points;
  dust-relevant for the Egypt footprint. **Domain:** air.
  **Type:** `spatial_estimation`. **Related ids:** no `vpm10` estimator exists
  (the FE fallback icon is dead metadata, Track A §6.7); consumer `aqi`;
  grid CAMS `pm10`; SC P1 PM10. Folder `pm10-spatial`.
- **Proposed inputs:** CAMS `pm10`; neighbor PM10 station aggregates;
  PM2.5/PM10 co-pollutant features only where independently available (never
  use target-derived values); met; dust/season terms; land-use.
- **Reference requirements:** OpenAQ PM10 parameter/location audit (the 717
  backfill was PM2.5-only; the same AirNow location may report PM10 — verify,
  do not assume); the 26 observed SC rows carry pm10 but are Class C
  (raw-only). Same 500/20 gate and alignment pipeline.
- **Baselines:** raw CAMS PM10, nearest station, IDW, PM2.5-ratio
  climatology (train-only ratio fit), per-site calibration.
- **Validation:** same combined spatial+temporal holdout; dust-season residual
  report; site-class breakdown.
- **Scores:** sci4 user4 egypt1 pred3 pair-pot1 spatial2 temporal2 infer4
  validation3 burden3.
- **Statuses:** arena **NOT_STARTED** (no PM10 brief yet; W5 owns); dataset
  **DATA_INSUFFICIENT** (no PM10 manifest; 0 eligible pairs); training/
  deployment **NOT_STARTED**.
- **Conditional:** downgrade B→C if the PM10 reference audit finds no A/B
  PM10 stations in scope. Do not train on the 828 same-record pm25+pm10 grid
  rows — grid-to-grid fitting is circular.

### 5.5 `co-est` — Carbon Monoxide Grid Estimation · C · P12

- **Target:** CO concentration at point (canonical **ppb**; adapter also
  carries µg/m³), near-source/background screening. **Domain:** air.
  **Type:** `grid_bias_correction` (secondary `environmental_regression`).
  **Related ids:** none for CO — `vco2` is **CO₂** from MQ-135 and must not be
  relabelled; consumer `aqi`. Folder `co-est`.
- **Proposed inputs:** CAMS/OM `carbon_monoxide`; met (wind, boundary-layer
  proxies if available); hour/season; combustion/land-use covariates (to add).
- **Reference requirements:** OpenAQ CO stations (sparse; source-dominated
  pollutant); 0 CO station rows in PERN; unit handling ppb/ppm/µg.
- **Baselines:** raw CAMS CO; persistence; per-site linear calibration.
- **Validation:** station+temporal holdout; near-source vs background
  stratification; expect low spatial skill away from sources — a smooth field
  must not fabricate precision.
- **Scores:** sci3 user2 egypt1 pred3 pair-pot1 spatial2 temporal2 infer3
  validation2 burden3.
- **Statuses:** arena **NOT_STARTED**; dataset **DATA_INSUFFICIENT**;
  training/deployment **NOT_STARTED**.
- **Note:** the MQ-135 CO path is scientifically invalid (MQ-135 is a broad
  air-quality sensor, not a CO sensor; the dedicated part is MQ-7) and has 0
  canonical `mq` rows — it is rejected separately (§6.2), not folded into
  this grid track.

### 5.6 `so2-est` — Sulphur Dioxide Grid Estimation · C · P13

- **Target:** SO₂ concentration at point (canonical **ppb**), defensible only
  as a source-region/industrial-port pilot. **Domain:** air.
  **Type:** `grid_bias_correction`. **Related ids:** none; consumer `aqi`.
  Folder `so2-est`.
- **Proposed inputs:** CAMS `so2`; wind/direction (direction currently 0
  rows — source first); industrial/port source proximity (to add);
  atmospheric stability/met.
- **Reference requirements:** OpenAQ SO₂ stations cluster near industry/
  ports; 0 SO₂ station rows; true Sentinel-5P/TROPOMI column retrievals are
  **not** ingested (`sentinel_5p` is CAMS) and would be a new predictor.
- **Baselines:** raw CAMS SO₂; persistence; source-proximity climatology.
- **Validation:** source-region holdout; plume-event vs background split;
  report false-precision risk; no smooth regional claims without dense
  source-area labels.
- **Scores:** sci3 user2 egypt1 pred3 pair-pot1 spatial2 temporal2 infer3
  validation2 burden4.
- **Statuses:** arena **NOT_STARTED**; dataset **DATA_INSUFFICIENT**;
  training/deployment **NOT_STARTED**.
- **Re-entry:** named industrial/port region with reference stations + wind
  direction; optionally true TROPOMI columns; otherwise keep CAMS relay as
  external product.

### 5.7 `soil-moisture` — Field Soil Moisture Fusion/Downscaling · C · P5

- **Target:** volumetric soil moisture (m³/m³ or %; declare layer, e.g.
  0–10 cm) at a PERN field point. **Domain:** soil.
  **Type:** `environmental_regression` (secondary `grid_bias_correction` /
  downscaling). **Related ids:** none (`agri` composite consumes an `sm` key
  that has no estimator); adjacent products WaPOR RSM, Open-Meteo
  `soil_moisture_0_to_1cm`. Folder `soil-moisture`. Inventory id
  `vs-soil-moisture-field`.
- **Proposed inputs:** Open-Meteo top-layer soil moisture (already fetched by
  the agri assessment runner); antecedent precipitation indices;
  temp/RH/wind; SoilGrids texture/retention/CEC statics; Sentinel-2 NDVI;
  WaPOR RSM (dekadal, product feature only); field/irrigation metadata if
  available.
- **Reference requirements:** **ISMN in-situ networks are the defensible
  truth** (Egypt/Nile-Delta coverage must be audited — likely sparse);
  SMAP 9 km and ERA5-Land are **baselines, not labels** (training on them
  teaches model→model agreement). Current PERN rows: **0 probe/reference
  rows**; only 12 WaPOR product observations + 23 NDVI / 2 fields. Depth
  mismatch (probe 5 cm vs layer mean) must be declared.
- **Baselines:** raw Open-Meteo/ERA5-Land soil moisture at point; WaPOR RSM;
  climatology; texture-only pedotransfer.
- **Validation:** leave-field-out + temporal holdout; per-depth and
  wet/dry-season residuals; must beat the gridded product to justify value-add;
  masking tests when external soil API unavailable.
- **Scores:** sci4 user4 egypt2 pred3 pair-pot1 spatial2 temporal2 infer3
  validation2 burden3.
- **Statuses:** arena **NOT_STARTED**; dataset **DATA_INSUFFICIENT** (no
  in-situ labels; 12 product rows are not truth); training/deployment
  **NOT_STARTED**.
- **Re-entry:** ISMN Egypt-overlap audit + ingestion (or a deployed probe
  season), depth harmonization, paired raster extraction; then a fusion model
  may be scoped. Do not fit WaPOR RSM and call it soil-moisture validation.

### 5.8 `soil-temp` — Bias-Corrected Depth-Specified Soil Temperature · C · P6

- **Target:** soil temperature (°C) at a declared depth (surface/0 cm first;
  deeper layers only with matching references). **Domain:** soil.
  **Type:** `grid_bias_correction` (secondary `environmental_regression`).
  **Related ids:** none (air `tmp` is not soil temperature). Folder
  `soil-temp`.
- **Proposed inputs:** Open-Meteo `soil_temperature_0cm` (already fetched);
  ERA5-Land soil temperature (archive); air temp, radiation (when ingested),
  snow/cover flags, SoilGrids texture, NDVI.
- **Reference requirements:** ISMN soil-temperature stations (many networks
  report it; Egypt overlap unverified) or deployed probes; **0 local
  reference rows**. The raw grid value is a predictor/baseline, not truth.
- **Baselines:** direct Open-Meteo/ERA5-Land soil temperature; air-temperature
  regression; climatology.
- **Validation:** station/probe holdout + temporal; depth-stratified MAE/bias;
  freeze/thaw and irrigation-event residual checks.
- **Scores:** sci4 user3 egypt1 pred4 pair-pot1 spatial2 temporal2 infer4
  validation2 burden2.
- **Statuses:** arena **NOT_STARTED**; dataset **DATA_INSUFFICIENT**;
  training/deployment **NOT_STARTED**.
- **Duplication guard:** simply re-serving the Open-Meteo value is an external
  relay (zero value-add). The ML product exists only if a bias-corrected,
  depth-specified estimate beats the raw grid field on held-out probes.

### 5.9 `solar-irradiance` — Point Irradiance Bias Correction/Downscaling · C · P7

- **Target:** global horizontal irradiance (W/m²; optionally DNI) at a point,
  hourly/daily. **Domain:** radiation. **Type:** `grid_bias_correction`.
  **Related ids:** incumbent lux proxy `vsolar` (0 `light` rows). Folder
  `irradiance`.
- **Proposed inputs (target state):** gridded radiation product — Open-Meteo
  `shortwave_radiation`/DNI, CAMS radiation, or POWER
  `ALLSKY_SFC_SW_DWN` (**parameter not currently requested** — adapter change
  is preparation, not ML); cloud cover; air temp/RH; solar zenith/time;
  clear-sky irradiance; elevation. **None of the radiation variables is
  ingested today.**
- **Reference requirements:** ground pyranometer/BSRN-class stations or
  Egypt solar-atlas quality-controlled series; **0 radiation labels in PERN**
  (no `light` key, no pyranometer). Gridded radiation is predictor/baseline.
- **Baselines:** direct grid radiation; clear-sky model; Ångström/Hargreaves
  from sunshine/temp; persistence for nowcasts.
- **Validation:** station holdout + seasonal/diurnal; bias under cloud and
  dust; must beat direct grid. Without labels there is no valid ML experiment.
- **Scores:** sci3 user4 egypt2 pred2 pair-pot0 spatial2 temporal2 infer3
  validation2 burden3.
- **Statuses:** arena **NOT_STARTED**; dataset **DATA_INSUFFICIENT**;
  training/deployment **NOT_STARTED**.
- **Near-term non-ML delivery (recommended now):** (1) add radiation variables
  to POWER/Open-Meteo ingestion as **external products**; (2) deterministic
  clear-sky/cloud formula; (3) only then consider learned bias correction
  after ≥1 co-located reference season. A model fit to grid radiation alone is
  rejected as reformatting (§6.3).

### 5.10 `et-ml` — Evapotranspiration Regression (Formula-First) · C · P8

- **Target:** reference evapotranspiration (mm/day; FAO-56 grass reference
  `ET₀`, or actual ET with a declared crop/soil model). **Domain:**
  agriculture. **Type:** `environmental_regression`. **Related ids:**
  incumbent `vet` (Hargreaves with lux-derived Ra proxy; 0 `light` rows).
  Folder `et`.
- **Proposed inputs for the formula path (now):** POWER T2M/RH2M/WS2M
  (258 rows; note **no solar parameter** — add `ALLSKY_SFC_SW_DWN` or use
  temp-based Ra), Open-Meteo temp/precip, latitude/day-of-year for
  extraterrestrial radiation; optional wind. For an ML path: the same met +
  NDVI, WaPOR AETI, soil moisture, crop coefficients.
- **Reference requirements for ML:** flux tower / lysimeter / quality
  water-balance ET — **none in PERN or identified for Egypt fields**; WaPOR
  AETI (12 obs) is a satellite/model product and a **baseline**, not labels.
- **Baselines:** FAO-56 Penman–Monteith (preferred once radiation+wind
  available); Hargreaves–Samani; WaPOR AETI direct; climatology.
- **Validation (ML only):** flux/lysimeter holdout, seasonal/crop splits,
  energy-balance closure context; an ML model that cannot beat FAO-56 on
  independent ET truth is rejected.
- **Scores:** sci3 user4 egypt2 pred3 pair-pot0 spatial1 temporal2 infer3
  validation1 burden3.
- **Statuses:** arena **NOT_STARTED**; dataset **DATA_INSUFFICIENT**;
  training/deployment **NOT_STARTED**.
- **Directive:** ship the deterministic FAO-56/Hargreaves formula upgrade
  (formula class, not an ML model); keep `et-ml` as a C research option
  contingent on ET truth. Do not relabel WaPOR AETI as a PERN ML sensor.

### 5.11 `water-temp` — Water Temperature (Named-Water-Body Pilot) · C · P9

- **Target:** surface water temperature (°C) at a named lake/river/pond
  point. **Domain:** water. **Type:** `environmental_regression` (satellite
  thermal retrieval is the stronger route; air-temp-only regression is not
  defensible for ungauged ponds). **Related ids:** none (`wT` is a physical
  input key consumed by `vdo`/`vnh3`; no `vwt` id exists). Folder
  `water-temp`.
- **Proposed inputs (target state):** Landsat/Sentinel thermal + water mask
  (**not processed by PERN today**); air temp, solar radiation, wind,
  humidity; lake depth/area/stratification metadata; discharge for rivers.
- **Reference requirements:** in-situ loggers/sonde or GEMStat temperature
  stations (global; Egypt coverage unverified; mostly monthly manual);
  **0 canonical `wT` rows in PERN**. Published lake thermal retrievals reach
  ~1.34 °C MAE only for interior pixels (>180 m from land; much worse at
  shoreline) — a retrieval product, not a generic weather regression.
- **Baselines:** equilibrium-temperature model; air-temperature regression
  (declared weak); direct thermal retrieval; persistence.
- **Validation:** logger holdout per water body; interior vs shoreline
  stratification; seasonal/diurnal; no cross-water-body generalization claim
  without multiple lakes.
- **Scores:** sci3 user3 egypt1 pred1 pair-pot0 spatial1 temporal1 infer2
  validation2 burden4.
- **Statuses:** arena **NOT_STARTED**; dataset **DATA_INSUFFICIENT**;
  training/deployment **NOT_STARTED**.
- **Re-entry:** named water body + water mask + thermal pipeline + one season
  of logger data.

### 5.12 `do` — Actual Dissolved Oxygen (not saturation) · C · P10

- **Target:** **actual** dissolved oxygen concentration (mg/L). This is
  explicitly **not** the existing `vdo` saturation polynomial. **Domain:**
  water. **Type:** `environmental_regression`. **Related ids:** `vdo`
  (deterministic O₂ saturation from `wT` — a formula predecessor, different
  quantity); `vnh3` shares pH/wT drivers. Folder `do`.
- **Proposed inputs (target state):** measured water temperature;
  chlorophyll-a / algal biomass; PAR/irradiance; discharge/re-aeration; BOD/
  organic load; depth/stratification; nutrients. PERN has **none of these
  water predictors** and 0 `wT`/`dO` rows.
- **Reference requirements:** co-located sonde DO + temperature/chl-a/flow
  series (deployment) or GEMStat DO (monthly; poor temporal pairing);
  **0 canonical DO pairs**.
- **Baselines:** `vdo` saturation formula (as a physical ceiling/reference,
  not the target); persistence; climatology.
- **Validation:** time-blocked holdout per site; diurnal cycle coverage;
  hypoxic-event recall; residual vs temperature/chl-a. Do not validate an
  actual-DO model against the saturation formula.
- **Scores:** sci2 user5 egypt0 pred1 pair-pot0 spatial1 temporal1 infer1
  validation1 burden4.
- **Statuses:** arena **NOT_STARTED**; dataset **DATA_INSUFFICIENT**;
  training/deployment **NOT_STARTED**.
- **Re-entry:** sonde deployment with co-located drivers for ≥1 season;
  separate the saturation product (formula, ships today when `wT` exists) from
  the actual-DO ML research track.

### 5.13 `turbidity` — Optical Turbidity/TSS from Water Reflectance · C · P11

- **Target:** turbidity (NTU) or total suspended solids (mg/L) at a named
  water body. **Domain:** water. **Type:** `environmental_regression`
  (site-calibrated satellite/optical regression). **Related ids:** `vtb`
  (**disabled** TDS→turbidity proxy; TDS is dissolved mass and cannot
  identify optical scattering). Folder `turbidity`.
- **Proposed inputs (target state):** Sentinel-2 water-surface reflectance
  bands with **atmospheric correction for water** (PERN processes S2 only for
  NDVI today); water mask; sun glint/adjacency flags; in-situ samples;
  optionally discharge/rainfall.
- **Reference requirements:** in-situ turbidity/TSS samples co-timed with
  overpasses (site calibration is water-type dependent); **0 rows**; GEMStat
  turbidity sparse. Published S2 turbidity/TSS methods are empirical/
  semi-analytical/ML but site-calibrated.
- **Baselines:** single-band/band-ratio empirical algorithm; direct
  semi-analytical retrieval; persistence at point.
- **Validation:** leave-date and leave-water-body-out; per-water-type
  calibration; overpass time-window sensitivity; NTU vs TSS unit separation.
- **Scores:** sci3 user4 egypt0 pred1 pair-pot0 spatial1 temporal1 infer1
  validation2 burden5 (heaviest: new water-mask + water-reflectance pipeline).
- **Statuses:** arena **NOT_STARTED**; dataset **DATA_INSUFFICIENT**;
  training/deployment **NOT_STARTED**.
- **Re-entry:** named lake/river pilot + water reflectance pipeline +
  co-located sample campaign. Never re-enable the TDS proxy as "ML".

---

## 6. Rejected targets (D) — screened and excluded from the ML portfolio

These six were in the 19-id universe and are **not** selected. They remain
documented so the rejection is explicit and reversible only via the stated
trigger. JSON: `rejected[]`.

### 6.1 `ph` — pH from DO/wT/TDS — **D, non-identifiable (reject permanently in current form)**

- The 2026-10-27 audit already disabled `vph`: pH is not identifiable from
  dissolved oxygen, water temperature, and TDS. No new PERN predictor changes
  this; GEMStat pH rows alone do not create identifiability. An ML model
  trained on those inputs would only memorize site noise. **Keep `vph`
  disabled and return `unsupported_inputs`.** Reconsider only with direct pH
  sensor/lab labels **plus** chemically meaningful drivers (alkalinity, DIC,
  CO₂, nutrient/effluent terms) — at which point it is a new sensor
  calibration/regression, not a revival of this estimator. Scores:
  sci1 user4 egypt0 pred0 pair0 spat0 temp0 infer0 valid0 burden2.

### 6.2 `ec-water` — Water Electrical Conductivity — **D, predictor gate fails**

- EC is controlled by geology, groundwater inflow, effluent, discharge, and
  evaporation/concentration — **none present** in PERN; 0 EC reference rows.
  A model without lithology/flow predictors memorizes stations and cannot
  generalize. GEMStat EC exists globally but monthly sampling yields almost no
  pairs to current predictors. **Reject ML now.** Keep EC as a direct sensor
  reading / external GEMStat product; reconsider in a catchment pilot with
  lithology, discharge, and co-located EC series. Scores:
  sci2 user3 egypt0 pred0 pair0 spat0 temp0 infer1 valid0 burden3.

### 6.3 `soil-ec` — Soil ECe/Salinity ML — **D, duplicates a static global product**

- SoilGrids 2.0 has **no EC/salinity property** (verified property list; PERN
  `soil-catalog.js` mirrors it), and peer-reviewed global ~1 km ECe/ESP
  (42,984 observations) and 10 m WoSIS-based products already exist. PERN has
  **no local lab ECe samples**; ECe is heavy-tailed and irrigation/drainage
  driven at field scale. An ML "soil EC sensor" built from SoilGrids
  texture/CEC/pH/SOC is **SoilGrids reformatting**, not a learned local
  sensor, and cannot credibly beat the global product. **Keep SoilGrids as
  the external product.** Reconsider only as a regional pilot with dense local
  lab/WoSIS points + irrigation/drainage covariates. Scores:
  sci3 user3 egypt1 pred2 pair0 spat2 temp1 infer2 valid1 burden4.

### 6.4 `uv` — Independent UV ML — **D, non-independent derivative / external product exists**

- UV index is a deterministic spectral function of irradiance, solar zenith,
  ozone/cloud/aerosol state. PERN has no UV labels and no radiation/ozone
  predictor; the lux proxy (`vuv`, `lux·0.005`) is spectrally invalid and has
  0 `light` rows. CAMS/Open-Meteo UV products exist and should be ingested; a
  clear-sky UV formula is possible. An independent "UV ML" would either
  reformat that product or fit the solar track's derivative. **Reject as an
  independent ML target.** Reconsider only with UV radiometer labels for
  bias correction (then it is a grid-bias-correction track like
  `solar-irradiance`). Scores: sci2 user2 egypt1 pred1 pair0 spat2 temp2
  infer2 valid1 burden3.

### 6.5 `ppfd` — Independent PPFD ML — **D, deterministic conversion**

- PPFD (µmol m⁻² s⁻¹) relates to PAR/solar radiation by a known spectral
  conversion (~4.57 µmol/J for sunlight; spectrum-dependent for LEDs). With
  no PAR/light rows and no labels, an ML model adds nothing over a conversion
  formula and would encode spectrum assumptions silently. **Reject as
  independent ML**; implement as a formula conversion once irradiance/PAR is
  available, retaining the spectrum caveat. The existing lux-based `vppfd`
  stays an unvalidated proxy. Scores: sci2 user3 egypt1 pred1 pair0 spat1
  temp2 infer2 valid1 burden2.

### 6.6 `nitrate` — Water Nitrate ML — **D now, no labels or catchment predictors**

- Nitrate is driven by fertilizer/land use, soil drainage, groundwater,
  discharge, and biogeochemical processing — none in PERN; there are **0
  nitrate rows** and no water-body/catchment mask. GEMStat nitrate exists but
  is mostly monthly manual sampling, which pairs poorly with hourly
  predictors. This is weaker than the C-class water pilots because even the
  satellite route (no direct optical nitrate retrieval in Case-2 waters) is
  absent. **Reject ML now.** Reconsider in an agricultural-catchment pilot
  with lab/sonde nitrate, land-use/fertilizer/discharge data. The `eutro`
  composite must not be treated as a nitrate estimate. Scores:
  sci2 user3 egypt0 pred0 pair0 spat1 temp0 infer1 valid1 burden4.

---

## 7. Cross-cutting rejections (patterns, not just ids)

These are rejected regardless of which future candidate list revives them.

1. **Composite-score ML.** The nine composites (`aqi,wqi,risk,thermal,indoor,
   corrosion,agri,eutro,exposure`) encode project/EPA weightings. Training an
   ML model to reproduce a weighted score is circular: the score is a policy,
   not an observed quantity, so there is no independent truth and no
   generalization claim. Keep them deterministic, version their weights, and
   validate the *inputs* instead. The one exception would be learning a
   physical outcome the score is meant to predict (e.g. real corrosion rate,
   measured eutrophication/chl-a) — that is a new target with new labels, not
   "composite ML".
2. **MQ-proxy ML without co-located reference labels.** `vno2`, `vco2`,
   `vpm25`, `vaqi` (and `vepd`) are broad-response MQ-135 rescales with 0
   canonical `mq` rows. Fitting them to seeded/grid values would launder
   unknown-provenance data. The legitimate path is a **sensor calibration**
   product (`model_type = sensor_calibration`): canonical `mq135_raw→mq`
   mapping, a co-location campaign against reference instruments,
   temperature/humidity compensation, and mask-and-recompute validation on
   held-out devices/time. Until those labels exist, no MQ ML enters the
   portfolio; the proxies stay labelled experimental. Note also the
   pollutant mismatch: MQ-135 is not a CO or PM sensor (dedicated parts are
   MQ-7 for CO, optical counters for PM).
3. **Grid-relay / reformatting as ML.** Serving CAMS/Open-Meteo/POWER/
   SoilGrids/WaPOR values unchanged is the **external** class. Wrapping a
   grid value in a learned identity mapping or a lookup table is not a virtual
   sensor and must not occupy an ML `model_id` or `model_registry` row.
4. **Model→model distillation as validation.** Fitting PERN features to CAMS,
   ERA5-Land, SMAP, WaPOR, or SoilGrids output and reporting skill against
   that same product measures agreement with a model, not ground truth. Such
   products may be features or baselines; independent in-situ/reference
   observations are the labels (ISMN for soil, stations for air, flux for ET,
   sondes/lab for water).
5. **Reviving disabled non-identifiable estimators under ML branding.**
   `vph` and `vtb` stay disabled; adding a neural net does not add
   identifiability. New predictors + new labels are required (§6.1, §5.13).
6. **Synthetic/seeded labels.** The 1,782 `copilot-seeded` device rows, 40
   `demo_readings`, simulated-fallback provider rows, and any generated
   targets are excluded from training and validation (unit-test fixtures may
   be synthetic but must be labelled test-only).

---

## 8. Watchlist beyond the 19 (not counted in the 13)

These appeared in the inventory/Track C but are **not** Stage-3 candidate
ids; recorded to prevent re-litigation and to route non-ML work correctly.

| Item | Correct home | Class if ever ML | Why not in the 13 now |
|---|---|---|---|
| EVI from Sentinel-2 | deterministic band-index product extension (same scenes as NDVI) | n/a (formula/product) | No training needed; not ML (Track C §3.4). |
| LAI/FPAR from S2 indices | reference ingest (MODIS MCD15A3H) + raster pairing | B | Separate agri pipeline; not in Stage-3 universe. |
| VCI/VHI drought stress | formula over multi-year NDVI climatology (borrow MODIS/AVHRR archive) | B (formula-first) | PERN field series too short; must beat WaPOR+RSM signal. |
| Absolute NH₃ | needs measured TAN | C | `vnh3` emits only the equilibrium **fraction**; fraction vs ppm are incommensurable. |
| MQ-135 co-location calibration | `sensor_calibration` track after campaign | C now → B with labels | 0 canonical `mq`; no co-located references. |
| Low-cost PM RH artefact correction | sensor calibration (distinct from spatial mapping) | C | Calibrates PERN-owned optical sensors; do not conflate with CAMS→point mapping. |
| True TROPOMI NO₂/SO₂ columns | new external ingestion | C | Stored `sentinel_5p` is CAMS via Open-Meteo, not TROPOMI. |
| GEMStat water quality ingest | external reference acquisition | prep for water tracks | Monthly/manual; Egypt coverage/parameters to audit. |
| WAQI concentration mapping | credential + IAQI≠concentration blocker | prep | IAQI sub-indices must not be converted to concentrations. |

---

## 9. Sequencing and dependencies

1. **Shared air pipeline (unblocks P1–P4 and cheaply enables P12–P13):**
   station registry writer + identity/coords/timestamps; OpenAQ/WAQI
   parameterized backfill (pm25/pm10/no2/o3/co/so2); historical CAMS/ERA5
   predictor archive aligned to the **2025 label window**; unit/averaging
   harmonization; land-use covariates; the existing
   `station-alignment.js` gate (500/20) and v2 manifest pattern. PM2.5 is the
   pathfinder; NO2/O3/PM10 reuse it. CO/SO2 can be added as config once the
   pipeline is proven but stay C on value/coverage.
2. **Formula/external quick wins (zero labels):** Tier-1 parity completion
   (already Stage-1); FAO-56/Hargreaves ET from POWER met; add radiation/UV
   variables to external ingestion; EVI band product; keep composites
   formula-based. These ship value without pretending to be ML.
3. **Soil reference pipeline:** ISMN Egypt-overlap audit → ingestion +
   depth harmonization → raster/field pairing; only then soil-moisture/temp
   experiments with raw grid products as baselines.
4. **Radiation reference pipeline:** ingest radiation grid product first;
   seek Egypt solar-atlas/BSRN/pyranometer labels; then conditional
   bias-correction.
5. **Water pilot pipeline (new sensing):** pick named water body(ies); water
   mask + S2 water reflectance/thermal processing; deploy sondes/loggers and
   lab sampling (DO, wT, turbidity/TSS, later EC/nitrate with catchment data);
   one season minimum before any model.
6. **Architecture (Track D / W8):** `VirtualSensorModel` contract +
   `EstimateResult`, registry consolidation (`model_lab` system of record →
   DB `model_registry` serving sync), registry-driven serving, unified
   nowcast eval harness (the Stage-1 `pern-ai/app/virtual_sensors/`
   `splits/baselines/metrics/leakage/uncertainty/drift` modules are the
   harness core), conformal intervals, drift wiring. Registration is a
   consequence of passing a gate, never a training by-product.

**Parallelism:** at most the four air tracks share one data pipeline and one
harness; soil/radiation formula work can proceed in parallel; water tracks are
a separate acquisition-heavy lane. This matches the inventory's "2 ML tracks
max (shared pipeline)" caution — the 13 are a **screened portfolio**, not 13
simultaneous builds.

---

## 10. Honest status ledger (all 13 selected)

| model_id | Class | Pri | arena_brief_status | dataset_status | training_status | deployment_status | Eligible pairs now |
|---|---|---:|---|---|---|---|---:|
| `pm25-spatial` | B | 1 | BRIEF_AND_PROMPT_EXIST_BLOCKED | DATA_INSUFFICIENT | NOT_STARTED | NOT_STARTED | 0 |
| `no2-biascorr` | B | 2 | PLAN_EXISTS_BLOCKED | DATA_INSUFFICIENT | NOT_STARTED | NOT_STARTED | 0 |
| `o3-biascorr` | B | 3 | PLAN_EXISTS_BLOCKED | DATA_INSUFFICIENT | NOT_STARTED | NOT_STARTED | 0 |
| `pm10-spatial` | B | 4 | NOT_STARTED | DATA_INSUFFICIENT | NOT_STARTED | NOT_STARTED | 0 |
| `soil-moisture` | C | 5 | NOT_STARTED | DATA_INSUFFICIENT | NOT_STARTED | NOT_STARTED | 0 |
| `soil-temp` | C | 6 | NOT_STARTED | DATA_INSUFFICIENT | NOT_STARTED | NOT_STARTED | 0 |
| `solar-irradiance` | C | 7 | NOT_STARTED | DATA_INSUFFICIENT | NOT_STARTED | NOT_STARTED | 0 |
| `et-ml` | C | 8 | NOT_STARTED | DATA_INSUFFICIENT | NOT_STARTED | NOT_STARTED | 0 |
| `water-temp` | C | 9 | NOT_STARTED | DATA_INSUFFICIENT | NOT_STARTED | NOT_STARTED | 0 |
| `do` | C | 10 | NOT_STARTED | DATA_INSUFFICIENT | NOT_STARTED | NOT_STARTED | 0 |
| `turbidity` | C | 11 | NOT_STARTED | DATA_INSUFFICIENT | NOT_STARTED | NOT_STARTED | 0 |
| `co-est` | C | 12 | NOT_STARTED | DATA_INSUFFICIENT | NOT_STARTED | NOT_STARTED | 0 |
| `so2-est` | C | 13 | NOT_STARTED | DATA_INSUFFICIENT | NOT_STARTED | NOT_STARTED | 0 |

There is no trained artifact for any virtual sensor: `model_registry` = 0
rows; the only `model_lab` entries are two NASA-POWER temperature models
(ridge **rejected**, random-forest **experimental**, neither a virtual
sensor); no serving route loads a virtual-sensor artifact. "NOT_STARTED" is
therefore literal, not conservative boilerplate. Arena briefs/prompts are
**process templates** and remain blocked from execution by the data gate
(Stage-2 §12).

> **Concurrency note (W1 write, 2026-12-30):** W5/W6/W7 own and may be
> concurrently adding `model_portfolio/models/<id>/{MODEL_SPECIFICATION,
> ARENA_BRIEF,DATA_READINESS}.md` and `arena/prompts/`. The
> `arena_brief_status` column records only briefs visible to W1 at write time
> (the Stage-1/2 `arena/PM25_*` pair and `models/NO2_O3_DEVELOPMENT_PLAN.md`);
> newer per-model folders do **not** change `dataset_status`,
> `training_status`, or `deployment_status`, which stay DATA_INSUFFICIENT /
> NOT_STARTED until real gated pairs and a passing experiment exist. Brief
> presence is documentation progress, not model readiness.

---

## 11. Machine-readable companion

[`model_portfolio.json`](./model_portfolio.json) contains:

- `metadata` — provenance, baseline commit, rubric, class/status vocabularies,
  the 500/20 gate, and the Stage-2 data snapshot;
- `portfolio[]` — the **13 selected** models with exactly the required fields
  (`model_id, display_name, target_variable, units, domain, model_type,
  related_sensor_id, proposed_inputs, reference_requirements, baseline,
  validation, feasibility_class, priority, arena_brief_status,
  dataset_status, training_status, deployment_status`) plus scores, evidence,
  blockers, re-entry triggers, Stage-3 folder and inventory-id aliases;
- `rejected[]` — the **6 D** screened ids with reasons and replacement paths;
- `cross_cutting_rejections[]` — the pattern-level bans (§7);
- `watchlist[]` — non-universe items (§8);
- `existing_sensor_review[]` — all **31** ids with five-way classification and
  ML disposition;
- `summary` — counts by class/domain/status.

Controlled vocabularies: `model_type ∈ {spatial_estimation,
grid_bias_correction, sensor_calibration, environmental_regression,
nowcast_estimation}`; `feasibility_class ∈ {A,B,C,D}`; statuses use
`NOT_STARTED`, `DATA_INSUFFICIENT`, `BLOCKED`, `BRIEF_*`, `PLAN_*` exactly as
defined in `metadata.status_vocabulary`.

---

## 12. Evidence index

- `VIRTUAL_SENSOR_INVENTORY.md` / `virtual_sensor_inventory.json` — 31-id
  catalogue, paired counts, initial scoring, priorities.
- `PHASE_11_STAGE_2_REPORT.md` §3–12 — 1,917-row final counts, 717 labels,
  4 Egypt stations, 0 aligned pairs, Arena NO-GO and re-entry conditions.
- `data/manifests/{pm25,no2,o3}-manifest-v2.json` (+ empty `*-pairs-v2.jsonl`)
  and `data/acquisition/{PM25,NO2,O3}_DATA_READINESS.md` — gate math,
  exclusions, checksums.
- `data/acquisition/STATION_ALIGNMENT_SPEC.md`, `STATION_REGISTRY_DESIGN.md`,
  `PROVIDER_COVERAGE_MATRIX.md`, `WAQI_ASSESSMENT.md`.
- `track-a-implementation.md` — per-id formulas, divergences, test locks.
- `track-c-full.md` §3–6 + `track-c-discovery.md` C1–C10 — scientific
  assessments, external references R1–R14, scoring direction.
- `track-d-architecture.md` — contract/registry/harness/uncertainty/drift
  readiness and phased adoption.
- `models/NO2_O3_DEVELOPMENT_PLAN.md`, `arena/PM25_SPATIAL_MODEL_BRIEF.md`,
  `arena/PM25_ARENA_PROMPT.md` — existing blocked briefs.
- `PHASE_11_STAGE_3_EXECUTION.md` — W1 ownership and W5/W6/W7 folder map.
- Code facts cited: `pern-backend/services/sources/power-source.js`
  (POWER parameters), `open-meteo-source.js` (daily vars),
  `sentinel5p-source.js` (CAMS identity),
  `pern-ai/app/virtual_sensors/{splits,baselines,metrics,leakage,uncertainty,drift}.py`.

*W1 does not edit code, manifests, other workers' docs, or the execution
ledger. W5/W6/W7 own the per-model folders and arena prompts; W8 owns serving
architecture; the orchestrator owns the final ledger and consolidation.*

