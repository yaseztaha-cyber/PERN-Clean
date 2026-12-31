# Data Readiness — `no2-biascorr`

Model: `no2-biascorr` (CAMS NO2 grid bias correction).
Date: 2026-12-30 (Stage 3 W5). Read-only evidence; no synthetic data.

## BLUF

**`DATA_INSUFFICIENT` / `BLOCKED`.** The NO2 v2 manifest has **0 raw pairs,
0 eligible pairs, 0 stations**. No station in PERN reports NO2. The grid
side is populated (**94 trusted timed CAMS/OM NO2 predictor rows**), but
grid values cannot be labels. The task-specific bias-correction gate is
**≥10 eligible stations × ≥20 paired times per station** (≥200 pairs); the
shared manifest gate remains 500 pairs / 20 stations. Current position:
zero against every element.

## 1. Frozen manifest counts (`no2-manifest-v2.json`, 2026-12-30T18:03Z)

| Metric | Value |
|---|---:|
| Rows scanned | 1,200 |
| Station candidates / grid candidates | 296 / 904 |
| Raw-eligible NO2 targets | **0** |
| Eligible targets (A/B) | 0 |
| Eligible grid predictors | 94 |
| Raw / eligible aligned pairs | **0 / 0** |
| Distinct stations raw / eligible | **0 / 0** |
| Spatial sensitivity 10 / 25 / 50 km | 0 / 0 / 0 |
| Pairs-file sha256 (empty) | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| Config canonical unit / averaging | `ppb` / `1h` (non-strict) |

Exclusions: `missing_or_nonfinite_value: 26` — the 26 observed SC station
rows carry PM10/PM2.5 only; plus shared `provenance_unknown_or_untrusted`
106, `missing_observed_time` 164. Averaging periods declared: 0/296 station,
0/904 grid.

## 2. W5 live verification (SELECT-only probe, 2026-12-30; total 1,923 rows)

NO2 finite-value rows by source:

| Source | NO2 rows | With observed_at | Trusted + timed + finite | Station-scope NO2 |
|---|---:|---:|---:|---:|
| `sentinel_5p` (CAMS/OM) | 228 | 220 | **94** | 0 |
| `waqi` | 114 | 0 | 0 | 0 (also IAQI/index-constrained; no token) |
| `openaq` legacy | 106 | 0 | 0 | 0 (no station_id/time; regional scope) |
| `cams` | 96 | 0 | 0 | 0 |
| Sensor.Community | **0** (no NO2 key) | 0 | 0 | 0 |

Physical tables: `no2` appears in only 2 `sensor_readings` rows
(ESP32-Cairo-001 test burst) — not a reference series and not aligned to
grid; the MQ-135 NO2 proxy has 0 canonical validation pairs.

## 3. Unit / averaging caveat (must resolve before pairing)

- Manifest config: NO2 canonical `ppb`.
- Stored CAMS/OM NO2 leaves: `ug/m3` (`sentinel5p-source.js`).
- OpenAQ gas values may be ppb/ppm/µg/m³ with per-value units.
- No conversion/audit exists yet because no pairs were produced. The v3
  manifest must declare one canonical unit, perform T/P-aware conversion
  where needed, reject ambiguous rows, and declare hourly vs regulatory
  averaging.

## 4. Predictor-side readiness

- CAMS/OM NO2 grid values exist for the 2026-11-13→12-28 window (220 timed
  slots; 94 trusted external-observation rows after provenance/finite
  filters).
- Meteorology (T/RH/wind/precip/pressure) exists on the POWER plane (220
  timed rows) and via the forecast path; **wind direction = 0 rows**.
- Land-use/road/traffic/NOx covariates: **not ingested** — the scientifically
  important NO2 urban-gradient predictors are absent.
- Historical CAMS/ERA5 archive alignment is unverified (needed if historical
  station labels are acquired).

## 5. Exact missing data

1. **Ground-truth NO2 observations**: zero station-scope rows; need
   OpenAQ/WAQI(concentration)/EEAA NO2 stations with stable id, coords,
   units, timestamps.
2. **NO2 alignment manifest** with pairs, checksums, exclusions, unit audit.
3. **≥10 stations × ≥20 paired times/station** for the spatial bias-correction
   gate (and reconciliation with the 500/20 pipeline gate).
4. Declared averaging periods and resolved ppb↔µg/m³ conversion.
5. Traffic/land-use covariates for a gradient-resolving model.
6. Neighbor-station NO2 series; station-registry ingestion wiring
   (`environmental_stations` = 0).
7. Temporal coverage across traffic peaks, weekdays/weekends, and seasons.

## 6. Re-entry

Acquire NO2 reference stations (WAQI token with concentration mapping,
OpenAQ NO2 locations, or EEAA), wire registry ingestion, build the NO2 v3
manifest with unit/averaging audit, and verify the 10×20 matrix plus
holdout feasibility. Then run `../../../arena/prompts/NO2_BIASCORR.md`.

Until then the Arena must return `BLOCKED / DATA_INSUFFICIENT`; training on
grid-to-grid NO2, the 544 same-record grid rows, the 2 physical test rows,
or synthetic traffic patterns is prohibited.

## 7. Portfolio contract summary (machine-checkable)

- `model_id`: **`no2-biascorr`** · target NO₂, serving unit **µg/m³**
  (manifest config `ppb`; conversion audit required) · `type`:
  **`grid_bias_correction`** · Egypt scope: Egypt-first, Greater Cairo
  traffic gradient; land-use/traffic covariates absent.
- Status: **DATA_INSUFFICIENT / BLOCKED** — exact missing data in §5.
- Gate: task-specific **≥10 eligible stations × ≥20 paired times per
  station** (≥200 pairs, ≥30 days, peak coverage, ≥2 held-out stations ×20
  test pairs); shared manifest gate 500/20 also reported; fewer stations ⇒
  station-MOS only.
- Baselines on identical splits: **direct CAMS NO2 · nearest station · IDW ·
  train-only climatology** (month×hour×day-type and/or CAMS-bias
  climatology; persistence optional).
- Holdout: combined spatial + temporal `station_time_holdout` with
  city/spatial blocks; temporal-only MOS reported separately; third
  conformal split.
- Leakage: no future CAMS; target label excluded from features (co-located
  grid cell allowed); no station-ID in spatial model; no target-derived
  features; no simulated/seeded/grid-as-label; train-only transforms;
  unit audit; `leakage.check_pair_dataset`.
- Uncertainty: split-conformal (min 30, nominal 0.90); calibration vs
  evaluated coverage separate; per-station/class/hour coverage.
- Acceptance: manifest with unit/averaging audit + gate; beat direct CAMS
  on combined holdout (MAE primary; CI ΔMAE < 0; suggested ≥5% margin);
  peak-hour MAE; all baselines; subgroup residuals; leakage; masking;
  coverage; reproducibility; model card.
- Artifact: `pern-ai/models/virtual_sensors/no2-biascorr/<version>/` bundle;
  registry `model_type='virtual_sensor_biascorr'`, `target_variable='no2'`,
  only via W4 promotion; serving `estimate-result.js` `kind:'ml_estimate'`.
- Model card: standard sections plus ppb/µg-m³ audit, spatial-vs-MOS
  boundary, traffic-covariate absence, peak-hour performance.
- Full narrative: [MODEL_SPECIFICATION.md](./MODEL_SPECIFICATION.md) ·
  [ARENA_BRIEF.md](./ARENA_BRIEF.md) · prompt
  `docs/phase11/arena/prompts/NO2_BIASCORR.md`.
