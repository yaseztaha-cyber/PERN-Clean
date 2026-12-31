# Egypt Environmental Data-Source Catalogue — Phase 11 Stage 3, W2

Date: 2026-12-30. Worker: W2 (Egyptian data-source expansion). Scope:
`D:\YASEZ_HOME\projects\PERN-Clean\` only; **docs-only** — no code, config,
`.env`, database, or existing document was modified. The only file created is
this catalogue. Stage 2 facts are inherited from
`docs/phase11/PHASE_11_STAGE_2_REPORT.md` §2–4,
`data/acquisition/PROVIDER_RESEARCH.md`,
`data/acquisition/PROVIDER_COVERAGE_MATRIX.md`,
`data/acquisition/WAQI_ASSESSMENT.md`, and `track-c-full.md` (all dated
2026-12-30); OpenAQ/WAQI/Sensor.Community were **not re-probed heavily** per
instruction. Every new external claim below comes from a live fetch/probe this
session or from a URL returned by the search tool; anything not directly
verified is marked **UNKNOWN**. No endpoint or credential was invented.

Sibling Stage-3 docs: `HISTORICAL_PREDICTOR_EXPANSION.md` (W3, same folder),
`STATION_DATA_ARCHITECTURE.md` (W4, same folder). This catalogue only lists
sources and operator actions; it does not design the station schema or the
historical backfill scripts.

## 0. Status legend and ground rules

- **✅ W2-verified** — live HTTP/API/page probe by this worker on 2026-12-30.
- **🟡 Stage-2-verified** — verified earlier today by Stage 2 / Track C in this repo (cited to the existing doc, not re-probed).
- **🔵 Documented** — stated in provider documentation fetched/read, but not exercised with credentials.
- **❓ Unknown** — not verified; do not build against an assumed endpoint.
- **⛔ Verified absent/closed** — checked and not found/reachable.

ML role tags: **LABEL** = in-situ/reference observation usable as ground truth;
**PREDICTOR** = gridded/model/remote-sensing covariate; **BASELINE** = model
product to beat, never a label for correcting that same family (circularity);
**STATIC** = slowly-changing context; **CONTEXT** = institutional/ancillary.

Hard rules carried from Stage 2 and Track C:

1. WAQI IAQI is an index, **not** a concentration — never invert it to µg/m³.
2. CAMS/ERA5-Land/SMAP/WaPOR-RSM are model/satellite products; training a
   corrector against them teaches model-to-model agreement. They are
   predictors/baselines; stations (EEAA/OpenAQ-AirNow/ISD/AERONET/ISMN) are labels.
3. Do not claim EEAA/MWRI/GEMStat-Egypt data access that was not granted.
4. The Stage-2 gate (≥500 eligible A/B pairs, ≥20 distinct stations per
   pollutant) is unchanged; this catalogue only expands the source menu.

---

## 1. Executive summary (the new Egypt-specific facts)

1. **EEAA runs a 120-station National Ambient Air Monitoring Network**
   (official current page: Greater Cairo 55, Alexandria 10, Delta 21, Upper
   Egypt 25, Sinai & Canal 9; industrial 20 / urban 63 / traffic 11 /
   reference 2 / mixed 22 / mobile 2). **No public machine API or open data
   portal was found**; report/file downloads require a registered account +
   captcha, and research data requests go to `eeaa@moenv.gov.eg`. The public
   air-quality forecast page publishes a **ventilation/dispersion index (VI),
   not pollutant concentrations**. EEAA also operates continuous Nile water
   sondes (vendor case: ~20 stations over ~1,000 km, 30-min multi-parameter).
2. **AERONET has exactly 5 Egyptian sites** in the current official site list
   (1,678 sites worldwide), and one — **Cairo_EMA_2** — returned daily data
   through **2026-12-30** (record since 2010). The others are historical:
   Cairo_University (2004–05), Cairo_EMA (2005–2023, sparse), El_Farafra
   (2014–18), Qena_SVU (2018–21). These are aerosol/column-water labels and
   radiation-attenuation references, not PM2.5 surface measurements.
3. **ISMN has zero contributing networks in Egypt** (complete A–Z network
   table fetched). Nearest listed network is **SD_DEM in Sudan (1 station)**.
   SMAP is a satellite product (global, incl. Egypt), not a station network.
4. **NOAA Integrated Surface Database (ISD) lists 87 Egyptian stations**,
   including Cairo Intl (HECA, record from 1943), Minya/Kosseir/El-Tor from
   1938, and many airports — keyless, public-domain hourly/sub-hourly
   meteorology. The fetched history file shows `END=2025-08-24` for many
   major EG stations, so current-decade completeness must be checked before
   relying on it (long historical depth is confirmed).
5. **The exact Feb–Mar 2025 label window is covered by keyless Open-Meteo
   archives**: both the historical weather API and the air-quality API
   returned Cairo values for 2025-02-02→04 in W2 probes. This is the fastest
   fix for the Stage-2 temporal mismatch (W3 owns the authoritative probe).
6. **Water institutions are data-closed but real.** The verifiable national
   programme is **NWQM (National Water Quality Monitoring)** under MWRI with
   NWRC/CLEQAM/NRI/RIGW/DRI; an Egyptian system literally branded **"NWQMS"
   was not verified** — treat the acronym as informal/unknown. GEMStat is a
   real global reference (portal form-gated, 675-station download cap; open
   CC-BY subset on Zenodo), but Egypt's station/record counts are not public
   on the fetched pages. IGRAC documents 223 MWRI groundwater monitoring wells
   and states Egypt has no open groundwater data.
7. **EMRA is the mining authority (MRMIA, petroleum ministry), not a water
   source**; **EWRA is the water/wastewater regulator (est. 2006)** with no
   reachable website from this environment; Cairo University/CUFE is an
   academic data holder (and the namesake of the 2004–05 AERONET site), with no
   verified open data portal.
8. **Credential reality in `pern-backend/.env` (presence checked, values never
   printed):** `OPENAQ_API_KEY` SET (len 64); `COPERNICUS_SH_CLIENT_ID/SECRET`
   SET (Sentinel Hub); `WAQI_API_KEY`, `CAMS_API_KEY`, `NASA_FIRMS_API_KEY`,
   `COPERNICUS_TOKEN/REFRESH_TOKEN`, Earthdata/CDS/EUMETSAT credentials all
   absent. Note: code reads `COPERNICUS_*` vars that are **not listed in
   `.env.example`** (doc drift).

---

## 2. Credential / environment-variable reality

### 2.1 Variables current PERN code actually reads

| Env var | Read by | `.env` state (W2) | Purpose / auth scheme |
|---|---|---|---|
| `OPENAQ_API_KEY` | `services/sources/openaq-source.js` | **SET (len 64)** | `X-API-Key` header to OpenAQ v3 |
| `WAQI_API_KEY` | `services/sources/waqi-source.js` | **absent** | `?token=` to api.waqi.info; read at call time |
| `CAMS_API_KEY` | `services/sources/cams-source.js` | **absent** | Code sends `Authorization: Basic base64(key)` to `ads.atmosphere.copernicus.eu/api/v1`; ⚠️ current ADS auth uses token-based personal access — verify the adapter's scheme before enabling direct ADS (the operational CAMS path today is keyless via Open-Meteo) |
| `NASA_FIRMS_API_KEY` | `services/sources/nasa-firms-source.js` | **absent** | FIRMS MAP key |
| `COPERNICUS_SH_CLIENT_ID` | `services/sentinelhub-client.js` | **SET (len 39)** | CDSE OAuth client for `sh.dataspace.copernicus.eu` process/statistics |
| `COPERNICUS_SH_CLIENT_SECRET` | same | **SET (len 86)** | same |
| `COPERNICUS_TOKEN` | `routes/agriculture.js` | absent | CDSE access token for STAC downloads (`stac.dataspace.copernicus.eu/v1`) |
| `COPERNICUS_REFRESH_TOKEN` | same | absent | Refresh token against `identity.dataspace.copernicus.eu/.../token` |

`.env.example` lists only `WAQI_API_KEY`, `OPENAQ_API_KEY`, `CAMS_API_KEY`,
`NASA_FIRMS_API_KEY`; the Copernicus vars are code-real but template-missing.

### 2.2 Credentials an expanded catalogue would need (names are PROPOSED — no code reads them yet)

| Proposed env / config | Provider | How obtained |
|---|---|---|
| `EARTHDATA_USER` / `EARTHDATA_PASS` (or Earthdata token) | NASA Earthdata (SMAP/NSIDC, some NASA archives) | Free registration at `https://urs.earthdata.nasa.gov/` |
| `CDSAPI_KEY` (+ `CDSAPI_URL`) | Copernicus CDS (ERA5-Land) | CDS account + personal access token; follow current CDS `cdsapi` how-to |
| ADS key/token (reuse `CAMS_API_KEY` after auth check) | CAMS EAC4 reanalysis / forecasts | `https://ads.atmosphere.copernicus.eu/` |
| `EUMETSAT_CONSUMER_KEY` / `EUMETSAT_CONSUMER_SECRET` (proposed) | EUMETSAT Data Store / eumdac | Free EUMETSAT account + Data Store API credentials |
| EEAA/MWRI/GEMStat portal accounts | Egyptian authorities / UNEP | Registration + formal data request; no env until an adapter exists |

