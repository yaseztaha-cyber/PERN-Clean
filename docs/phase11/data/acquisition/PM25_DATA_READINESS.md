# PM2.5 Data Readiness — Stage 2 W7 (v2)

BLUF: **DATA_INSUFFICIENT.** Gate (unchanged, per pollutant): ≥500 eligible
pairs **and** ≥20 eligible stations. Eligible = Class A/B labels only.
Manifest: `docs/phase11/data/manifests/pm25-manifest-v2.json` (DB SELECT-only,
1200 `external_readings` rows — 2 more than the Stage-1 snapshot's 1198).

| Count | Value |
|---|---|
| Station candidates / grid candidates | 296 / 904 |
| Raw-eligible targets (Stage-1 normalization) | 26 |
| Eligible targets (Class A/B) | **0** (26 × Class C community, station 92531) |
| Eligible grid predictors | 94 (Class B, sentinel_5p/CAMS) |
| Raw aligned pairs (before quality gate) | **2** (same 2 as Stage 1; 25 km) |
| Eligible aligned pairs | **0** |
| Distinct stations (raw / eligible) | 1 / **0** |
| Shortfall vs gate | 500 pairs, 20 stations |

Quality classes (candidates): station A0 B0 C296 D0; grid A0 B232 C0 D672.
Exclusions: provenance_unknown_or_untrusted 106, missing_observed_time 164,
outside_time_window 23, future_predictor_only 1,
quality_class_C_community_excluded_from_eligible 2.
Averaging: declared 0/296 station, 0/904 grid (config 1h, non-strict).
Sensitivity (raw pairs): 10 km→0, 25 km→2, 50 km→2 (eligible 0 at all radii).
Checksum: sha256(pm25-pairs-v2.jsonl, empty) =
`e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`;
raw-before-gate sha256 `e6be4261955bc07dfe50bed19cb9ffe2d33bacafc85d10b02b10af8537edc65a`.

What would change the verdict: ≥20 Class A/B (reference/official/trusted
non-community) stations reporting PM2.5 with observed times, accumulating
≥500 temporally/spatially aligned pairs; declared averaging periods would
let compatibility be verified rather than assumed. The Stage-1 2-pair
snapshot remains immutable evidence and is not overwritten.
