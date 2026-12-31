# Historical Predictor Reconstruction — Open-Meteo CAMS + Archive Infrastructure

- **Date:** 2026-12-31
- **Worker:** Stage 4 W3 — Historical Predictor Reconstruction infrastructure
- **Workspace:** `D:\YASEZ_HOME\projects\PERN-Clean\` only (commands run from `pern-backend/`). The original/protected workspace was not touched.
- **Deliverables (new files):**
  - `pern-backend/scripts/fetch-historical-predictors.js` — generic, reusable, **read-only** chunked fetcher that emits normalized rows `{ts, source, variable, value, unit}` (`node --check` clean).
  - `docs/phase11/stage4/data/HISTORICAL_RECONSTRUCTION.md` — this document.
- **Constraints honored:** no database driver import and no DB connection/write; no `.env` read or edit; the only filesystem write the script can make is an optional `--out` cache JSON (the W3 smoke wrote one under the approved Temp directory); W3 did **not** create or write `docs/phase11/stage4/data/pm25-cairo-2025/` or `pern-ai/experiments/pm25_cairo_temporal/` — those are orchestrator-owned (see §8).
- **Upstream proof:** Stage 3 W3 `scripts/probe-historical-aq.js` and `docs/phase11/data/egypt/HISTORICAL_PREDICTOR_EXPANSION.md` (live probe verdict PASS for the exact 2025-02-02..2025-03-04 Cairo window). This document records the reusable fetch layer built from that proof; it does not re-run the full window.

---

## 1. Purpose and ownership boundary

The stored grid predictors in `external_readings` cover 2026-11/12, while the
published Cairo Class-A labels cover **2025-02-02 → 2025-03-04** (the Stage 2/3
recorded window: 717 hourly OpenAQ station 1621200 labels). Reconstructing
historically compatible predictors requires a repeatable, auditable fetch
path for the Open-Meteo Air Quality (CAMS) and Historical Weather Archive
(ECMWF IFS / ERA5) products.

W3 owns the **generic acquisition infrastructure and its semantics**:

- the parameterized, chunked, retryable fetcher;
- the exact request/response contract;
- the exact-hour merge and normalized row/cache schema;
- the retention warning any future persistence must respect;
- extension guidance for NO₂ / O₃ / PM10 windows.

The orchestrator owns the **actual PM2.5 aligned dataset and the temporal
bias experiment** under:

- `docs/phase11/stage4/data/pm25-cairo-2025/` (`manifest.json`, `labels.jsonl`, `predictors.json`, `pairs.jsonl`);
- `pern-ai/experiments/pm25_cairo_temporal/` and
  `docs/phase11/stage4/experiments/pm25-cairo-temporal-bias-study/`.

W3 did not write to those paths. Section §8 is a reserved fill-in area for the
orchestrator's build narrative; this document deliberately does not duplicate
or invent dataset counts.

---

## 2. Source semantics

All access is keyless HTTPS GET to two Open-Meteo endpoints. Open-Meteo free
terms apply (commercial use requires an API key); attribution to CAMS /
Copernicus and Open-Meteo is required on any redistribution.

### 2.1 Air Quality API — CAMS pollutants

- **Endpoint:** `https://air-quality-api.open-meteo.com/v1/air-quality`
- **Products:** CAMS European (`cams_europe`) and CAMS Global (`cams_global`)
  air-quality composition, exposed through Open-Meteo's hourly interface.
- **Cairo domain routing (first-hand Stage 3 evidence):** Cairo
  (30.04147°N, 31.23289°E) sits at the **southern edge of the CAMS Europe
  domain**. With the API default (`domains=auto`) the response is
  series-identical and grid-identical to forced `domains=cams_europe`
  (resolved cell **30.0, 31.2**, elevation 40 m, **≈5.59 km** from the
  station). Forced `cams_global` resolves to a different cell
  (30.0, 31.199997) and a different series.
- **Fetcher default:** `--aq-domain cams_europe` is **pinned explicitly**
  (the Stage 3 recommendation for reproducible Cairo reconstruction). Pass
  `--aq-domain auto` to reproduce the probe's unpinned request, or
  `--aq-domain cams_global` for the global product / cross-check series.
