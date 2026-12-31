# Arena Brief — `pm10-spatial` (PM10 Spatial Estimation)

Date: 2026-12-30 · Stage 3 W5 · Prompt:
`docs/phase11/arena/prompts/PM10_SPATIAL.md`.

## Status: **DATA_INSUFFICIENT / BLOCKED — no PM10 manifest, 0 A/B labels**

The Arena's first action is the data gate. At dispatch the gate fails on
every axis; the accepted result is an honest blocked report. **No synthetic
labels, no grid-as-truth, no registry writes.**

## 1. Identity

- **model_id:** `pm10-spatial`.
- **Target / units:** PM10 mass concentration, **µg/m³**, at an unmonitored
  point; averaging period (hourly vs 24 h) **undeclared — verify, do not
  assume**.
- **Type:** **`spatial_estimation`** — not `grid_bias_correction` alone and
  not `sensor_calibration` (SC P1/P2 RH correction is a separate task).
- **Intended use:** background PM10 / dust-aware exposure mapping and
  virtual-sensor cards; not kerbside/regulatory truth or forecasting.
- **Egypt scope:** Egypt-first, Cairo/Nile Delta initial region; desert-dust
  and road-dust regimes are central; national claims require holdout
  coverage of dust source/transport regions.

## 2. Real current counts (2026-12-30)

| Item | Count |
|---|---:|
| Class A/B PM10 labels | **0** |
| Class-C SC 92531 PM10 rows / timed | 291 / 29 (1 station, 2026-12-25→30) |
| OpenAQ PM10 legacy rows (no time/station) | 106 |
| PM10 alignment manifest / eligible pairs / stations | **none / 0 / 0** |
| Trusted timed CAMS/OM PM10 predictor rows | **94** (of 228; 220 timed) |
| Other grid raw PM10 | cams 96, waqi 114 (untimed) |
| `model_registry` / `environmental_stations` | 0 / 0 |

The 828 same-record `pm25+pm10` rows are grid-plane co-occurrence, not
labels. Full detail: [`DATA_READINESS.md`](./DATA_READINESS.md).

## 3. Predictor identity

CAMS via Open-Meteo (`sentinel5p-source.js`, `pm10`, µg/m³), **not**
TROPOMI; simulated fallback excluded; grid is predictor/baseline only.

## 4. Inference-time features

CAMS PM10 (+PM2.5/AOD/co-pollutants); wind speed/precip/RH/T/pressure (wind
direction absent — source or drop); neighbor PM10 aggregates (nearest/IDW/
count/trailing, target excluded); train-only PM2.5/PM10 ratio; hour/season;
dust-event indicators only from ingested independent sources (none today);
future land-use/bare-soil covariates (absent). Banned: station ID, memorized
coordinates, concurrent target, future CAMS, simulated/seeded rows. Missing
inputs degrade explicitly.

## 5. Baselines (identical splits)

Direct CAMS PM10 · nearest station · IDW · **climatology** (train-only
month×hour normal; PM-ratio climatology via
`baselines.pm10_ratio_climatology`). Persistence optional. Only direct CAMS
is computable today and it is unscorable without labels.

## 6. Gate

- **≥500 eligible A/B pairs AND ≥20 eligible stations** (current 0/0).
- Declared averaging compatibility; dust-event coverage in the labeled
  window (no dust events ⇒ no dust-skill claim).
- Beat direct CAMS on combined holdout: primary MAE, paired-bootstrap 95% CI
  for ΔMAE < 0, suggested ≥5% relative margin; all baselines compared;
  per-station/class/season/dust-regime reporting.

## 7. Spatial + temporal holdout

`splits.station_time_holdout` (whole held-out stations × later period;
isolation gap; no overlap; strict chronology) + spatial blocks; whole dust
episodes assigned to one side (no event leakage); per-station residuals;
third split for conformal calibration.

## 8. Leakage

No future predictors; target station excluded from neighbors; no ID/
coordinate memorization; no target-derived/event-derived features; no
simulated/seeded/grid-as-label; train-only transforms; dedupe; unit and
averaging harmonization; `leakage.check_pair_dataset` archived.

## 9. Uncertainty

Split-conformal (≥30 calibration points, nominal 0.90), separate calibration
vs evaluated coverage, per-station/season/event coverage; dust-tail
under-coverage stated; no interval below minimum n; EstimateResult
both-bounds-or-neither.

## 10. Acceptance

Manifest + gate; combined holdout; beats CAMS under identical conditions;
all baselines and subgroup residuals; leakage audit; masking robustness;
coverage report; reproducible bundle; complete model card; registry only via
promotion. Failure to beat CAMS ⇒ no ship/register/claim.

## 11. Artifact interface

`pern-ai/models/virtual_sensors/pm10-spatial/<version>/` bundle (model,
feature schema, preprocessing, calibration, eval report, dataset ref, card,
sha256). Registry: `id='pm10-spatial'`,
`model_type='virtual_sensor_spatial'`, `target_variable='pm10'`,
`training_dataset_hash`, metrics, `status='candidate'`. Serving:
`predictNow` with `kind:'ml_spatial_estimate'`, unit µg/m³, or non-ok null.
Reuse `app/virtual_sensors/*`; W8 owns routing.

## 12. Model card

Standard card (id/type/target/averaging, use/scope, data hash/counts,
features, method/seeds, baseline table + CIs, split protocol, per-station
residuals, coverage, leakage, limitations, drift, attribution) **plus**
hourly-vs-daily averaging declaration and dust-event counts/performance.

## 13. Exact missing data

A/B PM10 stations; PM10 manifest; 500 pairs/20 stations; averaging
declarations; dust/land-use predictors; neighbor series; registry wiring.
See [`DATA_READINESS.md`](./DATA_READINESS.md) §5.

## 14. Required blocked result today

`BLOCKED/DATA_INSUFFICIENT` with verified counts, missing PM10 manifest,
failed gate axes, exact unblock list; no model/metrics/artifact/registry
claim. Training on 29 Class-C rows, grid pairs, or synthetic dust is void.

## 15. Evidence

Stage-2 report · Track C §3.1 · Track B §2.2 · W5 probe 2026-12-30 ·
`STATION_ALIGNMENT_SPEC.md` · `baselines.py` · Stage-1 PM2.5 brief (process
template).
