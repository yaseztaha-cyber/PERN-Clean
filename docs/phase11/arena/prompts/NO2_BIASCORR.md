# Arena Prompt — `no2-biascorr` (CAMS NO2 Grid Bias Correction)

Paste-ready Arena prompt. Stage 3 W5, 2026-12-30.
Companion brief: `docs/phase11/model_portfolio/models/no2-biascorr/ARENA_BRIEF.md`.
Status: **BLOCKED-HANDOFF — Step 0 gate first; if unmet, return the blocked
result and stop.**

---

You are developing **`no2-biascorr`**, a PERN Phase 11 atmospheric virtual
sensor that corrects the **CAMS NO2 grid value to station-truth
concentration** for Egypt (grid-scale bias correction / MOS-style
downscaling). Work only in `D:\YASEZ_HOME\projects\PERN-Clean\`; the original
workspace is read-only. **No synthetic labels. No grid output used as truth.
No `model_registry` writes unless every acceptance gate passes.**

## Step 0 — Data gate (mandatory)

Read first:

1. `docs/phase11/model_portfolio/models/no2-biascorr/{ARENA_BRIEF,MODEL_SPECIFICATION,DATA_READINESS}.md`.
2. `docs/phase11/data/manifests/no2-manifest-v2.json` + `no2-pairs-v2.jsonl`
   (empty; sha256 `e3b0c442…b855`) and
   `docs/phase11/data/acquisition/NO2_DATA_READINESS.md`.
3. `docs/phase11/models/NO2_O3_DEVELOPMENT_PLAN.md` §§3–4, 6–7.
4. `docs/phase11/track-c-full.md` §3.1 (NO2) and §6;
   `docs/phase11/data/acquisition/STATION_ALIGNMENT_SPEC.md`.

You may run **read-only** SELECT probes on `pern_clean_dev`; no writes or
write-ingestion.

Verified dispatch reality (re-check): **0 station-scope NO2 rows**, 0 raw
and 0 eligible pairs/stations in the v2 manifest; 94 trusted timed CAMS/OM
NO2 predictor rows (of 228); 106 legacy OpenAQ NO2 keys without
time/station; 2 physical test rows that are not a reference series. Note the
unit caveat: manifest config `ppb` vs stored CAMS leaves `µg/m³`.

**Gate for the spatial bias-correction product: ≥10 distinct eligible
Class A/B stations × ≥20 eligible paired times per station (≥200 pairs),
≥30 distinct days, traffic-peak coverage, declared units and averaging, and
≥2 held-out stations with ≥20 test pairs in a later period.** The shared
manifest gate (500 pairs / 20 stations) also appears in the readiness
artifact; report both and do not silently pick the weaker one. With fewer
stations, only station-specific MOS is allowed and must be labelled as such.

If the gate is unmet — as it is at dispatch — **STOP and return only a
BLOCKED / DATA_INSUFFICIENT result**: exact verified counts, the unit
mismatch, failed gate axes, and the exact unblock list
(`DATA_READINESS.md` §5). Do not train on grid-to-grid NO2, the 544 grid-plane
rows, the 2 physical test rows, MQ-135 proxy data, or synthetic traffic; do
not lower the gate.

## Step 1 — Identity and exclusions (only if the gate passes)

- Grid = **CAMS via Open-Meteo AQ** (`sentinel5p-source.js`), **not**
  TROPOMI; exclude simulated fallback.
- This is **`grid_bias_correction`**, not spatial neighbor interpolation and
  not MQ-device `sensor_calibration`. Do not pool NO2 with O3.
- Resolve units (ppb/ppm/µg/m³ with T/P conversion and declared per-value
  units) and averaging (hourly vs regulatory means) before pairing.
- Exclude simulated/seeded/demo/unknown-provenance rows; CAMS is predictor
  and baseline only.

## Step 2 — Freeze dataset and experiment

Authorized manifest snapshot only; record snapshot id, pairs sha256, commit,
seeds, reproduction command. Feature schema with inference-time
availability. `wind_direction` absent (0 rows): source or omit. Road/land-use
covariates absent: state that the model then learns broad urban/rural bias
only.

## Step 3 — Baselines on identical splits

1. Direct CAMS NO2 (`direct_grid`) — must be beaten.
2. Nearest station NO2.
3. IDW NO2.
4. Climatology (train-only month×hour×day-type normal; optional train-only
   CAMS-bias climatology).

Candidates: linear/quantile per-station/regional calibration →
meteorology-conditioned GBM/RF under spatial-block validation → residual
kriging only where density supports it. Station-ID features are allowed only
inside a separately labelled station-MOS experiment.

## Step 4 — Validation

- `station_time_holdout` combined spatial+temporal; city/spatial blocks;
  temporal-only MOS reported separately; no random time splits.
- Per-station, site-class (traffic/urban background/industrial/rural),
  hour-of-day, weekday/weekend, and season residuals; peak-hour MAE.
- Leakage audit via `leakage.check_pair_dataset` + manual rules (no future
  CAMS; target label never a feature; no station-ID in spatial model;
  train-only transforms).
- Missing-input masking; explicit degradation.
- Conformal uncertainty (≥30 calibration points, nominal 0.90), calibration
  vs evaluated coverage separate, subgroup coverage.

## Step 5 — Acceptance

1. Gate, unit/averaging audit, manifest checksums.
2. Beats direct CAMS on locked combined holdout (MAE primary; paired
   bootstrap 95% CI ΔMAE < 0; suggested ≥5% margin); all baselines on
   identical splits; no subgroup hidden by pooling.
3. Leakage audit, robustness, coverage, reproducibility, model card.
4. Failure to beat raw CAMS ⇒ no ship/register/claim.

## Step 6 — Package (only if accepted)

Bundle per brief §11; `EstimateResult` with `kind:'ml_estimate'`,
`model_id:'no2-biascorr'`, declared unit. Do not write/promote
`model_registry` rows yourself; the W4 promotion gate owns registration.

## Step 7 — Honesty rules

No invented counts; no synthetic labels or grid-as-truth; no training
metrics as validation; no random splits; no pooled-only reporting; no
unresolved unit conversion hidden. A precise BLOCKED result is success; a
model trained on today's zero-label plane is not.
