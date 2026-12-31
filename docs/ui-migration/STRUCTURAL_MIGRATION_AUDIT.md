# Structural Migration Audit

Deep structural migration round 2. Merged from the UI-1 and UI-2 audit parts (each agent owned a disjoint page set; see ROUND2_OWNERSHIP.md).

---

## Part 1 - Core environmental workspaces (UI-1)

# Structural Migration Audit - UI-1 (core environmental workspaces)

Round 2 Â· 2026-12-23 Â· Owner: UI-1. Reference: `PERN-UI-Reference` (Tidal Ink).
App: `pern-frontend` (React 19, TS, Vite, HashRouter, Tailwind 3.4, Leaflet, Recharts, en/ar).

Classification: **full** (reference composition rebuilt around real data),
**partial** (page language applied, inner composition still legacy), **header-only**
(heading band migrated), **legacy** (untouched), **new-style** (already reference-shaped),
**not migrated**, **no equivalent** (reference has no such page).

Verification legend: `B` = browser-verified this round on `:5175` (demo session, backend
`:3101`, pern-ai `:8013`), `S` = static only (tsc/tests/build), `-` = not verified.

---

## 1. Dashboard (`/`)

| | |
| --- | --- |
| Reference source | `pages/Dashboard.tsx` (+ `components/head.tsx`, `charts.tsx`, `situation.tsx`, `evidence.tsx`) |
| Current structure (before) | `PageBar` + EHI hero + Recharts trend in a `Panel` + virtual-sensor ledger + rail of `StatCard` tiles, compliance/wind Facts, health Facts, physical-sensor grid |
| Why the reference works | It is a *briefing*, not a card board: one featured finding (status, headline, short reading, actions), then a 296px ruled rail (Domains index, Recent activity). Detail is surfaced through tabs, and every list is a ruled ledger rather than a tile. |
| Structural differences | PERN had stat tiles, card chrome around the chart, no featured headline/reading, no domain index |
| Component replacements | `StatCard` grid â†’ ruled Domains list; `Panel` chart â†’ bare ruled section; `Pill`/`Badge` â†’ design-system `Tag`; added featured headline + reading derived from real state |
| Functionality that must survive | `useData`/`useDevice` state, live/simulation switch, generate reading, CSV exports (readings/alerts), EHI trend history, EPA AQI + WQI computation, compliance stats + wind forecast fetches (open-meteo rows only), health probe with malformed-payload degradation, virtual-sensor list, physical-sensor readings |
| Status | **full** (this round) |
| Verification | **B** / S - `:5175`, real demo session; text contracts `75%`, `5.2`, `210Â°`, `9.5`, `Loading wind dataâ€¦`, `System health unavailable` preserved |

## 2. Observatory (`/observatory`)

| | |
| --- | --- |
| Reference source | `pages/Observatory.tsx` |
| Current structure (before) | PageBar + ruled domain index + latest-observation ledger + source registry (round-1 composition) |
| Why the reference works | It answers "what evidence exists, and how far does it reach": a domain index that doubles as navigation, a source registry with freshness, and reading-level detail behind disclosure. |
| Structural differences | Inner working cards kept their round-1 markup; no per-domain detail composition, no source-state grouping |
| Functionality that must survive | `/environmental/sources` + `/environmental/latest` calls, domain navigation, freshness pills, loading/error states, Earth Explorer action |
| Status | **full** (this round) - view tabs (Domains / Latest observations / Source registry), ruled domain index with source chips + freshness, expandable evidence rows, registry ledger, skeleton loading, retry without reload |
| Verification | **B** / S - rendered on `:5175` with real data (6 domains, 1,111 persisted observations; `observatory.png`) |

## 3. Environmental Atlas (`/atlas`)

| | |
| --- | --- |
| Reference source | `pages/Atlas.tsx` (+ `components/map.tsx`, `evidence.tsx`) |
| Current structure (before) | Map-first page with floating layer catalogue and inspector (round 1), 26 state hooks |
| Why the reference works | The map is the page: layers are a floating catalogue grouped by category, the selected layer opens an inspector with provenance, and the field/observation comparison lives in a panel rather than around the map. |
| Structural differences | Inspector is a page-local card; comparison and statistics are less integrated; catalogue grouping shallow |
| Functionality that must survive | `/atlas/layers`, `/devices/locations/all`, `/atlas/fields`, `/atlas/fields/:id/observations`, `/atlas/raster/:obs/preview`, `/atlas/raster/difference`, WMS, NDVI raster/tile overlay, field polygons, sensor markers, layer visibility/opacity, basemap, statistics/comparison, `?field=` deep link, Leaflet map, loading/error |
| Status | **full** (this round) - view tabs (Domains / Latest observations / Source registry), ruled domain index with source chips + freshness, expandable evidence rows, registry ledger, skeleton loading, retry without reload |
| Verification | **B** / S - rendered on `:5175` (14 catalogue layers Â· 2 shown, inspector, basemaps; `atlas.png`); `atlas-deep-link.test.tsx` 3/3 |

