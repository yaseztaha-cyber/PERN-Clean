# PERN Page Migration Matrix

Mapping of every PERN frontend page to the closest page in the approved UI
reference (`PERN-UI-Reference`, 26 pages), with the functionality that must be
preserved and its migration status.

- App: `pern-frontend` (React 19, TypeScript, Vite, HashRouter, Tailwind 3.4, Leaflet, Recharts, en/ar i18n).
- Reference: `PERN-UI-Reference` ("Tidal Ink" design language).
- Status date: 2026-12-23.
- `Migrated` = page composition migrated to the reference language. `API connected` lists the
  API calls the page makes (or the client-side source it reads). `Browser verified` = checked
  rendering in a browser.

> Verification: round 1 ran while the shared dev services were down after a session restart, so
> migrated pages were checked on a private Vite preview (`:5183`) with the backend down.
> Round 2 ran with `:5175`, `:3101` and `:8013` back up, and migrated pages were re-checked in
> the live app with the demo account. See UI_MIGRATION_NOTES.md for the exact verification.

## Reference page coverage

| Reference page | Closest PERN page(s) | Coverage |
| --- | --- | --- |
| Dashboard | `/` Dashboard | Migrated |
| Observatory | `/observatory` Observatory | Migrated |
| Atlas | `/atlas` Environmental Atlas | Migrated |
| Earth | `/explorer` Earth Explorer | Partial (map + environmental profile; no globe or draw tools) |
| Fields | `/agriculture` Agriculture | Partial (field register inside a larger workspace) |
| Field | `/agriculture` Agriculture | Partial (field detail is a panel, not a routed page) |
| FieldNew | `/agriculture` Agriculture | Partial (field creation form, no dedicated reference-style wizard) |
| FieldLive | `/virtual-sensors` Virtual Sensors | Partial (live estimates, not field-bound) |
| FieldCompare | `/compare-virtual-sensors` Compare Virtual Sensors | Partial (compares sensors, not fields) |
| Analytics | `/analytics` Analytics, `/reports`, `/history` | Migrated (Analytics) |
| Predictions | `/predictions` Predictions | Migrated |
| Intelligence | `/ai` AI Engine, `/chatbot` AI Assistant | Not migrated |
| Devices | `/devices` Devices | Migrated |
| DeviceOps | `/devices/:deviceId`, `/device-connection`, `/device-health`, `/device-lifecycle`, `/firmware`, `/calibration`, `/connection-test`, `/device-setup-guide`, `/device-hub` | Not migrated |
| Alerts | `/alerts` Alerts, `/notifications` Notification Center | Not migrated |
| RuleBuilder | `/automation` Rules, `/rule-generator` AI Rule Gen | Not migrated |
| GlobalSensors | `/global-sensors-v3` Global Sensors v3, `/sensors` Sensors | Partial (Sensors migrated) |
| Plume | `/plume-map` Plume Tracker | Migrated |
| SensorMap | `/real-sensor-map` Real Sensor Map, `/map` Global Sensor Map | Migrated (Real Sensor Map) |
| WeatherMap | `/weather` Weather, `/maps-weather` Maps & Weather | Not migrated |
| Knowledge | `/knowledge-hub`, `/knowledge`, `/resources`, `/references`, `/research` | Partial (hub migrated) |
| Governance | `/compliance`, `/vulnerable`, `/security-audit` | Not migrated |
| Investigations | None routed (`ResearchWorkbench.tsx` exists but is not routed) | No equivalent |
| Events | None | No equivalent |
| Outlook | None | No equivalent |
| Platform | `/settings`, `/system-status`, `/protocol-status`, `/api-console`, `/support`, `/showcase`, `/data-sources`, `/trust`, `/signal-flow`, `/monitor-hub` | Partial (System Status, Data Sources, Trust migrated) |

Reference pages with **no PERN equivalent**: Events, Outlook, Investigations (only an unrouted
workbench file exists). PERN has no page in these areas and none was invented.

## Matrix

