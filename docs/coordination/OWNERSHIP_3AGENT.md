# Three-Agent UX / Mapping / Intelligence Cycle — Ownership

Target: `D:\YASEZ_HOME\projects\PERN-Clean` only.
Original workspace: read-only; never a cwd for browser automation or tests.
Browser artifacts: `PERN-Clean\.playwright-artifacts\{ux1,maps,intel}`.
Shared services: frontend `:5175`, backend `:3101`, pern-ai `:8013`,
actuator WS `:8082`; DB `pern_clean_dev`. Do not restart shared servers.

## Files owned by the main agent (no subagent edits)

`pern-backend/server.py` is n/a; `pern-backend/server.js`, root/backend/frontend
`package.json`, `vite.config.ts`, `vitest.config.*`, `src/index.css`,
`src/components/ui/ds.tsx`, `src/components/page-kit.tsx`, database migrations,
`.env*` files, `docs/coordination/*`.

Need a shared change? Report it; the main agent applies it.

## Subagent 1 (UX / IA / workflows)

Frontend only:
`src/App.tsx`, `src/layouts/*`, navigation/shell components, and these pages:
Dashboard, Observatory, Explorer, MapsWeatherHub, PlumeMap, Weather,
Agriculture, Predictions, Analytics, AI, Chatbot, VirtualSensors,
CompareVirtualSensors, Devices, DeviceDetail, DeviceHealthDashboard,
DeviceLifecycle, DeviceConnection, DeviceSetupGuide, ConnectionTest,
SensorCalibration, Firmware, Sensors, Alerts, NotificationsCenter, Automation,
RuleGenerator, DataSources, TrustDashboard, Compliance, SecurityAudit,
ProtocolStatus, Knowledge, KnowledgeHub, References, Resources, Reports,
ApiConsole, SystemStatus, Settings, Support, DeviceHub, MonitorHub,
DigitalTwin, History, RealDataValidation, Showcase, Vulnerable, auth pages.

New UX components in `src/components/ux1/*`; tests `src/__tests__/ux1-*`.
Docs: `docs/ux/UX_AUDIT.md`, `docs/ux/WORKFLOWS.md`.

## Subagent 2 (Mapping / filters / engine)

Frontend map surface:
`src/components/map.tsx` and any `src/components/*map*` files,
`src/pages/GlobalSensorsV3.tsx`, `RealSensorMap.tsx`, `Map.tsx`,
`EnvironmentalAtlas.tsx`, map hooks/libs under `src/lib/*map*`/`geo*`.
Backend: `pern-backend/routes/atlas.js`, `services/map-layer-registry.js`.

Must NOT edit `App.tsx`, `index.css`, `ds.tsx`, `page-kit.tsx`,
`routes/environmental.js` (report needs to main/Subagent 3).
Tests: `src/__tests__/maps-*`, `pern-backend/__tests__/maps-*`.
Docs: `docs/maps/MAP_ENGINE_EVALUATION.md`, `docs/maps/FILTER_AUDIT.md`.

## Subagent 3 (Intelligence / data trust / reliability)

Backend + pern-ai only:
`pern-backend/services/*` (ingestion, sources, provenance, source health,
analytics, interpretation, AI), `routes/environmental.js`,
`pern-ai/app/{analytics,forecasting,interpretation,ml,model_lab.py}`,
pern-ai experiments/registry artifacts.
New modules welcome; do not edit existing frontend files or `server.js`.
Tests: `pern-backend/__tests__/intel-*`, `pern-ai/tests/test_cycle_*.py`.
Docs: `docs/intelligence/CYCLE_REPORT.md`.

## Coordination rules

- One owner per file; no simultaneous edits.
- API contract changes: announce in your report; main mediates.
- Preserve every pre-existing modification in the working tree.
- No commits, no resets, no clean, no destructive deletes.
- Never trigger real actuators, equipment or external notifications.
