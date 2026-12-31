# Arena Prompt — `soil-temp` (Depth-Specified Soil Temperature)

Paste-ready Arena prompt. Status: **RESEARCH-ONLY / GATED** — non-Egypt
public-data study; no PERN DB writes, no Egypt validation claim, no
`model_registry` write.

Companion brief:
`docs/phase11/model_portfolio/models/soil-temp/ARENA_BRIEF.md`
(plus `MODEL_SPECIFICATION.md`, `DATA_READINESS.md`).

---

You are researching `soil-temp`, a PERN Phase 11 candidate virtual sensor:
a **depth-specified soil temperature in °C at a field point without a soil
probe**, obtained by bias-correcting and depth-transferring model soil
temperature layers with air temperature, energy, moisture, and soil
properties. Work only in the experiment workspace; do not modify
`D:\YASEZ_HOME\projects\PERN-Clean\` or connect to its database. **No
synthetic labels; model layers are not ground truth.**

## 1. Read first

1. `models/soil-temp/MODEL_SPECIFICATION.md` — target depth, duplication
   warning, gates.
2. `models/soil-temp/DATA_READINESS.md` — PERN counts and verified API
   variable names.
3. `track-c-full.md` §3.2 (soil temperature), §6; references R4 (ERA5-Land),
   R6 (ISMN).

## 2. Identities and traps

- Labels are **in-situ soil temperature only** (ISMN networks that report
  the variable; verify per network). ERA5-Land/Open-Meteo soil layers are
  model products — baselines/predictors, never truth.
- **Air temperature is not soil temperature.** PERN's existing °C findings
  are air-temperature rules; do not use them as soil labels.
- Depth support differs: Open-Meteo forecast `soil_temperature_0cm` and
  `6/18/54cm`; archive `soil_temperature_0_to_7cm` / `7_to_28cm` (the
  `0cm` name is null in the archive API); probes at 5/10/20/30 cm. Declare
  a depth-matching/layer-averaging/multi-depth rule before pairing.
- No Egypt ISMN network exists (list verified 2026-12-30). Use arid/
  irrigated analogs (KHOREZM-UZ, WIT-PK, SD_DEM-SD, AMMA-CATCH, ROMPS,
  TAHMO, SCAN/USCRN, OZNET, REMEDHUS) and label all results non-Egypt.

## 3. Step 0 — Access and coverage gate

Obtain ISMN soil-temperature data under its terms; record version,
networks, stations, depths, span, QC flags, variable availability,
redistribution constraints. Extract predictors at station-times from
public sources: depth-matched ERA5-Land/Open-Meteo archive soil T, air
T/Tmax/Tmin, shortwave radiation (archive GHI verified available),
moisture layers, antecedent precip/ET, SoilGrids texture/BD/SOC, NDVI or
documented omission, hour/day-of-year. If access/depth metadata is
insufficient, stop and report **BLOCKED / DATA_INSUFFICIENT**.

## 4. Freeze the experiment

Declare target depth(s), hourly vs daily time base, alignment tolerance,
QC, train/calibration/test boundaries, seeds. Splits are grouped:
leave-one-network-out primary, leave-station-out spatial blocks, temporal
cutoff; calibration disjoint from test. All fitting/imputation on train.

## 5. Baselines first (identical splits)

1. Raw depth-matched model soil temperature (incumbent).
2. Air-temperature regression (linear / Tmax–Tmin).
3. Persistence and train-only climatology.
4. Optional analytical heat-damping baseline.

## 6. Candidates and validation

Linear/quantile bias + depth correction → GAM/ridge with energy/moisture/
texture/cover → RF/HistGBM only under grouped validation. Report MAE,
RMSE, bias (°C), min/max and diurnal-phase error for hourly surface
targets; residuals per network/station/depth/season/irrigation regime.
No station/network ID features in transfer mode; no future reanalysis;
no random splits.

## 7. Acceptance (research gate)

Frozen manifest (proposed ≥5 networks / ≥30 stations / ≥1 annual cycle,
or report the shortfall and stop); model beats the depth-matched raw model
baseline on locked grouped holdout (paired bootstrap 95% CI of ΔMAE < 0;
suggested ≥10% relative improvement); leakage audit; reproducible
code+seeds; model card states non-Egypt scope, depth support, and
limitations (irrigation cooling, residue/mulch, shallow groundwater,
salinity).

## 8. Package and honesty

Produce a research report + candidate artifact bundle and model card. Do
not write `model_registry`, do not deploy, do not claim Egypt validation.
"BLOCKED / DATA_INSUFFICIENT" with exact missing prerequisites is a
correct outcome; a wrapper that merely re-serves the model layer is not an
ML sensor and must be reported as such.