| Page | Reference source | PERN functionality (API · state · actions · filters/forms · maps/charts · states · permissions · deep links) | Migrated | API connected | Browser verified |
| --- | --- | --- | --- | --- | --- |
| `pages/Dashboard.tsx` (`/`) | Dashboard | `get /v3/compliance/stats`, `get /v3/wind/forecast`, `getHealth`, CSV exports; `useData`/`useDevice`/`useAuth` state; live/simulation toggle, generate reading, export, navigate; EHI gauge + Recharts trend; system-health probe; loading/error inline; auth-gated | Yes | Yes — compliance stats, wind forecast, health, CSV export | Yes (:5175, backend up) |
| `pages/Observatory.tsx` (`/observatory`) | Observatory | `get /environmental/sources`, `get /environmental/latest`; 6 state hooks; domain navigation + Earth Explorer action; source registry; freshness pills; loading/error | Yes | Yes — environmental sources + latest readings | Yes (:5175, backend up) |
| `pages/EnvironmentalAtlas.tsx` (`/atlas`) | Atlas | `get /atlas/layers`, `/devices/locations/all`, `/atlas/fields`, `/atlas/fields/:id/observations`, `/atlas/raster/:obs/preview`, `/atlas/raster/difference`; 26 state hooks; layer visibility/opacity, basemap, WMS, NDVI raster/tile overlay, field polygons, sensor markers, observation compare; Leaflet map; loading/error; `?field=` deep link | Yes | Yes — Atlas, devices, raster preview, difference | Yes (:5175, backend up) |
| `pages/Sensors.tsx` (`/sensors`) | GlobalSensors / SensorMap | No fetch: reads `useData` physical/virtual readings; AQI gauge from EPA standards; CSV/XLSX export; simulation sliders call `updatePhysicalReading`; confidence/WHO checks; i18n; no deep links | Yes | N/A — live data via DataProvider | Yes (:5175, backend up) |
| `pages/Devices.tsx` (`/devices`) | Devices | `getDevices`, `saveDevice`, `deleteDevice`; create form (id/name/type); search + status filter persisted as `?q=/?status=`; delete confirm; loading/error/empty; i18n; fleet uptime | Yes | Yes — device CRUD | Yes (:5175, backend up) |
| `pages/Predictions.tsx` (`/predictions`) | Predictions | `getEHIHistory`, `getDemoReadings`, `seedDemoData`, `getDeviceCalibration`, `getDeviceReadings`, `pernForecast`; demo vs real branches; Recharts forecast + 30-day outlook; calibrated horizons; heuristic disclosure; loading/empty | Yes | Yes — EHI history, demo set, calibration, pern-ai forecast | Yes (:5175, backend up) |
| `pages/Analytics.tsx` (`/analytics`) | Analytics | `getEHIHistory`, `get /v3/compliance/trends`, CSV export; 7/14/30-day range persisted as `?days=`; Recharts line/radar/bar; stats band; skeleton/error | Yes | Yes — EHI history, compliance trends, CSV | Yes (:5175, backend up) |
| `pages/DataSources.tsx` (`/data-sources`) | Platform (sources) | `get /v3/ingestion/sources?active=true`, `/v3/ingestion/stats`, `/v3/ingestion/readings?limit=20`, `post /v3/ingestion/scan`; run global scan; Recharts line + pie; source registry/health; i18n; loading/empty | Yes | Yes — ingestion registry, stats, readings, scan | Yes (:5175, backend up) |
| `pages/SystemStatus.tsx` (`/system-status`) | Platform (status) | Probes `get /health`, `/live/status`, `/sensors`, `/protocols/status`; 15s polling + manual re-check; latency/status per service; loading | Yes | Yes — health, live status, sensors, protocols | Yes (:5175, backend up) |
| `pages/TrustDashboard.tsx` (`/trust`) | Platform (trust) | `fetch /api/v3/trust/scores`, `/anomalies`, `POST /recalibrate`; recalibrate action; Recharts bar; source factor details; anomaly list; loading/empty | Yes | Yes — trust scores, anomalies, recalibration | Yes (:5175, backend up) |
| `pages/KnowledgeHub.tsx` (`/knowledge-hub`) | Knowledge | Tab shell for Articles / Resources / References (renders `Knowledge`, `Resources`, `References` pages); local tab state; no API | Yes (hub shell) | N/A — static content | Yes (:5175, backend up) |
| `pages/PlumeMap.tsx` (`/plume-map`) | Plume | `fetch /api/v3/wind/forecast`, `/wind/plume-events`, `/wind/trajectory`; origin lat/lng + pollutant form; Leaflet trajectory/markers; wind list, plume events, trajectory facts; loading | Yes | Yes — wind forecast, plume events, trajectory | Yes (:5175, backend up) |
| `pages/RealSensorMap.tsx` (`/real-sensor-map`) | SensorMap | `getDeviceLocations` + OpenAQ city fetch; filter all/device/OpenAQ, search; Leaflet markers/circles/popups; selected-sensor detail + readings; i18n; loading/empty | Yes | Yes — device locations, OpenAQ | Yes (:5175, backend up) |
| `pages/Alerts.tsx` (`/alerts`) | Alerts | `getAlertHistory`, `getAlertStats`, `getAlertRules`, `acknowledgeAlertHistory`, `createAlertRule`, `deleteAlertRule`, `getThresholds`, `saveThreshold`, CSV exports; 25 state hooks; 15 form controls; Recharts pie/bar; `useSearchParams` deep links | Partial (header/tabs) | Yes — alerts, rules, thresholds | Yes (:5175) |
| `pages/NotificationsCenter.tsx` (`/notifications`) | Alerts (Notifications) | `getNotificationStatus/Log/Preferences`, `sendTestNotification`, `saveNotificationPreferences`, `deleteNotificationPreference`; 11 state hooks; auth-gated | No | Yes — notification service | No |
| `pages/Automation.tsx` (`/automation`) | RuleBuilder | `getAutomationRules`, `createAutomationRule`, `deleteAutomationRule`; 8 state hooks; 7 form controls; empty state | Yes | Yes — automation rules | Yes (:5175, backend up) |
| `pages/RuleGenerator.tsx` (`/rule-generator`) | RuleBuilder | `post /ai-tools/generate-rule`, `post /automation/rules`; prompt form; error handling | No | Yes — AI rule generation + save | No |
| `pages/AI.tsx` (`/ai`) | Intelligence | `get /ai-tools/stats`, `get /v3/compliance/trends`, `getSensorReadings`, `predictMaintenance`, `getAIStats`; Recharts bar; loading/error | Partial (header/tabs) | Yes — AI tools, compliance, sensors | Yes (:5175) |
| `pages/Chatbot.tsx` (`/chatbot`) | Intelligence | `getConversations`, `getConversationMessages`, `deleteConversation`, `updateConversationTitle`, `fetch /api/chatbot/stream`; auth role; 11 state hooks | No | Yes — chatbot conversations + stream | No |
| `pages/Agriculture.tsx` (`/agriculture`) | Fields / Field | `get/post /agriculture/fields`, `getAgriSourceHealth`, `getAgriForecast`, `put/post/delete`, `fetch /api/wapor/mapsets`, `/api/field-sensors/devices`; 80 state hooks, 19 form controls; Leaflet field map; `?field=` hash deep link; role-aware | Partial (header/tabs) | Yes — fields, agri forecasts, WaPOR, sensors | Yes (:5175) |
| `pages/Explorer.tsx` (`/explorer`) | Earth | `get /environmental/latest`, `/atlas/fields`, `/atlas/layers`; 15 state hooks; Leaflet + WMS; map click profile | Yes | Yes — environmental + Atlas | Yes (:5175) |
| `pages/Devices.tsx` detail: `pages/DeviceDetail.tsx` (`/devices/:deviceId`) | DeviceOps | `getDevice`, `getDeviceReadings`, `getDeviceHealthStatus`, `updateDevice`, `deleteDevice`, `updateDeviceStatus`; `useParams` route id; 9 state hooks | Yes | Yes — device detail | Yes (private preview :5183; not-found state) |
| `pages/DeviceHub.tsx` (`/device-hub`) | DeviceOps | Hub links to device workspaces; 2 state hooks; no API | Yes | N/A | Yes (:5175) |
| `pages/MonitorHub.tsx` (`/monitor-hub`) | Platform | Hub links to monitoring workspaces; no API | Yes | N/A | Yes (:5175) |
| `pages/MapsWeatherHub.tsx` (`/maps-weather`) | WeatherMap | Hub links to map/weather workspaces; no API | Yes | N/A | Yes (:5175) |
| `pages/DeviceConnection.tsx` (`/device-connection`) | DeviceOps | `getLiveStatus`, `getDeviceHealth`, `sendActuatorCommand`, `issueDeviceApiKey`, `revokeDeviceApiKey`, `getDeviceConfig`, `sendDeviceConfig`, `pushOta`; 25 state hooks, 15 form controls; empty/error | No | Yes — device provisioning + commands | No |
| `pages/DeviceSetupGuide.tsx` (`/device-setup-guide`) | DeviceOps | 4 state hooks; setup guidance; error handling; no API | No | N/A | No |
| `pages/ConnectionTest.tsx` (`/connection-test`) | DeviceOps | 3 state hooks; connection checklist | No | N/A | No |
| `pages/DeviceLifecycle.tsx` (`/device-lifecycle`) | DeviceOps | `getDevices`, `getDeviceReadings`; Recharts line; lifecycle table | No | Yes — devices + readings | No |
| `pages/DeviceHealthDashboard.tsx` (`/device-health`) | DeviceOps | `getDevices`, `getDeviceHealth`, `getDeviceHealthHistory`, `getSensorReadings`; Recharts line/area; loading | No | Yes — device health | No |
| `pages/Firmware.tsx` (`/firmware`) | DeviceOps | `getDevices`, `getFirmwareVersions`, `updateDeviceFirmware`, `createFirmwareVersion`, `deleteFirmwareVersion`; loading/empty | No | Yes — firmware registry | No |
| `pages/SensorCalibration.tsx` (`/calibration`) | DeviceOps | `getDevices`, `getDeviceCalibration`, `saveDeviceCalibration`; 8 state hooks, 4 forms | No | Yes — calibration | No |
| `pages/Weather.tsx` (`/weather`) | WeatherMap | `get /v3/wind/forecast`; 6 state hooks; Recharts line/bar; loading/empty | No | Yes — wind forecast | No |
| `pages/GlobalSensorsV3.tsx` (`/global-sensors-v3`) | GlobalSensors | `fetch /api/v3/virtual-sensors`, `/coverage`, `/schedule`; `getDevices`; Leaflet markers; Recharts bar/pie; 6 state hooks | Yes | Yes — virtual sensors + coverage | Yes (:5175) |
| `pages/GlobalSensorMap.tsx` (component, `/map`) | SensorMap | Leaflet global sensor map component; see `global-sensor-map.test.tsx` | No | Yes — device locations | No |
| `pages/Reports.tsx` (`/reports`) | Analytics | `get /v3/compliance/stats`, `/v3/compliance/trends`, `/v3/wind/forecast`; CSV exports; Recharts bar | Yes | Yes — compliance + wind + CSV | Yes (:5175) |
| `pages/History.tsx` (`/history`) | Analytics | `getEHIHistory`; Recharts line; empty state | No | Yes — EHI history | No |
| `pages/BenchmarkResults.tsx` (not routed) | Analytics | `listPublishedBenchmarks`, `getPublishedBenchmark`; Recharts line/bar; loading/empty | No | Yes — benchmarks | No |
| `pages/Settings.tsx` (`/settings`) | Platform (settings) | `getHealth`; 44 state hooks, 10 form controls; auth/role; loading/skeleton/error; preferences + demo controls | Partial (header/tabs) | Yes — health probe (+ local prefs) | Yes (:5175) |
| `pages/ProtocolStatus.tsx` (`/protocol-status`) | Platform (protocols) | `get /protocols/status`; 5 state hooks; empty state | Yes | Yes — protocols | Yes (:5175) |
| `pages/ApiConsole.tsx` (`/api-console`) | Platform (API console) | 8 state hooks, request form; Recharts pie | No | N/A — local sample responses | No |
| `pages/Support.tsx` (`/support`) | Platform (support) | `get /support/tickets`, `post /support/ticket`; 7 state hooks, 7 form controls; role-aware | No | Yes — support tickets | No |
| `pages/Showcase.tsx` (`/showcase`) | Platform | `getDevices`, `getSensorReadings`, `getAlertStats`, `getHealth`; Recharts line/spark; role | No | Yes — devices, readings, alerts, health | No |
| `pages/Compliance.tsx` (`/compliance`) | Governance | `get /v3/compliance/stats`, `/v3/compliance/trends`, `getSensorReadings`, CSV; Recharts bar; role | No | Yes — compliance | No |
| `pages/Vulnerable.tsx` (`/vulnerable`) | Governance | `getSensorReadings`; role-aware; 4 state hooks | No | Yes — sensor readings | No |
| `pages/SecurityAudit.tsx` (`/security-audit`) | Governance | `getAuditLogs`, `getSecurityStatus`; 6 state hooks | No | Yes — audit + security status | No |
| `pages/Knowledge.tsx` (`/knowledge`) | Knowledge | `chat`; 8 state hooks; search filter; loading/empty/error | No | Yes — assistant/chat | No |
| `pages/Resources.tsx` (`/resources`) | Knowledge | Static resources; 3 state hooks; role | No | N/A | No |
| `pages/References.tsx` (`/references`) | Knowledge | Static reference list; 5 state hooks | No | N/A | No |
| `pages/Research.tsx` (`/research`) | Knowledge | `getSensorReadings`, CSV export; Recharts bar/composed; loading/empty | Partial (header/tabs) | Yes — readings | Yes (:5175) |
| `pages/ResearchWorkbench.tsx` (not routed) | Investigations | `assessDataQuality`, `assessSensorHealth`, `listExperiments`, `listModels`, `listDatasets`, `listBenchmarks`, `getBenchmark`, `createExperiment`, `executeExperiment`, `reproduceExperiment`, `runBenchmark`, `promoteModel`; 23 state hooks, 6 forms | No | Yes — research pipeline | No |
| `pages/VirtualSensors.tsx` (`/virtual-sensors`) | FieldLive | `getSensorReadings`; Recharts composed; loading | Partial (header/tabs) | Yes — readings | Yes (:5175) |
| `pages/CompareVirtualSensors.tsx` (`/compare-virtual-sensors`) | FieldCompare | 5 state hooks, 2 forms; empty state | Yes | N/A — client-side comparison | Yes (:5175) |
| `pages/DigitalTwin.tsx` (`/digital-twin`) | None direct (closest FieldLive) | 5 state hooks; Recharts bar/area; role | Yes | N/A | Yes (:5175) |
| `pages/RealDataValidation.tsx` (`/real-data-validation`) | Platform (data quality) | 4 state hooks; empty state | No | N/A | No |
| `pages/SignalFlow.tsx` (`/signal-flow`) | Platform | Animated signal-flow diagram; no API | No | N/A | No |
| `pages/Login.tsx` (`/login`) | None (reference has no auth) | `useAuth`, demo login via `getDemoStatus`, 9 state hooks | No | Yes — auth | No |
| `pages/Register.tsx` (`/register`) | None | 8 state hooks, 4 forms; role | No | Yes — auth | No |
| `pages/ForgotPassword.tsx` (`/forgot-password`) | None | 4 state hooks; reset request form | No | Yes — auth | No |
| `pages/ResetPassword.tsx` (`/reset-password`) | None | 5 state hooks; `useSearchParams` token; reset form | No | Yes — auth | No |
| `pages/VerifyEmail.tsx` (`/verify-email`) | None | 4 state hooks; `useSearchParams` token | No | Yes — auth | No |
| `pages/AuthCallback.tsx` (not routed) | None | OAuth callback helper; no state | No | Yes — auth | No |
| `pages/Map.tsx` (not routed; `/map` renders `GlobalSensorMap`) | SensorMap | `getDeviceLocations`, `get /v3/compliance/trends`, `saveDeviceLocation`; Leaflet markers | No | Yes — locations | No |

