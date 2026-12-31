-- 0003: W7 saved investigations + environmental watchlists (additive, backwards-compatible)
-- Saved investigations: a named, reopenable record of location/device + variable + period + notes,
-- scoped to an organization and an owner user. Watchlists group monitored locations/stations/variables.
-- No existing table/column is altered or dropped.

CREATE TABLE IF NOT EXISTS public.saved_investigations (
    id SERIAL PRIMARY KEY,
    organization_id VARCHAR(100) NOT NULL,
    owner_user_id VARCHAR(200) NOT NULL,
    title VARCHAR(300) NOT NULL,
    location_label VARCHAR(300),
    device_id VARCHAR(200),
    variable VARCHAR(100),
    period_start TIMESTAMPTZ,
    period_end TIMESTAMPTZ,
    status VARCHAR(30) NOT NULL DEFAULT 'open',
    notes TEXT,
    parameters JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_saved_investigations_org_owner
    ON public.saved_investigations (organization_id, owner_user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.environmental_watchlists (
    id SERIAL PRIMARY KEY,
    organization_id VARCHAR(100) NOT NULL,
    owner_user_id VARCHAR(200) NOT NULL,
    name VARCHAR(300) NOT NULL,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_watchlists_org_owner
    ON public.environmental_watchlists (organization_id, owner_user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.watchlist_items (
    id SERIAL PRIMARY KEY,
    watchlist_id INTEGER NOT NULL REFERENCES public.environmental_watchlists(id) ON DELETE CASCADE,
    organization_id VARCHAR(100) NOT NULL,
    item_type VARCHAR(30) NOT NULL,
    item_ref VARCHAR(300) NOT NULL,
    label VARCHAR(300),
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_watchlist_item UNIQUE (watchlist_id, item_type, item_ref)
);
CREATE INDEX IF NOT EXISTS idx_watchlist_items_list
    ON public.watchlist_items (watchlist_id, created_at ASC);

-- Migration ledger checksum column (already added by 0002; harmless if present).
ALTER TABLE public.schema_migrations ADD COLUMN IF NOT EXISTS checksum VARCHAR(64);
