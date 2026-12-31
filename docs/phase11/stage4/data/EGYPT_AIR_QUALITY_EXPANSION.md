# Egypt Air-Quality Data Expansion — Station Inventory, Pollutant Availability & Acquisition Actions (Stage 4, W2)

Date: 2026-12-31 · Worker: W2 (Stage 4 air expansion) · Workspace:
`D:\YASEZ_HOME\projects\PERN-Clean\` only.

**Status: RESEARCH / RECOMMENDATION — DOCS ONLY.** No code, config, `.env`,
database, migration or existing document was modified; no commit was made;
**no external request, submission or email was sent**. The two new files in
this folder are the only writes. The Stage-3 catalogue
(`docs/phase11/data/egypt/EGYPT_DATA_SOURCE_CATALOGUE.md`) was treated as the
verified baseline and was **not edited**. The formal EEAA letter is a separate
DRAFT file (`EEAA_DATA_REQUEST.md`) and must not be sent without owner review.

> **Scope note.** This document expands the *air-quality station* picture:
> current inventory by region, per-pollutant availability, exact credential
> actions, a bounded/dedupe-aware OpenAQ backfill plan for all four known Egypt
> locations, and a non-bulk Sensor.Community survey recommendation. It does
> not design the registry schema (Stage-3 W4 owns that), does not reconstruct
> predictors (Stage-4 W3/orchestrator), and does not fabricate stations or
> measurements.

---

## 0. Evidence basis and status legend

**Inherited verified facts** from the Stage-3 W2 catalogue (dated 2026-12-30)
and Stage-2 acquisition docs, **not re-probed heavily**:

- EEAA 120-station National Ambient Air Monitoring Network; no public API/open
  data portal; research requests to `eeaa@moenv.gov.eg`.
- OpenAQ v3 Egypt inventory = **4 PM2.5 locations** (2 AirNow government A,
  2 AirGradient community C); `OPENAQ_API_KEY` SET (length 64).
- `WAQI_API_KEY` **absent**; WAQI IAQI is an index, never a concentration.
- Sensor.Community live Cairo bbox = **0 stations**; one historical device
  `92531` in the PERN database (Class C).

**New cheap re-verification this session (exactly two read-only webfetches,
2026-12-31):**

1. EEAA network page `https://www.eeaa.gov.eg/Topics/77/25/Details`
   (canonical child `/Topics/77/25/40/Details`) — re-confirmed **120** and
   returned the full **region × station-type cross-tab** (§1.1), richer than
   the catalogue's totals. No station names, IDs, coordinates, parameters or
   data downloads are published on the page; attachments are dispersion-model
   guidance PDFs only.
2. EEAA pollutants page `https://www.eeaa.gov.eg/Topics/77/25/41/Details` —
   the official programme pollutant menu names **NO₂ (with NO/NOx), SO₂,
   PM10, CO, O₃**. **PM2.5 is not named** on that page (§2).

No OpenAQ, WAQI or Sensor.Community HTTP call was made by this worker.
Distance figures in §4.2 are local haversine calculations over coordinates
already recorded in this repo; they are not new provider probes.

**Legend (used in every table):**

- **✅ W2-S4 verified** — re-fetched/read by this worker on 2026-12-31.
- **🟡 Stage-2/3 verified** — verified earlier (2026-12-30) and cited to the
  source doc; not re-probed here.
- **🔵 Documented** — stated in provider/official documentation, not exercised
  with credentials.
- **❓ Unknown** — not verified; do not build or quote as fact.
- **⛔ Verified absent/zero** — checked and found empty/closed.

**No-invention rule applied throughout:** the only named point stations below
are (a) the four OpenAQ locations and one Sensor.Community device already
recorded in this repo, and (b) the five AERONET sites from the Stage-3
catalogue. EEAA publishes **aggregate counts only**; no EEAA station name,
ID, coordinate or instrument is invented. Aggregate counts are **not** station
records and must not be inserted into the registry as stations.

---

## 1. Current station inventory by region

### 1.1 EEAA National Ambient Air Monitoring Network — official cross-tab ✅

