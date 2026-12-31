# Model Specification — `solar-irradiance`

Portfolio: Phase 11 Stage 3 W6 — Soil/Land/Agriculture/Radiation ML briefs.
Date: 2026-12-30. Scope: `D:\YASEZ_HOME\projects\PERN-Clean\` only.
DOCS-ONLY: no code, artifact, or DB row created; the original protected
workspace is read-only.

> **Status: `RESEARCH` externally / `DATA_INSUFFICIENT` for Egypt service
> claims.** PERN stores **no radiation variable and no pyranometer
> labels**; the existing `vsolar` estimator is a **lux-efficacy proxy**
> with **0 lux rows** and is already classified `D_unsupported_proxy` in
> the frontend. An Arena run is authorized **only** as a non-Egypt
> public-data MOS/bias-correction study (BSRN-class labels); it may not
> claim Egypt validation or register a model. W1 portfolio class **C
> conditional (‡)**, priority 7 (`MASTER_MODEL_PORTFOLIO.md` §4):
> *legitimate only after a radiation grid product is available and ground
> pyranometer/atlas labels exist; a model trained on a radiation grid
> product alone is reformatting and is rejected.*

## 1. Identity card

| Field | Value |
|---|---|
| Unique `model_id` | **`solar-irradiance`** |
| Stage-3 folder | **`model_portfolio/models/irradiance/`** (ledger token `irradiance`; W1 matrix maps `solar-irradiance → irradiance`) |
| Inventory alias | `vsolar` (Tier-3 lux proxy — **not** this ML model); Track C "UV/solar ML" D row refers to the lux/UV idea, not a pyranometer MOS track |
| Display name | Point/field global horizontal irradiance estimator |
| Target variable | **Global horizontal irradiance (GHI)**; secondary direct/diffuse components |
| Target units | **W/m²** (hourly/instantaneous mean); daily insolation **MJ/m²/day** (POWER convention). Conversion: daily mean W/m² = MJ/m²/day × 11.574 |
| Target time base | Hourly for v1 (diurnal/cloud dynamics); daily as the POWER-compatible fallback |
| Model type | **`grid_bias_correction` / model output statistics (MOS) + point downscaling** |
| Serving mode | `predictNow`; forecast-horizon MOS possible later from NWP radiation |
| EstimateResult `kind` (proposed) | `ml_solar_irradiance_estimate` |
| Registry `model_type` (proposed) | `virtual_sensor_radiation` |
| Deployment status today | `research`; `model_registry` rows = **0** (table total 0, verified 2026-12-30) |
| Arena prompt | [`docs/phase11/arena/prompts/SOLAR_IRRADIANCE.md`](../../../arena/prompts/SOLAR_IRRADIANCE.md) — research-only, gated |

## 2. Why the lux proxy is not the ML path

`pern-frontend/.../tier3.ts:24-40` computes
`Wm2 = clamp(lux × 0.0079, 0, 1400)` from the CIE 085:1989 daylight
luminous efficacy anchor (~119 lm/W). Problems:

1. **No data:** the `light` key occurs in **0** rows of
   `sensor_readings`, `device_readings`, and `external_readings` (W6 key
   scan, 2026-12-30; Track B §2.2/§3.3). The estimator returns `null`
   today.
2. **Lux is photopic**, weighted to human vision around 555 nm; broadband
   shortwave irradiance depends on spectrum, solar zenith, cloud, aerosol,
   and water vapour. A single efficacy factor carries ±20%+ systematic
   uncertainty (the estimator's own citation says so).
3. A learned lux→W/m² mapping would still need **co-located lux and
   pyranometer pairs**, which do not exist in PERN. It is a sensor
   calibration task for hardware PERN does not deploy, not a field
   irradiance model.

The ML hypothesis that is defensible is therefore **NWP/satellite
radiation → ground pyranometer bias correction/downscaling**, the same
MOS pattern used for air pollutants.

## 3. Real PERN data (summary; full audit in `DATA_READINESS.md`)

- **Radiation keys in the DB: 0.** W6 flattened-key scan across all 1,923
  `external_readings` parameters and both device planes found no
  `radiation/solar/irrad/par/ppfd/uv/light/lux` key.
- **POWER adapter requests no solar parameter**
  (`power-source.js:12`: `T2M,T2M_MAX,T2M_MIN,PRECTOTCORR,RH2M,WS2M`).
  Live POWER API verification (2026-12-30) confirms the solar parameters
  **exist**: `ALLSKY_SFC_SW_DWN` (GHI, MJ/m²/day; Cairo point Sep-2025
  24.0–25.75; Nov-2026 14.4–16.3) and `ALLSKY_SFC_PAR_TOT` (PAR,
  MJ/m²/day; available for 2025, `-999` for the recent 2026 window —
  latency). They are an **acquisition addition**, not current data.
- **Open-Meteo forecast API** verified live at 30.044/31.236:
  `shortwave_radiation`, `direct_radiation`, `diffuse_radiation` (W/m²),
  `uv_index`, daily `shortwave_radiation_sum` (MJ/m²; 9.42/11.65 on
  2026-12-30/31), and `et0_fao_evapotranspiration`. The PERN adapter
  (`open-meteo-source.js:13`) requests only mean/max/min temp + precip;
  the agri runner requests ET0 but not radiation. Archive API provides
  historical GHI (verified 2024-09: daily sums 19.8–24.4 MJ/m²) but
  **not** `uv_index` (null).
- **CAMS radiation service / McClear / SARAH** not integrated. The stored
  `sentinel_5p` plane is CAMS **air-quality** via Open-Meteo; it does
  include `aerosol_index` (228 rows, 220 timed) — a possible aerosol
  feature, but not GHI.
- No pyranometer, PAR quantum, or UV radiometer rows; no radiation
  station in `environmental_stations` (0 rows).
- Related agri context: ET0 is already consumed by assessment rules
  (`agri-assessment.js:193-198,251`) but radiation — a required FAO-56 PM
  input — is absent from the persisted met plane.

## 4. Target definition

- **GHI** on a horizontal surface, W/m², hourly mean (or daily MJ/m²/day).
- Distinguish **GHI = DNI·cos(z) + DIF**; do not mix DNI/DIF/GHI labels or
  products without geometry.
- Point vs field: pyranometer is a point; satellite/NWP cells are
  ~4–25 km. For flat, homogeneous fields the representativeness gap is
  smaller than for air pollutants, but cloud-edge and coastal/terrain
  effects remain.
- Time: UTC timestamps; solar geometry computed from lat/lon/time;
  day/night handled explicitly (night zeros are trivial and must not
  inflate metrics — report daytime-only metrics too).

## 5. External reference options

| Source | Role | Notes |
|---|---|---|
| **BSRN** Baseline Surface Radiation Network | **Primary labels** — research-grade pyranometer GHI/DIF/DNI, 1-min, QC, UTC, PANGAEA/FTP | Global network spanning desert/arid sites (e.g. Tamanrasset DZ, Sede Boqer IL region — verify current station list/metadata at acquisition; **no Egypt BSRN station assumed**). https://bsrn.awi.de/ |
| WRDC / GEBA | Monthly/homogenized radiation climatology | Coarser validation; not hourly ML labels |
| Egypt Solar Radiation Atlas / NREA | Local climatology/atlas reference | Gridded/statistical product, **not station time-series truth**; licensing/access to verify |
| **AERONET** | Aerosol optical depth + precipitable water **features / aerosol validation** | AERONET does **not** provide GHI labels; do not mislabel it as radiation truth. https://aeronet.gsfc.nasa.gov/ |
| Open-Meteo radiation / ERA5 / CAMS | Predictors + baselines | NWP/reanalysis/satellite-model outputs |
| POWER `ALLSKY_SFC_SW_DWN` | Daily predictor/baseline | Satellite/assimilation product (CERES/FLASHFlux family), not ground truth |
| CAMS Radiation Service / McClear, SARAH-E/CLARA | Satellite GHI predictors/baselines | Not ingested; acquisition + terms required |
| FLUXNET towers | Some report incoming shortwave / PPFD | Alternative labels for multi-variate agri studies; same foreign-transfer caveat |

## 6. Proposed inference-time features

| Group | Feature | Source | In PERN today? |
|---|---|---|---|
| NWP radiation | GHI/direct/diffuse at P, lead time | Open-Meteo forecast | API-verified; **not requested/stored** |
| Archive/reanalysis GHI | ERA5/Open-Meteo archive shortwave | archive API | Verified available; not ingested |
| Satellite daily GHI | POWER `ALLSKY_SFC_SW_DWN` | POWER API | Parameter verified; adapter not requesting |
| Clear-sky geometry | solar zenith/azimuth, extraterrestrial GHI, day length | deterministic from lat/lon/time | Derivable |
| Cloud | cloud cover (Open-Meteo), weather code | forecast API | Partly (runner gets weather_code) |
| Aerosol | CAMS aerosol index/AOD; AERONET AOD (external study) | `sentinel_5p.aerosol_index`; AERONET | 228 AI rows; AERONET not ingested |
| Atmosphere | water vapour/RH, T, pressure, ozone (if available) | POWER/Open-Meteo/CAMS | Partial; ozone column not ingested |
| Time | hour, day-of-year | derived | Yes |
| Terrain/horizon | elevation, slope, shading | DEM | Not ingested (minor for flat Nile fields) |

Banned: target station ID in transfer mode; future radiation beyond the
forecast lead being corrected; night zeros used as skill evidence;
simulated/seeded rows; any grid product used as the label.

## 7. Method ladder

1. **Baselines (§8).**
2. **MOS linear/quantile correction** of NWP GHI (zenith-stratified
   bias, cloud-conditioned).
3. **Clear-sky ratio models:** predict the clearness index
   `kt = GHI / GHI_clear` from NWP/cloud/aerosol, reconstruct GHI.
4. **RF/HistGBM** on NWP + geometry + aerosol + met under station-blocked
   validation.
5. Spatial downscaling/kriging of residuals only where station density
   supports it (not the Egypt case today).
6. Deep nowcasting from satellite imagery is out of scope (no imagery
   pipeline; heavy burden).

## 8. Baselines (identical splits)

1. **Direct NWP GHI** (Open-Meteo/ERA5) — incumbent for hourly.
2. **POWER GHI** — incumbent for daily.
3. **Clear-sky + persistence** (latest clearness index / climatology).
4. **CAMS/McClear or SARAH** direct product where acquired.
5. Simple zenith-only climatology.

The ML must beat the best direct product on held-out stations; satellite
radiation products are already strong in arid cloud-poor regions, so the
expected gain is modest and must be demonstrated, not assumed.

## 9. Validation — grouped by station/site

- **External research (authorized now):** BSRN stations grouped by
  station and climate zone (desert/arid first for Egypt relevance);
  leave-one-station-out and leave-region-out blocks; temporal holdout
  (train earlier years, test a later year); report hourly and daily
  metrics, daytime-only metrics, and cloud/aerosol-conditioned residuals.
- **Egypt future track:** pyranometer(s) co-located with PERN fields or
  NREA-class station data under an agreement; ≥1 year covering summer
  dust (Khamasin) and winter cloud; field/site-grouped holdout. The Egypt
  solar atlas is a climatology cross-check, not a validation time series.
- No random row splits (diurnal/weather autocorrelation).

## 10. Gate

**Research gate (proposed W6 thresholds):** frozen BSRN-class manifest
with **≥10 stations (≥5 arid/desert) and ≥1 year** of QC hourly data per
station (or report the real accessible count and stop if too small);
predictor extraction at matching times; model beats the best direct
product on locked station+time holdout (bootstrap 95% CI ΔMAE < 0;
suggested ≥5% relative MAE reduction; report RMSE, bias, R²,
normalized RMSE); residual report by zenith/cloud/aerosol/season;
leakage audit; reproducibility; explicit **non-Egypt** limitation.

**Egypt service gate:** local pyranometer labels (or licensed NREA
series), ≥1 year, field/site-grouped validation beating POWER/Open-Meteo/
CAMS direct products; dust-season performance; then W8 contract.

## 11. Uncertainty, metrics, contract

- Metrics: MAE/RMSE/bias W/m² (hourly) and MJ/m²/day (daily); n, n
  stations, span; daytime-only and daily-aggregate views.
- Conformal intervals via `uncertainty.py` (n_cal ≥ 30; separate coverage
  reporting; station-shift caveat).
- Proposed `EstimateResult` kind `ml_solar_irradiance_estimate`, unit
  `W/m2`; reuse `splits/baselines/metrics/leakage/drift.py`; no registry
  write from Arena.

## 12. Blockers / re-entry

1. No radiation predictor persisted (adapter addition needed for PERN
   operations; external study can fetch its own).
2. No pyranometer labels in PERN/Egypt; BSRN foreign path only.
3. Aerosol/ozone features incomplete (AERONET/CAMS acquisition).
4. UV and PPFD are **separate rejected ML tracks** (`uv`, `ppfd` specs);
   this brief is broadband GHI only.

## 13. Evidence

- W6 DB probe (2026-12-30): 0 radiation keys; POWER/Open-Meteo key
  enumeration; `aerosol_index` counts.
- W6 live API probes: Open-Meteo radiation/UV/ET0 variables and units;
  archive GHI; POWER `ALLSKY_SFC_SW_DWN`/`ALLSKY_SFC_PAR_TOT` units and
  sample values.
- `VIRTUAL_SENSOR_INVENTORY.md` §§2, 6–7, 9 (Tier-3 light proxies; UV/solar D).
- `track-c-full.md` §3.4/§7 (radiation product context), R3/R4.
- `MASTER_MODEL_PORTFOLIO.md` §4 `solar-irradiance` (C‡), rejected `uv`/`ppfd`.
- Code: `pern-frontend/src/lib/virtual-sensor-estimators/tier3.ts:24-40`,
  `status.ts:370-378` (`D_unsupported_proxy`),
  `pern-backend/services/sources/power-source.js:12`,
  `sources/open-meteo-source.js:13`,
  `agri-assessment-runner.js:152-155`.
- BSRN https://bsrn.awi.de/ · AERONET https://aeronet.gsfc.nasa.gov/ ·
  POWER https://power.larc.nasa.gov/ · Open-Meteo https://open-meteo.com/en/docs .
