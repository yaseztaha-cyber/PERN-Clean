# Model Specification — `soil-moisture`

Portfolio: Phase 11 Stage 3 W6 — Soil/Land/Agriculture/Radiation ML briefs.
Date: 2026-12-30. Scope: `D:\YASEZ_HOME\projects\PERN-Clean\` only.
DOCS-ONLY: this file creates no code, no artifact, no DB row. The original
protected workspace is read-only.

> **Status: `RESEARCH` externally / `DATA_INSUFFICIENT` for any Egypt service
> claim.** PERN holds **0 in-situ soil-moisture observations** and **0
> eligible (predictor, measured-label) pairs**. The only stored soil-moisture
> *product* is WaPOR RSM (the WaPOR plane holds 12 rows total across 2 test
> fields × 3 products × 2 dekads; **RSM itself is 4 rows**); model-derived,
> not a probe). An Arena research run is authorized **only** as a non-Egypt
> transferability study on public in-situ networks (ISMN-class labels); it may
> **not** report Egypt validation and may **not** register a serving model.
> `model_registry` stays **0 rows**. W1 portfolio class **C**, priority 5
> (`MASTER_MODEL_PORTFOLIO.md` §4–5).

## 1. Identity card

| Field | Value |
|---|---|
| Unique `model_id` | **`soil-moisture`** |
| Stage-3 folder | `model_portfolio/models/soil-moisture/` |
| W1 / inventory aliases | `vs-soil-moisture-field`, `soil-moisture-ml` |
| Inventory / Track-C alias | "Soil moisture ML (WaPOR/ISMN)" — Inventory §7 class C; Track C §3.2 class B (prep-gated) |
| Display name | Field-scale volumetric soil moisture estimator |
| Target variable | Volumetric soil water content **θ** |
| Target unit | **m³/m³** (fraction; optionally report % vol with explicit ×100) |
| Target depth | **Must be declared per model version.** Primary: topsoil **0–10 cm**; secondary layers 10–30 / 30–60 cm. Depth mismatch is a first-class error source (§6) |
| Target time base | Daily mean for v1 (WaPOR/ISMN-friendly); hourly only where hourly labels + predictors exist |
| Model type | **`environmental_regression`** — fusion/downscaling/bias-correction of model/satellite moisture to a depth- and point-specified estimate |
| Serving mode | `predictNow` (current conditions at a field point); forecast mode possible later from forecast met, out of v1 scope |
| EstimateResult `kind` (proposed) | `ml_soil_moisture_estimate` |
| Registry `model_type` (proposed) | `virtual_sensor_soil` |
| Deployment status today | `research` (no artifact; not registered) |
| `model_registry` rows for this id | **0** (table total 0, verified 2026-12-30) |
| Arena prompt | [`docs/phase11/arena/prompts/SOIL_MOISTURE.md`](../../../arena/prompts/SOIL_MOISTURE.md) — **research-only, gated** |

## 2. Intended use

Estimate **depth-specified volumetric soil moisture at a PERN field point**
where no capacitance/TDR/gravimetric probe is installed, for irrigation
decision support, drought/water-stress context, and interpretation of the
existing WaPOR RSM plane. The output is an estimate with an explicit validity
domain (soil texture, depth, climate/irrigation regime, land cover).

Out of scope (explicitly):

- **Relaying WaPOR RSM, SMAP, ERA5-Land, or Open-Meteo moisture unchanged.**
  Those are external model/satellite products; relaying is the `external`
  class (Portfolio §0.1), not a virtual sensor (Track C §0).
- **Training on WaPOR RSM / SMAP / ERA5-Land and calling the result measured
  soil moisture.** All three are model-derived (§5.3). They are predictors and
  baselines, never ground truth for a claim about *measured* θ.
- **Replacing a calibrated field probe or a gravimetric sample.** The model is
  a gap-filler/estimator; irrigation control must remain sensor- or
  agronomy-gated.
- **Salinity/EC estimation** — separate rejected track `soil-ec` (no EC
  property in SoilGrids; no labels).
- **Irrigation scheduling advice by itself** — PERN has
  `agri_management_events` = **0 rows** (no irrigation records), so the model
  cannot know recent irrigation at inference unless an ingestion path is added.

## 3. Egypt scope and the two "fields"

The product target geography is the **Arab Republic of Egypt**, initially
reclaimed/Nile irrigated agriculture. The current PERN agri plane does **not**
provide an Egypt validation set:

- `agri_fields` = **2 rows** (`field-001` "Test Field", `field-test-002`
  "Area Test Field"), both `crop_type='wheat'`, with `soil_type`,
  `irrigation_method`, `water_source`, `crop_variety` all **NULL**, and
  implausibly large stored areas (**10,727.58 / 10,702.41 ha** — Track B §1.3
  flags the geometry/area mismatch; the runner itself emits
  `area_geometry_mismatch`).
- Both polygons' first coordinate is **[31, 30]** (≈30.0 N, 31.0 E); their
  WaPOR statistics are **identical to 6 decimals** for every product/period
  (e.g. AETI 0.264369 / 0.315715 on both fields; RSM 0.486817 / 0.603123).
  They are therefore **one effective location**, not two independent sites.
- `agri_field_sensor_assignments` = **2 rows, both `status='unassigned'`**
  (device assigned and unassigned ~1–2 s later; no coordinates) — test
  artifacts, not deployed probes.
- `agri_management_events` = **0**; `agri_crop_seasons` = 2 (planting dates
  largely missing — 39 `planting_date_missing` findings).

Consequence: **field-grouped validation on current PERN data has n = 1
effective location and 0 measured labels.** No Egypt accuracy number is
reachable from the current estate.

## 4. What "ML" means here (and the circularity trap)

The defensible learned mapping is a **calibration/fusion/downscaling** map:

```
measured θ(site, depth, t)  ←  model/satellite moisture at nearest cell(s),
                                antecedent precipitation & ET, soil texture/
                                retention statics, NDVI/canopy state,
                                irrigation/season indicators, terrain
