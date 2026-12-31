# Atlas 2.0 W6 — Spatial Services & GIS Backend Assessment

Owner: W6 Spatial Backend & GIS Engineer
Date: 2026-12-31
Scope: `D:\YASEZ_HOME\projects\PERN-Clean` only. Read-only assessment of
routes/services/migrations plus one new doc (this file). **No route, server,
migration, `.env`, or existing file was modified.** All DB checks were
read-only `SELECT`/`SHOW` against `pern_clean_dev`; **no `CREATE EXTENSION`
was executed**.

Evidence tags:

- **[VERIFIED]** — read directly from repo code, migration SQL, the live
  `pern_clean_dev` database (read-only queries), the PostgreSQL install on
  disk, or running configuration on 2026-12-31.
- **[PROPOSED]** — design/recommendation for orchestrator integration; not
  yet implemented.
- **[BLOCKED]** — could not verify with the current privileges.

Companion code path owned by W6 per `ATLAS_2_EXECUTION.md` but **not created
in this assessment-only dispatch**: `pern-backend/services/geo-math.js` +
`pern-backend/__tests__/atlas2-geo-math.test.js`. Its proposed module contract
is in Appendix A.

---

## 0. Executive summary — top 3 backend gaps

1. **No spatial index or spatial SQL exists; every geometry operation is a
   sequential scan or a full-table JavaScript scan.** `external_readings`
   (1,933 rows / 1,833 with coordinates **[VERIFIED]**) has **no index on
   `(latitude, longitude)`** and bbox queries plan as Seq Scans
   **[VERIFIED EXPLAIN]**. Field containment loads **all** `agri_fields` rows
   and ray-casts in Node (`fieldsAtPoint`). PostGIS binaries and extension are
   absent from the Windows PG 16.9 instance **[VERIFIED]**, and the k8s
   manifest pins plain `postgres:15-alpine` **[VERIFIED]**.
2. **No spatial API surface and no numeric raster sampling path.** There is no
   `/api/atlas/spatial/*` router **[VERIFIED]**. Spatial math is duplicated
   across at least four backend modules with two different bbox parameter
   conventions. Atlas raster endpoints serve only colorized PNG
   preview/tiles and whole-raster stats; geometry-specific numeric
   sample/zonal stats exist only for WaPOR/SoilGrids, not for Atlas raster
   observations.
3. **AOIs are not a queryable, indexed, validated object.** They can already
   live in `saved_investigations.parameters` (schemaless `jsonb`, migration
   0003) and `watchlist_items.metadata`, but nothing validates, indexes, or
   spatially queries them; there is no way to ask "which saved AOIs intersect
   this geometry". Environment drift compounds this: local dev is native
   PostgreSQL **16.9** without PostGIS while the k8s manifest runs PostgreSQL
   **15** without PostGIS.

The good news: the existing bbox/coordinate contracts are consistent at the
data level (WGS84 decimal degrees, GeoJSON `[lng, lat]`, one shared
`parseBbox`), the database is tiny (**18 MB [VERIFIED]**), and the fallback
path (btree prefilter + pure-JS geodesic math) is sufficient for current
row counts while a PostGIS migration is provisioned.

---

## 1. Current spatial query inventory

### 1.1 Coordinate storage types and indexes (live schema)

All coordinates are plain decimal-degree columns or GeoJSON-in-`jsonb`. There
are **zero** `geometry`/`geography`/`raster` columns and **zero** `ST_*`
functions in the database **[VERIFIED]** (`pg_proc` count of `st_%` = 0;
`information_schema.columns` udt scan empty).

| Table | Spatial columns | Type | Spatial-capable indexes | Live rows **[VERIFIED]** |
|---|---|---|---|---|
| `external_readings` | `latitude`, `longitude` | `double precision` (0001 baseline lines 994–995; added idempotently in `models/connection.js:993-994`) | **None on coordinates.** Only `pkey`, `(source_type, observed_at DESC)`, `(geo_scope)`, `(source_type, timestamp DESC)`, `(virtual_sensor_id, timestamp DESC)` **[VERIFIED `pg_indexes`]** | 1,933 total; 1,833 with valid xy; scope: `station` 1,023 (all xy), `regional` 810 (all xy), `unknown` 100 (no xy) |
| `agri_fields` | `boundary_geojson` | `jsonb NOT NULL` (0001:228) | None (only `pkey`, `(farm_id)`) **[VERIFIED]** | 2 rows; both bare GeoJSON `Polygon`, 5 vertices, ~96 bytes, identical Cairo box `[31,30]–[31.1,30.1]`; `area_hectares` populated |
| `environmental_stations` | `latitude`, `longitude` | `double precision` (0004:19-20) | `idx_stations_coords` btree `(latitude, longitude) WHERE latitude IS NOT NULL` (0004:41) | 0 |
| `profile_locations` | `latitude`, `longitude`, `radius_km` | `numeric(10,6)` + range CHECKs + radius 0.5–100 km CHECK (0001:1405-1425) | None on coords (only `(user_id, active)`, partial primary) | n/a |
| `feature_vectors` | `latitude`, `longitude` | `numeric(10,6) NOT NULL` (0001:1033-1034) | `idx_feature_vectors_xy` btree `(latitude, longitude)` | ML table |
| `sensor_readings` | `latitude`, `longitude` | `double precision` (0001:1618-1619) | None | 0 rows with xy **[VERIFIED]** |
| `device_readings` | `latitude`, `longitude` | `double precision` (0001:872-873) | None (device/time indexes only) | 0 rows with xy **[VERIFIED]** |
| `device_metadata` | `location_lat`, `location_lng` | `numeric` (0001:848-849) | None | n/a |
| `agri_field_sensor_assignments` | `latitude`, `longitude` | `numeric` (0001:193-194) | None | n/a |
| `plume_events` | `source_lat`, `source_lon`; `trajectory_path`, `affected_regions` | `numeric(10,6)` + `jsonb` (0001:1295-1300) | None | n/a |
| `virtual_sensors` | `latitude`, `longitude`, `grid_cell` | `numeric(10,6)` (0001:1836-1838) | `(grid_cell, source_type)` only | n/a |
| `wind_trajectories` | `latitude`, `longitude` | `numeric(10,6)` (0001:1873-1874) | None | n/a |
| `saved_investigations` | none; AOI only inside `parameters jsonb` (0003:18) | jsonb | None | 0 **[VERIFIED]** |
| `watchlist_items` | none; optional geometry inside `metadata jsonb` (0003:44) | jsonb | None | 0 **[VERIFIED]** |

Coordinate data quality on `external_readings` **[VERIFIED]**: all 1,833
coordinate pairs pass range checks, zero Null Island rows, extent
`lat 30.008–30.0444`, `lng 31.23289–31.426` (deployment region Cairo).

### 1.2 bbox filters — every implementation found

Two wire conventions exist. Do not add a third.

**Convention A — comma string `bbox=minLng,minLat,maxLng,maxLat`** (matches
GeoJSON/PostGIS axis order):

1. **`services/environmental-evidence.js` `parseBbox()` (lines 70–80)
   [VERIFIED].** Splits exactly 4 parts, finite, range-checks
   lat `[-90,90]` / lng `[-180,180]`, rejects inverted boxes, throws an
   error with `.status = 400`. Note: it rejects `minLng > maxLng`, so a box
   crossing the antimeridian cannot be expressed (see §5).
2. **`GET /api/environmental/readings`** (`routes/environmental.js:42-47` →
   `listReadings`, evidence service lines 145–180) **[VERIFIED]**. SQL:
   `latitude BETWEEN $minLat AND $maxLat` and
   `longitude BETWEEN $minLng AND $maxLng` (lines 163–168). Limit default 30,
   max 200 (`clampLimit`, lines 98–101).
