# Arena Prompt — `co-est` (CAMS CO Grid-to-Point Estimation)

Paste-ready Arena prompt. Stage 3 W5, 2026-12-30.
Companion brief: `docs/phase11/model_portfolio/models/co-est/ARENA_BRIEF.md`.
Status: **BLOCKED-HANDOFF — Step 0 gate first; if unmet, return the blocked
result and stop.**

---

You are developing **`co-est`**, a PERN Phase 11 atmospheric virtual sensor
that estimates **carbon monoxide concentration at Egyptian points by
bias-correcting/downscaling the CAMS CO grid field**. Work only in
`D:\YASEZ_HOME\projects\PERN-Clean\`; the original workspace is read-only.
**No synthetic labels. No grid output used as truth. No `model_registry`
writes unless every acceptance gate passes.**

## Step 0 — Data gate (mandatory)

Read first:

1. `docs/phase11/model_portfolio/models/co-est/{ARENA_BRIEF,MODEL_SPECIFICATION,DATA_READINESS}.md`.
2. `docs/phase11/track-c-full.md` §3.1 (CO) and §4–6;
   `docs/phase11/VIRTUAL_SENSOR_INVENTORY.md` §7 (the separate MQ "CO station
   ML" item is sensor calibration, not this model).
3. `docs/phase11/track-b-data.md` §§2.1–2.2 (0 physical `co`; 448 grid-plane
   CO rows); `docs/phase11/PHASE_11_STAGE_2_REPORT.md` §4.
4. `docs/phase11/data/acquisition/STATION_ALIGNMENT_SPEC.md` (alignment
   pattern; note no CO config/manifest exists yet).

You may run **read-only** SELECT probes on `pern_clean_dev`; no writes or
write-ingestion.

Verified dispatch reality (re-check): **0 station-scope CO labels**, no CO
manifest, 0 physical `co` rows, 0 canonical MQ pairs; 94 trusted timed
CAMS/OM CO predictor rows (of 228); waqi 114 and OpenAQ legacy 106 untimed
grid/regional rows; the `cams` adapter maps no CO.

**Gate for the spatial bias-correction product: ≥10 distinct eligible
Class A/B stations × ≥20 eligible paired times per station (≥200 pairs),
≥30 distinct days, ≥2 held-out stations with ≥20 later test pairs, with
background and near-source class coverage or an explicit background-only
scope; declared units (ppm↔µg/m³ audit) and averaging.** The shared
500-pair/20-station manifest gate is also reported. Fewer stations ⇒
station-MOS only, labelled separately.

If the gate is unmet — as it is at dispatch — **STOP and return only a
BLOCKED / DATA_INSUFFICIENT result**: exact verified counts, the missing CO
manifest, unit caveat, failed gate axes, and exact unblock list
(`DATA_READINESS.md` §4). Do not train on grid-to-grid CO, the 448 grid-plane
rows, MQ-135/MQ-7 proxy data, quarantined FIRMS events as CO truth, or
synthetic combustion; do not lower the gate.

## Step 1 — Identity and exclusions (only if the gate passes)

- Grid = **CAMS via Open-Meteo AQ** (`carbon_monoxide`), **not** TROPOMI;
  the `cams` adapter has no CO mapping; exclude simulated fallback.
- This is **`grid_bias_correction` / grid-to-point estimation**, not
  neighbor-driven spatial interpolation and **not** MQ-device
  `sensor_calibration`.
- Resolve units (OpenAQ CO may be ppm; convert with T/P and CO molar mass)
  and averaging before pairing.
- Exclude simulated/seeded/demo/unknown rows; CAMS is predictor and baseline
  only.

## Step 2 — Freeze dataset and experiment

Authorized CO manifest snapshot only (you may extend the alignment builder
config for CO, but any code change is a separate, reviewed deliverable and
must not fabricate pairs); record snapshot id, pairs sha256, commit, seeds,
reproduction command. Feature schema with inference-time availability.
`wind_direction` absent (0 rows): source or omit. Source/activity predictors
absent: restrict claims to background scale.

## Step 3 — Baselines on identical splits

1. Direct CAMS CO (`direct_grid`) — must be beaten.
2. Nearest station CO.
3. IDW CO.
4. Climatology (train-only month×hour×day-type normal; optional CAMS-bias
   climatology).

Candidates: linear/hour-stratified calibration → quantile calibration →
met-conditioned GBM/RF under spatial-block validation. Complexity must earn
its place; CO's source-dominated variance means a simple rung may win.

## Step 4 — Validation

- `station_time_holdout` combined spatial+temporal; city/spatial blocks;
  whole episodes one side; background vs near-source stations reported
  separately; no random hourly splits.
- Per-station/class/hour/season and high-tail residuals.
- Leakage audit via `leakage.check_pair_dataset` + manual rules (no future
  CAMS; target label excluded; no station-ID in spatial model; no
  unavailable same-hour activity features; train-only transforms).
- Missing-input masking; explicit degradation.
- Conformal uncertainty (≥30 calibration points, nominal 0.90), calibration
  vs evaluated coverage separate, tail caveat.

## Step 5 — Acceptance

1. Gate, unit audit, manifest checksums.
2. Beats direct CAMS on locked combined holdout (MAE primary; paired
   bootstrap 95% CI ΔMAE < 0; suggested ≥5% margin); all baselines on
   identical splits; no class hidden by pooling.
3. Leakage audit, robustness, coverage, reproducibility, model card.
4. If no candidate beats raw CAMS, **reject the model**: no ship, no
   register, no claim.

## Step 6 — Package (only if accepted)

Bundle per brief §11; `EstimateResult` with `kind:'ml_estimate'`,
`model_id:'co-est'`, declared unit. Do not write/promote `model_registry`
rows yourself; the W4 promotion gate owns registration.

## Step 7 — Honesty rules

No invented counts; no synthetic labels or grid-as-truth; no training
metrics as validation; no random splits; no pooled-only reporting; no
unresolved unit conversion. A precise BLOCKED result is success; a model
trained on today's zero-label plane is not.
