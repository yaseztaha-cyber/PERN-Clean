# Phase 11 Stage 2 — Environmental Reference-Data Provider Research

Date: 2026-12-30. Orchestrator-authored after the W1 research worker was cut
off by the inference limit. Every "verified" claim below comes from a live
probe, official documentation fetched this session, or the local database;
anything not directly verified is marked **UNKNOWN**. No credentials are
recorded here.

## 1. OpenAQ (v3) — VERIFIED OPERATIONAL (key configured)

- Auth: `X-API-Key` header; key read from `OPENAQ_API_KEY` (present in
  `pern-backend/.env`, length 64; value never printed). Docs:
  https://docs.openaq.org/using-the-api/api-key (fetched 2026-12-30).
- Live adapter probe (`services/sources/openaq-source.js`,
  `fetchByLocation(30.05,31.25,25)`): HTTP 200, real station
  `1621200` "Cairo", provider coordinates 30.04147/31.23289, PM2.5 14.8
  µg/m³, `time_precision=hour`. The station's *latest* value is stale
  (2025-03-04) — the monitor is currently dormant in OpenAQ.
- Egypt-wide station inventory (live `GET /v3/locations?countries_id=162`,
  found=4, all with PM2.5 sensors):

  | Location | Name | Provider / instrument | Class (proposed) |
  |---|---|---|---|
  | 1621200 | Cairo (30.041,31.233) | AirNow / Government Monitor | A (regulatory-aggregated; US Public Domain license) |
  | 352828 | Cairo (31.234,30.041) | AirNow | A |
  | 6528506 | Walkthru Earth Main (30.099,31.639) | AirGradient | C (community low-cost) |
  | 6552064 | Walkthru Earth Main (30.059,31.494) | AirGradient | C |

  Note coordinate order in the API listing is `latitude,longitude`; the
  table above preserves provider values.
- Historical measurements: VERIFIED —
  `GET /v3/sensors/7041505/measurements?datetime_from=2024-01-01...`
  returns hourly rows with `coverage.percentComplete=100`, period
  `01:00:00`, units µg/m³. Recent 7-day window returned 0 rows (dormant).
- Rate limits: **UNKNOWN exact numbers for this key tier** (docs page not
  fetched this session); adapter uses 8 s timeouts and bounded calls.
- Suitability: AirNow rows are the strongest available PM2.5 reference
  labels in PERN's scope; AirGradient rows stay Class C and are excluded
  from the production gate.

## 2. WAQI / aqicn — CREDENTIAL-BLOCKED

- Auth: `WAQI_API_KEY` env (adapter `waqi-source.js`); **absent** in
  `.env` (verified). No demo token is embedded.
- Data semantics (code + https://aqicn.org/api/ docs, W3 audit): the feed
  returns an overall AQI plus `iaqi.*.v` pollutant sub-indices. IAQI is an
  index, **not** a mass concentration; the adapter preserves `unit:'iaqi'`
  and the alignment layer rejects it as µg/m³. Historical raw
  concentration/hourly data requires WAQI Data Platform registration
  (~2012+); the free token feed is current-only.
- Egypt/Cairo station count and IDs: **UNKNOWN** without a token probe.
- Suitability: with an operator token, useful for current AQI/IAQI
  workflows and station discovery; **not** a PM2.5-concentration ground
  truth through the current adapter. Operator action: set `WAQI_API_KEY`
  (procedure in `WAQI_ASSESSMENT.md`).

## 3. Sensor.Community — KEYLESS, ZERO CAIRO STATIONS LIVE

- Keyless community API. Live probe 2026-12-30 (W4):
  `https://data.sensor.community/airrohr/v1/filter/box=29.5,30.5,30.5,32.0`
  → HTTP 200, 2-byte body, **0 stations**.
- Local DB nevertheless holds 296 historical SC rows from station `92531`
  (Nov–Dec 2026), the only station that produced the Stage-1 two-pair
  alignment. Class C by default (no co-location/calibration evidence in
  payload); never counts toward the A/B production gate.
- Sensor types (SDS011 etc.) and device metadata are now captured by the
  W4 adapter changes; plausibility filtering added.

## 4. CAMS / Open-Meteo Air Quality — MODEL PRODUCT, NOT TRUTH

- No CAMS key configured; PERN reaches CAMS **through the Open-Meteo Air
  Quality API** (`sentinel5p-source.js`). The historical `sentinel_5p`
  source_type is a misnomer — corrected to class `regional_model` in
  `source-trust.js` (id preserved). It is a predictor/baseline, never a
  label for a model correcting CAMS.
- Open-Meteo also supplies NWP weather (`open-meteo-source.js`, keyless,
  ERA5 archive path exists for weather variables).

## 5. Other networks

- **EEAA (Egyptian Environmental Affairs Agency):** no verified open
  machine API found this session; do not invent endpoints. If the operator
  obtains EEAA station data, it should enter through the W5 station
  registry as Class A/B with source documents.
- **AirNow direct API:** requires its own key; its data is already
  aggregated into OpenAQ for the two Cairo monitors, so a second
  integration would duplicate.
- **NASA FIRMS / Sentinel-5P TROPOMI / SoilGrids / WaPOR / POWER:**
  external products (fire detections, satellite/gridded, soil static,
  water productivity, meteorology) — not station PM2.5 truth; covered in
  the Phase 11 Track C/D docs.

## 6. Bottom line

Genuine PM2.5 reference coverage inside the configured Cairo scope is
**two AirNow government monitors (one with retrievable 2024–25 hourly
history) plus two community AirGradient devices**, and one historical
Sensor.Community device. The 20-station gate cannot be met from current
credentials. The highest-leverage operator action is a WAQI token
(many Cairo stations, current data); the highest-leverage engineering
action for the existing 717 historical labels is fetching matching
historical CAMS/ERA5 grid predictors for Feb–Mar 2025.
