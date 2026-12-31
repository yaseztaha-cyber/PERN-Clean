# Atlas 2.0 — Target Architecture & Contracts

Owner: W1 Geospatial Architect & Integration Lead
Date: 2026-12-31
Status: **PROPOSED** for orchestrator + W2–W8 execution. This document changes
**no code**. Current-state evidence and file:line citations live in
[`AUDIT_AND_BASELINE.md`](./AUDIT_AND_BASELINE.md); backend spatial detail
lives in W6's [`SPATIAL_SERVICES.md`](./SPATIAL_SERVICES.md).

Evidence convention: **VERIFIED** = current code (cited in the audit);
**PROPOSED** = target design. W2 owns `pern-frontend/src/components/atlas2/**`
and `pages/Atlas2.tsx`; W7 owns the `workspace/**` presentational kit; W6 owns
`services/geo-math.js` + proposed spatial routes; W4 owns raster/COG; W5 owns
`viz/**`; W8 owns benchmarks/QA. `App.tsx`, `package.json`/lockfile,
`server.js`, existing migrations and existing map pages are
**orchestrator-only** (`ATLAS_2_EXECUTION.md:33-35`).

---

## 1. Goals, non-goals, principles

### 1.1 Goals

1. A professional full-screen geospatial workspace at a **new `/atlas2`
   route** with a layer tree, map-first canvas, inspector, timeline,
   search/geocoding, AOI tools and comparison — reaching parity with the
   current Environmental Atlas before any cutover.
2. **MapLibre GL JS as the primary engine for Atlas 2.0**, behind an
   engine-neutral contract, while **all existing Leaflet maps keep working
   untouched** (Agriculture embeds, Maps & Weather hub tabs, `/map`,
   `/real-sensor-map`, `/global-sensors-v3`, `/plume-map`, Explorer).
3. One shared layer/feature/timeline contract that is a **superset of the
   existing `/api/atlas/layers` v1 shape**, so the current catalogue feeds
   Atlas2 without a forced backend release.
4. Preserve the project's truthfulness rules: no invented coordinates,
   observations, extents, scores or provenance; explicit empty/unknown
   states; verifiable events vs candidate anomalies vs satellite
   observations stay distinct (mirrors
   `map-layer-registry.js:47-56` and W7 `types.ts:116-131`).
5. Make the slow raster path usable (loading/error/retry, caching strategy,
   progressive enhancement) without changing its data semantics.

### 1.2 Non-goals for W1–W3

- No big-bang rewrite of the six existing map pages or Agriculture's maps.
- No PostGIS dependency for launch (the system must work on plain columns +
  `geo-math`; PostGIS is an opt-in later phase per W6-DOC §2.6).
- No new raster store, no replacing the GeoTIFF/`pern-ai` pipeline before W4.
- No fake/mock observations shipped as real; any performance fixture must be
  labelled synthetic (ledger rule, `ATLAS_2_EXECUTION.md:49`).
- No commits, installs, server/DB changes by W1.

### 1.3 Principles

- **Strangler fig, route-level isolation.** New work lives under
  `/atlas2` + `components/atlas2/**`; the old `/atlas` remains the default
  until the parity gate (§11) passes.
- **Contract first, engine second.** Components and state speak descriptors;
  the map engine is a swappable adapter. This honours the rollback advice in
  `docs/maps/MAP_ENGINE_EVALUATION.md:73-79`.
- **One source of truth per concern:** server catalogue DTO vs client runtime
  layer state vs engine render model are separate (§5).
- **Reuse before add:** reuse `/api/atlas/*`, `/api/environmental/*`,
  `/api/devices/locations/*`, W6 `geo-math`, W7 workspace components, and the
  existing bbox/coordinate conventions. Do not introduce a third bbox format
  (W6-DOC `SPATIAL_SERVICES.md:92`).
- **Coordinates at the boundary:** APIs/GeoJSON use `[lng, lat]`; human
  readouts and local component state may use `{lat,lng}`; conversion happens
  in the API/engine adapters (matches W7 `format.ts:4-8`).
- **Every map action has a non-canvas equivalent** (layer list, field list,
  coordinate form, timeline buttons) for accessibility and testability.

---

## 2. Constraints the design must respect

| Constraint | Value | Source |
|---|---|---|
| Frontend framework | React 19.2 + react-router 7 (HashRouter), Vite, no path alias (`@/` absent) | VERIFIED `package.json`, `vite.config.ts`, `App.tsx:244` |
| Map engines present | Leaflet 1.9.4 + react-leaflet 5 + markercluster; **maplibre-gl 5.24.2 installed but unused**; no react-map-gl | AUDIT §2.1 |
| Catalogue | 14 static layers / 11 categories; v1 DTO fields fixed | AUDIT §4 |
| Atlas API | 10 routes; shared 120 req/min limiter; tile 60 s, preview 120 s, diff 180 s; tile 204 semantics | AUDIT §5.1 |
| Raster | 29 plain GeoTIFFs (~94 MiB), no COG/overviews; per-tile Python DB connect + rasterio open; `no-store` headers | AUDIT §6, §11 |
| DB | No PostGIS/GiST; ~1,933 `external_readings`; 2 fields; btree-only; DB isolation guard | AUDIT §8 |
| Backend geo math | W6 `geo-math.js` pure module landed but unwired; four older haversine copies | AUDIT §10 |
| Workspace UI kit | W7 `workspace/{types,format,LayerTree,FeatureInspector,TimelineBar,AoiTools}.tsx` already present | VERIFIED file tree |
| Ownership | W2 owns `components/atlas2/**` + `pages/Atlas2.tsx`; W1 docs only; App/package/server orchestrator-only | ledger `:33-41` |
| Test style | Map engines are fully mocked in jsdom; real rendering verified only by Playwright | AUDIT §13 |