## Method

1. Every route in `pern-frontend/src/App.tsx` was enumerated and matched to the closest
   reference page by purpose (not by name).
2. Each page file was scanned for `apiClient.*` calls, `fetch` URLs, `useState`/`useEffect`
   counts, form controls, map/chart libraries, deep-link mechanisms, permission hooks and
   loading/error/empty markers. The raw scan is kept in `inventory-raw.tsv` and
   `api-calls-raw.txt` in this directory.
3. Migration preserves logic and data flow; only composition and presentation change.
4. No capability was added to a PERN page because a reference page had it. Where the
   reference shows demo data, the PERN page keeps its real API data or an honest
   unavailable state.


---

# Round 2 - Deep structural migration

## UI-1 - Core environmental workspaces

# Page Migration Matrix - UI-1

Round 2 structural migration Â· 2026-12-23 Â· app `pern-frontend` Â· reference `PERN-UI-Reference`.

- **Visual structure migrated**: how much of the reference page arrangement is reflected.
- **Reference composition matched**: does the page use the reference's composition pieces
  (heading band, tabs, ruled rail/inspector, flat sections) rather than cards?
- **PERN data connected**: real PERN API / provider data wired (no reference mock values).
- **Functionality preserved**: every pre-migration interaction, state, filter, permission,
  deep link and loading/error/empty state still present.
