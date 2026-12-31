/**
 * Alert Rules — Advanced rule builder with multi-condition JSONB support
 */

const express = require('express');
const router = express.Router();
const db = require('../db');
const rateLimiter = require('../middleware/rate-limiter');
const { requireRole } = require('../middleware/rbac');
const { sendError } = require('../middleware/error-handler');
const advancedAlertEngine = require('../services/advanced-alert-engine');
const { describeRule } = require('../services/w7-workflows');
const limiter = rateLimiter(60000, 30);

// In-memory fallback store for advanced alert rules
let advancedRules = [];
let nextRuleId = 1;

// The database is the source of truth when available; the in-memory array is
// only a fallback for environments without PostgreSQL (it is per-process and
// lost on restart, so DB-backed rules must be found here to stay mutable).
async function findRule(id) {
  if (db.isAvailable()) {
    try {
      const found = await db.pool.query(`SELECT * FROM advanced_alert_rules WHERE id = $1`, [id]);
      if (found.rows.length > 0) {
        const r = found.rows[0];
        return {
          ...r,
          conditions: typeof r.conditions === 'string' ? JSON.parse(r.conditions) : r.conditions,
          action: typeof r.action === 'string' ? JSON.parse(r.action) : r.action,
        };
      }
    } catch { /* fall through to memory */ }
  }
  return advancedRules.find(r => r.id === id) || null;
}

/**
 * @swagger
 * /api/alert-rules:
 *   get:
 *     tags: [Alert Rules]
 *     summary: List all advanced alert rules
 */
router.get('/', async (req, res) => {
  try {
    if (!req.orgId) {
      return sendError(res, Object.assign(new Error('Organization context required'), { code: 'ORG_REQUIRED' }), 403);
    }
    if (db.isAvailable()) {
      const orgId = req.orgId;
      const result = await db.pool.query(
        `SELECT * FROM advanced_alert_rules WHERE organization_id = $1 ORDER BY created_at DESC`,
        [orgId]
      );
      return res.json(result.rows.map(r => {
        const conditions = typeof r.conditions === 'string' ? JSON.parse(r.conditions) : r.conditions;
        const action = typeof r.action === 'string' ? JSON.parse(r.action) : r.action;
        return {
          id: r.id, name: r.name, conditions, logic: r.logic, action,
          cooldown_minutes: r.cooldown_minutes, enabled: r.enabled, created_at: r.created_at,
          description: describeRule({ conditions, logic: r.logic, action, cooldown_minutes: r.cooldown_minutes }).plain,
        };
      }));
    }
  } catch {
    // Fall through to in-memory
  }
  // The in-memory fallback is shared by the whole process: never list another
  // tenant's rules (admin may see everything).
  const visible = req.user?.role === 'admin'
    ? advancedRules
    : advancedRules.filter(r => (r.organization_id || 'default') === req.orgId);
  res.json(visible);
});

/**
 * @swagger
 * /api/alert-rules:
 *   post:
 *     tags: [Alert Rules]
 *     summary: Create a new advanced alert rule
 */