---

## 3. Target logical architecture

```
┌──────────────────────────── Browser ────────────────────────────┐
│  HashRouter  /atlas2  →  pages/Atlas2.tsx (W2 container)        │
│                                                                 │
│  ┌─────────────── Atlas2Workspace (composition) ──────────────┐  │
│  │ TopBar/Search · Toolbar(AoiTools) · LayerTree(W7)         │  │
│  │ MapStage (engine host) · TimelineBar(W7)                  │  │
│  │ FeatureInspector(W7) · ComparePanel · Toasts/Status       │  │
│  └───────┬───────────────────────────┬────────────────────────┘  │
│          │ useAtlasWorkspace (store) │                            │
│          ▼                           ▼                            │
│  atlas2/state (reducer+context)  atlas2/hooks (data/URL)         │
│   catalog · layers · view ·       useCatalog · useFields         │
│   selection · aoi · timeline ·    useObservations · useRaster    │
│   compare · ui · status           useEventTimeline · useSpatial  │
│          │                           │                            │
│          ▼                           ▼                            │
│  atlas2/contracts (types+normalizers+selectors)                  │
│          │                                                        │
│          ▼                                                        │
│  atlas2/engine/MapEngine interface                                │
│   ├─ maplibre/MapLibreEngine (PRIMARY, W2)                        │
│   │    ├─ style builder (raster/geojson layers; W3 tokens)       │
│   │    ├─ WMS protocol adapter (custom addProtocol / proxy)       │
│   │    ├─ cluster/heat/viz (W5)                                   │
│   │    └─ popups/markers (safe DOM)                               │
│   └─ leaflet/LeafletEngine (OPTIONAL later adapter; not required) │
│                                                                 │
│  Existing pages stay on direct react-leaflet (unchanged).        │
└──────────────────────────────┬──────────────────────────────────┘
                               │ /api (same origin; Vite proxy :3101)
┌──────────────────────────────▼──────────────────────────────────┐
│ Express :3101                                                    │
│  /api/atlas (10 routes, unchanged)  /api/environmental           │
│  /api/devices/locations/*          /api/agriculture/*            │
│  /api/v3/wind|virtual-sensors      /api/atlas/spatial (W6 prop.) │
│  security no-store · rate limiter · apiCache                     │
└──────┬───────────────────────────────────┬───────────────────────┘
       │ HTTP                               │ pg (plain columns/jsonb)
┌──────▼─────────┐                  ┌───────▼────────────────────┐
│ pern-ai :8013  │                  │ PostgreSQL pern_clean_dev   │
│ atlas/api.py   │                  │ (no PostGIS; optional 0006/7)│
│ rasterio tiles │                  └─────────────────────────────┘
│ /preview/diff  │
│ storage/satellite/*.tif (29) │
└────────────────┘
```

The Atlas2 page is a **container**: it owns side effects and maps server DTOs
into the W7 presentational components. W7 components remain engine-agnostic
and fetch-free exactly as their header states
(VERIFIED `workspace/types.ts:1-15`).

---

## 4. Engine strategy

### 4.1 MapLibre-primary for `/atlas2`

- Use `maplibre-gl` **directly** (already installed at 5.24.2; no
  `react-map-gl`). Build a thin React host component that creates one
  `MapLibreEngine` instance in a `useEffect`, calls `map.remove()` on unmount,
  and never lets React own map children (imperative engine, declarative
  descriptors — same conceptual split as the current `WmsOverlay`/
  `TrajectoryLayer` imperative Leaflet components).
- Initial Atlas2 styles are **raster-first**: raster sources for XYZ
  basemaps and Atlas raster tiles, GeoJSON sources for fields/points/events.
  This gives parity without requiring vector tiles or a style server. W3
  owns the visual style spec/tokens (`docs/atlas2/CARTOGRAPHY_GUIDELINES.md`,
  not yet landed).
- MapLibre's WebGL canvas handles large point sets and native clustering;
  W5 may add deck.gl layers **inside** the MapLibre canvas via
  `@deck.gl/mapbox`-style interleaving only if the orchestrator installs the
  dependency (ledger W5 rule: no new deps unless installed by orchestrator).

### 4.2 Leaflet preserved, not migrated in place

- Do **not** modify the six existing pages, `GlobalSensorMap`, or
  Agriculture's two maps. They continue to import `react-leaflet` and the
  existing `maps` chunk.
- The `MapEngine` interface is engine-neutral so a future `LeafletEngine`
  could render the same descriptors (useful as a fallback or for embedded
  mini-maps), but building it is **not required for Atlas2 parity** and should
  not be scheduled in W2 unless the orchestrator requests it.
- Embedded maps (Agriculture field picker, hub tabs) keep Leaflet until a
  separate charter; Atlas2 deep-links to them and they deep-link to Atlas2.

### 4.3 Coexistence/bundle

- Two engines will coexist in the built app during migration. Keep MapLibre
  inside the Atlas2 lazy chunk (dynamic `import('maplibre-gl')` inside the
  engine module) so users on old routes do not download it. Extend
  `manualChunks` (orchestrator edit to `vite.config.ts:94-103`) to split
  `maplibre`/`atlas2` separately from the existing `maps` Leaflet chunk.