- **Browser verified**: checked this round on `:5175` (demo session, backend `:3101`,
  pern-ai `:8013`), with artifacts in `.playwright-artifacts/ui1`.

| Page | Reference source | Visual structure migrated | Reference composition matched | PERN data connected | Functionality preserved | Browser verified |
| --- | --- | --- | --- | --- | --- | --- |
| Dashboard `/` | Dashboard | Yes - featured briefing + 296px ruled rail + ledger sections | Yes | Yes - `useData`/`useDevice`, compliance stats, wind forecast, health probe, exports | Yes - all actions, exports, live switch, text contracts kept | Yes - `:5175`, real demo session (screenshots `dashboard.png`, `dashboard-light-rtl.png`) |
| Observatory `/observatory` | Observatory | Yes - view tabs, ruled domain index, expandable evidence rows, registry ledger | Yes | Yes - `/environmental/sources`, `/environmental/latest` | Yes - all six domain links, chips, freshness, loading/error retry | Yes - `:5175`, real data (`observatory.png`) |
| Environmental Atlas `/atlas` | Atlas | Yes - map-first workspace, layers panel with category chips, bottom overlay legends/timeline, ruled inspector | Yes | Yes - `/atlas/*`, devices locations, WMS, NDVI | Yes - incl. `?field=` deep link; `atlas-deep-link.test.tsx` 3/3 | Yes - `:5175` (`atlas.png`) |
| Earth Explorer `/explorer` | Earth | Yes - viewport map with floating search, tabbed ruled area-profile inspector | Yes | Yes - `/environmental/latest`, `/atlas/fields`, `/atlas/layers`, WMS | Yes - map click profile, place search, weather/air, intersecting fields, coverage | Yes - `:5175`, live weather (`explorer.png`) |
| Maps & Weather `/maps-weather` | WeatherMap (grammar) | Yes - single heading band over five embedded views | Yes | Yes - inherited from each embedded view | Yes | Yes - Map and Weather tabs (`maps-weather.png`) |
| Weather `/weather` | WeatherMap | Yes - head band, reading band, large visual, ruled rail, analysis | Yes | Yes - Open-Meteo (live), `/v3/wind/forecast` verified rows, live sensor AQI | Yes - city fetch, humidity correlation, wind series, loading/error | Yes - real Cairo data (`weather.png`) |
| Plume Tracker `/plume-map` | Plume | Yes - map-first canvas + tabbed inspector | Yes | Yes - `/v3/wind/forecast`, `/plume-events`, `/trajectory` | Yes - origin/pollutant form, map layers, all facts | Static (tsc) this round |
| Real Sensor Map `/real-sensor-map` | SensorMap | Partial | Partial | Yes - device locations, OpenAQ | Yes - filters, search, detail readings | No |
| Global Sensors v3 `/global-sensors-v3` | GlobalSensors | Partial | Partial | Yes - virtual sensors, coverage, schedule, devices | Yes - drop pin, scan, charts | No |
| Map `/map` (+ unrouted `Map.tsx`) | SensorMap | No | No | Yes - `GlobalSensorMap` component on the route | Yes - untouched | No |
| Agriculture `/agriculture` | Fields, Field, FieldNew, FieldCompare, FieldLive | Yes - directory register with search/filters/table/map; field workspace with 10-tab composition; registration/edit as map + form aside | Yes | Yes - fields CRUD, source health, agri forecast, WaPOR, soil, sensors, NDVI, weather, assessment, history, reports, assistant | Yes - all 80 state hooks/API calls/actions, `?field=` deep link, role-aware, loading/error/empty | Yes - `:5175` demo session (`agriculture-{directory,assessment,crop-health,assistant,register}.png`) |