3. **`GET /api/environmental/events`** (`environmental.js:55-60` →
   `listEvents`, lines 193–218) **[VERIFIED]**. Hard guards
   `geo_scope='point'`, lat/lng NOT NULL, range, `NOT (0,0)`,
   `is_simulated = FALSE` (lines 197–199); same BETWEEN bbox (205–210);
   limit default 100, max 500 (line 211).
4. **Environmental analytics** — every `/api/environmental-analytics/*`
   route parses `bbox` through the same `evidence.parseBbox`
   (`routes/environmental-analytics.js:57-58`; used at lines 124, 138, 149,
   158, 167, 181, 217, 253, 279, 287, 304, 325, 346) **[VERIFIED]**. The
   service builds the identical BETWEEN pair in
   `fetchExternalRecords` (`environmental-analytics.js:1217-1226`).
5. **Interpretation loaders** `loadExternalRows` / `loadDeviceRows`
   (`environmental-interpretation.js:626-654`) build the same parameterized
   BETWEEN predicates from a parsed bbox object **[VERIFIED]**.
6. **Investigation scope** `bboxAround(lat, lon, radiusKm)`
   (`environmental-investigation.js:77-87`) synthesizes a bbox with the
   `111.32 km/degree` latitude approximation and a `cos(lat)` longitude
   correction, clamps to world bounds; `validateScope` defaults radius to
   **25 km**, caps at **200 km** (lines 33-34, 89-97). The bbox prefilters
   records (context row cap 5,000, line 35/347), then a **haversine
   post-filter** computes true radius membership (lines 370–376).
7. **Frontend Explorer** builds the same string: `bboxForAoi` returns
   `[minLng,minLat,maxLng,maxLat]` (`pern-frontend/src/pages/Explorer.tsx:48-56`),
   `buildReadingsQuery` serializes `bbox` to 4-decimal comma form
   (`Explorer.tsx:88`).

**Convention B — separate lat-first query params:**

8. **`GET /api/devices/locations/bounds?minLat=&maxLat=&minLng=&maxLng=`**
   (`routes/devices.js:159-214`) **[VERIFIED]**. Independent `parseFloat`
   validation, range checks, then
   `device_metadata.location_lat BETWEEN $1 AND $2 AND location_lng BETWEEN $3 AND $4`
   (lines 186–191). This is the only endpoint using this ordering; new
   `/api/atlas/spatial` endpoints should use Convention A and accept B only
   as a compatibility alias if needed.

**Client-side geometry filtering (not SQL):**

9. Explorer computes field/bbox overlap in the browser: `bboxOf(geometry)`
   recursively walks GeoJSON coordinates to an extent
   (`Explorer.tsx:133-145`) and `intersectingFields` does rectangle overlap
   against `/api/atlas/fields` (`Explorer.tsx:269-278`).
10. **`/api/atlas/fields` has no bbox parameter** (`routes/atlas.js:120-123`
    is a thin proxy to pern-ai `GET /v1/atlas/fields`, which does
    `SELECT id,name,boundary_geojson,... FROM agri_fields` with no WHERE —
    `pern-ai/app/atlas/api.py:86-98`) **[VERIFIED]**. The main
    `EnvironmentalAtlas.tsx` sends **no bbox at all** (grep for `bbox` in
    that file: no matches); it consumes layers, fields and raster tiles.

**Outbound/provider bbox use (not database queries, listed for completeness):**
NASA FIRMS feed bbox filtering (`services/sources/nasa-firms-source.js:96`),
OpenAQ radius search clamped to 25 km (`sources/openaq-source.js:62-64,150-157`),
SoilGrids WCS `BBOX` (`soilgrids-client.js:80-87`), WaPOR client extent
contains-check (`wapor-client.js:121`), and country bounding boxes in
`compliance-engine.js:124-125`.

### 1.3 Existing in-process geometry / distance math

All of this is **[VERIFIED]** and is the seed of the proposed shared
`geo-math.js`:

- **Haversine distance** `haversineKm(a,b)`, R = 6371 km
  (`environmental-investigation.js:68-75`).
- **Ray-casting point-in-ring** with holes: `pointInRing` (120–128) and
  `pointInGeometry` supporting `Feature`, `Polygon`, `MultiPolygon`, outer
  ring + holes (130–143). Used by `fieldsAtPoint` (145–153), which loads
  **every** field and filters in Node.
- **Spherical polygon area** (spherical excess, R = 6,371,000 m) in the field
  creation route (`routes/agriculture.js:194-208`); result stored as
  `area_hectares`.
- **GeoJSON polygon validation** on `POST /api/agriculture/fields`: requires
  `type === 'Polygon'`, ≥4 positions, finite `[lng,lat]` within range, and a
  closed ring (`agriculture.js:171-192`). It does **not** check ring
  orientation, self-intersection, holes, or MultiPolygon.
- **Coordinate validation policy** shared with ingestion:
  `validateCoordinates` rejects non-numeric, out-of-range and Null Island
  (`services/data-normalizer.js:83-91`); `classifyScope` enforces the
  point/station/regional/raster semantics (106–120).
- **Country bbox containment** (`compliance-engine.js:124-125`) and WaPOR
  extent check (`wapor-client.js:121`) are simple comparisons.

### 1.4 Existing raster spatial operations (pern-ai sidecar)

- Atlas raster metadata reads GeoTIFF bounds and reprojects them to
  `bounds_wgs84 = [west, south, east, north]` via rasterio/pyproj
  (`pern-ai/app/atlas/raster.py:212-235`) **[VERIFIED]**.
- XYZ tiles implement Web Mercator tile bounds, transform EPSG:4326 → source
  CRS, windowed read and exact sub-rectangle placement
  (`pern-ai/app/atlas/tiles.py:16-94`) **[VERIFIED]**.
- **Numeric zonal stats already exist for other products**:
  `wapor_zonal_stats()` uses `rasterio.mask.mask` + Shapely, transforms the
  polygon into raster CRS, windowed reads, and returns min/max/mean/median/
  std/coverage (`pern-ai/app/ml/agri_raster.py:104-160`). Exposed at
  `POST /v1/wapor/zonal-stats` and `POST /v1/soil/zonal-stats`
  (`pern-ai/app/main.py:492-565`), proxied by `routes/wapor.js:126-174` and
  `routes/soil.js:67-130`.
- **There is no zonal/sample endpoint for Atlas raster observation IDs**
  (`pern-ai/app/atlas/api.py` has only metadata/preview/difference/tile/fields)
  **[VERIFIED]**.
- Python geo stack is already declared: `rasterio>=1.4`, `pyproj>=3.6`,
  `shapely>=2.0` (`pern-ai/requirements.txt:10-12`); the slim Docker image
  installs manylinux wheels (`pern-ai/Dockerfile`) **[VERIFIED]**.

### 1.5 PostGIS / spatial-SQL grep

A repo-wide search for `ST_<fn>(`, `::geography`, `::geometry`,
`geography(`, `geometry(`, and `CREATE EXTENSION` across `*.js/*.cjs/*.sql`
returned **no matches** **[VERIFIED]**. The only "geometry" references are
GeoJSON payload handling and the Python raster stack.

### 1.6 Live database verification (read-only, 2026-12-31)

| Check | Result **[VERIFIED]** |
|---|---|
| Server | PostgreSQL 16.9, Visual C++ build 1943, 64-bit; db `pern_clean_dev`; user `pern` (non-superuser, `rolcreatedb=true`, `rolsuper=false`) |
| `pg_extension` | `plpgsql 1.0` only |
| `pg_available_extensions` | 100 extensions; **`postgis`, `postgis_raster`, `postgis_topology` absent**; `earthdistance 1.2`, `cube`, `btree_gist` present but not installed; `fuzzystrmatch` present |
| `ST_` functions in public | 0 |
| Geometry/geography/raster columns | none |
| `SHOW shared_preload_libraries` | **permission denied** for role `pern` **[BLOCKED via SQL]**; `C:\Program Files\PostgreSQL\16\data\postgresql.conf` has no uncommented `shared_preload_libraries`/`data_directory` line (defaults; data dir confirmed by service binPath `...\16\data`) **[VERIFIED via file]** |
| Windows install | Service `postgresql-x64-16` Running, Automatic; `C:\Program Files\PostgreSQL\16`; uninstall registry shows only "PostgreSQL 16 16.9-1"; `share\extension\postgis.control` and `lib\*postgis*` absent; no PostGIS uninstall entry |
| DB size | 18 MB |
| EXPLAIN bbox readings | `Seq Scan on external_readings` (est. 1,560 rows) + Sort; filter on both lat/lng |
| EXPLAIN bbox events | `Index Scan using idx_ext_readings_scope` on `geo_scope='point'`, then bbox/source filters |
| EXPLAIN fields | `Seq Scan on agri_fields` (2 live rows; planner estimate 30) |

