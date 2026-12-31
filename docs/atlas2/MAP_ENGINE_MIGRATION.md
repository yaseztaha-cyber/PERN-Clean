# Atlas 2.0 — Map Engine Migration Plan (Leaflet → MapLibre, progressive)

Owner: W1 Geospatial Architect & Integration Lead
Date: 2026-12-31
Status: **PROPOSED** execution plan for orchestrator + W2/W5/W8. No code was
changed by W1. Companion docs: [`ARCHITECTURE.md`](./ARCHITECTURE.md) (target
design + full contracts), [`AUDIT_AND_BASELINE.md`](./AUDIT_AND_BASELINE.md)
(current-state evidence), [`SPATIAL_SERVICES.md`](./SPATIAL_SERVICES.md) (W6
backend spatial plan).

---

## 1. Decision record

**Decision:** Introduce **MapLibre GL JS 5.x as the primary engine of the new
`/atlas2` workspace**, built behind an engine-neutral descriptor + adapter
contract, while **keeping Leaflet 1.9.4 + react-leaflet 5 as the engine of
every existing map surface** until each is separately chartered. This is a
strangler-fig migration, not a rewrite.

**What changed since the prior "keep Leaflet" decision.** On 2026-12-24 the
map-engine evaluation concluded "Keep Leaflet … do not migrate now" because
the observed defects were filter/state bugs, not engine limits
(VERIFIED `docs/maps/MAP_ENGINE_EVALUATION.md:9-11,46-57`). Atlas 2.0 adds a
new professional-geospatial charter (WebGL-scale point/viz layers, a unified
workspace, future vector/3D/animation), and the working tree already contains
`maplibre-gl@^5.24.2` + lockfile changes (uncommitted; installed 5.24.2;
`react-map-gl` absent — VERIFIED via `package.json`/`git diff`/`node_modules`
on 2026-12-31). The earlier doc's **adapter + feature-flag + one-surface-at-a-
time + preserve deep links + rollback** guidance
(`MAP_ENGINE_EVALUATION.md:73-79`) is adopted as the migration method.

**Non-negotiables:**

1. Existing routes/pages and their tests keep working unchanged during all
   waves (`ATLAS_2_EXECUTION.md:33-35`).
2. The `#/atlas?field=<id>` deep link and honest-empty/provenance semantics
   survive until and through cutover.
3. No fake observations; synthetic perf fixtures labelled.
4. W1 writes docs only; `App.tsx`, `package.json`/lockfile, `server.js`,
   migrations and existing pages are orchestrator/shared ownership.

---

## 2. Surface disposition (every map found in the audit)

| Surface | Route / mount | Current engine | Migration disposition | Wave |
|---|---|---|---|---|
| **EnvironmentalAtlas** | `/atlas` (`App.tsx:170`) | Leaflet | **Parity source**; rebuilt as `pages/Atlas2.tsx` + `components/atlas2/**` on MapLibre at `/atlas2`. Old page retained. | W1 parity (Wave 1) |
| **Explorer** | `/explorer` (`App.tsx:167`) | Leaflet | **Stay Leaflet through Atlas2 launch.** Complex AOI/URL/bbox contract + 13 tested helpers; migrate later under its own charter using the same adapter. Deep-links to `/atlas?field=` must keep working (or be updated to `/atlas2` by orchestrator at cutover). | Wave 3 (post-launch) |
| **GlobalSensorMap** | `/map` (`App.tsx:219`) + Maps & Weather tab (`MapsWeatherHub.tsx:55`) | Leaflet + markercluster | **Stay Leaflet (embedded/shared).** Reuse descriptor types only if cheap; do not rewrite clustering now. | No migration |
| **RealSensorMap** | `/real-sensor-map` (`App.tsx:179`) + hub tab | Leaflet | Stay Leaflet. | No migration |
| **GlobalSensorsV3** | `/global-sensors-v3` (`App.tsx:197`) + hub tab | Leaflet | Stay Leaflet (virtual-sensor CRUD + charts). | No migration |
| **PlumeMap** | `/plume-map` (`App.tsx:218`) + hub tab | Leaflet imperative layers | Stay Leaflet (custom trajectory/plume layer groups). | No migration |
| **Agriculture maps (×2)** | `/agriculture` (`Agriculture.tsx:1177,2262`) | Leaflet | **Preserve embedded field picker/overview.** Only outbound deep links change at cutover. | No migration |
| **MapsWeatherHub** | `/maps-weather` (`App.tsx:203`) | Hosts Leaflet tabs | Stay as-is. | No migration |
| **`pages/Map.tsx`** | **Not routed / not imported** | Leaflet | Orphan (AUDIT §3.6). Do **not** migrate; orchestrator confirms and either deletes or re-routes. Atlas2 must not inherit it. | Decision needed |

