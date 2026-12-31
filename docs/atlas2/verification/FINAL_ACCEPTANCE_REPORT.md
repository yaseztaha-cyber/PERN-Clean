# Atlas 2.0 — Final Acceptance Report

Date: 2026-12-31. Repo `D:\YASEZ_HOME\projects\PERN-Clean`, branch `main`
@ `4757804` (HEAD unchanged; **0 staged**; no commit/push). Original
workspace untouched: **135 entries @ `4635819`**.

## Decision summary

Atlas 2.0 ships as a **progressive addition**: `/atlas2` (MapLibre GL
5.24.2, real `/api/atlas/layers`, 13-option style switcher) verified in
browser with zero page errors, alongside the untouched Leaflet `/atlas`.
This is **not** full acceptance against §23: COG raster pipeline, PostGIS,
Cesium 3D, deck.gl benchmarks, PMTiles, low-spec hardware runs, and the
full workspace (search/draw/measure/saved maps) are **BLOCKED or
INCOMPLETE** below — honestly, per the prompt's no-premature-finish rule.

## 1–3. Protection, audit, technologies

- Audit: `AUDIT_AND_BASELINE.md` (W1, 62 KB) — Leaflet 1.9.4 +
  react-leaflet 5 + markercluster; 14 map-related files; 10 Atlas routes;
  `map-layer-registry` + `satellite-engine` backend.
- **Selected:** MapLibre GL JS 5.24.2 as primary 2D engine for `/atlas2`
  (installed this session; lazy code-split chunk Atlas2 1.06 MB /
  285 KB gzip, CSS 71 KB / 10 KB gzip). deck.gl 10 evaluated (React 19
  peer-safe) but **not installed** pending benchmarks. Cesium **not**
  installed (lazy, justified-use only). PMTiles package exists upstream
  (4.5) but no static archive exists to serve. **PostGIS: binaries absent**
  from this PG 16.9 install (verified) — see W6 plan.

## 4–8. What was built and verified

| Capability | Status | Evidence |
|---|---|---|
| MapLibre engine (canvas, lifecycle, cleanup, WebGL fallback) | **IMPLEMENTED + TESTED + VERIFIED** | 23 foundation tests (mocked GL); live browser canvas render; `tsc` 0 |
| Style catalogue (12 W3 + built-ins = 13 options) | **IMPLEMENTED + VERIFIED** | Discovery unit test + live select with 13 options incl. `minimal-science`; Arabic glyph stack verified in OFM fontstack (RTL plugin not installed — shapes may render LTR-ordered in some labels) |
| Layer sync from `/api/atlas/layers` | **IMPLEMENTED + VERIFIED** | Live overlay: 14 catalogue / 12 unsupported (honest: geojson/WMS/image endpoints not yet adapted) |
| Color ramps (10 + 10 CB-safe) | **IMPLEMENTED + TESTED** | 49 cartography tests |
| Workspace components (toolbar/panel/tree/inspector/timeline/AOI tools) | **IMPLEMENTED + TESTED** (presentational; not wired into Atlas2 page) | 15 workspace tests; app page still uses the W2 overlay |
| Geodesic math (`geo-math.js`) | **IMPLEMENTED + TESTED** | 53 tests; cross-checked vs production area formula (3 ppm) |
| Spatial backend plan (PostGIS 0006/0007, spatial APIs, AOI jsonb) | **SPECIFIED (docs)** | `SPATIAL_SERVICES.md`; PostGIS install itself **BLOCKED** (no binaries; role cannot CREATE EXTENSION) |
| Raster pipeline (COG/overviews/range) | **DIAGNOSED, not implemented** | `RASTER_PIPELINE.md` + cold-start root-cause plan; existing XYZ/preview contracts preserved |
| deck.gl high-volume viz | **EVALUATED, not installed** | `GIS_CAPABILITIES.md`; thresholds marked PROPOSED pending benchmarks |
| Cesium 3D | **BLOCKED/DEFERRED** | Not installed; no terrain/3D-tiles dataset in repo; justified-use rule kept |
| Draw/measure/saved maps/timeline playback | **INCOMPLETE** | Components exist; no draw controls on the live page; saved-map API not built |
| PMTiles distribution | **BLOCKED** | No static vector archive source exists yet |

