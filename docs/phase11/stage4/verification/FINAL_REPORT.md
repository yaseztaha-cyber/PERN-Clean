# Phase 11 Stage 4 — Final Report: Experiments & Data Unlock

Date: 2026-12-31. Repo `D:\YASEZ_HOME\projects\PERN-Clean`, `main` @
`4757804` (HEAD unchanged; **0 staged**, no commit/push). Original
workspace `workspace-019f7d50-…` verified untouched: `4635819`, 135
entries (its own pre-existing modifications; Phase 11 never wrote there).

## 1–4. Baseline & worker contributions

Stage-3 green baseline (BE 1576 / FE 300 / AI 331) was re-established in
Stage 3; Stage 4 changed backend registry code + added Python report
module + docs/data. Eight workers were dispatched; the inference restart
cut several off, and the orchestrator completed missing pieces.

| W | Deliverable | Final state |
|---|---|---|
| W1 Registry | 636-line unified `model-registry-service.js` (legacy normalizer, transition guard, promotion criteria, versioning, rollback planner, research-engine adapter), additive migration **0005 applied**, 11 tests; reconciliation doc completed by orchestrator | **Complete, 22/22 registry tests pass** |
| W2 Egypt air | `EGYPT_AIR_QUALITY_EXPANSION.md` (region×type matrix; two-center OpenAQ strategy) + `EEAA_DATA_REQUEST.md` (draft, do-not-send) | Complete |
| W3 Predictors | `scripts/fetch-historical-predictors.js` (chunked/retry/merge, read-only) + `HISTORICAL_RECONSTRUCTION.md`; smoke 48 h/528 rows PASS | Complete |
| W4 Atmospheric | `experiments/{pm10,no2,o3,co}/STATUS.md` with fresh counts + ppb/µg-m³ unit audit | Complete; all BLOCKED |
| W5 Soil | `experiments/soil/{soil-moisture,soil-temp}.md` (gates, no-distillation rule, POWER −999 trap) | Complete; BLOCKED |
| W6 Radiation | `experiments/radiation/solar-irradiance.md` (960 lines; BSRN 0 Egypt; AERONET = features not truth) | Complete; BLOCKED |
| W7 Water | `experiments/water/WATER_STATUS.md` (819 lines; NWQM/GEMStat paths; LOWO gates) | Complete; BLOCKED |
| W8 Eval/UI | `EVALUATION_CONTRACT.md` + `MODEL_INTELLIGENCE_CONTRACT.md` + `app/virtual_sensors/report.py` (14 tests) | Complete; no route/UI code (contract only) |

## 5. Registry reconciliation (release prerequisite resolved in code)

Two writers identified: `research-engine.js` (`candidate/champion/retired`,
target-scoped champion demotion) vs the guarded lifecycle service. The
unified service now maps the legacy vocabulary
(`candidate→experimental` with artifact-context downgrade,
`champion/production→deployed`, `retired→retired`), enforces one edge
table + evidence criteria, per-`model_key` versions, one champion
partial unique index, checksum-gated rollback, and a non-mutating adapter.
Migration **0005 applied to `pern_clean_dev`** (additive idempotent;
`model_key` backfilled from id; status CHECK added `NOT VALID` to preserve
legacy rows; registry table has 0 rows). `research-engine.js` itself was
intentionally not rewritten (shared-file safety); the adapter is the
documented bridge. See `registry/REGISTRY_RECONCILIATION.md`.

## 6–8. Data reconstruction & the Cairo experiment (the Stage-4 centerpiece)

- Exported the **717 real AirNow Cairo #1621200 labels** (2025-02-02→03-03)
  to an immutable snapshot; fetched **744 h × 11 predictor variables**
  (CAMS Europe AQ + ECMWF-IFS archive met) for the exact window.
- Alignment: **717/717 pairs, 0 unmatched**, exact UTC hour, no future
  predictors. Manifest with SHA-256 checksums:
  `stage4/data/pm25-cairo-2025/`.
- **`pm25-cairo-temporal-bias-study` actually ran** (not an Arena
  proposal): chronological 70/30 split (501 train / 216 test hours),
  seed-fixed models.

