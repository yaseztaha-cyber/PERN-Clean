# Phase 11 Stage 3 — Model Portfolio Verification

Date: 2026-12-30. Orchestrator independent verification of worker outputs.

## Artifact inventory (on disk, counted)

- `model_portfolio/MASTER_MODEL_PORTFOLIO.md` + `model_portfolio.json`
  (JSON parses; **13 selected**, **6 rejected**, 31-id review, 9 watchlist,
  6 cross-cutting bans).
- `model_portfolio/models/`: **16 directories / 38 files** — 13 selected
  tracks with spec/readiness/brief as applicable, plus rejection records
  for `soil-ec`, `uv`, `ppfd`; W7 water rejections consolidated in
  `WATER_REJECTIONS.md`.
- `arena/prompts/`: **8 prompts** — PM25_SPATIAL, PM10_SPATIAL,
  NO2_BIASCORR, O3_BIASCORR, CO_EST, SOIL_MOISTURE, SOIL_TEMP,
  SOLAR_IRRADIANCE. No prompt for SO2 (screening rejection), ET
  (formula-first), water tracks (no labels), UV/PPFD (deterministic
  spectral derivatives).
- `data/egypt/`: `EGYPT_DATA_SOURCE_CATALOGUE.md` (W2),
  `HISTORICAL_PREDICTOR_EXPANSION.md` (W3, 37 KB),
  `STATION_DATA_ARCHITECTURE.md` (W4, 84 KB).
- `architecture/MULTI_MODEL_SERVING_ARCHITECTURE.md` (W8, 106 KB).
- New code: exactly one file — `pern-backend/scripts/probe-historical-aq.js`
  (read-only GET probe; `node --check` 0; orchestrator ran it: **PASS**,
  744 h × 6 AQ pollutants + 5 met vars, exact chunked merge).

## Consistency checks

1. **Status honesty:** every selected model in JSON is
   `DATA_INSUFFICIENT / NOT_STARTED / NOT_STARTED`; no artifact, checksum,
   or deployed model is claimed anywhere. `model_registry` rows = 0
   (Stage-2 direct count; no Stage-3 DB writes).
2. **Data counts reconciled:** W5's read-only probe counted 1,923
   `external_readings` (1,917 at Stage-2 final + live-ingestion drift:
   SC 296→299, POWER 258→261). The 717 Class-A OpenAQ labels remain one
   station (1621200), 2025-02-02→03-04; grid predictors remain
   2026-11→12; temporal overlap = 0 before historical backfill.
3. **Gate reconciliation (orchestrator decision):** the mandated
   **500 eligible pairs / 20 stations** gate applies to the PM2.5 spatial
   model (and PM10 analog). W5's proposed bias-correction gate
   **≥10 stations × ≥20 paired times/station (≥200 pairs)** is accepted
   as the target-specific gate for `no2-biascorr`, `o3-biascorr`,
   `co-est`, `so2-est` — it is a different task (grid correction at
   monitored sites), not a relaxation of the spatial gate. The portfolio
   JSON's uniform 500/20 text should be read with this per-type rule;
   no JSON edit was required because its `validation` field already
   defers to per-model briefs.
4. **Unit audit open:** NO2/O3 manifests use `ppb` while stored CAMS/OM
   leaves are `µg/m³`; CO/SO2 OpenAQ units may be ppm/ppb. Every
   atmospheric brief makes the T/P molar-conversion audit a precondition
   — tracked, not silently converted.
5. **No code-regression surface:** Stage 3 workers were docs-only except
   the new probe script (not imported by the app or tests).

## Fresh regression (orchestrator, 2026-12-30)

- Backend `npm test`: **1576/1576 (103 files)** exit 0.
- Frontend `npm test`: **300/300 (29 files)** exit 0; `tsc --noEmit` exit 0.
- pern-ai pytest: **331 passed**.
- Production build: unchanged from Stage 2 green (no frontend code changed
  in Stage 3).
- Original workspace: 135 entries @ `4635819` — its own pre-existing
  modifications; no Stage-3 process wrote there. Clean repo: 220 entries,
  0 staged, HEAD `4757804`; no commit/push.

## Artifact security

No model artifact was produced, so no serialized executable was loaded.
W8's architecture correctly mandates hash-pinned, reviewed bundles,
preferred ONNX/skops over joblib, and no auto-load from `model_lab`.
A newly documented risk: **two incompatible status machines already
write `model_registry`** (`research-engine.js` candidate/champion vs the
unwired 7-state `model-registry-service.js`); reconciliation is a
Stage-4 prerequisite before any promotion.

## Late W6 evidence (orchestrator-appended after worker completion)

- **POWER quality trap:** of 261 POWER rows, 218/220 dated rows are `-999`
  fill markers; only ~41 carry real values. Future feature work must filter
  fill values and re-fetch — raw row counts overstate usable met data.
- **WaPOR scale caveat:** RSM values 0.487–0.603 are stored with unit `%`
  but are fraction-like; scale/offset must be verified before use. WaPOR
  RSM/AETI and Open-Meteo soil θ/T are model products — predictors only,
  never ground truth for measured-soil claims.
- **Zero radiation/soil keys:** no light/lux/UV/PAR/radiation/soil-moisture/
  EC/flux keys across ~1,923 external + 1,903 device + 17 sensor rows.
- **Radiation path:** the one defensible radiation ML track is GHI
  bias-correction vs BSRN-class pyranometers; AERONET Cairo_EMA_2 supplies
  aerosol features, not GHI truth (Egypt has 0 BSRN stations). UV/PPFD stay
  deterministic/external.
- W6's three Arena prompts (SOIL_MOISTURE, SOIL_TEMP, SOLAR_IRRADIANCE) are
  explicitly non-Egypt research-only with transferability limits.

## Verdict

Stage 3's Definition of Done for the **portfolio/research/data-expansion**
workstreams is met: full catalogue screened, ≤17 targets selected with
individual specs/readiness/Arena assignments, Egypt source expansion
verified, historical-predictor path proven, serving architecture defined.
The **model-development/deployment** workstreams are honestly blocked by
data: zero models trained, validated, integrated, or deployed — which the
prompt explicitly permits when feasibility gates fail.
