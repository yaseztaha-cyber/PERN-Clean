# Phase 11 Track C — New Virtual Sensor Discovery (research only)

Status: READ-ONLY research. No code/DB changes. Date basis: PERN-Clean docs/code
as of Phase 9/10 close-out (2026-12-29/30 probes). DB counts are Track B's job;
where used below they are **assumed/unknown** unless a dated doc/code citation is given.

## 0. Method, gates, scoring

A "new virtual sensor" here = a PERN-produced estimate of a quantity **at an
arbitrary point/time where no sensor measures it**, from predictors available
at inference in PERN. Serving an external product unchanged (e.g. relaying a
CAMS grid value) is **not** a virtual sensor; learning a calibration/downscale
from predictors → reference is.

**Classification gates (hard):**
- **A feasible-now** — reference data already ingested/aligned-capable in PERN
  **and** predictors already available at inference in PERN. No new field
  deployment, no new provider. (Track B must still verify aligned paired
  volume; A is provisional on that count, see §6.)
- **B feasible-with-preparation** — one gate needs preparation (external
  reference ingestion, climatology build, alignment pipeline) but no new
  sensing hardware or research breakthrough.
- **C research** — scientifically plausible, but method, representativeness,
  or a site-specific calibration is an open research/pilot task in PERN.
- **D not recommended** — reference or inference-predictor gate fails
  fundamentally, or the quantity is not identifiable from available predictors.

**Scores 0–5, higher = better, EXCEPT `ImplComplexity` which is a BURDEN
score: 0 = trivial, 5 = heaviest implementation/operations burden. Do not
average it with the others.** `PairedVol` = assumed aligned (predictor,
reference) pairs reachable from current data; "unknown" is stated, not
invented.

## 1. PERN baseline — verified from code/docs (not assumed)