## 4. Earth Explorer (`/explorer`)

| | |
| --- | --- |
| Reference source | `pages/Earth.tsx` |
| Current structure (before) | Search + large map on the left, point profile ledger on the right (round 2) |
| Why the reference works | One place search, one map, one profile: every reading for the chosen point is a ruled ledger with provenance, and the map click is the primary input. |
| Structural differences | Profile sections are card-shaped; map tools (click/WMS) are less prominent |
| Functionality that must survive | `/environmental/latest`, `/atlas/fields`, `/atlas/layers`, WMS overlay, point profile, 15 state hooks, loading/error |
| Status | **full** (this round) - view tabs (Domains / Latest observations / Source registry), ruled domain index with source chips + freshness, expandable evidence rows, registry ledger, skeleton loading, retry without reload |
| Verification | **B** / S - rendered on `:5175` with live weather and the tabbed area-profile inspector (`explorer.png`) |

## 5. Maps & Weather hub (`/maps-weather`)

| | |
| --- | --- |
| Reference source | `pages/WeatherMap.tsx` (grammar), shell tabs |
| Current structure (before) | `PageBar` + `TabBar` over five embedded views (Map, Weather, Plume, Global v3, Real Sensor Map) |
| Why the reference works | One heading band per page and content below it - never two page bars stacked. |
| Structural differences | Embedded pages rendered their own `PageBar` inside the hub (duplicate headings) |
| Component replacements | Embedded views now accept `embedded` and suppress their own heading band |
| Functionality that must survive | All five views keep their maps, fetches, filters and states |
| Status | **full** (hub composition) |
| Verification | **B** - Map and Weather tabs checked on `:5175`; duplicate header removed |

## 6. Weather (`/weather`)

| | |
| --- | --- |
| Reference source | `pages/WeatherMap.tsx` |
| Current structure (before) | `PageHeader` + separate cards: current conditions, humidity correlation, hourly chart, wind chart, AQI correlation tiles, analysis card; 6 state hooks |
| Why the reference works | Head band holds place/variable controls; the current reading sits in a band with a live chip; the large visual owns the page; the seven-day detail is a disclosure. Facts are ruled, not tiled. |
| Structural differences | Everything was card-shaped; controls buried in a `Btn`; no single reading band |
| Component replacements | `Card`/`SectionTitle` â†’ ruled sections; AQI tiles â†’ Facts/verdict ledger; `PageHeader` â†’ `PageBar` with city select + refresh |
| Functionality that must survive | Open-Meteo city fetch (8 cities), `/v3/wind/forecast` verified rows only, EPA AQI from live sensors (null-honest), indoor/outdoor humidity correlation, hourly chart, wind chart, analysis text, loading/error |
| Status | **full** (this round) |
| Verification | **B** - real Cairo forecast (16.1 Â°C, Overcast), wind series, AQI ledger rendered on `:5175` |

## 7. Plume Tracker (`/plume-map`)

| | |
| --- | --- |
| Reference source | `pages/Plume.tsx` |
| Current structure (before) | Control `Panel` + 480px map + three stacked sections (wind list, events, trajectory facts) |
| Why the reference works | Map-first, with a display control band, a floating legend, and one tabbed inspector ("Strongest / Cross-section / About") instead of stacked panels. |
| Structural differences | Controls and details were separate cards below/above the map; no inspector |
| Component replacements | Map is now the primary canvas (`min(70dvh,640px)`); the three sections became a right-hand tabbed inspector (`Wind Forecast / Active Plume Events / Trajectory Stats`); floating status chip on the map |
| Functionality that must survive | `/v3/wind/forecast`, `/v3/wind/plume-events`, `/v3/wind/trajectory` with origin + pollutant form, Leaflet trajectory/events layers, all wind/event/trajectory facts, loading |
| Status | **full** (this round) |
| Verification | S (tsc); browser check pending backend data |

