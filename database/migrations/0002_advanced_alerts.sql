-- 0002: Advanced alert engine persistence
--
-- These objects were originally created lazily at runtime by the alert
-- model/engine in the inherited code. Captured here so a fresh database is
-- reproducible from migrations alone. Idempotent by design.

-- Alert history: resolution lifecycle, deduplication and tenant stamping.
ALTER TABLE public.alert_history ADD COLUMN IF NOT EXISTS dedup_key VARCHAR(255);
ALTER TABLE public.alert_history ADD COLUMN IF NOT EXISTS resolved BOOLEAN DEFAULT false;
ALTER TABLE public.alert_history ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMP WITHOUT TIME ZONE;
ALTER TABLE public.alert_history ADD COLUMN IF NOT EXISTS resolved_by VARCHAR(100);
ALTER TABLE public.alert_history ADD COLUMN IF NOT EXISTS organization_id VARCHAR(100);

CREATE INDEX IF NOT EXISTS idx_alert_history_dedup ON public.alert_history USING btree (dedup_key, resolved);
CREATE INDEX IF NOT EXISTS idx_alert_history_org ON public.alert_history USING btree (organization_id, triggered_at DESC);

-- Advanced alert rule execution log.
CREATE TABLE IF NOT EXISTS public.advanced_alert_rule_logs (
    id INTEGER NOT NULL,
    rule_id VARCHAR(50),
    organization_id VARCHAR(100),
    device_id VARCHAR(100),
    triggered BOOLEAN DEFAULT false,
    deduplicated BOOLEAN DEFAULT false,
    alert_history_id INTEGER,
    condition_results JSONB DEFAULT '[]'::jsonb,
    error TEXT,
    evaluated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT now()
);

CREATE SEQUENCE IF NOT EXISTS public.advanced_alert_rule_logs_id_seq
    AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;

ALTER SEQUENCE public.advanced_alert_rule_logs_id_seq OWNED BY public.advanced_alert_rule_logs.id;
ALTER TABLE public.advanced_alert_rule_logs ALTER COLUMN id SET DEFAULT nextval('public.advanced_alert_rule_logs_id_seq'::regclass);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'advanced_alert_rule_logs_pkey'
          AND conrelid = 'public.advanced_alert_rule_logs'::regclass
    ) THEN
        ALTER TABLE public.advanced_alert_rule_logs
            ADD CONSTRAINT advanced_alert_rule_logs_pkey PRIMARY KEY (id);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_aar_logs_rule
    ON public.advanced_alert_rule_logs USING btree (rule_id, evaluated_at DESC);

-- Migration ledger checksum column (used by scripts/migrate.js).
ALTER TABLE public.schema_migrations ADD COLUMN IF NOT EXISTS checksum VARCHAR(64);
