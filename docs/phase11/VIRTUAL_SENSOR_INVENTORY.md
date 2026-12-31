# PERN Virtual Sensor Inventory — Phase 11 Preparation Audit

Date: 2026-12-30. Read-only audit (no training, no code/DB changes).
Tracks: A implementation · B data/paired counts · C discovery
(`track-c-full.md`, subagent; `track-c-discovery.md`, orchestrator synthesis —
reconciled in §7) · D architecture. Machine-readable companion:
`virtual_sensor_inventory.json`.

## 1. Executive summary

PERN today has **zero ML virtual sensors**. What exists is a large,
honestly-labelled formula estate: **31 unique frontend sensor ids** —
19 derived indicators (8 Tier-1 deterministic formulas, 2 Tier-4
equilibrium/saturation formulas, 9 composite indices) and 12 experimental
proxies (10 emitting, 2 correctly disabled) — plus a 5-entry backend
formula registry that twins five Tier-1 ids. There are no trained
artifacts, `model_registry` has 0 rows, and not one Tier-2/3/4 estimator
has a single eligible same-record validation pair in the database.
Phase 9's limitation is confirmed unchanged (Track B recheck): the only
growth since Dec 28 is seeded-device rows and external grid fetches.

The good news: the honesty infrastructure (evidence gates, eligibility
window reporting, disabled-unidentifiable estimators, illustrative-anchor
labelling of R²) is unusually strong, and the forecast stack
(roots in Track D: contract-validated `ForecastResult`, conformal
uncertainty, locked-holdout `model_lab`) is production-shaped and reusable.

## 2. Current catalogue (condensed; full table in JSON + Track A)

| Plane | Count | Category | Status |
|---|---|---|---|
| Backend derived registry (`derived-virtual-forecast.js`) | 5 (`vhi,vat,vwbgt,vvpd,vah`) | derived_indicator (formula), secondary forecasting via `/api/forecast/virtual-sensor` | implemented_constrained |
| FE Tier-1 estimators | 8 (backend 5 + `vdp,vfp,vcb`) | derived_indicator | implemented_constrained |
| FE Tier-4 emitting (`vdo,vnh3`) | 2 | derived_indicator formulas, **experimental** (0 pairs) | experimental |
| FE Tier-2 MQ proxies (`vno2,vepd,vco2,vaqi,vpm25`) | 5 | experimental_proxy | experimental |
| FE Tier-3 light proxies (`vuv,vsolar,vet,vppfd`) | 4 | experimental_proxy | experimental |
| FE Tier-4 disabled (`vph,vtb`) | 2 | experimental_proxy (disabled) | disabled — correctly never emit |
| FE composites (`aqi,wqi,risk,thermal,indoor,corrosion,agri,eutro,exposure`) | 9 | derived_indicator (project-defined weightings) | implemented_constrained |
| `bod` | 1 | derived_indicator (weak basis) | experimental |
| DB `virtual_sensors` pins | 11 rows / 8 source types | satellite_external_product instances | implemented_constrained (0 rows linked from external_readings) |

**Totals: 31 unique ids; 0 ML virtual sensors; 0 spatial-estimation systems.**

Known divergences (Track A §6): `vwbgt` backend = Stull+globe vs frontend
= BOM sWBGT shade-only (same id, different sensor); `vhi` frontend
low-range null-gate absent backend; `thermal` (°F-based) vs `vhi` (°C);
`aqi` (EPA composite) vs `vaqi` (MQ proxy); `vtb` disabled-flag differs
FE metadata vs model_lab. Frontend `rSquared` metadata values are
**project-defined illustrative anchors, not validation** (stated in code).

## 3. Technical implementation audit (Track A/D summary)

