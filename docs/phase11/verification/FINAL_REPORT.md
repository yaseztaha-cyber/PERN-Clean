# Phase 11 Stage 3 — Final Report: ML Portfolio & Egyptian Data Expansion

Date: 2026-12-30. Repo `D:\YASEZ_HOME\projects\PERN-Clean`, branch `main`
@ `4757804` (unchanged HEAD; 220 uncommitted entries, **0 staged**, no
commit/push). Original workspace `workspace-019f7d50-…` verified
**untouched by Phase 11**: HEAD `4635819`, 135 entries (its own
pre-existing modifications — Phase 11 never wrote there).

## 1. Eight-worker contributions (actual)

| W | Assignment | Outcome |
|---|---|---|
| W1 | Portfolio architect | **Complete:** 13 selected + 6 rejected, JSON valid, 31-id five-way review |
| W2 | Egypt source catalogue | **Complete:** 929-line verified catalogue (EEAA 120 stations/no API; AERONET 5 sites incl. active Cairo_EMA_2; ISD 87 stations; water institutions) |
| W3 | Historical predictors | **Complete:** read-only probe script + 37 KB doc; live PASS for exact 2025 window (744 h × 11 vars) |
| W4 | Station architecture | **Complete:** 84 KB; 0005 long-format observation proposal, domain alignment, dataset versioning, registry wiring plan |
| W5 | Atmospheric tracks | **Complete:** 6 model folders, 5 Arena prompts, per-target gates; unit-audit flag |
| W6 | Land/radiation tracks | **Complete (orchestrator-verified):** soil-moisture/soil-temp/irradiance full + prompts; ET formula-first spec; soil-ec/uv/ppfd rejection records |
| W7 | Water tracks | **Cut off by overload; completed by orchestrator:** water-temp/DO/turbidity specs+readiness + consolidated rejections; no prompts (no labels) |
| W8 | Serving architecture | **Complete:** 106 KB; registry reconciliation risk, bundle/route/frontend design, M0–M5 plan |

## 2–6. Portfolio result

**13 selected (≤17 cap): 0 class A · 4 B · 9 C; 6 rejected (D).**
Existing estate: 31 ids = 11 formulas + 9 composites + 11 proxies
(2 disabled); **0 ML models, 0 registry rows**.

| Model ID | Target (unit) | Type | Class | Eligible samples / locations | Arena | Validation | Deployment |
|---|---|---|---|---:|---|---|---|
| pm25-spatial | PM2.5 µg/m³ unmonitored point | spatial_estimation | B | 0 eligible pairs; 717 labels/1 station (window mismatch) | Prompt ready; **not launched** (gate fail) | Blocked | NOT_STARTED |
| pm10-spatial | PM10 µg/m³ | spatial_estimation | B† | 0 A/B labels; 29 timed Class-C SC rows | Prompt ready; blocked | Blocked | NOT_STARTED |
| no2-biascorr | NO2 µg/m³/ppb grid correction | grid_bias_correction | B | 0 station labels / 0 pairs | Prompt ready; blocked | Blocked | NOT_STARTED |
| o3-biascorr | O3 µg/m³ grid correction | grid_bias_correction | B | 0 labels | Prompt ready; blocked | Blocked | NOT_STARTED |
| co-est | CO grid correction | grid_bias_correction | C | 0 labels (CO absent from cams adapter) | Prompt ready; blocked | Blocked | NOT_STARTED |
| so2-est | SO2 grid correction | grid_bias_correction | C | 0 labels; 96 raw cams rows only | Brief only; prompt skipped (screening) | Blocked | NOT_STARTED |
| soil-moisture | m³/m³ | regression/grid-corr | C | 0 in-situ; WaPOR SM is model product (12 rows) | Prompt ready; research-only | Blocked | NOT_STARTED |
| soil-temp | °C | regression | C | 0 labels | Prompt ready; research-only | Blocked | NOT_STARTED |
| solar-irradiance | W/m² | grid correction | C | 0 pyranometer labels; AERONET/CAMS reference path | Prompt ready; research-only | Blocked | NOT_STARTED |
| et-ml | actual ET (not ET0) | regression | C | 0 flux/lysimeter labels | None (formula-first) | Blocked | NOT_STARTED |
| water-temp | °C | regression | C | 0 wT rows | None | Blocked | NOT_STARTED |
| do | mg/L concentration | regression | C | 0 dO rows (vdo = saturation formula only) | None | Blocked | NOT_STARTED |
| turbidity | NTU/FNU | regression/optical | C | 0 rows (vtb disabled) | None | Blocked | NOT_STARTED |

**Rejected (D):** pH (non-identifiable; `vph` stays disabled), water EC,
nitrate, soil EC (SoilGrids reformatting), UV-ML and PPFD-ML (deterministic
spectral derivatives of irradiance). Composite-score ML, MQ-proxy ML
without co-located labels, grid-relay/reformatting as ML, model→model
distillation, reviving disabled estimators, and synthetic/seeded labels are
banned portfolio-wide.

