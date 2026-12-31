# UI Migration Notes

Subagent 2 · Product Page UI/UX Migration · 2026-12-23

App: `pern-frontend` (React 19, TypeScript, Vite, HashRouter, Tailwind 3.4,
Leaflet, Recharts, en/ar i18n). Reference: `PERN-UI-Reference` (Tidal Ink).

No commit was made. Nothing outside `D:\YASEZ_HOME\projects\PERN-Clean` was edited.

## What was done

- Mapped all 61 page files and every route in `App.tsx` to the closest of the
  26 reference pages (`PAGE_MIGRATION_MATRIX.md`).
- Recorded the pre-migration inventory per page: API calls, state hooks, form
  controls, maps/charts, deep links, permission hooks and loading/error/empty
  states (`inventory-raw.tsv`, `api-calls-raw.txt`).
- Migrated 30 pages across two rounds: 15 fully in round 1, 9 fully and
  6 at header/tab level in round 2. Logic, API calls, state, routes,
  translations and terminology were preserved; only layout and presentation
  changed.
- Did not copy any reference demo/mock content. Pages keep real PERN API data
  or honest unavailable states. No capability was invented for a page because
  the reference had one.

## Shared design system

Subagent 1 landed the Tidal Ink design system while this work was in progress:

- `pern-frontend/src/index.css` (owned by Subagent 1) declares the `--ds-*`
  tokens and aliases the legacy PERN tokens (`--surface`, `--border`,
  `--text-primary`, `--emerald`, …) onto them, so existing pages inherit the
  migrated palette without edits.
- `pern-frontend/src/components/ui/ds.tsx` (owned by Subagent 1) provides the
  shared primitives: `Button`, `Tip`, `IconButton`, `Select`, `TextField`,
  `SearchInput`, `Segmented`, `Switch`, `Facts`, `Empty`, `Callout`, `Tag`,
  `Dialog`, `Menu`, `DataTable`, `Checkbox`.
- This subagent did not edit `index.css`, the shell/`layouts/`, or `ds.tsx`.
  The page-level kit `src/components/page-kit.tsx` re-exports the shared
  primitives (`Facts`, `Tag`, `Segmented`, `SearchInput as SearchField`,
  `Empty as EmptyNote`) and adds only page scaffolding the design system does
  not provide yet: `PageBar`, `TabBar`, `Section`, `Panel`.

## Migrated pages

Round 1 = `R1`, round 2 = `R2`. “Header” means the page now opens with the
reference heading band, tab bar and action cluster while the inner working
cards keep their original markup.

| Page | Round | Composition |
| --- | --- | --- |
| `Dashboard` | R1 | Briefing layout: hero EHI + gauge, trend panel, facts rail, virtual-sensor list |
| `Observatory` | R1 | Domain index as a ruled list; latest-observation ledger + source registry |
| `EnvironmentalAtlas` | R1 | Map-first Atlas with floating layer catalogue and inspector |
| `Sensors` | R1 | AQI instrument band + network facts, sensor grids, virtual-sensor ledger |
| `Devices` | R1 | Fleet facts, search + status control, ruled device table |
| `DeviceDetail` | R1 | DeviceOps header, editable facts, health panel, readings ledger |
| `Predictions` | R1 | Calibrated engine band, chart, horizon grid, 30-day outlook, accuracy |
| `Analytics` | R1 | Range control, stats band, EHI/radar/compliance sections |
| `DataSources` | R1 | Ingestion facts, readings/health, registry + pie + recent readings |
| `SystemStatus` | R1 | Verdict headline, service rows with latency, facts |
| `TrustDashboard` | R1 | Trust facts, score chart + factors, anomaly ledger |
| `KnowledgeHub` | R1 | Tabbed knowledge shell (hub only) |
| `PlumeMap` | R1 | Origin/pollutant controls, large map, wind/events/trajectory sections |
| `RealSensorMap` | R1 | Map + filterable sensor list, detail with all readings |
| `Automation` | R1 | Rule-builder composition: topic, rules, create panel, actuators, log |
| `GlobalSensorsV3` | R2 | Large map + parameter/availability/coverage sections, sensor grid |
| `Explorer` | R2 | Search + large map on the left, area-profile ledger on the right |
| `MapsWeatherHub` | R2 | Heading band with tab bar over the five embedded views |
| `MonitorHub` | R2 | Heading band with tab bar over History / Status / Connection |
| `DeviceHub` | R2 | Heading band with tab bar over the six device workspaces |
| `ProtocolStatus` | R2 | Live pill, adapter ledger, supported-protocol facts |
| `CompareVirtualSensors` | R2 | Comparison form, PERN facts vs external-network facts |
| `Reports` | R2 | PDF report grid, CSV export panels, inputs-used facts |
| `DigitalTwin` | R2 | Instrument facts, presets, slider ledger, chart/compliance rail |
| `Alerts` | R2 (header) | Heading band + migrated tab bar; overview/history/rules cards retained |
| `AI` | R2 (header) | Heading band with status pill and refresh; analysis cards retained |
| `Settings` | R2 (header) | Heading band + migrated section tab bar; settings cards retained |
| `Agriculture` | R2 (header) | Heading band with Add Field; field workspace retained |
| `Research` | R2 (header) | Heading band with data/export actions; correlation workspace retained |
| `VirtualSensors` | R2 (header) | Heading band + Overview/Compare tab bar; estimator cards retained |