- **Resolution / depth:** CAMS Europe is documented at **0.1° (~11 km)**
  with native hourly values; Open-Meteo documents the Europe forecast from
  Oct 2023 and Europe reanalysis from **2013**. The API-enforced date range
  observed at this coordinate is **2013-01-01 .. 2027-01-05** (a 2010 request
  returns HTTP 400 `out of allowed range from 2013-01-01 to 2027-01-05`).
  `cams_global` is 0.4° (~45 km), native 3-hourly (Open-Meteo presents an
  hourly axis), documented from Aug 2022; pre-Aug-2022 dates return HTTP 200
  with **all-null arrays** rather than an error (verified for 2021-02).
- **Out-of-domain behavior:** forced `cams_europe` returns HTTP 400
  `No data is available for this location` for points outside the European
  domain (verified Lagos 6.52°N and Aswan 24.09°N). Use `auto`/`cams_global`
  for those geographies.
- **Provenance caveat:** the Air Quality JSON contains **no model/run/
  reanalysis field**. For past hours the European series may be CAMS
  reanalysis or archived forecast/analysis depending on Open-Meteo's archive
  wiring. Treat every value as a **retrospective model product**, never as a
  station observation. If exact reanalysis provenance or raw grids are
  required, go to the Copernicus ADS directly (Stage 3 doc §3.3).

### 2.2 Historical Weather Archive API — ECMWF IFS / ERA5 meteorology

- **Endpoint:** `https://archive-api.open-meteo.com/v1/archive`
- **Default / `best_match` / `ecmwf_ifs`:** for the Cairo 2025 window all
  three selectors returned **identical series and grid** (resolved cell
  **30.052723, 31.190199**, elevation 40 m, **≈4.30 km** from the station).
  Open-Meteo documents the ECMWF IFS archive at ~9 km from 2017 onward.
