/**
 * Stage 4 W1 — unified registry lifecycle tests (pure, no DB).
 * Locks the legacy research-engine vocabulary onto the single lifecycle,
 * transition guards, versioning and rollback planning.
 */
import { describe, it, expect } from 'vitest';

const reg = require('../services/model-registry-service');

describe('W1 legacy status normalization', () => {
  it('maps research-engine vocabulary into the canonical lifecycle', () => {
    expect(reg.normalizeStatus('champion')).toBe('deployed');
    expect(reg.normalizeStatus('retired')).toBe('retired');
    // 'created' is a research_experiments status, not a model_registry token
    expect(reg.normalizeStatus('created')).toBe('unknown');
    // candidate without artifact context defaults to experimental
    expect(reg.normalizeStatus('candidate')).toBe('experimental');
    // candidate with no artifact pointer stays in research
    expect(reg.normalizeStatus('candidate', {})).toBe('research');
    expect(reg.normalizeStatus('candidate', { artifact_path: '/x.joblib' })).toBe('experimental');
  });
  it('passes canonical statuses through and maps unknowns safely', () => {
    expect(reg.normalizeStatus('validated_pending_deployment')).toBe('validated_pending_deployment');
    expect(reg.normalizeStatus('WEIRD')).toBe('unknown');
    expect(reg.normalizeStatus(null)).toBe('unknown');
  });
});

describe('W1 transition guard (normalized)', () => {
  it('legacy candidate cannot skip validation into deployed', () => {
    const skip = reg.evaluateTransition('candidate', 'deployed');
    expect(skip.allowed).toBe(false);
    expect(skip.code).toBe('INVALID_TRANSITION');
  });
  it('allows the full happy path and blocks retired reactivation', () => {
    expect(reg.evaluateTransition('research', 'experimental').allowed).toBe(true);
    expect(reg.evaluateTransition('experimental', 'validated_pending_deployment').allowed).toBe(true);
    expect(reg.evaluateTransition('validated_pending_deployment', 'deployed').allowed).toBe(true);
    expect(reg.evaluateTransition('deployed', 'degraded').allowed).toBe(true);
    expect(reg.evaluateTransition('degraded', 'deployed').allowed).toBe(true);
    expect(reg.evaluateTransition('deployed', 'retired').allowed).toBe(true);
    // retired is terminal in the edge table; reactivation is a rollback
    // operation performed by planRollback() with checksum/version gates.
    expect(reg.evaluateTransition('retired', 'deployed').allowed).toBe(false);
  });
  it('assertTransitionAllowed throws RegistryLifecycleError', () => {
    expect(() => reg.assertTransitionAllowed('experimental', 'deployed'))
      .toThrow(reg.RegistryLifecycleError);
  });
});

describe('W1 promotion criteria', () => {
  it('requires the full evidence set', () => {
    const empty = reg.evaluatePromotionCriteria({});
    expect(empty.eligible).toBe(false);
    expect(empty.reasons.length).toBeGreaterThan(3);
    const good = reg.evaluatePromotionCriteria({
      target_variable: 'pm25', version: 1, artifact_path: '/x/model.joblib',
      training_dataset_hash: 'abc', metrics: { mae: 1 },
      status: 'validated_pending_deployment', champion: false,
    });
    expect(good.eligible).toBe(true);
  });
  it('assertPromotionAllowed rejects a legacy candidate row', () => {
    expect(() => reg.assertPromotionAllowed({
      status: 'candidate', target_variable: 'pm25', version: 1,
      artifact_path: '/x', training_dataset_hash: 'h', metrics: { mae: 1 },
    })).toThrow();
  });
});

describe('W1 versioning + rollback + adapter', () => {
  it('computeNextVersion increments max', () => {
    expect(reg.computeNextVersion([{ version: 1 }, { version: 3 }])).toBe(4);
    expect(reg.computeNextVersion([])).toBe(1);
  });
  it('planRollback builds demote/promote updates for a retired prior version', () => {
    const plan = reg.planRollback({
      current: { id: 3, model_key: 'pm25-spatial', version: 3, status: 'deployed', champion: true },
      target: { id: 2, model_key: 'pm25-spatial', version: 2, status: 'retired', champion: false, artifact_path: '/v2' },
    });
    expect(Array.isArray(plan.updates)).toBe(true);
    expect(plan.updates.some((u) => u.op === 'demote')).toBe(true);
    expect(plan.updates.some((u) => u.op === 'promote')).toBe(true);
  });
  it('planRollback rejects cross-model targets', () => {
    expect(() => reg.planRollback({
      current: { id: 3, model_key: 'a', version: 3, status: 'deployed' },
      target: { id: 2, model_key: 'b', version: 2, status: 'retired' },
    })).toThrow(reg.RegistryLifecycleError);
  });
  it('adaptResearchEngineModel maps legacy rows without inventing artifacts', () => {
    const adapted = reg.adaptResearchEngineModel({ id: 9, status: 'champion', target_variable: 'pm25' });
    expect(adapted.status).toBe('deployed');
    expect(adapted.target_variable).toBe('pm25');
  });
});

