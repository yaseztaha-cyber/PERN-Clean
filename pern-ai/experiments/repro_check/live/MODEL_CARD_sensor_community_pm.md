# Model card - Sensor.Community PM 1-hour-ahead forecasting

Generated: 2026-12-23T16:11:07.945861+00:00  
Status: **experimental, not registered, not promoted**. `model_registry` was left untouched.

## Dataset

Source: `external_readings` (PostgreSQL, read-only), `source_type = 'sensor_community'`. `observed_at` is NULL on every row of this source, so the ingestion `timestamp` is used as the observation time. Provenance filter: `external_observation` only.

| site | n | span | median gap (h) | distinct values | provenance |
|---|---|---|---|---|---|
| 30.008, 31.424 | 128 | 2026-11-21 23:00:03.395000 -> 2026-12-23 18:00:03.995000 | 0.5 | 120 | external_observation:128 |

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
Artifact hash: `20e43bc6b013680e83ec779d11bca845fd28c01dabdc5a43e218f5a388beda95`  
Split: train=17 calib=6 test=0 (dropped for missing features: 40)  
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
Artifact hash: `7376ed26bebb14a863a5e097f92012ebd2ba922fbe5e50f0bf21dcb10709fcdc`  
Split: train=29 calib=8 test=8 (dropped for missing features: 18)  
Test origins: 2026-12-19 00:00:00 -> 2026-12-23 17:00:00

| model | kind | n_test | MAE | RMSE | MASE | bias | R2 | interval 90% cov. |
|---|---|---|---|---|---|---|---|---|
| persistence | baseline | 8 | 1.917 | 2.472 | 0.0357 | 0.7625 | -3.066 | 1.00 |
| seasonal_naive | baseline | 0 | - | - | - | - | - | - |
| climatology | baseline | 8 | 135.8 | 135.8 | 2.527 | 135.8 | -1.228e+04 | 1.00 |
| anomaly_persistence | baseline | 8 | 3.156e+06 | 3.361e+06 | 5.873e+04 | 3.156e+06 | -7.516e+12 | 0.00 |
| ridge | candidate | 8 | 1.75e+06 | 1.863e+06 | 3.256e+04 | 1.75e+06 | -2.31e+12 | 0.00 |
| random_forest | candidate | 8 | 39.99 | 40.03 | 0.7441 | 39.99 | -1065 | 1.00 |
| hist_gb | candidate | 8 | 68.01 | 68.02 | 1.265 | 68.01 | -3078 | 1.00 |
| lightgbm | candidate | 8 | 68.01 | 68.02 | 1.265 | 68.01 | -3078 | 1.00 |

### sensor_community_pm25_daily_collapse_check

original daily defaults; demonstrates the collapse to ~32 daily slots and zero usable training rows.

Config: `{"freq": "D", "horizon": 1, "season": 7, "split_by": "rows"}`  
Artifact hash: `2924a24fd64a04efe649c903fbd6c52595d3932efe8517e8103991f317249659`  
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
Artifact hash: `acebb5aec585e1ccca5f070b77466b9bfde68d9046e880cd90c4046b2c87f28a`  
Split: train=17 calib=6 test=0 (dropped for missing features: 40)  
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
Artifact hash: `6fd4517eaf72fb90a1df48ea3b8fd29d94431d21015d18879f4c38dcf28f1d26`  
Split: train=29 calib=8 test=8 (dropped for missing features: 18)  
Test origins: 2026-12-19 00:00:00 -> 2026-12-23 17:00:00

| model | kind | n_test | MAE | RMSE | MASE | bias | R2 | interval 90% cov. |
|---|---|---|---|---|---|---|---|---|
| persistence | baseline | 8 | 2.664 | 3.365 | 0.0279 | 0.9669 | -1.695 | 1.00 |
| seasonal_naive | baseline | 0 | - | - | - | - | - | - |
| climatology | baseline | 8 | 246.2 | 246.2 | 2.579 | 246.2 | -1.443e+04 | 1.00 |
| anomaly_persistence | baseline | 8 | 5.583e+06 | 5.947e+06 | 5.848e+04 | 5.583e+06 | -8.416e+12 | 0.00 |
| ridge | candidate | 8 | 3.049e+06 | 3.248e+06 | 3.194e+04 | 3.049e+06 | -2.51e+12 | 0.00 |
| random_forest | candidate | 8 | 87.41 | 87.47 | 0.9156 | 87.41 | -1820 | 1.00 |
| hist_gb | candidate | 8 | 129.1 | 129.1 | 1.352 | 129.1 | -3965 | 1.00 |
| lightgbm | candidate | 8 | 129.1 | 129.1 | 1.352 | 129.1 | -3965 | 1.00 |

### sensor_community_pm10_daily_collapse_check

original daily defaults; demonstrates the collapse to ~32 daily slots and zero usable training rows.

Config: `{"freq": "D", "horizon": 1, "season": 7, "split_by": "rows"}`  
Artifact hash: `9a2ec6dd00e4ced0d6960dc3bf4a4b5841fbeabb39579a50697222cbf1a3f2cb`  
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

- `virtual_sensors` table: 9 rows, all external-source registry entries: sensor_community x3, sentinel_5p x1, openaq x1, nasa_firms x1, power x1, waqi x1, cams x1.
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

Artifacts written to `experiments\repro_check\live`.
