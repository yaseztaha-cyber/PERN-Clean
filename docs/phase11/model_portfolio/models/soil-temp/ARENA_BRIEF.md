# Arena Brief — `soil-temp` (Depth-Specified Soil Temperature)

Companion to `MODEL_SPECIFICATION.md` / `DATA_READINESS.md`.
Date: 2026-12-30 (Stage 3 W6).

## Status: **RESEARCH-ONLY / EGYPT DATA_INSUFFICIENT**

No PERN soil-temperature labels exist. Arena work is limited to a public
ISMN-class, non-Egypt bias-correction/depth-transfer study. No PERN DB
writes, no registry row, no Egypt validation claim.

## 1. Identity

- `model_id` **`soil-temp`** · folder `models/soil-temp/` · unit **°C**.
- Target: soil temperature at a **declared depth** (primary 5–10 cm /
  0–7 cm layer; secondary 10–30 cm); hourly or daily mean/min/max.
- Type: `grid_bias_correction` + depth transfer. W1 class C, P6.
- Incumbent to beat: raw Open-Meteo/ERA5-Land soil temperature at the
  matched layer. Re-serving that product unchanged is not ML.

## 2. Real PERN data (2026-12-30)

- 0 measured soil-T rows; 0 active probes; °C findings are **air** temp.
- Live Open-Meteo 0 cm fetched (11.7 °C at probe) but not stored; archive
  depth layers `0_to_7cm`/`7_to_28cm` verified with history.
- SoilGrids statics + NDVI + WaPOR RSM (unit caveat) as context; POWER
  met fill-quality caveat (218/261 `-999` dated rows).
- Two test fields = one effective location.

## 3. Label rule

ISMN in-situ soil temperature (where networks report it; verify per
network) is the only reference. ERA5-Land/Open-Meteo soil layers are
model products — predictors/baselines, never truth. Air temperature is a
separate variable and must not be relabelled as soil temperature.

## 4. Dataset and features

- Labels: ISMN-T arid/irrigated analog networks (KHOREZM, WIT, SD_DEM,
  AMMA-CATCH, ROMPS, TAHMO, SCAN/USCRN, OZNET, REMEDHUS); no Egypt network.
- Predictors: depth-matched model soil T, air T/Tmax/Tmin, radiation
  (Open-Meteo archive GHI verified), moisture state, antecedent precip/ET,
  SoilGrids texture/BD/SOC, NDVI/cover, hour/doy; irrigation only where
  metadata supplies it.
- Freeze manifest: networks/stations/depths, span, QC, units, depth
  mapping, exclusions, checksum.

## 5. Baselines (identical grouped splits)

1. Raw depth-matched model soil T (incumbent).
2. Air-temperature regression (linear/Tmax–Tmin).
3. Persistence + train-only climatology.
4. Optional analytical heat-damping model.

## 6. Validation

Leave-one-network-out primary; leave-station-out blocks; temporal cutoff;
per-depth/season/regime residuals; hourly diurnal metrics for surface
claims; no random row splits; no site-ID memorization in transfer mode.

## 7. Gate

Research: frozen manifest (proposed ≥5 networks / ≥30 stations / ≥1 cycle
or honest shortfall); beats raw model layer on locked holdout (bootstrap
CI ΔMAE < 0; suggested ≥10% relative); bias/RMSE/diurnal report; leakage
audit; reproducibility; non-Egypt limitation stated. Egypt service gate:
multi-depth probes across ≥3 fields/farms, ≥1 season, field-grouped
holdout.

## 8. Contract / uncertainty

Conformal via `uncertainty.py` (n_cal ≥ 30; separate coverage reporting);
`EstimateResult` kind `ml_soil_temperature_estimate`, unit `C`; no
registry write from Arena.

## 9. Blocked result

If ISMN-T coverage/access or depth metadata is insufficient, report
**BLOCKED / DATA_INSUFFICIENT** with the exact missing step; do not train
on model layers and call them measured soil temperature.

## 10. Evidence

See `MODEL_SPECIFICATION.md` §12 and `DATA_READINESS.md` §7.
