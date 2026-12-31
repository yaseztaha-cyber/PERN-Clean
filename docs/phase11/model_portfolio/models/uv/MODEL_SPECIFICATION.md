# Model Specification — `uv` (UV Index / Erythemal UV)

Portfolio: Phase 11 Stage 3 W6 — Soil/Land/Agriculture/Radiation ML briefs.
Date: 2026-12-30. Scope: `D:\YASEZ_HOME\projects\PERN-Clean\` only.
DOCS-ONLY: no code, artifact, or DB row created; the original protected
workspace is read-only.

> **Status: `REJECTED AS AN INDEPENDENT ML TARGET` — W1 feasibility class
> `D` (`MASTER_MODEL_PORTFOLIO.md` §1 rejected list, §4 `uv` row). Data
> status: `DATA_INSUFFICIENT` (0 UV labels / 0 lux rows). No Arena prompt
> is issued.** UV is a deterministic spectral derivative of
> solar geometry and atmospheric attenuation, and operational UV products
> already exist. The PERN `vuv` lux proxy has **0 input rows and no UV
> labels**. The correct path is an external UV product or a formula
> conversion from validated irradiance + ozone/zenith — not a learned
> sensor.

## 1. Identity card

| Field | Value |
|---|---|
| Candidate id | **`uv`** (spawn label `uv-index`; existing frontend sensor `vuv`) |
| Folder | `model_portfolio/models/uv/` |
| Target | **UV Index** (dimensionless, WHO 1–11+ scale) or erythemally weighted UV irradiance (**mW/m²**) / UV dose (J/m²) |
| Model type (proposed by W1) | `nowcast_estimation` — rejected as ML |
| Existing implementation | `tier3.ts:5-21`: `UV = clamp(lux × 0.005, 0, 20)` with optional temp weight; self-labelled "application-defined linear proxy (not a validated standard)"; `status.ts:361-369` classifies it `D_unsupported_proxy` |
| Arena prompt | **None** |
| `model_registry` rows | **0** (verified 2026-12-30) |

## 2. Why an independent ML UV sensor is not defensible now

1. **The input signal cannot identify UV.** Lux is photopic illuminance
   weighted near 555 nm; UV is <400 nm and governed by ozone absorption,
   Rayleigh scattering, aerosol, cloud, and solar zenith. A single
   `lux × 0.005` factor has no physical transfer across zenith, ozone
   season, cloud, or aerosol — and there are **0 lux rows** anyway (W6 key
   scan; Track B: `light` key absent from every plane).
2. **No UV reference labels.** PERN has no UV radiometer rows, no UV
   station in `environmental_stations` (0 rows), and no UV parameter in
   `external_readings` (1,923 rows scanned).
3. **The quantity is already an operational product.** Open-Meteo forecast
   serves `uv_index` (verified live at 30.044/31.236 on 2026-12-30:
   current/hourly `uv_index` present, 0 at night); CAMS provides UV
   index/dose products. Relaying such a product is `external`, not ML.
4. **An ML model would be circular or constant.** With no local labels it
   could only emulate the Open-Meteo/CAMS UV product or fit a smooth
   geometry function — both are better expressed as the product or a
   deterministic formula. W1 rationale: *deterministic spectral derivative
   of irradiance + zenith/ozone; use external UV product / conversion
   formulas.*
5. **Missing key predictor:** total-column ozone is not ingested (surface
   `o3` is a different quantity and must not be used as column ozone).

## 3. Real PERN data

- `vuv` estimator exists but returns `null` without `light`; **0 light/lux
  rows** in `sensor_readings` (17), `device_readings` (1,903),
  `external_readings` (1,923).
- No UV key in any external source (OpenAQ/WAQI/CAMS-AQ/POWER/OM/SC).
- Open-Meteo **forecast** `uv_index` is API-available (not requested by
  `open-meteo-source.js`, whose daily vars are temp/precip only);
  Open-Meteo **archive** `uv_index` returned all-null with undefined unit
  in the W6 probe (2024-09 window) — historical UV needs CAMS/other
  archive, not the OM archive endpoint.
- The stored `sentinel_5p` plane is CAMS **air-quality** (pollutants +
  `aerosol_index`), not the CAMS UV service.

## 4. External reference options

| Source | Role |
|---|---|
| Open-Meteo `uv_index` forecast | Direct external product (easiest ingestion; forecast-only history via this endpoint) |
| CAMS UV index / erythemal dose (Copernicus Atmosphere Monitoring Service) | Authoritative model product with archive |
| USDA UV-B Monitoring and Research Program (UVMRP) / European UV Database / WMO GAW UV stations | Ground UV radiometer labels for any future calibration study (foreign; no Egypt validation assumed) |
| AERONET | Aerosol optical depth / ozone-related atmospheric context; not a UV-index label source |
| WHO/WMO UV Index standard | Bands and messaging (the estimator already cites WHO bands) |

Public foreign UV data may support non-Egypt methodological research with
transferability limits; it is never Egypt validation.

## 5. What a defensible future path looks like

- **Product path (no ML):** ingest Open-Meteo/CAMS UV index with
  provenance `external_model`, present as an external product, not a PERN
  virtual sensor.
- **Formula path (no ML):** if validated GHI and total ozone are
  available, use a published clear-sky/attenuation UV formula; label it a
  derived estimate with uncertainty.
- **Sensor-calibration path (ML only with hardware):** deploy a UV
  radiometer (the estimator names VEML6075/GUVA-S12SD-class parts),
  collect co-located UV + lux + GHI + ozone over seasons, then fit a
  **device calibration** — a different task (`sensor_calibration`) with
  co-located pairs, not a field UV model from weather alone.

## 6. Features a future calibration would use

Co-located lux and UV radiometer readings, GHI, solar zenith, total ozone
column, cloud, aerosol/AOD, altitude, surface albedo. None of the
measurement pair exists today.

## 7. Baselines (if a labelled dataset ever exists)

Direct Open-Meteo/CAMS UV product; clear-sky UV formula; persistence;
then a calibrated regression only if it beats the product on held-out
stations/devices.

## 8. Validation grouped by site

Any future study holds out whole UV stations/devices and time periods;
reports by zenith/ozone/cloud/aerosol regime; foreign stations are not
Egypt validation. Today there is nothing to validate.

## 9. Gate / re-entry

Reopen as **C research** only if (a) a UV sensor campaign produces
co-located lux/GHI/UV labels across seasons, or (b) a formally scoped
foreign UV-network study is approved with its own manifest. Otherwise
keep `vuv` as the labelled, non-validated proxy (or disable it), ingest
the external UV product if the feature is needed, and **do not create an
ML model or Arena prompt**.

## 10. Evidence

- W6 DB/key probes (Temp, SELECT-only, 2026-12-30): 0 light/UV keys;
  Open-Meteo live UV probe.
- `pern-frontend/src/lib/virtual-sensor-estimators/tier3.ts:5-21`,
  `status.ts:361-369`, `metadata.ts:78-81`, `index.ts:77`.
- `VIRTUAL_SENSOR_INVENTORY.md` §§2, 6, 7 (UV/solar D — CAMS product).
- `track-c-full.md` §3.4/§7.
- `MASTER_MODEL_PORTFOLIO.md` §1 rejected list, §4 `uv` D row.
