# Arena Prompt — `pm10-spatial` (PM10 Spatial Estimation)

Paste-ready Arena prompt. Stage 3 W5, 2026-12-30.
Companion brief: `docs/phase11/model_portfolio/models/pm10-spatial/ARENA_BRIEF.md`.
Status: **BLOCKED-HANDOFF — Step 0 gate first; if unmet, return the blocked
result and stop.**

---

You are developing **`pm10-spatial`**, a PERN Phase 11 atmospheric virtual
sensor estimating **PM10 in µg/m³ at an unmonitored point in Egypt** from
neighbor stations, the CAMS grid PM10 value, meteorology, and (only if
actually present) dust/land-use covariates. Work only in
`D:\YASEZ_HOME\projects\PERN-Clean\`; the original workspace is read-only.
**No synthetic labels. No grid-as-truth. No registry writes unless every
acceptance gate passes.**

## Step 0 — Data gate (mandatory before modeling)

Read first:

1. `docs/phase11/model_portfolio/models/pm10-spatial/{ARENA_BRIEF,MODEL_SPECIFICATION,DATA_READINESS}.md`.
2. `docs/phase11/data/manifests/` — note that **no PM10 manifest exists**
   (only pm25/no2/o3 v2). Read `pm25-manifest-v2.json` for the shared
   pipeline shape and `docs/phase11/data/acquisition/PM25_DATA_READINESS.md`
   for the gate pattern.
3. `docs/phase11/track-c-full.md` §3.1 (PM10, dust regimes) and §6;
   `docs/phase11/track-b-data.md` §2.2 (828 PM10 grid-plane rows are not
   labels).
4. `docs/phase11/data/acquisition/STATION_ALIGNMENT_SPEC.md` (configs,
   quality classes, leakage guards).

You may run **read-only** SELECT probes on `pern_clean_dev`; no writes,
migrations, or write-ingestion.

Verified dispatch reality (re-check, do not assume): **0 Class A/B PM10
labels**; 291 finite PM10 rows on Class-C Sensor.Community station 92531
(29 timed, 2026-12-25→30); 106 legacy OpenAQ PM10 keys without
`observed_at`/`station_id`; 94 trusted timed CAMS/OM PM10 predictor rows;
no PM10 alignment manifest.

**Gate: ≥500 eligible Class A/B aligned pairs AND ≥20 distinct eligible
stations, with declared averaging period (hourly vs 24 h), units, alignment
rule, and exclusions.**

If the gate is unmet — as it is at dispatch — **STOP and return only a
BLOCKED / DATA_INSUFFICIENT result**: exact verified counts (manifest or
dated query), the missing PM10 manifest, failed gate axes/shortfalls,
averaging ambiguity, and the exact unblock list
(`DATA_READINESS.md` §5). Do not train on the Class-C rows, the 828
grid-plane co-occurrences, grid-to-grid pairs, or synthetic dust; do not
lower the gate; do not invent PM10 pairs from the PM2.5 manifest.

## Step 1 — Identity and exclusions (only if the gate passes)

- Grid = **CAMS via Open-Meteo AQ** (`sentinel5p-source.js`, `pm10`,
  µg/m³), **not** TROPOMI; exclude simulated fallback.
- This is **`spatial_estimation`**, not grid relay and not
  `sensor_calibration` (Sensor.Community P1/P2 RH correction is separate).
- Exclude simulated/seeded/demo/unknown-provenance rows; grid is predictor
  and baseline only.
- Resolve hourly-vs-daily averaging before pairing; do not mix regulatory
  24 h values with hourly slots without a declared aggregation.

## Step 2 — Freeze dataset and experiment

Authorized manifest snapshot only; record snapshot id, pairs sha256, commit,
seeds, one-command reproduction. Feature schema with inference-time
availability. `wind_direction` absent (0 rows): source or omit. Dust-event
features must come from independent ingested sources — never derive an
"event" flag from the target value. Land-use absent: restrict claims.

## Step 3 — Baselines on identical splits

1. Direct CAMS PM10 (`direct_grid`).
2. Nearest station (`nearest_station`).
3. IDW (`inverse_distance_weighting`).
4. Climatology (train-only month×hour normal; optional
   `pm10_ratio_climatology`).

Then linear/quantile CAMS calibration → residual kriging/IDW → tree LUR
under spatial-block validation; simplest rung that wins.

## Step 4 — Validation

- `station_time_holdout` combined spatial+temporal; spatial blocks; whole
  dust episodes assigned to one side (no event leakage); chronological
  cutoff; per-station/per-class/per-season/per-regime residuals.
- Leakage audit via `leakage.check_pair_dataset` plus manual rules (no
  future CAMS, target station excluded from neighbors, no station-ID
  feature, no target/event-derived feature, train-only transforms).
- Masking tests for missing CAMS/neighbors; explicit degradation.
- Conformal uncertainty (≥30 calibration points, nominal 0.90), calibration
  vs evaluated coverage separate, dust-tail caveat.

## Step 5 — Acceptance

1. Gate + manifest + averaging declarations.
2. Beats direct CAMS on locked combined holdout (MAE primary; paired
   bootstrap 95% CI for ΔMAE < 0; suggested ≥5% margin); all baselines
   reported on identical splits; no subgroup hidden by pooling.
3. Leakage audit, robustness, coverage, reproducibility, model card.
4. Failure to beat CAMS ⇒ no ship/register/claim.

## Step 6 — Package (only if accepted)

Bundle per brief §11; `EstimateResult` with
`kind:'ml_spatial_estimate'`, `model_id:'pm10-spatial'`, unit µg/m³. Do not
write/promote `model_registry` rows yourself; the W4 promotion gate owns
registration.

## Step 7 — Honesty rules

No invented/remembered counts; no synthetic labels or grid-as-truth; no
training metrics as validation; no random time splits; no pooled-only
reporting. A precise BLOCKED result is success; a model trained on today's
1 Class-C station is not.
