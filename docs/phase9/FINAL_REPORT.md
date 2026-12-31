# Phase 9 — Final Report (Environmental Area Intelligence)

Date: 2026-12-28. Target: `D:\YASEZ_HOME\projects\PERN-Clean` (`main` @
`4757804`, uncommitted work preserved, **0 staged, no commit/push**).
Original workspace verified untouched throughout: `4635819`, 132 entries.
DB `pern_clean_dev`; `model_registry` rows = **0** (verified by direct count).

## Worker execution reality (honest)

Eight Phase 9 subagents were dispatched under `docs/phase9/OWNERSHIP.md`.
The inference service accepted them, workers produced real code between
02:43–02:45, then **all eight were cut off by "Free usage limit reached"**
and the harness server restarted twice more during verification. Per the
resilience protocol (no blind retries), the orchestrator integrated the
on-disk work, fixed the defects found, completed the missing frontend/docs
pieces, and verified everything independently. No worker completion claim
below rests on a worker's word — each was re-run or re-probed.

## What landed by worker scope

| Worker | Delivered (verified) |
|---|---|
| W1 Area Intelligence | Backend `formatAreaProfile` + `GET /investigation/profile` (Explorer/aera spellings), payload builders; **orchestrator added `AreaIntelligence.tsx` page, route mount, nav item** (W8 handoff executed) |
| W2 Virtual Sensors | Eligibility-window bug fixed (default limit 500→2000 + `tableTotalRows`/`windowTruncated`), absolute-humidity 100× unit bug, heat-index below-80°F rule; scratch probes removed |
| W3 Forecasting | Catalog audit (7 served variables; virtual_sensor/ndvi honestly unserved), multiv-var SUMMARY inspected (experimental, nothing promoted), benchmark live; launcher default port → 8013 (orchestrator) |
| W4 Analytics | `GET /environmental-analytics/brief` (+contract entries), pern-ai Pettitt/anomaly-runs/Mann-Whitney + `/change-detection`/`/brief`; sparse-series honesty gate (orchestrator). **Incomplete: Analytics.tsx UI panel** |
| W5 AI Evidence | Structured provenance (`evidence_class`/`observed_at`/`retrieved_at`/`geo_scope`), `auditEvidenceGrounding` (simulated-as-measurement + unsupported-claim blocking, verified→provisional capping), AI.tsx grounded-findings panel; python parity |
| W6 Geospatial | Atlas routes/registry edits; event-timeline envelope (verifiable vs candidate, honest empty); per-source evidence table (`W6_PROGRESS.md`) |
| W7 Providers/Reports | **Saved-investigations & watchlists UI in Reports.tsx** (create/open/reopen/delete, watchlist CRUD/items) over tenant-scoped W7 routes |
| W8 UX/Placeholders | Honesty fixes (Support/History/DigitalTwin/Firmware/Sensors), `w8-placeholder-honesty` tests, nav handoff descriptor; **inventory completed by orchestrator** (`W8_INVENTORY.md`: 61 pages, ~0 placeholder hits) |

## Orchestrator defects found & fixed

1. W5 audit regression: simulated-count `data_quality` finding blocked by
   "ground-station" in its source label → narrow disclaimer exemption.
   (Surfaced as 1 failing int-6 test; now 43/43.)
2. W2/W5 test expectations corrected where arithmetic/class semantics were
   wrong (no assertions weakened — W5 still asserts physical class for all
   row-derived evidence).
3. pern-ai: launcher default port 8000→8013; `evidence_grounding` attached
   on guard clean path; brief sparse-series `insufficient_data` gate.
4. Cold-start artefacts classified, not hidden: agri-atlas 503s and
   soilgrids `unavailable` occur only while pern-ai raster processing is
   cold; warm behaviour verified live (`historical`, atlas 200).

## Verified results (orchestrator runs, 2026-12-28)

- Frontend: `tsc --noEmit` exit 0; `npm test` **284/284 (27 files)**;
  `npm run build` exit 0.
- Backend: `node --check` clean on touched files; `npm test`
  **1501/1501 (96 files)** — includes SQL-interpolation audit.
- pern-ai: pytest **322/322 passed**.
- Live (200): `/api/forecast/tasks`, `/api/environmental-analytics/availability`,
  `/api/environmental-analytics/brief`, `/api/environmental/source-health`,
  `/api/environmental/investigation`, `/api/environmental/investigation/profile`,
  `/api/interpretation/findings`, `/api/derived-forecast/eligibility`,
  `/api/atlas/layers|categories|event-timeline|fields`, `/api/reports/watchlists|investigations`, `/v1/benchmark`, `/v1/analytics/contract`.
- Round-trip: POST investigation (frontend payload shape) → 201 → DELETE → 200 → list `[]`.
- Browser (`.playwright-artifacts/phase9/w1/`): demo login → Area Intelligence
  deep link rendered real profile (828 air / 262 weather records, sections,
  gaps, Save/Watch actions, nav entry) → Reports. No pageerrors; repeated
  console 501s are the honest scheduled-briefs/provider probes.
- Original workspace: 132 entries @ `4635819` (unchanged). Clean repo: 0 staged.

## Capability classification

- **Production verified:** Area Intelligence profile (API + browser + save
  round-trip); saved investigations/watchlists end-to-end (API+DB+Reports UI);
  virtual-sensor eligibility fixes (live window fields); analytics brief +
  change-detection contracts (live); evidence-grounding audit (suites);
  forecast catalog honesty; W8 placeholder elimination (inventory + tests).
- **Implemented, constrained:** event timeline (empty without FIRMS
  credentials — correct); provider feeds needing WAQI/CAMS/FIRMS keys;
  tier-2+ virtual estimators (data-bound, honestly ineligible);
  multivariate experiments (experimental, registry empty).
- **Incomplete:** Analytics.tsx brief panel (W4 plan item 3 — API delivered,
  UI not); Predictions-page browser screenshot this cycle (catalog/suites
  verified instead); Historical Area Comparison + Scenario Simulation
  remain deferred/not-selected per `FEATURE_DECISIONS.md`.
- **Known divergence:** python brief gates missing-data below the
  distribution minimum n; JS brief retains its pre-existing rule. Both
  suites pass; flagged here rather than silently harmonised.

## Blockers (external, unchanged)

OpenCode free-usage limit blocks subagent completion (work integrated
directly instead); WAQI/CAMS/FIRMS credentials absent; `:8082` service not
part of this verification. No commits/pushes/resets/env edits were made.
Scratch file `pern-backend/__w7_probe.cjs` (Cycle 8) remains untracked and
untouched.
