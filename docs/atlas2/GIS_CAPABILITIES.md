# Atlas 2.0 — GIS Capabilities & High-Performance Visualization (W5)

Initiative: Atlas 2.0 professional geospatial intelligence experience.
Owner: W5 (high-performance visualization evaluation + GIS math); the W5
dispatch also assigned the dependency-free `geo-math` service normally listed
under W6 in `ATLAS_2_EXECUTION.md`.

Date: 2026-12-31. Repo: `D:\YASEZ_HOME\projects\PERN-Clean` only.

## Status convention (per `ATLAS_2_EXECUTION.md` rules)

- **[VERIFIED]** — directly observed in this repo, its installed
  `node_modules`, the npm registry, or a test run on 2026-12-31.
- **[PROPOSED]** — design recommendation, engineering starting value, or
  upstream-documented behaviour not yet executed in this repo. Nothing
  performance-related in this document is measured until the W8 benchmark
  lands; every threshold and budget is therefore **[PROPOSED]**.
- **[BLOCKED]** — cannot be completed under current constraints (no
  dependency installs by W5, no PostGIS, no edits to existing files).

Scope of this dispatch: **two new files plus this document only** —

1. `docs/atlas2/GIS_CAPABILITIES.md` (this file);
2. `pern-backend/services/geo-math.js` and
   `pern-backend/__tests__/atlas2-geo-math.test.js`.

No npm dependency was added, no existing file was edited, no commit was made.
The ledger's `pern-frontend/src/components/atlas2/viz/**` components are
intentionally **not** created here: they require deck.gl packages that only
the orchestrator may install, and untested visual components would violate
the "code + tests + docs" dispatch. Section 2 specifies them for a follow-up.

---

## 1. Verified baseline (2026-12-31)

| Fact | Observed value | Evidence | Status |
|---|---|---|---|
| Frontend React | `react` / `react-dom` `^19.2.7`, installed `19.2.7` | `pern-frontend/package.json` lines 32–33; `node_modules/react/package.json` | **[VERIFIED]** |
| Current map stack | Leaflet `^1.9.4`, react-leaflet `^5.0.0`, leaflet.markercluster `^1.5.3` | `pern-frontend/package.json` lines 27–34 | **[VERIFIED]** |
| deck.gl / MapLibre / Mapbox / Turf / PMTiles / proj4 | absent from `package.json` and from `pern-frontend/node_modules` (`deck.gl`, `@deck.gl/*`, `pmtiles`, `@turf/*` all missing) | package manifest + filesystem check | **[VERIFIED]** |
| Production cluster config | `L.markerClusterGroup({ chunkedLoading: true, maxClusterRadius: 60, iconCreateFunction … })` with per-marker `divIcon` + bound popups | `pern-frontend/src/components/GlobalSensorMap.tsx` lines 113–150 | **[VERIFIED]** |
| Current "heat" representation | Scaled `L.circle` radii (`pm25 * 150`, capped at 500 km), not a kernel heat layer | `GlobalSensorMap.tsx` lines 152–166 | **[VERIFIED]** |
| Backend module system | CommonJS (no `"type": "module"`); test runner vitest `^4.1.10` (installed `4.1.10`), config includes `__tests__/**/*.test.js` | `pern-backend/package.json`; `vitest.config.cjs` | **[VERIFIED]** |
| PostGIS | Not installed; no `postgis`/`geometry`/`geography`/`ST_*` objects in `database/migrations`; coordinates are plain `numeric`/`double precision` columns with range CHECKs | Atlas ledger baseline; grep of `database/`; e.g. `0001_baseline.sql` lines 193–194, 1033–1034, 1423–1424 | **[VERIFIED]** |
| Atlas tile endpoint | `GET /api/atlas/raster/:id/tile/:z/:x/:y` proxies to pern-ai; returns `204` outside raster extent; mounted at `/api/atlas` | `routes/atlas.js` lines 152–168; `server.js` line 665 | **[VERIFIED]** |
| Atlas event bbox filter | `GET /api/atlas/event-timeline` already accepts `bbox` | `routes/atlas.js` line 61 | **[VERIFIED]** |
| Canonical backend bbox shape | Query string `minLng,minLat,maxLng,maxLat`; parsed to `{ minLng, minLat, maxLng, maxLat }` | `services/environmental-evidence.js` `parseBbox`, lines 68–80 | **[VERIFIED]** |
| Static file serving | No `express.static` in `server.js`; one `res.sendFile` in `routes/agriculture.js:751` | repo grep | **[VERIFIED]** |
| Existing haversine copies | `station-alignment.js` (R = 6371.0088, lat/lng arg order), `trust-engine.js`, `environmental-investigation.js`, `environmental-interpretation.js`, `routes/agriculture.js` (R = 6371000) | repo grep | **[VERIFIED]** |
| Frontend unit-test pattern for map libs | `vi.mock('leaflet.markercluster', () => ({}))` — map engines are mocked under jsdom | `src/__tests__/w5-map-filters.test.tsx` line 34; `global-sensor-map.test.tsx` line 33 | **[VERIFIED]** |
| W8 benchmark directory | `pern-frontend/atlas2-bench/**` and `docs/atlas2/benchmarks/` do not exist yet | filesystem glob | **[VERIFIED]** |