Status date: 2026-12-23.

## Round 2 verification summary

- `npx tsc --noEmit`: pass (0 errors).
- `npm run build`: pass.
- `npm test` (vitest, single fork): **211/230 pass** across 22 files. The remaining
  failures are in auth/login integration suites (`auth-integration`, `pages-interaction`
  login) outside UI-1 page ownership; the earlier page failures (Dashboard wind/compliance
  contracts) are fixed and `pages.test.tsx` passes 32/32.
- Browser: authenticated demo session on `:5175`; artifacts in `.playwright-artifacts/ui1`
  (`dashboard.png`, `dashboard-light-rtl.png`, `weather.png`, `maps-weather.png`,
  `plume-map.png`, `observatory.png`, `atlas.png`, `explorer.png`,
  `agriculture-{directory,assessment,crop-health,assistant,register}.png`).
- Reference preview `:5186` was reachable during the round for source-level comparison but
  went down before the final visual sweep; comparison of composition was done against the
  reference source. No reference demo values were copied.
- No commit was made.


## UI-2 - Intelligence, operations and platform

# Page Migration Matrix â€” UI-2

Columns: **Page** Â· **Reference source** Â· **Visual structure migrated** Â·
**Reference composition matched** Â· **PERN data connected** Â· **Functionality preserved** Â·
**Browser verified**

