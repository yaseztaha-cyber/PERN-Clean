# Station Data Architecture — Multi-Domain Registry & Observation Envelope (Stage 3 W4)

Date: 2026-12-30 · Worker: W4 · Workspace: `D:\YASEZ_HOME\projects\PERN-Clean` only.

**Status: PROPOSAL / DOCS-ONLY.** This document assesses the Stage-2 station
registry and proposes the smallest additive extension (migration **0005**
sketch, **not created or applied**) plus the conventions needed to carry
**soil, water, radiation and agricultural** targets without forcing them into
the air-quality schema. No migration, service, route, test or config file was
edited by W4; no DB writes were made. Migration `0004_station_registry.sql` and
`pern-backend/services/station-registry.js` / `station-alignment.js` are the
implemented baseline this design extends.

> **Path note for the orchestrator.** The Stage-3 ledger
> (`docs/phase11/PHASE_11_STAGE_3_EXECUTION.md` §Ownership) lists this
> deliverable as `data/egypt/STATION_DATA_ARCHITECTURE.md`; the dispatched
> path is `docs/phase11/data/egypt/...`. In this repo the ledger's
> `data/...` shorthand maps to `docs/phase11/data/...` (the Stage-1/2
> manifests already live under `docs/phase11/data/manifests/`). Section 5
> defines the matching `docs/phase11/data/egypt/datasets/` package layout and
> a git-ignored large-file root at repo-root `data/egypt/`.

Sibling Stage-3 docs (other workers; referenced, not depended upon):
`EGYPT_DATA_SOURCE_CATALOGUE.md` (W2), `HISTORICAL_PREDICTOR_EXPANSION.md`
(W3).

---

## TL;DR

1. **0004 gives an identity plane, not an observation model.** It owns
   provider-station identity, human-only merge candidates and an air-seeded
   variable mapping dictionary. It has **no domain/medium, depth, water-body,
   spectral, lab-method or averaging columns**, and `environmental_stations`
   is still **0 rows** because no writer calls the registry yet.
2. **Do not widen the air tables.** Keep `external_readings` as the raw
   landing zone (all providers, jsonb, grid+station mixed as today) and add
   one **long-format canonical table `environmental_observations`** in 0005,
   plus additive domain columns on `environmental_stations` and a `domain`
   column on `station_variable_mappings`. Domain-specific strictness lives in
   code validators, not five parallel table families.
3. **One envelope, domain blocks.** Every canonical observation carries the
   same identity/time/unit/quality/lineage fields; soil adds `depth`, water
   adds `waterBody` + sample/lab, radiation adds `spectral`, agri adds
   `spatialSupport`/field linkage.
4. **Alignment gains match dimensions, not a new philosophy.** Reuse
   `station-alignment.js`'s provenance/quality/leakage/manifest machinery;
   add depth-interval matching (soil), water-body identity (water), spectral
   quantity/band + statistic matching (radiation), and spatial-support/period
   matching (agri). Grid/model products stay predictors, never truth.
5. **Datasets are immutable versioned packages** under
   `docs/phase11/data/egypt/datasets/<domain>/<slug>/versions/vN/` with a
   `dataset.json` manifest, sha256 `SHA256SUMS`, and the existing Stage-2 v2
   alignment manifest embedded unchanged when pairs are included.
6. **Identity resolution stays candidate-only and human-approved.** Add
   domain blocking and structured evidence; never auto-merge. A future
   `station_identity_links` table aliases provider station records to a
   physical **site** without deleting or rewriting anything.
7. **Wire the existing service into ingestion in three steps** (live
   `_persist` hook, provider inventory sync, historical backfill), then
   project `external_readings` into the new envelope. The registry service is
   already production-shaped (idempotent upsert, no invented coordinates,
   injectable pool); only callers are missing.

---

## 1. Current schema assessment

### 1.1 What 0004 actually covers (verified against the file + service)

`database/migrations/0004_station_registry.sql` (applied; ledger 0001–0004,
checksummed by `scripts/migrate.js`) creates exactly three objects and seeds
19 mapping rows:

| Object | Role | Key constraints |
|---|---|---|
| `environmental_stations` | One row per **provider station record** | `UNIQUE(provider, provider_station_id)`; nullable coordinate pair with range + pair checks; `coord_provenance` enum; `quality_class` enum (`reference|regulatory|low_cost_citizen|sensor_community|grid_product|unknown`); `status`; first/last seen; attribution |
| `station_identity_candidates` | Possible duplicate pairs for **human review only** | `station_a_id < station_b_id`; `UNIQUE(a,b)`; confidence 0–1; `review_status` default `unreviewed`; reviewer stamps NULL until decision |
| `station_variable_mappings` | Provider variable/unit → canonical mapping **dictionary** | `UNIQUE(provider, provider_variable, provider_unit)`; `provider='*'` wildcard; `conversion_kind` limited to the validated set |

`pern-backend/services/station-registry.js` mirrors the seed in
`VARIABLE_DICTIONARY` (10 air/meteorology variables: pm25, pm10, no2, o3, co,
so2, temperature, humidity, wind_speed, wind_direction) and provides
`upsertStation`, `getStation`, `listStations`, `proposeIdentityCandidates`
(proximity-only, default 1 km, `merged:false`), `listCandidates`,
`reviewCandidate` (reviewer required, no re-review, **does not merge**),
`lookupMapping`, `resolveMapping`, `mapObservationValue`. Hard rules already
encoded: both-or-neither coordinates, `(0,0)` null-island → missing, no
invented coordinates, `COALESCE` updates never erase known values,
`last_seen = GREATEST(...)`, original value+unit preserved when no validated
conversion exists.

`pern-backend/services/station-alignment.js` adds the observation-side
contract **for air only**: trusted-provenance gate, station/point geo-scope,
observed-time (never fetch time), finite values, unit conversion via
`lib/units.js`, A/B/C/D quality classification, per-pollutant configs
(pm25/no2/o3: canonical units, 1 h averaging, 60 min past-only window, 25 km,
A/B labels), averaging-period normalization/compatibility, same-station
leakage guard, neighbour exclusion, 10/25/50 km sensitivity, and the
500-pair / 20-station readiness gate. Its manifest v2 schema is documented in
`STATION_ALIGNMENT_SPEC.md` and emitted by
`scripts/build-alignment-dataset.js` into `docs/phase11/data/manifests/`.

### 1.2 What the pre-existing schema provides (0001 baseline)

- **`external_readings`** (1,917 rows at the Stage-2 final probe): the
  universal raw observation table — `source_type`, `source_id`,
  `station_id`/`station_name` free text, `latitude/longitude`, `geo_scope`,
  `provenance`, `parameters jsonb`, `raw_response jsonb`, `observed_at` /
  `timestamp` / `retrieved_at`, `time_precision`, `is_simulated`,
  `data_quality`. It is deliberately schemaless in `parameters`, but in
  practice it is **air-shaped** and mixes station rows with grid/model rows
  (CAMS, Sentinel-5P-via-Open-Meteo, POWER, FIRMS). It has **no FK to
  `environmental_stations`** and no natural unique constraint (dedupe is
  query-before-insert + in-memory key; Stage-2 report §10.6).
- **`virtual_sensors`**: `(source_type, grid_cell)` pin registry — a grid-cell
  pin collapses many providers; explicitly **not** a station registry.
- **`global_data_sources`** (9 rows): provider registry (trust/priority), not
  station identity.
- **`agri_*` plane** (17 tables): field-centric, not station-centric.
  `agri_fields` (with `boundary_geojson`, `soil_type`, `water_source`),
  `agri_field_index_observations` (NDVI zonal stats per field/acquisition),
  `agri_wapor_observations` (dekadal mapset products with
  `period_start/end`, resolution, pixel counts),
  `agri_field_sensor_assignments` (field↔device, currently **0 active**; note
  it uses plain `field_id` columns without FK constraints).
- **`lib/units.js`** already reserves some non-air canonical keys — `wT` °C,
  `dO` mg/L, `ph` unitless, `tds` ppm, `tb` NTU, `sm` **%**, `light` lux — but
  the Stage-2 data probe found **0 canonical water rows**, `sm`/`light`
  absent, and the air dictionary does not include them.

### 1.3 Gap matrix — the six dimensions the new domains need

| Dimension | Air today | Soil | Water | Radiation | Agri | Gap in 0004 / baseline |
|---|---|---|---|---|---|---|
| **Domain / medium** | Implicitly air; `source_type` is a provider, not a domain | soil vs rock vs sediment; volumetric vs gravimetric | surface vs ground vs estuarine; fresh vs marine | broadband vs spectral vs PAR vs UV vs illuminance | in-situ vs zonal/satellite product | No `domain`/`medium` on stations, mappings or observations; `source_type` cannot answer "what medium did this measure?" |
| **Depth / vertical position** | None needed (2 m inlet implicit) | **Required**: top/bottom depth, reference surface, layer scheme (ISMN depths; ERA5-Land 0–7/7–28/28–100/100–289 cm; Open-Meteo 0–1 cm) | Sampling depth below surface; total water depth; bed vs surface | Sensor height/tilt (metadata) | Root-zone depth; canopy | No depth columns anywhere; jsonb-only would make depth matching un-indexable and un-testable |
| **Water-body identity** | n/a | n/a | **Required**: body id/name/type, chainage or polygon, aquifer for groundwater | n/a | Field `water_source` is free text only | No water-body registry or columns; no mask/polygons in DB (Track C §3.3, §7.4) |
| **Instrument spectral response** | Pollutant-specific units suffice | n/a | Optical turbidity/TSS is wavelength-dependent | **Required**: quantity, band/wavelength range, SRF/band definition, instrument class | S2 band set / index formula | No spectral columns; `light` lux is spectrum-dependent and PPFD conversion from lux is explicitly spectrum-dependent (`track-c-full.md` §1) |
| **Lab method** | Reference monitors assumed; `calibration_evidence` free text on station | ECe saturated-paste extract vs 1:2.5; pH CaCl₂ vs water; texture method | DO probe vs Winkler; pH/EC/turbidity methods; nitrate basis (NO₃ vs NO₃-N) | Calibration traceability | Soil lab vs proximal | Only station-level `calibration_evidence TEXT`; no per-sample method/extraction/lab fields |
| **Averaging period / statistic** | Code config + jsonb extraction only; **0/296 stations declare one** (spec §Averaging) | Instant probe vs daily mean; dekadal WaPOR | Grab sample (instant) vs continuous mean; monthly | Instant vs hourly mean vs daily integral; day/night | Scene instant vs dekadal composite; zonal mean/median | No column on `external_readings`; period lives in code config and jsonb; no interval end or statistic |
| Station↔observation link | Free-text `station_id` only | Same | Same | Same | Field linkage via assignments (inactive) | No FK from observations to `environmental_stations` |
| Spatial support | Point vs grid distinguished by `geo_scope` | Point profile vs grid layer | Point sample vs lake pixel vs river segment | Point instrument vs satellite pixel | **Field polygon / raster cell / zonal stats** | `geo_scope` enum has `area/raster` but no support geometry/resolution/aggregation metadata |
| Idempotent observation key | In-memory + query-before-insert | File datasets (ISMN/WoSIS) have stable composite keys | Provider sample ids | Provider timestamps | Acquisition+field+index | No natural unique key on `external_readings`; no key on a canonical table |

