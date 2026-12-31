# Structural Migration Audit - UI-1 (core environmental workspaces)

Round 2 · 2026-12-23 · Owner: UI-1. Reference: `PERN-UI-Reference` (Tidal Ink).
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
| Component replacements | `StatCard` grid → ruled Domains list; `Panel` chart → bare ruled section; `Pill`/`Badge` → design-system `Tag`; added featured headline + reading derived from real state |
| Functionality that must survive | `useData`/`useDevice` state, live/simulation switch, generate reading, CSV exports (readings/alerts), EHI trend history, EPA AQI + WQI computation, compliance stats + wind forecast fetches (open-meteo rows only), health probe with malformed-payload degradation, virtual-sensor list, physical-sensor readings |
| Status | **full** (this round) |
| Verification | **B** / S - `:5175`, real demo session; text contracts `75%`, `5.2`, `210°`, `9.5`, `Loading wind data…`, `System health unavailable` preserved |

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
| Verification | **B** / S - rendered on `:5175` (14 catalogue layers · 2 shown, inspector, basemaps; `atlas.png`); `atlas-deep-link.test.tsx` 3/3 |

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
| Component replacements | `Card`/`SectionTitle` → ruled sections; AQI tiles → Facts/verdict ledger; `PageHeader` → `PageBar` with city select + refresh |
| Functionality that must survive | Open-Meteo city fetch (8 cities), `/v3/wind/forecast` verified rows only, EPA AQI from live sensors (null-honest), indoor/outdoor humidity correlation, hourly chart, wind chart, analysis text, loading/error |
| Status | **full** (this round) |
| Verification | **B** - real Cairo forecast (16.1 °C, Overcast), wind series, AQI ledger rendered on `:5175` |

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
| Verification | **B** / S - `:5175` demo session: directory with 2 real fields, every workspace tab with real data (soil pH 7.97, weather 15.0 °C, history, report, assistant), edit form prefilled (`agriculture-{directory,assessment,crop-health,assistant,register}.png`); `tsc` 0 |

---

## Cross-cutting findings

- The design-system token layer landed in round 1 is doing its job: pages inherit Tidal
  Ink colours, Geologica typography and the 6px control radius without page edits.
- The recurring structural gap is **card-board composition**: sections wrapped in panels or
  stat tiles where the reference uses a plain ruled ledger, and detail stacked instead of
  progressively disclosed in a tabbed inspector.
- Reference composition pieces worth adopting per page: `PageBar` + one tab bar per page,
  ruled lists (`ul > li.border-b`), a fixed-width right rail (296–360px), an inspector with
  tabs, and a large primary visual (map or chart) that owns the page.
- No reference demo values, sample fields, simulated devices or demo controls were copied.
