# W7 Water Tracks — STATUS (Stage 4, 2026-12-31)

- **Worker:** W7 (Water). **Deliverable:** this file only, under
  `docs/phase11/stage4/experiments/water/`. No other file was created or
  modified by W7.
- **Targets:** `water-temp`, `do`, `turbidity` (portfolio IDs; Stage-3 folders
  `docs/phase11/model_portfolio/models/{water-temp,do,turbidity}/`).
- **Constraints honoured:** docs/research only; **no training, no synthetic or
  proxy labels, no form/email submission, no external sends, no code/config/
  migration/.env/DB change, no registry write, no Arena prompt**. The Stage-3
  verdicts (`DATA_INSUFFICIENT`, class C research-only) stand.
- **Evidence base (read-only):** the three target `MODEL_SPECIFICATION.md` +
  `DATA_READINESS.md`; `models/WATER_REJECTIONS.md`;
  `data/egypt/EGYPT_DATA_SOURCE_CATALOGUE.md` (the "W2 catalogue", dated
  2026-12-30, esp. §8, §10 actions 8–10, §13 Water);
  `data/egypt/STATION_DATA_ARCHITECTURE.md` (§3.4, §4.3, §5.5);
  `track-b-data.md` (§2–3 counts); `track-c-full.md` (§3.3);
  `model_portfolio.json` water block; frontend estimator code
  (`pern-frontend/src/lib/virtual-sensor-estimators/`).
- **Provenance of external claims:** W7 ran **no new web probes**. Every
  external URL below is copied from the W2 catalogue's verified set
  (§8/§10/§13). Global methods references [R11]/[R12] are cited by internal
  doc anchor only; their URLs are not reprinted because the W2 catalogue is
  this task's URL authority.

## Portfolio verdict at a glance

| Target | Canonical label rows (Track B, 2026-12-30) | Co-located pairs | Class / status | Can train now? |
|---|---:|---:|---|---|
| `water-temp` (`wT`, °C) | **0** (`sensor_readings` 0 / `device_readings` 0) | 0 | C research-only / `DATA_INSUFFICIENT` | **No** |
| `do` (`dO`, mg/L actual concentration) | **0** (0 / 0; no `do`/`dissolved_oxygen` alias) | 0 | C research-only / `DATA_INSUFFICIENT` | **No** |
| `turbidity` (`tb`, NTU/FNU) | **0** (`tb` key enumerated 0 in both tables) | 0 | C research-only / `DATA_INSUFFICIENT` | **No** |

The 2 canonical `ph` and 2 canonical `tds` rows in `device_readings`
(integration-esp32 only) do **not** unlock any water model: they never
co-occur with `wT`/`dO`/`tb`, and pH/TDS are not labels for these targets.
The 40 `demo_readings` ph/tds rows are simulated and excluded.

---

# 1. Target `water-temp` — Water temperature (°C)

## 1.1 Current 0-label reality

- Canonical `wT` rows: **0 in both physical tables** — `sensor_readings`
  (n=17) and `device_readings` (n=1799); Track B found no water-temperature
  alias key either. External/plane readings (n=1194) contain **0 water keys**.
- Same-record pairs `wT+ph+tds` (the `vdo` input set): **0 / 0**.
- No water-body identity plane is populated: no `water_bodies` table, no
  `EG-WB-*` code list file, and migrations stop at `0004_station_registry.sql`
  (grep for `water_body_id`/`environmental_observations`/`depth_top_cm` in
  `database/migrations/` returns nothing). The metadata columns exist only as
  **proposed DDL** in `STATION_DATA_ARCHITECTURE.md`.
- No water mask, no lake/river geometry, and no Landsat/Sentinel-3 thermal
  processing exist; PERN's Sentinel-2 pipeline is NDVI-only. The
  `turbidity` readiness note records 102 S2 acquisitions in the raster plane,
  but they are field/agriculture scenes with no water-reflectance or thermal
  extraction.
- Available today are **predictors only**: air temperature/humidity/wind/
  precipitation as grid products (NASA POWER 258 rows; Open-Meteo archive
  verified for the 2025 window) and radiation products (CAMS/Open-Meteo
  historical; not materialized as a PERN water feature set). Predictors are
  not labels.
- Counts are inherited from the 2026-12-30 Track B audit and the Stage-3
  `water-temp/DATA_READINESS.md`; W7 did not query a live database. Re-verify
  at unlock by re-running the Track B key enumeration and recording the date
  and raw counts.

## 1.2 Legitimate reference paths

Only paths grounded in W2-verified sources are legitimate. Full URLs and the
request/extraction schemas are in §4–§5; target-specific notes:

1. **NWQM/MWRI formal request (primary institutional path).** NWQM — National
   Water Quality Monitoring — is the verified national programme under MWRI
   with NWRC/CLEQAM/NRI/RIGW/DRI; the 2024 MWRI priorities PDF lists
   "Spatial Optimization of National Water Quality Monitoring Network in
   Egypt" (CLEQAM lead). Request Nile/lake temperature series and station
   metadata via MWRI/NWRC (§4 schema). Historical scale evidence: **69 Nile
   sites monitored biannually** (2003 reference, IWRA 2008). "NWQMS" as a
   named Egyptian system was **not verified** — do not target an "NWQMS API".
2. **EEAA continuous Nile sondes (highest-frequency path, data closed).** W2's
   vendor case (Xylem/YSI) reports EEAA's Central Water Quality Administration
   ran a programme from mid-2015 over "nearly 1,000 km … with 20 monitoring
   stations", EXO2 sondes every 30 min measuring **temperature, conductivity,
   salinity, TDS, DO, pH, fDOM**. Treat as vendor-published at article time,
   not a current official inventory. Pursue a data-sharing agreement; no
   public endpoint exists. The EEAA water request can be combined with the
   air-network request to `eeaa@moenv.gov.eg` (W2 action 10).
