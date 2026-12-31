# Model Specification — `soil-temp`

Portfolio: Phase 11 Stage 3 W6 — Soil/Land/Agriculture/Radiation ML briefs.
Date: 2026-12-30. Scope: `D:\YASEZ_HOME\projects\PERN-Clean\` only.
DOCS-ONLY: no code, artifact, or DB row created; the original protected
workspace is read-only.

> **Status: `RESEARCH` externally / `DATA_INSUFFICIENT` for Egypt service
> claims.** PERN has **0 in-situ soil-temperature observations** and **0
> labelled pairs**. Open-Meteo `soil_temperature_0cm` is fetched live during
> field assessment but **not persisted as a series**; ERA5-Land/Open-Meteo
> depth layers are model products. An Arena run is authorized only as a
> non-Egypt ISMN-class bias-correction/depth-transfer study. W1 portfolio
> class **C**, priority 6 (`MASTER_MODEL_PORTFOLIO.md` §4).

## 1. Identity card

| Field | Value |
|---|---|
| Unique `model_id` | **`soil-temp`** |
| Stage-3 folder | `model_portfolio/models/soil-temp/` |
| Spawn-label alias | `soil-temperature` (Stage-3 W6 candidate list) |
| Track-C alias | "Soil temperature 0 cm" — Track C §3.2 class B (reference ingestion prep); W1 alias `vs-soil-temp` |
| Display name | Depth-specified field soil-temperature estimator |
| Target variable | Soil temperature **T_s** at a declared depth |
| Target unit | **°C** |
| Target depth | **Must be declared per version.** Primary seed/root zone **5–10 cm** (or the ERA5-Land 0–7 cm layer); secondary 10–30 cm. Surface `0 cm` skin is a different quantity |
| Target time base | Hourly where labels allow; daily mean/min/max for v1 otherwise |
| Model type | **`grid_bias_correction`** with a **depth-transfer** component (surface model layer → agronomic depth) |
| Serving mode | `predictNow`; forecast mode possible from forecast met, out of v1 |
| EstimateResult `kind` (proposed) | `ml_soil_temperature_estimate` |
| Registry `model_type` (proposed) | `virtual_sensor_soil` |
| Deployment status today | `research`; `model_registry` rows for id = **0** (table total 0, verified 2026-12-30) |
| Arena prompt | [`docs/phase11/arena/prompts/SOIL_TEMP.md`](../../../arena/prompts/SOIL_TEMP.md) — research-only, gated |

## 2. Intended use and the duplication warning

Estimate **soil temperature at an agronomically meaningful depth** (e.g.
seed germination / root zone) for a PERN field point without a soil probe,
for planting-window, germination, root-activity, and frost/heat-stress
context.

Track C §3.2 states the central value test: *if the "virtual sensor" merely
re-serves Open-Meteo/ERA5-Land soil temperature at a point, value-add ≈ 0;
the defensible product is a bias-corrected, depth-specified estimate
validated against in-situ holdout.* Therefore:

- Relaying `soil_temperature_0cm` unchanged is an **external product**, not
  an ML sensor.
- The ML hypothesis is **(a) systematic bias correction** of the model
  layer and **(b) depth transfer** from the model's surface/0–7 cm layer to
  the 5–10/10–30 cm depth the agronomy rules actually need, using air
  temperature, radiation/season, soil texture, moisture state, and
  vegetation/residue cover.
- Out of scope: compost/biological heating, mulch-specific microclimate,
  irrigation-water temperature effects not represented in predictors;
  salinity/EC (`soil-ec`, rejected); water temperature (`water-temp`, W7).

## 3. Real PERN data (summary; full audit in `DATA_READINESS.md`)

- **0 soil-temperature rows** in `sensor_readings` (17) /
  `device_readings` (1,903): key enumeration finds air `tmp`/`hum` only;
  no `soil_temp`/`st` probe key.
- The 56 assessment findings with `unit='°C'` (`temp_outside`,
  `temp_favorable`, …) use **air** `current.temperature_2m`
  (`agri-assessment.js:183,227-243`), **not** soil temperature.
  `soilTemp` is extracted at line 187 but no soil-temperature finding is
  emitted and the hourly array is not persisted.
- Live Open-Meteo forecast verification (2026-12-30 21:15Z,
  30.044/31.236): current `soil_temperature_0cm = 11.7 °C`; hourly layers
  `0/6/18/54 cm` available (first values 12.5/13.8/16.5/18.2 °C at 00Z —
  illustrating the strong night-time depth gradient).
- Open-Meteo **archive** verification (2024-09-01→03): historical
  `soil_temperature_0_to_7cm` (29.2–31 °C) and `7_to_28cm` (~35 °C)
  available with full coverage; the archive endpoint does **not** serve
  the forecast-style `soil_temperature_0cm` name (returns null/undefined
  unit) — use depth-range names for backfill.
- SoilGrids texture/BD/SOC statics (live + summarized in assessments);
  NDVI 23 rows / 2 fields; WaPOR RSM 4 rows (moisture-state proxy, with
  unit caveat); POWER met 261 rows but 218 dated rows are `-999` fills.
- The two fields are one effective location (identical WaPOR stats;
  polygons near 30.0 N/31.0 E; implausible areas); no active probe
  assignment (2 test assignments already unassigned).

## 4. Target definition

- **Quantity:** bulk soil temperature at depth, °C (not surface
  radiometric temperature; not air temperature).
- **Depth support:** pair labels and predictors only after declaring
  support — probe depth (e.g. 5/10/20 cm) vs model layer (0 cm skin,
  0–7 cm, 7–28 cm). Options: nearest-depth tolerance, weighted layer
  average, or explicit multi-depth output. A 0 cm model value must not be
  scored against a 20 cm probe as if same quantity.
- **Time base:** hourly for diurnal claims (surface amplitude is large);
  daily mean/min/max is the robust v1 for depth layers. Freeze before
  extraction.
- **Freeze/thaw:** Egypt footprint rarely freezes, but foreign arid
  networks may; flag frozen periods and do not extrapolate freeze
  behaviour to Egypt.

## 5. Proposed inference-time features

| Group | Feature | Source | In PERN today? |
|---|---|---|---|
| Model soil T | Open-Meteo `soil_temperature_0cm` + 6/18/54 cm (forecast) | forecast API, runner call | Live only, not stored |
| Reanalysis soil T | ERA5-Land `soil_temperature_0_to_7cm`, `7_to_28cm`, … via archive/CDS | external | Not ingested; archive names verified |
| Air thermal state | T2m, Tmax/Tmin, recent means, cooling/heating degree | POWER/Open-Meteo | Partial (POWER fill caveat) |
| Radiation/energy | shortwave radiation / radiation sum, ET0 | Open-Meteo (not requested by PERN adapters) | **Not stored**; API-verified available |
| Moisture state | model θ layers, WaPOR RSM (unit caveat), antecedent precip | Open-Meteo/WaPOR/POWER | Partial |
| Soil statics | sand/silt/clay, BD, SOC, texture, retention | SoilGrids | Live/summarized |
| Cover | NDVI / residue / crop stage | Sentinel-2 plane + seasons | NDVI yes (23); residue no |
| Time | hour, day-of-year, season | derived | Yes |
| Irrigation | irrigation events (cooling/wetting) | `agri_management_events` | **0 rows — to add** |

Banned: target probe value/lags at held-out sites in transfer mode;
site/network ID as a feature for spatial claims; future reanalysis slots;
simulated/seeded rows; `-999` fills treated as real; air temperature
silently relabelled as soil temperature.

## 6. Method ladder

1. **Baselines (§7).**
2. **Linear depth/bias correction** of the model layer (per depth band;
   optional diurnal harmonic terms).
3. **GAM/ridge** with air temperature, radiation, moisture, texture,
   NDVI.
4. **RF/HistGBM** under site/network-blocked validation only.
5. Multi-depth or temporal sequence models only with sufficient
   multi-season label volume.

## 7. Baselines (identical splits)

1. **Raw model soil temperature** at nearest layer/depth (Open-Meteo
   0 cm for surface; ERA5-Land 0–7/7–28 for depth) — the incumbent.
2. **Air-temperature regression** (train-only linear/Tmax-Tmin model) —
   the classic cheap estimate.
3. **Climatology** (site day-of-year/hour normal, train-only) and
   **persistence**.
4. Optional: simple heat-transfer/analytical damping model forced by air
   T (physics baseline) where parameters are derivable from texture.

The learned model must beat the depth-matched raw product on held-out
sites; otherwise the correct action is to ingest/serve the product, not
ship an ML wrapper.

## 8. Validation — grouped by field/site/network

- **External research (authorized now):** ISMN networks that report soil
  temperature (availability varies by network — verify variable metadata
  per network; the ISMN network list itself does not enumerate variables).
  Prefer the same arid/irrigated analog set as `soil-moisture`
  (KHOREZM, WIT, SD_DEM, AMMA-CATCH, ROMPS, TAHMO, SCAN/USCRN, OZNET,
  REMEDHUS). **No Egypt ISMN network exists.**
- Splits: leave-one-network-out primary; leave-station-out blocks;
  temporal cutoff; report per network/station/depth/season and
  irrigated/rainfed regime. Diurnal metrics (night/day, min/max timing)
  for hourly surface claims.
- **Egypt future track:** co-located soil probes at multiple depths across
  ≥3 distinct fields/farms, ≥1 season; field-grouped + temporal holdout.
  Current 2 test fields (one effective location) cannot satisfy this.

## 9. Gate

**Research gate (proposed W6 thresholds):** frozen ISMN-T manifest
(≥5 networks / ≥30 stations / ≥1 annual cycle proposed, or report
shortfall); depth harmonization declared; model beats the depth-matched
raw model baseline on locked grouped holdout (paired bootstrap 95% CI of
ΔMAE < 0; suggested ≥10% relative MAE reduction given the strong baseline;
report bias, RMSE, diurnal error); residuals by depth/season/regime;
leakage audit; reproducibility; explicit **non-Egypt** limitation.

**Egypt service gate:** multi-depth probes across ≥3 fields/farms for
≥1 season, field-grouped holdout beating raw Open-Meteo/ERA5 and the
air-T regression; irrigation ingestion or explicit limitation; calibrated
uncertainty; then W8 contract/registry path.

## 10. Uncertainty, metrics, contract

- Metrics: **MAE, RMSE, bias (°C)**; secondary min/max and diurnal-phase
  error; n/sites/span with every number.
- Conformal via `pern-ai/app/virtual_sensors/uncertainty.py` (n_cal ≥ 30;
  calibration vs holdout coverage separate; network-shift caveat).
- Reuse `splits/baselines/metrics/leakage/drift.py`; serve via
  `estimate-result.js` with proposed kind
  `ml_soil_temperature_estimate`, unit `C`; no registry write from Arena.

## 11. Blockers / re-entry

1. 0 in-situ soil-T labels; no persisted soil-T history.
2. Depth/naming mismatch between forecast and archive APIs.
3. Radiation/irrigation predictors not ingested.
4. Egypt probe campaign OR frozen non-Egypt ISMN-T research dataset
   (prompt exists for the latter).

## 12. Evidence

- W6 probes (Temp, SELECT-only + live API): counts, key enumeration,
  Open-Meteo forecast/archive depth variables and sample values.
- `track-c-full.md` §3.2 (soil temperature), §4, R4/R6.
- `VIRTUAL_SENSOR_INVENTORY.md` §§4–5, 7.
- `MASTER_MODEL_PORTFOLIO.md` §4 `soil-temp` row.
- Code: `agri-assessment-runner.js:152-155`,
  `agri-assessment.js:187,227-243`, `sources/open-meteo-source.js:13`.
- ISMN https://ismn.earth/ ; ERA5-Land
  https://cds.climate.copernicus.eu/datasets/reanalysis-era5-land .
