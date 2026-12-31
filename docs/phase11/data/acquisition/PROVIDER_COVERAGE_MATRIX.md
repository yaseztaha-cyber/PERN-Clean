# Provider Coverage Matrix — Phase 11 Stage 2 (2026-12-30)

Legend: ✅ verified live/DB · ⚠️ constrained/partial · ❌ unavailable/blocked · ❓ unknown (not probed).
"Reference labels" means pollutant **concentration** observations usable as ML ground truth (not AQI).

| Provider | Auth status | PM2.5 labels | PM10 | NO2 | O3 | Historical depth | Station identity/coords | Quality class | Live evidence |
|---|---|---|---|---|---|---|---|---|---|
| OpenAQ v3 (AirNow Cairo 1621200/352828) | ✅ key configured | ✅ 717 hourly rows in DB (2025-02-02→03-04); 2024 API history verified | ⚠️ 106 legacy rows, no observed_at | ⚠️ 106 legacy rows, no observed_at; station 1621200 has PM2.5 sensor only | ⚠️ same | ✅ hourly via measurements endpoint (2024 sample 100% coverage) | ✅ provider station id + coords + instrument | A (government monitor, aggregated) | live 200 + DB counts |
| OpenAQ v3 (AirGradient 6528506/6552064) | ✅ same key | ❓ not backfilled (community) | ❓ | ❓ | ❓ | ❓ | ✅ | C | location listing only |
| WAQI / aqicn | ❌ `WAQI_API_KEY` absent | ❌ as concentration (IAQI index only) | ❌ index | ❌ index | ❌ index | ⚠️ Data Platform registration required | ✅ idx + city.geo when token present | C/A depends station | configStatus honest-unavailable |
| Sensor.Community | ✅ keyless | ⚠️ 296 DB rows / station 92531 (Nov–Dec 2026); live Cairo bbox = 0 stations | ⚠️ P1/P2 mapped | ❌ | ❌ | ⚠️ API history per sensor | ✅ device id; coords device-registry | C default; D unidentified/simulated | live box probe 200/0 rows |
| CAMS via Open-Meteo AQ (`sentinel_5p`) | ✅ keyless | grid predictor only (228 rows) | grid | grid | grid | forecast/recent archive | grid cell, no station | regional_model (corrected) | DB + source code |
| NASA POWER | ✅ keyless | n/a (met) | — | — | — | 258 rows 2026-11→12 | grid | regional_model | DB |
| NASA FIRMS | ⚠️ no key | n/a (fire events; 100 rows quarantined) | — | — | — | — | detection centroid | satellite_derived | DB |
| EEAA | ❓ no verified open API | ❓ | ❓ | ❓ | ❓ | ❓ | ❓ | expected A if obtained | none |
| AirNow direct | ❌ key absent; duplicated by OpenAQ aggregation | ❓ | ❓ | ❓ | ❓ | yes (service) | ✅ | A | not probed |

## Count composition (do not conflate)

- `external_readings` total: **1,917** at final probe (2026-12-30).
- OpenAQ: 823 rows = 717 historical station labels (1 station, observed_at set, Class A) + 106 legacy unknown-provenance rows (no observed_at).
- Sensor.Community: 296 rows (56 station_id values populated by ingestion; only station 92531 produced alignable rows).
- Grid/model rows (power 258, sentinel_5p 228, waqi 114, nasa_firms 100, cams 96, open_meteo 2) are predictors/products, not station labels.
- `virtual_sensors` 11 pins are external-source grid/device pins; 0 `external_readings` reference them.