- MapLibre ships its own CSS (`maplibre-gl/dist/maplibre-gl.css`, present in
  node_modules); import it only from the Atlas2 engine module.

---

## 5. Contract design (the shared layer descriptor)

Three distinct types prevent the current page-level interface duplication
(`EnvironmentalAtlas.tsx:30-44` vs `Explorer.tsx:31-41`):

```
AtlasLayerDTO  ──normalizeCatalogLayer()──►  LayerDescriptor (engine contract)
                                                      │
LayerRuntimeState (visible/opacity/order) ────────────┤
                                                      ▼
                              engine.upsertLayer(descriptor, runtime)
                                                      │
                              W7 LayerGroupDescriptor[] (tree view model)
```

### 5.1 `AtlasLayerDTO` — wire contract (unchanged v1)

The exact object returned by `GET /api/atlas/layers`
(VERIFIED `map-layer-registry.js:1-16`). Atlas2 must accept every existing
field and must not require new backend fields.

### 5.2 `LayerDescriptor` — engine-neutral render contract (PROPOSED)

```ts
// pern-frontend/src/components/atlas2/contracts/layer-descriptor.ts (PROPOSED path)
import type { LayerKind, LayerStatus } from '../workspace/types';

export type SourceKind =
  | 'xyz' | 'wms' | 'geojson-url' | 'geojson-inline'
  | 'raster-tiles' | 'image' | 'vector' | 'none';

export interface LayerSource {
  kind: SourceKind;
  /** XYZ / raster-tile URL template; may contain {z}/{x}/{y} and {id}. */
  tiles?: string[];
  /** WMS base + layers (engine adapter builds the WMS request). */
  wms?: { url: string; layers: string; version?: string; format?: string };
  /** GeoJSON endpoint (same-origin /api...) or inline FeatureCollection. */
  url?: string;
  data?: unknown;
  /** Tile size for raster sources (default 256). */
  tileSize?: number;
  minZoom?: number;
  maxZoom?: number;          // Python tile guard rejects z>18 (atlas/api.py:78)
  attribution?: string;
}

export interface RenderHints {
  /** Point rendering strategy. */
  point?: 'marker' | 'circle' | 'cluster' | 'heatmap';
  clusterRadius?: number;
  /** Field/polygon styling tokens (W3 supplies values). */
  color?: string;
  fillOpacity?: number;
  weight?: number;
  /** Raster/overlay default opacity 0..1. */
  opacity?: number;
  /** Pane/ordering hint; basemaps are always bottom. */
  slot?: 'basemap' | 'overlay' | 'data' | 'annotation';
  /** Feature id + geometry path for generic GeoJSON sources. */
  featureIdKey?: string;
  /** Popup/inspector feature kind mapping (W7 FeatureKind). */
  featureKind?: 'station' | 'raster' | 'aoi' | 'event';
}

export interface LayerDescriptor {
  /** Stable registry id, e.g. 'ndvi-raster'. */
  id: string;
  name: string;
  category: string;
  provider: string | null;
  /** Existing v1 vocabulary is preserved; W7 LayerKind is a superset. */
  vizType: string;
  kind: LayerKind;                 // normalized kind for tree/engine
  status: LayerStatus;
  coverage?: string | null;
  resolution?: string | null;
  updateFreq?: string | null;
  units?: string | null;
  attribution?: string | null;
  requiresCredentials?: string[];
  legend?: AtlasLegend | null;
  defaultVisible: boolean;
  /** Declarative source; absent for catalogue-only/not_configured layers. */
  source?: LayerSource;
  /** Endpoint the data source is loaded from (for geojson-url). */
  endpoint?: string | null;
  render?: RenderHints;
  /** True when Atlas2 has a working renderer; false = catalogue-only row. */
  supported: boolean;
  /** Why unsupported, shown in the layer row tooltip (never hidden). */
  unsupportedReason?: 'not_configured' | 'credentials_required' | 'no_renderer' | string;
  /** Original DTO retained for inspector/debug without re-fetching. */
  raw: AtlasLayerDTO;
}
```

Compatibility rules:

1. `id/name/category/provider/vizType/status/...` keep their v1 names and
   values; the normalizer never renames registry ids (deep links and tests
   depend on `agriculture-fields`, `ndvi-raster`, `base-street`,
   `base-satellite`, `sensors-live`).
2. `kind` maps the existing `vizType` 1:1 for the seven current values
   (`xyz,wms,geojson-points,geojson-polygons,raster-image,geotiff`), and adds
   `event/aoi/annotation` for Atlas2-only layers (W7 already declares this
   union, `workspace/types.ts:63-73`).
3. `supported` is computed, not assumed. Initial mapping:

   | Registry id | `source.kind` | `supported` in Atlas2 P0 |
   |---|---|---|
   | `base-street`, `base-satellite` | `xyz` | yes |
   | `soil-properties`, `land-cover` | `wms` | yes (via WMS adapter, §7.3) |
   | `sensors-live` | `geojson-url` (`/devices/locations/all` → GeoJSON) | yes |
   | `agriculture-fields` | `geojson-url` (`/atlas/fields`) | yes |
   | `ndvi-raster` | `raster-tiles` (URL built from selected obs) | yes after field+obs selection |
   | `air-quality-openaq` | `geojson-url` (`/environmental/readings?source=openaq`) | **new P1 generic renderer** |
   | `evidence-graph` | `geojson-url` (`/environmental/events`) | **new P1** (or event-timeline feed) |
   | `weather-current` | none/derived grid | P2 (no point endpoint matches; do not fake points) |
   | `wildfire-firms`, `sentinel2-ndvi`, `water-*` | none | no until creds/endpoint exist; row stays honest |

