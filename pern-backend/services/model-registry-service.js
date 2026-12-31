'use strict';

const crypto = require('crypto');

// ============================================================================
// P11 Stage 4 W1 — Unified model registry lifecycle
//
// Single authoritative state machine for model_registry.status. It reconciles
// the two writers documented in
// docs/phase11/stage4/registry/REGISTRY_RECONCILIATION.md:
//
//   A. services/research-engine.js legacy vocabulary:
//        candidate -> champion -> retired   (register/promote/demote)
//   B. this service's original W4 seven-state vocabulary.
//
// Authoritative happy path (architecture §2.3):
//
//   research -> experimental -> validated_pending_deployment -> canary
//           -> deployed <-> degraded -> retired / rejected
//
// `unknown` is a read-side fallback for unrecognized DB values and is never
// written by new code. Legacy tokens are accepted on READ and as transition
// inputs (normalized before the guard runs); all new writes use canonical
// tokens. The legacy research-engine writer itself is intentionally NOT
// rewritten in W1 — researchEngineAdapter below is the mapping seam a future
// stage wires in. Nothing here is mounted in server.js/routes.
// ============================================================================

// Original W4 seven states, order preserved (the W4 test asserts containment).
// W1 appends the two states architecture §2.3 adds: canary, retired.
const DEPLOYMENT_STATUSES = Object.freeze([
  'research', 'experimental', 'validated_pending_deployment', 'deployed',
  'degraded', 'rejected', 'unknown',
  'canary', 'retired',
]);

// The eight writable lifecycle states (unknown is a read-only fallback).
const LIFECYCLE_STATUSES = Object.freeze([
  'research',
  'experimental',
  'validated_pending_deployment',
  'canary',
  'deployed',
  'degraded',
  'retired',
  'rejected',
]);

const UNKNOWN_STATUS = 'unknown';

// research-engine.js + model_lab vocabulary -> canonical lifecycle.
// `retired` is spelled identically in both machines. `validated`/`production`
// are model_lab.py states (a different registry today) mapped for the future
// bundle-sync stage; they are not currently written to model_registry.
const LEGACY_STATUS_MAP = Object.freeze({
  candidate: 'experimental', // headline key-decision mapping; context can downgrade to research
  champion: 'deployed',
  retired: 'retired',
  // model_lab.py states (a different registry today) mapped for future sync.
  // NOTE: research-engine experiment statuses such as 'created' are NOT model
  // registry statuses and intentionally normalize to 'unknown' rather than
  // being aliased here.
  validated: 'validated_pending_deployment',
  production: 'deployed',
});

// Legacy tokens the live research-engine writer can put in the DB column.
const LEGACY_DB_STATUSES = Object.freeze(['candidate', 'champion', 'retired']);

// Canonical transition table — architecture MULTI_MODEL_SERVING §2.3, with
// the W4 edges preserved (including validated_pending_deployment -> deployed,
// asserted by the W4 test). W1 adds canary/retired edges, the experimental ->
// research rework edge, and degraded -> rejected.
//
// retired -> deployed is present in this RAW edge table because architecture
// §2.3 lists it as the "explicit rollback re-activation" edge and the
// authoritative chain ends at retired/rejected for ordinary moves. The
// higher-level evaluateTransition() guard therefore treats that one edge as
// rollback-only: it is denied unless called with { allowRollbackReactivation }
// (the audited rollback operation planRollback/rollbackChampion owns the real
// pointer swap with same-key, checksum, transaction and audit gates).
const VALID_TRANSITIONS = Object.freeze({
  research: ['experimental', 'rejected'],
  experimental: ['validated_pending_deployment', 'rejected', 'research'],
  validated_pending_deployment: ['canary', 'deployed', 'rejected'],
  canary: ['deployed', 'rejected', 'retired'],
  deployed: ['degraded', 'retired'],
  degraded: ['deployed', 'retired', 'rejected'],
  retired: ['deployed'], // architecture edge; rollback-only at the guard layer
  rejected: ['research'],
  // W4 read-side recovery edge for rows already carrying the fallback token.
  unknown: ['research', 'experimental'],
});

