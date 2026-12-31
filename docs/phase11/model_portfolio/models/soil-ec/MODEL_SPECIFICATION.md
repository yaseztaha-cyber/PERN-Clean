# Model Specification — `soil-ec` (Soil Electrical Conductivity / Salinity)

Portfolio: Phase 11 Stage 3 W6 — Soil/Land/Agriculture/Radiation ML briefs.
Date: 2026-12-30. Scope: `D:\YASEZ_HOME\projects\PERN-Clean\` only.
DOCS-ONLY: no code, artifact, or DB row created; the original protected
workspace is read-only.

> **Status: `REJECTED AS AN ML TRACK NOW` — W1 feasibility class `D`
> (`MASTER_MODEL_PORTFOLIO.md` §1, §4 `soil-ec` row). Data status:
> `DATA_INSUFFICIENT` (0 EC/salinity labels in PERN). No Arena prompt is
> issued.** This is not a claim that soil salinity is unimportant; it is a
> decision that PERN cannot build or validate a defensible salinity ML
> model from current or near-term no-hardware data. The correct current
> actions are: use existing static maps/products as external layers, and
> design a lab/EM-survey data campaign. Re-entry conditions are §9.

## 1. Identity card

| Field | Value |
|---|---|
| Candidate id | **`soil-ec`** (Stage-3 spawn label "soil-ec/salinity"; W1 id `soil-ec`) |
| Folder | `model_portfolio/models/soil-ec/` (created by W6 for this rejection spec; W1 matrix notes "no W6 folder" for the selected set) |
| Target | Soil salinity, conventionally **ECe** — electrical conductivity of the saturated-paste extract, **dS/m**; or lab **EC1:2.5** (soil:water extract); sometimes apparent field EC **ECa** (mS/m) from EM sensors |
| Model type (future) | `environmental_regression` / static–slow spatial mapping (heavy-tailed target; often log-transformed) |
| Time scale | Static to slowly varying (seasonal/irrigation-driven); not an hourly virtual sensor |
| Arena prompt | **None** |
| `model_registry` rows | **0** (table total 0, verified 2026-12-30) |

## 2. Why this is not an ML virtual sensor today

1. **No EC/salinity reference data in PERN.** W6 key scan of all 1,923
   `external_readings` parameter blobs, 17 `sensor_readings`, and 1,903
   `device_readings` found **no soil EC / salinity key**. There is no soil
   lab table among the 71 public tables, and `agri_fields.soil_type` is
   NULL on both fields.
2. **SoilGrids has no EC/salinity property.** The PERN catalog
   (`services/soil-catalog.js:38-53`) exposes 13 properties — sand/silt/
   clay, pH, SOC, N, bulk density, CEC, coarse fragments, OCD/OCS, and
   water-retention proxies `wv0010`/`wv1500` — matching the ISRIC
   property list; **EC is absent** (Track C §3.2, R5). Any "ML" that merely
   reformats SoilGrids static maps is an external-product relay, not a
   learned sensor (Portfolio §0.1/§1 cross-cutting rejections).
3. **The `tds` keys are water TDS, not soil EC.** `tds_raw`/`tds` appear
   on the device plane (water total dissolved solids from a TDS probe
   circuit; Track B: canonical `tds` ≈ 2 rows, never co-occurring with
   soil data). Water TDS (mg/L or µS/cm in solution) is a different
   medium and quantity from saturated-paste soil ECe (dS/m); do not
   relabel one as the other.
4. **The dominant field-scale drivers are unobserved.** Irrigation-water
   salinity, drainage depth/quality, shallow saline groundwater,
   fertigation, and land-leveling drive root-zone EC in Egyptian
   reclaimed/Nile soils. PERN has `agri_management_events` = **0 rows**,
   no water-quality ingestion, no groundwater table, and no drainage
   data. Texture/CEC/pH alone cannot identify salinity — a model would
   memorize geography.
5. **A global reference product already exists.** A peer-reviewed ~1 km
   ECe/ESP dynamics product (1980–2018, built from **42,984 ECe
   observations**; Track C R9) and a 10 m multi-source product using
   WoSIS ECe points (R10) exist. A PERN model trained on sparse global
   covariates without local samples cannot credibly beat them; the
   product is the baseline to beat, not something to silently re-derive.
6. **The two PERN fields are not a validation set.** Both are test
   polygons near 30.0 N/31.0 E with implausible ~10.7 kha areas and
   identical WaPOR statistics — one effective location, zero salinity
   samples.

## 3. Target definition (for any future work)

- Specify the measurement protocol: **ECe** (saturated paste) vs
  **EC1:2.5/1:5** (dilution extracts; conversion is soil-specific) vs
  **ECa** (EM38/EM31 apparent conductivity, affected by moisture, texture,
  temperature). These are not interchangeable; a model must target one and
  declare conversions.
- Units: dS/m for ECe/EC extract; mS/m for ECa (1 dS/m = 100 mS/m).
- Depth: salinity is strongly depth-stratified (topsoil vs root zone vs
  groundwater); declare layers (e.g. 0–30, 30–60, 60–100 cm).
- Distribution: EC is heavy-tailed and often zero-inflated; plan
  log1p transforms and report high-salinity tail errors, not only pooled
  MAE.

## 4. Real PERN data relevant to the target

| Asset | Rows / state | Relevance |
|---|---|---|
| Soil EC / salinity measurements | **0** | Labels absent |
| SoilGrids texture/pH/CEC/SOC/BD/retention | Live WCS; summarized in 88 assessments (`soilValues`; 53–67 soil findings) | Static covariates only |
| WaPOR RSM/AETI | 12 rows (4 RSM, 4 AETI) | Moisture/leaching context; model products, not salinity |
| NDVI / Sentinel-2 | 23 obs / 102 acquisitions | Indirect crop-stress covariate; no salinity-specific index processed |
| POWER/Open-Meteo met | 261 POWER rows (218 `-999` fills); forecast met | Aridity/ET context |
| Irrigation/management events | **0** | Key driver missing |
| Water-quality (irrigation/drainage EC) | none | Key driver missing |
| `tds`/`tds_raw` device keys | water TDS, ~2 canonical rows | **Not soil EC** |

## 5. External reference options

- **WoSIS** (ISRIC World Soil Information Service): quality-assessed soil
  profile point data including ECe/EC (the 10 m study's label source;
  Track C R10). Egypt profile density must be audited at acquisition —
  do not assume dense coverage.
- **Global soil salinity/sodicity product (~1 km, 1980–2018)** from
  42,984 ECe observations (Track C R9, PNAS) — baseline/gridded reference.
- **SoilGrids** static covariates (no EC).
- **Remote-sensing salinity indices** from Sentinel-2/Landsat
  (e.g. NDSI-type band ratios) and thermal/moisture proxies — indirect,
  soil-type- and moisture-dependent; require local calibration.
- **EM induction surveys (EM38/EM31)** + targeted lab ECe — the
  field-campaign gold path; ECa maps calibrated to ECe with ground samples.
- Public datasets may support non-Egypt methodological research with
  explicit transferability limits; they are never Egypt validation.

## 6. Features a future pilot would need

Lab/EM labels; depth; SoilGrids texture/CEC/pH/SOC/BD; irrigation-water
EC and irrigation amounts; drainage/groundwater depth and salinity;
multi-temporal Sentinel-2 salinity/stress indices; topography; aridity/ET
and moisture state; crop type/stage. Without the management/water-quality
group, the feature set is insufficient for field-scale EC.

## 7. Baselines (when labels exist)

1. Direct value from the global ~1 km ECe product at the point.
2. Regional/soil-map salinity class or legacy survey map.
3. Texture/aridity pedotransfer regression (train-only).
4. EM-ECa → ECe linear/site calibration (for survey campaigns).
5. ML (RF/GBM) only under field/site-blocked validation, and only if it
   beats baseline 1 on held-out samples.

## 8. Validation grouped by field/site

- Group by **field and farm**, never random sample splits (nearby auger
  samples are spatially autocorrelated); leave-one-field/farm-out and
  spatial-block CV; hold out entire depth profiles where appropriate.
- Report per depth, per irrigation/water-source class, and for the
  high-salinity tail; include measurement-method agreement (ECe vs
  EC1:2.5 vs ECa).
- Egypt claims require Egyptian field labels; foreign WoSIS/global
  product metrics are not Egypt validation.

## 9. Gate / re-entry conditions

Reopen as a **C research pilot** only when all hold:

1. A named region/farm with **≥1 season of lab ECe (or EC1:2.5) samples
   across multiple depths and fields**, ideally paired with an EM survey
   (proposed minimum: ≥3 fields, ≥30 georeferenced profiles, repeated
   pre/post-irrigation/season — numbers to be set with the agronomy owner).
2. Irrigation-water EC and management records ingested; drainage/
   groundwater context documented.
3. A declared measurement protocol and unit/depth harmonization.
4. Field-grouped holdout showing the ML beats the global ECe product and
   the simple pedotransfer baseline, including tail performance.
5. Model card states salinity regime, depth, and geographic validity.

Until then: **no ML model, no Arena prompt, no registry row**; serve
existing static/global products as external layers with honest
provenance, and keep the water-TDS and soil-EC quantities separate.

## 10. Evidence

- W6 DB probes (Temp, SELECT-only, 2026-12-30): key scan (no EC),
  management events = 0, field metadata nulls, table inventory.
- `track-c-full.md` §3.2 (salinity ECe), §4 row, R5/R9/R10.
- `VIRTUAL_SENSOR_INVENTORY.md` §7 ("Soil static ML … D — duplicates
  SoilGrids"), §9.
- `MASTER_MODEL_PORTFOLIO.md` §1 rejected list, §4 `soil-ec` D row.
- `pern-backend/services/soil-catalog.js:38-65` (property list; SoilGrids
  evidence type `mapped_estimate`).
