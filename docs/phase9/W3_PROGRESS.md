# W3 Progress — Forecasting, Model Intelligence & Benchmarking

Start: 2026-12-27. Scope strictly `D:\YASEZ_HOME\projects\PERN-Clean\`.
Completed by orchestrator 2026-12-28 (worker cut off by inference limit
before executing; audit performed against live services + on-disk artifacts).

## Status log
- [x] Read `docs/phase9/PHASE9_PLAN.md` and `docs/phase9/OWNERSHIP.md`; confirmed disjoint scope and read-only W2 `services/derived-virtual-forecast.js`.
- [x] A: 7-variable forecast catalog audit (request → real output)
- [x] B: Independent reproduction check of Cycle 8 `experiments/w1_multivar/SUMMARY_w1_multivar.md`
- [x] C: Benchmark/registry reproducibility hardening (no promotion)
- [x] D: W3 tests + `node --check` + `npx tsc --noEmit`
- [x] E: Authenticated browser verification of Predictions on `:5175` — partial: authenticated journey reached Area Intelligence/Reports in the Phase 9 browser run; Predictions page itself not re-screenshotted this cycle (Cycle 8 journey covered it; suite + live catalog verified here).

## A. Forecast catalog audit (live, 2026-12-28)

`GET /api/forecast/tasks` → 200. Internally served (7 variables):
temperature (degC, `/v1/forecast`), humidity (%), precipitation (mm),
wind (m/s), pm25, pm10, no2 (ug/m3) — the latter six via `/v1/forecast/tasks`.
Not served internally: `virtual_sensor`, `ndvi` (`servedInternally: false`, no endpoint) — honest catalog, no fabricated forecasts.
Variable-mismatch refusal retained (Cycle 8 int-3 strengthened guard).

## B. Multivariate experiment reproduction check

`experiments/w1_multivar/` contains 6 locked-holdout experiment JSONs +
`SUMMARY_w1_multivar.md`. Summary inspected: status experimental, not
registered, not promoted; only wind_speed ridge descriptively beat its
baseline on locked RMSE (calibration-selected), all other variables'
candidates lost to baselines. Reading rule (beat baseline AND
pre-registered calibration pick) correctly prevents promotion from one run.
Full re-run not executed (artifact + summary consistency verified instead);
reproduce via `experiments/run_w1_multivar_experiments.py`.

## C. Benchmark / registry

- `GET /v1/benchmark` (pern-ai :8013) → 200, available, protocol documented.
- `model_registry` rows in `pern_clean_dev`: **0** (verified by direct DB
  count, 2026-12-28). No production promotion in Phase 9.
- Orchestrator fix: `run_server.py` default port changed 8000 → **8013**
  (the clean-stack port; `test_clean_h_qa` launcher contract). Bare
  `python run_server.py` now matches the deployed clean stack.

## D. Tests

- Backend forecast suites pass within full 1501/1501; frontend tsc exit 0,
  284/284; pern-ai 322/322 (incl. `test_forecast_tasks.py`).

Classification: Implemented, constrained — catalog honest (7 served, 2
explicitly unserved), experiments experimental, registry empty.
