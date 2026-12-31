-- 0004: Canonical station registry (Stage 2 W5, additive only)
-- Gap proven 2026-12-30 against pern_clean_dev information_schema + 0001 baseline:
--   external_readings carries only free-text station_id/station_name (mostly NULL,
--   grid/model rows), virtual_sensors is a (source_type, grid_cell) pin registry,
--   and global_data_sources is a provider registry. None provides a canonical
--   station identity keyed by (provider, provider_station_id), coordinate
--   provenance, or identity-resolution candidates.
-- This migration ONLY creates new tables + indexes and seeds documented variable
-- mappings. It alters/drops nothing. It never merges stations: candidate rows are
-- review-time suggestions (review_status='unreviewed', approved_by/at NULL).
-- Coordinates may be NULL (coord_provenance='missing'); nothing is invented here.

CREATE TABLE IF NOT EXISTS public.environmental_stations (
    canonical_station_id SERIAL PRIMARY KEY,
    provider VARCHAR(100) NOT NULL,
    provider_station_id VARCHAR(200) NOT NULL,
    organization_id VARCHAR(100) NOT NULL DEFAULT 'default',
    name VARCHAR(300),
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    coord_provenance VARCHAR(40) NOT NULL DEFAULT 'missing',
    elevation DOUBLE PRECISION,
    quality_class VARCHAR(40) NOT NULL DEFAULT 'unknown',
    calibration_evidence TEXT,
    status VARCHAR(30) NOT NULL DEFAULT 'active',
    first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
    attribution TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_environmental_stations_provider_station UNIQUE (provider, provider_station_id),
    CONSTRAINT chk_stations_lat_range CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90)),
    CONSTRAINT chk_stations_lon_range CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180)),
    CONSTRAINT chk_stations_coords_pair CHECK ((latitude IS NULL AND longitude IS NULL) OR (latitude IS NOT NULL AND longitude IS NOT NULL)),
    CONSTRAINT chk_stations_coord_provenance CHECK (coord_provenance IN ('provider_reported','provider_station_registry','manual_survey','derived_geocode','missing','unknown')),
    CONSTRAINT chk_stations_quality_class CHECK (quality_class IN ('reference','regulatory','low_cost_citizen','sensor_community','grid_product','unknown')),
    CONSTRAINT chk_stations_status CHECK (status IN ('active','inactive','retired'))
);
CREATE INDEX IF NOT EXISTS idx_stations_provider ON public.environmental_stations (provider, status);
CREATE INDEX IF NOT EXISTS idx_stations_org ON public.environmental_stations (organization_id, status);
CREATE INDEX IF NOT EXISTS idx_stations_coords ON public.environmental_stations (latitude, longitude) WHERE latitude IS NOT NULL;

-- Identity-resolution CANDIDATES only. A row here is NOT a confirmed merge:
-- review_status starts 'unreviewed' with approved_by/approved_at NULL, station_a
-- is always the smaller canonical id (enforced), and no code in this wave merges.
CREATE TABLE IF NOT EXISTS public.station_identity_candidates (
    id SERIAL PRIMARY KEY,
    station_a_id INTEGER NOT NULL REFERENCES public.environmental_stations(canonical_station_id) ON DELETE CASCADE,
    station_b_id INTEGER NOT NULL REFERENCES public.environmental_stations(canonical_station_id) ON DELETE CASCADE,
    distance_km DOUBLE PRECISION,
    rationale TEXT NOT NULL,
    confidence NUMERIC(5,4),
    review_status VARCHAR(30) NOT NULL DEFAULT 'unreviewed',
    approved_by VARCHAR(200),
    approved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_station_identity_pair UNIQUE (station_a_id, station_b_id),
    CONSTRAINT chk_station_identity_order CHECK (station_a_id < station_b_id),
    CONSTRAINT chk_station_identity_confidence CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
    CONSTRAINT chk_station_identity_review_status CHECK (review_status IN ('unreviewed','approved','rejected'))
);
CREATE INDEX IF NOT EXISTS idx_station_identity_review ON public.station_identity_candidates (review_status, confidence DESC);