`N/A` means the reference has no equivalent surface (auth) or the page is unrouted.
Browser evidence lives in `.playwright-artifacts/ui2/` (PERN-Clean).

## Intelligence

| Page | Reference source | Visual structure migrated | Reference composition matched | PERN data connected | Functionality preserved | Browser verified |
| --- | --- | --- | --- | --- | --- | --- |
| `AI.tsx` | Intelligence â†’ AiCenter | Partial (heading band only) | Partial | Yes â€” AI tools, compliance, sensors | Yes (untouched logic) | Yes (:5175, renders) |
| `Chatbot.tsx` | Intelligence (no direct chat page) | No | No | Yes â€” conversations + stream | Untouched | No |
| `Research.tsx` | Intelligence â†’ Research | Partial (heading band only) | Partial | Yes â€” sensor readings | Yes (untouched logic) | Yes (:5175, renders) |
| `ResearchWorkbench.tsx` (unrouted) | Intelligence â†’ Research / Benchmarks / Models / Datasets | No | No | Yes â€” research pipeline | Untouched | No (unrouted) |
| `BenchmarkResults.tsx` (unrouted) | Intelligence â†’ Research â†’ Benchmarks | No | No | Yes â€” benchmarks | Untouched | No (unrouted) |
| `Predictions.tsx` | Predictions | Yes | Yes | Yes â€” EHI history, calibration, pern-ai forecast | Yes | Yes (:5175) |
| `VirtualSensors.tsx` | Intelligence â†’ VirtualSensors | Partial (heading + tabs) | Partial | Yes â€” sensor readings | Yes (untouched logic) | Yes (:5175, renders) |
| `CompareVirtualSensors.tsx` | Intelligence â†’ VirtualCompare | Yes | Partial (no time-series chart) | Yes â€” OpenAQ, Sensor.Community | Yes | Yes (:5175) |

