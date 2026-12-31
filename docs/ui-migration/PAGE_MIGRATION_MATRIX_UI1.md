# Page Migration Matrix - UI-1

Round 2 structural migration · 2026-12-23 · app `pern-frontend` · reference `PERN-UI-Reference`.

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
