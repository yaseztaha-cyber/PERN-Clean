# Phase 9 W4 — Environmental Analytics & Change Intelligence (progress)

Target root verified: `D:\YASEZ_HOME\projects\PERN-Clean\` (prefix-checked before
every edit). Original workspace read-only. No commits/pushes/resets/clean,
no `.env` edits, no server restarts.

## Audit (2026-12-28, live probes against :3101 / :8013, read-only GETs)

Backend `GET /api/environmental-analytics/*` (router mounted in
`pern-backend/server.js:693` — already present, so new routes inside the
router need **no** server.js mount and no snippet; verified, not edited):

| Endpoint | Live | Contract-listed? | Gap |
|---|---|---|---|
| `/contract`, `/indicators`, `/availability` | 200 | yes | — |
| `/timeseries`, `/trend`, `/anomalies`, … | 200 | yes | — |
| `/missing-data?source=sensor_community&variable=pm25` | 200 | **no** | route exists (delegates to `services/missing-data.js`) but missing from `CONTRACT.endpoints`; `ExplorationResult.kind` enum also omits it |
| `/change-detection?…&resolution=day` | 200 | yes | Cycle-8 "404 at probe time" no longer reproduces; Pettitt-per-stratum + anomaly runs + findings returned |
| `/insight?…&resolution=day` | 200 | yes | findings[] with statement/method/n/unit/status/evidence/limitations returned |
| `/brief?…` | **404** | **no** | Cycle-8 incomplete item: no analytics brief endpoint. (A different brief exists at `/api/environmental/investigation/brief`, W1-owned, location-based.) |

Frontend: `src/pages/Analytics.tsx` consumed **none** of the
environmental-analytics endpoints (grep: 0 hits) — contract existed only for
API clients/tests.

pern-ai (`/v1/analytics`, compute-only, live contract 200):
`METHOD_NOTES` declares `change_detection` / `anomaly_runs` /
`spatial_comparison`, but `core.py` implemented **none** of
Pettitt / anomaly-runs / Mann-Whitney, and `api.py` exposed no
`/change-detection`, `/insight`, `/brief` or `/missing-data` endpoint.
Python/backend parity gap.

## Plan (implemented below, incrementally)

1. Backend: `formatEnvironmentalAnalyticsBrief(insight)` (pure, no new
   calculation — summarises an existing `insightAnalysis` result) +
   `environmentalBriefAnalysis(...)` + `GET /brief`; add `/missing-data`
   and `/brief` to `CONTRACT.endpoints`; extend kind enum.
2. pern-ai: `pettitt_change_point`, `detect_anomaly_runs`,
   `mann_whitney_u` in `core.py`; `POST /change-detection` and
   `POST /brief` (compute-only, caller-supplied points) in `api.py`.
3. Frontend: Analytics page gains an "Environmental change intelligence"
   panel consuming `GET /brief` for the first gate-ok availability series,
   with explicit empty/error states (no fabricated fallback values).
4. Tests: backend `__tests__/w4-environmental-analytics-brief.test.js`,
   python `tests/test_w4_analytics_brief.py`.

## Results (orchestrator-verified, 2026-12-28)

- Backend brief implemented: `GET /api/environmental-analytics/brief`
  (no server.js change needed — router already mounted at server.js:693,
  verified by worker). `/missing-data` + `/brief` added to contract;
  kind enum extended.
- pern-ai parity implemented: `pettitt_change_point`,
  `detect_anomaly_runs`, `mann_whitney_u` in `core.py`;
  `POST /change-detection`, `POST /brief` compute-only in `api.py`.
  Orchestrator fix: sparse-series brief now honestly returns
  `insufficient_data` with no main findings (missing-data finding gated
  below the distribution minimum n; note the JS brief keeps its
  pre-existing missing-data-ok rule — documented divergence, both suites pass).
- Tests: backend `w4-environmental-analytics-brief.test.js` +
  python `test_w4_analytics_brief.py` — pass.
- Live: `/availability` 200; `/brief?source=sensor_community&variable=pm25&resolution=day` 200.
- Frontend Analytics panel: worker plan item 3 not landed before cutoff
  (Analytics.tsx does not yet consume `/brief`) — recorded incomplete;
  API + contract + tests are the delivered surface this cycle.

Classification: Implemented, constrained (backend + pern-ai contracts
verified live; Analytics UI panel pending).