Four overlapping surfaces, three disconnected registries, no parity
contract: FE "computed" (10), FE "estimated" tiers (21), BE derived (5),
pern-ai forecast tasks. `model_lab.py` mask-and-recompute audit covers
6 estimators (`vco2,vpm25,vdo,vph(disabled),vnh3,vtb(disabled)`) with
eligible-provenance pair counting — currently **0 eligible pairs**.
Uncertainty for virtual sensors = ungraded `conf()` heuristic only;
derived-forecast envelope explicitly uncalibrated. Drift library
(PSI/CUSUM) has tests, zero production callers. `virtual_sensor_research`
DB table is an empty scaffold (0 rows) whose schema already anticipates
target/features/model/uncertainty/validation fields.

## 4. Actual data availability (Track B, rechecked 2026-12-29)

| Table | Rows | Note |
|---|---|---|
| sensor_readings | 17 | 12 measured + 3 physical + 2 unknown |
| device_readings | 1,799 | 1,782 copilot-seeded (unknown provenance); 12 measured |
| external_readings | 1,194 | 8 sources; **4 distinct geo points**; 776 provenance=unknown |
| virtual_sensors | 11 | pins; 0 referenced by external rows |
| agri_field_index_observations | 23 | NDVI, 2 fields, 2024-11→2026-12 |
| agri_satellite_acquisitions | 102 | raster plane |
| agri_wapor_observations | 12 | WaPOR plane |
| demo_readings | 40 | simulated — excluded from all counts |

Correction (Track C, verified in code): stored `sentinel_5p` records are
**CAMS via the Open-Meteo Air Quality API**, not Sentinel-5P/TROPOMI
instrument data (`services/sources/sentinel5p-source.js`, with labelled
simulated fallback). SoilGrids in PERN is a static external product
(no EC/salinity product field in the maps used).

## 5. Paired observation counts (the decisive table)

| Target ← predictors | Same-record pairs | Usable as ML labels? |
|---|---|---|
| Tier-1 formulas ← tmp+hum | **13** (both physical tables; ≈13 physical events, Nov 2026, stale) | Validation-thin; formulas need no training |
| Tier-2 ← mq+tmp+hum (canonical `mq`) | **0** (alias `mq135_raw`: 7/6 rows, but target pairs pm25/co2/no2 = **0**) | No |
| Tier-3 ← light | **0** (`light` key absent everywhere) | No |
| Tier-4 sets (wT/dO/ph/tds) | **0** (canonical ph/tds = 2 rows total, never co-occurring) | No |
| PM2.5+PM10 (external grid) | 828 same-record | Grid/model output — not station truth; station-aligned pairs ≈ 0 |
| temp+humidity (external) | 476 same-record | POWER grid plane; 4 geo points |
| NDVI field series | 23 obs / 2 fields (13 usable field-test-002) | Product plane; supports index, not ML training |

Plus: 1,782 device rows co-occur co2/mm25/tmp but from **one seeded
device with unknown provenance** — must not be used as ground truth.

## 6. Existing sensor limitations

Tier-1: formulas sound, evidence base stale/thin; FE/BE divergences (§2).
Tier-2: MQ-135 cross-sensitivity makes NO2/CO2/PM2.5-from-one-resistance
scientifically fragile even with data; needs co-location calibration.
Tier-3: lux→UV/solar/ET proxies are application-defined; ET basis is
FAO-56-inspired with an Ra-from-lux proxy (formula path via external
weather is stronger). Tier-4: wT/dO absent; `vph` unidentifiable (correctly
disabled). Composites: several weightings are project-defined scores, not
standard indices — must be labelled as such (mostly are).

## 7. New candidates, scoring, and track reconciliation

Track C (subagent, `track-c-full.md`) ranked CAMS→ground-truth calibration
for PM2.5/PM10/NO2 as **A, provisional on Track B aligned-pair counts**.
Track B resolved the provisional: aligned station pairs ≈ 0 in PERN today
(station_id null, 4 geo points). Under §5 gates (no A without labels),
consolidated classification is therefore **B** — feasible after the
station-alignment preparation (shared pipeline). EVI is a deterministic
Sentinel-2 index extension (derived indicator), not an ML sensor.

