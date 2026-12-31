# Arena Brief — `solar-irradiance` (GHI Bias Correction / Downscaling)

Folder token `irradiance`. Companion to `MODEL_SPECIFICATION.md` /
`DATA_READINESS.md`. Date: 2026-12-30 (Stage 3 W6).

## Status: **RESEARCH-ONLY / EGYPT DATA_INSUFFICIENT**

PERN has no radiation variable and no pyranometer labels. Arena work is
limited to a public-data, non-Egypt MOS/bias-correction study against
research-grade radiation stations. No PERN DB writes, no registry row, no
Egypt validation claim. A model trained only on a radiation grid product
is reformatting and must not be presented as ML skill.

## 1. Identity

- `model_id` **`solar-irradiance`** · folder `models/irradiance/`.
- Target: **GHI W/m² hourly** (daily MJ/m²/day fallback); DNI/DIF
  secondary. Type `grid_bias_correction` / MOS. W1 class C‡, P7.
- The existing `vsolar` is a **lux × 0.0079 efficacy proxy** with 0 lux
  rows and `D_unsupported_proxy` status — not the basis of this model.

## 2. Real PERN data (2026-12-30)

- 0 radiation/light/UV/PAR keys in 1,923 external + 1,903 device + 17
  sensor rows; 0 pyranometer stations.
- Upstream verified available but not ingested: Open-Meteo GHI/direct/
  diffuse + daily sum (archive history too); POWER
  `ALLSKY_SFC_SW_DWN` / `ALLSKY_SFC_PAR_TOT`; CAMS radiation not
  integrated; stored CAMS AOD-like `aerosol_index` (228 rows).
- POWER met plane has the `-999` fill caveat (218/261 dated rows).

## 3. Label and product rules

- **Labels:** BSRN pyranometer GHI/DIF/DNI (QC, UTC) — primary; other
  research networks acceptable with provenance. Egypt atlas data is
  climatology, not labels.
- **AERONET** supplies AOD/precipitable-water features, **not** GHI truth.
- Open-Meteo/POWER/CAMS/SARAH values are predictors/baselines, never
  labels.
- Night zeros are trivial: report daytime-only metrics.

## 4. Dataset and features

- Freeze a station manifest: stations (climate zone, arid/desert flag),
  span ≥1 year, resolution, QC, variables, extraction versions, checksums.
- Features: NWP GHI + components, clear-sky geometry/GHI, cloud, aerosol
  (CAMS/AERONET), RH/T/pressure/ozone where available, day-of-year.
- Banned: station ID in transfer mode, future slots beyond the corrected
  forecast lead, grid product as label, simulated rows.

## 5. Baselines (identical splits)

1. Direct NWP GHI (hourly) / POWER GHI (daily) — incumbents.
2. Clear-sky + persistence of clearness index.
3. Direct satellite product (CAMS/SARAH) if acquired.
4. Zenith-only climatology.

## 6. Validation

Leave-station-out and leave-region/climate-zone-out blocks; temporal
holdout (later year); hourly + daily metrics; daytime-only; residuals by
solar zenith, cloud, aerosol/dust, season. Arid/desert stations weighted
for Egypt relevance but results labelled non-Egypt. No random row splits.

## 7. Gate

Research: frozen BSRN-class manifest (proposed ≥10 stations, ≥5 arid,
≥1 QC year each — or honest shortfall and stop); model beats best direct
product on locked holdout (bootstrap CI ΔMAE < 0; suggested ≥5% relative);
RMSE/bias/nRMSE/R² with n/stations/span; leakage audit; reproducibility;
non-Egypt limitation. Egypt service: ≥1 year local pyranometer data
covering dust season + site-grouped validation.

## 8. Contract / uncertainty

Conformal intervals (`uncertainty.py`, n_cal ≥ 30, separate coverage
reporting); proposed `EstimateResult` kind
`ml_solar_irradiance_estimate`, unit `W/m2`; no Arena registry write.

## 9. Related rejected tracks

`uv` and `ppfd` are rejected as **independent** ML targets (deterministic
spectral derivatives / direct products; see their MODEL_SPECIFICATION
files). This brief is broadband GHI only; any UV/PAR output is a later
deterministic conversion from validated GHI, not a separate ML claim.

## 10. Blocked result

If station data cannot be obtained or the model cannot beat the direct
product, report **BLOCKED / NO_ADDED_VALUE** with evidence; do not ship a
grid relay under an ML label.

## 11. Evidence

`MODEL_SPECIFICATION.md` §13; `DATA_READINESS.md` §7; Track C; W6 Temp
probes.
