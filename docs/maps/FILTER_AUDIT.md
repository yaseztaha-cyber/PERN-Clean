# Map Filter Audit

Scope: Subagent 2 (Geospatial Engineering, Map Engine & Filter Reliability)
Date: 2026-12-24
Workspace: `D:\YASEZ_HOME\projects\PERN-Clean` (clean runtime :5175/:3101/:8013)

## Method

- Code trace: UI control -> frontend state -> request/params -> backend query -> response -> rendered layer.
- Backend contract inspection: `routes/atlas.js`, `services/map-layer-registry.js`, `routes/environmental.js` (read-only), `services/environmental-evidence.js` (read-only), `routes/devices.js`.
- Existing tests run: `pern-backend/__tests__/atlas-completion.test.js`, `clean-c-geospatial.test.js`, `agri-atlas.test.js` (32 tests passed).
- Frontend typecheck: `npx tsc --noEmit` in `pern-frontend` passed (no type errors).
- Browser verification: attempted against real clean frontend; Playwright session was unstable in this environment (see "Browser evidence").

## Surface inventory

| Surface | File | Filters/controls | Data source |
|---|---|---|---|
| Maps & Weather hub | `pern-frontend/src/pages/MapsWeatherHub.tsx` | Tab switch (map/weather/plume/globalv3/realsensor) | Hosts child views |
| Global Sensor Map (hub Map tab) | `pern-frontend/src/components/GlobalSensorMap.tsx` | Source filter (all/device/community/openaq), search, heat toggle, wind toggle, refresh | `apiClient.getDevices()` + `fetchSensorCommunityData('DE')` + `fetchOpenAQData()` (hardcoded cities) + Open-Meteo wind |
| Real Sensor Map | `pern-frontend/src/pages/RealSensorMap.tsx` | Source filter (all/device/openaq), search, refresh, row selection | `apiClient.getDeviceLocations()` + `fetchOpenAQData()` (hardcoded cities) |
| Global Sensors v3 | `pern-frontend/src/pages/GlobalSensorsV3.tsx` | No data filters; actions: refresh, drop-pin mode, scan region | `/api/v3/virtual-sensors`, `/api/v3/virtual-sensors/coverage` (fallback to devices) |
| Device Map | `pern-frontend/src/pages/Map.tsx` | Overlay toggles (compliance, heat), device selection, set-location click mode | `/api/devices/locations/all`, `/v3/compliance/trends` |
| Environmental Atlas | `pern-frontend/src/pages/EnvironmentalAtlas.tsx` | Catalogue category filter, per-layer visibility, per-layer opacity, basemap switch, field select, observation select, raster compare A/B | `/atlas/layers`, `/devices/locations/all`, `/atlas/fields`, `/atlas/fields/:id/observations`, `/atlas/raster/:id/preview`, `/atlas/raster/difference` |
| Plume Map | `pern-frontend/src/pages/PlumeMap.tsx` | Not a data filter surface (simulation controls) | local simulation + wind API |

## Filter-by-filter audit

### 1) GlobalSensorMap — source filter (`all/device/community/openaq`)
- UI -> state: buttons set `filter` state. **Applied.**
- State -> data fetch: NO. Data is fetched once on load/refresh from fixed sources (own devices; Sensor.Community country `DE`; OpenAQ hardcoded cities Cairo/Alexandria/Giza/London/Paris/Berlin). Source filter is client-side only. **State only / client-side filter.**
- State -> rendered markers/table: `filtered` used for `SensorCluster` and table rows. **Actually applied to display.**
- State -> stats/cards/charts: **BROKEN (found).** `avgPM25/PM10/NO2/Temp/Humidity`, AQI distribution, source distribution, and "Total Sources" stat were computed from the full `sensors` array, not `filtered`. Changing source filter did not change the numbers.
- State -> heat layer: **BROKEN (found).** `HeatLayer` received full `sensors` (pre-fix) / now receives `filtered`.
- Clear: "All" existed; no explicit clear for search (none existed). **Fixed** by adding Clear.
- URL state: none. Not added (component is embedded in hub; no existing URL contract).
- Verdict before fix: **partially applied (map/table only), misleading for stats/heat.**

**Fix applied:** `filtered` is now memoized from `filter + search`; stats/charts/source distribution/total count use `filtered`; heat layer uses `filtered`; added search input, clear action, "Showing X of Y", and explicit empty state. Wind arrow positions made deterministic (fixed grid around queried Open-Meteo point) instead of `Math.random()` on every fetch.