Result: **exactly one surface is migrated for Atlas 2.0 launch**
(EnvironmentalAtlas → Atlas2). This minimises regression blast radius while
establishing the reusable foundation.

---

## 3. Target component & state design (migration view)

Full contract definitions live in
[`ARCHITECTURE.md` §5–§7](./ARCHITECTURE.md). The migration-critical summary:

### 3.1 Proposed Atlas2 file tree (W2 ownership; PROPOSED)

```
pern-frontend/src/
  pages/Atlas2.tsx                         # W2 container (route element)
  components/atlas2/
    Atlas2Workspace.tsx                    # composition of W7 kit + MapStage
    map/
      MapStage.tsx                         # React host: create/destroy engine
      MapEngine.ts                         # interface (ARCH §7.1)
      maplibre/MapLibreEngine.ts           # PRIMARY adapter
      maplibre/wms-protocol.ts             # WMS z/x/y -> BBOX adapter (R2)
      maplibre/style-builder.ts            # descriptors -> MapLibre style (W3 tokens)
      leaflet/LeafletEngine.ts             # OPTIONAL later; not Wave 1
    contracts/
      layer-descriptor.ts                  # DTO + LayerDescriptor + runtime types
      normalize-catalog.ts                 # /atlas/layers DTO -> descriptors
      feature-mappers.ts                   # API rows -> W7 SelectedFeature
      timeline-mappers.ts                  # event-timeline/obs -> W7 timeline
      fixtures/catalog-14.json             # contract fixture (schema only)
    state/
      atlas-reducer.ts atlas-context.tsx atlas-selectors.ts atlas-url.ts
    hooks/
      useCatalog.ts useFields.ts useFieldObservations.ts useRaster*.ts
      useEventTimeline.ts useEnvironmentalPoints.ts useDeviceLocations.ts
      useSpatialQuery.ts useUrlSync.ts
    workspace/                              # W7-owned, already landing
      LayerTree.tsx FeatureInspector.tsx TimelineBar.tsx AoiTools.tsx
      types.ts format.ts
    viz/                                    # W5-owned isolated layers
```

W2 must not edit the W7 files' public props without coordination; the
container maps state into their existing descriptors
(`workspace/types.ts:86-110` for the tree, `:229` for selection,
`:239-262` for timeline).

### 3.2 Shared layer descriptor (compatible with `/api/atlas/layers`)

The v1 DTO is accepted **unchanged**; the normalizer adds render metadata.
Minimal shape (full TS in ARCHITECTURE §5.2):

