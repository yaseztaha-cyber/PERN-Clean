# Phase 11 Stage 4 — Model Results Matrix

All counts are real and traceable to Stage 2–4 manifests/probes. No model
was trained on synthetic data; no blocked target was marked experimental.

| Model / track | Data status | Arena status | Experiment actually run | Validation | Artifact | PERN integration |
|---|---|---|---|---|---|---|
| **pm25-cairo-temporal-bias-study** (exploratory, non-portfolio) | **READY → 717/717 aligned pairs, 1 station, 2025-02→03** | Not Arena — run locally by orchestrator | **YES** (`pern-ai/experiments/pm25_cairo_temporal/run_study.py`) | Chronological 70/30 (501/216 h); raw CAMS vs mean-bias vs Ridge vs RF | None (study only; not promoted) | None (by design) |
| pm25-spatial | BLOCKED: 1 qualifying station vs ≥20; 717 labels but single point | Prompt ready (`PM25_SPATIAL.md`), not launched | No spatial experiment | Gate 500 pairs/20 stations unmet | None | None |
| pm10-spatial | BLOCKED: 0 A/B labels (33 timed Class-C SC rows) | Prompt ready, not launched | No | Gate unmet | None | None |
| no2-biascorr | BLOCKED: 0 station labels; 95 trusted grid rows; ppb/µg-m³ unit audit open | Prompt ready, not launched | No | Proposed 10 stations × 20 times | None | None |
| o3-biascorr | BLOCKED: 0 labels; day/night + MDA8 protocol pending | Prompt ready, not launched | No | Same + diurnal | None | None |
| co-est | BLOCKED: 0 labels; CO≠CO₂; backfill allow-list excludes CO | Prompt ready, not launched | No | Same | None | None |
| so2-est | BLOCKED + screening-rejected as ML track (plume physics, 0 labels) | No prompt (by design) | No | — | None | None |
| soil-moisture | BLOCKED Egypt: 0 in-situ; WaPOR RSM 4 rows fraction/unit caveat; model products not truth | Research prompt exists (non-Egypt analogs) | No | Field-held-out design only | None | None |
| soil-temp | BLOCKED: 0 labels; Open-Meteo soil T is model product | Research prompt exists | No | — | None | None |
| solar-irradiance | BLOCKED Egypt: 0 pyranometer labels; 0 BSRN; AERONET = AOD features only | Research prompt exists | No (design ready) | MOS ladder pre-registered | None | None |
| et-ml | BLOCKED: 0 flux/lysimeter labels; formula-first (FAO-56/Hargreaves) | None (intentional) | No | — | None | None |
| water-temp / do / turbidity | BLOCKED: 0 canonical water rows; metadata plane unbuilt | None | No | LOWO design only | None | None |

## Cairo temporal study — actual metrics (test n=216 h, last 30% chronologically)

| Approach | MAE | RMSE | Bias | R² |
|---|---:|---:|---:|---:|
| Raw CAMS PM2.5 | 16.547 | 24.428 | −14.459 | −0.149 |
| Mean-bias corrected (train shift +? computed on train) | 15.558 | 19.887 | +2.803 | 0.239 |
| Ridge (standardized, α=1) | 16.203 | 21.169 | +2.687 | 0.137 |
| Random forest (400 trees, leaf 3, depth 12, seed 42) | **13.866** | 20.604 | −3.342 | 0.183 |

Interpretation: CAMS substantially under-predicts Cairo PM2.5 in this
window. Every correction improves MAE/RMSE; the simple mean-bias correction
wins RMSE/R² while RF wins MAE. Test window is only ~9 days (216 h) and one
season — evidence for a local time-dependent bias, **not** spatial skill.
Full diagnostics: `experiments/pm25-cairo-temporal-bias-study/results.json`.
