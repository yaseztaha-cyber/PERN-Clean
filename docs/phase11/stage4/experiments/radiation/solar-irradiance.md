# Stage 4 W6 — Solar Irradiance Track: Data Audit, Reference Strategy, Bias-Correction Design & Gate

Date: 2026-12-31. Owner: Stage 4 W6 (Radiation). Scope: **docs-only** — this
file is the only artifact written by this worker; no code, migration, DB row,
experiment output, registry entry, commit, or `.env` change was made. The
protected original workspace was not touched; all work was inside
`D:\YASEZ_HOME\projects\PERN-Clean\`.

Companion Stage 3 adjudication (read in full, not modified):

- [`../../../model_portfolio/models/irradiance/MODEL_SPECIFICATION.md`](../../../model_portfolio/models/irradiance/MODEL_SPECIFICATION.md)
- [`../../../model_portfolio/models/irradiance/DATA_READINESS.md`](../../../model_portfolio/models/irradiance/DATA_READINESS.md)
- [`../../../model_portfolio/models/irradiance/ARENA_BRIEF.md`](../../../model_portfolio/models/irradiance/ARENA_BRIEF.md)
- [`../../../arena/prompts/SOLAR_IRRADIANCE.md`](../../../arena/prompts/SOLAR_IRRADIANCE.md)
- W2 catalogue: [`../../../data/egypt/EGYPT_DATA_SOURCE_CATALOGUE.md`](../../../data/egypt/EGYPT_DATA_SOURCE_CATALOGUE.md) §7 (Radiation/Aerosol), §5.1 (POWER), §5.5 (EMA).

> ## Status banner — read this first
>
> - **Egypt validation: `DATA_INSUFFICIENT`.** PERN stores **zero radiation
>   measurements and zero radiation predictor values**; Egypt has **zero
>   BSRN stations**; no Egyptian pyranometer/NREA/EMA time series is
>   accessible. There is therefore **no Egypt-validated model and no Egypt
>   accuracy claim** in this document.
> - **External research track: `DESIGN READY / NOT RUN`.** A non-Egypt,
>   public-data MOS/bias-correction study against BSRN-class stations is
>   fully specified here (manifest, splits, baselines, feature schema,
>   gate), but **no BSRN manifest was frozen, no data was extracted, and no
>   model was trained** in this docs wave. This file contains **no measured
>   skill numbers**; any such numbers added later must come from a real,
>   reproducible run.
> - **Production/registry: `NOT_STARTED`.** `model_registry` has 0 rows; the
>   incumbent `vsolar` remains a `D_unsupported_proxy` lux formula
>   (`status.ts:370-378`). A grid-product relay wrapped in an ML label is
>   explicitly rejected as reformatting.
> - **AERONET is an aerosol/water-vapour reference, not a GHI label.**
>   `Cairo_EMA_2` is genuinely valuable (5,260 daily L1.0 rows,
>   2010-04-26 → 2026-12-30, active) but **AOD ≠ GHI** (§5.2).

---

## 1. What Stage 4 W6 adds over the Stage 3 adjudication

Stage 3 W6 produced the portfolio class (`C` conditional ‡, priority 7),
the data-readiness audit, the model specification, and the gated Arena
prompt. Stage 4 W6 converts that into an **executable experiment design and
an honest data-unlock plan**, and re-verifies the load-bearing facts:

1. **Code audit re-performed line-by-line** (§4): the POWER and Open-Meteo
   adapters still request no radiation variable; the agri runner requests
   server-computed ET0 but no radiation; the lux proxy and its D status are
   unchanged at the cited lines.
2. **Open-Meteo radiation variables re-verified live this session**
   (2026-12-30 22:15Z timestamps; §4.4): forecast and archive both return
   GHI/direct/diffuse W/m²; the sampled data confirm
   `shortwave_radiation = direct_radiation + diffuse_radiation`, exposing
   the **horizontal-beam vs DNI naming trap** (§2.2); forecast and archive
   endpoints snap Cairo to **different grid cells**.
3. **BSRN station reality re-checked against the current official table**
   (PANGAEA wiki revision 17318, page edited 2026-12-16, retrieved
   2026-12-31; §5.3): still **0 Egypt stations**; the nearest station with
   data, **Sede Boqer (IL), is closed since 2012**; **Tamanrasset (DZ) has
   no DNI/DIF since 2018-02**; the other regional desert station, Solar
   Village (SA), closed in 2002. This materially tightens the reference
   strategy: regional transfer evidence is historical and component-poor.
4. **AERONET assessment consolidated** (§5.2) to satisfy the Stage 4 ledger
   W6 "+ AERONET assessment" item inside this one permitted file.
5. **Pre-registered experiment card, feature schema, holdout design, and
   gates** (§§7–9) so a future Arena/`pern-ai` session can execute without
   re-litigating definitions.

Nothing here overrides the Stage 3 gate; it operationalizes it.

---

## 2. Target definition

### 2.1 Variables

| Variable | Definition | Unit (v1) | Role |
|---|---|---|---|
| **GHI** | Global horizontal irradiance: total shortwave (≈0.2–4 µm) incident on a horizontal plane | **W/m², hourly mean** | **Primary target** |
| **DHI** | Diffuse horizontal irradiance (scattered sky, sun disk shaded) | W/m², hourly mean | Secondary target / diagnostic |
| **DNI** | Direct normal irradiance (beam measured normal to the sun) | W/m², hourly mean | Secondary target; needs tracker/pyrheliometer |
| **BHI** | Beam horizontal irradiance = `DNI · cos θz` | W/m² | Derived; the horizontal direct component |
| Daily insolation | Time-integrated GHI over 24 h | **MJ/m²/day** | POWER-compatible fallback/reporting target |

Physical identity that must hold in every cleaned record:

```
GHI = BHI + DHI = DNI · cos(θz) + DHI
```

Do **not** mix GHI/DNI/DHI labels or products without applying this
geometry. A model that predicts "radiation" while silently training on a
mix of horizontal and normal quantities is invalid.

### 2.2 The Open-Meteo naming trap (verified this session)

Open-Meteo exposes four similarly named variables; they are **not**
interchangeable:

| Open-Meteo variable | Physical quantity |
|---|---|
| `shortwave_radiation` | **GHI** (global horizontal), W/m² |
| `direct_radiation` | **BHI** — direct beam **on the horizontal**, W/m² (not DNI) |
| `diffuse_radiation` | **DHI**, W/m² |
| `direct_normal_irradiance` | **DNI**, W/m² |

The live Cairo forecast sample obeys the horizontal identity exactly at
integer precision, e.g. 2026-12-30 11:00Z: GHI 518 = direct 314 + diffuse
204; archive 2024-09-01 11:00Z: GHI 901 = direct 758 + diffuse 143.
Therefore any DNI target built from Open-Meteo must use
`direct_normal_irradiance` (or derive `BHI / cos θz` with a low-sun guard),
never `direct_radiation` directly.

### 2.3 Units and aggregation

- Hourly GHI is an **average power density** (W/m²) over the hour; daily
  insolation is **energy per area** (MJ/m²/day). Conversion of a daily
  total to a 24 h mean: `W/m² = MJ/m²/day × 10⁶ / 86 400 = × 11.5741`.
- POWER `ALLSKY_SFC_SW_DWN` is reported in **MJ/m²/day** (daily integrated
  shortwave downwelling at the surface); do not compare its numeric values
  directly against hourly W/m² without conversion and time alignment.
- Aggregate 1-minute BSRN data to hourly means using the **same interval
  convention** as the chosen product (hour-start vs hour-end labels differ
  by one row). Record the convention in the manifest; align by interval
  overlap, not by timestamp string equality.
- Whether a provider's hourly radiation value is an instantaneous sample or
  an interval mean must be taken from its documentation and pinned in the
  extraction code. The safe default for BSRN is a 60-minute mean.

### 2.4 Time base, day/night, point-vs-grid

- **UTC internally**, always. Solar geometry (zenith θz, azimuth,
  extraterrestrial irradiance) is computed from lat/lon/time; local time is
  presentation only.
- **Night zeros are trivial and must not inflate skill.** Report:
  1. **daytime-only metrics** as primary (mask e.g. `cos θz > 0` with a
     declared threshold such as θz < 85°, or `GHI_clear > 10 W/m²`);
  2. 24 h metrics as secondary for comparability with product docs;
  3. a night residual sanity check (predictions should be ≈ 0; large night
     bias indicates a time/geometry bug).
- Pyranometers measure a **point**; NWP/reanalysis cells are ~9–31 km and
  satellite products ~3–50 km. For flat, homogeneous Nile/desert terrain the
  representativeness gap is smaller than for pollutants, but cloud-edge,
  aerosol-plume, coastal and terrain effects remain. Grid-to-point
  downscaling is part of the model claim, not a reason to ignore scale.
- Target instrument quality should be declared (e.g. ISO 9060 class); BSRN
  stations carry research-grade instruments and QC, which is why they are
  the preferred external label.

---

## 3. Source taxonomy — measurement vs satellite vs reanalysis vs deterministic

The single most important discipline in this track is keeping these four
planes separate. Only the first is truth for supervised learning.

| Plane | How it is produced | Examples relevant to Egypt | May serve as | Typical error structure |
|---|---|---|---|---|
| **In-situ radiometry (measurement)** | Thermopile/photodiode pyranometer (GHI/DHI), tracker-mounted pyrheliometer (DNI), calibrated, QC'd | BSRN stations; WRDC monthly; NREA/EMA pyranometers (not open); FLUXNET incoming shortwave | **Labels / truth** | Instrument bias (calibration, cosine response, soiling, tracker failure); BSRN QC minimizes this; point representativeness |
| **Satellite-derived (observation-constrained retrieval)** | Geostationary radiance → cloud/aerosol retrieval → radiative transfer; often blended with climatology | **CAMS Radiation Service**, **McClear** (clear-sky), **SARAH-E / CLARA (CM SAF)**, NASA **POWER** (`ALLSKY_SFC_SW_DWN`, CERES/FLASHFlux lineage) | Predictor + **baseline**, never label | Cloud-mask/timing errors, aerosol/dust misclassification, coarse grid; strong in cloud-poor arid regions; POWER is daily and ~0.5° |
| **Reanalysis / NWP (model assimilation)** | Weather model + data assimilation (ERA5 family) or operational NWP, with radiative-transfer parameterizations | **Open-Meteo Archive** (ERA5-family), **Open-Meteo Forecast** (pinned NWP blend), raw ERA5 | Predictor + **baseline**, never label | Model cloud/aerosol biases, spin-up, grid smoothing; forecast error grows with lead; archive and forecast are different model climates |
| **Deterministic geometry / empirical formulas** | Closed-form astronomy, clear-sky radiative transfer, sunshine/temperature empirics, or luminous-efficacy conversion | Solar position/TOA GHI; Ineichen/Perez or REST2 clear-sky; Ångström–Prescott; Hargreaves radiation; **PERN `lux × 0.0079`** | Feature, sanity bound, or weak baseline — **not truth** | Structural/spectral error; the lux factor alone carries ±20 %+ systematic uncertainty (Stage 3 §2) |

Consequences:

- **A grid product used as the target is circular.** Training a model to
  reproduce Open-Meteo/CAMS/POWER GHI and then scoring it against the same
  family proves reformatting, not measurement skill. This is the Stage 1 W1
  rejection (`MASTER_MODEL_PORTFOLIO.md` §6.3) and remains in force.
- **AERONET sun photometers are not broadband pyranometers.** They measure
  spectral direct sun/sky radiance to derive AOD, Ångström exponent and
  precipitable water. Any broadband flux obtainable from AERONET
  inversions is itself a modeled radiative-transfer product, not a GHI
  observation; this track uses AERONET strictly for aerosol/water-vapour
  features and aerosol-conditioned diagnostics (§5.2).
- **The Egypt Solar Atlas / NREA atlas is a climatology**, not a
  year-specific station time series; it is a spatial/climatological
  cross-check, never the supervised label.

---

## 4. PERN data audit (code re-verified 2026-12-31; DB counts inherited from Stage 3 W6 probes)

> Provenance note: this worker is docs-only and did **not** re-run database
> probes. Row counts below are quoted from the Stage 3 W6 live DB probe
> recorded in `DATA_READINESS.md` §1 (2026-12-30 21:05Z) and the W1/W2
> portfolio audit. Code line references were re-read in this session and
> match the cited `main@4757804` tree.

### 4.1 Label and key plane: zero radiation, zero lux

- Stage 3 W6 flattened-key scan across **1,923 `external_readings` rows,
  1,903 device rows and 17 sensor rows** found **0 hits** for
  radiation/solar/irrad/par/ppfd/uv/light/lux keys; `model_registry` = 0;
  `environmental_stations` = 0.
- The `light` key specifically is absent from every plane
  (`VIRTUAL_SENSOR_INVENTORY.md` §5: "Tier-3 ← light: **0** (`light` key
  absent everywhere)").
- Therefore PERN holds **0 `(radiation predictor, pyranometer label)`
  pairs** and 0 lux–pyranometer pairs. There is nothing to train or
  calibrate against inside the PERN database today.

### 4.2 The incumbent `vsolar` is a lux proxy, not a radiation model

`pern-frontend/src/lib/virtual-sensor-estimators/tier3.ts:24-40`:

- Returns `null` immediately when `readings.light === undefined` (`:25`);
  with 0 `light` rows it never emits a value in production data.
- Formula (`:29`): `Wm2 = clamp(lux × 0.0079, 0, 1400)`, citing the CIE
  085:1989 daylight efficacy anchor (~119 lm/W). The same file's citation
  admits efficacy varies 90–120+ lm/W with spectrum/geometry — a
  ±20 %+ systematic term that no constant factor can remove.
- `status.ts:370-378` already classifies `vsolar` as
  `D_unsupported_proxy`, `recommendedAction: EXPERIMENTAL_ONLY`,
  `currentStatus: UNVALIDATED`, evidence "No pyranometer data in platform."
- A learned lux→W/m² mapping would additionally require **co-located lux
  and pyranometer pairs**, which do not exist. It is a hardware calibration
  task for sensors PERN does not deploy, not this track.

### 4.3 NASA POWER: the solar variable is real upstream; the adapter does not request it

`pern-backend/services/sources/power-source.js` (re-read):

- `:11` endpoint is the **daily** point API
  (`/api/temporal/daily/point`).
- `:12` `PARAMETERS = 'T2M,T2M_MAX,T2M_MIN,PRECTOTCORR,RH2M,WS2M'` — **no
  solar code**.
- `:45` `MEASUREMENT_KEYS` and `:74-81` / `:109-116` parse and map exactly
  those six met variables; any solar parameter added to the query would
  currently be ignored by the parser.
- `:19-32` + `:119-127`: on fetch failure the adapter **falls back to
  simulated rows flagged `simulated: true`** with `simulation_reason`.
  Simulated rows must never enter a training frame as real POWER
  radiation (or met) — the Stage 4 historical reconstruction must filter
  them.
- Missing fills (`-999`/`-9999`) are converted to `null` by `_cleanNumber`
  (`:37-43`), which is correct, but the stored historical plane still
  carries the fill-era caveat below.

Upstream reality verified by Stage 3 W6 live probes (2026-12-30, quoted
from `DATA_READINESS.md` §3.2 — not re-fetched this session):

- `ALLSKY_SFC_SW_DWN` (GHI, **MJ/m²/day**), Cairo point:
  2025-09-01→05 = 25.75 / 25.30 / 25.41 / 24.02 / 24.33;
  2026-11-01→05 = 15.29 / 16.27 / 15.74 / 15.97 / 14.42.
- `ALLSKY_SFC_PAR_TOT` (PAR, MJ/m²/day): ~10.8–11.5 for the 2025 window;
  `-999` for the recent 2026-11 window (POWER latency/fill).
- POWER is a **0.5° gridded satellite/assimilation product** (W2 catalogue
  §5.1), a daily predictor/baseline — not ground truth.
- Stored-plane caveat: the POWER source has ~258–261 rows (220 timed;
  `MASTER_MODEL_PORTFOLIO.md:221,245`), and Stage 3 found **218/220 dated
  rows were `-999` fills** (`DATA_READINESS.md` §3.3). Any historical met
  feature work must re-fetch and filter rather than trust stored values.

### 4.4 Open-Meteo: forecast and archive GHI are available; the adapter requests neither

`pern-backend/services/sources/open-meteo-source.js` (re-read):

- `:11-12` forecast (`api.open-meteo.com/v1/forecast`) and archive
  (`archive-api.open-meteo.com/v1/archive`) bases already exist.
- `:13` `DAILY_VARS = 'temperature_2m_mean,temperature_2m_max,temperature_2m_min,precipitation_sum'`
  — no radiation, no cloud.
- `:39-53` `_normalize` emits only temp/max/min/precip (humidity/wind
  hard-null) plus `nwp_lead_hours`; there is no radiation field in the
  normalized row. The daily-row builder (`:55-75`) is the only mapping
  path shown; an hourly radiation ingestion path would be new.
- The agri runner independently builds its own URL
  (`agri-assessment-runner.js:152-155`): current met + daily
  `et0_fao_evapotranspiration` + hourly soil temperature/moisture, but
  **no radiation variables** (ET0 is computed server-side by Open-Meteo).

**Fresh live verification this session** (webfetch, 2026-12-30 22:15Z
provider timestamp; requested point 30.0444, 31.2357):

| Endpoint | Variables queried | Result |
|---|---|---|
| Forecast | `current=shortwave_radiation,direct_radiation,diffuse_radiation,direct_normal_irradiance`; `hourly=shortwave_radiation,direct_radiation,diffuse_radiation`; 2 days; UTC | Units all W/m²; current (night) all 0; 48 hourly rows returned; **grid snapped to 30.02866, 31.219194, elev 22 m** |
| Archive | same three hourly vars, 2024-09-01→02, UTC | 48 hourly rows; first light 7 W/m² at 2024-09-01 04:00Z; peak **901 W/m² at 11:00Z**; **grid snapped to 30.052723, 31.190199, elev 22 m** |

Sample diurnal shape (hourly GHI W/m², Cairo grid cell):

| Date | 04Z | 06Z | 08Z | 10Z | 11Z | 12Z | 14Z | 16Z |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2024-09-01 (archive) | 7 | 332 | 715 | 897 | **901** | 826 | 504 | 99 |
| 2026-12-30 (forecast) | 0 | 72 | 227 | 516 | **518** | 314 | 136 | 0 |
| 2026-12-31 (forecast) | 0 | 62 | 321 | 560 | **563** | 474 | 200 | 0 |

Two engineering consequences:

1. **Forecast and archive snap to different cells** (and neither equals the
   requested coordinates exactly). Extraction must store the returned
   `latitude/longitude/elevation`, pair labels by the **actual product
   cell**, and never assume the requested point was used.
2. Forecast NWP blend and ERA5-family archive are different model climates;
   a MOS fit on archive GHI is not automatically calibrated for forecast
   leads. Train/validate **per product mode and lead band** (§7.5).

### 4.5 CAMS, Sentinel-5P, and the aerosol plane

- The stored `sentinel_5p` / CAMS-air-quality plane (228 rows, 220 timed)
  contains pollutants plus `aerosol_index` — **no GHI**. It is a possible
  aerosol feature source, not radiation.
- **CAMS Radiation Service, McClear, SARAH-E/CLARA are not integrated**;
  acquisition and terms (ADS/EUMETSAT accounts) are required. EUMETSAT
  access mechanics are documented in the W2 catalogue §5.6 (`eumdac`
  verified; credentials absent).
- No pyranometer/PAR/UV-radiometer rows and no radiation station exist in
  `environmental_stations` (0 rows).

### 4.6 Audit summary matrix

| Item | In PERN DB today? | Adapter requests it? | Upstream real & verified? | Allowed role |
|---|---|---|---|---|
| Pyranometer GHI/DHI/DNI labels | **No (0)** | n/a | Only external BSRN/regional (§5.3) | **Truth** |
| `light` lux rows | **No (0)** | n/a | Hardware not deployed | Nothing trainable |
| POWER `ALLSKY_SFC_SW_DWN` | No | **No** (`power-source.js:12`) | Yes (Stage 3 live values) | Daily baseline/feature |
| POWER `ALLSKY_SFC_PAR_TOT` | No | No | Yes, with recent `-999` latency | PAR feature only |
| Open-Meteo GHI/direct/diffuse/DNI | No (OM has 2 stored met rows) | **No** (`open-meteo-source.js:13`) | **Yes, re-verified 2026-12-30** | Hourly baseline/feature |
| Open-Meteo `shortwave_radiation_sum` | No | No | Yes (Stage 3: 9.42/11.65 MJ/m²) | Daily cross-check |
| CAMS Radiation / McClear / SARAH | No | No | Exists upstream; account/terms | Satellite baseline/feature |
| `sentinel_5p.aerosol_index` | Yes (228 rows) | Yes (AQ adapter) | Stored | Aerosol feature |
| AERONET AOD/PW | No (not ingested) | No | Yes; 5 Egypt sites, 1 active | Aerosol/PW feature |
| Egypt atlas/NREA | No | No | Climatology only | Spatial cross-check |

---

## 5. Reference strategy and AERONET assessment

### 5.1 Truth hierarchy for this track

1. **Egyptian in-situ pyranometer series (required for any Egypt claim):**
   calibrated research/operational pyranometer(s), ideally with DNI/DHI,
   ≥12 months covering spring dust (Khamasin) and winter cloud, UTC, with
   QC and calibration metadata. Candidate holders: **NREA** (New and
   Renewable Energy Authority; solar atlas and measurement history) and
   **EMA** (Egyptian Meteorological Authority; hosts the Cairo AERONET
   instrument area). No open API exists and `ema.gov.eg` was unreachable
   from the W2 environment (catalogue §5.5) — access is a **formal data
   request / agreement**, not scraping.
2. **Regional research-grade stations for the non-Egypt MOS study:** BSRN
   (§5.3), with other documented networks (FLUXNET incoming shortwave,
   WRDC monthly) as secondary.
3. **Climatological cross-checks only:** Egypt Solar Radiation Atlas/NREA
   atlas, WRDC/GEBA monthly means. These can reveal gross bias and spatial
   plausibility but cannot train or validate hourly models.
4. **Never truth:** Open-Meteo, POWER, CAMS/SARAH, clear-sky models,
   AERONET-derived fluxes, or the lux formula.

### 5.2 AERONET assessment (Stage 4 ledger W6 item)

W2 verified the current official site list
(`aeronet_locations_v3.txt`, generated 2026-12-30; 1,678 sites) and pulled
L1.0 daily averages via `print_web_data_v3` (AVG=20, 1990→2026-12-30).
Egypt has exactly **5** sites (catalogue §7.1):

| AERONET site | Lat, Lon | Elev. | L1.0 daily rows | First → last date | Status |
|---|---:|---:|---:|---|---|
| `Cairo_University` | 30.026167, 31.207317 | 50 m | 145 | 2004-10-29 → 2005-04-16 | Short historical campaign |
| `Cairo_EMA` | 30.080767, 31.290067 | 70 m | 313 | 2005-04-13 → 2023-12-17 | Intermittent long record |
| **`Cairo_EMA_2`** | 30.080767, 31.290067 | 70 m | **5,260** | **2010-04-26 → 2026-12-30** | **Active / near-real-time** |
| `El_Farafra` | 27.058000, 27.990167 | 92 m | 1,515 | 2014-03-04 → 2018-08-30 | Desert oasis historical |
| `Qena_SVU` | 26.199924, 32.747029 | 75.7 m | 457 | 2018-12-21 → 2021-04-26 | Upper-Egypt historical |

**What AERONET gives this track:**

- Multi-wavelength AOD (340–1640 nm), Ångström exponent, precipitable
  water (cm), and — where available — L2 inversion products (size
  distribution, SSA, refractive index). Quality level (L1.0/L1.5/L2.0) and
  `-999` fills must be declared per pull.
- The **best local aerosol/dust feature set** for conditioning GHI bias
  correction in a dusty atmosphere, and an independent aerosol diagnostic
  for residual analysis (does the raw GHI product over/under-attenuate
  during high-AOD/Khamasin days?).
- Join keys: lat/lon + UTC date/hour. `Cairo_EMA_2` is ~12 km from Cairo
  Intl (HECA) ISD (30.122, 31.406) and shares the EMA site; `Qena_SVU` is
  essentially co-located with ISD "SOUTH OF VALLEY UNIVERSITY"
  (26.200, 32.750), giving aerosol + hourly surface met at one Upper-Egypt
  point for 2018-12 → 2021-04.

**What AERONET does not give:**

- **No broadband GHI/DHI/DNI label.** AOD is a column extinction measure;
  converting it to surface irradiance requires assumptions about single
  scattering albedo, phase function, gases, clouds and surface albedo —
  i.e. a radiative-transfer model. Such a conversion is a *feature/model
  output*, never ground truth, and must not be scored as if it were a
  pyranometer.
- Daily L1.0 rows are not hourly labels; higher-frequency/all-point
  products exist but were not pulled in W2 and must be verified before
  hourly feature joins.
- Column AOD is not surface PM and must not be used as a PM2.5 label
  either (the W2 catalogue already adjudicates this).

**Assessment:** ingest `Cairo_EMA_2` (and the four historical sites for
period studies) as **aerosol/PW features and diagnostics only**, with
attribution/PI acknowledgment per AERONET policy. It is the single most
valuable local atmosphere reference for the radiation track, but it does
**not** move the Egypt GHI validation status off `DATA_INSUFFICIENT`.

### 5.3 BSRN reality check (current official table, retrieved 2026-12-31)

The PANGAEA BSRN station table (wiki revision 17318, page last edited
2026-12-16) contains **no Egypt row**, re-confirming the W2 finding. The
radiation-relevant arid/regional stations are:

| BSRN id | Station | Lat, Lon | Elev. | Köppen | Archive start | Status / caveat | Approx. great-circle from central Cairo |
|---|---|---:|---:|---|---|---|---:|
| **SBO** | Sede Boqer, IL | 30.8597, 34.7794 | 500 m | BWh hot desert | 2003-01 | **Closed 2012**; historical collection DOI 10.1594/PANGAEA.932871 | ~350 km NE |
| **TAM** | Tamanrasset, DZ | 22.7903, 5.5292 | 1,385 m | BWh | 2000-03 | **No DIR/DIF since 2018-02** (broken tracker); GHI continuity to verify in files; DOI 10.1594/PANGAEA.965124 | ~2,700 km SW |
| **SOV** | Solar Village, SA | 24.91, 46.41 | 650 m | BWh | 1998-08 | **Closed / unmaintained since 2002**; DOI 10.1594/PANGAEA.932870 | ~1,600 km ESE |
| DRA | Desert Rock, NV, US | 36.626, −116.018 | 1,007 m | BWk desert | 1998-02 | Active collection; SURFRAD NRT; DOI 10.1594/PANGAEA.987246 | far (analog only) |
| GOB | Gobabeb, NA | −23.5614, 15.042 | 407 m | BWh Namib | 2012-05 | Active; DOI 10.1594/PANGAEA.968639 | far (analog) |
| ASP | Alice Springs, AU | −23.798, 133.888 | 547 m | BWh | 1995-01 | Inactive but long archive; DOI 10.1594/PANGAEA.987241 | far (analog) |
| LMP | Lampedusa, IT | 35.518, 12.630 | 50 m | BSh | 2023-12 | Short record (~3 yr by end-2026) | ~1,800 km WNW |
| IZA | Izaña, ES (Tenerife) | 28.3093, −16.4993 | 2,373 m | Csb mountain | 2009-03 | High-altitude dust/background; not lowland desert | far (aerosol analog) |
| LIM | Limassol, CY | 34.6744, 33.0404 | 31 m | — | none yet | **Candidate station no. 91** — no archive data | ~540 km NNE |

Implications for the reference strategy:

- The **nearest BSRN data is historical and closed** (SBO, 2003–2012); it
  is usable for a frozen historical MOS study but cannot validate
  near-real-time operations or recent product versions without version
  caveats.
- The best long **deep-Sahara** record (TAM) is GHI-centric after 2018;
  DNI/DIF secondary targets must use the pre-2018 segment or other stations.
- The regional NE Africa/Middle East arid set is only **three** stations
  (SBO/TAM/SOV), all with closure or component gaps. A "leave-region-out"
  result for Egypt relevance will therefore have a **small regional
  sample** and must be reported as such; global arid analogs (DRA/GOB/ASP)
  broaden the climate-zone evidence but not the geographic transfer claim.
- **WRDC** (World Radiation Data Centre) aggregates lower-resolution
  radiation from a larger station network — useful for monthly climatology
  cross-checks, not hourly ML labels. BSRN data are free via PANGAEA with
  per-dataset DOIs; use the BSRN Toolbox and the official Data Quality Best
  Practices (DOI 10.5281/zenodo.21717394).

### 5.4 Egypt-local truth path (the only thing that changes the Egypt verdict)

1. **NREA / EMA data request** (institutional, no scraping): ≥1 year of
   hourly (or finer) GHI, ideally DNI/DHI, with instrument class,
   calibration, maintenance/soiling logs, coordinates and time zone.
   Co-location with a PERN field or an existing ISD/AERONET site is
   preferred (Cairo EMA area already hosts `Cairo_EMA_2` and is ~12 km from
   HECA ISD; Qena SVU offers the ISD + AERONET coincidence).
2. **Field pyranometer deployment** co-located with PERN agriculture fields
   is the durable solution; one season is not enough — the gate requires a
   full year including spring dust and winter cloud.
3. **Egypt Solar Atlas** remains a climatology/QA cross-check and a source
   for spatial priors; licensing and whether it contains station-derived
   time series must be verified before use.
4. Until (1) or (2) exists, every Egypt irradiance number served by PERN is
   a **raw external product or deterministic estimate**, and must be
   labelled accordingly — never as a validated PERN sensor.

### 5.5 Pairing and alignment protocol (future extraction)

- For each label hour `[t, t+1h)` UTC, extract product values covering the
  same interval; store product grid coordinates and the label coordinates.
- Spatial match: nearest product cell (and optionally bilinear/area
  average); record distance and cell size. Do not interpolate across
  coastlines or terrain without a declared method.
- Temporal tolerance for instantaneous products vs hourly means: aggregate
  to the label convention first; reject/flag intervals with >20 % missing
  BSRN minutes or failed QC.
- Exclude or flag: instrument maintenance, tracker failure (e.g. TAM
  post-2018 components), snow/soiling where metadata indicates, and
  provider fill values (`-999`).
- Freeze all of the above in a manifest before looking at model scores
  (§7.7).

---

## 6. Baselines — raw products first, identical splits

The ML candidate is only interesting if it beats the **best direct
product** on the same locked samples. Arid cloud-poor regions are exactly
where satellite/NWP GHI products are already strong, so the expected gain
is modest and may be zero or negative; that outcome is pre-authorized as
`NO_ADDED_VALUE` (§9).

| Baseline id | Definition | Granularity | Access today |
|---|---|---|---|
| **B0-zenith** | Zenith-only clear-sky/climatological GHI (solar geometry × fixed atmospheric term, or station-hour climatology from train years only) | hourly | Derivable |
| **B1-om-raw** | **Raw Open-Meteo GHI** — archive ERA5-family for historical study; forecast GHI by lead band for operational study. No correction. | hourly W/m² | **Verified live; keyless** |
| **B2-cams-raw** | **Raw CAMS Radiation Service GHI** (or McClear clear-sky where only clear-sky is licensed); optionally SARAH-E/CLARA satellite archive | hourly/15-min | Not acquired; ADS/EUMETSAT terms |
| **B3-power-raw** | **Raw POWER `ALLSKY_SFC_SW_DWN`** converted to mean W/m² where hourly comparison is needed | daily MJ/m²/day | Parameter verified; adapter not requesting |
| **B4-cs-persist** | Clear-sky GHI × persistence of the product/observed clearness index `kt` from the previous valid day/hour (declared variant) | hourly | Derivable + B1 |

Runnable Open-Meteo extraction shape (variables verified this session;
pin a specific model via `models=` in the real manifest rather than relying
on the default blend):

```text
# Forecast (operational MOS-by-lead studies)
https://api.open-meteo.com/v1/forecast?latitude=<lat>&longitude=<lon>
  &hourly=shortwave_radiation,direct_radiation,diffuse_radiation,direct_normal_irradiance,cloud_cover
  &current=shortwave_radiation,direct_radiation,diffuse_radiation,direct_normal_irradiance
  &timezone=UTC&forecast_days=<n>&models=<pinned>

