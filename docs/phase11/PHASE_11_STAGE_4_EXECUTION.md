# Phase 11 — Stage 4 Execution Ledger: Experiments & Data Unlock

Date: 2026-12-31. Baseline: clean `main@4757804`, 220 entries, 0 staged;
original 135 @ `4635819` untouched. Stage-3 green suites remain baseline
(BE 1576 / FE 300 / AI 331); fresh targeted runs after integrations.

## Critical path (orchestrator-owned)

1. Historical predictor reconstruction for the 717 Cairo labels → immutable
   dataset `stage4/data/pm25-cairo-2025/` (manifest + JSONL + checksum).
2. `pm25-cairo-temporal-bias-study` in `pern-ai/experiments/pm25_cairo_temporal/`
   — chronological holdout; raw CAMS vs bias-corrected vs simple ML; honest
   single-station scope; NOT a production model.
3. Final matrix + `stage4/verification/FINAL_REPORT.md`.

## Ownership (disjoint)

| W | Owned paths |
|---|---|
| W1 Registry | `services/model-registry-service.js`, `services/research-engine.js` (registry status mapping only), NEW `database/migrations/0005_registry_lifecycle.sql`, `__tests__/p11-s4-w1-registry*.test.js`, `stage4/registry/REGISTRY_RECONCILIATION.md` |
| W2 Air expansion | `stage4/data/EGYPT_AIR_QUALITY_EXPANSION.md`, `stage4/data/EEAA_DATA_REQUEST.md` (no external sends) |
| W3 Predictor infra | NEW `scripts/fetch-historical-predictors.js` (generic, read-only fetch+cache), `stage4/data/HISTORICAL_RECONSTRUCTION.md` — must NOT write pm25-cairo-2025 dataset (orchestrator) |
| W4 Atmospheric tracks | `stage4/experiments/{pm10,no2,o3,co}/` status/baseline docs only (no fabricated experiments) |
| W5 Soil | `stage4/experiments/soil/{soil-moisture,soil-temp}.md` |
| W6 Radiation | `stage4/experiments/radiation/solar-irradiance.md` + AERONET assessment |
| W7 Water | `stage4/experiments/water/*.md` |
| W8 Eval/UI contract | `stage4/MODEL_INTELLIGENCE_CONTRACT.md`, `stage4/experiments/EVALUATION_CONTRACT.md`; no shared route edits |

Workers: docs-first, no commits/.env/server restarts/DB drops, original
workspace read-only, no synthetic labels. Orchestrator owns server.js,
package.json, existing migrations, final regression.

## Model ledger

| Model | Data | Experiment | Validation | Artifact | Registry | Integration |
|---|---|---|---|---|---|---|
| pm25-cairo-temporal (study) | ORCH | ORCH | ORCH | none (study) | n/a | n/a |
| pm25-spatial | BLOCKED 1/20 stations | — | — | — | — | — |
| pm10/no2/o3/co | per W4 | — | — | — | — | — |
| soil-*/solar/water | per W5–7 | — | — | — | — | — |

## Log

| Time | Event |
|---|---|
| 2026-12-31 | Baseline + ownership; dispatch. |
| 2026-12-31 | All 8 tracks harvested (restart cut some workers; orchestrator completed W1 doc + W7 already landed). Critical path DONE: 717 labels exported, 744h predictors cached, 717/717 pairs, Cairo temporal study ran (raw CAMS MAE 16.55/bias −14.46; mean-bias 15.56/RMSE 19.89/R² .24; RF MAE 13.87). Registry: W1 636-line unified service + 0005 migration APPLIED (model_key, 2 unique indexes, NOT VALID union check, 0 rows preserved) + 22/22 tests. W8 report.py 14 tests. Final: AI 345 passed; BE 1612/1612 (105 files, exit 0) after W1 convergence + warm live suites; FE unchanged (300/300 baseline). Report: stage4/verification/FINAL_REPORT.md + MODEL_RESULTS_MATRIX.md. |

## Final model ledger (2026-12-31)

| Model | Data | Experiment | Validation | Artifact | Registry | Integration |
|---|---|---|---|---|---|---|
| pm25-cairo-temporal (study) | 717 pairs/1 station | RAN (4 approaches) | chronological 70/30; single-station only | none | n/a | n/a |
| pm25-spatial | BLOCKED 1/20 stations | prompt ready | gate unmet | none | 0 rows | none |
| pm10/no2/o3/co/so2 | BLOCKED 0 labels | STATUS docs only | per-target gates | none | 0 rows | none |
| soil-moisture/temp | BLOCKED 0 in-situ | docs only | field-holdout design | none | 0 rows | none |
| solar-irradiance | BLOCKED 0 pyranometer | design ready | MOS ladder | none | 0 rows | none |
| water-temp/do/turbidity | BLOCKED 0 rows | docs only | LOWO design | none | 0 rows | none |