```ts
interface LayerDescriptor {
  id: string; name: string; category: string; provider: string | null;
  vizType: string;                 // original v1 token preserved
  kind: LayerKind;                 // normalized (W7 union)
  status: 'operational'|'loading'|'not_configured'|'credentials_required'|'error';
  defaultVisible: boolean;
  legend?: unknown; attribution?: string | null;
  source?: {
    kind: 'xyz'|'wms'|'geojson-url'|'geojson-inline'|'raster-tiles'|'none';
    tiles?: string[]; wms?: { url: string; layers: string; version?: string };
    url?: string; data?: unknown; tileSize?: number;
    minZoom?: number; maxZoom?: number;
  };
  render?: { point?: 'marker'|'circle'|'cluster'|'heatmap';
             color?: string; fillOpacity?: number; weight?: number;
             opacity?: number; slot?: 'basemap'|'overlay'|'data'|'annotation';
             featureKind?: 'station'|'raster'|'aoi'|'event' };
  supported: boolean;
  unsupportedReason?: 'not_configured'|'credentials_required'|'no_renderer'|string;
  raw: AtlasLayerDTO;              // exact /api/atlas/layers item
}
```

Compatibility guarantees:

- Registry ids and v1 fields are never renamed; the 14-item response is a
  valid fixture. The normalizer is pure and unit-tested against the live
  shape (LIVE-verified 14 layers / 11 categories on 2026-12-31).
- `category` chips filter the **tree only**; visibility state drives the map
  (the exact regression fixed in `FILTER_AUDIT.md:68-70`).
- `supported:false` rows remain visible in the catalogue with an honest reason
  (the current page already disables non-operational toggles,
  `EnvironmentalAtlas.tsx:411`); Atlas2 additionally explains operational but
  not-yet-rendered layers instead of showing a dead opacity slider.

### 3.3 State migration mapping (old `EnvironmentalAtlas` hooks → store)

| Current local state (`EnvironmentalAtlas.tsx`) | New store slice |
|---|---|
| `layers,categories,loading,error` (`:173-178`) | `catalog` |
| `visible,opacity,selectedCat` (`:175-179`) | `layers` + tree UI filter (filter stays local to tree) |
| `basemap` (`:181`) | `basemapId` + URL `basemap` |
| `sensors` (`:182`) | `data.devicePoints` via `useDeviceLocations` |
| `picked` (`:183`) | `selection` (location feature) |
| `map` Leaflet instance (`:184`) | **not in store** — owned by `MapStage`/adapter ref |
| `fields,fieldsLoading,selectedField` (`:187-189`) | `fields` |
| `observations,selectedObs` (`:190-191`) | `observations` |
| `raster,rasterLoading` (`:192-193`) | `raster` (stats only; tiles are declarative) |
| `compareA,compareB,diff,diffLoading` (`:194-197`) | `compare` |
| `catOpen,inspOpen` (`:200-201`) | `ui` (persist to localStorage optional) |
| `deepLinkField` ref (`:204-205`) | `atlas-url` initial parse + one-shot effect |

New slices with no old equivalent: `events`, `readings`, `aoi`, `timeline`,
`view`, `selection` (unified), spatial-query status.

---

## 4. Route mount (orchestrator action)

W1 cannot edit `App.tsx`. Required change, mirroring existing lazy style
(`App.tsx:28,170`):

```tsx
const Atlas2Page = lazy(() => import('./pages/Atlas2'));
// inside the authenticated <Routes>, next to:
<Route path="/atlas" element={<EnvironmentalAtlasPage />} />
// add:
<Route path="/atlas2" element={<Atlas2Page />} />
```

- Keep `/atlas` mounted until the §7 parity gate is signed.
- Atlas2 uses the same `HashRouter`; its URL contract is
  `#/atlas2?field=&obs=&lat=&lng=&z=&basemap=&layers=` (ARCH §6.2).
- At cutover the orchestrator may (a) point `layouts/nav.ts:92` to `/atlas2`,
  (b) add `/atlas → /atlas2` redirect preserving query, and (c) update the
  three known `#/atlas?field=` emitters (`Agriculture.tsx:1118,1153,1711`;
  `Explorer.tsx:661`) — but only after parity; until then they correctly
  target the classic page.

---

## 5. Engine-layer mapping (Leaflet construct → MapLibre)