4. The normalizer is a pure function and gets a contract test against a
   checked-in **catalogue fixture** copied from the live 14-layer response
   (a schema fixture, not observation data; label it as a contract fixture).

### 5.3 Runtime layer state (client only)

```ts
interface LayerRuntimeState {
  visible: boolean;
  opacity: number;          // 0..1
  order: number;
  /** For data layers: loading/error + last updated + feature count. */
  loadState?: 'idle' | 'loading' | 'ready' | 'error' | 'empty';
  error?: string | null;
  count?: number | null;
}
type LayerStateMap = Record<string, LayerRuntimeState>;
```

This maps directly onto W7 `LayerItemDescriptor`
(`workspace/types.ts:86-100`); the page selector builds
`LayerGroupDescriptor[]` grouped by `category` and preserves the existing
rule that **category chips filter the tree list only, never the map**
(regression guard from `FILTER_AUDIT.md:68-70`).

### 5.4 Feature & timeline contracts

- Inspector selection uses W7's `SelectedFeature` union
  (`workspace/types.ts:229`) and `Provenance` (`:139-164`). Engine hit
  results and API rows are mapped in one `feature-mappers.ts` (PROPOSED):
  - device/sensor row → `StationFeature` (status, readings, coordinates);
  - field GeoJSON → `AoiFeature { origin:'registered_field', fieldId, … }`;
  - raster observation → `RasterFeature` (stats/extent from preview/metadata);
  - event-timeline entry → `EventFeature` carrying `classification`
    (`verifiable|candidate|satellite_observation`) exactly as backend emits
    (`map-layer-registry.js:95-145`).
- Timeline uses W7 `TemporalExtent`/`AvailablePeriod`
  (`types.ts:239-262`). Extents come from **real** arrays only: field
  observations (`observed_at`), event-timeline entries, and acquisitions;
  `computeTimeDomain` already returns `null` when no dated item exists
  (`format.ts:117-136`) — the UI must show the honest empty state, never a
  synthetic "last 30 days" axis.

---

## 6. State architecture

No new state library is installed (orchestrator-only installs; none present
beyond React). PROPOSED: a single `useReducer` store + Context, with
persistence/URL effects in hooks.

```
atlas2/state/
  atlas-reducer.ts        # pure reducer + action union
  atlas-context.tsx       # provider + useAtlasWorkspace()
  atlas-selectors.ts      # catalog→groups, visible layers, selected feature
  atlas-url.ts            # parse/serialize /atlas2 query (HashRouter search)
```

### 6.1 State slices

```ts
interface AtlasWorkspaceState {
  catalog: { dto: AtlasLayerDTO[]; status: 'loading'|'ready'|'error'; error?: string };
  layers: LayerStateMap;
  basemapId: 'base-street' | 'base-satellite' | string;
  view: { center: [number, number]; zoom: number; bearing?: number; pitch?: number };
  fields: { items: FieldDTO[]; status: AsyncStatus; selectedId: string | null };
  observations: { items: ObservationDTO[]; selectedId: string | null; status: AsyncStatus };
  raster: { preview?: RasterPreviewDTO; status: AsyncStatus };
  compare: { a: string | null; b: string | null; result?: DiffDTO; status: AsyncStatus };
  events: { entries: TimelineEntry[]; summary?: TimelineSummary; notes: string[]; status: AsyncStatus };
  readings: { items: ReadingDTO[]; bbox?: BBox; status: AsyncStatus };
  selection: SelectedFeature | null;
  aoi: { geometry?: GeoJSON.Geometry; draft?: boolean; tool: AtlasToolId };
  timeline: { range?: { start: string; end: string }; periodId?: string };
  ui: { layerTreeOpen: boolean; inspectorOpen: boolean; activeTab?: string };
}
```

### 6.2 URL state (shareable, backward compatible)

`/atlas2` query parameters (all optional; HashRouter):

| Param | Meaning | Notes |
|---|---|---|
| `field` | selected field id | **same name as legacy `#/atlas?field=`** so existing links can be redirected/handled |
| `obs` | selected observation id | new |
| `lat`,`lng`,`z` | center/zoom | validated with the same range + Null-Island rules as `parseAoiParams` (`Explorer.tsx:59-73`) |
| `basemap` | basemap layer id | `base-street`/`base-satellite` |
| `layers` | comma list of visible layer ids | whitelist against catalog; unknown ids ignored |
| `aoi` | encoded geometry or `field:<id>` | PROPOSED; keep URL short (bbox/point preferred) |