3. **GEMStat interactive extraction (only readily accessible multi-parameter
   global source; Egypt unknown).** GEMStat lists temperature among 600+
   parameters, but Egypt station/record counts are visible only inside the
   form-gated portal and W2 did not submit a form; the list of countries
   reporting 2024–25 data does **not** include Egypt. Use the §5 SOP; do not
   quote an Egypt number before observing it. Sampling is mostly
   monthly/manual → sparse pairing with hourly met.
4. **University / research collaboration and literature.** Cairo
   University/CUFE is a potential data-holder partner with **no verified open
   portal**; acquisition is by collaboration/data-sharing agreement. The
   W2-verified Nile literature (IWRA 2008; World Bank P118090/P1180C0; MWRI
   2024 priorities; the Xylem case) documents programmes, not downloadable
   label sets (§6).

**Satellite thermal note:** Landsat/TIRS or Sentinel-3 lake surface
temperature is a legitimate **retrieval product / baseline**, not a label
source for an ML-from-weather model (training against it would be
model-to-product agreement). Track C §3.3 [R11] reports ~1.34 °C MAE only for
lake interior pixels >180 m from land vs ~4.89 °C at shoreline mixed pixels.
PERN lacks the water mask and thermal pipeline, so this is a future product
path requiring independent in-situ validation, not a current shortcut.

## 1.3 Required metadata

Every accepted temperature series must carry, per the proposed
`environmental_observations` contract (§7.1):

- **Water-body identity (mandatory):** `water_body_id` (`EG-WB-*` local code
  from the not-yet-created `water-bodies/egypt-water-bodies.v1.json`),
  `water_body_name`, `water_body_type` (river/canal/drain/lake/reservoir/
  pond/coastal/…), provider/station id, coordinates with provenance, and
  river chainage where available. GEMStat/provider body codes go into
  `aliases`, never used to auto-merge bodies.
- **Depth:** sample depth (`depth_top_cm`/`depth_bottom_cm`,
  `depth_reference='water_surface'`); surface grabs are 0–0.5 m and compare
  only to surface/skin layer; total `water_depth_m` for stratification and
  shoreline/deep classification.
- **Time/season:** UTC timestamp with precision and averaging statistic;
  continuous logger vs grab; coverage of **≥1 full seasonal cycle** (the
  gate; define Nile hydrological seasons with NRI/MWRI rather than assuming
  them).
- **Method/QA:** instrument model/sensor id (thermistor/sonde), calibration,
  `sample_method` (continuous/profile/grab), lab method where applicable,
  quality class/grade and flags, units °C.
- **Provenance/licence:** provider, programme, source document, attribution
  and research-use terms.

## 1.4 Feature requirements (inference-time candidates)

| Feature | Source | State in PERN |
|---|---|---|
| Air temperature, humidity, wind, precipitation | POWER / Open-Meteo / ISD | Grid products verified; not a water feature table |
| Solar radiation | CAMS / Open-Meteo historical | Available externally; radiation store/feature absent per portfolio JSON |
| Day-of-year, hour | Derived | Available |
| Elevation | Terrain/grid | Not assembled for water points |
| Water-body class, area, depth, flow/stratification metadata | New water-body geodata + provider metadata | **Absent** (no mask/table) |
| Discharge / flow state | MWRI/NRI hydrology | **Absent** |
| Upstream/neighbour body temperature | External stations | **Absent** |
| Satellite thermal (Landsat/TIRS, S3) | EO pipeline | **Not processed** (strongest spatial route, product not label) |

Air-temperature-only regression is explicitly **not defensible for ungauged
ponds** (Track C §3.3); depth/area/flow metadata are needed for a credible
energy-balance model.

## 1.5 Baseline (pre-registered; no results exist yet)

1. Air-temperature regression with seasonal term, `Tw = a + b·Ta + c·sin(...)`
   (declared **weak** baseline).
2. Per-water-body climatological seasonal curve.
3. Equilibrium-temperature / surface heat-budget model.
4. Direct satellite thermal retrieval where processed (product baseline).
5. Persistence for continuous series.

No baseline number may be reported until real grouped data exist. The
existing `vdo` formula consumes `wT`; it does not produce it.

## 1.6 Grouped-by-water-body validation

- **Group key = `water_body_id`.** Random row splits are invalid (same body
  leaks across train/test). Outer split: leave-one-water-body-out (LOWO);
  inner/temporal: chronological + seasonal holdout, with diurnal holdout for
  continuous loggers.
- Hard identity filter: predictor and label must share the body code; grid
  products without a body assignment are matched only by polygon containment
  against a future mask, otherwise reported `water_body_unresolved` — never
  nearest-coordinate matched. No cross-body matching on distance alone.
- Stratify **interior vs shoreline** pixels/samples (180 m mixed-pixel rule)
  and by depth layer; report MAE/RMSE/bias plus residual seasonality and
  diurnal bias. Leakage guards: no satellite thermal used as both feature and
  label; no future met.
- **Gate (specification):** ≥3 independent water bodies, each with ≥1 full
  seasonal cycle and co-located met predictors, before Arena experimentation.
  Portfolio JSON records a smaller **pilot acceptance** condition — one named
  body with one co-located logger season that beats the air-temp/equilibrium
  baselines; this permits a single-body pilot study but **not** a
  cross-water-body generalization claim. Current bodies meeting the gate:
  **0**.

## 1.7 Exact blocker

**No authorized, metadata-complete in-situ water-temperature series exists
for even one named Egyptian water body in PERN or in hand, and the
water-body identity/depth/method plane needed to hold such a series is itself
unbuilt; external Egypt coverage (GEMStat) is unverified behind a form and
NWQM/EEAA data are closed formal-request resources.** Unblock = (a) submitted
and granted NWQM/MWRI or EEAA request **or** a GEMStat portal extraction
showing real Egypt temperature records, (b) the `EG-WB-*` code list +
observation schema, and (c) ≥1 body/season of co-located met before any
modelling.

---

# 2. Target `do` — Actual dissolved oxygen concentration (mg/L)

## 2.1 Current 0-label reality