## 7–9. Egypt expansion, stations, datasets

- **Air:** OpenAQ key live; 4 Egypt PM2.5 stations (2 AirNow A,
  2 AirGradient C); 717 historical AirNow labels (Cairo #1621200,
  2025-02→03). WAQI token absent (IAQI ≠ concentration). SC Cairo bbox 0.
  EEAA 120-station network exists but no public API (formal request to
  eeaa@moenv.gov.eg).
- **Radiation/met:** AERONET **Cairo_EMA_2 active** (5,260 daily rows
  since 2010) — strongest future radiation/aerosol reference; NOAA ISD
  87 Egyptian stations (keyless hourly met).
- **Soil/water:** ISMN 0 Egypt networks; SoilGrids static only; WaPOR v3
  CC-BY; Egyptian water data closed (NWQM/MWRI; ~20 sondes per vendor
  case, no open feed); GEMStat form-gated.
- **Historical predictors:** Open-Meteo AQ + archive APIs serve the exact
  2025 window (744 h × PM2.5/PM10/NO2/O3/CO/SO2 + T/RH/precip/wind),
  verified by `probe-historical-aq.js` PASS. Temporal alignment is
  therefore removable by a future backfill; **spatial coverage (1 station
  vs 20) remains the binding gate**.
- **Datasets:** Stage-1 immutable 2-pair manifest preserved; Stage-2 v2
  manifests (PM2.5 2 raw/0 eligible; NO2/O3 empty) preserved; Stage 3
  added no new aligned dataset (no backfill authorized in this stage).

## 10–13. Arena / artifacts / validation / registry

- **8 Arena prompts** prepared for the tracks with a plausible data path;
  **zero Arena experiments launched** because every target's own
  readiness gate failed. No model artifacts, checksums, or cards exist.
- `model_registry` remains **0 rows**; `environmental_stations` 0 rows
  (migration 0004 tables + 19 mappings present; writer wiring is Stage 4).
- W8 found two conflicting registry state machines — reconciliation is a
  prerequisite before promotion.

## 14–16. Deployment / frontend / quality

- **No model deployed, integrated, or shown as a prediction.** The
  existing frontend continues to show only formula/composite/experimental
  estimators with their labels; Stage 3 changed no frontend code. The
  planned unified "Model Intelligence" tab is specified in W8's
  architecture doc (not built).
- Data-quality limitations unchanged: unknown-provenance legacy rows,
  missing averaging-period metadata, 4 geo points in grid plane,
  retention purge keyed on ingestion `timestamp` (backfill must stamp
  retrieval time and keep model hour in `observed_at`).

## 17–18. Tests & verification (fresh, this session)

Backend **1576/1576 (103 files)** · Frontend **300/300 (29 files)** +
`tsc --noEmit` 0 · pern-ai **331 passed**. Stage 3 added one read-only
script (`node --check` 0, live PASS) and documentation only; Stage-2
browser journey (DataSources + VirtualSensors, 0 pageerrors) remains the
latest UI evidence. Artifact/JSON checks in
`MODEL_PORTFOLIO_VERIFICATION.md`.

## 19. Blocked models & missing data

All 13 blocked at `DATA_INSUFFICIENT`. Cross-cutting unlocks, in order:

1. **Historical predictor backfill** for the 2025 label window (probe
   proven; implement with retrieval-time `timestamp` stamping) → up to
   ~717 PM2.5 pairs from 1 station (enables single-station temporal/
   bias-correction research, **not** the spatial gate).
2. **Station coverage:** WAQI token + concentration (not IAQI) mapping,
   formal EEAA data request, or approved scope expansion; target ≥20
   qualifying stations for spatial models; ≥10 × 20 times for bias-corr.
3. **Wire `environmental_stations`** into ingestion (W4 plan,
   `global-ingestion.js:~407`).
4. **Domain reference acquisition:** AERONET (radiation), ISD (met),
   ISMN/SMAP (soil), GEMStat/NWQM (water), flux towers (ET).
5. **Registry reconciliation + 0005 observation schema** before any
   artifact promotion.

## 20. Remaining work / final decision

Stage 3's mandate was a portfolio + parallel advancement + Egypt
expansion, explicitly **not** 17 deployments. Delivered: a screened,
honestly-statused 13-model portfolio with per-model specs, readiness
reports and Arena assignments; a verified Egyptian source map; a proven
historical-predictor path; and a serving architecture. **No model is
trained, validated, integrated or deployed, and none should be claimed
so.** The first model eligible for Arena remains `pm25-spatial`, but only
after the spatial gate is met; the fastest *scientific* win is a
single-station PM2.5/CAMS bias-correction study on the 717 historical
labels once predictors are backfilled — tracked as `no2/pm25`
bias-correction research, distinct from the spatial estimator.

**Completion decision:** Stage 3 **ACCEPTED for research/planning/data
expansion**; Milestone C (first ML model) remains **BLOCKED BY DATA**;
Milestones D/E remain blocked/pending as recorded in the Stage-2 report.
