# Model card - NASA POWER next-day T2M (Nile Delta grid)

Generated: 2026-12-23T18:40:06.747921+00:00  
Status: **experimental, not promoted**. Model Laboratory registry entries only (`models/model_lab`); the served forecast artifact was not touched.

## Dataset

- Source: `NASA POWER daily point API (MERRA-2 reanalysis; fetched by make_history_dataset.py)` (provenance `external_reanalysis`).
- File: `experiments\nasa_power_t2m\nasa_power_t2m_frame.csv` (sha256 `5c8416d756f51352db647469a8e7b55bb3a27c362dc676d07e9a1c2b32a59e72`).
- Rows: 29168 | sites: 16 | span: 2021-08-11 00:00:00 -> 2026-08-07 00:00:00 | median gap: 1.0 d.
- Units: temperature degC, humidity %, wind m/s, precipitation mm/day.
- This is a gridded reanalysis product, not a station observation; site-to-site correlation is high and the 16 grid points are not independent.

## Protocol

- Per-site chronological split at row quantiles: 60% train / 20% calibration / 20% locked test (never random).
- Primary: 1 day ahead, features lag1/lag7, trailing 7/30-day means, same-day meteorology, calendar terms. Secondary: 7 and 30 days ahead (lag30 added).
- Baselines: persistence, seasonal-naive (365 d), climatology, anomaly persistence. Candidates: ridge, random forest, histogram gradient boosting, LightGBM.
- Candidate selection is by calibration RMSE only; the locked test is scored once. MASE uses the train-slice seasonal-naive error.
- Spatial holdout: 8 checkerboard sites are excluded from train/calibration/pooled normals and scored on their locked tail.

## Results (locked test)

### h1_temporal_primary

Config: `{"aux_cols": ["temperature", "temperature_max", "temperature_min", "humidity", "wind_speed", "precipitation"], "candidates": ["ridge", "random_forest", "hist_gb", "lightgbm"], "freq": "D", "horizon": 1, "lag_steps": [1, 7], "roll_steps": [7, 30], "season": 365, "split_by": "rows"}`  
Run: `run_545ddbc0fb01e625` | split train=17024 calib=5840 test=5824  
Selected by calibration RMSE: **ridge** | best baseline: **persistence** | best candidate: **random_forest**

| model | kind | n_test | MAE | RMSE | MASE | bias | R2 | 90% interval cov. |
|---|---|---|---|---|---|---|---|---|
| persistence | baseline | 5824 | 0.9129 | 1.273 | 0.4656 | -0.0031 | 0.951 | 0.88 |
| seasonal_naive | baseline | 5824 | 1.881 | 2.539 | 0.9594 | -0.0443 | 0.805 | 0.92 |
| climatology | baseline | 5824 | 1.396 | 1.901 | 0.7122 | -0.081 | 0.8906 | 0.91 |
| anomaly_persistence | baseline | 5824 | 1.008 | 1.322 | 0.5138 | 0.5606 | 0.9471 | 0.89 |
| ridge | candidate | 5824 | 1.019 | 1.322 | 0.5196 | 0.5409 | 0.9471 | 0.87 |
| random_forest | candidate | 5824 | 0.8983 | 1.202 | 0.4582 | 0.1942 | 0.9563 | 0.88 |
| hist_gb | candidate | 5824 | 0.9166 | 1.21 | 0.4675 | 0.1801 | 0.9557 | 0.88 |
| lightgbm | candidate | 5824 | 0.9259 | 1.223 | 0.4722 | 0.1874 | 0.9547 | 0.89 |

### h1_spatial_holdout

Config: `{"aux_cols": ["temperature", "temperature_max", "temperature_min", "humidity", "wind_speed", "precipitation"], "candidates": ["ridge", "random_forest", "hist_gb", "lightgbm"], "freq": "D", "holdout_sites": [[30.0, 31.0], [30.0, 32.0], [30.5, 31.0], [30.5, 32.0], [31.0, 31.0], [31.0, 32.0], [31.5, 31.0], [31.5, 32.0]], "horizon": 1, "lag_steps": [1, 7], "roll_steps": [7, 30], "season": 365, "split_by": "rows"}`  
Run: `run_b153ae0b46f4f7c0` | split train=8512 calib=2920 test=5824  
Selected by calibration RMSE: **ridge** | best baseline: **persistence** | best candidate: **random_forest**

| model | kind | n_test | MAE | RMSE | MASE | bias | R2 | 90% interval cov. |
|---|---|---|---|---|---|---|---|---|
| persistence | baseline | 5824 | 0.9129 | 1.273 | 0.4646 | -0.0031 | 0.951 | 0.88 |
| seasonal_naive | baseline | 5824 | 1.881 | 2.539 | 0.9574 | -0.0443 | 0.805 | 0.92 |
| climatology | baseline | 5824 | 1.53 | 2.019 | 0.7786 | -0.0823 | 0.8766 | 0.89 |
| anomaly_persistence | baseline | 5824 | 1.016 | 1.33 | 0.5172 | 0.5558 | 0.9465 | 0.88 |
| ridge | candidate | 5824 | 1.014 | 1.315 | 0.5163 | 0.5159 | 0.9477 | 0.87 |
| random_forest | candidate | 5824 | 0.9035 | 1.208 | 0.4599 | 0.1942 | 0.9559 | 0.88 |
| hist_gb | candidate | 5824 | 0.9422 | 1.241 | 0.4795 | 0.2221 | 0.9534 | 0.88 |
| lightgbm | candidate | 5824 | 0.9348 | 1.234 | 0.4758 | 0.2001 | 0.9539 | 0.88 |

