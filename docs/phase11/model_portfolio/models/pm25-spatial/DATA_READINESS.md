# Data Readiness — `pm25-spatial`

Model: `pm25-spatial` (PM2.5 µg/m³ spatial estimation).
Date: 2026-12-30 (Stage 3 W5). All counts are read-only evidence; no DB
writes, no synthetic data.

## BLUF

**`DATA_INSUFFICIENT` / `BLOCKED`.** The PM2.5 volume gate is
**≥500 eligible A/B aligned pairs AND ≥20 distinct eligible stations**.
Current eligible counts from the frozen v2 manifest: **0 pairs / 0 stations**
(shortfall 500 / 20). The 717 Class-A labels added in Stage 2 are real and
high quality but sit in **2025-02→03**, while every stored grid predictor
covers **2026-11→12**, so they produce **0 time-aligned pairs**. Do not train.

## 1. Evidence snapshots (do not mix the counts)

| Snapshot | Rows scanned | Purpose |
|---|---:|---|
| Stage-1 immutable manifest `docs/phase11/data/pm25-manifest.json` + `pm25-pairs.jsonl` | 1,198-era DB | 2 raw pairs (SC 92531); never overwritten (checksums recorded) |
| Stage-2 v2 manifest `data/manifests/pm25-manifest-v2.json` (generated 2026-12-30T18:03Z) | **1,200** `external_readings` | Frozen gate evidence: 2 raw / **0 eligible** pairs |
| Stage-2 final DB probe (report §4) | **1,917** total | Post-backfill totals incl. 717 OpenAQ labels |
| W5 Stage-3 verification probe (this wave, SELECT-only, 2026-12-30) | **1,923** total | Live drift check: SC 296→299, POWER 258→261 since the report; verdict unchanged |

The v2 manifest is the authoritative gate artifact. Live counts drift because
ingestion is still running; the W5 probe confirms no new Class-A/B PM2.5
station labels and no window overlap.

## 2. Real label counts (ground truth side)

| Label source | Class | PM2.5 rows | With station_id | With observed_at | Window | Usable as gate label? |
|---|---|---:|---:|---:|---|---|
| OpenAQ / AirNow station **1621200** "Cairo" (30.04147, 31.23289) | **A** (government monitor, instrument "Government Monitor", US Public Domain) | **717** | 717 | 717 | **2025-02-02T00:00Z → 2025-03-03T23:00Z** (Stage 2 text: →03-04) | Yes in quality terms; **0 align today (window mismatch)** |
| OpenAQ legacy rows (106, station_id null, `observed_at` null, geo_scope regional) | unknown | 106 | 0 | 0 | fetch episode 2026-11-15→12-05 | No — no phenomenon time/station |
| Sensor.Community **92531** (30.008, 31.424) | **C** community | 291 finite PM2.5 (29 with observed_at at W5 probe; 26 at manifest build) | 59 rows carry id (W5) | 29 | 2026-12-25→12-30 | Raw pairs only; **excluded from eligible gate counts** |
| `copilot-seeded` device rows / `demo_readings` | D / simulated | 1,782 / 40 | — | — | — | **Never labels** |

Egypt-wide OpenAQ PM2.5 inventory = **4 stations** (A: 1621200, 352828;
C: 6528506, 6552064). Only 1621200 has rows in PERN. WAQI concentration
labels are unavailable (no token; IAQI ≠ concentration).

## 3. Real predictor counts (grid / feature side)

CAMS identity: stored `sentinel_5p` rows are **CAMS via the Open-Meteo Air
Quality API**, not Sentinel-5P/TROPOMI (`sentinel5p-source.js`; mapping
`pm2_5→pm25`, µg/m³; simulated fallback excluded).

| Predictor source | Rows | With observed_at | Trusted + timed + finite PM2.5 (W5 probe) | Window |
|---|---:|---:|---:|---|
| `sentinel_5p` (CAMS/OM) | 228 | 220 | **94** | 2026-11-13 → 2026-12-28 |
| `cams` (ADS-style adapter) | 96 | 0 | 0 (no observed_at) | 2026-11-15→12-05 fetch batch |
| `waqi` | 114 | 0 | 0 | same fetch batch |
| Meteorology POWER | 261 (W5; 258 at Stage 2) | 220 | n/a (met) | 2026-11-12 → 2026-12-18 |

The v2 manifest independently counted **94 eligible grid predictors**
(Class B `sentinel_5p`). Grid values are predictors/baselines, never labels.

## 4. Alignment result (v2 manifest, PM2.5)

| Metric | Value |
|---|---:|
| Total rows scanned | 1,200 |
| Station candidates / grid candidates | 296 / 904 |
| Raw-eligible targets (Stage-1 normalization) | 26 |
| Eligible targets (Class A/B) | **0** (26/26 Class C) |
| Eligible grid predictors | 94 |
| Raw aligned pairs (≤25 km, ≤60 min) | **2** |
| **Eligible aligned pairs** | **0** |
| Distinct stations raw / eligible | 1 / **0** |
| Spatial sensitivity raw pairs 10 / 25 / 50 km | 0 / 2 / 2 (eligible 0 at all radii) |
| Pairs-file sha256 (empty) | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| Raw-before-gate sha256 | `e6be4261955bc07dfe50bed19cb9ffe2d33bacafc85d10b02b10af8537edc65a` |

The 2 raw pairs (immutable Stage-1 evidence): station 92531 target
4.85 / 3.03 µg/m³ vs CAMS 66.8 µg/m³ at 18.57 km, dt 27.7 / 56.8 min,
2026-12-27 — a ~22× discrepancy dominated by representativeness/quality, not
evidence of model skill.

