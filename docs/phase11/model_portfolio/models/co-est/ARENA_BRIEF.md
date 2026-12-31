# Arena Brief — `co-est` (CAMS CO Grid-to-Point Estimation)

Date: 2026-12-30 · Stage 3 W5 · Prompt:
`docs/phase11/arena/prompts/CO_EST.md`.

## Status: **DATA_INSUFFICIENT / BLOCKED — 0 CO labels, no CO manifest**

First Arena action is the data gate; at dispatch it fails. The accepted
result is an honest blocked report. **No synthetic labels, no grid-as-truth,
no registry writes.**

## 1. Identity

- **model_id:** `co-est`.
- **Target / units:** carbon monoxide; serving target **µg/m³** (unit audit
  required — OpenAQ CO may be ppm; verify OM `carbon_monoxide` units).
- **Type:** **`grid_bias_correction`** (CAMS CO → station-equivalent
  concentration; grid-to-point estimation). Not `spatial_estimation` from a
  station network (none exists) and **not** `sensor_calibration` of MQ
  devices (separate track; 0 physical `co` rows).
- **Intended use:** background-scale CO screening/exposure cards; not
  near-source hotspot precision or forecasting.
- **Egypt scope:** Egypt-first; Cairo combustion/traffic and industrial
  cities (Alexandria/Suez/Helwan); winter inversion vs summer dispersion;
  sparse reference density expected.

## 2. Real current counts (2026-12-30)

| Item | Count |
|---|---:|
| Station-scope CO labels | **0** |
| CO alignment manifest / pairs / stations | **none / 0 / 0** |
| Trusted timed CAMS/OM CO predictor rows | **94** (of 228; 220 timed) |
| Other grid raw CO | waqi 114, openaq-legacy 106 (untimed); cams 0 |
| Physical `co` rows / canonical MQ pairs | 0 / 0 |
| `model_registry` / `environmental_stations` | 0 / 0 |

448 same-record CO rows are grid-plane co-occurrence, not labels. Full
detail: [`DATA_READINESS.md`](./DATA_READINESS.md).

## 3. Predictor identity

CAMS via Open-Meteo (`carbon_monoxide`), **not** TROPOMI; the `cams`
adapter maps no CO; simulated fallback excluded; grid is predictor/baseline
only.

## 4. Inference-time features

CAMS CO (+NO2/PM/AOD); wind/T/RH/pressure/precip (wind direction absent —
source or drop); hour/day-type/season; neighbor CO (none); source/activity
predictors absent (traffic/inventory; FIRMS quarantined). Banned: station ID
in spatial model, memorized coordinates, concurrent target, future CAMS,
unvalidated fire events, simulated/seeded rows.

## 5. Baselines (identical splits)

1. **Direct CAMS CO** — incumbent.
2. Nearest station CO.
3. IDW CO.
4. **Climatology** — train-only month×hour×day-type normal and optional
   CAMS-bias climatology.

Only direct CAMS exists today and is unscorable.

## 6. Gate

- **≥10 stations × ≥20 paired times/station** (≥200 pairs), ≥30 days,
  ≥2 held-out stations × ≥20 later test pairs; background + near-source
  class coverage or explicit background-only scope. Shared manifest gate
  500/20 also reported.
- Fewer stations ⇒ station-MOS only.
- Performance: beat direct CAMS on combined holdout (MAE primary; bootstrap
  CI ΔMAE < 0; suggested ≥5% margin); tail/hour/class/season reporting; all
  baselines compared. No candidate beats CAMS ⇒ reject the model.

## 7. Holdout

`station_time_holdout` + city/spatial blocks; whole episodes one side;
background vs source stations reported separately; third conformal split.

## 8. Leakage

No future CAMS; target label excluded from features; no station-ID in
spatial model; no same-hour activity data unavailable at inference; no
grid-as-label; train-only transforms; dedupe; unit audit;
`check_pair_dataset` archived.

## 9. Uncertainty

Split-conformal (≥30 calibration points, nominal 0.90); calibration vs
evaluated coverage separate; heavy-tail/near-source exchangeability caveat;
no interval below minimum; EstimateResult both-bounds-or-neither.

## 10. Acceptance

CO manifest + unit audit + gate; combined holdout; beats CAMS; baseline
table; subgroup/tail residuals; leakage audit; masking tests; coverage;
reproducibility; model card; registry only via promotion.

## 11. Artifact interface

`pern-ai/models/virtual_sensors/co-est/<version>/` bundle (model, feature
schema, preprocessing incl. conversion, calibration, eval report, dataset
ref, card, sha256). Registry: `id='co-est'`,
`model_type='virtual_sensor_biascorr'`, `target_variable='co'`,
`training_dataset_hash`, metrics, `status='candidate'`. Serving:
`predictNow` with `kind:'ml_estimate'`, declared unit, or non-ok null.
Reuse `app/virtual_sensors/*`; W8 owns routing.

## 12. Model card

Standard sections plus ppm/µg-m³ audit; background-only validity;
source-predictor absence; tail performance; spatial vs MOS boundary;
explicit separation from MQ-device calibration.

## 13. Exact missing data

All CO ground truth; CO manifest; 10×20 matrix; unit resolution; source
predictors; wind direction; neighbor series; registry wiring. See
[`DATA_READINESS.md`](./DATA_READINESS.md) §4.

## 14. Required blocked result today

`BLOCKED/DATA_INSUFFICIENT` with verified counts, failed gate axes, exact
unblock list; no model/metrics/artifact/registry claim. Training on grid-only
CO, MQ proxies, or synthetic combustion is void.

## 15. Evidence

Track C §3.1/§4/§5 · Inventory §7 · Track B §§2.1–2.2 · W5 probe 2026-12-30 ·
Stage-2 report · source adapter · EstimateResult/registry contracts.