Keyless sources needing **no secret**: NASA POWER, NOAA ISD, GBIF search API,
Open-Meteo (forecast/archive/AQ), AERONET web service, SoilGrids WCS/WebDAV,
WaPOR catalog API, Sensor.Community, ISMN metadata (download registration
only), Zenodo open subset.

---

## 3. Master source matrix (Egypt view)

Status uses the legend above. "Role" is the default ML role for PERN.

| Source | Domain | Egypt coverage (verified) | Auth / env | Default role |
|---|---|---|---|---|
| OpenAQ v3 (AirNow + AirGradient) | Air | 🟡 4 PM2.5 locations; 2 AirNow gov monitors | key SET | LABEL (A/C by provider) |
| WAQI / aqicn | Air | ❓ stations unenumerated (token absent); EMA listed as WAQI source | `WAQI_API_KEY` absent | AQI/IAQI context only; not concentration labels |
| Sensor.Community | Air | 🟡 live Cairo bbox = 0; 1 historical device | keyless | Class-C labels only |
| AirNow direct | Air | 🟡 same 2 Cairo monitors already via OpenAQ | own key; not probed | LABEL (duplicate) |
| EEAA National Air Network | Air | ✅ 120 stations official counts; data closed | formal request / gated reg | Potential Class-A labels (offline) |
| CAMS via Open-Meteo AQ | Air/model | ✅ returned Cairo hourly for 2025-02 window | keyless | PREDICTOR/BASELINE |
| CAMS EAC4 via ADS | Air/model | 🔵 global 0.75° 3-h, 2003–2025 | ADS key (`CAMS_API_KEY` scheme caveat) | PREDICTOR/BASELINE |
| Sentinel-5P/TROPOMI | Air (column) | 🔵 global incl. Egypt; not ingested | CDSE (SH creds set; no TROPOMI client) | PREDICTOR (column) |
| NASA POWER | Met / solar | ✅ global 0.5° grid; Cairo point works | keyless | PREDICTOR (met + solar) |
| ERA5-Land | Met / soil | 🟡 0.1° hourly 1950–present [R4] | CDS token (absent) | PREDICTOR/BASELINE |
| Open-Meteo archive | Met | ✅ Cairo 2025-02 daily values returned | keyless (non-commercial terms) | PREDICTOR (historical) |
| NOAA ISD | Met stations | ✅ 87 EG stations in history file | keyless | LABEL (met) / covariate |
| EMA (ema.gov.eg) | Met official | ❌ host unreachable from W2 env; no open API found | unknown | Potential official labels |
| EUMETSAT (MSG/MTG, CM SAF, LSA SAF) | Met / radiation / land | 🔵 0° geostationary full disk covers Egypt | EUMETSAT account + eumdac creds (absent) | PREDICTOR |
| SoilGrids 2.0 | Soil static | 🟡 global 250 m incl. Egypt | keyless WCS/WebDAV | STATIC |
| WaPOR v3 | Soil/agri/ET/NPP | ✅ workspace CC-BY 4.0 free; PERN already has EG-field rows | catalog keyless; raster bulk auth ❓ | PREDICTOR / product |
| SMAP L3 enhanced | Soil moisture | 🔵 global 9 km daily incl. Egypt | Earthdata (absent) | PREDICTOR/BASELINE |
| ISMN | Soil stations | ⛔ 0 Egypt networks; SD_DEM (Sudan) nearest | free registration | LABEL only if region widened |
| Sentinel-2 L2A / MODIS LAI | Agri/eco/water optics | 🟡 S2 already processed for PERN fields | SH client SET; STAC token absent | PREDICTOR / derived indices |
| AERONET | Aerosol / radiation | ✅ 5 sites; 1 active through 2026-12-30 | keyless web service | LABEL (column aerosol/PW) |
| BSRN | Radiation | ⛔ 0 Egypt stations in wiki list | PANGAEA/FTP | — (none local) |
| GEMStat / UNEP GEMS-Water | Water quality | ❓ Egypt counts hidden in portal; Africa ~2% of stations | portal form-gated; Zenodo subset | LABEL (sparse, monthly) |
| EEAA water monitoring | Water quality | ✅ programme + 2026 station guide verified; data closed | registration / request | Potential Class-A/B labels |
| MWRI/NWRC NWQM + CLEQAM/NRI/RIGW | Water quantity/quality/groundwater | ✅ programme verified; data restricted | formal MWRI request | Potential labels (offline) |
| EWRA | Water regulator | 🟡 est. 2006 (secondary); site unreachable | n/a | CONTEXT (performance reports) |
| EMRA/MRMIA | Mining/geology | ✅ live site; not a water-data source | n/a | CONTEXT only |
| Cairo University / CUFE | Academic | ❓ no open data portal verified | n/a | Potential data-holder partner |
| Nile Basin Initiative | Regional water | 🔵 nilebasin.org hosts WQ training/materials; data system not probed | ❓ | CONTEXT / possible regional data |
| GBIF | Ecosystems | ✅ 891,741 EG occurrence records (live count) | keyless search API | LABEL/context (biodiversity) |
| EEAA protectorates + wild plants DB | Ecosystems | ✅ official web sections exist | web UI only | CONTEXT / labels (species) |
| Protected Planet WDPA | Ecosystems | 🔵 Egypt polygons expected; not probed | API token for API | STATIC (protected areas) |
| NASA FIRMS | Fire/ecosystems/air | 🟡 global incl. Egypt; 100 quarantined rows in DB | `NASA_FIRMS_API_KEY` absent | Event predictor |

---

## 4. AIR QUALITY

### 4.1 OpenAQ v3 — 🟡 Stage-2-verified, key configured

- **What:** global station/measurements aggregator; Egypt inventory = **4
  PM2.5 locations** (Stage 2 live `countries_id=162`): AirNow government
  monitors **1621200 "Cairo" (30.04147, 31.23289)** and **352828**, plus two
  AirGradient community devices (6528506, 6552064).
- **Variables/depth:** PM2.5 (and other parameters where sensors exist);
  hourly measurements; station 1621200 history probed back to 2024 with
  `percentComplete=100`; 717 genuine hourly PM2.5 rows (2025-02-02→03-04)
  already in PERN DB. The monitor's latest OpenAQ value is stale (2025-03-04)
  — dormant in OpenAQ at Stage 2.
- **Auth/env:** `OPENAQ_API_KEY` SET; `X-API-Key`. Register:
  `https://explore.openaq.org/register`; docs `https://docs.openaq.org/`.
- **License:** platform open; per-provider data terms (AirNow = US public
  domain; AirGradient = community terms). Preserve provider attribution.
- **Egypt role:** strongest available **Class-A PM2.5 labels** (AirNow rows);
  AirGradient = Class C. Also the bulk open-data archive on AWS exists (cited
  in Track C [R1]) for history beyond the 92-day request window.
