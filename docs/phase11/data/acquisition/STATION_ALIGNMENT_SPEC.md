# Station Alignment Spec — Stage 2 W7 (v2)

Status: IMPLEMENTED. Code: `pern-backend/services/station-alignment.js`;
builder: `pern-backend/scripts/build-alignment-dataset.js` (generalizes the
Stage-1 `build-pm25-dataset.js`, kept intact). DB access SELECT-only.

## Per-pollutant configs (independent)

`POLLUTANT_CONFIGS` / `getPollutantConfig(pollutant, overrides)` — overrides
return a fresh copy and never mutate defaults or other pollutants:

| Pollutant | Canonical unit | Averaging (config) | Window | Eligible label classes |
|---|---|---|---|---|
| pm25 | ug/m3 | 1h | ≤60 min past, ≤25 km | A, B |
| no2 | ppb | 1h | ≤60 min past, ≤25 km | A, B |
| o3 | ppb | 1h | ≤60 min past, ≤25 km | A, B |

## Quality-class gating

`classifyQualityClass(obs)`, precedence: explicit
`qualityClass`/`evidenceClass` > simulated/seeded (D) > community source (C,
e.g. `sensor_community`) > reference/official (A) > trusted provenance (B) >
otherwise D. Only Class A/B *labels* (targets) count toward the gate.
Class C pairs are aligned and reported as `rawPairsBeforeQualityGate` /
`rawAlignedPairs` but excluded from `pairs`/`eligiblePairs`;
Class D/simulated/seeded are excluded outright. Every pair carries
`target.qualityClass`, `qualityClass.{target,predictor}`, and predictors
carry their class.

## Averaging-period compatibility

Declared periods are normalized (`60min` ≡ `1h`, `24hour` → `24h`) from the
observation or its per-param leaf. Declared-vs-declared mismatch, or a
declared period ≠ pollutant config period, rejects the pair
(`averaging_period_mismatch`). Undeclared = `null`: compatible in default
(non-strict) mode but recorded on the pair and counted in the manifest;
`strictAveraging:true` rejects undeclared. Current DB declares none
(0/296 station, 0/904 grid candidates) — compatibility is assumed, not verified.

## Leakage guard

1. Temporal (Stage 1): `targetTime − maxTimeDeltaMin ≤ predictorTime ≤ targetTime`.
2. Same-station: a predictor whose `stationId` equals the target's is never
   a candidate (`leakage_same_station_predictor_only`).
3. Neighbours: `buildNeighborFeatures()` (via `options.neighborObs`)
   excludes the target station and the target row itself, future rows,
   out-of-window and averaging-incompatible rows; counts are on the pair
   (`leakageGuard.neighborExcludedTargetStation`) and the align result.

## Spatial sensitivity

`spatialToleranceSensitivity()` re-runs identical inputs at 10/25/50 km and
reports eligible + raw pairs and stations per radius; embedded in every v2
manifest as `spatialSensitivityKm`. It is reporting only — the selection
radius stays the config value (25 km).

## Manifest schema v2 (§11 fields)

`schemaVersion:2, datasetVersion:'v2', generatedAt, generator, pollutant,
config, window, sourceDatabase, sourceTable, groundTruthRule, counts`
(total/station/grid candidates, raw-eligible vs eligible targets, eligible
grid, raw vs eligible aligned pairs, raw vs eligible distinct stations),
`checksum {algorithm:'sha256', pairsFile, sha256, pairsBytes, pairsLines,
rawPairsSha256BeforeQualityGate}`, `stations`, `geographicCoverage`
(+ per-station), `temporalCoverage`, `qualityClassCounts` (candidates and
normalized), `averaging`, `leakageGuard`, `spatialSensitivityKm`,
`exclusions`, `predictorExclusions`, `readiness`, `feasibility`.
Files: `docs/phase11/data/manifests/{pm25,no2,o3}-{manifest,pairs}-v2.*`.
The Stage-1 snapshot (`data/pm25-manifest.json`, `data/pm25-pairs.jsonl`) is
immutable evidence and is never overwritten.

## Readiness gate (unchanged)

`assessReadiness(eligiblePairs, distinctStations)`: READY iff ≥500 eligible
pairs **and** ≥20 eligible stations, per pollutant independently; otherwise
`DATA_INSUFFICIENT` with exact shortfalls. Estimates keep the Stage-1
EstimateResult shapes (`services/estimate-result.js`) — alignment pairs feed
`target`/`predictors` only, CAMS/grid values are predictors, never truth.
