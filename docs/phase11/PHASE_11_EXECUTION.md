# Phase 11 — Execution Ledger (orchestrator)

Objective: ML virtual-sensor ecosystem — Tier-1 parity, station alignment,
registry/EstimateResult contract, eval/uncertainty infra, first PM2.5
spatial model (Arena-ready), honest gates. No synthetic labels, no
promotion without independent validation, no commits/pushes.

## Baseline (2026-12-30, orchestrator)

- PERN-Clean `main` @ `4757804`, 197 entries, 0 staged. Original untouched
  132 @ `4635819`. Audit artifacts in `docs/phase11/` preserved (never overwrite).
- Ports at start: all down (orchestrator restarts detached as needed).
- Audit headline (re-verify per task): 31 ids, 0 ML sensors, registry 0 rows,
  tmp+hum pairs 13, canonical mq/light/wT/dO = 0, external geo points = 4.
- Sentinel correction: stored `sentinel_5p` = CAMS via Open-Meteo AQ API
  (verified in `sentinel5p-source.js` header), currently classed
  `satellite_derived` in source-health taxonomy — to correct to
  regional_model with compatibility note (W2).

## Ownership (Wave 1)

Orchestrator-owned: `server.js` mounts, `package.json*`, vite/vitest
configs, `.env*`, existing migrations, `src/index.css`, `ds.tsx`,
`page-kit.tsx`, this ledger.

| W | Scope | Owned files |
|---|---|---|
| W1 Tier-1 parity | `vdp/vfp/vcb` backend promotion, `vwbgt`/`vhi` reconciliation, parity tests | `pern-backend/services/derived-virtual-forecast.js`, `routes/derived-forecast.js` (eligibility only if needed), FE `virtual-sensor-estimators/{tier1,metadata}.ts` |
| W2 Station ingestion | OpenAQ/WAQI/sensor-community station identity; sentinel_5p→CAMS relabel | `pern-backend/services/sources/{openaq,waqi,sensor-community,sentinel5p}-source.js`, `global-ingestion.js`, `source-trust.js` (taxonomy), `environmental-evidence.js` |
| W3 Alignment/datasets | station↔grid alignment service + manifests | NEW `pern-backend/services/station-alignment.js`, NEW `pern-backend/scripts/build-pm25-dataset.*`, `docs/phase11/data/**` |
| W4 Registry/EstimateResult | contract + serving-registry service (DB `model_registry` read/promote-gated) | NEW `pern-backend/services/estimate-result.js`, NEW `pern-backend/services/model-registry-service.js`, NEW migration `0004_*` only if schema gap proven |
| W5 Train/eval infra | splits/baselines/metrics/leakage harness | NEW `pern-ai/app/virtual_sensors/{__init__,splits,baselines,metrics,leakage}.py`, `pern-ai/experiments/` new scripts |
| W6 Uncertainty/drift | conformal reuse, calibration coverage, drift wiring | NEW `pern-ai/app/virtual_sensors/{uncertainty,drift}.py` (reuse `app/ml/conformal.py`,`drift.py`) |
| W7 PM2.5/Arena | readiness gate, Arena brief+prompt (from real manifest), NO2/O3 plan | `docs/phase11/arena/**`, `docs/phase11/models/**` |
| W8 Frontend | EstimateResult consumption, category/status presentation, honest unavailable states | `VirtualSensors.tsx`, `CompareVirtualSensors.tsx`, `components/DerivedVirtualForecastPanel.tsx`, `lib/virtual-sensor-unified.ts` (consume only) |

## Task ledger

