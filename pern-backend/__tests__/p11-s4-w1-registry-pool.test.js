/**
 * P11 Stage 4 W1 — Unified registry lifecycle: fake-pool + identity coverage.
 *
 * Companion to p11-s4-w1-registry.test.js (the pure normalization/guard
 * contract). This file covers the W1 guarantees that need a stateful pool:
 *   - service.transitionStatus normalization + guard + canonical writes,
 *   - rollbackChampion champion-pointer swap (transactional, key-scoped),
 *   - independent per-model_key version allocation,
 *   - the additive 0005_registry_lifecycle.sql schema decision.
 *
 * The fake pool implements only the SQL shapes emitted by
 * services/model-registry-service.js and mutates its in-memory rows so pointer
 * state can be asserted after rollback. No real database is contacted.
 */

const fs = require('fs');
const path = require('path');

const {
  canTransition,
  normalizeStatus,
  evaluateTransition,
  assertPromotionAllowed,
  computeNextVersion,
  planRollback,
  ModelRegistryService,
  adaptResearchEngineModel,
} = require('../services/model-registry-service');

// ---------------------------------------------------------------------------
// Stateful fake pool
// ---------------------------------------------------------------------------

function createFakePool(initialRows = []) {
  const state = {
    rows: initialRows.map((r) => ({ ...r })),
    queries: [],
  };

  function query(sql, params = []) {
    const q = sql.replace(/\s+/g, ' ').trim();
    const p = Array.isArray(params) ? [...params] : [];
    state.queries.push({ sql: q, params: p });

    if (q.includes('COALESCE(MAX(version)')) {
      const [orgId, key] = p;
      const max = state.rows
        .filter((r) => r.org_id === orgId && r.model_key === key)
        .reduce((m, r) => Math.max(m, Number(r.version) || 0), 0);
      return Promise.resolve({ rows: [{ next_version: max + 1 }] });
    }

    if (q.includes('ORDER BY version DESC') && q.includes('champion = true')) {
      const [orgId, key] = p;
      const row = state.rows
        .filter((r) => r.org_id === orgId && r.model_key === key && r.champion === true)
        .sort((a, b) => Number(b.version) - Number(a.version))[0] || null;
      return Promise.resolve({ rows: row ? [row] : [] });
    }

    if (q.includes('ORDER BY version DESC')) {
      const [orgId, key] = p;
      const rows = state.rows
        .filter((r) => r.org_id === orgId && r.model_key === key)
        .sort((a, b) => Number(b.version) - Number(a.version));
      return Promise.resolve({ rows });
    }

    if (q.startsWith('UPDATE model_registry SET champion')) {
      const [champion, status, id, orgId] = p;
      const row = state.rows.find((r) => r.id === id && r.org_id === orgId);
      if (row) {
        row.champion = champion;
        row.status = status;
        row.updated_at = 'NOW()';
      }
      return Promise.resolve({ rows: row ? [row] : [] });
    }

    if (q.includes("status = 'deployed'") && q.includes('champion = true')) {
      const [approvedBy, id, orgId] = p;
      const row = state.rows.find((r) => r.id === id && r.org_id === orgId);
      if (row) {
        row.status = 'deployed';
        row.champion = true;
        row.approved_by = approvedBy;
        row.approved_at = 'NOW()';
      }
      return Promise.resolve({ rows: row ? [row] : [] });
    }

    if (q.startsWith('UPDATE model_registry SET status = $1')) {
      const [status, id, orgId] = p;
      const row = state.rows.find((r) => r.id === id && r.org_id === orgId);
      if (row) {
        row.status = status;
        row.updated_at = 'NOW()';
      }
      return Promise.resolve({ rows: row ? [row] : [] });
    }

    if (q.includes('WHERE id = $1 AND org_id = $2')) {
      const [id, orgId] = p;
      return Promise.resolve({
        rows: state.rows.filter((r) => r.id === id && r.org_id === orgId),
      });
    }

    if (q.startsWith('SELECT * FROM model_registry WHERE org_id = $1')) {
      const [orgId] = p;
      return Promise.resolve({ rows: state.rows.filter((r) => r.org_id === orgId) });
    }

    return Promise.resolve({ rows: [] }); // BEGIN / COMMIT / ROLLBACK
  }

  return {
    get rows() { return state.rows; },
    get queries() { return state.queries; },
    query,
    connect: async () => ({ query, release: () => {} }),
  };
}