| Fact | Evidence |
|---|---|
| 5 formula-derived sensors exist (heat index, apparent temp, WBGT approx, VPD, absolute humidity), all deterministic functions of co-located tmp+hum (wind/solar optional, defaulted 0) | `pern-backend/services/derived-virtual-forecast.js` registry `vhi/vat/vwbgt/vvpd/vah` |
| Canonical paired tmp+hum is scarce: 13 same-record rows in `sensor_readings` (17 total) and 13 in `device_readings` (1735 total; 1718 `copilot-seeded` rows carry `{co2,pm25,tmp}`, no hum). Canonical water keys (`wT,dO,ph,tds,mq`) occur in **0** persisted rows; raw keys (`mq135_raw, ph_raw/ph_calibrated, tds_raw`) are never mapped to canonical | `docs/phase9/W2_PROGRESS.md` §1 (read-only DB probes 2026-12-28) |
| Frontend tier-4 water estimators: DO = saturation polynomial from `wT`; **pH estimator DISABLED** ("pH is not identifiable from DO, water temperature and TDS", `UNSUPPORTED_INPUTS`); **turbidity DISABLED** ("optical scattering … TDS is dissolved mass — one is NOT identifiable from the other") | `pern-frontend/src/lib/virtual-sensor-estimators/tier4.ts:30-76`; test `virtual-sensors.test.ts` asserts both return null |
| Frontend tier-2 MQ proxies (NO2/CO2/PM2.5 from MQ-135) are self-labelled uncalibrated proxies; Phase-9 probe found 0 co-occurring `{pm25\|co2}+mq+tmp+hum` rows to validate them | `tier2.ts`; `W2_PROGRESS.md` §1.5 |
| Air-quality feeds ingested: CAMS regional model (`pm25,pm10,no2,o3,so2` via ADS when keyed, else simulated-and-labelled), OpenAQ in-situ (`pm25,pm10,no2,o3,so2,co`), Sensor.Community in-situ (`pm25,pm10,tmp,hum,pressure`), WAQI (credential-constrained). Cairo AOI profile counts: OpenAQ 107, Sensor.Community 284, CAMS 96/var, "sentinel_5p" 227, WAQI 114 records | `pern-backend/services/sources/{cams,openaq,sensor-community,waqi}-source.js`; `docs/phase9/W6_PROGRESS.md`; `docs/phase10/W3_PROGRESS.md` |
| **Naming trap:** PERN's `sentinel_5p` adapter is **CAMS-via-Open-Meteo, explicitly NOT TROPOMI retrievals** (`configStatus().note`). No true Sentinel-5P/TROPOMI column retrieval is ingested | `sources/sentinel5p-source.js:33-37` |
| Weather predictors at inference: Open-Meteo/POWER temp, humidity, precipitation, wind (+ apparent temp in assessment runner); ERA5 archive used as "NWP proxy" for MOS training in one source | `open-meteo-source.js`, `power-source.js`, `agri-assessment-runner.js:153-155` |
| Soil predictors at inference: Open-Meteo hourly `soil_temperature_0cm`, `soil_moisture_0_to_1cm` already fetched for field assessment; static SoilGrids (250 m: sand/silt/clay, pH, SOC, N, BD, CEC, CF, OCD/OCS, wv0010/wv1500 retention proxies — **no EC/salinity, no dynamic moisture/temp**) | `agri-assessment-runner.js:155`, `agri-assessment.js:187-188`, `soil-catalog.js` |
| Field products: Sentinel-2 NDVI per field; FAO WaPOR v3 dekadal AETI / RSM (relative soil moisture) / NPP at 100 m | `sentinel2-processing.js`, `wapor-client.js:14-18 (`L2-AETI-D/L2-RSM-D/L2-NPP-D`) |
| Forecast catalog: 7 vars served internally — temperature, humidity, precipitation, wind, pm25, pm10, no2. `ndvi` and `virtual_sensor` are in the task registry but **not served internally** (live probe 2026-12-29). Multivariate experiment SUMMARY: no candidate robustly beats baselines; `model_registry` = 0 rows, no promotion | `docs/phase10/W4_PROGRESS.md:32`; `pern-ai/app/forecasting/tasks.py:52-105` |
| PERN honesty contract: external output labelled `regional_model/nwp_forecast/satellite_derived`, never physical; simulated fallbacks labelled, not persisted as evidence | `docs/phase10/W3_PROGRESS.md:6`; source adapters above |

**Consequence:** PERN has *regional-model + sparse in-situ* air-quality data
with plausible pairing potential, *model* soil-moisture/soil-temp fields, and
*essentially no* canonical water-sensor data and *no* reference ingestion for
soil/water ground truth. That asymmetry drives the rankings below.

## 2. Predictor inventory available at inference (PERN today)

- **AQ model field:** CAMS (Open-Meteo AQ endpoint: `pm2_5, pm10, nitrogen_dioxide,
  ozone, sulphur_dioxide, carbon_monoxide, methane, aerosol_optical_depth`;
  ADS CAMS direct: `pm2p5, pm10, no2, o3, so2`) — grid-scale, labelled
  `regional_model`. `sources/sentinel5p-source.js:11-14`, `cams-source.js:12`.
- **AQ in-situ (sparse, for training/reference, not inference everywhere):**
  OpenAQ + Sensor.Community + WAQI points per §1.
- **Weather:** temp/RH/precip/wind/pressure (forecast + archive), apparent temp.
- **Soil/land:** Open-Meteo soil temp/moisture (top layer, model), SoilGrids
  static properties, WaPOR dekadal RSM/AETI/NPP, Sentinel-2 NDVI time series.
- **Device:** tmp/hum on a handful of PERN devices; pm25/co2 on seeded device;
  raw water keys unmapped (see §1) — **not** inference-grade predictors.

## 3. Candidate assessments

### 3.1 Air quality — bias-corrected/downscaled ground-level concentrations

Common design: learn `reference(point,time) = f(CAMS grid, weather, land/season)`
per pollutant; validate **against raw CAMS at held-out stations** (the virtual
sensor must beat the model it calibrates, else it adds nothing). Methods:
per-site/regional linear or quantile calibration first; gradient boosting
(HistGB/RF) only with spatial-block validation — RF/GBM memorize station
identity and interpolate poorly to ungauged points if station ID/tight
coordinates leak in. Kriging of residuals helps only where station density is
high (much of the PERN/current footprint is not). Unit trap: OpenAQ gases may
arrive µg/m³/ppb/ppm — ppb↔µg/m³ conversion needs T/P; adapter already
declares per-value units (`openaq-source.js:68-75`).

- **PM2.5 (µg/m³, hourly/daily).** Reference: OpenAQ + Sensor.Community in PERN
  (both ingested); predictors: CAMS pm25 + RH/temp/wind (RH artefact correction
  is real signal for low-cost optical sensors — but that calibrates *sensors*,
  a different product than mapping CAMS→ground truth; keep the two tasks
  separate and labelled). Alignment: station point vs CAMS grid cell —
  representativeness error dominates at kerbside sites; restrict to
  background/residential class or model site class. Resolution: point estimate
  from ~10–80 km model grid; honest output is "estimated background PM2.5",
  not street-level. **Feasibility: current PERN data** (needs Track B paired
  count + alignment code only). → **A (provisional)**.
- **PM10 (µg/m³).** Same as PM2.5; Sensor.Community P1 + CAMS pm10 both
  present. Dust-dominated regimes (relevant to PERN's Egypt footprint) stress
  CAMS; seasonal/regional terms help. → **A (provisional)**.
- **NO2 (µg/m³).** CAMS no2 + OpenAQ NO2; strongly traffic/urban-gradient
  driven, so point-vs-grid representativeness is worse than PM — land-use
  terms (urban fraction, road proximity) would help but PERN has no land-use
  predictor at inference today; CAMS+weather-only model will mostly learn
  urban/rural bias. Already a served forecast task (catalog §1). → **A
  (provisional), lower expected skill than PM.**
- **O3 (µg/m³).** CAMS o3 is comparatively skilful regionally; surface O3 is
  photochemical/diurnal — hourly alignment and daytime-only evaluation are
  mandatory. OpenAQ O3 stations are sparser than PM/NO2. Predictor set exists;
  reference volume likely thin outside Europe. → **B** (needs reference
  volume audit + diurnal alignment prep).
- **CO (µg/m³).** In PERN only via Open-Meteo CAMS AQ (`carbon_monoxide`);
  OpenAQ adapter maps `co` but CO-reporting stations are sparse. Surface CO
  is short-lived/source-dominated; grid→point downscaling is weak. → **B**
  (feasible-with-preparation; expect low value except near-source screening).
- **SO2 (µg/m³).** CAMS so2 present; reference stations cluster near industry/
  ports; surface SO2 is plume-dominated — a smooth virtual field would
  fabricate false precision away from sources. TROPOMI SO2 columns exist
  scientifically but PERN does not ingest retrievals (§1 naming trap). → **C
  research** (only defensible as source-region pilot with true column data).

External anchors: CAMS EAC4 reanalysis carries PM2.5/PM10/NO₂/O₃/SO₂/CO at
0.75°, 3-hourly, 2003–2025 [R3]; OpenAQ is the ground-truth aggregator with
public API + AWS open-data archive [R1]; Sentinel-5P/TROPOMI maps trace gases
from orbit [R2] but is **not** a PERN input today.

### 3.2 Soil

- **Soil moisture (m³/m³ volumetric, 0–10 cm; hourly–daily).** Predictors in
  PERN now: Open-Meteo `soil_moisture_0_to_1cm`, precip/temp/RH/wind forecasts,
  WaPOR RSM (dekadal %), SoilGrids texture/retention statics. References NOT
  in PERN: ISMN in-situ networks [R6] (downloadable, global but Egypt/Nile
  Delta coverage must be verified — likely sparse locally), satellite SM
  (SMAP enhanced 9 km daily radiometer product [R7]) and ERA5-Land (0.1°,
  hourly, soil layers 0–7/7–28/28–100/100–289 cm [R4]) as *model* references.
  Circularity warning: training PERN's model-field predictor against
  ERA5-Land teaches model→model agreement, not ground truth; ISMN is the
  defensible reference, ERA5-Land/SMAP are baselines to beat. Alignment:
  point probe vs 9 km/model cell; depth mismatch (probe 5 cm vs layer mean)
  must be declared. RF/GBM on (model SM, precip antecedent, texture, NDVI)
  plausible. → **B** (ISMN ingestion + local-coverage audit = preparation).
- **Soil temperature (°C, surface/0 cm; hourly).** Predictor already fetched
  (`soil_temperature_0cm`, assessment runner); ERA5-Land soil temp is the
  natural gridded reference-model [R4], ISMN many networks also report soil
  temp [R6]. But note duplication risk: if the "virtual sensor" merely
  re-serves Open-Meteo/ERA5-Land soil temp at a point, value-add ≈ 0; the
  defensible product is a *bias-corrected, depth-specified* estimate validated
  against ISMN holdout. → **B** (reference ingestion prep; low complexity).
- **Soil salinity / ECe (dS/m, saturated-paste extract; static–slow).**
  SoilGrids 2.0 has **no EC/salinity property** (verified property list [R5];
  PERN `soil-catalog.js` mirrors it). References exist globally: WoSIS ECe
  point data (18,148 top-layer points feeding a recent global 10 m estimation
  study [R10]) and a peer-reviewed ~1 km ECe/ESP dataset, 1980–2018, −55°…55°,
  from 42,984 ECe observations [R9]. Predictors in PERN: SoilGrids texture/CEC/
  pH/SOC + precip/ET/WaPOR AETI — plausible RF covariates, but ECe is
  heavy-tailed, irrigation/drainage-driven at field scale, and a global
  product already exists; without local lab samples PERN cannot beat it
  credibly. No PERN salinity reference ingested. → **C research** (regional
  pilot only where lab/WoSIS points are dense).

### 3.3 Water (all five) — PERN predictor base is essentially absent

PERN has no water-body mask/lake polygons, no discharge/depth predictors, and
0 canonical water rows (§1). GEMStat is a real global reference: >61M entries,
>31,000 stations, >90 countries (Jan 2026), 600+ parameters incl. temperature,
DO, pH, EC [R8] — but sampling is mostly monthly/manual, so temporal
alignment to hourly predictors yields few pairs; that is Track B to quantify.

- **Water temperature (°C).** Physically driven by air temp/solar/wind +
  lake depth/area (equilibrium-temperature models). Satellite route is
  stronger: Landsat thermal retrievals validate at MAE ≈1.34 °C for lake
  pixels >180 m from land (4.89 °C at shoreline mixed pixels) [R11] — i.e. a
  *retrieval product*, not an ML-from-weather guess. PERN lacks the S2/Landsat
  water-processing and water mask. → **C research** (pilot on named large
  lakes; air-temp-only regression for ungauged ponds is not defensible).
- **Turbidity (NTU) / TSS (mg/L).** Optical property (the exact reason PERN's
  frontend estimator was disabled, §1). Sentinel-2 retrieval of turbidity/TSS
  in inland waters is published and site-calibrated (empirical/semi-analytical/
  ML, water-type dependent) [R12]; PERN processes S2 only for NDVI and has no
  water reflectance/atmospheric-correction-for-water pipeline. Predictors at
  inference in PERN today: none for this target. → **C research** (lake-scale
  pilot with S2 bands + in-situ calibration samples; not a generic sensor).
- **Dissolved oxygen (mg/L).** Two different products must not be conflated:
  (a) DO *saturation* from water temp — deterministic physics, already PERN's
  tier-4 estimator, defensible only when labelled "saturation, not measured
  DO"; (b) actual DO depends on photosynthesis/respiration, stratification,
  BOD load, flow — not identifiable from PERN's current predictors (no wT, no
  chlorophyll, no discharge). GEMStat DO reference exists [R8] but pairing to
  PERN predictors is near-zero today. → **C research** for (b) (needs wT +
  chl-a/flow predictors); (a) is existing, not new.
- **Electrical conductivity (µS/cm).** Controlled by geology, effluent,
  groundwater inflow, discharge — none in PERN's predictor set. GEMStat EC
  reference exists [R8]; a model trained without lithology/flow predictors
  would memorize stations. Predictor gate fails. → **D not recommended**.
- **pH (unitsless).** PERN's own audit already disabled the pH estimator as
  unsupported from available inputs (§1). No new PERN predictor changes that
  verdict; GEMStat pH [R8] alone does not fix identifiability. → **D not
  recommended**.

### 3.4 Ecosystem / land beyond the existing NDVI product

- **EVI (Enhanced Vegetation Index, unitless).** Deterministic band index
  (blue/red/NIR) from the same Sentinel-2 scenes PERN already processes for
  NDVI (`sentinel2-processing.js`); EVI is more responsive in dense canopy and
  drought-stress contexts than NDVI [R13]. No training pairs needed; reference
  = the index itself (plus MODIS EVI cross-check). Not an ML virtual sensor —
  a product extension. → **A feasible-now** (lowest complexity on the list;
  value-add over NDVI is real but modest — label honestly).
- **LAI (m²/m²) / FPAR.** Operational MODIS LAI/FPAR exists at 500 m, 4-day
  composite (MCD15A3H v6.1) [R14] and can serve as gridded reference to train
  a Sentinel-2-index → LAI regression at field scale. Predictors (S2 indices)
  exist in PERN's pipeline; reference ingestion + raster pairing is the prep.
  RTM inversion (PROSAIL/SNAP) is the research-grade alternative. → **B**.
- **Vegetation Condition Index / Health Index (VCI/VHI, unitless drought
  stress).** Formula-simple (NDVI/TCI normalized by long-term min/max per
  pixel) but needs a multi-year NDVI climatology; PERN field series are short.
  Feasible if the climatology is borrowed from MODIS/AVHRR archives rather
  than PERN's own history [R13]. WaPOR NPP/AETI already covers adjacent
  productivity/ET ground — VCI/VHI must show they add irrigation-relevant
  signal beyond WaPOR+RSM before promotion. → **B** (climatology build =
  preparation).
- *Not scored (duplication guard):* ET/AETI and NPP are already WaPOR field
  products in PERN; re-deriving them as "virtual sensors" without new
  validation would relabel an existing product.

## 4. Scoring matrix

Scores 0–5 (5 = best) except **ImplComplexity = burden (5 = heaviest)**.
`PairedVol`: `U` = unknown/not DB-verified (Track B), numbers are assumed
orders from §1 evidence only. Gates per §0 override totals — no A without
reference + inference predictors.

| Candidate | Sci | Ref | Pred | PairedVol | Spatial | Temporal | Infer | Valid | User | ImplBurden | Class |
|---|---|---|---|---|---|---|---|---|---|---|---|
| PM2.5 (CAMS→ground) | 5 | 5 | 5 | U (~10² Cairo records/source; aligned U) | 4 | 4 | 5 | 5 | 5 | 2 | **A*** |
| PM10 (CAMS→ground) | 5 | 5 | 4 | U | 4 | 4 | 5 | 5 | 4 | 2 | **A*** |
| NO2 (CAMS→ground) | 5 | 4 | 5 | U | 4 | 4 | 5 | 4 | 5 | 2 | **A*** |
| EVI (S2 index) | 4 | 5 | 5 | n/a (deterministic) | 5 | 4 | 5 | 4 | 3 | 1 | **A** |
| O3 (CAMS→ground) | 4 | 3 | 4 | U (thin) | 3 | 3 | 4 | 3 | 4 | 3 | B |
| CO (CAMS→ground) | 4 | 2 | 3 | U (very thin) | 3 | 3 | 3 | 2 | 3 | 3 | B |
| Soil moisture 0–10 cm | 4 | 4 | 4 | U (ISMN overlap U) | 3 | 4 | 4 | 4 | 5 | 3 | B |
| Soil temperature 0 cm | 4 | 4 | 5 | U | 4 | 5 | 5 | 4 | 4 | 2 | B |
| LAI/FPAR from S2 | 4 | 4 | 4 | U (raster pairs buildable) | 4 | 4 | 3 | 4 | 4 | 3 | B |
| VCI/VHI stress | 3 | 3 | 3 | U (climatology needed) | 4 | 2 | 3 | 3 | 4 | 3 | B |
| SO2 (CAMS→ground) | 4 | 2 | 4 | U (very thin) | 3 | 2 | 4 | 2 | 2 | 3 | C |
| Soil salinity ECe | 3 | 3 | 3 | U (WoSIS points sparse) | 2 | 1 | 3 | 2 | 3 | 4 | C |
| Water temperature | 3 | 4 | 2 | U (~0 in PERN) | 2 | 3 | 2 | 3 | 4 | 4 | C |
| Turbidity/TSS | 3 | 3 | 1 | U (~0 in PERN) | 2 | 2 | 1 | 2 | 4 | 5 | C |
| Dissolved oxygen (actual) | 2 | 3 | 1 | U (~0 in PERN) | 2 | 2 | 1 | 2 | 5 | 4 | C |
| Water EC | 2 | 3 | 1 | U (~0 in PERN) | 2 | 2 | 1 | 1 | 3 | 4 | D |
| Water pH | 1 | 3 | 0 | U (0) | 2 | 2 | 0 | 1 | 4 | 3 | D |

*A = provisional on Track B confirming aligned paired volume above a stated
threshold (recommend ≥500 aligned pairs and ≥20 distinct reference sites per
pollutant before training; below that, demote to B).

## 5. Ranked summary

1. **PM2.5 / PM10 / NO2 CAMS→ground calibration (A\*)** — only candidates where
   reference, predictors, and a served-forecast precedent already coexist in
   PERN. Gate: beat raw CAMS on held-out stations.
2. **EVI from Sentinel-2 (A)** — deterministic product extension, no ML risk.
3. **Soil temperature, soil moisture (B)** — predictors already fetched;
   needs ISMN reference ingestion; modest value-add over serving the model
   field must be proven, not assumed.
4. **LAI/FPAR (B), VCI/VHI (B), O3 (B), CO (B)** — feasible with a defined
   preparation step each; expected skill/value below tier 1–3.
5. **SO2, soil ECe, water temperature, turbidity/TSS, actual DO (C)** —
   research pilots only, each needs a named-region/water-body scope and new
   predictors (true TROPOMI columns, lab samples, water mask + S2/Landsat
   thermal/optical processing) that PERN does not have today.
6. **Water EC, water pH (D)** — not identifiable from PERN predictors; pH
   non-identifiability is already PERN's audited position. Do not revive the
   disabled formulas under an ML label.

## 6. Validation design (applies to every A/B candidate)

- **Temporal holdout:** train on ≤ a cutoff season/year, test on the next
  (no random K-fold — autocorrelation leaks skill).
- **Spatial holdout:** leave-stations/leave-region-out blocks; report skill
  per held-out site class (urban background / traffic / rural; pooled stats
  hide representativeness failure).
- **Baselines to beat, in order:** raw CAMS/model field at the point;
  persistence; per-site linear calibration. A virtual sensor that cannot beat
  raw CAMS at held-out stations must not ship (consistent with PERN's P9/P10
  "no candidate robustly beats baselines → no promotion" stance).
- **Metrics:** MAE/RMSE + bias by concentration bin; interval coverage if
  intervals are emitted (PERN contract requires ordered bounds or an explicit
  no-interval limitation). Report n (aligned pairs), n sites, time span —
  Track B to supply from DB.
- **Leakage bans:** station ID as a feature for spatial-generalization claims;
  same-day reference leakage into predictors; training on simulated-fallback
  rows (adapters label them; they must be excluded from pairs).

## 7. Key risks / Track B asks

1. Aligned paired counts (CAMS×OpenAQ×Sensor.Community, hourly tolerance,
   unit-harmonized) per pollutant — decides A vs B demotion in §4.
2. ISMN station inventory overlapping PERN fields/AOI for soil moisture/temp.
3. Confirmation that Open-Meteo AQ `carbon_monoxide`/CAMS grid resolution and
   latency are inference-usable (values not assumed here).
4. Any water-body/field polygons in DB usable as a water-mask seed (none found
   in code reviewed).

## References (verified via web fetch/search, 2026-12-30)

- [R1] OpenAQ API docs + open data — https://docs.openaq.org/
- [R2] ESA Sentinel-5P/TROPOMI mission — https://www.esa.int/Applications/Observing_the_Earth/Copernicus/Sentinel-5P
- [R3] CAMS global reanalysis EAC4 (0.75°, 3-hourly, 2003–2025; PM2.5/PM10/NO2/O3/SO2/CO variables) — https://ads.atmosphere.copernicus.eu/datasets/cams-global-reanalysis-eac4
- [R4] ERA5-Land (0.1°, hourly, 1950–present; soil layers to 289 cm) — https://cds.climate.copernicus.eu/datasets/reanalysis-era5-land
- [R5] ISRIC SoilGrids 2.0 (250 m; property list has no EC/salinity) — https://docs.isric.org/globaldata/soilgrids/
- [R6] International Soil Moisture Network (in-situ soil moisture database) — https://ismn.earth/
- [R7] SMAP enhanced L3 radiometer soil moisture, 9 km daily — https://www.earthdata.nasa.gov/data/catalog/nsidc-cprd-spl3smp-e-002
- [R8] GEMStat global water-quality database (coverage/parameters) — https://gemstat.org/data
- [R9] Global soil salinity/sodicity dynamics, ~1 km ECe/ESP 1980–2018 (42,984 ECe obs.) — https://www.pnas.org/doi/10.1073/pnas.2013771117
- [R10] Global soil salinity estimation at 10 m from multi-source remote sensing (WoSIS ECe points) — https://spj.science.org/doi/10.34133/remotesensing.0130
- [R11] Landsat-derived lake surface water temperature validation (MAE ≈1.34 °C interior pixels) — https://pmc.ncbi.nlm.nih.gov/articles/PMC9680865
- [R12] Sentinel-2 turbidity/TSS measurement, Albufera of Valencia (ESAQS) — https://www.mdpi.com/2077-1312/11/10/1894
- [R13] MODIS EVI / vegetation-condition & stress indices background — https://www.droughtmanagement.info/enhanced-vegetation-index-evi
- [R14] MODIS LAI/FPAR 4-day 500 m (MCD15A3H v6.1) — https://www.earthdata.nasa.gov/data/catalog/lpcloud-mcd15a3h-061

PERN-internal sources cited inline (§1–§2): `docs/phase9/W2_PROGRESS.md`,
`docs/phase9/W6_PROGRESS.md`, `docs/phase10/W3_PROGRESS.md`,
`docs/phase10/W4_PROGRESS.md`; `pern-backend/services/derived-virtual-forecast.js`,
`sources/{cams,openaq,sensor-community,sentinel5p,open-meteo,power}-source.js`,
`soil-catalog.js`, `wapor-client.js`, `agri-assessment-runner.js`;
`pern-ai/app/forecasting/tasks.py`;
`pern-frontend/src/lib/virtual-sensor-estimators/{tier2,tier4}.ts`.