## Monitoring & devices

| Page | Reference source | Visual structure migrated | Reference composition matched | PERN data connected | Functionality preserved | Browser verified |
| --- | --- | --- | --- | --- | --- | --- |
| `Sensors.tsx` | GlobalSensors / SensorMap | Yes | Partial (subject differs: device sensors, not map) | Yes â€” DataProvider readings | Yes | Yes (:5175) |
| `Devices.tsx` | Devices | Yes | Partial (no inspector) | Yes â€” device CRUD | Yes | Yes (:5175) |
| `DeviceDetail.tsx` | Devices â†’ DevicePage | Yes | Partial (no section tabs) | Yes â€” device detail | Yes | Yes (preview, not-found) |
| `DeviceHealthDashboard.tsx` | DeviceOps â†’ health | No | No | Yes â€” device health | Untouched | No |
| `DeviceLifecycle.tsx` | DeviceOps â†’ lifecycle | No | No | Yes â€” devices + readings | Untouched | No |
| `DeviceConnection.tsx` | DeviceOps â†’ connection | No | No | Yes â€” provisioning, config, OTA | Untouched | No |
| `DeviceSetupGuide.tsx` | DeviceOps â†’ setup | No | No | N/A | Untouched | No |
| `ConnectionTest.tsx` | DeviceOps â†’ connection test | No | No | N/A | Untouched | No |
| `SensorCalibration.tsx` | DeviceOps â†’ calibration | No | No | Yes â€” calibration | Untouched | No |
| `Firmware.tsx` | DeviceOps â†’ firmware | No | No | Yes â€” firmware registry | Untouched | No |
| `DeviceHub.tsx` | Devices / DeviceOps | Yes | Partial (hub shell) | N/A | Yes | Yes (:5175) |

## Alerts & automation

| Page | Reference source | Visual structure migrated | Reference composition matched | PERN data connected | Functionality preserved | Browser verified |
| --- | --- | --- | --- | --- | --- | --- |
| `Alerts.tsx` | Alerts | Yes (heading, tabs, facts, evidence list) | Partial (no inspector / DataTable) | Yes â€” alerts, rules, thresholds | Yes | Yes (:5175) |
| `NotificationsCenter.tsx` | Alerts â†’ Notifications | Yes | Yes (inbox / delivery equivalents) | Yes â€” status, log, preferences, test dispatch | Yes | Yes (:5175) + screenshot |
| `Automation.tsx` | Alerts â†’ Automation | Yes | Partial (no per-rule Rule/Test/Activity) | Yes â€” automation rules | Yes | Yes (:5175) |
| `RuleGenerator.tsx` | RuleBuilder | Yes | Partial (no historical-episode preview) | Yes â€” generate + save rule | Yes | Yes (:5175) + screenshot |

## Data, trust & governance