// States from which a prior version may be re-activated by rollback (§5.2).
const ROLLBACKABLE_STATUSES = Object.freeze(['retired', 'deployed']);

class RegistryLifecycleError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = 'RegistryLifecycleError';
    this.code = code;
    if (details) this.details = details;
  }
}

// Exact W4 primitive: is this canonical edge in the table? Kept byte-for-byte
// compatible. Use normalizeStatus() first when inputs may be legacy tokens.
function canTransition(from, to) {
  const allowed = VALID_TRANSITIONS[from];
  return Array.isArray(allowed) && allowed.includes(to);
}

function isKnownStatusToken(raw) {
  if (typeof raw !== 'string') return false;
  const token = raw.trim();
  if (!token) return false;
  return DEPLOYMENT_STATUSES.includes(token)
    || Object.prototype.hasOwnProperty.call(LEGACY_STATUS_MAP, token);
}

// Decide where a legacy `candidate` row belongs given what we know about its
// artifact. Architecture §2.3: candidate -> experimental when a (verified)
// artifact exists, else research; the headline key-decision table
// (architecture line 87) maps candidate -> experimental.
//
// Reconciliation of the two statements:
//   * normalizeStatus('candidate') with NO context applies the headline
//     default -> experimental (the common static mapping call);
//   * when a row/context object IS supplied, the artifact rule is applied to
//     it: explicit hasArtifact/hasVerifiedArtifact flags win, otherwise a
//     pointer/hash field confirms an artifact, and a context with no artifact
//     evidence (e.g. {}) resolves to research.
// Checksum *verification* is a promotion/rollback gate, not normalization.
function resolveCandidateStatus(context) {
  if (!context) return 'experimental';
  if (typeof context.hasVerifiedArtifact === 'boolean') {
    return context.hasVerifiedArtifact ? 'experimental' : 'research';
  }
  if (typeof context.hasArtifact === 'boolean') {
    return context.hasArtifact ? 'experimental' : 'research';
  }
  const hasPointer = !!(context.artifact_path || context.artifact_sha256
    || context.bundle_uri || context.bundle_manifest_sha256);
  return hasPointer ? 'experimental' : 'research';
}

// Accepts canonical, W4-unknown, and legacy statuses; always returns a
// canonical token (or 'unknown' for unrecognizable values). `context` may be a
// registry row or { hasArtifact | hasVerifiedArtifact } and only affects the
// candidate mapping.
function normalizeStatus(rawStatus, context = null) {
  if (rawStatus === null || rawStatus === undefined || rawStatus === '') {
    return UNKNOWN_STATUS;
  }
  const raw = String(rawStatus).trim();
  if (!raw) return UNKNOWN_STATUS;
  if (DEPLOYMENT_STATUSES.includes(raw)) return raw;

  if (Object.prototype.hasOwnProperty.call(LEGACY_STATUS_MAP, raw)) {
    if (raw === 'candidate') return resolveCandidateStatus(context);
    return LEGACY_STATUS_MAP[raw];
  }
  return UNKNOWN_STATUS;
}

function modelKeyOf(row) {
  if (!row || typeof row !== 'object') return null;
  return row.model_key ?? row.modelKey ?? null;
}

// Pure lifecycle guard: normalizes both endpoints, rejects unknown target
// states and missing edges. Does NOT run promotion criteria — first-promotion
// criteria live in evaluatePromotionCriteria/assertPromotionAllowed so the
// state-machine guard and the evidence gate stay independently testable.
//
// options.allowRollbackReactivation opens the otherwise rollback-only
// retired -> deployed edge for the audited rollback operation.
function evaluateTransition(fromRaw, toRaw, record = null, options = {}) {
  const from = normalizeStatus(fromRaw, record || undefined);
  const to = normalizeStatus(toRaw);

  if (!LIFECYCLE_STATUSES.includes(to)) {
    return {
      allowed: false,
      code: 'UNKNOWN_TARGET_STATUS',
      from,
      to,
      reasons: [`'${toRaw}' is not a writable lifecycle status`],
    };
  }
  if (!canTransition(from, to)) {
    return {
      allowed: false,
      code: 'INVALID_TRANSITION',
      from,
      to,
      reasons: [`no lifecycle edge ${from} -> ${to}`],
    };
  }
  if (from === 'retired' && to === 'deployed'
      && options.allowRollbackReactivation !== true) {
    return {
      allowed: false,
      code: 'ROLLBACK_REACTIVATION_REQUIRED',
      from,
      to,
      reasons: ['retired -> deployed is only allowed through the audited rollback operation'],
    };
  }
  return { allowed: true, code: null, from, to, reasons: [] };
}