| Current Leaflet usage (evidence) | MapLibre / Atlas2 equivalent |
|---|---|
| `TileLayer` XYZ (`EA:354`) | raster source + raster layer |
| `L.tileLayer.wms` (`EA:85`) | custom WMS protocol or XYZ→WMS proxy (**R2**) |
| `Marker` + CDN `L.icon` (`EA:46,359`) | GeoJSON circle/symbol layer; avoid CDN icon dependency; self-host any sprite |
| `GeoJSON` field polygons (`EA:370`) | GeoJSON source + fill/line layers |
| Raster `TileLayer` NDVI (`EA:376`) | raster source with tile template + `raster-opacity` |
| `Popup` (`EA:360-366,372`) | MapLibre `Popup` built via DOM/text (sanitize; reuse `escapePopupHtml` rule) |
| `useMapEvents('click')` (`EA:75-78`) | map `click` + `queryRenderedFeatures` through adapter `pick` |
| `map.zoomIn/zoomOut/flyTo/fitBounds` (`EA:118-119`; `Explorer.tsx:111`) | adapter `setView/flyTo/fitBounds` |
| `L.layerGroup` polyline/circles (`PlumeMap.tsx:57-75`) | **not migrated** (Plume stays Leaflet) |
| `L.markerClusterGroup` (`GlobalSensorMap.tsx:116`) | MapLibre GeoJSON `cluster` for **new** Atlas2 point layers only |
| Imperative `L.divIcon` HTML markers | symbol layer or HTML markers; prefer data-driven circles for scale |

---

## 6. Migration waves & gates

### Wave 0 — Foundation (W2 + orchestrator)

- Confirm/install `maplibre-gl` (already in working tree); add the Atlas2
  lazy chunk + route; add `maplibre-gl/dist/maplibre-gl.css` to the engine
  module only; extend `manualChunks` so MapLibre does not join the Leaflet
  `maps` chunk (`vite.config.ts:94-103`).
- Land `contracts/*`, `state/*`, `MapEngine` interface, `MapLibreEngine`
  skeleton, `MapStage`, catalog normalizer + 14-layer fixture test.
- **Gate:** `/atlas2` renders an empty MapLibre canvas with OSM basemap and
  attribution; normalizer tests pass; old build/tests untouched; bundle
  delta recorded by W8.

### Wave 1 — EnvironmentalAtlas parity (W2, with W3 tokens)

Implement in this order so each step is verifiable:

1. Basemaps (OSM + Esri Imagery) + basemap switch + custom zoom + attribution.
2. WMS adapter (SoilGrids + WorldCover) with opacity — de-risk **R2** early.
3. Field polygons + field list + popups.
4. Device/sensor points + popups (cluster optional; current Atlas does not
   cluster, so default to plain circles/markers for parity).
5. Field → observations → timeline → NDVI raster tiles + opacity + raster facts.
6. A/B difference panel (existing endpoint; render returned PNG or stats).
7. Click-to-inspect location; legend; panels; responsive layout.
8. `?field=` deep link + new URL params; loading/empty/error states.
9. Port the deep-link contract test to Atlas2 (new file
   `atlas2-deep-link.test.tsx`; **do not modify** the classic test).

**Gate:** §7 P0 checklist 21/21 verified in a warm environment; no page
errors; W8 parity Playwright passes.

### Wave 2 — Catalogue fulfilment (W2/W5)

Generic GeoJSON point renderer for `air-quality-openaq` and
`evidence-graph`; wire `/atlas/event-timeline` into `TimelineBar` + inspector;
Nominatim geocoder; viewport device loading via `/devices/locations/bounds`;
layer search/reorder; AOI draw/measure with W6 `geo-math`; optional spatial
queries. **Gate:** new layers show real data or honest empty states; no
dead toggles.

### Wave 3 — Explorer (separate charter, post-launch)

