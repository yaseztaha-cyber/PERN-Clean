# WAQI Assessment — Stage 2 W3 (2026-12-30)

Scope: `D:\YASEZ_HOME\projects\PERN-Clean\` only. Owned code: `pern-backend/services/sources/waqi-source.js`.
Read-only context: `pern-backend/services/global-ingestion.js`, `data-normalizer.js`, `lib/units.js`, `station-alignment.js`.
No `.env` edited, nothing committed. No WAQI token was invented or used.

## 1. Code audit (waqi-source.js)

| Area | Finding |
|---|---|
| Token | Read **at call time** from `process.env.WAQI_API_KEY` (trimmed; blank = unset), sent as `?token=` to `https://api.waqi.info/feed/geo:<lat>;<lng>/` or `/feed/<city>/`. No `demo` token anywhere in the file. `configStatus()` / `isConfigured()` expose honest state; missing key never cached as configured. |
| Pollutant mapping — **the load-bearing point** | WAQI `iaqi.<p>.v` for pm25/pm10/o3/no2/so2/co is an **individual pollutant AQI sub-index (IAQI), dimensionless — not a concentration**. Adapter emits `{value, unit:'iaqi'}` for all six. Headline `data.aqi` is emitted separately as `aqi` (numeric or `null`). `dominant_pollutant` (`dominentpol`) is now carried so the headline is never assumed to be PM2.5. The adapter **never** copies headline `aqi` into `pm25`. Downstream `data-normalizer`/`lib/units` preserve `unit:'iaqi'` (no validated iaqi→µg/m³ conversion), and `station-alignment` rejects target values whose unit cannot convert to canonical `ug/m3` (`unit_missing_or_mismatch`) — so WAQI IAQI cannot silently become a PM2.5 concentration label. |
| Meteo mapping | `iaqi.t/h/p/w` → `temperature` (°C), `humidity` (%), `pressure` (hPa), `wind` (m/s), each `{value,unit}`. These are real measurements, not indices. |
| Station identity/coords | Live path: `station_id = String(idx)`, `source_id = waqi_<idx>`, `station_name = city.name`, `latitude/longitude = city.geo[]` — **provider station**, not the requested point. Non-numeric `idx`/geo (WAQI `-` sentinel) now → `null` instead of bogus strings. |
| Time | Prefers `time.iso`. Fallback `time.s` is station-local wall time; now combined with WAQI `time.tz` offset when present/valid. Previously appended `Z` (fabricated UTC, shifting observed time by the station offset) — fixed. No tz → `timestamp/observed_at` omitted (`unknown`), never invented. |
| Sentinels | WAQI `-` for unavailable `aqi`/`iaqi.v` previously passed through as strings. Now only finite numbers pass (`_finiteNumber`); sentinels → `null`. |
| Simulated fallback labelling | No-token and failure paths return `simulated:true` + `simulation_reason`, with **no** `station_id`/coords. `global-ingestion.fetchFromSource` drops `simulated===true` rows (never persisted/republished) and classifies unconfigured WAQI as `missing_config`. `fetchByCity` no-token path simulates neutrally with no coordinates (never claims Cairo for other cities). Caveat: simulated values are bare numbers (direct callers only; the global-ingestion path discards them before persistence). |

Pre-existing (not re-fixed here, already in working tree): call-time env read, `configStatus`, IAQI unit labelling, station id/coords, `observed_at` plumbing.

## 2. Official-docs verification (aqicn.org/api, fetched 2026-12-30)