- **Fetcher default:** `--met-model ecmwf_ifs` (pinned; equivalent to the
  API default for this window and consistent with the orchestrator
  manifest's "ECMWF IFS family" source). Pass `--met-model default` to omit
  the `models` parameter entirely, or `era5` / `era5_seamless` /
  `era5_land` / `best_match`.
- **ERA5 (`models=era5`):** 0.25° (~25 km) reanalysis cell **30.0, 31.25**
  (≈4.9 km), documented back to **1940** (a 1940-01 slice was verified).
- **ERA5-Seamless (`models=era5_seamless`):** ERA5-Land surface variables
  merged with ERA5 wind/precip; all five default met variables populated.
- **ERA5-Land (`models=era5_land`):** temperature/RH populated, but
  `precipitation`, `wind_speed_10m`, `wind_direction_10m` come back as
  **null arrays** through Open-Meteo (HTTP 200, not an error). Do not use it
  alone for the five-variable met set.
- **Invalid slug:** `models=ifs` is rejected with HTTP 400
  `Invalid value: Cannot initialize MultiDomains from invalid String value ifs`;
  the working slug is **`ecmwf_ifs`**.

### 2.3 Variables and exact units

Units are copied **verbatim** from each response's `hourly_units`; the
fetcher never converts units. The live strings for the default variable
sets are:

| Group | Variable (`--aq-vars` / `--met-vars` name) | Unit string (verbatim) |
|---|---|---|
| aq | `pm2_5` | `μg/m³` (μ is U+03BC) |
| aq | `pm10` | `μg/m³` |
| aq | `nitrogen_dioxide` | `μg/m³` |
| aq | `ozone` | `μg/m³` |
| aq | `carbon_monoxide` | `μg/m³` |
| aq | `sulphur_dioxide` | `μg/m³` |
| met | `temperature_2m` | `°C` |
| met | `relative_humidity_2m` | `%` |
| met | `precipitation` | `mm` |
| met | `wind_speed_10m` | `km/h` |
| met | `wind_direction_10m` | `°` (meteorological degrees, clockwise from north) |

### 2.4 Time and space reference

- Every request sends **`timezone=UTC`**. The response nevertheless labels
  its timezone `"GMT"` with `utc_offset_seconds: 0`; the `hourly.time`
  entries are **naive UTC labels** of the form `YYYY-MM-DDTHH:MM` (no offset
  suffix).
- The fetcher converts each label to a canonical UTC ISO instant
  (`YYYY-MM-DDTHH:MM:SS.000Z`) **without using the host timezone**, so output
  is identical on machines set to any local zone.
- `start_date` / `end_date` are **inclusive dates**; a window of D days
  yields exactly `24 × D` hourly slots (2025-02-02..2025-03-04 = 31 days =
  **744 hours**).
- The requested coordinate is the station coordinate; the response
  `latitude`/`longitude` are the **resolved model grid-cell center**. Any
  future persistence/alignment must store the resolved cell, not the
  requested point, as the predictor location.

---

## 3. Exact request / response contract

### 3.1 Air Quality request

```text
GET https://air-quality-api.open-meteo.com/v1/air-quality
```

| Parameter | Value | Notes |
|---|---|---|
| `latitude` | float | required, [-90,90] |
| `longitude` | float | required, [-180,180] |
| `start_date` | `YYYY-MM-DD` | inclusive UTC |
| `end_date` | `YYYY-MM-DD` | inclusive UTC |
| `hourly` | comma-separated variable names | no spaces; commas sent literally |
| `timezone` | `UTC` | always |
| `domains` | `cams_europe` (fetcher default) / `cams_global` / omitted for `auto` | optional |

Canonical pinned request for the proven Cairo window (the fetcher's default
domain):

```text
https://air-quality-api.open-meteo.com/v1/air-quality?latitude=30.04147&longitude=31.23289&start_date=2025-02-02&end_date=2025-03-04&hourly=pm2_5,pm10,nitrogen_dioxide,ozone,carbon_monoxide,sulphur_dioxide&timezone=UTC&domains=cams_europe
```

The Stage 3 probe's canonical one-shot omitted `domains` (API `auto`) and
returned the same series.

### 3.2 Archive request

```text
GET https://archive-api.open-meteo.com/v1/archive
```

Same date/hourly/timezone parameters; the model selector is:

| Parameter | Value | Notes |
|---|---|---|
| `models` | `ecmwf_ifs` (fetcher default), `best_match`, `era5`, `era5_land`, `era5_seamless`, or omitted (`--met-model default`) | invalid slugs → HTTP 400 |

Canonical pinned request:

```text
https://archive-api.open-meteo.com/v1/archive?latitude=30.04147&longitude=31.23289&start_date=2025-02-02&end_date=2025-03-04&hourly=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,wind_direction_10m&timezone=UTC&models=ecmwf_ifs
```

### 3.3 Response contract (subset, with live Cairo values)

```json
{
  "latitude": 30.0,
  "longitude": 31.2,
  "elevation": 40.0,
  "timezone": "GMT",
  "utc_offset_seconds": 0,
  "generationtime_ms": 0.4,
  "hourly_units": {
    "time": "iso8601",
    "pm2_5": "μg/m³",
    "temperature_2m": "°C"
  },
  "hourly": {
    "time": ["2025-02-02T00:00", "2025-02-02T01:00"],
    "pm2_5": [16.6, 15.2],
    "temperature_2m": [13.4, 13.1]
  }
}
```

Contract rules the fetcher enforces per chunk:

- HTTP 2xx with a parseable JSON body and an `hourly.time` array;
- every requested variable is an array with **the same length as
  `hourly.time`** (otherwise the chunk is treated as failed);
- units are read from `hourly_units` and attached to every emitted row;
- the resolved grid metadata is captured from the first successful chunk of
  each group (all chunks of a group resolve to the same cell).

### 3.4 Error contract

- Deterministic API errors are **HTTP 400** with body
  `{"error": true, "reason": "..."}` (bad date range, out-of-domain, invalid
  model slug). The fetcher **does not retry 400s**; it fails fast and prints
  the `reason`.
- HTTP **429 / 5xx**, network errors and per-request timeouts are retried
  with exponential backoff (see §4.4).
- A 200 response with null-filled arrays (e.g. pre-Aug-2022 `cams_global`, or
  `era5_land` wind) is **not** an error: rows are emitted with `value: null`
  and counted in the completeness report.

### 3.5 Normalized row contract

Every row printed as JSONL on stdout (default `--print rows`) and every row
inside the cache envelope has **exactly these five keys, no extras**:

```json
{"ts":"2025-02-02T00:00:00.000Z","source":"openmeteo_aq_cams_europe","variable":"pm2_5","value":16.6,"unit":"μg/m³"}
```

| Key | Type | Meaning |
|---|---|---|
| `ts` | string | UTC ISO-8601 instant on the exact hour (`.000Z`) |
| `source` | string | Provenance token `openmeteo_<api>_<selector>` (grammar below) |
| `variable` | string | Open-Meteo hourly variable name |
| `value` | number \| null | Model value, or `null` when the product has no value for that hour |
| `unit` | string \| null | Unit copied verbatim from `hourly_units` |

Source token grammar:

- AQ: `openmeteo_aq_<aq-domain>` → `openmeteo_aq_cams_europe`,
  `openmeteo_aq_cams_global`, or `openmeteo_aq_auto`.
- Archive: `openmeteo_archive_<met-model>` →
  `openmeteo_archive_ecmwf_ifs`, `openmeteo_archive_era5`,
  `openmeteo_archive_era5_seamless`, `openmeteo_archive_era5_land`,
  `openmeteo_archive_best_match`, or `openmeteo_archive_default`.

These row-level tokens are the fetcher's provenance. They are **not**
database `source_type` values. If a later writer persists them, the Stage 3
doc §7 step 3 suggests honest source types such as
`openmeteo_cams_europe_hist` / `openmeteo_ecmwf_ifs_hist` (or
`openmeteo_era5_seamless_hist`), `geo_scope='regional'`,
`provenance='regional_model'`, `station_id=NULL`, and the **resolved** cell
coordinates. Do not reuse the misleading `sentinel_5p` name.

### 3.6 Cache envelope (`--out`)

`--out path.json` writes one pretty-printed JSON file (the only mutating
filesystem call the script performs). Its parent directory **must already
exist** — the script never creates directories — and this is validated
before any HTTP request is made. Schema `pern-clean/historical-predictors-cache@1`:

```text
{
  schema, tool, generatedAt, ok, strict,
  request: { lat, lon, start, end, timezone, vars, aqDomain, metModel,
             aqVariables, metVariables, chunkDays, timeoutMs, retries },
  endpoints: { aq, archive },
  resolvedGrid: { aq: {latitude, longitude, elevation, timezone, ...},
                  met: { ... } },
  units: { <variable>: <verbatim unit> },
  sources: [ <row source tokens> ],
  requestAttempts, rowCount, nullRowCount,
  completeness: [ { group, source, endpoint, domain|model, variables, chunks,
                    expectedHours, returnedAxisHours, exactAxis,
                    missingHours, extraHours, duplicateHourLabels,
                    valueConflicts, missingSample, extraSample,
                    variableStats: { v: {unit, expected, nonNull, nulls,
                                         min, max} } } ],
  chunks: [ { group, index, chunksTotal, start, end, url, httpStatus, ok,
              attempts, elapsedMs, returnedRows, firstHour, lastHour, error } ],
  rows: [ {ts, source, variable, value, unit}, ... ]
}
```

The envelope is an audit/cache artifact, not the orchestrator's immutable
dataset format. The orchestrator's `predictors.json` is columnar
(`{aq:{time,...}, met:{time,...}}`); the long-format rows here can be pivoted
or joined to that shape without another network fetch.

---

## 4. Chunking and exact-hour merge algorithm

### 4.1 Axis construction

1. Validate `--start`/`--end` as real `YYYY-MM-DD` calendar dates with
   `start <= end`; all arithmetic is UTC date arithmetic.
2. Build the **expected axis**: for each of the D inclusive days, 24 labels
   `YYYY-MM-DDT00:00 … T23:00` → `24D` labels.
3. Split the inclusive range into **date-disjoint chunks** of at most
   `--chunk-days` (default **10**, allowed 1..31). The final chunk is short.

For the proven 31-day Cairo window the chunk boundaries are exactly those
verified by the Stage 3 probe:

```text
2025-02-02..2025-02-11 = 10 days = 240 h
2025-02-12..2025-02-21 = 10 days = 240 h
2025-02-22..2025-03-03 = 10 days = 240 h
2025-03-04..2025-03-04 =  1 day  =  24 h
merged = 744 h
```

### 4.2 Fetch

4. For each selected group (`aq`, `met`), and each chunk in order, issue one
   GET with `timezone=UTC`, the pinned domain/model selector, and the
   group's variable list. Groups and chunks run **sequentially** (polite to
   the free API, deterministic ordering).