Only after Atlas2 is stable: migrate Explorer to the same adapter, preserving
`bboxForAoi/parseAoiParams/buildReadingsQuery` exports and their 13 tests
(`w5-map-filters.test.tsx:36`), the `?lat&lng&r` URL contract, Esri Dark
basemap, WMS, AOI rectangle, and field intersection. Do not bundle this into
the Atlas2 cutover.

### Wave 4 — Shared/embedded maps (only if justified)

Evaluate a shared `<AtlasPointMap>`/Leaflet adapter for hub pages; preserve
Agriculture's field-picking contract. No rewrite without a measured problem
(the 2026-12-24 evaluation found none at current scale).

---

## 7. Feature parity checklist vs current EnvironmentalAtlas

Verification codes: **UT** = unit/component test, **E2E** = W8 Playwright,
**LIVE** = manual read-only probe against warm local services. Full evidence
for each current behaviour is in ARCHITECTURE §11.1 and AUDIT §3.1.

| # | Current behaviour (file) | Atlas2 must | Verify |
|---|---|---|---|
| 1 | Loads 14 layers + 11 categories; loading + Retry (`EA:207-221,333-340`) | Same via `useCatalog` | UT+E2E |
| 2 | Category chips with counts; filter list only (`EA:399-405`) | Preserve filter/map separation | UT+E2E |
| 3 | Eye toggle + opacity for non-basemap layers (`EA:408-436`) | Tree → adapter visibility/opacity | UT |
| 4 | Street/Satellite segmented switch (`EA:458-467`) | Basemap control | E2E |
| 5 | OSM + Esri Imagery tiles + attribution (`registry:2-3`) | MapLibre raster sources | E2E/LIVE |
| 6 | SoilGrids + WorldCover WMS + opacity (`EA:82-90,355-357`) | WMS protocol/proxy | E2E/LIVE |
| 7 | Sensor markers + popup name/status/latest (`EA:358-368`) | GeoJSON points + popup | E2E |
| 8 | Field polygons + escaped popup + field list (`EA:369-374,441-456`) | Fill/line + inspector/list | E2E |
| 9 | Select field → observations list mean/coverage/date (`EA:244-250,530-542`) | Same contract | UT+E2E |
| 10 | Date scrubber on true observation dates (`EA:128-170`) | W7 TimelineBar | UT/E2E |
| 11 | Select obs → NDVI XYZ tiles + opacity (`EA:375-377`) | Raster source template | E2E/LIVE |
| 12 | Raster facts size/coverage/mean/date/provider (`EA:544-558`) | RasterFeature inspector | E2E |
| 13 | A/B compare → stats + diff PNG + method/disclaimer (`EA:562-601`) | Compare panel, same endpoint | E2E/LIVE |
| 14 | Click map → lat/lng readout + clear (`EA:75-78,512-521`) | Adapter pick + inspector | E2E |
| 15 | Custom zoom +/− (`EA:114-122`) | Nav controls | E2E |
| 16 | Legend for visible layers (`EA:48-73,482-487`) | Legend from registry | UT/E2E |
| 17 | `#/atlas?field=` deep link selects correct (incl. non-first) field (`EA:253-262`; 3 tests) | `/atlas2?field=` same; classic route untouched | UT+E2E |
| 18 | Honest empty fields/obs/raster; failures don't fabricate (`EA:445,533`) | Empty/error states + notes | UT/E2E |
| 19 | Responsive map + 360 px inspector; stacks on small widths (`EA:343-345,499-501`) | Responsive workspace | E2E |
| 20 | Attribution control (`EA:352`) | MapLibre attribution | E2E |
| 21 | Old `/atlas` + all existing tests stay green | No edits to old page/tests | full suite |

