# Model Specification — `et-ml` (Evapotranspiration ML)

Portfolio: Phase 11 Stage 3 W6 — Soil/Land/Agriculture/Radiation ML briefs.
Date: 2026-12-30. Scope: `D:\YASEZ_HOME\projects\PERN-Clean\` only.
DOCS-ONLY: no code, artifact, or DB row created; the original protected
workspace is read-only.

> **Status: `C` RESEARCH-DEFERRED / `DATA_INSUFFICIENT` — NO ARENA PROMPT
> THIS WAVE.** The deterministic ET path (FAO-56 Penman–Monteith /
> Hargreaves with **astronomical** extraterrestrial radiation) stays a
> **formula**, and WaPOR AETI stays an **external product**. An ML ET model
> is scientifically defensible **only against actual flux/lysimeter
> labels**, which PERN does not hold (0 eddy-covariance / lysimeter / sap-
> flow rows). Training an ML model to reproduce the Hargreaves/FAO formula
> or WaPOR AETI would be circular emulation, not ET measurement skill.
> W1 portfolio lists `et-ml` as class **C**, priority 8, with the explicit
> *formula-first directive* (`MASTER_MODEL_PORTFOLIO.md` §4 §, §2.1 row 18).
> This spec is the C-class rationale and re-entry contract; per the Stage-3
> W6 instruction, no `arena/prompts/ET_ML.md` is issued now.

## 1. Identity card

| Field | Value |
|---|---|
| Unique `model_id` | **`et-ml`** |
| Stage-3 folder | **`model_portfolio/models/et/`** (ledger token `et`; W1 id `et-ml`) |
| Spawn-label alias | `evapotranspiration(ML)` / `evapotranspiration` |
| Inventory alias | `vet` (Tier-3 ET proxy, lux-Ra Hargreaves-inspired) |
| Display name | Actual evapotranspiration ML (future); reference ET formula (now) |
| Target variables | **ET0** reference crop ET (mm/day, deterministic) vs **ETa/AETI** actual ET (mm/day or latent heat flux W/m², the only legitimate ML target) |
| Model type (future) | `environmental_regression` (flux/lysimeter → met + canopy + soil + irrigation) |
| Deployment status today | formula proxy only; `model_registry` rows = **0** (verified 2026-12-30) |
| Arena prompt | **None this wave** — re-entry §10 |

## 2. The two ET quantities must not be conflated

| Quantity | Definition | Correct method | ML appropriate? |
|---|---|---|---|
| **ET0** | Reference-grass evapotranspiration under well-watered conditions | **FAO-56 Penman–Monteith** (radiation, T, RH, wind) or **Hargreaves** (Tmax/Tmin + extraterrestrial Ra) | **No** — these are the standard definitions; an ML emulator adds nothing and is less auditable |
| **ETc** | Crop ET = Kc · ET0 | Crop coefficient tables/stages (deterministic) | No (unless Kc itself is learned from labels) |
| **ETa / AET** | Actual field ET under real water/irrigation/canopy conditions | Water balance, remote-sensing energy balance (WaPOR ETLook), or **flux/lysimeter measurement** | **Yes, only with flux/lysimeter labels** |
| **AETI (WaPOR)** | Satellite/model actual ET & interception product | WaPOR v3 `L2-AETI-D` (ETLook) | External product / baseline — **not ground truth** |

The current frontend `vet` (`tier3.ts:43-64`) computes a Hargreaves-shaped
expression with `Ra = lux × 0.0079 × 0.035` — a **lux-derived proxy for
extraterrestrial radiation**, which is neither measured solar radiation nor
astronomical Ra. It requires a `light` key that exists in **0 rows**, so it
never emits, and `status.ts:379-388` already classifies it
`D_unsupported_proxy`. The correct formula repair is to compute Ra from
latitude/day-of-year (FAO-56) or use a real radiation product — **formula
work, not ML**.

## 3. Real PERN data (2026-12-30 probe)

### 3.1 What exists

- **Open-Meteo ET0 (model/formula output):** the agri runner requests
  `daily=...et0_fao_evapotranspiration`
  (`agri-assessment-runner.js:154`); crop simulation requests it too
  (`agri-crop-simulation.js:143,154`); `agri-assessment.js:193-198`
  aggregates `et0Total` and feeds the water-deficit rule (line 251).
  Live verification at 30.044/31.236: daily ET0 **1.92 / 2.08 mm**
  (2026-12-30/31); archive 2024-09-01→07 **6.33–7.72 mm/day**. These
  values are **not persisted as a series** (`input_evidence` has no et0
  key; JSON text scan for `et0/evapotransp` across 88 assessments = 0
  matches outside rule logic).
- **WaPOR AETI (model product):** `agri_wapor_observations` = 12 rows
  total; **AETI 4 rows** (2 fields × 2 dekads 2026-12-01→20), means
  **0.264369 / 0.315715 mm/day**, resolution 108.7 m; 79 assessment
  findings `wapor_aeti` (mm/day). Identical values on both fields → one
  effective location.
- **Meteorology:** POWER 261 rows (T/RH/wind/precip only — **no solar
  radiation parameter requested**; 218 dated rows are `-999` fills, only
  ~41 real mostly-undated); Open-Meteo forecast/archive met; air temp/hum
  physical rows (13 events).
- **Vegetation/soil context:** 23 NDVI rows / 2 fields; 102 acquisitions;
  SoilGrids statics; live Open-Meteo soil moisture/temp (ephemeral).
- **Management:** `agri_management_events` = **0** — irrigation amount,
  method, and timing are unknown; crop seasons = 2 with missing planting
  dates. Irrigation is a dominant ETa driver in Egyptian agriculture.

### 3.2 What does NOT exist

- **0 eddy-covariance / latent-heat-flux / Bowen-ratio rows.**
- **0 lysimeter / weighing-lysimeter / water-balance ET rows.**
- **0 sap-flow / canopy-transpiration measurements.**
- **0 evaporation-pan records.**
- No flux/energy table among the 71 public tables; no ET label in
  `external_readings` keys (W6 key scan: no `flux/et0/evapo` parameter
  keys — ET0 is fetched inside the agri runner, not stored as a reading).

## 4. Why an ML ET model is not defensible in PERN today

1. **No target labels.** Without flux/lysimeter measurements, any
   supervised ET model must train on (a) the FAO/Hargreaves formula itself
   or (b) WaPOR AETI. (a) is formula emulation — the deterministic formula
   is already the auditable standard and needs no fitted artifact; (b) is
   **model→model distillation** of a satellite energy-balance product and
   cannot validate *measured* ET. The Stage-3 W6 rule is explicit: the
   formula stays deterministic unless flux/lysimeter labels exist.
2. **Missing first-order predictors for FAO-56 PM:** solar radiation is not
   persisted (though Open-Meteo/POWER can supply it — see
   `solar-irradiance` brief); wind/RH history has the POWER fill-quality
   problem.
3. **Missing management driver:** zero irrigation events; ETa in
   irrigated Nile/reclaimed fields is controlled by irrigation scheduling,
   shallow groundwater, residue/mulch, and salinity — none observed.
4. **No local transfer test:** even a foreign FLUXNET study could not be
   checked against Egyptian fields (no local labels), so its output could
   not honestly serve PERN irrigation decisions. W1 validation-feasibility
   score for `et-ml` is **1** (lowest of the selected C tracks).
5. **Product coverage already exists:** WaPOR AETI gives field-scale
   actual ET at 100 m dekads, and Open-Meteo gives ET0 — the immediate
   user need (water-stress context) is better served by fixing ingestion,
   units, and the deterministic formula than by an ML wrapper.

## 5. External reference options (future research path)

| Source | Labels | Use / limit |
|---|---|---|
| **FLUXNET2015 / ONEFlux**, ICOS, AmeriFlux, OzFlux, ChinaFlux | Eddy-covariance latent heat / ET (hourly, gap-filled, energy-balance flags) | Primary future ETa labels; arid/irrigated-site subset preferred; **foreign sites only — not Egypt validation**; energy-balance non-closure must be handled |
| Lysimeter networks (e.g. TERENO lysimeters, research lysimeter datasets) | Direct ET / drainage | Gold-standard small-area labels; sparse; crop/soil-specific |
| SAPFLUXNET | Sap flow / transpiration | Partitioning research, not total ET labels |
| WaPOR AETI / SSEBop / OpenET / MODIS ET | Model ET products | Baselines/predictors only |
| Egypt flux/lysimeter studies | Potentially literature/data-available | Not ingested; licensing, site metadata, and raw-data availability must be verified — **no open Egypt flux dataset is assumed** |

Public foreign datasets may support a **non-Egypt research** model with
explicit transferability limits; they can never be reported as Egypt
validation.

## 6. Features a future ETa model would use

Meteorology (incoming shortwave/longwave, T, RH/VPD, wind, pressure),
soil moisture/temperature (model layers + future probes), NDVI/EVI/LAI,
crop type/stage/Kc, irrigation amount/method and precipitation, soil
texture/retention, groundwater depth (if available), terrain. Every
feature must be available at inference; irrigation features require the
missing management ingestion. Banned: WaPOR AETI as the label; formula ET0
as the label for an ETa claim; future reanalysis slots; simulated rows.

## 7. Baselines (when labels exist)

1. **FAO-56 PM ET0** with real radiation (deterministic reference).
2. **Hargreaves ET0** with astronomical Ra (data-sparse fallback).
3. **Kc × ET0** crop-coefficient ETc (local Kc where available).
4. **WaPOR AETI** direct at field (the existing product baseline).
5. Simple soil-water-balance ET.
An ETa ML model must beat the strongest of **3–5** on held-out flux
sites under identical conditions; an ET0 ML "model" has no legitimate
baseline to beat because FAO-56 defines the reference.

## 8. Validation grouped by field/site

- **Future foreign research:** leave-flux-site-out and leave-network/
  climate-zone-out blocks; temporal holdout (full years, crop rotations);
  report per site, crop, irrigation regime, season; energy-balance
  closure and footprint/field-scale mismatch documented; no random
  hourly splits.
- **Future Egypt service:** co-located flux tower or lysimeter(s) on
  PERN fields across ≥1 season and crop, with irrigation records;
  field-grouped + temporal holdout vs WaPOR AETI and Kc-ET0. The current
  two test polygons (one effective location, implausible area, no
  management data) cannot host this without remediation.

## 9. Gate

**Formula track (can proceed independently; not ML):** replace the lux-Ra
hack with FAO-56/Hargreaves using astronomical Ra and persisted met
(including a radiation source); keep outputs labelled reference ET0;
parity-test against the existing formula contract. This is implementation
work owned outside the docs-only W6 brief.

**ML track re-entry (all required):**

1. Actual ET labels: either (a) PERN/Egypt flux/lysimeter data for ≥1
   season with irrigation records, or (b) a separately scoped **non-Egypt
   FLUXNET/lysimeter research brief** with its own manifest and prompt.
2. Radiation and cleaned met history persisted; management events
   ingested (or explicit no-irrigation-information limitation).
3. Frozen dataset with site-grouped splits; model beats Kc-ET0 and WaPOR
   AETI (or the water-balance baseline) on held-out sites with bootstrap
   CI and per-site residuals.
4. Leakage audit, uncertainty calibration, model card with transfer
   limits; only then W8 contract/registry.

## 10. Why no Arena prompt now

The W6 instruction issues prompts only for tracks scientifically
defensible as ML with a plausible reference path **in the current
evidence scope**. For ET, the only immediately available "references"
are the deterministic formula and a model-derived product; the genuine
labels (flux/lysimeter) are absent from PERN and require either a field
campaign or a new foreign-dataset scope decision. An Arena prompt today
would predictably produce formula emulation or WaPOR distillation. The
correct current deliverable is the **formula-first directive** plus this
re-entry contract. If the orchestrator formally approves a FLUXNET
non-Egypt study, a future `ET_ML.md` prompt should be written against a
frozen flux manifest and the §7–8 design.

## 11. Evidence

- W6 DB probes (Temp, SELECT-only, 2026-12-30): 0 flux/ET labels; WaPOR
  AETI counts/units; assessment findings scan; management events = 0.
- W6 live API probe: Open-Meteo ET0 values/units (forecast + archive).
- `VIRTUAL_SENSOR_INVENTORY.md` §§6, 9 (ET proxy basis; ET/AETI product
  duplication guard).
- `track-c-full.md` §1 (WaPOR products; ET formula basis), §3.4/§7
  (duplication guard: ET/AETI already WaPOR products).
- `MASTER_MODEL_PORTFOLIO.md` §2.1 row 18, §4 `et-ml` (C§), §1 priorities.
- Code: `pern-frontend/.../tier3.ts:43-64`, `status.ts:379-388`,
  `pern-backend/services/agri-assessment-runner.js:152-155`,
  `services/agri-assessment.js:193-198,251`,
  `services/agri-crop-simulation.js:143-154`,
  `services/wapor-client.js:14-18`.
- FAO-56: Allen et al. 1998, FAO Irrigation & Drainage Paper 56
  (already in `services/ai-references.js` as `fao-56`).
