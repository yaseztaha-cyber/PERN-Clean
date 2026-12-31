# Phase 11 W5 — Training & Evaluation Infrastructure — Progress

Status: IN PROGRESS (skeleton written first, per task brief)

## Scope / ownership
- Owned (NEW): `pern-ai/app/virtual_sensors/{__init__,splits,baselines,metrics,leakage}.py`,
  `pern-ai/tests/test_p11_w5_eval.py`, this file.
- Read-only reuse (NOT edited/duplicated): `pern-ai/app/model_lab.py` (locked-holdout
  patterns), `pern-ai/app/ml/{metrics,cv,conformal}.py`.
- Constraints: no training on fake/synthetic labels; no model promotion; production
  datasets must not use synthetic rows (unit-test fixtures only, labelled synthetic-test-only).

## Sources read
- [ ] `docs/phase11/PHASE_11_EXECUTION.md` W5 row (line 32, ledger line 46)
- [ ] `docs/phase11/track-d-architecture.md`
- [ ] `pern-ai/app/model_lab.py` (locked-holdout / train-only-fit patterns)
- [ ] `pern-ai/app/ml/metrics.py`, `cv.py`, `conformal.py`

## Implementation checklist
- [ ] `splits.py` — `temporal_holdout`, `station_holdout` (deterministic, GroupKFold-style),
      `station_time_holdout`; train/test indices; assertions (no station overlap in spatial
      mode; max train t < min test t in temporal mode)
- [ ] `baselines.py` — `direct_grid` (identity), `nearest_station`, `inverse_distance_weighting`,
      `pm10_ratio_climatology` (ratio fit on train only); pure functions on aligned-pair dicts
- [ ] `metrics.py` — `mae`, `rmse`, `bias`, `r2` (degenerate-guarded), `per_group_metrics`,
      residual-summary quantiles
- [ ] `leakage.py` — `check_pair_dataset`: future features, same-station both sides (spatial),
      target-derived features by name, duplicate (station,time) pairs
- [ ] `__init__.py` — package exports

## Tests
- [ ] `pern-ai/tests/test_p11_w5_eval.py` — SYNTHETIC-TEST-ONLY fixtures (clearly labelled):
      split isolation, IDW on known geometry, metrics on known values, planted-leak detection
- [ ] Run targeted pytest with `pern-ai/.venv`

## Results (fill after run)

## Notes / assumptions

---

## Stage 2 W5 — Canonical Station Registry (appended 2026-12-30)

Owner scope (NEW files only): `database/migrations/0004_station_registry.sql`,
`pern-backend/services/station-registry.js`,
`pern-backend/__tests__/p11-s2-w5-station-registry.test.js`,
`docs/phase11/data/acquisition/STATION_REGISTRY_DESIGN.md`, this section.
Original repo read-only; no existing files edited except this append.

### Schema inspected first
- `external_readings` (0001 lines 984–1003): free-text `station_id`/`station_name`
  (nullable, mostly NULL), no canonical key, no coord provenance.
- `virtual_sensors` (0001 lines 1833–1844): `(source_type, grid_cell)` UNIQUE pins —
  a grid registry, not stations. `global_data_sources` (0001 lines 1140–1151):
  provider registry only. Live `information_schema` on `pern_clean_dev` confirmed
  exactly these three tables; **no `environmental_stations` existed → gap proven**,
  so 0004 was justified. Counts at inspection: external_readings=1200,
  virtual_sensors=11, global_data_sources=9; migrations applied: 0001–0003.
- Conventions from 0002/0003: `CREATE TABLE IF NOT EXISTS`, `SERIAL`/named unique
  constraints, `IF NOT EXISTS` indexes, additive-only, ledger checksum column.
- Writers: `services/global-ingestion.js` (`_persist` → `db.saveExternalReading`
  + `db.createVirtualSensor` in `models/data.js`); units via `lib/units.js`
  (`CANONICAL_UNITS`, `convertValue`, `toCanonical`); haversine reused from
  `services/station-alignment.js`. This wave does not rewire ingestion.

