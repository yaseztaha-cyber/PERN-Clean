# Model card - Sensor.Community PM 1-hour-ahead forecasting

Generated: 2026-12-23T14:28:17.751173+00:00  
Status: **experimental, not registered, not promoted**. `model_registry` was left untouched.

## Dataset

Source: `external_readings` (PostgreSQL, read-only), `source_type = 'sensor_community'`. `observed_at` is NULL on every row of this source, so the ingestion `timestamp` is used as the observation time. Provenance filter: `external_observation` only.

| site | n | span | median gap (h) | distinct values | provenance |
|---|---|---|---|---|---|
| 30.008, 31.424 | 125 | 2026-11-21 23:00:03.395000 -> 2026-12-23 16:00:02.779000 | 0.5 | 117 | external_observation:125 |

Data-quality findings (audited, not hidden):

- The excluded site 30.0444, 31.2357 has 106 rows with constant `pm25 = 43.5` and `pm10 = 65` and provenance `unknown`: a placeholder / backfill stream, not usable as a training target.
- The real station appears under two longitudes: 31.424 (pm-bearing rows) and 31.426 (8 rows with only temperature/pressure).
- Coverage is clustered with multi-day gaps, so calendar-span splits put calibration/test inside empty gaps; the experiments split at chronological row quantiles instead (still strictly ordered in time).
- The database is live (backend and pern-ai are running), so counts drift between runs; the dataset snapshot CSV and artifact hash pin what was actually used.

## Protocol

- Locked temporal holdout per site: first 60% of origins = train, next 20% = calibration, last 20% = locked test. Never a random row split.
- Features at origin `t` use only data timestamped `<= t` (trailing lags/rolling means, calendar terms) plus the target calendar. No same-time target covariates.
- Baselines: persistence, seasonal-naive, climatology, anomaly persistence. Candidates: ridge, random forest, histogram gradient boosting, LightGBM. Candidate selection is by calibration RMSE, then refit on train+calibration and evaluated once on the locked test.
- MASE denominator and climatology are fitted on the train slice only.
- 90% intervals are split-conformal, calibrated on the calibration slice.

## Experiments

### sensor_community_pm25_hourly_primary

pre-registered configuration: 1 h ahead, 24 h season, 1 h/24 h lags, trailing 24 h mean with >= 8 observed hours.

Config: `{"freq": "h", "horizon": 1, "lag_steps": [1, 24], "roll_min_periods": 8, "roll_steps": [24], "season": 24, "split_by": "rows"}`  
Artifact hash: `6fd0bbde390904dc434adb025e3d7415358c0de6e7dd31ec3a38436f7c647cf4`  
Split: train=15 calib=8 test=0 (dropped for missing features: 38)  
Test origins: None -> None

**locked test split has no usable rows after feature construction; test metrics are not estimable**

| model | kind | n_test | MAE | RMSE | MASE | bias | R2 | interval 90% cov. |
|---|---|---|---|---|---|---|---|---|
| persistence | baseline | 0 | - | - | - | - | - | - |
| seasonal_naive | baseline | 0 | - | - | - | - | - | - |
| climatology | baseline | 0 | - | - | - | - | - | - |
| anomaly_persistence | baseline | 0 | - | - | - | - | - | - |
| ridge | candidate | 0 | - | - | - | - | - | - |
| random_forest | candidate | 0 | - | - | - | - | - | - |
| hist_gb | candidate | 0 | - | - | - | - | - | - |
| lightgbm | candidate | 0 | - | - | - | - | - | - |

### sensor_community_pm25_hourly_minimal

minimal feature set (lag-1 only); the only configuration with locked-test rows on this series - not evidence of skill.

