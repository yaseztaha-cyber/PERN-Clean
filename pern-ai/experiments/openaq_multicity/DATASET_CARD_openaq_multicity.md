# Dataset card - OpenAQ multi-city PM2.5 (baselines only)

Generated: 2026-12-23T18:41:16.120500+00:00  
Status: **no model trained, none registered**. The series is too short and
covariate-free for a learned model; only baselines were evaluated.

## Stations

| latitude | longitude | city labels |
|---|---|---|
| -25.625702 | 27.851825 | Johannesburg |
| 30.04147 | 31.23289 | Cairo, Cairo_Walkthru |
| 35.841111 | 139.885 | Tokyo |

Duplicate station aliases: {"30.04147,31.23289": ["Cairo", "Cairo_Walkthru"]}.

## Locked-holdout baselines (60/20/20 per site, chronological rows)

| model | n_test | MAE | RMSE | bias | R2 |
|---|---|---|---|---|---|
| persistence | 31 | 15.0477 | 23.7001 | 2.9148 | 0.4527 |
| seasonal_naive | 28 | 18.0043 | 28.5546 | -0.8879 | 0.2619 |
| climatology | 31 | 32.1773 | 46.1333 | -25.6142 | -1.0737 |
| anomaly_persistence | 31 | 24.1587 | 31.2675 | -7.4128 | 0.0474 |

## Why no learned model

- Largest site has 87 daily rows (smallest 43); after the locked split a site keeps only ~20% for test.
- No weather covariates: temperature/humidity/wind are NaN for every row.
- Two city labels can resolve to the same OpenAQ station, so the number of independent series is smaller than the number of labels (42 duplicate rows were dropped).
- A learned correction on a few dozen training rows would not be distinguishable from noise; only baselines are honest here.

## Units / provenance

- PM2.5 in ug/m3, OpenAQ v3 measurements, provenance `external_observation`.
- Target is next-day PM2.5; lag1 persistence is the only defensible reference.

## Reproduce

```
cd pern-ai
.venv/Scripts/python.exe experiments/run_openaq_multicity_experiments.py
```