```

validated against **in-situ probe or gravimetric labels** at held-out sites.
A model that instead learns `ERA5-Land θ → ERA5-Land θ` (or WaPOR RSM → WaPOR
RSM) demonstrates only model-to-model agreement and must be reported as
**product emulation**, not soil-moisture estimation skill. This is the same
circularity rule the portfolio applies to CAMS→grid PM2.5 (Portfolio §1
cross-cutting rejections).

## 5. Real PERN data (summary; full audit in `DATA_READINESS.md`)

### 5.1 In-situ / measured side

- **0 soil-moisture rows** in `sensor_readings` (17 rows) and
  `device_readings` (1,903 rows): flattened key enumeration finds no
  `sm`/`soil_moisture`/`moist` key; the only moisture key is air `hum`.
- **0 gravimetric/lab moisture tables or rows**; no soil-sensor assignment
  is active (§3).
- The 70 assessment findings with `unit='m³/m³'` (values ≈ 0.087–0.094,
  2026-12-17→30) are **copies of the Open-Meteo model value** embedded in
  generated assessment JSON (`agri-assessment.js:188,249-261`), not
  observations. Assessment versions are deduplicated outputs, not a series
  table; they must not be used as labels.

### 5.2 Stored agri products

- `agri_wapor_observations` = **12**: 2 fields × 3 products × 2 dekads
  (2026-12-01→20), resolution **108.7 m**. RSM rows: 2 per field, mean
  **0.486817 / 0.603123**, stored `measure_unit='%'` — **the numeric range is
  fraction-like (0–1), so the unit/scale/offset must be verified against the
  WaPOR v3 product metadata before any threshold or conversion use.** Do not
  interpret these values as m³/m³.
- `agri_field_index_observations` = **23 NDVI** (2 fields; 14 usable / 9
  partial under the ≥80% / ≥50% pixel policy), 2024-11→2026-12.
- `agri_satellite_acquisitions` = **102** Sentinel-2 records (2024-09→2026-12).
- SoilGrids static properties are fetched live and summarized into
  `input_evidence.soilValues` (sand/silt/clay, pH, N, bdod, cec, texture
  class) on assessments where the soil API succeeded; they are **static
  maps**, not time-varying observations.

### 5.3 Model/grid moisture available to PERN code (not labels)

- The assessment runner requests **Open-Meteo forecast**
  `hourly=soil_temperature_0cm,soil_moisture_0_to_1cm`
  (`agri-assessment-runner.js:152-155`). Live verification 2026-12-30
  21:15Z at 30.044/31.236 returned `soil_moisture_0_to_1cm = 0.143 m³/m³`
  with full 48-h series; forecast API also exposes layers 1–3, 3–9, 9–27,
  27–81 cm. These hourly arrays are **not persisted** (only current-hour
  values reach findings; `input_evidence` stores temp/hum/wind/precip only).
- Open-Meteo **archive** (ERA5-Land-backed) verified 2024-09-01→07:
  `soil_moisture_0_to_7cm` ≈ 0.045 and `7_to_28cm` ≈ 0.113 m³/m³, full
  history — a backfill path for **predictor** history (different depth
  naming than forecast).
- WaPOR **RSM** dekadal (§5.2) is a satellite/model relative-moisture product.
- SMAP (9 km radiometer retrieval) and ERA5-Land (0.1° reanalysis, layers
  0–7/7–28/28–100/100–289 cm) are **not ingested** but are documented
  external options (Track C R4/R7).

### 5.4 Meteorological predictors

- POWER plane: **261 rows**, but the W6 read-only probe found **218/220 dated
  rows (2026-11-13→12-19) carry `-999` fill markers** for T/RH/wind/precip
  (the adapter cleans `-999`, so these rows predate/bypass that cleaning);
  only **~41 rows carry real values** (39 recent rows 2026-12-20→27 with
  `observed_at` NULL + 2 dated duplicate rows). Treat the raw "258 met rows"
  headline as **rows, not valid observations**; re-fetch/clean before feature
  building. POWER requests no soil/radiation variables.
- Open-Meteo forecast/archive met (temp, RH, precip, wind) is available via
  existing adapters/endpoints; the agri runner already calls the forecast
  endpoint.

## 6. Target definition: depth, units, support

- **Primary target:** θ at **0–10 cm**, daily mean, m³/m³, at the field
  centroid (or area-weighted over the field polygon if labels are
  distributed). A version must state whether it estimates a point or a field
  mean; these differ under irrigation heterogeneity.
- **Depth harmonization:** in-situ probes commonly report 5/10/20/30 cm;
  Open-Meteo forecast reports 0–1 cm; ERA5-Land/archive reports 0–7 cm and
  7–28 cm; SMAP is a ~0–5 cm skin layer; WaPOR RSM is a root-zone-relative
  index. Pair only after declaring a depth-support rule:
  (a) nearest-depth with tolerance, (b) layer averaging with weights, or
  (c) explicit multi-depth model. Never silently compare 0–1 cm model moisture
  to a 30 cm probe.
- **Unit harmonization:** m³/m³ vs % vol vs relative saturation vs mm of
  water; WaPOR RSM is **relative** (not absolute) and must not be rescaled to
  m³/m³ without a documented soil-specific calibration.
- **Quality:** ISMN quality flags and sensor type (capacitance vs TDR vs
  gravimetric) retained; frozen/thawed periods and irrigation events flagged.

## 7. Proposed inference-time features

| Group | Feature | Source | Available in PERN today? |
|---|---|---|---|
| Model moisture | Open-Meteo θ layers at P (current + short lag) | forecast API (runner already calls) | Live fetch only; **not stored** |
| Reanalysis moisture | ERA5-Land θ layers (0–7/7–28/…) via Open-Meteo archive or CDS | external | Not ingested; archive path verified |
| Satellite moisture | SMAP enhanced L3 9 km / L4 | NSIDC | Not ingested (external option) |
| Relative moisture | WaPOR RSM at field (dekadal) | `agri_wapor_observations` (`L2-RSM-D`) | **4 RSM rows** (12 WaPOR rows total incl. AETI/NPP; unit/scale caveat) |
| Antecedent water | precipitation sums 1/3/7/14 d; ET0/AETI sums; dry-down age | POWER/Open-Meteo/WaPOR | Partial (POWER fill quality; ET0 ephemeral; AETI 4 field rows) |
| Soil statics | sand/silt/clay, BD, SOC, CEC, `wv0010`/`wv1500` retention proxies, texture class | SoilGrids via `soil-catalog.js` | Live API + summarized in assessments; not a local raster table |
| Vegetation | NDVI (and optionally EVI/LAI) time series | `agri_field_index_observations` | 23 rows / 2 fields |
| Meteorology | T, RH, wind, VPD, evaporative demand | POWER/Open-Meteo | Partial (fill/`observed_at` caveats) |
| Time/season | day-of-year, season, crop stage | derived + `agri_crop_seasons` | Weak (2 seasons; planting dates missing) |
| Irrigation | irrigation event amount/method, last irrigation | `agri_management_events` | **0 rows — to add; without it irrigated-field skill is capped** |
| Terrain | elevation/slope/upstream area | external DEM | Not ingested |

Forbidden as features: target probe value or its lags at the same site when
claiming ungauged transfer (site-lag models are a separate, labelled
deployment mode); site/network ID for spatial-generalization claims; future
reanalysis slots as if available at inference; simulated-fallback rows;
`copilot-seeded`/demo rows; WaPOR/SMAP/ERA5 values presented as labels.

## 8. Method ladder (complexity earned on holdout)

1. **Baselines first (§9).**
2. **Depth/bias correction:** linear or quantile mapping of the best
   model/satellite layer to probe θ, per depth band; simple regional
   coefficients.
3. **Pedotransfer-anchored fusion:** add SoilGrids texture/retention and
   antecedent precip/ET; ridge/elastic-net or GAM.
4. **Tree fusion:** Random Forest / HistGradientBoosting on the full feature
   set, **only under site/network-blocked validation** (trees memorize site
   soil identity).
5. **Temporal models** (lagged windows, recurrent/TCN) only if multi-season
   label volume justifies; no deep model on a few site-months.
6. Irrigation-aware extension only after irrigation events are ingested.

Selection rule: promote the simplest rung whose locked site/network holdout
performance is not statistically worse than more complex rungs.

## 9. Baselines (identical splits)

1. **Raw model moisture at nearest cell/depth** — Open-Meteo/ERA5-Land
   layer (the incumbent to beat; depth-matched).
2. **SMAP L3/L4** nearest-cell (when the external study uses it).
3. **WaPOR RSM** — compared on **relative/anomaly** terms only unless a
   documented transform exists; never as absolute θ.
4. **Persistence** (latest probe/model value) and **train-only climatology**
   (site day-of-year mean; at ungauged sites a regional climatology).
5. **Texture pedotransfer baseline** — SoilGrids wilting-point/field-capacity
   proxies (`wv1500`, `wv0010`) as static bounds/estimates.

A learned model that cannot beat the depth-matched raw model product on
held-out sites adds no value and must not ship (Portfolio promotion stance).

## 10. Validation design — grouped by field/site/network

- **External research track (the only Arena-authorized track now):**
  - Labels: **ISMN** in-situ networks (Track C R6). The 2026-12-30 ISMN
    network list contains **no Egypt network**. Use arid/irrigated analogs
    and report them explicitly, e.g. **KHOREZM** (Uzbekistan, irrigated
    oasis, 7 stations), **WIT-Network** (Pakistan/Indus irrigation, 13),
    **SD_DEM** (Sudan, 1), **AMMA-CATCH** (Sahel, 7), **ROMPS** (Central
    Asian drylands, 9), **TAHMO** (Africa, 70), plus arid/semi-arid networks
    such as **SCAN/USCRN** (USA), **OZNET/SASMAS/AACES** (Australia),
    **REMEDHUS/IPE** (Spain). Network choice must be frozen before training.
  - **Grouped splits:** leave-one-network-out (LONO) as the strongest
    transfer test; within networks, leave-station-out spatial blocks;
    temporal cutoff (train earlier years, test a later year/season). No
    random row splits (autocorrelation + repeated sites inflate skill).
  - Report per network, per station, per depth, per season, and per
    irrigation regime (rainfed vs irrigated where metadata allows).
  - **Transferability statement (mandatory):** arid-zone foreign skill is
    **not Egypt validation**. Nile Delta/reclaimed-land soils, irrigation
    schedules, salinity, shallow groundwater, and cropping differ; the model
    card must say exactly which networks/regimes holdout covered.
- **Future Egypt operational track (blocked):**
  - Labels from co-located probes (recommended: capacitance probes at
    10/30/60 cm, calibrated against gravimetric samples) across **≥3 fields
    and ≥2 irrigation regimes**, ≥1 full cropping season.
  - Splits grouped by **field** (whole fields held out) and time (future
    weeks/season); the current 2 test fields count as one location and
    cannot satisfy this.

## 11. Gate

**A. External research gate (for an Arena study to be called successful):**

1. Frozen public dataset manifest: ISMN network/station/depth selection,
   time span, quality flags, unit/depth harmonization, exclusions,
   snapshot/checksum.
2. Minimum scale (**proposed W6 threshold, orchestrator-adjustable**):
   **≥5 networks, ≥30 stations, ≥1 full annual cycle per included network**,
   with depth-matched predictor extraction; LONO folds non-empty.
3. Beats the depth-matched raw model product (baseline 1) on locked
   leave-network/station-out holdout: paired bootstrap 95% CI for
   `MAE_model − MAE_baseline` below 0 with a predeclared practical margin
   (suggested ≥5% relative MAE reduction); report RMSE, bias, correlation,
   and anomaly correlation.
4. Residual report by depth/season/regime; leakage audit; reproducible
   code+seeds; model card with the non-Egypt limitation verbatim.
5. Output is a **research report + candidate artifact**, not a PERN
   deployment; no `model_registry` write.

**B. Egypt service gate (before any PERN deployment claim):**

1. **≥3 instrumented fields across ≥2 farms/regimes**, multi-depth probes,
   ≥1 season, with gravimetric calibration; proposed volume **≥2,000
   hourly or ≥180 daily paired records per field** after QC.
2. Field-grouped + temporal holdout; beats raw Open-Meteo/ERA5/WaPOR
   baselines on Egypt fields; acceptable bias/MAE frozen with agronomy
   owners (typical probe targets are site-specific; do not import a generic
   threshold as proof).
3. Irrigation-event ingestion or an explicit no-irrigation-information
   limitation; unit/depth contract; uncertainty calibration.
4. Only then package via the W8 `EstimateResult`/registry path.

## 12. Leakage and honesty rules

1. No model/satellite product used as a label for a "measured θ" claim.
2. No future reanalysis/forecast values beyond prediction time; archive
   backfill is for training history, not live features.
3. No site/network ID features in transfer claims; coordinates only with
   spatial-block validation.
4. No random splits on autocorrelated series; scalers/imputers/climatology
   fit on train only.
5. Exclude simulated fallbacks, seeded/demo rows, and the `-999` POWER
   fills unless explicitly converted to missing.
6. WaPOR RSM unit/scale verified before use; never treat RSM % as absolute
   m³/m³.
7. Assessment-JSON embedded values are predictor copies, never labels.

## 13. Uncertainty, metrics, contract

- Metrics: **MAE, RMSE, bias (m³/m³)** primary; unbiased RMSE and anomaly
  correlation secondary; per-depth/network/season tables; n, n sites, span
  with every number.
- Uncertainty: split-conformal via
  `pern-ai/app/virtual_sensors/uncertainty.py` (min 30 calibration points;
  calibration disjoint from test); report calibration vs evaluated coverage
  separately; grouped/block conformal under network shift is a documented
  limitation. Below 30 points emit no interval.
- Reuse `splits.py`, `baselines.py`, `metrics.py`, `leakage.py`, `drift.py`;
  do not duplicate.
- Serving envelope: `services/estimate-result.js` `predictNow` with
  `model_id:'soil-moisture'`, unit `m3/m3`, proposed kind
  `ml_soil_moisture_estimate`, finite value or explicit non-ok status;
  registry writes only through `model-registry-service.js` promotion
  criteria. Artifact layout follows the W5 spec §15 target bundle.

## 14. Exact blockers / re-entry

1. 0 in-situ labels in PERN; no active field-probe assignment.
2. No persisted soil-moisture history (live fetch only; findings are
   derived copies).
3. WaPOR RSM scale/unit unresolved; only 2 dekads × 2 co-located fields.
4. Irrigation events absent; field polygons/test data not agronomic sites.
5. POWER fill quality (`-999`) must be cleaned/re-fetched.
6. Egypt probe campaign OR a formally scoped non-Egypt ISMN research study
   (prompt exists for the latter).

## 15. Evidence index

- W6 read-only DB probe (SELECT-only, 2026-12-30T21:06Z; scripts in Temp
  `w6-soil-rad-probe.js`, `w6-probe2..4.js`): counts, key enumeration,
  POWER fill crosstab, assessment-finding scan, WaPOR units.
- W6 live API probes (Temp `w6-ext-probe.js`, `w6-ext-probe2.js`,
  2026-12-30T21:15Z): Open-Meteo forecast/archive variable names, units,
  sample values; POWER solar parameters.
- `VIRTUAL_SENSOR_INVENTORY.md` §§4–5, 7, 9 · `track-c-full.md` §3.2 (soil
  moisture), §4, R4/R6/R7 · `track-b-data.md` §§1.3, 2.2, 3.2.
- `MASTER_MODEL_PORTFOLIO.md` §4 row `soil-moisture`, §5 (soil cards).
- Code: `services/agri-assessment-runner.js:147-155,277-341`,
  `services/agri-assessment.js:187-188,249-261`,
  `services/wapor-client.js:14-18`, `services/soil-catalog.js:38-53`,
  `services/sources/power-source.js:12,37-43`,
  `services/sources/open-meteo-source.js:13`.
- External: ISMN networks list https://ismn.earth/en/networks/ (no Egypt
  network; analog networks §10); ERA5-Land
  https://cds.climate.copernicus.eu/datasets/reanalysis-era5-land ;
  SMAP L3 https://www.earthdata.nasa.gov/data/catalog/nsidc-cprd-spl3smp-e-002 .
