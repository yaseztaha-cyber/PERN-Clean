# Arena Brief — `so2-est` (SO2 Source-Region Estimation)

Date: 2026-12-30 · Stage 3 W5.
**No Arena prompt exists for this model by decision**
(`docs/phase11/arena/prompts/` has no `SO2_EST.md`).

## Status: **REJECTED AT SCREENING — `DATA_INSUFFICIENT` + non-identifiable field claim**

This is a rejection/handoff brief, not a development brief. An Arena session
must **not** be launched to train SO2 on the current plane.

## 1. Identity

- **model_id:** `so2-est`.
- **Target / units:** sulphur dioxide; µg/m³ serving target (ppb conversion
  audit required if OpenAQ units are ppb).
- **Type if revived:** **`grid_bias_correction`** in a named source region;
  a plume/source model would be a separate type. It is not
  `spatial_estimation` over a station network (none exists) and not
  `sensor_calibration` (no SO2 devices).
- **Intended use (conditional):** source-region screening near ports/industry
  (Alexandria, Suez/Ain Sokhna, Helwan); **not** a smooth nationwide field.
- **Egypt scope:** source corridors only; no national claim without
  source-region holdout.

## 2. Real current counts (2026-12-30)

| Item | Count |
|---|---:|
| Station-scope SO2 labels | **0** |
| SO2 alignment manifest / pairs / stations | **none / 0 / 0** |
| Trusted timed CAMS/OM SO2 predictor rows | **94** (of 228; 220 timed) |
| Other grid raw SO2 | cams 96, waqi 114, openaq-legacy 106 (untimed) |
| Physical SO2 rows / TROPOMI columns | 0 / 0 (not ingested) |
| `model_registry` / `environmental_stations` | 0 / 0 |

544 same-record SO2 rows are grid-plane co-occurrence. Full detail:
[`DATA_READINESS.md`](./DATA_READINESS.md).

## 3. Why screening fails despite raw grid rows

1. **0 labels** — no station or device measures SO2 in PERN.
2. **No usable predictor matrix** — raw CAMS leaves exist but are unaligned,
   unaudited, and lack the source/transport/column variables needed to
   resolve plumes; wind direction is 0 rows; no source inventory; no TROPOMI.
3. **Physics/claim mismatch** — SO2 is plume-dominated; a smooth field from
   sparse/absent stations would fabricate false precision away from sources
   (Track C class C). CAMS SO2 is a model product, not satellite truth.

## 4. Conditional inference features (future pilot)

CAMS SO2 + aerosol index/met; source inventory (stacks/ports/emissions);
wind speed/direction + boundary layer/stability; optional TROPOMI SO2
columns; neighbor stations if a campaign deploys them; operations calendar.
All must be available as-of prediction time.

## 5. Baselines required in any future evaluation

Direct CAMS SO2 · nearest station · IDW · train-only climatology ·
source-distance/wind-sector climatology (plume pilot). None scoreable today.

## 6. Conditional gate

- Spatial/bias-correction: **≥10 stations × ≥20 paired times/station**
  (≥200 pairs), ≥30 days, ≥2 held-out stations × ≥20 later pairs, source-class
  coverage; shared 500/20 manifest gate also reported.
- Source-region pilot: named corridor + ≥5 sites × ≥4 weeks paired hourly
  (or 10×20) plus source/transport/column predictors and site+episode
  holdout.
- Must beat direct CAMS (MAE; bootstrap CI ΔMAE < 0; ≥5% margin suggested)
  and improve source-aware residuals; otherwise remain rejected.

## 7. Holdout (future)

Combined station+time holdout; whole source regions, wind sectors, and plume
episodes held out (never random hours); per-site/sector/episode reporting;
third conformal split.

## 8. Leakage (future)

No future CAMS/reanalysis; target label excluded from features; no
station-ID in spatial model; no post-hoc source attribution as a feature;
campaign splits by site/episode; train-only transforms; unit audit;
`check_pair_dataset`.

## 9. Uncertainty (future)

Split-conformal only with ≥30 calibration points; plume-tail
non-exchangeability reported per episode/wind sector; no fabricated
intervals below minimum n.

## 10. Acceptance (future)

SO2 manifest with real pairs + unit audit; gate met; beats CAMS; source-aware
value; episode/sector residuals; leakage audit; coverage; reproducible
bundle; model card; registry only via promotion.

## 11. Artifact interface (future)

`pern-ai/models/virtual_sensors/so2-est/<version>/` bundle and
`model_registry(id='so2-est', model_type='virtual_sensor_biascorr',
target_variable='so2', …)` only after acceptance; serving via
`EstimateResult` (`kind:'ml_estimate'`). Nothing is created now.

## 12. Model card (future)

Standard sections plus source-region definition, inventory/column
provenance, plume-vs-background scope, wind-sector/episode validation, and
explicit non-applicability away from sources.

## 13. Exact missing data

All SO2 ground truth; SO2 manifest; source inventory; wind direction/
boundary layer; optional TROPOMI ingestion; unit/averaging declarations;
registry wiring. See [`DATA_READINESS.md`](./DATA_READINESS.md) §4.

## 14. Why there is no Arena prompt

The task rule for a rejected candidate is to record the rationale in
`MODEL_SPECIFICATION.md` and skip the Arena prompt. An Arena session today
could only (a) train on grid output as if it were truth (circular), (b)
invent labels (forbidden), or (c) produce a meaningless smooth field. The
correct action is to keep `so2-est` documented as a class-C research
candidate and re-screen when an SO2 manifest with real pairs exists.

## 15. Evidence

Track C §3.1/§4/§5 · Inventory §7/§9 · Track B §§2.1–2.2 · W5 probe
2026-12-30 · Stage-2 report §4 · `sentinel5p-source.js` · alignment spec.
