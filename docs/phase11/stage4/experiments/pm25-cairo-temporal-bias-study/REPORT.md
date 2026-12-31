# pm25-cairo-temporal-bias-study — Results

**Exploratory single-station temporal bias correction. Not a production model.
Not spatial validation. Nothing promoted to `model_registry`.**

- Dataset: `pm25-cairo-2025-v1` — 717 aligned hourly pairs from AirNow Cairo **#1621200**
  (A), 501 train / 216 test,
  chronological split (2025-02-02T00:00:00.000Z → 2025-03-03T23:00:00.000Z).
- Predictors: raw CAMS/Open-Meteo PM2.5 + 5 other pollutants + 5 met vars + calendar/wind components.
- Baseline raw CAMS test metrics: MAE **16.547**, RMSE **24.428**, bias **-14.459**, R² **-0.1487**.
- Mean-bias shift (train): 17.263 µg/m³.

## Test metrics (chronological holdout)

| Approach | n | MAE | RMSE | Bias | R² |
|---|---:|---:|---:|---:|---:|
| Raw CAMS PM2.5 | 216 | 16.547 | 24.428 | -14.459 | -0.1487 |
| Mean-bias corrected | 216 | 15.558 | 19.887 | 2.803 | 0.2386 |
| Ridge | 216 | 16.203 | 21.169 | 2.687 | 0.1373 |
| Random forest | 216 | 13.866 | 20.604 | -3.342 | 0.1827 |

## Interpretation

- Improvement is accepted only if a correction model lowers **test MAE/RMSE** versus raw CAMS
  under the same chronological split; R² alone is not evidence.
- Even a winning result demonstrates local time-dependent correction at one monitor only.
  The full `pm25-spatial` gate (≥500 eligible pairs **and** ≥20 stations) remains unmet.
- Top RF features: pm10 (0.3357), wind_v (0.2659), pm2_5 (0.0946), sulphur_dioxide (0.078), hour_sin (0.0492), temperature_2m (0.0338).

## Reproduce

```
cd pern-ai
.venv/Scripts/python.exe experiments/pm25_cairo_temporal/run_study.py
```

Inputs are the immutable snapshot in `docs/phase11/stage4/data/pm25-cairo-2025/`
(see `manifest.json` checksums). No synthetic data; labels are real provider observations.