5. Validate the chunk payload (§3.3); record URL, status, attempts, timing,
   row count and first/last hour in `chunks[]`.

### 4.3 Exact-hour merge (not blind concatenation)

6. Index every returned hour label into a `Map<label, {variable: value}>`.
   Chunks are date-disjoint, so duplicate labels are unexpected but handled:
   - identical duplicate values are harmless;
   - a null filled by a populated duplicate is accepted;
   - two populated values that disagree increment `valueConflicts` and the
     first non-null value is retained deterministically.
7. Compute axis differences against the expected list:
   `missingHours` (expected but absent) and `extraHours` (returned but not
   expected).
8. Emit rows by **walking the expected axis in order**, not the returned
   arrays: one row per expected hour × variable, with `value: null` for any
   missing slot. This guarantees the output axis is exactly the requested
   window and makes gaps explicit instead of shifting later hours.
9. Convert labels to `.000Z` UTC instants, attach source token and verbatim
   unit, then sort all rows by `ts`, requested group order, and requested
   variable order.

### 4.4 Reliability controls

- **Timeout:** `AbortController` aborts each request after `--timeout-ms`
  (default 25 000 ms).
- **Retry:** network errors, timeouts, HTTP 429 and 5xx are retried up to
  `--retries` (default 3) with exponential backoff
  (`500ms × 2^attempt + jitter`). HTTP 400 fails immediately.
