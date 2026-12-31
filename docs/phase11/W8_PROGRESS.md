# Phase 11 W8 — Virtual Sensor Frontend Integration (progress)

Owner: W8. Scope only: `pern-frontend/src/pages/{VirtualSensors,CompareVirtualSensors}.tsx`,
`pern-frontend/src/components/DerivedVirtualForecastPanel.tsx`.
Consume-only/read-only: `lib/virtual-sensor-estimators/**` (W1), `lib/api-client.ts`.
No fake ML predictions, no placeholder numbers, no deployed-model claims while registry empty.

## Plan
- [ ] Audit: category labelling, `conf` heuristic presentation, DerivedVirtualForecastPanel hardcoded inputs
- [ ] Fix panel: real user inputs wired to `/derived-forecast/generate`, or honest DEMO labelling + disabled real submit
- [ ] Provenance/kind badges: formula-derived vs experimental proxy vs external product; ML empty state
- [ ] ML virtual sensors status panel: try/catch → honest unavailable, no invented backend route
- [ ] Tests `p11-w8-*`; verify tsc + targeted tests

## Audit findings (to fill)
_TBD_

## Needed api-client methods for orchestrator (document, do not edit api-client)
_TBD — see final section_

## Verification
_TBD_