- **W2 note:** no new probe; see `PROVIDER_RESEARCH.md §1`.

### 4.2 WAQI / aqicn — 🟡 credential-blocked; IAQI ≠ concentration

- **What:** station/city AQI + per-pollutant IAQI; Egypt formally present
  (WAQI source list includes the Egyptian Meteorological Authority,
  `ema.gov.eg`), but Cairo station IDs/counts remain **UNKNOWN** without a
  token probe.
- **Auth/env:** `WAQI_API_KEY` **absent**; free token at
  `https://aqicn.org/data-platform/token/`; default quota 1,000 req/s per
  docs; terms: attribution to WAQI + originating EPA, non-commercial/no
  resale/no redistribution of cached archive.
- **Depth:** free JSON feed = current only; historical raw concentration/hourly
  via the separate WAQI Data Platform registered query (~2012+); the
  downloadable database stores IAQI, not concentrations.
- **Role:** current AQI/IAQI context and station discovery only. **Not a
  PM2.5 concentration label through the existing adapter.** Full procedure in
  `WAQI_ASSESSMENT.md §3`.

### 4.3 Sensor.Community — 🟡 keyless; zero live Cairo stations

- Live box probe (29.5–30.5 N, 30.5–32.0 E) returned HTTP 200 with 0 stations;
  DB holds 296 historical rows from device 92531 (Class C). Keyless community
  API (`data.sensor.community`). License terms not re-verified this session
  (see sensor.community). Role: dense community labels only via a deployment
  campaign; never A/B gate labels without co-location/calibration.

### 4.4 AirNow direct — 🟡 not probed; duplicated by OpenAQ

- AirNow API (`https://docs.airnowapi.org/`, own key) carries the same two
  Cairo government monitors already aggregated into OpenAQ. A second
  integration duplicates them; consider only if OpenAQ lag/dormancy persists
  and an AirNow key is granted. US public-domain observations.

### 4.5 EEAA — Egyptian Environmental Affairs Agency — ✅ W2-verified (closed data)

Site: `https://www.eeaa.gov.eg/` (Arabic-first; `/en-us/` returned the site's
404 shell this session; footer names EEAA under the Ministry of Local
Development and Environment).

**Verified pages (2026-12-30):**

- **National Ambient Air Pollution Monitoring Network** —
  `https://www.eeaa.gov.eg/Topics/77/25/Details` (canonical network child page
  `/Topics/77/25/40/Details`). Official current figures: **120 stations**
  total. Regional distribution: Greater Cairo 55, Alexandria 10, Delta 21,
  Upper Egypt 25, Sinai & Canal cities 9. Type: industrial 20, urban/residential
  63, traffic 11, reference 2, mixed-activity 22, mobile 2. The page describes
  the network as the reference for national air-quality indicators and
  multi-year change. **No data table, API, or download is exposed on the page.**
- **Air-quality forecast** — `https://www.eeaa.gov.eg/AqforeCast/Index`:
  server-rendered 3-day table for 8 regions (Delta, North Coast, Canal
  cities, Sinai, Greater Cairo, Upper Egypt, New Valley, Red Sea). Values are
  the **Ventilation Index (VI, 0–10; poor/fair/good bands)** plus narrative on
  boundary-layer height and inversions — **not PM/NO₂/O₃ concentrations and
  not an API** (date/region selectors render the same page).
- **Monitoring reports & guides** —
  `https://www.eeaa.gov.eg/QualityReport/Index`: lists e.g. the *Guide for
  Continuous Real-Time Water-Quality Monitoring Stations, 2026 edition* and
  quarterly noise reports; **file download requires name, organisation,
  phone, email, password, purpose + captcha** ("register or log in"). The page
  asks researchers to send the final report/paper to `eeaa@moenv.gov.eg`.
- **Other official sections:** freshwater `/Topics/76/sub/147/index`,
  lakes `/Topics/76/sub/154/index`, wastewater `/Topics/76/sub/155/index`,
  protectorates `/Topics/85/36/Details`, wild-plant species database
  `/ListWildPlants/Index`, central lab `/Topics/66/34/Details`, environmental
  indicators `/Topics/66/29/Details`, reports `/Reports/Index`.

**API/portal verdict:** ⛔ no open API or open-data portal linked from the
current site map; ❓ an undocumented internal/legacy API cannot be ruled out,
but none should be assumed. Guessed national open-data hosts
(`data.gov.eg`, `www.data.gov.eg`, `opendata.gov.eg`) all failed to connect
(HTTP 000) from this environment — **not proof of non-existence**, just
unverified.

**Role:** the 120-station network is the natural **Class-A label source** for
Egyptian air ML, but only via (a) a formal data-sharing request to
`eeaa@moenv.gov.eg` (station metadata, parameters, hourly/daily series, QA
docs), or (b) registered report downloads. Any delivered file should enter
through the W4 station registry with source documents and provenance.

### 4.6 CAMS (model) and Sentinel-5P (column)

- **CAMS via Open-Meteo Air Quality** is PERN's operational keyless model
  path (the `sentinel_5p` source is correctly classified `regional_model`).
  W2 live probe:
  `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=30.04&longitude=31.23&start_date=2025-02-02&end_date=2025-02-03&hourly=pm2_5,nitrogen_dioxide,ozone`
  returned hourly µg/m³ values for the exact label window. **Provenance
  (CAMS forecast vs reanalysis blend), archive start and retention are W3's
  to document** — do not label these as observations.
- **CAMS EAC4 reanalysis** 🟡 [R3]: 0.75°, 3-hourly, 2003–2025, PM2.5/PM10/NO₂/
  O₃/SO₂/CO via ADS (`https://ads.atmosphere.copernicus.eu/datasets/cams-global-reanalysis-eac4`).
  Direct ADS needs an account/key; the existing `cams-source.js` Basic-auth
  scheme must be re-checked against current ADS auth before use.
- **Sentinel-5P/TROPOMI** 🔵 [R2]: column NO₂/O₃/SO₂/CO/aerosol, daily
  global; Egypt covered; not ingested. Access via CDSE
  (`https://dataspace.copernicus.eu/`); PERN already has CDSE Sentinel-Hub
  client credentials but no TROPOMI product client. Role: spatial predictor
  for plume/column patterns, not surface concentration truth.

---

## 5. METEOROLOGY

### 5.1 NASA POWER — ✅ W2-verified docs; keyless; already integrated

- Endpoint used by PERN: `https://power.larc.nasa.gov/api/temporal/daily/point`
  (adapter `power-source.js`, params `T2M,T2M_MAX,T2M_MIN,PRECTOTCORR,RH2M,WS2M`,
  community AG).
- Current Daily API docs (`https://power.larc.nasa.gov/docs/services/api/temporal/daily/`,
  fetched W2): served on a **0.5° × 0.5° global grid**; daily UTC and Local
  Solar Time series available **1981-01-01 to near-real-time**; up to 20
  parameters per point request (regional = 1 parameter); JSON/CSV/ASCII/
  NetCDF/ICASA. Hourly and monthly/climatology services also exist (hourly
  depth not re-checked).
- POWER's catalogue also contains **solar/radiation parameters** (CERES
  lineage); exact codes (e.g. all-sky shortwave) were not re-verified this
  session — query the POWER parameter dictionary before coding.
- **Auth/license:** no key; NASA open data policy; cite NASA POWER.
- **Egypt role:** robust gap-free **PREDICTOR** baseline for temperature,
  humidity, wind, precipitation and solar; coarse (~50 km) so not a station
  label. PERN already stores 258 POWER rows.

### 5.2 ERA5-Land — 🟡 Track-C-verified; CDS auth required

- 0.1° (~9 km), hourly, **1950–present**, soil layers to 289 cm;
  `https://cds.climate.copernicus.eu/datasets/reanalysis-era5-land` [R4].
- Global incl. Egypt. Auth: CDS account + personal access token / `cdsapi`
  credentials (absent; proposed `CDSAPI_KEY`). Copernicus license with
  attribution.
