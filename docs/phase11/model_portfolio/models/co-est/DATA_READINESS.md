# Data Readiness — `co-est`

Model: `co-est` (CAMS CO grid-to-point estimation / bias correction).
Date: 2026-12-30 (Stage 3 W5). Read-only evidence; no synthetic data.

## BLUF

**`DATA_INSUFFICIENT` / `BLOCKED`.** No CO alignment manifest exists and
**0 station-scope CO labels** are stored. The grid predictor plane exists
(**94 trusted timed CAMS/OM CO rows**). The task gate is
**≥10 stations × ≥20 paired times/station** for a spatial bias-correction
product; current position is zero. The candidate is retained (Track C class
B) but expected value is limited by CO's source-dominated, short-lived
behavior.

## 1. Evidence basis

| Source | CO-relevant fact |
|---|---|
| CO alignment manifest | **Does not exist** — v2 builder configs are pm25/no2/o3 only |
| Stage-2 report §4 | No CO labels reported; OpenAQ backfill was PM2.5 (allow-list pm25/no2/o3) |
| Track B §2.1 | Physical `co` key count **0** in both sensor/device tables |
| Track B §2.2 | 448 same-record rows contain CO — grid-plane co-occurrence (sentinel 228 + waqi 114 + openaq 106), **not labels** |
| W5 read-only probe (2026-12-30, total 1,923) | Exact per-source counts below |
| Track C §3.1 | CO class B: sparse stations, weak grid→point downscaling, near-source screening only |

## 2. Real CO counts (W5 probe)

| Source | CO finite rows | With observed_at | Trusted + timed + finite | Station-scope CO |
|---|---:|---:|---:|---:|
| `sentinel_5p` (CAMS/OM `carbon_monoxide`) | 228 | 220 | **94** | 0 |
| `waqi` | 114 | 0 | 0 | 0 (index/credential constrained) |
| `openaq` legacy | 106 | 0 | 0 | 0 (no station_id/time; regional) |
| `cams` (ADS-style adapter) | **0** (adapter maps no CO) | 0 | 0 | 0 |
| Sensor.Community | 0 (no CO key) | 0 | 0 | 0 |
| Physical sensor/device tables | **0** | — | — | — |

The 717-row AirNow backfill contains PM2.5 only; no CO historical labels
were ingested.

## 3. Predictor-side readiness

- CAMS/OM CO grid values: 2026-11-13→12-28 window, 220 timed slots, 94
  trusted rows.
- Meteorology (wind/T/RH/pressure/precip) on POWER (220 timed) and forecast
  path; **wind direction = 0 rows**.
- Source/activity predictors absent: no traffic/emissions inventory; FIRMS
  fire rows (100) are quarantined events, not validated CO sources.
- No neighbor CO stations; `environmental_stations` = 0; `model_registry` = 0.
- Unit caveat: adapter declares OM pollutant leaves in µg/m³; OpenAQ CO may
  be ppm — conversion/audit required before pairing.

## 4. Exact missing data

1. **Ground-truth CO stations** (OpenAQ CO locations, WAQI concentration
   where available, EEAA or campaign) with stable id/coords/units/time.
2. A **CO alignment manifest** (extend builder configs) with pairs,
   checksums, exclusions, unit audit.
3. **≥10 stations × ≥20 paired times/station**, including background and
   near-source classes (or an explicit background-only scope).
4. Declared averaging (hourly vs 8 h) and ppm↔µg/m³ conversion.
5. Source/activity and wind-direction predictors (or explicit omission).
6. Neighbor series, registry ingestion wiring, historical archive if old
   labels are acquired.

## 5. Distinction from the MQ-device CO track

The Inventory's "CO station ML" item is a **`sensor_calibration`** problem
for MQ-series devices (canonical `mq`/`co` pairs). PERN has 0 physical `co`
rows and 0 canonical MQ validation pairs. That track is **not** `co-est`
and must not reuse this grid model's data or claims.

## 6. Re-entry

Acquire CO reference data, build the CO manifest, verify the 10×20 matrix
and unit audit, then run `../../../arena/prompts/CO_EST.md`. If only 1–9
stations materialize, any model is station-MOS only; if no labels
materialize, keep `co-est` as a documented research candidate and do not
train or register it.

## 7. Portfolio contract summary (machine-checkable)

- `model_id`: **`co-est`** · target CO, serving unit **µg/m³** (ppm audit
  required) · `type`: **`grid_bias_correction`** (grid-to-point estimation) ·
  Egypt scope: Cairo combustion/traffic + Alexandria/Suez/Helwan industrial
  cities; background-scale claim only without source predictors.
- Status: **DATA_INSUFFICIENT / BLOCKED** — exact missing data in §4.
- Gate: **≥10 stations × ≥20 paired times/station** (≥200 pairs, ≥30 days,
  ≥2 held-out stations ×20 later pairs) with background + near-source class
  coverage or explicit background-only scope; shared 500/20 manifest gate
  also reported; fewer stations ⇒ MOS only.
- Baselines on identical splits: **direct CAMS CO · nearest station · IDW ·
  train-only climatology** (month×hour×day-type + optional CAMS-bias
  climatology; persistence optional).
- Holdout: combined spatial + temporal `station_time_holdout`; city blocks;
  whole episodes one side; background vs source stations reported
  separately; third conformal split.
- Leakage: no future CAMS; target label excluded; no station-ID in spatial
  model; no unavailable same-hour activity features; no quarantined FIRMS as
  CO truth; no grid-as-label; train-only transforms; unit audit;
  `check_pair_dataset`.
- Uncertainty: split-conformal (min 30, nominal 0.90); heavy-tail/near-source
  exchangeability caveat; calibration vs evaluated coverage separate.
- Acceptance: CO manifest+unit audit+gate; beat direct CAMS (MAE primary;
  CI ΔMAE < 0; suggested ≥5% margin); tail/hour/class residuals; all
  baselines; leakage; masking; coverage; reproducibility; model card; if no
  candidate beats CAMS, reject.
- Artifact: `pern-ai/models/virtual_sensors/co-est/<version>/` bundle;
  registry `model_type='virtual_sensor_biascorr'`, `target_variable='co'`,
  only via W4 promotion; serving `kind:'ml_estimate'`.
- Model card: standard sections plus ppm/µg-m³ audit, background-only
  validity, source-predictor absence, tail performance, and explicit
  separation from the MQ-device `sensor_calibration` track.
- Full narrative: [MODEL_SPECIFICATION.md](./MODEL_SPECIFICATION.md) ·
  [ARENA_BRIEF.md](./ARENA_BRIEF.md) · prompt
  `docs/phase11/arena/prompts/CO_EST.md`.
