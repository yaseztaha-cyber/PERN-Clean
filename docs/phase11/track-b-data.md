# Phase 11 Track B — Database / Data-Availability Audit

Read-only audit, 2026-12-29 (probe `ranAt` 2026-12-29T22:51:37Z). Scope only
`D:\YASEZ_HOME\projects\PERN-Clean\`; original workspace untouched. No DB or
code writes. Method: schema inspected first via `information_schema`
(71 public tables), then SELECT-only node probes in
`C:\Users\DELL\AppData\Local\Temp\opencode\` (`trackb-probe1/2/3.js`,
requiring `pern-backend/models/connection.js` pool; DB
`pern_clean_dev`, PostgreSQL 16.9). No sensitive user data selected
(no users/emails/passwords/team tables). "Finite count" = key present in the
JSON record with a finite numeric value (numeric strings would also pass the
JS check used; in practice every present key in `sensor_readings` /
`device_readings` was already a JSON number — 0 present-but-non-finite).

## 0. Headline: change since Phase 9 (2026-12-28)

| Table | Dec 28 | Dec 29 | Δ |
|---|---:|---:|---:|
| `sensor_readings` | 17 | **17** | 0 |
| `device_readings` | 1735 | **1799** | **+64** (all `copilot-seeded`: 1718 → 1782) |
| `external_readings` | 1186 | **1194** | **+8** |
| `virtual_sensors` | 11 | **11** | 0 |
| `demo_readings` (isolated simulated) | — | 40 | — |
| `feature_vectors` | — | **0** | — |

No new physical tmp+hum records arrived: the eligible set is still the same
13 records/table (see §4). Growth is `copilot-seeded` bulk rows in
`device_readings` and a handful of external fetches.

## 1. Table inventory

### 1.1 Physical readings — `sensor_readings` (17) and `device_readings` (1799)

Relevant columns (both): `device_id`, `sensors` JSONB, `provenance`, `source`,
`source_type`, `source_id`, `observed_at`, `latitude/longitude`, `location_id`,
`measurement_method`, `calibration_id`, `sequence_number`, `raw_value`,
`derived_from`, `metadata`. `sensor_readings` adds `timestamp` BIGINT (epoch
ms, non-null 17/17), `created_at`, `timestamp_corrected`, `quality_status`,
`quality_flags`, `validation_version`, `event_ts`, `received_at`, `message_id`,
`raw_message_id`, `ingest_latency_ms`, `late`, `duplicate_of`, `organization_id`,
`sensor_units`, `device_ts_ms` (all added columns exist; values not audited
beyond the fields below). `device_readings` time field is `recorded_at`.

**`sensor_readings`** — 4 distinct `device_id`s; `created_at`
2026-11-16T19:46:33Z … 2026-12-23T13:58:47Z (by month: 2026-11 ×13, 2026-12 ×4);
`observed_at` non-null **5/17**; `timestamp_corrected=false` 17/17;
`quality_status`: good 2, pending_validation 10, suspect 1, uncalibrated 4.
Provenance: physical 3, measured 12, unknown 2. Sources: esp32-http 10,
`mqtt:pern/sensors/ESP32-Cairo-001/data` 2, http 2, `mqtt:…/pern-esp32-01/data` 1,
mqtt 1, subagentf-probe 1.

| device_id | n | tmp | hum | tmp+hum | observed_at≠null |
|---|---:|---:|---:|---:|---:|
| pern-esp32-01 | 11 | 11 | 11 | **11** | 1 |
| ESP32-Cairo-001 | 2 | 2 | 2 | **2** | 0 |
| subagentf-live-dev | 3 | 1 | 0 | 0 | 3 |
| subagentf-mqtt-dev | 1 | 1 | 0 | 0 | 1 |

Frequency (pern-esp32-01, the only multi-day series): span 7.75 d over 3 days,
median gap ≈20.4 min within bursts, max gap 4.5 d — i.e. short test bursts,
not a continuous series. ESP32-Cairo-001: 2 rows, 47 min apart, single day.

**`device_readings`** — 6 distinct `device_id`s; `recorded_at`
2026-11-14T13:11:57Z … 2026-12-29T22:07:36Z (2026-11 ×979, 2026-12 ×820);
`observed_at` non-null 1109/1799 overall, but **1104 of those are
`copilot-seeded`**; the eligible tmp+hum subset still has observed_at on only
1/10 pern-esp32-01 rows (rest null, as in Phase 9). Provenance: unknown 1787,
measured 12. `source=''` on 1785 rows.

| device_id | n | tmp | hum | tmp+hum | pm25 | pm10 | co2 |
|---|---:|---:|---:|---:|---:|---:|---:|
| copilot-seeded | 1782 | 1782 | 0 | 0 | 1782 | 0 | 1782 |
| pern-esp32-01 | 10 | 10 | 10 | **10** | 0 | 0 | 0 |
| integration-esp32 | 2 | 2 | 2 | **2** | 2 | 2 | 0 |
| integration-dedupe | 1 | 1 | 1 | **1** | 1 | 1 | 0 |
| subagentf-live-dev | 3 | 1 | 0 | 0 | 1 | 0 | 1 |
| subagentf-mqtt-dev | 1 | 1 | 0 | 0 | 0 | 0 | 1 |

`copilot-seeded` frequency is a bulk-seed artifact: 1782 rows over 20 days
but median inter-row gap ≈0.0006 min (same-timestamp batches), max gap
12.4 d. It must not be read as a 1782-sample time series.

**Cross-table mirror warning:** `pern-esp32-01` has identical span (7.75 d),
identical median gap (20.39 min) and near-identical timestamps in both tables
(11 vs 10 rows). These are almost certainly the *same physical events*
ingested into both planes — the "13 + 13 = 26 eligible records" must not be
counted as 26 independent observations (see §4).

**`devices` registry:** 13 rows (esp32 ×8 incl. D1/D2/dev-a/dev-b/dev-c/
dev-no-org/dev-org-a/dev-org-b, mqtt-device ×2, NodeMCU ×1, ESP32 ×1,
unknown ×1); all `source_type=pern_owned`, `region` null on all 13,
status online 9 / offline 4. Reading `device_id`s `copilot-seeded`,
`integration-dedupe` and `subagentf-mqtt-dev` have **no** `devices` row;
`ESP32-Cairo-001`, `integration-esp32`, `pern-esp32-01`, `subagentf-live-dev`
do. No device has `last_seen` after 2026-12-23.

**`demo_readings`** (isolated simulated plane, `provenance=simulated`,
`source=seed-demo`): 40 rows, 2 devices, all 2026-11-13T07:07:56Z (single
batch instant). Excluded from every production count below; listed only so
its canonical ph/tds/tmp/hum/pm25/co2 keys (40/40) are never miscounted as
evidence.

### 1.2 External plane — `external_readings` (1194), `virtual_sensors` (11), `global_data_sources` (9)

`external_readings` columns: `source_type`, `source_id`, `virtual_sensor_id`,
`timestamp`, `parameters` JSONB, `raw_response`, `data_quality`, `provenance`,
`latitude/longitude`, `geo_scope`, `station_id`, `station_name`, `observed_at`,
`retrieved_at`, `time_precision`, `is_simulated`.
**`parameters` is nested `{key:{value,unit[,source_unit]}}`** — all counts in
§2/§3 for this table use the `*.value` leaves. `virtual_sensor_id` is non-null
on **0/1194** (unchanged from Phase 9 — the 11 pins remain unreferenced);
`observed_at` non-null 462/1194; `retrieved_at` 105/1194; lat/lon non-null
1094/1194; `provenance`: unknown 776, external_observation 416, forecast 2;
`geo_scope`: regional 802, station 292, unknown 100; `time_precision`:
unknown 732, instant 460, hour 2; `is_simulated=false` 1194/1194.
Distinct `station_id`: **1** (`92531`, 52 rows, all sensor_community); the
other 1142 rows have `station_id` null. Distinct `source_id` 1193/1194 —
source ids are effectively per-fetch unique, not stable station identifiers.

Per `source_type` (n; provenance ext_obs/unknown/forecast; observed_at≠null;
`timestamp` range; distinct-day count):

| source_type | n | prov. | obs≠null | timestamp range (UTC) | days |
|---|---:|---|---:|---|---:|
| sentinel_5p | 228 | 102/126/0 | 220 | 2026-11-13 … 2026-12-28 | 24 |
| power | 256 | 128/128/0 | 220 | 2026-11-13 … 2026-12-25 | 23 |
| sensor_community | 292 | 186/106/0 | 22 | 2026-11-15 … 2026-12-28 | 20 |
| nasa_firms | 100 | 0/100/0 | 0 | 2026-11-15 … 2026-12-05 | 4 |
| waqi | 114 | 0/114/0 | 0 | 2026-11-15 … 2026-12-05 | 4 |
| openaq | 106 | 0/106/0 | 0 | 2026-11-15 … 2026-12-05 | 4 |
| cams | 96 | 0/96/0 | 0 | 2026-11-15 … 2026-12-05 | 4 |
| open_meteo | 2 | 0/0/2 | 0 | 2026-12-24 … 2026-12-26 | 2 |

Frequency notes: sentinel_5p/power timestamps batch many grid rows at one
instant (median gap 0 min, max gap 13 d) — daily-ish fetches, not series.
The waqi/openaq/cams/nasa_firms block (2026-11-15…12-05, 4 distinct days,
median gaps <1 min) is a single backfill/fetch episode; their `timestamp` is
fetch/batch time and `observed_at` is entirely null. sensor_community is the
only near-series source (median gap ≈30 min, max 13.3 d) but only 22/292 rows
carry `observed_at` (all 2026-12-25…28). Only sentinel_5p (220) and power
(220) have broad `observed_at` coverage (observed ranges end 2026-12-28 and
2026-12-18 respectively).

**`virtual_sensors`** (11 pins, 8 source_types, all `organization_id=default`,
all lat/lon set): sentinel_5p ×1, power ×1, waqi ×1, cams ×1, nasa_firms ×1,
open_meteo ×1, openaq ×2, sensor_community ×3. Grid cell `3004_3124`
(Cairo 30.0444, 31.2357) holds 8 pins; exceptions are the sensor_community
station cells `3001_3142/3143` and an openaq station cell `3004_3123`.
`last_reading_at`: freshest power 2026-12-29T01:00Z, sentinel_5p
2026-12-28T22:00Z, sensor_community (pm) 2026-12-28T01:00Z, openaq (station
pin) 2026-12-29T00:30Z; the waqi/cams/nasa_firms/openaq-grid pins are stuck
at 2026-12-05 (the backfill episode above) and one sensor_community pin at
2026-11-21. Pin `parameters` arrays mirror the external shapes (e.g. waqi pin
lists pm25,pm10,o3,no2,so2,co,aqi,temperature,humidity,pressure,wind).

**`global_data_sources`** (9 rows, all `active=true`, `country=global`):
CAMS (satellite, w0.850, last_fetch 2026-12-05), NASA POWER (satellite,
w0.900, 2026-12-29T01:00Z), OpenAQ (govt, w0.800, 2026-12-29T00:30Z),
Sentinel-5P (satellite, w0.900, 2026-12-28T22:00Z), WAQI (govt, w0.850,
2026-12-05), NASA FIRMS (satellite, w0.800, p2, 2026-12-05), Open-Meteo
(nwp, w0.800, p2, 2026-12-25), Sensor.Community (citizen, w0.500, p3,
2026-12-28T01:00Z), plus a row named `Test` (type external, w0.500, **never
fetched**: `last_fetch` null, created 2026-11-14).

### 1.3 Agricultural plane (`agri_*`) — separate evidence plane, not fused with readings

Counts: farms 1, fields 2, crop_seasons 2, field_index_observations 23,
satellite_acquisitions 102, wapor_observations 12, processing_jobs 27,
assessment_versions 84, forecast_runs 2, forecast_values 24, sim_runs 1,
sim_daily 100, annual_summaries 2, field_sensor_assignments 2,
management_events **0**.

- **Fields:** `field-001` and `field-test-002`, both wheat, farm-001; stored
  `area_hectares` 10727.58 / 10702.41 (implausibly large for named test
  fields — reported as stored, not validated). Both crop_seasons:
  field-001 harvested (yield present), field-test-002 vegetative (no yield).
- **NDVI observations per field** (`agri_field_index_observations`, all
  `index_type=NDVI`, `mean_value` non-null 23/23):
  field-001 **10** obs (usable 6, partial 4; observed 2026-12-13…28; 10
  distinct acquisitions); field-test-002 **13** obs (usable 8, partial 5;
  observed 2024-11-01…2026-12-28; 13 acquisitions). No other index_type.
  `agri_annual_summaries` exists only for field-test-002 (2024: 2 obs,
  NDVI mean 0.161; 2026: 6 obs, 0.161) — field-001's 10 obs have no annual
  summary row.
- **Satellite acquisitions:** copernicus sentinel-2a ×39 (2024-09…2026-12),
  sentinel-2b ×42, sentinel-2c ×19, sentinel-hub sentinel-2 ×2
  (2024-11…12, cloud null). Jobs: sentinel2_ndvi succeeded 24 (field-001 ×11,
  field-test-002 ×13), failed 3.
- **WaPOR:** per field ×3 mapsets (L2-AETI-D/aeti, L2-NPP-D/npp,
  L2-RSM-D/rsm) × **2 rows each = 12**, all `mean_value` non-null, periods
  2026-11-30…2026-12-19 (2 dekadal periods/field/variable).
- **Assignments:** 2 rows, both now `unassigned` (field-001←subagentf-live-dev
  2026-12-23; field-test-002←dev-org-a 2026-12-05). **Zero active assignments**
  — no field currently has a linked device, so no field↔device_readings join
  exists in current state.
- Forecasts/sim: 2 runs (field-test-002 only, 24 values, targets
  2026-12-20…2027-12-18), 1 AquaCropOSPy experimental sim run (100 daily rows
  2026-03-01…06-08, field-test-002 only). Assessments: 84 published
  (field-001 ×38, field-test-002 ×46; generated through 2026-12-28).

## 2. Parameter coverage (finite-value rows)

### 2.1 Physical tables (`sensors` JSONB, flat keys)

| variable | sensor_readings (n=17) | device_readings (n=1799) | notes |
|---|---:|---:|---|
| tmp | 15 | 1797 | device total dominated by copilot-seeded (1782) |
| hum | 13 | 13 | **only** the 13-record eligible subset |
| pm25 | 3 | 1786 | 1782 copilot-seeded + 4 |
| pm10 | 2 | 3 | |
| co2 | 2 | 1784 | 1782 copilot-seeded + 2 |
| co | **0** | **0** | canonical/absent everywhere physical |
| no2 | 2 | 0 | sensor: ESP32-Cairo-001 ×2 |
| o3 | 2 | 0 | sensor: ESP32-Cairo-001 ×2 |
| so2 | **0** | **0** | absent everywhere physical |
| mq (canonical) | **0** | **0** | alias `mq135_raw`: 7 / 6 |
| light | **0** | **0** | no light/solar/uv key discovered in any key enumeration |
| wT | **0** | **0** | no water-temp alias key discovered |
| dO | **0** | **0** | absent (also no `do`/`dissolved_oxygen` alias found) |
| ph (canonical) | 0 | **2** | device: integration-esp32 ×2 only (new vs Phase 9's 0) |
| tds (canonical) | 0 | **2** | device: integration-esp32 ×2 only (new vs Phase 9's 0) |

Other finite keys found (all numbers): sensor_readings — `ph_raw` 8,
`ph_calibrated` 7, `tds_raw` 7, `dht22_ok` 7, `dust_raw` 7, `dust_voltage_v` 7,
`tds_voltage_v` 7, `mq135_voltage_v` 7, `ph_adc_voltage_v` 7,
`ph_board_output_voltage_v` 7, `subagentf_alert_probe` 1 (test key).
device_readings — same raw family at 6–7 (incl. `ph_raw` 7 with no matching
`ph_calibrated` on 1 row), `subagentf_alert_probe` 1. No `wind`, `solar`,
`pressure`, `rain`, `voc`, `nh3`, `sm`, `tb`, `uv` keys in either physical
table (enumerated, count 0). So of the canonical frontend keys
`mq/light/wT/dO` the Phase 9 "0 persisted rows" verdict is **unchanged**;
`ph/tds` moved 0 → 2 canonical rows in `device_readings` only, and those 2
rows still lack wT/dO (see §3).

### 2.2 External readings (`parameters.*.value`, n=1194)

| variable (.value) | rows | variable | rows |
|---|---:|---|---:|
| pm25 | 828 | temperature | 486 |
| pm10 | 828 | humidity | 476 |
| no2 | 544 | precipitation | 258 |
| o3 | 544 | temperature_max / _min | 258 / 258 |
| so2 | 544 | wind_speed | 256 |
| co | 448 | precipitation_today | 256 |
| ch4 | 221 | pressure | 228 |
| aerosol_index | 228 | wind (waqi) | 114 |
| aqi (waqi) | 114 | frp/brightness/confidence/acq_date (firms) | 100 ea. |

Absent in external too: `co2` **0**, `wind_direction` **0** (no direction key
under any alias — enumerated flattened keys), `light`/solar **0**, all water
keys **0**. Temperature/humidity/wind/precip therefore live *only* in the
external plane (nested shape), never as flat canonical `tmp/hum/wind` keys
in persisted physical rows.

## 3. Paired (same-record) counts

### 3.1 Physical tables — target→predictor sets

Same-record only; no cross-device/time fusion. "Alias" sets substitute
`mq135_raw` for `mq` (and `ph_raw/ph_calibrated`, `tds_raw` for `ph/tds`)
purely to test whether *any* mapping could unlock the estimator.

| set | sensor_readings | device_readings |
|---|---:|---:|
| **tmp+hum** (Tier 1 / backend Cat-A) | **13** | **13** |
| mq+tmp+hum (Tier 2 canonical) | 0 | 0 |
| mq135_raw+tmp+hum (Tier 2 alias) | 7 | 6 |
| light+tmp / light+tmp+hum (Tier 3) | 0 | 0 |
| wT+ph+tds (vdo) | 0 | 0 |
| ph+wT (vnh3) | 0 | 0 |
| tds+dO+ph+wT (vtb) | 0 | 0 |
| alias ph+tds (no wT/dO exists) | 0 | 0 |
| pm25+pm10 | 2 | 3 |
| pm25+co | 0 | 0 |
| pm25+no2 | 2 | 0 |
| pm25+pm10+co+no2 | 0 | 0 |
| pm25+mq135_raw+tmp+hum | 0 | 0 |
| co2+mq135_raw+tmp+hum | 0 | 0 |
| no2+mq135_raw+tmp+hum | 0 | 0 |
| pm10+mq135_raw+tmp+hum | 0 | 0 |
| pm25+pm10+co2+co+no2+tmp+hum | 0 | 0 |

Key co-occurrences (pair matrix, highlights): sensor — hum+tmp 13,
hum+mq135_raw 7, hum+ph_raw 8, hum+tds_raw 7, tmp+ph_raw 8,
pm25+pm10 2, pm25+no2 2, pm25+hum 2, co2+tmp 2 (co2 pairs with *nothing*
else), o3+pm25/no2/tmp 2 ea. device — co2+pm25 1782 (the copilot triple
{co2,pm25,tmp} with **no hum**), tmp+hum 13, ph+tds 2, ph+pm10 2,
hum+mq135_raw 6. The mq135_raw rows are the pern-esp32-01 subset (7 sensor /
6 device — same mirrored events, §1.1); on those rows pm25/co2/no2 are all
absent, which is why every Tier-2 *validation* pair stays 0 even under
aliasing. Largest physical temperature/humidity-derived validation resource
remains exactly the 13 (per-table) tmp+hum records, latest eligible
observation in Nov 2026 → freshness `stale` under the backend assessor.

### 3.2 External plane — same-record sets on `parameters.*.value`

| set | all (1194) | where it lives |
|---|---:|---|
| temperature+humidity | **476** | power 256 + waqi 114 + sensor_community 106 |
| temperature+humidity+wind_speed+precipitation | **256** | power only |
| temperature+precipitation | 258 | power 256 + open_meteo 2 |
| pm25+pm10 | **828** | sentinel_5p, openaq, waqi, cams, sensor_community(284) |
| pm25+pm10+co+no2 | **448** | sentinel_5p 228 + waqi 114 + openaq 106 |
| pm25+pm10+co+no2+o3+so2 | **448** | same three sources |
| pm25+temperature+humidity | **220** | waqi 114 + sensor_community 106 |
| aqi+pm25+temperature+humidity | 114 | waqi only |
| wind_direction (any) / co2 (any) | 0 / 0 | — |

This is the one genuinely new lever vs the Phase 9 framing: **within the
external plane**, same-record predictor sets that are 0 in the physical
tables are abundantly populated — e.g. a pm25 target with pm10+co+no2 (+o3+
so2) predictors has 448 co-occurring external records; temperature+humidity
+wind+precipitation has 256 (power). Caveats that keep this out of the
frontend/backend estimator eligibility path today: (i) shapes are nested
`{value,unit}` under external names (`temperature`, `wind_speed`), not the
flat canonical keys (`tmp`, `hum`, `wind`) the estimators consume — 0 rows
would pass eligibility as-is; (ii) `virtual_sensor_id` is null on all 1194,
so records are not joined to the 11 pins; (iii) 776/1194 provenance=unknown,
802 geo_scope=regional (grid products, not point sensors — sentinel_5p/
power/waqi/openaq/cams rows are all regional); (iv) waqi/openaq/cams have
`observed_at` null on every row. Any use must be as a separate,
explicitly-mapped external-plane dataset — not fused into device records.

### 3.3 Distinct devices/stations and temporal span summary

Physical points actually contributing: sensor_readings 4 device_ids,
device_readings 6 device_ids (1 pseudo-device `copilot-seeded` = 1782/1799
rows), `devices` registry 13. Real multi-row physical series: only
pern-esp32-01 (both tables, 3 days in Nov 2026), ESP32-Cairo-001 (1 day),
integration-esp32 (2 rows same instant) — everything else is 1–3 probe rows.
External: 8 source_types, 1 station_id, 1193 distinct source_ids, 1 dominant
grid cell. Agri: 2 fields (NDVI 10 vs 13 obs, §1.3). `feature_vectors`: 0 rows
— no persisted feature/target pairs exist for any learned model.

## 4. Reassessment of the Phase 9 limitation, per estimator tier

Phase 9 verdict ("Tier-2/3/4 remain data-bound; 0 canonical co-occurring
rows; Tier 1 eligible on 13 records") is **confirmed, with two refinements**:
(1) `ph/tds` canonical keys now exist on 2 device_readings rows (still no
eligible Tier-4 set), and (2) the external plane — uncounted in Phase 9's
physical-table framing — does contain large same-record predictor sets
(§3.2), unusable by the estimators without an explicit shape/key mapping
and provenance handling. No canonical key was backfilled in the physical
tables; ingestion since Dec 28 added only copilot-seeded rows (+64, no hum)
and external fetches (+8).

| tier | estimators | eligible same-record rows (physical) | verdict |
|---|---|---:|---|
| **1 — tmp+hum** (vdp, vhi, vvpd, vwbgt, vah, vat, vfp, vcb; backend Cat-A subset) | 13 / table, but the pern-esp32-01 rows are mirrored across both tables (§1.1) → ≈13 physical events (pern-esp32-01 ×11 + ESP32-Cairo-001 ×2), Nov 2026, freshness stale | **Eligible but thin & stale.** Unchanged since Phase 9. Any Tier-1 validation claim rests on ≤13 events from 2 devices. |
| **2 — mq+tmp+hum** (vno2, vepd, vco2, vaqi, vpm25) | canonical mq: **0**; alias mq135_raw+tmp+hum: 7/6; validation pairs (pm25/co2/no2 + mq-alias + tmp + hum): **0** | **Still data-bound.** Alias eligibility ≠ estimator eligibility (code reads `mq`), and even aliased there is nothing to validate the gas/PM estimates against in the physical plane. |
| **3 — light+tmp(+hum)** (vuv, vsolar, vet, vppfd) | **0** in physical *and* external (no light/solar key anywhere) | **Fully data-bound.** No persisted light measurement exists in any plane. External `power` weather rows do not carry radiation either. |
| **4 — water** (vdo wT+ph+tds; vnh3 ph+wT; vtb tds+dO+ph+wT; vph disabled in code) | canonical sets **0**; ph/tds canonical 2 rows (integration-esp32) but wT=dO=0 everywhere; alias ph_calibrated+tds_raw co-occur with tmp/hum (7/6) yet no wT/dO alias exists | **Still data-bound.** The 2 canonical ph/tds rows unlock nothing (every Tier-4 formula also needs wT and/or dO). `demo_readings` ph/tds (40, simulated, isolated) must not be counted. |

Backend category-A derived sensors (vhi/vat/vwbgt/vvpd/vah, all tmp+hum):
eligibility identical to Tier 1 above — the Phase 9 window/unit/heat-index
fixes still leave them `eligible` on the same stale Nov-2026 records, with
vat/vwbgt optional wind/solar defaulting to 0 (wind_direction and solar
remain 0 rows in every plane, so the optionals cannot be supplied from
persisted data either).

**What would change the picture (data, not code):** (a) any persisted
records carrying canonical `mq`, `light`, `wT`, `dO` co-occurring with
tmp+hum (Tier 2/3/4 are all blocked on the *key's absence*, not volume);
(b) fresh tmp+hum series from ≥1 real device beyond the Nov test bursts;
(c) if the external plane is ever to serve as predictor/validation data, an
explicit, provenance-preserving mapping of `parameters.*.value`
(temperature→tmp etc.) plus `virtual_sensor_id`/station linkage — today
that linkage is 0/1194 and regional-scope rows are 802/1194; (d) active
field↔device assignments (currently 0 active) before any NDVI↔device join.

## 5. Limitations of this audit

Counts are point-in-time (2026-12-29T22:51Z) and ingestion was still running
(external `last_fetch` stamps that day), so external counts may drift by a
few rows/hour. `sensor_readings`/`device_readings` overlap (§1.1) is
inferred from identical spans/gaps, not from a join on message ids.
Agri `area_hectares` values are reported as stored (implausible, §1.3).
Probe scripts and raw JSON output were kept in the temp workspace only;
this file is the sole artifact written into the repo.