- **Role:** best gridded historical met/soil **PREDICTOR** for aligning the
  2025 labels and a baseline to beat; not ground truth (model reanalysis).

### 5.3 Open-Meteo forecast + historical archive — ✅ W2-verified for the label window

- Forecast already integrated keylessly (`open-meteo-source.js`).
- **Historical weather archive** W2 probe (Cairo 30.04/31.23, 2025-02-02→04):
  `https://archive-api.open-meteo.com/v1/archive?...&daily=temperature_2m_mean,precipitation_sum`
  returned real values (16.9/18.1/16.9 °C; 0 mm). The archive blends ERA5 and
  other reanalyses; docs `https://open-meteo.com/en/docs/historical-weather-api`.
- **Role:** fastest no-key historical met predictor for the 717 labels.
  Terms: free for non-commercial use; commercial use requires an Open-Meteo
  API key. Model product, not station truth.

### 5.4 NOAA Integrated Surface Database (ISD) — ✅ W2-verified Egypt station list

- Metadata file fetched:
  `https://www1.ncdc.noaa.gov/pub/data/noaa/isd-history.csv` → **87 rows with
  CTRY=EG**. Examples (name, ICAO, lat/lon, BEGIN→END as listed):

  | Station | ICAO | Lat, Lon | Record begin → END in file |
  |---|---|---|---|
  | CAIRO INTL | HECA | 30.122, 31.406 | 1943-10-31 → 2025-08-24 |
  | ALEXANDRIA / BORG EL ARAB INTL | HEBA | 30.918, 29.696 | 2004-05-10 → 2025-08-24 |
  | HURGHADA INTL | HEGN | 27.178, 33.799 | 1990-02-15 → 2025-08-24 |
  | ASYUT INTL | HEAT | 27.047, 31.012 | 1949-03-23 → 2025-08-24 |
  | SHARM EL SHEIKH INT | — | 27.967, 34.383 | 1997-09-01 → 2025-08-24 |
  | MINYA | HE25 | 28.083, 30.733 | 1938-10-02 → 2025-08-24 |
  | EL TOR | HETR | 28.209, 33.646 | 1938-11-01 → 2025-08-24 |
  | KHARGA | — | 25.450, 30.533 | 1957-01-01 → 2025-08-24 |
  | SOUTH OF VALLEY UNIVERSITY (Qena) | — | 26.200, 32.750 | 2004-05-10 → 2025-08-24 |

  (87 total; full list in the history CSV.)
- **Variables/depth:** hourly/sub-hourly synoptic observations —
  temperature/dew point, wind, sea-level pressure, visibility,
  precipitation, sky/weather codes (exact fields per ISD format doc); many
  stations from the 1940s or earlier. Data path
  `https://www.ncei.noaa.gov/data/global-hourly/`; product page
  `https://www.ncei.noaa.gov/products/land-based-station/integrated-surface-database`.
- **Caveat:** the fetched history snapshot shows `END=2025-08-24` for many
  active-looking airports — possible ISD ingestion lag for Egypt or a cached
  metadata snapshot; verify recent-year files before planning current labels.
- **Auth/license:** none; US Government public-domain / NCEI data policy.
- **Role:** genuine **station met LABELS** (for met models) and high-quality
  **covariates** for air/water/agri models; airport bias must be declared.
- Related daily source: GHCN-Daily (not separately probed).

### 5.5 Egyptian Meteorological Authority (EMA) — ❓ official, not accessible here

- `ema.gov.eg` / `www.ema.gov.eg` both returned HTTP 000 (connection failure)
  from the W2 environment; no open data API found. WAQI's assessment records
  EMA as a WAQI originating source. **Do not build an EMA scraper/API client
  without a verified endpoint or data agreement.** Potential official
  station-met label source via formal request.

### 5.6 EUMETSAT — 🔵 access path verified; Egypt coverage geometric

- **Access mechanics verified via the official `eumdac` package page**
  (`https://pypi.org/project/eumdac/`, v4.0.0, 2026-11-16, MIT-licensed
  client): Python ≥3.11 library/CLI for the EUMETSAT Data Store and Data
  Tailor APIs; user guide
  `https://user.eumetsat.int/resources/user-guides/eumetsat-data-access-client-eumdac-guide`;
  Data Store `https://data.eumetsat.int/`. Data access requires a EUMETSAT
  account and Data Store API credentials (no PERN env exists; proposed
  `EUMETSAT_CONSUMER_KEY/SECRET`). The MIT licence covers the **client**, not
  the data — data terms are per EUMETSAT policy/dataset.
- **Egypt coverage:** the 0° Meteosat geostationary full disk (MSG SEVIRI,
  now MTG FCI) covers Egypt; this is orbital geometry, not a separately
  probed product. Relevant families: rapid-scan visible/IR imagery,
  atmospheric motion/winds, **CM SAF** surface radiation/cloud products,
  **LSA SAF** land-surface temperature/ET/radiation. Product-level Egypt
  validation and latency were not checked.
- **Role:** PREDICTOR for radiation/cloud/land-surface and possible
  satellite-only met labels; not a substitute for ground stations.

---

## 6. SOIL & AGRICULTURE

### 6.1 ISRIC SoilGrids 2.0 — 🟡 repo-verified static product

- 250 m, 6 depth intervals; sand/silt/clay, bulk density, pH, SOC, N, CEC,
  coarse fragments, water-retention proxies; **no EC/salinity property**
  (property list verified in Track C [R5]).
- Access used by PERN `soilgrids-client.js`: WCS 1.0.0
  (`https://maps.isric.org/mapserv`) + WebDAV VRT
  (`https://files.isric.org/soilgrids/latest/data`); the REST API was paused
  at Track C time. CC-BY 4.0. Global incl. Egypt.
- **Role:** STATIC soil covariates; not dynamic moisture/temperature and not
  salinity truth.

### 6.2 FAO WaPOR v3 — ✅ W2-verified workspace terms; PERN client exists

- W2 live workspace metadata:
  `https://data.apps.fao.org/gismgr/api/v2/catalog/workspaces/WAPOR-3` →
  caption "FAO Water Productivity Open-access portal (WaPOR)",
  **UseConstraints = CC-BY 4.0 International**, **AccessConstraints = "Free
  access"**, contact `wapor@fao.org`. Grids listed: `L1-GRID`, `L2-GRID`,
  `L3-GRID`, `L3-GRID-E`, `L3-GRID-CROP-TYPE`.
- PERN `wapor-client.js` uses the keyless catalog
  (`.../api/v2/catalog/workspaces/WAPOR-3`, mapsets/rasters). Known products
  in code: **L2-AETI-D** (actual ET & interception, mm/day), **L2-RSM-D**
  (relative soil moisture, %), **L2-NPP-D** (net primary production),
  dekadal, 100 m.
- **Egypt coverage:** Egypt/Nile Delta is inside WaPOR's Africa/Near-East
  mandate and PERN already stores WaPOR observations for its Egyptian fields
  (Track C: 12 rows / 2 fields); the exact v3 spatial extent per level was
  not re-verified this session.
- **Auth caveat:** catalog/metadata is keyless as implemented; bulk raster
  download/service-account terms are exposed in the workspace links
  (`/data-access`, `/service-accounts`) but were not exercised — ❓ whether
  large raster pulls need a free FAO token is **UNKNOWN**; verify before
  building a bulk downloader.
- **Role:** PREDICTOR and an existing PERN product; RSM is a model-derived
  relative-moisture product, not in-situ soil-moisture labels.

### 6.3 NASA SMAP — 🔵 documented; Earthdata auth absent

- SMAP enhanced L3 radiometer soil moisture, ~9 km daily (Track C [R7]:
  `https://www.earthdata.nasa.gov/data/catalog/nsidc-cprd-spl3smp-e-002`).
  Global incl. Egypt (Nile Delta and desert contrasts). Free NASA Earthdata
  login required for NSIDC download (proposed `EARTHDATA_USER/PASS` or token).
- **Role:** PREDICTOR/BASELINE for soil-moisture models; satellite
  retrievals in hyper-arid/irrigated landscapes need local validation; not a
  station label.