| ID | Owner | Task | Status | Evidence |
|---|---|---|---|---|
| P11-BASE | Orch | Baseline + guards | IN PROGRESS | ledger |
| P11-W1 | W1 | Tier-1 parity (vdp/vfp/vcb BE; vwbgt/vhi reconcile) | VERIFIED | 10/10 parity tests pass |
| P11-W2 | W2 | Station ingestion + sentinel relabel | VERIFIED | 102+ ingestion tests pass |
| P11-W3 | W3 | Alignment pipeline + PM2.5 manifest + readiness counts | VERIFIED | 2 aligned pairs, 1 station; PM2.5 blocked (data) |
| P11-W4 | W4 | EstimateResult + registry service + contract tests | TESTED | 11/11 registry+estimate tests pass |
| P11-W5 | W5 | Eval harness (splits/baselines/metrics/leakage) | TESTED | smoke checks pass, __init__.py added |
| P11-W6 | W6 | Uncertainty/drift foundation | TESTED | fit method fixed, no-signal early return fixed |
| P11-W7 | W7 | Arena brief/prompt from real manifest; readiness verdict | VERIFIED | PM2.5 BLOCKED (2 pairs, 1 station) |
| P11-W8 | W8 | Frontend EstimateResult integration (honest states) | TESTED | DerivedVirtualForecastPanel fixed, 287 tests pass |
| P11-INT | Orch | Integration, suites, browser, FINAL_REPORT | NOT STARTED | — |

## Integration log

| Time | Event |
|---|---|
| 2026-12-30 | Baseline recorded; Wave 1 dispatch follows. |
| 2026-12-30 | Wave 1 dispatched to all 8 workers (W1 ses_d3bf5bd66, W2 ses_d3bf5bd63, W3 ses_d3bf5bd61, W4 ses_d3bf5bd2c, W5 ses_d3bf5bd2b, W6 ses_d3bf5bd28, W7 ses_d3bf5bd21, W8 ses_d3bf5bd1e) per ownership matrix. Credential check: OPENAQ_API_KEY present in backend .env (len 64, value not recorded); WAQI/CAMS absent. Orchestrator starts :3101/:8013/:5175 detached. |
| 2026-12-30 | Stage 1 harvest: registry 8 ids (vdp/vfp/vcb promoted), alignment service+manifest (2 pairs/1 station, honest BLOCKED), EstimateResult+registry service, FE edits, sentinel relabel edits landed before limit. DEFECT fixed by orchestrator: uncertainty.py truncated `except` IndentationError repaired. Missing: p11-w3/w4/w5/w6/w8 tests (only w1 + w4-registry-estimate landed; w1 10/10 pass). NOTE: original workspace entry count read 135 (was 132) with HEAD unchanged — orchestrator never writes there; recorded for user awareness. |
| 2026-12-30 | Stage 2 prompt received. Orchestrator OpenAQ live probe (adapter fetchByLocation Cairo 30.05,31.25): REAL data — station_id 1621200 "Cairo", provider coords 30.04147/31.23289, pm25 14.8 µg/m³, observed_at 2025-03-04 (STALE latest), simulated=false. Gate remains 500 pairs/20 stations. Stage 2 waves dispatched. |
| 2026-12-30 | Stage 2 harvest: W3 WAQI assessment, W4 SC quality classes (live Cairo bbox 0 stations), W5 migration 0004 applied (3 tables/19 mappings), W6 ingestion ledger+dedupe, W7 v2 manifests (all pollutants DATA_INSUFFICIENT), W8 DataSources UI + TrustDashboard fix landed; W1/W2 cut off but W2 backfill script had RUN: 717 real OpenAQ hourly PM2.5 labels (1 AirNow station, 2025-02→03). Orchestrator: repaired uncertainty.py truncation, added 9 W5/W6 python tests, fixed sentinel taxonomy test, completed W1 provider docs, fixed W8 comment-literal test, verified zero temporal overlap 2025 labels vs 2026 grid (0 pairs). Final: BE 1576/1576 (103 files), FE 300/300 (29) + tsc/build 0, pern-ai 331. Browser DataSources verified 0 pageerrors. Report: PHASE_11_STAGE_2_REPORT.md. PM2.5/NO2/O3 remain DATA_INSUFFICIENT; no Arena handoff. |
