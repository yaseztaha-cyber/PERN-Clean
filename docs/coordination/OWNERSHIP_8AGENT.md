# Eight-Agent Product Completion Cycle — Ownership Contract

Target: `D:\YASEZ_HOME\projects\PERN-Clean` ONLY (branch `main` @ `4757804`,
145 pre-existing uncommitted entries — preserve all of them).
Original `D:\YASEZ_HOME\projects\workspace-019f7d50-064b-703e-96f9-3c82f175cbd5`:
READ-ONLY. Never a cwd, never an edit target, never a browser/test cwd.
(Prior cycle a worker edited two original files by mistake; they were restored
byte-for-byte and the original verified back to 132 entries. Verify the
absolute path of EVERY file you touch starts with `PERN-Clean\`.)

Services (shared, do not restart): frontend `:5175`, backend `:3101`,
pern-ai `:8013`, actuator WS `:8082`; DB `pern_clean_dev` (clean only).
Browser artifacts: `PERN-Clean\.playwright-artifacts\w<N>` (pre-created).
Authenticated browser flow: landing → "Enter the Platform" → Login →
"Continue with Demo Account" (demo mode verified server-side) → Skip Tour.
Hash navigation must be same-document (set `location.hash`), or a hard reload
drops back to the public landing entry.

## Orchestrator-only files (no worker edits; report needs instead)

`pern-backend/server.js`, all `package.json`, `vite.config.*`,
`vitest.config.*`, `src/index.css`, `src/components/ui/ds.tsx`,
`src/components/page-kit.tsx`, `src/App.tsx`, `.env*`, existing migration
files, `docs/coordination/*`. New route mounts / new page routes: report to
orchestrator; prefer extending your own already-mounted routers/pages.

## Worker ownership

- **W1 Forecasting/models:** `pern-ai/app/forecasting/**`, `pern-ai/app/ml/**`,
  backend forecast route/services (`routes/forecast*.js`, `services/*forecast*`
  if present), frontend `src/pages/Predictions.tsx`, `src/pages/Weather.tsx`.
  Tests `test_w1_*` / `w1-*`. Doc `docs/cycle8/W1_FORECASTING.md`.
- **W2 Virtual sensors:** backend `services/*virtual-sensor*`, `routes/*virtual*`
  (inspect actual names first), frontend `VirtualSensors.tsx`,
  `CompareVirtualSensors.tsx`. Tests `w2-*`. Doc `W2_VIRTUAL_SENSORS.md`.
- **W3 Analytics/anomaly:** backend `services/environmental-analytics.js`,
  `services/missing-data.js`, `routes/environmental-analytics.js`,
  `pern-ai/app/analytics/**`, frontend `Analytics.tsx`. Tests `w3-*`.
  Doc `W3_ANALYTICS.md`.
- **W4 AI interpretation/investigation:** backend `routes/environmental.js`
  (sole owner), `services/environmental-interpretation.js`,
  `services/environmental-investigation.js`, AI copilot/root-cause services,
  `pern-ai/app/interpretation/**`, frontend `AI.tsx`, `Chatbot.tsx`.
  Tests `w4-*`. Doc `W4_AI_INVESTIGATION.md`.
- **W5 Geospatial/satellite:** frontend `components/GlobalSensorMap.tsx`,
  `components/map.tsx` (+ other `*map*` components), `EnvironmentalAtlas.tsx`,
  `GlobalSensorsV3.tsx`, `RealSensorMap.tsx`, `Explorer.tsx`, `PlumeMap.tsx`,
  `MapsWeatherHub.tsx`; backend `routes/atlas.js`,
  `services/map-layer-registry.js`, `pern-ai/app/atlas/**`. Tests `w5-*`.
  Doc `W5_GEOSPATIAL.md`.
- **W6 Providers/ingestion/devices:** backend ingestion/provider/scheduler
  services (`services/*ingestion*`, `*provider*`, `*source*` incl.
  `source-trust.js`), `protocols/*` (never trigger actuators/equipment),
  frontend `DataSources.tsx`, `TrustDashboard.tsx`. Tests `w6-*`.
  Doc `W6_PROVIDERS.md`.
- **W7 Alerts/reports/monitoring/new workflows:** backend alerts/automation/
  reports/notifications routes+services; NEW saved-investigations/watchlist
  modules (new files; attach to your own mounted router); ONLY W7 may add ONE
  new additive migration file and apply it to `pern_clean_dev` (report it).
  Frontend `Alerts.tsx`, `NotificationsCenter.tsx`, `Automation.tsx`,
  `RuleGenerator.tsx`, `Reports.tsx`. Tests `w7-*`. Doc `W7_WORKFLOWS.md`.
- **W8 UX/placeholders/integration:** `src/layouts/nav.ts`,
  `src/components/ux1/**`, and pages not owned above: Dashboard, Observatory,
  Agriculture, Sensors, Devices, DeviceDetail, DeviceHub, DeviceHealthDashboard,
  DeviceLifecycle, DeviceConnection, DeviceSetupGuide, ConnectionTest,
  SensorCalibration, Firmware, Settings, SystemStatus, Compliance, Vulnerable,
  DigitalTwin, Showcase, SecurityAudit, SignalFlow, RealDataValidation,
  Knowledge, KnowledgeHub, References, Resources, Support, History, Research,
  MonitorHub, ApiConsole, Login/Register/auth pages. Docs
  `W8_INVENTORY.md` + `W8_UX_PLACEHOLDERS.md`. Tests `w8-*`.

## Rules for every worker

- One owner per file. If your change needs another worker's file or a shared
  file, STOP and report the exact need to the orchestrator.
- Real APIs/data only. No mock/demo/simulated data presented as live; no
  fabricated coordinates, timestamps, credentials, model performance.
- Keep measured / satellite-derived / modeled / virtual / forecast /
  simulated distinctions and observation-time vs retrieval-time separate.
- `node --check` every backend file you touch; run your owned tests; run
  `npx tsc --noEmit` (frontend) if you touch frontend.
- Classify each capability in your report: Production verified /
  Implemented, constrained / Experimental / Incomplete-placeholder.
- No commits, no resets/clean, no server restarts, no env edits, no
  actuator/equipment/external-notification triggers.