### 6.4 ISMN — ⛔ no Egypt stations

- W2 fetched the complete contributing-network table at
  `https://ismn.earth/en/networks/` (AACES … YJG-SM). **No network or station
  in Egypt.** Africa entries: AMMA-CATCH (Benin/Niger/Mali), DAHRA (Senegal),
  **SD_DEM (Sudan, 1 station)**, TAHMO (West/East Africa). Download requires a
  free ISMN account (`/accounts/signup`); network data terms vary.
- **Role:** the defensible in-situ soil-moisture/temperature LABEL source
  globally, but **none inside Egypt**; only useful if scope widens to
  Sudan/North Africa or an Egyptian probe deployment is commissioned. Do not
  claim ISMN Egypt overlap (Track C left this as "must verify" — now verified
  negative).

### 6.5 Other agri/land predictors

- **ERA5-Land / Open-Meteo soil layers** (0–7 cm etc.): model soil
  moisture/temperature predictors; Open-Meteo `soil_moisture_0_to_1cm` and
  `soil_temperature_0cm` already fetched by the agri assessment runner.
- **Sentinel-2 L2A** (10 m; NDVI already in PERN; STAC + Sentinel Hub paths
  exist with SH creds SET) and **MODIS LAI/FPAR** (MCD15A3H v6.1, 500 m,
  4-day [R14]): PREDICTOR/derived products for EVI/LAI/VCI work.
- **No Egyptian in-situ soil-moisture or EC/salinity network was found
  open**; salinity labels would require lab/WoSIS points or local sampling
  (Track C §3.2).

---

## 7. RADIATION / AEROSOL

### 7.1 AERONET — ✅ W2-verified 5 Egyptian sites with data spans

Source list downloaded from the official current file
`https://aeronet.gsfc.nasa.gov/aeronet_locations_v3.txt` (generated
2026-12-30; 1,678 sites). Data spans below are from the v3 web service
(`print_web_data_v3`, L1.0 daily averages `AVG=20`, 1990→2026-12-30), parsed
by data-row date. They indicate days with returned L1.0 data, not necessarily
the full operational span; L2.0 availability was not checked.

| Site (exact AERONET name) | Lat | Lon | Elev. | City / region | L1.0 daily rows | First → last data date | Status inference |
|---|---:|---:|---:|---|---:|---|---|
| `Cairo_University` | 30.026167 | 31.207317 | 50 m | Greater Cairo (Cairo University) | 145 | 2004-10-29 → 2005-04-16 | Historical short campaign |
| `Cairo_EMA` | 30.080767 | 31.290067 | 70 m | Cairo, Egyptian Meteorological Authority area | 313 | 2005-04-13 → 2023-12-17 | Intermittent long record |
| `Cairo_EMA_2` | 30.080767 | 31.290067 | 70 m | same EMA site (current instrument) | 5,260 | 2010-04-26 → **2026-12-30** | **Active / near-real-time** |
| `El_Farafra` | 27.058000 | 27.990167 | 92 m | Farafra Oasis, New Valley (Western Desert) | 1,515 | 2014-03-04 → 2018-08-30 | Historical dust/desert site |
| `Qena_SVU` | 26.199924 | 32.747029 | 75.7 m | Qena, South Valley University (Upper Egypt) | 457 | 2018-12-21 → 2021-04-26 | Historical Upper-Egypt site |

(Other bbox hits such as Sede Boker, Eilat, Dead Sea, Wadi Rum are
Israel/Jordan, **not** Egypt.)

**Cross-source co-location bonus:** the Qena_SVU AERONET site
(26.199924, 32.747029) is essentially the same location as NOAA ISD station
"SOUTH OF VALLEY UNIVERSITY" (26.200, 32.750, §5.4) — aerosol + hourly
surface met at one Upper-Egypt point for the overlap period (2018-12→2021-04
AERONET vs ISD history). Cairo_EMA_2 (30.0808, 31.2901) is ~12 km from Cairo
Intl ISD/HECA (30.122, 31.406), not co-located but same urban area.

- **Variables:** multi-wavelength AOD (340–1640 nm), Ångström exponent,
  precipitable water (cm), and L2 inversion products (size distribution,
  SSA, refractive index) where available. Sample row confirms AOD + PW
  columns and `lev10` quality tag with `-999` fills.
- **Access/auth:** public web service, no key; bulk via the same CGI or the
  AERONET data download interface. Data policy: free use with attribution
  and PI acknowledgment; quality levels must be declared.
- **Role:** **LABEL for column aerosol/PW** and validation for TROPOMI/CAMS
  aerosol and solar-attenuation models; **not** a surface PM2.5 label (column
  vs boundary-layer concentration; dust-dominated Cairo mixtures). The
  active Cairo_EMA_2 record is the single most valuable new radiation/aerosol
  reference.

### 7.2 BSRN — ⛔ no Egyptian radiation stations

- BSRN station wiki (`https://wiki.pangaea.de/wiki/BSRN`, fetched W2)
  contains **zero** Egypt/Cairo mentions; overview
  `https://bsrn.awi.de/stations/overview/` points to PANGAEA/FTP retrieval.
  No high-quality baseline-surface-radiation station exists in Egypt in BSRN.
  (Regional neighbours such as Sede Boqer were not enumerated.)

### 7.3 Gridded radiation

- **NASA POWER** solar parameters (§5.1) — keyless daily/hourly irradiance
  predictors; verify parameter codes.
- **CAMS radiation service / Open-Meteo solar** — model irradiance
  (Track C C8 treats CAMS radiation as an external product to ingest, not an
  ML-from-clouds target).
- **EUMETSAT CM SAF / LSA SAF** (§5.6) — satellite radiation/cloud products;
  not probed at product level.
- **Role:** all are PREDICTOR/BASELINE; AERONET is the only local
  atmosphere-truth anchor found.

---

## 8. WATER QUALITY & QUANTITY

### 8.1 GEMStat / UNEP GEMS-Water — ✅ mechanics verified; Egypt count unknown

- Global database: **>61 million entries, >31,000 stations, >90 countries**
  (Jan 2026 update on `https://gemstat.org/about/data-availability/`); data
  span **1906–2023**; **600+ parameters** (temperature, DO, pH, EC, nutrients,
  organics, metals…); station types 61% river / 23% groundwater / 11% lake /
  4% reservoir. Africa is ~2% of stations; the list of countries reporting
  2024–25 data does **not** include Egypt.
- **Access (verified `https://gemstat.org/data-gemstat/data-portal/`):**
  portal `https://portal.gemstat.org/applications/` — select stations/country/
  catchment, then a contact form; download links emailed; **max 675 stations
  per self-service download**, larger via custom request
  (`/data-gemstat/data-portal/custom-data-request/`). Open-licensed subset
  (CC BY 4.0 or equivalent) on Zenodo, annual updates:
  `https://doi.org/10.5281/zenodo.13881899`.
- **License:** data remain property of providers; policy set per submission;
  attribution to originators + UNEP GEMS/Water mandatory.
- **Egypt status:** ❓ station count, parameters and latest year for Egypt are
  only visible inside the portal (W2 did not submit a download form). Do not
  quote an Egypt number.
- **Role:** the only readily accessible **multi-parameter water-quality LABEL
  source** (monthly/manual sampling → sparse pairs with hourly predictors);
  Track C §3.3 rates DO/temp/turbidity pilots C and EC/pH D given PERN's
  absent water predictors and 0 canonical water rows.

### 8.2 EEAA water monitoring — ✅ programme verified; data closed

- EEAA's own site has freshwater/lakes/wastewater topic sections and the
  gated **2026 Guide for Continuous Real-Time Water-Quality Monitoring
  Stations** (§4.5), evidencing an EEAA water station programme.
- Vendor case (Xylem/YSI, returned by search): EEAA's Central Water Quality
  Administration ran a continuous Nile monitoring programme from mid-2015,
  "nearly 1,000 km … with 20 monitoring stations", EXO2 sondes every 30 min
  measuring **temperature, conductivity, salinity, TDS, DO, pH, fDOM**,
  telemetered to the ministry:
  `https://smartwatermagazine.com/news/xylem-inc/xylems-water-monitoring-program-helps-protect-nile`.
  Treat station count/parameters as **vendor-published at article time**, not
  a current official inventory.