| Page | Reference source | Visual structure migrated | Reference composition matched | PERN data connected | Functionality preserved | Browser verified |
| --- | --- | --- | --- | --- | --- | --- |
| `DataSources.tsx` | Observatory / Platform | Yes | Partial (no exact reference page) | Yes â€” ingestion sources/stats/readings/scan | Yes | Yes (:5175) |
| `TrustDashboard.tsx` | Platform â†’ trust / Governance | Yes | Partial (no exact reference page) | Yes â€” trust scores/anomalies/recalibrate | Yes | Yes (:5175) |
| `Compliance.tsx` | Governance | No | No | Yes â€” compliance | Untouched | No |
| `Vulnerable.tsx` | Governance | No | No | Yes â€” sensor readings | Untouched | No |
| `SecurityAudit.tsx` | Governance | No | No | Yes â€” audit + security | Untouched | No |
| `ProtocolStatus.tsx` | Platform â†’ SystemStatus | Yes | Partial | Yes â€” protocols | Yes | Yes (:5175) |

## Knowledge

| Page | Reference source | Visual structure migrated | Reference composition matched | PERN data connected | Functionality preserved | Browser verified |
| --- | --- | --- | --- | --- | --- | --- |
| `KnowledgeHub.tsx` | Knowledge | Yes (hub shell) | Partial (embedded pages legacy) | N/A | Yes | Yes (:5175) |
| `Knowledge.tsx` | Knowledge â†’ Articles | No | No | Yes â€” chat | Untouched | No |
| `References.tsx` | Knowledge â†’ References | No | No | N/A | Untouched | No |
| `Resources.tsx` | Knowledge â†’ Resources | No | No | N/A | Untouched | No |

## Platform & system

| Page | Reference source | Visual structure migrated | Reference composition matched | PERN data connected | Functionality preserved | Browser verified |
| --- | --- | --- | --- | --- | --- | --- |
| `Reports.tsx` | Analytics / export patterns | Yes | Partial (no exact reference page) | Yes â€” compliance, wind, CSV, PDF | Yes | Yes (:5175) |
| `ApiConsole.tsx` | Platform â†’ ApiConsole | Yes | Yes | Yes â€” 23 real endpoints | Yes | Yes (:5175) + screenshot |
| `SystemStatus.tsx` | Platform â†’ SystemStatus | Yes | Partial (no day cells / incidents) | Yes â€” health, live, sensors, protocols | Yes | Yes (:5175) |
| `Settings.tsx` | Platform â†’ Settings | Partial (heading + tabs) | Partial (tabs, not side nav) | Yes â€” health + local prefs | Yes (untouched logic) | Yes (:5175, renders) |
| `Support.tsx` | Platform â†’ Support | No | No | Yes â€” tickets | Untouched | No |
| `DigitalTwin.tsx` | No direct page (closest FieldLive / Platform) | Yes | N/A | N/A (client-side simulation) | Yes | Yes (:5175) |
| `MonitorHub.tsx` | Platform | Yes | Partial (hub shell) | N/A | Yes | Yes (:5175) |
| `History.tsx` | Analytics | No | No | Yes â€” EHI history | Untouched | No |
| `RealDataValidation.tsx` | Platform â†’ data quality | No | No | N/A | Untouched | No |
| `Showcase.tsx` | Platform | No | No | Yes â€” devices, readings, alerts, health | Untouched | No |

## Auth (no reference equivalent)

| Page | Reference source | Visual structure migrated | Reference composition matched | PERN data connected | Functionality preserved | Browser verified |
| --- | --- | --- | --- | --- | --- | --- |
| `Login.tsx` | None | No | N/A | Yes â€” auth + demo status | Untouched | Yes (used for browser sign-in) |
| `Register.tsx` | None | No | N/A | Yes â€” auth | Untouched | No |
| `ForgotPassword.tsx` | None | No | N/A | Yes â€” auth | Untouched | No |
| `ResetPassword.tsx` | None | No | N/A | Yes â€” auth | Untouched | No |
| `VerifyEmail.tsx` | None | No | N/A | Yes â€” auth | Untouched | No |
| `AuthCallback.tsx` (unrouted) | None | No | N/A | Yes â€” auth | Untouched | No |

## Totals

- 45 owned page files: **3 rebuilt**, **1 restructured**, **20 migrated earlier**, **21 pending**
  (including 2 unrouted pages and the auth group).
- Reference composition matched: Yes for the rebuilt/fully migrated pages, Partial for the
  header-only and subject-different pages, N/A where the reference has no equivalent.

