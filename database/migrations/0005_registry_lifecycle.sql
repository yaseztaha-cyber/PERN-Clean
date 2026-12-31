-- 0005: Unified model_registry lifecycle identity + status guard (Stage 4 W1)
--
-- Scope: the MINIMAL additive schema changes required by the reconciled
-- lifecycle in docs/phase11/stage4/registry/REGISTRY_RECONCILIATION.md and
-- docs/phase11/architecture/MULTI_MODEL_SERVING_ARCHITECTURE.md §2.2–§2.4/§5.
--
-- Why this migration exists (gaps verified against 0001_baseline.sql):
--   * model_registry has NO stable model identity column. Every
--     research-engine registerModel() INSERT mints a new random id and
--     version defaults to 1 (0001:1183,1179; research-engine.js:665,673,694),
--     so multiple versions of one logical model cannot be grouped or uniquely
--     constrained, and the required identity model (model_key + version)
--     cannot be represented.
--   * No UNIQUE(model_key, version) and no at-most-one-champion-per-model
--     index existed; research-engine champion demotion is scoped to
--     target_variable (research-engine.js:888-892), which would demote sibling
--     models sharing a target.
--   * status VARCHAR(30) (0001:1187) had NO CHECK constraint, allowing two
--     incompatible vocabularies to be written: research-engine
--     candidate/champion/retired vs the W4 seven-state enum.
--
-- This file is intentionally NARROW. It does NOT create model_portfolio,
-- model_registry_events, model_prediction_log or model_drift_snapshots
-- (architecture §2.4b/c), and it does NOT add the artifact checksum / feature
-- schema / serving columns (architecture §2.4a). Those arrive with the full
-- serving-registry migration; the W1 service reads such columns
-- opportunistically and works without them.
--
-- Safety / preservation:
--   * Every change is additive and idempotent (IF NOT EXISTS / guarded DO).
--   * model_key is nullable, then backfilled from id, so pre-existing rows are
--     preserved and become their own single-version key. The only UPDATE is
--     that identity backfill; no row is deleted, rewritten status-wise, or
--     dropped.
--   * The status CHECK deliberately permits BOTH vocabularies (canonical +
--     legacy candidate/champion) as a transition-period union, and is added
--     NOT VALID so any pre-existing unrecognized value is preserved (new and
--     updated rows are still guarded). A future migration tightens it to
--     canonical-only after the research-engine writer is reconciled.
--   * New research-engine INSERTs do not set model_key, so they leave it NULL.
--     PostgreSQL treats NULL keys as distinct in unique indexes, which keeps
--     the legacy writer (including its target-scoped champion behavior)
--     working unchanged until it is migrated to model_key.

-- 1. Stable identity -------------------------------------------------------

ALTER TABLE public.model_registry
    ADD COLUMN IF NOT EXISTS model_key VARCHAR(100);

-- Backfill identity for pre-existing rows (architecture §2.4a). Idempotent:
-- only NULL keys are touched, so keys assigned by newer code are never
-- rewritten and existing rows are preserved.
UPDATE public.model_registry
   SET model_key = id
 WHERE model_key IS NULL;

-- 2. Version sequence + champion-pointer integrity -------------------------

-- One integer version sequence per stable model identity.
CREATE UNIQUE INDEX IF NOT EXISTS uq_model_registry_key_version
    ON public.model_registry (model_key, version);

-- Registry detail / list-by-key access path.
CREATE INDEX IF NOT EXISTS idx_model_registry_key_status
    ON public.model_registry (model_key, status, champion);

-- At most one champion pointer per model_key (architecture §2.2/§5.1).
-- NULL model_key rows (unreconciled legacy writer) are exempt because
-- PostgreSQL unique indexes consider NULLs distinct.
CREATE UNIQUE INDEX IF NOT EXISTS uq_model_registry_one_champion
    ON public.model_registry (model_key)
    WHERE champion = true;

-- 3. Status vocabulary guard (union during the two-writer transition) -------

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
          FROM pg_constraint c
         WHERE c.conname = 'chk_model_registry_status_lifecycle'
           AND c.conrelid = 'public.model_registry'::regclass
    ) THEN
        ALTER TABLE public.model_registry
            ADD CONSTRAINT chk_model_registry_status_lifecycle
            CHECK (status IN (
                -- Canonical lifecycle (architecture §2.3)
                'research',
                'experimental',
                'validated_pending_deployment',
                'canary',
                'deployed',
                'degraded',
                'retired',
                'rejected',
                -- W4 read-side fallback
                'unknown',
                -- Legacy research-engine vocabulary (research-engine.js)
                'candidate',
                'champion'
            )) NOT VALID;
    END IF;
END $$;