- **Role:** potentially strong high-frequency **Class-A/B water labels** if a
  data-sharing agreement is reached; no public endpoint exists.

### 8.3 MWRI / NWRC / NWQM and the "NWQMS" question — ✅ programme verified; acronym unverified

- **NWQM is real; "NWQMS" as a named Egyptian system was not verified.**
  World Bank project documents (P118090 ICR 2017; P1180C0 PAD 2012) use
  **"NWQM — National Water Quality Monitoring"** alongside MWRI, NRI and
  NWRC:
  - `https://documents1.worldbank.org/curated/en/409511497278130804/txt/ICR-Main-Document-P118090-2017-06-01-13-59-FINAL-06072017.txt`
  - `https://documents1.worldbank.org/curated/en/201241468022760012/txt/616700PAD0P1180C0disclosed070110120.txt`
- MWRI's own **2024 priorities PDF**
  (`https://www.mwri.gov.eg/wp-content/uploads/2024/10/MWRI-Priorities_CWW-2024.pdf`)
  lists *"Spatial Optimization of National Water Quality Monitoring Network
  in Egypt"* with **CLEQAM (lead), RIGW, DRI, NRI, CMRI, WMRI** and the
  Groundwater Sector — confirming the institutional family: Central
  Laboratory for Environmental Quality Monitoring, Research Institute for
  Groundwater, Drainage Research Institute, Nile Research Institute, Channel
  Maintenance Research Institute, Water Management Research Institute.
- Nile Basin Initiative training material
  (`https://nilebasin.org/`, WQM QA module) states **three national water
  monitoring networks**: MWRI central laboratories, Ministry of Health and
  Population, and EEAA; plus NIOF and IGSR for coastal waters; 39 water
  labs listed, only 4 accredited at the time.
- Historical scale (IWRA 2008 paper,
  `https://www.iwra.org/congress/2008/resource/authors/abs894_article.pdf`):
  **69 Nile sites** monitored by MWRI/NWRC on a **biannual** basis (2003
  reference), with a NATO real-time water-quality warning project then being
  deployed.
- **Groundwater (IGRAC Egypt profile, ✅ fetched via search result)**
  `https://un-igrac.org?p=3974`: **223 monitoring wells across 41 priority
  zones** (annual or less); data held in the MWRI Groundwater Sector;
  *"Egypt does not have open data (yet) … requested through MWRI."*
- **NWRC web presence:** `http://www.nwrc-egypt.org/` fetched (stale ©2013
  site, GIS unit mention, no data portal); `https://nwrc.gov.eg/` answered
  HTTP 406 to a HEAD request (host exists).
- **Role:** all MWRI/NWRC data are **potential offline LABELS** via formal
  request; no API should be assumed. Any "NWQMS API" in an old proposal is a
  project system, not a verified public service.

### 8.4 EWRA — Egyptian Water Regulatory Agency — 🟡 verified secondary; site unreachable

- Wikipedia's *Water supply and sanitation in Egypt* (W2 API extract) states
  **EWRA was established in 2006** to oversee service provision and regulatory
  enforcement; it publishes utility performance/cost-recovery indicators
  (e.g. affiliated-company rankings). `https://www.ewra.gov.eg/` and
  `https://www.ewra.org.eg/` both failed to connect (HTTP 000) from the W2
  environment — verify the current official domain via browser.
- **Role:** CONTEXT (regulated utilities, performance reports), not
  raw water-quality data.

### 8.5 EMRA — ⛔ not a water source (acronym disambiguation)

- `https://emra.gov.eg/` fetched W2: now the **Mineral Resources and Mining
  Industries Authority (MRMIA)** under the Ministry of Petroleum and Mineral
  Resources — geological mapping, mining licences, quarries, central
  laboratories (which also run paid water-sample analysis), investment maps.
  **No water-resources dataset or portal.** It should not appear in a water
  acquisition list except as a possible lab-services contact.

### 8.6 Cairo University / CUFE — ❓ academic partner, no open portal found

- Cairo University Faculty of Engineering (`http://www.eng.cu.edu.eg/`,
  domain seen in Wikipedia external links) houses irrigation/hydraulics and
  environmental engineering groups; Cairo University also hosted the
  2004–05 AERONET instrument (§7.1). No open environmental-data portal or
  API was verified this session. **Role:** potential data-holder/research
  partner for Nile water quality, hydrology and calibration studies;
  acquisition is by collaboration/data-sharing agreement, not download.

### 8.7 Regional and satellite water

- **Nile Basin Initiative** (`https://nilebasin.org/`) produces basin water-
  quality materials and may operate a basin information system; access not
  probed — ❓.
- **Sentinel-2/Landsat optical/thermal water products** (turbidity/TSS,
  chlorophyll-a, surface temperature) are research-grade and site-calibrated
  (Track C [R11]/[R12]); PERN has no water-mask or water-reflectance
  pipeline. Role: future PREDICTOR/retrieval, not a current label source.

---

## 9. ECOSYSTEMS, BIODIVERSITY & LAND

### 9.1 GBIF — ✅ W2-verified live Egypt count; keyless

- `GET https://api.gbif.org/v1/occurrence/search?country=EG&limit=0` →
  **count = 891,741** occurrence records (W2). Search API needs no key;
  bulk downloads use a GBIF account. Licence is per record (CC0 / CC-BY /
  CC-BY-NC mix) — inspect and attribute per dataset.
- **Role:** species/biodiversity LABELS and ecological context; not a
  time-series environmental monitor.

### 9.2 EEAA nature sections — ✅ pages exist; web-UI only

- Protectorates: `https://www.eeaa.gov.eg/Topics/85/36/Details` (permits and
  descriptions); wild-plant species database
  `https://www.eeaa.gov.eg/ListWildPlants/Index`. No API found; useful for
  protected-area/species context and possible label digitisation.

### 9.3 Protected Planet / WDPA — 🔵 not probed

- `https://www.protectedplanet.net/` supplies protected-area polygons
  (WDPA); API token required for programmatic access; Egypt coverage
  expected. Role: STATIC conservation mask/context.

### 9.4 NASA FIRMS — 🟡 integrated but unkeyed/quarantined

- Active-fire detections (MODIS/VIIRS), global incl. Egypt; PERN adapter
  reads `NASA_FIRMS_API_KEY` (absent) and 100 FIRMS rows are quarantined
  events in the DB. Free MAP key:
  `https://firms.modaps.eosdis.nasa.gov/api/`. Role: fire-event predictor for
  air-quality/ecosystem episodes; not a station label.

### 9.5 Vegetation/land products

- Sentinel-2 NDVI (already in PERN), MODIS EVI/LAI/FPAR [R13][R14], WaPOR NPP
  (§6.2), and EUMETSAT/LSA-SAF vegetation products (§5.6) cover Egypt.
  Role: PREDICTOR/derived ecosystem indicators; no Egyptian in-situ
  biodiversity/flux tower network was verified (FLUXNET Egypt not checked —
  ❓).

---

## 10. Prioritized acquisition list (with exact operator actions)

### P0-A — Unblock air-quality concentration labels (Stage-2 gate)

1. **Set the WAQI token (highest-leverage credential action).**
   - Register at `https://aqicn.org/data-platform/token/` (personal token).
   - Add exactly `WAQI_API_KEY=<token>` to `pern-backend/.env` and the
     deployment secret (never commit the value). The adapter reads it at call
     time; no code change required.
   - Verify: `configStatus()` → `{configured:true, apiKeyEnv:'WAQI_API_KEY'}`;
     then one Cairo `fetchByGeo` probe; record each returned `idx`,
     `city.geo`, `dominentpol`, and `iaqi` keys in the station registry
     design (W4). **Keep unit `iaqi`; do not map to µg/m³.**
   - For historical **raw concentrations**, submit a separate WAQI Data
     Platform registered query; do not scrape/redistribute.