### 1.4 Why not simply widen the air tables

- `external_readings.parameters` is a jsonb blob shared by **station truth and
  grid predictors**. Promoting soil/water columns onto that table would
  either be mostly-NULL DDL or push the new dimensions back into jsonb, where
  the aligner cannot index, constrain or deterministically match on them.
- Domain-specific tables (`soil_observations`, `water_observations`,
  `radiation_observations`, …) would duplicate the same identity/time/unit/
  quality/lineage envelope four or five times, fork the alignment and
  manifest code per domain, and require a migration per new variable family —
  repeating the vertical silo problem that `agri_*` already is (justified
  there because those are **zonal raster products**, not point observations).
- The 0004 design principle is "**registry stores mappings, not rewritten
  history**". The observation extension must preserve that: raw rows stay
  untouched; the canonical plane is an additive projection.

The recommended shape is therefore **one long-format canonical observation
table with a domain discriminator and a small set of promoted match
dimensions**, plus jsonb for everything domain-specific. This mirrors the
existing jsonb pragmatism while making the alignment-critical dimensions
first-class.

---

## 2. Migration 0005 proposal — additive DDL sketch (NOT a file)

> **W4 does not create `0005_*.sql`.** This is the implementable sketch for a
> future migration wave. When created it must follow the 0004 header
> convention (gap proof, additive-only statement, no invented data), be
> applied with `node scripts/migrate.js` against `pern_clean_dev` (checksum
> ledger), and must **not** edit 0001–0004 files (applied migrations are
> checksum-locked by the runner).

### 2.1 Design decisions

1. **`environmental_observations` is point/station truth only.** Grid/model
   products (CAMS, ERA5-Land, SMAP, SoilGrids, Open-Meteo layers, WaPOR,
   Sentinel scenes) are **predictors/baselines** and stay in
   `external_readings` / `agri_*` / raster storage. The new table never
   repeats the station-vs-grid conflation.
2. **One row per variable per observation** (long format). A multi-parameter
   provider hour becomes N rows, each linked back to its source
   `external_readings.id`. This matches the alignment code's per-param
   `extractParam` model and makes unit/depth/spectral semantics unambiguous.
3. **Promote only columns that matching/identity/QC actually filter on**
   (domain, medium, variable, time, station/field, depth interval, water
   body, spectral band/quantity, averaging, quality). Long tail stays in
   `metadata jsonb` / `value_jsonb`.
4. **No destructive changes.** Only `CREATE TABLE IF NOT EXISTS`,
   `CREATE INDEX IF NOT EXISTS`, and `ADD COLUMN IF NOT EXISTS` with
   defaults. Existing 19 mapping rows default to `domain='air'`.
5. **Timestamps are `TIMESTAMPTZ`** (0004 precedent for new tables). The
   projection from naive `external_readings.observed_at` applies the existing
   documented rule: naive ISO is UTC (`normalizeTime`).
6. **No triggers.** `updated_at` is set by the writer, exactly as
   `station-registry.js` does today.

### 2.2 Station + mapping extensions

```sql
-- 0005_station_domains_observations.sql  (PROPOSED SKETCH — NOT CREATED BY W4)
-- Additive only. New tables/indexes + nullable/defaulted columns on 0004
-- tables. Does not modify or delete 0001-0004 objects or rows.

-- (a) Station-level domain/medium/site kind + optional water-body anchor.
--     A multi-domain research farm is ONE station record with domains
--     ['air','soil','radiation']; domain is an observation attribute too.
ALTER TABLE public.environmental_stations
  ADD COLUMN IF NOT EXISTS site_kind VARCHAR(40) NOT NULL DEFAULT 'unknown'
    CHECK (site_kind IN ('air_station','weather_station','soil_station',
      'water_quality_station','hydrometric_station','radiation_station',
      'agri_field_station','multi_domain_site','unknown')),
  ADD COLUMN IF NOT EXISTS domains TEXT[] NOT NULL DEFAULT '{}'
    CHECK (domains <@ ARRAY['air','soil','water','radiation','agri']::text[]),
  ADD COLUMN IF NOT EXISTS media TEXT[] NOT NULL DEFAULT '{}'
    CHECK (media <@ ARRAY['air','soil','surface_water','groundwater',
      'sediment','vegetation','canopy','built','unknown']::text[]),
  ADD COLUMN IF NOT EXISTS water_body_id   VARCHAR(100),
  ADD COLUMN IF NOT EXISTS water_body_name VARCHAR(200),
  ADD COLUMN IF NOT EXISTS water_body_type VARCHAR(40)
    CHECK (water_body_type IS NULL OR water_body_type IN (
      'river','stream','canal','drain','lake','reservoir','pond','wetland',
      'estuary','coastal','sea','groundwater_aquifer','spring','well','other')),
  ADD COLUMN IF NOT EXISTS elevation_datum VARCHAR(30) NOT NULL DEFAULT 'unknown'
    CHECK (elevation_datum IN ('msl','egm96','wgs84_ellipsoid','unknown'));

CREATE INDEX IF NOT EXISTS idx_stations_domains
  ON public.environmental_stations USING GIN (domains);
CREATE INDEX IF NOT EXISTS idx_stations_water_body
  ON public.environmental_stations (water_body_id) WHERE water_body_id IS NOT NULL;

-- (b) Mapping dictionary becomes domain-aware; the 19 seeded rows default air.
ALTER TABLE public.station_variable_mappings
  ADD COLUMN IF NOT EXISTS domain VARCHAR(20) NOT NULL DEFAULT 'air'
    CHECK (domain IN ('air','soil','water','radiation','agri'));
CREATE INDEX IF NOT EXISTS idx_station_variable_mappings_domain
  ON public.station_variable_mappings (domain, canonical_variable);

-- (c) Identity candidates gain domain blocking + structured evidence.
--     Existing columns (rationale/confidence) stay; evidence is additive.
ALTER TABLE public.station_identity_candidates
  ADD COLUMN IF NOT EXISTS domain VARCHAR(20)
    CHECK (domain IS NULL OR domain IN ('air','soil','water','radiation','agri')),
  ADD COLUMN IF NOT EXISTS evidence JSONB NOT NULL DEFAULT '{}'::jsonb;
```

> Constraint-idempotency note: PostgreSQL has no `ADD CONSTRAINT IF NOT
> EXISTS`. The column-level `CHECK`s above are added with their columns
> (idempotent via `ADD COLUMN IF NOT EXISTS`); any multi-column table
> constraints should live inside `CREATE TABLE` for new tables. The migration
> runs once under the checksummed ledger, so plain named `ADD CONSTRAINT`
> statements are also acceptable if the author prefers explicit names.

### 2.3 Canonical long-format observation table