## 8. Real Sensor Map (`/real-sensor-map`)

| | |
| --- | --- |
| Reference source | `pages/SensorMap.tsx` |
| Current structure (before) | PageBar + Leaflet map + filterable sensor list + selected detail (round 2) |
| Why the reference works | Map and a filterable list share one page, selection opens a detail panel with every reading, and source filters are segmented. |
| Structural differences | Detail/list still card-shaped; filters not segmented |
| Functionality that must survive | `getDeviceLocations`, OpenAQ city fetch, all/device/OpenAQ filter, search, markers/circles/popups, selected-sensor readings, i18n, loading/empty |
| Status | **partial** (embedded contract added this round) |
| Verification | S |

## 9. Global Sensors v3 (`/global-sensors-v3`)

| | |
| --- | --- |
| Reference source | `pages/GlobalSensors.tsx` |
| Current structure (before) | PageBar + 500px Leaflet map + parameter/availability/coverage sections + sensor grid (round 2) |
| Why the reference works | World-scale map with a drop-pin tool, then coverage explained as ruled parameter lists and a grid of station cards. |
| Structural differences | Sections still panel-shaped; coverage not grouped like the reference |
| Functionality that must survive | `/v3/virtual-sensors`, `/coverage`, `/schedule`, `getDevices`, markers, bar/pie charts, drop-pin + scan actions, loading/empty |
| Status | **partial** (embedded contract added this round) |
| Verification | S |

## 10. Map (`/map` and unrouted `pages/Map.tsx`)

| | |
| --- | --- |
| Reference source | `pages/SensorMap.tsx` |
| Current structure (before) | `/map` route renders `components/GlobalSensorMap`; `pages/Map.tsx` is unrouted legacy |
| Why the reference works | See Real Sensor Map. |
| Structural differences | Two implementations of the same idea; the routed one is the component |
| Functionality that must survive | `getDeviceLocations`, compliance trends, `saveDeviceLocation`, Leaflet markers in the unrouted page; `GlobalSensorMap` in the route |
| Status | **not migrated** (unrouted file; low value) |
| Verification | - |

## 11. Agriculture (`/agriculture`)

| | |
| --- | --- |
| Reference source | `pages/Fields.tsx`, `Field.tsx` (838 lines), `FieldNew.tsx`, `FieldCompare.tsx`, `FieldLive.tsx` |
| Current structure (before) | 1,936 lines, 80 state hooks, 19 form controls; header-only migration. Directory + field workspace + crop health/assessments/soil/water/weather/history/reports sections in one file |
| Why the reference works | Directory is a searchable ruled register; a field opens as a workspace with its own tab bar (crop health, assessments, forecasts, soil, water, weather, history, reports), a facts header and an inspector; creation and comparison are separate focused pages. |
| Structural differences | All sections stacked in one page; tabs exist but inner sections are legacy cards |
| Functionality that must survive | `/agriculture/fields` CRUD, agri source health, agri forecast, WaPOR mapsets, field-sensor devices, NDVI, soil, weather, assessment, history, report generation, `?field=` deep link, role-aware actions, loading/error/empty |
| Status | **full** (this round) - directory (search + 6 filters + DataTable + map) and a field workspace with a real TabBar (Overview, Assessment, Crop Health, Soil, Water, Weather, Sensors, History, Reports, Assistant); registration/edit as map + 420px form aside; page-scoped `components/agriculture/agri-kit.tsx` |
| Verification | **B** / S - `:5175` demo session: directory with 2 real fields, every workspace tab with real data (soil pH 7.97, weather 15.0 Â°C, history, report, assistant), edit form prefilled (`agriculture-{directory,assessment,crop-health,assistant,register}.png`); `tsc` 0 |

---

## Cross-cutting findings

- The design-system token layer landed in round 1 is doing its job: pages inherit Tidal
  Ink colours, Geologica typography and the 6px control radius without page edits.
- The recurring structural gap is **card-board composition**: sections wrapped in panels or
  stat tiles where the reference uses a plain ruled ledger, and detail stacked instead of
  progressively disclosed in a tabbed inspector.
- Reference composition pieces worth adopting per page: `PageBar` + one tab bar per page,
  ruled lists (`ul > li.border-b`), a fixed-width right rail (296â€“360px), an inspector with
  tabs, and a large primary visual (map or chart) that owns the page.