Interpretation: PostGIS is not merely "not enabled in the database" — its
**binaries/control files are not installed for this PostgreSQL instance**.
Installing the extension in SQL alone cannot work until the PostGIS bundle is
installed by an OS administrator.

---

## 2. PostGIS installation assessment and migration plan

### 2.1 Windows development (current machine) — assessment

**[VERIFIED]** PostgreSQL 16.9 was installed from the EnterpriseDB native
installer at `C:\Program Files\PostgreSQL\16`, running as a Windows service.
PostGIS is not installed.

**[PROPOSED] Install path (operator action, requires local admin):**

1. Install the **PostGIS Bundle for PostgreSQL 16** matching the installed
   minor line (Application Stack Builder → Spatial Extensions, or the
   `postgis-bundle-pg16x64` installer from postgis.net). PostGIS 3.4/3.5
   support PG16; the bundle also supplies its bundled GDAL/proj dependencies.
2. No `shared_preload_libraries` change is required — PostGIS is a normal
   extension loaded per database with `CREATE EXTENSION` (unlike e.g.
   `pg_cron`). The default empty preload setting is therefore fine.
3. In `pern_clean_dev`, run `CREATE EXTENSION postgis;` using a superuser
   role (the `pern` role is **not** superuser **[VERIFIED]**; PostGIS is not
   a trusted extension, so `pern` will likely receive "permission denied to
   create extension" even though it owns the database and `public` schema
   **[VERIFIED privileges]**). This step is deliberately **not** performed by
   W6.
4. Verify with `SELECT postgis_full_version();` and the read-only probes in
   §2.6.

**[PROPOSED] Rollback:** `DROP EXTENSION postgis;` removes the type/functions;
the additive geometry columns must be dropped first (or `DROP EXTENSION
... CASCADE`, which also drops them — acceptable because they are generated
and reproducible from the source columns/jsonb). Source columns are never
dropped.

### 2.2 Production / k8s / managed PostgreSQL — assessment

- **[VERIFIED]** `k8s/infrastructure.yaml:24` deploys
  `image: postgres:15-alpine` (plain upstream image, no PostGIS) with a 10 Gi
  PVC and 512 Mi–1 Gi memory limits. Dev runs PG **16.9**, so there is already
  a major-version drift (15 vs 16).
- **[PROPOSED]** For PostGIS on k8s, switch the StatefulSet image to the
  matching official PostGIS image, e.g. `postgis/postgis:15-3.4-alpine`
  (same PG major 15 → existing PGDATA PVC is compatible) or align dev/prod on
  `postgis/postgis:16-3.5-alpine` (moving the PVC from PG15→16 requires
  `pg_upgrade` or dump/restore, not an in-place image swap). Exact tag
  availability must be confirmed at implementation time. This is an
  orchestrator/infra change, outside W6's edit boundary.
- **[PROPOSED]** If production uses a managed service instead (RDS/Aurora,
  Azure Flexible, Cloud SQL), PostGIS is on the provider's extension
  allowlist and is created with the master/`rds_superuser`-equivalent role;
  no image change is needed. Confirm `postgis` and (only if raster-in-DB is
  wanted) `postgis_raster` are offered for the chosen PG major.
- The Node backend image (`node:20-alpine`, **[VERIFIED]**
  `pern-backend/Dockerfile:2`) needs **no** PostGIS client library: `pg`
  speaks the wire protocol. Geometry values come back as EWKB hex strings
  unless parsed — see §5.4.
- `postgis_raster` is **not required** for the proposed design: raster
  processing stays in pern-ai/rasterio; PostGIS is used for vector
  containment, distance, area and indexing. This keeps the extension footprint
  to the base `postgis` package.

### 2.3 Migration strategy that cannot break a box without PostGIS

The migration runner (`pern-backend/scripts/migrate.js`) applies every
`database/migrations/*.sql` file in sorted order, each in **one transaction**,
records a SHA-256 checksum, and **aborts on the first failure**
(**[VERIFIED]** lines 82–116). Latest migration is `0005` **[VERIFIED]**.
Two consequences shape the plan:

- A migration containing unconditional `CREATE EXTENSION postgis` would block
  `npm run migrate` on any environment where the binaries are absent
  (including this Windows dev box today).
- `CREATE INDEX CONCURRENTLY` cannot run inside the runner's transaction; use
  plain `CREATE INDEX` in migration files (trivial at 18 MB), and reserve
  `CONCURRENTLY` for manual, out-of-band production index builds at scale.

**[PROPOSED] Phase A — extension-free indexing (safe everywhere).**
New `database/migrations/0006_spatial_btree_indexes.sql` (numbering for
orchestrator confirmation):

```sql
-- W6 Phase A: btree spatial prefilter indexes. No extension required.
-- Additive + idempotent; safe on PG 15 and 16.

CREATE INDEX IF NOT EXISTS idx_ext_readings_lat_lng
  ON public.external_readings (latitude, longitude)
  WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_device_metadata_lat_lng
  ON public.device_metadata (location_lat, location_lng)
  WHERE location_lat IS NOT NULL;

-- Coordinate-bearing reading tables are empty of xy rows today but the
-- indexes keep the same query plan stable when device telemetry lands.
CREATE INDEX IF NOT EXISTS idx_sensor_readings_lat_lng
  ON public.sensor_readings (latitude, longitude)
  WHERE latitude IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_device_readings_lat_lng
  ON public.device_readings (latitude, longitude)
  WHERE latitude IS NOT NULL;

ANALYZE public.external_readings;
```

The composite `(latitude, longitude)` index serves the leading latitude range
and filters longitude; if production EXPLAIN shows bitmap-and is preferred,
add a second `(longitude, latitude)` index later. Do not pre-build indexes
for empty tables beyond the two telemetry ones unless row counts justify
them.

**[PROPOSED] Phase B — PostGIS vector layer (opt-in).** Deliver as a
separate, explicitly opt-in migration (e.g.
`database/migrations/optional/0007_postgis_spatial.sql`, applied by the
orchestrator only after binaries/image are provisioned) **or** as `0007`
guarded by an availability `DO` block. The guarded form is safe to ship but
will skip permanently once recorded as applied without PostGIS, so the
separate opt-in file is the cleaner operational path.

