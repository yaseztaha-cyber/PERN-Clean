# Page Migration Matrix — UI-2

Columns: **Page** · **Reference source** · **Visual structure migrated** ·
**Reference composition matched** · **PERN data connected** · **Functionality preserved** ·
**Browser verified**

`N/A` means the reference has no equivalent surface (auth) or the page is unrouted.
Browser evidence lives in `.playwright-artifacts/ui2/` (PERN-Clean).

## Intelligence

| Page | Reference source | Visual structure migrated | Reference composition matched | PERN data connected | Functionality preserved | Browser verified |
| --- | --- | --- | --- | --- | --- | --- |
| `AI.tsx` | Intelligence → AiCenter | Partial (heading band only) | Partial | Yes — AI tools, compliance, sensors | Yes (untouched logic) | Yes (:5175, renders) |
| `Chatbot.tsx` | Intelligence (no direct chat page) | No | No | Yes — conversations + stream | Untouched | No |
| `Research.tsx` | Intelligence → Research | Partial (heading band only) | Partial | Yes — sensor readings | Yes (untouched logic) | Yes (:5175, renders) |
| `ResearchWorkbench.tsx` (unrouted) | Intelligence → Research / Benchmarks / Models / Datasets | No | No | Yes — research pipeline | Untouched | No (unrouted) |
| `BenchmarkResults.tsx` (unrouted) | Intelligence → Research → Benchmarks | No | No | Yes — benchmarks | Untouched | No (unrouted) |
| `Predictions.tsx` | Predictions | Yes | Yes | Yes — EHI history, calibration, pern-ai forecast | Yes | Yes (:5175) |
| `VirtualSensors.tsx` | Intelligence → VirtualSensors | Partial (heading + tabs) | Partial | Yes — sensor readings | Yes (untouched logic) | Yes (:5175, renders) |
| `CompareVirtualSensors.tsx` | Intelligence → VirtualCompare | Yes | Partial (no time-series chart) | Yes — OpenAQ, Sensor.Community | Yes | Yes (:5175) |

## Monitoring & devices

| Page | Reference source | Visual structure migrated | Reference composition matched | PERN data connected | Functionality preserved | Browser verified |
| --- | --- | --- | --- | --- | --- | --- |
| `Sensors.tsx` | GlobalSensors / SensorMap | Yes | Partial (subject differs: device sensors, not map) | Yes — DataProvider readings | Yes | Yes (:5175) |
| `Devices.tsx` | Devices | Yes | Partial (no inspector) | Yes — device CRUD | Yes | Yes (:5175) |
| `DeviceDetail.tsx` | Devices → DevicePage | Yes | Partial (no section tabs) | Yes — device detail | Yes | Yes (preview, not-found) |
| `DeviceHealthDashboard.tsx` | DeviceOps → health | No | No | Yes — device health | Untouched | No |
| `DeviceLifecycle.tsx` | DeviceOps → lifecycle | No | No | Yes — devices + readings | Untouched | No |
| `DeviceConnection.tsx` | DeviceOps → connection | No | No | Yes — provisioning, config, OTA | Untouched | No |
| `DeviceSetupGuide.tsx` | DeviceOps → setup | No | No | N/A | Untouched | No |
| `ConnectionTest.tsx` | DeviceOps → connection test | No | No | N/A | Untouched | No |
| `SensorCalibration.tsx` | DeviceOps → calibration | No | No | Yes — calibration | Untouched | No |
| `Firmware.tsx` | DeviceOps → firmware | No | No | Yes — firmware registry | Untouched | No |
| `DeviceHub.tsx` | Devices / DeviceOps | Yes | Partial (hub shell) | N/A | Yes | Yes (:5175) |

## Alerts & automation

| Page | Reference source | Visual structure migrated | Reference composition matched | PERN data connected | Functionality preserved | Browser verified |
| --- | --- | --- | --- | --- | --- | --- |
| `Alerts.tsx` | Alerts | Yes (heading, tabs, facts, evidence list) | Partial (no inspector / DataTable) | Yes — alerts, rules, thresholds | Yes | Yes (:5175) |
| `NotificationsCenter.tsx` | Alerts → Notifications | Yes | Yes (inbox / delivery equivalents) | Yes — status, log, preferences, test dispatch | Yes | Yes (:5175) + screenshot |
| `Automation.tsx` | Alerts → Automation | Yes | Partial (no per-rule Rule/Test/Activity) | Yes — automation rules | Yes | Yes (:5175) |
| `RuleGenerator.tsx` | RuleBuilder | Yes | Partial (no historical-episode preview) | Yes — generate + save rule | Yes | Yes (:5175) + screenshot |