---

## 2. deck.gl evaluation

### 2.1 Version and React 19 compatibility

Registry metadata fetched from `registry.npmjs.org` on 2026-12-31:

| Package / version | React-related peer / dependency data | Status |
|---|---|---|
| `deck.gl@10.0.0` (`latest` dist-tag) | peer `react: ^19.0.0`, `react-dom: ^19.0.0`; optional peer `maplibre-gl: ^4.5.1 \|\| ^5.0.0 \|\| ^6.0.0`; meta package depends on `@deck.gl/react`, `@deck.gl/layers`, `@deck.gl/aggregation-layers`, `@deck.gl/geo-layers`, `@deck.gl/mapbox`, `@deck.gl/maplibre`, etc. | **[VERIFIED]** manifest |
| `@deck.gl/react@10.0.0` | peer `react: ^19.0.0`, `react-dom: ^19.0.0`; deps include `react-reconciler@0.33.0`, `its-fine`, `@vis.gl/react-fiber` | **[VERIFIED]** manifest |
| `@deck.gl/react@9.4.3` (newest 9.x metadata seen) | peer `react: >=16.3.0`, `react-dom: >=16.3.0`, `@deck.gl/core: ~9.4.0`, `@deck.gl/widgets: ~9.4.0` | **[VERIFIED]** manifest |
| `@deck.gl/leaflet` | npm `404` — no official package under that name | **[VERIFIED]** registry |
| `pmtiles` | latest `4.5.0` | **[VERIFIED]** registry |

Interpretation:

1. The task statement *"deck.gl `^9` supports React 18/19 via `@deck.gl/react`"*
   is correct at the dependency-contract level: the 9.4.x peer range
   `>=16.3.0` admits both React 18 and the installed React 19.2.7, so npm
   peer resolution will not reject it. **[VERIFIED]** (manifest only).
2. Actual runtime behaviour of deck.gl 9.4.x under React 19 StrictMode,
   React 19 ref semantics and the frontend's Vitest/jsdom setup is
   **[PROPOSED]** to validate with a smoke test after the orchestrator
   installs packages. The 10.x line removes that uncertainty by making
   React 19 an explicit peer, at the cost of adopting a new major.
3. Two viable install tracks for the orchestrator (W5 does not install):
   - **Track A — conservative:** `deck.gl@^9.4.3` (mature, largest existing
     example/answer corpus; peer range covers React 18/19). **[PROPOSED]**
   - **Track B — current:** `deck.gl@^10.0.0` (explicit React 19 support;
     optional MapLibre peer range matches the W2 MapLibre foundation).
     **[PROPOSED]**
   - Do not mix majors across `@deck.gl/*` packages; prefer the `deck.gl`
     meta package so core/layers/geo-layers/aggregation-layers/react
     versions stay aligned. **[PROPOSED]**
4. deck.gl v9+ is built on luma.gl v9 and targets WebGL2-class browsers;
   low-end devices / older WebView versions need a compatibility check in
   W8. **[PROPOSED]**
5. Under jsdom, WebGL is unavailable. Frontend unit tests must mock
   `@deck.gl/react` and layer classes exactly as `leaflet.markercluster` is
   mocked today; real rendering and FPS claims come from Playwright in
   Chromium (Section 3). **[PROPOSED]**

### 2.2 Coexistence with Leaflet and the W2 MapLibre foundation

The ledger freezes existing Leaflet pages until feature parity is proven and
assigns the MapLibre foundation (`src/components/atlas2/**`, `Atlas2.tsx`) to
W2. Three integration shapes exist:

| Shape | Description | Verdict | Status |
|---|---|---|---|
| MapLibre + deck overlay | Render deck layers through the Mapbox/MapLibre overlay (`MapboxOverlay` from `@deck.gl/mapbox`; v10 also ships `@deck.gl/maplibre` wrappers) on the W2 MapLibre map. One camera, interleaved or overlaid layers. | Recommended target for the Atlas2 surface; coordinate package versions with W2. | **[PROPOSED]** |
| Standalone `<DeckGL>` | Isolated React component with its own `viewState`/controller inside `components/atlas2/viz/**`; ideal for the W8 benchmark page and isolated previews; no Leaflet synchronisation. | Recommended first step because it is independently testable and does not touch existing pages. | **[PROPOSED]** |
| Deck canvas synced over Leaflet | Manually align a DeckGL canvas with Leaflet zoom/pan. No official `@deck.gl/leaflet` package exists (npm 404 **[VERIFIED]**); community bridges are unofficial and add camera-sync and pointer bugs. | Not recommended for production; acceptable only for a throwaway benchmark arm. | **[PROPOSED]** |

