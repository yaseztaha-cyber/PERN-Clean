# Phase 10 W4 — Forecasting & Environmental Model Scientist

- Workspace (verified prefix): `D:\YASEZ_HOME\projects\PERN-Clean\`
- Original (`D:\YASEZ_HOME\projects\workspace-019f7d50-...`): READ-ONLY, untouched
- Constraints: no commits/pushes/resets/.env/server restarts; `model_registry` must remain empty unless a candidate beats baselines on locked holdout (expected: no promotion); never fabricate predictions/performance; unavailable variable stays unavailable.
- Owned: `pern-backend/services/ai-forecast-client.js`, `routes/forecast.js`, `pern-ai/app/forecasting/**`, `pern-ai/app/ml/**`, `pern-ai/experiments/**`, `pern-frontend/src/pages/{Predictions,Weather}.tsx`
- Read-only (W5): `derived-virtual-forecast.js`

## Status
- [x] Skeleton written
- [ ] Read PHASE_10_EXECUTION.md (W4 row), docs/phase9/W3_PROGRESS.md, w1_multivar SUMMARY
- [ ] Audit forecast generation→UI contract
- [ ] Probe live /api/forecast/tasks if :3101 up
- [ ] Bounded improvements
- [ ] Tests p10-w4-*/test_w4
- [ ] Baseline-comparison reproducibility note
- [ ] Verify: backend targeted tests + pytest forecasting + tsc

## Audit findings
_(pending)_

## Changes
_(pending)_

## Verification
_(pending)_

## Baseline-comparison reproducibility note
_(pending: rerun existing experiment if feasible/timeboxed, else verify artifacts and say so)_

## Orchestrator completion (2026-12-29/30; worker cut off after skeleton)
Catalog re-probed live 2026-12-29: GET /api/forecast/tasks 200; servedInternally = temperature,humidity,precipitation,wind,pm25,pm10,no2; NOT served = virtual_sensor, ndvi (honest). Benchmarks UI defect handled under W1: BenchmarkResults page mounted at /benchmark-results (backend /api/public/benchmarks 200, /v1/benchmark 200) � model-performance reporting now reachable. Multivariate SUMMARY (P9) re-verified standing: experimental, no candidate robustly beats baselines. model_registry rows = 0 (direct DB count 2026-12-29). No promotion. No forecast code change required; suites green.
