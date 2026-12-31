# Map Engine Evaluation

Scope: Subagent 2 (Geospatial Engineering, Map Engine & Filter Reliability)
Date: 2026-12-24
Workspace: `D:\YASEZ_HOME\projects\PERN-Clean`

## Decision

**Keep Leaflet (react-leaflet) as the primary map engine. Do not migrate now.**

Rationale: the current PERN map surfaces are working on Leaflet, the team already has Leaflet-specific integrations (marker clustering, WMS overlays, GeoJSON, image overlays, raster tile layers), and the known problems were filter/state/rendering logic bugs — not engine limitations. A migration would add regression risk to deep links, overlays, and filter behavior without solving the reported defect.

## Current engine (evidence)

- Dependencies in use: `leaflet`, `react-leaflet`, `leaflet.markercluster` (seen in `GlobalSensorMap.tsx`, `RealSensorMap.tsx`, `EnvironmentalAtlas.tsx`, `Map.tsx`, `GlobalSensorsV3.tsx`).
- Patterns in use:
  - OSM/Esri XYZ basemaps (`TileLayer`).
  - WMS overlays via `L.tileLayer.wms` (Atlas).
  - GeoJSON polygons for fields (Atlas).
  - Raster preview as `ImageOverlay` and raster tiles via custom tile URL (Atlas).
  - Point markers + popups (all map pages).
  - Circle overlays for heat/status/radius (GlobalSensorMap, RealSensorMap, Map.tsx).
  - Marker clustering (`leaflet.markercluster`) in GlobalSensorMap.
  - Programmatic map events (`useMapEvents`) for location picking / pin drop.
- Real constraints observed: moderate point counts (devices + selected city/station points), WMS/XYZ/raster overlays, field polygons, no requirement for 3D, vector-tilt, or GPU-heavy million-point rendering.

## Comparison (PERN needs)

| Criterion | Leaflet (current) | MapLibre GL JS | OpenLayers | Evidence / PERN fit |
|---|---|---|---|---|
| Large point sets / clustering | Good with clustering plugin; DOM/SVG markers cost grows at very high counts | Very good (WebGL); native clustering patterns | Good; canvas/WebGL options | PERN currently moderate counts; markercluster already used. No evidence of engine-bound point overload. |
| GeoJSON / vector | Native GeoJSON layer support | Native vector/GeoJSON; strong styling | Strong GeoJSON/vector support | Leaflet already renders field polygons and markers adequately. |
| Rasters / XYZ | Native | Native | Native | All fine. |
| WMS / OGC | Supported (`L.tileLayer.wms`); simple and proven | Possible but less direct than Leaflet/OL for WMS-first flows | Strong OGC/WMS/WMS-T support | Atlas already uses Leaflet WMS successfully. OL would be strongest here; Leaflet is sufficient. |
| Satellite/NDVI/raster overlays | `ImageOverlay`/tile layers work | Raster sources work | Strong raster support | Atlas already uses image overlay + raster tiles. |
| Field polygons | GeoJSON layer works | Works | Works | Already implemented. |
| Time visualization | Manual (app state drives layers) | Manual | Manual | Engine-neutral; app/state problem. |
| Layer ordering / opacity | Manual but straightforward | Good style-layer control | Strong layer model | Atlas already manages visibility/opacity in React state. |
| Feature inspection | Popup/event handlers | Feature query APIs | Strong feature interaction APIs | Current popups/selection sufficient. |
| Responsiveness / performance | Fine for current scale; can degrade with many DOM markers | Better for large vector datasets (WebGL) | Good; more config | Current PERFEN surfaces are not GPU-bound; filter bugs dominated. |
| React/Vite integration | Mature via `react-leaflet` | Needs wrapper (`react-map-gl`/custom) | Needs wrapper/custom | react-leaflet already integrated. |
| Maintainability | High in this codebase (existing patterns) | Medium (migration cost) | Medium-low (heavier API) | Lowest-risk option. |
| Licensing | BSD-2-Clause | BSD-3-Clause | BSD-2-Clause | All permissive. |
| Bundle/complexity cost | Already paid | New dependency + migration | New dependency + migration | Migration cost not justified. |

## What would justify migration later

Migrate to **MapLibre GL JS** if PERN needs:
- tens/hundreds of thousands of interactive points without clustering compromises;
- vector tiles, 3D terrain/buildings, or style-expression-driven data visualization;
- GPU-accelerated animated layers at scale.

Migrate to **OpenLayers** if PERN needs:
- heavy OGC workflows (WMS-T, WMTS, WFS editing, complex projections) beyond current simple WMS overlays;
- advanced GIS editing/measurement workflows.

Neither condition is the current blocker.

## Architecture improvements (Leaflet stays)

1. **Filter contract rule (applied in this cycle):** catalogue/category filters must not alter active map render sets unless explicitly named "map filter". Visibility state is the render source of truth.
2. **Displayed-data rule (applied):** stats/charts/overlays must derive from the same filtered dataset the user sees.
3. **Deterministic overlays (applied):** no `Math.random()` for geospatial positions; use real coordinates or deterministic grids.
4. **Empty/loading/error states (applied/partially present):** every filtered view must show "no matches" and preserve clear/reset.
5. **Next step (not done):** introduce a small map-layer/filter adapter hook per surface (`useFilteredSensors`, `useAtlasLayerState`) so render/count/export/share use one derived model.
6. **Next step (not done):** use `/api/devices/locations/bounds` for viewport loading when device counts grow.
7. **Next step (not done):** expose environmental readings filters (time/source/bbox/scope) in UI only when wired to real `/api/environmental/readings` params.

## PoC

No engine-migration PoC built. A migration PoC would be warranted only if a concrete Leaflet limitation blocked a required feature. The observed blocker was filter logic, which was fixed on the existing engine.

## Rollback path (if migration is attempted later)

- Introduce `MapEngine` adapter interface (mount, set basemap, add/remove source/layer, set filter, select feature).
- Keep Leaflet adapter as default; add MapLibre adapter behind a feature flag.
- Migrate one surface at a time (Atlas first, then GlobalSensorMap).
- Preserve URL/deep-link contracts and existing tests before switching default.
- Rollback = flip feature flag to Leaflet adapter; no backend contract change.
