# Arena Prompt — `solar-irradiance` (GHI Bias Correction / Downscaling)

Paste-ready Arena prompt. Status: **RESEARCH-ONLY / GATED** — non-Egypt
public-data study against research-grade radiation stations; no PERN DB
writes, no Egypt validation claim, no `model_registry` write.

Companion brief:
`docs/phase11/model_portfolio/models/irradiance/ARENA_BRIEF.md`
(plus `MODEL_SPECIFICATION.md`, `DATA_READINESS.md` in that folder).

---

You are researching `solar-irradiance`, a PERN Phase 11 candidate virtual
sensor: **global horizontal irradiance (GHI) in W/m² at a field point**,
obtained by bias-correcting/downscaling NWP and satellite radiation
products against ground pyranometer measurements. Work only in the
experiment workspace; do not modify `D:\YASEZ_HOME\projects\PERN-Clean\`
or connect to its database. **No synthetic labels; grid/satellite products
are not ground truth.**

## 1. Read first

1. `models/irradiance/MODEL_SPECIFICATION.md` — target, units, lux-proxy
   rejection, gates.
2. `models/irradiance/DATA_READINESS.md` — PERN has 0 radiation rows;
   verified upstream variables.
3. `track-c-full.md` §3.4/§7 and `MASTER_MODEL_PORTFOLIO.md` §4
   (`solar-irradiance` C‡; `uv`/`ppfd` D).

## 2. Identities and traps

- Labels are **pyranometer measurements only** — use BSRN
  (https://bsrn.awi.de/) quality-controlled GHI/DIF/DNI, or another
  documented research network. Record station metadata, QC, time zone
  (BSRN is UTC), and terms. Do not assume an Egypt BSRN station; arid
  desert stations (e.g. North Africa / Middle East / SW USA / Australia)
  are the relevant analogs and all results are **non-Egypt**.
- **AERONET is aerosol/water-vapour data, not GHI truth.** Use AOD/PW as
  features or aerosol diagnostics only.
- Open-Meteo/POWER/CAMS/SARAH radiation values are model/satellite
  products — predictors and baselines, never labels.
- The PERN `vsolar` lux formula is **not** a starting model: there are 0
  lux rows, lux is photopic, and no co-located pyranometer data exists.
- Units: hourly GHI W/m²; daily insolation MJ/m²/day (×11.574 converts a
  daily sum to mean W/m²). Keep GHI/DNI/DIF geometry consistent.

## 3. Step 0 — Access and coverage gate

1. Obtain BSRN-class data for a frozen station set; target **≥10 stations
   with ≥5 arid/desert and ≥1 QC year each** (proposed gate). If the
   accessible set is smaller, report the real count and either proceed as
   an explicitly underpowered pilot or stop with BLOCKED.
2. Extract matching predictors: Open-Meteo forecast/archive GHI and
   components, POWER `ALLSKY_SFC_SW_DWN` daily, clear-sky geometry, cloud,
   RH/T/pressure, aerosol (CAMS/AERONET where available), day-of-year.
3. Freeze a manifest (stations, span, resolution, QC, variable versions,
   extraction code, checksums, exclusions).

## 4. Freeze the experiment

Declare hourly vs daily target, alignment tolerance, daytime policy
(compute 24 h and daytime-only metrics; never let trivial night zeros
dominate), train/calibration/test boundaries, seeds. Grouped splits:
leave-station-out and leave-region/climate-zone-out; temporal holdout on a
later year; calibration disjoint from test. Train-only preprocessing.

## 5. Baselines first (identical splits)

1. Direct NWP GHI (Open-Meteo/ERA5) for hourly; POWER GHI for daily.
2. Clear-sky model + persistence of clearness index.
3. Direct satellite product (CAMS Radiation/McClear/SARAH) if acquired.
4. Zenith-only climatology.

## 6. Candidates and validation

MOS linear/quantile correction (zenith/cloud-stratified) → clearness-index
models → RF/HistGBM under station-blocked validation. Report MAE, RMSE,
bias (W/m² and MJ/m²/day), nRMSE, R²; residuals by zenith, cloud, aerosol/
dust, season, station, climate zone. No station-ID memorization for
ungauged claims; no future forecast slots; no random row splits.

## 7. Acceptance (research gate)

Frozen manifest meeting the scale gate (or honest shortfall); model beats
the best direct product on locked station+time holdout with a paired
bootstrap 95% CI for ΔMAE below 0 and a predeclared practical margin
(suggested ≥5% relative MAE reduction); no climate-zone failure hidden by
pooled scores; leakage audit; one-command reproduction; model card
stating non-Egypt scope, dust-season limitations, and that Egypt
validation requires local pyranometer data.

## 8. Package and honesty

Research report + candidate artifact bundle + model card only. Do not
write `model_registry`, do not deploy, do not claim Egypt accuracy. If the
model cannot beat the direct radiation product, the correct output is
**NO_ADDED_VALUE / do not ship an ML wrapper**. UV and PPFD are not part
of this model; they are separate deterministic-conversion/rejected tracks.