- No reference demo values, sample fields, simulated devices or demo controls were copied.


---

## Part 2 - Intelligence, operations and platform (UI-2)

# Structural Migration Audit â€” UI-2

Subagent UI-2 Â· PERN page structural migration against `PERN-UI-Reference` Â· 2026-12-23

Owned surface: every page except the UI-1 core environmental workspaces listed in
`ROUND2_OWNERSHIP.md`. Shared files (`index.css`, `ds.tsx`, `page-kit.tsx`, layouts,
`App.tsx`, vite config, backend, pern-ai) were not edited.

Legend for **Status**:

- **Rebuilt** â€” this round: page structure reconstructed around the reference composition.
- **Restructured** â€” this round: major sections restructured, remaining inner cards legacy.
- **Migrated** â€” an earlier round already migrated the composition; unchanged this round unless noted.
- **Header only** â€” reference heading band/tabs adopted, inner content still legacy.
- **Pending** â€” not migrated yet.

Browser verification: PERN at `:5175` (backend `:3101`, pern-ai `:8013`) and reference at
`:5186`. Screenshots are in `.playwright-artifacts/ui2/` inside PERN-Clean.

## Audit by page

### Intelligence

| Page | Current structure | Reference equivalent | Structural differences | Components to replace | Functionality that must survive | Status | Browser verified |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AI.tsx` | PageBar header + stacked analysis cards (AI status, current state, maintenance, compliance, sensor readings) | `Intelligence.tsx` â†’ `AiCenter`: tabs Tools / Interpret a field / Providers; ruled tool list; interpret flow; provider facts + limits disclosure | Reference is a small tabbed workspace; PERN is a long dashboard of AI outputs. No tabbed secondary navigation, no per-tool detail, cards instead of ruled sections | `PageHeader` (done), `Card` blocks â†’ `Section`/`Panel`, add tabbed views for tools / interpretation / providers | `/ai-tools/stats`, `/v3/compliance/trends`, `getSensorReadings`, `predictMaintenance`, `getAIStats`, AI status pill, refresh action, loading/error | Header only | Yes (:5175, renders) |
| `Chatbot.tsx` | Legacy chat workspace: conversation list, thread, composer; streamed replies | `Intelligence.tsx` (assistant/provider patterns) â€” no direct chat page in the reference | Reference has no chat surface. PERN keeps the three-pane chat; needs reference shell language (ruled list, reading pane, flat composer) | Page shell â†’ `PageBar`; conversation list â†’ ruled list; messages â†’ reading pane; composer â†’ flat bar | `getConversations`, `getConversationMessages`, `deleteConversation`, `updateConversationTitle`, `/api/chatbot/stream`, auth role, 11 state hooks | Pending | No |
| `Research.tsx` | PageBar header + correlation workspace (matrix, regression, lag, significance charts) | `Intelligence.tsx` â†’ `Research`: tabbed Experiments / Benchmarks / Models / Datasets / Data quality with `Disclosure` lists and `Facts` | PERN research is correlation analysis, not a research register; no tabs, no disclosures, cards retained | Page header (done); add tabbed views (Correlation / Regression / Lag / Quality); convert cards to `Disclosure`/`Facts` sections | `getSensorReadings`, CSV export, correlation matrix, regression, lag analysis, significance, loading/empty | Header only | Yes (:5175, renders) |
| `ResearchWorkbench.tsx` (unrouted) | Legacy workbench: experiment/model/dataset/benchmark lists, create/execute/reproduce, promote model | `Intelligence.tsx` â†’ `Research` + `Benchmarks`/`Models`/`Datasets` | Reference's research register maps closely; PERN has no tabbed register and is not routed | Page shell, tabbed register, `DataTable`, `Disclosure` | 12 API calls (`listExperiments`, `listModels`, `listDatasets`, `listBenchmarks`, `createExperiment`, `executeExperiment`, `reproduceExperiment`, `runBenchmark`, `promoteModel`, â€¦), 23 state hooks, 6 forms | Pending | No (unrouted) |
| `BenchmarkResults.tsx` (unrouted) | Legacy benchmark result cards/charts | `Intelligence.tsx` â†’ `Research` â†’ `Benchmarks` | Reference shows a benchmark table with a â€œhow to readâ€ disclosure; PERN shows cards | Page shell, benchmark `DataTable`, disclosure | `listPublishedBenchmarks`, `getPublishedBenchmark`, charts, loading/empty | Pending | No (unrouted) |
| `Predictions.tsx` | PageBar + calibrated engine band + EHI chart + horizon grid + 30-day outlook + accuracy | `Predictions.tsx`: selector row, headline, one chart, disclosure stack (how made, calibration, yesterday's run, what is not forecast) | PERN already mirrors the reference layout; disclosures exist via `ModelExplainabilityPanel` rather than the reference's stacked `Disclosure` sections | Minor: move horizon cards into a disclosure stack | `getEHIHistory`, demo readings/seed, `getDeviceCalibration`, `getDeviceReadings`, `pernForecast`, charts, loading/empty | Migrated | Yes (:5175) |
| `VirtualSensors.tsx` | PageBar + Overview/Compare tabs; stat cards, estimator card grid, pipeline, tier sections | `Intelligence.tsx` â†’ `VirtualSensors`: sensor select + period, one big value, chart, `Disclosure` How calculated / Inputs / Limits | PERN shows a catalogue of all estimators; reference shows one sensor in depth with progressive disclosure | Page header/tabs (done); estimator detail view with `Disclosure` sections | `getSensorReadings`, estimator catalogue, confidence, inputs, references, tiers, compare tab, loading | Header only | Yes (:5175, renders) |
| `CompareVirtualSensors.tsx` | PageBar + city/country form + PERN facts vs OpenAQ/Sensor.Community facts | `Intelligence.tsx` â†’ `VirtualCompare`: select + period, headline bias, time chart, scatter, disclosures | PERN compares a snapshot, not a time series, so no chart/scatter is possible without inventing data; no disclosure stack | Add disclosure sections (why comparable / not comparable); keep facts | OpenAQ + Sensor.Community fetches, PERN virtual values, empty/no-live state, toast on failure | Migrated | Yes (:5175) |

### Monitoring & devices

| Page | Current structure | Reference equivalent | Structural differences | Components to replace | Functionality that must survive | Status | Browser verified |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `Sensors.tsx` | PageBar + AQI instrument band + network facts + physical grid + virtual ledger + estimated grid | `GlobalSensors.tsx` / `SensorMap.tsx` (sensor network + inspector) | Reference is map-first; PERN is a device-sensor dashboard, so the map composition does not apply. PERN now uses the reference's ruled lists, facts and flat panels | Inner sensor cards â†’ ruled rows (physical done, virtual done) | DataProvider readings, EPA AQI, WHO checks, confidence, CSV/XLSX, simulation sliders | Migrated | Yes (:5175) |
| `Devices.tsx` | PageBar + fleet facts + search/status controls + ruled device table | `Devices.tsx`: `DataTable` + `Inspector` detail panel with facts and chart | PERN has no inspector; rows navigate instead of selecting | Add `Inspector`-style detail panel for a selected device | `getDevices`, `saveDevice`, `deleteDevice`, `?q=`/`?status=`, create form, delete confirm, loading/error/empty | Migrated | Yes (:5175) |
| `DeviceDetail.tsx` | PageBar + facts + edit form + health panel + metadata + readings | `Devices.tsx` â†’ `DevicePage`: tabbed Overview / Measurements / Sensors / Alerts / Comparison / Connection / Methodology | PERN is one long page; reference has device section tabs and an inspector | Add device section tabs; facts/readings into sections | `getDevice`, `getDeviceReadings`, `getDeviceHealthStatus`, `updateDevice`, `deleteDevice`, `updateDeviceStatus`, maintenance/active actions | Migrated | Yes (private preview, not-found state; not re-checked on :5175) |
| `DeviceHealthDashboard.tsx` | Legacy cards + Recharts line/area + loading | `DeviceOps.tsx` â†’ health section | Reference organises device state by question; PERN is a chart dashboard | Page shell, section structure, `Facts` | `getDevices`, `getDeviceHealth`, `getDeviceHealthHistory`, `getSensorReadings`, 11 state hooks | Pending | No |
| `DeviceLifecycle.tsx` | Legacy lifecycle table + line chart | `DeviceOps.tsx` â†’ lifecycle | No reference section structure | Page shell, sections | `getDevices`, `getDeviceReadings` | Pending | No |
| `DeviceConnection.tsx` | Legacy provisioning workspace (25 state hooks, 15 controls): keys, config, OTA, commands | `DeviceOps.tsx` â†’ connection | Reference has no provisioning wizard; PERN keeps it, needs shell/step structure | Page shell, step sections, flat panels | `getLiveStatus`, `getDeviceHealth`, `sendActuatorCommand`, `issueDeviceApiKey`, `revokeDeviceApiKey`, `getDeviceConfig`, `sendDeviceConfig`, `pushOta` | Pending | No |
| `DeviceSetupGuide.tsx` | Legacy guide cards | `DeviceOps.tsx` â†’ setup | No reference section structure | Page shell, disclosure sections | Setup guidance, error handling | Pending | No |
| `ConnectionTest.tsx` | Legacy checklist | `DeviceOps.tsx` â†’ connection test | No reference section structure | Page shell, ruled checklist | Connection checks | Pending | No |
| `SensorCalibration.tsx` | Legacy calibration forms | `DeviceOps.tsx` â†’ calibration | Reference has no calibration form | Page shell, `Facts`/rows | `getDevices`, `getDeviceCalibration`, `saveDeviceCalibration`, 8 state hooks, 4 forms | Pending | No |
| `Firmware.tsx` | Legacy firmware cards | `DeviceOps.tsx` â†’ firmware | Reference has no firmware page | Page shell, registry table | `getDevices`, `getFirmwareVersions`, `updateDeviceFirmware`, `createFirmwareVersion`, `deleteFirmwareVersion`, loading/empty | Pending | No |
| `DeviceHub.tsx` | PageBar + tab bar over six device workspaces | `Devices.tsx` / `DeviceOps.tsx` | Nested workspaces render their own headers under the hub bar | None (hub shell) | Tab state and all embedded device pages | Migrated | Yes (:5175) |

### Alerts & automation

| Page | Current structure | Reference equivalent | Structural differences | Components to replace | Functionality that must survive | Status | Browser verified |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `Alerts.tsx` | PageBar + TabBar (Analytics / History / Rules); facts strip; ruled alert list; legacy rules table; rule and threshold modals | `Alerts.tsx` â†’ `Alerts`: tabs Active / History / Rules, `DataTable`, `Inspector` detail panel, filter popover, rules table with switches, disclosures | No inspector, no `DataTable`, filters are native selects, rules table is legacy markup | Rules table â†’ flat table; history filters â†’ toolbar; alert rows â†’ inspector detail; modals â†’ `Dialog` | `getAlertHistory`, `getAlertStats`, `getAlertRules`, `acknowledgeAlertHistory`, `createAlertRule`, `deleteAlertRule`, `getThresholds`, `saveThreshold`, CSV exports, 25 state hooks, 15 controls, `useSearchParams` deep links, grouping, live WS alerts | Restructured | Yes (:5175) |
| `NotificationsCenter.tsx` | PageBar + TabBar (Channels / Preferences / History); facts; channel ledger; real test-dispatch form; preferences ledger with toggles; dispatch history ledger | `Alerts.tsx` â†’ `Notifications`: inbox / delivery tabs, grouped notices, per-type switches | None blocking; PERN has more channels and a real dispatch test | Rebuilt onto `PageBar`/`TabBar`/`Facts`/`EmptyNote` | `getNotificationStatus/Log/Preferences`, `sendTestNotification`, `saveNotificationPreferences`, `deleteNotificationPreference`, auth user id | Rebuilt | Yes (:5175) â€” `notifications-pern.png` vs `notifications-reference.png` |
| `Automation.tsx` | PageBar + push topic + rule list + create panel + actuator status + execution log | `Alerts.tsx` â†’ `Automation`: rules list on the left, selected rule with Rule / Test / Activity views, node diagram | No per-rule detail, no test/activity views; PERN keeps a flat list + log | Add selected-rule detail with segmented views; keep list | `getAutomationRules`, `createAutomationRule`, `deleteAutomationRule`, 8s evaluation loop, MQTT + actuator WS, ntfy test/topic, audit logging | Migrated | Yes (:5175) |
| `RuleGenerator.tsx` | Two-column: natural-language form + examples on the left; live structured preview, errors, save on the right | `RuleBuilder.tsx`: form column + live â€œwhat would this rule doâ€ preview column with facts/callout | Reference previews historical episodes; PERN previews the generated rule. No episode chart is possible without inventing data | Rebuilt onto `PageBar`/`Facts`/`EmptyNote`/`Section` | `post /ai-tools/generate-rule`, `post /automation/rules`, validation, error surface, saved state | Rebuilt | Yes (:5175) â€” `rule-generator-pern.png` vs `rule-generator-reference.png` |

### Data, trust & governance

| Page | Current structure | Reference equivalent | Structural differences | Components to replace | Functionality that must survive | Status | Browser verified |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `DataSources.tsx` | PageBar + ingestion facts + readings/health sections + registry/pie/recent readings + pipeline notes | `Observatory.tsx` / `Platform.tsx` â†’ sources and API console | Reference has no single ingestion dashboard; PERN structure is already reference-like | None | `get /v3/ingestion/sources`, `/stats`, `/readings`, `post /scan`, charts, i18n, loading/empty | Migrated | Yes (:5175) |
| `TrustDashboard.tsx` | PageBar + trust facts + score chart + source factors + anomaly ledger | `Platform.tsx` â†’ trust / `Governance.tsx` | Reference has no exact trust dashboard; PERN uses reference facts/list/chart language | None | `fetch /api/v3/trust/scores`, `/anomalies`, `POST /recalibrate`, chart, loading/empty | Migrated | Yes (:5175) |
| `Compliance.tsx` | Legacy compliance cards + bar chart + export | `Governance.tsx` | Reference is a tabbed governance register with disclosures; PERN is a card dashboard | Page shell, sections, `Disclosure` | `/v3/compliance/stats`, `/v3/compliance/trends`, `getSensorReadings`, CSV, role, 10 state hooks | Pending | No |
| `Vulnerable.tsx` | Legacy vulnerability cards | `Governance.tsx` | No reference structure | Page shell, sections | `getSensorReadings`, role-aware | Pending | No |
| `SecurityAudit.tsx` | Legacy audit log + security status | `Governance.tsx` | No reference structure | Page shell, ruled log | `getAuditLogs`, `getSecurityStatus` | Pending | No |
| `ProtocolStatus.tsx` | PageBar + adapter ledger + supported-protocol facts | `Platform.tsx` â†’ `SystemStatus` | Reference shows components with 30-day cells; PERN has no cell history, so only state is shown | None | `get /protocols/status`, 15s polling, graceful backend-down state | Migrated | Yes (:5175) |

### Knowledge

| Page | Current structure | Reference equivalent | Structural differences | Components to replace | Functionality that must survive | Status | Browser verified |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `KnowledgeHub.tsx` | PageBar + TabBar (Articles / Resources / References) | `Knowledge.tsx` â†’ hub with section tabs | Hub only; embedded pages are legacy | None (shell) | Tab state and three embedded pages | Migrated | Yes (:5175) |
| `Knowledge.tsx` | Legacy article list/search | `Knowledge.tsx` â†’ Articles | No reference list composition | Page shell, article list, search | `chat`, 8 state hooks, search filter, loading/empty/error | Pending | No |
| `References.tsx` | Legacy reference list | `Knowledge.tsx` â†’ References | No reference citation list | Page shell, citation list | Static references, 5 state hooks | Pending | No |
| `Resources.tsx` | Legacy resource list | `Knowledge.tsx` â†’ Resources | No reference resource groups | Page shell, grouped resources | Static resources, role | Pending | No |

### Platform & system

| Page | Current structure | Reference equivalent | Structural differences | Components to replace | Functionality that must survive | Status | Browser verified |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `Reports.tsx` | PageBar + PDF report grid + CSV panels + inputs facts | `Analytics.tsx` / export patterns | Reference has no report generator; PERN uses reference flat grid/facts | None | `jsPDF` generation, compliance/wind fetches, CSV exports, i18n | Migrated | Yes (:5175) |
| `ApiConsole.tsx` | Endpoint directory (left) + request workspace (right: method/path, params, POST body, cURL, error, response) + facts + method distribution + request history | `Platform.tsx` â†’ `ApiConsole`: endpoint list, parameter selects, path bar, send, response JSON, empty state | Reference runs bundled sample responses; PERN sends real requests. PERN now mirrors the two-pane structure | Rebuilt onto `PageBar`/`Facts`/`Panel`/`EmptyNote` | 23 endpoints, real `fetch`, cURL copy, POST body parsing, history, timing/status, charts | Rebuilt | Yes (:5175) â€” `api-console-pern.png` vs `api-console-reference.png` |
| `SystemStatus.tsx` | PageBar + verdict headline + service ledger + facts | `Platform.tsx` â†’ `SystemStatus`: headline, component list with day cells, incidents | Reference has 30-day cells and incidents; PERN has no such history, so none was invented | None | Probes `/health`, `/live/status`, `/sensors`, `/protocols/status`; 15s polling; manual re-check | Migrated | Yes (:5175) |
| `Settings.tsx` | PageBar + TabBar (General / Sessions / Security / Branding / Retention); tab content still legacy cards and rows | `Platform.tsx` â†’ `Settings`: vertical section nav + label/desc/control rows | Reference uses a left section nav, not tabs; PERN rows are close but wrapped in cards | Tab bar â†’ side nav; cards â†’ rows | `getHealth`, 44 state hooks, 10 controls, theme/compact/animations, role, refresh/chart/data prefs, sessions, security, branding, retention, auth/role, loading/skeleton/error | Header only | Yes (:5175, renders) |
| `Support.tsx` | Legacy FAQ + support tiers + contact form + tickets | `Platform.tsx` â†’ `Support`: two columns (FAQ disclosures + request form with diagnostics) | Reference is a focused two-column support page; PERN adds tiers and tickets | Page shell, FAQ accordion, form, ticket list | `get /support/tickets`, `post /support/ticket`, FAQ search/category, contact validation, 7 state hooks | Pending | No |
| `DigitalTwin.tsx` | PageBar + instrument facts + presets + slider ledger + chart/compliance/scenario rail | No direct reference page (closest `FieldLive` / Platform) | Reference has no what-if simulator | None | 5 state hooks, sliders, EHI/AQI/WQI, presets, save/export/import scenarios, compliance checks, chart | Migrated | Yes (:5175) |
| `MonitorHub.tsx` | PageBar + TabBar over History / System Status / Connection Test | `Platform.tsx` | Hub shell only | None | Tab state and embedded pages | Migrated | Yes (:5175) |
| `History.tsx` | Legacy EHI history chart | `Analytics.tsx` | No reference structure | Page shell, chart section | `getEHIHistory`, line chart, empty state | Pending | No |
| `RealDataValidation.tsx` | Legacy validation panel | `Platform.tsx` â†’ data quality | No reference structure | Page shell | 4 state hooks, empty state | Pending | No |
| `Showcase.tsx` | Legacy showcase gallery (947 lines) | `Platform.tsx` | No reference structure | Page shell | `getDevices`, `getSensorReadings`, `getAlertStats`, `getHealth`, charts, role | Pending | No |

### Auth

| Page | Current structure | Reference equivalent | Structural differences | Components to replace | Functionality that must survive | Status | Browser verified |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `Login.tsx` | Legacy centred auth card with demo login | None â€” the reference has no auth surface | Not applicable; PERN auth is a product requirement the reference does not model | Page-level card could adopt reference `panel`/`input` classes | `useAuth`, demo-status check, 9 state hooks | Pending (no reference target) | No |
| `Register.tsx`, `ForgotPassword.tsx`, `ResetPassword.tsx`, `VerifyEmail.tsx`, `AuthCallback.tsx` | Legacy auth forms | None | Not applicable | Same as Login | Registration, reset request/confirm, email verify, OAuth callback, `useSearchParams` tokens | Pending (no reference target) | No |

## What changed this round

- `RuleGenerator.tsx` â€” rebuilt as a two-column rule composer with a live preview column
  (facts, error surface, save) and a â€œHow this worksâ€ numbered section.
- `NotificationsCenter.tsx` â€” rebuilt as a tabbed delivery workspace: channel ledger,
  real test dispatch form, preferences ledger, dispatch history ledger.
- `ApiConsole.tsx` â€” rebuilt as an endpoint directory + request workspace + facts +
  history/distribution sections.
- `Alerts.tsx` â€” restructured heading/tabs (previous round) plus facts strip and a ruled
  alert evidence list; rules table and modals remain legacy.

## Remaining blockers

- 21 of the 45 owned page files are still untouched (see Pending rows). The largest are
  `Settings` (1 204 lines), `AI` (1 094), `VirtualSensors` (875), `Showcase` (947),
  `DeviceConnection` (1 040), `DeviceHealthDashboard` (1 323), `Support` (353) and the
  device tools.
- `ResearchWorkbench` and `BenchmarkResults` are not routed, so they cannot be
  browser-verified without a route change in the shared `App.tsx`.
- PERN has no auth reference target; those pages are classified as â€œno reference
  equivalentâ€ rather than being forced into a template.
