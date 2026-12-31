# Phase 9 W7 — Providers, Monitoring, Alerts & Reports (progress)

Target root: `D:\YASEZ_HOME\projects\PERN-Clean\` only. No real
notification/actuator triggers executed. WAQI/CAMS/FIRMS credentials absent
→ truthfully unavailable.

## Landed (worker, 2026-12-28 02:43–02:44, verified by orchestrator)

- **Saved-investigation & watchlist UI in `src/pages/Reports.tsx`** — the
  Cycle-8 missing piece: loads `GET /api/reports/investigations` +
  `/watchlists`, create investigation, open/reopen (status), delete,
  create/delete watchlist, add/remove items, add investigation to
  watchlist. Tenant+owner scoped via backend; honest load-error state
  ("nothing shown here was invented locally"); success toasts only after
  server confirmation. Payload builders mirror backend validators
  (`buildInvestigationPayload`, `buildWatchlistItemPayload`,
  `watchTargetForInvestigation`).
- `routes/reports.js` / `services/source-trust.js` edits (same window).

## Orchestrator verification (2026-12-28)

- Live: `GET /api/reports/watchlists` → 200 `[]`;
  `GET /api/reports/investigations` → 200 `[]`.
- Round-trip with W1 frontend payload shape: POST investigation → 201,
  DELETE → 200, list → `[]` (probe row removed).
- Browser: Reports page rendered post-login in the Phase 9 journey
  (`.playwright-artifacts/phase9/w1/reports.png`); scheduled-briefs probe
  returns honest 501/unavailable (repeated console 501s are that probe).
- Backend suite 1501/1501 includes `w7-workflows.test.js`.
- Cold-start note: agriculture source-health initially reported soilgrids
  `unavailable` while pern-ai raster processing was cold; once warm the
  same endpoint reports `historical`/available (verified live). The
  `agri-orchestration` cache test timed out only during cold start.

## Provider evidence

Per-source classes/records: see `W6_PROGRESS.md` evidence table
(source-health is W7/W6 shared surface). Credential-dependent sources
(WAQI live fetch, CAMS, NASA FIRMS) remain unavailable without keys —
reported, never fabricated.

Classification: Production verified for saved investigations/watchlists
(API+DB+browser). Monitoring/alert provider feeds: Implemented, constrained.
