# Data Readiness — `soil-moisture`

Model: `soil-moisture` (volumetric θ, m³/m³, depth-specified).
Date: 2026-12-30 (Stage 3 W6). All counts are read-only evidence; no DB
writes, no synthetic data, no provider keys used beyond keyless GETs.

## BLUF

**`DATA_INSUFFICIENT` for any Egypt/PERN service claim; `RESEARCH` possible
on foreign public in-situ networks.** PERN has **0 measured soil-moisture
labels** (no probe/gravimetric rows; no active field-device assignment).
Stored soil moisture is one **model-derived satellite product** (the WaPOR
plane has 12 rows total = 2 fields × 3 products × 2 dekads, of which **RSM
is 4 rows**, 2/field) plus ephemeral
Open-Meteo model values copied into assessment findings. Model products
(WaPOR RSM, SMAP, ERA5-Land, Open-Meteo) are **predictors/baselines, never
ground truth for measured θ**. An Arena run today can only be a non-Egypt
ISMN-class transferability study; it cannot validate Egypt.

## 1. Evidence snapshots (do not mix counts)

| Snapshot | Rows scanned | Purpose |
|---|---:|---|
| Stage-2 report §4 (2026-12-30) | `external_readings` 1,917; agri NDVI 23 / WaPOR 12 / acquisitions 102; POWER 258 | Orchestrator baseline counts |
| Inventory/Track B (2026-12-29) | 1,194 external; 17 sensor; 1,799 device | Key enumeration: no `light`/soil keys; agri plane §1.3 |
| **W6 read-only probe #1–4 (this wave, 2026-12-30 21:05–21:20Z)** | `external_readings` **1,923**; sensor 17; device **1,903**; assessments **88** | Current counts, JSON key scan, POWER fill crosstab, findings scan, WaPOR units |
| **W6 live API probes** | Open-Meteo forecast+archive; POWER daily | Verify predictor variables/units/history (no DB writes) |

Live ingestion drifts counts upward between probes; the soil verdict is
unchanged.

## 2. Ground-truth side (measured labels)

| Source | Measured θ rows | Depth | Window | Usable as labels? |
|---|---:|---|---|---|
| `sensor_readings` (17) | **0** — keys: tmp/hum, mq135, dust, ph/tds raw, pm, co2, no2, o3; no `sm`/soil key | — | Nov 2026 | No |
| `device_readings` (1,903) | **0** — same key families + canonical ph/tds; no soil key | — | mostly `copilot-seeded` | No (also excluded provenance) |
| `agri_field_sensor_assignments` | 2 rows, **both `unassigned`** within ~1–2 s; no coords | — | 2026-12-05/23 | Test artifacts; no deployed probe |
| Lab/gravimetric tables | **None found** (71 public tables scanned; no soil-lab table) | — | — | No |
| Assessment findings `unit='m³/m³'` | **70 findings** (`water_deficit`), values ≈ 0.087–0.094 | 0–1 cm model layer | generated 2026-12-17→30 | **No** — copy of Open-Meteo model output inside derived JSON; duplicated assessment versions; not an observation series |
| `demo_readings` (40) / seeded rows | simulated | — | — | Never labels |