function completeValidatedRecord(overrides = {}) {
  return {
    id: 'm-valid',
    org_id: 'org-1',
    target_variable: 'pm25',
    version: 1,
    artifact_path: '/models/pm25.pkl',
    training_dataset_hash: 'ds-hash-abc',
    metrics: { mae: 5.0 },
    status: 'validated_pending_deployment',
    champion: false,
    ...overrides,
  };
}

function championRow(overrides = {}) {
  return {
    id: 'm3', org_id: 'o1', model_key: 'vs-pm25', version: 3,
    status: 'deployed', champion: true, artifact_sha256: 'hash-v3', ...overrides,
  };
}

function priorRetiredRow(overrides = {}) {
  return {
    id: 'm2', org_id: 'o1', model_key: 'vs-pm25', version: 2,
    status: 'retired', champion: false, artifact_sha256: 'hash-v2', ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Normalization edge cases beyond the pure contract file
// ---------------------------------------------------------------------------

describe('W1 normalization edge cases', () => {
  it('maps legacy and lab aliases, passes canonical through, unknowns to unknown', () => {
    expect(normalizeStatus('champion')).toBe('deployed');
    expect(normalizeStatus('retired')).toBe('retired');
    expect(normalizeStatus('validated')).toBe('validated_pending_deployment');
    expect(normalizeStatus('production')).toBe('deployed');
    for (const s of [
      'research', 'experimental', 'validated_pending_deployment', 'canary',
      'deployed', 'degraded', 'retired', 'rejected',
    ]) {
      expect(normalizeStatus(s)).toBe(s);
    }
    expect(normalizeStatus('WEIRD')).toBe('unknown');
    expect(normalizeStatus(null)).toBe('unknown');
    // 'created' is an experiment status, not a model_registry token.
    expect(normalizeStatus('created')).toBe('unknown');
  });

  it('applies the candidate artifact rule only when a context is supplied', () => {
    expect(normalizeStatus('candidate')).toBe('experimental');
    expect(normalizeStatus('candidate', {})).toBe('research');
    expect(normalizeStatus('candidate', { artifact_path: '/x.joblib' })).toBe('experimental');
    expect(normalizeStatus('candidate', { hasVerifiedArtifact: false })).toBe('research');
    expect(normalizeStatus('candidate', { hasVerifiedArtifact: true })).toBe('experimental');
  });

  it('adapter maps a legacy row without mutating it', () => {
    const legacy = { id: 'model-ab12', status: 'champion', champion: true, version: 1 };
    const mapped = adaptResearchEngineModel(legacy);
    expect(mapped.status).toBe('deployed');
    expect(mapped.legacy_status).toBe('champion');
    expect(mapped.model_key).toBe('model-ab12');
    expect(legacy.status).toBe('champion');
  });
});

// ---------------------------------------------------------------------------
// Guard + service transition (fake pool)
// ---------------------------------------------------------------------------

describe('W1 transition guard service behavior', () => {
  it('keeps the authoritative edges; retired reactivation is rollback-only at the guard', () => {
    expect(canTransition('experimental', 'deployed')).toBe(false);
    expect(canTransition('research', 'deployed')).toBe(false);
    expect(canTransition('deployed', 'research')).toBe(false);
    expect(canTransition('rejected', 'deployed')).toBe(false);
    // The raw architecture edge exists...
    expect(canTransition('retired', 'deployed')).toBe(true);
    // ...but the operational guard denies it outside the rollback path.
    const guarded = evaluateTransition('retired', 'deployed');
    expect(guarded.allowed).toBe(false);
    expect(guarded.code).toBe('ROLLBACK_REACTIVATION_REQUIRED');
    expect(evaluateTransition('retired', 'deployed', null, {
      allowRollbackReactivation: true,
    }).allowed).toBe(true);
    // The rollback planner owns the audited retired -> deployed pointer swap.
    const plan = planRollback({
      current: championRow(),
      target: priorRetiredRow(),
      checksumVerified: true,
    });
    expect(plan.updates[1].set).toEqual({ champion: true, status: 'deployed' });
    expect(evaluateTransition('candidate', 'deployed').code).toBe('INVALID_TRANSITION');
  });

  it('rejects experimental -> deployed even with perfect metrics', () => {
    const perfect = completeValidatedRecord({ status: 'experimental' });
    expect(() => assertPromotionAllowed(perfect))
      .toThrow(/invalid transition experimental -> deployed/);
  });

  it('accepts a complete validated record and rejects champion / missing metrics', () => {
    expect(assertPromotionAllowed(completeValidatedRecord()).allowed).toBe(true);
    expect(() => assertPromotionAllowed(completeValidatedRecord({ champion: true })))
      .toThrow(/already champion/);
    expect(() => assertPromotionAllowed(completeValidatedRecord({ metrics: null })))
      .toThrow(/missing metrics/);
  });

  it('transitionStatus rejects an illegal move and issues no UPDATE', async () => {
    const pool = createFakePool([
      { id: 'm1', org_id: 'o1', status: 'research', champion: false, version: 1 },
    ]);
    const service = new ModelRegistryService(pool);
    await expect(service.transitionStatus('m1', 'o1', 'deployed'))
      .rejects.toThrow(/invalid transition research -> deployed/);
    expect(pool.queries.filter((q) => q.sql.includes('UPDATE'))).toHaveLength(0);
  });

  it('transitionStatus normalizes a legacy candidate row and writes canonical status', async () => {
    const pool = createFakePool([
      {
        id: 'm2', org_id: 'o1', status: 'candidate', champion: false,
        version: 1, artifact_path: '/artifacts/m2.joblib',
      },
    ]);
    const service = new ModelRegistryService(pool);
    const updated = await service.transitionStatus('m2', 'o1', 'validated_pending_deployment');
    expect(updated.status).toBe('validated_pending_deployment');
    expect(pool.rows[0].status).toBe('validated_pending_deployment');
    const update = pool.queries.find((q) => q.sql.startsWith('UPDATE model_registry SET status'));
    expect(update.params[0]).toBe('validated_pending_deployment');
  });

  it('transitionStatus refuses unknown target tokens', async () => {
    const pool = createFakePool([
      { id: 'm3', org_id: 'o1', status: 'research', champion: false, version: 1 },
    ]);
    await expect(new ModelRegistryService(pool).transitionStatus('m3', 'o1', 'bogus'))
      .rejects.toThrow(/unknown status/);
  });

  it('promoteToDeployed runs the criteria gate and flips the pointer', async () => {
    const pool = createFakePool([completeValidatedRecord({ id: 'm9', org_id: 'o9' })]);
    const row = await new ModelRegistryService(pool).promoteToDeployed('m9', 'o9', 'admin-1');
    expect(row.status).toBe('deployed');
    expect(row.champion).toBe(true);
    expect(row.approved_by).toBe('admin-1');

    const badPool = createFakePool([
      completeValidatedRecord({ id: 'm10', org_id: 'o9', status: 'experimental' }),
    ]);
    await expect(new ModelRegistryService(badPool).promoteToDeployed('m10', 'o9', 'admin-1'))
      .rejects.toThrow(/invalid transition experimental -> deployed/);
  });
});

// ---------------------------------------------------------------------------
// Rollback pointer logic (pure planner + fake pool)
// ---------------------------------------------------------------------------

describe('W1 rollback pointer planner', () => {
  it('plans ordered demote/promote updates with one shared request id', () => {
    const plan = planRollback({
      current: championRow(),
      target: priorRetiredRow(),
      reason: 'drift alert',
      checksumVerified: true,
      requestId: 'rb-fixed-id',
      approvedBy: 'admin-1',
    });
    expect(plan.modelKey).toBe('vs-pm25');
    expect(plan.updates.map((u) => u.op)).toEqual(['demote', 'promote']);
    expect(plan.updates[0].set).toEqual({ champion: false, status: 'retired' });
    expect(plan.updates[1].set).toEqual({ champion: true, status: 'deployed' });
    expect(plan.events).toHaveLength(2);
    expect(plan.events[0].to_status).toBe('retired');
    expect(plan.events[1].from_status).toBe('retired');
    expect(plan.events[0].request_id).toBe('rb-fixed-id');
    expect(plan.events[1].request_id).toBe('rb-fixed-id');
  });

  it('blocks when the target checksum is not re-verified', () => {
    expect(() => planRollback({ current: championRow(), target: priorRetiredRow() }))
      .toThrow(/checksum/);
    expect(() => planRollback({
      current: championRow({ artifact_sha256: null }),
      target: priorRetiredRow({ artifact_sha256: null }),
    })).not.toThrow();
  });

  it('rejects same version, non-rollbackable state, cross-key and missing target', () => {
    expect(() => planRollback({
      current: championRow(), target: championRow(), checksumVerified: true,
    })).toThrow(/already the active champion/);

    expect(() => planRollback({
      current: championRow(),
      target: priorRetiredRow({ version: 1, id: 'm1', status: 'rejected' }),
      checksumVerified: true,
    })).toThrow(/only retired or previously deployed/);

    expect(() => planRollback({
      current: championRow({ model_key: 'vs-pm25' }),
      target: priorRetiredRow({ model_key: 'vs-no2', id: 'n2' }),
      checksumVerified: true,
    })).toThrow(/does not belong to model vs-pm25/);

    expect(() => planRollback({ current: championRow(), target: null }))
      .toThrow(/target version not found/);
  });
});

describe('W1 rollbackChampion service (fake pool)', () => {
  it('flips exactly two pointers scoped to one key, in a transaction, leaving siblings untouched', async () => {
    const pool = createFakePool([
      championRow(),
      priorRetiredRow(),
      { id: 'n1', org_id: 'o1', model_key: 'vs-no2', version: 1, status: 'deployed', champion: true },
    ]);
    const result = await new ModelRegistryService(pool).rollbackChampion('o1', 'vs-pm25', 2, {
      reason: 'drift alert', checksumVerified: true, approvedBy: 'admin-1',
    });

    expect(result.rolledBack).toBe(true);
    expect(result.requestId).toBeTruthy();

    const v3 = pool.rows.find((r) => r.id === 'm3');
    const v2 = pool.rows.find((r) => r.id === 'm2');
    const no2 = pool.rows.find((r) => r.id === 'n1');
    expect(v3.champion).toBe(false);
    expect(v3.status).toBe('retired');
    expect(v2.champion).toBe(true);
    expect(v2.status).toBe('deployed');
    expect(no2.champion).toBe(true);
    expect(no2.status).toBe('deployed');

    const updates = pool.queries.filter((q) => q.sql.startsWith('UPDATE model_registry SET champion'));
    expect(updates).toHaveLength(2);
    expect(updates[0].params).toEqual([false, 'retired', 'm3', 'o1']);
    expect(updates[1].params).toEqual([true, 'deployed', 'm2', 'o1']);
    expect(pool.queries.some((q) => q.sql === 'BEGIN')).toBe(true);
    expect(pool.queries.some((q) => q.sql === 'COMMIT')).toBe(true);
  });

  it('writes nothing when validation fails', async () => {
    const cases = [
      { version: 3, opts: { checksumVerified: true }, match: /already the active champion/ },
      { version: 99, opts: { checksumVerified: true }, match: /target version not found/ },
      { version: 2, opts: {}, match: /checksum/ },
    ];
    for (const c of cases) {
      const pool = createFakePool([championRow(), priorRetiredRow()]);
      const service = new ModelRegistryService(pool);
      await expect(service.rollbackChampion('o1', 'vs-pm25', c.version, c.opts))
        .rejects.toThrow(c.match);
      expect(pool.queries.filter((q) => q.sql.includes('UPDATE'))).toHaveLength(0);
    }
  });

  it('throws for an unknown model_key', async () => {
    const pool = createFakePool([]);
    await expect(new ModelRegistryService(pool).rollbackChampion('o1', 'vs-missing', 1))
      .rejects.toThrow(/no registry versions/);
  });
});

// ---------------------------------------------------------------------------
// Independent per-model_key versions
// ---------------------------------------------------------------------------

describe('W1 independent model versions', () => {
  it('computes a 1-based max+1 sequence', () => {
    expect(computeNextVersion([])).toBe(1);
    expect(computeNextVersion([1])).toBe(2);
    expect(computeNextVersion([1, 2, 3])).toBe(4);
    expect(computeNextVersion([{ version: 1 }, { version: 2 }])).toBe(3);
    expect(computeNextVersion([1, 7, 'x', null])).toBe(8);
  });

  it('keeps separate sequences per key', () => {
    expect(computeNextVersion([1, 2, 3])).toBe(4); // vs-a
    expect(computeNextVersion([1])).toBe(2);       // vs-b
  });

  it('allocateVersion scopes MAX(version) by model_key', async () => {
    const pool = createFakePool([
      { org_id: 'o1', model_key: 'vs-a', version: 1 },
      { org_id: 'o1', model_key: 'vs-a', version: 2 },
      { org_id: 'o1', model_key: 'vs-b', version: 1 },
    ]);
    const service = new ModelRegistryService(pool);
    await expect(service.allocateVersion('o1', 'vs-a')).resolves.toBe(3);
    await expect(service.allocateVersion('o1', 'vs-b')).resolves.toBe(2);

    const calls = pool.queries.filter((q) => q.sql.includes('COALESCE(MAX(version)'));
    expect(calls[0].params).toEqual(['o1', 'vs-a']);
    expect(calls[1].params).toEqual(['o1', 'vs-b']);
  });

  it('listVersions and getChampion are key-scoped', async () => {
    const pool = createFakePool([
      championRow(),
      priorRetiredRow(),
      { id: 'n1', org_id: 'o1', model_key: 'vs-no2', version: 1, status: 'deployed', champion: true },
    ]);
    const service = new ModelRegistryService(pool);
    const versions = await service.listVersions('o1', 'vs-pm25');
    expect(versions.map((r) => r.version)).toEqual([3, 2]);
    expect((await service.getChampion('o1', 'vs-pm25')).id).toBe('m3');
  });
});

// ---------------------------------------------------------------------------
// Migration decision
// ---------------------------------------------------------------------------

describe('W1 migration 0005_registry_lifecycle.sql', () => {
  const serviceDir = path.dirname(require.resolve('../services/model-registry-service'));
  const migrationPath = path.resolve(
    serviceDir, '..', '..', 'database', 'migrations', '0005_registry_lifecycle.sql',
  );

  it('exists and adds identity + uniqueness + status guard additively', () => {
    expect(fs.existsSync(migrationPath)).toBe(true);
    const sql = fs.readFileSync(migrationPath, 'utf8');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS model_key');
    expect(sql).toContain('SET model_key = id');
    expect(sql).toContain('uq_model_registry_key_version');
    expect(sql).toContain('(model_key, version)');
    expect(sql).toContain('uq_model_registry_one_champion');
    expect(sql).toContain('chk_model_registry_status_lifecycle');
    expect(sql).toContain('NOT VALID');
    expect(sql).not.toMatch(/DROP\s+TABLE/i);
    expect(sql).not.toMatch(/DROP\s+(COLUMN|INDEX|CONSTRAINT)/i);
    expect(sql).not.toMatch(/DELETE\s+FROM/i);
    expect(sql).not.toMatch(/TRUNCATE/i);
  });
});
