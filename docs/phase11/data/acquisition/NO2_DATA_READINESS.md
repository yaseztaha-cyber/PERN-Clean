# NO2 Data Readiness — Stage 2 W7 (v2)

BLUF: **DATA_INSUFFICIENT.** Gate (unchanged, per pollutant): ≥500 eligible
pairs **and** ≥20 eligible stations. Eligible = Class A/B labels only.
Manifest: `docs/phase11/data/manifests/no2-manifest-v2.json` (DB SELECT-only,
1200 `external_readings` rows).

| Count | Value |
|---|---|
| Station candidates / grid candidates | 296 / 904 |
| Raw-eligible NO2 targets | **0** (all 26 observed station rows lack an NO2 value) |
| Eligible targets (Class A/B) | **0** |
| Eligible grid predictors (NO2) | 94 (Class B sentinel_5p/CAMS) |
| Raw aligned pairs | **0** |
| Eligible aligned pairs | **0** |
| Distinct stations (raw / eligible) | 0 / **0** |
| Shortfall vs gate | 500 pairs, 20 stations |

Quality classes (candidates): station A0 B0 C296 D0; grid A0 B232 C0 D672.
Exclusions: provenance_unknown_or_untrusted 106, missing_observed_time 164,
missing_or_nonfinite_value 26 (the 26 observed station rows have pm10/pm25 only).
Averaging: declared 0/296, 0/904 (config 1h ppb, non-strict).
Sensitivity: raw pairs 10 km→0, 25 km→0, 50 km→0.
Checksum: sha256(no2-pairs-v2.jsonl, empty) =
`e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`.

Grid-side NO2 exists (94 eligible CAMS/sentinel predictors); the missing
side is entirely ground truth: no station in the DB reports NO2 at all,
let alone ≥20 Class A/B stations with ≥500 aligned pairs. CAMS NO2 stays a
predictor, never a label.
