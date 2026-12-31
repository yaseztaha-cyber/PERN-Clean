# Data Readiness — `so2-est`

Model: `so2-est` (proposed SO2 source-region estimation / bias correction).
Date: 2026-12-30 (Stage 3 W5). Read-only evidence; no synthetic data.

## BLUF

**`DATA_INSUFFICIENT` and candidate rejected at screening for current Arena
development.** Zero SO2 ground-truth labels, no SO2 manifest, no source/
transport/column predictors. Raw CAMS/OM SO2 grid rows do exist, so the
precise statement is not "no SO2 data at all" but "**no labels and no
aligned, inference-complete predictor set**". A smooth nationwide SO2 field
is not scientifically defensible from the current plane. No Arena prompt is
issued.

## 1. Evidence basis

| Source | SO2-relevant fact |
|---|---|
| SO2 alignment manifest | **Does not exist** — v2 builder configs are pm25/no2/o3 only |
| Track C §3.1 | SO2 class **C research**: plume-dominated; smooth virtual field would fabricate false precision away from sources; TROPOMI columns not ingested |
| Track B §2.1 | Physical `so2` key count **0** in sensor/device tables |
| Track B §2.2 | 544 same-record SO2 rows — grid-plane co-occurrence, not labels |
| W5 read-only probe (2026-12-30, total 1,923) | Exact counts below |
| Stage-2 report §4 | No SO2 station labels; `sentinel_5p` = CAMS/OM model product |

## 2. Real SO2 counts (W5 probe)

| Source | SO2 finite rows | With observed_at | Trusted + timed + finite | Station-scope SO2 |
|---|---:|---:|---:|---:|
| `sentinel_5p` (CAMS/OM `sulphur_dioxide`) | 228 | 220 | **94** | 0 |
| `cams` (ADS-style adapter) | 96 | 0 | 0 | 0 |
| `waqi` | 114 | 0 | 0 | 0 (index/credential constrained) |
| `openaq` legacy | 106 | 0 | 0 | 0 (no station_id/time; regional) |
| Sensor.Community | 0 (no SO2 key) | 0 | 0 | 0 |
| Physical sensor/device tables | **0** | — | — | — |

No OpenAQ SO2 historical backfill was run (the Stage-2 backfill allow-list
is pm25/no2/o3 and the single backfilled location returned PM2.5 only).

## 3. What the grid rows can and cannot support

- They establish that a CAMS SO2 predictor/baseline feed exists and is
  mapped (`sulphur_dioxide → so2`, µg/m³).
- They **cannot** be labels: grid/model output is never station truth, and
  training SO2-from-grid against grid output is circular.
- They do not constitute an aligned dataset: no SO2 alignment run, no
  time/space join, no unit/averaging audit, no checksummed pairs.
- The stored `sentinel_5p` feed is **not** TROPOMI SO2 columns; no satellite
  column retrieval is ingested.

## 4. Exact missing data

1. **Ground truth:** SO2 reference/campaign stations (OpenAQ SO2 locations,
   WAQI concentration where available, EEAA, or a source-region campaign)
   with id/coords/units/timestamps.
2. **Alignment artifact:** SO2 builder config + manifest + pairs + checksum.
3. **Source/activity predictors:** industry/port/power stack inventory,
   emissions/fuel data, operations calendar.
4. **Transport predictors:** wind **direction** (0 rows in DB), boundary
   layer/stability; wind speed exists on POWER.
5. **Optional column predictor:** true TROPOMI SO2 retrieval ingestion.
6. Unit audit (ppb↔µg/m³; SO2 molar mass) and averaging declaration.
7. Station-registry wiring (`environmental_stations` = 0) and neighbor
   series.

## 5. Conditional gate for re-admission

- General spatial/bias-correction: **≥10 stations × ≥20 paired times each**
  (≥200 pairs), ≥30 days, ≥2 held-out stations × ≥20 later test pairs,
  source-class coverage; shared 500/20 manifest gate also reported.
- Source-region pilot alternative: named corridor + ≥5 sites × ≥4 weeks of
  paired hourly data (or the 10×20 matrix) **plus** source/transport/column
  predictors and site+episode holdout.
- Must beat direct CAMS SO2 and show source-aware residual improvement.

## 6. Decision record

Rejected at Stage 3 W5 screening (2026-12-30) under the task rule that a
candidate with 0 labels and no usable predictor set carries its rationale in
`MODEL_SPECIFICATION.md` and receives **no Arena prompt**. Re-entry requires
the data in §4 and the gate in §5; a future worker should not create an SO2
prompt until an SO2 manifest with real pairs exists.

## 7. Portfolio contract summary (machine-checkable)

- `model_id`: **`so2-est`** · target SO₂, proposed unit **µg/m³** (ppb audit
  required) · proposed `type` if revived: **`grid_bias_correction`** in a
  named source region (a plume model would be a separate type) · Egypt
  scope: Alexandria/Suez/Ain Sokhna/Helwan source corridors only; no
  nationwide smooth-field claim.
- Status: **REJECTED at screening + `DATA_INSUFFICIENT`** — exact missing
  data in §4; **no Arena prompt issued by design**.
- Conditional gate: **≥10 stations × ≥20 paired times/station** (≥200
  pairs) for a spatial product, or a named-corridor pilot (≥5 sites ×
  ≥4 weeks paired hourly) **plus** source/transport/column predictors and
  site+episode holdout; shared 500/20 manifest gate also reported.
- Required baselines in any future evaluation: **direct CAMS SO2 · nearest
  station · IDW · train-only climatology** (+ source-distance/wind-sector
  climatology for plume pilots).
- Holdout (future): combined station+time; whole source regions, wind
  sectors and plume episodes held out; per-site/sector/episode reporting.
- Leakage (future): no future CAMS; target label excluded; no station-ID in
  spatial model; no post-hoc source attribution as a feature; campaign
  splits by site/episode; unit audit; `check_pair_dataset`.
- Uncertainty (future): split-conformal only with ≥30 calibration points;
  episode/wind-sector tail coverage reported; no fabricated intervals.
- Acceptance (future): SO2 manifest with real pairs + unit audit; gate;
  beat direct CAMS (MAE; CI ΔMAE < 0; ≥5% margin suggested) **and**
  source-aware residual improvement; false-precision audit away from
  sources; model card; registry only via promotion.
- Artifact (future only): `pern-ai/models/virtual_sensors/so2-est/<version>/`
  bundle; registry `model_type='virtual_sensor_biascorr'`,
  `target_variable='so2'`; serving `kind:'ml_estimate'`. Nothing created now.
- Model card (future): standard sections plus source-region definition,
  inventory/column provenance, plume-vs-background scope, wind-sector/episode
  validation, non-applicability away from sources.
- Full narrative: [MODEL_SPECIFICATION.md](./MODEL_SPECIFICATION.md) ·
  [ARENA_BRIEF.md](./ARENA_BRIEF.md) · **Arena prompt: intentionally absent
  (rejection decision).**
