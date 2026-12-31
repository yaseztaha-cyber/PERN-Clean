# Data Readiness — `o3-biascorr`

Model: `o3-biascorr` (CAMS O3 grid bias correction).
Date: 2026-12-30 (Stage 3 W5). Read-only evidence; no synthetic data.

## BLUF

**`DATA_INSUFFICIENT` / `BLOCKED`.** The O3 v2 manifest has **0 raw pairs,
0 eligible pairs, 0 stations**. No station in PERN reports O3. The grid side
is populated (**94 trusted timed CAMS/OM O3 predictor rows**). The
bias-correction gate is **≥10 stations × ≥20 paired times per station with
day/night coverage**; current position is zero on every element.

## 1. Frozen manifest counts (`o3-manifest-v2.json`, 2026-12-30T18:03Z)

| Metric | Value |
|---|---:|
| Rows scanned | 1,200 |
| Station candidates / grid candidates | 296 / 904 |
| Raw-eligible O3 targets | **0** |
| Eligible targets (A/B) | 0 |
| Eligible grid predictors | 94 |
| Raw / eligible aligned pairs | **0 / 0** |
| Distinct stations raw / eligible | **0 / 0** |
| Spatial sensitivity 10 / 25 / 50 km | 0 / 0 / 0 |
| Pairs-file sha256 (empty) | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| Config canonical unit / averaging | `ppb` / `1h` (non-strict) |

Exclusions: `missing_or_nonfinite_value: 26` (the 26 observed SC rows have
PM only); shared provenance/time exclusions as in the NO2 manifest.
Averaging periods declared: 0/296 station, 0/904 grid.

## 2. W5 live verification (SELECT-only probe, 2026-12-30; total 1,923)

O3 finite-value rows by source:

| Source | O3 rows | With observed_at | Trusted + timed + finite | Station-scope O3 |
|---|---:|---:|---:|---:|
| `sentinel_5p` (CAMS/OM) | 228 | 220 | **94** | 0 |
| `waqi` | 114 | 0 | 0 | 0 (IAQI/index-constrained; no token) |
| `openaq` legacy | 106 | 0 | 0 | 0 (no time/station; regional) |
| `cams` | 96 | 0 | 0 | 0 |
| Sensor.Community | **0** (no O3 key) | 0 | 0 | 0 |

Physical tables: `o3` appears in 2 `sensor_readings` test rows
(ESP32-Cairo-001 burst) — not a reference series and not grid-aligned.

## 3. Unit / averaging / diurnal caveats

- Manifest canonical unit `ppb` vs stored CAMS/OM leaves `ug/m3`; OpenAQ may
  use ppb/ppm/µg/m³. Resolve before pairing (T/P conversion, O3 molar mass).
- O3 is photochemical: hourly alignment and **daytime evaluation are
  mandatory** (Track C §3.1). No averaging period is declared. A daily
  maximum 8-hour product must be aggregated from verified hourly labels and
  declared separately.
- **Radiation/solar is absent from every plane** (`light`/solar key count 0;
  Track B §2.1). Temperature is not an acceptable silent proxy.

## 4. Predictor-side readiness

- CAMS/OM O3 grid: 2026-11-13→12-28, 220 timed slots, 94 trusted rows.
- Meteorology on POWER (220 timed) + forecast path; wind direction absent.
- No land-use/coast/chemistry covariates; no neighbor O3 stations.
- Historical CAMS/ERA5 archive alignment unverified.
- CAMS O3 is comparatively skilful regionally — the "beat direct CAMS" bar
  is high and the strong diurnal climatology is an additional baseline the
  model must justify itself against.

## 5. Exact missing data

1. Ground-truth O3 stations (OpenAQ/WAQI-concentration/EEAA) with id, coords,
   units, timestamps.
2. O3 alignment manifest with pairs/checksums/exclusions/unit audit.
3. **≥10 stations × ≥20 paired times/station**, spanning day/night and
   seasons (and reconciliation with the 500/20 pipeline gate).
4. Declared averaging (hourly vs daily-max-8h) and unit conversion.
5. An operational radiation source or an explicit omission decision.
6. Land-use/coast/chemistry covariates; neighbor O3 series; registry wiring
   (`environmental_stations` = 0).
7. Multi-season coverage (current grid window is Nov–Dec only).

## 6. Re-entry

Acquire O3 reference stations, wire registry ingestion, build the O3 v3
manifest with unit/averaging audit and diurnal coverage, verify holdout
feasibility, then run `../../../arena/prompts/O3_BIASCORR.md`.

Until then the Arena must return `BLOCKED / DATA_INSUFFICIENT`; training on
grid-to-grid O3, the 544 grid-plane rows, the 2 physical test rows, or
synthetic photochemical cycles is prohibited.

## 7. Portfolio contract summary (machine-checkable)

- `model_id`: **`o3-biascorr`** · target O₃, serving unit **µg/m³**
  (manifest config `ppb`; conversion audit required) · `type`:
  **`grid_bias_correction`** · Egypt scope: Cairo/Delta/Mediterranean-coast
  regimes; summer photochemistry; current grid window Nov–Dec only.
- Status: **DATA_INSUFFICIENT / BLOCKED** — exact missing data in §5.
- Gate: **≥10 stations × ≥20 paired times/station** (≥200 pairs, ≥30 days,
  day/night coverage with primary daytime window local 09:00–18:00, ≥2
  held-out stations ×20 later pairs); shared 500/20 manifest gate also
  reported; fewer stations ⇒ MOS only.
- Baselines on identical splits: **direct CAMS O3 · nearest station · IDW ·
  train-only climatology** (strong month×hour diurnal normal + optional
  CAMS-bias climatology; persistence optional).
- Holdout: combined spatial + temporal `station_time_holdout` with
  spatial/coastal blocks; whole multi-day photochemical episodes one side;
  daytime locked subset + 24 h reporting; third conformal split.
- Leakage: no future/reanalysis CAMS; no same-day daily-max-8h leakage into
  hourly rows; radiation as-of and operational (never temperature-proxied);
  target label excluded; no station-ID in spatial model; train-only
  transforms; unit audit; `check_pair_dataset`.
- Uncertainty: split-conformal (min 30, nominal 0.90); calibration vs
  evaluated coverage separate; day/night, season and high-tail coverage.
- Acceptance: manifest+unit audit+gate; beat direct CAMS **and add value
  over climatology** (MAE primary; CI ΔMAE < 0; suggested ≥5% margin);
  day/night and tail residuals; all baselines; leakage; masking; coverage;
  reproducibility; model card.
- Artifact: `pern-ai/models/virtual_sensors/o3-biascorr/<version>/` bundle;
  registry `model_type='virtual_sensor_biascorr'`, `target_variable='o3'`,
  only via W4 promotion; serving `kind:'ml_estimate'`.
- Model card: standard sections plus unit audit, hourly vs daily-max-8h
  definition, daytime window/timezone, radiation decision, tail performance,
  spatial-vs-MOS boundary.
- Full narrative: [MODEL_SPECIFICATION.md](./MODEL_SPECIFICATION.md) ·
  [ARENA_BRIEF.md](./ARENA_BRIEF.md) · prompt
  `docs/phase11/arena/prompts/O3_BIASCORR.md`.
