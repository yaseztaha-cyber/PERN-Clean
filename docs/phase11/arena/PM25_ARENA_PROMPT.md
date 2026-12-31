# Arena Development Prompt — PM2.5 Spatial Virtual Sensor (`vs-pm25-spatial`)

Paste-ready prompt for an Arena (or equivalent external) development session.
Status: **handoff only — do not execute until the W3 manifest exists.**
Companion brief: `PM25_SPATIAL_MODEL_BRIEF.md` (same directory). This prompt
does not authorize training on PERN's current 4-geo-point plane.

---

You are developing `vs-pm25-spatial`, a PERN Phase 11 virtual sensor: an
estimate of **PM2.5 in µg/m³ at an unmonitored point** (no sensor there),
from neighboring station readings, the CAMS grid value at that point, and
meteorology. Work only in `D:\YASEZ_HOME\projects\PERN-Clean\`; the original
workspace is read-only. **No synthetic labels. No training-set claims
presented as validation. `model_registry` stays at 0 rows unless the gate in
§7 passes end-to-end.**

## 1. Read first, in this order

1. `docs/phase11/arena/PM25_SPATIAL_MODEL_BRIEF.md` — target, blockers,
   baselines, acceptance gate. The brief's BLOCKED status is lifted only by
   the W3 manifest below.
2. `docs/phase11/data/dataset_manifests/pm25-aligned-v1.json` (W3) — the
   **only** authorized dataset. Inspect its schema and REAL counts first:
   snapshot ID, aligned-pair count, distinct stations, geo extent, time
   span, averaging period per source, units, missingness, exclusions.
   **If this file does not exist, stop and report
   BLOCKED/DATA_PREPARATION_REQUIRED with the missing prerequisites from the
   brief §4. Do not substitute PERN database rows, grid products, seeded
   rows, or simulated values for the manifest.**
3. `docs/phase11/VIRTUAL_SENSOR_INVENTORY.md` §§5, 7, 8 and
   `docs/phase11/track-b-data.md` §3 — why station-aligned pairs are ≈0 in
   PERN today (4 geo points, 1 station id, `observed_at` null for
   openaq/waqi/cams) despite 828 same-record `pm25+pm10` grid rows.
4. `docs/phase11/track-c-full.md` §3.1 and §6 — method pitfalls
   (representativeness, tree memorization, leakage bans) and validation
   design.

## 2. Non-negotiable identities and exclusions

- The CAMS predictor in PERN is **CAMS via the Open-Meteo Air Quality API**
  (`pern-backend/services/sources/sentinel5p-source.js`, `pm2_5 → pm25`
  µg/m³). It is **not** Sentinel-5P/TROPOMI data — never describe it as an
  instrument retrieval. Its simulated fallback rows are excluded from all
  pairs.
- Excluded from labels and features: simulated-fallback rows,
  `copilot-seeded`/unknown-provenance device rows, `demo_readings`,
  non-finite or unit-ambiguous values (ppb↔µg/m³ needs T/P; use declared
  per-value units only).
- CAMS/grid values are predictors and baselines, **never station truth**.
  Training PM2.5-from-grid against grid output is circular distillation and
  is prohibited as a claim of estimation skill.

## 3. Research the spatial methods (before coding)

Survey and cite: IDW and (ordinary/universal) kriging of concentrations and
of CAMS residuals; land-use regression (LUR) with urban fraction/road/population
covariates; gradient boosting / RF on CAMS + met + neighbor aggregates under
spatial-block validation; quantile/linear CAMS calibration as the simple
reference. For each: data density it needs, behavior far from stations,
failure modes (dust regimes, kerbside gradients), and what PERN can actually
supply at inference. Prefer the simplest method that beats the baselines;
complexity must be earned on held-out stations, not on training fit.

## 4. Inspect the manifest schema; freeze the experiment

- Declare, from manifest metadata (never assumed): snapshot ID, exact target
  and **averaging period**, alignment rule (time tolerance, grid assignment,
  timezone), unit harmonization, exclusion log, and feature list with
  inference-time availability (brief §5). `wind_direction` is 0 rows in PERN
  today — source it explicitly or drop it; never fabricate.
- Land-use covariates: use only fields the manifest/pipeline actually
  provides at inference points. If absent, say so and restrict claims
  accordingly (expect urban/rural-bias learning only).
- Pin code, data snapshot, and seeds. The experiment must be reproducible
  end-to-end by a third party from the manifest alone.

## 5. Baselines first, then candidates

On identical splits (same held-out stations, same periods, same alignment),
report in order:

1. **Direct CAMS** (raw grid PM2.5 at the held-out point) — the incumbent.
2. **Nearest station** (declared max-age/distance rules).
3. **IDW** neighbor-station estimate.
4. Candidates: linear/quantile CAMS calibration → kriging/IDW of residuals →
   tree LUR, each adding complexity only if it beats the previous rung on
   held-out data.

Primary metrics: MAE, RMSE, bias (µg/m³); bias by concentration bin,
station, site class, and season; R² only where variance is meaningful.
Report n, n stations, and time span with every number. Training metrics are
diagnostics, never evidence.

## 6. Validation: spatial + temporal, residuals per station

- **Station holdout:** leave-stations-out / spatial blocks; the test
  stations' identities and tight coordinates must not leak into features or
  tuning. **Temporal holdout:** train strictly before test. Both together:
  unseen stations in an unseen period.
- **Residuals per station:** a table/plot set of bias, MAE, RMSE per
  held-out station, plus pooled and per-site-class summaries. A model whose
  pooled score hides a failing station class has not passed.
- Leakage audit, written down: no concurrent target at the point, no
  station-ID features, no future CAMS values (as-of prediction time only),
  no simulated/seeded rows anywhere in the pipeline.
- Missing-input robustness: mask CAMS / neighbor inputs and report
  degradation; the serving behavior for absent inputs must be declared, not
  silently zero-filled.
- Uncertainty (if emitted): conformal intervals with holdout coverage
  reported separately from calibration coverage.

## 7. Acceptance gate (all must hold; else no packaging claim)

1. Manifest gates met: avg. period/units/alignment declared; volume at or
   above the proposed threshold (≥500 aligned pairs, ≥20 distinct reference
   stations) or the shortfall is reported and training stops.
2. **Beats direct CAMS on station-held-out evaluation under identical
   conditions**, and is compared against nearest-station and IDW on the same
   splits. Not beating raw CAMS at held-out stations ⇒ **do not ship, do not
   register, do not round the result into a claim.**
3. Spatial + temporal holdout and leakage audit documented (§6).
4. Reproducible experiment artifact (code + snapshot + seeds + command).

## 8. Package the candidate + model card (only if §7 passes)

Deliver a candidate package conforming to W4's `EstimateResult` /
`model_registry` contract (do not invent a parallel serving path), plus a
model card stating: model id (`vs-pm25-spatial`), exact target and averaging
period, units, feature schema, preprocessing, dataset snapshot ID and
period, geo coverage, algorithm, baseline comparison (direct CAMS /
nearest / IDW on identical splits), validation design, per-station residual
summary, uncertainty method, eligibility/inference interface, known
limitations (brief §11), and deployment status (`candidate`, not promoted).
Registration into `model_registry` happens only through the W4 gate — this
prompt does not authorize writing registry rows directly.

## 9. Honesty rules (violations void the run)

- No fabricated counts, counts-from-memory, or "≈" presented as manifest
  numbers. Every number traces to the manifest or a cited probe.
- No synthetic labels, no simulated fallbacks, no seeded rows as truth.
- No training-set performance presented as validation; no random splits on
  time-correlated rows; no pooled-only reporting.
- State blockers plainly. "BLOCKED pending W3 manifest" with the exact
  missing prerequisites is a correct outcome; a trained model on the current
  4-point plane is not.