```sql
-- 0007_postgis_spatial.sql (PROPOSED)
-- Requires: PostGIS 3.4+ binaries for the server's PG major and a
-- superuser/rds_superuser-capable migration role. Additive only.

CREATE EXTENSION IF NOT EXISTS postgis;

-- 1) external_readings: generated point geometry (x=longitude, y=latitude).
ALTER TABLE public.external_readings
  ADD COLUMN IF NOT EXISTS geom geometry(Point, 4326)
  GENERATED ALWAYS AS (
    CASE WHEN latitude BETWEEN -90 AND 90
              AND longitude BETWEEN -180 AND 180
         THEN ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)
    END
  ) STORED;

CREATE INDEX IF NOT EXISTS idx_ext_readings_geom_gist
  ON public.external_readings USING gist (geom)
  WHERE geom IS NOT NULL;

-- Metric radius queries (ST_DWithin on geography) at scale:
-- CREATE INDEX IF NOT EXISTS idx_ext_readings_geog_gist
--   ON public.external_readings USING gist (geom::geography);

-- 2) agri_fields: generic Geometry typmod so Polygon AND MultiPolygon work.
--    Current 2 rows are bare Polygon (verified); ST_GeomFromGeoJSON defaults
--    to lon/lat and is wrapped in SetSRID for typmod certainty.
ALTER TABLE public.agri_fields
  ADD COLUMN IF NOT EXISTS geom geometry(Geometry, 4326)
  GENERATED ALWAYS AS (
    CASE WHEN boundary_geojson IS NOT NULL
              AND jsonb_typeof(boundary_geojson) = 'object'
         THEN ST_SetSRID(ST_GeomFromGeoJSON(boundary_geojson::text), 4326)
    END
  ) STORED;

CREATE INDEX IF NOT EXISTS idx_agri_fields_geom_gist
  ON public.agri_fields USING gist (geom);

-- 3) saved AOIs (optional indexed column; jsonb remains the source of truth).
--    Not generated: parameters is schemaless and a malformed AOI must never
--    make an investigation INSERT/UPDATE fail. Maintained by backfill +
--    trigger (below), or by the application after validation.
ALTER TABLE public.saved_investigations
  ADD COLUMN IF NOT EXISTS aoi_geom geometry(Geometry, 4326);

CREATE INDEX IF NOT EXISTS idx_saved_investigations_aoi_gist
  ON public.saved_investigations USING gist (aoi_geom)
  WHERE aoi_geom IS NOT NULL;

ANALYZE public.external_readings;
ANALYZE public.agri_fields;
```

AOI backfill (run once after adding the column; idempotent):

```sql
-- Point AOI: parameters.aoi.point = {lat,lng}
UPDATE public.saved_investigations
   SET aoi_geom = ST_SetSRID(ST_MakePoint(
         (parameters->'aoi'->'point'->>'lng')::double precision,
         (parameters->'aoi'->'point'->>'lat')::double precision), 4326)
 WHERE aoi_geom IS NULL
   AND parameters->'aoi'->'point' ? 'lat'
   AND parameters->'aoi'->'point' ? 'lng';

-- Polygon/bbox AOI: parameters.aoi.geometry is a GeoJSON Geometry
UPDATE public.saved_investigations
   SET aoi_geom = ST_SetSRID(
         ST_GeomFromGeoJSON((parameters->'aoi'->'geometry')::text), 4326)
 WHERE aoi_geom IS NULL
   AND parameters->'aoi'->'geometry' IS NOT NULL;
```

A maintenance trigger with an exception guard keeps `aoi_geom` synchronized
without ever blocking the parent write **[PROPOSED]**:

```sql
CREATE OR REPLACE FUNCTION public.saved_investigations_aoi_geom_sync()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.aoi_geom := CASE
    WHEN NEW.parameters->'aoi'->'geometry' IS NOT NULL
      THEN ST_SetSRID(ST_GeomFromGeoJSON((NEW.parameters->'aoi'->'geometry')::text), 4326)
    WHEN NEW.parameters->'aoi'->'point' ? 'lat'
      THEN ST_SetSRID(ST_MakePoint(
        (NEW.parameters->'aoi'->'point'->>'lng')::double precision,
        (NEW.parameters->'aoi'->'point'->>'lat')::double precision), 4326)
    ELSE NULL END;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  NEW.aoi_geom := NULL;   -- invalid AOI jsonb is preserved; it simply is not indexed spatially
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_saved_investigations_aoi_geom ON public.saved_investigations;
CREATE TRIGGER trg_saved_investigations_aoi_geom
  BEFORE INSERT OR UPDATE OF parameters ON public.saved_investigations
  FOR EACH ROW EXECUTE FUNCTION public.saved_investigations_aoi_geom_sync();
```

**Generated-column caveats [PROPOSED/known PostgreSQL behavior]:**

- Adding a `STORED` generated column computes and stores values for all
  existing rows (table rewrite + `ACCESS EXCLUSIVE` for the duration). Fine
  at 18 MB; on a large production `external_readings`, prefer a plain
  nullable column + batched backfill + `CREATE INDEX CONCURRENTLY`, then
  optionally convert later.
- A generated column fails the whole `ALTER` if any existing row violates the
  target typmod/expression. The field expression therefore uses the generic
  `Geometry` typmod and a `jsonb_typeof` guard; before enabling, run a
  read-only audit for non-Polygon wrappers:
  `SELECT id, boundary_geojson->>'type' FROM agri_fields WHERE jsonb_typeof(boundary_geojson) <> 'object' OR boundary_geojson->>'type' IS DISTINCT FROM 'Polygon';`
  (returns zero rows today **[VERIFIED]**).
- `ST_GeomFromGeoJSON` expects GeoJSON Geometry, not a Feature wrapper. The
  canonical AOI shape in §4 stores a Geometry directly; Feature inputs are
  unwrapped by the API layer before persistence.

### 2.4 PostGIS verification queries for the orchestrator (after provisioning)

Read-only, safe to run post-migration:

```sql
SELECT postgis_full_version();
SELECT extname, extversion FROM pg_extension WHERE extname = 'postgis';
SELECT id, ST_AsText(geom) FROM external_readings WHERE geom IS NOT NULL LIMIT 3;
EXPLAIN (COSTS OFF)
SELECT id FROM external_readings
 WHERE geom && ST_MakeEnvelope(31.2, 30.0, 31.3, 30.1, 4326);
-- Expect: Bitmap Index Scan on idx_ext_readings_geom_gist
```

### 2.5 Risk and resource cost

- **Disk:** PostGIS bundle + bundled GDAL/PROJ roughly 150–350 MB on the
  Windows host **[PROPOSED estimate]**; in-DB extension objects and GiST
  indexes are small at current row counts (the whole DB is 18 MB).
- **Index build time:** sub-second for ~2k points / 2 polygons
  **[PROPOSED; scale estimate]**; GiST indexes are larger and slower to build
  than btree but accelerate `&&`, `ST_Intersects`, `ST_Within`,
  `ST_DWithin`.
- **Locks:** migration DDL takes brief exclusive locks; generated-column
  adds rewrite the table (negligible now). Schedule Phase B during a
  maintenance window on production.
- **Backups/restore:** `pg_dump` includes the extension definition; a restore
  requires PostGIS binaries on the target (standard for PostGIS backups).
- **Security:** no new public surface from the extension itself; dynamic SQL
  must remain parameterized (GeoJSON passed as text parameter, never
  concatenated). The existing migration isolation guard and DB fingerprint
  remain unchanged.
- **Rolling back:** Phase A indexes are harmless to leave; Phase B is
  additive columns/indexes/extension and can be removed without touching
  source data.

### 2.6 Fallback if PostGIS is unavailable

The system must remain fully functional for the Atlas 2.0 launch without
PostGIS **[PROPOSED as a hard requirement]**:

1. **SQL prefilter:** Phase A btree indexes + the existing BETWEEN bbox
   predicates. For radius, use the synthesized bbox from `bboxAround`.
2. **Exact refinement in Node:** the W6 pure module `geo-math.js`
   (Appendix A) — haversine, geodesic circle generation, ray-cast PIP with
   holes, spherical area, bbox overlap, geometry validation. Candidate sets
   are capped (bbox/LIMIT and the existing 5,000-row context cap).
3. **Optional middle path:** `earthdistance` + `cube` are already available
   in `pg_available_extensions` **[VERIFIED]** (not installed). They provide
   btree/GiST-assisted radius via `ll_to_earth`/`earth_box` but **no polygon
   operations**; installation privilege for these (possibly trusted) must be
   verified. Treat as optional, not the primary fallback.
4. **Capability flag:** the spatial API reports `"engine": "geo-math"` and
   the capabilities endpoint reports `postgis: false`, so the frontend can
   label approximate results and hide unsupported operations (complex
   geometry buffer) instead of failing opaquely.

---

## 3. Target spatial API design (contract-preserving)

