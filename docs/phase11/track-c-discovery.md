# Phase 11 Track C — New Virtual Sensor Discovery (orchestrator-authored)

Track C subagent did not land a file (inference limit). This track was
completed by the orchestrator from Track A/B evidence plus verified
external sources. Scoring: 0–5 per criterion. **Complexity score:
5 = low burden/easy, 0 = very high burden** (direction stated explicitly).
Gates: no candidate gets **A** without reference labels + inference inputs.
Classifications: A feasible-now · B feasible-with-preparation ·
C research opportunity · D not recommended.

Data ground truth used (Track B, 2026-12-29): external plane 1,194 rows /
4 geo points; pm25+pm10 same-record 828 (grid products, not station truth);
temp+humidity 476; canonical mq/light/wT/dO = 0 rows; ph/tds canonical = 2;
agri NDVI 23 obs / 2 fields; WaPOR 12 obs.

## Candidates

### C1. PM2.5 spatial estimation at unmonitored locations (Category 2 — spatial estimation)
Target PM2.5 µg/m³ at arbitrary points from surrounding station observations (IDW/kriging/RFland-use regression).
Reference: not in PERN aligned form (station_id null, 4 geo points); external reference exists — OpenAQ station network (API v3, free key at explore.openaq.org/register, X-API-Key header — verified 2026-12-29 at docs.openaq.org).
Predictors at inference: live neighboring station readings (WAQI/OpenAQ/Sensor.Community ingested) + land-use/road covariates (would need adding).
Scores: sci 4 · ref 3 · pred 3 · paired 1 (current DB) · spatial 2 · temporal 3 · inference 4 · validation 4 (spatial holdout natural) · user 5 · complexity 3 → **B (feasible with preparation)**: station-aligned ingestion (station_id/coords/timestamps) is the prerequisite; preparation shared with C3.

### C2. PM2.5 from PM10 + meteorology regression (Category 1 candidate)
Same-record external pairs = 828, but those are grid/model outputs (CAMS/Sensor.Community plane), not ground measurements — training on them distils the grid product, circular as "estimation". Against station truth, aligned pairs ≈ 0 today.
Scores: sci 3 · ref 2 · pred 5 · paired 2 · spatial 2 · temporal 3 · inference 5 · validation 3 · user 4 · complexity 4 → **C (research)**; becomes B only after C1's alignment pipeline produces station-truth pairs. Baselines: CAMS pm25 direct, pm10-ratio climatology.

### C3. NO2 / O3 grid bias-correction (Category 1/2 hybrid)
Correct CAMS/Sentinel-5P grid values at station points using station references (OpenAQ NO2/O3 exist externally; PERN stores CAMS 96 + S5P 228 grid records).
Scores: sci 4 · ref 3 · pred 4 · paired 1 · spatial 2 · temporal 3 · inference 4 · validation 4 · user 4 · complexity 3 → **B (feasible with preparation)**, same pipeline as C1. Validation: temporal + station holdout vs raw CAMS baseline.

### C4. Soil-moisture ML per field (NDVI + weather → WaPOR SM)
Reference = WaPOR soil-moisture observations: only 12 rows PERN-wide. No in-situ probes.
Scores: sci 3 · ref 1 · pred 3 · paired 0 · spatial 1 · temporal 2 · inference 3 · validation 2 · user 4 · complexity 3 → **C (research)**.

### C5. Soil temperature / salinity / EC ML sensors
SoilGrids already ships these as *static modelled maps* (250 m, 6 depths, CC-BY 4.0; REST API currently paused per isric.org, file/WebDAV access remains — PERN's soilgrids-client uses it). An ML "virtual sensor" would duplicate an external product (Category 5); temporal soil dynamics need in-situ probes (none exist).
Scores: sci 3 · ref 1 · pred 2 · paired 0 · spatial 2 · temporal 1 · inference 2 · validation 1 · user 3 · complexity 2 → **D (not recommended as ML sensor)**; keep SoilGrids as external product.

### C6. Water suite ML (water temperature, DO, turbidity, EC, pH, NH3 absolute)
Reference: canonical wT/dO = 0 rows; ph/tds = 2 rows. No sonde data. Existing Tier-4 formulas stay experimental; `vph` correctly disabled (pH not identifiable from DO/TDS/temp).
Scores: sci 3 · ref 0 · pred 1 · paired 0 · spatial 0 · temporal 0 · inference 1 · validation 0 · user 3 · complexity 2 → **D now**; reconsider only after a water-sensor deployment produces co-located reference series. (NH3 *fraction* via Emerson equilibrium is a formula already — Tier-4 — not ML.)

### C7. Evapotranspiration ML
Reference truth (flux/lysimeter) absent; Hargreaves formula (Tier-3, needs `light` = 0 rows) blocked on inputs. Better path: Penman–Monteith from external weather (temp/humidity/wind/precip = 256 same-record POWER rows) as a *formula* upgrade (Group 1), not ML.
Scores: sci 3 · ref 0 · pred 3 · paired 0 · spatial 1 · temporal 2 · inference 3 · validation 1 · user 4 · complexity 3 → **C as ML; formula path recommended instead**.

### C8. UV / solar radiation ML from cloud/weather
Tier-3 lux proxies blocked (`light`=0). CAMS radiation is an external product (Category 5) — ingest it rather than ML-estimating.
Scores: sci 3 · ref 2 · pred 2 · paired 0 · spatial 2 · temporal 2 · inference 3 · validation 2 · user 3 · complexity 3 → **D as ML sensor** (duplicate of external product).

### C9. CO estimation (MQ-135 or station ML)
Tier-2 vco2 MQ proxy unvalidated (mq canonical = 0). External co records = 448 (grid/station plane, unaligned). Needs canonical mq ingestion + co-located reference calibration first.
Scores: sci 3 · ref 2 · pred 1 · paired 0 · spatial 2 · temporal 2 · inference 2 · validation 3 · user 3 · complexity 3 → **C (research)**, gated on Tier-2 data acquisition.

### C10. Vegetation stress indices beyond NDVI (NDWI/EVI/red-edge)
Derived from Sentinel-2 raster bands — a *derived indicator pipeline* (Category 3/5), not ML. PERN raster plane currently serves NDVI product (23 field obs). Feasible as product computation if band rasters are served.
Scores: sci 4 · ref 3 · pred 2 · paired 1 · spatial 2 · temporal 2 · inference 3 · validation 3 · user 4 · complexity 3 → **C as research track; B as derived-product work** (not an ML virtual sensor).

## Group 3 summary (not recommended yet)
C5 (duplicates SoilGrids), C6 (no water reference), C8-NH3-absolute (no TAN), C8 UV/solar ML (CAMS product exists), Tier-2 MQ ML until canonical mq + co-location exist. Reconsideration triggers are stated per candidate above.

## Sources (verified 2026-12-29)
- OpenAQ API v3 docs — API key required (X-API-Key), free registration: https://docs.openaq.org/using-the-api/api-key
- SoilGrids / ISRIC — 250 m, 14 properties, 6 depths, CC-BY 4.0; REST API temporarily paused, alternative file access documented: https://www.isric.org/explore/soilgrids
- Internal evidence: track-a-implementation.md, track-b-data.md (this directory); docs/phase9/W2_PROGRESS.md (Phase 9 recheck baseline).
