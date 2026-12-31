# PERN UX Audit (Subagent 1 - UX/IA/Workflows)

Date: 2026-03-13
Scope: `D:\YASEZ_HOME\projects\PERN-Clean` frontend UX/IA/workflows (owned files only). No map-internal, backend, or shared design-system files edited.

## Method
- Read the coordination contract (`docs/coordination/OWNERSHIP_3AGENT.md`).
- Code-reviewed shell/navigation and key pages: Dashboard, Observatory, Explorer, Agriculture, Alerts, Analytics, Predictions, Devices, Reports, Settings, Weather/MapsWeatherHub, DataSources, MonitorHub, KnowledgeHub, PlumeMap, SystemStatus, DeviceHub, NotificationsCenter.
- Applied product changes in owned files, then ran TypeScript + tests and attempted browser verification on `:5175`.

## Main problems found

### 1. Information architecture was feature-shaped, not task-shaped
- **Problem:** Primary nav mixed overview, monitoring, maps, device hubs, and tools without a clear "where do I start / what do I do next" path. Overlapping entries (Maps & Weather / Earth Explorer / Atlas / Real Sensor Map / Global v3 / Plume Map; Devices / Device Hub / Monitor Hub) made the product feel bigger but less understandable.
- **Impact:** New users could not tell which page answers which question.
- **Fix:** Re-grouped nav labels/groups in `src/layouts/nav.ts` into task-oriented sections: Overview, Monitor, Understand, Respond, System, More tools. Moved Reports into Overview, Data Sources into System, moved overlapping hubs/maps into "More tools" with clearer names (e.g. "Device Sensor Map", "Global Sensor Network", "Monitoring Hub").

### 2. Pages did not answer the first-use questions
- **Problem:** Most pages jumped straight into controls/data without stating purpose, what to look at first, or where to go next.
- **Impact:** Users landed on dense screens (Observatory, Explorer, Agriculture, Alerts, Analytics, Predictions) without orientation.
- **Fix:** Added a reusable `PageIntro` component (`src/components/ux1/PageIntro.tsx`) and applied it to key pages. Each intro states the page question, a short "what to do first" detail, and concrete next-step links.

### 3. Core workflows were disconnected
- **Problem:** Dashboard had some links, but other pages didn't carry the user through the intended journeys (environment -> evidence -> source/action; location investigation; domain monitoring; field investigation).
- **Impact:** Users reached dead ends after seeing data.
- **Fix:** Added workflow next-steps on key pages:
  - Dashboard -> Explorer / Observatory (already present, preserved).
  - Observatory -> Explorer / Data Sources / Trust / Live Sensors.
  - Explorer -> Observatory / Agriculture / Alerts.
  - Agriculture -> Atlas (field on map) / Explorer / Alerts; tab-order guidance in intro.
  - Alerts -> Notifications / Rules(Automation) / Devices.
  - Analytics -> Predictions / Alerts / Sensors.
  - Predictions -> Analytics / Alerts / Dashboard (including empty-state guidance).
  - Devices -> Sensors / Alerts / Device setup guide.
  - Reports/Settings/Data Sources/Weather/Notifications/System Status/Device Hub/Knowledge Hub/Monitor Hub/Plume Map/MapsWeatherHub got task-specific next steps.

### 4. Action/state feedback gaps
- **Problem:** Some empty states existed, but they didn't consistently explain what to do next. Alerts had a broken "Alert Rules" link to `/alert-rules` (no route).
- **Fix:** Repointed Alerts action to `/automation` (Rules). Improved Predictions empty state with explicit next actions. Kept existing loading/error states; where pages already had good empty states (Devices, Observatory, Analytics) they were preserved and framed by the new intro.

### 5. Domain relationships were implicit
- **Problem:** The relationship between live device data, persisted environmental evidence, map investigation, agriculture fields, and alerts was not explained.
- **Fix:** Copy/next-step links now make the relationship explicit:
  - Live sensors/devices = measured device telemetry.
  - Observatory = persisted evidence by domain/source/freshness.
  - Explorer = point/area investigation (weather/air/land/fields context).
  - Agriculture = field-level assessment combining vegetation/soil/water/weather evidence.
  - Alerts/Rules/Notifications = detect -> route -> act.

## Pages changed (owned)
- `src/layouts/nav.ts` - IA regrouping and clearer labels.
- `src/pages/Observatory.tsx` - intro + continue links.
- `src/pages/Explorer.tsx` - intro + next-step links in profile.
- `src/pages/Agriculture.tsx` - workflow intro (field/list states) and next actions.
- `src/pages/Alerts.tsx` - intro, fixed broken rules link, next actions.
- `src/pages/Analytics.tsx` - intro + next actions.
- `src/pages/Predictions.tsx` - intro for empty and populated states + next actions.
- `src/pages/Devices.tsx` - intro + next actions.
- `src/pages/Reports.tsx` - intro + next actions.
- `src/pages/Settings.tsx` - intro + next actions.
- `src/pages/MapsWeatherHub.tsx` - intro + next actions.
- `src/pages/DataSources.tsx` - intro + next actions.
- `src/pages/MonitorHub.tsx` - intro + next actions.
- `src/pages/KnowledgeHub.tsx` - intro + next actions.
- `src/pages/PlumeMap.tsx` - intro + next actions.
- `src/pages/SystemStatus.tsx` - intro + next actions.
- `src/pages/DeviceHub.tsx` - intro + next actions.
- `src/pages/NotificationsCenter.tsx` - intro + next actions.
- `src/pages/Weather.tsx` - intro + next actions.

## New UX component (owned)
- `src/components/ux1/PageIntro.tsx` - `PageIntro`, `Def`, `ContinueTo` (quiet, ruled, no card clutter).

## Not changed (by ownership/scope)
- No map internals (`map.tsx`, `GlobalSensorsV3.tsx`, `RealSensorMap.tsx`, `Map.tsx`, `EnvironmentalAtlas.tsx`, map libs/hooks).
- No shared files (`server.js`, `index.css`, `ds.tsx`, `page-kit.tsx`, package/config).
- No backend/API changes.
- No mock data.

## Remaining issues / follow-ups
- Many secondary pages outside the main workflows still need the same framing pass (e.g. Compliance, Digital Twin, Calibration, Real Data Validation, Compare Virtual Sensors, API Console, Support, Knowledge detail pages).
- Some pages have English-only intro copy (fallback text) rather than i18n keys; existing i18n behavior is preserved, but new strings should be localized.
- "Global Sensor Network" / "Device Sensor Map" / map-adjacent UX still depends on Subagent 2-owned map surfaces for deeper usability fixes.
- Alerts has useful filters/ack flows but would benefit from a clearer "selected alert -> evidence/source" detail panel (needs careful work to avoid regressing existing alert logic).
- Predictions/Analytics depend on real stored history; when data is sparse the UI now explains it, but the product still needs real device history to feel alive.
- Browser verification was attempted against `:5175`; see report for exact result/artifact path.