All paths are **[PROPOSED]** for orchestrator integration. They are designed
to mount under the existing `/api/atlas` router family (today
`app.use('/api/atlas', require('./routes/atlas'))` at `server.js:665`
**[VERIFIED]**). Because W6 does not edit `server.js`/existing routes, the
recommended integration is a new `routes/atlas-spatial.js` mounted by the
orchestrator at `/api/atlas/spatial` (or `app.use('/api/atlas/spatial', ...)`
before the existing atlas mount). Existing `/api/atlas/*` contracts are
untouched.

### 3.1 Cross-cutting conventions

**Auth & tenancy (reuse, do not invent):**

- Every `/api` path already passes `createApiAuthGate(PUBLIC_API_PATHS)`
  (`server.js:587-589`); the public allowlist is only
  `/api/health`, `/api/research/health`, `/api/public/*` **[VERIFIED]**.
  Spatial routes therefore inherit `authenticateToken`, tenant resolution,
  the global 600 req/min baseline limiter (`server.js:597`), query validation
  (`server.js:602`), audit logging, and CSRF (no-op unless
  `ENFORCE_CSRF=true`, `middleware/csrf.js:53`).
- In the current dev `.env`, `ENFORCE_AUTH=false`, `DEMO_MODE=true`
  **[VERIFIED]**, so requests without a token receive the demo identity
  (`auth.js:193-203`). Production must run `ENFORCE_AUTH=true` (enforced by
  `auth.js:34-46`).
- Apply route-level limiters exactly as atlas does:
  `const limiter = rateLimiter(60000, 120)` (`routes/atlas.js:9`).
  **[PROPOSED]** use 120/min for `intersect`/`point-in-polygon`/`buffer` and a
  tighter `rateLimiter(60000, 30)` for `zonal-stats` because it can invoke the
  raster sidecar.
- Environmental point/event data is global evidence (the existing
  `/api/environmental` routes apply no org filter). Field polygons are
  tenant-owned: requests naming `field_id` or `layer:"agri_fields"` must
  reuse the agriculture ownership policy (`callerOrg`/`ownsOrg` in
  `routes/agriculture.js:216-231`) **[PROPOSED]**. Today both fields carry
  `owner_org='default'` **[VERIFIED in data]**.

**Request/response rules:**

- `express.json({ limit: '1mb' })` is the global body cap
  (`server.js:158`) **[VERIFIED]**; oversized bodies already fail with 413.
- All coordinates in request/response bodies are GeoJSON order
  **`[longitude, latitude]`**, EPSG:4326 (§5). The bbox string keeps
  `minLng,minLat,maxLng,maxLat`.
- Every successful response includes:
  `engine` (`"postgis" | "geo-math"`), `crs: "EPSG:4326"`,
  `generated_at` ISO timestamp, and echoed `limits`. House style favors
  direct payloads with `limitations: []` arrays (see atlas event-timeline,
  `routes/atlas.js:107-112`).
- Errors use the existing `sendError(res, err)` path / `{ error, code?,
  detail? }` shape: `400` validation (mirror `parseBbox` `.status=400`),
  `404` unknown field/raster, `413` geometry too large, `429` rate limited,
  `501` operation requires PostGIS in geo-math mode, `502/503` raster
  sidecar failure (mirror `routes/soil.js:106-111` and atlas proxy 503s).
- Geometry caps **[PROPOSED]**:
  - max 20,000 total positions per request geometry;
  - inline `polygons` ≤ 50; `points` ≤ 1,000;
  - `intersect` returned features ≤ 1,000 per layer (`limit` default 200);
  - `buffer.distance_m` 1–100,000 m; `segments` 8–128 (default 48);
  - zonal vector candidate cap 5,000 rows (matches `CONTEXT_ROW_LIMIT`);
  - raster zonal timeout 120 s (preview already uses 120,000 ms; difference
    180,000 ms in `routes/atlas.js:138,148`).
- Never accept a server file path from the client for raster ops: only
  `raster_id` validated by the existing `rasterIdGuard` token regex
  (`routes/atlas.js:15-20`); pern-ai resolves paths inside its storage
  containment boundary (`raster.py:28-79`).

### 3.2 `POST /api/atlas/spatial/intersect`

Find persisted features that intersect a query geometry/bbox/AOI.

Request body **[PROPOSED]** (exactly one of `geometry`, `bbox`, `aoi_ref`):

```jsonc
{
  "geometry": { "type": "Polygon", "coordinates": [[[31.0,30.0],[31.2,30.0],[31.2,30.1],[31.0,30.1],[31.0,30.0]]] },
  "bbox": "31.0,30.0,31.3,30.2",            // alternative; or [minLng,minLat,maxLng,maxLat]
  "aoi_ref": { "investigation_id": 12 },     // alternative: server loads parameters.aoi (owner-scoped)
  "layers": ["events", "fields", "stations"],// subset of events|readings|fields|stations; default ["events","fields"]
  "source": "nasa_firms",                    // optional, events/readings only
  "from": "2026-12-01T00:00:00.000Z",
  "to":   "2026-12-31T23:59:59.000Z",
  "limit": 200,                              // per layer, 1..1000
  "include": { "properties": true }
}
```

Response **[PROPOSED]**:

```jsonc
{
  "engine": "postgis",
  "crs": "EPSG:4326",
  "query": { "type": "Polygon", "coordinates": [ /* normalized query geometry */ ] },
  "layers": {
    "events": {
      "type": "FeatureCollection",
      "features": [
        { "type": "Feature",
          "geometry": { "type": "Point", "coordinates": [31.2357, 30.0444] },
          "properties": { "id": 1801, "source_type": "nasa_firms", "geo_scope": "point",
                          "observed_at": "2026-12-30T…", "is_simulated": false } }
      ],
      "count": 1, "returned": 1, "truncated": false
    },
    "fields": { "type": "FeatureCollection", "features": [ /* boundary_geojson + field props */ ] },
    "stations": { "type": "FeatureCollection", "features": [ ] }
  },
  "counts": { "events": 1, "fields": 1, "stations": 0 },
  "limitations": [
    "regional/station coordinates are provider anchor locations, not area footprints; containment of an anchor does not imply coverage of the whole region.",
    "FIRMS detections are unverified candidates, not confirmed fires."
  ],
  "generated_at": "2026-12-31T…"
}
```

Implementation notes **[PROPOSED]**:

- PostGIS path: normalize input to a 4326 geometry parameter
  (`ST_GeomFromGeoJSON($1)` or `ST_MakeEnvelope`), then
  `geom && $q AND ST_Intersects(geom, $q)` per layer; select
  `ST_AsGeoJSON(geom)` rather than raw geometry.
- Fallback path: bbox prefilter via existing `listEvents`/`listReadings`
  predicates (reuse `parseBbox` and the evidence service — do not duplicate
  SQL), then exact `pointInGeometry`/bbox-overlap in `geo-math.js`. Fields
  reuse the `boundary_geojson` already returned by `/api/atlas/fields`.
- Preserve `geo_scope` on every point feature and keep the existing event
  honesty guards (non-simulated, valid coords, point scope). Readings may
  include `station`/`regional` rows; they must not be relabelled as
  detections.
- `aoi_ref` loading reuses `wf.getInvestigation(id, orgId, owner, adminWide)`
  (`services/w7-workflows.js:112-117`) so owner/org scoping is identical to
  `GET /api/reports/investigations/:id`.

### 3.3 `POST /api/atlas/spatial/buffer`

```jsonc
// request
{ "point": { "lat": 30.0444, "lng": 31.2357 },   // either point or geometry
  "distance_m": 5000,                              // 1..100000
  "segments": 48,                                  // 8..128
  "include_area": true }

// response
{ "engine": "geo-math", "crs": "EPSG:4326",
  "buffer": { "type": "Polygon", "coordinates": [ /* geodesic circle */ ] },
  "distance_m": 5000,
  "method": "geo-math:geodesic-circle",             // or "postgis:geography-buffer"
  "area_m2": 78413706.0,
  "generated_at": "…" }
```

