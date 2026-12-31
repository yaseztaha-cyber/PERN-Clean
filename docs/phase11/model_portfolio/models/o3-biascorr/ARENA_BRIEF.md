# Arena Brief — `o3-biascorr` (CAMS O3 Grid Bias Correction)

Date: 2026-12-30 · Stage 3 W5 · Prompt:
`docs/phase11/arena/prompts/O3_BIASCORR.md`.
Prior plan: `docs/phase11/models/NO2_O3_DEVELOPMENT_PLAN.md` (O3 section).

## Status: **DATA_INSUFFICIENT / BLOCKED — 0 station O3 labels, 0 pairs**

First Arena action is the data gate; at dispatch it fails. The accepted
result is an honest blocked report. **No synthetic labels, no grid-as-truth,
no registry writes.**

## 1. Identity

- **model_id:** `o3-biascorr` (alias `vs-o3-biascorr`).
- **Target / units:** O₃ concentration; serving target **µg/m³**; manifest
  config `ppb` vs stored µg/m³ — unit audit is a precondition.
- **Type:** **`grid_bias_correction`** — CAMS O3 → station truth. Distinct
  from spatial estimation and device calibration; station-only MOS is a
  separate claim.
- **Intended use:** corrected regional/background O3 for exposure and
  virtual-sensor cards; not a street-level or forecast product.
- **Egypt scope:** Egypt-first with Cairo, Delta, and Mediterranean-coast
  regimes; summer photochemical season and spring dust interactions required
  for annual claims; current grid window is Nov–Dec only.

## 2. Real current counts (2026-12-30)

| Item | Count |
|---|---:|
| Station-scope O3 labels | **0** |
| v2 manifest raw / eligible pairs / stations | 0 / 0 / 0 |
| Trusted timed CAMS/OM O3 predictor rows | **94** (of 228; 220 timed) |
| Other grid raw O3 | cams 96, waqi 114, openaq-legacy 106 (untimed) |
| Physical O3 test rows | 2 (not reference) |
| Solar/radiation/light keys anywhere | **0** |
| `model_registry` / `environmental_stations` | 0 / 0 |

Full detail: [`DATA_READINESS.md`](./DATA_READINESS.md).

## 3. Predictor identity

CAMS via Open-Meteo (`sentinel5p-source.js`), **not** TROPOMI; simulated
fallback excluded; CAMS is the product corrected and the baseline beaten —
never truth.

## 4. Inference-time features

CAMS O3 (+NO2/PM/AOD); T/RH/wind/precip/pressure (wind direction absent);
hour/season; neighbor O3 (none); radiation only from an explicit operational
source (none today — do not proxy from temperature); land-use/coast
covariates (absent). Banned: station ID in spatial model, memorized
coordinates, concurrent target, future/reanalysis CAMS, same-day
daily-aggregate leakage, simulated/seeded rows.

## 5. Baselines (identical splits)

1. **Direct CAMS O3** — strong incumbent.
2. Nearest station O3.
3. IDW O3.
4. **Climatology** — train-only month×hour normal (strong for O3) plus
   optional CAMS-bias climatology.

Persistence optional. Only direct CAMS exists today and is unscorable.

## 6. Gate (bias-correction-specific, diurnal)

- **≥10 stations × ≥20 paired times/station** (≥200 pairs), ≥30 days, with
  day/night coverage (suggest ≥8 each) and primary daytime evaluation
  (local 09:00–18:00, timezone declared); ≥2 held-out stations × ≥20 test
  pairs later in time. Shared manifest gate 500/20 also reported.
- Performance: beat direct CAMS on combined holdout (MAE primary; bootstrap
  CI ΔMAE < 0; suggested ≥5% margin) **and add value over the diurnal
  climatology**; day/night and high-O3-tail reporting; per-station/class/
  season residuals.

## 7. Holdout

`station_time_holdout` + spatial/coastal blocks; whole multi-day
photochemical episodes assigned to one side; daytime locked subset plus
24 h reporting; third conformal split; no random hourly splits.

## 8. Leakage

No future CAMS/reanalysis; target label excluded from features; no
station-ID in spatial model; no daily-max label leakage into hourly feature
rows; radiation must be as-of and operationally available; no
simulated/seeded/grid-as-label; train-only transforms; dedupe; unit audit;
`check_pair_dataset` archived.

## 9. Uncertainty

Split-conformal (≥30 calibration points, nominal 0.90); calibration vs
evaluated coverage separate; per-station/season/day-night and high-tail
coverage; no interval below minimum; EstimateResult both-bounds-or-neither.

## 10. Acceptance

Manifest with unit/averaging audit + gate; combined holdout; beats CAMS and
justifies itself vs climatology; all baselines; subgroup/tail residuals;
leakage audit; masking tests; coverage; reproducibility; model card;
registry only via promotion.

## 11. Artifact interface

`pern-ai/models/virtual_sensors/o3-biascorr/<version>/` bundle (model,
feature schema, preprocessing incl. unit/timezone/daytime rule, calibration,
eval report, dataset ref, card, sha256). Registry: `id='o3-biascorr'`,
`model_type='virtual_sensor_biascorr'`, `target_variable='o3'`,
`training_dataset_hash`, metrics, `status='candidate'`. Serving:
`predictNow` with `kind:'ml_estimate'`, declared unit, or non-ok null.
Reuse `app/virtual_sensors/*`; W8 owns routing.

## 12. Model card

Standard sections plus ppb/µg-m³ audit; hourly vs daily-max-8h definition;
daytime window/timezone; radiation decision; day/night and tail performance;
spatial vs MOS boundary; seasons covered.

## 13. Exact missing data

All O3 ground truth; manifest/pairs; 10×20 diurnal matrix; unit/averaging
resolution; radiation source; covariates; neighbor series; registry wiring;
multi-season/historical coverage. See
[`DATA_READINESS.md`](./DATA_READINESS.md) §5.

## 14. Required blocked result today

`BLOCKED/DATA_INSUFFICIENT` with verified counts, unit caveat, failed gate
axes, exact unblock list; no model/metrics/artifact/registry claim. Training
on grid-only O3, 2 test rows, or synthetic photochemistry is void.

## 15. Evidence

NO2/O3 plan · O3 manifest + readiness · Stage-2 report · Track C §3.1 ·
Track B §2.1–2.2 · W5 probe · alignment spec · adapter · contracts.