- **Cap:** a global `--max-requests` attempt cap (default 120) aborts a
  runaway run. Each retry counts toward the cap.
- **Exit codes:** `0` when every group's axis is exact and there are zero
  value conflicts (and, with `--strict`, zero null rows); `1` after a
  retries-exhausted fetch failure or a structural/strict failure (a cache
  file is still written for completed merges with `ok:false`); `2` for
  argument/configuration errors.

---

## 5. Retention-timestamp warning (read before any DB persistence)

`services/data-retention.js` registers the global rule

```js
{ table: 'external_readings', column: 'timestamp', days: 90 }
```

and `models/retention.js` executes, hourly via the retention service
interval:

```sql
DELETE FROM external_readings
WHERE timestamp < NOW() - INTERVAL '90 days';
```

Consequences for reconstructed 2025 predictors:

- The purge key is the **`timestamp` column**, not `observed_at`. The
  `timestamp` column is normally the **ingestion/retrieval instant** in the
  OpenAQ backfill pattern, while `observed_at` carries the true provider
  hour.
- The 2025-02/03 model hours are roughly 22 months before the 2026-12-31
  reconstruction date. A writer that stores the model hour in `timestamp`
  would insert rows already older than 90 days, and the next retention cycle
  would delete them. This is not theoretical: the Stage 2 OpenAQ backfill
  initially wrote `timestamp = observed_at` and **717 rows were purged within
  one retention cycle** (documented in
  `scripts/backfill-openaq-stations.js` header and its `--timestamp-retrieval`
  guard, lines ~21-30 and ~197-200).
- Any future predictor writer must therefore use the same pattern:
  **`timestamp` = ingestion instant (`NOW()`), `observed_at` = the model
  hour (UTC)**, and must dedupe on the natural key
  `(source_type, source_id/cell, observed_at, variable)` query-before-insert
  because `external_readings` has no unique constraint (PK only).
- Do not overwrite or mix reconstructed 2025 rows with the existing
  2026-11/12 grid rows; keep product/domain/model metadata
  (`raw_response` or `parameters`) so the two eras stay distinguishable.
- The fetcher in this deliverable performs **no persistence**, so it cannot
  trigger or evade retention; this section is a constraint on the
  orchestrator's or a later writer's design.

---

## 6. Running the fetcher

From `D:\YASEZ_HOME\projects\PERN-Clean\pern-backend`. Examples use
bash-style `\` continuations; in Windows PowerShell join the arguments onto
one line (or replace `\` with backticks). The approved scratch/cache
directory on this machine is `C:\Users\DELL\AppData\Local\Temp\opencode`.

```bash
# Help / full flag list
node scripts/fetch-historical-predictors.js --help

# Tiny 2-day smoke (one chunk per group = 2 HTTP requests), cache to Temp
node scripts/fetch-historical-predictors.js \
  --lat 30.04147 --lon 31.23289 \
  --start 2025-02-02 --end 2025-02-03 \
  --out "C:/Users/DELL/AppData/Local/Temp/opencode/hist-pred-smoke-2d.json" \
  --print summary