## 9–10. Performance (measured this session, this machine)

Dev-mode SPA (Vite) behind `:5175` (verified up during the browser runs;
later harness restarts took it down again), warm session after demo login:

- Hash-route → MapLibre canvas visible: **937 ms** (single sample).
- Canvas → all 13 basemap options discovered: **+260 ms**.
- rAF sampling during interaction: **~46 FPS** over 2 s.
- JS heap after load: **~104 MB**.
- MapLibre style JSON request was observed aborted once (`ERR_ABORTED`
  on tiles.openfreemap.org/styles/liberty) with graceful continuation —
  network fragility noted; fallback path exists (OSM raster style) but
  was not forced in this run.
- W8's automated bench runner **SKIPPED both targets (AUTH_REQUIRED)**:
  its demo-capture reads `pern_auth_token`, but demo login here uses the
  app's route-guard bypass and stores no such token — a harness defect to
  fix before CI benchmarking. Its report
  (`benchmarks/regression-reports/2026-12-31.json`) records the SKIPs
  honestly. Low-spec hardware (i7-6820HQ/R7 M370), throttled network, and
  10k/100k-point runs remain **not executed** — fixtures and runner exist
  (`pern-frontend/atlas2-bench/`), budgets in `PERFORMANCE_BUDGETS.md`.
- Cold raster >30 s vs warm 0.4–1.5 s remains the known backend issue;
  root-cause plan in `RASTER_PIPELINE.md`, fix not implemented this wave.

## 11–14. Reliability / accessibility / compatibility

- WebGL-unsupported path renders a fallback and never constructs a map
  (tested). Zero pageerrors in the live Atlas 2 journey; legacy `/atlas`
  untouched and rendering.
- Tile/style failure does not blank the page shell (overlay survives;
  style fallback logic tested).
- Arabic: OFM glyph stack contains Noto Naskh Arabic (verified by W3);
  MapLibre RTL plugin (`@maplibre/maplibre-gl-rtl-text`) is **not
  installed**, so shaped Arabic is a follow-up, not a claim.
- Existing deep links/APIs unchanged: `/api/atlas/*` contracts preserved,
  Leaflet pages intact, Area Intelligence untouched.

## 15–19. Tests (fresh, this session)

- Frontend `tsc --noEmit`: **exit 0** (after orchestrator fixes: LeftPanel
  child prop contracts, Toolbar union narrowing, foundation test imports
  and basemap-select re-query).
- Frontend `npm test`: **391/391 across 33 files** (70 new Atlas 2.0 tests:
  foundation 23, style-discovery 2, cartography 49… workspace 15 — file
  counts overlap the 33-file total).
- Backend `npm test -- __tests__/atlas2-geo-math.test.js`: **53/53**.
- `npm run build`: **exit 0**; Atlas2 lazy chunk verified in output.
- Browser: demo login → `#/atlas2` (canvas + 13 options + layer counts),
  → legacy `#/atlas` regression check; screenshots in
  `.playwright-artifacts/atlas2/`. Backend/full-suite regression beyond
  geo-math was not re-run for this docs+frontend wave (no backend code
  changed except the new pure module + its tests).

## 20–22. Limitations and final decision

**BLOCKED / INCOMPLETE (explicit):** PostGIS installation (binaries
absent), COG conversion + tile-cache implementation, deck.gl benchmarks
and installation, Cesium/3D, PMTiles archives, draw/measure tools on the
live page, saved-map persistence, timeline playback over real raster
time series (none served yet), low-spec/throttled hardware runs, W8 bench
runner auth (needs harness fix), RTL text plugin, geo-math surface
reconciliation (W5 exterior-ring vs W6 proposed holes/MultiPolygon API).

**Decision: PARTIAL ACCEPTANCE.** The MapLibre foundation, cartography
catalogue (13 styles), layer-contract sync, workspace component set,
verified geodesic library, spatial/raster diagnoses, and benchmark
scaffold are **IMPLEMENTED + TESTED**, and the live page is **VERIFIED**
in browser. Atlas 2.0 is **not** accepted as a complete professional GIS
per §23 until the blocked items above are engineered and benchmarked.
The Leaflet Atlas remains the production default; `/atlas2` is the
verified migration path, not a replacement claim.