## Data, trust & governance

| Page | Reference source | Visual structure migrated | Reference composition matched | PERN data connected | Functionality preserved | Browser verified |
| --- | --- | --- | --- | --- | --- | --- |
| `DataSources.tsx` | Observatory / Platform | Yes | Partial (no exact reference page) | Yes — ingestion sources/stats/readings/scan | Yes | Yes (:5175) |
| `TrustDashboard.tsx` | Platform → trust / Governance | Yes | Partial (no exact reference page) | Yes — trust scores/anomalies/recalibrate | Yes | Yes (:5175) |
| `Compliance.tsx` | Governance | No | No | Yes — compliance | Untouched | No |
| `Vulnerable.tsx` | Governance | No | No | Yes — sensor readings | Untouched | No |
| `SecurityAudit.tsx` | Governance | No | No | Yes — audit + security | Untouched | No |
| `ProtocolStatus.tsx` | Platform → SystemStatus | Yes | Partial | Yes — protocols | Yes | Yes (:5175) |

## Knowledge

| Page | Reference source | Visual structure migrated | Reference composition matched | PERN data connected | Functionality preserved | Browser verified |
| --- | --- | --- | --- | --- | --- | --- |
| `KnowledgeHub.tsx` | Knowledge | Yes (hub shell) | Partial (embedded pages legacy) | N/A | Yes | Yes (:5175) |
| `Knowledge.tsx` | Knowledge → Articles | No | No | Yes — chat | Untouched | No |
| `References.tsx` | Knowledge → References | No | No | N/A | Untouched | No |
| `Resources.tsx` | Knowledge → Resources | No | No | N/A | Untouched | No |

## Platform & system

| Page | Reference source | Visual structure migrated | Reference composition matched | PERN data connected | Functionality preserved | Browser verified |
| --- | --- | --- | --- | --- | --- | --- |
| `Reports.tsx` | Analytics / export patterns | Yes | Partial (no exact reference page) | Yes — compliance, wind, CSV, PDF | Yes | Yes (:5175) |
| `ApiConsole.tsx` | Platform → ApiConsole | Yes | Yes | Yes — 23 real endpoints | Yes | Yes (:5175) + screenshot |
| `SystemStatus.tsx` | Platform → SystemStatus | Yes | Partial (no day cells / incidents) | Yes — health, live, sensors, protocols | Yes | Yes (:5175) |
| `Settings.tsx` | Platform → Settings | Partial (heading + tabs) | Partial (tabs, not side nav) | Yes — health + local prefs | Yes (untouched logic) | Yes (:5175, renders) |
| `Support.tsx` | Platform → Support | No | No | Yes — tickets | Untouched | No |
| `DigitalTwin.tsx` | No direct page (closest FieldLive / Platform) | Yes | N/A | N/A (client-side simulation) | Yes | Yes (:5175) |
| `MonitorHub.tsx` | Platform | Yes | Partial (hub shell) | N/A | Yes | Yes (:5175) |
| `History.tsx` | Analytics | No | No | Yes — EHI history | Untouched | No |
| `RealDataValidation.tsx` | Platform → data quality | No | No | N/A | Untouched | No |
| `Showcase.tsx` | Platform | No | No | Yes — devices, readings, alerts, health | Untouched | No |

## Auth (no reference equivalent)

| Page | Reference source | Visual structure migrated | Reference composition matched | PERN data connected | Functionality preserved | Browser verified |
| --- | --- | --- | --- | --- | --- | --- |
| `Login.tsx` | None | No | N/A | Yes — auth + demo status | Untouched | Yes (used for browser sign-in) |
| `Register.tsx` | None | No | N/A | Yes — auth | Untouched | No |
| `ForgotPassword.tsx` | None | No | N/A | Yes — auth | Untouched | No |
| `ResetPassword.tsx` | None | No | N/A | Yes — auth | Untouched | No |
| `VerifyEmail.tsx` | None | No | N/A | Yes — auth | Untouched | No |
| `AuthCallback.tsx` (unrouted) | None | No | N/A | Yes — auth | Untouched | No |

## Totals

- 45 owned page files: **3 rebuilt**, **1 restructured**, **20 migrated earlier**, **21 pending**
  (including 2 unrouted pages and the auth group).
- Reference composition matched: Yes for the rebuilt/fully migrated pages, Partial for the
  header-only and subject-different pages, N/A where the reference has no equivalent.