function assertTransitionAllowed(fromRaw, toRaw, record = null, options = {}) {
  const decision = evaluateTransition(fromRaw, toRaw, record, options);
  if (!decision.allowed) {
    throw new RegistryLifecycleError(
      decision.code,
      `invalid transition ${decision.from} -> ${decision.to}`,
      decision,
    );
  }
  return decision;
}

// W4 promotion criteria, unchanged (messages and checks are part of the
// p11-w4-registry-estimate contract).
function evaluatePromotionCriteria(record) {
  const reasons = [];
  const checks = {
    hasTarget: !!record?.target_variable,
    hasVersion: Number.isInteger(record?.version) && record.version > 0,
    hasArtifact: !!record?.artifact_path,
    hasDatasetHash: !!record?.training_dataset_hash,
    hasMetrics: !!record?.metrics && typeof record.metrics === 'object',
    validatedStatus: record?.status === 'validated_pending_deployment',
    notChampion: record?.champion !== true,
  };
  if (!checks.hasTarget) reasons.push('missing target_variable');
  if (!checks.hasVersion) reasons.push('invalid version');
  if (!checks.hasArtifact) reasons.push('missing artifact_path');
  if (!checks.hasDatasetHash) reasons.push('missing training_dataset_hash');
  if (!checks.hasMetrics) reasons.push('missing metrics');
  if (!checks.validatedStatus) reasons.push('status must be validated_pending_deployment');
  if (!checks.notChampion) reasons.push('record is already champion');
  return { eligible: reasons.length === 0, reasons, checks };
}

// Combined edge + evidence guard for first-time promotion into deployed.
// This is the explicit answer to "no experimental -> deployed without
// criteria": experimental has no edge to deployed, and the only criteria-
// backed promotion path starts at validated_pending_deployment. Rollback
// re-activation (retired -> deployed) uses planRollback instead.
function assertPromotionAllowed(record, targetStatus = 'deployed') {
  if (!record || typeof record !== 'object') {
    throw new Error('model record required for promotion');
  }
  const from = normalizeStatus(record.status, record);
  const edge = evaluateTransition(from, targetStatus, record);
  if (!edge.allowed) {
    throw new RegistryLifecycleError(
      edge.code,
      `invalid transition ${edge.from} -> ${edge.to}`,
      edge,
    );
  }
  // Evaluate criteria against the normalized status so a legacy row cannot
  // satisfy the gate merely by carrying the old literal.
  const criteria = evaluatePromotionCriteria({ ...record, status: from });
  if (!criteria.eligible) {
    throw new RegistryLifecycleError(
      'PROMOTION_CRITERIA_FAILED',
      `promotion criteria not met: ${criteria.reasons.join(', ')}`,
      { criteria },
    );
  }
  return { allowed: true, from, to: targetStatus, criteria };
}

// Per-model_key version allocation helper (architecture §2.2/§5.1):
// integer sequence starting at 1, independent for every model_key.
function computeNextVersion(existingVersions = []) {
  const max = (existingVersions || []).reduce((acc, value) => {
    const n = Number(value && typeof value === 'object' ? value.version : value);
    return Number.isInteger(n) && n > acc ? n : acc;
  }, 0);
  return max + 1;
}