**Why the 717 labels do not appear as pairs:** their observed window
(2025-02→03) has **zero** overlapping grid-predictor rows (grid window
2026-11→12). The aligner's no-future rule and time tolerance cannot bridge a
~21-month gap. The v2 manifest was generated before/around the final
post-backfill verification and scanned 1,200 rows; the Stage-2 report §6
records this post-backfill nuance explicitly.

## 5. Exclusions recorded by the manifest

Targets: `provenance_unknown_or_untrusted` 106; `missing_observed_time` 164;
`outside_time_window` 23; `future_predictor_only_no_past_match` 1;
`quality_class_C_community_excluded_from_eligible` 2.
Predictors: `provenance_unknown_or_untrusted` 672;
`missing_or_nonfinite_value` 92; `missing_observed_time` 46.
Averaging periods declared: **0/296 stations, 0/904 grid** (non-strict
compatibility assumed, not verified).

## 6. Exact missing data (the unblock list)

1. **500 eligible pairs** — currently 0 eligible (500 short).
2. **20 eligible stations** — currently 0 eligible (20 short); Egypt has only
   4 OpenAQ PM2.5 stations total and 1 with rows.
3. **Time-aligned predictors for the 717 labels**: historical CAMS/air-quality
   archive (CAMS EAC4/ADS or Open-Meteo archive AQ availability must be
   verified; weather archive exists) covering 2025-02-02→03-04 at Cairo,
   re-run through the aligner; **or** accumulate current-window Class A/B
   labels until they overlap the grid window.
4. **Station registry wiring**: `environmental_stations` = 0 rows (W5 probe);
   migration 0004 + `station-registry.js` exist but ingestion does not upsert
   stations yet.
5. **Declared averaging periods** per source and strict-averaging subset.
6. **Land-use/road/population covariates** at inference points (none ingested).
7. **Neighbor-station live series** for IDW/kriging features;
   `wind_direction` (0 rows anywhere) must be sourced or dropped.
8. A **PM2.5 v3 manifest** with snapshot id, checksums, per-station/per-season
   counts, and holdout feasibility.

## 7. What would change the verdict

- WAQI token with verified **concentration** (not IAQI) mapping for Cairo
  stations, or a documented multi-country scope expansion to a region with
  ≥20 qualifying stations;
- historical grid archive alignment to the 717 labels;
- registry wiring + continued ingestion until a v3 manifest reports
  ≥500 A/B pairs across ≥20 stations with overlapping time windows.

Until then: no training, no metrics claims, no `model_registry` write, and the
Arena session must return the blocked result defined in
`./ARENA_BRIEF.md` and `../../../arena/prompts/PM25_SPATIAL.md`.

## 8. Portfolio contract summary (machine-checkable)

- `model_id`: **`pm25-spatial`** · target PM2.5, **µg/m³** · `type`:
  **`spatial_estimation`** · Egypt scope: Egypt-first, Greater Cairo AOI;
  4 Egypt OpenAQ PM2.5 stations (2 A / 2 C), only 1621200 ingested.
- Count reconciliation: 1,200 (v2 manifest scan) + 717 (Class-A backfill)
  = 1,917 (Stage-2 final probe) + 6 live-ingestion drift (Sensor.Community
  296→299, POWER 258→261) = **1,923** (W5 probe). Verdict unchanged.
- Status: **DATA_INSUFFICIENT / BLOCKED** — exact missing data in §6.
- Gate: **≥500 eligible A/B pairs AND ≥20 eligible stations** (now 0/0).
- Baselines on identical splits: **direct CAMS · nearest station · IDW ·
  train-only climatology** (persistence optional).
- Holdout: combined spatial + temporal `station_time_holdout` (whole
  held-out stations/blocks AND later cutoff; isolation gap; no random
  splits); third disjoint conformal-calibration split.
- Leakage: no future predictors; target station excluded from neighbor
  features; no station-ID/memorized coordinates; no target-derived features;
  no simulated/seeded/grid-as-label; train-only transforms; dedupe;
  unit/averaging audit; archive `leakage.check_pair_dataset`.
- Uncertainty: split-conformal (`app/virtual_sensors/uncertainty.py`,
  min 30 calibration n, nominal 0.90); calibration vs evaluated coverage
  reported separately; no interval below minimum n.
- Acceptance: manifest+gate; beat direct CAMS on locked combined holdout
  (MAE primary; paired-bootstrap 95% CI ΔMAE < 0; suggested ≥5% margin);
  all four baselines; per-station/class/season residuals; leakage audit;
  missing-input masking; coverage; reproducible bundle; model card.
- Artifact: `pern-ai/models/virtual_sensors/pm25-spatial/<version>/`
  (`model.joblib`, `feature_schema.json`, `preprocessing.json`,
  `calibration.json`, `eval_report.json`, `dataset_ref.json`, `model_card.md`,
  `artifact.sha256`); registry row only via W4 promotion (`model_registry`
  currently 0); serving via `estimate-result.js` with
  `kind:'ml_spatial_estimate'`.
- Model card: id/type/target/unit/averaging, intended use + exclusions,
  Egypt geography/site classes, data hash/counts/window, features + missing
  policy, method/seeds, baseline table + CIs, split protocol, per-station
  residuals, coverage, leakage, limitations, drift, attribution.
- Full narrative: [MODEL_SPECIFICATION.md](./MODEL_SPECIFICATION.md) ·
  [ARENA_BRIEF.md](./ARENA_BRIEF.md) · prompt
  `docs/phase11/arena/prompts/PM25_SPATIAL.md`.
