# Arena Brief — `no2-biascorr` (CAMS NO2 Grid Bias Correction)

Date: 2026-12-30 · Stage 3 W5 · Prompt:
`docs/phase11/arena/prompts/NO2_BIASCORR.md`.
Prior plan: `docs/phase11/models/NO2_O3_DEVELOPMENT_PLAN.md` (NO2 section).

## Status: **DATA_INSUFFICIENT / BLOCKED — 0 station NO2 labels, 0 pairs**

First Arena action is the data gate. At dispatch it fails; the correct output
is an honest blocked result. **No synthetic labels, no grid-as-truth, no
registry writes.**

## 1. Identity

- **model_id:** `no2-biascorr` (alias `vs-no2-biascorr`).
- **Target / units:** NO₂ concentration; serving target **µg/m³**; manifest
  config currently says `ppb` while stored CAMS leaves are µg/m³ — unit
  audit is a precondition (§6 of the specification).
- **Type:** **`grid_bias_correction`** — learn CAMS NO2 → station truth.
  Distinct from `spatial_estimation` (neighbor-driven ungauged mapping) and
  `sensor_calibration` (MQ/device raw signal). Station-only MOS is a
  separate, non-spatial claim.
- **Intended use:** corrected regional NO2 at grid scale for exposure and
  virtual-sensor cards; not street-canyon hotspots.
- **Egypt scope:** Egypt-first, Greater Cairo traffic gradient; Alexandria /
  Delta secondary; land-use/traffic predictors absent today, so a CAMS+met
  model can only learn broad urban/rural bias.

## 2. Real current counts (2026-12-30)

| Item | Count |
|---|---:|
| Station-scope NO2 labels | **0** |
| v2 manifest raw / eligible pairs / stations | 0 / 0 / 0 |
| Trusted timed CAMS/OM NO2 predictor rows | **94** (of 228; 220 timed) |
| Other grid raw NO2 | cams 96, waqi 114, openaq-legacy 106 (all untimed) |
| Physical NO2 test rows | 2 (not a reference series) |
| `model_registry` / `environmental_stations` | 0 / 0 |

544 same-record NO2 rows in Track B are grid-plane co-occurrence, not
labels. Full detail: [`DATA_READINESS.md`](./DATA_READINESS.md).

## 3. Predictor identity

CAMS via Open-Meteo (`sentinel5p-source.js`), **not** TROPOMI; simulated
fallback excluded; CAMS is the product being corrected and the baseline to
beat — never truth.

## 4. Inference-time features

CAMS NO2 (+O3/PM/AOD); T/RH/wind/precip/pressure (wind direction absent —
source or drop); hour/day-of-week/season; neighbor NO2 (none today);
road/urban/traffic covariates (**absent**); optional CAMS residual
climatology. Banned: station ID in the spatial model, memorized coordinates,
concurrent target, future/reanalysis CAMS, simulated/seeded rows. Missing
inputs degrade explicitly.

## 5. Baselines (identical splits)

1. **Direct CAMS NO2** — incumbent.
2. Nearest station NO2.
3. IDW NO2.
4. **Climatology** — train-only month×hour×day-type normal and/or
   train-only CAMS-bias climatology.

Persistence optional. Only direct CAMS exists today and is unscorable.

## 6. Gate (bias-correction-specific)

- **≥10 distinct eligible stations × ≥20 paired times per station**
  (≥200 pairs), ≥30 distinct days, traffic-peak coverage, declared units and
  averaging; ≥2 held-out stations with ≥20 test pairs each for the spatial
  claim. The shared manifest gate remains 500 pairs / 20 stations and the two
  thresholds must be reconciled at portfolio consolidation.
- Fewer stations ⇒ station-MOS only, typed separately.
- Performance: beat direct CAMS on combined station+time holdout (MAE
  primary; paired-bootstrap 95% CI ΔMAE < 0; suggested ≥5% margin); peak-hour
  MAE reported; all baselines compared; per-station/class/hour/day-type/season
  residuals.

## 7. Holdout

`splits.station_time_holdout` (held-out whole stations × later period;
isolation gap; strict chronology) + spatial/city blocks; temporal-only MOS
holdout reported separately; third split for conformal calibration.

## 8. Leakage

No future CAMS; target station's label never a feature (its co-located grid
cell is allowed); no station-ID in spatial model; no target-derived features;
no simulated/seeded/grid-as-label; train-only transforms; dedupe; unit
conversion audited; `leakage.check_pair_dataset` archived.

## 9. Uncertainty

Split-conformal (≥30 calibration points, nominal 0.90); calibration vs
evaluated coverage separate; per-station/class/hour coverage; no interval
below minimum; street-canyon representativeness excluded from guarantee.

## 10. Acceptance

Manifest with unit/averaging audit + gate; combined holdout; beats CAMS;
baseline table; subgroup residuals; leakage audit; masking tests; coverage;
reproducible bundle; model card; registry only via promotion. Failure to beat
raw CAMS ⇒ no ship/register/claim.

## 11. Artifact interface

`pern-ai/models/virtual_sensors/no2-biascorr/<version>/` bundle (model,
feature schema, preprocessing incl. unit conversion, calibration, eval
report, dataset ref, card, sha256). Registry: `id='no2-biascorr'`,
`model_type='virtual_sensor_biascorr'`, `target_variable='no2'`,
`training_dataset_hash`, metrics, `status='candidate'`. Serving:
`predictNow` with `kind:'ml_estimate'`, declared unit, or non-ok null.
Reuse `app/virtual_sensors/*`; W8 owns routing.

## 12. Model card

Standard sections plus: ppb/µg-m³ conversion audit; spatial vs MOS claim
boundary; traffic/land-use absence; peak-hour performance; diurnal/weekly
residual plots.

## 13. Exact missing data

All NO2 ground truth; pairs/manifest; 10×20 matrix; unit/averaging
resolution; traffic covariates; neighbor series; registry wiring; historical
archive if old labels are acquired. See
[`DATA_READINESS.md`](./DATA_READINESS.md) §5.

## 14. Required blocked result today

`BLOCKED/DATA_INSUFFICIENT` with verified counts, unit caveat, failed gate
axes, exact unblock list; no model/metrics/artifact/registry claim. Training
on grid-only NO2, 2 physical test rows, or synthetic traffic is void.

## 15. Evidence

NO2/O3 plan · NO2 v2 manifest + readiness · Stage-2 report · Track C §3.1 ·
Track B §2.2 · W5 probe · alignment spec · source adapter · EstimateResult /
registry contracts.
