# Data Readiness — `soil-temp`

Model: `soil-temp` (soil temperature °C at a declared depth).
Date: 2026-12-30 (Stage 3 W6). Read-only evidence; no DB writes, no
synthetic data.

## BLUF

**`DATA_INSUFFICIENT` for Egypt/PERN; `RESEARCH` on foreign ISMN soil
temperature.** PERN stores **no soil-temperature observations and no
persisted soil-temperature series**. The Open-Meteo 0 cm layer is fetched
live during assessment generation and used for a completeness check, but
only **air** temperature reaches findings/evidence. Model soil temperature
(Open-Meteo/ERA5-Land) is a predictor/baseline, not ground truth.

## 1. Evidence snapshots

| Snapshot | Scope | Result |
|---|---|---|
| Stage-2 report §4 | DB totals | 1,917 external; agri plane counts |
| Track B (2026-12-29) | key enumeration | no soil probe keys; 13 tmp+hum physical rows (air) |
| **W6 DB probes (2026-12-30 21:05Z)** | 1,923 external; 17 sensor; 1,903 device; 88 assessments | no soil-T key; 56 °C findings are **air** temp; `model_registry` 0 |
| **W6 live API probes (21:15Z)** | Open-Meteo forecast + archive | soil variables/names/units/history verified |

## 2. Label side (measured soil temperature)

| Source | Soil-T rows | Note |
|---|---:|---|
| `sensor_readings` / `device_readings` | **0** | only air `tmp`/`hum`; no `soil_temp`/probe key |
| Active field-device assignments | **0** | 2 assignment rows both `unassigned` within seconds; no coords |
| Lab/soil tables | **0** | no such table among 71 public tables |
| Assessment findings °C | 56 `temp_outside` + 14 `temp_favorable` | **Air** `temperature_2m` (`agri-assessment.js:183`); not soil |
| ISMN (external) | networks vary in soil-T reporting | **No Egypt network** (network list fetched 2026-12-30); verify per-network variable availability before freezing a dataset |

## 3. Predictor side (model products, not labels)

- **Open-Meteo forecast** (verified live at 30.044/31.236, 2026-12-30):
  current `soil_temperature_0cm` **11.7 °C**; hourly `0/6/18/54 cm`
  (00Z values 12.5/13.8/16.5/18.2 °C — depth gradient). The agri runner
  requests only `soil_temperature_0cm` and keeps the hourly array in memory.
- **Open-Meteo archive** (verified 2024-09-01→03):
  `soil_temperature_0_to_7cm` 29.2–31 °C and `7_to_28cm` ~35 °C, 72/72 h
  non-null. Archive does **not** resolve `soil_temperature_0cm` (null,
  unit undefined) — backfill must use `0_to_7cm` / `7_to_28cm` names.
- **ERA5-Land** native layers (0–7/7–28/28–100/100–289 cm) via CDS — not
  ingested.
- Air temperature: POWER 261 rows but **218 dated rows are `-999` fills**
  (only ~41 real, mostly undated); Open-Meteo adapter stores daily
  temp/min/max/precip (2 external rows); physical air tmp 13 events.
- Energy/moisture context: shortwave radiation and ET0 are API-available
  but **not persisted** (see `solar-irradiance` readiness); WaPOR RSM 4
  rows with unit/scale caveat; SoilGrids texture/BD/SOC live.

## 4. Pairing / grouping

- Measured-label pairs in PERN: **0**.
- Field grouping: 2 field ids, **one effective location** (identical WaPOR
  stats; polygons near 30.0 N/31.0 E; areas ~10.7 kha implausible).
- External ISMN-T pairing is buildable by an Arena session; grouped
  network/station splits are the validation design.

## 5. Missing data (unblock list)

1. In-situ multi-depth soil-temperature labels (Egypt) or frozen ISMN-T
   dataset (research).
2. Persisted model soil-T history (today ephemeral; archive backfill
   possible with correct depth names).
3. Radiation and irrigation predictors for the energy balance.
4. Field metadata and genuinely distinct field locations.
5. Clean POWER air-temperature history (`-999`).

## 6. What changes the verdict

- Research: frozen ISMN-T manifest with depth metadata + grouped holdout
  beating the depth-matched raw model layer → non-Egypt research result.
- Egypt service: probe campaign + field-grouped validation. Until then no
  training on PERN rows, no registry row, no Egypt accuracy claim.

## 7. Evidence

W6 Temp probes (`w6-soil-rad-probe.js`, `w6-probe2..4.js`,
`w6-ext-probe*.js`); `track-c-full.md` §3.2; `track-b-data.md`;
`MASTER_MODEL_PORTFOLIO.md` §4; code citations in `MODEL_SPECIFICATION.md`
§12.