-- Canonical variable mapping registry. Stores the MAPPING only; observations keep
-- their original value/unit (see pern-backend/services/station-registry.js, whose
-- code constants mirror these rows). provider='*' means any provider. Conversions
-- are limited to those validated in pern-backend/lib/units.js (ug/m3 spellings,
-- mg/m3<->ug/m3, ppb<->ug/m3 molar at 25C/24.45 L/mol for gases, ppm<->ppb,
-- m/s<->km/h); unsupported pairs are recorded as conversion_kind='none_documented'
-- and callers must preserve the original value+unit.
CREATE TABLE IF NOT EXISTS public.station_variable_mappings (
    id SERIAL PRIMARY KEY,
    provider VARCHAR(100) NOT NULL DEFAULT '*',
    provider_variable VARCHAR(100) NOT NULL,
    canonical_variable VARCHAR(100) NOT NULL,
    provider_unit VARCHAR(50),
    canonical_unit VARCHAR(50) NOT NULL,
    conversion_kind VARCHAR(40) NOT NULL,
    conversion_note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_station_variable_mapping UNIQUE (provider, provider_variable, provider_unit)
);

INSERT INTO public.station_variable_mappings (provider, provider_variable, canonical_variable, provider_unit, canonical_unit, conversion_kind, conversion_note) VALUES
  ('*','pm25','pm25','ug/m3','ug/m3','identity','Canonical unit per lib/units.js CANONICAL_UNITS'),
  ('*','pm25','pm25','mg/m3','ug/m3','scale','x1000, lib/units.js convertValue'),
  ('*','pm10','pm10','ug/m3','ug/m3','identity','Canonical unit per lib/units.js'),
  ('*','pm10','pm10','mg/m3','ug/m3','scale','x1000, lib/units.js convertValue'),
  ('*','no2','no2','ppb','ppb','identity','Canonical unit per lib/units.js'),
  ('*','no2','no2','ug/m3','ppb','molar_ppb_ugm3','Molar conversion 25C / 24.45 L/mol, lib/units.js'),
  ('*','o3','o3','ppb','ppb','identity','Canonical unit per lib/units.js'),
  ('*','o3','o3','ug/m3','ppb','molar_ppb_ugm3','Molar conversion 25C / 24.45 L/mol, lib/units.js'),
  ('*','co','co','ppb','ppb','identity','Canonical unit per lib/units.js'),
  ('*','co','co','ppm','ppb','scale','x1000 ppm->ppb, lib/units.js'),
  ('*','so2','so2','ppb','ppb','identity','Canonical unit per lib/units.js'),
  ('*','so2','so2','ug/m3','ppb','molar_ppb_ugm3','Molar conversion 25C / 24.45 L/mol, lib/units.js'),
  ('*','temperature','temperature','C','C','identity','Canonical unit per lib/units.js'),
  ('*','temperature','temperature','F','C','none_documented','No validated F->C conversion in lib/units.js; preserve original value+unit'),
  ('*','humidity','humidity','%','%','identity','Canonical unit per lib/units.js'),
  ('*','wind_speed','wind_speed','m/s','m/s','identity','Canonical unit per lib/units.js'),
  ('*','wind_speed','wind_speed','km/h','m/s','scale','/3.6, lib/units.js convertValue'),
  ('*','wind_direction','wind_direction','deg','deg','identity','Degrees, 0-360 direction convention; no angular conversion in lib/units.js'),
  ('*','wind_direction','wind_direction','rad','deg','none_documented','No validated rad->deg conversion in lib/units.js; preserve original value+unit')
ON CONFLICT (provider, provider_variable, provider_unit) DO NOTHING;

ALTER TABLE public.schema_migrations ADD COLUMN IF NOT EXISTS checksum VARCHAR(64);