```sql
CREATE TABLE IF NOT EXISTS public.environmental_observations (
  observation_id BIGSERIAL PRIMARY KEY,

  -- Deterministic idempotency key (sha256 hex of the natural tuple, §2.4)
  record_key   CHAR(64) NOT NULL,
  natural_key  TEXT,

  -- Identity planes. canonical_station_id points at the PROVIDER station
  -- record (0004 row), never at a merged "site" (see §6). Nullable so a
  -- file-dataset load can land before/without a station row, but writers
  -- should resolve it whenever a registry match exists.
  canonical_station_id INTEGER
    REFERENCES public.environmental_stations(canonical_station_id) ON DELETE SET NULL,
  field_id VARCHAR(100),                 -- agri_fields.id; plain column by
                                         -- convention (agri_field_sensor_assignments
                                         -- also omits the FK), indexed below.
  source_external_reading_id INTEGER
    REFERENCES public.external_readings(id) ON DELETE SET NULL,

  -- Provider identity (denormalized from the station row for file datasets
  -- and for audit if the station row is later removed).
  provider                VARCHAR(100) NOT NULL,
  provider_station_id     VARCHAR(200),
  provider_observation_id VARCHAR(200),
  sample_code             VARCHAR(100),  -- lab replicate / depth sample id

  -- What was measured
  domain  VARCHAR(20) NOT NULL,
  medium  VARCHAR(40) NOT NULL DEFAULT 'unknown',
  variable VARCHAR(100) NOT NULL,        -- canonical variable token

  -- Value: canonical + original preserved (same contract as mapObservationValue)
  value_numeric DOUBLE PRECISION,
  value_jsonb   JSONB,                   -- non-scalar: spectra, profiles, zonal stats
  canonical_unit VARCHAR(50),
  source_value   TEXT,                   -- as-received string-safe original
  source_unit    VARCHAR(50),
  conversion_kind VARCHAR(40) NOT NULL DEFAULT 'identity',
  preserved_original BOOLEAN NOT NULL DEFAULT false,

  -- Time (UTC). observed_at_end makes averaging/accumulation intervals explicit.
  observed_at     TIMESTAMPTZ NOT NULL,
  observed_at_end TIMESTAMPTZ,
  time_precision  VARCHAR(10) NOT NULL DEFAULT 'unknown', -- instant|minute|hour|day|...
  averaging_period VARCHAR(20),          -- normalized token: instant|1m|1h|24h|dekad|...
  statistic       VARCHAR(30),           -- instant|mean|median|sum|min|max|...

  -- Optional per-observation location (boat/transect samples); NULL inherits
  -- the station coordinates. Same pair/range rules as 0004.
  latitude  DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  coord_provenance VARCHAR(40) NOT NULL DEFAULT 'missing'
    CHECK (coord_provenance IN ('provider_reported','provider_station_registry',
      'manual_survey','derived_geocode','missing','unknown')),
  elevation DOUBLE PRECISION,

  -- Soil / subsurface (also water sampling depth relative to water_surface)
  depth_top_cm    DOUBLE PRECISION,
  depth_bottom_cm DOUBLE PRECISION,
  depth_reference VARCHAR(30)
    CHECK (depth_reference IS NULL OR depth_reference IN (
      'ground_surface','water_surface','sediment_surface',
      'sensor_height_above_ground','other')),

  -- Water-body identity (station may carry the same anchor; repeated here so
  -- moving-platform samples can differ from the station default)
  water_body_id   VARCHAR(100),
  water_body_name VARCHAR(200),
  water_body_type VARCHAR(40)
    CHECK (water_body_type IS NULL OR water_body_type IN (
      'river','stream','canal','drain','lake','reservoir','pond','wetland',
      'estuary','coastal','sea','groundwater_aquifer','spring','well','other')),
  water_depth_m DOUBLE PRECISION,

  -- Radiation / spectral
  radiation_quantity VARCHAR(40)
    CHECK (radiation_quantity IS NULL OR radiation_quantity IN (
      'broadband_irradiance','spectral_irradiance','par','uv_index',
      'illuminance','radiance','other')),
  wavelength_nm     DOUBLE PRECISION,    -- monochromatic channel
  wavelength_min_nm DOUBLE PRECISION,    -- band / broadband bounds
  wavelength_max_nm DOUBLE PRECISION,
  spectral_response_ref TEXT,            -- key into a versioned SRF/band definition
  instrument_model     VARCHAR(200),
  instrument_sensor_id VARCHAR(200),

  -- Lab / sampling method (water + soil samples)
  lab_name          VARCHAR(200),
  lab_method_code   VARCHAR(100),        -- e.g. 'ISO 10523', 'EPA 160.2'
  lab_method_name   TEXT,
  extraction_method VARCHAR(100),        -- e.g. 'saturated_paste','0.01M_CaCl2'
  sample_method     VARCHAR(100),        -- grab|composite|profile|continuous|...

  -- Quality + lineage (mirrors station-alignment vocabulary)
  quality_class VARCHAR(40) NOT NULL DEFAULT 'unknown'
    CHECK (quality_class IN ('reference','regulatory','low_cost_citizen',
      'sensor_community','grid_product','unknown')),
  quality_grade CHAR(1) CHECK (quality_grade IS NULL OR quality_grade IN ('A','B','C','D')),
  quality_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  provenance    VARCHAR(30) NOT NULL DEFAULT 'external_observation',
  geo_scope     VARCHAR(20) NOT NULL DEFAULT 'point'
    CHECK (geo_scope IN ('point','station','field','area','raster','regional','grid','unknown')),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,

  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT uq_env_obs_record_key UNIQUE (record_key),
  CONSTRAINT chk_env_obs_domain CHECK (domain IN ('air','soil','water','radiation','agri')),
  CONSTRAINT chk_env_obs_medium CHECK (medium IN (
    'air','soil','surface_water','groundwater','sediment','vegetation',
    'canopy','built','unknown')),
  CONSTRAINT chk_env_obs_value_present
    CHECK (value_numeric IS NOT NULL OR value_jsonb IS NOT NULL),
  CONSTRAINT chk_env_obs_coords_pair
    CHECK ((latitude IS NULL AND longitude IS NULL)
        OR (latitude IS NOT NULL AND longitude IS NOT NULL)),
  CONSTRAINT chk_env_obs_lat CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90)),
  CONSTRAINT chk_env_obs_lon CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180)),
  CONSTRAINT chk_env_obs_depth_pair
    CHECK ((depth_top_cm IS NULL) = (depth_bottom_cm IS NULL)),
  CONSTRAINT chk_env_obs_depth_order
    CHECK (depth_top_cm IS NULL OR depth_bottom_cm >= depth_top_cm),
  CONSTRAINT chk_env_obs_depth_nonneg
    CHECK (depth_top_cm IS NULL OR depth_top_cm >= 0),
  CONSTRAINT chk_env_obs_time_order
    CHECK (observed_at_end IS NULL OR observed_at_end >= observed_at)
);

CREATE INDEX IF NOT EXISTS idx_env_obs_station_time
  ON public.environmental_observations (canonical_station_id, variable, observed_at);
CREATE INDEX IF NOT EXISTS idx_env_obs_domain_var_time
  ON public.environmental_observations (domain, variable, observed_at);
CREATE INDEX IF NOT EXISTS idx_env_obs_provider_station
  ON public.environmental_observations (provider, provider_station_id, observed_at);
CREATE INDEX IF NOT EXISTS idx_env_obs_water
  ON public.environmental_observations (water_body_id, variable, observed_at)
  WHERE water_body_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_env_obs_depth
  ON public.environmental_observations (canonical_station_id, variable, depth_top_cm, depth_bottom_cm);
CREATE INDEX IF NOT EXISTS idx_env_obs_field
  ON public.environmental_observations (field_id, variable, observed_at)
  WHERE field_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_env_obs_source_reading
  ON public.environmental_observations (source_external_reading_id);
CREATE INDEX IF NOT EXISTS idx_env_obs_time ON public.environmental_observations (observed_at);
```

Scale note: no declarative partitioning in 0005 — current volume is ~2k raw
rows and Egypt expansion is unlikely to justify it before the table reaches
tens of millions. `observed_at` is indexed; monthly range partitioning can be
added later without changing the envelope.

### 2.4 Deterministic record key

Writers compute, then sha256-hex, the pipe-joined natural tuple (empty string
for absent dimensions), in this fixed order:

```
provider | provider_station_id | provider_observation_id | sample_code |
variable | observed_at(UTC ISO) | observed_at_end(UTC ISO) |
depth_top_cm | depth_bottom_cm | depth_reference |
averaging_period | statistic |
water_body_id | wavelength_min_nm | wavelength_max_nm | wavelength_nm |
field_id
```

- The key is **stable across re-runs** (unlike the old
  `${source_type}_${Date.now()}` fallback) and gives `ON CONFLICT
  (record_key) DO NOTHING` idempotency for both the live projector and file
  loads.
- `natural_key` stores the same tuple unhashed for debugging/audit.
- Replicate samples that share time/depth/variable must carry distinct
  `sample_code` or `provider_observation_id`, otherwise they are the same
  observation and the conflict is correct.
