# Historical Predictor Expansion — Cairo Label Window (Phase 11 Stage 3 W3)

- **Date:** 2026-12-30
- **Worker:** Stage 3 W3 — Historical Predictor Acquisition
- **Workspace:** `D:\YASEZ_HOME\projects\PERN-Clean\` only. The original/protected workspace was not touched.
- **Deliverables (new files only):**
  - `pern-backend/scripts/probe-historical-aq.js` — bounded, read-only GET probe (`node --check` clean).
  - `docs/phase11/data/egypt/HISTORICAL_PREDICTOR_EXPANSION.md` — this document.
- **Constraints honored:** no `.env` edits; **no database writes** — the probe imports no `pg`/DB module and issues HTTPS GETs only; no backfill/ingestion was implemented or executed; no existing file was modified by W3.

---

## 1. Why this exists

Stage 2 verified **717 genuine hourly PM2.5 observations** from the AirNow
government monitor **OpenAQ station 1621200 "Cairo"** (provider coordinates
**30.04147, 31.23289**, instrument "Government Monitor", Class A,
`time_precision=hour`, unit µg/m³), observed **2025-02-02 → 2025-03-04**
(`PHASE_11_STAGE_2_REPORT.md` §3–4).

The grid predictors already stored in `external_readings`
(`sentinel_5p`/CAMS and related rows) cover **2026-11 → 2026-12 only**.
The Stage 2 alignment join therefore found **zero temporal overlap** with the
2025 labels (Stage 2 report §6). `PROVIDER_RESEARCH.md` §6 named the
highest-leverage engineering action: *"fetching matching historical CAMS/ERA5
grid predictors for Feb–Mar 2025."*

W3 answers the acquisition question **before** any backfill is built: do the
historical Open-Meteo endpoints actually serve the required products for the
exact label window, at what resolution/provenance, and would the 717 labels
then align?

**Probe verdict: PASS.** Both endpoints return complete, non-null hourly
series for the entire window, in one request or via verified 10-day chunks.
The temporal blocker is removable; the **station-count/spatial gate is not**
(§6).

---

## 2. Verdict at a glance

| Question | Verified answer (2026-12-30, live GET) |
|---|---|
| Does Air Quality API accept `start_date`/`end_date` for 2025-02..03? | **Yes.** HTTP 200, 744/744 hours, all 6 pollutants 744/744 non-null, units µg/m³. |
| CAMS reanalysis or forecast archive? | For Cairo the default (`domains=auto`) resolves to **`cams_europe`** — the 0.1° European CAMS domain (series byte-identical to forced `domains=cams_europe`). Docs list both Europe forecast (Oct 2023+) and **Europe reanalysis (2013+)**; the API does not expose which one backs a given past hour. Forced `cams_global` is a **different** 0.4°/3-hourly-native series. |
| How far back does AQ go at Cairo? | Default/`cams_europe` requests are accepted from **2013-01-01** (2010 request → HTTP 400 `out of allowed range from 2013-01-01 to 2027-01-05`). `cams_global` documents Aug 2022 start; a 2021 `cams_global` request returns HTTP 200 with **all-null** arrays (0/48), not data. |
| Does archive-api serve ERA5/ERA5-Land met for the window? | **Yes.** Default archive model for this recent window is **ECMWF IFS 9 km** (`default === best_match === ecmwf_ifs`, identical series/grid). `models=era5` (0.25°) and `models=era5_seamless` (ERA5-Land surface + ERA5 wind/precip) return all variables; `models=era5_land` returns temperature/RH but **null arrays for precipitation/wind/direction** through Open-Meteo. ERA5 1940 slice also succeeds. |
| Chunked acquisition? | **Yes.** Four 10-day chunks per endpoint (240+240+240+24 rows) merge to an exact, strictly increasing 744-hour axis. |
| Could the 717 labels align **in time**? | **Yes, temporally.** The window contains exactly 744 hourly slots and the predictor series covers all of them; the 717 labels occupy a subset (744 − 717 = 27 fewer label-hours under the one-row-per-hour grouping; exact missing/duplicate hours need a future SELECT-only audit). Existing alignment accepts a predictor in the preceding 60 minutes (`[t−60min, t]`). |
| Does the Stage-3 gate then pass? | **No.** Distinct qualifying stations remain **1** (1621200) vs the required **≥20**. Pair count could approach ~717 (≥500), but the gate is an AND; the station/spatial-coverage condition still fails. Model grid cells are not stations. |

---

## 3. Availability matrix

All access is keyless HTTPS GET to `https://air-quality-api.open-meteo.com/v1/air-quality`
or `https://archive-api.open-meteo.com/v1/archive` (Open-Meteo free/non-commercial
terms; commercial use needs an API key; attribution to CAMS/Copernicus and
Open-Meteo is required). "Verified window" means a live request made by
`probe-historical-aq.js` on 2026-12-30.

### 3.1 Air-quality products (CAMS via Open-Meteo)