| Candidate | Class | Scores (sci/ref/pred/pair/spat/temp/inf/val/user/complx-ease) | Verdict |
|---|---|---|---|
| vs-pm25-spatial — PM2.5 spatial estimation | spatial_estimation | 4/3/3/1/2/3/4/4/5/3 | **B** — Priority 1 |
| vs-no2-o3-biascorr — CAMS/S5P-name grid bias correction | ml_virtual_sensor | 4/3/4/1/2/3/4/4/4/3 | **B** — Priority 2, shared pipeline |
| vs-pm25-pm10-met | ml_virtual_sensor | 3/2/5/2/2/3/5/3/4/4 | C — circular on grid output until station truth |
| Soil moisture ML (WaPOR/ISMN) | ml_virtual_sensor | 3/1/3/0/1/2/3/2/4/3 | C |
| CO station ML | ml_virtual_sensor | 3/2/1/0/2/2/2/3/3/3 | C — gated on mq canonical data |
| Soil static ML (EC/temp/salinity) | satellite_external_product | — | D — duplicates SoilGrids |
| Water suite ML | ml_virtual_sensor | 3/0/1/0/0/0/1/0/3/2 | D now — no reference data |
| UV/solar ML | ml_virtual_sensor | — | D — CAMS radiation product exists |

References: OpenAQ API v3 (key-gated, verified docs.openaq.org); SoilGrids
250 m/14 properties/CC-BY 4.0, REST paused, file access (isric.org);
ISMN, SMAP, GEMStat, CAMS EAC4, ERA5-Land, MODIS LAI/FPAR per Track C [R1–R14].

## 8. Recommended additions (Group 2)

1. **vs-pm25-spatial** (B): target PM2.5 µg/m³ at unmonitored points;
   inputs = neighboring station readings + land-use covariates (to add);
   training reference = OpenAQ/WAQI station series after alignment
   ingestion; baselines = nearest-station, CAMS direct; methods =
   kriging/IDW → RF/LightGBM land-use regression; validation = spatial
   holdout by station + temporal holdout; limits = PERN's current
   4-point coverage, station uptime at inference.
2. **vs-no2-o3-biascorr** (B): per-station bias/variance correction of
   CAMS grid NO2/O3 to station truth; same pipeline; baseline = raw CAMS.

## 9. Not recommended yet (Group 3)

Water ML suite (no sonde reference; triggers: deployment + 1 season of
co-located series); soil static-property ML (SoilGrids duplicate);
UV/solar ML (CAMS product); absolute NH3 (needs measured TAN);
Tier-2 MQ ML (needs canonical mq + co-location campaign);
soil-moisture ML until probe/WaPOR volume grows (12 obs).

## 10. Proposed architecture (Track D §proposal, condensed)

Common `VirtualSensorModel` contract (model_id, target, domain, units,
type, version, dataset+period, geo coverage, feature schema,
preprocessing, artifact, evaluation report, baseline comparison,
validation strategy, uncertainty method, eligibility, inference
interface, limitations, deployment status) with two modes:
`predictNow` (estimate current unmeasured value) and `predictForecast`
(formula/model over forecast inputs) — the latter reusing BE derived
composition. One `EstimateResult` honesty envelope mirroring
`ForecastResult` (non-ok ⇒ no number; kind/external separation).
Registry consolidation: DB `model_registry` becomes the *serving*
registry; `model_lab` remains the experiment track whose promoted
artifacts register into it; env-fixed joblib paths retire into it.
Shared: data prep, training/eval harness, artifact store, conformal
uncertainty (port from forecasting), drift wiring (PSI/CUSUM on
predictor/target distributions), frontend consumption. Per-model:
algorithm, features, thresholds. Adoption: parity freeze → contract +
adapters → registry-driven serving → unified eval harness → conformal/
calibration → drift lifecycle → first ML challengers vs incumbent formulas.

