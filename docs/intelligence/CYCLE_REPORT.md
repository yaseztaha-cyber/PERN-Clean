# Intelligence / Data Trust / Reliability — Cycle Report (Subagent 3)

Scope: backend + pern-ai only (`pern-backend/services/*`, `pern-backend/routes/environmental.js`, `pern-backend/routes/environmental-analytics.js`, `pern-ai/tests/test_cycle_intel_trust.py`). No frontend files, no `server.js`, no DB schema/env changes, no commits, no server restarts, no actuator/notification actions.

## What changed (concrete)

### 1) Data-trust & operational diagnostics surfaced (read-only API)
- `pern-backend/routes/environmental.js`
  - Added `GET /api/environmental/source-health` -> `sourceTrust.sourceHealth({ runtime })` (per-source evidence class, observation freshness basis, retrieval/delivery freshness, station identity, scope/provenance mix, registry/runtime availability). No composite score.
  - Added `GET /api/environmental/provenance-audit` -> `sourceTrust.provenanceAudit()` (diagnostic metadata integrity: missing observed_at/retrieved_at/provenance/scope/coords, invalid coords, future observed_at, temporal fields in parameters, duplicate groups). Read-only; never mutates/deletes rows.
  - Added `GET /api/environmental/trust-summary` -> `sourceTrust.trustSummary({ runtime })` (taxonomy + by-class record counts + per-source freshness/simulated flags). No composite score.
  - Added `GET /api/environmental/diagnostics` -> combines ingestion runtime (`global-ingestion.getStats()`), source health, and provenance-audit summary/duplicate groups. Explicit limitation: missing credential/provider is reported as unavailable/missing config, never fabricated data; observation freshness and retrieval delivery are reported separately.
  - Added `GET /api/environmental/investigation` and `GET /api/environmental/investigation/context` -> `environmental-investigation` (cross-domain context for a lat/lon+radius+window: domain presence, evidence-class/source mix, alignment gate, and full deterministic investigation). Refuses bad coords/radius/windows (400).
  - `GET /api/environmental/events` now passes `bbox` through to `evidence.listEvents` (service already supported it) for area-scoped event evidence.

### 2) Missing-data analysis surfaced (analytics, read-only)
- `pern-backend/routes/environmental-analytics.js`
  - Added `GET /api/environmental-analytics/missing-data` (requires `source`, `variable`; optional `from/to/resolution/bbox/station`). Runs `analytics.fetchExternalSeries` then `missing-data.analyzeMissingData` and returns: valid/invalid/undated counts, expected/observed buckets, completeness, gap runs/longest gap, cadence profile, limitations, and evidence refs. No interpolation/fabrication.

### 3) Pre-existing syntax blocker fixed (minimal)
- `pern-backend/services/source-trust.js`
  - Removed a duplicate `const scopes` declaration (line ~323) that caused `SyntaxError: Identifier 'scopes' has already been declared` when the module was imported (blocked the new route import). This was a pre-existing working-tree issue uncovered by the new test/import path; fix is a single-line removal, no behavior change. `node --check` passes.

## New capabilities / trust improvements

- **Evidence-class distinction is queryable:** in-situ station/sensor, satellite-derived, regional model, NWP forecast, field observation, virtual estimate, simulated, unknown are surfaced via taxonomy + per-source classification (from `source-trust`).
- **Freshness honesty:** freshness is based on observation time; retrieval time is reported separately as delivery. Unknown observation time => `freshness.state=unknown` (never "fresh").
- **Provenance/metadata audit:** diagnostic counts for missing/invalid coords, missing obs/retrieval time, unknown provenance/scope, future observed_at, temporal fields in parameters, and duplicate groups (flagged, not deleted).
- **Operational diagnostics:** runtime scheduler/fetch status (configured/missing_config/last_error/last_success/consecutive_failures/fresh) joined with persisted-evidence health; missing provider/credential is reported, not fabricated.
- **Cross-domain investigation/context:** deterministic, evidence-grounded bundle for a location/window; alignment gate refuses cross-scale numeric comparison unless explicitly requested (`allow_cross_scale=true`) and labels it exploratory; no domain invented from absence; no causal claims.
- **Missing-data transparency:** distinguishes absent buckets vs present-but-invalid samples vs undated entries; reports gap runs and cadence; states that absence is not by itself evidence of a missing measurement.
- **Existing strengths preserved (confirmed by tests):** analytics unit gating/missingness/coverage/anomalies-as-statistical-outliers (not verified events), cross-domain association gating (no causation), forecast interpretation labels model kind (external vs internal) and keeps weak/unvalidated forecasts provisional, evidence-number consistency guard for interpretations.