# Full proven 31-day Cairo window (4 chunks/group = 8 HTTP requests)
# W3 did NOT execute this; the Stage 3 probe already proved the full window.
node scripts/fetch-historical-predictors.js \
  --lat 30.04147 --lon 31.23289 \
  --start 2025-02-02 --end 2025-03-04 \
  --vars aq,met \
  --out "C:/Users/DELL/AppData/Local/Temp/opencode/hist-pred-cairo-2025.json"

# JSONL normalized rows on stdout only (no cache file)
node scripts/fetch-historical-predictors.js --lat 30.04147 --lon 31.23289 \
  --start 2025-02-02 --end 2025-02-03 --print rows
```

Output modes:

- `--print rows` (default): normalized JSONL rows on **stdout**; progress,
  chunk lines and the human report go to **stderr** (so stdout stays
  pipe-safe JSONL).
- `--print summary`: human report on stdout, no JSONL dump.
- `--print none`: no stdout; diagnostics still on stderr unless `--quiet`.
- `--out`: writes the §3.6 envelope regardless of `--print`.
- `--strict`: also exit non-zero when any merged value is null.

---

## 7. Extending to NO₂ / O₃ / PM10 windows

The same script covers other pollutants and other label windows; only the
variable selection, dates, and unit harmonization change.

### 7.1 Variable mapping

| Target label | Open-Meteo group/variable | Default set already includes it? | Unit note |
|---|---|---|---|
| NO₂ | `aq` / `nitrogen_dioxide` | yes (one of six) | CAMS unit `μg/m³`; some OpenAQ NO₂ sensors report ppb — verify the label unit before joining |
| O₃ | `aq` / `ozone` | yes | CAMS unit `μg/m³`; OpenAQ ozone is often **ppm** (or ppb). Convert explicitly with the documented gas molar mass and reference conditions; never join ppm labels to µg/m³ predictors as if equal |
| PM10 | `aq` / `pm10` | yes | both sides normally `µg/m³`; still verify the OpenAQ parameter unit per row |
| PM2.5 | `aq` / `pm2_5` | yes | `µg/m³` |
| CO / SO₂ | `carbon_monoxide`, `sulphur_dioxide` | yes | CAMS `µg/m³` (CO is often reported mg/m³ or ppm elsewhere — check) |

To fetch only the variables a new window needs (smaller payloads):

```bash
# NO2 + O3 only, same Cairo window
node scripts/fetch-historical-predictors.js --lat 30.04147 --lon 31.23289 \
  --start <label-start> --end <label-end> \
  --vars aq --aq-vars nitrogen_dioxide,ozone

# PM10 + the met block
node scripts/fetch-historical-predictors.js --lat 30.04147 --lon 31.23289 \
  --start <label-start> --end <label-end> \
  --vars aq,met --aq-vars pm10