## Verification

- `npx tsc --noEmit` → **passes** (exit 0), after both rounds.
- `npm run build` → **passes** (`tsc --noEmit && vite build`) after both rounds.
- `npm test` (vitest) → **230/230 tests pass** across 22 files after both
  rounds. Two round-1 migrations initially broke text contracts asserted by
  tests (Dashboard wind/compliance readouts, Atlas field button label); both
  were fixed by keeping the exact original text nodes (`75%`, `5.2`, `210°`,
  `9.5`, `Loading wind data…`, `Name (id)`).

### Browser evidence

Round 1 (`:5175` down):

- A **private** Vite preview on `:5183` was driven with the Playwright CLI,
  with `/api/auth/demo-status` mocked to enable the demo session.
- Every round-1 migrated route rendered without a React error boundary.
  With the backend down, API panels showed their honest error/unavailable
  states (e.g. “Atlas service unavailable”, “No devices registered”).
- Two lazy chunks initially 404'd from the preview server cache; a
  cache-bypassing reload rendered both pages correctly. No code change needed.

Round 2 (`:5175`, `:3101`, `:8013` all up):

- Logged in through the real demo account on `:5175` and swept 28 routes:
  Observatory, Atlas, Sensors, Devices, Predictions, Analytics, Data Sources,
  System Status, Trust, Knowledge Hub, Plume, Real Sensor Map, Automation,
  Global Sensors v3, Explorer, Maps & Weather, Monitor Hub, Device Hub,
  Protocol Status, Virtual Compare, Reports, Digital Twin, Alerts, AI,
  Settings, Agriculture, Research, Virtual Sensors.
- All rendered their page content without an error boundary.
- Real backend data was visible, e.g. Observatory “1,110 persisted
  observations”, Atlas “14 catalogue layers · 2 shown”, Devices “0 online /
  13 offline”, System Status “HEALTHY / all services”, Real Sensor Map
  “1 device · 5 OpenAQ stations”, Data Sources “8 sources”, Protocol Status
  live.
- Interactions checked: Alerts tab switch (Analytics → Rules) and the Atlas
  floating layer catalogue (categories and layer rows open correctly).

## Remaining mismatches / not migrated

Recorded as `No` or `Partial` in the matrix:

- **Header-only (Partial)**: `Alerts`, `AI`, `Settings`, `Agriculture`,
  `Research`, `VirtualSensors`. Their inner cards still use the legacy card
  composition.
- **Not migrated**: `NotificationsCenter`, `RuleGenerator`, `Chatbot`,
  `Weather`, `ApiConsole`, `Support`, `Showcase`, `SignalFlow`,
  `DeviceConnection`, `DeviceSetupGuide`, `ConnectionTest`, `DeviceLifecycle`,
  `DeviceHealthDashboard`, `Firmware`, `SensorCalibration`, `Knowledge`,
  `Resources`, `References`, `Compliance`, `Vulnerable`, `SecurityAudit`,
  `History`, `BenchmarkResults` (unrouted),
  `ResearchWorkbench` (unrouted), `Map` (unrouted), `RealDataValidation`, and
  the auth pages (`Login`, `Register`, `ForgotPassword`, `ResetPassword`,
  `VerifyEmail`, `AuthCallback`).
- The reference's shared `Head` menu (save view, copy link, pin) is replaced
  by each page's own actions; PERN's shell owns those global actions.
- Reference `DataTable`/`Inspector`/`Disclosure` are only used where the
  shared design system provides them; the Atlas inspector and dashboard
  disclosures are page-local implementations.
- No PERN equivalent exists for reference Events, Outlook and Investigations;
  none was invented.

## Files changed

Round 1:

- `pern-frontend/src/components/page-kit.tsx` (new)
- `pern-frontend/src/pages/`: `Dashboard`, `Observatory`, `EnvironmentalAtlas`,
  `Sensors`, `Devices`, `DeviceDetail`, `Predictions`, `Analytics`,
  `DataSources`, `SystemStatus`, `TrustDashboard`, `KnowledgeHub`, `PlumeMap`,
  `RealSensorMap`, `Automation`

Round 2:

- `pern-frontend/src/pages/`: `GlobalSensorsV3`, `Explorer`, `MapsWeatherHub`,
  `MonitorHub`, `DeviceHub`, `ProtocolStatus`, `CompareVirtualSensors`,
  `Reports`, `DigitalTwin`, `Alerts`, `AI`, `Settings`, `Agriculture`,
  `Research`, `VirtualSensors`

Documentation:

- `docs/ui-migration/PAGE_MIGRATION_MATRIX.md`
- `docs/ui-migration/UI_MIGRATION_NOTES.md`
- `docs/ui-migration/inventory-raw.tsv`
- `docs/ui-migration/api-calls-raw.txt`