- Read once on mount (like Explorer's `initialAoi`, `Explorer.tsx:149`) and
  write with `replace` on view/selection changes (like `:194-201`) to avoid
  history spam.
- Legacy `#/atlas?field=…` continues to work on the old page. When the
  orchestrator switches nav to Atlas2, add a **route-level redirect**
  `/atlas → /atlas2` that preserves `?field=` (or keep both routes and add an
  "Open in Atlas 2" link during the trial). App.tsx edits are orchestrator-only.

### 6.3 Data hooks (side effects outside the reducer)

```
hooks/useCatalog.ts          GET /atlas/layers (+categories)
hooks/useFields.ts           GET /atlas/fields
hooks/useFieldObservations.ts GET /atlas/fields/:id/observations
hooks/useRasterPreview.ts    GET /atlas/raster/:id/preview (only if stats needed)
hooks/useRasterTiles.ts      builds tile descriptor; no fetch (engine loads tiles)
hooks/useRasterDifference.ts GET /atlas/raster/difference
hooks/useEventTimeline.ts    GET /atlas/event-timeline
hooks/useEnvironmentalPoints.ts GET /environmental/readings|events (bbox/source)
hooks/useDeviceLocations.ts  GET /devices/locations/all (or /bounds at scale)
hooks/useSpatialQuery.ts     POST /atlas/spatial/* (W6; capability-gated)
hooks/useUrlSync.ts          ↔ useSearchParams
```

Hooks own fetch cancellation, race protection (request ids /
`AbortController`), and map failures to `AsyncStatus` + honest messages —
mirroring the current try/catch-and-empty-array pattern but without silently
swallowing errors in the UI (the current Atlas catches and sets `[]`,
`EnvironmentalAtlas.tsx:227,236,249`; Atlas2 should retain the empty state
but surface a retryable error where the endpoint failed, matching the
catalog's existing Retry pattern `:334-339`).

---

## 7. Engine adapter contract

### 7.1 Interface (PROPOSED)

```ts
// engine/MapEngine.ts
export interface MapEngineHandlers {
  onPick?: (p: { lat: number; lng: number; features: EngineFeatureHit[] }) => void;
  onMove?: (v: { center: [number, number]; zoom: number; bbox: BBox }) => void;
  onReady?: () => void;
  onError?: (e: Error) => void;
}

export interface MapEngine {
  readonly kind: 'maplibre' | 'leaflet';
  mount(container: HTMLElement, initial: MapViewState): void;
  destroy(): void;
  resize(): void;
  setView(center: [number, number], zoom?: number): void;
  flyTo(center: [number, number], zoom?: number): void;
  fitBounds(bbox: BBox, opts?: { padding?: number; duration?: number }): void;
  getView(): MapViewState;
  /** Basemap is a special layer slot; only one active. */
  setBasemap(descriptor: LayerDescriptor, runtime: LayerRuntimeState): Promise<void>;
  /** Idempotent: create or update the engine layer + its source. */
  upsertLayer(descriptor: LayerDescriptor, runtime: LayerRuntimeState): Promise<void>;
  removeLayer(id: string): void;
  setVisibility(id: string, visible: boolean): void;
  setOpacity(id: string, opacity: number): void;
  reorder(orderedIds: string[]): void;
  /** Replace inline/url GeoJSON data for a data layer. */
  setData(id: string, data: unknown): void;
  /** Screen point → features across queryable layers (for inspector). */
  pick(screenPoint: { x: number; y: number }): EngineFeatureHit[];
  /** Coordinate → screen for custom overlays. */
  project(lngLat: [number, number]): { x: number; y: number } | null;
  /** Optional export; unsupported engines reject. */
  capturePng?(): Promise<Blob>;
}
```

React never instantiates layers directly; the `MapStage` component subscribes
to descriptor+state changes and diffs them into adapter calls (the same
declarative reconciliation react-leaflet performs today).

### 7.2 MapLibre mapping

| Descriptor source | MapLibre implementation |
|---|---|
| `xyz` basemap | raster source `tiles`, `tileSize:256`, raster layer in `basemap` slot |
| `raster-tiles` (NDVI) | raster source with the existing `/api/atlas/raster/:obs/tile/{z}/{x}/{y}` template; raster layer `paint.raster-opacity` |
| `geojson-url` points | GeoJSON source + circle layer; optional symbol layer; clustering via source `cluster:true` (replaces markercluster for new layers) |
| `geojson-url` polygons | GeoJSON source + fill + line layers (field amber `#f59e0b` family to match current `fieldStyle`, `EnvironmentalAtlas.tsx:299`) |
| `geojson-inline` (AOI/draw) | GeoJSON source + fill/line/circle |
| heatmap hint | MapLibre heatmap layer (W5 may replace with deck) |
| popups | MapLibre `Popup` with **textContent/DOM construction**, never unescaped HTML (XSS rule from `escapePopupHtml`, `GlobalSensorMap.tsx:41-43`) |

### 7.3 WMS handling (the one non-drop-in source)

MapLibre has no `L.tileLayer.wms` equivalent. PROPOSED options, in order:

1. **Custom tile protocol in the MapLibre engine** (`maplibre.addProtocol('wms', …)`):
   given z/x/y compute the Web-Mercator bbox (reuse the exact math already in
   `pern-ai/app/atlas/tiles.py:16-23`, ported to TS or shared via a tiny
   util), build the WMS `BBOX/WIDTH/HEIGHT/SRS/VERSION/LAYERS/TRANSPARENT`
   request, fetch the image and return it as a blob/data URL. This keeps
   SoilGrids + WorldCover working with no backend change.
2. **Backend XYZ→WMS proxy** (orchestrator/backend-owned): an Express route
   that translates XYZ to WMS; better caching/control but new server surface.
3. As a **temporary parity fallback**, render WMS via a synchronized Leaflet
   overlay inside Atlas2 — explicitly discouraged (two maps to sync).

W2 should spike option 1 first; it is the main engine-parity risk
(`MAP_ENGINE_MIGRATION.md` R2).

### 7.4 Raster tile contract details the adapter must honour

- Tile endpoint returns **204 outside extent** (`atlas.js:161`;
  `atlas/api.py:81-82`). MapLibre treats error/empty tiles gracefully; the
  protocol/adapter must resolve 204 to an empty transparent image rather than
  rejecting (which MapLibre would log as tile errors).
- Python accepts z 0–18 only (`atlas/api.py:78`); set source `maxzoom:18`.
- Tile URL is same-origin absolute `/api/...`; if `VITE_API_URL` is an
  absolute host, the tile builder must prefix it (fixes the current hard-coded
  path caveat, AUDIT §1.3) — PROPOSED helper `atlasTileUrl(obsId)` using the
  same base resolution as `api-client.ts:9`.
- Opacity changes call `setPaintProperty('raster-opacity')` without reloading
  tiles (better than the current react-leaflet option behaviour).

---

## 8. Data-flow sequences

### 8.1 Initial load + deep link (parity with current Atlas)

1. `Atlas2` mounts `MapStage` (MapLibre) and fires `useCatalog`.
2. `GET /atlas/layers` → DTOs → `normalizeCatalogLayer` → descriptors;
   initial `LayerStateMap` from `defaultVisible` (same rule as
   `EnvironmentalAtlas.tsx:213-214`).
3. Basemap descriptor `base-street` applied; if `?basemap=` valid, override.
4. If `sensors-live` visible (default true), fetch
   `/devices/locations/all` and render clustered/circle points.
5. Parse `?field=` (and new `?obs/lat/lng/z/layers`); if `field`, ensure the
   fields request, select the field, open inspector + tree, and load
   observations — preserving the exact deep-link behaviour tested by
   `atlas-deep-link.test.tsx:66-90`.
6. If `?obs=` present, select it and mount the raster tile layer.

### 8.2 Toggle an operational point layer (new catalogue fulfilment)

1. Tree eye toggle → reducer `LAYER_TOGGLE` (visibility only; catalogue
   category stays independent).
2. `useEnvironmentalPoints` resolves the descriptor endpoint
   (`air-quality-openaq` → `/environmental/readings?source=openaq`;
   `evidence-graph` → `/environmental/events`) with a bbox derived from the
   current view (or no bbox for the first global load, capped by server limit).
3. Rows → GeoJSON features via a mapper that keeps `geo_scope`,
   `is_simulated`, provenance and coordinates; invalid/Null-Island rows are
   dropped using the shared validity rule (`map-layer-registry.js:63-70`).
4. Engine `upsertLayer`; tree row shows count + load/error state.

### 8.3 Field → observation → raster → inspector

Same business sequence as today (`EnvironmentalAtlas.tsx:244-271,491`):
select field → observations → select obs → mount raster tiles + fetch preview
**only for stats** (Atlas2 may skip `png_base64` entirely; the tile layer is
the visual). Clicking the map runs `engine.pick`; raster pixels are not
queryable client-side, so a raster click opens the raster feature/inspector
with metadata; numeric point sampling is a W6/W4 proposed endpoint
(`SPATIAL_SERVICES.md:766-798`).

### 8.4 Event timeline

`useEventTimeline` calls `/atlas/event-timeline` with optional
`source/variable/field_id/from/to/bbox`; map entries to W7 timeline periods
and `EventFeature`s. Candidate anomalies and FIRMS detections remain
`candidate`, never `verifiable` (backend already enforces this,
`map-layer-registry.js:94-126`).

### 8.5 AOI drawing + spatial query (P1)

W7 `AoiTools` emits a GeoJSON geometry → store `aoi` → optional
`POST /atlas/spatial/intersect` (W6) with capability gating; while the
spatial router is absent, the client can still do bbox + `geo-math` PIP over
already-loaded fields/points (W6 module is dependency-free and intended for
this). Results populate the inspector and a results layer.

---

## 9. Route proposal and orchestrator mount

W1 cannot edit `App.tsx`. PROPOSED orchestrator change (lazy import alongside
`App.tsx:28` and route alongside `:170`):

```tsx
// App.tsx (PROPOSED — orchestrator applies; W1 does not edit)
const Atlas2Page = lazy(() => import('./pages/Atlas2'));
// ...
<Route path="/atlas2" element={<Atlas2Page />} />
```

- `pages/Atlas2.tsx` is W2-owned and must be the container described here;
  it should render the W7 workspace components and the MapLibre stage.
- During trial, add a visible "Atlas 2.0 (beta)" link from the old Atlas
  header and a "Classic Atlas" link back; **do not** remove `/atlas`.
- After the §11 parity gate + W8 QA, orchestrator may point nav
  (`layouts/nav.ts:92`) at `/atlas2` and optionally redirect `/atlas`.
- The route must remain inside the existing `RequireAuth` nested tree
  (`App.tsx:162-223`) so auth/error-boundary/Suspense behaviour is identical.

---

## 10. Backend, raster and data evolution (coordination, not W1 edits)

These are PROPOSED and split across owners; listed so the frontend contract is
stable.

1. **Catalogue (no breaking change).** Keep `map-layer-registry.js` as the
   v1 source. If richer render hints are needed, add **optional** fields
   (`source`, `render`, `minZoom`) to registry entries — old clients ignore
   unknown keys. Do not move the catalogue to the DB unless an admin UI is
   chartered.
2. **Raster performance (W4 + orchestrator/shared backend):**
   - Python connection pooling (replace per-call `psycopg.connect`,
     `raster.py:286`) and a small raster dataset/handle cache;
   - tile/preview result caching and/or pre-tiled pyramids/COG with overviews;
   - stop the double band read in preview (`api.py:46-47`);
   - a scoped `Cache-Control: public, max-age=…, immutable` for
     `/raster/:id/tile/*` and `/preview` keyed by immutable observation id,
     via an exception to the global `no-store` (`security-headers.js:45`) —
     requires a security-header test update;
   - split the tile limiter from the JSON API limiter (`atlas.js:9`) so tile
     bursts do not exhaust catalogue/field quotas;
   - a documented warm-up call after deploy (the >30 s cold path, AUDIT §11).
3. **Spatial services (W6):** mount proposed `routes/atlas-spatial.js` at
   `/api/atlas/spatial` (intersect/buffer/pip/zonal/capabilities) and wire
   `geo-math.js`; follow `SPATIAL_SERVICES.md` contracts exactly.
4. **DB indexes (safe Phase A):** additive btree partial indexes from W6-DOC
   §2.3 (`0006_spatial_btree_indexes.sql`, orchestrator/migration owner).
   PostGIS Phase B stays opt-in and is **not** an Atlas2 launch dependency.
5. **Tile URL base:** frontend helper must honour `VITE_API_URL` (AUDIT §1.3).
6. **Storage drift:** new observations already write canonical
   `storage/satellite` absolute paths; the basename remap
   (`raster.py:51-79`) protects old rows. Do not delete the original workspace
   until `storage_path` values are re-based (PROPOSED W4 maintenance script).

---

## 11. Feature parity checklist vs current EnvironmentalAtlas

Legend: **P0** = must match before `/atlas2` replaces `/atlas`; **P1** =
catalogue-promise fulfilment / Atlas2 enhancement; **P2** = later.
"Current actual" describes what the old page really does (some catalogue
layers do not render — AUDIT §4).

### 11.1 P0 behavioural parity (the old page's real behaviour)

| # | Current capability (evidence) | Atlas2 requirement | Status target |
|---|---|---|---|
| P0-1 | Fetch `/atlas/layers` + categories; loading/error/retry (`EA:207-221,333-340`) | `useCatalog` + same states | Must |
| P0-2 | Catalogue list with category chips + per-category counts; chips filter list only (`EA:286,399-405`) | W7 `LayerTree` + selector; preserve filter semantics | Must |
| P0-3 | Eye toggle + opacity slider for non-basemap layers (`EA:408-436`) | Layer tree runtime state → adapter opacity/visibility | Must |
| P0-4 | Basemap Street/Satellite segmented switch (`EA:287-288,458-467`) | Basemap control bound to `base-street/base-satellite` | Must |
| P0-5 | OSM + Esri Imagery basemaps render with attribution (`registry:2-3`) | MapLibre raster sources + attribution control | Must |
| P0-6 | SoilGrids + ESA WorldCover WMS overlays with opacity (`EA:82-90,355-357`) | WMS protocol adapter (§7.3) | Must |
| P0-7 | Sensor markers from `/devices/locations/all` with name/status/latest popup (`EA:223-229,358-368`) | GeoJSON source + popup; same fields | Must |
| P0-8 | Field polygons + popup (name/id/crop/area) + field register list (`EA:369-374,441-456`) | GeoJSON fill/line + inspector + list | Must |
| P0-9 | Select field → load observations; observation list with mean/coverage/date (`EA:244-250,530-542`) | Same hook/contract → inspector + timeline | Must |
| P0-10 | Observation scrubber on true dates with stored count (`EA:128-170,489-493`) | W7 `TimelineBar` fed by observations | Must |
| P0-11 | Select obs → NDVI XYZ tile layer with opacity (`EA:375-377`) | MapLibre raster-tiles descriptor | Must |
| P0-12 | Raster facts: dimensions, coverage%, mean, observed date, provider (`EA:544-558`) | Preview/metadata → `RasterFeature` inspector | Must |
| P0-13 | A/B compare: select two obs → `/raster/difference` → stats + diff PNG + method/disclaimer (`EA:562-601`) | Compare panel using same endpoint; render PNG or overlay | Must |
| P0-14 | Click map → lat/lng inspector with 5-decimal readout + clear (`EA:75-78,284,512-521`) | Engine pick → location inspector | Must |
| P0-15 | Custom zoom in/out controls (`EA:114-122,472`) | MapLibre nav controls styled to design | Must |
| P0-16 | Legend card for visible gradient/categorical layers (`EA:48-73,482-487`) | Legend component driven by registry `legend` | Must |
| P0-17 | `#/atlas?field=<id>` deep link selects correct field + loads obs (`EA:204,253-262`; test 3 cases) | `/atlas2?field=` same semantics; port/extend test | Must |
| P0-18 | Empty/error honesty: no fields/obs/raster states; failed loads do not fabricate (`EA:445,533`) | Same empty states via W7/inspector | Must |
| P0-19 | Responsive: map + 360 px inspector, stacks on small screens; map min-height (`EA:343-345,499-501`) | Workspace responsive layout (W7/W8) | Must |
| P0-20 | Attribution control present (`EA:352`) | MapLibre attribution + required provider strings | Must |
| P0-21 | Existing `/atlas` route and all old tests remain green | No edits to old page; orchestrator mount only | Must |

### 11.2 P1 catalogue-promise fulfilment & workspace enhancements

| # | Capability | Source |
|---|---|---|
| P1-1 | Generic renderer for `air-quality-openaq` (`/environmental/readings?source=openaq`) | registry `:6`; AUDIT §4 |
| P1-2 | Generic renderer for `evidence-graph` (`/environmental/events`) with classification styling | registry `:15` |
| P1-3 | Surface `/atlas/event-timeline` (verifiable/candidate/satellite distinct) | `atlas.js:59-114` |
| P1-4 | Geocoder search (Nominatim) inside Atlas2, reusing Explorer's validated pattern | `Explorer.tsx:228-245` |
| P1-5 | Draw point/line/polygon/rectangle + distance/area measure (W7 `AoiTools`/`AtlasToolId`) | `workspace/types.ts:24-31`; W6 geo-math |
| P1-6 | Viewport-based device loading via `/devices/locations/bounds` | `devices.js:159` |
| P1-7 | Layer search (`q` already supported by API) and reorder | `atlas.js:34` |
| P1-8 | URL state for center/zoom/layers/basemap/obs | §6.2 |
| P1-9 | Spatial intersect/buffer/PIP/zonal via W6 endpoints when available | W6-DOC §3 |
| P1-10 | Map export/PNG, fullscreen, optional split compare | PROPOSED |
| P1-11 | Accessibility pass: keyboard map alternative, ARIA, focus, contrast, reduced motion | W8 + a11y skill |
| P1-12 | RTL/Arabic label plugin + mirrored controls | PROPOSED |

### 11.3 Explicitly **not** parity requirements

- Rendering `weather-current` as points: its declared endpoint is a wind
  forecast grid, not point data; Atlas2 should render wind as a field/vector
  layer (W5) or leave it catalogue-only rather than invent points.
- `wildfire-firms` / `sentinel2-ndvi` / `water-*`: remain disabled until
  credentials/endpoints exist; the layer row must say why (the current page
  already disables toggles for non-operational layers, `EA:411`).
- Matching Leaflet's exact DOM marker visuals pixel-for-pixel; visual
  parity is at the information/content level, cartography is W3's remit.

---

## 12. Testing architecture

1. **Contract/normalizer tests (W2):** feed the checked-in 14-layer fixture;
   assert every registry id maps, `supported` flags match §5.2, unknown
   fields pass through, and runtime state defaults match `defaultVisible`.
2. **Reducer/URL tests:** toggle/opacity/order, deep-link parse/serialize,
   Null-Island/range validation, race-safe data statuses.
3. **Engine adapter tests:** mock `maplibre-gl` the way current tests mock
   react-leaflet (`atlas-deep-link.test.tsx:11-28`); assert the right
   source/layer/paint calls for each descriptor kind and 204 tile handling.
4. **Feature/timeline mapper tests:** classification preservation,
   coordinate validity, provenance mapping, no fabricated extents.
5. **Component tests:** W7 `atlas2-workspace.test.tsx` plus container tests
   with mocked hooks/API.
6. **Parity E2E (W8):** Playwright script in `atlas2-bench/**` comparing
   `/atlas` vs `/atlas2` for the P0 flows (catalog count 14, category
   filtering keeps overlays, field deep link, obs→tiles request sequence,
   compare, inspector, no page errors) and recording tile timings against
   `docs/atlas2/PERFORMANCE_BUDGETS.md` (W8-owned).
7. **Do not modify** the existing map test files; if a shared helper is
   extracted, re-export from the old location so current imports keep
   passing (e.g. `Explorer.tsx` exports `bboxForAoi` used by
   `w5-map-filters.test.tsx:36`).

---

## 13. Phased delivery & definition of done

| Phase | Owner | Content | Exit criterion |
|---|---|---|---|
| W1 | W1 | Audit + this architecture + migration plan | 3 docs merged (this delivery) |
| Foundation | W2 + orchestrator | install confirm, `Atlas2.tsx`, engine adapter, contracts, store, URL, catalog/basemap/WMS/sensors/fields/rasters | P0-1…P0-21 working on `/atlas2` against live local services; unit tests green |
| Cartography | W3 | style tokens, legends, basemap/label/attribution design | guidelines doc + style spec consumed by W2 |
| Raster | W4 | raster pipeline doc + optional audit script; COG/cache recommendations | tile cold/warm path documented; cache proposal to orchestrator |
| Viz | W5 | clustering/heat/wind/deck evaluation + isolated `viz/**` | no engine contract break |
| Spatial | W6 | geo-math + spatial router + capabilities | spatial endpoints tested; Atlas2 hooks integrate |
| Workspace | W7 | LayerTree/Inspector/Timeline/AoiTools | presentational kit complete + tested (in flight) |
| Perf/QA | W8 | budgets, benchmarks, Playwright parity | parity checklist signed; no page errors; budgets met or exceptions documented |
| Integration | Orchestrator | App route mount, chunk config, installs, nav switch, backend header/limiter changes | `/atlas2` reachable; `/atlas` untouched; full suites green warm |

**Definition of done for cutover:** all P0 items verified in a warm
environment; deep-link test ported and passing; existing FE/BE/AI suites
green (or failures documented as pre-existing/cold-start); no fabricated data;
accessibility critical issues resolved; performance budget accepted;
rollback (remove route/nav switch) documented and tested.

---

## 14. Open decisions for the orchestrator

1. Confirm the uncommitted `maplibre-gl` addition (working tree already has
   5.24.2 + lockfile changes; AUDIT §2.1) and decide install/commit strategy
   given the 235-entry uncommitted tree.
2. Approve the `/atlas2` route mount and whether nav switches in W2 or after
   W8 parity.
3. Choose WMS strategy (custom protocol vs backend proxy) — affects W2/W4.
4. Approve scoped tile `Cache-Control` + separate tile rate limiter in the
   shared backend (security-header test must be updated).
5. Schedule W6 spatial router mount and W6/W4 coordination on raster
   sampling/caching.
6. Decide the fate of orphan `pages/Map.tsx` (keep/remove) after confirming
   no external links depend on its unmounted route.
7. Confirm PostGIS timing (launch without it; Phase A indexes only).