// Pure rollback pointer planner (architecture §5.2). Rollback is a
// status + champion-pointer operation, never an artifact rebuild. Returns the
// ordered UPDATE set and the two audit events (same request_id) the future
// model_registry_events table will persist.
function planRollback(input = {}) {
  const current = input.current || null;
  const target = input.target || null;
  const reason = input.reason ?? null;
  const requestId = input.requestId || `rb-${crypto.randomUUID()}`;

  if (!target) {
    throw new RegistryLifecycleError(
      'ROLLBACK_TARGET_NOT_FOUND',
      'rollback target version not found',
    );
  }
  if (!current) {
    throw new RegistryLifecycleError(
      'ROLLBACK_NO_CURRENT_CHAMPION',
      'no current champion/deployed version to roll back from',
    );
  }

  const key = modelKeyOf(target) || modelKeyOf(current);
  if (!key) {
    throw new RegistryLifecycleError(
      'MODEL_KEY_REQUIRED',
      'rollback requires model_key identity (apply migration 0005_registry_lifecycle.sql)',
    );
  }
  const currentKey = modelKeyOf(current);
  const targetKey = modelKeyOf(target);
  if (currentKey && targetKey && currentKey !== targetKey) {
    throw new RegistryLifecycleError(
      'MODEL_KEY_MISMATCH',
      `rollback target ${targetKey} does not belong to model ${currentKey}`,
    );
  }

  const sameRow = current.id && target.id && current.id === target.id;
  const sameVersion = current.version !== undefined && target.version !== undefined
    && Number(current.version) === Number(target.version);
  if (sameRow || sameVersion) {
    throw new RegistryLifecycleError(
      'ROLLBACK_ALREADY_CHAMPION',
      `version ${target.version} is already the active champion`,
    );
  }

  const targetStatus = normalizeStatus(target.status, target);
  if (!ROLLBACKABLE_STATUSES.includes(targetStatus)) {
    throw new RegistryLifecycleError(
      'ROLLBACK_TARGET_NOT_ROLLBACKABLE',
      `target version ${target.version} has status '${target.status}'`
      + ` (normalized '${targetStatus}'); only retired or previously deployed`
      + ' versions can be re-activated by rollback',
    );
  }

  // Checksum gate (architecture §5.2 step 2). Activates automatically once the
  // artifact_sha256 / bundle_manifest_sha256 columns from the full serving
  // migration are populated; legacy rows without hashes are not blocked.
  const recordedHash = target.artifact_sha256
    || target.bundle_manifest_sha256
    || null;
  const checksumRequired = !!recordedHash;
  const checksumVerified = input.checksumVerified === true
    || target.checksum_verified === true;
  if (checksumRequired && !checksumVerified) {
    throw new RegistryLifecycleError(
      'ROLLBACK_CHECKSUM_NOT_VERIFIED',
      `refusing rollback to v${target.version}: recorded artifact checksum`
      + ' must be re-verified before moving the champion pointer',
    );
  }

  const currentStatus = normalizeStatus(current.status, current);

  const updates = [
    {
      seq: 1,
      op: 'demote',
      id: current.id,
      model_key: key,
      version: current.version,
      from_status: currentStatus,
      to_status: 'retired',
      set: { champion: false, status: 'retired' },
      reason,
    },
    {
      seq: 2,
      op: 'promote',
      id: target.id,
      model_key: key,
      version: target.version,
      from_status: targetStatus,
      to_status: 'deployed',
      set: { champion: true, status: 'deployed' },
    },
  ];

  const events = [
    {
      model_key: key,
      model_version: current.version,
      from_status: currentStatus,
      to_status: 'retired',
      reason,
      approved_by: input.approvedBy || null,
      request_id: requestId,
    },
    {
      model_key: key,
      model_version: target.version,
      from_status: targetStatus,
      to_status: 'deployed',
      reason,
      approved_by: input.approvedBy || null,
      request_id: requestId,
    },
  ];

  return {
    requestId,
    modelKey: key,
    currentVersion: current.version,
    targetVersion: target.version,
    checksumRequired,
    checksumVerified,
    updates,
    events,
  };
}

