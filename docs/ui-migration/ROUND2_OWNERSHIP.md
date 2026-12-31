# UI Structural Migration Round 2 — Ownership & Rules

Reference: `D:\YASEZ_HOME\projects\PERN-UI-Reference` (approved visual target).
App: `D:\YASEZ_HOME\projects\PERN-Clean\pern-frontend`.
Original workspace `...\workspace-019f7d50-...` is READ-ONLY and must never be a browser
automation working directory or artifact destination.

## Shared files (NEITHER UI agent edits)

`src/index.css`, `src/components/ui/ds.tsx`, `src/components/page-kit.tsx`,
`src/layouts/*`, `src/App.tsx`, `vite.config.ts`, `package.json`, backend, pern-ai.

Need a shared primitive? Create it in your own new file:
`src/components/ui/ui1-extra.tsx` (UI-1) or `ui2-extra.tsx` (UI-2), or a page-scoped
component folder (`src/components/<feature>/...`). Report anything that truly must
change in a shared file to the main agent.

## UI-1 ownership (core environmental workspaces)

Pages: `Dashboard.tsx`, `Observatory.tsx`, `EnvironmentalAtlas.tsx`, `Explorer.tsx`,
`MapsWeatherHub.tsx`, `Weather.tsx`, `PlumeMap.tsx`, `RealSensorMap.tsx`,
`GlobalSensorsV3.tsx`, `Map.tsx`, `Agriculture.tsx` (directory, field workspace,
crop health, assessments, soil, water, weather, history, reports sections).

Docs: `docs/ui-migration/STRUCTURAL_MIGRATION_AUDIT_UI1.md`,
`docs/ui-migration/PAGE_MIGRATION_MATRIX_UI1.md`.
Tests: `src/__tests__/ui1-*.test.tsx`.

## UI-2 ownership (intelligence, operations, platform)

Everything else, including: `Analytics.tsx`, `Predictions.tsx`, `Research.tsx`,
`ResearchWorkbench.tsx`, `BenchmarkResults.tsx`, `AI.tsx`, `Chatbot.tsx`,
`VirtualSensors.tsx`, `CompareVirtualSensors.tsx`, `Devices.tsx`, `DeviceDetail.tsx`,
`DeviceHealthDashboard.tsx`, `DeviceLifecycle.tsx`, `DeviceConnection.tsx`,
`DeviceSetupGuide.tsx`, `ConnectionTest.tsx`, `SensorCalibration.tsx`, `Firmware.tsx`,
`Sensors.tsx`, `Alerts.tsx`, `NotificationsCenter.tsx`, `Automation.tsx`,
`RuleGenerator.tsx`, `DataSources.tsx`, `TrustDashboard.tsx`, `Compliance.tsx`,
`SecurityAudit.tsx`, `ProtocolStatus.tsx`, `Knowledge.tsx`, `KnowledgeHub.tsx`,
`References.tsx`, `Resources.tsx`, `Reports.tsx`, `ApiConsole.tsx`, `SystemStatus.tsx`,
`Settings.tsx`, `Support.tsx`, auth pages, `DeviceHub.tsx`, `MonitorHub.tsx`,
`DigitalTwin.tsx`, `History.tsx`, `RealDataValidation.tsx`, `Showcase.tsx`,
`Vulnerable.tsx`.

Docs: `docs/ui-migration/STRUCTURAL_MIGRATION_AUDIT_UI2.md`,
`docs/ui-migration/PAGE_MIGRATION_MATRIX_UI2.md`.
Tests: `src/__tests__/ui2-*.test.tsx`.

## Browser verification rules

- Reference preview: `http://localhost:5186` (started by the main agent).
- PERN app: `http://localhost:5175` (backend `:3101`, pern-ai `:8013`).
- All screenshots/Playwright artifacts go under
  `D:\YASEZ_HOME\projects\PERN-Clean\.playwright-artifacts\ui1` (or `ui2`).
- NEVER run browser automation with the original workspace as cwd.

## Acceptance (per page)

Full reference composition reflected in the real page; hierarchy reconstructed;
legacy inner layout replaced where the reference is better; real PERN data;
existing interactions, permissions, filters, deep links, loading/error/empty
states preserved; no fake demo values; browser-verified and recorded.