- The key deliberately excludes `value`/`unit`: a corrected value from the
  provider is an **update**, not a new observation. The first projector
  version may use `DO NOTHING` (append-only, matching current "history never
  rewritten"); a later, separately-reviewed change can add
  `DO UPDATE ... WHERE EXCLUDED.updated_at > ...` with a revision table.
  0005 does not require that.

### 2.5 Identity-link table (optional second half of 0005, or 0006)

Only needed when the human-merge workflow is built (the current
`reviewCandidate` stamps the candidate but merges nothing). It is included
here so the policy in §6 has a concrete home; **no code writes it in W4**:

```sql
-- Physical-site resolution WITHOUT deleting provider station records.
-- A link says: the linked provider station record is the same physical site
-- as the survivor. Observations keep their original canonical_station_id
-- (the provider record); site-level reads resolve through this table/view.
CREATE TABLE IF NOT EXISTS public.station_identity_links (
  link_id SERIAL PRIMARY KEY,
  survivor_station_id INTEGER NOT NULL
    REFERENCES public.environmental_stations(canonical_station_id) ON DELETE CASCADE,
  linked_station_id INTEGER NOT NULL
    REFERENCES public.environmental_stations(canonical_station_id) ON DELETE CASCADE,
  candidate_id INTEGER
    REFERENCES public.station_identity_candidates(id) ON DELETE SET NULL,
  link_basis VARCHAR(40) NOT NULL DEFAULT 'human_approved'
    CHECK (link_basis IN ('human_approved')),
  approved_by VARCHAR(200) NOT NULL,
  approved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_station_identity_linked UNIQUE (linked_station_id),
  CONSTRAINT chk_station_identity_link_distinct
    CHECK (survivor_station_id <> linked_station_id)
);
```

### 2.6 Mapping seed additions (illustrative; same `ON CONFLICT` style as 0004)

The dictionary table is structurally generic already; only the air rows are
seeded. Representative additions for the new domains (the full list is
code-owned in a future `DOMAIN_VARIABLE_DICTIONARY`, mirroring how
`VARIABLE_DICTIONARY` mirrors the 0004 seed):

```sql
INSERT INTO public.station_variable_mappings
  (provider, provider_variable, canonical_variable, provider_unit, canonical_unit,
   conversion_kind, conversion_note, domain)
VALUES
  ('*','soil_moisture','soil_moisture_vwc','m3/m3','m3/m3','identity',
   'Volumetric water content (ISMN/ERA5-Land/Open-Meteo). Do NOT auto-convert legacy sm %; % and m3/m3 need soil-specific calibration.','soil'),
  ('*','soil_temperature','soil_temperature','C','C','identity',
   'Depth is an observation dimension, not part of the variable name.','soil'),
  ('*','soil_ec_e','soil_ec_e','dS/m','dS/m','identity',
   'Saturated-paste extract ECe; extraction_method + lab method required.','soil'),
  ('*','soil_ph','soil_ph','','','identity',
   'Matrix matters: water vs CaCl2; record extraction_method.','soil'),
  ('*','water_temperature','wT','C','C','identity','Existing lib/units canonical key.','water'),
  ('*','dissolved_oxygen','dO','mg/L','mg/L','identity','Actual DO, not saturation (track-c §3.3).','water'),
  ('*','ph','ph','','','identity','Unitless; lab method code required for samples.','water'),
  ('*','ec','water_ec','uS/cm','uS/cm','identity','Water EC; distinct from soil ECe.','water'),
  ('*','turbidity','tb','NTU','NTU','identity','Existing canonical key; optical, wavelength-dependent.','water'),
  ('*','nitrate','nitrate','mg/L','mg/L','none_documented',
   'Declare basis in metadata.nitrateBasis: NO3 vs NO3-N; no automatic N-factor conversion.','water'),
  ('*','solar_radiation','solar_irradiance','W/m2','W/m2','identity',
   'Broadband shortwave ~300-3000 nm; band bounds carried on the observation.','radiation'),
  ('*','par','par','umol/m2/s','umol/m2/s','identity','Photosynthetically active radiation 400-700 nm.','radiation'),
  ('*','uv_index','uv_index','','','identity','Index, not irradiance; never relabel as W/m2.','radiation'),
  ('*','illuminance','light','lux','lux','identity',
   'Existing canonical key; spectrum-dependent, PPFD lux factor is spectrum-specific.','radiation'),
  ('*','ndvi','ndvi','','','identity',
   'Zonal product stays in agri_field_index_observations; envelope is exchange/projection only.','agri')
ON CONFLICT (provider, provider_variable, provider_unit) DO NOTHING;
```

Unitless rows use `provider_unit = ''` (empty string), **not NULL**: the
mapping unique key treats NULLs as distinct, which would allow duplicate
unitless seeds.

**Code consequence (future wave, stated honestly):** today
`mapObservationValue` throws on variables outside the air
`VARIABLE_DICTIONARY`, and `lib/units.js` has no conversions for
m³/m³, dS/m, µS/cm, W/m², µmol/m²/s. The 0005 seed alone does not extend
that function. The domain wave must add a domain dictionary + validators and
must keep the same "no validated conversion ⇒ preserve original value+unit"
rule rather than inventing formulas (the nitrate N/NO₃ factor and lux→PPFD
factor are exactly such non-universal conversions).

---

## 3. Canonical observation envelope (per domain)

The envelope is the JSON shape that (a) the projector emits per
`environmental_observations` row, (b) file-dataset loaders write, and (c)
dataset packages store as JSONL. It is versioned (`schemaVersion: 1`) and
maps 1:1 to the 0005 columns; `domainAttributes` holds promoted-column
equivalents and any extra fields.

### 3.1 Common envelope (all domains)

```jsonc
{
  "schemaVersion": 1,
  "recordKey": "sha256-hex-of-natural-tuple",
  "naturalKey": "openaq|1621200|||pm25|2025-02-02T10:00:00Z|...",
  "station": {
    "canonicalStationId": 12,
    "provider": "openaq",
    "providerStationId": "1621200",
    "providerObservationId": null,
    "name": "Cairo AirNow monitor #1621200",
    "siteKind": "air_station",
    "domains": ["air"],
    "coordinates": { "lat": 30.04147, "lon": 31.23289,
                     "provenance": "provider_reported", "elevationM": null,
                     "elevationDatum": "unknown" }
  },
  "fieldId": null,
  "domain": "air",
  "medium": "air",
  "variable": "pm25",
  "value": 42.1,
  "unit": { "canonical": "ug/m3", "sourceValue": "42.1", "sourceUnit": "µg/m³",
            "conversionKind": "identity", "preservedOriginal": false },
  "time": { "observedAt": "2025-02-02T10:00:00Z", "observedAtEnd": null,
            "timePrecision": "hour", "averagingPeriod": "1h", "statistic": "mean" },
  "location": null,
  "quality": { "provenance": "external_observation", "stationClass": "regulatory",
               "grade": "A", "flags": [] },
  "lineage": { "sourceTable": "external_readings", "sourceId": 12345,
               "provider": "openaq", "retrievedAt": "2026-12-30T18:00:00Z",
               "rawRef": null, "datasetId": null },
  "depth": null,
  "waterBody": null,
  "spectral": null,
  "lab": null,
  "spatialSupport": null,
  "domainAttributes": {}
}
```

Rules inherited from Stage 2:

- Times are UTC ISO-8601; naive provider timestamps are interpreted UTC
  (`normalizeTime`). `observedAt` is measurement time; retrieval/fetch time
  never replaces it.
- Coordinates obey both-or-neither and null-island rules; a per-observation
  `location` is only for moving sampling; otherwise station coordinates are
  authoritative and are **not copied** into the row (the table columns stay
  NULL and reads join the station).
- `quality.grade` is the A/B/C/D alignment grade from
  `classifyQualityClass`; `stationClass` is the 0004 provider taxonomy.
  Simulated/seeded rows never enter the canonical truth plane.
- `lineage.sourceTable/sourceId` gives the immutable raw pointer; file
  datasets use `sourceTable: null` plus `lineage.rawRef` (archive path +
  member/checksum under `data/egypt/raw/`, §5.4).

### 3.2 Air (existing design, unchanged semantics)

```json
{
  "domain": "air", "medium": "air", "variable": "no2",
  "value": 31.4, "unit": { "canonical": "ppb", "sourceValue": "60.1",
    "sourceUnit": "ug/m3", "conversionKind": "molar_ppb_ugm3",
    "preservedOriginal": false },
  "time": { "observedAt": "2025-02-02T10:00:00Z", "timePrecision": "hour",
            "averagingPeriod": "1h", "statistic": "mean" },
  "quality": { "provenance": "external_observation", "grade": "A" },
  "domainAttributes": { "sensorId": "123456" }
}
```

Air envelopes are the projection of today's `external_readings.parameters`
leaves; the existing `station-alignment.js` pair shape remains the alignment
output for this domain.

### 3.3 Soil

Depth is mandatory for soil targets. Point depth uses `topCm == bottomCm`;
layers use the interval. `depthReference` is almost always
`ground_surface`.

```jsonc
// In-situ volumetric moisture at 5 cm (ISMN-style)
{
  "domain": "soil", "medium": "soil", "variable": "soil_moisture_vwc",
  "value": 0.27, "unit": { "canonical": "m3/m3", "sourceUnit": "m3/m3",
                           "conversionKind": "identity" },
  "time": { "observedAt": "2026-12-01T06:00:00Z", "timePrecision": "hour",
            "averagingPeriod": "instant", "statistic": "instant" },
  "depth": { "topCm": 0, "bottomCm": 5, "reference": "ground_surface" },
  "station": { "provider": "ismn", "providerStationId": "EG-XXXX",
               "siteKind": "soil_station", "domains": ["soil"] },
  "domainAttributes": { "network": "ISMN", "networkStation": "…",
                        "sensorId": "…", "textureClass": "clay_loam",
                        "qualityFlag": "G" }
}
```

```jsonc
// Lab ECe profile sample (slow variable; method is part of the record)
{
  "domain": "soil", "medium": "soil", "variable": "soil_ec_e",
  "value": 2.4, "unit": { "canonical": "dS/m", "sourceUnit": "dS/m" },
  "time": { "observedAt": "2025-11-10T00:00:00Z", "timePrecision": "day",
            "averagingPeriod": "instant", "statistic": "instant" },
  "depth": { "topCm": 0, "bottomCm": 30, "reference": "ground_surface" },
  "sampleCode": "PIT-07-L1",
  "lab": { "name": "…", "methodCode": "USDA-ECe",
           "methodName": "Electrical conductivity of saturated-paste extract",
           "extractionMethod": "saturated_paste", "sampleMethod": "profile" },
  "domainAttributes": { "esp": null, "ph": 7.9 }
}
```

Soil temperature uses the same depth block (`soil_temperature`, °C). Static
SoilGrids properties are **not** observations: they are gridded predictor
products and stay referenced through the existing `soil-catalog.js` path /
`external_readings`-style product metadata, never inserted as
`environmental_observations` truth.

### 3.4 Water

Water-body identity is mandatory for water targets. A station-anchored
monitoring site carries the body on the station; boat/transect grab samples
carry it per observation with their own `location`.

```jsonc
{
  "domain": "water", "medium": "surface_water", "variable": "dO",
  "value": 7.8, "unit": { "canonical": "mg/L", "sourceUnit": "mg/L" },
  "time": { "observedAt": "2025-09-14T09:20:00Z", "timePrecision": "minute",
            "averagingPeriod": "instant", "statistic": "instant" },
  "waterBody": { "id": "EG-WB-NILE-MAIN", "name": "Nile main stem at Cairo (Rawda)",
                 "type": "river", "chainageKm": 950.0, "waterDepthM": 4.2 },
  "depth": { "topCm": 20, "bottomCm": 20, "reference": "water_surface" },
  "location": { "lat": 30.023, "lon": 31.229, "provenance": "manual_survey" },
  "sampleCode": "NILE-2025-0914-03",
  "sampleMethod": "grab",
  "lab": { "methodCode": "EPA 360.1", "methodName": "Dissolved oxygen (membrane electrode)" },
  "quality": { "provenance": "external_observation", "grade": "B" },
  "domainAttributes": { "temperatureC": 28.6, "flowState": "low" }
}
```

Groundwater uses `medium: "groundwater"`, `waterBody.type:
"groundwater_aquifer"` (e.g. a PERN-local aquifer code such as
`EG-AQ-NILE-DELTA`), and the well id in `providerStationId` /
`domainAttributes.wellId`. Turbidity/TSS additionally carry the optical
wavelength in `spectral` (e.g. 860 nm nephelometric channel) because the
measurement is wavelength-dependent. Nitrate carries
`domainAttributes.nitrateBasis: "NO3" | "NO3-N"`.

### 3.5 Radiation

The quantity and spectral definition are part of the identity: W/m²
broadband, PAR µmol/m²/s, UV index and lux are **different variables**, not
units of one variable.

```jsonc
// Hourly mean broadband shortwave irradiance
{
  "domain": "radiation", "medium": "air", "variable": "solar_irradiance",
  "value": 612, "unit": { "canonical": "W/m2", "sourceUnit": "W/m2" },
  "time": { "observedAt": "2026-06-21T11:00:00Z", "observedAtEnd": "2026-06-21T12:00:00Z",
            "timePrecision": "hour", "averagingPeriod": "1h", "statistic": "mean" },
  "spectral": { "quantity": "broadband_irradiance",
                "wavelengthMinNm": 300, "wavelengthMaxNm": 3000,
                "responseRef": "wmo-broadband-shortwave-v1",
                "instrumentModel": "pyranometer class B",
                "sensorId": "PYR-01" },
  "domainAttributes": { "cosineResponseCorrected": true, "shading": "none" }
}
```

```jsonc
// PAR and UV index examples (different variables, never merged)
{ "variable": "par", "value": 1180, "unit": {"canonical": "umol/m2/s"},
  "spectral": { "quantity": "par", "wavelengthMinNm": 400, "wavelengthMaxNm": 700 } }

{ "variable": "uv_index", "value": 9.4, "unit": {"canonical": ""},
  "spectral": { "quantity": "uv_index", "responseRef": "who-erythemal-action-spectrum-v1" } }
```

`responseRef` points to a **versioned spectral definition** stored with the
dataset package (`datasets/radiation/spectral-definitions/<ref>.json`:
band bounds, SRF samples or standard reference, source citation). The
lux→PPFD factor is spectrum-dependent and stays a documented assumption in
the estimator, never a canonical conversion.

### 3.6 Agri — two distinct shapes, do not conflate

**(a) In-situ field observations** (soil probes, field weather, irrigation
water at the field): use the soil/water/air envelope with `fieldId` set and
the station linked through `agri_field_sensor_assignments` or spatial
containment in `agri_fields.boundary_geojson`.

```json
{ "domain": "soil", "variable": "soil_moisture_vwc", "fieldId": "field-001",
  "station": { "provider": "field-probe", "providerStationId": "…" },
  "depth": { "topCm": 0, "bottomCm": 10, "reference": "ground_surface" } }
```

**(b) Zonal / satellite products** (NDVI/EVI/LAl, WaPOR AETI/RSM/NPP): the
system of record stays `agri_field_index_observations` /
`agri_wapor_observations`. The canonical envelope is an **exchange/projection
format** carrying `spatialSupport`; the first implementation should reference
the agri row rather than duplicate its numbers into
`environmental_observations`:

```jsonc
{
  "schemaVersion": 1,
  "domain": "agri", "medium": "vegetation", "variable": "ndvi",
  "value": 0.41, "unit": { "canonical": "" },
  "fieldId": "field-001",
  "time": { "observedAt": "2026-12-18T08:44:41Z", "timePrecision": "instant",
            "averagingPeriod": "instant", "statistic": "mean" },
  "spatialSupport": {
    "kind": "field_zonal",                 // point|pixel|field_zonal|polygon|dekadal_zonal
    "fieldId": "field-001",
    "geometryRef": "agri_fields.boundary_geojson",
    "resolutionM": 10,
    "aggregation": "mean",
    "validPixelPct": 92.4, "cloudPixelPct": 3.1,
    "acquisitionId": "S2B_…_T36RTU_…",
    "periodStart": null, "periodEnd": null
  },
  "lineage": { "sourceTable": "agri_field_index_observations",
               "sourceId": "…", "rawRef": "storage/satellite/…" },
  "quality": { "grade": "B" }
}
```

WaPOR rows use `spatialSupport.kind = "dekadal_zonal"` with
`periodStart/periodEnd` copied from `agri_wapor_observations` and
`resolutionM = 100`. These products are **predictors/context**, not in-situ
truth, exactly as CAMS is for air.

### 3.7 Variable/unit dictionary additions (summary)

| Domain | Canonical variable(s) | Canonical unit | Depth/body/spectral required | Notes |
|---|---|---|---|---|
| air | existing 10 | existing | none | unchanged |
| soil | `soil_moisture_vwc` | m3/m3 | depth | do not alias legacy `sm` % automatically |
| soil | `soil_temperature` | C | depth | |
| soil | `soil_ec_e` | dS/m | depth + lab | saturated paste |
| soil | `soil_ph` | unitless | depth + extraction | water vs CaCl₂ |
| soil | `soil_organic_carbon`, `soil_texture_*` | g/kg, % | depth | lab/WoSIS; texture may be `value_jsonb` |
| water | `wT` | C | depth + body | existing key |
| water | `dO` | mg/L | depth + body | actual DO only |
| water | `ph` | unitless | body + method | existing key |
| water | `water_ec` | uS/cm | body | distinct from ECe |
| water | `tb` | NTU | body + spectral λ | existing key |
| water | `nitrate` | mg/L | body + N basis | |
| water | `tds` | ppm | body | existing key |
| radiation | `solar_irradiance` | W/m2 | spectral band | |
| radiation | `par` | umol/m2/s | 400–700 nm | |
| radiation | `uv_index` | unitless | action spectrum | index ≠ irradiance |
| radiation | `light` | lux | spectral response | existing key |
| agri (in-situ) | soil/air vars + `fieldId` | — | as above | |
| agri (zonal) | `ndvi`,`evi`,`lai`,`fpar`,`aeti`,`rsm`,`npp` | as stored | spatialSupport | remain in `agri_*` |

---

## 4. Target-specific alignment rules

The Stage-2 aligner is a pure-function, config-driven matcher with explicit
exclusion accounting and a manifest. Domain aligners should **reuse**
`normalizeTime`, `haversineKm`, `normalizeAveragingPeriod`,
`classifyQualityClass`, `assessReadiness`, the leakage-guard pattern and the
manifest/checksum conventions. They add match dimensions; they do not lower
the air gate or relabel model products as truth.

### 4.1 Common framework (all domains)

1. **Truth plane**: in-situ / lab / reference observations in
   `environmental_observations` (or the legacy air projection). Grid,
   satellite, reanalysis and zonal products are predictors/baselines only.
2. **Identity first**: a target must resolve to a provider station record (or
   an explicit file-dataset station); missing identity is an exclusion, never
   a reason to invent one.
3. **Quality gating**: same A/B/C/D precedence. Community/low-cost targets
   remain in raw counts but outside eligible pairs; simulated/seeded excluded
   outright.
4. **Units**: only validated conversions; otherwise reject
   (`unit_missing_or_mismatch`) or preserve, per the existing rule.
5. **Averaging**: declared periods normalized and compared; undeclared is
   recorded as null, not assumed equal (unless a domain config explicitly
   allows non-strict mode).
6. **Leakage**: same-station predictor exclusion and no future predictor in
   forecast mode (§4.6).
7. **Every rejection is counted** with a stable reason key, and every pair
   carries the match evidence (distance/time/depth/body/spectral deltas).

### 4.2 Soil — depth matching

Depth is a first-class match dimension, not a note.

- **Same vertical reference required.** `ground_surface` layers never match
  `water_surface` depths.
- **Interval representation**: point depth `[d,d]`; layer `[top,bottom]`.
- **Compatibility test** between target interval `T=[t0,t1]` and predictor
  layer `P=[p0,p1]`:
  1. intervals must overlap (`max(t0,p0) <= min(t1,p1)`);
  2. overlap fraction `overlap = (min(t1,p1)-max(t0,p0)) /
     min(t1-t0, p1-p0)` must be **≥ 0.5** (initial config proposal, not a
     scientific constant — tune per variable after inventory);
  3. center-depth difference `|(t0+t1)/2 − (p0+p1)/2|` must be within
     `maxDepthDeltaCm` (suggested initial: 10 cm for top-layer moisture/temp,
     30 cm for deeper layers — config, not migration data);
  4. the predictor's native layer scheme is recorded (e.g. ERA5-Land
     0–7/7–28/28–100/100–289 cm; Open-Meteo 0–1 cm; ISMN sensor depths).
