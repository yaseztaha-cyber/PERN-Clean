# Arena Brief — `soil-moisture` (Field-Scale Soil Moisture Estimation)

Companion to `MODEL_SPECIFICATION.md` and `DATA_READINESS.md` in this folder.
Date: 2026-12-30 (Stage 3 W6).

## Status: **RESEARCH-ONLY / EGYPT DATA_INSUFFICIENT — no PERN training or deployment claim**

An Arena run is authorized **only** as a public-data, non-Egypt
transferability study (ISMN-class in-situ labels). PERN itself has **0
measured soil-moisture labels**; WaPOR RSM / SMAP / ERA5-Land / Open-Meteo
moisture are model products and may be predictors/baselines, **never truth
for a measured-θ claim**. The run must not write to the PERN database or
`model_registry`.

## 1. Identity

- `model_id`: **`soil-moisture`** · folder `models/soil-moisture/`
- Target: volumetric soil water content **θ, m³/m³**, depth-declared
  (primary 0–10 cm; secondary layers), daily mean for v1.
- Type: `environmental_regression` (fusion / downscaling / bias correction).
- Related PERN ids: WaPOR **RSM** plane (`agri_wapor_observations`,
  `L2-RSM-D`); live Open-Meteo `soil_moisture_0_to_1cm`; no frontend sensor
  id exists for soil moisture today.
- W1 class **C**, priority 5; Track C §3.2 class B after ISMN prep.

## 2. Real PERN data (2026-12-30 probe)

- 0 in-situ θ rows; 0 active probe assignments (2 test assignments already
  unassigned); 0 lab tables.
- WaPOR RSM: 4 rows (2 fields × 2 dekads 2026-12-01→20), values
  0.487–0.603 stored unit `%` (fraction-like — verify scale/offset).
- NDVI 23 / 2 fields; acquisitions 102; SoilGrids statics live.
- Open-Meteo θ fetched live but not persisted; archive θ history verified.
- POWER 261 rows but 218 dated rows are `-999` fills; ~41 real undated.
- The 2 fields are one effective location (identical WaPOR stats).

## 3. The label rule (non-negotiable)

| Source | May be… | May NOT be… |
|---|---|---|
| ISMN in-situ probes / gravimetric | **Reference labels** (with QC + depth) | — |
| WaPOR RSM | Predictor, baseline, relative-anomaly comparator | Ground truth for measured θ |
| SMAP retrieval | Predictor / baseline | Ground truth (it is a satellite retrieval model) |
| ERA5-Land / Open-Meteo θ | Predictor / baseline | Ground truth (reanalysis/NWP model output) |
| Assessment-JSON θ values | Nothing for training (copies of Open-Meteo) | Labels |

Training a model to reproduce ERA5/WaPOR/SMAP and reporting it as soil
moisture skill is circular distillation and voids the run.

## 4. Authorized research dataset (non-Egypt)

- Labels: **ISMN** (https://ismn.earth/) station observations, QC flags
  applied, depth metadata retained. **No Egypt network exists** (network
  list fetched 2026-12-30). Prefer arid/irrigated analogs: KHOREZM (UZ,
  irrigated), WIT-Network (PK, Indus irrigation), SD_DEM (SD), AMMA-CATCH
  (Sahel), ROMPS, TAHMO, plus SCAN/USCRN, OZNET, REMEDHUS for breadth.
- Predictors extracted at each station/time from public sources:
  ERA5-Land / Open-Meteo archive θ + met (precip, T, RH, wind, ET0),
  SMAP (optional), SoilGrids texture/retention statics, MODIS/Sentinel NDVI
  (or station-climatology NDVI where raster processing is out of scope),
  antecedent sums and day-of-year.
- Freeze a manifest: networks/stations/depths, time span, variable versions,
  extraction grid, units, QC, exclusions, file checksums.

## 5. Features (must be available at inference)

Model θ layers (depth-matched), antecedent precip/ET/dry-down, SoilGrids
texture/BD/retention, NDVI/canopy state, met/VPD, season, irrigation flag
**only where the external dataset supplies it**. Banned: station/network ID
for transfer claims, future reanalysis slots, target lags at held-out sites
for the ungauged mode, simulated/seeded PERN rows.

## 6. Baselines (identical splits)

1. Depth-matched raw model θ (ERA5-Land/Open-Meteo) — **incumbent**.
2. SMAP nearest-cell (if used).
3. WaPOR-style relative product comparison (anomaly/correlation only).
4. Persistence and train-only climatology.
5. SoilGrids pedotransfer bounds (`wv0010`/`wv1500`).

## 7. Validation — grouped by site/network

- **Leave-one-network-out (LONO)** primary; leave-station-out spatial
  blocks within networks; temporal cutoff (train earlier years, test later).
- No random row splits. Report per network/station/depth/season/irrigation
  regime; pooled-only scores are rejected.
- Depth mismatch handled explicitly (match / layer-average / multi-depth).
- Residual maps vs texture, aridity, irrigation; report failure regimes.

## 8. Gate

**Research success (proposed W6 thresholds, frozen before access):**
≥5 networks, ≥30 stations, ≥1 annual cycle/network; LONO folds non-empty;
model beats depth-matched raw model θ on locked holdout (paired bootstrap
95% CI of ΔMAE < 0; suggested ≥5% relative MAE gain); MAE/RMSE/bias and
anomaly correlation reported with n/site/span; leakage audit clean;
reproducible manifest+code+seeds; model card states **no Egypt validation**.

**Egypt service gate (not reachable this wave):** ≥3 instrumented distinct
fields/farms, multi-depth probes + gravimetric calibration, ≥1 season,
irrigation records, field-grouped + temporal holdout beating raw products.

## 9. Uncertainty / contract

Conformal intervals only on a disjoint calibration split (min n=30;
`pern-ai/app/virtual_sensors/uncertainty.py`); report calibration vs
holdout coverage and network-shift caveats. Any candidate package targets
the W8 `EstimateResult` contract (`ml_soil_moisture_estimate`, unit
`m3/m3`); **no registry write from Arena**.

## 10. Required output if data access fails

If ISMN access/redistribution terms or coverage prevent the frozen dataset,
the correct result is **BLOCKED / DATA_INSUFFICIENT** with the exact missing
step — not a model trained on WaPOR/ERA5 and relabelled.

## 11. Evidence

`MODEL_SPECIFICATION.md` §15; `DATA_READINESS.md`; Track C §3.2/R4/R6/R7;
ISMN networks list (2026-12-30); W6 Temp probes.