**Catalogue-promise gaps that are NOT regressions but should close in Wave 2:**
`air-quality-openaq`, `evidence-graph`, `weather-current` are `operational`
in the registry but unrendered today (AUDIT §4). Atlas2 must not claim parity
for them in Wave 1; it either ships their renderers in Wave 2 or labels them
clearly. The two `xyz` eye-toggle disconnect (AUDIT §4) should be fixed in the
new tree (basemap rows act as a radio, not independent visibility).

---

## 8. Data/API compatibility & backend asks

- **No Atlas API change is required for parity.** The 10 routes, DTOs, 204
  tile semantics and `rasterIdGuard` are reused as-is (AUDIT §5.1).
- **Tile URL base:** build tiles from the same API base as `api-client.ts:9`
  so a non-default `VITE_API_URL` works (current hard-coded `/api/...` at
  `EnvironmentalAtlas.tsx:376` is a latent deploy bug).
- **Backend asks (orchestrator/shared owners, not W1/W2 edits to server.js):**
  1. Split tile rate limiting from JSON routes (shared 120/min bucket,
     `atlas.js:9`) — MapLibre can issue more parallel tile requests than
     Leaflet; 429s currently surface as blank tiles (`atlas.js:166`).
  2. Allow immutable caching for observation tiles/previews despite global
     `no-store` (`security-headers.js:45`), with a security-header test update.
  3. Warm pern-ai after deploy and/or add a raster readiness/warm endpoint;
     pool psycopg connections; add tile/COG caching (W4; AUDIT §11).
  4. Keep Python tile zoom cap at 18 (`atlas/api.py:78`) and 204 contract.
- **Cold-start test strategy:** Playwright/CI must warm
  `/api/atlas/fields` + one metadata/tile call or mock the raster routes;
  documented cold behaviour is >30 s for fields/source-health and 44 s first
  call (AUDIT §11.1), which will exceed default test timeouts.

---

## 9. Test & QA migration

- **Keep all existing tests untouched and green** (20 targeted map tests
  re-run 20/20 by W1; AUDIT §13.1). They mock react-leaflet and validate
  state/contracts — they remain the regression net for classic pages.
- **New Atlas2 tests** mock `maplibre-gl` at the module boundary (same
  philosophy) and assert adapter calls, not pixels.
- **Contract fixture:** snapshot the live 14-layer/11-category response into
  `contracts/fixtures/catalog-14.json` as a **schema/contract fixture** (not
  observation data); add a test that fails if the registry ids/vizTypes drift.
- **Parity E2E (W8):** scripted flow on warm services comparing classic
  `/atlas` and `/atlas2` network sequences (layers, fields, observations,
  preview, tile z/x/y, difference), deep links, console/page errors, and
  screenshots; store under `atlas2-bench/**` and
  `.playwright-artifacts/atlas2/` per ledger W8.
- **Performance (W8):** measure first-map, catalog-to-interactive, first
  raster tile, pan/zoom tile throughput and memory with synthetic labelled
  point loads; compare against the W8 `PERFORMANCE_BUDGETS.md`. Record the
  current warm baseline W1 measured (metadata ~0.46 s, preview ~0.72 s,
  tiles ~0.39–0.51 s) and the documented cold >30 s/44 s.
- **Accessibility:** keyboard-only completion of layer toggle, field/obs
  selection, timeline, zoom and inspector; focus management; ARIA on the
  canvas container; reduced-motion; contrast (use the accessibility skill).

---

## 10. Risk register (migration)

Likelihood/Impact: H/M/L. Top 5 marked **★**.