- **No cross-horizon matching**: a 5 cm probe must not pair with a
  28–100 cm layer even if horizontal/time windows pass; emit
  `depth_layer_mismatch`.
- **Point-vs-layer representativeness**: when a point depth sits inside a
  model layer, the pair is allowed but flagged
  `depthRepresentativeness: "point_in_layer"`; when intervals only partially
  overlap, flag `"partial_overlap"` and carry the overlap fraction on the
  pair.
- **Static properties are covariates, not labels**: SoilGrids texture/pH/SOC
  join to a station by horizontal proximity (or exact extraction) as
  features; they never satisfy a soil-moisture/temperature target.
- **Time windows are variable-specific** (slower dynamics than air): keep the
  config shape but allow larger windows for moisture/temperature and
  day-scale windows for ECe; exact defaults are set in the future
  `SOIL_CONFIGS` after the ISMN overlap audit (Track C §7.1), not invented
  here. Averaging compatibility still applies (instant probe vs daily layer
  mean must be declared compatible by config, not silently equated).

### 4.3 Water — water-body identity first, then geometry

- **Hard identity filter**: target and predictor must share
  `water_body_id`. If the predictor is a gridded/lake product without a body
  code, it must be assigned to a body by polygon containment against a
  future water-body mask; until PERN has that mask (Track C §7.4), such
  pairings are reported as `water_body_unresolved`, not silently matched by
  nearest coordinate.
- **No cross-body matching on distance alone.** Two rivers 1 km apart are
  different systems; haversine proximity is insufficient.
- **Along-body distance preferred**: for rivers/canals/drains, use chainage
  or hydro-network distance when available (`waterBody.chainageKm`); fall
  back to haversine and flag `distanceBasis: "haversine_no_chainage"`.
- **Depth matching**: surface grabs (0–0.5 m) compare to surface layer /
  satellite skin products only; depth-profile samples match the
  corresponding profile layer; total depth `waterDepthM` flags shoreline vs
  deep-water representativeness.
- **Shoreline mixing rule for satellite predictors**: lake thermal/optical
  pixels within ~180 m of land are mixed pixels (Track C §3.3 cites MAE
  degradation 1.34 °C interior → 4.89 °C shoreline); exclude or flag
  `shoreline_mixed_pixel` using the water mask + pixel footprint.
- **Temporal reality of sampling**: GEMStat-style data is mostly
  monthly/manual. Do **not** force the air 60-minute window. Water configs
  use day-scale windows and the hindcast causality mode (§4.6); a monthly
  grab sample pairs to a same-day model/retrieval value or to a monthly
  aggregate, never to an arbitrary hourly value presented as contemporaneous.