- Canonical `dO` rows: **0 / 0**; Track B found no `do` or
  `dissolved_oxygen` alias. Co-located water panel pairs are all 0:
  `wT+ph+tds` 0, `tds+dO+ph+wT` 0, `ph+wT` 0. The 2 `ph`/`tds` device rows
  never co-occur with `dO`.
- The existing Tier-4 `vdo` is a **deterministic saturation polynomial**, not
  measured DO and not labels. Code
  (`pern-frontend/src/lib/virtual-sensor-estimators/tier4.ts`) computes
  `DO_sat = 14.6 − 0.4T + 0.008T² − 0.0001T³`, with ad-hoc TDS
  (`−tds·0.00015`) and pH (`+(ph−7)·0.15`) adjustments, clamped to 1–14, and
  returns null when `wT` is missing or a real `dO` exists. The estimator
  audit (`status.ts`) flags mid-range fit, under-prediction at ≥25 °C, and
  non-salinity TDS corrections. It remains a formula and must not be used as
  truth or as a training target.
- No DO probe/Winkler lab panel, no chlorophyll, nutrients, BOD, discharge or
  stratification data exist in PERN.
- External GEMStat/NWQM DO coverage for Egypt is **UNKNOWN — not verified**
  (`do/DATA_READINESS.md`).

## 2.2 Legitimate reference paths

1. **NWQM/MWRI formal request.** NWQM/CLEQAM/NRI water-quality monitoring
   includes DO among standard parameters; request DO concentration series
   (surface + depth profiles where held), co-measured panel, calibration and
   method metadata via MWRI/NWRC using §4. The 69-site biannual NWRC history
   (IWRA 2008) indicates lab/grab DO records may exist even where continuous
   series do not.
2. **EEAA sonde route.** The Xylem vendor case explicitly lists **DO** among
   the 30-min EXO2 parameters for the ~20 Nile stations — the strongest
   potential high-frequency DO label source if a data-sharing agreement is
   reached. Vendor-published parameter list; current status/availability
   unconfirmed; no open endpoint.
3. **GEMStat interactive extraction.** DO is a core GEMStat parameter
   (Track C §3.3 [R8]); Egypt counts/depth/method are unknown until the
   portal is inspected (§5). Monthly/manual sampling pairs poorly with hourly
   drivers; architecture mandates day-scale pairing for grab samples.
4. **University / literature.** CUFE collaboration for Nile DO/metabolism
   studies and lab panels; W2-verified literature (§6) supplies programme and
   method context only. Any Winkler titration or calibrated optical/
   electrochemical probe campaign run by PERN partners is a future
   **primary** source, not a current one.

**Quantity rule:** request and store **concentration mg/L** separately from
**% saturation**. A saturation value derived from temperature is a physical
feature/baseline, never the label.

## 2.3 Required metadata

- **Identity:** same `water_body_id`/body type/station/chainage requirements
  as §1.3; moving-boat profiles carry body identity per observation.
- **Depth:** DO is strongly stratified — record sample depth and total
  `water_depth_m`; surface vs profile layer matching; stratification/
  thermocline context.
- **Time/season:** exact sample timestamp (diurnal cycle is essential for DO
  metabolism); ≥1 season including bloom/stratification and low-flow/hypoxia
  periods; time precision and averaging (instant probe vs composite).
- **Method/QA:** sensor type (optical vs electrochemical), calibration
  history, or **Winkler titration** lab method (the architecture example uses
  `EPA 360.1` membrane electrode as a sample record); `sample_method`;
  detection limits; QA/QC flags; units mg/L; saturation and salinity if
  reported.
- **Panel metadata:** co-located `wT`, pH, EC/TDS/salinity, turbidity,
  chlorophyll-a, nutrients, BOD, flow/discharge, weather — without these the
  target is not identifiable beyond saturation.
- **Provenance/licence** as §7.1.

## 2.4 Feature requirements (target-state; nearly all absent)

| Feature | Role | State |
|---|---|---|
| Water temperature `wT` | Solubility + metabolism | **0 rows** (track 1) |
| pH, EC/TDS/salinity | Chemistry / correction | 2 unpaired ph/tds rows only |
| Chlorophyll-a / algal biomass | Photosynthesis | Absent (sonde/lab/S2) |
| PAR / irradiance | Photosynthesis driver | External product, not materialized for water |
| Discharge / re-aeration | Reaeration | Absent |
| BOD / organic load / N–P nutrients | Respiration demand | Absent (no lab panel) |
| Depth / stratification profile | Stratification | Absent |
| Time-of-day, season | Diurnal/seasonal metabolism | Derivable |
| Turbidity | Light/primary-production context | 0 rows (track 3) |

PERN's current predictor base cannot identify actual DO: saturation is
temperature-determined, while concentration additionally depends on biology,
aeration, organic load, nutrients and flow.

## 2.5 Baseline

1. **`vdo` saturation formula** — weakest physical reference/baseline only;
   an actual-DO model must demonstrate information **beyond** saturation, and
   must never be validated against `vdo` output as truth.
2. Persistence (for continuous series).
3. Seasonal/site climatology.
4. Regression (RF/GBM) **only if** a co-located multi-variable panel exists.

## 2.6 Grouped-by-water-body validation

- Group by `water_body_id`; leave-one-water-body-out after multi-body data;
  per-site time-blocked holdout preserving diurnal cycles; seasonal holdout
  that includes bloom/stratification and low-DO events.
- Pairing: monthly grabs use day-scale windows (same-day predictor or monthly
  aggregate), never arbitrary hourly values presented as contemporaneous.
- Metrics: MAE/RMSE/bias; bias by temperature/oxygen regime; **hypoxic-event
  recall/precision**; residual analysis vs temperature and chlorophyll-a.
- Leakage guards: no concurrent DO-derived features; no future drivers; no
  saturation formula used as label.
- **Gate:** ≥3 water bodies, ≥1 full season, a paired DO + predictor panel,
  and documented calibration before Arena work. JSON acceptance adds that the
  model must beat persistence and explain variance beyond the saturation
  formula. Current bodies/panels: **0**.

## 2.7 Exact blocker