Existing pages (`EnvironmentalAtlas.tsx`, `Explorer.tsx`,
`GlobalSensorsV3.tsx`, `Map.tsx`, `PlumeMap.tsx`, `RealSensorMap.tsx`,
`components/GlobalSensorMap.tsx`, Agriculture maps) stay on Leaflet until the
W1 migration criteria and W8 benchmarks justify switching. **[VERIFIED]**
ownership constraint from the ledger; migration timing **[PROPOSED]**.

### 2.3 Recommended layers for PERN

Layer identities and general behaviour below are long-stable deck.gl APIs;
exact import paths/props must be re-checked against the installed major
(9.4.x vs 10.x). All rows **[PROPOSED]** until that smoke test.

| deck.gl layer (package) | PERN use case | Input shape | Why it fits / caveats |
|---|---|---|---|
| **ScatterplotLayer** (`@deck.gl/layers`) | Live sensors, devices, OpenAQ/Sensor.Community points, FIRMS detections, event points | `{ position: [lng,lat], value, source, id }` | GPU-instanced circles; per-point fill colour by AQI band, radius by value or fixed `radiusMinPixels`; built-in picking for tooltips/inspector (W7). Handles tens to hundreds of thousands of points where DOM markers do not. Keep `pickable` + `autoHighlight`; cap pixel radius so dense cities do not become blobs. |
| **HeatmapLayer** (`@deck.gl/aggregation-layers`) | *Visual* density of sensors/events; optional value weighting | points + `getWeight` | Renders a kernel-density surface whose radius/intensity/colour domain are display choices. It is **not** an interpolated concentration field (Section 2.5). Weighting by PM2.5 makes high readings contribute more "mass" — that is weighted point density, not area-average pollution. Label it "point density (weighted)" in the UI. |
| **GridLayer** (`@deck.gl/aggregation-layers`) | Regular-cell counts and mean values for dashboard summaries | points + cell size in metres | GPU aggregation into axis-aligned cells; supports count and colour/elevation value aggregations (exact accessor names vary by major — verify after install). Good for "how many sensors / mean PM2.5 per 1 km cell". Show cell `n` in the tooltip and suppress low-`n` mean cells. |
| **HexagonLayer** (`@deck.gl/aggregation-layers`) | Same summaries as Grid, with hex bins | points + radius | Hexagons reduce the visual bias of arbitrary grid orientation and look better for density/3D extrusions. Use 2D by default; 3D elevation is optional and must not distort value reading (W3 cartography). |
| **GeoJsonLayer** (`@deck.gl/layers`) | Agriculture field parcels (`/api/atlas/fields`), administrative boundaries, event footprints, lines/polygons | GeoJSON `FeatureCollection` | One layer renders points/lines/polygons; supports fill/stroke/width/picking. Simplify large polygons with `simplifyDouglasPeucker` (Section 4) before transfer. Field observations remain model/survey data with their existing provenance labels. |
| **TileLayer** (`@deck.gl/geo-layers`) | Existing Atlas raster products and XYZ basemaps | URL template `…/{z}/{x}/{y}.png` | The backend already serves XYZ tiles at `/api/atlas/raster/:id/tile/:z/:x/:y` **[VERIFIED]**; TileLayer can consume them without any backend change. Configure `tileSize=256`, `minZoom/maxZoom` from raster metadata, and treat HTTP 204 as an empty tile (the route already converts out-of-extent to 204 **[VERIFIED]**). OSM raster tiles are for development only unless the OSM tile usage policy and a production provider key are handled (W2/W3). |
| MVTLayer (`@deck.gl/geo-layers`, secondary) | Pre-generated vector tiles of boundaries/parcels | MVT URL template or PMTiles source | Only viable after an offline tiling pipeline exists; PostGIS dynamic `ST_AsMVT` is **[BLOCKED]** (Section 2.6). |
| TextLayer / ColumnLayer (secondary) | Collision-aware labels; 3D count columns | derived from aggregated cells | Use sparingly; labels and 3D are accessibility/perf risks and belong to W3/W7 review. **[PROPOSED]** |

Important capability gap: deck.gl has **no direct zoom-aware marker-cluster
equivalent** of leaflet.markercluster (spiderfy, cluster polygons). Grid/Hex
aggregation is fixed-cell spatial binning, not screen-proximity clustering.
If exact cluster UX with drill-down is required on the new surface, the
options are (a) Grid/Hex aggregation with aggregated tooltips, or (b) a
`supercluster` dependency requested through the orchestrator. W5 adds neither
dependency. **[PROPOSED]**

### 2.4 Data-volume strategy: clustering vs aggregation vs vector tiles

The numbers below are **[PROPOSED] starting thresholds**, not measured
limits. They are hypotheses for the Section 3 benchmark and the W8
`PERFORMANCE_BUDGETS.md`; they must be replaced by measured values.

