# Phase 11 Track A — Virtual Sensor Implementation Inventory (READ-ONLY audit)

Date: 2026-12-30. Scope: `D:\YASEZ_HOME\projects\PERN-Clean\` only; original
workspace untouched. No code edits, training, or DB writes in this track.
Sources read in full: `docs/phase10/FINAL_REPORT.md`,
`docs/phase9/W2_PROGRESS.md`, backend registry/route/forecast/satellite/
research code, frontend estimator/computed/unified libs and pages, DB DDL,
pern-ai audit/task code, and the tests named in §7.

## 0. Headline finding: three planes, one shared vocabulary, zero ML sensors

The word "virtual sensor" denotes **three disjoint planes** that must not be
conflated (already warned in Phase 9 W2 §1.5):

| Plane | What it is | Count | Persistence |
|---|---|---|---|
| **A. Backend formula registry** | 5 hard-coded JS formulas in `pern-backend/services/derived-virtual-forecast.js` (`VIRTUAL_SENSOR_REGISTRY`, all `category:'A'`) | 5 ids | None — code only; no rows, no artifact |
| **B. Frontend estimators** | 21 formula/proxy functions in `pern-frontend/src/lib/virtual-sensor-estimators/{tier1..4}.ts`, re-exported by `virtual-sensor-estimators.ts` | 21 ids (19 emit; `vph`,`vtb` disabled → always `null`) | None — client-side only |
| **C. Frontend computed composites** | 10 score formulas in `pern-frontend/src/lib/virtual-sensors.ts` (`computeDynamicVirtualSensors`) | 10 ids | None — client-side only, via `data-provider` |
| **D. Satellite/external pins** | `virtual_sensors` DB table rows + in-memory `SatelliteEngine` pins (`pern-backend/services/satellite-engine.js`, `routes/global-v3.js`) | 9–11 DB rows (see §5); unbounded in-memory pin instances | DB table + in-memory `Map` |
| **E. Research framework** | Generic eligibility checker + type labels (`services/research-engine.js:505ff`, `routes/research.js:138ff`) | 3 type labels, 0 sensor instances | Schema table `virtual_sensor_research` exists; **no writers found** (grep: DDL only) |

**Overlaps / counting.** Planes A∩B share 5 ids (`vhi,vat,vwbgt,vvpd,vah`) but
not always the same formula (§6). B∪C = 31 unique ids (matches
`auditSummary()` in `virtual-sensor-estimators/status.ts`: 21 estimators +
10 composites). A adds **no** new id. D adds **no** sensor-type id (instances
keyed by `vs_s5p_<ts>_<rand>` / DB serial, typed by `source_type`). E adds none.

**Classification counts (primary class, 31 unique B∪C ids):**

| Track-A category | Count | IDs |
|---|---:|---|
| ML virtual sensor | **0** | — none anywhere; `model_registry` = 0 rows (Phase 10, direct count); pern-ai `virtual_sensor_ml:false` (`RESEARCH_DATA_QUALITY.json`, `run_data_quality.py:20` hard-codes `eligible_virtual_ml=False`) |
| Spatial estimation (interpolation to unmonitored sites) | **0 types** | Satellite pins (plane D) are external-product samples at a requested lat/lon, not an interpolation model fitted/owned by PERN — counted as instances in §5, not types |
| Derived indicator (formula) — deterministic (status.ts class A) | 10 | `vdp vhi vvpd vwbgt vah vat vfp vcb vdo vnh3` |
| Derived indicator (formula) — composite index (status.ts class C) | 9 | `aqi wqi risk thermal indoor corrosion agri eutro exposure` |
| Experimental proxy (status.ts class D, emitting) | 10 | `vno2 vepd vco2 vaqi vpm25 vuv vsolar vet vppfd bod` |
| Experimental — disabled/unsupported (subset of D, never emits) | 2 | `vph vtb` (`UNSUPPORTED_INPUTS`, return `null` unconditionally) |
| Forecasting (primary) | 0 | Secondary capability only: the 5 plane-A ids can be forecast by applying their formula to input forecasts (§2) |
| Satellite-external product (primary, by type) | 0 | Plane D only (§5) |

Total B∪C: 10 + 9 + 10 + 2 = **31**. Every algorithm in A/B/C is a hand-written
arithmetic formula or linear proxy. **Formula-derived ≠ ML**: no fitted
parameters, no training data, no serialized artifact (`*.pkl`/model file),
no `model_id` linkage for any virtual sensor in any plane.

**Common calibration / uncertainty / evaluation facts (apply unless a row says otherwise):**

- *Calibration:* none local. No per-device calibration coefficients anywhere.
  Frontend `conf()` (`types.ts:44`) is explicitly "UNGRADED … NOT a calibrated
  probability" (coverage + base heading + illustrative R² anchor).
  Computed-plane `calculateConfidence()` (`virtual-sensors.ts:53`) is a
  clamped coverage/weight heuristic (35–98). Backend plane A emits **no**
  confidence at all.
- *Uncertainty:* no predictive intervals for B/C (only hard `clamp()` ranges).
  Plane A forecasting attaches a *formula-envelope over input interval
  corners* (`_corners`, `derived-virtual-forecast.js:354`) explicitly labelled
  "NOT a calibrated coverage guarantee". Eligibility quality is hard-coded
  `validated:false` with the note "no physical counterpart key exists for
  mask-recompute validation" (`:638-642`).
- *Evaluation:* B/C status per `status.ts` audit = `UNVALIDATED` for 29/31
  (10 composites keep that baseline; 19 estimators `KEEP_EXISTING`/
  `EXPERIMENTAL_ONLY`), `UNSUPPORTED_INPUTS` for `vph,vtb`; **0 VALIDATED**
  (`auditSummary()` test-locked). The R² anchors in `metadata.ts` are
  self-declared "project-defined … NOT PERN-local validation metrics"
  (`PUBLISHED_R2_ANCHORS`, basis `project-defined` for all 21).
  Mask-and-recompute (`validation.ts:validateEstimates`) exists only for
  6 ids (`ESTIMATE_REAL_KEY`: vco2,vpm25,vdo,vph,vnh3,vtb) and pern-ai's
  mirror audit found **0 eligible pairs** for all 6 (§5).

---

## 1. Plane A — Backend registry (`pern-backend/services/derived-virtual-forecast.js:18-129`)

Single source: `VIRTUAL_SENSOR_REGISTRY`; helpers `getVirtualSensor`,
`getEligibleVirtualSensors` (filters `category==='A'` → all 5),
`requiredInputsOf`/`optionalInputsOf` (inputs minus `optionalInputs`),
`applyFormula` (finite-check + `outputRange` reject), `resolveDependencies`,
`generateDerivedForecast` (apply to caller-supplied `inputForecasts`),
`generateDerivedForecastFromPern` (fetch pern-ai task forecasts for
`temperature`/`humidity` via `ai-forecast-client`, apply formula),
`assessEligibilityFromReadings` (same-record eligibility, no cross-record fusion).

**API endpoints** (`pern-backend/routes/derived-forecast.js`, mounted
`/api/derived-forecast` in `server.js:685`, all `authenticateToken`):

- `GET /sensors` — list (id,name,unit,inputs,category,limitations,outputRange)
- `GET /sensors/:id` — detail + dependency resolution (404 unknown)
- `POST /evaluate` — `{sensorId, inputs}` → `applyFormula` (422 on formula error)
- `POST /generate` — `{sensorId,horizon,forecastOrigin,inputForecasts}` → `generateDerivedForecast`
- `GET /eligibility?limit=` — same-record eligibility over `sensor_readings` +
  `device_readings` (default limit 2000, max 10000; per-source
  `tableTotalRows`/`windowTruncated` + top-level `windowNote`)
- `POST /api/forecast/virtual-sensor` (`routes/forecast.js:79`) — the
  contract-shaped forecasting entry: `generateDerivedForecastFromPern`
  (needs lat/lon; 200 `ok` / 422 `insufficient_data` / 503 unavailable;
  `model.id = virtual:<id>`, `version '1.0'`, `kind` = `learned` only if
  *every input* forecast is learned, else `baseline` — the virtual layer
  itself is never learned).

| ID | Display name → target (domain, unit) | Formula (as coded) | Inputs req / opt | OutputRange | Eligibility / limits (as coded) |
|---|---|---|---|---|---|
| `vhi` | Heat Index → shade heat index (thermal, `degC`) | Rothfusz metric-coefficient regression; **NWS rule: `T*9/5+32<80` → return `T`** (Phase 9 fix) | `tmp,hum` / — | [-50,80] | "valid T≥27°C, RH≥40%" (limitations text; not enforced in code beyond range) |
| `vat` | Apparent Temperature → feels-like temp (thermal, `degC`) | Steadman: `T+0.33e−0.7V−4.0`, `e=(RH/100)·6.105·exp(17.27T/(237.7+T))` | `tmp,hum` / `wind` (defaults 0) | [-50,80] | wind optional, defaults 0 |
| `vwbgt` | Wet Bulb Globe Temperature → WBGT (thermal, `degC`) | Stull wet-bulb `Tw` + simplified globe `Tg=T+0.0175·SR−0.2`; `0.7Tw+0.2Tg+0.1T` | `tmp,hum` / `solar` (defaults 0) | [-20,50] | "Simplified globe temperature" — **differs from frontend sWBGT** (§6) |
| `vvpd` | Vapor Pressure Deficit → VPD (agricultural, `kPa`) | `es=0.6108·exp(17.27T/(T+237.3))`; `VPD=es−ea` | `tmp,hum` / — | [0,10] | calibrated tmp/hum required |
| `vah` | Absolute Humidity → vapor density (thermal, `g/m³`) | `ah=es·RH·2.1674/(273.15+T)`, `es=6.112·exp(17.67T/(T+243.5))` hPa — **Phase 9 fix: no second ÷100** (was ~100× too small) | `tmp,hum` / — | [0,50] | calibrated tmp/hum required |

- *Eligibility (live data, Phase 9):* all 5 eligible **only** on same-record
  `tmp+hum` rows: 13 in `device_readings` (17 in `sensor_readings` table,
  13 with both), latest 2026-11-24 → freshness `stale`. The original bug
  (default window 500 hid all 13 behind hum-less `copilot-seeded` rows) is
  fixed and regression-tested (§7).
- *Frontend surface:* **none direct.** `VirtualSensors.tsx` does **not** call
  `/eligibility` (Phase 9 §1.5, still true — it consumes `data-provider`
  state + `getSensorReadings(500)` history for B/C validation only).
  Duplicated frontend twins exist for all 5 (§2, tier 1).
- *Artifact:* none. `formulaVersion:'1.0'` string only.
- *Class:* **derived indicator (formula)**; secondarily **forecasting** when
  driven by input forecasts (`generate`/`generateDerivedForecastFromPern`).
  Status: implemented, data-bound (stale, 13-row evidence base).

## 2. Plane B — Frontend estimators (`lib/virtual-sensor-estimators/tier1..4.ts`)

Registry: `ALL_ESTIMATORS` (21 fns) + `ESTIMATOR_METADATA` (21) in
`metadata.ts`; dispatcher `computeEstimatedSensors(readings)` (`index.ts:123`)
returns `{byTier, all, summary}` and attaches literature `references` from
`ESTIMATOR_REFS`. Each fn returns `EstimatedSensor|null` (null = input gate
failed or real sensor already present). **No API endpoint** for any B sensor:
pure client-side from `data.physical` (live provider state).

Frontend surfaces: `VirtualSensors.tsx` estimated tier cards (tiers 1–4) +
validation panel (mask-recompute over `getSensorReadings(500)` history) +
estimate-vs-actual trend chart + scenario simulator;
`Sensors.tsx` "Estimated Sensors" section (first 8 only);
`virtual-sensor-unified.ts` `computeUnifiedVirtualSensors` (B+C flattening —
exported library API, no page consumes it directly by grep).

Tier gates (`TIER_REQUIREMENTS` / `getUnlockedTiers`): T1 `tmp+hum`,
T2 `+mq`, T3 `+light`, T4 any of `ph,tds,wT,dO` (per-estimator gates below
are stricter). All B rows: calibration none, uncertainty = clamp+`conf()`
only, evaluation = status.ts audit (all `UNVALIDATED` except `vph`,`vtb`
`UNSUPPORTED_INPUTS`; 0 locally validated — see §0).

### Tier 1 — derived indicators, deterministic formulas (inputs tmp+hum unless noted)

| ID | Name → target (domain, unit) | Impl fn (`tier1.ts`) | Formula | Gates / notes |
|---|---|---|---|---|
| `vdp` | Dew Point → dew-point temp (thermal, °C) | `estimateDewPoint` | Magnus γ, a=17.27,b=237.7; clamp [-80,50] | A; no backend twin |
| `vhi` | Heat Index → shade HI (thermal, °C) | `estimateHeatIndex` | Rothfusz in °F + NWS adj.; `<80°F → HI=T_F`; clamp [-40,80] | A; **extra gate `T<20°C → null`** (backend has none); twin of plane A `vhi` |
| `vvpd` | Vapor Pressure Deficit (agricultural, kPa) | `estimateVPD` | FAO-56 `es−ea`; clamp [0,10] | A; twin of A `vvpd` (identical math) |
| `vwbgt` | WBGT (shade, est.) (thermal, °C) | `estimateWBGT` | **BOM sWBGT** `0.567T+0.393ea+3.94`, no globe term; clamp [-5,45] | A; twin id, **different formula/domain than A `vwbgt`** (§6) |
| `vah` | Absolute Humidity (thermal, g/m³) | `estimateAbsoluteHumidity` | ideal-gas psychrometrics; clamp [0,120] (A range [0,50]) | A; twin of A `vah` (identical math post-fix) |
| `vat` | Apparent Temp (thermal, °C) | `estimateApparentTemperature` | Steadman/BOM `T+0.33ea−4.0`, **wind term omitted entirely**; clamp [-30,60] | A; twin of A `vat` (same at wind=0) |
| `vfp` | Frost Point (thermal, °C) | `estimateFrostPoint` | ice Magnus a=21.874,b=265.5; meaningful only T≤0°C domain | A; no backend twin |
| `vcb` | Cloud Base (environmental, m) | `estimateCloudBase` | `125·(T−Td)` ICAO lapse; clamp [0,6000] | A (derived estimate, not measured ceiling); no backend twin |

### Tier 2 — experimental MQ-135 proxies (`tier2.ts`; gate `mq` present; `tmp`,`hum` optional compensation)

All status.ts class **D_unsupported_proxy**, decision `EXPERIMENTAL_ONLY`.
Input `mq` in persisted data is effectively absent as a canonical key
(Phase 9: 0 rows; raw `mq135_raw` never mapped) → data-bound ineligible.

| ID | Name → target (domain, unit) | Impl fn | Formula / defect (per status.ts audit) |
|---|---|---|---|
| `vno2` | NO₂ (air, ppb) | `estimateNO2` | `(mq/1023)·200·Tf·Hf` (+12% if RH>75) — NO₂ not identifiable from broad-response MQ-135 without co-location calibration |
| `vepd` | Pollution Density (proxy) (environmental, unitless 0–5) | `estimateEPD` | project-defined composite; no standard/unit/reference exists |
| `vco2` | CO₂ (air, ppm 380–5000) | `estimateCO2` | `380+(mq/1023)·4620+8(T−25)`; suppressed if real `co2` present; uncalibrated cross-sensitivity |
| `vaqi` | AQI (est.) (air, 0–500) | `estimateAQI` | `(mq/1023)·500·Tf` — **not** EPA AQI (real AQI = plane C `aqi`); suppressed if `aqi` present |
| `vpm25` | PM2.5 (est.) (air, µg/m³) | `estimatePM25` | `(mq/1023)·200·Hf` — gas sensor cannot identify particulate mass; suppressed if `pm25` present |

### Tier 3 — experimental light proxies (`tier3.ts`; gate `light` present)

Class **D**, `EXPERIMENTAL_ONLY`. Canonical `light` key: 0 persisted rows (Phase 9).

| ID | Name → target (domain, unit) | Impl fn | Formula / defect |
|---|---|---|---|
| `vuv` | UV Index (est.) (environmental) | `estimateUVIndex` | `lux·0.005` — visible lux cannot identify UV-B (spectral mismatch) |
| `vsolar` | Solar Radiation (environmental, W/m²) | `estimateSolarRadiation` | `lux·0.0079` @119 lm/W; ±20%+ systematic from efficacy variation 90–120+ lm/W |
| `vet` | Evapotranspiration (agricultural, mm/day) | `estimateET` | Hargreaves form with lux-derived `Ra` proxy (needs `light`+`tmp`; `hum` optional) — application-defined |
| `vppfd` | PPFD (agricultural, µmol/m²/s) | `estimatePPFD` | `lux·0.0185`; spectrum-dependent (LED spectra invalidate) |

### Tier 4 — water (`tier4.ts`)

| ID | Name → target (domain, unit) | Impl fn | Formula / status |
|---|---|---|---|
| `vdo` | Dissolved Oxygen (water, mg/L) | `estimateDO` | gate `wT` present & `dO` absent; empirical saturation polynomial `14.6−0.4T+0.008T²−0.0001T³` −TDS/pH nudges; class **A**, `KEEP_EXISTING`, UNVALIDATED. Suppressed when real DO exists (mask-recompute validatable in principle; 0 pairs in practice) |
| `vph` | pH (water, unitless) | `estimatepH` | **DISABLED — always `null`** (`UNSUPPORTED_INPUTS`, 2026-10-27 audit): pH not identifiable from DO/wT/TDS |
| `vnh3` | NH₃ Fraction (of TAN) (water, %) | `estimateNH3` | gate `ph`+`wT`, `nh3` absent; **Emerson 1975 exact** `pKa=0.09018+2729.92/T_K`, fraction % — emits fraction only, never absolute ppm (needs measured TAN); class **A** |
| `vtb` | Turbidity (water, NTU) | `estimateTurbidity` | **DISABLED — always `null`** (`UNSUPPORTED_INPUTS`): optical scattering not identifiable from TDS |

`ESTIMATE_REAL_KEY` (mask-recompute targets): `vco2→co2, vpm25→pm25,
vdo→dO, vph→ph, vnh3→nh3, vtb→tb`. Note `vnh3`'s real key `nh3` is an
absolute concentration the estimator deliberately does not emit — fraction
vs concentration are incommensurable (validation would be meaningless even
with pairs).

## 3. Plane C — Frontend computed composites (`lib/virtual-sensors.ts`)

Dispatcher `computeDynamicVirtualSensors(physical)` (`:432`, alias
`computeAllVirtualSensors`); metadata `VIRTUAL_SENSOR_METADATA` (10).
Sole production feeder: `data-provider.tsx:150`
(`computeDynamicVirtualSensors(physical)` → `data.virtualSensors`), consumed
by `VirtualSensors.tsx` ("Computed (AI)" cards — label notwithstanding, no AI
model), `Sensors.tsx` ledger, `Dashboard.tsx` list, `CompareVirtualSensors`
(AQI/WQI only), `DigitalTwin.tsx` (`calculateAQI`/`calculateWQI` direct).
**No API endpoint.** Calibration = `calculateConfidence` heuristic (§0);
uncertainty = clamp/category bands only; evaluation = status.ts
`COMPOSITE_AUDIT` (all UNVALIDATED; class C except `bod`=D).

| ID | Name → target (domain, unit/range) | Impl fn | Inputs (present-to-emit / metadata-required) | Formula basis / defect |
|---|---|---|---|---|
| `aqi` | Air Quality Index (air, 0–500) | `calculateAQI` | ≥1 of pm25,pm10,no2,o3,so2,co (+mq penalty) / required-list `pm25` | EPA 2024 multi pollutant via `epaAQIMulti` (CO ppb→ppm ÷1000); project MQ-135 `+30(mq−1)` penalty is non-EPA. Null if EPA returns null (no fabricated AQI) |
| `wqi` | Water Quality Index (water, 5–100) | `calculateWQI` | ≥2 of ph,tds,tb,dO,wT / `ph,tds` | Additive penalty (pH-dev 32% …); **not** NSF-WQI |
| `risk` | Environmental Risk Score (environmental, 5–140) | `calculateEnvironmentalRisk` | ≥2 of pm25,ph,mq,co2 | Project weighted composite; inherits MQ proxy weakness |
| `thermal` | Thermal Comfort Index (thermal, °F-band 60–125, unit `''`) | `calculateThermalComfort` | `tmp`+`hum` (hard gate) | Rothfusz in °F (same math family as `vhi`) labelled generic "index" — unit confusion risk vs °C `vhi` |
| `indoor` | Indoor Air Score (air, 12–100) | `calculateIndoorAirScore` | ≥2 of co2,voc,tmp,hum / `co2` | Penalty model (CO₂>1000, VOC, comfort bands) |
| `corrosion` | Corrosion Index (water, 5–95) | `calculateCorrosionIndex` | ≥2 of ph,tds,dO,wT / `ph,tds` | Project penalty; not LSI/CCPP or any water corrosivity standard |
| `bod` | Biological Oxygen Demand (water, mg/L 0.5–18) | `calculateBOD` | `dO` hard gate (+wT,tds opt) | `(14−DO)·1.8+…` DO-deficit proxy — class **D**, `EXPERIMENTAL_ONLY` (BOD₅ needs 5-day incubation) |
| `agri` | Agricultural Suitability (agricultural, % 20–100) | `calculateAgriculturalSuitability` | ≥1 of sm,ph,tmp / `sm` | Penalty bands; crop-agnostic |
| `eutro` | Eutrophication Risk (water, 5–95) | `calculateEutrophicationRisk` | ≥2 incl. `tds` hard gate / `tds,ph` | TDS proxies nutrients (no N/P measured) |
| `exposure` | Human Exposure Index (health, 15–180) | `calculateHumanExposureIndex` | `pm25` hard gate (+mq,co2,voc,tmp opt) | Weighted penalty; MQ term + no exposure-time model |

Class for C: **derived indicator (composite formula)** ×9, **experimental** ×1
(`bod`). Frontend `thermal` and B `vhi` are near-duplicates with different
units/labelling; C `aqi` and B `vaqi` are different quantities sharing a name.

Dead/legacy surfaces in C's file: `calibrateConfidence` (noise-factor helper,
exported, no production caller found by grep), `downsampleTelemetryData`
utility, `getComputedSensorSummary`, `VIRTUAL_SENSOR_DEFINITIONS` alias.

## 4. Page consumption map

| Surface | Consumes | Does NOT consume |
|---|---|---|
| `pages/VirtualSensors.tsx` (`/virtual-sensors`, also hosts Compare tab) | B: `computeEstimatedSensors(physical)` + scenario sim; C: `data.virtualSensors`; history `apiClient.getSensorReadings(500)` → `validateEstimates` panel + trend chart (B, 6 validatable ids) | Plane A endpoints (`/api/derived-forecast/*` never called); `/api/forecast/virtual-sensor` |
| `pages/CompareVirtualSensors.tsx` (`/compare-virtual-sensors` + tab inside VirtualSensors) | C only: `data.virtualSensors` AQI/WQI snapshot + `data.ehi`, `data.physical.pm25` vs OpenAQ (`fetchOpenAQData`) & Sensor.Community (`getAverageReading`) live fetches | B estimators; A; no time-series/scatter (snapshot facts only, labelled "external networks are not calibrated against PERN") |
| `pages/Sensors.tsx` | C ledger (`data.virtualSensors`, confidence = input-count heuristic, WHO flags) + B `computeEstimatedSensors(data.physical)` first-8 grid + independent `epaAQIMulti` AQI band | A endpoints |
| `lib/data-provider.tsx` | C producer (`computeDynamicVirtualSensors`) | B (pages compute B themselves) |
| `pages/GlobalSensorsV3.tsx` | Plane D: `GET/POST /api/v3/virtual-sensors`, `/coverage`, `/schedule` | A/B/C |
| `pages/DigitalTwin.tsx` | C `calculateAQI`, `calculateWQI` direct | — |
| `lib/virtual-sensor-unified.ts` | B+C combined API (`computeUnifiedVirtualSensors`, flatten, meta lookup) | **No page imports it** (grep: only its own file) — library-only surface |

Supporting classification surfaces (not sensors): backend
`services/environmental-interpretation.js` + pern-ai
`app/interpretation/engine.py` classify any `virtual*`/`derived`/`estimated`
source as evidence class `virtual_sensor_estimate` (trust weight 2, unsupported-claim
guard); `services/source-trust.js:158` keys off `virtual_sensor_id`;
`services/ai-service.js` exposes `get_virtual_sensors` tool over
front-end-supplied `context.virtualSensors` (which ai-grounding tests strip:
`live.virtualSensors` must be undefined — C values are not trusted as live
grounding).

## 5. Plane D + DB + pern-ai evidence

**DB schema** (`database/migrations/0001_baseline.sql:1833`, mirrored in
`models/connection.js:796`):

- `virtual_sensors(id serial PK, source_type, latitude, longitude,
  grid_cell varchar(20), parameters text[], source_id, organization_id
  default 'default', last_reading_at, created_at)` +
  `UNIQUE(source_type, grid_cell)`, index `idx_vsensors_grid`.
- `virtual_sensor_research(id varchar PK, org_id, target_variable,
  sensor_type, formula, input_features jsonb, model_id FK→model_registry,
  uncertainty_method, validation_status default 'unvalidated', provenance)`
  — DDL only; grep finds **no INSERT/SELECT writers** in backend code.
- `external_readings.virtual_sensor_id` FK→`virtual_sensors(id)`
  `ON DELETE SET NULL`, index `idx_ext_readings_vsensor`.

**DB usage code:** `models/data.js` — `createVirtualSensor` (upsert on
`(source_type,grid_cell)`, best-effort), `getVirtualSensors` (org-scoped),
`deleteVirtualSensor` (PK-or-`source_id`, org-scoped, FK preserves history);
`connection.js` DDL + startup column guards. `services/data-normalizer.js:196`
`toDBRow(reading, virtualSensorId)` plumbing; `source-trust.js:158` reads the FK.

**Live row evidence (snapshots differ by date — both recorded honestly):**
Phase 9 W2 (2026-12-28): **11 rows, 8 source types**, all with
`last_reading_at`; `external_readings` 1186 rows with `virtual_sensor_id`
set on **0**. pern-ai audit JSON (`experiments/virtual_sensor_audit.json`,
1448 physical rows): **9 rows** — `sensor_community×3, sentinel_5p, power,
waqi, openaq, nasa_firms, cams` at Cairo grid `3004_3124` (+2 sensor_community
cells), `parameters` lists per source (e.g. sentinel_5p: no2,o3,so2,co,ch4,
pm25,pm10,aerosol_index); `external_readings_with_virtual_sensor_id: 0`.
Conclusion string in that artifact: *"0 eligible mask-and-recompute pairs…
virtual_sensors rows are external source registry entries, not device-level
estimators, and external_readings.virtual_sensor_id is NULL everywhere."*

**Satellite pins (in-memory plane):** `SatelliteEngine.createVirtualSensor(lat,lng)`
→ id `vs_s5p_<ts>_<rand>`, fetches Open-Meteo Air Quality (CAMS reanalysis,
variables no2,o3,so2,co,ch4,pm25,aerosol_index) or falls back to
`_simulateData` with `provenance:'simulated'`/`source:'sentinel_5p_simulated'`
(honest labelling; real path `sentinel_5p_cams`/`external_observation`).
`scheduleRegionalScan` = 5×5 grid of pins. Routes (`routes/global-v3.js:87-181`,
mounted `/api/v3` `server.js:688`): `POST /virtual-sensors`
(admin/supervisor; also best-effort DB row), `GET /virtual-sensors`
(org-scoped list), `POST /virtual-sensors/schedule` (25 s timeout guard),
`GET /virtual-sensors/coverage`, `GET /virtual-sensors/:id` (memory → DB
fallback, cross-tenant hidden as 404), `DELETE /virtual-sensors/:id`.
Class: **satellite-external product** instances (parameter values are the
external provider's, spot-sampled at the pin; PERN adds registry/tenant/
provenance handling, no spatial model). Displayed by `GlobalSensorsV3.tsx`
(map pins/charts) and listed in `ApiConsole.tsx`.

**pern-ai virtual-sensor code (no ML, no serving):**

- `app/forecasting/tasks.py:97` — task `virtual_sensor` spec: owner
  `pern-backend`, description *"registered virtual-sensor formulas applied to
  compatible input forecasts"*, `requires=(temperature,humidity)`, note
  *"pern-ai never hides a formula behind an opaque prediction"*.
  `tests/test_forecast_tasks.py:184` asserts pern-ai returns `unavailable`
  delegating to backend (honestly unserved internally — Phase 9/10 catalog).
  Backend mirror: `ai-forecast-client.js:608` catalog entry same task.
- `app/model_lab.py:499` `VIRTUAL_ESTIMATORS` + `count_virtual_pairs` —
  read-only audit mirror of 6 B ids (vco2,vpm25,vdo,vph,vnh3,vtb) with exact
  input keys, provenance buckets, and `mq135_raw` alias probe: **0 eligible
  pairs** (also 0 with alias). Test: `tests/test_model_lab_loader.py:93`.
- Experiments artifacts (`virtual_sensor_audit.json`, `db_audit.json`,
  `dataset_audit_v2.json`, MODEL_CARDs) record the same 0-pair conclusion;
  `run_sensor_community_experiments.py` regenerates the audit. No artifact
  file trains or serves a virtual sensor; `model_registry` rows = 0.

**Plane E (research):** `VIRTUAL_SENSOR_TYPES = {DETERMINISTIC:
'deterministic_formula', COMPOSITE_SCORE:'application_defined_score',
ML_ESTIMATE:'ml_estimated'}` — labels only. `validateVirtualSensorEligibility
(target,inputs,labels)` checks: target defined, ≥1 input, ≥10 labels, all
labels non-simulated provenance → recommendation string. Exposed at
`POST /api/research/virtual-sensors/validate-eligibility`
(researcher+) and `GET /api/research/virtual-sensors/types`
(`routes/research.js:138-150`; client wrappers `api-client.ts:393-395`).
In-memory `researchMemory.virtualSensorResearch` Map per org exists
(`research-engine.js:70`) with no population path found. This is a generic
gate for *future* ML candidates — it names the `ml_estimated` type but no
instance uses it.

## 6. Divergences & defects register (same id, different sensor)

1. **`vwbgt` A vs B:** A = Stull wet-bulb + simplified globe (`0.7Tw+0.2Tg+0.1T`,
   solar-adjusted Tg; range [-20,50], limit [-5..45] clamp in B is [-5,45]).
   B = BOM sWBGT shade-only, no globe/solar term. Same id, different quantity
   domain (A claims sun-exposed-ish, B shade/indoor only). Frontend was
   corrected 2026-10-27 (misattributed to Stull); backend was not renamed.
2. **`vat` A vs B:** same Steadman core; A accepts optional `wind` (default 0),
   B omits wind entirely. Numerically equal only at wind=0.
3. **`vhi` A vs B:** A returns `T` below 80°F for all T; B returns `null`
   below 20°C, else same NWS rule. A limitations claim T≥27°C/RH≥40% validity
   is text-only (code returns values below it).
4. **`vah` ranges:** A reject-out-of-range [0,50] (422-style error); B clamps
   [0,120]. Same formula post-Phase-9-fix.
5. **`thermal` (C) vs `vhi`:** same Rothfusz family, different unit (°F value,
   unit `''`) and clamping (60–125) — displayed side-by-side in VirtualSensors.
6. **`aqi` (C) vs `vaqi` (B):** C = official EPA from real pollutants;
   B = MQ-135 linear rescale onto AQI numerics. Distinct ids, collision-prone names.
7. **Dead icon entry:** `VirtualSensors.tsx EST_FALLBACK.vpm10` — no `vpm10`
   estimator exists in B (21-id registry is test-locked).
8. **Disabled-but-registered:** `vph`,`vtb` remain in `ALL_ESTIMATORS`,
   metadata, audit, and pern-ai's audit table while unconditionally returning
   null — registry counts (21) overstate emitting sensors (19, fewer in practice).
9. **Confidence labelling:** VirtualSensors stat card literally says
   "Computed (AI)" for plane C; subtitle claims "scientifically-validated
   models" — contradicted by status.ts (0 validated). Cards do show formula,
   citation, tier, and R²-anchor caveats inconsistently (anchor shown as "R²"
   with count of refs).

## 7. Tests inventory

Backend (`pern-backend/__tests__/`):

- `derived-virtual-forecast.test.js` — registry (contains `vhi`, unit `degC`),
  dependency resolution, `vhi@30/60≈32.83`, `vvpd>0`, `vah>0` (weak — predates
  the 100× fix value lock), generate with/without input forecasts, missing-input.
- `w2-virtual-eligibility.test.js` (13 tests, Phase 9) — `vah@25/50≈11.51`,
  `vhi` <80°F rule + 32.83 anchor, `vat`/`vwbgt` optional-input regression
  (incl. explicit non-finite optional rejected), `generateDerivedForecast`
  defaulted-input labelling, `generateDerivedForecastFromPern` without
  wind/solar forecast, same-record eligibility (no cross-record fusion,
  `missingByInput {tmp:0,hum:1}`, freshness `stale`/`unknown`), route window
  honesty (default limit 2000, `tableTotalRows`, `windowTruncated`, clamp 10000).
- `int-3-forecast.test.js` — `/api/forecast/virtual-sensor` contract
  (`task:'virtual_sensor'`, catalog `byVariable.virtual_sensor`), stubbed clients.
- `virtual-v3-route.test.js` — plane D tenant scoping: in-memory pins vs DB
  serial id planes, cross-org hidden `vs_other`, admin sees/deletes all.
- `data-fabric.test.js` — `createVirtualSensor` pin + `virtualSensorId` plumbing.
- Adjacent: `clean-g-ai.test.js`/`ai-grounding-completion.test.js` (stripped
  `virtualSensors` from live grounding), `intel-trust-investigation.test.js` /
  `int-6-interpretation.test.js` (evidence-class classification).

Frontend (`pern-frontend/src/__tests__/`):

- `virtual-sensors.test.ts` — C: AQI/WQI/BOD smoke, all-10 emission on full
  telemetry, AQI CO ppb→ppm + MQ-only→null rules, thermal confidence=85;
  B anchors: independent Rothfusz/BOM implementations (vhi/vat), `vnh3`
  Emerson anchors (50%@pKa, low-T divergence lock), `vph`/`vtb` disabled-null,
  `vwbgt` sWBGT re-attribution (≈41.4@35/80), `vepd` proxy rename,
  21-registry/19-emitted reconciliation.
- `virtual-sensor-status.test.ts` — evidence gates (n<3 none … ≥100 candidate,
  never auto-VALIDATED), exact 21+10 audit id sync, tier distribution
  {1:8,2:5,3:4,4:4}, all R² anchors `project-defined`, decision split
  19 KEEP_EXISTING / 10 EXPERIMENTAL_ONLY / 2 UNSUPPORTED_INPUTS, 0 validated.
- `virtual-sensor-reward.test.ts` — `reward.ts` candidate scoring/gates
  (framework exists; no candidate has ever been scored on real pairs to deploy).
- `data-integrity.test.ts` — C returns `[]` on empty readings (no fabrication).
- `pages.test.tsx` — VirtualSensors renders Overview+Compare tabs with
  `virtual-sensor-estimators` mocked empty; fixtures carry one fake `aqi` C entry.

pern-ai (`pern-ai/tests/`): `test_model_lab_loader.py` (count_virtual_pairs
exact-key rules), `test_forecast_tasks.py` (virtual_sensor delegated/unavailable),
`test_w5_interpretation.py`/`test_interpretation.py` (evidence-class names).

**Coverage gaps (no test):** backend `vwbgt`/`vat` numeric anchors (only
existence/optional-input behaviour), B tier-2/tier-3 numeric values (only
gates/renames), C penalty-model values beyond smoke ranges, plane D simulated
fallback labelling end-to-end, any eligibility/validation against live DB
(all route tests stub `connection.query`).

## 8. Bottom line for Phase 11 planning

- Real, usable today: 5 backend formulas (3 identical twins in frontend) —
  but live evidence base is 13 stale same-record rows; frontend tier-1 works
  whenever live `tmp+hum` present.
- Labelled proxies that must stay experimental: 10 emitting D-class + `bod`.
- Disabled by audit: `vph`, `vtb`. Never emitted, correctly.
- ML virtual sensors: **none exist** — no pairs (0/1448-row audit), no
  artifacts, no registry rows, no training path wired. Any Phase 11 ML
  virtual-sensor work starts from data acquisition (co-located reference
  instruments), not model code.
- Satellite pins are an external-product registry with honest simulated
  fallback labelling, but `external_readings.virtual_sensor_id` is NULL on
  every row — the DB linkage plane D was built for is unused.