**Zero measured DO concentration rows and zero co-located driver panel, with
`wT` itself absent and no chlorophyll/flow/BOD predictors; the only DO-like
value in the system (`vdo`) is a saturation formula that cannot serve as
truth, and external DO records are closed (NWQM/EEAA) or form-gated with
unknown Egypt coverage (GEMStat).** Unblock = an authorized calibrated DO
series (sonde or Winkler) with co-located `wT` + chemistry/biology/flow
drivers, body/depth/method metadata, and ≥1 season of diurnal coverage.

---

# 3. Target `turbidity` — Turbidity (NTU/FNU) / TSS (mg/L)

## 3.1 Current 0-label reality

- Canonical turbidity key `tb`: **0 rows** in both physical tables (the key
  was enumerated and absent; no alias rows). No in-situ NTU/FNU/TSS labels
  exist.
- The Tier-4 `vtb` estimator is **disabled and returns null**
  (`tier4.ts` estimateTurbidity; `status.ts` category
  `D_unsupported_proxy`, audit date 2026-10-27). Its old TDS/DO/pH/wT mapping
  was removed because turbidity is an optical scattering property and TDS is
  dissolved mass — not identifiable from chemistry variables. It must **not**
  be revived as an ML model.
- The remote-sensing route is also unprepared: Sentinel-2 raster scenes exist
  (102 acquisitions per the target readiness doc) but PERN processes S2 only
  for NDVI — there is **no water mask, no water-specific atmospheric
  correction, no water-reflectance extraction, and no glint/adjacency
  flagging**. Without in-situ labels the optical route cannot be calibrated
  or validated for Egyptian Case-2 waters.
- External GEMStat turbidity coverage is **UNKNOWN** and expected sparse;
  research datasets are possible but not Egypt-validated
  (`turbidity/DATA_READINESS.md`).

## 3.2 Legitimate reference paths

1. **In-situ sample/sonde campaigns (primary).** NTU/FNU probe readings or
   TSS gravimetric lab samples co-timed with Sentinel-2 overpasses, carrying
   method and water-body identity. Such campaigns do not yet exist in PERN;
   they would be run with an academic/agency partner (CUFE/NRI/CLEQAM).
2. **NWQM/MWRI formal request.** Request turbidity/TSS and associated
   optical/solids parameters from NWQM/CLEQAM/NRI monitoring and drainage
   (DRI) programmes via §4; ask explicitly for the analytical standard
   (EPA 180.1 vs ISO 7027 vs gravimetric TSS) and depth.
3. **EEAA sonde route — parameter caveat.** The W2-verified Xylem vendor
   parameter list for the ~20 Nile EXO2 stations is **temperature,
   conductivity, salinity, TDS, DO, pH, fDOM — turbidity is not listed**.
   fDOM is a fluorescence proxy for organic matter, **not** turbidity. Do
   not assume the EEAA programme holds turbidity; ask in the combined request
   whether turbidity/TSS sondes or lab assays were added later.
4. **GEMStat interactive extraction.** Turbidity/TSS may exist among GEMStat's
   600+ parameters but is described as sparse; Egypt availability is unknown
   pending the §5 portal workflow.
5. **University/literature.** Partner calibration campaigns and published
   regional algorithms; the W2-verified Nile literature (§6) documents
   monitoring programmes but no open turbidity dataset. Global S2
   turbidity/TSS retrieval literature is cited internally as Track C [R12]
   (Albufera/Valencia ESAQS example) — methods are water-type dependent and
   are not Egyptian validation.

**Unit rule:** NTU (EPA 180.1-style nephelometry) and FNU (ISO 7027) are
different instrument standards and must not be silently merged; TSS mg/L is a
different quantity with a site-specific relationship to turbidity. Store
them as separate variables with method metadata.

## 3.3 Required metadata

- **Identity:** `water_body_id`, body type (lake/river/canal/drain/coastal),
  station or sample point, chainage for rivers/drains; moving-boat samples
  carry per-observation location.
- **Depth:** sample depth relative to `water_surface`; surface vs profile;
  total depth; for optical validation also **Secchi depth** if measured and
  the optical depth/vertical homogeneity context.
- **Time/season:** exact sample time (to compute overpass time difference),
  season and event state (runoff/flood/drainage release); ≥2 bodies across
  seasons per the gate.
- **Method/QA:** instrument + standard (**EPA 180.1 NTU vs ISO 7027 FNU**),
  calibration standards, or TSS gravimetric method; wavelength/channel for
  optical instruments (the architecture example cites an 860 nm nephelometric
  channel); replicates, blanks, detection limits, QA flags.
- **EO match metadata (remote path):** S2 product/level, overpass timestamp,
  time delta, water atmospheric-correction version, water-mask version,
  glint/adjacency/cloud flags, pixel footprint and shoreline distance.
- **Provenance/licence** as §7.1.

## 3.4 Feature requirements

| Feature | Source | State |
|---|---|---|
| In-situ turbidity/TSS labels | Campaign / NWQM / GEMStat | **0 rows** |
| S2 water-surface reflectance bands (incl. red/NIR) | Sentinel-2 L2A + water atmospheric correction | Scenes present; **water extraction pipeline absent** |
| Water mask + pixel selection | New water-body geodata | **Absent** |
| Sun-glint / adjacency / shallow-bottom flags | Preprocessing | **Absent** |
| Discharge / rainfall event context | Hydrology + met | Met partial; discharge absent |
| Ancillary WQ (chl-a, CDOM/fDOM, TSS) | Sonde/lab | Absent |

A generic global reflectance→turbidity model is not defensible: published
empirical/semi-analytical/ML algorithms are calibrated per water type, and
Egyptian inland/coastal waters (including Case-2 and shallow/lake-bottom
effects) require local samples.

## 3.5 Baseline

1. Single-band or band-ratio empirical algorithm (e.g. red/NIR ratio)
   calibrated on the local samples.
2. Semi-analytical retrieval.
3. Per-point persistence / turbidity climatology.
4. For chemistry-only inputs: **no model** — `vtb` stays disabled; TDS is not
   an optical proxy.

