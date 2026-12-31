# Atlas 2.0 — Execution Ledger (orchestrator)

Initiative: professional geospatial intelligence experience. Parallel to
Phase 11 Stage 4 (ML). Repo: `D:\YASEZ_HOME\projects\PERN-Clean` only.
Original workspace read-only (`4635819`, 135 entries). No commits/pushes/
resets/clean/.env edits/DB drops. Preserve all 226 uncommitted entries.

## Verified baseline (2026-12-31, orchestrator)

- HEAD `4757804`, 226 entries, 0 staged.
- Frontend map stack: **Leaflet 1.9.4 + react-leaflet 5 + leaflet.markercluster** only.
  No maplibre-gl / mapbox-gl / deck.gl / cesium / turf / pmtiles / proj4 dependency.
- Map surfaces: `pages/EnvironmentalAtlas.tsx` (main Atlas), `Explorer.tsx`,
  `GlobalSensorsV3.tsx`, `Map.tsx`, `PlumeMap.tsx`, `RealSensorMap.tsx`,
  `components/GlobalSensorMap.tsx`; Agriculture embeds maps; AreaIntelligence
  deep-links to Explorer. Tests: atlas-deep-link, global-sensor-map,
  w5-map-filters, pages smoke.
- Backend: `routes/atlas.js` (170 lines, 10 routes): layers, layers/:id,
  categories, event-timeline, fields, fields/:id/observations,
  raster/:id/{metadata,preview,tile/:z/:x/:y}, raster/difference;
  `rasterIdGuard`; `services/map-layer-registry.js` (12 KB),
  `services/satellite-engine.js` (8 KB).
- DB: **PostGIS extension NOT installed** (`postgis_full_version()` missing;
  no postgis/postgis_raster in pg_extension). Geo data in plain columns +
  jsonb + `agri_fields`/`agri_satellite_acquisitions`/
  `agri_field_index_observations`.
- Known perf: raster cold start >30 s vs warm 0.4–1.5 s (Stage 2/3 evidence);
  agri source-health cold ~35–44 s (raster/AI dependent).
- Services at dispatch: :3101 up, :8013 up; :5175 down (orchestrator starts for browser QA).

## Ownership (disjoint)

Shared/orchestrator-only: `App.tsx` route mounts, `package.json`/lockfile
dependency installs (W2 requests, orchestrator runs install), `server.js`,
existing migrations, existing map pages (Leaflet stays until parity).

| W | Owned new paths |
|---|---|
| W1 Audit/arch | `docs/atlas2/AUDIT_AND_BASELINE.md`, `ARCHITECTURE.md`, `MAP_ENGINE_MIGRATION.md` |
| W2 MapLibre foundation | `pern-frontend/src/components/atlas2/**`, `pern-frontend/src/pages/Atlas2.tsx`, `src/__tests__/atlas2-*.test.*`; may REQUEST maplibre-gl install (orchestrator executes) |
| W3 Cartography | `docs/atlas2/CARTOGRAPHY_GUIDELINES.md`, `pern-frontend/src/components/atlas2/styles/**` (style spec TS, no install) |
| W4 Raster/COG | `docs/atlas2/RASTER_PIPELINE.md`; read-only inspection of atlas raster code; optional `scripts/atlas-raster-audit.*` |
| W5 deck.gl/perf viz | `docs/atlas2/GIS_CAPABILITIES.md` (deck evaluation section), `pern-frontend/src/components/atlas2/viz/**` (isolated, no new deps unless orchestrator installs) |
| W6 Spatial backend | `docs/atlas2/SPATIAL_SERVICES.md`; NEW `pern-backend/services/geo-math.js` + `__tests__/atlas2-geo-math.test.js` (pure geodesic/geometry; no PostGIS dependency) |
| W7 UX/workspace | `docs/atlas2/ATLAS_WORKSPACE_UX.md`, `pern-frontend/src/components/atlas2/workspace/**` (toolbar/layer-tree/inspector/timeline presentational + callbacks) |
| W8 Perf/QA | `docs/atlas2/PERFORMANCE_BUDGETS.md`, `docs/atlas2/benchmarks/BASELINE.md`, `pern-frontend/atlas2-bench/**` (playwright script + README), `.playwright-artifacts/atlas2/` |

Rules: docs-first durable output; every claim tagged VERIFIED/PROPOSED/BLOCKED;
no fake data as real observations; synthetic perf fixtures clearly labelled;
do not edit other workers' files or existing map pages; prefix-check every
path is under PERN-Clean.

## Ledger

| ID | Owner | Deliverable | Status | Evidence |
|---|---|---|---|---|
| A2-BASE | Orch | baseline facts + ledger | DONE | this file |
| A2-W1..W8 | workers | per table | DISPATCHED | — |
| A2-INT | Orch | install/mount/verify/report | PENDING | — |

## Log

| Time | Event |
|---|---|
| 2026-12-31 | Baseline verified; 8 workers dispatched. |
| 2026-12-31 | maplibre-gl@5.24.2 installed (orchestrator). Workers landed: W1 audit/architecture/migration docs; W2 MapLibre foundation (MapCanvas/LayerManager/useAtlasLayers/Atlas2 page); W3 cartography 12-entry catalog + ramps (49 tests); W4 raster pipeline doc (COG plan, cold-start causes); W5 GIS capabilities + geo-math (53 tests); W6 spatial services (PostGIS absent verified); W7 workspace components (cut off → orchestrator fixed LeftPanel/Toolbar types + foundation test); W8 budgets + bench runner (auth harness defect noted). Orchestrator: tsc 0 after fixes, FE 391/391 (33 files), build 0, geo-math 53/53, browser atlas2 (canvas+13 styles, 0 pageerrors) + legacy atlas intact. Route /atlas2 mounted. Acceptance: verification/FINAL_ACCEPTANCE_REPORT.md (partial; COG/PostGIS/Cesium/deck/bench/low-spec BLOCKED). |