Config: `{"freq": "h", "horizon": 1, "lag_steps": [1], "roll_steps": [], "season": 24, "split_by": "rows"}`  
Artifact hash: `4c268db9d2dfdba01cde9188f77e832473ebd2135a2702e223d3f5ae81418294`  
Split: train=27 calib=10 test=6 (dropped for missing features: 18)  
Test origins: 2026-12-19 00:00:00 -> 2026-12-19 20:00:00

| model | kind | n_test | MAE | RMSE | MASE | bias | R2 | interval 90% cov. |
|---|---|---|---|---|---|---|---|---|
| persistence | baseline | 6 | 1.455 | 1.644 | 0.0473 | -0.085 | -0.4552 | 1.00 |
| seasonal_naive | baseline | 0 | - | - | - | - | - | - |
| climatology | baseline | 6 | 88.5 | 88.51 | 2.875 | 88.5 | -4215 | 1.00 |
| anomaly_persistence | baseline | 6 | 8.349e+04 | 8.349e+04 | 2713 | -8.349e+04 | -3.752e+09 | 0.00 |
| ridge | candidate | 6 | 1.216e+06 | 1.216e+06 | 3.95e+04 | 1.216e+06 | -7.955e+11 | 0.00 |
| random_forest | candidate | 6 | 32.74 | 32.76 | 1.064 | 32.74 | -576.7 | 1.00 |
| hist_gb | candidate | 6 | 47.15 | 47.17 | 1.532 | 47.15 | -1197 | 1.00 |
| lightgbm | candidate | 6 | 47.15 | 47.17 | 1.532 | 47.15 | -1197 | 1.00 |

### sensor_community_pm25_daily_collapse_check

original daily defaults; demonstrates the collapse to ~32 daily slots and zero usable training rows.

Config: `{"freq": "D", "horizon": 1, "season": 7, "split_by": "rows"}`  
Artifact hash: `2ffe34c5e27f2f4652ccef7883564fa1453a05f75c461538711fb284485e93bf`  
Split: train=0 calib=0 test=0 (dropped for missing features: 7)  
Test origins: None -> None

**infeasible: no usable train/calibration rows after feature construction**

| model | kind | n_test | MAE | RMSE | MASE | bias | R2 | interval 90% cov. |
|---|---|---|---|---|---|---|---|---|
| persistence | baseline | 0 | - | - | - | - | - | - |
| seasonal_naive | baseline | 0 | - | - | - | - | - | - |
| climatology | baseline | 0 | - | - | - | - | - | - |
| anomaly_persistence | baseline | 0 | - | - | - | - | - | - |

### sensor_community_pm10_hourly_primary

pre-registered configuration: 1 h ahead, 24 h season, 1 h/24 h lags, trailing 24 h mean with >= 8 observed hours.

Config: `{"freq": "h", "horizon": 1, "lag_steps": [1, 24], "roll_min_periods": 8, "roll_steps": [24], "season": 24, "split_by": "rows"}`  
Artifact hash: `d1ed2e7bb8828e188e47994c277f65ec03779a21bad58967dfe1a6f83f8161a1`  
Split: train=15 calib=8 test=0 (dropped for missing features: 38)  
Test origins: None -> None

**locked test split has no usable rows after feature construction; test metrics are not estimable**

| model | kind | n_test | MAE | RMSE | MASE | bias | R2 | interval 90% cov. |
|---|---|---|---|---|---|---|---|---|
| persistence | baseline | 0 | - | - | - | - | - | - |
| seasonal_naive | baseline | 0 | - | - | - | - | - | - |
| climatology | baseline | 0 | - | - | - | - | - | - |
| anomaly_persistence | baseline | 0 | - | - | - | - | - | - |
| ridge | candidate | 0 | - | - | - | - | - | - |
| random_forest | candidate | 0 | - | - | - | - | - | - |
| hist_gb | candidate | 0 | - | - | - | - | - | - |
| lightgbm | candidate | 0 | - | - | - | - | - | - |

### sensor_community_pm10_hourly_minimal

minimal feature set (lag-1 only); the only configuration with locked-test rows on this series - not evidence of skill.