// Runs pointer swaps atomically on a real pg pool; falls back to ordered
// direct queries for fake/simple pools (unit tests).
async function withTransaction(pool, work) {
  if (pool && typeof pool.connect === 'function') {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* rollback best-effort */ }
      throw err;
    } finally {
      client.release();
    }
  }
  return work(pool);
}

// Non-mutating adapter for the future research-engine reconciliation.
// research-engine can `require('./model-registry-service').researchEngineAdapter`
// and map rows/statuses without this stage changing its writer or routes.
function adaptResearchEngineModel(model) {
  if (!model || typeof model !== 'object') return model;
  return {
    ...model,
    model_key: model.model_key ?? model.modelKey ?? model.id,
    legacy_status: model.status,
    status: normalizeStatus(model.status, model),
  };
}

const researchEngineAdapter = Object.freeze({
  normalizeStatus,
  adaptModel: adaptResearchEngineModel,
  // Future literal replacements in services/research-engine.js:
  //   registerModel 'candidate' (:676,:686,:696,:699) -> registerStatus(model)
  //   promoteModel  'champion'  (:796,:801,:896,:902) -> promotedStatus
  //   demote        'retired'  (:789,:889)           -> demotedStatus
  registerStatus: (record = {}) => normalizeStatus('candidate', record),
  promotedStatus: 'deployed',
  demotedStatus: 'retired',
  // Future replacement for the `model.status !== 'candidate'` gate
  // (research-engine.js:709 and :812). Accepts the raw legacy token and its
  // canonical equivalent; evidence/criteria gates still run afterwards.
  isCandidateLike: (row) => {
    if (!row) return false;
    if (row.status === 'candidate') return true;
    return normalizeStatus(row.status, row) === 'experimental';
  },
});

class ModelRegistryService {
  constructor(pool) { this.pool = pool; }

  async listModels(orgId, filters = {}) {
    if (!this.pool) throw new Error('pool required');
    const params = [orgId];
    let sql = 'SELECT * FROM model_registry WHERE org_id = $1';
    // NOTE: filters.status is matched verbatim on purpose — legacy rows may
    // still physically carry 'candidate'/'champion' until the writer is
    // reconciled, so normalizing the filter would hide them.
    if (filters.status) { params.push(filters.status); sql += ` AND status = $${params.length}`; }
    if (filters.target_variable) { params.push(filters.target_variable); sql += ` AND target_variable = $${params.length}`; }
    sql += ' ORDER BY created_at DESC';
    const { rows } = await this.pool.query(sql, params);
    return rows;
  }

  async getModel(id, orgId) {
    if (!this.pool) throw new Error('pool required');
    const { rows } = await this.pool.query(
      'SELECT * FROM model_registry WHERE id = $1 AND org_id = $2', [id, orgId]);
    return rows[0] || null;
  }

  // All versions of one stable model identity, newest first. Requires the
  // model_key column added by 0005_registry_lifecycle.sql.
  async listVersions(orgId, modelKey) {
    if (!this.pool) throw new Error('pool required');
    if (!modelKey) throw new Error('modelKey required');
    const { rows } = await this.pool.query(
      `SELECT * FROM model_registry
        WHERE org_id = $1 AND model_key = $2
        ORDER BY version DESC`,
      [orgId, modelKey]);
    return rows;
  }

  async getChampion(orgId, modelKey) {
    if (!this.pool) throw new Error('pool required');
    if (!modelKey) throw new Error('modelKey required');
    const { rows } = await this.pool.query(
      `SELECT * FROM model_registry
        WHERE org_id = $1 AND model_key = $2 AND champion = true
        ORDER BY version DESC LIMIT 1`,
      [orgId, modelKey]);
    return rows[0] || null;
  }

  // Per-model_key version allocation: COALESCE(MAX(version),0)+1 scoped to the
  // key, so independent models each keep their own 1..n sequence.
  async allocateVersion(orgId, modelKey) {
    if (!this.pool) throw new Error('pool required');
    if (!modelKey) throw new Error('modelKey required');
    const { rows } = await this.pool.query(
      `SELECT COALESCE(MAX(version), 0) + 1 AS next_version
         FROM model_registry
        WHERE org_id = $1 AND model_key = $2`,
      [orgId, modelKey]);
    return Number(rows[0].next_version);
  }

