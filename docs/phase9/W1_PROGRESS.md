# Phase 9 W1 — Environmental Area Intelligence (progress)

Target root: `D:\YASEZ_HOME\projects\PERN-Clean\` only. Original workspace
read-only. No commits/pushes/resets/env edits.

## Status

- [x] Backend profile service: `formatAreaProfile` / `buildAreaProfile` in
  `services/environmental-investigation.js` (worker, pre-cutoff) —
  sections only for domains with persisted evidence; absent domains are
  availability notes; retrieval time reported null with note; source
  classes/units/scopes per section; `persist` block points at W7 routes.
- [x] Route `GET /api/environmental/investigation/profile` in
  `routes/environmental.js` accepting Explorer spellings (`lat/lng/r_deg`)
  and `?area=lat,lon[,radius_km]` via `normalizeProfileRequest`.
- [x] Payload builders: `savedInvestigationPayload`, `reopenInvestigationArgs`,
  `watchlistLocationItem` (pure, tested).
- [x] Backend tests `__tests__/w1-area-profile.test.js` — pass.
- [x] **Frontend page `src/pages/AreaIntelligence.tsx`** (orchestrator,
  2026-12-28): deep-link aware (`?lat=&lng=&r=`, `?area=`; Null-Island
  safe, mirrors Explorer `parseAoiParams`), coordinates form with no
  assumed default, renders findings/sections/absent-domains/limitations
  from the live profile, Save investigation → `POST /api/reports/investigations`,
  Watch this place → `POST /api/reports/watchlists/:id/items` (location
  item). Honest error/empty states; nothing synthesised client-side.
- [x] Route mount `/area-intelligence` in `App.tsx` + first overview nav
  item in `layouts/nav.ts` (executing W8 `AREA_INTELLIGENCE_HANDOFF`);
  W8 test expectations updated (38 → 39 nav items).
- [x] Frontend tests `src/__tests__/w1-area-intelligence.test.ts` (12) — pass.

## Verification (orchestrator, 2026-12-28)

- Live: `GET /api/environmental/investigation/profile?lat=30.05&lng=31.25&radius_km=25` → 200, `kind=area_intelligence_profile`.
- Live round-trip with the exact frontend save payload shape:
  `POST /api/reports/investigations` → 201 (id 9) → `DELETE` → 200 → list `[]`
  (probe row removed; DB left as found).
- Browser (`.playwright-artifacts/phase9/w1/`): demo login → `#/area-intelligence?lat=30.05&lng=31.25&radius_km=25`
  rendered real profile — status `partial_withheld`, 828 air records / 5 sources,
  262 weather records / 4 sources, labelled findings, Save/Watch actions, nav
  entry present. No pageerrors (repeated honest 501 console probes only).
- Suites: frontend 284/284, backend 1501/1501, pern-ai 322/322, build exit 0.

## Classification

Production verified (backend profile + save/watchlist round-trip + browser
render). Cross-domain depth remains constrained by persisted coverage
(absent domains reported, not filled).