| Live feature count (per layer) | Primary technique | Interaction model | Notes |
|---|---|---|---|
| 0 – 1,000 | Leaflet markers or ScatterplotLayer | Per-marker popups/tooltips | Current stack is fine; keep parity. **[PROPOSED]** |
| 1,000 – 10,000 | markercluster (current) or ScatterplotLayer | Cluster click / GPU picking | 10k is the first formal benchmark point; measure both engines. **[PROPOSED]** |
| 10,000 – 50,000 | ScatterplotLayer; Grid/Hex for summaries | Aggregated hover; avoid one heavy popup per DOM marker | Second benchmark point is 100k, so 50k is an interpolation band. **[PROPOSED]** |
| 50,000 – 250,000 | ScatterplotLayer with pixel-radius floor + Grid/Hex aggregation | Cell/aggregate tooltips; filter via data update | Raw per-feature popups replaced by picked object or cell stats. **[PROPOSED]** |
| 250,000 – 1,000,000 | Aggregation layers only for raw points; server-side bbox/grid aggregation | Server returns cells, not points | Use `bbox` + zoom-level grid parameters; `geo-math.clusterGrid` can aggregate server-side today. **[PROPOSED]** |
| > 1,000,000 raw points or static polygons | Pre-aggregated tiles: MVT/PMTiles or raster tiles | Tile streaming | Never ship raw GeoJSON at this scale. **[PROPOSED]** |

Payload guidance **[PROPOSED]**:

- Interactive GeoJSON/point payload target: **< 1 MB gzip**; treat **> 5 MB
  raw** as a trigger for simplification, bbox filtering or tiling.
- Use `simplifyDouglasPeucker(points, toleranceDeg)` on long paths/rings
  before serialising; tolerance is in degrees (scale longitude by
  `cos(lat)` for metric intent).
- The Atlas event API already supports `bbox` **[VERIFIED]**; extend the same
  pattern (zoom-aware grid/cell responses) in a future W6/backend change —
  not in this dispatch.

Decision matrix:

| Approach | What it shows | Identity / drill-down | Cost profile | Best PERN data |
|---|---|---|---|---|
| **Clustering** (markercluster; optionally supercluster later) | Groups of nearby *same features* that split as you zoom | Preserves point identity; cluster → points | Client O(n) grouping per zoom; DOM cost in Leaflet | Sensors, devices, events at city/regional scale |
| **Aggregation** (Grid/Hex; `geo-math.clusterGrid` server-side) | Counts/means over fixed cells | Cell-level only unless drill-down refetches | GPU or simple O(n) binning; stable across zoom levels | Density, mean PM2.5, counts, privacy-sensitive data |
| **Vector tiles** (MVT/PMTiles) | Pre-tiled geometry + attributes at zoom levels | Feature attributes per tile | Offline generation + HTTP range/CDN; near-constant client cost | Admin boundaries, field parcels, static basemaps, historical layers |

### 2.5 Contours and interpolation — sparse stations are not a concentration surface

This is a scientific-honesty requirement, not a styling preference.

1. **HeatmapLayer is visual density, not interpolation.** Its kernel radius,
   weight and colour ramp are display parameters; two reasonable settings
   produce different "hotspots" from identical data. It must not be labelled
   as a pollution concentration map. **[PROPOSED]** (behaviour) and aligned
   with the ledger rule "no fake data as real observations".
2. **Sparse station networks cannot support defensible contour/isopleth
   maps.** IDW, kriging or marching-squares contours assign values to every
   location between stations; with a handful of monitors across the Greater
   Cairo area, contour lines would mostly encode the interpolation model and
   its parameters, not measurements. **[PROPOSED]** scientific position.
3. Required guardrails before any interpolated/contour layer ships
   **[PROPOSED]**:
   - Always render the contributing station points on top of the surface.
   - Mask the surface to data support: convex hull plus a buffer, or a
     maximum nearest-station distance; never extrapolate to the full bbox.
   - Require a minimum station count and report cross-validation error
     (e.g. leave-one-out RMSE) before calling a surface "estimated".
   - Label the layer **Estimated / modelled**, name the method and
     parameters, and show uncertainty or a reliability mask.
   - Prefer descriptive cell aggregation (Grid/Hex) with a minimum `n`
     threshold (e.g. suppress mean cells with `n < 3` — threshold itself
     **[PROPOSED]**) over smooth contours when density is low.
   - Keep model products distinct: CAMS/Sentinel-5P/gridded products are
     model/remote-sensing estimates, never station truth (same rule enforced
     in `services/station-alignment.js` provenance gating **[VERIFIED]**).
4. No contour library is installed and W5 adds none. A future
   marching-squares implementation over an IDW grid is **[PROPOSED]** and
   should be specified by W6/scientific validation, not silently added to
   the visualization layer.

### 2.6 PMTiles fit

PMTiles is a single-file, read-only archive for tiled vector or raster data
accessed via HTTP Range requests; latest npm version `4.5.0` **[VERIFIED]**.

Good fit for PERN **[PROPOSED]**:

- Administrative boundaries and governorate/district polygons (slow
  changing);