**Verified** (https://aqicn.org/api/):
- Token required: "make sure to acquire your own token for all API access" via the data-platform token page. Quota: "All the API are subjected to quota. The default quota is 1,000 requests per second" (supported by UNEP). Larger quota by contacting WAQI.
- JSON API offers: station-level + city-level data, geo query, **individual AQI for all pollutants**, station name/coords, originating EPA, current weather, bounds/search, forecast 3–8 days.
- Usage limits: free; data cannot be sold, used in paid applications/services, or redistributed as cached/archived data; attribution to WAQI + originating EPA mandatory; unvalidated at publication.
- The `token=demo` example on the docs page is a documentation example only — **not production**, and is not used in this codebase.

**Verified** (https://aqicn.org/data-platform/):
- Historical data exists via the **Data Platform** (registration/query), ~2012 onwards; daily averages and a free downloadable database cover 380+ cities (COVID dataset 2015–now described).
- Crucially: database values are "already converted from the raw concentration … to the 'individual pollutant AQI' … left figures for PM2.5 correspond to the PM2.5 individual AQI (not concentration)"; overall AQI = max of individual AQIs. **Raw concentration & hourly data require a registered query** at the data-platform query page.
- Data-platform terms: not fully verified/validated; not for official comparison/reporting; attribution required.

**Unknown / not verified:**
- Cairo-specific station count, station IDs, PM2.5 availability, or update cadence. Egypt appears in the WAQI sources list ("Egyptian General Authority Meteorological", ema.gov.eg) — so Egyptian coverage formally exists — but no Cairo station inventory was verified from official pages (a guessed city URL 404'd; no token was used to probe). Do not claim Cairo reference stations until an operator-token probe enumerates them.
- Whether the free JSON feed returns any raw-concentration field (docs list "Pollutant raw concentration" under future functionality); the implemented feed/geo endpoints return IAQI only. **Unknown — assume IAQI-only via this adapter.**
- Exact per-token (vs per-second global) quota enforcement and demo-token limits — not stated on the fetched pages.

## 3. Recommendation

WAQI is viable for Stage-2 **AQI/IAQI reference labels only** (headline AQI + per-pollutant IAQI, with station identity/coords/time as mapped above), and **not** as PM2.5 µg/m³ concentration ground truth via this adapter. The task's "iaqi concentration mapping" is a misnomer: IAQI must keep `unit:'iaqi'` end-to-end (adapter → normalizer → alignment, which already rejects it as a concentration target). Concentration reference labels would require either (a) WAQI Data Platform raw-concentration/hourly delivery under a registered institutional query, or (b) a different concentration source (e.g. OpenAQ measurements). Inverting US-EPA breakpoints from IAQI to µg/m³ is lossy/non-unique and is **not** recommended.

Operator procedure (no secret values recorded anywhere):
1. Register at the WAQI data-platform token page (`aqicn.org/data-platform/token/`) and obtain a personal token; respect attribution + non-commercial/no-redistribution terms, or contact WAQI for larger quota.
2. Set exactly **`WAQI_API_KEY`** in the deployment environment / `.env` (never commit it). Restart/reload is not strictly required for the adapter (env is read at call time), but the process must see the new env.
3. Verify with `configStatus()` → `{configured:true, apiKeyEnv:'WAQI_API_KEY'}` before any live probe; probe `fetchByGeo` for a Cairo point and record returned `idx`, `city.geo`, `dominentpol`, and iaqi keys — only then claim Cairo coverage.
4. For historical concentration labels, register a separate Data Platform query for raw concentration/hourly data; do not relabel IAQI.

Live probe this session (honest unavailable, verbatim):
```json
{"configured":false,"apiKeyEnv":"WAQI_API_KEY","reason":"WAQI_API_KEY is not set; live WAQI requests cannot be made"}
```
(`WAQI_API_KEY present in env: false`; no live HTTP was attempted.)

## 4. Tests

`pern-backend/__tests__/p11-s2-w3-waqi.test.js` (10 tests, fixtures only): honest `configStatus` (incl. whitespace token), labelled simulated/no-HTTP fallback, IAQI≠concentration + headline-AQI separation, normalizer preserves `iaqi`, `-` sentinels → `null`, `time.s`+`time.tz` handling and no-fabricated-UTC, station identity from provider, coord-less `fetchByCity` simulation.