| Approach (test n=216 h) | MAE | RMSE | Bias | R² |
|---|---:|---:|---:|---:|
| Raw CAMS PM2.5 | 16.547 | 24.428 | −14.459 | −0.149 |
| Mean-bias corrected | 15.558 | **19.887** | +2.803 | **0.239** |
| Ridge | 16.203 | 21.169 | +2.687 | 0.137 |
| Random forest | **13.866** | 20.604 | −3.342 | 0.183 |

CAMS strongly under-predicts Cairo PM2.5 in this window; every correction
improves MAE/RMSE. **Scope limit (mandatory):** one station, ~9-day test
window, one season — this is local temporal bias evidence only, NOT
spatial generalization, NOT a promoted model, and it does not touch the
500-pair/20-station spatial gate. Artifacts:
`stage4/experiments/pm25-cairo-temporal-bias-study/{results.json,REPORT.md}`
and code `pern-ai/experiments/pm25_cairo_temporal/run_study.py`.

## 9–17. Other tracks

PM2.5 spatial, PM10, NO2, O3, CO, SO2, soil moisture/temp, solar
irradiance, ET, and the three water targets all remain
**DATA_INSUFFICIENT** with target-specific gates and exact acquisition
lists in their STATUS/spec docs. No synthetic labels, no grid-as-truth
distillation, no fabricated metrics. NO2/O3/CO carry an unresolved
ppb-at-rest vs µg/m³-source unit audit. Egypt station density remains the
binding spatial constraint (4 OpenAQ PM2.5 stations; EEAA 120 stations
without an open API; WAQI key absent).

## 18–21. Arena / artifacts / validation / integration

- **No Arena assignments were launched as external jobs** (Arena is not an
  available execution tool in this environment); the eight prompts remain
  ready and were updated by their track owners' evidence. The one
  runnable study was executed locally with real data and independently
  reproducible code.
- **No model artifact, checksum, registry row, route, or UI prediction was
  created.** The Model Intelligence page/route remains a contract
  (`MODEL_INTELLIGENCE_CONTRACT.md`), explicitly prediction-free for
  non-deployed models.
- W8's `build_experiment_report` (14 tests) is the shared reporting path
  future runners should adopt.

## 22–26. Test results (fresh)

- pern-ai full pytest: **345 passed** (331 + 14 new report tests).
- Backend final full run after W1's converged 647-line registry service:
  **1612/1612 across 105 files, exit 0** (includes live agri/atlas/
  observatory suites against the warm `:3101`). An earlier run showed 17
  `ECONNREFUSED` live failures while the restarted server was down; all 17
  passed after restart/warm-up. Registry-related tests: 15 named + 21
  fake-pool + 11 pre-existing = 47 green.
- Frontend: **no Stage-4 frontend code changes**; Stage-3
  **300/300 + tsc 0 + build 0** remains current.
- Migration 0005 applied and verified; `model_registry` still 0 rows.

## 27–28. Limitations & next-stage priorities

1. Backfill historical predictors for the full 2023–2025 OpenAQ windows
   (two-center strategy) and run the same temporal study per station;
   still ≤2 Class-A stations.
2. Obtain WAQI concentration access and/or formal EEAA data — the only
   verified route to the ≥20-station spatial gate.
3. Reconcile gas units (ppb vs µg/m³) before NO2/O3/CO experiments.
4. Switch `research-engine.js` to the registry adapter; add the full
   serving migration (artifact hash/schema, events, prediction log, drift).
5. Adopt `build_experiment_report` + persist predictions for residual/
   diurnal/coverage diagnostics in the next Cairo study.
6. Build the Model Intelligence route/page from the frozen contract once
   a first validated candidate exists.

**Decision:** Stage 4 **ACCEPTED** — the first real ML experiment ran with
honest, bounded results; the registry conflict is resolved in code and
migration; historical reconstruction is proven and snapshotted. No model
is deployed; all spatial/soil/radiation/water tracks remain honestly
blocked by reference-data availability.
