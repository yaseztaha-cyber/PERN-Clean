# Data Readiness — `pm10-spatial`

Model: `pm10-spatial` (PM10 µg/m³ spatial estimation).
Date: 2026-12-30 (Stage 3 W5). Read-only evidence; no synthetic data.

## BLUF

**`DATA_INSUFFICIENT` / `BLOCKED`.** There is **no PM10 alignment manifest**
and **0 Class A/B PM10 labels** in PERN. The only station PM10 values in the
current window are Class-C Sensor.Community rows from one station. The
adopted spatial gate is **≥500 eligible pairs AND ≥20 eligible stations**;
current eligible counts are **0 / 0**. Do not train.

## 1. Evidence basis

| Source | Status for PM10 |
|---|---|
| PM10 manifest (`pm10-manifest-v*.json`) | **Does not exist** — the v2 builder configures pm25/no2/o3 only (`STATION_ALIGNMENT_SPEC.md` §per-pollutant configs) |
| PM2.5 v2 manifest | Shared pipeline evidence only; its 2 raw pairs are PM2.5, not PM10 |
| Stage-2 report | PM10 not separately aligned; SC station 92531 carries pm10/pm25 |
| W5 Stage-3 read-only probe (SELECT-only, 2026-12-30) | Exact per-key counts below |
| Track B (2026-12-29) | 828 same-record `pm25+pm10` rows — grid/model plane, **not station truth** |

## 2. Real PM10 label counts

| Source | PM10 finite rows | Station_id rows | Observed_at rows | Class | Window / note |
|---|---:|---:|---:|---|---|
| Sensor.Community (92531) | **291** | 59 | **29** | **C** community | 2026-12-25→12-30 (W5 probe); 26 observed at v2 build time |
| OpenAQ legacy | 106 | 0 | 0 | unknown | 2026-11-15→12-05 fetch batch; no phenomenon time, regional scope |
| OpenAQ backfill 717 rows | **0 PM10** | — | — | A PM2.5-only | Backfill `ALLOWED_PARAMS=pm25,no2,o3`; location 1621200 returned PM2.5 |
| WAQI | 114 key-present | 0 | 0 | index/credential-blocked | IAQI, not usable concentration labels |
| Physical tables | `pm10`: sensor_readings 2, device_readings 3 | — | — | test/integration rows | Not a reference series; integration devices only |

**Class A/B PM10 labels: 0. Distinct qualifying PM10 stations: 0.**

## 3. Real PM10 predictor counts (grid plane)

CAMS identity: `sentinel_5p` = CAMS via Open-Meteo AQ (`pm10` mapped,
µg/m³), not TROPOMI.

| Predictor | Rows with PM10 | Timed (`observed_at`) | Trusted + timed + finite (W5) |
|---|---:|---:|---:|
| `sentinel_5p` | 228 | 220 | **94** |
| `cams` | 96 | 0 | 0 |
| `waqi` | 114 | 0 | 0 |
| OpenAQ legacy (regional) | 106 | 0 | 0 |

Meteorology: POWER 261 rows (220 timed) with wind/precip/RH/T;
`wind_direction` = 0 rows in every plane. Land-use covariates: absent.

## 4. Alignment status

- Eligible aligned PM10 pairs: **0** (no A/B labels; no PM10 manifest).
- Raw cross-source PM10 pairs: **not counted**. The PM2.5 run found 2 raw
  pairs at SC station 92531 timestamps 2026-12-27T22:27/22:56Z; the same SC
  rows carry PM10, but a PM10 alignment run is required to emit and checksum
  PM10 pairs. Do not quote "2 PM10 pairs".
- Spatial sensitivity for PM10: not run (builder lacks a PM10 config).
- Averaging: SC P1/P2 PM10 is an optical hourly-ish signal; CAMS PM10 is an
  hourly model slot; regulatory PM10 is often 24 h. **No averaging period is
  declared anywhere** (0/296 station, 0/904 grid in the shared v2 run).

