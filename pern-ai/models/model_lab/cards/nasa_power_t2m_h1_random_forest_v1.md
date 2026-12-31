# Model card - nasa_power_t2m_h1_random_forest v1

Status: **experimental**. Dataset `nasa_power_t2m_5y_nile_delta@5c8416d756f5` (NASA POWER daily point API (MERRA-2 reanalysis; fetched by make_history_dataset.py), external_reanalysis).

Protocol: temporal locked holdout, n_test=5824, horizon=1 d.

| metric | model | persistence |
|---|---|---|
| MAE | 0.8983 | 0.9129 |
| RMSE | 1.2018 | 1.2729 |
| MASE | 0.4582 | 0.4656 |
| bias | 0.1942 | -0.0031 |
| R2 | 0.9563 | 0.951 |

Run: `run_545ddbc0fb01e625`.

Conclusion: best candidate on the locked test and better than persistence, but the pre-registered selection rule did not choose it; descriptive only, no post-hoc promotion.

Limitations: NASA POWER is a 0.5-degree reanalysis product; the 16 grid cells are not independent stations; the series is 5 years long, so the 365-day seasonal-naive baseline loses one year of test rows.
