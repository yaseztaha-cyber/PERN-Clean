# Phase 11 W4 — ML Registry & Inference Architect

CWD: `D:\YASEZ_HOME\projects\PERN-Clean\` only. Original READ-ONLY. No commits/pushes/.env/server.js edits (orchestrator-owned).

## Status
- [x] Skeleton written first
- [x] estimate-result.js contract implemented
- [x] model-registry-service.js created (lifecycle + promotion criteria)
- [x] Contract tests: p11-w4-registry-estimate.test.js (11/11 pass)
- [x] node --check passed
- [x] DB model_registry schema verified (14 columns)

## Inputs read
- PHASE_11_EXECUTION.md W4 row: (fill)
- track-d-architecture.md verdict/§1/proposal §3: (fill)
- ai-forecast-client.js forecastResult: (fill)

## DB model_registry schema (live information_schema)
(fill)

## Existing register/promote (research-engine.js) + model_lab (do not rewrite)
(fill)

## Design decisions
(fill: statuses, kinds, non-ok⇒value=null null-out, predictNow vs predictForecast separation, lifecycle, promotion criteria)

## Files created
(fill)

## Verification
(fill)

## Orchestrator-owned mounts needed (server.js — NOT edited here)
(fill)

## Blockers / follow-ups
(fill)

---

## Stage 2 W4 — Sensor.Community Quality Engineer (appended)

CWD `D:\YASEZ_HOME\projects\PERN-Clean\` only; original READ-ONLY. Owned files:
`pern-backend/services/sources/sensor-community-source.js` + this section +
`pern-backend/__tests__/p11-s2-w4-sensor-community.test.js`. Governing rule:
**Class C community-sensor rows NEVER count toward the production gate.**

### Audit of the pre-existing adapter (`_mapItem`, `fetchByBox`/`fetchByCountry`)
- **Device identity:** partially captured — `station_id` from `sensor.id`, else
  reading `id`; no `device_id` alias, no sensor-type capture at all (payload
  field was dropped). Track B context: station `92531` is the ONLY distinct
  `station_id` among 292 `sensor_community` rows in `external_readings`
  (`docs/phase11/track-b-data.md` §1.2: 292 rows, 22 with `observed_at`,
  186 `external_observation`/106 `unknown` provenance; pm25+pm10 on 284).
- **PM params:** `P2→pm25`, `P1→pm10` (+temperature/humidity/pressure) mapped;
  kept. But values were `parseFloat` with NO plausibility filtering — negative,
  huge, and `NaN` (`'abc'`) values passed through as-is.
- **Coords source:** `location.latitude/longitude` (= device-registry location
  submitted to Sensor.Community, NOT a GPS fix; no accuracy in payload) —
  previously unlabeled, and no range validation. Downstream, missing coords are
  silently replaced by the requested point in `global-ingestion.js`
  `normalizeReading` (`data.latitude ?? lat`) — flagged, not owned/fixed here.
- **Timestamps:** `_parseTimestamp` (space→`T`, appends `Z`, invalid→null) kept;
  invalid timestamps omit timestamp fields (honest), but downstream
  `global-ingestion` then defaults `timestamp` to fetch time — observed-vs-
  retrieved conflation lives downstream, flagged not fixed here.
- **Duplicates:** none handled — a repeated reading in one batch produced
  repeated rows; `source_id` (`sc_<station>_<obsAt>`) was idempotent only when
  station+timestamp both existed.
- **Fallback:** simulated rows were labeled (`simulated:true`) and
  `global-ingestion` already refuses to persist them; coords were the bbox
  centre / (30,31) default, unlabeled as such.

### Implemented (`sensor-community-source.js`, existing fields preserved)
- `classifyCommunityStation({sensorTypes, hasCoords, hasDeviceId, uptimeEvidence, …})`
  → `{quality_class, class, quality_evidence, reasons, production_gate_eligible,
  counts_toward_production_gate}` (`String(result)===quality_class`):
  - **C = DEFAULT** for identified community low-cost stations (any sensor type
    SDS011/SPS30/BME280/…, coords, uptime evidence irrelevant to upgrade);
    `production_gate_eligible=false` always for C.
  - **B only** with documented co-location AND calibration metadata supplied by
    the caller. **None expected:** the Sensor.Community filter payload carries
    no such metadata, and the adapter passes `null` for both — it can never
    emit B by itself. One-sided evidence stays C (`partial_reference_evidence…`).
  - **D** for simulated/synthetic rows, explicitly `unknown`/`virtual`
    provenance, or a row with neither device id nor coords.
- Adapter wiring: real rows gain `device_id`, `sensor_type`, `sensor_types[]`
  (captured defensively from `sensor.sensor_type`/`sensor_type` shapes, never
  invented), `coords_source:'device_registry'`, `timestamp_valid`, and
  `quality_class`/`quality_evidence` from the classifier (class C for real SC
  rows; uptime evidence `null` — payload has none). Simulated fallback rows are
  class **D** with `coords_source` naming the bbox-centre/default centre.
- Implausible values nulled + `quality_flags` (`implausible_<param>`): PM
  outside 0–1000 µg/m³, temperature −40…60 °C, humidity 0–100 %, pressure
  300–1200 hPa, non-finite anywhere. Intra-batch dedupe by `source_id`.

### Bounded live probe (2 read-only GETs, timeout ≤15s, Cairo bbox 29.5…30.5 N, 30.5…32.0 E; NO bulk ingestion)
Verbatim results:
- `https://api.sensor.community/v1/filter/box=29.5,30.5,30.5,32.0` → error
  `TypeError: fetch failed` (no HTTP status obtained).
- `https://data.sensor.community/airrohr/v1/filter/box=29.5,30.5,30.5,32.0` →
  HTTP **200**, `bytes: 2`, JSON array length **0**, distinct sensor/device ids
  **0**, rows with PM (P1/P2) **0**, value types `{}`.

So at probe time the Cairo bbox returned **zero** Sensor.Community stations —
no station count or PM presence can be claimed from live data this wave, and
the persisted `92531` rows remain the only SC evidence on file (Track B).

### Verification
- `node --check` on adapter + test file: OK.
- `npx vitest run __tests__/p11-s2-w4-sensor-community.test.js
  __tests__/environmental-ingestion-completion.test.js __tests__/data-fabric.test.js`
  → **3 files, 90/90 tests passed** (new file: C-default incl. SPS30/BME280 +
  uptime, B-requires-both-documents, one-sided→C, D simulated/unknown/
  unidentified, missing-device/ coords evidence, identity capture, invalid
  timestamp omitted, negative/huge/non-finite PM nulled+flagged, dedupe,
  D-labeled simulated fallback).

### Follow-ups (not owned here)
- `global-ingestion.js` substitutes requested-point coords and fetch-time
  timestamps for missing values — should surface `coords_source`/
  `timestamp_valid` instead of fabricating.
- Persist `quality_class`/`quality_evidence` downstream if the production
  gate is ever computed from `external_readings` (adapter metadata only today).

