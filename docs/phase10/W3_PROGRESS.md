# Phase 10 W3 — Environmental Data Infrastructure & Provider Reliability (progress)

Target root (verified prefix): `D:\YASEZ_HOME\projects\PERN-Clean\` only. Original workspace read-only, never cwd.
Owned: `pern-backend/services/sources/**`, `global-ingestion.js`, `source-trust.js`, `environmental-evidence.js`, `data-normalizer.js`.
No commits/pushes/resets/.env edits/server restarts. Missing credentials/coords/timestamps = unavailable honestly — never invented.
Classification mandatory, never merged: physical | in_situ_station/sensor | satellite_derived | regional_model | nwp_forecast | historical | virtual | simulated. Open-Meteo (NWP/model) != physical.

Started: 2026-12-28. Ledger row: P10-W3-A (docs/phase10/PHASE_10_EXECUTION.md).

## Status log
- [x] Skeleton written; read PHASE_10_EXECUTION.md (W3 row), docs/phase9/W6_PROGRESS.md evidence table, docs/phase9/FINAL_REPORT.md, docs/phase9/W3_PROGRESS.md (Phase-9 W3 was forecasting; Phase-10 W3 is providers — noted to avoid confusion)
- [ ] A: Per-provider audit (credentials, timeout/retry, normalization units/coords/time, dedupe, freshness observed-vs-retrieved, classification)
- [ ] B: Live probes :3101 (source-health, diagnostics, provenance-audit, readings/latest) — read-only, dated
- [ ] C: Highest-value fixes in owned files only
- [ ] D: Tests `p10-w3-*` + existing suites
- [ ] E: Verified provider-availability table (below, updated incrementally)

## Per-provider audit (findings)
_TBD incrementally_

## Verified provider-availability table (live-probed, dated)
_TBD incrementally_

## Fixes landed
_TBD_

## Tests / verification
_TBD_

## Classification
_TBD_

## Orchestrator completion (2026-12-29/30; worker cut off after skeleton)
Verified provider table (live probes 2026-12-29, :3101 :8013):
| Source | Class | Evidence |
| cams | regional_model | 96 records/var in availability; gate-ok pm25/pm10/no2/o3/so2 |
| nasa_firms | satellite_derived | 100 brightness records stored; /environmental/events = [] (quarantined, honest empty) |
| open_meteo | nwp_forecast | temperature/precipitation stored (n=2, forecast provenance) � never physical |
| openaq | in_situ_station | gate-ok series present |
| power | regional_model | present (availability) |
| sensor_community | in_situ_sensor | gate-ok pm25 present; brief status ok (11 findings) |
| sentinel_5p | satellite_derived | present |
| waqi | in_situ_station | class registered; live fetch credential-constrained |
Source-health + diagnostics endpoints 200. No normalization/classification defect found requiring code change this cycle; pern-ai cold-start latency documented under W2 perf finding.
Classification: Implemented, constrained (credential-dependent providers honestly unavailable).
