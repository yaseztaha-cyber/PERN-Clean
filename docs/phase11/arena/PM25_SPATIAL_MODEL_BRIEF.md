# PM2.5 Spatial Model Brief — `vs-pm25-spatial` (Phase 11 W7)

Status: **BLOCKED / DATA_PREPARATION_REQUIRED** — assessment + handoff only.
Date: 2026-12-30. Scope: `D:\YASEZ_HOME\projects\PERN-Clean\` only.
No training this wave. No synthetic labels. `model_registry` stays **0 rows**.

This brief is written because the W3 dataset manifest is **not available**:
`docs/phase11/data/dataset_manifests/pm25-aligned-v1.json` does not exist
(checked 2026-12-30; `docs/phase11/W3_PROGRESS.md` is still a skeleton with
"TBD" findings). No numbers below are invented to fill that gap — every count
is cited to the 2026-12-29 audits. When W3 lands, this file must be revised
with the manifest's real counts before any Arena run.

## 1. Exact target

- **Quantity:** PM2.5 mass concentration, **µg/m³**, estimated at a point with
  **no PM2.5 sensor** (unmonitored point), from neighboring-station readings,
  the CAMS grid value at that point, and meteorology. (Inventory §8.1;
  Track C `track-c-full.md` §3.1; `track-c-discovery.md` C1.)
- **Averaging period: unknown.** PERN's stored rows do not carry a trustworthy
  reference averaging period: the CAMS-via-Open-Meteo adapter emits hourly
  slots (`time_precision: 'hour'`, `sentinel5p-source.js` hourly selection),
  OpenAQ rows in PERN carry `observed_at` null on every row (Track B §1.2),
  and no manifest yet declares whether the reference label is an instant,
  1-hour mean, or 24-hour mean. **Do not assume hourly or daily.** The W3
  manifest must state the averaging period per reference source from provider
  metadata; until then the target's time base is an explicit blocker (§4).
- **Spatial meaning:** an estimated *background/area* PM2.5 at the point, not
  street-level/kerbside truth. Point-vs-grid representativeness error
  dominates at kerbside sites (Track C §3.1); held-out-site class must be
  reported, and any claim is limited to the site classes actually validated.
- **Not the target:** relaying the CAMS grid value unchanged (that is an
  external product, not a virtual sensor — Track C §0), and calibrating a
  PERN-owned low-cost optical sensor against a co-located reference (a
  different product; keep the two tasks separate and labelled, Track C §3.1).

## 2. Reference sources (labels)

| Source | Role | PERN state (Track B, 2026-12-29) |
|---|---|---|
| OpenAQ stations | Primary reference candidate (in-situ) | 106 external rows, 4 distinct days, `observed_at` null 106/106, `station_id` null; single backfill episode 2026-11-15…12-05 |
| WAQI stations | Reference candidate (in-situ) | 114 rows, 4 distinct days, `observed_at` null 114/114 |
| Sensor.Community stations | Reference candidate (in-situ, low-cost) | 292 rows, 20 days; only 22/292 carry `observed_at` (2026-12-25…28); the only `station_id` in the plane (92531, 52 rows) |
| PERN-owned devices | Not reference-grade for this task | 17 `sensor_readings` + 1,799 `device_readings`; PM keys only on the `copilot-seeded` pseudo-device (1,782 rows, unknown provenance — must not be used as ground truth, Inventory §5) |

External reference networks exist (OpenAQ API v3 is key-gated, verified via
docs.openaq.org — Track C R1), but **no station-aligned reference series is
ingested in PERN today**. Ingestion with stable station identity, coordinates,
units, and observation timestamps is W2/W3 preparation, not done data.

## 3. Predictor: CAMS — correctly identified

- Stored `sentinel_5p` records are **CAMS via the Open-Meteo Air Quality
  API**, **not** Sentinel-5P/TROPOMI instrument retrievals. Verified in code:
  `pern-backend/services/sources/sentinel5p-source.js` header and
  `configStatus().note` ("CAMS modeled AQ via Open-Meteo, not Sentinel-5P
  TROPOMI retrievals"); mapping `pm2_5 → pm25` in µg/m³. The `sentinel_5p`
  name is legacy naming debt (Inventory §13; relabel owned by W2).
- The adapter has a deterministic **simulated fallback** when the live
  endpoint fails or `ENABLE_REAL_DATA=false`. Simulated-fallback rows must be
  excluded from any training/evaluation pair (Track C §6 leakage bans;
  adapters label them).
- CAMS is a regional model/grid product (`regional_model`), currently classed
  `satellite_derived` in source-health taxonomy — to be corrected (W2,
  `PHASE_11_EXECUTION.md` baseline). Grid-scale output (~10–80 km class per
  Track C §3.1) is a predictor and the baseline to beat — never station truth.

## 4. Snapshot, geo/temporal coverage — BLOCKED

- **Dataset snapshot ID: `none — blocked`.** No W3 manifest
  (`pm25-aligned-v1.json`) exists; there is no aligned dataset, no snapshot
  identifier, no per-station/per-period counts to cite. Inventing them is
  prohibited.
- **What the 2026-12-29 audit (Track B) actually shows:**
  - `external_readings`: 1,194 rows, **4 distinct geo points**, 8 source
    types; `station_id` non-null on 52/1,194 rows (one id, `92531`);
    `virtual_sensor_id` non-null on **0/1,194**; provenance `unknown` on
    776/1,194; `geo_scope=regional` on 802/1,194.
  - Same-record `pm25+pm10` pairs: **828** — but these are grid/model outputs
    across `sentinel_5p`/openaq/waqi/cams/sensor_community planes, **not
    station truth by construction** (Inventory §5). Station-aligned pairs
    (reference station value paired with predictors at the same time/place):
    **≈ 0** (Inventory §5, §7).
  - `pm25+pm10+temperature+humidity`: 220 same-record (waqi 114 +
    sensor_community 106) — still unaligned to station identity/time in the
    sense a spatial model requires (waqi `observed_at` all null).
  - No usable spatial extent beyond 4 points and no reference time series
    (openaq/waqi/cams: 4 fetch days, `observed_at` null throughout) — a
    spatial model cannot be trained or honestly validated on this.
- **Missing prerequisites (exact, owned by W3/W2):**
  1. W3 manifest `pm25-aligned-v1.json` with: snapshot ID, aligned-pair
     count, distinct reference stations, geo bounding extent, time span,
     averaging period per source, unit per parameter, missingness rates.
  2. Station identity + coordinates + observation timestamps on reference
     rows (today: 1 station id, `observed_at` null for openaq/waqi/cams).
  3. Declared alignment rule (max time tolerance, grid-cell assignment,
     timezone) and exclusion log (simulated fallback, seeded, unknown
     provenance).
  4. Land-use/road covariates at inference points — Inventory §8.1 notes
     these are "to add"; PERN has none today.

## 4.1 Verified station-alignment run (2026-12-30, read-only, no DB writes)

Method: pern-backend/services/station-alignment.js (lignStationToGrid) executed
against external_readings (1,196 rows, snapshot 2026-12-30) with station
observations (rows where station_id IS NOT NULL AND observed_at IS NOT
NULL) as targets and regional-scope rows with observed_at IS NOT NULL as
grid predictors; pollutant pm25; maxTimeDeltaMin=60; maxDistanceKm=25.
Pure function module, no I/O of its own.

PM2.5 results:
- Station target candidates: 23, all station_id='92531' (Sensor.Community,
  lat 30.008 / lon 31.424), observed_at 2026-12-25..29. Eligible targets: 23.
- Regional grid predictors with observed_at: 440; eligible (trusted provenance
  + coords + finite pm25): 94 (sentinel_5p / CAMS).
- **Aligned pairs: 2. Distinct stations: 1.**
  - 2026-12-27T22:27:44Z target 4.85 ug/m3 -> CAMS 66.8 ug/m3, dist 18.57 km, dt 27.7 min
  - 2026-12-27T22:56:48Z target 3.03 ug/m3 -> CAMS 66.8 ug/m3, dist 18.57 km, dt 56.8 min
- Exclusions (targets): outside_time_window 20, future_predictor_only_no_past_match 1.
- Predictor exclusions: provenance_unknown_or_untrusted 254, missing_or_nonfinite_value 92.

Circularity caveat: running the aligner with the same dataset as both arguments
yields 23 "pairs", but they are self-pairs (target and predictor are the
identical Sensor.Community row, distance 0, dt 0) and are NOT station-vs-grid
alignment. The count of 2 above is the only cross-source (station reference vs
CAMS grid) alignment.

Interpretation: 2 pairs / 1 station vs the gate (>=500 pairs, >=20 distinct
reference stations). The single station is Sensor.Community (low-cost optical,
not reference-grade); on the two pairs the target (3-5 ug/m3) vs CAMS (66.8)
differs ~22x, indicating representativeness/quality issues rather than model
skill. PM2.5 spatial training remains infeasible; gate not met.

NO2 / O3 (same run, same station candidates): 0 aligned pairs for both.
All 23 station target obs are excluded as missing_or_nonfinite_value because
station 92531 carries no NO2/O3 values.

## 5. Predictor schema (for the Arena run, post-manifest)

At inference, for target point *P* and time *t*, features must be available
without a sensor at *P*:

| Group | Features | Availability today |
|---|---|---|
| CAMS grid (via Open-Meteo AQ) | `pm25` (primary), `pm10`, `no2`, `o3`, `so2`, `co`, `aerosol_index` at/nearest *P* | Ingested as `sentinel_5p` plane (228 rows, 220 with `observed_at`); simulated-fallback rows to exclude |
| Meteorology | temperature, humidity/RH, wind speed, precipitation, pressure (Open-Meteo/POWER) | External plane only: temp+hum 476 same-record, temp+hum+wind+precip 256 (POWER); `wind_direction` = 0 rows anywhere — direction must be sourced or dropped, not fabricated |
| Neighbor stations | IDW/kriging-ready aggregates of nearby reference PM2.5 (nearest, distance-weighted mean, distance to nearest reporting station, count in radius) | Not available as an aligned live series today (see §2/§4); this is the model's core spatial signal and the W2/W3 deliverable |
| Land use | urban fraction, road proximity/density, site class covariates | **To add** (Inventory §8.1); absent today — without them expect urban/rural bias learning only |
| Time | hour-of-day, season/day-of-year (declared per averaging period) | Derivable once timestamps exist |

Explicitly **not** features: station ID of the target (leaks identity;
prohibited for spatial-generalization claims, Track C §6), coordinates as raw
memorization keys without spatial-block validation, any concurrent target
value at *P*, simulated-fallback values, `copilot-seeded` rows.

## 6. Missingness, exclusions

- Excluded from labels and predictors: simulated-fallback rows,
  `copilot-seeded`/unknown-provenance device rows, `demo_readings` (40
  simulated rows), rows with null `observed_at` where alignment needs it,
  non-finite values, unit-ambiguous values (OpenAQ gases may arrive
  µg/m³/ppb/ppm — conversion needs T/P and the adapter's declared per-value
  units, Track C §3.1).
- Missingness must be reported per feature/station/period in the manifest,
  and inference robustness tested by masking (Inventory §11): the model must
  declare behavior when CAMS or neighbor-station inputs are absent — no
  silent zero-fill presented as measurement.
- Today the dominant "missingness" is structural: 1,142/1,194 external rows
  have no `station_id`; 732/1,194 have `time_precision=unknown`.

## 7. Validation design (required, not optional)

- **Station holdout (spatial):** leave-stations-out / spatial blocks — train
  and test on disjoint station sets; report metrics per held-out station and
  per site class (urban background / traffic / rural). Pooled-only reporting
  hides representativeness failure (Track C §6).
- **Temporal holdout:** train on a period strictly before the test period
  (season/year cutoff). No random splits on time-correlated rows
  (Inventory §11).
- Combined design must be *both*: a station and a future time period the
  model never saw. A model evaluated only on stations/times it trained on
  has demonstrated nothing about unmonitored points.
- Leakage audit: no future/concurrent-target features at inference; no
  station-ID features; CAMS values must be as-of the prediction time, not
  reanalysis-future (the adapter's newest-slot-≤-now rule is the pattern).

## 8. Baselines (must be beaten, identical conditions)

Computed on the **same** held-out stations, same periods, same alignment:

1. **Direct CAMS** — raw CAMS `pm25` grid value at the held-out point.
2. **Nearest station** — most recent reference value from the nearest
   reporting station (with declared max-age/distance rules).
3. **IDW** — inverse-distance-weighted neighbor-station estimate.

Candidate methods (in increasing complexity; start at the top):
per-station/regional linear or quantile calibration of CAMS → IDW/kriging of
residuals → gradient boosting / RF land-use regression **only** under
spatial-block validation (trees memorize station identity and interpolate
poorly to ungauged points if leakage sneaks in — Track C §3.1).

## 9. Metrics

Primary: **MAE, RMSE, bias** (µg/m³) on held-out stations. Secondary:
bias by concentration bin, by station, by site class, by season; R² only
where variance is meaningful (Inventory §11). Uncertainty, if emitted, via
conformal with holdout coverage reported separately from calibration
coverage. Every metric reported with n (aligned pairs), n stations, and time
span. Illustrative-anchor R² values in frontend metadata are **not**
validation (Inventory §2).

## 10. Acceptance conditions (gate — all must hold)

1. W3 manifest exists with a snapshot ID and the counts in §4; averaging
   period, units, alignment rule, and exclusions declared.
2. Volume gate (Track C proposed threshold, §4 footnote): **≥500 aligned
   pairs and ≥20 distinct reference stations** for PM2.5 — below that,
   demote and do not train. (This is a proposed gate from the audit, not a
   claim that it is met; today aligned pairs ≈ 0.)
3. **Beats direct CAMS on station-held-out evaluation under identical
   conditions** (same stations, periods, alignment) — and is reported
   against nearest-station and IDW on the same splits. No beating raw CAMS
   at held-out stations ⇒ no ship, no registry row (Track C §6; PERN's
   "no candidate robustly beats baselines → no promotion" stance).
4. Spatial + temporal holdout both satisfied (§7); leakage audit documented.
5. Reproducible experiment (pinned code/data snapshot/seeds) + model card
   (§11 of the Arena prompt) covering target, features, limits, per-station
   residuals, and the exact conditions of validity.
6. Only then may a candidate be packaged for `model_registry` via the W4
   contract — registration is a consequence of passing, never a training
   by-product. This wave: **gate not passed, registry stays 0.**

## 11. Limitations (to carry into the model card verbatim)

- Current PERN coverage is 4 geo points with ≈0 station-aligned pairs; any
  model trained before W3/W2 preparation would be fitting grid output to
  itself (circular, Inventory §7 class C for vs-pm25-pm10-met).
- Station uptime at inference bounds the neighbor features; sparse regions
  degrade to CAMS-only and must say so.
- Kerbside/traffic representativeness error is irreducible from a regional
  grid; output is background-class unless site covariates prove otherwise on
  held-out data.
- RH artefact corrections calibrate low-cost optical sensors — a different
  product; do not relabel this spatial model as sensor calibration.
- Dust-dominated regimes (relevant to PERN's Egypt footprint) stress CAMS
  (Track C §3.1); seasonal failure modes must be in the residual report.

## 12. Evidence index

`VIRTUAL_SENSOR_INVENTORY.md` §§5, 7, 8 · `track-b-data.md` §§1–3 (probes
2026-12-29) · `track-c-full.md` §3.1 + §4 footnote + §6 · `track-c-discovery.md`
C1 · `PHASE_11_EXECUTION.md` W7/W3 rows · `sentinel5p-source.js` (CAMS identity).