```

### 7.2 Derive the window from the labels — do not assume Feb–Mar

1. Run a **SELECT-only** audit of the target labels first: distinct
   `observed_at` hours (UTC), min/max hour, sub-hour offsets, duplicates,
   missing hours, and the label unit per parameter. The 717-vs-744
   difference for the Cairo PM2.5 window (27 fewer label-hours under
   one-row-per-hour grouping) is the example to reproduce per pollutant.
2. Set `--start` to the first label date and `--end` to the last label date
   (UTC dates). If feature engineering uses lagged or rolling windows, pad
   the fetch by the required number of days on each side; the 60-minute
   alignment itself needs no padding.
3. Keep `timezone=UTC` and the exact-hour axis; confirm the merged
   `exactAxis: true` report before using the cache.

### 7.3 Geography, domain and historical depth

- Inside the CAMS Europe domain (roughly Europe + Mediterranean edge
  including Cairo): default `cams_europe` is the pinned, highest-resolution
  choice.
- Outside it: use `--aq-domain auto` (server routing) or `cams_global`;
  remember global pre-Aug-2022 dates are null-filled, and the Europe domain
  floor at Cairo is 2013-01-01.
- For older meteorology use `--met-model era5` (back to 1940); for the
  recent IFS-equivalent series keep `ecmwf_ifs`; avoid `era5_land` for
  wind/precip.

### 7.4 Alignment and leakage rules (unchanged from current code)

`services/station-alignment.js` configures `maxTimeDeltaMin: 60` and
`maxDistanceKm: 25` for pm25/no2/o3. A predictor is eligible when

```text
targetTime - 60 min ≤ predictorTime ≤ targetTime
```

(backward-looking only — no future leakage), choosing smallest time delta
then smallest haversine distance. The reconstructed cells are 4.3–5.6 km
from the Cairo station, so the distance gate passes; the time axis covers
every hour. Any new pollutant dataset must keep this backward-only rule and
must not promote fetch/ingestion `timestamp` to observation time.

### 7.5 Persistence and validation checklist for a new window

- Stamp `timestamp = ingestion instant`, `observed_at = model hour` (§5).
- Store resolved cell coordinates, domain/model, units and request URLs.
- Dedupe query-before-insert on the natural key; keep historical and 2026
  grid rows separable.
- Use a **chronological** holdout (never random row splits), report
  monitor-vs-model bias/error, review same-family CAMS feature leakage for
  CAMS-target pollutants (e.g. CAMS PM2.5 predicting OpenAQ PM2.5), and
  check train/serve product consistency (historical archive/reanalysis vs
  the live forecast product).
- Adding grid cells does **not** add stations: the ≥20 distinct qualifying
  station spatial gate remains unmet for single-station Cairo windows,
  regardless of pollutant.

---

## 8. Orchestrator dataset (reserved — to be filled by orchestrator)

> **W3 did not build and will not edit this section's dataset.** The
> authoritative artifacts already live at
> `docs/phase11/stage4/data/pm25-cairo-2025/manifest.json` (with per-file
> SHA-256 checksums) and the study under
> `docs/phase11/stage4/experiments/pm25-cairo-temporal-bias-study/` and
> `pern-ai/experiments/pm25_cairo_temporal/`. The orchestrator should replace
> the placeholders below with the actual build narrative and counts; W3
> deliberately supplies none here to avoid a second, drifting source of
> truth.

- **Fetch tool actually used for `predictors.json`:** _(orchestrator: probe / `fetch-historical-predictors.js` / custom; version or command)_
- **Fetch window, domain and model selectors:** _(orchestrator: start/end, `domains`, `models`, chunking, fetch UTC time)_
- **Label audit (distinct hours, duplicates, 717-vs-744 reconciliation):** _(orchestrator)_
- **Alignment rule applied and exact match semantics:** _(orchestrator)_
- **Feature engineering (wind u/v, cyclical encodings, lags):** _(orchestrator)_
- **Dataset file inventory, row/pair counts and checksums:** _(orchestrator — see manifest)_
- **Chronological split definition and experiment metrics:** _(orchestrator — see study REPORT/results)_
- **Known limitations / train-serve product consistency notes:** _(orchestrator)_

W3 can state only the infrastructure fact: the generic fetcher in §6
reproduces the same Open-Meteo contract the orchestrator snapshot was built
from, and its normalized rows/cache can regenerate or cross-check a
columnar predictor matrix without touching the database.

---

## 9. W3 smoke verification (2-day, one chunk per group)

W3 ran exactly one small live fetch (no full-window run), from
`pern-backend/`, Node `v26.13.0` win32:

```bash
node scripts/fetch-historical-predictors.js \
  --lat 30.04147 --lon 31.23289 \
  --start 2025-02-02 --end 2025-02-03 \
  --vars aq,met \
  --out "C:\Users\DELL\AppData\Local\Temp\opencode\hist-pred-smoke-2d.json" \
  --print summary