Config: `{"freq": "h", "horizon": 1, "lag_steps": [1], "roll_steps": [], "season": 24, "split_by": "rows"}`  
Artifact hash: `c55ae0d8c2dff5d51ac27d27b55c6cb70028fc7c2b4f53deb783961bfd13db52`  
Split: train=27 calib=10 test=6 (dropped for missing features: 18)  
Test origins: 2026-12-19 00:00:00 -> 2026-12-19 20:00:00

| model | kind | n_test | MAE | RMSE | MASE | bias | R2 | interval 90% cov. |
|---|---|---|---|---|---|---|---|---|
| persistence | baseline | 6 | 2.153 | 2.442 | 0.0403 | -0.11 | -0.093 | 1.00 |
| seasonal_naive | baseline | 0 | - | - | - | - | - | - |
| climatology | baseline | 6 | 160.3 | 160.3 | 2.996 | 160.3 | -4707 | 1.00 |
| anomaly_persistence | baseline | 6 | 1.776e+05 | 1.776e+05 | 3321 | -1.776e+05 | -5.781e+09 | 0.00 |
| ridge | candidate | 6 | 2.09e+06 | 2.09e+06 | 3.907e+04 | 2.09e+06 | -8.001e+11 | 0.00 |
| random_forest | candidate | 6 | 79.59 | 79.65 | 1.488 | 79.59 | -1161 | 1.00 |
| hist_gb | candidate | 6 | 88.73 | 88.76 | 1.659 | 88.73 | -1442 | 1.00 |
| lightgbm | candidate | 6 | 88.73 | 88.76 | 1.659 | 88.73 | -1442 | 1.00 |

### sensor_community_pm10_daily_collapse_check

original daily defaults; demonstrates the collapse to ~32 daily slots and zero usable training rows.

Config: `{"freq": "D", "horizon": 1, "season": 7, "split_by": "rows"}`  
Artifact hash: `79981c3cdc47ad4487df97bdaf63f22730e3d6f398d75d3edfff98f1c626fd6d`  
Split: train=0 calib=0 test=0 (dropped for missing features: 7)  
Test origins: None -> None

**infeasible: no usable train/calibration rows after feature construction**

| model | kind | n_test | MAE | RMSE | MASE | bias | R2 | interval 90% cov. |
|---|---|---|---|---|---|---|---|---|
| persistence | baseline | 0 | - | - | - | - | - | - |
| seasonal_naive | baseline | 0 | - | - | - | - | - | - |
| climatology | baseline | 0 | - | - | - | - | - | - |
| anomaly_persistence | baseline | 0 | - | - | - | - | - | - |

## Virtual-sensor audit

- `virtual_sensors` table: 9 rows, all external-source registry entries: sensor_community x3, nasa_firms x1, cams x1, power x1, sentinel_5p x1, waqi x1, openaq x1.
- Every `external_readings` row has `virtual_sensor_id = NULL`, so no external reading is linked to any registry entry.
- Mask-and-recompute pairing against the 1368 physical readings: eligible pairs = 0 for all 6 estimators (no reading contains the exact target key plus every exact estimator input; the `mq135_raw` alias never applies because `mq` is absent).

## Honest conclusion

- This series is too short and too gappy for credible training or evaluation. No configuration has more than 6 locked-test rows, and the primary configuration has none.
- The only defensible statement is negative: at hourly resolution the daily pipeline collapses to zero usable rows, and even at hourly resolution the locked test set is too small to distinguish candidates from baselines.
- No model is registered, promoted or served. `model_registry` stays empty.

## Reproduce

```
cd pern-ai
.venv/Scripts/python.exe experiments/run_sensor_community_experiments.py
```

Artifacts written to `D:\YASEZ_HOME\projects\workspace-019f7d50-064b-703e-96f9-3c82f175cbd5\pern-ai\experiments`.
