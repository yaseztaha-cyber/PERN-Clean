# water-temp — Water Temperature Estimation (Model Specification)

- **Model ID:** `water-temp` (portfolio id; inventory alias `vs-water-temp`)
- **Domain:** water / aquatic
- **Target:** surface water temperature, °C
- **Model type:** `environmental_regression` (present-time estimation; NOT forecasting)
- **Related existing sensor:** none (Tier-4 `vdo` consumes `wT` but no estimator produces it)
- **Feasibility class:** **C — research-only** (no PERN reference labels)
- **Status:** DISCOVERY / DATA_AUDIT → `DATA_INSUFFICIENT`

## Scientific definition

Estimate water-body surface temperature from meteorological and site
predictors (air temperature, radiation, wind, humidity, day-of-year,
elevation, water-body type) at unmeasured times/locations. This is a
well-established problem (e.g. hybrid air–water temperature models,
process-based heat-budget models). It is **not** the same as the DO
saturation formula, which *consumes* water temperature.

## Inputs (inference-time candidates)

- Air temperature / humidity / wind / precipitation (Open-Meteo/POWER; verified available for Egypt grid).
- Solar radiation (CAMS/Open-Meteo historical; see W3 predictor doc).
- Day-of-year, hour, elevation, water-body class, depth/flow metadata.
- Optional: upstream/neighbor water station temperature (none in PERN).

## Reference data required

Co-located water-temperature probe or lab measurements with water-body
identity, depth, time, and method. PERN DB has **0 canonical `wT` rows**
(Track B). External options to verify before use: GEMStat/UNEP GEMS Water
(temperature parameter), Egyptian NWQMS reports, research datasets
(e.g. regional Nile studies). External non-Egypt data cannot validate an
Egyptian deployment.

## Baselines

1. Air-temperature linear/nonlinear regression (e.g. `Tw = a + b·Ta` with seasonal term).
2. Climatological seasonal curve per water body.
3. Process/heat-budget or equilibrium-temperature model.

## Validation

Grouped by water body; leave-one-water-body-out; temporal holdout across
seasons; report MAE/RMSE/bias and residual seasonality. Random row splits
are invalid (same water body leaks).

## Gate (target-specific)

≥3 independent water bodies with ≥1 full seasonal cycle each and
co-located met predictors before Arena experimentation. Currently **0**.

## Why not an ML now

No labels, no water-body identity plane populated, no depth metadata.
Building a model would mean training on synthetic or proxy values —
prohibited.
