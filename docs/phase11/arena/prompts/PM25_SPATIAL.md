# Arena Prompt — `pm25-spatial` (PM2.5 Spatial Estimation)

Paste-ready Arena/external-development prompt. Stage 3 W5, 2026-12-30.
Companion brief: `docs/phase11/model_portfolio/models/pm25-spatial/ARENA_BRIEF.md`.
Status: **BLOCKED-HANDOFF — execute Step 0 first; if the gate is unmet, return
the blocked result and stop.** This prompt does not authorize training on
PERN's current data plane.

---

You are developing **`pm25-spatial`**, a PERN Phase 11 atmospheric virtual
sensor: an estimate of **PM2.5 in µg/m³ at an unmonitored point in Egypt**,
from neighboring reference stations, the CAMS grid value at that point,
meteorology, and (only if actually present) land-use covariates. Work only
inside `D:\YASEZ_HOME\projects\PERN-Clean\`; the original protected workspace
is read-only. **No synthetic labels. No grid output used as ground truth. No
`model_registry` writes unless every acceptance gate below passes
end-to-end.**

## Step 0 — Verify data before any modeling (mandatory)

Read, in order:

1. `docs/phase11/model_portfolio/models/pm25-spatial/ARENA_BRIEF.md`,
   `MODEL_SPECIFICATION.md`, `DATA_READINESS.md`.
2. `docs/phase11/data/manifests/pm25-manifest-v2.json` and
   `pm25-pairs-v2.jsonl` — the frozen gate artifact. Inspect REAL counts:
   `counts.eligiblePairs`, `counts.eligibleDistinctStations`,
   `readiness`, `checksum`, exclusions, temporal coverage.
3. `docs/phase11/PHASE_11_STAGE_2_REPORT.md` §§4, 6, 10, 12 — including the
   717-label / 2025-window vs 2026-grid mismatch.
4. `docs/phase11/arena/PM25_SPATIAL_MODEL_BRIEF.md` and
   `PM25_ARENA_PROMPT.md` (Stage-1 process template).
5. `docs/phase11/track-c-full.md` §3.1 and §6;
   `docs/phase11/VIRTUAL_SENSOR_INVENTORY.md` §§5, 7–8, 11.

You may run **read-only** SELECT probes against `pern_clean_dev` to re-verify
counts. Do not write to the database, do not run migrations, do not start
ingestion that writes.

**Gate (PM2.5, unchanged): ≥500 eligible Class A/B aligned pairs AND ≥20
distinct eligible stations**, with a manifest/snapshot declaring averaging
period, units, alignment rule, and exclusions.

**If the gate is unmet — as it is at dispatch (manifest: 0 eligible pairs /
0 eligible stations; 717 A labels at 1 station in 2025 with 0 alignment to
the 2026 grid) — STOP. Your only deliverable is a BLOCKED result:**

- status `BLOCKED / DATA_INSUFFICIENT`;
- exact counts you verified (with source: manifest path+checksum or your
  read-only query);
- the failed gate axes and exact shortfalls;
- the window-mismatch root cause and the exact unblock list
  (`DATA_READINESS.md` §6);
- no trained model, no validation metrics, no artifact, no registry row, no
  claim of skill.

Do not substitute the 2 raw Class-C pairs, grid-to-grid pairs, the 828
same-record grid rows, seeded/demo rows, or synthetic data for the gate.
Do not lower the gate. Do not "estimate" missing labels.

## Step 1 — Identities and exclusions (when the gate passes)

- The grid is **CAMS via Open-Meteo AQ**
  (`pern-backend/services/sources/sentinel5p-source.js`, `pm2_5→pm25`
  µg/m³), **not** Sentinel-5P/TROPOMI. Exclude simulated-fallback rows.
- Exclude: simulated rows, `copilot-seeded`/unknown-provenance device rows,
  `demo_readings`, non-finite or unit-ambiguous values. OpenAQ gas unit
  conversions need T/P and declared per-value units.
- CAMS/grid values are predictors and the baseline to beat — never labels.
  Training PM2.5-from-grid against grid output is circular distillation and
  is prohibited as evidence of estimation skill.
- This is **`spatial_estimation`**, not `grid_bias_correction` alone and not
  `sensor_calibration` (low-cost-device RH correction is a separate product).

## Step 2 — Freeze the dataset and experiment

- Use only the authorized manifest snapshot; record snapshot id, pairs-file
  sha256, code commit, seeds, and the exact command to reproduce.
- Declare from metadata (never assume): target averaging period, alignment
  tolerance, grid assignment, timezone, unit harmonization, exclusion log,
  feature schema with inference-time availability.
- `wind_direction` is absent in PERN (0 rows): source it explicitly or omit
  it; never fabricate. Land-use/road covariates are absent today: if still
  absent, restrict claims to CAMS+met+neighbor spatial learning and say so.

## Step 3 — Baselines first, on identical splits

In order, computed on the same held-out stations/times/alignment:

1. **Direct CAMS** raw grid PM2.5 at the point
   (`app/virtual_sensors/baselines.py::direct_grid`).
2. **Nearest station** (`nearest_station`, declared max age/distance).
3. **IDW** (`inverse_distance_weighting`, power 2).
4. **Climatology** — train-only month×hour station/regional normal
   (and optional PM-ratio climatology).

Then candidates in complexity order: linear/quantile CAMS calibration →
kriging/IDW of residuals → gradient boosting/RF land-use regression only
under spatial-block validation. Complexity must earn its place on held-out
data.

## Step 4 — Validation: spatial AND temporal, residuals per station

- Use `app/virtual_sensors/splits.py::station_time_holdout`: test = held-out
  whole stations AND t ≥ cutoff; train = other stations AND t < cutoff;
  isolation-gap rows unused. Assert no station overlap and
  `max(train t) < min(test t)`. Add spatial blocks / leave-region-out.
- No random splits on autocorrelated hourly rows. Report metrics per
  held-out station, site class (urban background/traffic/industrial/rural),
  concentration bin, and season; pooled-only reporting fails.
- Leakage audit written down and run through
  `app/virtual_sensors/leakage.py::check_pair_dataset`: no future CAMS
  (as-of ≤ target time), no target station in neighbor features, no
  station-ID feature, no target-derived feature, no simulated/seeded rows,
  train-only climatology/scalers/imputers.
- Mask CAMS and neighbor inputs to test missing-input degradation; declare
  serving behavior (CAMS-only vs `insufficient_inputs`), never silent
  zero-fill.
- Uncertainty: split-conformal via
  `app/virtual_sensors/uncertainty.py` (≥30 calibration points, nominal
  0.90); report calibration coverage and evaluated holdout coverage
  separately, plus per-station/season coverage; no interval below the
  minimum.

## Step 5 — Metrics and acceptance

Primary MAE (µg/m³); RMSE and bias (pred−true); R² only where variance is
meaningful; every number carries n pairs, n stations, time span, snapshot.

Acceptance (all required):

1. Gate and manifest requirements met (Step 0).
2. **Beats direct CAMS on the combined spatial+temporal holdout under
   identical conditions** — paired-bootstrap 95% CI for
   `MAE_model − MAE_CAMS` entirely below 0, with the predeclared practical
   margin (suggested ≥5% relative MAE reduction); nearest/IDW/climatology
   reported on the same splits.
3. Spatial+temporal holdout and leakage audit documented; no failing station
   class hidden by pooling.
4. Missing-input robustness and uncertainty coverage reported.
5. Reproducible bundle + complete model card.

Not beating raw CAMS at held-out stations ⇒ **do not ship, do not register,
do not round into a claim**.

## Step 6 — Package only if accepted

Produce the bundle specified in the brief §12
(`pern-ai/models/virtual_sensors/pm25-spatial/<version>/`: model,
feature schema, preprocessing, calibration, eval report, dataset ref,
model card, sha256) and an `EstimateResult`-compatible interface
(`services/estimate-result.js`, `kind:'ml_spatial_estimate'`,
`model_id:'pm25-spatial'`). Do **not** insert or promote a
`model_registry` row yourself: registration follows the W4/promotion gate
(`model-registry-service.js`); this prompt authorizes the candidate package
and evidence only.

## Step 7 — Honesty rules (violations void the run)

- No fabricated or remembered counts: every number traces to the manifest
  or a dated read-only query.
- No synthetic labels, simulated fallbacks, seeded rows, or grid-as-truth.
- No training-set performance presented as validation; no random splits on
  time-correlated rows; no pooled-only reporting.
- "BLOCKED pending data" with exact prerequisites is a correct, successful
  outcome; a trained model on the current 1-station / 0-eligible-pair plane
  is not.