## 3.6 Grouped-by-water-body validation

- Group by `water_body_id`; **leave-water-body-out and leave-date-out**
  splits (a date can span multiple bodies/scenes); chronological holdout
  including runoff events; overpass time-window sensitivity analysis.
- Match samples to the same overpass only; samples outside the declared
  window are excluded, not interpolated. Apply the 180 m shoreline mixed-pixel
  rule and flag/remove shallow-bottom, glint and adjacency pixels.
- Metrics: MAE/RMSE/bias, error stratified by NTU/FNU regime and water type,
  high-turbidity event detection, and separate reporting for NTU vs FNU vs
  TSS. Leakage guard: no TDS/chemistry proxy features presented as optical
  retrieval; no scene used both for calibration and validation across the
  grouped split.
- **Gate (specification):** co-located in-situ turbidity + features across
  **≥2 water bodies and seasons**. JSON pilot condition: one named body + a
  working reflectance pipeline + a co-located sample campaign that beats the
  band-ratio baseline. Current bodies/samples: **0**, and the reflectance
  pipeline does not exist.

## 3.7 Exact blocker

**No in-situ NTU/FNU/TSS label exists with method and water-body identity,
and PERN has no water-mask/water-reflectance extraction pipeline to generate
the optical features; the only historical estimator (`vtb`) is a disabled
chemistry proxy, the EEAA vendor sonde list does not include turbidity, and
GEMStat turbidity is sparse with unknown Egypt coverage.** Unblock = a
calibrated sample/sonde campaign co-timed with S2 overpasses on ≥2 named
water bodies across seasons **plus** the water-mask/reflectance pipeline;
external NWQM/GEMStat turbidity records can accelerate labels but cannot
replace method metadata or local optical calibration.

---

# 4. Shared reference path A — NWQM/MWRI formal request schema (template)

**Status:** prepared template only. W7 sent nothing. No API or endpoint is
assumed; the W2 catalogue explicitly bans inventing an "NWQMS API". Submit
through the official channels verified by W2: MWRI `https://www.mwri.gov.eg/`
and NWRC `http://www.nwrc-egypt.org/` / `https://nwrc.gov.eg/`; the 2024
priorities PDF names CLEQAM (lead), RIGW, DRI, NRI, CMRI, WMRI and the
Groundwater Sector. EEAA water data can be requested with the combined
air+water letter to `eeaa@moenv.gov.eg` (W2 action 10).

```yaml
# PERN water-quality reference-data request — schema v0.1 (TEMPLATE, not sent)
request:
  prepared: 2026-12-31
  prepared_by: "<name / organization / contact>"
  channel: "Formal written data request via MWRI/NWRC; EEAA route eeaa@moenv.gov.eg"
  programme_references:
    - "MWRI 2024 priorities: Spatial Optimization of NWQM Network (CLEQAM lead)"
    - "World Bank P118090 ICR (2017); P1180C0 PAD (2012) — NWQM programme"
    - "IWRA 2008: 69 Nile sites, biannual MWRI/NWRC monitoring (2003)"

requester_and_legal:
  organization: "<university/company/research group>"
  purpose: "Non-commercial environmental-model validation and research"
  instrument: "Data-sharing / research collaboration agreement or MOU"
  requested_licence: "Internal research use; publish aggregate validation metrics;
                       retain raw data only under agreement; no redistribution"
  attribution: "Originating agency/institute + NWQM/EEAA programme + PERN Phase 11"
  publication_review: "<offer final report / agency review window>"

spatial_scope:
  water_bodies:
    - "Nile main stem, Rosetta/Damietta branches, major canals and drains"
    - "Northern lakes: Mariout, Edku, Burullus, Manzala; Lake Nasser"
    - "Suez/Red Sea and Mediterranean coastal waters (if held)"
    - "Groundwater aquifers/wells via RIGW only as a separate groundwater medium"
  station_selection: "All NWQM/NRI/CLEQAM Nile stations, or a defined subset"
  selection_keys: ["official station id", "station name", "chainage km",
                   "governorate", "lat/lon", "water body", "bbox"]
  require_station_metadata: true

temporal_scope:
  start: "<YYYY-MM-DD>"
  end: "<YYYY-MM-DD>"
  finest_resolution: "Continuous sonde (e.g. 30-min) if held; otherwise grab/lab dates"
  seasonal_coverage: "At least one full annual cycle per water body; request multi-year if available"
  event_periods: ["Nile flood/rising", "recession/low-flow", "drainage releases",
                  "heatwaves", "reported fish-kill/hypoxia events"]

variables:   # canonical PERN key | requested source parameter | unit | depth/method
  - {canonical: wT,  parameter: "water temperature",            unit: "degC", depth: "surface + profiles", method: "sonde/thermistor; lab"}
  - {canonical: dO,  parameter: "dissolved oxygen CONCENTRATION", unit: "mg/L", depth: "surface + profiles", method: "optical/electrochemical calibrated; Winkler"}
  - {canonical: dO_sat, parameter: "DO saturation percent (if held separately)", unit: "%", depth: "same", method: "derived — keep distinct from mg/L"}
  - {canonical: tb,  parameter: "turbidity",                    unit: "NTU or FNU (state standard)", depth: "surface", method: "EPA 180.1 / ISO 7027"}
  - {canonical: tss, parameter: "total suspended solids",       unit: "mg/L", depth: "surface", method: "gravimetric standard (name it)"}
  - {canonical: ph,  parameter: "pH",                           unit: "units", depth: "surface", method: "lab/sonde method"}
  - {canonical: ec,  parameter: "conductivity / salinity / TDS", unit: "uS/cm, PSU, mg/L", depth: "surface + profiles", method: "sonde/lab"}
  - {canonical: chla, parameter: "chlorophyll-a",               unit: "ug/L", depth: "surface", method: "extraction/fluorescence"}
  - {canonical: nutr, parameter: "N and P species (NO3/NO2/NH4/PO4/TN/TP)", unit: "mg/L or ug/L (state basis)", depth: "surface", method: "lab standard"}
  - {canonical: bod, parameter: "BOD5 / COD",                   unit: "mg/L", depth: "surface", method: "5-day assay / standard"}
  - {canonical: flow, parameter: "discharge / water level / velocity", unit: "m3/s, m", depth: "n/a", method: "gauging station"}

per_observation_metadata_required:
  - "water body id/name/type; station id; chainage; lat/lon + datum"
  - "sample depth top/bottom and reference; total water depth"
  - "sample method: grab/composite/profile/continuous; exact timestamp + timezone"
  - "instrument model/id; calibration dates; lab name + method code/name"
  - "QA/QC flags; detection limits; units; missing-value codes; replicate info"

delivery:
  format: "CSV/XLSX/NetCDF with data dictionary; or secure API if one exists"
  encoding: "UTF-8; ISO 8601 timestamps with timezone"
  transfer: "Agency portal / secure transfer / physical media per policy"
```

