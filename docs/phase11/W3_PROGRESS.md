# Phase 11 W3 â€” Station Alignment & Dataset Scientist

Status: VERIFIED (2026-12-30)

## Findings
- Station alignment pipeline operational (station-alignment.js)
- 295 station candidates â†’ 25 eligible targets
- 903 grid candidates â†’ 94 eligible predictors
- 2 aligned PM2.5 pairs, 1 distinct station (sensor_community 92531)
- Build script: pern-backend/scripts/build-pm25-dataset.js
- Manifest: docs/phase11/data/ (generated)
- PM2.5 supervised training NOT feasible: only 2 pairs, 1 station
- NO2/O3: 0 aligned pairs (station has no NO2/O3 values)
- Exclusions: untrusted provenance (106 targets, 672 predictors), missing observed time (164 targets, 45 predictors)
Date: 2026-12-30
Scope: ONLY `D:\YASEZ_HOME\projects\PERN-Clean\`. Original READ-ONLY.
DB: SELECT-only probes via node scripts in Temp requiring
`pern-backend/models/connection`. No synthetic labels; seeded
(`copilot-seeded`/unknown-provenance device rows) and simulated rows
excluded from ground truth; CAMS/grid â‰  station truth.

Sources read:
- `docs/phase11/PHASE_11_EXECUTION.md` W3 row: alignment service +
  PM2.5 manifest; NEW `pern-backend/services/station-alignment.js`,
  NEW `pern-backend/scripts/build-pm25-dataset.*`, `docs/phase11/data/**`.
- `docs/phase11/track-b-data.md`: paired counts (Â§3: external pm25+pm10 828,
  pm25+pm10+co+no2 448; waqi/openaq/cams `observed_at` null on every row;
  1 distinct `station_id`; 4 geo points; provenance unknown 776/1194).
- `docs/phase11/VIRTUAL_SENSOR_INVENTORY.md` Â§5: station-aligned pairs â‰ˆ 0;
  PM2.5 spatial candidate class B provisional on alignment pipeline.

## Plan
- [ ] Task 1: `station-alignment.js` pure functions
- [ ] Task 2: `build-pm25-dataset.js` + manifest (+ JSONL if pairs>0)
- [ ] Task 3: `__tests__/p11-w3-alignment.test.js`
- [ ] Task 4: PM2.5 feasibility reassessment with exact counts (this file)

## Findings (filled after DB probe)

_TBD_

## Verification

_TBD_

## Stage 2 W3 — WAQI & Additional Networks (2026-12-30)
- Skeleton appended first; findings below filled after audit.
- Scope: ONLY waqi-source.js owned (+ docs/phase11/data/acquisition/WAQI_ASSESSMENT.md new, tests p11-s2-w3-*). No .env edits/commit. WAQI token absent; demo token NOT production.

### Tasks
- [x] 1. Code audit: token/env, iaqi vs concentration/AQI, station identity/coords/time, simulated labelling (global-ingestion WAQI path read)
- [x] 2. Official docs verify (aqicn.org/api): token, rate limits, history, Cairo coverage — verified vs unknown
- [x] 3. Fix owned-file defects if present; tests p11-s2-w3-* fixtures; live probe = configStatus honest unavailable (verbatim)
- [x] 4. Recommendation: reference-label viability, exact env var + procedure (no secrets)

### Findings (filled)
Full detail: `docs/phase11/data/acquisition/WAQI_ASSESSMENT.md`.
- Token: `WAQI_API_KEY` read at call time (now trimmed; blank=unset), `?token=`; no demo token in code. Live probe verbatim: `{"configured":false,"apiKeyEnv":"WAQI_API_KEY","reason":"WAQI_API_KEY is not set; live WAQI requests cannot be made"}` (env present: false; no live HTTP attempted).
- Mapping: `iaqi.*.v` = individual pollutant AQI sub-indices (`unit:'iaqi'`), NOT concentrations; headline `aqi` separate (=max IAQI); never copied into pm25. Normalizer preserves `iaqi`; station-alignment rejects non-convertible units → WAQI cannot become µg/m³ label downstream.
- Defects fixed in owned file only: `-` sentinels → null (aqi/iaqi/idx/geo); `time.s` no longer fabricated as UTC (uses WAQI `time.tz`, else unknown); `dominant_pollutant` carried; whitespace token = unconfigured. Station id/coords (provider `idx`/`city.geo`) + simulated labelling (`simulated:true`+`simulation_reason`, dropped by global-ingestion) were already correct in working tree.
- Official docs verified: token required + default quota 1,000 req/s; historical/AQI data via Data Platform (~2012+, registration); database PM2.5 figures are individual AQI, raw concentration/hourly needs registered query; Egypt/EMA listed as source network. Unknown: Cairo station count/IDs/PM2.5 cadence (no token probe) — do not claim Cairo coverage yet.

### Verification (filled)
- `npx vitest run __tests__/p11-s2-w3-waqi.test.js __tests__/location-truth.test.js __tests__/honest-fallbacks.test.js __tests__/environmental-ingestion-completion.test.js __tests__/data-fabric.test.js` → **5 files, 116 tests passed**.
- Recommendation: WAQI viable for Stage-2 **AQI/IAQI reference labels only** with operator token via env `WAQI_API_KEY` (procedure in assessment); NOT pm25-concentration ground truth via this adapter — concentration labels need Data Platform raw-concentration delivery or another source.