### 2) GlobalSensorMap — search
- Before fix: **missing / disconnected** (no search control).
- After fix: client-side search over name/id/source, combined with source filter. **Applied (client-side).**

### 3) GlobalSensorMap — heat/wind toggles
- UI -> state: checkboxes toggle `showHeat`/`showWind`. **Applied.**
- State -> render: conditional render. **Applied.**
- Wind data: real Open-Meteo current-hour speed/direction for (30.5,31.5); positions previously random. **Fixed** to deterministic 4x4 grid.
- Note: wind overlay is not a sensor-source filter; it is an overlay toggle. Correctly independent.

### 4) RealSensorMap — source filter (`all/device/openaq`)
- UI -> state: buttons set `filter`. **Applied.**
- State -> fetch: NO, client-side over fetched data. **Client-side filter.**
- State -> map/list: `filtered` used. **Applied.**
- Counts (`deviceCount`, `openaqCount`) show totals from full dataset — acceptable (labels are totals) while list shows filtered count.
- Selected detail: selection could remain when filtered out (minor). **Not fixed in code** (low risk; no hook-order-safe spot without refactor). Documented.
- Search + filter combine: YES (`filtered` applies source then query). **Applied.**
- Empty state: present. **Applied.**
- URL state: none.

### 5) RealSensorMap — search
- UI -> state -> `filtered`. **Applied (client-side).**
- Combines with source filter. **Yes.**

### 6) EnvironmentalAtlas — catalogue category filter
- UI -> state: category chips set `selectedCat`. **Applied.**
- State -> catalogue list: `filtered = selectedCat ? layers.filter(...) : layers` used for list. **Applied.**
- State -> WMS map rendering: **BROKEN (found).** `wmsLayers` was computed from `filtered` (`filtered.filter(l => l.vizType === 'wms' && visible[l.id])`). Selecting a category hid active WMS overlays from the map even though they remained "visible" in state.
- Fix: `wmsLayers` now computed from `layers` (full catalogue) with visibility check only. Category filter only narrows the catalogue UI.
- Verdict before fix: **incorrect / disconnected from intended semantics (catalogue filter leaked into map rendering).**

### 7) EnvironmentalAtlas — layer visibility toggles
- UI -> state: `visible[id]` toggled. **Applied.**
- State -> map: WMS overlays, sensors, fields, raster all check `visible`. **Applied.**
- Backend: no backend filter; visibility is client-side over catalogue/loaded data. Correct.

### 8) EnvironmentalAtlas — opacity sliders
- UI -> state -> WMS `opacity` / raster `opacity`. **Applied.**

### 9) EnvironmentalAtlas — basemap switch
- UI -> state (`basemap`) -> selects active base xyz layer. **Applied.**

### 10) EnvironmentalAtlas — field selection / observation / raster / compare
- Field select triggers `loadObservations(fieldId)` (real API). **Applied.**
- Observation select triggers `loadRaster(obsId)`. **Applied.**
- Compare triggers `/atlas/raster/difference?obs_1=&obs_2=`. **Applied.**
- Deep-link `#/atlas?field=<id>`: preserved; existing test `atlas-deep-link.test.tsx` covers it. **Not regressed.**

### 11) Map.tsx (Device Map) — compliance/heat toggles
- Toggles render overlays. **Applied (visual).**
- Compliance overlay uses device online/offline status, not compliance records; label is "Compliance" which is ambiguous. **Visual-only / semantically weak.** Not changed (would require product/UX decision); documented.
- Heat overlay uses `latestReading.pm25` from real device location payload. **Applied when data exists.**
- No source/status/search/bbox filters. No backend filter params.

### 12) GlobalSensorsV3 — no filters
- No data filters; only actions (refresh, drop pin, scan). Pin/scan POST to backend. **N/A for filter audit.**

## Backend filter contract (relevant)

### Owned by Subagent 2 (checked)
- `GET /atlas/layers?category=&status=&available=` — implemented in `map-layer-registry.js` (`listLayers`). **Actually applied.**
- `GET /atlas/layers/:id` — implemented. **Applied.**
- Atlas field/observation/raster routes proxy to pern-ai with IDs validated. No filter params beyond path/query required.