| ID | Risk | L | I | Mitigation | Owner | Rollback / contingency |
|---|---|---|---|---|---|---|
| **R1 ★** | **Raster performance/caching/rate-limit:** cold fields/source-health >30 s (44 s first call); per-tile Python DB connect + rasterio open; no COG/overviews; global `no-store`; shared 120/min limiter; a 16-tile burst already takes ~3.5 s wall/p50 3.2 s through Node (W4 2026-12-31) and MapLibre fires more parallel tiles → blank/429 tiles and >30 s cold first paint | H | H | Loading/error/retry + tile queue/abort in adapter; warm-up; tile cache headers + separate tile limiter; Python pool + tile/COG cache (W4); progressive preview fallback; see `benchmarks/RASTER_COLD_WARM.md` | Orchestrator + W4 + W2 | Atlas2 keeps classic `/atlas` link; if raster unusable, hide raster layer behind explicit "load raster" and retain preview/stats; no data risk |
| **R2 ★** | **WMS parity gap:** MapLibre has no native WMS layer; SoilGrids + WorldCover are working P0 features | M | H | Spike custom `addProtocol` z/x/y→WMS BBOX (port `tiles.py:16-23` math); fallback backend XYZ→WMS proxy; last resort synchronized Leaflet WMS overlay | W2 + backend | Keep WMS layers off in Atlas2 until adapter verified; classic Atlas remains available |
| **R3 ★** | **Integration/parallel-worker drift:** maplibre uncommitted in a 235-entry tree; W6/W7 files/docs landing concurrently; App/package/server are orchestrator-only; possible contract churn (W6 geo-math line drift observed) | H | M | Contract freeze in ARCH §5; W1 docs as integration reference; orchestrator serializes installs/mounts; workers stay in owned paths; rebase before mount | Orchestrator | Route is additive; remove `/atlas2` mount + lazy chunk; no existing file changed by W1 |
| **R4 ★** | **Deep-link / truthfulness regression:** `#/atlas?field=` and honest empty/classification behaviour are contract-tested only with Leaflet mocked; new engine + store could change fetch order or drop states | M | H | Port deep-link tests to Atlas2; contract/selector tests; parity E2E; preserve backend classification; code review against AUDIT §13.4 | W2 + W8 | Keep `/atlas` as default; redirect switch only after 21/21 parity |
| **R5 ★** | **Two-engine bundle / React 19 wrapper risk:** no `react-map-gl`; maplibre + leaflet + markercluster + future deck may bloat chunks; MapLibre worker/CSP issues | M | M | Direct maplibre wrapper; dynamic import inside Atlas2 chunk; separate manual chunk; verify Vite worker bundling + CSP `worker-src blob:`; measure W8 | W2 + orchestrator | Unmount route; Leaflet pages unaffected (separate chunks) |
| R6 | Marker/popup/cluster parity + XSS: HTML divIcons and escaped popups today; MapLibre popups/cluster behaviour differs | M | M | DOM popups with textContent/escaping; data-driven circle layers; cluster only where needed; snapshot popups | W2/W5 | Use HTML markers; disable clustering for parity |
| R7 | External runtime dependencies/air-gap: OSM/Esri/cdnjs marker icons/Nominatim/Open-Meteo; MapLibre RTL Arabic labels absent | M | M | Self-host marker assets/sprites/glyphs; provider abstraction; add RTL plugin if Arabic map labels required; document network allow-list | W3 + orchestrator | Classic Leaflet has same external deps; no regression |
| R8 | State/contract divergence across 6 pages + new store; duplicated TS interfaces | M | M | Single contracts module; W7 types reused; normalizer/selectors; no second descriptor | W2 | Atlas2 isolated; old pages untouched |
| R9 | Backend spatial features slip: W6 spatial router/geo-math unwired; PostGIS absent; Atlas2 may design against unavailable endpoints | M | M | Launch parity uses existing endpoints only; spatial/AOI features capability-gated with client geo-math fallback; no PostGIS dependency | W6 + W2 | Hide spatial tools until `/spatial/capabilities` reports ready |
| R10 | Storage path drift to read-only original workspace + stale 13-line manifest for 29 files (only 8 distinct contents); deleting original breaks recorded paths unless remap holds; **k8s AI pod has no raster PVC and image `CMD` port 8000 ≠ Service/probe 8013** (W4 `RASTER_PIPELINE.md:41-59`) | M-H | M | Keep basename remap (`raster.py:51-79`); W4 re-base script + manifest; do not delete original workspace; orchestrator adds shared raster PVC + aligns AI port before any cluster rollout | W4 + orchestrator | Remap already serves files locally (W1 LIVE verified); Atlas2 raster layer stays field-scoped and can be disabled if storage unavailable |
| R11 | Route/nav confusion from orphan `Map.tsx` and multiple map entries (`/map`, `/maps-weather`, `/real-sensor-map`, `/global-sensors-v3`, `/plume-map`, `/atlas`, `/explorer`) | M | L | Orchestrator confirms orphan; nav/IA cleanup in W7; Atlas2 links to domain maps instead of duplicating | Orchestrator/W7 | No functional impact |
| R12 | Accessibility/mobile: WebGL canvas keyboard/screen-reader and touch parity vs Leaflet | M | M | Non-canvas alternatives for every action; keyboard map controls; ARIA; touch target/gesture testing (a11y skill + W8) | W7/W8 | Keep classic page for affected users during beta |
| R13 | WMS/XYZ coordinate-order or tile-misplacement bugs during port (the Python side already fixed a partial-tile offset, `tiles.py:71-82`) | L | M | Reuse tested tile math; Playwright visual check over known field extents; compare tile requests to classic | W2/W8 | Feature-flag WMS/raster layers |
| R14 | Rate-limit/security tests: changing `no-store` or limiter may break `security-middleware.test.js:38-41` or rate-limit suites | M | M | Add scoped exceptions + update tests in same orchestrator change; never weaken global API no-store | Backend owner | Revert header/limiter change; tiles still work uncached |

