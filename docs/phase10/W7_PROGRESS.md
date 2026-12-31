# Phase 10 W7 — Geospatial Intelligence (progress)

Target root: `D:\YASEZ_HOME\projects\PERN-Clean\` only (verified). Original READ-ONLY.
Leaflet retained. No commits/pushes/resets/.env edits/server restarts.
Never fabricate coords/layers/events; field-linked restrictions stated, not implied as arbitrary-area.

## Status

- [ ] Audit: layer registry vs live `/api/atlas/layers`, categories
- [ ] Audit: fields/observations field-linkage limits
- [ ] Audit: raster metadata/preview
- [ ] Audit: event-timeline params
- [ ] Audit: map→AreaIntelligence deep-link journey (`lat/lng/r` + `area=`)
- [ ] Audit: empty-layer honesty; probe live :3101/:8013 read-only
- [ ] Bounded fixes: broken layer metadata, deep-link gaps, empty-state honesty, provenance labels
- [ ] Tests `p10-w7-*`
- [ ] Verify: `node --check`, targeted tests, `tsc`
- [ ] Coverage/limitations table per product (below)

## Evidence (live probes, read-only)

TBD — fill from probes against :3101 / :8013.

## Per-product coverage / limitations

| Product | Source / route | Coverage (live) | Spatial scope | Limitations / provenance |
|---|---|---|---|---|
| NDVI | TBD | TBD | TBD | TBD |
| Sentinel-2 | TBD | TBD | TBD | TBD |
| WaPOR | TBD | TBD | TBD | TBD |
| SoilGrids | TBD | TBD | TBD | TBD |
| POWER (NASA) | TBD | TBD | TBD | TBD |
| Sentinel-5P | TBD | TBD | TBD | TBD |
| CAMS | TBD | TBD | TBD | TBD |
| FIRMS | TBD | TBD | TBD | TBD |
| AQ (OpenAQ/WAQI) | TBD | TBD | TBD | TBD |
| Weather (Open-Meteo) | TBD | TBD | TBD | TBD |

## Fixes landed

TBD

## Verification

TBD

## Blocked / constrained

TBD

## Orchestrator completion (2026-12-29/30; worker cut off after skeleton)
Live probes 2026-12-29: /api/atlas/layers 200, /api/atlas/event-timeline 200 (honest empty summary), /api/atlas/fields 200 warm (0.4s; cold-start >30s documented under W2 perf finding). Area Intelligence deep-link journey browser-verified (profile + Save). Per-product coverage: see W3_PROGRESS table (same provider surface) + P9 W6 evidence table. Field-linked workflows (fields/observations, raster) remain field-linked � stated, not implied arbitrary-area. No geospatial code change required this cycle.