2. **Maximise the existing OpenAQ key.** `OPENAQ_API_KEY` is already set; use
   `scripts/backfill-openaq-stations.js` (dry-run default; `--write` to
   insert; 92-day window cap per request — page/loop windows) to pull full
   histories for locations 1621200, 352828 (and community 6528506/6552064
   as Class C only). Consider the OpenAQ AWS archive for bulk history.
   Re-check whether 1621200 has resumed reporting before relying on current
   values.
3. **Request EEAA network data (offline, highest-value institutional action).**
   - Email `eeaa@moenv.gov.eg` (from the official site) requesting, for the
     120-station network: station list with coordinates/type/region,
     parameters, hourly (or finest available) PM2.5/PM10/NO₂/O₃/SO₂/CO
     series, QA/QC and calibration documentation, and licence to use for
     research/model training. Cite the research condition on
     `/QualityReport/Index` (offer final report).
   - In parallel, register an account on `eeaa.gov.eg` to download gated
     reports/guides (including the 2026 water-monitoring guide).
   - On arrival: register stations via the W4 registry as expected Class A/B
     with source documents; never auto-merge by name alone.

### P0-B — Align historical predictors to the 2025 labels (Stage-2 blocker #2)

4. **Use the verified keyless archive path first (W3 owns implementation):**
   Open-Meteo historical weather (`archive-api.open-meteo.com`) and Air
   Quality (`air-quality-api.open-meteo.com`) both returned Cairo data for
   2025-02-02→04 in W2 probes. Pull the full label window (2025-02-02→
   2025-03-04 plus lead-in) at each label station coordinate; record model
   provenance and the non-commercial terms.
5. **For authoritative reanalysis, create CDS/ADS credentials:** register at
   `https://cds.climate.copernicus.eu/` (ERA5-Land) and
   `https://ads.atmosphere.copernicus.eu/` (CAMS EAC4); create personal
   access tokens; configure `cdsapi`/env (proposed `CDSAPI_KEY`; reuse
   `CAMS_API_KEY` only after verifying the current ADS auth scheme against
   `cams-source.js`). Do not enable the legacy Basic-auth adapter blindly.

### P1 — New reference labels (met, aerosol, water)

6. **NOAA ISD station met (no credential).** Bulk-download the 87 EG
   stations from `https://www.ncei.noaa.gov/data/global-hourly/` using the
   history CSV to select IDs; prioritise HECA (Cairo), HEBA (Alex), HEAT
   (Asyut), HEGN (Hurghada), and the Upper-Egypt/Oasis sites. First verify
   2020–2025 file availability (the history `END=2025-08-24` anomaly).
   Treat as public-domain station met labels/covariates.
7. **AERONET (no credential).** Pull L1.5/L2 daily/all-point products for
   `Cairo_EMA_2` (active; 2010→present), `Cairo_EMA`, `Cairo_University`,
   `El_Farafra`, `Qena_SVU` via `print_web_data_v3`; record PI/attribution;
   use AOD/PW as aerosol labels and radiation covariates. Do not treat AOD
   as PM2.5.
8. **GEMStat Egypt (portal workflow, no API key).** In a browser, open
   `https://portal.gemstat.org/applications/`, filter country=Egypt, record
   station count/parameters/date range (fill the W2 unknowns), and request
   the download (≤675 stations; email link) or a custom request for more;
   also snapshot the Zenodo CC-BY subset DOI. Preserve per-station data
   provider attribution. Pair only after PERN has water predictors
   (Track C gates).
9. **MWRI/NWRC water data request.** Submit a formal request via MWRI/NWRC
   (`https://www.mwri.gov.eg/`, `http://www.nwrc-egypt.org/`) for NWQM Nile
   station series (NRI/CLEQAM), drains (DRI), groundwater (RIGW; 223 wells),
   and station metadata; reference the 2024 NWQM network-optimization
   project. Expect restricted data (IGRAC confirms no open groundwater data).
10. **EEAA water data request** can be combined with action 3 (the 20
    sonde stations / continuous WQ programme; parameters listed in §8.2).

### P2 — Predictor/coverage expansion (after labels and alignment)

11. **NASA Earthdata (SMAP):** create a free Earthdata account; configure
    `EARTHDATA_USER/PASS` (or token) for NSIDC SMAP 9 km soil moisture; use
    as predictor/baseline only. Do not pursue ISMN for Egypt (0 stations);
    consider SD_DEM (Sudan) only if scope widens.
12. **EUMETSAT:** register a EUMETSAT Data Store account, create API
    credentials, install `eumdac` (Python ≥3.11), and evaluate CM SAF
    radiation and LSA SAF land products over the Egypt bbox; proposed env
    names `EUMETSAT_CONSUMER_KEY/SECRET` (no PERN code reads them yet).
13. **Copernicus Sentinel expansion:** Sentinel-2 SH client credentials are
    already SET — verify the existing `/satellite/sentinelhub/*` routes; for
    STAC scene download set `COPERNICUS_TOKEN/REFRESH_TOKEN` (or implement
    client-credentials with the SH id/secret). Add a Sentinel-5P/TROPOMI
    client only as a column-predictor feature.
14. **NASA FIRMS (optional):** request a free MAP key and set
    `NASA_FIRMS_API_KEY` to raise limits; keep fire events as predictors.
15. **Ecosystem context (no credential):** pull GBIF Egypt occurrences via
    the keyless API (respect per-record licences); digitise EEAA
    protectorate/plant lists; add WDPA polygons with a Protected Planet
    token if the API is used.
16. **Community monitoring (non-credential, long-lead):** a Sensor.Community /
    AirGradient deployment campaign in Cairo/Alex/Delta is the only route to
    dense community labels; these remain Class C unless co-located and
    calibrated against EEAA/AirNow instruments.

### Explicit "do not" list

- Do **not** set up a scheduled job that treats WAQI IAQI as µg/m³.
- Do **not** train a CAMS/ERA5/SMAP/WaPOR corrector on those same products as
  labels; use station truth (or clearly label the exercise as model
  emulation).
- Do **not** invent EEAA, NWQMS, EMA, EWRA or MWRI API endpoints; if a
  contact shares one, document it with the agreement and probe it read-only.
- Do **not** quote an Egypt GEMStat station count or EEAA historical depth
  that was not observed in a portal/file.
- Do **not** commit any token; `.env` stays local and deployment secrets stay
  in the secret manager.

---

## 11. Evidence log (W2 live actions, 2026-12-30)

| # | Target | Action | Result |
|---|---|---|---|
| 1 | `aeronet_locations_v3.txt` | download + bbox/keyword filter | 1,678 sites; 5 Egypt sites |
| 2 | AERONET `print_web_data_v3` | L1.0 daily, 1990→2026-12-30, 5 sites | spans/counts in §7.1 (Beijing control query returned 310 KB, proving endpoint) |
| 3 | `eeaa.gov.eg` air topic + network page | fetch | 120-station table; no API |
| 4 | EEAA `/AqforeCast/Index` | fetch | VI-only 3-day regional table |
| 5 | EEAA `/QualityReport/Index` | fetch | registration/captcha gate; 2026 WQ station guide listed |
| 6 | `ismn.earth/en/networks/` | fetch full table | 0 Egypt; SD_DEM Sudan only nearby |
| 7 | GBIF API | `occurrence/search?country=EG&limit=0` | count 891,741 |
| 8 | POWER daily API docs | fetch | 0.5° grid; daily 1981→NRT; limits |
| 9 | GEMStat data / availability / portal pages | fetch ×3 | 61M+/31k+/90+; 1906–2023; portal 675 cap; Zenodo DOI |
| 10 | NOAA `isd-history.csv` | download + CTRY=EG filter | 87 stations; END anomaly noted |
| 11 | Wikipedia API | EWRA / Egypt W&S / NWRC searches + extract | EWRA est. 2006; institutional names |
| 12 | Web search (recovered after 429s) | NWQMS/NWQM Egypt | MWRI PDF, NBI module, IWRA 2008, WB P118090/P1180C0, IGRAC, Xylem case |
| 13 | WaPOR workspace JSON + grids | API GET | CC-BY 4.0; Free access; L1/L2/L3 grids |
| 14 | `pypi.org/project/eumdac/` | fetch | eumdac 4.0.0; MIT client; Data Store/Tailor |
| 15 | `emra.gov.eg` | fetch | MRMIA mining mandate; water labs only as service |
| 16 | BSRN wiki station page | fetch + Egypt/Cairo scan | 0 matches |
| 17 | Open-Meteo archive + AQ | Cairo 2025-02-02→04 probes | both returned data for label window |
| 18 | Domain reachability | curl HEAD/GET | `nwrc-egypt.org` 200; `nwrc.gov.eg` 406; `ema.gov.eg`, `ewra.gov.eg`, `ewra.org.eg`, `data.gov.eg*` = 000 |
| 19 | Local `.env` | presence-only key check | §2 table; no values printed |

