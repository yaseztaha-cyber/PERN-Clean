# Arena Prompt — `o3-biascorr` (CAMS O3 Grid Bias Correction)

Paste-ready Arena prompt. Stage 3 W5, 2026-12-30.
Companion brief: `docs/phase11/model_portfolio/models/o3-biascorr/ARENA_BRIEF.md`.
Status: **BLOCKED-HANDOFF — Step 0 gate first; if unmet, return the blocked
result and stop.**

---

You are developing **`o3-biascorr`**, a PERN Phase 11 atmospheric virtual
sensor that corrects the **CAMS O3 grid value to station-truth
concentration** for Egypt (grid-scale bias correction). Work only in
`D:\YASEZ_HOME\projects\PERN-Clean\`; the original workspace is read-only.
**No synthetic labels. No grid output used as truth. No `model_registry`
writes unless every acceptance gate passes.**

## Step 0 — Data gate (mandatory)

Read first:

1. `docs/phase11/model_portfolio/models/o3-biascorr/{ARENA_BRIEF,MODEL_SPECIFICATION,DATA_READINESS}.md`.
2. `docs/phase11/data/manifests/o3-manifest-v2.json` + `o3-pairs-v2.jsonl`
   (empty; sha256 `e3b0c442…b855`) and
   `docs/phase11/data/acquisition/O3_DATA_READINESS.md`.
3. `docs/phase11/models/NO2_O3_DEVELOPMENT_PLAN.md` §§3, 5–7.
4. `docs/phase11/track-c-full.md` §3.1 (O3) and §6;
   `docs/phase11/data/acquisition/STATION_ALIGNMENT_SPEC.md`.

You may run **read-only** SELECT probes on `pern_clean_dev`; no writes or
write-ingestion.

Verified dispatch reality (re-check): **0 station-scope O3 rows**, 0 raw and
0 eligible pairs/stations in the v2 manifest; 94 trusted timed CAMS/OM O3
predictor rows (of 228); 106 legacy OpenAQ O3 keys without time/station; 2
physical test rows; **0 radiation/light keys anywhere**; unit caveat
(manifest `ppb` vs stored µg/m³).

**Gate for the spatial bias-correction product: ≥10 distinct eligible
Class A/B stations × ≥20 eligible paired times per station (≥200 pairs),
≥30 distinct days, with day/night coverage (suggest ≥8 pairs each) and a
declared local-time daytime window (primary metric 09:00–18:00 local), plus
≥2 held-out stations with ≥20 test pairs in a later period.** The shared
500-pair/20-station manifest gate is also reported; do not silently select
the weaker threshold. Fewer stations ⇒ station-MOS only, labelled as such.

If the gate is unmet — as it is at dispatch — **STOP and return only a
BLOCKED / DATA_INSUFFICIENT result**: exact verified counts, unit caveat,
failed gate axes, diurnal/radiation blockers, and the exact unblock list
(`DATA_READINESS.md` §5). Do not train on grid-to-grid O3, the 544 grid-plane
rows, the 2 physical test rows, or synthetic photochemical cycles; do not
lower the gate.

## Step 1 — Identity and exclusions (only if the gate passes)

- Grid = **CAMS via Open-Meteo AQ** (`sentinel5p-source.js`), **not**
  TROPOMI; exclude simulated fallback.
- This is **`grid_bias_correction`**, not spatial interpolation and not
  device calibration. Do not pool O3 with NO2.
- Resolve units (ppb/ppm/µg/m³ with T/P conversion) and product averaging
  (hourly vs daily-max-8h) before pairing.
- Exclude simulated/seeded/demo/unknown rows; CAMS is predictor and baseline
  only.

## Step 2 — Freeze dataset and experiment

Authorized manifest snapshot only; snapshot id, pairs sha256, commit, seeds,
reproduction command. Feature schema with inference-time availability.
Radiation: use only an explicitly sourced operational product, or omit and
declare — never fabricate from temperature. Wind direction absent (0 rows):
source or omit. Land-use absent: restrict claims.

## Step 3 — Baselines on identical splits

1. Direct CAMS O3 (`direct_grid`) — strong incumbent.
2. Nearest station O3.
3. IDW O3.
4. Climatology (train-only month×hour normal; optional CAMS-bias
   climatology).

Candidates: hour-stratified linear/quantile calibration → met-conditioned
GBM/RF under spatial-block validation → residual kriging where density
allows. Station-ID features only in a separate station-MOS experiment.

## Step 4 — Validation

- `station_time_holdout` combined spatial+temporal; spatial/coastal blocks;
  whole multi-day photochemical episodes assigned to one side; daytime
  locked subset plus 24 h reporting; no random hourly splits.
- Per-station/class/season/day-night residuals and high-O3-tail bias.
- Leakage audit via `leakage.check_pair_dataset` + manual rules: no future
  CAMS/reanalysis; no daily-aggregate leakage into hourly rows; target
  label excluded from features; no station-ID in spatial model; train-only
  transforms.
- Missing-input masking; explicit degradation.
- Conformal uncertainty (≥30 calibration points, nominal 0.90), calibration
  vs evaluated coverage separate, subgroup/tail coverage.

## Step 5 — Acceptance

1. Gate, unit/averaging audit, manifest checksums.
2. Beats direct CAMS on locked combined holdout (MAE primary; paired
   bootstrap 95% CI ΔMAE < 0; suggested ≥5% margin) **and adds value over
   climatology**; all baselines on identical splits; no subgroup hidden.
3. Leakage audit, robustness, coverage, reproducibility, model card.
4. Failure to beat raw CAMS (or to justify against climatology) ⇒ no ship,
   no register, no claim.

## Step 6 — Package (only if accepted)

Bundle per brief §11; `EstimateResult` with `kind:'ml_estimate'`,
`model_id:'o3-biascorr'`, declared unit. Do not write/promote
`model_registry` rows yourself; the W4 promotion gate owns registration.

## Step 7 — Honesty rules

No invented counts; no synthetic labels or grid-as-truth; no training
metrics as validation; no random splits; no pooled-only reporting; no
unresolved unit conversion or fabricated radiation. A precise BLOCKED result
is success; a model trained on today's zero-label plane is not.
