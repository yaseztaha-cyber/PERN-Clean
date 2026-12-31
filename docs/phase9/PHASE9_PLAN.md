# Phase 9 — Environmental Area Intelligence: Plan & Resilience Protocol

Baseline (verified 2026-12-27): `PERN-Clean` `main` @ `4757804`, 180 uncommitted,
0 staged, DB `pern_clean_dev`, migrations 0001/0002/0003 applied; services
`:5175/:3101/:8013/:8082` healthy; pern-ai DB guard fails closed; original
workspace untouched (`4635819`, 132 entries).

## Central product decision
**Environmental Area Intelligence** becomes the connecting experience: a
real, DB-backed location/AOI investigation that uses existing specialist
systems (Observatory, Atlas, Explorer, Predictions, Analytics, AI, Virtual
Sensors, Agriculture, Alerts, Reports, Providers) rather than replacing them.

## Priorities (P0 → P3)
- **P0:** Finish saved-investigation UI & watchlist workflow; virtual-sensor
  eligibility/derivation; forecast catalog + artifact verification; incomplete
  analytics contracts; environmental brief endpoint; provider evidence table;
  high-impact UX/placeholders.
- **P1:** Area Intelligence profile (location/AOI → cross-domain evidence,
  historical change, forecasts, anomalies, provenance → save → watchlist →
  monitor → brief/report).
- **P2:** Selected new capabilities (see `FEATURE_DECISIONS.md`).
- **P3:** Navigation, responsiveness, provider-health visibility, data trust,
  documentation.

## Resilience protocol (in response to Cycle 8 inference limits)
1. Each worker gets a bounded scope and explicit durable deliverables:
   code + tests + short progress note in `docs/phase9/<W#>_PROGRESS.md`.
2. Workers save progress incrementally; orchestrator integrates completed work
   continuously rather than waiting for all eight final reports.
3. Every worker verifies absolute path starts with `D:\YASEZ_HOME\projects\PERN-Clean\`
   before ANY edit; original workspace is never a cwd/target.
4. No repeated blind retries of an unavailable inference service: if a worker
   is rejected, integrate existing on-disk output and re-dispatch at most once
   after other useful work.
5. Never fabricate worker completion reports; classify every capability
   honestly (Production verified / Implemented, constrained / Experimental /
   Incomplete-placeholder).
6. Shared files are edited by ONE assigned owner only (see `OWNERSHIP.md`).

## Verification protocol
Frontend `tsc --noEmit`, full `npm test`, `npm run build`; backend `node --check`
+ full `npm test` (incl. SQL-interpolation audit); pern-ai full pytest;
authenticated browser journeys on `:5175` with artifacts in
`PERN-Clean/.playwright-artifacts/phase9/`.
