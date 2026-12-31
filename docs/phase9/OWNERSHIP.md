# Phase 9 — Eight-Worker Ownership Contract

ONLY `D:\YASEZ_HOME\projects\PERN-Clean` is authorized. Original
`D:\YASEZ_HOME\projects\workspace-019f7d50-064b-703e-96f9-3c82f175cbd5` is
READ-ONLY (never edit, never cwd, never browser/test cwd). Verify EVERY absolute
path before editing. Preserve all 180 pre-existing uncommitted entries.
No commits, resets, clean, env edits, server restarts, actuator/equipment/
external-notification triggers. Browser artifacts: `.playwright-artifacts/phase9/w<N>`.

## Orchestrator-owned shared files (no worker edits; request changes)
`pern-backend/server.js`, `src/App.tsx` (route mount for new AreaIntelligence
page), `src/index.css`, `src/components/ui/ds.tsx`, `src/components/page-kit.tsx`,
`package.json`, `vite.config.*`, `vitest.config.*`, `.env*`, existing migrations
(0001–0003), `database/migrations/` (new migrations via W1/W7 request only),
`docs/phase9/{PHASE9_PLAN,OWNERSHIP,FEATURE_DECISIONS,INTEGRATION_LOG}.md`.

## Worker scopes (disjoint files)

- **W1 — Environmental Area Intelligence & Investigation (highest priority)**
  Backend: `services/environmental-investigation.js`, `routes/environmental.js`
  (sole owner of investigation routes; keep existing source-health/trust/
  diagnostics/provenance-audit routes intact), `services/w7-workflows.js` read
  only (W7 owns its DB CRUD). Frontend: NEW `src/pages/AreaIntelligence.tsx`
  and `src/components/areaintelligence/*`. Tests `w1-*` / `test_w1_*`.
  Progress `docs/phase9/W1_PROGRESS.md`.
- **W2 — Virtual Sensor Intelligence**
  `services/derived-virtual-forecast.js`, virtual-sensor services/routes,
  `src/pages/VirtualSensors.tsx`, `src/pages/CompareVirtualSensors.tsx`,
  eligibility probe (remove leftover `w2-tmp-probe.js` when finished).
  Tests `w2-*` / `test_w2_*`. Progress `W2_PROGRESS.md`.
- **W3 — Forecasting, Model Intelligence & Benchmarking**
  `services/ai-forecast-client.js`, `services/derived-virtual-forecast.js`
  read-only (W2), `routes/forecast.js`, `routes/derived-forecast.js`,
  `pern-ai/app/forecasting/**`, `pern-ai/app/ml/forecast.py`,
  `pern-ai/experiments/**`, `src/pages/Predictions.tsx`, `src/pages/Weather.tsx`.
  Tests `w3-*` / `test_w3_*`. Progress `W3_PROGRESS.md`.
- **W4 — Environmental Analytics & Change Intelligence**
  `services/environmental-analytics.js`, `services/missing-data.js`,
  `routes/environmental-analytics.js`, `pern-ai/app/analytics/**`,
  `src/pages/Analytics.tsx`. Tests `w4-*` / `test_w4_*`. Progress `W4_PROGRESS.md`.
- **W5 — AI Environmental Research & Evidence Intelligence**
  `routes/interpretation.js`, `services/environmental-interpretation.js`,
  `pern-ai/app/interpretation/**`, `src/pages/AI.tsx`, `src/pages/Chatbot.tsx`.
  Tests `w5-*` / `test_w5_*`. Progress `W5_PROGRESS.md`.
- **W6 — Geospatial, Satellite & Environmental Event Intelligence**
  `routes/atlas.js`, `services/map-layer-registry.js`, `pern-ai/app/atlas/**`,
  `src/components/GlobalSensorMap.tsx`, `src/components/map.tsx`,
  `src/pages/{EnvironmentalAtlas,GlobalSensorsV3,RealSensorMap,Explorer,PlumeMap,MapsWeatherHub}.tsx`.
  Leaflet retained. Tests `w6-*` / `test_w6_*`. Progress `W6_PROGRESS.md`.
- **W7 — Providers, Monitoring, Alerts & Reports**
  `services/sources/**`, `services/global-ingestion.js`, `services/source-trust.js`,
  `services/w7-workflows.js`, `routes/reports.js`, `routes/alerts.js`,
  `routes/alert-rules.js`, `routes/automation.js`, `src/pages/{DataSources,TrustDashboard,Alerts,NotificationsCenter,Automation,RuleGenerator,Reports}.tsx`.
  `services/environmental.js` evidence queries via W1 coordination. Tests `w7-*`.
  Progress `W7_PROGRESS.md`.
- **W8 — Product UX, Placeholders & Experience Architecture**
  `src/layouts/nav.ts`, `src/components/ux1/**`, and pages NOT owned by W1–W7
  (Dashboard, Observatory, Agriculture, Sensors, Devices*, Settings, Compliance,
  DigitalTwin, RealDataValidation, Knowledge*, Support, History, ApiConsole,
  auth pages, etc.). Deliver `docs/phase9/W8_INVENTORY.md` (traceable inventory
  + honest counts) and `W8_PROGRESS.md`. Tests `w8-*`.

## Required handoffs
W1↔W8 (central UX/nav), W1↔W6 (AOI & geo evidence), W1↔W7 (saved investigations,
watchlists, monitoring, reports), W2↔W3 (virtual estimates vs forecasts),
W4↔W5 (findings as AI evidence), W6↔W7 (satellite/provider evidence & monitoring).
Shared-file needs go to the orchestrator; do not edit another worker's files.