| Product (request selector) | Upstream source | Window / depth | Spatial & temporal resolution | Variables (as requested) | Access |
|---|---|---|---|---|---|
| **CAMS European domain** (`domains=cams_europe`; also the **auto default at Cairo**) | CAMS European air-quality forecast **and** CAMS European air-quality reanalysis (Copernicus ADS); Open-Meteo docs: forecast from Oct 2023, reanalysis **2013→** | Verified full label window **2025-02-02..03-04** (744 h); API-enforced range at this coordinate **2013-01-01..2027-01-05** | **0.1° (~11 km)**, native **hourly** per docs; resolved cell **30.0, 31.2** (5.59 km from station), elevation 40 m | `pm2_5`, `pm10`, `nitrogen_dioxide`, `ozone`, `carbon_monoxide`, `sulphur_dioxide` — all **µg/m³**; many more (dust, AQI, pollen, …) documented | Keyless GET, `start_date`/`end_date` inclusive, `timezone=UTC` |
| **CAMS Global domain** (`domains=cams_global`) | CAMS Global Atmospheric Composition Forecasts (Copernicus ADS) | Docs: **Aug 2022→**; label window verified. Pre-Aug-2022 dates return HTTP 200 with **null-filled** arrays (verified 2021-02: 0/48 non-null) | **0.4° (~45 km)**, native **3-hourly** per docs; Open-Meteo returns an **hourly** axis (resampled/interpolated); resolved cell **30.0, 31.199997** (~5.6 km) | Same six pollutants, same units; global-only variables also available | Same endpoint + `domains=cams_global` |
| CAMS Global Greenhouse Gas Forecast | CAMS GHG forecasts | Docs: Nov 2024→ (not probed; CO₂ not needed for PM2.5 labels) | 0.1°, 3-hourly | `carbon_dioxide` (ppm), methane | Same endpoint |

**Domain routing evidence (first-hand):** at Cairo the default response is
series-identical to forced `cams_europe` and differs from `cams_global`;
Cairo (30.041°N) sits at the southern edge of the CAMS Europe domain.
Forced `cams_europe` returns HTTP 400 `No data is available for this location`
for points outside it (verified for Lagos 6.52°N and Aswan 24.09°N), while
Lagos' default equals `cams_global`. A future backfill should therefore
**pin `domains=cams_europe` explicitly** rather than rely on `auto`, and
record the domain in stored metadata.

**Provenance caveat:** the JSON response contains no model/run/reanalysis
field. For past dates the European series may be reanalysis or archived
forecast/analysis depending on Open-Meteo's archive wiring; treat it as a
**retrospective model product**, not as an observation. If provenance certainty
or raw CAMS grids are required, use the Copernicus ADS directly (§3.3).

### 3.2 Meteorological products (ERA5 / IFS via the Archive API)