### Read-only (not owned, reported)
- `GET /api/environmental/readings` supports `source, limit, offset, scope, since, until, station, bbox` (validated in `environmental-evidence.js`). **Backend applies filters.** Frontend map surfaces do not currently expose these filters.
- `GET /api/environmental/events` supports `source, from, to, limit, bbox`. **Backend applies filters.**
- `GET /api/devices/locations/all` has no filter params (returns scoped devices). **No backend filter contract.**
- `GET /api/devices/locations/bounds` exists (bbox) but is not used by map pages. Opportunity for future viewport-based loading.

## Contract gap to report (not implemented; outside ownership)

- For `routes/environmental.js` (owned by Subagent 3 / shared): no change needed for correctness; it already validates/applies filters. Frontend map surfaces that want time/source/bbox filtering should call it with explicit params.
- If GlobalSensorMap needs server-side source/time/bbox filtering, it needs a dedicated aggregation endpoint (it currently merges three client-side sources). This is a product/API design decision, not a silent frontend claim.

## Summary

| Filter | Before | After |
|---|---|---|
| GlobalSensorMap source filter | Partial (map/table only); stats/heat ignored filter | Applied to displayed data, stats, charts, heat; search+clear+showing count+empty state added |
| GlobalSensorMap search | Missing | Added (client-side, combines with source filter) |
| GlobalSensorMap wind positions | Randomized (`Math.random`) | Deterministic grid from real Open-Meteo point |
| Atlas category filter | **Broken** (hid active WMS overlays from map) | Fixed (category narrows catalogue only; map uses full visible layers) |
| Atlas visibility/opacity/basemap/field/raster | Working | Preserved |
| RealSensorMap source+search | Working (client-side) | Preserved; selection-clear-on-filter noted |
| Map.tsx compliance/heat toggles | Visual toggles; compliance label semantically weak | Preserved; documented |
| GlobalSensorsV3 | No filters | N/A |

## Remaining risks

- GlobalSensorMap / RealSensorMap source data is fetched client-side from hardcoded external endpoints/cities; "filter" means "show subset of fetched data", not "query backend by source/time/bbox". This is now honest in behavior but still limited.
- `routes/environmental.js` is read-only for this subagent; no frontend map currently exposes its time/bbox/source filters.
- Map.tsx "Compliance" overlay is status-derived, not compliance-engine-derived.
- Browser evidence capture was limited by Playwright session instability in this environment.

## Orchestrator erratum (2026-12-24, main agent)

- **Wrong-workspace incident:** Subagent 2's code edits initially landed in the read-only original workspace (`workspace-019f7d50...`) instead of `PERN-Clean` — `src/components/GlobalSensorMap.tsx` (00:50) and `src/pages/EnvironmentalAtlas.tsx` (00:35) in the original tree. The docs/screenshots in `PERN-Clean` were correct; the code was not.
- **Remedy:** diff-verified that the original `GlobalSensorMap.tsx` delta vs the clean pre-fix file was exactly the intended S2 change set (78+/31-). The orchestrator ported it into `PERN-Clean` (`Copy-Item` original → clean) and restored the original file byte-for-byte from the clean pre-fix copy. For Atlas, the one-line `filtered` → `layers` fix (plus its comment) was reverted in the original file and applied to `PERN-Clean`'s current Atlas (line ~290). Original workspace verified back to its pre-cycle state: branch `feature/pern-agriculture-intelligence`, HEAD `4635819`, **132 changed entries**.
- **Re-verification in PERN-Clean (orchestrator):** `npx tsc --noEmit` exit 0; `global-sensor-map.test.tsx` + `atlas-deep-link.test.tsx` 7/7 passed; browser on `:5175` (demo session): Global Sensor Map shows source filters + search + "Showing 0 of 0" and "16 wind data points" (deterministic grid), Clear resets search; Environmental Atlas shows 14 catalogue layers / 2 shown, and clicking the **air** category chip preserves "2 shown" (screenshots `.playwright-artifacts/maps/10-*.png` … `17-atlas-after-chip.png`, scripts `verify-fixes.mjs` / `verify-atlas-chip.mjs`).
- **Limitation:** the clean environment returns 0 sensors for GlobalSensorMap's client-side external fetches, so filter-over-data behavior with a non-empty dataset is code/test-verified but not data-verified in browser. Atlas category retention is browser-verified.