### Top 5 for the orchestrator (summary)

1. **R1 — raster cold-start/per-tile performance, `no-store`, and the shared
   120/min tile limiter** can make the new map look broken; needs warm-up,
   caching/limiter split and W4 raster work.
2. **R2 — WMS is not native to MapLibre**; SoilGrids/WorldCover parity needs a
   custom protocol or proxy and an early spike.
3. **R3 — concurrent-worker and ownership drift** around the uncommitted
   maplibre install, App/package/server edits and in-flight W6/W7 files.
4. **R4 — deep-link and honest-data regressions** hidden because all map
   tests mock the engine; require ported tests + Playwright parity.
5. **R5 — two-engine bundle/React-19 wrapper/CSP risk** without
   `react-map-gl`; mitigate with an isolated lazy chunk and direct adapter.

---

## 11. Rollback plan

- Atlas2 ships as an **additive route + additive `components/atlas2` tree**.
  Rollback = remove the `/atlas2` `<Route>` mount (or hide the nav entry);
  the classic `/atlas` and every other map route are untouched and remain the
  default. No database migration, no data migration, and no API contract
  change is required for rollback.
- Backend optimisations (cache headers, limiter split, pool, COG) are
  independently reversible and must be shipped separately from the frontend
  route so a frontend rollback does not revert raster fixes.
- Keep the `maplibre-gl` dependency in `package.json` during beta even if the
  route is temporarily unmounted (unused dependency is harmless); removal is
  an orchestrator decision after the beta.

---

## 12. Open questions for orchestrator / W2

1. Is `/atlas2` a hidden beta route at W2 or immediately linked from nav?
2. WMS: custom `addProtocol` (no backend change) vs XYZ→WMS proxy (better
   caching) — recommend spike in Wave 1 step 2.
3. Should Atlas2 replace the Atlas nav item at W8 parity, or run beta for a
   cycle?
4. Confirm `pages/Map.tsx` orphan status and removal ownership.
5. Confirm W4 will deliver COG/pre-tiling vs only cache headers + warm-up for
   launch; and whether W5 deck.gl is in scope for launch or post-launch.
6. Confirm the tile rate-limit budget and cache TTL policy with security
   (immutable observation ids make long caching safe; preview is content
   derived from the same immutable file).