| Product (`models=`) | Source | Window / depth | Resolution | Variables verified for the window | Access |
|---|---|---|---|---|---|
| **Default / `best_match` / `ecmwf_ifs`** (all three returned identical series and grid) | ECMWF IFS archive (Open-Meteo Historical Weather docs: IFS 9 km, 2017→present) | Label window verified; docs state 2017→ | **~9 km**; resolved cell **30.052723, 31.190199** (**4.30 km** from station), elev 40 m | `temperature_2m` °C, `relative_humidity_2m` %, `precipitation` mm, `wind_speed_10m` km/h, `wind_direction_10m` ° — 744/744 non-null | Keyless GET `archive-api.open-meteo.com/v1/archive` |
| **ERA5** (`models=era5`) | ECMWF ERA5 single-level reanalysis (CDS) | Docs: **1940→**, ~5-day delay; label window **and** 1940-01 slice verified | **0.25° (~25 km)**, hourly; cell **30.0, 31.25** (4.9 km) | All five variables populated (e.g. first temp 12.5 °C, wind 12 km/h) | Same + `models=era5` |
| **ERA5-Land** (`models=era5_land`) | ERA5-Land reanalysis (CDS) | Docs table: **1950→** (the docs' citation text says 2001; moot for 2025) | **0.1° (~11 km)**, hourly; cell **30.0, 31.199997** (5.6 km) | Temp/RH populated (first 12.2 °C / 89 %); **`precipitation`, `wind_speed_10m`, `wind_direction_10m` come back as null arrays (0/48)** — Open-Meteo does not expose those ERA5 forcing variables under this model selector | Same + `models=era5_land` |
| **ERA5-Seamless** (`models=era5_seamless`) | ERA5-Land surface + ERA5 wind/precip merge (documented) | Label window verified | 0.1° cell **30.0, 31.199997** (5.6 km) | All five populated: temp/RH from land (12.2/89), wind/direction/precip from ERA5 (12 km/h, 55°, 0 mm) | Same + `models=era5_seamless` |

The naive slug `models=ifs` is rejected with HTTP 400
`Invalid value: Cannot initialize MultiDomains from invalid String value ifs`;
the working slug is **`ecmwf_ifs`**.

### 3.3 Authoritative alternatives if Open-Meteo provenance/resampling is insufficient

- **Copernicus ADS — CAMS European Air Quality Reanalysis** (0.1°, hourly, 2013→):
  <https://ads.atmosphere.copernicus.eu/datasets/cams-europe-air-quality-reanalyses>
- **CAMS European Air Quality Forecasts**:
  <https://ads.atmosphere.copernicus.eu/datasets/cams-europe-air-quality-forecasts>
- **CAMS Global Atmospheric Composition Forecasts** (0.4°, 3-hourly, Aug 2022→):
  <https://ads.atmosphere.copernicus.eu/datasets/cams-global-atmospheric-composition-forecasts>
- **CAMS global reanalysis (EAC4)** — long homogeneous global composition
  reanalysis, findable in the ADS catalogue (<https://ads.atmosphere.copernicus.eu/>);
  confirm current temporal extent at order time.
- **CDS ERA5 single levels** (1940→):
  <https://cds.climate.copernicus.eu/datasets/reanalysis-era5-single-levels>
- **CDS ERA5-Land** (1950→):
  <https://cds.climate.copernicus.eu/datasets/reanalysis-era5-land>

These require a Copernicus account/API token and deliver raw NetCDF/GRIB;
they are the fallback for bulk backfill, exact reanalysis provenance, or
variables Open-Meteo does not expose. W3 did not use them (no credentials
needed for the Open-Meteo proof).

---

## 4. Exact request shapes (all verified)

### 4.1 Air quality — canonical one-shot for the label window

```text
GET https://air-quality-api.open-meteo.com/v1/air-quality
    ?latitude=30.04147
    &longitude=31.23289
    &start_date=2025-02-02
    &end_date=2025-03-04
    &hourly=pm2_5,pm10,nitrogen_dioxide,ozone,carbon_monoxide,sulphur_dioxide
    &timezone=UTC
```

Single-line form (as printed by the probe):

```text
https://air-quality-api.open-meteo.com/v1/air-quality?latitude=30.04147&longitude=31.23289&start_date=2025-02-02&end_date=2025-03-04&hourly=pm2_5,pm10,nitrogen_dioxide,ozone,carbon_monoxide,sulphur_dioxide&timezone=UTC
```

For the **European domain explicitly** (recommended for a reproducible
backfill at Cairo), append `&domains=cams_europe`; for global append
`&domains=cams_global`.

Response contract (subset):

```json
{
  "latitude": 30.0, "longitude": 31.2, "elevation": 40.0,
  "timezone": "GMT", "utc_offset_seconds": 0,
  "hourly_units": {"time": "iso8601", "pm2_5": "μg/m³", "...": "..."},
  "hourly": {"time": ["2025-02-02T00:00", "..."], "pm2_5": [16.6, "..."], "...": []}
}
```

Errors are HTTP 400 with `{"error": true, "reason": "..."}`.

### 4.2 Meteorology — canonical one-shot

```text
GET https://archive-api.open-meteo.com/v1/archive
    ?latitude=30.04147
    &longitude=31.23289
    &start_date=2025-02-02
    &end_date=2025-03-04
    &hourly=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,wind_direction_10m
    &timezone=UTC
```

Add `&models=era5_seamless` (reanalysis-consistent, all five variables) or
`&models=era5` / `&models=ecmwf_ifs` to pin the source. Units returned:
`°C`, `%`, `mm`, `km/h`, `°`.

### 4.3 Verified value ranges for the exact window (744 h, zero nulls)

| Variable | Unit | First | Last | Min | Max |
|---|---|---:|---:|---:|---:|
| pm2_5 | µg/m³ | 16.6 | 31.9 | 7.2 | 62.2 |
| pm10 | µg/m³ | 28.6 | 37.0 | 11.3 | 141.2 |
| nitrogen_dioxide | µg/m³ | 33.6 | 52.2 | 7.6 | 102.1 |
| ozone | µg/m³ | 45.0 | 10.0 | 1.0 | 110.0 |
| carbon_monoxide | µg/m³ | 252 | 389 | 166 | 798 |
| sulphur_dioxide | µg/m³ | 30.9 | 58.5 | 18.2 | 197.2 |
| temperature_2m | °C | 13.4 | 13.3 | 6.7 | 23.8 |
| relative_humidity_2m | % | 87 | 72 | 20 | 99 |
| precipitation | mm | 0.0 | 0.0 | 0.0 | 0.2 |
| wind_speed_10m | km/h | 8.1 | 6.9 | 0.4 | 23.3 |
| wind_direction_10m | ° | 37 | 309 | 1 | 360 |

These are model values, not station measurements; they are predictor
candidates only.

### 4.4 Chunking (resilient backfill shape)

The probe's chunk path splits the inclusive range into 10-day pieces and
concatenates the hourly arrays. Verified chunk boundaries for this window:

```text
2025-02-02..2025-02-11 = 240 h
2025-02-12..2025-02-21 = 240 h
2025-02-22..2025-03-03 = 240 h
2025-03-04..2025-03-04 =  24 h
merged = 744 h, exactWindowMatch=true, strictlyIncreasing=true
```

A future backfill can use ≤31-day chunks (the one-shot 31-day request also
succeeds) with retry/backoff; chunks must be date-disjoint and the merged
axis checked against the expected UTC hour list, exactly as the probe does.

### 4.5 Exact error / edge responses observed

- AQ default domain, `start_date=2010-02-02`: HTTP 400
  `Parameter 'start_date' is out of allowed range from 2013-01-01 to 2027-01-05`.
- AQ `domains=cams_global`, 2021-02-02..03: HTTP 200 but `pm2_5`
  **0/48 non-null** (global archive begins Aug 2022; nulls, not an error).
- AQ `domains=cams_europe` at Lagos/Aswan: HTTP 400
  `No data is available for this location`.
- Archive `models=ifs`: HTTP 400
  `Invalid value: Cannot initialize MultiDomains from invalid String value ifs`
  (use `ecmwf_ifs`).
- Archive `models=era5_land` with wind/precip variables: HTTP 200 with
  **null arrays** for the unsupported variables (no 400).

---

## 5. Temporal alignment with the 717 labels

Facts the future alignment must respect (from the current code, not new
design):

- `services/station-alignment.js` configures **`maxTimeDeltaMin: 60`** and
  **`maxDistanceKm: 25`** for pm25/no2/o3. A predictor is eligible when
  `targetTime - 60min ≤ predictorTime ≤ targetTime` (backward-looking only;
  no future leakage), and the best feature is chosen by smallest time delta
  then smallest haversine distance.
- The resolved model cells are **4.30–5.59 km** from the station — well inside
  the 25 km distance window.
- `build-alignment-dataset.js` reads `external_readings` (SELECT only),
  treats `geo_scope` `regional`/`unknown` rows as the grid series, and calls
  the same alignment function.
- Observation time handling: the alignment service uses `observed_at` when
  the key exists and **never promotes the fetch `timestamp`** to observation
  time; naive ISO timestamps are interpreted as UTC.
- The OpenAQ `observed_at` is a **naive TIMESTAMP**; the backfill script pads
  its dedupe lookup by 48 h because the DB session timezone can shift naive
  values at window edges. A future predictor alignment should likewise
  normalize everything to UTC and audit the stored label instants first.

**Temporal conclusion:** the predictor axis covers every hour of
2025-02-02..2025-03-04 (744 slots). With hourly labels and the 60-minute
backward window, each of the 717 labels should find a same-hour or preceding
hour predictor regardless of whether the provider stamps the hour at its
start or end. A future SELECT-only audit should confirm: exact distinct
label hours, any sub-hour offsets, and the 27-slot difference versus 744
(744 − 717), before backfill is written.

**Retention trap (must be designed around):** `services/data-retention.js`
purges `external_readings` rows by the **`timestamp` column at 90 days**.
The OpenAQ backfill already solved the same problem with
`--timestamp-retrieval`: the row's `timestamp` is the ingestion instant
(survives retention) while `observed_at` keeps the true 2025 provider hour.
Historical predictor rows must use the same pattern, or they would be purged
within a retention cycle.

---

## 6. Why the spatial / station gate still fails

The Stage 3 gate is unchanged from Stage 2: **≥500 eligible Class A/B pairs
AND ≥20 distinct qualifying stations** (plus quality/coverage/leakage
requirements).

- The 717 labels come from **one** station (1621200). Historical predictor
  acquisition adds **grid cells, not stations**; the distinct-station count
  remains **1**, far below 20.
- Pair count is not the binding constraint here: up to ~717 labels could each
  pair with the single nearest model cell (≥500), but the gate is an **AND**;
  `assessReadiness(...)` still returns `DATA_INSUFFICIENT / BLOCKED`.
- One cell per product also means **no spatial generalization**: a model
  time series at 30.0/31.2 cannot teach a model how PM2.5 varies across
  Cairo. The 10/25/50 km spatial-sensitivity analysis changes pair counts,
  not station counts.
- Egypt has 4 OpenAQ PM2.5 stations in the inventory, but only 1621200 has
  the verified 2025 Class-A window here; acquiring predictors does not
  acquire new labels. More stations/credentials (e.g. WAQI token, EEAA data)
  remain the only way to move the station gate.
- **Model-product caveat:** CAMS PM2.5 used as a feature against OpenAQ PM2.5
  labels is model-vs-monitor fusion/bias correction — legitimate (the repo
  already classifies CAMS as `regional_model`, never truth), but it is not an
  independent observation and introduces train/serve consistency questions
  (historical reanalysis/archive product vs the forecast product served
  live). Met predictors (ERA5/IFS) are independent of the PM2.5 target.

---

## 7. Future backfill + alignment design (NOT implemented in W3)

W3 proves availability and records the exact request shape only. A later
implementation task should follow this design:

1. **Audit labels first (SELECT only).** Count distinct `observed_at` hours
   for `source_type='openaq'` / station 1621200 in the window; confirm UTC
   interpretation and the 717 vs 744 difference; verify whether `timestamp`
   is retrieval-stamped (it should be, per the retention workaround).
2. **Fetch layer.** Reuse the probe's URL builders, chunking (≤10–31 days),
   timeout, cap, and verification. Fetch:
   - AQ: six pollutants with **`domains=cams_europe`** pinned (optionally
     `cams_global` as a cross-check series);
   - met: `models=era5_seamless` for reanalysis-consistent temp/RH/wind/precip
     (or `ecmwf_ifs` to match the default recent archive);
   - optionally pad the request window by ~1 day on each side if feature
     engineering uses lagged/daily windows (the 60-minute alignment itself
     needs no padding).
3. **Persist via a dedicated writer + migration if needed.** Suggested row
   shape in `external_readings`: honest `source_type` such as
   `openmeteo_cams_europe_hist` / `openmeteo_era5_seamless_hist` (do **not**
   reuse the misleading `sentinel_5p` name), `geo_scope='regional'`,
   `station_id=NULL`, latitude/longitude = the **resolved cell center** from
   the response, `observed_at` = model hour (UTC), **`timestamp` = ingestion
   instant** (retention survival), `parameters = {var: {value, unit}}`,
   `provenance='regional_model'`, `is_simulated=false`, and product metadata
   (domain/model/resolution/request URL) in `raw_response` or `parameters`.
   Dedupe on the natural key (source, cell, hour, variable) following the
   OpenAQ writer's query-before-insert pattern. **Do not overwrite or mix
   into the 2026-11/12 rows.**
4. **Re-run the existing alignment builder** (`build-alignment-dataset.js`,
   SELECT-only) once rows exist. The 60-minute/25-km rules and UTC parsing
   already match; the 4.3–5.6 km cell distances pass. A future change may
   add explicit window/product filters and a new manifest version so 2025
   and 2026 grid products are reported separately.
5. **Validate honestly.** Time-based holdout (not random row splits),
   monitor-vs-model bias/error tables, leakage review of same-family CAMS
   features, and a train/serve product-consistency check. Even after
   successful backfill, report the dataset as **temporally aligned but
   single-station / spatially blocked** until ≥20 qualifying stations exist.

No code in steps 1–5 was written or executed by W3; the probe never connects
to PostgreSQL and never reads `.env`.

---

## 8. Reproducibility

```text
cd D:\YASEZ_HOME\projects\PERN-Clean\pern-backend
node --check scripts/probe-historical-aq.js
node scripts/probe-historical-aq.js
```

- Runtime verified: Node `v26.13.0` on win32 (global `fetch`; no dependencies).
- The probe is self-contained CommonJS, makes at most 40 GET requests
  (the recorded run used 25), enforces a 25 s timeout per request, prints
  status/resolved grid/units/per-variable counts/sample rows/window
  verification, and exits non-zero if the primary or chunked checks fail.
- Documentation sources:
  - Air Quality API: <https://open-meteo.com/en/docs/air-quality-api>
  - Historical Weather API: <https://open-meteo.com/en/docs/historical-weather-api>
  - Internal: `PHASE_11_STAGE_3_EXECUTION.md` (W3 ownership row),
    `PHASE_11_STAGE_2_REPORT.md` §3–6,
    `data/acquisition/PROVIDER_RESEARCH.md` §4/§6,
    `data/acquisition/PROVIDER_COVERAGE_MATRIX.md`,
    `pern-backend/services/station-alignment.js`,
    `pern-backend/scripts/build-alignment-dataset.js`,
    `pern-backend/scripts/backfill-openaq-stations.js`,
    `pern-backend/services/data-retention.js`.

---

## 9. Verbatim probe transcript

The block below is the unedited stdout of the final
`node scripts/probe-historical-aq.js` verification run, captured as UTF-8 by a
temporary assembly step (only the Markdown code fence was added). The run is
GET-only; it contacted no database, read no `.env`, and wrote no repository
files.

```text
=== Phase 11 Stage 3 W3 — historical predictor probe (Cairo) ===
generatedAtUtc: 2026-12-30T21:21:03.011Z
node: v26.13.0 platform: win32
target: OpenAQ station 1621200 "Cairo" (AirNow Government Monitor) (30.04147, 31.23289)
window: 2025-02-02 .. 2025-03-04 inclusive = 31 days = 744 hourly slots; timezone=UTC
safety: GET-only; no pg/db import; no .env read/write; no file writes; request cap 40; timeout 25000ms

=== 1/5 AIR QUALITY API — full label window, one request (default domain=auto) ===
request URL: https://air-quality-api.open-meteo.com/v1/air-quality?latitude=30.04147&longitude=31.23289&start_date=2025-02-02&end_date=2025-03-04&hourly=pm2_5,pm10,nitrogen_dioxide,ozone,carbon_monoxide,sulphur_dioxide&timezone=UTC
status: HTTP 200 ok=true elapsedMs=2974
resolved grid: {"latitude":30,"longitude":31.2,"elevation":40,"timezone":"GMT","utc_offset_seconds":0,"generationtime_ms":0.2783536911010742}
grid distance from station: 5.59 km (station 30.04147,31.23289 -> cell 30,31.2)
hourly_units: {"time":"iso8601","pm2_5":"μg/m³","pm10":"μg/m³","nitrogen_dioxide":"μg/m³","ozone":"μg/m³","carbon_monoxide":"μg/m³","sulphur_dioxide":"μg/m³"}
time axis: 744 rows; first=2025-02-02T00:00; last=2025-03-04T23:00
  pm2_5                  n=744 nonNull=744 nulls=0 first=16.6 last=31.9 min=7.2 max=62.2
  pm10                   n=744 nonNull=744 nulls=0 first=28.6 last=37 min=11.3 max=141.2
  nitrogen_dioxide       n=744 nonNull=744 nulls=0 first=33.6 last=52.2 min=7.6 max=102.1
  ozone                  n=744 nonNull=744 nulls=0 first=45 last=10 min=1 max=110
  carbon_monoxide        n=744 nonNull=744 nulls=0 first=252 last=389 min=166 max=798
  sulphur_dioxide        n=744 nonNull=744 nulls=0 first=30.9 last=58.5 min=18.2 max=197.2
sample rows (first / middle / last):
   {"i":0,"time":"2025-02-02T00:00","pm2_5":16.6,"pm10":28.6,"nitrogen_dioxide":33.6,"ozone":45,"carbon_monoxide":252,"sulphur_dioxide":30.9}
   {"i":372,"time":"2025-02-17T12:00","pm2_5":14,"pm10":25.7,"nitrogen_dioxide":13.9,"ozone":93,"carbon_monoxide":196,"sulphur_dioxide":42.9}
   {"i":743,"time":"2025-03-04T23:00","pm2_5":31.9,"pm10":37,"nitrogen_dioxide":52.2,"ozone":10,"carbon_monoxide":389,"sulphur_dioxide":58.5}
window verification: {"pass":true,"timeOk":true,"varsOk":true,"populated":true,"rows":744}

=== 2/5 HISTORICAL WEATHER ARCHIVE — full label window, default model ===
request URL: https://archive-api.open-meteo.com/v1/archive?latitude=30.04147&longitude=31.23289&start_date=2025-02-02&end_date=2025-03-04&hourly=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,wind_direction_10m&timezone=UTC
status: HTTP 200 ok=true elapsedMs=1460
resolved grid: {"latitude":30.052723,"longitude":31.190199,"elevation":40,"timezone":"GMT","utc_offset_seconds":0,"generationtime_ms":0.2624988555908203}
grid distance from station: 4.30 km (station 30.04147,31.23289 -> cell 30.052723,31.190199)
hourly_units: {"time":"iso8601","temperature_2m":"°C","relative_humidity_2m":"%","precipitation":"mm","wind_speed_10m":"km/h","wind_direction_10m":"°"}
time axis: 744 rows; first=2025-02-02T00:00; last=2025-03-04T23:00
  temperature_2m         n=744 nonNull=744 nulls=0 first=13.4 last=13.3 min=6.7 max=23.8
  relative_humidity_2m   n=744 nonNull=744 nulls=0 first=87 last=72 min=20 max=99
  precipitation          n=744 nonNull=744 nulls=0 first=0 last=0 min=0 max=0.2
  wind_speed_10m         n=744 nonNull=744 nulls=0 first=8.1 last=6.9 min=0.4 max=23.3
  wind_direction_10m     n=744 nonNull=744 nulls=0 first=37 last=309 min=1 max=360
sample rows (first / middle / last):
   {"i":0,"time":"2025-02-02T00:00","temperature_2m":13.4,"relative_humidity_2m":87,"precipitation":0,"wind_speed_10m":8.1,"wind_direction_10m":37}
   {"i":372,"time":"2025-02-17T12:00","temperature_2m":22.6,"relative_humidity_2m":22,"precipitation":0,"wind_speed_10m":13.1,"wind_direction_10m":222}
   {"i":743,"time":"2025-03-04T23:00","temperature_2m":13.3,"relative_humidity_2m":72,"precipitation":0,"wind_speed_10m":6.9,"wind_direction_10m":309}
window verification: {"pass":true,"timeOk":true,"varsOk":true,"populated":true,"rows":744}

=== 3/5 ATTRIBUTION MATRIX (bounded slice 2025-02-02..2025-02-03) ===

--- AQ domains=(default=auto) ---
request URL: https://air-quality-api.open-meteo.com/v1/air-quality?latitude=30.04147&longitude=31.23289&start_date=2025-02-02&end_date=2025-02-03&hourly=pm2_5,pm10,nitrogen_dioxide,ozone,carbon_monoxide,sulphur_dioxide&timezone=UTC
HTTP 200 ok=true elapsedMs=291 grid=30,31.2 elev=40 dist=5.6km times=48 [2025-02-02T00:00 .. 2025-02-03T23:00]
  pm2_5: 48/48 nonNull first=16.6 | pm10: 48/48 nonNull first=28.6 | nitrogen_dioxide: 48/48 nonNull first=33.6 | ozone: 48/48 nonNull first=45 | carbon_monoxide: 48/48 nonNull first=252 | sulphur_dioxide: 48/48 nonNull first=30.9

--- AQ domains=cams_europe ---
request URL: https://air-quality-api.open-meteo.com/v1/air-quality?latitude=30.04147&longitude=31.23289&start_date=2025-02-02&end_date=2025-02-03&hourly=pm2_5,pm10,nitrogen_dioxide,ozone,carbon_monoxide,sulphur_dioxide&timezone=UTC&domains=cams_europe
HTTP 200 ok=true elapsedMs=305 grid=30,31.2 elev=40 dist=5.6km times=48 [2025-02-02T00:00 .. 2025-02-03T23:00]
  pm2_5: 48/48 nonNull first=16.6 | pm10: 48/48 nonNull first=28.6 | nitrogen_dioxide: 48/48 nonNull first=33.6 | ozone: 48/48 nonNull first=45 | carbon_monoxide: 48/48 nonNull first=252 | sulphur_dioxide: 48/48 nonNull first=30.9

--- AQ domains=cams_global ---
request URL: https://air-quality-api.open-meteo.com/v1/air-quality?latitude=30.04147&longitude=31.23289&start_date=2025-02-02&end_date=2025-02-03&hourly=pm2_5,pm10,nitrogen_dioxide,ozone,carbon_monoxide,sulphur_dioxide&timezone=UTC&domains=cams_global
HTTP 200 ok=true elapsedMs=268 grid=30,31.199997 elev=40 dist=5.6km times=48 [2025-02-02T00:00 .. 2025-02-03T23:00]
  pm2_5: 48/48 nonNull first=12.1 | pm10: 48/48 nonNull first=14.2 | nitrogen_dioxide: 48/48 nonNull first=26.2 | ozone: 48/48 nonNull first=47 | carbon_monoxide: 48/48 nonNull first=221 | sulphur_dioxide: 48/48 nonNull first=21.1
ATTRIBUTION: default === cams_europe (pm2_5 series): true; same grid cell: true
ATTRIBUTION: default === cams_global (pm2_5 series): false; same grid cell: false

--- AQ domains=cams_europe at Lagos (6.5244,3.3792) — expected out-of-domain error ---
request URL: https://air-quality-api.open-meteo.com/v1/air-quality?latitude=6.5244&longitude=3.3792&start_date=2025-02-02&end_date=2025-02-03&hourly=pm2_5&timezone=UTC&domains=cams_europe
HTTP 400 API ERROR: {"error":true,"reason":"No data is available for this location"}

--- AQ domains=cams_europe at Aswan (24.09,32.9) — expected out-of-domain error ---
request URL: https://air-quality-api.open-meteo.com/v1/air-quality?latitude=24.09&longitude=32.9&start_date=2025-02-02&end_date=2025-02-03&hourly=pm2_5&timezone=UTC&domains=cams_europe
HTTP 400 API ERROR: {"error":true,"reason":"No data is available for this location"}

--- MET models=(default) full variable set ---
request URL: https://archive-api.open-meteo.com/v1/archive?latitude=30.04147&longitude=31.23289&start_date=2025-02-02&end_date=2025-02-03&hourly=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,wind_direction_10m&timezone=UTC
HTTP 200 ok=true elapsedMs=387 grid=30.052723,31.190199 elev=40 dist=4.3km times=48 [2025-02-02T00:00 .. 2025-02-03T23:00]
  temperature_2m: 48/48 nonNull first=13.4 | relative_humidity_2m: 48/48 nonNull first=87 | precipitation: 48/48 nonNull first=0 | wind_speed_10m: 48/48 nonNull first=8.1 | wind_direction_10m: 48/48 nonNull first=37

--- MET models=best_match full variable set ---
request URL: https://archive-api.open-meteo.com/v1/archive?latitude=30.04147&longitude=31.23289&start_date=2025-02-02&end_date=2025-02-03&hourly=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,wind_direction_10m&timezone=UTC&models=best_match
HTTP 200 ok=true elapsedMs=442 grid=30.052723,31.190199 elev=40 dist=4.3km times=48 [2025-02-02T00:00 .. 2025-02-03T23:00]
  temperature_2m: 48/48 nonNull first=13.4 | relative_humidity_2m: 48/48 nonNull first=87 | precipitation: 48/48 nonNull first=0 | wind_speed_10m: 48/48 nonNull first=8.1 | wind_direction_10m: 48/48 nonNull first=37

--- MET models=ecmwf_ifs full variable set ---
request URL: https://archive-api.open-meteo.com/v1/archive?latitude=30.04147&longitude=31.23289&start_date=2025-02-02&end_date=2025-02-03&hourly=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,wind_direction_10m&timezone=UTC&models=ecmwf_ifs
HTTP 200 ok=true elapsedMs=273 grid=30.052723,31.190199 elev=40 dist=4.3km times=48 [2025-02-02T00:00 .. 2025-02-03T23:00]
  temperature_2m: 48/48 nonNull first=13.4 | relative_humidity_2m: 48/48 nonNull first=87 | precipitation: 48/48 nonNull first=0 | wind_speed_10m: 48/48 nonNull first=8.1 | wind_direction_10m: 48/48 nonNull first=37

--- MET models=era5 full variable set ---
request URL: https://archive-api.open-meteo.com/v1/archive?latitude=30.04147&longitude=31.23289&start_date=2025-02-02&end_date=2025-02-03&hourly=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,wind_direction_10m&timezone=UTC&models=era5
HTTP 200 ok=true elapsedMs=407 grid=30,31.25 elev=40 dist=4.9km times=48 [2025-02-02T00:00 .. 2025-02-03T23:00]
  temperature_2m: 48/48 nonNull first=12.5 | relative_humidity_2m: 48/48 nonNull first=85 | precipitation: 48/48 nonNull first=0 | wind_speed_10m: 48/48 nonNull first=12 | wind_direction_10m: 48/48 nonNull first=55

--- MET models=era5_land full variable set ---
request URL: https://archive-api.open-meteo.com/v1/archive?latitude=30.04147&longitude=31.23289&start_date=2025-02-02&end_date=2025-02-03&hourly=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,wind_direction_10m&timezone=UTC&models=era5_land
HTTP 200 ok=true elapsedMs=420 grid=30,31.199997 elev=40 dist=5.6km times=48 [2025-02-02T00:00 .. 2025-02-03T23:00]
  temperature_2m: 48/48 nonNull first=12.2 | relative_humidity_2m: 48/48 nonNull first=89 | precipitation: 0/48 nonNull first=null | wind_speed_10m: 0/48 nonNull first=null | wind_direction_10m: 0/48 nonNull first=null

--- MET models=era5_seamless full variable set ---
request URL: https://archive-api.open-meteo.com/v1/archive?latitude=30.04147&longitude=31.23289&start_date=2025-02-02&end_date=2025-02-03&hourly=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,wind_direction_10m&timezone=UTC&models=era5_seamless
HTTP 200 ok=true elapsedMs=305 grid=30,31.199997 elev=40 dist=5.6km times=48 [2025-02-02T00:00 .. 2025-02-03T23:00]
  temperature_2m: 48/48 nonNull first=12.2 | relative_humidity_2m: 48/48 nonNull first=89 | precipitation: 48/48 nonNull first=0 | wind_speed_10m: 48/48 nonNull first=12 | wind_direction_10m: 48/48 nonNull first=55
ATTRIBUTION: default vs best_match: tempIdentical=true; windIdentical=true; gridIdentical=true (default 30.052723,31.190199 vs best_match 30.052723,31.190199)
ATTRIBUTION: default vs ecmwf_ifs: tempIdentical=true; windIdentical=true; gridIdentical=true (default 30.052723,31.190199 vs ecmwf_ifs 30.052723,31.190199)
ATTRIBUTION: default vs era5: tempIdentical=false; windIdentical=false; gridIdentical=false (default 30.052723,31.190199 vs era5 30,31.25)
ATTRIBUTION: default vs era5_land: tempIdentical=false; windIdentical=false (model wind null/absent); gridIdentical=false (default 30.052723,31.190199 vs era5_land 30,31.199997)
ATTRIBUTION: default vs era5_seamless: tempIdentical=false; windIdentical=false; gridIdentical=false (default 30.052723,31.190199 vs era5_seamless 30,31.199997)

=== 4/5 HISTORICAL-DEPTH / SLUG BOUNDARY CHECKS (2-day slices) ===

--- AQ default(auto) 2010-02-02..03 (expected 2013 CAMS-Europe floor) ---
request URL: https://air-quality-api.open-meteo.com/v1/air-quality?latitude=30.04147&longitude=31.23289&start_date=2010-02-02&end_date=2010-02-03&hourly=pm2_5&timezone=UTC
HTTP 400 API ERROR: {"error":true,"reason":"Parameter 'start_date' is out of allowed range from 2013-01-01 to 2027-01-05"}

--- AQ domains=cams_global 2021-02-02..03 (global archive starts Aug 2022) ---
request URL: https://air-quality-api.open-meteo.com/v1/air-quality?latitude=30.04147&longitude=31.23289&start_date=2021-02-02&end_date=2021-02-03&hourly=pm2_5&timezone=UTC&domains=cams_global
HTTP 200 ok=true elapsedMs=317 grid=30,31.199997 elev=40 dist=5.6km times=48 [2021-02-02T00:00 .. 2021-02-03T23:00]
  pm2_5: 0/48 nonNull first=null

--- ARCHIVE models=era5 1940-01-02..03 (documented ERA5 start) ---
request URL: https://archive-api.open-meteo.com/v1/archive?latitude=30.04147&longitude=31.23289&start_date=1940-01-02&end_date=1940-01-03&hourly=temperature_2m&timezone=UTC&models=era5
HTTP 200 ok=true elapsedMs=262 grid=30,31.25 elev=40 dist=4.9km times=48 [1940-01-02T00:00 .. 1940-01-03T23:00]
  temperature_2m: 48/48 nonNull first=6

--- ARCHIVE models=ifs (invalid slug; correct is ecmwf_ifs) ---
request URL: https://archive-api.open-meteo.com/v1/archive?latitude=30.04147&longitude=31.23289&start_date=2025-02-02&end_date=2025-02-03&hourly=temperature_2m&timezone=UTC&models=ifs
HTTP 400 API ERROR: {"error":true,"reason":"Invalid value: Cannot initialize MultiDomains from invalid String value ifs"}

=== CHUNKED PATH: AQ pollutants (chunkDays=10) ===
chunk 2025-02-02..2025-02-11: HTTP 200 rows=240 first=2025-02-02T00:00 last=2025-02-11T23:00
chunk 2025-02-12..2025-02-21: HTTP 200 rows=240 first=2025-02-12T00:00 last=2025-02-21T23:00
chunk 2025-02-22..2025-03-03: HTTP 200 rows=240 first=2025-02-22T00:00 last=2025-03-03T23:00
chunk 2025-03-04..2025-03-04: HTTP 200 rows=24 first=2025-03-04T00:00 last=2025-03-04T23:00
merged: rows=744 expected=744 exactWindowMatch=true strictlyIncreasing=true
  pm2_5                  n=744 nonNull=744 nulls=0
  pm10                   n=744 nonNull=744 nulls=0
  nitrogen_dioxide       n=744 nonNull=744 nulls=0
  ozone                  n=744 nonNull=744 nulls=0
  carbon_monoxide        n=744 nonNull=744 nulls=0
  sulphur_dioxide        n=744 nonNull=744 nulls=0

=== CHUNKED PATH: MET archive (chunkDays=10) ===
chunk 2025-02-02..2025-02-11: HTTP 200 rows=240 first=2025-02-02T00:00 last=2025-02-11T23:00
chunk 2025-02-12..2025-02-21: HTTP 200 rows=240 first=2025-02-12T00:00 last=2025-02-21T23:00
chunk 2025-02-22..2025-03-03: HTTP 200 rows=240 first=2025-02-22T00:00 last=2025-03-03T23:00
chunk 2025-03-04..2025-03-04: HTTP 200 rows=24 first=2025-03-04T00:00 last=2025-03-04T23:00
merged: rows=744 expected=744 exactWindowMatch=true strictlyIncreasing=true
  temperature_2m         n=744 nonNull=744 nulls=0
  relative_humidity_2m   n=744 nonNull=744 nulls=0
  precipitation          n=744 nonNull=744 nulls=0
  wind_speed_10m         n=744 nonNull=744 nulls=0
  wind_direction_10m     n=744 nonNull=744 nulls=0

=== 5/5 VERDICT ===
PASS  AQ one-shot: 744h x 6 pollutants complete
PASS  MET one-shot: 744h x 5 variables complete
PASS  AQ chunked merge reconstructs exact 744h window
PASS  MET chunked merge reconstructs exact 744h window
PROBE VERDICT: PASS — historically compatible hourly AQ + met predictors are retrievable for the exact 2025-02-02..2025-03-04 label window (one-shot and chunked).
requests made: 25/40; no database contacted; no .env read; no file written by this probe.
```