**Target-specific minimum viable asks**

| Target | Minimum ask to unblock a pilot |
|---|---|
| `water-temp` | ≥1 named body, ≥1 year (prefer continuous) temperature series with depth + station metadata + co-located air met source |
| `do` | ≥1 named body, ≥1 season of DO mg/L (continuous preferred) **plus** simultaneous wT and at least pH/EC; chl-a/flow/BOD if held; calibration records |
| `turbidity` | ≥2 bodies/seasons of turbidity (state NTU/FNU standard) or TSS with method/depth and exact sample times sufficient for S2 overpass matching |

**EEAA addendum:** ask whether the ~20-station continuous Nile programme
(current status of the mid-2015 Xylem deployment unconfirmed) still operates,
its current parameter list (the vendor list omits turbidity), data-sharing
terms, and whether the gated 2026 *Guide for Continuous Real-Time
Water-Quality Monitoring Stations*
(`https://www.eeaa.gov.eg/QualityReport/Index`) describes the current
network. Register an EEAA account only through the official site; W7 did not.

---

# 5. Shared reference path B — GEMStat interactive extraction SOP

Verified facts (W2 catalogue §8.1/§13): >61 million entries, >31,000
stations, >90 countries; records span 1906–2023; 600+ parameters; station
types 61% river / 23% groundwater / 11% lake / 4% reservoir; Africa ~2% of
stations; Egypt is **not** on the list of countries reporting 2024–25 data.
Self-service downloads are capped at **675 stations**; larger selections use
the custom request. An open-licensed subset (CC BY 4.0 or equivalent) is
published annually on Zenodo.

**Step-by-step (browser, interactive; no API key exists):**

1. Open the portal `https://portal.gemstat.org/applications/` (data portal
   entry verified at `https://gemstat.org/data-gemstat/data-portal/`; project
   root `https://gemstat.org/data-gemstat/`; coverage page
   `https://gemstat.org/about/data-availability/`).
2. Filter country = **Egypt** (and separately inspect Nile catchment
   selection, since catchment view may include transboundary stations).
