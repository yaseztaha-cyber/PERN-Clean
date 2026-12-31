# Structural Migration Audit — UI-2

Subagent UI-2 · PERN page structural migration against `PERN-UI-Reference` · 2026-12-23

Owned surface: every page except the UI-1 core environmental workspaces listed in
`ROUND2_OWNERSHIP.md`. Shared files (`index.css`, `ds.tsx`, `page-kit.tsx`, layouts,
`App.tsx`, vite config, backend, pern-ai) were not edited.

Legend for **Status**:

- **Rebuilt** — this round: page structure reconstructed around the reference composition.
- **Restructured** — this round: major sections restructured, remaining inner cards legacy.
- **Migrated** — an earlier round already migrated the composition; unchanged this round unless noted.
- **Header only** — reference heading band/tabs adopted, inner content still legacy.
- **Pending** — not migrated yet.

Browser verification: PERN at `:5175` (backend `:3101`, pern-ai `:8013`) and reference at
`:5186`. Screenshots are in `.playwright-artifacts/ui2/` inside PERN-Clean.

## Audit by page

### Intelligence

| Page | Current structure | Reference equivalent | Structural differences | Components to replace | Functionality that must survive | Status | Browser verified |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AI.tsx` | PageBar header + stacked analysis cards (AI status, current state, maintenance, compliance, sensor readings) | `Intelligence.tsx` → `AiCenter`: tabs Tools / Interpret a field / Providers; ruled tool list; interpret flow; provider facts + limits disclosure | Reference is a small tabbed workspace; PERN is a long dashboard of AI outputs. No tabbed secondary navigation, no per-tool detail, cards instead of ruled sections | `PageHeader` (done), `Card` blocks → `Section`/`Panel`, add tabbed views for tools / interpretation / providers | `/ai-tools/stats`, `/v3/compliance/trends`, `getSensorReadings`, `predictMaintenance`, `getAIStats`, AI status pill, refresh action, loading/error | Header only | Yes (:5175, renders) |
| `Chatbot.tsx` | Legacy chat workspace: conversation list, thread, composer; streamed replies | `Intelligence.tsx` (assistant/provider patterns) — no direct chat page in the reference | Reference has no chat surface. PERN keeps the three-pane chat; needs reference shell language (ruled list, reading pane, flat composer) | Page shell → `PageBar`; conversation list → ruled list; messages → reading pane; composer → flat bar | `getConversations`, `getConversationMessages`, `deleteConversation`, `updateConversationTitle`, `/api/chatbot/stream`, auth role, 11 state hooks | Pending | No |
| `Research.tsx` | PageBar header + correlation workspace (matrix, regression, lag, significance charts) | `Intelligence.tsx` → `Research`: tabbed Experiments / Benchmarks / Models / Datasets / Data quality with `Disclosure` lists and `Facts` | PERN research is correlation analysis, not a research register; no tabs, no disclosures, cards retained | Page header (done); add tabbed views (Correlation / Regression / Lag / Quality); convert cards to `Disclosure`/`Facts` sections | `getSensorReadings`, CSV export, correlation matrix, regression, lag analysis, significance, loading/empty | Header only | Yes (:5175, renders) |
| `ResearchWorkbench.tsx` (unrouted) | Legacy workbench: experiment/model/dataset/benchmark lists, create/execute/reproduce, promote model | `Intelligence.tsx` → `Research` + `Benchmarks`/`Models`/`Datasets` | Reference's research register maps closely; PERN has no tabbed register and is not routed | Page shell, tabbed register, `DataTable`, `Disclosure` | 12 API calls (`listExperiments`, `listModels`, `listDatasets`, `listBenchmarks`, `createExperiment`, `executeExperiment`, `reproduceExperiment`, `runBenchmark`, `promoteModel`, …), 23 state hooks, 6 forms | Pending | No (unrouted) |
| `BenchmarkResults.tsx` (unrouted) | Legacy benchmark result cards/charts | `Intelligence.tsx` → `Research` → `Benchmarks` | Reference shows a benchmark table with a “how to read” disclosure; PERN shows cards | Page shell, benchmark `DataTable`, disclosure | `listPublishedBenchmarks`, `getPublishedBenchmark`, charts, loading/empty | Pending | No (unrouted) |
| `Predictions.tsx` | PageBar + calibrated engine band + EHI chart + horizon grid + 30-day outlook + accuracy | `Predictions.tsx`: selector row, headline, one chart, disclosure stack (how made, calibration, yesterday's run, what is not forecast) | PERN already mirrors the reference layout; disclosures exist via `ModelExplainabilityPanel` rather than the reference's stacked `Disclosure` sections | Minor: move horizon cards into a disclosure stack | `getEHIHistory`, demo readings/seed, `getDeviceCalibration`, `getDeviceReadings`, `pernForecast`, charts, loading/empty | Migrated | Yes (:5175) |
| `VirtualSensors.tsx` | PageBar + Overview/Compare tabs; stat cards, estimator card grid, pipeline, tier sections | `Intelligence.tsx` → `VirtualSensors`: sensor select + period, one big value, chart, `Disclosure` How calculated / Inputs / Limits | PERN shows a catalogue of all estimators; reference shows one sensor in depth with progressive disclosure | Page header/tabs (done); estimator detail view with `Disclosure` sections | `getSensorReadings`, estimator catalogue, confidence, inputs, references, tiers, compare tab, loading | Header only | Yes (:5175, renders) |
| `CompareVirtualSensors.tsx` | PageBar + city/country form + PERN facts vs OpenAQ/Sensor.Community facts | `Intelligence.tsx` → `VirtualCompare`: select + period, headline bias, time chart, scatter, disclosures | PERN compares a snapshot, not a time series, so no chart/scatter is possible without inventing data; no disclosure stack | Add disclosure sections (why comparable / not comparable); keep facts | OpenAQ + Sensor.Community fetches, PERN virtual values, empty/no-live state, toast on failure | Migrated | Yes (:5175) |

### Monitoring & devices

| Page | Current structure | Reference equivalent | Structural differences | Components to replace | Functionality that must survive | Status | Browser verified |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `Sensors.tsx` | PageBar + AQI instrument band + network facts + physical grid + virtual ledger + estimated grid | `GlobalSensors.tsx` / `SensorMap.tsx` (sensor network + inspector) | Reference is map-first; PERN is a device-sensor dashboard, so the map composition does not apply. PERN now uses the reference's ruled lists, facts and flat panels | Inner sensor cards → ruled rows (physical done, virtual done) | DataProvider readings, EPA AQI, WHO checks, confidence, CSV/XLSX, simulation sliders | Migrated | Yes (:5175) |
| `Devices.tsx` | PageBar + fleet facts + search/status controls + ruled device table | `Devices.tsx`: `DataTable` + `Inspector` detail panel with facts and chart | PERN has no inspector; rows navigate instead of selecting | Add `Inspector`-style detail panel for a selected device | `getDevices`, `saveDevice`, `deleteDevice`, `?q=`/`?status=`, create form, delete confirm, loading/error/empty | Migrated | Yes (:5175) |
| `DeviceDetail.tsx` | PageBar + facts + edit form + health panel + metadata + readings | `Devices.tsx` → `DevicePage`: tabbed Overview / Measurements / Sensors / Alerts / Comparison / Connection / Methodology | PERN is one long page; reference has device section tabs and an inspector | Add device section tabs; facts/readings into sections | `getDevice`, `getDeviceReadings`, `getDeviceHealthStatus`, `updateDevice`, `deleteDevice`, `updateDeviceStatus`, maintenance/active actions | Migrated | Yes (private preview, not-found state; not re-checked on :5175) |
| `DeviceHealthDashboard.tsx` | Legacy cards + Recharts line/area + loading | `DeviceOps.tsx` → health section | Reference organises device state by question; PERN is a chart dashboard | Page shell, section structure, `Facts` | `getDevices`, `getDeviceHealth`, `getDeviceHealthHistory`, `getSensorReadings`, 11 state hooks | Pending | No |
| `DeviceLifecycle.tsx` | Legacy lifecycle table + line chart | `DeviceOps.tsx` → lifecycle | No reference section structure | Page shell, sections | `getDevices`, `getDeviceReadings` | Pending | No |
| `DeviceConnection.tsx` | Legacy provisioning workspace (25 state hooks, 15 controls): keys, config, OTA, commands | `DeviceOps.tsx` → connection | Reference has no provisioning wizard; PERN keeps it, needs shell/step structure | Page shell, step sections, flat panels | `getLiveStatus`, `getDeviceHealth`, `sendActuatorCommand`, `issueDeviceApiKey`, `revokeDeviceApiKey`, `getDeviceConfig`, `sendDeviceConfig`, `pushOta` | Pending | No |
| `DeviceSetupGuide.tsx` | Legacy guide cards | `DeviceOps.tsx` → setup | No reference section structure | Page shell, disclosure sections | Setup guidance, error handling | Pending | No |
| `ConnectionTest.tsx` | Legacy checklist | `DeviceOps.tsx` → connection test | No reference section structure | Page shell, ruled checklist | Connection checks | Pending | No |
| `SensorCalibration.tsx` | Legacy calibration forms | `DeviceOps.tsx` → calibration | Reference has no calibration form | Page shell, `Facts`/rows | `getDevices`, `getDeviceCalibration`, `saveDeviceCalibration`, 8 state hooks, 4 forms | Pending | No |
| `Firmware.tsx` | Legacy firmware cards | `DeviceOps.tsx` → firmware | Reference has no firmware page | Page shell, registry table | `getDevices`, `getFirmwareVersions`, `updateDeviceFirmware`, `createFirmwareVersion`, `deleteFirmwareVersion`, loading/empty | Pending | No |
| `DeviceHub.tsx` | PageBar + tab bar over six device workspaces | `Devices.tsx` / `DeviceOps.tsx` | Nested workspaces render their own headers under the hub bar | None (hub shell) | Tab state and all embedded device pages | Migrated | Yes (:5175) |

### Alerts & automation

| Page | Current structure | Reference equivalent | Structural differences | Components to replace | Functionality that must survive | Status | Browser verified |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `Alerts.tsx` | PageBar + TabBar (Analytics / History / Rules); facts strip; ruled alert list; legacy rules table; rule and threshold modals | `Alerts.tsx` → `Alerts`: tabs Active / History / Rules, `DataTable`, `Inspector` detail panel, filter popover, rules table with switches, disclosures | No inspector, no `DataTable`, filters are native selects, rules table is legacy markup | Rules table → flat table; history filters → toolbar; alert rows → inspector detail; modals → `Dialog` | `getAlertHistory`, `getAlertStats`, `getAlertRules`, `acknowledgeAlertHistory`, `createAlertRule`, `deleteAlertRule`, `getThresholds`, `saveThreshold`, CSV exports, 25 state hooks, 15 controls, `useSearchParams` deep links, grouping, live WS alerts | Restructured | Yes (:5175) |
| `NotificationsCenter.tsx` | PageBar + TabBar (Channels / Preferences / History); facts; channel ledger; real test-dispatch form; preferences ledger with toggles; dispatch history ledger | `Alerts.tsx` → `Notifications`: inbox / delivery tabs, grouped notices, per-type switches | None blocking; PERN has more channels and a real dispatch test | Rebuilt onto `PageBar`/`TabBar`/`Facts`/`EmptyNote` | `getNotificationStatus/Log/Preferences`, `sendTestNotification`, `saveNotificationPreferences`, `deleteNotificationPreference`, auth user id | Rebuilt | Yes (:5175) — `notifications-pern.png` vs `notifications-reference.png` |
| `Automation.tsx` | PageBar + push topic + rule list + create panel + actuator status + execution log | `Alerts.tsx` → `Automation`: rules list on the left, selected rule with Rule / Test / Activity views, node diagram | No per-rule detail, no test/activity views; PERN keeps a flat list + log | Add selected-rule detail with segmented views; keep list | `getAutomationRules`, `createAutomationRule`, `deleteAutomationRule`, 8s evaluation loop, MQTT + actuator WS, ntfy test/topic, audit logging | Migrated | Yes (:5175) |
| `RuleGenerator.tsx` | Two-column: natural-language form + examples on the left; live structured preview, errors, save on the right | `RuleBuilder.tsx`: form column + live “what would this rule do” preview column with facts/callout | Reference previews historical episodes; PERN previews the generated rule. No episode chart is possible without inventing data | Rebuilt onto `PageBar`/`Facts`/`EmptyNote`/`Section` | `post /ai-tools/generate-rule`, `post /automation/rules`, validation, error surface, saved state | Rebuilt | Yes (:5175) — `rule-generator-pern.png` vs `rule-generator-reference.png` |

### Data, trust & governance

| Page | Current structure | Reference equivalent | Structural differences | Components to replace | Functionality that must survive | Status | Browser verified |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `DataSources.tsx` | PageBar + ingestion facts + readings/health sections + registry/pie/recent readings + pipeline notes | `Observatory.tsx` / `Platform.tsx` → sources and API console | Reference has no single ingestion dashboard; PERN structure is already reference-like | None | `get /v3/ingestion/sources`, `/stats`, `/readings`, `post /scan`, charts, i18n, loading/empty | Migrated | Yes (:5175) |
| `TrustDashboard.tsx` | PageBar + trust facts + score chart + source factors + anomaly ledger | `Platform.tsx` → trust / `Governance.tsx` | Reference has no exact trust dashboard; PERN uses reference facts/list/chart language | None | `fetch /api/v3/trust/scores`, `/anomalies`, `POST /recalibrate`, chart, loading/empty | Migrated | Yes (:5175) |
| `Compliance.tsx` | Legacy compliance cards + bar chart + export | `Governance.tsx` | Reference is a tabbed governance register with disclosures; PERN is a card dashboard | Page shell, sections, `Disclosure` | `/v3/compliance/stats`, `/v3/compliance/trends`, `getSensorReadings`, CSV, role, 10 state hooks | Pending | No |
| `Vulnerable.tsx` | Legacy vulnerability cards | `Governance.tsx` | No reference structure | Page shell, sections | `getSensorReadings`, role-aware | Pending | No |
| `SecurityAudit.tsx` | Legacy audit log + security status | `Governance.tsx` | No reference structure | Page shell, ruled log | `getAuditLogs`, `getSecurityStatus` | Pending | No |
| `ProtocolStatus.tsx` | PageBar + adapter ledger + supported-protocol facts | `Platform.tsx` → `SystemStatus` | Reference shows components with 30-day cells; PERN has no cell history, so only state is shown | None | `get /protocols/status`, 15s polling, graceful backend-down state | Migrated | Yes (:5175) |

### Knowledge

| Page | Current structure | Reference equivalent | Structural differences | Components to replace | Functionality that must survive | Status | Browser verified |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `KnowledgeHub.tsx` | PageBar + TabBar (Articles / Resources / References) | `Knowledge.tsx` → hub with section tabs | Hub only; embedded pages are legacy | None (shell) | Tab state and three embedded pages | Migrated | Yes (:5175) |
| `Knowledge.tsx` | Legacy article list/search | `Knowledge.tsx` → Articles | No reference list composition | Page shell, article list, search | `chat`, 8 state hooks, search filter, loading/empty/error | Pending | No |
| `References.tsx` | Legacy reference list | `Knowledge.tsx` → References | No reference citation list | Page shell, citation list | Static references, 5 state hooks | Pending | No |
| `Resources.tsx` | Legacy resource list | `Knowledge.tsx` → Resources | No reference resource groups | Page shell, grouped resources | Static resources, role | Pending | No |

### Platform & system

| Page | Current structure | Reference equivalent | Structural differences | Components to replace | Functionality that must survive | Status | Browser verified |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `Reports.tsx` | PageBar + PDF report grid + CSV panels + inputs facts | `Analytics.tsx` / export patterns | Reference has no report generator; PERN uses reference flat grid/facts | None | `jsPDF` generation, compliance/wind fetches, CSV exports, i18n | Migrated | Yes (:5175) |
| `ApiConsole.tsx` | Endpoint directory (left) + request workspace (right: method/path, params, POST body, cURL, error, response) + facts + method distribution + request history | `Platform.tsx` → `ApiConsole`: endpoint list, parameter selects, path bar, send, response JSON, empty state | Reference runs bundled sample responses; PERN sends real requests. PERN now mirrors the two-pane structure | Rebuilt onto `PageBar`/`Facts`/`Panel`/`EmptyNote` | 23 endpoints, real `fetch`, cURL copy, POST body parsing, history, timing/status, charts | Rebuilt | Yes (:5175) — `api-console-pern.png` vs `api-console-reference.png` |
| `SystemStatus.tsx` | PageBar + verdict headline + service ledger + facts | `Platform.tsx` → `SystemStatus`: headline, component list with day cells, incidents | Reference has 30-day cells and incidents; PERN has no such history, so none was invented | None | Probes `/health`, `/live/status`, `/sensors`, `/protocols/status`; 15s polling; manual re-check | Migrated | Yes (:5175) |
| `Settings.tsx` | PageBar + TabBar (General / Sessions / Security / Branding / Retention); tab content still legacy cards and rows | `Platform.tsx` → `Settings`: vertical section nav + label/desc/control rows | Reference uses a left section nav, not tabs; PERN rows are close but wrapped in cards | Tab bar → side nav; cards → rows | `getHealth`, 44 state hooks, 10 controls, theme/compact/animations, role, refresh/chart/data prefs, sessions, security, branding, retention, auth/role, loading/skeleton/error | Header only | Yes (:5175, renders) |
| `Support.tsx` | Legacy FAQ + support tiers + contact form + tickets | `Platform.tsx` → `Support`: two columns (FAQ disclosures + request form with diagnostics) | Reference is a focused two-column support page; PERN adds tiers and tickets | Page shell, FAQ accordion, form, ticket list | `get /support/tickets`, `post /support/ticket`, FAQ search/category, contact validation, 7 state hooks | Pending | No |
| `DigitalTwin.tsx` | PageBar + instrument facts + presets + slider ledger + chart/compliance/scenario rail | No direct reference page (closest `FieldLive` / Platform) | Reference has no what-if simulator | None | 5 state hooks, sliders, EHI/AQI/WQI, presets, save/export/import scenarios, compliance checks, chart | Migrated | Yes (:5175) |
| `MonitorHub.tsx` | PageBar + TabBar over History / System Status / Connection Test | `Platform.tsx` | Hub shell only | None | Tab state and embedded pages | Migrated | Yes (:5175) |
| `History.tsx` | Legacy EHI history chart | `Analytics.tsx` | No reference structure | Page shell, chart section | `getEHIHistory`, line chart, empty state | Pending | No |
| `RealDataValidation.tsx` | Legacy validation panel | `Platform.tsx` → data quality | No reference structure | Page shell | 4 state hooks, empty state | Pending | No |
| `Showcase.tsx` | Legacy showcase gallery (947 lines) | `Platform.tsx` | No reference structure | Page shell | `getDevices`, `getSensorReadings`, `getAlertStats`, `getHealth`, charts, role | Pending | No |

### Auth

| Page | Current structure | Reference equivalent | Structural differences | Components to replace | Functionality that must survive | Status | Browser verified |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `Login.tsx` | Legacy centred auth card with demo login | None — the reference has no auth surface | Not applicable; PERN auth is a product requirement the reference does not model | Page-level card could adopt reference `panel`/`input` classes | `useAuth`, demo-status check, 9 state hooks | Pending (no reference target) | No |
| `Register.tsx`, `ForgotPassword.tsx`, `ResetPassword.tsx`, `VerifyEmail.tsx`, `AuthCallback.tsx` | Legacy auth forms | None | Not applicable | Same as Login | Registration, reset request/confirm, email verify, OAuth callback, `useSearchParams` tokens | Pending (no reference target) | No |

## What changed this round

- `RuleGenerator.tsx` — rebuilt as a two-column rule composer with a live preview column
  (facts, error surface, save) and a “How this works” numbered section.
- `NotificationsCenter.tsx` — rebuilt as a tabbed delivery workspace: channel ledger,
  real test dispatch form, preferences ledger, dispatch history ledger.
- `ApiConsole.tsx` — rebuilt as an endpoint directory + request workspace + facts +
  history/distribution sections.
- `Alerts.tsx` — restructured heading/tabs (previous round) plus facts strip and a ruled
  alert evidence list; rules table and modals remain legacy.

## Remaining blockers

- 21 of the 45 owned page files are still untouched (see Pending rows). The largest are
  `Settings` (1 204 lines), `AI` (1 094), `VirtualSensors` (875), `Showcase` (947),
  `DeviceConnection` (1 040), `DeviceHealthDashboard` (1 323), `Support` (353) and the
  device tools.
- `ResearchWorkbench` and `BenchmarkResults` are not routed, so they cannot be
  browser-verified without a route change in the shared `App.tsx`.
- PERN has no auth reference target; those pages are classified as “no reference
  equivalent” rather than being forced into a template.