- **Quantity separation**: DO saturation (the existing deterministic tier-4
  estimator) is not actual DO; turbidity NTU vs TSS mg/L are different
  variables with a site-specific relationship; pH/EC are not inferred from
  each other (PERN's audited disabled estimators stand).

### 4.4 Radiation — spectral identity and averaging statistic

- **Quantity must match exactly**: broadband irradiance ↔ broadband
  shortwave product; PAR ↔ PAR; UVI ↔ UVI; lux ↔ lux. Cross-quantity pairing
  is rejected (`spectral_quantity_mismatch`), never "converted" with a
  universal factor.
- **Band compatibility**: for banded/spectral products, require band overlap
  and record `overlapNm` / target band; broadband instruments compare against
  the product's integrated band (e.g. CAMS shortwave 0.3–3 µm), not a single
  channel. `spectral_response_ref` must exist in the versioned definitions
  package; missing SRF ⇒ pair allowed only in non-strict mode with
  `spectralResponse: "undeclared"` recorded (same philosophy as averaging).
- **Averaging/statistic compatibility is stricter**: hourly mean ↔ hourly
  mean; instant ↔ instant. An instantaneous pyranometer reading must not be
  matched to an hourly-mean grid value; aggregate raw observations first (a
  future aggregator) rather than loosening the matcher. Daily integrals
  (MJ/m²/day) pair only with daily-integrated predictors.
- **Time window**: radiation changes fast and has strong diurnal cycle;
  keep short windows for instant products and evaluate daytime-only subsets
  for photochemical contexts (consistent with Track C O3 note). Solar
  geometry (zenith angle) is a feature/QC, not a reason to relax time.
- **Instrument class**: reference pyranometer vs low-cost lux sensor changes
  quality grade; lux-derived PPFD pairs are flagged spectrum-dependent and
  excluded from reference-grade counts.

### 4.5 Agri — spatial support and compositing period

- **Support matching**: point probe ↔ point; field zonal mean ↔ field zonal
  product; 100 m WaPOR pixel ↔ point only with an explicit
  representativeness flag and a support-distance/area ratio; never treat a
  field-mean NDVI as a station point observation.
- **Field identity**: use `field_id` / `agri_fields.boundary_geojson`
  containment. `agri_field_sensor_assignments` is the documented device↔field
  link (currently 0 active); when absent, spatial containment is a
  **derived** link with `coord_provenance='derived_geocode'`-style evidence
  and must be reviewable, not assumed.
- **Period matching for composites**: WaPOR dekadal values match
  observations/aggregates whose interval overlaps the product's
  `period_start/period_end`; record overlap days. A dekadal product is not
  an instant label.
- **Pixel quality gates**: carry `valid_pixel_pct` / `cloud_pixel_pct` from
  the agri rows; pairs below a configured valid-pixel threshold are excluded
  with `low_valid_pixel_fraction`.
- **No double counting**: NDVI/EVI/WaPOR products are predictors or
  product-extension targets; they are not in-situ truth for soil moisture or
  ET models (Track C duplication guard).

### 4.6 Causality modes and gates

The Stage-2 one-sided rule (`targetTime − maxDelta ≤ predictorTime ≤
targetTime`, no future predictor) is correct for **forecast-feature
leakage** and remains the air default. Historical calibration against
reanalysis/archive products (the 717 AirNow labels vs archived CAMS/ERA5-Land
problem in the Stage-2 report §10.2) is a **hindcast** setting where
same-timestamp or symmetric-window matching is scientifically normal. Domain
configs therefore declare:

```js
causality: 'forecast_past_only' | 'hindcast_symmetric'
```

- Air live/forecast alignment keeps `forecast_past_only` unchanged.
- Archive/reanalysis and monthly water/soil reference alignment may use
  `hindcast_symmetric` with an explicit `maxTimeDeltaMin`; the manifest must
  echo the mode so a training dataset cannot silently mix leakage semantics.
- The 500-pair / 20-station gate is **air-specific** and must not be lowered.
  Each new domain calls `assessReadiness(pairs, stations, gate)` with an
  explicit, documented gate chosen after its inventory audit (e.g. sparse
  monthly water sampling will have different realistic thresholds); the
  domain readiness doc owns that number.

### 4.7 Domain aligner output contract

Each future `station-alignment-<domain>.js` (or generalized
`domain-alignment.js` with a domain config) returns the Stage-2 result shape
plus optional blocks:

```
depthMatching     { mode, overlapThreshold, maxDepthDeltaCm, matched, excluded }
waterBodyMatching { unresolved, crossBodyRejected, chainageUsed, shorelineExcluded }
spectralMatching  { quantityMismatch, bandMismatch, srfUndeclared }
spatialSupport    { pointToField, pixelToPoint, lowValidPixel, periodOverlap }
```

and the manifest gains the same blocks (additive fields; v2 consumers ignore
unknown keys).

---

## 5. Dataset versioning & manifest conventions (`data/egypt/datasets`)

### 5.1 Two roots, one dataset identity

The Stage-1/2 evidence convention is **versioned, checksummed JSON/JSONL
evidence files under `docs/phase11/data/`** (immutable `pm25-*` snapshot; v2
manifests in `manifests/`; note the Stage-2 work itself was left uncommitted
per the no-commit rule, so "versioned" here means file/manifest versioning,
not git history). Egypt multi-domain packages extend that convention:

| Root | Contents | Committed? |
|---|---|---|
| `docs/phase11/data/egypt/datasets/` | Versioned dataset **packages**: manifests, canonical JSONL, alignment manifests, small source samples, spectral/water-body code lists | Yes — text evidence in the docs tree (same placement as existing manifests; git commit status follows the orchestrator's no-commit rule) |
| `data/egypt/` at repo root | **Raw/bulk local data**: provider downloads, ISMN/GEMStat/WoSIS archives, raster extracts, large JSONL/CSV working copies | No — future wave adds `/data/` (or `/data/egypt/`) to `.gitignore`; **W4 does not edit `.gitignore`** |

The ledger shorthand `data/egypt/datasets` refers to the package convention;
inside the docs tree the physical path is
`docs/phase11/data/egypt/datasets`. Every package manifest records both its
committed package path and any raw archive path/checksum, so the split never
loses provenance.

### 5.2 Package layout and immutability

```
docs/phase11/data/egypt/
  STATION_DATA_ARCHITECTURE.md          ← this file
  EGYPT_DATA_SOURCE_CATALOGUE.md        ← W2 sibling (if present)
  HISTORICAL_PREDICTOR_EXPANSION.md     ← W3 sibling (if present)
  datasets/
    README.md                           ← future index (not created by W4)
    water-bodies/
      egypt-water-bodies.v1.json        ← curated PERN-local code list (§5.5)
    spectral-definitions/
      wmo-broadband-shortwave-v1.json
      who-erythemal-action-spectrum-v1.json
    air/
      pm25-cairo-openaq-grid/
        latest.json                     ← {"datasetId":…,"version":"v3","path":"versions/v3"}
        versions/
          v1/{dataset.json, observations.jsonl, SHA256SUMS}
          v2/…
          v3/
            dataset.json
            observations.jsonl          ← canonical envelopes, one per line
            alignment-manifest.json     ← OPTIONAL exact Stage-2 v2 manifest
            pairs.jsonl                 ← OPTIONAL Stage-2 pair records
            source-samples/             ← small in-package raw excerpts
            SHA256SUMS
    soil/<slug>/versions/vN/…
    water/<slug>/versions/vN/…
    radiation/<slug>/versions/vN/…
    agri/<slug>/versions/vN/…
    identity/
      identity-candidates-YYYYMMDD.json ← optional read-only exports
```

Rules:

- **Dataset id**: `egypt.<domain>.<slug>` (e.g.
  `egypt.water.nile-cairo-gemstat`). The slug is permanent; versions are
  monotonic integers starting at `v1`.
- **A published `versions/vN/` directory is immutable** — the Stage-1
  snapshot (`docs/phase11/data/pm25-manifest.json` + `pm25-pairs.jsonl`,
  never overwritten by the v2 builder) sets the precedent for every domain.
  Corrections, re-projections or new windows produce `vN+1` with
  `supersedes: "vN"`; never edit a published JSONL or manifest (checksums
  would fail).
- `latest.json` is a plain JSON pointer (Windows-safe; no symlinks).
- JSONL is serialized **one envelope per line**, UTF-8, sorted by
  `(time.observedAt, recordKey)` for deterministic diffs (new builders must
  sort; the Stage-2 pair builder preserved input order, which is fine for its
  immutable outputs but not ideal for re-projected canonical series).
- File naming inside a version is fixed: `dataset.json`,
  `observations.jsonl` (canonical envelopes) or `pairs.jsonl` (alignment
  output), optional `alignment-manifest.json`, `SHA256SUMS`, and anything
  else under `source-samples/` or `definitions/`.

### 5.3 `dataset.json` manifest (package schema v1)

```json
{
  "manifestSchemaVersion": 1,
  "datasetId": "egypt.air.pm25-cairo-openaq-grid",
  "datasetVersion": "v3",
  "domain": "air",
  "title": "PM2.5 Cairo OpenAQ stations x CAMS/Open-Meteo grid alignment",
  "region": { "country": "EG",
              "bbox": { "south": 29.8, "west": 31.1, "north": 30.2, "east": 31.5 },
              "placeNames": ["Cairo", "Giza", "Qalyubiyya"] },
  "createdAt": "2026-12-30T20:00:00Z",
  "generator": "pern-backend/scripts/build-egypt-dataset.js (future wave)",
  "policyVersions": { "envelope": "envelope-v1", "identity": "identity-v1",
                      "alignment": "alignment-v2" },
  "sources": [
    { "provider": "openaq", "table": "external_readings",
      "window": { "from": "2025-02-02T00:00:00Z", "to": "2025-03-05T00:00:00Z" },
      "license": "OpenAQ / US Public Domain (AirNow)",
      "attribution": "AirNow via OpenAQ location 1621200",
      "rawArchive": "data/egypt/raw/openaq/2025-window/…",
      "rawSha256": "…" }
  ],
  "files": [
    { "path": "observations.jsonl", "sha256": "…", "bytes": 0, "lines": 0 },
    { "path": "pairs.jsonl", "sha256": "…", "bytes": 0, "lines": 0 }
  ],
  "counts": { "observations": 0, "stations": 0, "pairs": 0,
              "eligiblePairs": 0, "eligibleStations": 0 },
  "coverage": {
    "temporal": { "observedFrom": null, "observedTo": null },
    "spatial": { "latRange": [null, null], "lonRange": [null, null] },
    "depth": { "references": [], "intervalsCm": [] },
    "waterBodies": [],
    "spectralQuantities": [],
    "averagingPeriods": []
  },
  "identityResolution": {
    "candidatesGenerated": 0, "approved": 0, "rejected": 0,
    "unresolved": 0, "linksApplied": 0, "policyVersion": "identity-v1"
  },
  "qualityCounts": { "A": 0, "B": 0, "C": 0, "D": 0 },
  "exclusions": {},
  "alignment": {
    "included": true,
    "manifestFile": "alignment-manifest.json",
    "schemaVersion": 2,
    "readiness": { "verdict": "DATA_INSUFFICIENT",
                   "gate": { "minPairs": 500, "minStations": 20 } }
  },
  "supersedes": null,
  "checksum": { "algorithm": "sha256", "dataSha256": "…" }
}
```

Required blocks for every package: identity (`datasetId/Version/domain`),
provenance (`sources` with license/attribution — 0004 stations carry an
`attribution` column for the same reason), `files` hashes, `counts`,
`coverage`, `identityResolution`, `qualityCounts`, `exclusions`, and
`checksum`. Domain blocks (`depth`, `waterBodies`, `spectralQuantities`) are
required when the domain uses them. When a package contains aligned pairs,
the **exact Stage-2 v2 manifest** is written as `alignment-manifest.json`
(generated by the existing builder logic) rather than re-specified; the
package manifest references it. This keeps one alignment schema and one
checksum story (the v2 manifest already hashes its pairs file).

### 5.4 Checksums and raw archives

- `SHA256SUMS` uses the standard `<sha256>  <relative-path>` format and
  covers **all** files in the version directory, including `dataset.json`.
  The package manifest additionally embeds per-data-file hashes (same
  dual approach as the v2 manifest's `checksum` block).
- Raw downloads land in
  `data/egypt/raw/<provider>/<endpoint-or-dataset>/<fetchedAt-YYYYMMDDTHHMMSSZ>/`
  with `_request.json` (URL with API keys redacted, query params, window),
  `_source.json` (provider inventory/location payload), the untouched
  payload files, and `_SHA256SUMS`. Raw archives are append-only and never
  edited; a re-fetch is a new timestamp directory.
- Dataset versions are the unit referenced by
  `model_registry.training_dataset_hash` (VARCHAR(128), already in 0001):
  store the package `datasetId@version` and the `SHA256SUMS`/data hash in
  that column or in `model_registry.metrics.dataset`; never point a model at
  a mutable `latest`.

### 5.5 Water-body and spectral code lists

Because PERN has no water-body table or mask yet, canonical body identity
starts as a **versioned curated code list** in the datasets tree:

- `water-bodies/egypt-water-bodies.v1.json`: entries
  `{id, name, type, aliases[], region, source, sourceRef, geometryRef?}` for
  the obvious Egypt entities (Nile main stem and branches, major canals/drains,
  northern lakes Mariout/Edku/Burullus/Manzala, Lake Nasser, Suez/Red Sea and
  Mediterranean coastal waters, principal aquifers). IDs are PERN-local
  (`EG-WB-*`, `EG-AQ-*`) and **must cite a source**; no polygons or
  coordinates are invented in the list — geometry arrives later from an
  official/open mask and is referenced by `geometryRef`. Provider body/station
  codes (GEMStat water-body identifiers, etc.) go in `aliases`.
- `spectral-definitions/*.json`: `{id, quantity, wavelengthMinNm,
  wavelengthMaxNm, responsePoints?|standardRef, citation}`.

When the code list outgrows a file (joins, polygons, per-body metadata), a
later migration can promote it to a `water_bodies` table referenced by
`water_body_id`; the code strings stay stable, so 0005 columns do not change.

---

## 6. Identity resolution policy across providers

### 6.1 Terminology (kept explicit to avoid the forbidden merge)

- **Provider station record** — one row in `environmental_stations`, unique
  by `(provider, provider_station_id)`. This is what observations FK to.
- **Site** — a physical place that may have several provider station records
  (two agencies' monitors on one building; an ISMN profile co-located with a
  weather station; a GEMStat station and a national monitoring station at one
  bridge). "Site" is a **resolution view**, not a 0004 row.
- **Grid cell / product pin** — not a station; stays in `virtual_sensors`
  and product metadata. The `grid_product` value in the 0004 quality enum is
  reserved for future use; **the station writer does not insert grid rows**.

### 6.2 Standing principles (unchanged from 0004)

1. Never auto-merge, delete or rewrite station records or observations.
2. Candidates are suggestions with `review_status='unreviewed'`,
   `approved_by/at NULL`; confidence is a heuristic, never proof.
3. A human decision is recorded on the candidate and cannot be silently
   re-reviewed.
4. Coordinates are provider evidence; missing stays NULL with
   `coord_provenance='missing'`; null-island and partial pairs are rejected.
5. Identity is global per provider (`UNIQUE(provider, provider_station_id)`),
   not org-scoped; tenant visibility is a read-layer concern (same pattern as
   `virtual_sensors.organization_id`).

### 6.3 Blocking and evidence by domain

The current `proposeIdentityCandidates` compares **all** located stations
within 1 km using haversine + name equality. With multi-domain stations this
must become **domain-blocked** (future code; 0005 adds the `domain` and
`evidence` columns to support it):

| Domain | Blocking keys (compare only within block) | Evidence hierarchy (strong → weak) |
|---|---|---|
| air | shared domain + geographic block | provider cross-ref / national station id; exact coords + same variable set + name; proximity + name (current heuristic) |
| soil | domain soil; same network/profile when available | network code + pit/profile id + matching depth sequence; same coordinates + depth layers; proximity alone weak (farms have multiple pits) |
| water | **same `water_body_id` first**; else same body name/type + geographic block | provider body/station cross-ref; chainage + body; polygon containment; coordinates on same body; never proximity across different bodies |
| radiation | domain radiation; often co-located with air/weather site | instrument/site id; exact coords + same exposure; proximity + shared host station |
| agri | `field_id` / polygon containment; device assignment | `agri_field_sensor_assignments`; boundary containment; provider field/device id; name |

Structured `evidence` JSONB (0005) records what matched, e.g.:

```json
{ "distanceKm": 0.12, "nameSimilarity": 0.93, "sharedVariables": ["pm25","temperature"],
  "waterBodyMatch": "EG-WB-NILE-MAIN", "depthSequenceMatch": null,
  "networkCodes": {"a": "openaq:1621200", "b": "airnow:…"},
  "blocking": ["domain:air", "geo:1km"], "signals": ["distance","name","variables"] }
```

Candidate `rationale` text remains human-readable; `evidence` is for
deterministic review UIs and tests. Candidate generation should accept
per-domain `maxDistanceKm` (the service already parameterizes it; the 1 km
default stays for air callers) — sparse Egypt networks may need larger
**candidate-generation** radii, but that only widens the review queue; it
never merges anything.

### 6.4 Review and resolution workflow

1. Generator inserts candidates (`ON CONFLICT DO NOTHING`, pairs ordered
   `a<b`), domain-tagged, with evidence and heuristic confidence.
2. Reviewer (human) inspects evidence + a map/coverage view and calls
   `reviewCandidate(id, 'approved'|'rejected', reviewer)`.
3. **Approval does not rewrite history.** When the identity-link workflow is
   implemented, approval additionally inserts a `station_identity_links` row
   (§2.5): choose a survivor (oldest canonical id, or the reference/regulatory
   record — rule to be fixed in that future wave), link the other record,
   copy the candidate id and reviewer.
4. Site-level reads use a future view, e.g.
   `v_station_sites` resolving each station record to its survivor via the
   link table; observations remain keyed to the original provider record, so
   provider attribution and raw lineage are preserved.
5. Rejected pairs are never re-proposed as new rows (the unique pair
   constraint + `ON CONFLICT DO NOTHING` keeps the decision); a later
   generator run may update `evidence` only via a separate, audited path —
   the first implementation can simply skip decided pairs.
6. **Multi-medium sites are one station record**, not several: a research
   farm reporting air, soil and radiation keeps one
   `(provider, provider_station_id)` row with `domains=['air','soil',
   'radiation']`; domain differences live on observations. Cross-provider
   duplication of that site goes through the same candidate process.
7. Grid/model products, satellite detections and field zonal products are
   excluded from station identity entirely.

---

## 7. Ingestion wiring plan — populating `environmental_stations` (0 rows)

**Current writer map (verified):**

- `station-registry.js` exports `upsertStation`, but **nothing in
  `services/global-ingestion.js`, `models/data.js`, or `scripts/` calls it**
  (grep shows only its own module/tests). Hence 0 rows despite 1,917
  `external_readings`.
- Live path: `GlobalIngestionEngine._fetchFromSourceDetailed` → per-row
  normalize/dedupe → `_persist(normalized, raw)`
  (`services/global-ingestion.js:489`) → `db.saveExternalReading(...)`
  (`models/data.js:215`, plain INSERT into `external_readings`) → best-effort
  `createVirtualSensor` grid pin + MQTT publish.
- Backfill path: `scripts/backfill-openaq-stations.js` writes
  `external_readings` directly with its own INSERT_SQL and query-before-insert
  dedupe; it discovers full station objects (`station_id`, `station_name`,
  `source_id`, lat/lon) but never upserts the registry.
- Adapter identity shapes:
  - **OpenAQ**: `station_id = location.id` (string), `source_id =
    "openaq_<id>"`, provider coords from `loc.coordinates`
    (`openaq-source.js:169-175, 288-292`).
  - **Sensor.Community**: `station_id = sensor.id` (fallback item id),
    `source_id = "sc_<station>_<obsAt>"` (so source_id is **not** a stable
    station key), coords from `location` (provider device registry)
    (`sensor-community-source.js:207-229`).
  - **WAQI / others**: use adapter-declared station id when present; grid
    products have none and must be skipped.

### Step 1 — Live air hook in the ingestion row loop (smallest change)

The cleanest insertion point is **`_fetchFromSourceDetailed`'s per-row loop,
immediately after `summary.accepted += 1`** (`global-ingestion.js:407`),
alongside the existing best-effort trust-scoring block (lines 413–419). At
that point `saved` is true and `normalized`, `raw` and `summary` are all in
scope. (Putting it inside `_persist` at lines 489–521 is also possible but
`_persist` has no `summary`, so counters would have to be returned.) Use the
**same isolation pattern** as trust scoring / the virtual-sensor block:
try/catch, never fail the already-persisted reading, never block MQTT:

```js
// Future code wave — illustrative only, NOT applied by W4.
// Insert after global-ingestion.js:407 (summary.accepted += 1).
try {
  await stationRegistry.upsertStation(buildStationInput(normalized, raw));
  summary.stationsUpserted = (summary.stationsUpserted || 0) + 1;
} catch (err) {
  summary.stationUpsertFailures = (summary.stationUpsertFailures || 0) + 1;
  logger.warn(`[Ingestion] ${normalized.source_type} station upsert failed`,
              { error: err && err.message });
}
```

`buildStationInput` is a new pure helper (e.g. in
`services/station-registry.js` or a small `services/station-input-mapper.js`)
so the mapping is unit-testable without a pool. Mapping rules:

| Station input | Source |
|---|---|
| `provider` | `normalized.source_type` (`openaq`, `sensor_community`, `waqi`, …) — matches the `provider` vocabulary 0004 docs use |
| `provider_station_id` | `normalized.station_id` when non-empty; else a **documented parser** of a stable `raw.source_id` (OpenAQ strip `openaq_`; SC use `raw.station_id`/`device_id`, never the obs-suffixed `sc_<id>_<timestamp>`); if no stable id → skip + count `stationIdentityMissing` (do not invent) |
| `name` | `normalized.station_name` |
| `latitude/longitude` | `normalized.latitude/longitude` (normalizer already nulls null-island/invalid; registry re-validates) |
| `coord_provenance` | map adapter evidence: SC `coords_source='device_registry'` → `provider_station_registry`; OpenAQ coordinates → `provider_reported`; missing → `missing` |
| `quality_class` | SC → `sensor_community`; OpenAQ → `unknown` by default, refined to `regulatory` (AirNow/government) or `low_cost_citizen` (AirGradient) **only when adapter/raw evidence exposes the entity** (the backfill's "Government Monitor" instrument is such evidence); WAQI → `unknown` until concentration feed + class evidence; never set `reference` without calibration evidence |
| `calibration_evidence` | raw instrument/entity/calibration fields when present |
| `attribution` | provider display name + license from the `SOURCES` profile / raw attribution (mirrors the Stage-2 report's US Public Domain note) |
| `domains` / `site_kind` | `['air']` / `air_station` for current providers (SC also reports met vars but remains an air/met station) |
| `organization_id` | default `'default'` (ingestion is global; tenant scoping stays in reads) |

Add the two counters to the per-provider run summary and the
`ingestion-runs` ledger payload (the ledger already stores provider summary
JSON; no migration needed for extra keys).

### Step 2 — Provider inventory sync script (populates stations even without rows)

Add `pern-backend/scripts/sync-station-registry.js` (future wave), copying the
safety contract of `backfill-openaq-stations.js`:

- dry-run by default; `--write` required; `pern_clean_dev` DB guard unless
  `--allow-any-db`; no synthetic fallback.
- Sources: OpenAQ `discoverLocations` over the Egypt bbox (and the existing
  Cairo point), Sensor.Community box endpoint, and later GEMStat/ISMN
  inventories with their own readers.
- Upserts **stations only** (no observations), prints
  `{provider, discovered, upserted, missingCoords, skipped}` and is safe to
  re-run (unique conflict + COALESCE update).
- This is the cleanest way to reach non-zero `environmental_stations` and to
  give the identity-candidate job real pairs to review.

### Step 3 — Historical backfill from `external_readings`

Add `scripts/backfill-stations-from-readings.js` (future wave):

- `SELECT DISTINCT source_type, station_id, station_name, latitude, longitude
  FROM external_readings WHERE station_id IS NOT NULL AND geo_scope IN
  ('station','point') AND COALESCE(is_simulated,false)=false` (plus
  provider-specific stable-id extraction from `raw_response` for rows with
  null `station_id`, e.g. SC sensor id).
- **Exclude grid/model rows**: `geo_scope='regional'` and the grid
  `source_type`s (`cams`, `sentinel_5p`, `power`, `open_meteo`, `nasa_firms`)
  do not become stations even if coordinates exist; they remain
  `virtual_sensors` pins.
- Dry-run report first (the Stage-2 data gives the expected shape: OpenAQ
  717 rows / 1 station, SC 56 rows with station ids, etc.), then `--write`
  through the same `upsertStation`.
- Never derive a station from a `grid_cell` or from the request centroid.

### Step 4 — Apply 0005 and extend the service/dictionary

- Migration wave: create `0005_station_domains_observations.sql` from the
  §2 sketch, apply via `scripts/migrate.js`, verify ledger checksum and that
  0001–0004 objects/rows are untouched.
- Extend `normalizeStationInput` with the optional domain fields (backward
  compatible — all new columns have defaults) and the upsert column list.
- Add `services/domain-observations.js` (pool-injectable, same factory style)
  with `normalizeObservationEnvelope` (domain-specific validation: depth
  order, water body for water, spectral block for radiation, spatial support
  for agri) and `insertObservation` (compute `record_key`,
  `ON CONFLICT DO NOTHING`). Keep SQL in the service, not routes.

### Step 5 — Project observations (dual plane, no history rewrite)

Add `scripts/project-readings-to-observations.js` (future wave):

- Keyset-paginate `external_readings` by `id`; reuse the parameter-leaf
  parsing already proven in `build-alignment-dataset.js` `rowToObs` (extract
  that helper into a shared module rather than copying).
- For each parameter leaf: resolve canonical variable via
  `resolveMapping`/`mapObservationValue` (air today; domain dictionary after
  Step 4), build the §3 envelope, set `source_external_reading_id`,
  `canonical_station_id` by lookup `(source_type, station_id)` (leave NULL
  and count `stationUnresolved` when missing — do not block projection),
  derive `averaging_period` from the leaf/raw exactly as
  `extractAveragingPeriod` does, and insert idempotently.
- Domain columns (depth/water/spectral/lab) stay NULL for legacy air rows —
  they were never collected; the manifest reports that honestly (same as the
  current "0/296 averaging periods declared" disclosure).
- Run in batches with a checkpoint (reuse the ingestion checkpoint pattern);
  re-runs insert nothing.
- **Retention interaction (Stage-2 report §9):**
  `services/data-retention.js` purges `external_readings` by the ingestion
  `timestamp` column at 90 days. `environmental_observations` is a new table
  and is **not** touched by that job, so projected canonical evidence survives
  raw purge; the projector must therefore run on a cadence shorter than 90
  days (or the live path should dual-write after Step 4). Do not change
  retention semantics in the station wave; flag the policy decision
  (canonical evidence retention) to the orchestrator.

### Step 6 — New domain providers follow the same path

For ISMN (soil), GEMStat (water), radiation networks and agri in-situ feeds:

1. inventory/sync stations with domain attributes (depth networks, water
   body anchors, spectral instruments);
2. land raw payload — through `external_readings` when it fits the engine, or
   directly as envelopes + archived raw files for file datasets (ISMN zip,
   WoSIS/CSV, lab spreadsheets);
3. project/insert canonical observations;
4. run the domain aligner against the correct predictors (ERA5-Land/SMAP/
   SoilGrids/WaPOR/S2 are predictors, never truth);
5. publish an immutable dataset package (§5).

No simulated fallback is added for any domain (the F-05/F-08 rule).

### Step 7 — Tests, verification, API

- Unit tests with the fake in-memory pool, mirroring
  `__tests__/p11-s2-w5-station-registry.test.js` and
  `p11-s2-w7-alignment.test.js`:
  - `buildStationInput` mapping for OpenAQ/SC/grid/missing-id cases;
  - `_persist` calls `upsertStation` once and **swallows** registry failure
    without failing the reading;
  - record-key determinism and conflict idempotency;
  - envelope validators (depth order, water body required for water,
    spectral quantity, agri support);
  - depth/water/spectral matchers and exclusion reason keys;
  - identity candidate domain blocking and evidence shape.
- Scripts: dry-run output reviewed before any `--write`; post-write read-only
  counts (`environmental_stations` > 0, per-provider breakdown,
  `environmental_observations` projected vs source parameter leaves,
  candidate counts by domain).
- A read-only `GET /api/environmental/stations` (and optionally
  `/observations`) can follow the mount pattern in
  `data/acquisition/COVERAGE_API_SPEC.md` (route in
  `routes/environmental.js`, logic in a service, no fake data); it is **not**
  required to populate the registry and should not be built before the
  writers exist.

### Sequencing summary

| Order | Work item | Touches code? | Unblocks |
|---|---|---|---|
| 1 | Live `_persist` station hook + pure mapper + tests | yes (future wave) | stations from current feed |
| 2 | `sync-station-registry.js` inventory script | new script | full Egypt station inventory |
| 3 | `backfill-stations-from-readings.js` | new script | stations from 1,917 historical rows |
| 4 | 0005 migration + domain dictionary/service | migration + service | multi-domain envelope |
| 5 | External-readings projector | new script | canonical long table + air packages v3 |
| 6 | Domain adapters/file loaders + aligners | services/scripts | soil/water/radiation/agri datasets |
| 7 | Read API + coverage integration | route/service | UI/reporting |

---

## 8. Implementation acceptance checklist (for the future code wave)

**This W4 document itself:**

- [x] Only `docs/phase11/data/egypt/STATION_DATA_ARCHITECTURE.md` written;
      no 0005 SQL file created; no migrations/code/tests edited; no DB
      connection or write performed.
- [x] All proposals trace to verified 0001/0004 schema, service code, Stage-2
      docs/report, or Track-C domain research.

**Future implementation (not W4):**

- [ ] 0005 applies cleanly via `scripts/migrate.js`; checksum recorded;
      0001–0004 checksums unchanged; existing rows untouched.
- [ ] `environmental_stations` non-zero via the three writer paths; grid rows
      never inserted; no invented coordinates/ids.
- [ ] Registry failure never fails `external_readings` persistence; run
      summaries carry station counters.
- [ ] Projector is idempotent; projected air values/units match source leaves
      exactly (preserved-original cases included); record keys stable across
      re-runs.
- [ ] Domain validators reject depth/water/spectral violations with stable
      reason keys; no unvalidated unit conversions introduced.
- [ ] Domain aligners preserve the truth/predictor boundary, leakage modes,
      quality gating and manifest/checksum conventions.
- [ ] Every published dataset package is immutable, checksummed, attributed,
      and carries identity-resolution + coverage + exclusion blocks.
- [ ] Identity candidates remain unreviewed-only; no auto-merge; links (if
      built) preserve all provider records and observations.

---

## 9. References

**PERN-Clean files (read for this design)**

- `database/migrations/0004_station_registry.sql`;
  `database/migrations/0001_baseline.sql` (`external_readings`,
  `global_data_sources`, `virtual_sensors`, `agri_*`, `model_registry`,
  `schema_migrations`).
- `pern-backend/services/station-registry.js`,
  `pern-backend/services/station-alignment.js`,
  `pern-backend/services/global-ingestion.js` (`_persist`,
  `_fetchFromSourceDetailed`, `_dedupeInfo`),
  `pern-backend/services/data-normalizer.js` (`validateCoordinates`,
  `classifyScope`, `toDBRow`),
  `pern-backend/models/data.js` (`saveExternalReading`,
  `createVirtualSensor`),
  `pern-backend/lib/units.js` (canonical units + validated conversions).
- `pern-backend/scripts/migrate.js`,
  `scripts/backfill-openaq-stations.js`,
  `scripts/build-alignment-dataset.js`.
- `pern-backend/services/sources/openaq-source.js`,
  `sensor-community-source.js`.
- `docs/phase11/data/acquisition/STATION_REGISTRY_DESIGN.md`,
  `STATION_ALIGNMENT_SPEC.md`, `COVERAGE_API_SPEC.md`,
  `PROVIDER_COVERAGE_MATRIX.md`;
  `docs/phase11/PHASE_11_STAGE_2_REPORT.md` (counts, gaps §10, retention
  caveat §9);
  `docs/phase11/PHASE_11_STAGE_3_EXECUTION.md` (W4 ownership);
  `docs/phase11/track-b-data.md` (actual table/parameter counts, agri plane);
  `docs/phase11/track-c-full.md` (soil/water/radiation feasibility, external
  references R1–R14, water-body mask gap).
- Existing manifests:
  `docs/phase11/data/manifests/{pm25,no2,o3}-manifest-v2.json` and
  `*-pairs-v2.jsonl`; immutable Stage-1 `docs/phase11/data/pm25-*`.

**External domain references (as cited in Track C, not re-verified by W4)**

- ISMN in-situ soil moisture/temperature — https://ismn.earth/
- ERA5-Land soil layers (0–7/7–28/28–100/100–289 cm) —
  https://cds.climate.copernicus.eu/datasets/reanalysis-era5-land
- SMAP enhanced L3 soil moisture (9 km daily) — NSIDC SPL3SMP_E
- SoilGrids 2.0 properties/depths (no EC) — https://docs.isric.org/globaldata/soilgrids/
- WoSIS / global ECe datasets (Track C R9/R10)
- GEMStat global water quality — https://gemstat.org/data
- Lake surface-temperature and Sentinel-2 turbidity validation studies
  (Track C R11/R12)