- PostGIS **[PROPOSED]**: `ST_Buffer(geom::geography, $distance_m)::geometry`
  (metric; never buffer a 4326 geometry directly with degree values) and
  `ST_Area(geog)`.
- Fallback **[PROPOSED]**: generate `segments` destination points with the
  geodesic forward formula (same spherical model as the existing haversine),
  close the ring, compute area with the existing spherical-excess formula.
  Point/MultiPoint buffers only; LineString/Polygon buffers return
  `501 { error, code: "POSTGIS_REQUIRED" }` in geo-math mode.

### 3.4 `POST /api/atlas/spatial/point-in-polygon`

```jsonc
// request — one of polygon | polygons | field_id | layer
{ "points": [ { "id": "p1", "lat": 30.05, "lng": 31.05 } ],  // ≤1000
  "polygon": { "type": "Polygon", "coordinates": [ … ] },
  "field_id": "field-001",        // load boundary_geojson (tenant-checked)
  "layer": "agri_fields" }        // test against all visible fields

// response
{ "engine": "postgis",
  "results": [ { "id": "p1", "lat": 30.05, "lng": 31.05,
                 "inside": true, "containing": ["field-001"] } ],
  "summary": { "total": 1, "inside": 1, "outside": 0 },
  "generated_at": "…" }
```

- Semantics must match the existing `pointInGeometry` (outer ring contains,
  holes exclude) **[VERIFIED behavior]**. Boundary handling should be
  explicit: use `ST_Covers(polygon, point)` in PostGIS (boundary counts as
  inside) and an explicit on-boundary check in `geo-math.js`; document that
  this is "covers" rather than strict `ST_Contains`.
- PostGIS can answer "containing fields" in one LATERAL/join query with
  GiST; fallback loops points × polygons over the capped sets.

### 3.5 `POST /api/atlas/spatial/zonal-stats`

Two modes, discriminated by `target.kind`.

**Vector mode** — statistics over persisted point observations inside a
polygon/field/AOI:

```jsonc
{ "mode": "vector",
  "target": { "kind": "readings", "source": "sensor_community", "variable": "pm25",
              "from": "…", "to": "…" },
  "geometry": { "type": "Polygon", … },     // or field_id / aoi_ref
  "stats": ["count","mean","median","min","max","std"],
  "limit": 5000 }
```

Response **[PROPOSED]**:

```jsonc
{ "engine": "geo-math", "mode": "vector", "variable": "pm25", "n": 142,
  "stats": { "mean": 41.2, "median": 38.0, "min": 12.1, "max": 97.4, "std": 18.6 },
  "geo_scope_breakdown": { "point": 140, "station": 2, "regional": 0 },
  "limitations": ["Station coordinates are instrument locations; regional rows excluded from point zonal stats unless explicitly requested."],
  "generated_at": "…" }
```

Reuse `cleanParameters`/sentinel filtering from
`environmental-evidence.js:27-45` so missing fills never become measurements.

**Raster mode** — numeric statistics over a stored Atlas GeoTIFF:

```jsonc
{ "mode": "raster",
  "target": { "kind": "atlas_raster", "raster_id": "obs-2026-…" },
  "geometry": { "type": "Polygon", … },     // or {"field_id":"field-001"}
  "stats": ["mean","median","min","max","std","p10","p90","coverage"],
  "include_histogram": false }
```

Response **[PROPOSED]** reuses the pern-ai zonal result shape
(`stats`, `valid_pixels`, `total_pixels`, `coverage_pct`, `histogram`)
already produced by `raster.py:_pixel_stats` and
`agri_raster.wapor_zonal_stats`, wrapped in the spatial envelope.

### 3.6 Raster sampling approach (important: do not sample the PNGs)

- The Atlas **preview is a colorized, downsampled PNG**
  (`raster.py:266-280`, max 1024 px) and **tiles are colorized 256 px PNGs**
  (`tiles.py:26-45, 51-94`). Their pixel values are color indices, not data
  values; they are unsuitable for numeric point samples or zonal statistics.
  The metadata endpoint's `stats` are whole-raster only.
- The backend has **no GeoTIFF/COG decoder dependency** (`package.json`
  dependency list **[VERIFIED]**: no `geotiff`, `gdal`, `sharp`, `canvas`
  beyond `chartjs-node-canvas`). Raster math belongs in pern-ai, which
  already has rasterio/pyproj/shapely.
- **[PROPOSED]** Add two pern-ai endpoints in `app/atlas/api.py` (W4/W6
  coordination; pern-ai is outside the Node route restriction but the same
  "orchestrator integration" caution applies — the contract is specified
  here):
  - `POST /v1/atlas/raster/{obs_id}/zonal-stats` — load via existing
    `fetch_observation` + `resolve_storage_path`, generalize the mask/stats
    helper already used by `wapor_zonal_stats`, reproject the GeoJSON
    polygon into the raster CRS (the existing code at
    `agri_raster.py:136-155` shows the pattern), windowed read + mask.
  - `POST /v1/atlas/raster/{obs_id}/sample` — body
    `{"points":[{"lng":..,"lat":..}]}` (≤1,000); transform to raster CRS,
    use `rasterio.DatasetReader.index`/windowed `read`, return
    `{samples:[{lng,lat,value,nodata}], crs}`. This is the "server-side
    sample" path; it reads pixels, not tiles.
- The Node spatial route proxies these with `rasterIdGuard`, the same
  AbortController timeout pattern as `routes/atlas.js:135-149`, and maps
  upstream 422 geometry / 404 raster / 500 processing to the existing
  `{error, stage}` convention (`wapor.js:162-169`).
- For WaPOR/SoilGrids polygons, the existing `/api/wapor/...` and
  `/api/soil/...` routes already implement the full flow; the new spatial
  zonal endpoint should call the same service functions rather than fork the
  logic.

### 3.7 Optional capabilities endpoint

**[PROPOSED]** `GET /api/atlas/spatial/capabilities` →

```json
{ "postgis": false, "postgis_version": null,
  "engines": ["geo-math"], "raster_zonal": true, "raster_sample": true,
  "limits": { "points": 1000, "vertices": 20000, "buffer_max_m": 100000 },
  "crs": "EPSG:4326" }
```

Detection: a cached read-only `SELECT extversion FROM pg_extension WHERE
extname='postgis'` (never `CREATE`). This lets the Atlas2 frontend adapt
before issuing expensive requests.

---

## 4. AOI persistence — reuse saved investigations and watchlists

**No new table is required initially [PROPOSED].** The persistence substrate
already exists and is tenant/owner scoped.

### 4.1 What exists today (VERIFIED)

- `saved_investigations` (migration 0003:6-23): top-level columns
  `title, location_label, device_id, variable, period_start, period_end,
  status, notes` and **`parameters JSONB NOT NULL DEFAULT '{}'`**. Indexed by
  `(organization_id, owner_user_id, updated_at DESC)`.
- `POST/PUT /api/reports/investigations` (`routes/reports.js:318-335`) pass
  the body through `wf.normalizeInvestigation`, which accepts an arbitrary
  plain-object `parameters` (or JSON string) with **no schema on its contents**
  (`w7-workflows.js:36-42`) and persists it via `$n::jsonb`
  (`w7-workflows.js:118-133`). Reads return the full row including
  `parameters` (`SELECT *`, lines 106-115).
- All investigation routes require tenant scope (`wfScope`,
  `reports.js:274-279`); non-admins only see their own rows
  (`w7-workflows.js:112-116`). Delete is admin/supervisor only
  (`reports.js:337`).
- `environmental_watchlists` + `watchlist_items` (0003:25-49): item
  `item_type` already allows **`'location'`**
  (`w7-workflows.js:10`), with `item_ref`, `label`, and **`metadata JSONB`**
  (0003:44). Upsert is idempotent on `(watchlist_id,item_type,item_ref)`
  (`w7-workflows.js:164-168`).