- Agriculture field parcels and static field boundaries;
- Pre-styled vector basemap or historical raster mosaics;
- Any dataset currently shipped as one large GeoJSON that is read-only.

Poor fit **[PROPOSED]**:

- Live sensor readings, device positions, fresh events (change continuously);
- User-filtered or tenant-scoped query results;
- Data requiring real-time SQL aggregation. Those stay on JSON APIs plus
  client/server aggregation.

PostGIS consequence **[VERIFIED]** + **[PROPOSED]** pipeline:

- Without PostGIS there is no `ST_AsMVT` dynamic vector-tile endpoint and no
  spatial SQL indexing. Vector PMTiles must therefore be generated **offline**
  (e.g. tippecanoe from GeoJSON) and raster PMTiles/MBTiles from GDAL
  outputs, then republished when source data changes. Dynamic MVT is
  **[BLOCKED]** until PostGIS (or a dedicated tile server) is provisioned.
- Hosting needs an HTTP Range-capable route. The backend currently has no
  `express.static` mount and only one `res.sendFile` call
  (`routes/agriculture.js:751`) **[VERIFIED]**; a PMTiles static route or
  object-storage URL is a future backend/ops task, not W5.
- deck.gl consumption **[PROPOSED]**: register the `pmtiles` protocol and use
  `TileLayer` (raster) or `MVTLayer` (vector) with a `pmtiles://` URL. The
  `pmtiles` client dependency must be installed by the orchestrator; W5 does
  not add it. The existing XYZ raster route already works with TileLayer
  without PMTiles.

### 2.7 PostGIS absent: dependency-free `geo-math` instead of Turf

Turf (`@turf/*`) is the standard client-side geospatial library, but it is
not installed **[VERIFIED]** and this dispatch forbids new dependencies.
The new `pern-backend/services/geo-math.js` provides the small pure-JS core
needed by Atlas APIs, tests and future server-side aggregation:

- great-circle distance; spherical polygon area;
- destination point and radius bounding box;
- point-in-polygon (exterior ring); bbox intersects/contains;
- Douglas–Peucker simplification; equal-degree grid clustering;
- DMS coordinate formatting.

This is **not** a Turf replacement. Still unavailable without Turf/PostGIS
**[PROPOSED]** gap list: polygon union/intersection/difference, true polygon
buffering (only bbox buffering exists), centroid/center-of-mass (simple to
add later), line/polygon intersection, Voronoi/TIN/interpolation, coordinate
projection beyond WGS84 lng/lat, spatial indexes, routing and MVT
generation. If the orchestrator later approves Turf, `geo-math` should remain
for the hot, dependency-free paths and known-value-tested primitives.

The module deliberately aligns its mean radius (`6371.0088` km) with
`services/station-alignment.js` **[VERIFIED]** but standardises point order
as `[lng, lat]`. The older lat/lng-argument haversine copies are **not**
refactored (no edits to existing files); consolidation is a future
**[PROPOSED]** cleanup.

---

## 3. Benchmark plan: deck.gl vs Leaflet.markercluster (10k / 100k)

This is the W5 specification. Implementation belongs to W8
(`pern-frontend/atlas2-bench/**`, `docs/atlas2/benchmarks/BASELINE.md` per the
ledger); W5 created no benchmark files. All expected outcomes below are
**[PROPOSED]** until W8 executes and publishes results.

### 3.1 Questions to answer

1. At 10,000 and 100,000 synthetic points, what does the current
   Leaflet 1.9.4 + react-leaflet 5 + markercluster 1.5.3 stack actually cost
   in load time, frame rate, memory and DOM size? **[PROPOSED]**
2. What does deck.gl (ScatterplotLayer raw; Hexagon/Grid aggregated) cost on
   the same fixtures and camera path? **[PROPOSED]**
3. At what count do clustering, GPU aggregation and vector tiles become the
   correct default (validating/refuting Section 2.4 thresholds)?
4. Does the React 19 + `@deck.gl/react` integration add measurable overhead?

### 3.2 Synthetic fixtures (clearly labelled, never observations)

Deterministic generator so both engines and every run use identical data:

- PRNG: mulberry32 with fixed seed `20261231` (tiny public-domain function
  inlined by the W8 script; no dependency).