### h7_temporal_secondary

Config: `{"aux_cols": ["temperature", "temperature_max", "temperature_min", "humidity", "wind_speed", "precipitation"], "candidates": ["ridge", "random_forest", "hist_gb", "lightgbm"], "freq": "D", "horizon": 7, "lag_steps": [1, 7, 30], "roll_steps": [7, 30], "season": 365, "split_by": "rows"}`  
Run: `run_0f96e5723768c060` | split train=17008 calib=5840 test=5728  
Selected by calibration RMSE: **ridge** | best baseline: **climatology** | best candidate: **random_forest**

| model | kind | n_test | MAE | RMSE | MASE | bias | R2 | 90% interval cov. |
|---|---|---|---|---|---|---|---|---|
| persistence | baseline | 5728 | 1.789 | 2.353 | 0.9125 | 0.0239 | 0.8265 | 0.94 |
| seasonal_naive | baseline | 5728 | 1.878 | 2.542 | 0.9578 | -0.0118 | 0.7976 | 0.92 |
| climatology | baseline | 5728 | 1.381 | 1.889 | 0.7042 | -0.0433 | 0.8882 | 0.92 |
| anomaly_persistence | baseline | 5728 | 2.378 | 2.72 | 1.213 | 2.009 | 0.7682 | 0.85 |
| ridge | candidate | 5728 | 2.357 | 2.74 | 1.202 | 1.864 | 0.7647 | 0.85 |
| random_forest | candidate | 5728 | 1.675 | 2.184 | 0.8544 | 0.1181 | 0.8505 | 0.91 |
| hist_gb | candidate | 5728 | 1.692 | 2.208 | 0.863 | 0.3168 | 0.8472 | 0.90 |
| lightgbm | candidate | 5728 | 1.738 | 2.247 | 0.8863 | 0.3475 | 0.8418 | 0.90 |

### h30_temporal_secondary

Config: `{"aux_cols": ["temperature", "temperature_max", "temperature_min", "humidity", "wind_speed", "precipitation"], "candidates": ["ridge", "random_forest", "hist_gb", "lightgbm"], "freq": "D", "horizon": 30, "lag_steps": [1, 7, 30], "roll_steps": [7, 30], "season": 365, "split_by": "rows"}`  
Run: `run_a06fb1ab0fdb1e2a` | split train=17008 calib=5840 test=5360  
Selected by calibration RMSE: **ridge** | best baseline: **climatology** | best candidate: **ridge**

| model | kind | n_test | MAE | RMSE | MASE | bias | R2 | 90% interval cov. |
|---|---|---|---|---|---|---|---|---|
| persistence | baseline | 5360 | 3.129 | 3.799 | 1.596 | -0.039 | 0.5237 | 0.90 |
| seasonal_naive | baseline | 5360 | 1.927 | 2.599 | 0.9831 | -0.0683 | 0.777 | 0.91 |
| climatology | baseline | 5360 | 1.42 | 1.935 | 0.7243 | -0.0563 | 0.8764 | 0.92 |
| anomaly_persistence | baseline | 5360 | 2.61 | 2.96 | 1.331 | 2.245 | 0.7107 | 0.82 |
| ridge | candidate | 5360 | 1.744 | 2.161 | 0.8895 | 0.9013 | 0.8458 | 0.90 |
| random_forest | candidate | 5360 | 1.702 | 2.224 | 0.8683 | 0.1544 | 0.8368 | 0.91 |
| hist_gb | candidate | 5360 | 1.674 | 2.168 | 0.8536 | 0.2202 | 0.8449 | 0.90 |
| lightgbm | candidate | 5360 | 1.687 | 2.186 | 0.8604 | 0.2349 | 0.8422 | 0.91 |

## Honest findings

- 1 day ahead: persistence is a very strong baseline. Random forest has the best locked-test RMSE among candidates and beats persistence descriptively, but the pre-registered selection rule (calibration RMSE) picked ridge, which scored worse than persistence. The selection rule - not the model family - is the weak link, and a post-hoc switch to RF would be p-hacking on the locked test.
- 7 and 30 days ahead: climatology is the best baseline and beats every candidate. This is the same pattern the project documented before (persistence only wins at 1 day; climatology dominates beyond).
- Spatial holdout at 1 day reproduces the temporal ranking: candidates generalize across sites, but the calibration-RMSE selection still fails.
- No model is promoted to validated/production. The registry holds the selected ridge as `rejected` and the RF as `experimental` (descriptive only).
- The 16 grid points are reanalysis cells, not independent stations; effective sample size is far below 29k rows.

## Reproduce

```
cd pern-ai
.venv/Scripts/python.exe experiments/run_nasa_power_t2m_experiments.py
```

Artifacts written to `D:\YASEZ_HOME\projects\PERN-Clean\pern-ai\experiments\nasa_power_t2m`.