```

Observed result (2026-12-30T22:32:34Z):

| Check | Result |
|---|---|
| `node --check scripts/fetch-historical-predictors.js` | **PASS** (exit 0) |
| HTTP request attempts | **2** (1 AQ chunk + 1 met chunk; no retries needed) |
| Window / axis | 2 days = **48 exact hourly slots**, first `2025-02-02T00:00:00.000Z`, last `2025-02-03T23:00:00.000Z` |
| Normalized rows | **528** = 48 h × (6 AQ + 5 met); AQ 288, met 240 |
| Row key shape | exactly `source,ts,unit,value,variable` on all 528 rows (validated independently from the cache) |
| Null rows | **0** |
| Missing / extra / duplicate / conflict | **0 / 0 / 0 / 0** for both groups; `exactAxis: true` |
| Resolved grids | AQ `30,31.2` elev 40; met `30.052723,31.190199` elev 40 (matches Stage 3) |
| First-hour cross-check | pm2_5 16.6, pm10 28.6, NO₂ 33.6 — identical to the Stage 3 full-window transcript |
| Process exit code | **0** |

Cache artifact (Temp, outside the repository):

- path: `C:\Users\DELL\AppData\Local\Temp\opencode\hist-pred-smoke-2d.json`
- size: 98 738 bytes
- SHA-256: `e1acba012f3c81f720e82bb6612bc646f6cde5a7f477485bf9519cb35211038e`
- schema: `pern-clean/historical-predictors-cache@1`, `ok: true`

Offline contract and fault-injection tests were run afterwards with a
temporary `fetch` mock preload in Temp (deterministic Open-Meteo-shaped
responses; **zero network traffic**; the preload and its outputs were deleted
afterward):

| Offline check (1-day axis, 24 h × 11 = 264 rows) | Result |
|---|---|
| Default `--print rows` stdout | **264/264** lines parse as JSON; every line has exactly `source,ts,unit,value,variable`; timestamps match the `.000Z` hour regex; exit 0 |
| HTTP 400 deterministic error | fails fast after **1 attempt** (no retries), prints the API `reason`, exit **1** |
| HTTP 500 on first attempt per group | backoff + retry succeeds: **2 attempts/chunk, 4 total**, cache `ok:true`, 264 rows, exit 0 |
| `--out` parent directory missing | pre-flight configuration error, exit **2**, before any request; the script never creates directories |
| `--out` to an existing directory | cache envelope written and re-parsed: 264 rows, correct sources, exit 0 |

After the live smoke the output handling was hardened to remove the only
`mkdirSync` call (the script now performs a single mutating fs operation —
`writeFileSync` on the exact `--out` file — and validates the parent
directory up front). This change is fs-only; fetch, merge and row-schema
code are unchanged, `node --check` remains clean, and the hardening was
verified by the offline rows above. The full 31-day / 744-hour / 11-variable
contract was already proven end-to-end by the Stage 3 probe, whose verbatim
transcript is in
`docs/phase11/data/egypt/HISTORICAL_PREDICTOR_EXPANSION.md` §9.

---

## 10. References

Internal:

- `pern-backend/scripts/fetch-historical-predictors.js` — this deliverable.
- `pern-backend/scripts/probe-historical-aq.js` — Stage 3 proof-of-concept (request shapes, attribution matrix, full transcript).
- `docs/phase11/data/egypt/HISTORICAL_PREDICTOR_EXPANSION.md` — Stage 3 source/availability/retention analysis (esp. §3–5, §7, §9).
- `docs/phase11/PHASE_11_STAGE_4_EXECUTION.md` — W3 ownership row and orchestrator boundary.
- `pern-backend/services/data-retention.js` and `pern-backend/models/retention.js` — 90-day `timestamp` purge.
- `pern-backend/scripts/backfill-openaq-stations.js` — `--timestamp-retrieval` pattern and live purge note.
- `pern-backend/services/station-alignment.js` — 60-minute / 25-km backward alignment rules.
- `docs/phase11/stage4/data/pm25-cairo-2025/manifest.json` — orchestrator-owned immutable dataset manifest (authoritative counts/checksums).

External:

- Open-Meteo Air Quality API: <https://open-meteo.com/en/docs/air-quality-api>
- Open-Meteo Historical Weather API: <https://open-meteo.com/en/docs/historical-weather-api>
- CAMS European Air Quality Reanalysis (ADS): <https://ads.atmosphere.copernicus.eu/datasets/cams-europe-air-quality-reanalyses>
- CAMS European Air Quality Forecasts (ADS): <https://ads.atmosphere.copernicus.eu/datasets/cams-europe-air-quality-forecasts>
- CAMS Global Atmospheric Composition Forecasts (ADS): <https://ads.atmosphere.copernicus.eu/datasets/cams-global-atmospheric-composition-forecasts>
- ERA5 single levels (CDS): <https://cds.climate.copernicus.eu/datasets/reanalysis-era5-single-levels>
- ERA5-Land (CDS): <https://cds.climate.copernicus.eu/datasets/reanalysis-era5-land>