- Live table counts are 0 for investigations/watchlist items
  **[VERIFIED]**, so evolving the JSON contract or adding a nullable column
  is zero-data-risk today.

### 4.2 Canonical AOI JSON inside `parameters`

**[PROPOSED]** One shape, used by Atlas2 workspace, Explorer deep links, and
the spatial endpoints:

```jsonc
// saved_investigations.parameters
{
  "aoi": {
    "version": "1.0",
    "kind": "polygon",                 // point | bbox | polygon | field
    "crs": "EPSG:4326",
    "label": "Cairo deployment region",
    "point":   { "lat": 30.0444, "lng": 31.2357 },   // kind=point
    "radius_km": 25,                                 // optional point radius
    "bbox": [31.0, 30.0, 31.4, 30.2],                // kind=bbox, minLng,minLat,maxLng,maxLat
    "geometry": { "type": "Polygon", "coordinates": [ … ] }, // kind=polygon (GeoJSON Geometry, not Feature)
    "field_id": "field-001",                         // kind=field (geometry resolved server-side)
    "source": "atlas2-workspace",
    "created_via": "draw|click|deep-link|field"
  },
  // …existing investigation parameters (variable, window, domains) unchanged
}
```

Rules **[PROPOSED]**:

- Store exactly one AOI per investigation under `parameters.aoi`; the
  existing top-level `location_label` stays as the human label.
- `kind:"field"` stores only `field_id`; the boundary is always resolved
  fresh from `agri_fields` (so edited field boundaries propagate; never
  duplicate the polygon into the investigation).
- For watchlists, store the same object in `watchlist_items.metadata.aoi`,
  with `item_type:"location"` and a stable `item_ref` (e.g.
  `aoi:<investigation_id>` or a client UUID). This makes a watched AOI a
  first-class watchlist item without a parallel AOI table.
- Explorer's existing URL contract (`?lat=&lng=&r=`, `?area=lat,lng,radius_km`,
  `r_deg`) remains the shareable deep-link form
  (`environmental-investigation.js:1305-1337`); saving converts it into the
  canonical `parameters.aoi`.

### 4.3 How spatial endpoints consume it

1. Client saves via the existing `POST /api/reports/investigations` — no new
   write path.
2. `POST /api/atlas/spatial/intersect` (or zonal) accepts
   `aoi_ref: { investigation_id }`; the route calls the existing owner-scoped
   `getInvestigation`, reads `row.parameters.aoi`, validates/normalizes it
   through `geo-math.js`, and resolves `field_id` when needed.
3. `GET /api/reports/investigations/:id` already returns `parameters`, so the
   Atlas2 workspace rehydrates the AOI with no new GET endpoint.
4. Validation today is permissive by design; **[PROPOSED]** the spatial
   service validates AOI on read and returns `400` for malformed geometry
   rather than trusting jsonb. If the orchestrator later adds write-time
   validation, it should be an additive check inside/alongside
   `normalizeInvestigation` that accepts the shape above.

### 4.4 When a real column/table becomes worthwhile