# Archive (historical MOS training/evaluation)
https://archive-api.open-meteo.com/v1/archive?latitude=<lat>&longitude=<lon>
  &start_date=<YYYY-MM-DD>&end_date=<YYYY-MM-DD>
  &hourly=shortwave_radiation,direct_radiation,diffuse_radiation,direct_normal_irradiance,cloud_cover
  &timezone=UTC
```

Baseline discipline:

- Every arm — including the ML arms — uses the **same station-hours, same
  QC mask, same split, same daytime definition, same aggregation**.
- Baseline hyperparameters (e.g. persistence window) are chosen on
  train/calibration data only.
- For daily reporting, aggregate hourly arms to daily insolation and compare
  directly with B3 on POWER's native daily grid; do not compare an hourly
  model's daily mean against POWER daily energy without the ×11.574
  conversion check.
- If CAMS cannot be acquired, B1 is the incumbent hourly baseline and the
  absence of B2 is recorded as a limitation — it must not be silently
  replaced by a model output.

---

## 7. Bias-correction model design

### 7.1 Framing

This is **model output statistics (MOS) plus grid-to-point
downscaling**: learn a conditional correction from raw radiation products
+ geometry + cloud + aerosol + met to a pyranometer label. It is not
"radiation prediction from scratch", and it is not a relabelled grid
product. The correction may be additive, multiplicative, quantile-based,
or a non-linear residual model; the raw product remains the backbone.

### 7.2 Method ladder (simplest defensible first)

1. **Identity** — raw product (B1/B2/B3); no fitted parameters.
2. **Stratified MOS** — zenith-bin and cloud-bin additive bias and
   multiplicative ratio corrections fitted on train stations/years;
   optionally quantile mapping of the product CDF to the label CDF.
3. **Clearness-index model** — compute product clearness
   `kt_p = GHI_product / GHI_clear`; predict the *corrected* clearness
   `kt_hat` from product `kt_p`, cloud, aerosol, PW, zenith and met;
   reconstruct `GHI_hat = kt_hat · GHI_clear`. (Never use label-derived
   `kt` as an input — §7.3.)
4. **Tabular ML residual** — HistGradientBoosting / Random Forest /
   regularized GAM on the full feature set, predicting either GHI directly
   or the residual `GHI_label − GHI_product`; residual form is preferred
   because it shrinks toward the strong raw product.
5. **Spatial residual interpolation** (kriging/IDW of residuals) **only**
   where station density supports it — not the Egypt case today and not
   the BSRN global case without a dense regional cluster.
6. **Satellite-image deep nowcasting** is **out of scope** (no imagery
   pipeline, heavy burden, Stage 3 decision).

DNI/DHI secondary models reuse the same ladder with component-specific
geometry; given TAM's post-2018 component gap and sparse DNI labels, the
v1 experiment is **GHI-only**, with DNI/DIF reported only on stations/years
that have them.

### 7.3 Leakage and geometry rules

- `GHI_clear`, `cos θz`, TOA irradiance and day length are deterministic
  from lat/lon/time and are legitimate at inference.
- The **label** clearness `kt_label = GHI_label / GHI_clear` exists only in
  training. Features may use **product** clearness `kt_p` and
  product-derived ratios; using `kt_label`, future observations, or the
  target station's held-out-year statistics is leakage.
- No radiation slot later than the forecast lead being corrected may enter
  an operational forecast-MOS feature row.
- Station ID is **banned as a feature** in any transfer/ungauged claim;
  station identity may be used only for grouped splitting and per-station
  reporting. A station-ID memorizing model cannot support Egypt transfer.
- All preprocessing (scalers, imputers, quantile maps, feature selection) is
  fit on training data only; calibration data stays disjoint from the
  locked test blocks.

### 7.4 Feature schema (draft v0.1 — design contract, not implemented code)

**Label fields (training only):**

| Field | Unit | Source | Notes |
|---|---|---|---|
| `ghi_label` | W/m² hourly mean | BSRN / pyranometer | Primary y |
| `dhi_label`, `dni_label`, `bhi_label` | W/m² | BSRN where available | Secondary y; geometry-checked |
| `qc_flag` / `qc_detail` | — | BSRN QC + custom tests | Physically-possible-range, comparison, tracker flags |
| `instrument_class`, `calibration_date` | — | station metadata | Uncertainty provenance |

**Predictor fields:**

| Group | Feature | Unit | Source | In PERN today? |
|---|---|---|---|---|
| Identity/time | `timestamp_utc`, `hour_utc`, `doy`, `month` | — | derived | Yes |
| Location | `lat`, `lon`, `elev_m` | deg/m | station/product metadata | Partial |
| Geometry | `zenith_deg`, `cos_zenith`, `azimuth_deg`, `ghi_toa_wm2`, `daylength_h` | °/—/W m⁻²/h | deterministic | Derivable |
| Clear sky | `ghi_clear_wm2`, `dni_clear_wm2`, `dhi_clear_wm2` | W/m² | clear-sky model (versioned) | Derivable |
| Raw NWP | `om_ghi_wm2`, `om_bhi_wm2`, `om_dhi_wm2`, `om_dni_wm2` | W/m² | Open-Meteo forecast/archive | Verified, **not stored** |
| Raw NWP meta | `om_model`, `om_lead_h`, `om_grid_lat/lon/elev` | —/h/°/m | extraction metadata | New |
| Raw satellite | `cams_ghi_wm2` (or `mcclear_ghi_wm2`) | W/m² | CAMS/McClear | Not acquired |
| Raw daily | `power_ghi_mjm2day` | MJ/m²/day | POWER `ALLSKY_SFC_SW_DWN` | Verified, not requested |
| Cloud | `cloud_cover_pct`, `cloud_cover_low/mid/high`, `weather_code` | %/code | Open-Meteo | Partly (runner gets code) |
| Aerosol | `aod_550`, `aod_source`, `angstrom_440_870`, `precipitable_water_cm` | —/cm | AERONET/CAMS | AERONET not ingested; AI stored |
| Aerosol proxy | `s5p_aerosol_index` | index | `sentinel_5p` plane | Yes (228 rows) |
| Surface met | `t2m_c`, `rh_pct`, `pressure_hpa`, `wind_speed_ms` | mixed | OM/POWER/ISD | Partial |
| Derived product | `kt_product`, `kb_product`, `kd_product` | ratio | product GHI/components ÷ clear-sky | Derivable |
| Dust/season | `dust_season_flag` (Khamasin window, data-derived AOD) | bool | calendar + AOD | New |

**Canonical training row (illustrative JSON; the frozen schema belongs to
the future experiment manifest and W8 contract):**

```json
{
  "schema": "pern.radiation.training_row/v0.1-draft",
  "_example_note": "ILLUSTRATIVE SCHEMA ROW — numeric values are placeholders, not extracted or measured data; real rows come from the frozen manifest.",
  "manifest_id": "solar-ghi-mos-<frozen-id>",
  "station_id": "BSRN-SBO",
  "timestamp_utc": "2008-05-12T11:00:00Z",
  "interval_convention": "hour_start_utc_mean",
  "lat": 30.8597,
  "lon": 34.7794,
  "elev_m": 500,
  "label": {
    "ghi_wm2": 812.4,
    "dhi_wm2": 141.0,
    "dni_wm2": 780.2,
    "qc_flag": "bsrn_qc_pass",
    "instrument_class": "bsrn_research"
  },
  "geometry": {
    "zenith_deg": 24.1,
    "cos_zenith": 0.913,
    "azimuth_deg": 178.4,
    "ghi_toa_wm2": 1248.9,
    "daylength_h": 13.6
  },
  "clear_sky": { "ghi_clear_wm2": 968.2, "model": "ineichen-perez-v1" },
  "product": {
    "om_ghi_wm2": 798.0,
    "om_bhi_wm2": 661.0,
    "om_dhi_wm2": 137.0,
    "om_dni_wm2": 724.0,
    "om_model": "era5_family_pinned",
    "om_lead_h": null,
    "om_grid_lat": 30.86,
    "om_grid_lon": 34.78,
    "power_ghi_mjm2day": null,
    "cams_ghi_wm2": null
  },
  "cloud": { "cloud_cover_pct": 6, "weather_code": 0 },
  "aerosol": {
    "aod_550": 0.18,
    "aod_source": "aeronet",
    "angstrom_440_870": 1.1,
    "precipitable_water_cm": 1.9,
    "s5p_aerosol_index": null
  },
  "met": { "t2m_c": 29.4, "rh_pct": 31, "pressure_hpa": 971, "wind_speed_ms": 4.2 },
  "derived": { "kt_product": 0.824, "kb_product": 0.683, "kd_product": 0.142, "night": false },
  "provenance": { "extraction_run": "<uuid>", "source_checksums": { "bsrn": "<sha256>" } }
}
```

**Banned from the feature vector:** target station ID (transfer mode);
label-derived clearness or future label values; any radiation slot beyond
the corrected forecast lead; simulated/fallback POWER/OM rows
(`simulated: true`); synthetic or seeded rows; grid products used as
labels; AERONET AOD treated as GHI; night zeros used as positive skill
evidence.

### 7.5 Holdout design — temporal blocks and station blocks

Random row splits are forbidden: adjacent hours share weather and diurnal
state, and adjacent days share synoptic regimes, so random splitting leaks
and inflates scores.

**External BSRN study (two crossed axes):**

1. **Temporal holdout (within station):** chronological partition per
   station — earliest ~60 % train, next ~20 % calibration (conformal +
   quantile mapping), latest ~20 % locked test (or train years ≤ Y−2,
   calibration Y−1, test Y). No shuffling. A rolling-origin variant may be
   reported secondarily.
2. **Station holdout (spatial transfer):**
   - **Leave-one-station-out (LOSO):** for each station, train on all other
     stations' train years, calibrate on their calibration blocks, test on
     the held-out station's locked later years. Report every station
     individually plus macro-average (stations weighted equally) and
     pooled (hours weighted) — never pooled alone.
   - **Leave-region/climate-zone-out:** hold out the entire
     North-Africa/Middle-East arid block (SBO/TAM/SOV) in turn, and
     separately hold out Köppen BWh/BWk stations, to measure climate
     transfer. Given only three regional stations with caveats (§5.3),
     report this as a small-sample transfer probe, not a definitive
     regional score.
3. **Combined locked test:** the final reported number comes from
   station-year blocks that were never used for feature selection,
   hyperparameter choice, or calibration.
4. **Autocorrelation-aware uncertainty:** paired model-vs-baseline
   confidence intervals use a **day-block bootstrap** (resample whole
   station-days, not hours), stratified by station and season.

**Egypt future study (single site initially):**

- Chronological year holdout (train earlier months/year, test a full later
  year) plus **leave-season-out** stress tests — explicitly hold out the
  spring dust (Khamasin, roughly Mar–May, data-defined via AOD) and winter
  cloud periods in turn.
- With one site, **no spatial-transfer claim** is allowed; the claim is
  temporal calibration at that site. With ≥2 sites, add LOSO across Egyptian
  sites and field/site-grouped validation.
- Calibration and test periods must each cover the seasonal regimes; a
  calibration set drawn only from clear summer days cannot provide
  year-round conformal coverage.

### 7.6 Metrics, uncertainty, and serving contract

- **Hourly (primary):** MAE, RMSE, mean bias (signed), nRMSE
  (`RMSE / mean observed daytime GHI`, with the denominator declared), R²;
  computed on daytime hours and reported per station, per climate zone, and
  pooled. Also report median absolute error and the 90th-percentile absolute
  error for tail/dust behavior.
- **Daily:** MAE/RMSE/bias in MJ/m²/day and as mean W/m²; agreement with
  POWER/CAMS daily aggregates.
- **Skill:** `ΔMAE = MAE_model − MAE_best_raw` on identical locked blocks;
  relative improvement `1 − MAE_model/MAE_baseline`.
- **Residual strata:** solar-zenith bins, cloud-cover bins, AOD/dust bins,
  season, station, Köppen zone; include bias plots and residual-vs-product
  plots.
- **Intervals:** reuse `pern-ai/app/ml/conformal.py`
  (`quantile_residual_intervals`, CQR/grouped variants) and the existing
  `pern-ai/app/virtual_sensors/uncertainty.py`
  (`SplitConformalUncertainty`, `MIN_CALIBRATION_N = 30`,
  `empirical_coverage`). The 30-point floor is a code guard, not a
  statistical target: aim for ≥1 full season of disjoint calibration hours
  per regime, report empirical coverage overall and by station/season, and
  state the exchangeability caveat under station/climate shift.
- **Proposed serving contract (unchanged from Stage 3, not implemented):**
  `EstimateResult.kind = ml_solar_irradiance_estimate`, unit `W/m2`, with
  explicit `product_source`, `product_mode` (forecast/archive/satellite),
  `lead_hours`, QC and uncertainty fields. Final field names are owned by
  the Stage 4 W8 `MODEL_INTELLIGENCE_CONTRACT.md` /
  `EVALUATION_CONTRACT.md` (not present at time of writing); this schema is
  input to that work. No `model_registry` write from an experiment.

### 7.7 Manifest and reproducibility requirements

Before any score is computed, freeze: station list with coordinates,
Köppen/arid flag, instrument/QC metadata and data DOIs; exact date spans
and excluded intervals; BSRN/network file versions and checksums;
extraction code commit; product endpoints, `models=` pins, archive vs
forecast mode, lead bands, grid coordinates returned; variable units and
hour convention; QC rules; split boundaries; random seeds; feature list;
and the baseline definitions. A one-command reproduction (fetch → align →
build frame → baselines → candidates → metrics) is required by the Stage 3
Arena prompt; future code should follow the existing
`pern-ai/experiments/<track>/` convention (manifest + JSON outputs + model
card, as in `pm25_cairo_temporal/` and `nasa_power_t2m/`).

---

## 8. Pre-registered experiment card (NOT RUN)

| Field | Value |
|---|---|
| Experiment id | `stage4-w6-solar-ghi-mos` (planned; no directory/output created this wave) |
| Question | Does MOS/bias correction of raw radiation products reduce held-out ground-station GHI error beyond the best direct product, especially under dust/cloud? |
| Labels | BSRN-class pyranometer GHI (external, non-Egypt); Egypt labels absent |
| Primary endpoint | Daytime hourly MAE (W/m²) on locked station-year + LOSO blocks |
| Primary comparison | Best of B1/B2 (hourly raw product) per station-year; B3 for daily |
| Arms | B0 zenith climatology; B1 raw Open-Meteo; B2 raw CAMS/McClear if acquired; B3 POWER daily; B4 clear-sky persistence; M1 stratified/quantile MOS; M2 clearness-index HistGBM; M3 residual HistGBM |
| Secondary endpoints | RMSE, bias, nRMSE, R², daily MJ/m²/day, coverage/width of conformal intervals, residual strata |
| Inference | Paired day-block bootstrap 95 % CI for ΔMAE; macro station average |
| Success rule | CI upper bound for ΔMAE < 0 **and** predeclared practical margin (suggested ≥5 % relative MAE reduction vs best raw) **and** no arid-zone/season stratum materially worsened |
| Failure rule | If labels cannot be obtained at scale → `BLOCKED`; if no arm beats raw product → `NO_ADDED_VALUE` (ship raw product + deterministic clear-sky only, no ML wrapper) |
| Egypt claim | **None permitted** from this experiment; model card must state non-Egypt scope and dust-season transfer uncertainty |

No results, metrics, or artifacts exist for this card yet. Any future
session must not backfill numbers into this design document; results belong
in experiment JSON/report files and are summarized into a later progress
doc.

---

## 9. Gates

### 9.1 External research gate (non-Egypt MOS study)

Carried from Stage 3 and made concrete with the BSRN reality in §5.3:

1. **Scale/manifest gate:** frozen manifest with **≥10 stations total,
   ≥5 arid/desert (BWh/BWk or documented arid) stations, and ≥1 QC year per
   station** (or report the real accessible count and proceed only as an
   explicitly underpowered pilot, or stop `BLOCKED`). Current table
   suggests the global arid count is reachable (TAM, SBO, SOV, DRA, GOB,
   ASP, plus steppe sites) but the **regional NE Africa/Middle East subset
   is only three historical/degraded stations** — this limitation must be
   stated, not hidden by pooled global scores.
2. **Data gate:** predictor extraction at matching times for every
   station-hour; product grid coordinates and versions stored; QC and
   fill handling documented; no simulated rows.
3. **Performance gate:** at least one ML arm beats the **best direct
   product** on the locked combined station+time holdout: paired day-block
   bootstrap 95 % CI for ΔMAE entirely below 0, plus the predeclared
   practical margin (suggested ≥5 % relative MAE reduction); report RMSE,
   bias, nRMSE, R², n, station count and span.
4. **Robustness gate:** residual report by zenith, cloud, AOD/dust, season,
   station and climate zone; LOSO and leave-region-out results; no
   climate-zone failure hidden by pooling; conformal coverage reported
   separately.
5. **Integrity gate:** leakage audit (§7.3), one-command reproduction,
   checksums, model card with explicit **non-Egypt** scope and dust-season
   caveat; no `model_registry` write from Arena/experiment work.

### 9.2 Egypt service gate (required before any Egypt deployment/registry row)

1. **Labels:** ≥12 months of local pyranometer data (NREA/EMA agreement or
   deployed sensor), instrument class/calibration metadata, covering
   Khamasin dust and winter cloud; UTC; QC.
2. **Pairing:** field/site-co-located or declared grid-cell pairing with
   Open-Meteo archive/forecast, POWER daily, and CAMS/SARAH if acquired;
   ≥1 site for temporal claims, ≥2 sites for spatial claims.
3. **Performance:** on a chronological later-year holdout, the corrected
   model must beat the best raw product (same CI/margin discipline), with
   explicit dust-season and cloud-season strata; bias and interval coverage
   acceptable to the W8 evaluation contract.
4. **Operations:** radiation predictor ingestion implemented and
   persisted (§9.3), drift/uncertainty wiring in place, and the W1 registry
   lifecycle (migration `0005`) followed — then and only then an
   `ml_solar_irradiance_estimate` registry/model row and serving contract.
5. Until met: PERN may serve **raw external GHI with source labelling** and
   deterministic clear-sky estimates, but not a validated ML irradiance
   sensor; `vsolar` stays `D_unsupported_proxy`.

### 9.3 Engineering data-unlock prerequisites (preparation, not ML; not done by W6 docs)

These are code/data tasks for their owning waves; listed so the path is
unambiguous:

- **POWER adapter:** add `ALLSKY_SFC_SW_DWN` (and optionally
  `ALLSKY_SFC_PAR_TOT`) to `PARAMETERS` (`power-source.js:12`),
  `MEASUREMENT_KEYS` (`:45`), the day picker (`:74-81`) and row mapping
  (`:109-116`); keep `-999 → null` and simulated-row flags; add a stable
  `source_id` (geo + date) per the Stage 2 W6 dedupe recommendation.
- **Open-Meteo adapter:** add an **hourly** radiation path
  (`shortwave_radiation,direct_radiation,diffuse_radiation,direct_normal_irradiance`,
  optionally cloud) plus daily `shortwave_radiation_sum`; extend
  `_normalize` (`:39-53`); store returned grid coordinates and model/lead;
  add stable `source_id` (geo + valid time). The current adapter is
  daily-met only.
- **Historical reconstruction:** route backfill through the W3 generic
  `scripts/fetch-historical-predictors.js` cache rather than ad-hoc
  scripts; filter POWER `-999` and `simulated` rows.
- **AERONET feature fetcher:** keyless `print_web_data_v3` pull for the
  five Egypt sites (start with `Cairo_EMA_2`), L1.0/L2.0 declared,
  `-999` cleaned, stored as features/reference — not labels.
- **Persistence/dedupe:** radiation parameters can ride the existing
  jsonb parameter plane, but the Stage 2 W6 caveat applies: no unique
  constraint on `(source_type, source_id, observed_at)` yet, and POWER/OM
  lack `source_id`; re-ingestion can duplicate until that migration lands.

### 9.4 Decision table

| Situation | Verdict | Allowed output |
|---|---|---|
| No Egypt pyranometer data (**today**) | **`DATA_INSUFFICIENT` (Egypt)** | Raw product display with source label; deterministic geometry; research design only |
| BSRN manifest too small / inaccessible | `BLOCKED` (research) | Evidence-backed blocker note; no model |
| Model does not beat best raw product | `NO_ADDED_VALUE` | Ship raw GHI product + clear-sky QC; do **not** ship ML wrapper |
| Research gate passed on foreign stations | `RESEARCH_VALIDATED_NON_EGYPT` | Artifact + model card; still no Egypt accuracy claim, no registry row |
| Egypt service gate passed | `EGYPT_VALIDATED` | W8 contract + W1 registry lifecycle + monitored deployment |

---

## 10. Honest status and re-entry checklist

**Current status (2026-12-31):**

- Egypt GHI validation: **`DATA_INSUFFICIENT`** — 0 radiation keys, 0 lux
  rows, 0 pyranometer labels, 0 BSRN Egypt stations, EMA/NREA time series
  not accessible.
- External MOS experiment: **`NOT RUN`** — design, schema, baselines,
  holdout and gate are ready; no manifest, extraction, training or scores.
- Production: **`NOT_STARTED`** — no registry row, no ingestion of
  radiation variables, `vsolar` remains an unsupported lux proxy.
- The strongest *immediately actionable* work is **data engineering and
  acquisition**, not modeling: (1) add the verified radiation parameters to
  the two adapters, (2) pull `Cairo_EMA_2` AOD/PW as features, (3) open the
  NREA/EMA data conversation, and (4) optionally execute the frozen BSRN
  study as a non-Egypt Arena experiment.

**What changes the verdict:**

- Research: a frozen BSRN-class manifest meeting §9.1 with a model that
  beats raw GHI on locked station+time holdout → non-Egypt result only.
- Egypt: ≥1 year of local pyranometer data (dust-season coverage),
  site-grouped/temporal validation beating raw POWER/Open-Meteo/CAMS
  products, and the §9.2 operational prerequisites. Nothing less converts
  the Egypt status.

---

## 11. Evidence and citations

### Internal (PERN-Clean, read-only references)

- `docs/phase11/model_portfolio/models/irradiance/MODEL_SPECIFICATION.md`
  — target, units, lux rejection, method ladder, Stage 3 gate, code citations.
- `docs/phase11/model_portfolio/models/irradiance/DATA_READINESS.md`
  — W6 DB probe counts (2026-12-30 21:05Z), upstream variable probes,
  POWER `-999` caveat, unblock list.
- `docs/phase11/model_portfolio/models/irradiance/ARENA_BRIEF.md` and
  `docs/phase11/arena/prompts/SOLAR_IRRADIANCE.md` — research-only
  authorization and acceptance criteria.
- `docs/phase11/data/egypt/EGYPT_DATA_SOURCE_CATALOGUE.md` §7.1–7.3
  (AERONET 5 sites / BSRN 0 Egypt / gridded radiation), §5.1 (POWER),
  §5.5 (EMA unreachable), §5.6 (EUMETSAT).
- `docs/phase11/model_portfolio/MASTER_MODEL_PORTFOLIO.md` §4 row
  `solar-irradiance` (C ‡, P7), §5.9, §6.3 (grid-relay rejection),
  registry status table (`NOT_STARTED` / `DATA_INSUFFICIENT`).
- `docs/phase11/VIRTUAL_SENSOR_INVENTORY.md` §5 (0 light pairs), §7
  (UV/solar D adjudication).
- `docs/phase11/PHASE_11_STAGE_4_EXECUTION.md` ownership table W6
  (`stage4/experiments/radiation/solar-irradiance.md` + AERONET assessment).
- Code (re-read this session):
  - `pern-backend/services/sources/power-source.js:11-12,19-32,37-45,74-81,109-127`
  - `pern-backend/services/sources/open-meteo-source.js:11-13,39-75`
  - `pern-backend/services/agri-assessment-runner.js:152-155`
  - `pern-frontend/src/lib/virtual-sensor-estimators/tier3.ts:24-40`
  - `pern-frontend/src/lib/virtual-sensor-estimators/status.ts:370-378`
  - `pern-ai/app/ml/conformal.py`; `pern-ai/app/virtual_sensors/uncertainty.py:32,55-116`
    (`MIN_CALIBRATION_N = 30`, `SplitConformalUncertainty`, `empirical_coverage`).

### External

- BSRN home https://bsrn.awi.de/ ; station table
  https://wiki.pangaea.de/wiki/BSRN (revision 17318, retrieved 2026-12-31);
  PANGAEA BSRN portal https://dataportals.pangaea.de/bsrn/ ;
  QC best practices https://doi.org/10.5281/zenodo.21717394 ;
  WRDC https://community.wmo.int/world-radiation-data-centre .
- AERONET https://aeronet.gsfc.nasa.gov/ ; site list
  https://aeronet.gsfc.nasa.gov/aeronet_locations_v3.txt .
- NASA POWER https://power.larc.nasa.gov/ ; daily API docs
  https://power.larc.nasa.gov/docs/services/api/temporal/daily/ .
- Open-Meteo docs https://open-meteo.com/en/docs ; forecast and archive
  endpoints queried live this session (§4.4 URLs and sample values).
- CAMS Radiation Service / McClear via the Copernicus Atmosphere Data
  Store; EUMETSAT CM SAF / LSA SAF (W2 catalogue §5.6).

### This session's verification record

1. Read all Stage 3 W6 radiation artifacts and W2 catalogue §§5.1, 5.5, 7.
2. Re-read adapter/frontend/uncertainty code at the cited lines.
3. Live Open-Meteo forecast query (Cairo; current + 48 h hourly radiation;
   provider time 2026-12-30T22:15Z) and archive query (2024-09-01→02):
   variables and units confirmed; GHI = direct + diffuse identity observed;
   grid-snap coordinates recorded.
4. Fetched the current PANGAEA BSRN station table: 0 Egypt stations;
   SBO/TAM/SOV status and dates as tabulated in §5.3.
5. No database connection, no writes outside this file, no experiment
   execution.