**Egypt in-situ reference networks:** none ingested. The ISMN network list
fetched 2026-12-30 (https://ismn.earth/en/networks/) contains **no Egypt
network**. Closest arid/irrigated analogs: SD_DEM (Sudan, 1), KHOREZM
(Uzbekistan irrigated, 7), WIT-Network (Pakistan Indus, 13), AMMA-CATCH
(Benin/Niger/Mali, 7), ROMPS (9), TAHMO (70), plus SCAN/USCRN (USA),
OZNET/SASMAS/AACES (Australia), REMEDHUS/IPE (Spain). These support a
**non-Egypt research** dataset only.

## 3. Product / predictor side (not labels)

### 3.1 Stored in PERN

| Asset | Count / shape | Identity and caveats |
|---|---|---|
| `agri_wapor_observations` | **12** total; RSM **4 rows** (2 fields × 2 dekads), AETI 4, NPP 4 | WaPOR v3 **L2-RSM-D** relative soil moisture dekadal 100 m (stored res 108.7 m). RSM means 0.486817/0.603123 with `measure_unit='%'` — **fraction-like range; verify scale/offset/unit**. Model-derived (WaPOR ETLook/assimilation): predictor/baseline, **not measured θ** |
| `agri_field_index_observations` | **23 NDVI** / 2 fields (14 usable, 9 partial) | Sentinel-2 index product; vegetation feature, not moisture |
| `agri_satellite_acquisitions` | **102** (S2A/B/C + 2 hub) | Scene metadata; raster products on storage |
| SoilGrids statics | Live WCS + `input_evidence.soilValues` on assessments (texture, pH, N, bdod, cec) | Static 250 m mapped estimates; **no dynamic moisture, no EC** |
| POWER met | **261 rows; only ~41 real** (see §4) | Temp/RH/wind/precip; no soil variable requested |
| Open-Meteo external rows | 2 (`open_meteo`, forecast) | Temp/precip only in the persisted adapter plane |
| Assessment-embedded weather | 88 versions; 72 `weather=available`; 62 carry `weatherValues` | Persisted subset = temp/hum/wind/precip + static soil + AETI; **soil θ arrays not persisted** |

### 3.2 Fetchable but not stored (verified live 2026-12-30)

- **Open-Meteo forecast** at 30.044/31.236:
  `soil_moisture_0_to_1cm` (current **0.143 m³/m³**; 48 h), plus
  `1_to_3`, `3_to_9`, `9_to_27`, `27_to_81 cm` layers; soil temp layers too.
  The agri runner already requests the 0–1 cm layer but keeps it in memory.
- **Open-Meteo archive** (ERA5-Land-backed), verified 2024-09-01→07:
  `soil_moisture_0_to_7cm` (0.045) and `7_to_28cm` (0.113), 168 h each —
  historical predictor backfill path with archive depth naming.
- **ERA5-Land** native (CDS, 0.1°, hourly, layers to 289 cm) and **SMAP
  Enhanced L3** 9 km daily / L4 — not ingested; model/retrieval products.

## 4. Meteorological predictor quality (POWER caveat)

W6 crosstab of `external_readings WHERE source_type='power'` (261 rows):

| `observed_at` | Value state | Rows | Window |
|---|---|---:|---|
| not null | **`-999` fill** for T/RH/wind/precip | **218** | observed_at 2026-11-13→12-19 (midnight) |
| not null | real | 2 | 2026-11-16 18:09 (duplicate-looking) |
| null | real | 39 | `timestamp` 2026-12-20→27 02:00 |
| null | `-999` fill | 2 | timestamps 2026-12-22/23 |

The current `power-source.js` `_cleanNumber` maps `-999/-9999` to null, so
the 218 fill rows entered through an older/different persistence path; root
cause is not assigned here. **Feature building must treat `-999` as missing
and must not count all 261 rows as valid met history.** A re-fetch via the
current adapter/archive is the documented fix.

## 5. Alignment / pairing status

- Same-record `(moisture predictor, measured θ label)` pairs in PERN: **0**
  (no labels exist).
- Field grouping: 2 field ids but **one effective location** (identical
  WaPOR stats; polygons centered near 30.0 N/31.0 E; implausible areas).
  Field-held-out validation is not meaningful until genuinely separate,
  instrumented fields exist.
- External research pairing (ISMN × Open-Meteo/ERA5/SMAP/SoilGrids/NDVI) is
  buildable by an Arena session from public data; no PERN DB write is needed.

## 6. Exact missing data (unblock list)

1. **Measured θ labels**: in-situ probes or gravimetric samples, depth-
   declared, QC flags, ≥1 season; or a frozen ISMN external dataset for the
   research track.
2. **Persisted moisture history**: a time-series table/series for fetched
   Open-Meteo/ERA5 θ (today ephemeral) if PERN-side training is ever intended.
3. **WaPOR RSM unit/scale verification** and more than 2 dekads × 1 location.
4. **Irrigation/management records** (`agri_management_events` = 0) and
   field metadata (`soil_type`, `irrigation_method` null; area/geometry
   mismatch).
5. **Clean POWER met history** (filter/re-fetch `-999`).
6. **Depth-harmonization rules** between 0–1 cm / 0–7 cm / probe depths /
   root-zone RSM.

## 7. What would change the verdict

- **Research track:** a frozen, checksummed ISMN-arid/irrigated dataset
  (≥5 networks / ≥30 stations / ≥1 annual cycle proposed) with predictor
  extraction and LONO splits → Arena can run and report a non-Egypt result.
- **Egypt track:** co-located multi-depth probes across ≥3 genuinely
  distinct fields/farms for ≥1 season, gravimetric calibration, irrigation
  records, and field-grouped holdout beating the raw model products.
- Until then: status stays `DATA_INSUFFICIENT` (Egypt) / `RESEARCH`
  (external), no training on PERN rows, no registry row.

## 8. Evidence

W6 probes (Temp, SELECT-only): `w6-soil-rad-probe.js` (counts/keys/findings),
`w6-probe2.js` (POWER fill, assignments, stations), `w6-probe3.js` (POWER
crosstab), `w6-probe4.js` (assessment findings), `w6-ext-probe*.js` (live
Open-Meteo/POWER). Repo: `track-b-data.md` §§1.3, 2.2, 3.2;
`VIRTUAL_SENSOR_INVENTORY.md` §§4–5, 7, 9; `track-c-full.md` §3.2;
`PHASE_11_STAGE_2_REPORT.md` §4.