- Sizes: **10,000** and **100,000** points, plus a 1,000-point control.
- Distribution (Egypt-weighted to match PERN's primary geography):
  - ~55% Cairo metro cluster around `[31.2357, 30.0444]` with Gaussian
    spread ≈ 0.06° lng / 0.05° lat;
  - ~25% Nile Delta / valley ribbon (lng 29.9–32.6, lat 25.5–31.5 with
    corridor weighting);
  - ~15% other Egyptian cities (Alexandria, Giza, Mansoura, Asyut, Aswan);
  - ~5% global background points.
- Record schema: `{ id: 'SYN-000001', position: [lng, lat], value: <lognormal
  5–150>, source: 'synthetic-benchmark' }`. Every record and the fixture
  filename/manifest carry the `synthetic` label; fixtures must never be
  POSTed, seeded into the database, or rendered as real observations.
- Ship the same frozen JSON arrays to both engines (inline import for the
  render benchmark; optionally a fetched copy for the payload benchmark).

### 3.3 Harness and scripted scenarios

Two pages/arms in the W8 Playwright project:

- **Leaflet arm:** react-leaflet `MapContainer` + the production-faithful
  `MarkerClusterGroup` options copied from `GlobalSensorMap.tsx`
  (`chunkedLoading: true`, `maxClusterRadius: 60`, same 14 px `divIcon`
  colour logic, bound popups) **[VERIFIED config]**. Add a second
  render-only variant without popups to separate marker cost from popup
  binding.
- **deck arm:** standalone `<DeckGL>` (Track 2) with:
  1. `ScatterplotLayer` (one layer, fixed radius + value colour);
  2. `HexagonLayer`;
  3. `GridLayer`.
  A MapLibre-overlay arm can be added once W2 lands.

Scripted camera path (same for both, starting Cairo z=10):

1. initial load → idle;
2. zoom in four steps to z=15 over Cairo;
3. ten scripted pans across the dense cluster;
4. zoom back out to z=8 (cluster/aggregation recompute);
5. click a cluster / point and open the popup or deck tooltip;
6. apply a value filter (e.g. `value > 75`) and time the data/layer update;
7. switch raw → hex → grid (deck arm).

### 3.4 Metrics

| Metric | How measured |
|---|---|
| Data generation / JSON parse | `performance.now()` around generator and `JSON.parse` |
| Time to first interactive | Navigation start → first map idle / first deck frame; also time to cluster group added |
| Cluster / aggregation compute | MarkerClusterGroup add-to-idle; deck `onAfterRender`/aggregation timing where exposed |
| Frame rate | `requestAnimationFrame` frame deltas during scripted pan/zoom: median FPS, p95 frame time, count of long frames (> 50 ms) |
| Interaction latency | Playwright click → popup/tooltip visible; filter change → stable frame |
| Memory (Chromium) | `performance.memory.usedJSHeapSize` before/after and after forced GC if exposed; report delta |
| DOM size | `document.getElementsByTagName('*').length`; Leaflet marker/cluster node counts (`.leaflet-marker-icon`, `.marker-cluster`) |
| WebGL renderer | `WEBGL_debug_renderer_info` `UNMASKED_RENDERER_WEBGL` string (hardware vs SwiftShader) |
| Bundle / transfer | Built JS size and gzip size per arm; fixture JSON size |

### 3.5 Method, environment and statistics

- Fixed viewport 1440×900, `deviceScaleFactor: 1`; record OS, CPU, Node,
  Playwright/Chromium and package versions.
- Run **headed hardware Chromium** as the authoritative result and
  **headless** (SwiftShader) as the reproducible CI smoke result; never
  treat SwiftShader FPS as real GPU performance. **[PROPOSED]**
- One warm-up iteration discarded; at least **5 measured iterations**
  (7 preferred); report median, p95 and min/max, not a single run.
- Optional CPU throttling via CDP `Emulation.setCPUThrottlingRate` (e.g. 4×)
  to approximate low-end devices; record the setting.
- Inline fixtures remove network variance for render metrics; run a separate
  payload scenario with the JSON fetched over the local backend and
  throttling recorded.
- Same initial view, colour scale and point radius semantics across arms;
  document unavoidable differences (DOM 14 px icons vs GPU circles; HTML
  popups vs canvas picking).

### 3.6 Proposed pass budgets (all **[PROPOSED]**, ratify in W8)

| Scenario | Proposed desktop budget |
|---|---|
| 10k initial interactive | both engines < 1.5 s |
| 10k pan/zoom median FPS | ≥ 55 FPS |
| 100k deck initial interactive (inline data) | < 2.5 s |
| 100k deck pan median FPS | ≥ 50 FPS; p95 frame < 33 ms |
| 100k filter update → stable frame | < 200 ms |
| 100k click → tooltip | < 100 ms |
| 100k Leaflet | measured and published, not assumed; markercluster remains the sensor-layer default only if it meets the same 10k budgets and stays usable at 100k |

If Leaflet 100k is acceptable, the migration urgency for the *sensor* layer
drops, but deck.gl remains the recommended path for multi-layer composition,
aggregation, GeoJSON scale and the W2 MapLibre surface. **[PROPOSED]**

### 3.7 Anti-gaming / honesty rules

- No reducing point counts silently between arms; the fixture manifest
  records the exact count and checksum.
- No disabling popups in the primary Leaflet arm (a render-only arm is
  reported separately).
- Report machine class and renderer; do not extrapolate one laptop run to
  "deck.gl is faster".
- Store raw traces/JSON under `.playwright-artifacts/atlas2/` (W8 path per
  ledger) and the summary in `docs/atlas2/benchmarks/BASELINE.md`.
- Until that file exists, Section 2.4 thresholds and Section 3.6 budgets
  remain **[PROPOSED]**.

---

## 4. `geo-math` service contract (delivered)

File: `pern-backend/services/geo-math.js` — pure CommonJS, zero runtime
dependencies, Node ≥ 18 (developed on Node v26.13.0 **[VERIFIED]**).
Tests: `pern-backend/__tests__/atlas2-geo-math.test.js`.

**Coordinate order:** all point arguments/returns are `[longitude, latitude]`
(GeoJSON order), degrees WGS84. Exception: `formatCoordinate(lat, lng, …)` is
latitude-first. Numeric strings (node-postgres `numeric` columns) are
accepted; out-of-range values throw `RangeError`, malformed input throws
`TypeError`; inputs are never mutated.

| Export | Signature | Returns / notes |
|---|---|---|
| `haversineDistanceKm` | `(a:[lng,lat], b:[lng,lat])` or `(lng1,lat1,lng2,lat2)` | Great-circle km, R = 6371.0088 |
| `geodesicAreaKm2` | `(ringOrPolygon)` | Spherical-excess (solid-angle) area km²; accepts an exterior ring or GeoJSON Polygon coordinates (exterior only; holes ignored); closed/open rings |
| `destinationPoint` | `([lng,lat], bearingDeg, distanceKm)` or `(lng,lat,bearing,distance)` | `[lng,lat]`; longitude wrapped to [-180,180) |
| `bufferBBox` | `(lng, lat, radiusKm)` or `([lng,lat], radiusKm)` | `{west,south,east,north,center,radiusKm,units}`; lat clamped; polar/global buffers handled; no antimeridian wrap |
| `pointInPolygon` | `(lng, lat, ring)` or `([lng,lat], ring)` | boolean; ray casting; boundary/vertices inclusive; exterior ring only |
| `bboxIntersects` | `(bboxA, bboxB)` | boolean; touching edges intersect |
| `bboxContains` | `(outer, target)` | target = `[lng,lat]`, `{lng,lat}`/`{longitude,latitude}`, or a bbox; inclusive |
| `normalizeBBox` | `(bbox)` | `{west,south,east,north}`; accepts `[w,s,e,n]`, west/south objects, and codebase `{minLng,minLat,maxLng,maxLat}` |
| `simplifyDouglasPeucker` | `(points:[lng,lat][], toleranceDeg)` | new simplified path; iterative stack (no recursion overflow); degree-space perpendicular distance |
| `clusterGrid` | `(points, cellSizeDeg)` | `[{ cell:"col:row", cellKey, col, row, bounds, count, avgLat, avgLng, center:[avgLng,avgLat] }]`; first-seen order; negative cells floor correctly |
| `formatCoordinate` | `(lat, lng, {format:'dms'\|'dd', secondsDecimals, decimals})` or `([lng,lat], opts)` | e.g. `30°02'39.8"N, 31°14'08.5"E` |
| `EARTH_RADIUS_KM` | constant `6371.0088` | Same mean radius as `station-alignment.js` |

Known-value anchors locked by the test suite **[VERIFIED by test run]**:

- 1° latitude (Cairo meridian) = `111.19508 km` (matches the ~111.19 km rule);
- 1° longitude at the equator = `111.19508 km`; at 30° N the parallel length
  is `96.29776 km` and the great-circle arc is ~0.3 m shorter;
- antipodal distance = `πR ≈ 20015.11 km`;
- Cairo–Alexandria great-circle ≈ `179.98 km`;
- 1°×1° equator cell ≈ `12364.03 km²` (great-circle edges; spherical-band
  closed form `12363.8 km²`); Cairo 1° box `[31,29.5]-[32,30.5]`
  ≈ `10707.77 km²`;
- **Real PERN field anchor:** the stored Cairo `0.1°×0.1°` box
  `31.0–31.1 E, 30.0–30.1 N` measures `107.02438 km²` = `10,702.44 ha` with
  this module. The production ring formula in `routes/agriculture.js:194-208`
  (R = 6,371,000 m) gives `10,702.4077 ha`, exactly matching
  `agri_fields.area_hectares` for `field-test-002` (W6 independently
  recomputed this in `SPATIAL_SERVICES.md` Appendix A **[VERIFIED]**). The
  0.03 ha / ~3 ppm delta is the radius choice (6371.0088 vs 6371 km);
- DMS Cairo `30°02'39.8"N, 31°14'08.5"E`; Sydney negatives verified;
- DP removes collinear points and keeps a 1° peak under the right tolerance;
- grid counts/averages and negative-cell indexing verified.

Test command and result (run from `pern-backend`):

```
npm test -- __tests__/atlas2-geo-math.test.js
```

Result on 2026-12-31: **Test Files 1 passed (1); Tests 53 passed (53)** in
~0.6 s (vitest 4.1.10, node v26.13.0). **[VERIFIED]**

### 4.1 Relationship to W6 `SPATIAL_SERVICES.md` (concurrent worker)

A W6 assessment document, `docs/atlas2/SPATIAL_SERVICES.md`, was produced in
parallel and its Appendix A proposes a broader future `geo-math` contract.
Its dispatch was assessment-only and it explicitly states the code was
**not created**; the implementation in this section is the W5 dispatch's
deliverable and is currently the only `services/geo-math.js` in the repo
**[VERIFIED]**. The two contracts overlap but are not identical; the
orchestrator should reconcile before a W6 route phase builds on this module:

- **Naming/order differences:** W5 ships `haversineDistanceKm([lng,lat],[lng,lat])`,
  `pointInPolygon(lng,lat,ring)`, `bufferBBox(lng,lat,radiusKm)`,
  `geodesicAreaKm2(ring)`. Appendix A proposes `haversineKm(a,b)`,
  `pointInRing(ring,lng,lat)`, `bboxAround`, `polygonAreaM2`, and scalar
  `{lat,lng}` helpers. Adapters/aliases can be added in a later phase without
  changing the W5 API.
- **Scope deliberately excluded by the W5 task:** polygon holes /
  MultiPolygon (`pointInGeometry`), geodesic circle generation
  (`bufferCircle`), GeoJSON validation/unwrap, `geometryBBox`,
  classify/filter collections, and re-exporting `parseBbox`. The W5
  `pointInPolygon` handles the exterior ring only, as instructed.
- **Constants:** W5 uses mean radius `6371.0088 km` (matching
  `station-alignment.js`); Appendix A proposes `6371 km` / `6371000 m`
  (matching `agriculture.js`). Area outputs differ by ~3 ppm; the stored
  field-area anchor above is locked with a relative tolerance so either
  radius remains compatible.
- **Null Island:** W5 geometry functions accept `[0,0]` as a valid point
  (it is a real coordinate); application-level sensor validation in
  `data-normalizer`/`GlobalSensorMap.hasValidCoords` rejects it. Any W6
  `validatePoint` should preserve that application rule rather than making
  the geometry primitive reject `[0,0]`.

---

## 5. Decisions requested from orchestrator / sibling workers

1. **Install track:** approve `deck.gl@^9.4.3` or `deck.gl@^10.0.0` plus the
   layer packages (the `deck.gl` meta package bundles them), coordinated
   with W2's `maplibre-gl` install. W5 cannot install. **[BLOCKED → orchestrator]**
2. **Architecture:** confirm the Atlas2 deck layers run as a MapLibre
   overlay (W2 surface) with standalone `<DeckGL>` for the W8 benchmark.
3. **Benchmark ownership:** W8 implements Section 3 and publishes
   `docs/atlas2/benchmarks/BASELINE.md`; W5 thresholds stay PROPOSED until
   then.
4. **PMTiles hosting:** decide static/Range route vs object storage; backend
   route owner (W6/orchestrator). Dynamic MVT remains blocked on PostGIS.
5. **geo-math adoption:** future backend work may use it for bbox
   pre-filtering, server grid aggregation and GeoJSON simplification; no
   existing route was changed by W5.
6. **Contour policy:** product/scientific owner must approve the Section 2.5
   labelling and minimum-density rules before any interpolation layer is
   built.

---

## 6. Evidence index

Repository files:

- `docs/atlas2/ATLAS_2_EXECUTION.md` — baseline, ownership, status-tag rules.
- `pern-frontend/package.json` — React 19.2.7; Leaflet 1.9.4 / react-leaflet 5 / markercluster 1.5.3; no deck/turf/pmtiles.
- `pern-frontend/src/components/GlobalSensorMap.tsx` — lines 113–150 cluster config; 152–166 circle-based heat.
- `pern-frontend/src/__tests__/w5-map-filters.test.tsx` — line 34 map-lib mock pattern.
- `pern-backend/package.json`, `pern-backend/vitest.config.cjs` — CommonJS; vitest 4.1.10; test include rules.
- `pern-backend/routes/atlas.js` — line 61 bbox filter; lines 152–168 XYZ raster tile proxy (204 handling).
- `pern-backend/server.js` — line 665 `/api/atlas` mount; no `express.static`.
- `pern-backend/services/environmental-evidence.js` — lines 68–80 canonical bbox parser.
- `pern-backend/services/station-alignment.js` — line 206 R = 6371.0088 haversine precedent.
- `database/migrations/0001_baseline.sql` — plain numeric coordinate columns and range CHECKs; no PostGIS objects in `database/`.
- `pern-backend/services/geo-math.js`, `pern-backend/__tests__/atlas2-geo-math.test.js` — W5/W6 code and tests.

Registry metadata (fetched 2026-12-31):

- `https://registry.npmjs.org/deck.gl/latest` → 10.0.0 (React 19 peer; optional maplibre peer).
- `https://registry.npmjs.org/@deck.gl/react/latest` → 10.0.0 (React 19 peer).
- `npm view @deck.gl/react@9` → 9.4.3 with `react >=16.3.0` peer.
- `npm view @deck.gl/leaflet` → 404 (no official package).
- `npm view pmtiles version` → 4.5.0.