3. **Before requesting anything, record the unknowns** in the table below —
   this is the exact data W2 left open (catalogue open unknown #3).
4. For each target parameter (`temperature`, `dissolved oxygen`,
   `turbidity`/`TSS`), record station count, record count, year range, depth
   fields, method fields, sampling frequency, station type and data provider.
5. Select stations and submit the contact/download form; links are emailed.
   If the selection exceeds 675 stations, use the custom-data-request route
   `/data-gemstat/data-portal/custom-data-request/` as printed in W2 §8.1
   (relative to the verified data-portal base
   `https://gemstat.org/data-gemstat/data-portal/`).
6. Independently snapshot the Zenodo open subset
   (`https://doi.org/10.5281/zenodo.13881899`) and check whether Egypt
   stations are included; preserve per-station provider attribution and the
   mandatory UNEP GEMS/Water + originator credit.
7. Land raw payloads under the architecture's append-only raw archive
   convention (`data/egypt/raw/gemstat/...`, with `_request.json`,
   `_source.json`, `_SHA256SUMS`) — implementation is a later worker; W7
   creates no data files.
8. Pair only under the §7 temporal/depth/identity rules and only after PERN
   has the corresponding water predictors; monthly grabs pair to same-day
   model/retrieval values or monthly aggregates, never to fabricated hourly
   values.

**Portal extraction record (to fill during the interactive session — do not
pre-fill or guess):**

| Field | Temperature | DO | Turbidity/TSS |
|---|---|---|---|
| Egypt stations (n) | UNKNOWN | UNKNOWN | UNKNOWN |
| Records / year range | UNKNOWN | UNKNOWN | UNKNOWN |
| Station types (river/lake/GW) | UNKNOWN | UNKNOWN | UNKNOWN |
| Depth reported? | UNKNOWN | UNKNOWN | UNKNOWN |
| Method/QA reported? | UNKNOWN | UNKNOWN | UNKNOWN |
| Sampling frequency | UNKNOWN (expected monthly/manual) | UNKNOWN | UNKNOWN |
| Provider / licence | UNKNOWN | UNKNOWN | UNKNOWN |
| In Zenodo subset? | UNKNOWN | UNKNOWN | UNKNOWN |

---

# 6. Shared reference paths C–D — Universities and verified Nile literature

## 6.1 University / research collaboration

- **Cairo University / Faculty of Engineering (CUFE):**
  `http://www.eng.cu.edu.eg/` — W2 found irrigation/hydraulics and
  environmental-engineering groups but **no open environmental-data portal or
  API**. Treat as a data-holder/research partner for Nile water quality,
  hydrology, sonde/lab calibration and student field campaigns; acquisition
  is by data-sharing agreement, not download. Cairo University also names the
  historical AERONET site `Cairo_University` (2004–05), but that record is
  atmospheric column water vapour/aerosol — **not** a water-quality source.
- **Nile Basin Initiative:** `https://nilebasin.org/` hosts water-quality
  monitoring/QA training material; a basin information system may exist but
  access was not probed (❓). Regional context only until verified.
- **IGRAC Egypt groundwater profile:** `https://un-igrac.org?p=3974` documents
  223 MWRI groundwater monitoring wells in 41 priority zones (annual or less)
  and states Egypt has no open groundwater data and requests go through MWRI.
  Groundwater is a separate `medium='groundwater'` track; it does not supply
  surface-water temp/DO/turbidity labels.
- Catalogue open unknown #10 records that Egyptian academic literature
  datasets were **not** searched (search rate limits). A future dedicated
  literature/data search is legitimate, but every new URL must be fetched and
  verified and added to the W2 catalogue before it is cited or used; W7 adds
  no new URLs.

## 6.2 Research literature / programme evidence — W2-verified URLs only

These are the only Nile-water references the W2 catalogue verifies. **None is
an open label download**; they establish programme existence, scale,
parameters, methods and request routes.

1. **IWRA 2008 Nile monitoring paper** —
   `https://www.iwra.org/congress/2008/resource/authors/abs894_article.pdf`
   — 69 Nile sites monitored by MWRI/NWRC on a biannual basis (2003
   reference); NATO real-time water-quality warning project then deploying.
2. **World Bank P118090 ICR (2017)** —
   `https://documents1.worldbank.org/curated/en/409511497278130804/txt/ICR-Main-Document-P118090-2017-06-01-13-59-FINAL-06072017.txt`
   — NWQM programme/institutional context.
3. **World Bank P1180C0 PAD (2012)** —
   `https://documents1.worldbank.org/curated/en/201241468022760012/txt/616700PAD0P1180C0disclosed070110120.txt`
   — NWQM design and institutions.
4. **MWRI 2024 priorities PDF** —
   `https://www.mwri.gov.eg/wp-content/uploads/2024/10/MWRI-Priorities_CWW-2024.pdf`
   — current NWQM network optimization; CLEQAM lead with RIGW/DRI/NRI/CMRI/
   WMRI and Groundwater Sector.
5. **Xylem/SmartWater vendor case (EEAA Nile sondes)** —
   `https://smartwatermagazine.com/news/xylem-inc/xylems-water-monitoring-program-helps-protect-nile`
   — ~20 stations over ~1,000 km, EXO2 30-min, temp/conductivity/salinity/
   TDS/DO/pH/fDOM; vendor-published at article time; **no turbidity parameter
   listed**.
6. **NBI water-quality materials** — `https://nilebasin.org/` (training/QA
   module; data system not probed).
7. **IGRAC groundwater profile** — `https://un-igrac.org?p=3974` (groundwater
   only; see §6.1).

Global methods literature used by the portfolio — lake thermal retrieval
(Track C [R11]) and Sentinel-2 turbidity/TSS (Track C [R12]) — is recorded in
`docs/phase11/track-c-full.md` §3.3 and reference list. It supports method
choice and expected error regimes; it is **not** Egyptian reference data and
its URLs are outside this task's W2-only citation set.

---

# 7. Shared metadata and grouped-validation contract

## 7.1 Metadata contract (from STATION_DATA_ARCHITECTURE.md §3.4, §4.3, §5.5)

The proposed `environmental_observations` row carries (excerpt of the
proposed DDL; **not yet migrated**):

- Identity/time: `record_key`, `canonical_station_id`, `provider`,
  `provider_station_id`, `domain='water'`, `medium`
  (`surface_water`/`groundwater`/…), `variable`, `value_numeric`, unit,
  `observed_at`/`observed_at_end`, lat/lon pair.
- Water body: `water_body_id VARCHAR(100)`, `water_body_name`,
  `water_body_type` enum (`river, stream, canal, drain, lake, reservoir,
  pond, wetland, estuary, coastal, sea, groundwater_aquifer, spring, well,
  other`), `water_depth_m`.
- Depth: `depth_top_cm`, `depth_bottom_cm`, `depth_reference`
  (`ground_surface, water_surface, sediment_surface,
  sensor_height_above_ground, other`).
- Method: `lab_name`, `lab_method_code` (e.g. `EPA 360.1`, `EPA 180.1`,
  `ISO 7027`), `lab_method_name`, `extraction_method`, `sample_method`
  (`grab|composite|profile|continuous|…`), `instrument_model`,
  `instrument_sensor_id`.
- Quality/lineage: `quality_class`
  (`reference|regulatory|low_cost_citizen|sensor_community|grid_product|
  unknown`), `quality_grade` A–D, `quality_flags`, `provenance`, `geo_scope`,
  `metadata JSONB`.

The curated body list `water-bodies/egypt-water-bodies.v1.json` is proposed
with entries `{id, name, type, aliases[], region, source, sourceRef,
geometryRef?}`; IDs are PERN-local (`EG-WB-*`, aquifers `EG-AQ-*`) and must
cite a source; no coordinates/polygons are invented. The architecture's
worked example is Nile main stem at Cairo (Rawda), `EG-WB-NILE-MAIN`,
chainage 950 km, total depth 4.2 m, sample at 20 cm below surface,
`sampleMethod: grab`, DO method `EPA 360.1`.

**Season requirement:** every accepted dataset must span at least one full
annual cycle per body; validation uses seasonal blocks. Nile-specific
hydrological season labels (flood/rising, recession, low flow) should be
defined with NRI/MWRI metadata rather than hard-coded by W7.

## 7.2 Pairing and validation rules (water-specific)

- **Hard identity filter:** label and predictor share `water_body_id`;
  otherwise `water_body_unresolved`. Never match two bodies by nearest
  coordinate; for rivers prefer chainage/hydro-network distance and flag
  `haversine_no_chainage` when falling back.
- **Depth:** surface grabs (0–0.5 m) pair only with surface/skin products;
  profiles match the corresponding layer; `water_depth_m` flags shoreline vs
  deep representativeness.
- **Shoreline:** thermal/optical pixels within ~180 m of land are mixed;
  exclude or flag `shoreline_mixed_pixel`.
- **Time:** GEMStat-style monthly/manual data use day-scale windows; pair to
  same-day model/retrieval or monthly aggregate — never to an arbitrary
  hourly value. Continuous sonde series may use sub-daily windows with
  declared averaging compatibility.
- **Quantity separation:** DO mg/L ≠ saturation %; NTU ≠ FNU ≠ TSS mg/L;
  pH/EC are not inferred from each other; disabled proxies stay disabled.
- **Splits:** grouped by water body (LOWO outer), chronological/seasonal
  inner holdout; turbidity additionally leave-date-out; DO time-blocked with
  diurnal coverage. Random row splits are forbidden.
- **Reporting:** MAE/RMSE/bias, residual seasonality, regime-stratified
  errors, event recall (DO hypoxia; turbidity runoff highs), and baseline
  comparisons. Conformal/uncertainty intervals are added only after real
  residuals exist.
- **Gate summary:** water-temp ≥3 bodies × ≥1 cycle (pilot: 1 body/season
  beating air/equilibrium baselines); DO ≥3 bodies × ≥1 season with paired
  panel + calibration (must beat persistence and add information beyond
  saturation); turbidity ≥2 bodies/seasons with labels + reflectance pipeline
  (pilot: 1 body campaign beating the band ratio). **All current counts are
  zero.**

---

# 8. Exact blocker register

| Track | Exact blocker (single sentence) | Primary unblock artifact |
|---|---|---|
| `water-temp` | No authorized, metadata-complete in-situ temperature series for any named Egyptian water body, and no identity/depth/method schema or water mask/thermal pipeline to hold and extend one. | Granted NWQM/MWRI/EEAA series **or** verified GEMStat Egypt temperature extract; `EG-WB-*` list + observation schema; 1 body/season + met. |
| `do` | No measured DO concentration rows and no co-located driver panel (`wT` itself is 0; no chl-a/flow/BOD), while `vdo` is only a saturation formula and external DO is closed/form-gated. | Calibrated sonde/Winkler DO season with co-located `wT`+chemistry/biology/flow and full metadata. |
| `turbidity` | No in-situ NTU/FNU/TSS labels with method/body identity and no water-reflectance pipeline; `vtb` is a disabled chemistry proxy, EEAA's published sonde list lacks turbidity, and GEMStat turbidity is sparse/unknown. | ≥2-body/season sample campaign co-timed with S2 **plus** water mask + water atmospheric-correction/reflectance extraction. |

**Cross-cutting blocker:** PERN lacks (1) any water reference labels, (2) the
migrated water-body/observation metadata plane and body code list, and (3)
authorized access to the closed Egyptian programmes; the external request
and portal forms are human/orchestrator actions that W7 was not permitted to
send. No model registry entry, Arena prompt, training run or synthetic
dataset is created by this STATUS.

## Recommended next actions (for orchestrator / human operators)

1. Submit the NWQM/MWRI request (§4) and the combined EEAA water+air request;
   log any response and any verified endpoint with its agreement.
2. Run the GEMStat interactive workflow (§5), fill the unknowns table, and
   snapshot the Zenodo subset DOI; update the W2 catalogue open unknowns.
3. When any file arrives, land it raw (append-only archive), create the
   `EG-WB-*` code list and migrate the proposed observation DDL through the
   registry/migration owner (not W7), then re-run Track B counts.
4. Only after labels + metadata + grouped splits exist should a water Arena
   prompt or experiment be opened; re-entry triggers match the portfolio
   JSON and `WATER_REJECTIONS.md` cross-cutting rule.

---

# 9. Verified URL ledger (W2 catalogue only)

All URLs below are copied from
`docs/phase11/data/egypt/EGYPT_DATA_SOURCE_CATALOGUE.md` (W2, 2026-12-30,
§8/§10/§13). W7 performed no new fetches and introduces no new external URLs.

**GEMStat**

- `https://gemstat.org/data-gemstat/`
- `https://gemstat.org/data-gemstat/data-portal/`
- `https://gemstat.org/about/data-availability/`
- Custom-request route (relative path printed in W2 §8.1, not a separately
  fetched URL): `/data-gemstat/data-portal/custom-data-request/`
- `https://portal.gemstat.org/applications/`
- `https://doi.org/10.5281/zenodo.13881899`

**Egyptian institutions / programmes**

- `https://www.mwri.gov.eg/`
- `https://www.mwri.gov.eg/wp-content/uploads/2024/10/MWRI-Priorities_CWW-2024.pdf`
- `http://www.nwrc-egypt.org/`
- `https://nwrc.gov.eg/`
- `https://www.eeaa.gov.eg/`
- `https://www.eeaa.gov.eg/QualityReport/Index`
- `https://un-igrac.org?p=3974`
- `https://nilebasin.org/`
- `http://www.eng.cu.edu.eg/`

**Nile water literature / vendor evidence (not datasets)**

- `https://www.iwra.org/congress/2008/resource/authors/abs894_article.pdf`
- `https://documents1.worldbank.org/curated/en/409511497278130804/txt/ICR-Main-Document-P118090-2017-06-01-13-59-FINAL-06072017.txt`
- `https://documents1.worldbank.org/curated/en/201241468022760012/txt/616700PAD0P1180C0disclosed070110120.txt`
- `https://smartwatermagazine.com/news/xylem-inc/xylems-water-monitoring-program-helps-protect-nile`

**Internal evidence (repo paths, not external citations)**

- `docs/phase11/model_portfolio/models/{water-temp,do,turbidity}/`
- `docs/phase11/model_portfolio/models/WATER_REJECTIONS.md`
- `docs/phase11/model_portfolio/model_portfolio.json` (water block)
- `docs/phase11/data/egypt/EGYPT_DATA_SOURCE_CATALOGUE.md`
- `docs/phase11/data/egypt/STATION_DATA_ARCHITECTURE.md`
- `docs/phase11/track-b-data.md`, `docs/phase11/track-c-full.md`
- `docs/phase11/PHASE_11_STAGE_4_EXECUTION.md`
- `pern-frontend/src/lib/virtual-sensor-estimators/{tier4,status}.ts`
