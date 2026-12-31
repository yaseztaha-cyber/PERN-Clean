# Phase 9 W6 — Geospatial, Satellite & Event Intelligence (progress)

Target root: `D:\YASEZ_HOME\projects\PERN-Clean\` only. Leaflet retained.
Quarantined FIRMS excluded — no fabricated events/coordinates.

## Per-source evidence table (live probes, 2026-12-28, orchestrator)

Source-health classes from `GET /api/environmental/source-health` (200):

| Source | Evidence class | Live status |
|---|---|---|
| cams | regional_model | persisted records present (96 in availability probe) |
| nasa_firms | satellite_derived | class registered; `/api/environmental/events` → `[]` (quarantined/absent credentials — honest empty) |
| open_meteo | nwp_forecast | present |
| openaq | in_situ_station | present (107 records in Cairo AOI profile) |
| power | regional_model | present |
| sensor_community | in_situ_sensor | present (284 records in Cairo AOI profile) |
| sentinel_5p | satellite_derived | present (227 records in Cairo AOI profile) |
| waqi | in_situ_station | present (114 records in Cairo AOI profile); live credential-dependent fetch constrained |

Atlas (live, 200): `/api/atlas/layers` (layer registry incl. basemap +
evidence layers), `/api/atlas/categories` (11 categories),
`/api/atlas/event-timeline`, `/api/atlas/fields` (after pern-ai warm).

## Event timeline (constrained, honest)

`GET /api/atlas/event-timeline` → 200 with
`summary {total:0, verifiable:0, candidates:0, satellite_observations:0, excluded:0}`
and explicit note that anomaly candidates require `?source=&variable=`.
Verifiable events vs candidate anomalies are distinguished in the envelope;
with no FIRMS credentials and no candidates requested, empty is the correct
answer — nothing fabricated.

## Worker-landed work (pre-cutoff, verified by suites)

- `routes/atlas.js` / `map-layer-registry.js` edits (02:44) — atlas suite
  (`agri-atlas.test.js`, `w5-atlas-layers.test.js`) passes; fields/raster
  endpoints verified live once pern-ai is warm (cold-start 503s are
  documented behaviour, not data fabrication).
- Map fixes from Cycle 8 retained (`parseAoiParams` Null-Island guard,
  GlobalSensorMap/RealSensorMap filters).

## Blocked / constrained

- NASA FIRMS + WAQI/CAMS live credentials absent → those feeds stay
  unavailable/empty honestly. Global Sensor Map client-side external
  fetches returned 0 sensors in this environment (Cycle 8 finding,
  unchanged).

Classification: Implemented, constrained (evidence table above is the
per-source record Cycle 8 lacked).