### Deliverables
- **0004_station_registry.sql** (additive only): `environmental_stations`
  (`canonical_station_id` PK, `UNIQUE(provider, provider_station_id)`, org, name,
  lat/lon nullable pair w/ range+pair checks, `coord_provenance` default
  `'missing'`, elevation, `quality_class`, `calibration_evidence`, `status`,
  first/last seen, attribution); `station_identity_candidates` (FK pair a<b,
  unique pair, distance_km, rationale, confidence 0–1, `review_status` default
  `'unreviewed'`, `approved_by/at` NULL); `station_variable_mappings` (19 seeded rows).
- **station-registry.js**: `createStationRegistry(pool)` (injectable; lazy real-pool
  default), `upsertStation` (idempotent, COALESCE no-null-overwrite, GREATEST
  last_seen), `getStation`/`listStations`, `proposeIdentityCandidates`
  (proximity-only, `ON CONFLICT DO NOTHING`, returns `merged:false`),
  `listCandidates`, `reviewCandidate` (reviewer-required, no re-review, **never
  merges**), `lookupMapping`/`resolveMapping`, `mapObservationValue`,
  `normalizeStationInput`, `VARIABLE_DICTIONARY`.
- **Rules honoured**: NEVER auto-merge; candidate ≠ confirmed; no invented coords
  (missing ⇒ NULL + `'missing'`; partial pair = error; `(0,0)` = missing);
  original observation value/unit preserved when no documented conversion exists.

### Variable dictionary (canonical ← provider variants; conversions = lib/units only)
| Canonical variable | Canonical unit | Provider variants (unit → conversion) |
|---|---|---|
| `pm25` | `ug/m3` | `ug/m3` identity; `mg/m3` ×1000 (`scale`); `ppb` → none (no molar mass — preserved) |
| `pm10` | `ug/m3` | `ug/m3` identity; `mg/m3` ×1000 (`scale`); `ppb` → none (preserved) |
| `no2` | `ppb` | `ppb` identity; `ug/m3` molar (`molar_ppb_ugm3`, 25 °C/24.45 L·mol⁻¹); `ppm` ×1000 |
| `o3` | `ppb` | `ppb` identity; `ug/m3` molar; `ppm` ×1000 |
| `co` | `ppb` | `ppb` identity; `ppm` ×1000; `ug/m3` molar |
| `so2` | `ppb` | `ppb` identity; `ug/m3` molar; `ppm` ×1000 |
| `temperature` | `C` | `C` identity; `F` → `none_documented` (preserved; no F→C in `lib/units`) |
| `humidity` | `%` | `%` identity |
| `wind_speed` | `m/s` | `m/s` identity; `km/h` ÷3.6 (`scale`) |
| `wind_direction` | `deg` | `deg` identity (0–360 convention); `rad` → `none_documented` (preserved) |

Bare numbers without a declared unit follow `lib/units` `ASSUMED_SOURCE_UNITS`
with `unit_source:'assumed'` (or `'unknown'`+preserved) — never silently relabelled.
The registry stores this mapping; it does not rewrite stored observations.

### Migration applied?
**Yes.** Purely additive (new tables/indexes + seed inserts only), applied to
`pern_clean_dev` via `scripts/migrate.js` (status showed only 0004 pending).
Post-apply read-only verification: ledger 0001–0004; `environmental_stations=0`,
`station_identity_candidates=0`, `station_variable_mappings=19`. No observation
rows written by this wave (`external_readings` growth 1200→1917 across the window
is the already-running ingestion scheduler). No backfill performed (deferred).

### Tests / evidence
- `node --check` clean (service + test).
- `p11-s2-w5-station-registry.test.js` (fake pool): **7/7 pass** — upsert
  idempotency + no-null-overwrite + provider-in-identity; missing/partial/range
  coord rules; candidate creation without merge + idempotent re-run + a<b ordering;
  reviewer-required review, approval stamps candidate only, re-review refused;
  dictionary coverage (10 vars); mapping correctness (identity, mg/m3×1000,
  ppm×1000, km/h÷3.6, molar no2 46.0055 µg/m³→24.45 ppb, F/rad/ppb-PM preserved).
- Regression after applying migration: `p11-s2-w5-station-registry.test.js` +
  `provenance.test.js` → **23/23 pass**.
- Full design/evidence: `docs/phase11/data/acquisition/STATION_REGISTRY_DESIGN.md`.