Inherited (not re-probed): OpenAQ 4-station inventory and 717 rows, WAQI
IAQI semantics, Sensor.Community zero live stations, CAMS/Open-Meteo
classification, SoilGrids/WaPOR/SMAP/ERA5-Land/EAC4/GEMStat global figures
as cited in Stage 2 + Track C references [R1]–[R14].

## 12. Open unknowns for the next worker / operator

1. WAQI Cairo station inventory and whether the token exposes any raw
   concentration field.
2. EEAA: existence of any documented machine interface; actual historical
   depth/parameters of the 120-station network; data-sharing terms.
3. GEMStat portal Egypt station/parameter/year counts (requires interactive
   session or form).
4. NWQMS: whether this is a specific MWRI/NWRC system name, a donor-project
   label, or a confusion with NWQM — confirm with MWRI/CLEQAM.
5. ISD Egypt recent-year completeness (2025-08 END anomaly).
6. AERONET L2.0 spans and PI/contact details per site; whether Cairo_EMA_2
   reports in near-real-time to AERONET.
7. WaPOR v3 raster bulk-download auth and exact Egypt coverage per level.
8. EUMETSAT product-level Egypt coverage/latency and data licence; CM SAF
   radiation record length over Egypt.
9. EMA open-data policy and current official domain; EWRA current domain.
10. Any Egyptian flux-tower / eddy-covariance or soil-moisture network in
    academic literature (not searched this session due to search rate
    limits); Cairo University/CUFE datasets.
11. Open-Meteo AQ archive provenance/retention for the 2025 window (W3).

## 13. Key references (all real URLs used)

**Egyptian authorities**
- EEAA home: https://www.eeaa.gov.eg/
- EEAA air network: https://www.eeaa.gov.eg/Topics/77/25/Details (canonical `/Topics/77/25/40/Details`)
- EEAA forecast: https://www.eeaa.gov.eg/AqforeCast/Index
- EEAA reports/gated downloads: https://www.eeaa.gov.eg/QualityReport/Index
- EEAA protectorates: https://www.eeaa.gov.eg/Topics/85/36/Details
- EEAA wild plants DB: https://www.eeaa.gov.eg/ListWildPlants/Index
- EMRA/MRMIA: https://emra.gov.eg/
- NWRC: http://www.nwrc-egypt.org/ ; https://nwrc.gov.eg/
- MWRI 2024 priorities (NWQM project, CLEQAM/RIGW/DRI/NRI): https://www.mwri.gov.eg/wp-content/uploads/2024/10/MWRI-Priorities_CWW-2024.pdf
- IGRAC Egypt groundwater: https://un-igrac.org?p=3974
- NBI water-quality module: https://nilebasin.org/
- IWRA 2008 Nile monitoring: https://www.iwra.org/congress/2008/resource/authors/abs894_article.pdf
- World Bank P118090 ICR: https://documents1.worldbank.org/curated/en/409511497278130804/txt/ICR-Main-Document-P118090-2017-06-01-13-59-FINAL-06072017.txt
- World Bank P1180C0 PAD: https://documents1.worldbank.org/curated/en/201241468022760012/txt/616700PAD0P1180C0disclosed070110120.txt
- EEAA Nile sondes case (vendor): https://smartwatermagazine.com/news/xylem-inc/xylems-water-monitoring-program-helps-protect-nile
- CUFE: http://www.eng.cu.edu.eg/

**Air / model providers**
- OpenAQ docs: https://docs.openaq.org/ ; register https://explore.openaq.org/register
- WAQI API: https://aqicn.org/api/ ; token https://aqicn.org/data-platform/token/ ; data platform https://aqicn.org/data-platform/
- Sensor.Community: https://data.sensor.community/
- AirNow API docs: https://docs.airnowapi.org/
- CAMS EAC4: https://ads.atmosphere.copernicus.eu/datasets/cams-global-reanalysis-eac4
- CDSE: https://dataspace.copernicus.eu/ ; STAC https://stac.dataspace.copernicus.eu/v1 ; SH https://sh.dataspace.copernicus.eu/
- Sentinel-5P: https://www.esa.int/Applications/Observing_the_Earth/Copernicus/Sentinel-5P

**Met / radiation / soil / land**
- NASA POWER daily API docs: https://power.larc.nasa.gov/docs/services/api/temporal/daily/ ; API root https://power.larc.nasa.gov/api/
- ERA5-Land: https://cds.climate.copernicus.eu/datasets/reanalysis-era5-land
- Open-Meteo archive: https://open-meteo.com/en/docs/historical-weather-api ; AQ https://open-meteo.com/en/docs/air-quality-api
- NOAA ISD: https://www.ncei.noaa.gov/products/land-based-station/integrated-surface-database ; data https://www.ncei.noaa.gov/data/global-hourly/ ; history https://www1.ncdc.noaa.gov/pub/data/noaa/isd-history.csv
- AERONET: https://aeronet.gsfc.nasa.gov/ ; site list https://aeronet.gsfc.nasa.gov/aeronet_locations_v3.txt
- BSRN: https://bsrn.awi.de/ ; stations https://bsrn.awi.de/stations/overview/ ; wiki table https://wiki.pangaea.de/wiki/BSRN
- EUMETSAT Data Store: https://data.eumetsat.int/ ; eumdac https://pypi.org/project/eumdac/ ; guide https://user.eumetsat.int/resources/user-guides/eumetsat-data-access-client-eumdac-guide
- SoilGrids: https://www.isric.org/explore/soilgrids ; https://docs.isric.org/globaldata/soilgrids/
- WaPOR v3 catalog: https://data.apps.fao.org/gismgr/api/v2/catalog/workspaces/WAPOR-3
- SMAP enhanced: https://www.earthdata.nasa.gov/data/catalog/nsidc-cprd-spl3smp-e-002
- ISMN networks: https://ismn.earth/en/networks/
- MODIS LAI/FPAR: https://www.earthdata.nasa.gov/data/catalog/lpcloud-mcd15a3h-061
- GBIF: https://www.gbif.org/ ; API https://api.gbif.org/v1/
- WDPA: https://www.protectedplanet.net/
- FIRMS: https://firms.modaps.eosdis.nasa.gov/api/

**Water**
- GEMStat data: https://gemstat.org/data-gemstat/ ; availability https://gemstat.org/about/data-availability/ ; portal https://portal.gemstat.org/applications/ ; open subset https://doi.org/10.5281/zenodo.13881899

**Internal Phase-11 evidence**
- `docs/phase11/PHASE_11_STAGE_2_REPORT.md`
- `docs/phase11/data/acquisition/PROVIDER_RESEARCH.md`
- `docs/phase11/data/acquisition/PROVIDER_COVERAGE_MATRIX.md`
- `docs/phase11/data/acquisition/WAQI_ASSESSMENT.md`
- `docs/phase11/track-c-full.md` (references [R1]–[R14])
- Code: `pern-backend/services/sources/{openaq,waqi,sensor-community,cams,sentinel5p,power,nasa-firms,open-meteo}-source.js`, `services/{wapor-client,soilgrids-client,sentinelhub-client}.js`, `routes/agriculture.js`