// ---------------------------------------------------------------------------
// Stage-4 W1 required: rollback pointer logic + independent versions,
// exercised through the service with a stateful fake pool (no real DB).
// ---------------------------------------------------------------------------
function w1FakePool(initial = []) {
  const rows = initial.map((r) => ({ ...r }));
  const queries = [];
  async function query(sql, params = []) {
    const q = sql.replace(/\s+/g, ' ').trim();
    queries.push({ q, params });
    if (q.includes('COALESCE(MAX(version)')) {
      const [org, key] = params;
      const max = rows
        .filter((r) => r.org_id === org && r.model_key === key)
        .reduce((m, r) => Math.max(m, Number(r.version) || 0), 0);
      return { rows: [{ next_version: max + 1 }] };
    }
    if (q.includes('ORDER BY version DESC')) {
      const [org, key] = params;
      return {
        rows: rows
          .filter((r) => r.org_id === org && r.model_key === key)
          .sort((a, b) => Number(b.version) - Number(a.version)),
      };
    }
    if (q.startsWith('UPDATE model_registry SET champion')) {
      const [champion, status, id, org] = params;
      const row = rows.find((r) => r.id === id && r.org_id === org);
      if (row) { row.champion = champion; row.status = status; }
      return { rows: row ? [row] : [] };
    }
    return { rows: [] };
  }
  return { rows, queries, query, connect: async () => ({ query, release() {} }) };
}

describe('W1 rollback pointer logic (fake pool)', () => {
  const current = { id: 'm3', org_id: 'o1', model_key: 'vs-pm25', version: 3, status: 'deployed', champion: true, artifact_sha256: 'h3' };
  const prior = { id: 'm2', org_id: 'o1', model_key: 'vs-pm25', version: 2, status: 'retired', champion: false, artifact_sha256: 'h2' };
  const sibling = { id: 'n1', org_id: 'o1', model_key: 'vs-no2', version: 1, status: 'deployed', champion: true };

  it('swaps the two champion pointers for one key in a transaction, leaving sibling models untouched', async () => {
    const pool = w1FakePool([current, prior, sibling]);
    const result = await new reg.ModelRegistryService(pool)
      .rollbackChampion('o1', 'vs-pm25', 2, { checksumVerified: true, reason: 'drift alert' });

    expect(result.rolledBack).toBe(true);
    expect(pool.rows.find((r) => r.id === 'm3')).toMatchObject({ champion: false, status: 'retired' });
    expect(pool.rows.find((r) => r.id === 'm2')).toMatchObject({ champion: true, status: 'deployed' });
    expect(pool.rows.find((r) => r.id === 'n1')).toMatchObject({ champion: true, status: 'deployed' });

    const updates = pool.queries.filter((x) => x.q.startsWith('UPDATE model_registry SET champion'));
    expect(updates.map((u) => u.params)).toEqual([
      [false, 'retired', 'm3', 'o1'],
      [true, 'deployed', 'm2', 'o1'],
    ]);
    expect(pool.queries.some((x) => x.q === 'BEGIN')).toBe(true);
    expect(pool.queries.some((x) => x.q === 'COMMIT')).toBe(true);
  });

  it('writes nothing when checksum verification is missing or target is current', async () => {
    const poolA = w1FakePool([current, prior]);
    await expect(new reg.ModelRegistryService(poolA).rollbackChampion('o1', 'vs-pm25', 2))
      .rejects.toThrow(/checksum/);
    expect(poolA.queries.filter((x) => x.q.includes('UPDATE'))).toHaveLength(0);

    const poolB = w1FakePool([current, prior]);
    await expect(new reg.ModelRegistryService(poolB)
      .rollbackChampion('o1', 'vs-pm25', 3, { checksumVerified: true }))
      .rejects.toThrow(/already the active champion/);
    expect(poolB.queries.filter((x) => x.q.includes('UPDATE'))).toHaveLength(0);
  });
});

describe('W1 independent model versions (fake pool)', () => {
  it('allocates MAX(version)+1 scoped per model_key', async () => {
    const pool = w1FakePool([
      { org_id: 'o1', model_key: 'vs-a', version: 1 },
      { org_id: 'o1', model_key: 'vs-a', version: 2 },
      { org_id: 'o1', model_key: 'vs-b', version: 1 },
    ]);
    const service = new reg.ModelRegistryService(pool);
    await expect(service.allocateVersion('o1', 'vs-a')).resolves.toBe(3);
    await expect(service.allocateVersion('o1', 'vs-b')).resolves.toBe(2);

    const calls = pool.queries.filter((x) => x.q.includes('COALESCE(MAX(version)'));
    expect(calls[0].params).toEqual(['o1', 'vs-a']);
    expect(calls[1].params).toEqual(['o1', 'vs-b']);
  });
});

describe('W1 migration 0005_registry_lifecycle.sql', () => {
  it('adds model_key identity, key+version uniqueness, one-champion index and status check additively', () => {
    const fs = require('fs');
    const path = require('path');
    const migrationPath = path.resolve(
      path.dirname(require.resolve('../services/model-registry-service')),
      '..', '..', 'database', 'migrations', '0005_registry_lifecycle.sql',
    );
    const sql = fs.readFileSync(migrationPath, 'utf8');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS model_key');
    expect(sql).toContain('uq_model_registry_key_version');
    expect(sql).toContain('(model_key, version)');
    expect(sql).toContain('uq_model_registry_one_champion');
    expect(sql).toContain('chk_model_registry_status_lifecycle');
    expect(sql).not.toMatch(/DROP\s+TABLE|TRUNCATE|DELETE\s+FROM/i);
  });
});