  async transitionStatus(id, orgId, newStatus) {
    if (!isKnownStatusToken(newStatus)) {
      throw new Error(`unknown status '${newStatus}'`);
    }
    const record = await this.getModel(id, orgId);
    if (!record) throw new Error(`model not found: ${id}`);

    const decision = evaluateTransition(record.status, newStatus, record);
    if (!decision.allowed) {
      throw new RegistryLifecycleError(
        decision.code,
        `invalid transition ${decision.from} -> ${decision.to}`,
        decision,
      );
    }

    // Always persist the canonical token, converging legacy rows on first move.
    const { rows } = await this.pool.query(
      'UPDATE model_registry SET status = $1, updated_at = NOW() WHERE id = $2 AND org_id = $3 RETURNING *',
      [decision.to, id, orgId]);
    return rows[0];
  }

  async promoteToDeployed(id, orgId, approvedBy) {
    const record = await this.getModel(id, orgId);
    if (!record) throw new Error(`model not found: ${id}`);
    // Edge + W4 criteria gate (throws the same
    // "promotion criteria not met: ..." error as the W4 implementation).
    assertPromotionAllowed(record);
    const { rows } = await this.pool.query(
      `UPDATE model_registry SET status = 'deployed', champion = true, approved_by = $1, approved_at = NOW(), updated_at = NOW()
       WHERE id = $2 AND org_id = $3 RETURNING *`,
      [approvedBy || null, id, orgId]);
    return rows[0];
  }

  // Roll back the champion pointer for ONE model_key to a prior version
  // (architecture §5.2). See planRollback for validation and the audit payload.
  async rollbackChampion(orgId, modelKey, targetVersion, options = {}) {
    if (!this.pool) throw new Error('pool required');
    if (!modelKey) throw new Error('modelKey required');

    const { rows } = await this.pool.query(
      `SELECT * FROM model_registry
        WHERE org_id = $1 AND model_key = $2
        ORDER BY version DESC`,
      [orgId, modelKey]);

    if (!rows || rows.length === 0) {
      throw new RegistryLifecycleError(
        'MODEL_KEY_NOT_FOUND',
        `no registry versions for model_key '${modelKey}' in org '${orgId}'`,
      );
    }

    const current = rows.find((r) => r.champion === true)
      || rows.find((r) => normalizeStatus(r.status, r) === 'deployed')
      || null;
    const target = rows.find((r) => Number(r.version) === Number(targetVersion)) || null;

    const plan = planRollback({
      current,
      target,
      reason: options.reason,
      requestId: options.requestId,
      approvedBy: options.approvedBy,
      checksumVerified: options.checksumVerified,
    });

    await withTransaction(this.pool, async (exec) => {
      for (const update of plan.updates) {
        await exec.query(
          `UPDATE model_registry
              SET champion = $1, status = $2, updated_at = NOW()
            WHERE id = $3 AND org_id = $4`,
          [update.set.champion, update.set.status, update.id, orgId],
        );
      }
    });

    return { ...plan, rolledBack: true };
  }
}

module.exports = {
  // W4 contract (names preserved)
  DEPLOYMENT_STATUSES,
  VALID_TRANSITIONS,
  canTransition,
  evaluatePromotionCriteria,
  ModelRegistryService,
  // W1 unified lifecycle
  LIFECYCLE_STATUSES,
  UNKNOWN_STATUS,
  LEGACY_STATUS_MAP,
  LEGACY_DB_STATUSES,
  ROLLBACKABLE_STATUSES,
  RegistryLifecycleError,
  normalizeStatus,
  isKnownStatusToken,
  modelKeyOf,
  evaluateTransition,
  assertTransitionAllowed,
  assertPromotionAllowed,
  computeNextVersion,
  planRollback,
  adaptResearchEngineModel,
  researchEngineAdapter,
};