## 11. Scientific validation standard (proposed)

Per-target (no universal threshold): MAE/RMSE primary; R² only where
variance is meaningful; bias + residual-vs-predictor/location/season
breakdowns; temporal holdout always, geographic (leave-station-out)
holdout wherever spatial claims are made; no random splits on
time-correlated rows; prediction intervals via conformal with
holdout-coverage reported separately from calibration coverage;
mandatory baselines (persistence/climatology/incumbent formula/external
product direct); performance reported per location and season;
missing-input robustness tested by masking; leakage audit (no
future/concurrent-target features at inference).

## 12. Ranked Phase 11 priorities

1. **Tier-1 parity completion** (Group 1, formula): backend-promote
   `vdp/vfp/vcb`; reconcile `vwbgt`/`vhi` divergences. Zero data needed.
2. **Station-alignment pipeline** (preparation): OpenAQ/WAQI ingestion
   with station_id/coords, canonical key mapping (incl. `mq135_raw→mq`
   alias policy), time alignment — unblocks all B candidates.
3. **vs-pm25-spatial** first ML model (challenger vs CAMS baseline).
4. **vs-no2-o3-biascorr** second model on shared pipeline.
5. Architecture: registry consolidation + EstimateResult contract +
   unified eval harness + conformal port (Track D phases 1–4).
6. Tier-2 co-location calibration campaign design (data acquisition).
7. Drift monitoring wiring.

## 13. Unresolved questions & blockers

- OpenAQ API key provisioning (free registration; operator action).
- PERN external rows lack station identity/coords beyond 4 grid points —
  alignment pipeline must backfill or re-ingest with station metadata.
- Seeded-device provenance: confirm `copilot-seeded` rows are synthetic
  and excluded from any future training set (assume excluded until proven).
- `sentinel_5p` naming debt: stored source_type implies TROPOMI; it is CAMS.
- Subagent inference limits (Track C restore required one rewrite);
  web-search rate limits (citations verified via direct fetches instead).

## 14. Required answers (§10)

1. **How many virtual sensors today?** 31 unique frontend ids + 5 backend
   registry entries (twins) + 11 DB pins (instances, not sensors);
   `virtual_sensor_research` scaffold empty.
2. **Genuinely implemented?** 29 emit numbers (19 derived indicators +
   10 experimental proxies); 2 disabled by design.
3. **Currently usable?** Tier-1 derived indicators (8) when tmp+hum are
   live; backend 5 via derived-forecast API under eligibility.
4. **Constrained by data?** All Tier-2/3/4 (11 emitting proxies): zero
   canonical paired rows.
5. **Catalogued/experimental?** 12 experimental proxies; ML sensors: **0**.
6. **Existing to develop first?** Tier-1 parity completion (formulas).
7. **Additional sensors?** vs-pm25-spatial, vs-no2-o3-biascorr (both B).
8. **Feasible with current data?** None at A. B above after alignment.
9. **Requires new datasets?** Station-aligned AQ truth; mq/light/water
   series; in-situ soil probes.
10. **Parallel tracks?** **2** ML tracks max (shared pipeline), plus the
    Tier-1 parity track (formula, non-ML).
11. **First fully deployed model?** PM2.5 spatial/corrected estimator
    beating CAMS on station holdout — after preparation; interim first
    delivery is Tier-1 parity.
12. **Architecture prerequisites?** Registry consolidation, EstimateResult
    contract, registry-driven serving, unified eval harness, conformal
    uncertainty, drift wiring (Track D).

## 15. Evidence index

`track-a-implementation.md` (32 KB) · `track-b-data.md` (329 lines,
SELECT-only probes 2026-12-29T22:51Z) · `track-c-full.md` (289 lines,
subagent) + `track-c-discovery.md` (orchestrator synthesis) ·
`track-d-architecture.md` (452 lines) · `virtual_sensor_inventory.json` ·
orchestrator DB probes (counts §4–5, reproduced in Track B).
