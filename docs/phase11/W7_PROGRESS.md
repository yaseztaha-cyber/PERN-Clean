# Phase 11 W7 — PM2.5 Model Research & Arena Integration (progress)

Status: IN PROGRESS (skeleton, written first per brief)
Date: 2026-12-30
Scope: ONLY `D:\YASEZ_HOME\projects\PERN-Clean\`. Original READ-ONLY.
Constraints this wave: NO training, NO synthetic labels, `model_registry`
stays 0 unless gate passes (it will not this wave).
Owned (new files only): `docs/phase11/arena/**`, `docs/phase11/models/**`.

Sources to read:
- [ ] `PHASE_11_EXECUTION.md` W7 row
- [ ] `VIRTUAL_SENSOR_INVENTORY.md` §§5, 7, 8
- [ ] `track-b-data.md` paired counts
- [ ] `track-c-full.md` C1 (§3.1 PM2.5; corroborated by `track-c-discovery.md` C1)
- [ ] W3 manifest `docs/phase11/data/dataset_manifests/pm25-aligned-v1.json`
      if present — use REAL counts; else BLOCKED/DATA_PREPARATION_REQUIRED.

## Tasks
- [ ] 1. `docs/phase11/arena/PM25_SPATIAL_MODEL_BRIEF.md`
- [ ] 2. `docs/phase11/arena/PM25_ARENA_PROMPT.md`
- [ ] 3. `docs/phase11/models/NO2_O3_DEVELOPMENT_PLAN.md`
- [ ] 4. Readiness verdict (DATA_INSUFFICIENT vs READY; BLOCKED if no W3 manifest)

## Findings
_TBD_

## Readiness verdict
_TBD_

## Verification
_TBD_

---

# Stage 2 W7 — Alignment & Dataset Scientist (2026-12-30)

Scope: ONLY `D:\YASEZ_HOME\projects\PERN-Clean\`; DB SELECT-only (Temp node probe
scripts + builder). Stage-1 snapshot never overwritten (verified: sha256
`pm25-manifest.json` `aaa4b755…06f92a`, `pm25-pairs.jsonl` `cc81a23c…53dcd1c`,
unchanged before/after).

## Deliverables
- [x] `pern-backend/services/station-alignment.js` extended: independent
  pm25/no2/o3 configs (`POLLUTANT_CONFIGS`/`getPollutantConfig`); quality-class
  gating (`classifyQualityClass`: A/B labels eligible, C community → raw-only,
  D/simulated/seeded excluded); averaging-period compatibility
  (`averagingCompatible`, strict mode available); spatial sensitivity at
  10/25/50 km (`spatialToleranceSensitivity`); leakage guard (no-future +
  same-station predictor exclusion + neighbour features exclude target station,
  `buildNeighborFeatures`); gate helper `assessReadiness` (500/20 unchanged).
- [x] NEW `pern-backend/scripts/build-alignment-dataset.js` (old
  `build-pm25-dataset.js` intact) → v2 manifests/pairs for pm25/no2/o3 under
  `docs/phase11/data/manifests/` with sha256-of-pairs checksum, raw vs
  eligible counts, stations/coverage, exclusions, quality/averaging/leakage
  blocks, sensitivity, readiness.
- [x] Readiness: `docs/phase11/data/acquisition/{PM25,NO2,O3}_DATA_READINESS.md`
  + `STATION_ALIGNMENT_SPEC.md`.

## Findings (current DB: 1200 rows, +2 vs Stage-1 snapshot; 296 station / 904 grid candidates)
| Pollutant | Raw pairs | Eligible pairs (A/B) | Eligible stations | Verdict |
|---|---|---|---|---|
| pm25 | 2 (station 92531, Class C) | 0 | 0 | DATA_INSUFFICIENT |
| no2 | 0 | 0 | 0 | DATA_INSUFFICIENT |
| o3 | 0 | 0 | 0 | DATA_INSUFFICIENT |

Shortfall for every pollutant: 500 pairs / 20 stations. No station candidate
declares an averaging period (0/296, 0/904) — compatibility assumed (non-strict),
recorded in manifests. PM2.5 sensitivity (raw): 10 km→0, 25 km→2, 50 km→2.
All v2 pairs files are empty (eligible 0); checksums verified on disk against
manifests (`e3b0c442…b855` = sha256 of empty file).

## Verification
- `node --check` clean: `station-alignment.js`, `build-alignment-dataset.js`,
  `build-pm25-dataset.js`, `p11-s2-w7-alignment.test.js`.
- Tests: `pern-backend/__tests__/p11-s2-w7-alignment.test.js` (quality gating,
  averaging mismatch + strict, leakage incl. neighbour exclusion, sensitivity,
  gate boundaries, checksum determinism) — 21/21 pass incl. p11-w4 suite.
- Builder run SELECT-only; Stage-1 files' sha256 unchanged (above).
