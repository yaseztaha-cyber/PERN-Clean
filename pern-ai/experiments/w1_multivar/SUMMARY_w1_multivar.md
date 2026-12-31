# W1 multi-variable experiments (cycle 8, experimental)

Generated: 2026-12-28T00:51:13.805033+00:00  
Status: **experimental, not registered, not promoted**. Locked-holdout protocol from `app.model_lab` (chronological 60/20/20 per site).

Weather zero fractions (real_history_5y): `{"humidity": 0.0, "wind_speed": 0.0, "precipitation": 0.7091}` (precipitation is zero-inflated: point-metric rankings alone are not evidence of skill; persistence/climatology remain the reference).

| variable | best baseline (locked RMSE) | best candidate (locked RMSE) | selected by calib RMSE | candidate beats best baseline? |
|---|---|---|---|---|
| humidity | anomaly_persistence 7.3074 | ridge 7.8648 | ridge | no |
| wind_speed | anomaly_persistence 0.8664 | ridge 0.8575 | ridge | yes (descriptive only) |
| precipitation | anomaly_persistence 1.0371 | ridge 1.0818 | ridge | no |
| pm25 | seasonal_naive 15.2571 | random_forest 17.8504 | random_forest | no |
| pm10 | seasonal_naive 25.8517 | random_forest 29.7589 | random_forest | no |
| no2 | seasonal_naive 7.0158 | random_forest 7.7896 | random_forest | no |

## Reading rule

- A candidate only has descriptive interest when it beats the best baseline on the locked test AND was the pre-registered calibration pick. Neither condition alone promotes anything (see the NASA POWER T2M card: calibration-RMSE selection picked ridge, which then lost).
- No entry was written to any model registry by this script. Promotion requires beating baselines robustly across temporal and spatial holdouts, which one run cannot establish.

## Reproduce

```
cd pern-ai
.venv/Scripts/python.exe experiments/run_w1_multivar_experiments.py
```

Artifacts: `D:\YASEZ_HOME\projects\PERN-Clean\pern-ai\experiments\w1_multivar` (one `exp_<var>_h1.json` per variable).
