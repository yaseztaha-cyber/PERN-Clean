# PERN Core Workflows (Subagent 1)

This document describes the intended user journeys and how the UI now supports them.

## 1) Understand the environment
**User question:** "What is happening now, and do I need to act?"

Path:
1. **Dashboard (`/`)** - read the briefing (EHI headline, air/water/alerts/devices, trend).
2. If something looks unusual, click **Investigate a location** (`/explorer`) or **Evidence & sources** (`/observatory`).
3. **Observatory (`/observatory`)** - choose the domain, inspect latest observations (value, freshness, provenance/source id), then check Source registry/freshness.
4. **Data Sources (`/data-sources`) / Data Trust (`/trust`)** - confirm provider freshness/coverage when evidence is missing or stale.
5. **Alerts (`/alerts`)** - confirm whether the condition triggered an alert; acknowledge after handling.
6. **Rules/Notifications (`/automation`, `/notifications`)** - adjust trigger or delivery if the response path was wrong.

UI support added:
- Dashboard keeps the briefing-first composition and next steps.
- Observatory intro explains Domains vs Latest observations vs Source registry and links to Explorer/Data Sources.
- Alerts intro explains acknowledge/rules/notification routing.

## 2) Investigate a location
**User question:** "What is happening at this place?"

Path:
1. **Earth Explorer (`/explorer`)** - search a place or click the map to set an area of interest.
2. Read the **Area profile** tabs: Weather, Air, Persisted (regional persisted observations), Land & water, Fields, Coverage.
3. Use coverage to understand what exists vs. what is unavailable (unavailable != negative result).
4. If a registered field intersects, open **Agriculture**. For domain evidence, open **Observatory**. For active risk, open **Alerts**.

UI support added:
- Explorer intro gives the "search or click map, then read profile" instruction.
- Next links route to Observatory/Agriculture/Alerts.
- Coverage section remains explicit about unavailable data.

## 3) Monitor a domain
**User question:** "What is the current state and reliability of this domain?"

Path:
1. **Observatory (`/observatory`)** - pick a domain (air/weather/events/land/water/agriculture).
2. Open the linked workspace (Explorer/Atlas/Agriculture/Global sensors as appropriate).
3. Check **Latest observations** for freshness/provenance and **Source registry** for last fetch/active status.
4. For device-driven monitoring, use **Live Sensors (`/sensors`)** and **Devices (`/devices`)**.
5. Use **Alerts (`/alerts`)** for current triggered conditions; **Analytics/Predictions** for trend and forecast context.

UI support added:
- Domain cards show source chips, readings count, and freshness.
- Latest observations expose observed time, freshness, provenance, source id.
- Data Sources page framed as the first place to check when evidence is missing.

## 4) Investigate a field
**User question:** "Is this field healthy, what is the evidence, and what should I do?"

Path:
1. **Agriculture (`/agriculture`)** - select a field (or create one).
2. Read tabs in order: **Overview** (latest signal) -> **Assessment** (recommendation) -> **Crop Health** (NDVI/satellite-derived vegetation) -> **Soil** -> **Water** -> **Weather** -> **Sensors/History/Reports/Assistant** as needed.
3. Confirm evidence type: measured device readings vs satellite-derived/products vs modeled/weather forecast where shown.
4. Open **Compare on map / Atlas** for spatial context; **Explorer** for nearby area context; **Alerts** for active warnings.
5. After action/decision, use **Reports** to export/share and **Alerts/Rules** to monitor future changes.

UI support added:
- Agriculture intro changes based on list vs selected-field state.
- Selected-field intro gives the recommended tab order and evidence-type cue.
- Next links go to Atlas field view, Explorer, Alerts.

## Cross-cutting UX rules applied
- No tutorial cards; use short ruled intros and next-step links.
- Keep the approved visual identity and existing layout system.
- Preserve deep links/routes and real API-backed behavior.
- Make missing data explicit (no fake zeros/claims).
- Next steps point to real pages that continue the task.