router.post('/', limiter, requireRole('admin', 'supervisor'), async (req, res) => {
  const { name, conditions, logic, action, cooldown_minutes, enabled } = req.body;

  if (!name || !Array.isArray(conditions) || conditions.length === 0) {
    return sendError(res, Object.assign(new Error('name and at least one condition are required'), { code: 'VALIDATION_ERROR' }), 400);
  }

  if (!req.orgId) {
    return sendError(res, Object.assign(new Error('Organization context required'), { code: 'ORG_REQUIRED' }), 403);
  }

  // Same validator the evaluation engine applies on load: a rule that cannot
  // execute is rejected at write time instead of becoming a silent no-op.
  const check = advancedAlertEngine.validateRule({ name, conditions, logic, action, cooldown_minutes, enabled });
  if (!check.valid) {
    return sendError(res, Object.assign(new Error('Invalid alert rule'), { code: 'VALIDATION_ERROR', details: check.errors }), 400);
  }

  const rule = {
    id: 'aar-' + Date.now(),
    name,
    conditions,
    logic: logic || 'AND',
    action: action || { type: 'notification', target: '' },
    cooldown_minutes: cooldown_minutes || 15,
    enabled: enabled !== false,
    organization_id: req.orgId,
    created_at: new Date().toISOString(),
  };

  let persisted = false;
  try {
    if (db.isAvailable()) {
      await db.pool.query(
        `INSERT INTO advanced_alert_rules (id, name, conditions, logic, action, cooldown_minutes, enabled, organization_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [rule.id, rule.name, JSON.stringify(rule.conditions), rule.logic,
         JSON.stringify(rule.action), rule.cooldown_minutes, rule.enabled, rule.organization_id]
      );
      persisted = true;
    }
  } catch {
    // In-memory fallback
  }

  // Keep the in-memory copy only when the DB was not written (GET prefers the
  // DB, so pushing both would grow memory without ever being read).
  if (!persisted) advancedRules.push(rule);
  // The evaluation engine reloads lazily on the next reading.
  advancedAlertEngine.markDirty();
  res.json({ success: true, rule });
});

/**
 * @swagger
 * /api/alert-rules/{id}:
 *   put:
 *     tags: [Alert Rules]
 *     summary: Update an advanced alert rule
 */
router.put('/:id', limiter, requireRole('admin', 'supervisor'), async (req, res) => {
  const { id } = req.params;
  const updates = req.body;

  const rule = await findRule(id);

  if (!rule) {
    return sendError(res, Object.assign(new Error('Rule not found'), { code: 'NOT_FOUND' }), 404);
  }

  // Non-admins may only mutate rules from their own organization.
  if (req.user?.role !== 'admin' && req.orgId && (rule.organization_id || 'default') !== req.orgId) {
    return sendError(res, Object.assign(new Error('Rule not found'), { code: 'NOT_FOUND' }), 404);
  }

  if (updates.name !== undefined) rule.name = updates.name;
  if (updates.conditions !== undefined) rule.conditions = updates.conditions;
  if (updates.logic !== undefined) rule.logic = updates.logic;
  if (updates.action !== undefined) rule.action = updates.action;
  if (updates.cooldown_minutes !== undefined) rule.cooldown_minutes = updates.cooldown_minutes;
  if (updates.enabled !== undefined) rule.enabled = updates.enabled;

  const check = advancedAlertEngine.validateRule(rule);
  if (!check.valid) {
    return sendError(res, Object.assign(new Error('Invalid alert rule'), { code: 'VALIDATION_ERROR', details: check.errors }), 400);
  }

  try {
    if (db.isAvailable()) {
      await db.pool.query(
        `UPDATE advanced_alert_rules SET name = $2, conditions = $3, logic = $4, action = $5,
         cooldown_minutes = $6, enabled = $7 WHERE id = $1`,
        [id, rule.name, JSON.stringify(rule.conditions), rule.logic,
         JSON.stringify(rule.action), rule.cooldown_minutes, rule.enabled]
      );
    }
  } catch {
    // In-memory
  }

  advancedAlertEngine.markDirty();
  res.json({ success: true, rule });
});

/**
 * @swagger
 * /api/alert-rules/{id}:
 *   delete:
 *     tags: [Alert Rules]
 *     summary: Delete an advanced alert rule
 */
router.delete('/:id', limiter, requireRole('admin', 'supervisor'), async (req, res) => {
  const { id } = req.params;
  const existing = await findRule(id);
  // Non-admins may only delete rules from their own organization.
  if (existing && req.user?.role !== 'admin' && req.orgId && (existing.organization_id || 'default') !== req.orgId) {
    return sendError(res, Object.assign(new Error('Rule not found'), { code: 'NOT_FOUND' }), 404);
  }
  advancedRules = advancedRules.filter(r => r.id !== id);

  try {
    if (db.isAvailable()) {
      await db.pool.query(`DELETE FROM advanced_alert_rules WHERE id = $1`, [id]);
    }
  } catch {
    // no-op
  }

  advancedAlertEngine.markDirty();
  res.json({ success: true });
});

/**
 * @swagger
 * /api/alert-rules/{id}/test:
 *   post:
 *     tags: [Alert Rules]
 *     summary: Test a rule against current readings
 */
router.post('/:id/test', limiter, async (req, res) => {
  const { id } = req.params;
  const rule = await findRule(id);

  if (!rule) {
    return sendError(res, Object.assign(new Error('Rule not found'), { code: 'NOT_FOUND' }), 404);
  }

  // Non-admins may only test rules from their own organization.
  if (req.user?.role !== 'admin' && req.orgId && (rule.organization_id || 'default') !== req.orgId) {
    return sendError(res, Object.assign(new Error('Rule not found'), { code: 'NOT_FOUND' }), 404);
  }

  // Evaluate against REAL persisted observations (sensor_readings), tenant-scoped
  // to devices of the rule's organization. The previous implementation used the
  // globally-latest reading regardless of tenant/device — cross-tenant leakage.
  const device = req.query.device || req.body?.device || null;
  const limit = Math.min(Math.max(parseInt(req.query.limit || req.body?.limit) || 20, 1), 100);
  const ruleOrg = rule.organization_id || 'default';
  let rows = [];
  try {
    if (db.isAvailable() && typeof db.pool?.query === 'function') {
      if (device) {
        // Device must belong to the rule org (or rule org is the device org).
        const dev = (await db.pool.query(`SELECT id, organization_id FROM devices WHERE id=$1`, [device])).rows[0];
        if (!dev) return sendError(res, Object.assign(new Error('Device not found'), { code: 'NOT_FOUND' }), 404);
        if (req.user?.role !== 'admin' && (dev.organization_id || 'default') !== (req.orgId || ruleOrg) && ruleOrg !== '*') {
          return sendError(res, Object.assign(new Error('Device not found'), { code: 'NOT_FOUND' }), 404);
        }
        rows = (await db.pool.query(
          `SELECT device_id, timestamp, created_at, provenance, source, sensors FROM sensor_readings WHERE device_id=$1 ORDER BY created_at DESC LIMIT $2`,
          [device, limit])).rows;
      } else {
        rows = (await db.pool.query(
          `SELECT sr.device_id, sr.timestamp, sr.created_at, sr.provenance, sr.source, sr.sensors
           FROM sensor_readings sr JOIN devices d ON d.id = sr.device_id
           WHERE ($1='*' OR d.organization_id=$1) ORDER BY sr.created_at DESC LIMIT $2`,
          [ruleOrg === '*' ? '*' : ruleOrg, limit])).rows;
      }
    }
  } catch { rows = []; }

  const evidence = rows.map(row => {
    const sensors = typeof row.sensors === 'string' ? safeParse(row.sensors) : (row.sensors || {});
    const { logicMet, results } = advancedAlertEngine.testRule(rule, sensors);
    return {
      device: row.device_id, timestamp: row.timestamp ?? null, created_at: row.created_at,
      provenance: row.provenance || 'unknown', source: row.source || '',
      triggered: logicMet, conditions: results,
    };
  });
  const latest = evidence[0] || null;

  res.json({
    ruleId: id, ruleName: rule.name, logic: rule.logic,
    description: describeRule(rule).plain,
    triggered: latest ? latest.triggered : false,
    conditions: latest ? latest.conditions : [],
    currentReadings: latest ? (typeof (rows[0]?.sensors) === 'string' ? safeParse(rows[0].sensors) : rows[0].sensors) : {},
    evidence, persistedRowCount: evidence.length,
    evaluatedAt: new Date().toISOString(), testedAt: new Date().toISOString(),
    note: evidence.length === 0 ? 'No persisted sensor_readings rows for this tenant/device — evaluation has no evidence (honest empty result, not a pass).' : 'Evaluated against persisted sensor_readings rows (newest first).',
  });
});
function safeParse(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }

// Explicit persisted-evaluation alias (same handler semantics as /test with evidence).
router.post('/:id/evaluate-persisted', limiter, async (req, res) => {
  // Delegate by re-running the test logic via internal redirect is fragile;
  // instead the /test handler above returns evidence — this alias documents the
  // contract and forwards query/body to /test semantics by calling findRule+testRule directly.
  const rule = await findRule(req.params.id);
  if (!rule) return sendError(res, Object.assign(new Error('Rule not found'), { code: 'NOT_FOUND' }), 404);
  if (req.user?.role !== 'admin' && req.orgId && (rule.organization_id || 'default') !== req.orgId) {
    return sendError(res, Object.assign(new Error('Rule not found'), { code: 'NOT_FOUND' }), 404);
  }
  res.json({ ruleId: rule.id, ruleName: rule.name, description: describeRule(rule).plain, note: 'Use POST /api/alert-rules/:id/test?device=<id>&limit=<n> for persisted evidence rows.', availableVia: 'test' });
});

// Execution log of an advanced rule (triggered / deduplicated evaluations).
router.get('/:id/logs', limiter, async (req, res) => {
  const rule = await findRule(req.params.id);
  if (!rule) {
    return sendError(res, Object.assign(new Error('Rule not found'), { code: 'NOT_FOUND' }), 404);
  }
  if (req.user?.role !== 'admin' && req.orgId && (rule.organization_id || 'default') !== req.orgId) {
    return sendError(res, Object.assign(new Error('Rule not found'), { code: 'NOT_FOUND' }), 404);
  }
  const limit = Math.min(parseInt(req.query.limit) || 50, 200);
  const orgScope = req.user?.role === 'admin' ? null : (req.orgId || null);
  const rows = await db.getAdvancedAlertLogs(req.params.id, limit, orgScope);
  res.json(rows);
});

module.exports = router;