## 5. Exact missing data

1. Any **Class A/B reference PM10 station** in Egypt (government/official or
   documented calibrated) with observed timestamps.
2. A **PM10 alignment manifest** (extend `POLLUTANT_CONFIGS` with pm10, run
   builder, publish pairs + sha256 + exclusions).
3. **≥500 eligible pairs and ≥20 eligible stations** for the spatial claim.
4. Declared **averaging periods** (hourly vs 24 h) and unit verification.
5. Time overlap between labels and grid predictors (current SC window
   2026-12-25→30 does overlap the grid window 2026-11→12 — unlike the 717
   PM2.5 labels — but the SC labels are Class C and cannot pass the gate).
6. Dust-event coverage and dust/land-use predictors; wind direction or an
   explicit decision to omit it.
7. Neighbor-station PM10 series for IDW/kriging; registry ingestion wiring
   (`environmental_stations` = 0).

## 6. Re-entry conditions

- WAQI token with verified PM10 concentration mapping, or OpenAQ/EEAA
  reference PM10 stations ingested with stable identity/time, or a
  multi-country scope expansion;
- PM10 manifest showing ≥500 A/B pairs / ≥20 stations with declared averaging
  and dust-season representation;
- then execute `../../../arena/prompts/PM10_SPATIAL.md`.

Until then the Arena must return `BLOCKED / DATA_INSUFFICIENT`; training on
the Class-C SC rows, grid-to-grid PM10 pairs, or synthetic dust is prohibited.

## 7. Portfolio contract summary (machine-checkable)

- `model_id`: **`pm10-spatial`** · target PM10, **µg/m³** · `type`:
  **`spatial_estimation`** · Egypt scope: Egypt-first with desert-dust and
  road-dust regimes; no Class A/B PM10 station ingested.
- Status: **DATA_INSUFFICIENT / BLOCKED** — exact missing data in §5.
- Gate: **≥500 eligible A/B pairs AND ≥20 eligible stations** plus declared
  hourly-vs-daily averaging and dust-event coverage (now 0/0; no PM10
  manifest).
- Baselines on identical splits: **direct CAMS PM10 · nearest station ·
  IDW · train-only climatology** (incl. PM2.5/PM10 ratio climatology where a
  legitimate PM2.5 input exists; persistence optional).
- Holdout: combined spatial + temporal `station_time_holdout`; whole dust
  episodes assigned to one side (no event leakage); spatial blocks; third
  conformal split.
- Leakage: no future predictors; target station excluded from neighbors; no
  station-ID/memorized coordinates; no target/event-derived features; no
  simulated/seeded/grid-as-label; train-only transforms; dedupe;
  unit/averaging audit; `leakage.check_pair_dataset`.
- Uncertainty: split-conformal (min 30 calibration n, nominal 0.90);
  calibration vs evaluated coverage separate; dust-tail under-coverage
  stated; no interval below minimum.
- Acceptance: PM10 manifest+gate; beat direct CAMS on locked combined holdout
  (MAE primary; CI ΔMAE < 0; suggested ≥5% margin); all baselines;
  per-station/class/season/dust-regime residuals; leakage audit; masking;
  coverage; reproducibility; model card.
- Artifact: `pern-ai/models/virtual_sensors/pm10-spatial/<version>/` bundle
  (model, feature schema, preprocessing, calibration, eval report, dataset
  ref, card, sha256); registry only via W4 promotion; serving via
  `estimate-result.js` `kind:'ml_spatial_estimate'`.
- Model card: standard sections plus averaging declaration and dust-event
  counts/performance.
- Full narrative: [MODEL_SPECIFICATION.md](./MODEL_SPECIFICATION.md) ·
  [ARENA_BRIEF.md](./ARENA_BRIEF.md) · prompt
  `docs/phase11/arena/prompts/PM10_SPATIAL.md`.