Source: EEAA "National Network for Monitoring Ambient Air Pollutants" page,
fetched 2026-12-31. The page states the network is the reference for national
air-quality indicators and multi-year change, and gives the following exact
table (rows = site nature, columns = region; dashes are the page's own "–"):

| Site nature (official EN rendering) | Greater Cairo | Alexandria | Delta | Upper Egypt (Saʿīd) | Sinai & Canal cities | Row total |
|---|---:|---:|---:|---:|---:|---:|
| Industrial areas | 8 | 3 | 4 | 4 | 1 | **20** |
| Urban / residential | 20 | 6 | 15 | 17 | 5 | **63** |
| Traffic | 10 | – | – | 1 | – | **11** |
| Reference | – | – | – | – | 2 | **2** |
| Mixed-activity | 16 | 1 | 2 | 3 | – | **22** |
| Mobile stations | 1 | – | – | – | 1 | **2** |
| **Column total** | **55** | **10** | **21** | **25** | **9** | **120** |

All row and column sums were re-checked by this worker and reconcile to 120.
The five regional totals match the Stage-3 catalogue exactly (55/10/21/25/9).

**How this maps to the six requested regions — read carefully:**

| Requested region | EEAA stations that can be stated | Status |
|---|---:|---|
| **Greater Cairo** | **55** (8 industrial, 20 urban, 10 traffic, 16 mixed, 1 mobile) | ✅ aggregate verified; station list ❓ |
| **Alexandria** | **10** (3 industrial, 6 urban, 1 mixed) | ✅ aggregate verified; station list ❓ |
| **Delta** | **21** (4 industrial, 15 urban, 2 mixed) | ✅ aggregate verified; station list ❓ |
| **Canal** (Port Said / Ismailia canal cities) | **not separately published** — inside the combined "Sinai & Canal cities" bucket of **9** | ❓ Canal-only count unknown |
| **Suez** | **not separately published** — Suez is itself a Canal city and is inside the same combined **9** bucket | ❓ Suez-only count unknown |
| **Upper Egypt** | **25** (4 industrial, 17 urban, 1 traffic, 3 mixed) | ✅ aggregate verified; station list ❓ |
| *Memo: Sinai + all Canal cities combined* | **9** (1 industrial, 5 urban, **2 reference**, 1 mobile) | ✅ aggregate only; cannot split Sinai / Port Said / Ismailia / Suez |

Consequences:

- The six requested regions **cannot be made to sum to 120** without splitting
  the official 9-station "Sinai & Canal" bucket, which the source does not do.
  Any separate "Canal = x, Suez = y" numbers would be invented and are
  prohibited. The formal request (companion file) asks EEAA for the
  governorate-level station list that would permit the split.
- The network's only two **reference** stations and one of its two **mobile**
  stations sit in the combined Sinai & Canal bucket per the table; their
  exact cities are not published.
- The EEAA forecast page (`/AqforeCast/Index`) covers eight forecast regions
  (Delta, North Coast, Canal cities, Sinai, Greater Cairo, Upper Egypt, New
  Valley, Red Sea) but publishes a **ventilation/dispersion index (VI 0–10),
  not concentrations and not station data** — it is not a station source.
- ❓ Whether the 120 count includes or excludes the two mobile stations in
  every historical EEAA publication is not documented on the page; the table
  above includes them as the official total does.

### 1.2 Named non-EEAA air stations/devices (the only point inventory that exists)

All coordinates below are copied from Stage-2/3 repo documents; none were
re-probed by W2-S4. "Region" is assigned from coordinates and provider name,
not from a provider region field.

| Provider ID | Name (as stored) | Lat, Lon (provider) | Region assignment | Class | Parameters verified at source | In PERN DB |
|---|---|---|---|---|---|---|
| OpenAQ **1621200** | "Cairo" (AirNow Government Monitor; instrument "Government Monitor") | 30.04147, 31.23289 🟡 | **Greater Cairo** (central Cairo) | **A** regulatory-aggregated; US public-domain via AirNow | PM2.5 sensor 7041505; hourly µg/m³; history to 2024 with `percentComplete=100`; latest value stale at 2025-03-04 🟡 | **717 hourly PM2.5 rows**, 2025-02-02T00:00Z → 2025-03-03T23:00Z (Stage-2 narrative says →03-04) |
| OpenAQ **352828** | "Cairo" (AirNow) | Stage-2 table prints `(31.234, 30.041)` with an explicit coordinate-order caveat; the pair appears transposed vs Cairo geography 🟡 | **Greater Cairo** per provider name; exact coords ❓ pending `GET /v3/locations/352828` | **A** (AirNow) | PM2.5 per country inventory; other sensors ❓ | 0 rows |
| OpenAQ **6552064** | "Walkthru Earth Main" (AirGradient) | 30.059, 31.494 🟡 | **Greater Cairo east / New Cairo corridor** | **C** community low-cost | PM2.5 per country inventory; other sensors ❓ | 0 rows |
| OpenAQ **6528506** | "Walkthru Earth Main" (AirGradient) | 30.099, 31.639 🟡 | **Eastern Greater Cairo / Cairo–Suez desert corridor**; governorate (Cairo vs Suez) **unverified — do not count as a Suez station** | **C** community low-cost | PM2.5 per country inventory; other sensors ❓ | 0 rows |
| Sensor.Community **92531** | device 92531 (SDS-class PM sensor; P2=PM2.5, P1=PM10) | 30.008, 31.424 🟡 | **Greater Cairo east** | **C** community (no co-location/calibration evidence) | PM2.5 + PM10 | 296 rows total; 291 finite PM2.5 and 291 finite PM10; only 29 carry `observed_at` at the W5 probe; timed window 2026-12-25→12-30 (ingestion batch 2026-11→12) |
| WAQI stations | ❓ **unenumerated** — token absent; Egypt/EMA appears in WAQI's source list but no Cairo IDs/count/coords are verified | ❓ | ❓ all regions | C/A depends on underlying station | IAQI for pm25/pm10/o3/no2/so2/co where the station reports; **index, not concentration** | 114 IAQI rows (no station identity/time usable as labels) |
| AirNow direct | same two Cairo government monitors as OpenAQ 1621200/352828 | — | Greater Cairo | A | same as OpenAQ aggregation | not integrated; own API key absent; would duplicate |

**OpenAQ country-wide completeness:** the Stage-2 live query
`GET /v3/locations?countries_id=162` returned `found=4`, all with PM2.5
sensors. Therefore, under the OpenAQ inventory at that date, **there are zero
verified OpenAQ locations in Alexandria, the Delta, the Canal/Suez corridor or
Upper Egypt**. This is a provider-inventory fact for 2026-12-30, not proof no
monitor exists there physically.

### 1.3 Regional roll-up (what PERN can actually point to today)

| Region | EEAA regulatory stations (aggregate) | Named OpenAQ | Named SC device | WAQI stations | Surface-air label reality |
|---|---:|---:|---:|---:|---|
| Greater Cairo | 55 ✅ | 4 (2 A, 2 C) 🟡 | 1 historical (92531) 🟡 | ❓ | 1 Class-A station with 717 PM2.5 labels; 1 Class-C device; 2 A + 2 C OpenAQ locations not yet backfilled |
| Alexandria | 10 ✅ | 0 verified 🟡 | ❓ not surveyed | ❓ | no station labels |
| Delta | 21 ✅ | 0 verified 🟡 | ❓ not surveyed | ❓ | no station labels |
| Canal (Port Said/Ismailia) | within 9 combined ✅; split ❓ | 0 verified 🟡 | ❓ not surveyed | ❓ | no station labels |
| Suez | within 9 combined ✅; split ❓ | 0 verified (do not reassign 6528506) | ❓ not surveyed | ❓ | no station labels |
| Upper Egypt | 25 ✅ | 0 verified 🟡 | ❓ not surveyed | ❓ | no air station labels (AERONET Qena is column aerosol only, §1.4) |
| Sinai (memo) | within 9 combined; includes the 2 reference + 1 mobile ✅ | 0 verified | ❓ | ❓ | no station labels |
| New Valley / Red Sea (memo) | forecast regions only; station counts ❓ | 0 verified | ❓ | ❓ | no surface-air labels; AERONET Farafra + ISD airports are different domains |

### 1.4 Adjacent atmosphere references — NOT surface PM2.5 labels

AERONET (Stage-3 W2 verified; keyless) has exactly **5 Egyptian sites**. They
measure column AOD / precipitable water and are aerosol/radiation references,
**not** surface PM2.5 stations; they must not be counted in the air-station
gate:

| Site | Lat, Lon | Region | Data span (L1.0 daily) |
|---|---|---|---|
| Cairo_University | 30.026167, 31.207317 | Greater Cairo | 2004-10-29 → 2005-04-16 |
| Cairo_EMA | 30.080767, 31.290067 | Greater Cairo | 2005-04-13 → 2023-12-17 (sparse) |
| Cairo_EMA_2 | 30.080767, 31.290067 | Greater Cairo | 2010-04-26 → **2026-12-30** (active) |
| El_Farafra | 27.058000, 27.990167 | New Valley / Western Desert | 2014-03-04 → 2018-08-30 |
| Qena_SVU | 26.199924, 32.747029 | Upper Egypt (Qena) | 2018-12-21 → 2021-04-26 |

NOAA ISD contributes **87 Egyptian meteorological stations** (airports etc.;
see catalogue §5.4) — genuine hourly *meteorology* labels/covariates, not
composition measurements, and outside this air-pollutant inventory.

### 1.5 Explicit unknowns (do not fill from general knowledge)

1. EEAA station names, IDs, exact coordinates, elevations, inlet heights,
   instrument models, per-station parameter lists, start dates and QA status.
2. The Canal/Suez/Sinai split of the 9-station bucket; governorate assignment
   of every EEAA station.
3. Whether EEAA measures **PM2.5** at all (the public pollutant guide names
   PM10 only) and at how many sites.
4. EEAA historical depth (the request asks for 2023–2025; longer archives may
   exist but are not evidenced).
5. WAQI Egypt/Cairo station IDs, counts, coordinates and whether the token
   exposes any raw concentration field (docs currently indicate IAQI only via
   the JSON feed).
6. Whether OpenAQ locations 352828/6528506/6552064 carry sensors beyond PM2.5,
   and the true coordinates of 352828.
7. Sensor.Community devices outside the old Cairo box (Alexandria, Delta,
   Canal, Upper Egypt) — no wider survey has been run.

---

## 2. Per-pollutant availability (PM2.5 / PM10 / NO₂ / O₃ / CO / SO₂)

Tags describe **ground-station concentration availability for PERN**, not
model/grid products. Grid products (CAMS via Open-Meteo, etc.) are predictors
only and are deliberately excluded from the label columns.

| Pollutant | EEAA 120-network | OpenAQ 4 locations | WAQI (token absent) | Sensor.Community | Ground labels in PERN today |
|---|---|---|---|---|---|
| **PM2.5** | ❓ **not named** on the official pollutants page; network capability/coverage unknown — explicitly requested in the EEAA letter | ✅ PM2.5 sensor at all 4 (🟡 country inventory); 1621200 history verified; only 1621200 ingested (717 A rows) | ❓ IAQI `pm25` index only; concentration via Data Platform registered query only | ✅ P2 on 92531 (Class C; 291 finite rows) | **717 Class A** (1 station) + ~291 Class C; eligible gate stations = **1** |
| **PM10** | ✅ **named** ("particulate matter < 10 µm") on the pollutants page; per-station availability/history ❓ | ❓ no PM10 sensor verified at the 4; 1621200 backfill returned PM2.5 only; backfill allow-list excludes pm10; 106 undated legacy PM10 rows exist (no `observed_at`, untrusted provenance) | ❓ IAQI `pm10` only | ✅ P1 on 92531 (Class C; 291 finite rows) | **0 Class A/B**; ~291 Class C; 106 undated legacy (not labels) |
| **NO₂** | ✅ **named** (NO₂, with NO/NOx context); per-station ❓ | ❓ no NO₂ sensor verified; allow-list includes `no2` but 1621200 returned PM2.5 only | ❓ IAQI `no2` only | ⛔ no gas sensor (PM-only device) | **0 ground labels** (94 trusted CAMS grid predictors only) |
| **O₃** | ✅ **named**; per-station ❓ | ❓ same as NO₂ (allow-list includes `o3`; no O₃ returned at 1621200) | ❓ IAQI `o3` only | ⛔ | **0 ground labels** (grid predictors only) |
| **CO** | ✅ **named**; per-station ❓ | ❓ not verified; **not in backfill `ALLOWED_PARAMS`** (`pm25,no2,o3`); OpenAQ CO may be ppm — unit audit required | ❓ IAQI `co` only | ⛔ | **0 station labels** (94 CAMS grid rows; unit caveat) |
| **SO₂** | ✅ **named**; per-station ❓ | ❓ not verified; not in backfill allow-list | ❓ IAQI `so2` only | ⛔ | **0 station labels** (94 CAMS grid rows) |

Important readings:

- The EEAA pollutants page is a **programme-level description** ("a group of
  pollutants selected for monitoring by the Environmental Information and
  Monitoring Programme"), not a station sensor manifest. Even for the five
  named pollutants, station-level measurement, method, units, averaging and
  history remain unknown and are precisely what the formal request asks for.
- **PM2.5 is the critical gap inside the official menu.** The public page
  describes PM10 but not PM2.5; this does not prove EEAA lacks PM2.5
  analyzers (many networks operate both), but it means PM2.5 coverage must be
  confirmed in writing rather than assumed.
- The OpenAQ backfill script's parameter allow-list
  (`pern-backend/scripts/backfill-openaq-stations.js` line 44:
  `new Set(['pm25','no2','o3'])`) is a **script safety boundary, not evidence
  that NO₂/O₃ sensors exist**. PM10/CO/SO₂ cannot be pulled by the current
  script even if a location has those sensors; extending the allow-list is a
  separate code+test task, not a docs action.
- WAQI IAQI keys exist for all six pollutants in the adapter, but every value
  is unit `iaqi`; `station-alignment.js` rejects IAQI as a concentration
  target. Never invert IAQI breakpoints to µg/m³ (lossy/non-unique).
- The **106 legacy OpenAQ rows** (fetch batch 2026-11-15→12-05) are undated
  (`observed_at` null), have no station identity, are tagged regional scope
  and carry multiple parameter keys. They are excluded from label counts for
  **every** pollutant (PM2.5/PM10/NO₂/O₃/CO/SO₂) and are not evidence of
  station coverage; they appear in the matrix only as a data-quality caveat.

---

## 3. Exact credential / access actions

### 3.1 WAQI API token — `WAQI_API_KEY` (current-feed + station discovery)

1. A human operator registers for a personal token at
   `https://aqicn.org/data-platform/token/` (free; default quota documented as
   1,000 req/s per the WAQI docs; terms: attribution to WAQI + originating
   EPA, non-commercial, no resale, no redistribution of cached/archived data).
2. Set **exactly** `WAQI_API_KEY=<token>` in `pern-backend/.env` (the template
   already has the empty line `WAQI_API_KEY=` at `.env.example:33`) and in the
   deployment secret manager. **Never commit the value; never print it in
   logs/docs.** The adapter reads it at call time, so no code change is
   required.
3. Verify without exposing the token, from `pern-backend/`:
   `node -e "console.log(require('./services/sources/waqi-source').configStatus())"`
   → expect `{ configured: true, apiKeyEnv: 'WAQI_API_KEY' }`.
4. Run **one** bounded Cairo `fetchByGeo` probe and record, per returned
   station: `idx`, `city.name`, `city.geo`, `dominentpol`, and the exact
   `iaqi` keys present. Only then claim Cairo/region coverage; feed results
   into the W4 station registry design as provider stations.
5. Keep `unit: 'iaqi'` end-to-end. These rows support AQI/IAQI context and
   station discovery only — **not** concentration labels.

### 3.2 WAQI Data Platform — separate registered query for concentrations

The free JSON token does **not** provide historical raw concentrations. The
WAQI Data Platform (`https://aqicn.org/data-platform/`) requires a separate
registered query for **raw concentration and hourly data (~2012 onward)**;
the downloadable database stores IAQI, not concentrations. Operator action:

1. Submit the Data Platform registered/institutional query for Egypt/Cairo
   stations and the six pollutants, explicitly requesting **raw
   concentrations with units and averaging period**.
2. Do not scrape or redistribute the archive; respect attribution and
   non-redistribution terms. If granted, deliver files through the W4 registry
   intake with source documents, licence and provenance; classify stations by
   underlying operator (EMA/EEAA vs other), not as "WAQI regulatory".
3. Until such a delivery exists, WAQI contributes zero concentration labels.

### 3.3 EEAA formal data request — highest-value institutional action

- Send the reviewed DRAFT package in
  [`EEAA_DATA_REQUEST.md`](./EEAA_DATA_REQUEST.md) to
  **`eeaa@moenv.gov.eg`** (the address published on the EEAA reports page;
  re-confirm against `https://www.eeaa.gov.eg/ContactUs/Index` before sending).
- In parallel, a human may register an account on `eeaa.gov.eg` (the
  `/QualityReport/Index` download gate requires name, organisation, phone,
  email, password, purpose + captcha) to obtain gated monitoring reports and
  guides, including the environmental monitoring report series.
- On any EEAA delivery: register stations through the W4 registry as expected
  Class A/B with the request/agreement and QA documents attached; never
  auto-merge EEAA stations with OpenAQ/WAQI/SC records by name or proximity
  alone; preserve native units and averaging periods.

### 3.4 OpenAQ — key already present; no credential action

`OPENAQ_API_KEY` is SET in `pern-backend/.env` (length 64; value never
printed) and `.env.example:34` lists the variable. Proceed to §4.

### 3.5 Sensor.Community — keyless; no credential action

No token exists or is needed for the public API; survey recommendation in §5.

---

## 4. OpenAQ backfill recommendation — all 4 Egypt locations, bounded and dedupe-aware

This is a **recommendation for an operator-run task**. W2-S4 did not execute
it. The existing script is
`pern-backend/scripts/backfill-openaq-stations.js` (Stage-2 W2), using
`services/sources/openaq-source.js`.

### 4.1 What is already stored vs missing

- Only **1621200** has PERN rows: 717 Class-A hourly PM2.5 for
  2025-02-02→2025-03-03/04. Its latest OpenAQ value is stale (2025-03-04);
  historical backfill is unaffected, but current-feed recovery should be
  re-checked before relying on live values.
- **352828, 6528506, 6552064 have zero rows.** Backfilling 352828 could add a
  second Class-A station **only if** its history and distinct physical site
  are confirmed; the two AirGradient devices are Class C and never count
  toward the A/B gate without documented co-location/calibration.

### 4.2 Geometry constraint that shapes the plan (local calculation)

The OpenAQ v3 locations search rejects radii above 25 km (HTTP 422); the
adapter clamps to 25,000 m (`MAX_RADIUS_M`), and the backfill script's
`discoverLocations` does the same — passing `--radius-m 50000` is silently
clamped, **not** widened.

Haversine distances from the script's default center (30.05 N, 31.25 E):

| Location | Class | Distance from default center | Inside 25 km default circle? |
|---|---|---:|---|
| 1621200 (30.04147, 31.23289) | A | 1.9 km | ✅ |
| 352828 using Cairo-consistent coords (30.041, 31.234) | A | 1.8 km | ✅ |
| 352828 using the Stage-2 printed pair literally (31.234, 30.041) | A | 175.2 km | ⛔ (coordinate ambiguity — resolve first) |
| 6552064 (30.059, 31.494) | C | 23.5 km | ⚠️ inside, near the edge |
| 6528506 (30.099, 31.639) | C | 37.8 km | ⛔ outside — a second center is mandatory |

The two AirGradient devices are 14.6 km apart. A second center near their
midpoint (**30.079 N, 31.567 E**) puts both within ~7–8 km while staying
>30 km from the two AirNow sites, so the two runs have minimal overlap.

### 4.3 Recommended bounded sequence

**Step 0 — Resolve identity/metadata with ≤4 cheap calls (operator, keyed).**
For each ID, call `GET https://api.openaq.org/v3/locations/{id}` with the
`X-API-Key` header and record: exact coordinates (resolves 352828),
`isMobile`, `isMonitor`, provider/instrument, and the full `sensors[]` list
(parameter name, units, sensor id). This is metadata discovery, not a
measurement bulk pull. If 352828's verified coordinates are not in Cairo,
assign its region from the API record and adjust Run A's center.

**Step 1 — Dry-run discovery per center (no writes).** From `pern-backend/`:

```bash
# Run A — central Cairo / AirNow pair (default center)
node scripts/backfill-openaq-stations.js --dry-run \
  --lat 30.05 --lng 31.25 --radius-m 25000 --max-stations 20 \
  --params pm25,no2,o3 --days 30

# Run B — eastern corridor / both AirGradient devices
node scripts/backfill-openaq-stations.js --dry-run \
  --lat 30.079 --lng 31.567 --radius-m 25000 --max-stations 20 \
  --params pm25,no2,o3 --days 30
```

Inspect the JSON summary's `stations[].sensors[]` to see which parameters
actually exist. Do not assume NO₂/O₃ from the allow-list.

**Step 2 — Bounded historical chunks (2023-01-01 → 2025-12-31).**

- The script clamps `--days` to 92; explicit `--from/--to` spans are **not**
  clamped, but each sensor fetch is capped at `--max-pages 10` ×
  `--page-size 1000` = 10,000 rows and flags `truncatedSensors`. Use
  **~90-day chunks** (≈13 chunks over three years) so hourly data (~2,160
  rows/sensor/chunk) fits comfortably and truncation is visible.
- Run every chunk **dry-run first**, then write. Sequential calls only; the
  key tier's rate limit is unknown, so stop and back off on HTTP 429.
- PM2.5-only is the evidence-backed target. Keep `--params pm25` unless Step 0
  proves NO₂/O₃ sensors exist; never add `pm10/co/so2` to the allow-list
  without a separate reviewed code change + unit audit.
- Estimated request volume for PM2.5 only: ~13 chunks × 2 centers ×
  (1 discovery + ~3 measurement pages per sensor) — on the order of 150–250
  bounded calls total, well short of a bulk scrape. If a chunk reports
  `truncated: true`, narrow it (e.g. 30 days) and re-run.

**Step 3 — Write with the retention-safe timestamp flag.**

The script refuses `--write` for windows ending more than 90 days ago unless
`--timestamp-retrieval` is passed, because `services/data-retention.js` purges
`external_readings` rows whose **`timestamp`** is older than 90 days (a first
717-row write was deleted this way in Stage 2). The flag stamps
`timestamp = retrieval instant` while `observed_at` keeps the true provider
hour and `retrieved_at = NOW()`. Example chunk:

```bash
node scripts/backfill-openaq-stations.js --write --timestamp-retrieval \
  --lat 30.05 --lng 31.25 --radius-m 25000 --max-stations 20 \
  --params pm25 --from 2025-01-01T00:00:00Z --to 2025-03-31T23:59:59Z
```

The retention policy conflict itself is orchestrator-owned; this docs task
does not change retention code. Note the existing 717 rows survived because
they were re-written under the corrected procedure; do not duplicate them
manually — the dedupe layer handles overlap.

### 4.4 Why re-runs are safe (dedupe mechanics — do not bypass)

`external_readings` has **no unique constraint** (PK only). The script
therefore implements:

- **Query-before-insert** on
  `(source_type='openaq', source_id, observed_at, parameter)`, with the
  existing-row lookup padded ±48 h because `observed_at` is a naive timestamp
  and session timezone can shift edge hours.
- **In-fetch grouping/dedupe:** one group per `source_id|observed_at`; later
  values for the same hour/parameter win and overlaps are counted as
  `duplicate_in_fetch`.
- **Parameter-level insert planning:** only parameters absent for that
  station/hour are inserted; `duplicateParams` and `newParams` are reported.
- Existing rows are never updated or deleted by the script.

Operators must therefore use this script (or its tested functions) and must
not hand-craft INSERTs or load the OpenAQ AWS archive directly into
`external_readings` without equivalent dedupe and the W4 registry mapping.

### 4.5 Coverage expectations and fallback

- Even a perfect backfill yields at most **2 Class-A stations** (1621200,
  352828) plus 2 Class-C devices — far below the **≥20 distinct stations**
  gate. It strengthens the PM2.5 time series and may add a second A station,
  but it cannot by itself unlock the spatial gate.
- The OpenAQ bulk archive on AWS (cited in catalogue §4.1/Track C [R1]) is a
  fallback for history beyond the API window; for four locations the chunked
  API path is simpler and already tooled. Archive ingestion is a separate
  engineering task with its own dedupe/provenance design.
- If 1621200 has truly stopped reporting, its **historical** rows remain valid
  labels; do not treat stale latest values as current observations.

---

## 5. Sensor.Community — wider-bbox check recommendation (survey only; no bulk)

### 5.1 Current verified state

- Live box probe `box=29.5,30.5,30.5,32.0` (lat 29.5–30.5 N, lon 30.5–32.0 E;
  covers Greater Cairo and the eastern desert to 32° E) returned HTTP 200 with
  **0 stations** on 2026-12-30.
- The database nevertheless holds device **92531** (30.008, 31.424; PM2.5/PM10,
  Class C), whose timed rows are 2026-12-25→12-30 — the device may now be
  offline, or the box endpoint may simply have no currently-reporting device.
  Zero *live* devices in one box is not evidence that Egypt has no community
  sensors.

### 5.2 Recommended one-shot, read-only survey (operator; keyless)

**Do not download historical archives and do not run repeated/wide bulk
pulls.** The goal is only to enumerate currently reporting devices.

1. **Cheapest country-wide check (one call):**
   `GET https://data.sensor.community/airrohr/v1/filter/country=EG`
   with `Accept: application/json`. Count unique device IDs, sensor types,
   coordinates and latest timestamps in the raw JSON.
   - ⚠️ Do **not** use the repo adapter's `fetchByCountry` output as the
     survey result: it maps/dedupes and slices to the first 20 rows, and on
     empty/error it **returns a simulated row** labelled only internally. A
     survey must inspect the raw response so a simulated fallback is never
     mistaken for a real device.
2. **If the country endpoint is too large or ambiguous, use a few targeted
   city boxes** (south,west,north,east ordering), one call each:
   - Alexandria: `31.12,29.82,31.32,30.08`
   - Delta core (Tanta/Mansoura/Zagazig): `30.55,30.80,31.15,31.55`
   - Greater Cairo wider: `29.85,31.10,30.20,31.70`
   - Suez: `29.90,32.45,30.05,32.65`
   - Ismailia: `30.55,32.20,30.65,32.35`
   - Port Said: `31.20,32.25,31.30,32.40`
   - Upper Egypt Nile strip — Minya `28.00,30.60,28.20,30.90`;
     Asyut `27.05,31.05,27.30,31.30`; Qena/Luxor `25.60,32.50,26.30,32.90`;
     Aswan `24.00,32.80,24.20,33.00`.
   These boxes are **proposed search windows, not observed stations**; record
   only devices the API actually returns.
3. For every returned device, record device id, lat/lon, sensor model
   (SDS011/PMS/etc.), measured parameters, and last reading time into the W4
   station-registry intake as `sensor_community` / Class C. Do **not** pull
   history in this step.
4. Any later historical pull should be per-device, bounded, and treated as
   Class C; such devices enter A/B gate counts only after documented
   co-location against an EEAA/AirNow reference and calibration. Never
   auto-merge a community device with a regulatory station on proximity alone.
5. Check current Sensor.Community data/terms before any storage or
   redistribution, and preserve device attribution.

---

## 6. Effect on the Stage-4 gate and critical path

- The unchanged gate is **≥500 eligible A/B pairs AND ≥20 distinct qualifying
  stations per pollutant**. Today: PM2.5 has **1** eligible station (717
  labels); NO₂/O₃/PM10/CO/SO₂ have **0** eligible stations.
- The OpenAQ plan (§4) can raise PM2.5 A-station count to at most **2** and
  adds Class-C depth; the SC survey (§5) can discover Class-C density; WAQI
  (§3.1) adds IAQI context and discovery. **Only the EEAA 120-station network
  has a verified path to the dozens of regulatory stations the spatial gate
  requires**, and that path runs through the formal request, not an API.
- This document does **not** alter the orchestrator's immutable
  `stage4/data/pm25-cairo-2025/` dataset (717-label single-station temporal
  study). Expansion work is forward-looking: new stations/history enter via
  the W4 registry and a later alignment run, not by rewriting Stage-4
  artifacts.
- No synthetic, simulated, grid or IAQI value may be promoted to a
  concentration label to make a count.

---

## 7. Open unknowns for the next worker / operator

1. EEAA response to the formal request: station metadata, parameter list
   (esp. PM2.5), 2023–2025 hourly/daily series, QA/QC, licence.
2. WAQI token probe results and Data Platform concentration decision.
3. OpenAQ `/locations/{id}` sensor/coordinate verification for the four IDs;
   whether 1621200 resumes reporting; key-tier rate limits.
4. Sensor.Community country/city survey results (device count outside Cairo).
5. Whether AirNow direct offers anything beyond the two OpenAQ-aggregated
   monitors (only if OpenAQ lag/dormancy persists and an AirNow key is granted).
6. Any EEAA machine interface shared under data agreement — document and
   probe read-only only after it is provided; never guess an endpoint.

---

## 8. Evidence log and references

**W2-S4 actions (2026-12-31):**

| # | Action | Result |
|---|---|---|
| 1 | Read Stage-3 catalogue, WAQI assessment, station architecture, provider research, coverage matrix, PM2.5/PM10/NO₂/O₃/CO/SO₂ readiness docs, Stage-2 report | Baseline facts extracted; no contradictions found |
| 2 | Read `backfill-openaq-stations.js` + `openaq-source.js` + `sensor-community-source.js` | Exact allow-list, 25 km clamp, dedupe keys, retention guard, SC box/country behaviour |
| 3 | Webfetch EEAA network page | 120 total; full region×type cross-tab (§1.1); no station list/data/API |
| 4 | Webfetch EEAA pollutants page | NO₂/NOx, SO₂, PM10, CO, O₃ named; PM2.5 absent |
| 5 | Local haversine calculation (no network) | Distances in §4.2; second center required for 6528506 |

**Primary internal sources:**

- `docs/phase11/data/egypt/EGYPT_DATA_SOURCE_CATALOGUE.md` (Stage-3 W2, §2.1,
  §4.1–4.5, §10 P0)
- `docs/phase11/data/acquisition/PROVIDER_RESEARCH.md` §1–3
- `docs/phase11/data/acquisition/PROVIDER_COVERAGE_MATRIX.md`
- `docs/phase11/data/acquisition/WAQI_ASSESSMENT.md`
- `docs/phase11/model_portfolio/models/pm25-spatial/DATA_READINESS.md`
- `docs/phase11/model_portfolio/models/pm10-spatial/DATA_READINESS.md`
- `docs/phase11/data/acquisition/{NO2,O3}_DATA_READINESS.md`
- `docs/phase11/model_portfolio/models/{co-est,so2-est}/DATA_READINESS.md`
- `pern-backend/scripts/backfill-openaq-stations.js`
- `pern-backend/services/sources/{openaq-source,sensor-community-source,waqi-source}.js`

**External URLs used (read-only):**

- EEAA network: https://www.eeaa.gov.eg/Topics/77/25/Details and
  https://www.eeaa.gov.eg/Topics/77/25/40/Details
- EEAA pollutants: https://www.eeaa.gov.eg/Topics/77/25/41/Details
- EEAA reports/gated downloads: https://www.eeaa.gov.eg/QualityReport/Index
- EEAA contact: https://www.eeaa.gov.eg/ContactUs/Index
- WAQI token: https://aqicn.org/data-platform/token/ · Data Platform:
  https://aqicn.org/data-platform/ · API docs: https://aqicn.org/api/
- OpenAQ docs: https://docs.openaq.org/ · register:
  https://explore.openaq.org/register
- Sensor.Community API: https://data.sensor.community/
