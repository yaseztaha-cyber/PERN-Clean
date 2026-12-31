# Data Readiness — `solar-irradiance`

Model: `solar-irradiance` (GHI W/m² hourly; daily MJ/m²/day).
Folder token: `irradiance`. Date: 2026-12-30 (Stage 3 W6). Read-only
evidence; no DB writes, no synthetic data.

## BLUF

**`DATA_INSUFFICIENT` for Egypt/PERN; `RESEARCH` on foreign pyranometer
networks.** PERN stores **zero radiation measurements and zero radiation
predictor values**; the four Tier-3 light proxies (`vuv/vsolar/vet/vppfd`)
have **0 `light` rows** and no pyranometer/PAR labels. The defensible ML
path is NWP/satellite GHI → research-grade pyranometer bias correction on
**non-Egypt** BSRN-class stations. A model trained only on a radiation grid
product is reformatting and is rejected.

## 1. Evidence snapshots

| Snapshot | Scope | Result |
|---|---|---|
| Stage-2 report §4 | 1,917 external rows | no radiation source listed; POWER met only |
| Track B §2.2/§3.3 | flattened key enumeration | `light`/solar keys **0** in physical and external planes; POWER rows carry no radiation |
| **W6 DB probes (2026-12-30 21:05Z)** | 1,923 external; 17 sensor; 1,903 device | radiation/light/UV/PAR key scan **0 hits**; `model_registry` 0; `environmental_stations` 0 |
| **W6 live API probes (21:15Z)** | Open-Meteo forecast/archive; POWER | radiation variables exist upstream and were sampled (§3) |

## 2. Label side (ground truth)

| Source | Radiation labels in PERN | Note |
|---|---:|---|
| Pyranometer / PAR / UV sensor rows | **0** | no such keys in any table; no radiation station in registry |
| `light` (lux) rows | **0** | Tier-3 estimators return null without `light`; lux is not a pyranometer anyway |
| BSRN (external) | not ingested | Research-grade GHI/DIF/DNI, 1-min QC, UTC, PANGAEA/FTP; desert/arid stations exist (verify current list; no Egypt station assumed) |
| Egypt Solar Atlas / NREA | not ingested | Climatology/atlas, not an open station time series; licensing to verify |
| AERONET | not ingested | **AOD/precipitable water, not GHI** — feature/atmospheric reference only |

## 3. Predictor side

### 3.1 In PERN today

- **No radiation parameter is persisted.** `external_readings` keys per
  source: POWER = temperature/humidity/wind/precip only; Open-Meteo
  (2 rows) = temp/min/max/precip; CAMS/`sentinel_5p` = pollutants +
  `aerosol_index` (228 rows / 220 timed) but no GHI; WAQI/SC = met temp/hum
  only.
- POWER adapter parameter list (`power-source.js:12`) excludes solar.
- Open-Meteo adapter daily vars (`open-meteo-source.js:13`) exclude
  radiation; the agri runner requests ET0 but not radiation.

### 3.2 Verified available upstream (W6 live probes, 2026-12-30)

- **Open-Meteo forecast** at 30.044/31.236: current
  `shortwave_radiation/direct_radiation/diffuse_radiation` = 0 W/m² at
  21:15Z (night), `uv_index` 0; hourly series 48 h; daily
  `shortwave_radiation_sum` 9.42/11.65 MJ/m² and ET0 1.92/2.08 mm.
- **Open-Meteo archive** for 2024-09-01→07: hourly GHI present
  (first light 7 W/m² at 04:00Z); daily sums 19.77–24.4 MJ/m²; archive
  `uv_index` null (UV is forecast/CAMS-product territory).
- **POWER** `ALLSKY_SFC_SW_DWN` (GHI, **MJ/m²/day**): Cairo point
  2025-09-01→05 = 25.75/25.30/25.41/24.02/24.33; 2026-11-01→05 =
  15.29/16.27/15.74/15.97/14.42. `ALLSKY_SFC_PAR_TOT` (PAR MJ/m²/day):
  2025 values ~10.8–11.5; 2026-11 window `-999` (latency/fill).
- CAMS Radiation Service / McClear / SARAH-E: not integrated; terms and
  acquisition required.

### 3.3 Data-quality caveats

- POWER plane itself: 261 rows but **218/220 dated rows are `-999`
  fills**; any historical met feature work must filter/re-fetch.
- The two agri fields are one effective location; no field-level
  radiation heterogeneity data exists.

## 4. Pairing status

- PERN `(radiation predictor, pyranometer label)` pairs: **0/0**.
- External research pairing (BSRN × Open-Meteo/POWER/CAMS/AERONET) is
  buildable by an Arena session without PERN DB access.

## 5. Missing data (unblock list)

1. Ground GHI labels: BSRN-class external dataset (research) or local
   pyranometer/NREA series (Egypt service).
2. Radiation predictor ingestion for PERN operations (adapter parameter
   additions + persistence; W3/W6-adjacent data work, not this docs wave).
3. Aerosol/ozone/water-vapour features for cloud-poor arid bias
   correction.
4. Declared time base (hourly vs daily) and day/night metric policy.

## 6. What changes the verdict

- Research: frozen BSRN manifest with station-grouped holdout and a model
  beating the direct NWP/satellite GHI product → non-Egypt result.
- Egypt: ≥1 year local pyranometer data (dust-season coverage) and
  field/site-grouped validation. Until then `DATA_INSUFFICIENT` for Egypt;
  no `vsolar` lux ML; no registry row.

## 7. Evidence

W6 Temp probes `w6-soil-rad-probe.js`, `w6-probe2/3.js`,
`w6-ext-probe.js`; `track-b-data.md` §§2.2, 3.3;
`VIRTUAL_SENSOR_INVENTORY.md` §§5–7; `MASTER_MODEL_PORTFOLIO.md` §4 ‡;
code citations in `MODEL_SPECIFICATION.md` §13.
