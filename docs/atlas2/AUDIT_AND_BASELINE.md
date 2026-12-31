# Atlas 2.0 W1 — Geospatial Audit & Verified Baseline

Owner: W1 Geospatial Architect & Integration Lead
Date: 2026-12-31
Scope root (prefix verified before every read/write): `D:\YASEZ_HOME\projects\PERN-Clean\`
Original workspace `D:\YASEZ_HOME\projects\workspace-019f7d50-064b-703e-96f9-3c82f175cbd5`
was treated as **read-only**; no commit, reset, `.env` edit, server restart, or DB
change was made. W1 wrote **only** the three `docs/atlas2/*.md` files it owns.

Evidence tags used throughout:

- **VERIFIED `path:line`** — read directly from the cited file in `PERN-Clean`
  on 2026-12-31. Backend paths are relative to `pern-backend/`, frontend paths
  to `pern-frontend/src/`, Python paths to `pern-ai/`.
- **LIVE** — observed via read-only HTTP GET against the already-running local
  services (`:3101` Node → `:8013` pern-ai) or a read-only directory/command
  listing on 2026-12-31. No server was started or restarted by W1.
- **PROPOSED** — W1 design recommendation, not current behaviour.
- **W6-DOC** — fact taken from the parallel W6 deliverable
  `docs/atlas2/SPATIAL_SERVICES.md`, which itself carries `[VERIFIED]` tags from
  live read-only DB/`EXPLAIN` probes; W1 did not independently re-run SQL.

> Concurrent-worker caveat: Atlas 2.0 W2/W6/W7 work was landing **while this
> audit was written**. At audit start `docs/atlas2/` held only
> `ATLAS_2_EXECUTION.md`; by the end it also held `SPATIAL_SERVICES.md` (W6),
> `components/atlas2/workspace/{types,format,LayerTree,FeatureInspector,TimelineBar,AoiTools}.tsx`
> and `src/__tests__/atlas2-workspace.test.tsx` (W7), and
> `services/geo-math.js` + `__tests__/atlas2-geo-math.test.js` (W6). Line numbers
> in those in-flight files can drift; stable facts (function names, contracts)
> are cited. Everything under `pages/`, existing `components/`, existing
> routes/services and migrations was stable and is cited exactly.

## Counts dashboard (the numbers the orchestrator asked for)

| Quantity | Count | Evidence |
|---|---:|---|
| Named map page files audited | **6 pages + 1 shared component** | `pages/{EnvironmentalAtlas,Explorer,GlobalSensorsV3,Map,PlumeMap,RealSensorMap}.tsx`, `components/GlobalSensorMap.tsx` |
| Other Leaflet map hosts found | **2** (`Agriculture.tsx` with 2 maps; `MapsWeatherHub.tsx` tab host) | VERIFIED `pages/Agriculture.tsx:1177,2262`; `pages/MapsWeatherHub.tsx:55-59` |
| Leaflet source files / `<MapContainer>` instances | **8 files / 9 maps** | react-leaflet import grep; Agriculture has 2 |
| Routed map-bearing routes | **8** (`/atlas`, `/explorer`, `/global-sensors-v3`, `/map`, `/maps-weather`, `/plume-map`, `/real-sensor-map`, `/agriculture`) | VERIFIED `App.tsx:167-219` |
| Orphaned map page (on disk, not routed) | **1** (`pages/Map.tsx`) | no import/reference in `src`; routes `App.tsx:165-221` |
| Layer descriptors in registry / live API | **14 / 14**, across **11 categories** | VERIFIED `services/map-layer-registry.js:1-16`; LIVE `GET /api/atlas/layers` |
| Layer status mix | **10 operational · 2 not_configured · 2 credentials_required** | LIVE `statusSummary`; matches registry |
| Atlas router endpoints | **10** | VERIFIED `routes/atlas.js:32-168` |
| Distinct basemap/WMS tile templates in frontend | **6** (OSM standard, Esri Imagery, Esri Dark Base, Esri Dark Reference, SoilGrids WMS, ESA WorldCover WMS) | see §9 |
| Physical raster products | **29 GeoTIFFs ≈ 94.2 MiB** in `storage/satellite` | LIVE directory listing |
| DB tables carrying coordinates/geometry | **14** coordinate tables + **1** JSONB polygon column + station registry | see §8; W6-DOC `SPATIAL_SERVICES.md:69-84` |
| PostGIS / GiST / geometry columns | **0 / 0 / 0** | VERIFIED grep `database/`; W6-DOC `:217-236` |
| Targeted existing map tests re-run by W1 | **20/20 passed** (3 files) | LIVE `vitest run`, 2026-12-31 |

---

# 1. Map architecture (current state)

**1.1 Application shell.** The frontend is a React 19 + Vite SPA using
`HashRouter` (VERIFIED `App.tsx:244`). Pages are `React.lazy` code-split
(VERIFIED `App.tsx:23-83`) and mounted inside an authenticated nested
`<Routes>` tree (VERIFIED `App.tsx:162-224`). All map pages are lazy chunks;
Vite already splits Leaflet into a `maps` manual chunk
(VERIFIED `vite.config.ts:97`).

**1.2 One map engine today.** Every map surface uses **Leaflet 1.9.4 via
react-leaflet 5**, with `leaflet.markercluster` only in the shared
`GlobalSensorMap` (VERIFIED `components/GlobalSensorMap.tsx:2-7`). There is no
second engine in source: a repo-wide import search found react-leaflet in
exactly the 8 source files listed in §3, and no `maplibre-gl`/`mapbox-gl`/
`deck.gl`/`ol` import anywhere in `src` (VERIFIED import grep, 2026-12-31).

**1.3 Client–server topology.**

```
Browser (Leaflet)
  ├─ /api/*  ── Vite dev proxy (→ http://localhost:3101)  VERIFIED vite.config.ts:69-76
  │     └─ Express server.js
  │          ├─ /api/atlas          routes/atlas.js        (proxy + registry)
  │          ├─ /api/environmental  routes/environmental.js
  │          ├─ /api/devices        routes/devices.js
  │          ├─ /api/agriculture    routes/agriculture.js
  │          ├─ /api/v3             routes/global-v3.js
  │          └─ /api/atlas/raster/* ── fetch ──► pern-ai FastAPI :8013
  │                                                   └─ rasterio + GeoTIFF files + PostgreSQL
  ├─ Direct browser → OSM / Esri / SoilGrids / Terrascope tiles (§9)
  ├─ Direct browser → Nominatim geocoder (Explorer, Agriculture)
  └─ Direct browser → Open-Meteo forecast/air-quality (Explorer, GlobalSensorMap)
```

- The API client prefixes calls with `VITE_API_URL || '/api'`
  (VERIFIED `lib/api-client.ts:9`). The Atlas raster **tile** URL is the one
  call that does **not** go through `apiClient`: it is the hard-coded absolute
  `/api/atlas/raster/${obs}/tile/{z}/{x}/{y}` template
  (VERIFIED `pages/EnvironmentalAtlas.tsx:376`), so it ignores a custom
  `VITE_API_URL` (PROPOSED risk for non-same-origin deploys).
- In dev, `/api` proxies to `:3101` (VERIFIED `vite.config.ts:74`); the backend
  `.env` sets `PORT=3101` and `PERN_AI_URL=http://localhost:8013`
  (LIVE key-name/value check; secrets not read). `routes/atlas.js` falls back
  to `http://localhost:8000` when `PERN_AI_URL` is unset
  (VERIFIED `routes/atlas.js:10`).

**1.4 The map is the page only in Atlas/Explorer.** `EnvironmentalAtlas` and
`Explorer` use the "map-as-workspace" composition (floating catalogue/search
over a full-height map + side inspector) (VERIFIED
`EnvironmentalAtlas.tsx:343-501`, `Explorer.tsx:305-399`). The other surfaces
are conventional map-card + side-list layouts. `MapsWeatherHub` is a tab host
that mounts one of `GlobalSensorMap`, `PlumeMap`, `GlobalSensorsV3`,
`RealSensorMap`, or `WeatherPage` at a time (VERIFIED
`pages/MapsWeatherHub.tsx:13-20,55-59`).

**1.5 State architecture is per-page, not shared.** Each map page owns its
own `useState`/`useEffect` data fetching; there is no shared map store, no
shared layer-state module, and no shared map adapter (VERIFIED across all six
pages; the only shared map component is `GlobalSensorMap`). The 2026-12-24 map
audit already recommended a shared `useAtlasLayerState` adapter hook but it
was not built (VERIFIED `docs/maps/MAP_ENGINE_EVALUATION.md:65`). Atlas 2.0 W7
has since introduced engine-agnostic workspace view-models
(VERIFIED `components/atlas2/workspace/types.ts:1-15`), but no global store yet.

**1.6 Deep-link/URL state is fragmented.** Only Explorer fully syncs AOI state
to the hash query (`?lat=&lng=&r=`) (VERIFIED `Explorer.tsx:194-201`); Atlas
reads only `?field=` once on mount (VERIFIED
`EnvironmentalAtlas.tsx:204,253-262`); the other maps keep all state in memory.
`AreaIntelligence` deep-links into Explorer (VERIFIED
`pages/AreaIntelligence.tsx:244`), and Agriculture/Explorer deep-link into
`#/atlas?field=` (VERIFIED `Agriculture.tsx:1118,1153,1711`;
`Explorer.tsx:661`).

---

# 2. Technology stack (verified)

**2.1 Frontend map/geo dependencies** (VERIFIED `pern-frontend/package.json`
dependencies; installed versions from `node_modules`):

| Package | Declared | Installed | Used for |
|---|---|---|---|
| `leaflet` | `^1.9.4` | **1.9.4** | Core map engine |
| `react-leaflet` | `^5.0.0` | 5.x | React bindings (React 19 compatible) |
| `leaflet.markercluster` | `^1.5.3` | 1.5.x | Point clustering (GlobalSensorMap only) |
| `@types/leaflet.markercluster` | `^1.5.6` | — | Types |
| `maplibre-gl` | **`^5.24.2`** | **5.24.2** (dist CSS present) | **Declared + installed but imported nowhere in `src`** |
| `react` / `react-dom` | `^19.2.7` | — | UI runtime |
| `react-router-dom` | `^7.18.1` | — | Hash routing |
| `recharts` | `^3.9.2` | — | Charts inside map pages |

- The execution ledger's baseline said "No maplibre-gl … dependency"
  (VERIFIED `docs/atlas2/ATLAS_2_EXECUTION.md:12`). At audit time the working
  tree **does** contain maplibre: `git diff` shows
  `+ "maplibre-gl": "^5.24.2"` in `pern-frontend/package.json` and the lockfile
  is modified; `maplibre-gl` is absent from `HEAD:pern-frontend/package.json`
  (LIVE `git show HEAD:…` + `git diff`). Conclusion: it was added to the
  **uncommitted** working tree after the ledger baseline (orchestrator/W2
  prep). `react-map-gl` is **not** installed (LIVE
  `node_modules/react-map-gl` absent), so W2 must use maplibre-gl directly
  with a thin React wrapper.
- **No** `mapbox-gl`, `deck.gl`, `ol`, `@turf/*`, `proj4`, `geojson`,
  `pmtiles`, or `@maplibre/*` packages (VERIFIED dependency list).

**2.2 Backend geo stack.** Node/Express 5 (`express ^5.2.1`) with `pg ^8.22.0`
(VERIFIED `pern-backend/package.json`). **No GIS npm dependency** — no turf,
proj4, gdal, geojson, wkt, shapefile, or haversine package (VERIFIED
dependency block + lockfile path grep; W6-DOC `SPATIAL_SERVICES.md:773-776`).
The only database driver is `pg`.

**2.3 Python raster stack (pern-ai sidecar).** `rasterio>=1.4`, `pyproj>=3.6`,
`shapely>=2.0` are declared (VERIFIED `pern-ai/requirements.txt:10-12`, cited
via W6-DOC `SPATIAL_SERVICES.md:206-208`); the Atlas module also uses `numpy`
and `Pillow` (VERIFIED `pern-ai/app/atlas/raster.py:13-16`,
`tiles.py:9-11`). FastAPI router mounted at app startup
(VERIFIED `pern-ai/app/main.py:23,38`).

**2.4 Database.** Native PostgreSQL 16.9 on the dev host; the k8s manifest
pins plain `postgres:15-alpine` (W6-DOC `SPATIAL_SERVICES.md:221,274-277`).
No PostGIS in either (§8).

---

# 3. Every map page / surface

All line citations below were read directly. "Basemap" refers to the default
tile layer; "data layers" excludes the base tiles.

## 3.1 `pages/EnvironmentalAtlas.tsx` — the main Atlas (`/atlas`)

- 645 lines; mounted at `/atlas` (VERIFIED `App.tsx:170`); lazy import
  `App.tsx:28`.
- Engine: react-leaflet `MapContainer` center `[30.05,31.05]`, zoom 11,
  `zoomControl={false}`, custom zoom buttons (VERIFIED
  `EnvironmentalAtlas.tsx:346-353,115-122`).
- Imports `MapContainer, TileLayer, Marker, Popup, GeoJSON, useMap,
  useMapEvents` (VERIFIED `:25`); Leaflet default marker images are loaded
  from the **cdnjs 1.7.1 CDN**, not the installed 1.9.4 package
  (VERIFIED `:46`).
- Renders exactly five layer families:
  1. active XYZ basemap chosen from registry ids `base-street`/`base-satellite`
     via the `basemap` segmented state (VERIFIED `:287-288,354,460-466`);
  2. visible WMS layers through an imperative `L.tileLayer.wms` component
     (VERIFIED `:82-90,292,355-357`);
  3. sensor `Marker`s from `/devices/locations/all` (VERIFIED
     `:223-229,293,358-368`);
  4. field polygons via react-leaflet `GeoJSON` (VERIFIED `:369-374`);
  5. the selected NDVI observation as an XYZ raster **tile** layer
     (VERIFIED `:375-377`).
- Features: catalogue with category chips + per-layer eye toggle + opacity
  slider (VERIFIED `:407-439`), field register (`:441-456`), basemap switch
  (`:458-467`), legend card (`:48-73,482-487`), stored-observation scrubber
  (`:128-170,489-493`), inspector with location/field/raster/layer sections
  (`:498-640`), A/B raster difference (`:562-601`), click-to-inspect
  (`:75-78,284,378`), `#/atlas?field=` deep link (`:204,253-262`).
- **Does not** fetch `/atlas/event-timeline` (no reference in the file;
  repo-wide grep finds the endpoint consumed by no frontend page — only
  mentioned in W7 types comments). **Does not** render the preview
  `png_base64`; it stores the preview response but only displays its
  width/height/stats (VERIFIED `:264-271,544-558`; `png_base64` is declared at
  `:44` and used only for the **difference** image at `:593-595`). The preview
  call therefore transfers ~127 KB of base64 PNG (LIVE preview bytes) that the
  Atlas page never displays.

## 3.2 `pages/Explorer.tsx` — Earth Explorer (`/explorer`)

- 704 lines; route VERIFIED `App.tsx:167`; lazy `App.tsx:27`.
- Map center defaults to Cairo `[30.0444,31.2357]` zoom 10
  (VERIFIED `Explorer.tsx:151-153,308`).
- Basemap is **hard-coded Esri Dark Gray Canvas base + reference overlay**,
  not the registry (VERIFIED `:309-310`). WMS land-cover/soil overlays are
  toggled from registry layer metadata (VERIFIED `:280-282,311-312`).
- Map content: AOI pin (`:315-319`), dashed bbox `Rectangle` (`:320`),
  click picker (`:116-119,313`), programmatic `flyTo` (`:107-114,314`).
- The persisted readings are shown in a **list/inspector**, not as map
  markers (VERIFIED `:592-616`); the map never renders
  `/environmental/readings` points. Field intersection is computed
  client-side from field GeoJSON bboxes (VERIFIED `:133-145,269-278`).
- Direct browser integrations: Nominatim place search (VERIFIED `:233`),
  Open-Meteo forecast + air-quality (VERIFIED `:258,262`).
- Exports pure helpers `bboxForAoi`, `parseAoiParams`, `buildReadingsQuery`
  used by tests (VERIFIED `:48-91`).

## 3.3 `pages/GlobalSensorsV3.tsx` (`/global-sensors-v3`)

- 353 lines; route VERIFIED `App.tsx:197`; lazy `App.tsx:60`.
- OSM basemap (VERIFIED `:186`); virtual-sensor markers with divIcons and
  auto-fit bounds (`:42-51,189-212`).
- Data: `/api/v3/virtual-sensors` + `/coverage`, with a device fallback
  (VERIFIED `:68-82`); drop-pin POST (`:88-99`), 5×5 regional scan
  (`:101-109`). Also renders Recharts analytics below the map. Accepts an
  `embedded` prop used by the hub (VERIFIED `:53`).

## 3.4 `pages/PlumeMap.tsx` (`/plume-map`)

- 268 lines; route VERIFIED `App.tsx:218`; lazy `App.tsx:81`.
- OSM basemap (VERIFIED `:195`); imperative Leaflet layers for wind
  trajectory polyline/circles (`:51-78`) and plume-event circle markers
  (`:80-96`). Data from `/api/v3/wind/forecast`, `/wind/trajectory`,
  `/wind/plume-events` (VERIFIED `:112-128`). Exports pure
  `parsePlumeOrigin`/`validTrajectoryPoints` (VERIFIED `:36-49`). `embedded`
  prop for the hub (`:98`).

## 3.5 `pages/RealSensorMap.tsx` (`/real-sensor-map`)

- 329 lines; route VERIFIED `App.tsx:179`; lazy `App.tsx:53`.
- OSM basemap (VERIFIED `:170`); device markers + OpenAQ **city-centroid**
  markers for five hard-coded Egyptian cities (VERIFIED `:32,85-100`),
  indicative radius circles (`:196-206`), source/search filtering
  (`:35-39,127`). `embedded` prop (`:49`).

## 3.6 `pages/Map.tsx` — Device Map (**ORPHANED, not routed**)

- 355 lines; OSM basemap (VERIFIED `:152-155`), device markers + status
  circles + PM2.5 "heat" circles (`:159-226`), click-to-set-device-location
  (`:106-117,156-158`), compliance-trend side panel (`:96-100,242-254`).
- **No route mounts it and no module imports it**: `App.tsx` lazy list
  (`:23-83`) and route tree (`:165-221`) contain no `pages/Map`, and a
  repo-wide symbol/path search found only its own `MapPage` declaration
  (VERIFIED grep). The live `/map` route instead mounts
  `components/GlobalSensorMap` (VERIFIED `App.tsx:219`). The 2026-12-24 audit
  still treated `pages/Map.tsx` as the "Device Map" surface
  (VERIFIED `docs/maps/FILTER_AUDIT.md:23,89-93`), so it was likely unmounted
  in later UI consolidation. **PROPOSED:** confirm with orchestrator before
  any deletion; Atlas 2.0 should not silently inherit it.

## 3.7 `components/GlobalSensorMap.tsx` — shared global map (`/map` + hub tab)

- 514 lines; mounted at `/map` wrapped in padding (VERIFIED `App.tsx:82,219`)
  and as the default Maps & Weather tab (VERIFIED
  `MapsWeatherHub.tsx:7,55`).
- OSM basemap (VERIFIED `:394`); the only surface using
  `leaflet.markercluster` with custom cluster icons (VERIFIED
  `:5-7,113-150`). Also has PM2.5 heat circles (`:152-166`) and deterministic
  wind arrows (`:88-111,261-278`).
- Merges **three client-side sources**: own devices (`apiClient.getDevices`,
  `:188`), Sensor.Community country `DE` (`:210`), and OpenAQ for six
  hard-coded cities incl. London/Paris/Berlin (`:79-86,231-250`). Exports
  tested helpers `escapePopupHtml`, `pickWindHourIndex`, `avgDisplay`,
  `hasValidCoords` (VERIFIED `:41-73`).

## 3.8 Additional map hosts not in the named list

- **`pages/Agriculture.tsx`** — two Leaflet maps: field register map
  (VERIFIED `:1177-1199`, OSM `:1178`) and a second overview map
  (VERIFIED `:2262-2269`, OSM `:2263`); polygon click selection, marker
  picking, client-side square-polygon generation
  (`:74-88`), GeoJSON textarea validation (`:878-885`), Nominatim search
  (`:845`), and NDVI preview PNG rendering from the agriculture endpoint
  (`:1808`). `components/agriculture/agri-kit.tsx` `FieldOutline` is a static
  SVG outline, explicitly "No basemap" (VERIFIED
  `components/agriculture/agri-kit.tsx:64`), not a Leaflet map.
- **`pages/MapsWeatherHub.tsx`** — tab host only; no own map instance
  (VERIFIED `:13-20,55-59`).
- **Navigation entry points**: `layouts/nav.ts:89` `/explorer`, `:91`
  `/maps-weather`, `:92` `/atlas`, `:144` `/real-sensor-map`, `:145`
  `/global-sensors-v3` (VERIFIED); Command Palette links `/map`
  (VERIFIED `components/CommandPalette.tsx:29`); Observatory cards deep-link to
  `/atlas`, `/explorer`, `/global-sensors-v3`, `/maps-weather`
  (VERIFIED `pages/Observatory.tsx:113-129,159-180`).

---

# 4. Every layer — registry contract and live catalogue

The catalogue is a **static in-code array**, not a DB table or CMS
(VERIFIED `services/map-layer-registry.js:1-16`). `GET /api/atlas/layers`
returns `{ layers, categories, statusSummary }` and supports
`category/status/available/vizType/q` filters (VERIFIED
`routes/atlas.js:32-37`; filter logic `map-layer-registry.js:18-32`).
LIVE probe (2026-12-31): **14 layers, 11 categories**, status
`{operational:10, not_configured:2, credentials_required:2}`.

| # | id | category | vizType | provider | source (`url` / `endpoint`) | status | default visible | Atlas actually renders? |
|---|---|---|---|---|---|---|---|---|
| 1 | `base-street` | basemap | `xyz` | OpenStreetMap | `https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png` (`registry:2`) | operational | true | Yes — street basemap option (`EA:288,354`) |
| 2 | `base-satellite` | basemap | `xyz` | Esri World Imagery | `…/World_Imagery/MapServer/tile/{z}/{y}/{x}` (`registry:3`) | operational | false | Yes — satellite option (`EA:288`) |
| 3 | `sensors-live` | sensors | `geojson-points` | PERN | `/api/devices/locations/all` (`registry:4`) | operational | true | Yes, special-cased Markers (`EA:293,358-368`) |
| 4 | `water-stations` | water | `geojson-points` | PERN/USGS | `null` (`registry:5`) | not_configured | false | **No renderer** |
| 5 | `air-quality-openaq` | air | `geojson-points` | OpenAQ v3 | `/api/environmental/readings?source=openaq` (`registry:6`) | operational | false | **No generic GeoJSON-point renderer; toggle is a no-op on the map** |
| 6 | `weather-current` | weather | `geojson-points` | Open-Meteo | `/api/v3/wind/forecast` (`registry:7`) | operational | false | **No renderer** (Explorer/GlobalSensorMap call Open-Meteo directly, not via this layer) |
| 7 | `soil-properties` | soil | `wms` | ISRIC SoilGrids | `https://maps.isric.org/mapserv?map=/map/sg20.vrt`, layer `sand_0-5cm_mean` (`registry:8`) | operational | false | Yes — WMS (`EA:292,355-357`) |
| 8 | `land-cover` | land | `wms` | ESA WorldCover | `https://services.terrascope.be/wms/v2`, layer `WORLDCOVER_2021_MAP` (`registry:9`) | operational | false | Yes — WMS (also Explorer `:311`) |
| 9 | `water-quality-index` | water | `geojson-points` | PERN | `null` (`registry:10`) | not_configured | false | **No renderer** |
| 10 | `sentinel2-ndvi` | vegetation | `geotiff` | Copernicus/Sentinel Hub | `/api/agriculture/satellite/sentinelhub/process` (`registry:11`) | credentials_required | false | **No renderer** (process action lives in Agriculture) |
| 11 | `agriculture-fields` | agriculture | `geojson-polygons` | PERN | `/api/atlas/fields` (`registry:12`) | operational | false | Yes — GeoJSON polygons (`EA:369-374`) |
| 12 | `ndvi-raster` | vegetation | `raster-image` | Copernicus/Sentinel Hub | `/api/atlas/raster/{id}/preview` (`registry:13`) | operational | false | Yes, but as **XYZ tiles keyed by selected observation**, not the preview (`EA:375-377`) |
| 13 | `wildfire-firms` | hazards | `geojson-points` | NASA FIRMS | `null`; needs `FIRMS_API_KEY` (`registry:14`) | credentials_required | false | **No renderer** |
| 14 | `evidence-graph` | evidence | `geojson-points` | PERN | `/api/environmental/events` (`registry:15`) | operational | false | **No renderer** (event-timeline API exists but Atlas does not call it) |

Registry metadata carried per layer: `name, category, provider, vizType, url?,
wmsLayers?, endpoint?, status, coverage, resolution, updateFreq, units?,
attribution, defaultVisible?, requiresCredentials?, legend{type,min,max,stops,
label,items}` (VERIFIED `registry:2-15`; TS mirror at
`EnvironmentalAtlas.tsx:30-36`).

**Critical catalogue-vs-render gap (VERIFIED by reading the Atlas render
tree `EnvironmentalAtlas.tsx:354-378`):** of 14 entries, **7 have no map
renderer in EnvironmentalAtlas** — ids 4,5,6,9,10,13,14. Their eye/opacity
controls update React state and the opacity slider is shown for every
non-`xyz` layer (`:420-436`), but no layer is added to the map. Two of those
seven are `not_configured` and two are `credentials_required` (honest
availability), but **`air-quality-openaq`, `weather-current`, and
`evidence-graph` are `operational` yet still produce no map output**. The
page's own disclosure only calls out credential-gated catalogue layers
(VERIFIED `:625-627`), so the operational-but-unrendered three are a genuine
expectation gap. Additionally, the two `xyz` catalogue eye toggles are
disconnected from rendering: the basemap is chosen solely by the separate
`basemap` segmented control and `activeBase` lookup
(VERIFIED `:287-288,354,460-467`); toggling the `base-street`/`base-satellite`
eye icons changes `visible`/`activeCount` but not the map.

---

# 5. Every spatial API

## 5.1 The ten Atlas router endpoints (VERIFIED `routes/atlas.js`)

Mounted at `/api/atlas` (VERIFIED `server.js:665`). All use one shared
`rateLimiter(60000, 120)` instance — **120 requests/minute per IP across all
ten routes including tiles** (VERIFIED `atlas.js:9`; limiter key includes
window+budget `middleware/rate-limiter.js:33`).

| # | Method & path | Line | Upstream / source | Timeout | Purpose & notes |
|---|---|---|---|---|---|
| 1 | GET `/layers` | `32-37` | local registry | — | Catalogue + categories + status summary; filters |
| 2 | GET `/layers/:id` | `39-45` | local registry | — | One descriptor; 404 if unknown |
| 3 | GET `/categories` | `47-50` | local registry | — | Sorted unique categories (11) |
| 4 | GET `/event-timeline` | `59-114` | evidence + analytics + pern-ai obs | 60 s for NDVI fetch (`:85`) | Merges persisted events, anomaly candidates, stored NDVI obs; honest empty/notes; bbox pass-through to `listEvents` (`:64`) |
| 5 | GET `/fields` | `120-123` | pern-ai `/v1/atlas/fields` | 60 s | Field register proxy; 503 + `fields:[]` on failure |
| 6 | GET `/fields/:id/observations` | `125-128` | pern-ai | 60 s | Stored NDVI observations for one field |
| 7 | GET `/raster/:id/metadata` | `130-133` | pern-ai | 60 s | GeoTIFF metadata + stats |
| 8 | GET `/raster/:id/preview` | `135-141` | pern-ai | 120 s | Base64 colorized PNG + stats; `max_size` clamped 64–1024 (`:137`) |
| 9 | GET `/raster/difference` | `143-150` | pern-ai | 180 s | A/B NDVI change; requires `obs_1`,`obs_2` |
| 10 | GET `/raster/:id/tile/:z/:x/:y` | `152-168` | pern-ai tile | 60 s abort (`:155`) | XYZ PNG; upstream **204 → 204** (no broken empty tile, `:161`); non-OK passed through (`:162`); buffers and re-sends (`:163-165`) |

All `:id` raster params pass `rasterIdGuard` (`/^[A-Za-z0-9_-]+$/`,
VERIFIED `:15-20`). `difference` is defined before the tile route but uses a
distinct single-segment path, so there is no route collision.

## 5.2 Environmental spatial read APIs (VERIFIED `routes/environmental.js`)

Mounted `/api/environmental` (VERIFIED `server.js:691`).

- `GET /readings` — query `source,limit,offset,scope,since,until,station,bbox`
  (VERIFIED `environmental.js:42-47`); bbox parsed/validated
  (`environmental-evidence.js:70-80`) and applied as parameterized
  `latitude BETWEEN … AND longitude BETWEEN …`
  (`environmental-evidence.js:163-168`). Backing table is **`external_readings`**,
  not an `environmental_readings` table (§8).
- `GET /events` — `source,from,to,limit,bbox` (VERIFIED
  `environmental.js:55-60`); hard guards `geo_scope='point'`, non-null/ranged
  coords, Null-Island exclusion, `is_simulated=FALSE`
  (VERIFIED `environmental-evidence.js:197-199`), same bbox predicates
  (`:205-210`).
- `GET /latest` (`environmental.js:49-51`), `/sources` (`:38-40`),
  `/source-health` (`:64-68`), plus diagnostics/investigation routes.
- `GET /environmental-analytics/*` reuses the same bbox parser across ~20
  analytics endpoints (W6-DOC `SPATIAL_SERVICES.md:112-117`).

## 5.3 Field / agriculture spatial APIs

- Atlas-facing field reads are the two proxied routes in §5.1 (#5/#6).
- The agriculture router (mounted `/api/agriculture`, VERIFIED
  `server.js:664`) owns the field write path and a large satellite family.
  Spatial/geo-relevant routes (VERIFIED `routes/agriculture.js`):
  - `GET /fields` `:127`, `GET /fields/:id` `:154`, `POST /fields` `:167`,
    `PUT /fields/:id` `:298`, `DELETE /fields/:id` `:316`;
  - field polygon validation (Polygon, ≥4 ring points, numeric range, closed
    ring) `:171-192` and server-side geodesic area `:194-208`;
  - `GET /fields/:id/products` `:832`, `/crop-health` `:856`,
    `/assessment` `:998`, `/indices` `:1234`, `/source-health` `:1284`;
  - satellite `GET /satellite/search` `:435` (STAC `intersects` passthrough
    `:457`), `POST /satellite/process` `:539`,
    `POST /satellite/sentinelhub/process` `:674`,
    `GET /satellite/products/:id` `:721`, `…/png` `:755`, `…/metadata` `:796`,
    `POST /satellite/compare` `:1048`, `POST /satellite/diff` `:1119`,
    `GET/POST /satellite/acquisitions` `:1206-1213`.
- `GET /api/atlas/fields` itself does **no bbox filtering** — the Python
  handler runs `SELECT id,name,boundary_geojson,crop_type,area_hectares,farm_id
  FROM agri_fields` with no WHERE (VERIFIED `pern-ai/app/atlas/api.py:86-98`).

## 5.4 Device location APIs (VERIFIED `routes/devices.js`)

- `GET /api/devices/locations/all` `:115` — joins `device_metadata`
  (`location_lat/lng`) to the latest reading; returns `lat,lng,hasCoordinates,
  latestReading` (`:120-148`); cached 30 s at the server
  (VERIFIED `server.js:612`).
- `GET /api/devices/locations/bounds?minLat&maxLat&minLng&maxLng` `:159` —
  bbox variant over `device_metadata` (`:186-191`); **exists but is unused by
  every map page** (VERIFIED FILTER_AUDIT `:109`; no frontend caller found).
- `PUT /api/devices/:id/location` `:434` — click-to-set coordinate write.

## 5.5 v3 wind / virtual-sensor spatial APIs (VERIFIED `routes/global-v3.js`)

Mounted `/api/v3` (VERIFIED `server.js:688`): `POST /virtual-sensors` `:87`,
`GET /virtual-sensors` `:109`, `POST /virtual-sensors/schedule` `:112`,
`GET /virtual-sensors/coverage` `:140`, `GET /virtual-sensors/:id` `:143`;
`GET /wind/forecast` `:250`, `/wind/trajectory` `:254`, `/wind/upstream`
`:258`, `/wind/downwind` `:262`, `/wind/plume-events` `:266`.

## 5.6 Live contract probe (LIVE, read-only, 2026-12-31)

- `GET /api/atlas/layers` → 200, 14 layers, 11 categories,
  `{operational:10, not_configured:2, credentials_required:2}`.
- `GET /api/atlas/categories` → same 11 categories.
- `GET /api/atlas/event-timeline` → 200
  `summary {total:0, verifiable:0, candidates:0, satellite_observations:0,
  excluded:0}`, 1 explanatory note (matches the documented honest-empty
  state, VERIFIED `docs/phase9/W6_PROGRESS.md:27-32`).
- `GET /api/atlas/fields` → 200, **2 fields** (`field-001`,
  `field-test-002`, both wheat; reported `area_hectares` ≈ 10,727/10,702 —
  data-quality note: these are very large for the ~0.1° Cairo boxes stored;
  W6-DOC reports the polygons are 5-vertex ~0.1° boxes
  `SPATIAL_SERVICES.md:72`; the area figure is computed server-side and is
  flagged here as a data sanity issue, not an Atlas rendering bug).

---

# 6. Raster pipeline & physical storage (full trace)

## 6.1 Write path (how a GeoTIFF arrives)

1. `POST /api/agriculture/satellite/sentinelhub/process` (or the processing
   queue) calls the shared `processFieldNDVI`
   (VERIFIED `services/sentinel2-processing.js:219`).
2. It loads `boundary_geojson` from `agri_fields` (`:223-225`), derives a
   deterministic product id (`:82-89,227`), and writes
   `<storageDir>/<productId>.tif` **atomically** (tmp + rename) after
   validating TIFF magic bytes (`:91-94,228-248`).
3. `storageDir()` = `$AGRI_SATELLITE_STORAGE_DIR` or
   `<repo>/storage/satellite` (VERIFIED `:51-57`). Product paths are
   traversal-safe (`resolveProductPath`, `:65-72`).
4. It computes stats via pern-ai `/v1/agriculture/raster-to-png`
   (`:127-145,262-271`), then upserts
   `agri_field_index_observations` with `metadata.storagePath = filePath`,
   `crs='EPSG:32636'`, provider, bytes, sha256, quality
   (VERIFIED `:275-316`; CRS constant `:25`).

## 6.2 Read path — tile request trace (`raster/:id/tile/:z/:x/:y`)

1. **Browser**: Leaflet requests
   `/api/atlas/raster/<obsId>/tile/{z}/{x}/{y}`
   (VERIFIED `EnvironmentalAtlas.tsx:376`).
2. **Node** `routes/atlas.js:152-168`: id guard → 60 s `AbortController` →
   `fetch(PERN_AI_URL + /v1/atlas/raster/<id>/tile/z/x/y)` → upstream 204 is
   re-emitted as 204 (`:161`); image bytes buffered and sent with the upstream
   content type (`:163-165`); any error ends the response with **503 and no
   body** (`:166`). Node sets **no cache headers itself**, but the global
   security-header middleware applies
   `Cache-Control: no-store, no-cache, must-revalidate, proxy-revalidate` to
   every `/api` response (VERIFIED
   `middleware/security-headers.js:45-46`; locked by
   `__tests__/security-middleware.test.js:38-41`). LIVE tile response headers
   confirmed `Cache-Control: no-store, …` and an Express `ETag`.
3. **Python** `app/atlas/api.py:70-84`: loads the observation, resolves the
   file, validates `z` 0–18 and tile x/y ranges (`:78`), calls
   `render_tile`, returns `204` when it yields `None` (`:81-82`), otherwise
   decodes the base64 PNG and returns `image/png` (`:83-84`).
4. **Tile math/render** `app/atlas/tiles.py`: Web-Mercator tile bounds
   (`:16-23`), transform tile WGS84 bounds into the raster CRS (`:58`),
   intersect with raster bounds (`:64-70`), place a partial intersection at
   the correct sub-rectangle (fixes the up-to-one-tile misplacement,
   `:71-82`), windowed read with bilinear resampling (`:83-86`), colorize
   (`:26-45,91`), PNG encode (`:92-94`).
5. **Cache**: `render_tile` is decorated
   `@lru_cache(maxsize=512)` keyed by `(storage_path,z,x,y,size)`
   (VERIFIED `tiles.py:48-51`). This is **process-local Python memory only**;
   Node re-fetches every tile, browsers are told not to store them, and a
   pern-ai restart empties the cache.

## 6.3 File resolution and the cross-workspace path drift

- `fetch_observation` opens a **new psycopg connection per call**
  (`psycopg.connect(database_url(), connect_timeout=5)`, VERIFIED
  `raster.py:283-287`), reads `metadata` (`:288-291`), and resolves
  `metadata.storagePath` through `resolve_storage_path` (`:301`).
- Allowed roots: canonical `<repo>/storage/satellite` (or
  `AGRI_SATELLITE_STORAGE_DIR`) plus the legacy
  `<repo>/pern-backend/storage/satellite` (VERIFIED `raster.py:28-44`).
  Resolution tries the recorded path if contained, then
  `<root>/<basename>` remap, with containment checks that block traversal
  (`:51-79`).
- **LIVE evidence of drift + successful remap**: the first observation for
  `field-001` returns
  `storage_path = D:\YASEZ_HOME\projects\workspace-019f7d50-…\pern-backend\storage\satellite\s2-field-001-….tif`
  — an absolute path inside the **read-only original workspace** — yet
  metadata/preview/tile all return 200 because the basename exists in the
  canonical `PERN-Clean\storage\satellite` tree and the remap finds it. The
  legacy `PERN-Clean\pern-backend\storage\satellite` directory exists but is
  **empty** (LIVE listing).

## 6.4 Physical storage (LIVE directory enumeration, 2026-12-31)

`D:\YASEZ_HOME\projects\PERN-Clean\storage\satellite`:

- **31 entries = 29 `.tif` + `MANIFEST.sha256` + `.gitkeep`**, total
  **98,774,494 bytes ≈ 94.2 MiB**; each TIFF ≈ 2.35–3.63 MiB.
- Names: 13 `s2-field-001-S2{A,B,C}_MSIL2A_…T36{RTU,RUU}….tif`, 14
  `s2-field-test-002-…`, and 2 `sh-field-test-002-2024-11/12-….tif` monthly
  composites. No `.ovr`/`.jp2`/`.png` sidecars — **no overviews, no COG
  layout** (plain GeoTIFFs; PROPOSED COG/overview optimization).
- Read-only rasterio header probe during the W1 evidence sweep (2026-12-31,
  no files changed): **all 29 rasters are 984×1125, 1 band, float32,
  EPSG:32636, internally tiled 256×256 with DEFLATE compression and
  `overviews(1) == []` (zero pyramids)**. This explains why every zoom level
  is rendered from full-resolution data.
- `MANIFEST.sha256` has only 13 lines for 29 files and repeats hashes across
  tiles/fields (LIVE; W6-DOC `SPATIAL_SERVICES.md` §6 storage note) — treat it
  as partial/stale, not a 1:1 inventory.
- The DB stores no raster BLOB; only `metadata` JSON + stats columns
  (VERIFIED `0001:159-177`; writer `sentinel2-processing.js:298-316`).
  Documented row counts: **23 NDVI field observations** and **102 satellite
  acquisitions** across the 2 fields (VERIFIED
  `docs/phase11/VIRTUAL_SENSOR_INVENTORY.md:72-74`;
  `docs/phase11/stage4/experiments/soil/soil-moisture.md:63-68`); the Atlas
  observations endpoint returns the same rows the timeline/scrubber consumes.

## 6.5 Preview, metadata, difference

- **Preview** `raster.py:266-280` opens the dataset and reads band 1,
  downsamples by stride, colorizes and base64-encodes; the route then calls
  `read_metadata` which **opens the same file and reads band 1 again** to
  compute full stats/histogram (VERIFIED `api.py:46-47` +
  `raster.py:212-235`). So each preview request decodes the raster twice.
- **Metadata** returns CRS, dimensions, transform, native + WGS84 bounds,
  nodata, dtype, band count and a 16-bin histogram
  (VERIFIED `raster.py:212-235,181-209`).
- **Difference** loads **both complete rasters into float64 arrays**
  (VERIFIED `difference.py:37-44,56-57`), requires exact grid compatibility
  (same CRS/shape/transform/resolution/origin/bounds, `:60-78`), computes the
  common-valid mask and change stats (`:80-102`), and returns a downsampled
  colorized PNG (`:106-126`). This explains the 180 s Node timeout
  (`atlas.js:148`).

## 6.6 Live warm timings through the full Node→Python chain (LIVE)

Observation `s2-field-001-S2C_…_20261213…` (file in canonical storage via
remap), 2026-12-31, services already warm:

| Call | Result |
|---|---|
| metadata | 200, 1,213 B, **464 ms** |
| preview `max_size=256` #1 | 200, 126,950 B JSON, **748 ms** |
| preview #2 | **718 ms** |
| tile z14/9605/6757 #1 | 200 `image/png` 92,054 B, **505 ms** |
| same tile #2 (Python LRU) | **392 ms** |
| adjacent tile | 200, 83,235 B, **449 ms** |
| z10 tile over the field | 200, 12,777 B (sparse partial), **301 ms** |

These are warm, single-user numbers. Cold-start evidence is in §11; W4's
formal method, concurrent-burst and fresh-process measurements are in
[`benchmarks/RASTER_COLD_WARM.md`](./benchmarks/RASTER_COLD_WARM.md) and its
pipeline analysis in [`RASTER_PIPELINE.md`](./RASTER_PIPELINE.md). W4 also
found the 29 files contain only **8 distinct SHA-256 contents** (the same
clipped product stored under multiple observation ids) and a deployment gap:
the k8s AI deployment mounts **no raster PVC** and its image `CMD` binds
**8000** while Service/probes target **8013**
(VERIFIED `RASTER_PIPELINE.md:41-59`) — the raster path is currently verified
for the local Windows deployment only.

---

# 7. Vector pipeline

- **Field boundaries** are authored as GeoJSON Polygons (`[lng,lat]`, WGS84)
  and stored in `agri_fields.boundary_geojson jsonb NOT NULL`
  (VERIFIED `0001:228`; write validation `agriculture.js:171-192`). The
  Python fields endpoint returns the JSONB verbatim as `geometry`
  (VERIFIED `api.py:92-95`); the Atlas page hands it to react-leaflet
  `<GeoJSON data={f.geometry}>` (`EnvironmentalAtlas.tsx:369-374`).
- **Field creation without a drawn boundary** generates an approximate square
  polygon from lat/lng/area in the browser
  (VERIFIED `Agriculture.tsx:74-88,887`) and tags
  `approximate_boundary: true` (`:899`). There is no interactive vertex
  editor — advanced users paste GeoJSON text (`:1288-1292`).
- **Point vectors** (devices, OpenAQ, community, virtual sensors, events) are
  fetched as JSON and rendered as Leaflet `Marker`/`circleMarker`/`Circle`
  with HTML `divIcon`s; clustering exists only in `GlobalSensorMap`
  (`GlobalSensorMap.tsx:113-150`). There are **no vector tiles (MVT)**, no
  PMTiles, no WebGL vector rendering, and no server-side geometry
  simplification.
- **Trajectories/plumes** are JSON coordinate arrays rendered as Leaflet
  polylines/layer groups (`PlumeMap.tsx:51-96`).
- **Client-side geometry ops**: Explorer computes each field's bbox by
  recursively walking coordinates and does rectangle overlap
  (`Explorer.tsx:133-145,269-278`); Agriculture converts GeoJSON rings to
  Leaflet lat/lngs (`Agriculture.tsx:104`).
- **Outbound vector use**: field polygons are forwarded as STAC `intersects`
  geometry to Copernicus (VERIFIED `agriculture.js:457`;
  `agri-scheduler.js:85`), transformed to UTM 36N for Sentinel Hub
  (`sentinelhub-client.js:179-214`), and sent to Python zonal-stats for
  WaPOR/Soil (`wapor.js:155`; W6-DOC `SPATIAL_SERVICES.md:196-202`).

---

# 8. Database spatial capabilities (PostGIS absent)

**8.1 No spatial extension or type.** A grep of `database/` for
`postgis|CREATE EXTENSION|USING gist|geometry(|geography(|raster` returned
**no extension/type/index matches** (VERIFIED). W6's live read-only probe
found PostgreSQL 16.9 with only `plpgsql` in `pg_extension`, **PostGIS
binaries/control files absent from the Windows install**, zero `ST_`
functions, and the k8s image is plain `postgres:15-alpine`
(W6-DOC `SPATIAL_SERVICES.md:217-236,272-284`). The execution ledger's
baseline matches (VERIFIED `ATLAS_2_EXECUTION.md:23-26`).

**8.2 What does exist — plain columns + JSONB** (VERIFIED migration lines;
live row counts in W6-DOC `:69-84`):

| Table | Geo content | DDL line |
|---|---|---|
| `agri_fields` | `boundary_geojson jsonb NOT NULL` (the only geometry column) | `0001:228` |
| `agri_field_index_observations` | `spatial_resolution_m`; located via `field_id`; `metadata` jsonb holds `storagePath/crs/bounds` | `0001:159-177` |
| `agri_satellite_acquisitions` | `crs varchar(20)`, resolution; STAC bbox in `metadata` | `0001:318-340` |
| `agri_field_sensor_assignments` | `latitude/longitude numeric` (unconstrained) | `0001:193-194` |
| `device_metadata` | `location_lat/location_lng numeric` | `0001:848-849` |
| `device_readings` / `sensor_readings` | `latitude/longitude double precision` | `0001:872-873`, `1618-1619` |
| `external_readings` (the readings+events store) | `latitude/longitude double precision`, `geo_scope`, station ids | `0001:994-998` |
| `feature_vectors` | `latitude/longitude numeric(10,6) NOT NULL` + btree `(lat,lng)` index | `0001:1033-1034,3068` |
| `plume_events` | `source_lat/source_lon numeric(10,6)`, trajectory/regions jsonb | `0001:1295-1300` |
| `profile_locations` | lat/lng `numeric(10,6)` + radius + DB range CHECKs (the only DB-level geo validation) | `0001:1415-1425` |
| `virtual_sensors` / `wind_trajectories` | lat/lng `numeric(10,6)` | `0001:1836-1837`, `1873-1874` |
| `environmental_stations` (migration 0004) | lat/lng `double precision` + pair/range CHECKs + partial btree index | `0004:19-41` |
| `saved_investigations` / `watchlist_items` (0003) | no typed geo; AOI can live in `parameters`/`metadata` jsonb | `0003:18,44` |

`devices` itself has **no coordinate columns** (VERIFIED `0001:908-924`);
position is in `device_metadata` + reading tables. Migrations 0002 and 0005
add no geo columns (VERIFIED grep). The backend also keeps a large inline
idempotent schema in `models/connection.js` that re-adds some columns
(W6-DOC `SPATIAL_SERVICES.md` §1 intro; e.g. `connection.js:993-995`).

**8.3 Spatial query reality.** All "spatial" SQL is btree range comparison
(`lat BETWEEN … AND lng BETWEEN …`); `external_readings` has **no coordinate
index** and bbox queries plan as sequential scans at 1,933 rows (W6-DOC
`:71,229`). Field containment loads every field and ray-casts in Node
(`environmental-investigation.js:145-153`). The DB is ~18 MB, so current
latency is small, but the pattern does not scale (W6-DOC `:28-56`).

**8.4 DB isolation guard (relevant to any migration).** The backend refuses
the historical `pern_db` name and a SHA-256 fingerprint of the original DB,
defaulting to `pern_clean_dev`, with `PERN_ALLOW_FOREIGN_DB=1` as the explicit
override (VERIFIED `models/connection.js:17-40`; mirrored in
`scripts/migrate.js:72-76`; Python mirrors it in
`pern-ai/app/atlas/raster.py:82-132`). W1 made no DB changes.

---

# 9. Basemap & external tile/provider inventory

**9.1 Tile templates (every URL verified in source):**

| Provider / style | URL template | Used in |
|---|---|---|
| OpenStreetMap standard | `https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png` | `Map.tsx:154`; `RealSensorMap.tsx:170`; `GlobalSensorMap.tsx:394`; `GlobalSensorsV3.tsx:186`; `PlumeMap.tsx:195`; `Agriculture.tsx:1178,2263` (7 hard-coded uses) |
| OSM via registry | same template, id `base-street` | `map-layer-registry.js:2` → `EnvironmentalAtlas.tsx:354` |
| Esri World Imagery | `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}` | registry `:3` → Atlas satellite |
| Esri Dark Gray Base | `…/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}` | `Explorer.tsx:309` |
| Esri Dark Gray Reference (labels) | `…/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}` | `Explorer.tsx:310` |
| ISRIC SoilGrids WMS | `https://maps.isric.org/mapserv?map=/map/sg20.vrt` (layer `sand_0-5cm_mean`, WMS 1.1.1) | registry `:8`; `EnvironmentalAtlas.tsx:85`; `Explorer.tsx:126` |
| ESA WorldCover WMS | `https://services.terrascope.be/wms/v2` (layer `WORLDCOVER_2021_MAP`) | registry `:9`; same WMS component |

WMS is rendered with `L.tileLayer.wms(..., {format:'image/png', transparent:true,
version:'1.1.1'})` (VERIFIED `EnvironmentalAtlas.tsx:85`,
`Explorer.tsx:126`). There is **no MapLibre style, no vector basemap, no
self-hosted tiles, no API-key-gated commercial basemap** in use.

**9.2 Other external map-adjacent endpoints called directly from the browser:**

- Nominatim geocoding: `https://nominatim.openstreetmap.org/search?format=json&…`
  (VERIFIED `Explorer.tsx:233`; `Agriculture.tsx:845`).
- Open-Meteo forecast `https://api.open-meteo.com/v1/forecast`
  (`Explorer.tsx:258`; `GlobalSensorMap.tsx:262`) and air-quality
  `https://air-quality-api.open-meteo.com/v1/air-quality`
  (`Explorer.tsx:262`); the backend satellite engine also calls the
  air-quality API server-side (VERIFIED `services/satellite-engine.js:9,51-63`).
- Leaflet marker images from cdnjs `leaflet/1.7.1/images/…`
  (VERIFIED `EnvironmentalAtlas.tsx:46`; mergeOptions in
  `GlobalSensorMap.tsx:20-23`, `GlobalSensorsV3.tsx:14-18`, `Map.tsx:13-17`,
  `RealSensorMap.tsx:13-17`). This is a **version skew** (package 1.9.4 vs
  icon assets 1.7.1) and an external CDN dependency for marker rendering;
  Atlas's custom `markerIcon` (`:46`) is the only icon it uses.

**9.3 Attribution.** OSM/Esri attribution strings exist in the registry and
hard-coded `attribution` props (e.g. `registry:2-3`, `Explorer.tsx:309-310`);
the Atlas map keeps `attributionControl` enabled
(`EnvironmentalAtlas.tsx:352`).

---

# 10. Existing GIS operations (what can be reused)

- **Bbox parse/validate** — one canonical comma-string parser
  `parseBbox` (VERIFIED `environmental-evidence.js:70-80`); frontend twin
  `bboxForAoi`/`parseAoiParams` (`Explorer.tsx:48-73`). A second, lat-first
  param convention exists only for `/devices/locations/bounds`
  (`devices.js:159-191`); W6 correctly says "do not add a third convention"
  (W6-DOC `SPATIAL_SERVICES.md:92-141`).
- **Haversine distance** exists in at least four independent copies:
  `environmental-investigation.js:68-75`, `station-alignment.js:202-211`,
  `trust-engine.js:203-210`, `environmental-interpretation.js:315-323`
  (W6-DOC `:163-172`).
- **Point-in-polygon / geometry containment** — ray casting with holes in
  `environmental-investigation.js:120-143`, used by `fieldsAtPoint` which
  scans all fields (`:145-153`).
- **Geodesic polygon area** (spherical excess) in the field-create route
  (`agriculture.js:194-208`).
- **Coordinate validation / Null-Island guard** shared via
  `data-normalizer.js:83-91`; registry has its own copy
  (`map-layer-registry.js:57-70`); frontend repeats range checks in
  Explorer/Plume/GlobalSensorMap.
- **Projection** — WGS84→UTM 36N in `sentinelhub-client.js:179-214`; raster
  CRS transforms in Python `raster.py:216` and `tiles.py:58`.
- **Raster tile math** — Web Mercator bounds + windowed reprojection
  (`tiles.py:16-94`); whole-raster stats/histogram (`raster.py:181-235`);
  exact-grid raster differencing (`difference.py`).
- **W6 `geo-math.js` (Atlas 2.0, in flight)** — dependency-free module
  (745–809 lines while W1 watched it grow) exposing
  `haversineDistanceKm`, `geodesicAreaKm2`, `destinationPoint`, `bufferBBox`,
  `pointInPolygon`, `normalizeBBox`, `bboxIntersects`, `bboxContains`,
  `simplifyDouglasPeucker`, `clusterGrid`, `formatCoordinate`
  (VERIFIED function list `services/geo-math.js:152-754`; header states it is
  **not** a Turf/PostGIS replacement and lacks overlay/projection/MVT,
  `:6-13`). Its test `__tests__/atlas2-geo-math.test.js` exists (17 KB;
  VERIFIED file listing) but the module was **not yet required by any route**
  at audit time (W6-DOC `:40-43`; W1 grep found no consumer). W1 architecture
  should treat it as the intended pure-math foundation, not a wired service.

---

# 11. Performance bottlenecks (with evidence)

**11.1 Cold raster / pern-ai start — the documented >30 s issue.**

- "cold pern-ai raster processing makes `/api/atlas/fields` and agriculture
  source-health exceed the 30s test timeout on first hit after restart
  (503/timeouts when cold; **0.4–1.5 s warm**, verified live)"
  (VERIFIED `docs/phase10/W2_PROGRESS.md:39`; repeated
  `docs/phase10/FINAL_REPORT.md:53-58`).
- Stage 2 measured "**44 s first call; 0.4–2 s warm**" for the cold raster
  path (VERIFIED `docs/phase11/PHASE_11_STAGE_2_REPORT.md:167-168`).
- Agriculture source-health cold ~35–44 s is attributed to a fan-out that can
  include weather, soil, WaPOR and pern-ai raster calls
  (VERIFIED `routes/agriculture.js:1298-1379`; cache + in-flight de-dupe
  `:1287-1296`; ledger summary `ATLAS_2_EXECUTION.md:27-28`).
- Phase 10 documented two backend cold-start test timeouts in a full run and
  Phase 11 Stage 4 documented 17 `ECONNREFUSED` live-suite failures while the
  restarted server was down, all passing after warm-up
  (VERIFIED `docs/phase10/FINAL_REPORT.md:75-78`;
  `docs/phase11/stage4/verification/FINAL_REPORT.md:96-101`). A separate
  security-QA run recorded 17 live-suite failures hard-coded to port **3100**
  (`agri-atlas` 6, `agri-orchestration` 8, `environmental-observatory` 3),
  i.e. environment/port-blocked rather than product regressions
  (VERIFIED `docs/security/SECURITY_QA_REPORT.md:263-271`).

**Provenance precision (W1 evidence sweep, 2026-12-31):**

- The documented **>30 s** measurement is specifically for
  **`/api/atlas/fields` and agriculture source-health** on first hit after a
  pern-ai restart (`docs/phase10/W2_PROGRESS.md:39`). Tile/preview timings are
  now recorded by W4's 2026-12-31 probe in
  [`benchmarks/RASTER_COLD_WARM.md`](./benchmarks/RASTER_COLD_WARM.md):
  warm sequential direct-AI metadata 0.289 s, preview 0.65–0.76 s, tile
  0.106–0.339 s (Node proxy tile 0.12–0.13 s); a **16-tile concurrent burst
  took 3.49 s wall / p50 3.24 s / max 3.46 s through Node** (16×200) because
  every tile opens a new psycopg connection + raster dataset; a fresh Python
  process paid ~1.7 s `import rasterio` and **~9–28 s full `app.main` import
  under host contention** before serving. A true restart-cold (Method D)
  number remains BLOCKED on an orchestrator restart window. W1's independent
  warm probes are in §6.6 and agree in order of magnitude.
- The **"~35 s" lower bound has no primary measurement** in `docs/`; the only
  underlying timed observation is the **44 s first call** in
  `PHASE_11_STAGE_2_REPORT.md:168`. The 35–44 range in the execution ledger
  (`ATLAS_2_EXECUTION.md:28`) is an orchestrator summary.
- Warm upper bounds disagree across docs: **0.4–1.5 s**
  (`W2_PROGRESS.md:39`, `FINAL_REPORT.md:55`) vs **0.4–2 s**
  (`PHASE_11_STAGE_2_REPORT.md:168`); one concrete fields probe is **0.4 s**
  (`docs/phase10/W7_PROGRESS.md:52`).
- Existing mitigations: source-health response cache **TTL 60 s +
  single-flight** (VERIFIED
  `services/source-health-cache.js:4,9`), soil-texture cache 5 min
  (`routes/soil.js:21`), 512-entry Python tile LRU (`tiles.py:50`), and a
  30-minute source-health background refresh
  (`services/agri-scheduler.js:213`). The recommended keep-warm/warm-up work
  was still listed incomplete at Phase 10 close
  (`FINAL_REPORT.md:93`).
- The backend's own timeout comment attributes survey-query slowness to
  "cold connection + threadpool queueing"
  (VERIFIED `routes/atlas.js:117-119`); the backend vitest config notes some
  route modules take ~12.6 s to import when services are absent
  (`pern-backend/vitest.config.cjs:9-12`).

**11.2 Root causes visible in code (VERIFIED; causal labels PROPOSED where not
benchmarked by W1):**

1. **Heavy Python process cold start**: `app/atlas/raster.py` imports
   `rasterio`, `numpy`, `PIL`, `pyproj` at module load (`raster.py:13-16`;
   `tiles.py:9-13`), and the FastAPI app imports the full ML/analytics
   surface (`main.py:23,41`). First request after restart pays import + DB
   connect + OS file-cache cost (PROPOSED decomposition consistent with the
   44 s observation).
2. **A new PostgreSQL connection per raster call**: `fetch_observation`
   calls `psycopg.connect(...)` on every metadata/preview/tile/difference
   request (`raster.py:283-287`); there is no Python connection pool.
3. **A rasterio open + windowed read per tile**, with the dataset reopened
   for every tile (`tiles.py:51-52`); the only reuse is the 512-entry
   in-process `lru_cache` of rendered PNG bytes (`tiles.py:50`).
4. **No COG / no overviews / no pre-tiling**: products are ~3.6 MB plain
   GeoTIFFs with no `.ovr` sidecars (LIVE storage listing); every zoom level
   is rendered on demand from full-resolution data.
5. **Double full-band decode on preview** (`api.py:46-47` →
   `render_png` + `read_metadata` each read band 1).
6. **Difference loads two full rasters as float64** (`difference.py:37-44`)
   and is allowed 180 s at the Node edge (`atlas.js:148`).
7. **No HTTP caching of tiles**: global `no-store`
   (`security-headers.js:45`) means browsers/CDNs never cache; Node has no
   tile cache; the Python LRU is per-process and restart-volatile.
8. **Shared rate budget**: all Atlas routes (tiles included) share
   120 req/min/IP (`atlas.js:9`); panning a field at z14 can issue dozens of
   tiles quickly (LIVE: one field centred tile z14; a ~0.1° field spans
   multiple tiles), so aggressive panning/zooming can hit 429, and a 429 tile
   currently ends as a blank/503 tile (`atlas.js:166`).
9. **No spatial DB index** on `external_readings` (sequential scan) and
   full-table field scans (W6-DOC `SPATIAL_SERVICES.md:29-36,229-231`).
10. **Client-side external fan-out**: `GlobalSensorMap` fires one
    Sensor.Community country query + six OpenAQ city queries + Open-Meteo on
    load (`GlobalSensorMap.tsx:208-278`); in the audit environment these
    returned 0 sensors (VERIFIED `FILTER_AUDIT.md:140-141`), adding latency
    without data.
11. **DOM-marker scaling**: non-clustered pages render one Leaflet DOM
    marker + circle per point (e.g. `RealSensorMap.tsx:171-208`); Leaflet
    DOM/SVG markers degrade at high counts (prior engine evaluation
    `MAP_ENGINE_EVALUATION.md:31,40`).

**11.3 Current warm baseline (W1 LIVE, single user):** metadata ~0.46 s,
preview ~0.72–0.75 s, individual tiles ~0.39–0.51 s through Node→Python
(§6.6). These are consistent with the documented 0.4–1.5 s warm band. W1 did
not benchmark concurrent tile loads or cold restart (forbidden to restart
services); W8 owns repeatable benchmarks.

---

# 12. Missing capabilities (gap list for Atlas 2.0)

Each gap is either VERIFIED absent in code or PROPOSED from the product brief.

1. **Generic data-layer rendering.** The registry's `geojson-points`
   contract is only honoured for `sensors-live`; `air-quality-openaq`,
   `weather-current`, `evidence-graph`, `wildfire-firms`, `water-*` have no
   renderer (VERIFIED §4). No generic endpoint-driven GeoJSON source loader.
2. **Event timeline not surfaced.** The constrained `/atlas/event-timeline`
   API (with verifiable/candidate/satellite classification) has no frontend
   consumer (VERIFIED grep; backend `atlas.js:59-114`).
3. **No vector tiles / WebGL / large-point strategy** beyond one
   markercluster instance; no deck.gl, no heatmap canvas layer (heat is
   Leaflet `Circle` SVG) (VERIFIED deps + `GlobalSensorMap.tsx:152-166`).
4. **No drawing/measurement/AOI authoring in Atlas.** Agriculture has
   paste-GeoJSON + square generation only; Atlas has click-to-inspect but no
   draw tools (VERIFIED `EnvironmentalAtlas.tsx:75-78`). W7 has since built
   `AoiTools.tsx` presentational components (in flight).
5. **No geocoder in Atlas** (Nominatim is only in Explorer/Agriculture).
6. **No viewport/bbox-driven loading**; `/devices/locations/bounds` exists
   but unused; Atlas loads all sensors and all fields up front
   (`EnvironmentalAtlas.tsx:223-242`).
7. **No numeric raster sample/zonal API for Atlas observations** — only
   colorized PNG + whole-raster stats; zonal stats exist only for WaPOR/Soil
   (W6-DOC `SPATIAL_SERVICES.md:203-205,766-798`).
8. **No COG/pre-tile/overview pipeline and no tile cache** (§6, §11).
9. **No spatial query service** (intersect/buffer/PIP/zonal) mounted; W6
   design + pure math exist but are unwired (W6-DOC §3).
10. **No map state in the URL beyond `?field=`** — no shareable
    center/zoom/layers/basemap/AOI for Atlas (Explorer has lat/lng/r only).
11. **No layer ordering/reorder UI, no layer search in Atlas catalogue**
    (registry supports `q` but the page only wires category chips; compare
    `atlas.js:34` vs `EnvironmentalAtlas.tsx:286`).
12. **No map export/print/screenshot**, no fullscreen, no split/swipe
    compare (comparison is A/B stats + difference image only).
13. **No offline/air-gap basemap or self-hosted marker assets**; runtime
    depends on OSM/Esri/cdnjs/Nominatim/Open-Meteo reachability.
14. **No RTL/Arabic map-label handling** (MapLibre RTL text plugin absent;
    Leaflet basemaps render provider labels as-is) — PROPOSED consideration
    given the app's i18n/`dir` support.
15. **Accessibility of canvas/DOM maps** is limited (keyboard map
    navigation, screen-reader markers, focus order) — PROPOSED audit against
    WCAG 2.2; existing tests mock the map entirely (§13).
16. **Preview payload waste**: Atlas fetches `png_base64` it never displays
    (VERIFIED §3.1).
17. **Basemap eye toggles disconnected** from the actual basemap state
    (VERIFIED §4).
18. **Orphan `pages/Map.tsx`** creates navigation/maintenance confusion
    (VERIFIED §3.6).
19. **No unified layer/feature/inspector contract** across pages — each page
    re-declares its own interfaces (e.g. `EnvironmentalAtlas.tsx:30-44`,
    `Explorer.tsx:28-41`); W7 descriptors are the first shared attempt
    (`atlas2/workspace/types.ts`).
20. **No automated visual/parity regression** for maps; prior Playwright
    map verification was unstable/manual (VERIFIED
    `FILTER_AUDIT.md:13,134,140-141`).

---

# 13. Tests & known regressions

**13.1 Frontend map tests (VERIFIED files; W1 re-ran the three core files
LIVE: 20/20 passed, vitest 2.1.9, 2026-12-31).**

| Test file | Cases | What it locks |
|---|---:|---|
| `__tests__/atlas-deep-link.test.tsx` | 3 | `#/atlas?field=` selects the correct non-first field and loads its observations; no auto-fetch without a link (`:66-90`) |
| `__tests__/w5-map-filters.test.tsx` | 13 | Explorer bbox/URL/query builders; GlobalSensorMap `avgDisplay`/`pickWindHourIndex`/`escapePopupHtml`; RealSensorMap filter combination (`:40-129`) |
| `__tests__/global-sensor-map.test.tsx` | 4 | Provenance badges (Measured vs External) and empty state (`:54-88`) |
| `__tests__/pages.test.tsx` | 2 map smoke cases | RealSensorMap renders (`:305,498-503`); react-leaflet is mocked (`:248-263`) |
| `__tests__/atlas2-workspace.test.tsx` | W7 in flight | New workspace components (appeared during audit; not executed by W1) |

All map tests **mock `react-leaflet` and `leaflet`** (e.g.
`atlas-deep-link.test.tsx:11-28`), so they verify React state/contracts, not
actual map rendering, tile loading, markers, or gestures. There are no
component tests for `EnvironmentalAtlas` rendering beyond the deep link, and
none for Explorer map rendering, PlumeMap, GlobalSensorsV3, `Map.tsx`, or
Agriculture's maps.

**13.2 Backend Atlas/geo tests (VERIFIED file list in
`pern-backend/__tests__/`):** `w5-atlas-layers.test.js` (registry
filter/category contract, `:9-40`), `agri-atlas.test.js` (**live**
layers/fields/observations/metadata/traversal/404, `:5-48`),
`atlas-completion.test.js` (unique ids, real endpoint families, WMS/XYZ
completeness, proxy 204/PNG/preview/400/503 contract, `:65-145`),
`clean-c-geospatial.test.js` (clean-env catalogue + full proxy contract,
`:76-208`), `environmental-geography.test.js` (coordinate validation, scope
classification, temporal truth, FIRMS time reconstruction, `:10-110`), and
the new W6 `atlas2-geo-math.test.js`.

**13.3 Python raster tests (VERIFIED):** `tests/test_atlas_tiles.py`
(partial-tile georeferencing/anchor/outside-extent, `:34-66`),
`tests/test_atlas_raster.py` (colorize parity, stats/histogram, `:84-140`),
`tests/test_atlas_security.py` (storage containment, traversal, legacy remap,
DB URL fail-closed, `:14-113`), and route-surface assertions in
`test_clean_h_qa.py:54-59`.

**13.4 Documented regressions / incidents to preserve knowledge of:**

- The 2026-12-24 filter audit found and fixed two real defects: Atlas
  category chips **hid active WMS layers** because WMS derivation used the
  filtered catalogue (fixed by deriving from all `layers`), and
  GlobalSensorMap stats/charts/heat ignored the source filter (fixed by
  deriving from `filtered`) (VERIFIED
  `docs/maps/FILTER_AUDIT.md:33-39,68-70,123-124`). Any Atlas 2.0 state
  redesign must preserve the rule "category narrows the catalogue list only;
  visibility state drives the map."
- A wrong-workspace incident landed map edits in the read-only original tree;
  they were ported and the original restored (VERIFIED
  `FILTER_AUDIT.md:136-141`). Parallel W2–W8 workers make prefix discipline
  and orchestrator integration essential.
- Cold-start caused live-suite failures/timeouts that passed warm
  (§11.1) — these are environmental latency regressions, not logic
  regressions; Atlas 2.0 CI must warm or mock raster endpoints.
- Documented suite baselines: FE **300/300 + tsc 0 + build 0** at Stage 3/4
  (VERIFIED `docs/phase11/stage4/verification/FINAL_REPORT.md:102-103`);
  earlier Phase 10 FE 287/287 (VERIFIED
  `docs/phase10/FINAL_REPORT.md:62`); BE 1612/1612 and pern-ai 345 passed
  warm (VERIFIED stage4 report `:95-101`). W1 did not re-run full suites.

---

# 14. Recommended target architecture (summary; full design in `ARCHITECTURE.md`)

**PROPOSED:** Adopt a **MapLibre-primary, strangler-fig migration** for a new
`/atlas2` workspace while **keeping Leaflet as the engine for all existing
embedded maps** (Agriculture, MapsWeatherHub tabs, `/map`, device/sensor
pages) until each is separately chartered. Build one engine-agnostic layer
descriptor + one `MapEngine` adapter so the same catalogue/feature contracts
drive MapLibre now and could drive Leaflet later. Reuse the existing
`/api/atlas/layers` contract as the catalogue source (extend it additively),
reuse the ten Atlas routes unchanged for parity, and layer on: (a) a client
normalizer that turns registry descriptors into render descriptors; (b) a
single Atlas2 state store with URL sync; (c) the W7 workspace components;
(d) W6 `geo-math` + proposed `/api/atlas/spatial/*`; (e) W4 raster
COG/pre-tile/cache work; (f) W5 deck.gl/visualization only where scale
justifies it. Preserve every existing deep link and honest-empty/provenance
behaviour. Detailed components, contracts, route mount and parity checklist
are in `docs/atlas2/ARCHITECTURE.md`; the step-by-step engine migration,
adapter mapping and rollback are in
`docs/atlas2/MAP_ENGINE_MIGRATION.md`.

This reverses the 2026-12-24 recommendation to keep Leaflet as primary
(VERIFIED `docs/maps/MAP_ENGINE_EVALUATION.md:9-11,46-57`) — the change is
justified by the Atlas 2.0 professional-geospatial charter, the already-staged
maplibre dependency, and the need for WebGL-scale visualization, but the
earlier doc's adapter/feature-flag/one-surface-at-a-time rollback advice
(VERIFIED `MAP_ENGINE_EVALUATION.md:73-79`) is adopted wholesale.

---

# 15. Migration risks (register; top 5 called out for the orchestrator)

Full risk treatment and mitigations live in
`MAP_ENGINE_MIGRATION.md` §Risk register. The audit-level register:

| # | Risk | Severity | Key evidence |
|---|---|---|---|
| R1 | **Raster cold-start + per-tile chain + `no-store` + shared 120/min limiter** causes slow/blank MapLibre first paint and tile 429s under pan/zoom | **Critical** | §6, §11; `atlas.js:9,152-168`; `security-headers.js:45` |
| R2 | **WMS has no first-class MapLibre source**; SoilGrids + WorldCover are working Atlas features today and need a custom protocol/proxy or retained Leaflet overlay | **High** | `EnvironmentalAtlas.tsx:82-90`; registry `:8-9` |
| R3 | **Parallel-worker/integration drift**: maplibre added uncommitted, W6/W7 files and docs landing concurrently, 235 git entries at audit end, App.tsx/package.json/server.js are orchestrator-only | **High** | LIVE git status; `ATLAS_2_EXECUTION.md:33-35` |
| R4 | **Deep-link + honest-data/empty-state regressions**; existing tests mock Leaflet and cannot validate a new engine; `#/atlas?field=` contract must survive | **High** | `atlas-deep-link.test.tsx`; `ATLAS_2_EXECUTION.md:14-19` |
| R5 | **Two engines in one bundle / React 19 wrapper risk**; `react-map-gl` absent; maplibre + leaflet + markercluster + deck could bloat the `maps` chunk | **Medium-High** | §2.1; `vite.config.ts:94-103` |
| R6 | Marker/popup/cluster visual and XSS parity (HTML divIcons + escaped popups vs MapLibre DOM popups) | Medium | `GlobalSensorMap.tsx:41-43,113-150` |
| R7 | Basemap/asset/CDN/key/air-gap dependence (OSM/Esri/cdnjs/Nominatim/Open-Meteo); MapLibre worker/CSP and RTL Arabic labels | Medium | §9 |
| R8 | State-contract divergence between registry v1, W7 descriptors, and a new store; duplicated TS interfaces across pages | Medium | §1.5; `atlas2/workspace/types.ts` |
| R9 | PostGIS absent and `geo-math` unwired; proposed spatial endpoints/COG/cache are cross-worker and may slip; Atlas2 could design against unavailable backend | Medium | §8; W6-DOC |
| R10 | Storage path drift to the read-only original workspace and stale manifest; future cleanup of the original workspace could break metadata paths if basename remap assumptions change | Medium | §6.3 LIVE |
| R11 | Orphan `Map.tsx` and fragmented routes/nav create duplicate/confusing map entry points during migration | Low-Medium | §3.6 |
| R12 | Accessibility/keyboard/screen-reader and mobile-gesture parity for a WebGL canvas map | Medium | §12 item 15 |
| R13 | Deployment topology: k8s AI pod has no raster PVC and port mismatch (image `CMD` 8000 vs Service/probes 8013); rasters are local-disk/Windows-verified only | Medium-High | W4 `RASTER_PIPELINE.md:53-59` |

**Top 5 for the orchestrator summary:** R1 raster performance/caching/rate
limit; R2 WMS parity; R3 concurrent integration/ownership drift; R4 deep-link
and truthfulness regression with engine-mocked tests; R5 bundle/React-wrapper
coexistence of two engines.

---

## Appendix A — W1 did not do

- Did not run servers, restart `:3101/:8013/:5175`, change `.env`, run
  migrations, or modify the database.
- Did not edit any code or other workers' docs/files.
- Did not run the full frontend/backend suites (only the three targeted map
  test files, which are hermetic and mock the map engine).
- Did not independently re-run W6's live DB probes; those are attributed to
  `docs/atlas2/SPATIAL_SERVICES.md`.
- Did not verify external provider availability (OSM/Esri/WMS/Nominatim) from
  this environment beyond source presence; LIVE probes targeted only local
  services.
