# Model Specification — `ppfd` (Photosynthetic Photon Flux Density)

Portfolio: Phase 11 Stage 3 W6 — Soil/Land/Agriculture/Radiation ML briefs.
Date: 2026-12-30. Scope: `D:\YASEZ_HOME\projects\PERN-Clean\` only.
DOCS-ONLY: no code, artifact, or DB row created; the original protected
workspace is read-only.

> **Status: `REJECTED AS AN INDEPENDENT ML TARGET` — W1 feasibility class
> `D` (`MASTER_MODEL_PORTFOLIO.md` §1 rejected list, §4 `ppfd` row). Data
> status: `DATA_INSUFFICIENT` (0 PAR labels / 0 lux rows). No Arena prompt
> is issued.** Above-canopy daylight PPFD is a near-
> deterministic spectral conversion of broadband solar radiation; the
> PERN `vppfd` lux conversion has **0 input rows and no PAR labels**, and
> its factor is spectrum-dependent (invalid under LED/protected-crop
> spectra). The correct paths are a deterministic GHI→PPFD conversion, a
> direct PAR product, or a co-located quantum-sensor calibration — not a
> standalone ML sensor.

## 1. Identity card

| Field | Value |
|---|---|
| Candidate id | **`ppfd`** (existing frontend sensor `vppfd`) |
| Folder | `model_portfolio/models/ppfd/` |
| Target | **PPFD** — photosynthetic photon flux density (400–700 nm), **µmol photons m⁻² s⁻¹**; optionally daily light integral **DLI** (mol m⁻² d⁻¹) |
| Model type (proposed by W1) | `nowcast_estimation` — rejected as independent ML |
| Existing implementation | `tier3.ts:67-83`: `PPFD = clamp(lux × 0.0185, 0, 2600)`; cites ~2.0 µmol/J PAR and 119 lm/W (CIE 085, Inada 1976); `status.ts:391-399` classifies it `D_unsupported_proxy` |
| Arena prompt | **None** |
| `model_registry` rows | **0** (verified 2026-12-30) |

## 2. Why independent ML is not justified

1. **The physics is a conversion, not a learning problem.** For daylight,
   the PAR energy fraction is ~0.45–0.50 of shortwave irradiance and the
   photon equivalent is ~4.57 µmol/J, giving roughly
   **PPFD ≈ (2.0–2.1) × GHI(W/m²)** under clear sky, with modest
   zenith/cloud variation. An ML model trained on GHI would mostly learn
   this constant; a formula with declared spectrum assumptions is more
   auditable and needs no labels.
2. **The lux route is doubly indirect and unvalidated.** Lux → W/m² uses
   luminous efficacy (spectrum-dependent), then W/m² → PPFD uses a second
   spectrum-dependent factor. The estimator itself warns the factor is
   invalid for LED spectra. There are **0 `light` rows** in PERN, so the
   proxy never emits and no calibration is possible from current data.
3. **No PAR labels.** No quantum-sensor rows, no PAR station, and no
   `par/ppfd` key in 1,923 external + 1,903 device + 17 sensor rows
   (W6 key scan).
4. **A direct PAR product exists upstream.** POWER provides
   `ALLSKY_SFC_PAR_TOT` (total PAR, **MJ/m²/day**) — verified live for the
   Cairo point (2025-09 values ~10.8–11.5; the recent 2026-11 window
   returned `-999` due to latency). Satellite PAR products (e.g. MODIS
   MCD18 PAR/DSR family, GLASS PAR) also exist. Relaying these is
   `external`, not ML.
5. **The interesting PPFD problem is below/within canopy**, where leaf
   area, row geometry, greenhouse transmission, and artificial light
   dominate — none of those predictors or labels exist in PERN, and the
   agri plane has no canopy-light sensor or structure data.

## 3. Real PERN data

- `vppfd` exists in the Tier-3 catalogue but returns `null` without
  `light`; **0 lux rows** everywhere (Track B §2.2/§3.3; W6 probe).
- No PAR/PPFD/quantum sensor data; no PAR product persisted.
- Related: Sentinel-2 NDVI (23 rows) describes canopy greenness but not
  incident PPFD; WaPOR NPP/AETI are model products.
- POWER PAR parameter is available from the API but **not requested** by
  `power-source.js` (parameter list line 12 excludes it); recent windows
  can be `-999` (fill/latency) and must be cleaned.
- Open-Meteo does not serve PPFD directly; GHI is available (see the
  `solar-irradiance` brief) and can be converted deterministically.

## 4. External reference options

| Source | Role |
|---|---|
| Quantum PAR sensors (Apogee SQ/Licor LI-190 class) co-located with pyranometers | Gold labels for a GHI→PPFD or lux→PPFD calibration (future hardware) |
| **FLUXNET/ICOS towers** with `PPFD_IN` | Research-grade incoming PPFD at many sites (foreign; same transfer limits as ET/radiation briefs) |
| POWER `ALLSKY_SFC_PAR_TOT` | Daily satellite/assimilation PAR product — predictor/baseline, not ground truth |
| MODIS/GLASS PAR products | Gridded PAR (external product) |
| Published conversion factors (CIE 085; Inada 1976; FAO-56 radiation sections) | Deterministic formula basis |

Foreign tower PPFD could support a non-Egypt conversion study, but the
scientific target (a stable spectral conversion) does not require ML;
residual variation is better handled by zenith/cloud/spectrum terms in a
formula or simple regression.

## 5. What the correct implementation path is (not ML)

1. **Ingest GHI** (Open-Meteo/POWER/CAMS) — prerequisite owned by the
   `solar-irradiance` data path.
2. Apply a documented daylight conversion, e.g.
   `PPFD ≈ 2.02 × GHI` (µmol m⁻² s⁻¹ per W/m²; state the factor and its
   ~±5–10% spectrum/zenith uncertainty), or use POWER PAR daily for DLI.
3. Keep the legacy lux factor only as an explicitly labelled
   rough proxy; never present it as measured PPFD.
4. For greenhouses/LED or within-canopy PPFD, require dedicated quantum
   sensors and a separate calibration/ray-transfer model — out of scope
   for the current field platform.

## 6. Features a future calibration would use

Co-located GHI and PPFD (or lux and PPFD), solar zenith, cloud/aerosol,
aerosol optical depth, perhaps spectral fraction; for within-canopy:
LAI, row orientation, cover/transmission, artificial-light schedule.
None of the label pairs exist today.

## 7. Baselines (if labels ever exist)

Constant GHI→PPFD factor; zenith/cloud-conditioned deterministic
conversion; direct POWER/MODIS PAR; only then a fitted regression, which
must beat the constant/physical conversion on held-out sites/devices.

## 8. Validation grouped by site

Future calibration holds out whole sensors/sites and seasons; reports
zenith/cloud and spectrum strata; LED/protected-crop spectra evaluated
separately (the daylight factor must not be reused there). Foreign tower
data is not Egypt validation.

## 9. Gate / re-entry

Reopen as **C research** only with (a) co-located quantum + pyranometer/lux
sensors across field and protected-crop settings for ≥1 season, or (b) a
formally scoped FLUXNET-PPFD study whose question is explicitly
*conversion residual structure*, not "ML for its own sake". Otherwise:
deterministic conversion/external PAR product only, **no ML model, no
Arena prompt, no registry row**.

## 10. Evidence

- W6 DB/key probes (Temp, SELECT-only, 2026-12-30): 0 light/PAR keys;
  POWER PAR live probe (units + `-999` latency).
- `tier3.ts:67-83`, `status.ts:391-399`, `metadata.ts:84-87`,
  `index.ts:80`.
- `VIRTUAL_SENSOR_INVENTORY.md` §§2, 6 (Tier-3 lux basis), 9.
- `track-c-full.md` §3.4/§7.
- `MASTER_MODEL_PORTFOLIO.md` §1 rejected list, §4 `ppfd` D row.
- `power-source.js:12`; POWER parameter dictionary
  https://power.larc.nasa.gov/ .
