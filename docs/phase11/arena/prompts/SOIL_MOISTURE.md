# Arena Prompt — `soil-moisture` (Field-Scale Volumetric Soil Moisture)

Paste-ready prompt for an Arena (or equivalent external) development session.
Status: **RESEARCH-ONLY / GATED.** This is a non-Egypt public-data
transferability study. PERN has no measured soil-moisture labels and no
Egypt in-situ network; this prompt does **not** authorize an Egypt validation
claim, a PERN deployment, or a `model_registry` write.

Companion brief:
`docs/phase11/model_portfolio/models/soil-moisture/ARENA_BRIEF.md`
(and `MODEL_SPECIFICATION.md`, `DATA_READINESS.md` in that folder).

---

You are researching `soil-moisture`, a PERN Phase 11 candidate virtual
sensor: a **depth-specified volumetric soil water content θ in m³/m³ at a
field point without a probe**, produced by fusing model/satellite moisture
fields with antecedent weather, soil texture, and vegetation. Work
read-only against public data and write only the experiment workspace you
are given; do not modify `D:\YASEZ_HOME\projects\PERN-Clean\` and do not
connect to its database. **No synthetic labels. Model products are not
ground truth.**

## 1. Read first, in order

1. `docs/phase11/model_portfolio/models/soil-moisture/MODEL_SPECIFICATION.md`
   — target/depth, circularity rules, gates, contract.
2. `docs/phase11/model_portfolio/models/soil-moisture/DATA_READINESS.md`
   — the real PERN counts and the external-data plan.
3. `docs/phase11/track-c-full.md` §3.2 (soil moisture), §6 (validation),
   references R4 (ERA5-Land), R6 (ISMN), R7 (SMAP).
4. `docs/phase11/VIRTUAL_SENSOR_INVENTORY.md` §§5, 7, 9 — why WaPOR/ERA5
   cannot be labels for measured θ.

## 2. Non-negotiable identities

- **Labels are in-situ only:** ISMN station observations (probe or
  gravimetric) with quality flags and depth metadata. WaPOR RSM, SMAP,
  ERA5-Land, Open-Meteo soil moisture, and PERN assessment-JSON values are
  **model/retrieval outputs** — predictors or baselines, never truth for a
  "measured soil moisture" claim. Training on them as labels is prohibited
  circular distillation.
- **Units/depth:** θ in m³/m³. Declare the target depth (primary 0–10 cm).
  Handle support differences explicitly: Open-Meteo forecast 0–1 cm and
  1–3/3–9/9–27/27–81 cm; ERA5-Land/Open-Meteo archive 0–7 and 7–28 cm;
  SMAP ~0–5 cm skin; common probes 5/10/20/30 cm; WaPOR RSM is a relative
  root-zone index in **%/fraction (verify scale)**. Never compare mismatched
  depths silently.
- **Geography:** the ISMN network list (verified 2026-12-30) has **no Egypt
  network**. Use arid/irrigated analog networks (e.g. KHOREZM-UZ,
  WIT-Network-PK, SD_DEM-SD, AMMA-CATCH, ROMPS, TAHMO, SCAN/USCRN, OZNET,
  REMEDHUS). Every report must state these are **non-Egypt** results and
  must not be presented as Egypt validation.

## 3. Step 0 — Verify access and coverage before modeling

1. Obtain ISMN data under its terms; record download date, version,
   networks, stations, depths, time span, quality-flag policy, and
   redistribution constraints. If access cannot be completed, stop and
   report **BLOCKED / DATA_INSUFFICIENT** with the exact missing step.
2. For each chosen station, extract predictors from public sources for the
   same timestamps: depth-matched ERA5-Land/Open-Meteo archive moisture and
   temperature, precipitation, RH, wind, ET0; optionally SMAP; SoilGrids
   sand/silt/clay/BD/SOC/CEC and `wv0010`/`wv1500`; NDVI from a public
   archive (or document omission); antecedent precip/ET sums.
3. Build a frozen manifest (CSV/JSON + checksum) with n rows, n stations,
   n networks, depth distribution, date range, missingness, exclusions,
   units, and the exact extraction code/version. Do not invent coverage.

## 4. Step 1 — Freeze the experiment

- Declare target depth(s), time base (daily mean recommended), alignment
  tolerance, QC rules, train/calibration/test split, and random seeds.
- Splits are **grouped**, never random rows:
  - primary **leave-one-network-out (LONO)**;
  - within remaining networks, leave-station-out spatial blocks;
  - temporal cutoff (train earlier years, test a later year/season);
  - calibration split disjoint from test for conformal intervals.
- Fit all scalers/imputers/climatology/hyperparameters on train only.

## 5. Step 2 — Baselines first (identical splits)

Report in order, on the same held-out station-times:

1. **Raw depth-matched model moisture** (ERA5-Land/Open-Meteo nearest
   cell/layer) — the incumbent to beat.
2. **SMAP** nearest-cell (if extracted).
3. **Persistence** and **train-only climatology**.
4. **SoilGrids pedotransfer** bounds/estimate (`wv0010`/`wv1500`, texture).
5. WaPOR-style relative product only as anomaly/rank comparison, never as
   absolute θ.

## 6. Step 3 — Candidate methods (complexity earned)

Linear/quantile depth+bias correction → texture/antecedent GAM or ridge →
Random Forest/HistGradientBoosting **only under grouped validation** →
temporal models only if multi-season volume justifies. No station/network ID
features in transfer mode; no future reanalysis values; no target lags at
held-out sites for the ungauged claim (a separate site-specific mode may use
lags and must be labelled as such).

## 7. Step 4 — Metrics, residuals, uncertainty

- Primary **MAE, RMSE, bias (m³/m³)**; secondary unbiased RMSE, Pearson and
  anomaly correlation; report n pairs, n stations, n networks, span.
- Residual tables/plots per network, station, depth, season, irrigation
  regime (where metadata exists), and vs texture/aridity. Pooled-only
  numbers are rejected.
- Conformal intervals only with n_cal ≥ 30; report calibration coverage
  and evaluated holdout coverage separately; discuss exchangeability
  failure under network shift.
- Leakage audit written down: no product-as-label, no future data, no split
  leakage, no ID memorization, train-only preprocessing.

## 8. Step 5 — Acceptance (research gate)

All required:

1. Frozen manifest meeting the proposed scale (**≥5 networks, ≥30 stations,
   ≥1 annual cycle per network** — or report the shortfall and stop).
2. Model beats the depth-matched raw model baseline on locked LONO/
   station+time holdout: paired bootstrap 95% CI for
   `MAE_model − MAE_baseline` entirely below 0, with a predeclared
   practical margin (suggested ≥5% relative MAE reduction).
3. No entire network/depth/regime fails silently; failures reported.
4. Reproducible end-to-end from the manifest (code + seeds + command).
5. Model card states: non-Egypt transfer study; exact networks/regimes;
   depth support; product baselines; limitations for irrigated Nile soils,
   salinity, shallow groundwater, and irrigation-event absence.

## 9. Step 6 — Package (research artifact only)

Deliver a report + candidate artifact bundle (model, feature schema,
preprocessing, eval report, dataset manifest reference, model card). Do
**not** write to PERN's `model_registry`, do not claim deployment, and do
not present foreign metrics as Egypt accuracy. Any PERN integration is a
later W8 task gated on Egypt probe labels (brief §11).

## 10. Honesty rules (violations void the run)

- No fabricated station counts, pairs, or Egypt coverage; every number
  traces to the frozen manifest or a cited probe.
- No synthetic labels; no model product relabelled as measured truth.
- No random splits on autocorrelated series; no pooled-only reporting.
- "BLOCKED / DATA_INSUFFICIENT" with exact missing prerequisites is a
  correct outcome; a model trained on ERA5/WaPOR/SMAP and called measured
  soil moisture is not.