**[PROPOSED]** Do **not** create an `aois` table until at least one of these
is true: (a) cross-investigation spatial search ("all saved AOIs intersecting
this fire perimeter") is a product requirement; (b) AOIs need independent
sharing/versioning outside an investigation; (c) watchlist-driven alerting
needs GiST joins. At that point add the nullable `aoi_geom` column + trigger
in §2.3 (already designed, no data migration of the jsonb needed) and a GiST
partial index — still no new table. A dedicated `saved_aois` table would only
be justified by many-to-many reuse across investigations/watchlists.

---

## 5. Coordinate order, CRS, and measurement rules

### 5.1 Axis order and CRS — VERIFIED current state

- GeoJSON field boundaries are stored as **`[longitude, latitude]`** in
  EPSG:4326-compatible decimal degrees: the POST validator explicitly
  comments "GeoJSON: [lng, lat]" and checks `pt[1]` as lat / `pt[0]` as lng
  (`routes/agriculture.js:179-186`); live rows are `[31,30]…` = lng 31, lat 30
  **[VERIFIED]**.
- The bbox string contract is **`minLng,minLat,maxLng,maxLat`**
  (`environmental-evidence.js:68-80`; frontend `Explorer.tsx:47`).
- SQL columns are named `latitude`/`longitude` and stored as separate
  scalars; there is no declared CRS in the database (plain float8/numeric).
- Raster products carry their own CRS (test fixture metadata uses
  `EPSG:32636` **[VERIFIED in `clean-c-geospatial.test.js:32,48`]**); the
  raster service reprojects bounds to WGS84 for the API
  (`raster.py:216-230`).

### 5.2 Mandatory rules for new spatial code [PROPOSED]

1. **External API:** GeoJSON coordinates are always `[lng, lat]`
   (RFC 7946); bbox strings are always `minLng,minLat,maxLng,maxLat`.
   Internal scalar functions may take `(lat, lng)` to match existing
   `haversineKm({lat,lng})` call sites, but conversion happens at the
   boundary and is named explicitly.
2. **PostGIS constructors:** `ST_MakePoint(longitude, latitude)` — x first;
   `ST_SetSRID(..., 4326)`. Never `ST_MakePoint(lat, lng)`.
3. **Measurement is never in degrees.** Distances use either:
   - PostGIS `geography`: `ST_Distance(a::geography, b::geography)` (metres),
     `ST_DWithin(geog, geog, metres)`, `ST_Area(geom::geography)` (m²),
     `ST_Buffer(geom::geography, metres)`; or
   - app-side geodesic math: haversine R=6371 km (existing convention),
     spherical-excess area R=6,371,000 m (existing convention).
   Degree-space Euclidean distance/buffer is forbidden for metric answers.
4. **Bbox prefilters are coarse filters only.** The existing
   `111.32 km/degree` + `cos(lat)` approximation (`bboxAround`) is acceptable
   for candidate selection; radius membership uses haversine and polygon
   membership uses ray-casting/PostGIS. Label bbox-only results as such
   (the investigation service already tracks `bboxOnly` vs `inRadius`,
   `environmental-investigation.js:361-376`).
5. **Raster math reprojects first:** transform the 4326 query geometry into
   the raster CRS before masking/sampling (existing pattern in
   `agri_raster.py:136-155` and `tiles.py:56-60`). Report raster native
   resolution and CRS in zonal responses.
6. **node-postgres geometry handling:** without a type parser, `geometry`
   columns return EWKB hex strings. Spatial SELECTs must use
   `ST_AsGeoJSON(geom)` / `ST_AsText(geom)` (or register a pg type parser for
   OID 18432/geometry). Do not return raw geometry columns to JSON clients.
7. **Antimeridian and polar caveats:** `parseBbox` rejects inverted boxes, so
   cross-antimeridian extents (e.g. Fiji/Alaska) cannot be expressed as one
   bbox today **[VERIFIED behavior]**. For polygon AOI this is handled by
   GeoJSON geometry; for bbox-only queries, split into two boxes or use the
   intersect endpoint with a polygon. The deployment region (Cairo) does not
   hit this; it is a platform-level rule for global Atlas2 use. Web-Mercator
   tile math already clamps latitude (~±85.05°) in `tiles.py:16-23`.
8. **Coordinate precision:** 4-decimal bbox serialization on the frontend
   (~11 m) is a display/query convenience, not a measurement precision
   claim; persisted coordinates retain full float precision. Do not round
   stored coordinates.

---

## 6. Detailed top 3 backend gaps

### Gap 1 — No spatial data layer: no extension, no indexes, full-scan geometry

- **Evidence:** PostGIS binaries absent and extension not installed
  (§1.6); zero coordinate indexes on `external_readings`; EXPLAIN shows Seq
  Scans; `fieldsAtPoint` loads all polygons and ray-casts in Node;
  `agri_fields.boundary_geojson` has no GIN.
- **Impact:** Current 1,933-row/2-field scale is fine (sub-10 ms scans), but
  global ingestion (eight providers, station registry rollout, device
  telemetry) will turn every map pan/AOI query into growing sequential work,
  and polygon tests are O(fields × vertices) in the event loop.
- **Remediation:** Phase A btree indexes now (no privilege risk); provision
  PostGIS and apply Phase B generated columns + GiST; route exact spatial
  predicates through PostGIS when `engine=postgis`, geo-math fallback
  otherwise.

### Gap 2 — No spatial service/API and fragmented, duplicated geo logic

- **Evidence:** No `/api/atlas/spatial/*` routes; bbox parsing exists in
  `environmental-evidence.js` and is reused by analytics, but radius/PIP/area
  math is privately implemented in `environmental-investigation.js` and
  `routes/agriculture.js`; a second bbox convention lives in
  `devices/locations/bounds`; the frontend independently implements
  `bboxForAoi`/`bboxOf`/overlap. Atlas rasters have no numeric sample/zonal
  endpoint (only colorized PNGs and whole-raster stats), while zonal stats
  already exist for WaPOR/SoilGrids.
- **Impact:** Atlas2's intersect/buffer/PIP/zonal UX would otherwise each
  invent slightly different geometry semantics (boundary handling, radius
  model, coordinate order), and zonal-on-NDVI would be tempted to decode
  colorized tiles (incorrect numbers).
- **Remediation:** Ship the §3 contract and the shared pure `geo-math.js`
  module (Appendix A); keep all SQL geometry in one service; add the two
  pern-ai raster endpoints and reuse the existing rasterio mask helper.

### Gap 3 — AOIs are unvalidated schemaless jsonb with no spatial index, and environments diverge

- **Evidence:** `saved_investigations.parameters`/`watchlist_items.metadata`
  are jsonb with no AOI schema and 0 rows today; no geometry column or index;
  dev PG 16.9 native without PostGIS vs k8s `postgres:15-alpine` without
  PostGIS; the `pern` migration role is non-superuser while `CREATE
  EXTENSION postgis` needs elevated privileges.
- **Impact:** AOI save/reload works, but cross-investigation spatial queries
  and map-driven watchlists are impossible; the first environment that
  installs PostGIS can drift from the migration/checksum process; and an
  unconditional extension migration would break `npm run migrate` on
  unprovisioned machines.
- **Remediation:** Adopt the canonical `parameters.aoi` shape (§4.2),
  validate on read, keep jsonb as source of truth, add the optional
  trigger-maintained `aoi_geom` + GiST when spatial saved-AOI search ships,
  and align the PostGIS image/provisioning with the orchestrator before
  enabling Phase B.

---

## Appendix A — Proposed `services/geo-math.js` module contract (W6, not yet created)

Pure CommonJS, no PostGIS dependency, no I/O (so it is unit-testable and safe
for the existing vitest suite). **[PROPOSED]** It should consolidate, not
fork, the verified existing formulas:

```js
// Coordinates at module boundary: { lat, lng } for scalar helpers;
// GeoJSON [lng, lat] arrays for geometry helpers.
module.exports = {
  // constants
  EARTH_RADIUS_KM: 6371, EARTH_RADIUS_M: 6371000, KM_PER_DEGREE: 111.32,

  // validation / normalization (reuse semantics of data-normalizer + parseBbox)
  validatePoint(lat, lng),                 // -> {lat,lng} or throw status=400
  parseBbox(raw),                          // re-export evidence.parseBbox (single implementation)
  normalizeBboxInput(v),                   // string | [4] | {minLat,...} -> canonical object
  validateGeoJsonGeometry(geom, opts),     // type allowlist, finite coords, range, closed rings, vertex cap
  unwrapGeoJson(input),                    // Geometry | Feature | FeatureCollection -> Geometry(s)

  // geodesic measurement (extracted from environmental-investigation/agriculture)
  haversineKm(a, b),
  haversineM(a, b),
  destinationPoint(lat, lng, bearingDeg, distanceM),
  bboxAround(lat, lng, radiusKm),
  polygonAreaM2(coords),                   // spherical excess (agriculture.js:194-208)
  bufferCircle(lat, lng, radiusM, segments = 48), // GeoJSON Polygon geodesic circle

  // predicates (extracted from environmental-investigation pointInRing/pointInGeometry)
  pointInRing(ring, lng, lat),
  pointInGeometry(geom, lng, lat),         // Polygon/MultiPolygon + holes; Feature unwrap
  pointOnBoundary(geom, lng, lat, toleranceM?),
  bboxIntersects(a, b),                    // rectangle overlap
  geometryBBox(geom),                      // [minLng,minLat,maxLng,maxLat] (mirror frontend bboxOf)

  // collections
  classifyPointAgainstGeometry(point, geom), // 'inside'|'boundary'|'outside'
  filterPointsInGeometry(points, geom),
};
```

Test file `__tests__/atlas2-geo-math.test.js` should lock: coordinate order
(`[lng,lat]`), the known Cairo box, hole exclusion, closed-ring validation,
Null Island rejection, haversine against a known distance (e.g. Cairo–Alex
~180 km class), the spherical area formula against its known output for the
stored Cairo box (10,702.4077 ha — see note below), and geodesic circle
closure.

> Area sanity check **[VERIFIED by recomputation 2026-12-31]**: the two
> stored polygons are identical `0.1° × 0.1°` boxes near Cairo
> (`31.0–31.1, 30.0–30.1`). At lat ~30.05 that is ~11.11 km (lat) × 9.64 km
> (lng) ≈ 107 km² ≈ **10,700 ha** — not 1,070 ha. The route's
> spherical-excess formula (`agriculture.js:194-208`, R = 6,371,000 m)
> computes **10,702.4077 ha** for these exact coordinates, which matches
> `agri_fields.area_hectares` for `field-test-002` (10,702.4077) exactly.
> `field-001` stores 10,727.5818 ha for the **same** polygon (~0.24% larger;
> likely a seed/legacy direct insert — the POST upsert recomputes area
> server-side). Tests should assert the formula's actual output and, after
> Phase B, `ST_Area(geom::geography)`, and must not assume the two stored
> area values are identical or silently rewrite the legacy row.

## Appendix B — Evidence index

- Routes: `pern-backend/routes/atlas.js`, `routes/environmental.js`,
  `routes/environmental-analytics.js`, `routes/reports.js`,
  `routes/devices.js`, `routes/agriculture.js`, `routes/soil.js`,
  `routes/wapor.js`.
- Services: `services/environmental-evidence.js`,
  `services/environmental-investigation.js`,
  `services/environmental-analytics.js`,
  `services/environmental-interpretation.js`, `services/w7-workflows.js`,
  `services/map-layer-registry.js`, `services/data-normalizer.js`.
- Middleware/config: `server.js`, `auth.js`, `middleware/api-auth-gate.js`,
  `middleware/rate-limiter.js`, `middleware/csrf.js`, `models/connection.js`,
  `scripts/migrate.js`, `.env`.
- Migrations: `database/migrations/0001_baseline.sql`,
  `0003_w7_saved_investigations_watchlists.sql`,
  `0004_station_registry.sql`, `0005_registry_lifecycle.sql`;
  `database/schema/README.md`.
- Python sidecar: `pern-ai/app/atlas/api.py`, `app/atlas/raster.py`,
  `app/atlas/tiles.py`, `app/ml/agri_raster.py`, `app/main.py`,
  `requirements.txt`, `Dockerfile`.
- Frontend contract reference: `pern-frontend/src/pages/Explorer.tsx`,
  `pern-frontend/src/pages/EnvironmentalAtlas.tsx`.
- Infra: `k8s/infrastructure.yaml`, `pern-backend/Dockerfile`.
- Live probes: read-only `pg` queries (version, `pg_extension`,
  `pg_available_extensions`, `pg_indexes`, counts, EXPLAIN) executed from a
  temp-dir script outside the repo; no repository files added by probing.