## Contract / coordination notes (for main agent)

- New endpoints are on already-mounted routers (no `server.js` change):
  - `/api/environmental/source-health`, `/provenance-audit`, `/trust-summary`, `/diagnostics`, `/investigation`, `/investigation/context` (query: `lat,lon,radius_km,from,to,domains,allow_cross_scale` for investigation).
  - `/api/environmental-analytics/missing-data` (query: `source,variable,from,to,resolution,bbox,station`).
- `GET /api/environmental/events` now accepts `bbox` (additive).
- No shared-contract schema break; responses are additive and carry explicit limitations/provenance.

## Regression tests added

- `pern-backend/__tests__/intel-trust-investigation.test.js` (14 tests)
  - deterministic: missing-data gap/invalid/undated + single-point cadence; source-trust classification (no conflation) + freshness-unknown rule; investigation alignment gate (cross-scale refuse/explicit exploratory, missing-unit refuse).
  - mounted-router (real DB when available, skips DB cases if unavailable): source-health shape/freshness basis/no score; provenance-audit diagnostic shape; trust-summary taxonomy/no score; diagnostics combines runtime+health+audit and states "never fabricated data"; investigation context domain/alignment/limitations; investigation bad-coord 400; analytics missing-data real-source report + missing-param 400.
- `pern-ai/tests/test_cycle_intel_trust.py` (3 tests)
  - missing-data gaps/invalid/undated + single-point no-fake-cadence; evidence_violations rejects unbacked numbers.

## Test runs (exact)

- `cd pern-backend; npx vitest run __tests__/int-5-analytics.test.js __tests__/int-6-interpretation.test.js --reporter=verbose`
  - **2 test files passed, 73 tests passed** (duration 77.73s). (stderr warnings seen during run: DB local-connection notice, Redis unavailable fallback, expected 400 validation logs from route tests.)
- `cd pern-backend; npx vitest run __tests__/intel-trust-investigation.test.js --reporter=verbose`
  - **1 test file passed, 14 tests passed** (duration 3.66s).
- `cd pern-ai; .\.venv\Scripts\python.exe -m pytest tests/test_cycle_intel_trust.py tests/test_analytics.py tests/test_interpretation.py -q`
  - **41 passed, 1 warning in 3.43s** (warning: StarletteDeprecationWarning from fastapi testclient/httpx; pre-existing).

Syntax checks: `node --check` passed for `routes/environmental.js`, `routes/environmental-analytics.js`, `services/source-trust.js`, `services/missing-data.js`, `services/environmental-investigation.js`.

## Blockers / notes

- **Pre-existing blocker (fixed):** duplicate `const scopes` in `pern-backend/services/source-trust.js` caused import-time SyntaxError; removed duplicate. Reported to orchestrator; orchestrator restarted backend.
- I did not run the full pern-ai suite (275 baseline) to avoid slow/non-relevant integration surfaces; ran targeted analytics/interpretation/cycle suites (41 passed). Full suite can be run by main agent if desired.
- Device ownership/access-control review (workstream 6): I did not edit device routes (outside ownership). Recommend confirming device-scoped endpoints enforce authenticated owner/org checks consistently (existing patterns) before exposing device-derived evidence more broadly; no code change made here.
- Per instructions: no commit, no shared-server restart by me, no actuator/equipment/external-notification triggers, no fabricated data.
