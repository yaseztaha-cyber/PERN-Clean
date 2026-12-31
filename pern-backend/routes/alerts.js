/**
 * Alerts Routes — alert rules, alert history CRUD, and legacy alerts
 */

const express = require('express');
const router = express.Router();
const db = require('../db');
const logger = require('../utils/logger');
const alertEngine = require('../services/alert-engine');
const rateLimiter = require('../middleware/rate-limiter');
const { requireRole } = require('../middleware/rbac');
const { withAuditLabel } = require('../middleware/audit-logger');
const { sendError } = require('../middleware/error-handler');
const { validate, z } = require('../middleware/validate');
const { resolveOrgScope } = require('../middleware/tenant');
const { describeRule } = require('../services/w7-workflows');
const limiter = rateLimiter(60000, 40);
const coreWriteLimiter = rateLimiter(60000, 60);

// Tenant context is resolved server-side by middleware/tenant.js (req.orgId).
// resolveOrgScope (shared helper) decides who may work across organizations;
// everyone else is confined to their own tenant.
function isGlobalTenant(req) {
  return resolveOrgScope(req).maySelectOrg;
}
function readScopeOrg(req) {
  if (!req.orgId) return null;
  return isGlobalTenant(req) ? null : req.orgId;
}

const alertRuleSchema = z.object({
  sensorId: z.string().min(1).optional(),
  type: z.string().min(1).optional(),
  // Free-form severity: the UI emits warning/info/emergency/High/Medium while
  // the engine and notification dispatcher understand critical/high/medium/
  // low too. The route lowercases it; the previous strict 4-value enum
  // rejected the UI default 'warning' with a 400.
  severity: z.string().min(1).max(20).optional(),
  name: z.string().min(1).optional(),
  sensor: z.string().min(1).optional(),
  operator: z.string().min(1).optional(),
  threshold: z.number().optional(),
  threshold_max: z.number().optional(),
  notification_channels: z.array(z.string()).optional(),
  enabled: z.boolean().optional(),
}).passthrough();

const acknowledgeSchema = z.object({
  note: z.string().max(500).optional(),
  acknowledgedBy: z.string().optional(),
}).passthrough();

const resolveSchema = z.object({
  note: z.string().max(500).optional(),
}).passthrough();

const alertIdParamSchema = z.object({
  id: z.string().min(1),
});

/**
 * @swagger
 * /alerts/rules:
 *   get:
 *     tags: [Alerts]
 *     summary: List alert rules
 *     responses:
 *       200:
 *         description: Array of alert rules
 */
router.get('/rules', async (req, res) => {
  try {
    if (!req.orgId) {
      return sendError(res, Object.assign(new Error('Organization context required'), { code: 'ORG_REQUIRED' }), 403);
    }
    const rules = await db.getAlertRules(req.orgId);
    // Rows saved through the HTML-escaping request sanitizer hold '&gt;'
    // instead of '>'; normalize on read so clients (and the engine contract)
    // always see the canonical operator.
    res.json(rules.map(r => ({
      ...r, operator: alertEngine.normalizeOperator(r.operator),
      description: describeRule({ sensor: r.sensor, operator: alertEngine.normalizeOperator(r.operator), threshold: r.threshold, threshold_max: r.threshold_max }).plain,
    })));
  } catch (err) { sendError(res, err, 503); }
});

/**
 * @swagger
 * /alerts/rules:
 *   post:
 *     tags: [Alerts]
 *     summary: Create or update an alert rule
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *               sensor:
 *                 type: string
 *               operator:
 *                 type: string
 *               threshold:
 *                 type: number
 *               severity:
 *                 type: string
 *     responses:
 *       200:
 *         description: Alert rule saved
 */
router.post('/rules', limiter, requireRole('admin', 'supervisor'), validate(alertRuleSchema), async (req, res) => {
  if (!req.orgId) {
    return sendError(res, Object.assign(new Error('Organization context required'), { code: 'ORG_REQUIRED' }), 403);
  }
  const operator = alertEngine.normalizeOperator(req.body.operator);
  if (operator === 'between' || operator === 'outside') {
    // alert_rules.threshold is a single NUMERIC column; a range has no upper
    // bound to persist against, so the rule would be saved but never match.
    // Reject honestly instead of silently creating a dead rule.
    return sendError(res, Object.assign(
      new Error('Range operators (between/outside) are not supported by simple alert rules — use advanced alert rules'),
      { code: 'VALIDATION_ERROR' }
    ), 400);
  }
  if (!['>', '>=', '<', '<=', '==', '!='].includes(operator)) {
    return sendError(res, Object.assign(
      new Error(`Unsupported operator "${req.body.operator}"`),
      { code: 'VALIDATION_ERROR' }
    ), 400);
  }
  const rule = {
    id: req.body.id || 'ar-' + Date.now(),
    name: req.body.name,
    sensor: req.body.sensor,
    operator,
    threshold: req.body.threshold,
    severity: String(req.body.severity || 'warning').toLowerCase(),
    notification_channels: req.body.notification_channels || ['ntfy'],
    enabled: req.body.enabled !== false,
    organization_id: req.orgId,
  };
  try {
    await db.saveAlertRule(rule);
    // The engine keeps its own rule snapshot: without this reload a saved
    // rule never executes until the process restarts.
    try { await alertEngine.loadRules(); } catch { /* engine keeps prior rules */ }
    res.json({ success: true, rule });
  } catch (err) { sendError(res, err); }
});

router.delete('/rules/:id', limiter, requireRole('admin', 'supervisor'), async (req, res) => {
  try {
    // Non-admins may only delete rules from their own organization.
    if (req.user?.role !== 'admin' && req.orgId) {
      const rules = await db.getAlertRules(req.orgId);
      if (!rules.some(r => r.id === req.params.id)) {
        return sendError(res, Object.assign(new Error('Rule not found'), { code: 'NOT_FOUND' }), 404);
      }
    }
    await db.deleteAlertRule(req.params.id);
    try { await alertEngine.loadRules(); } catch { /* engine keeps prior rules */ }
    res.json({ success: true });
  } catch (err) { sendError(res, err); }
});

/**
 * @swagger
 * /alerts/history:
 *   get:
 *     tags: [Alerts]
 *     summary: Get alert history
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *       - in: query
 *         name: severity
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Array of alert history entries
 */
router.get('/history', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 50, 500);
    const resolved = req.query.resolved === 'true' ? true
      : req.query.resolved === 'false' ? false : undefined;
    const history = await db.getAlertHistory({
      limit,
      severity: req.query.severity,
      deviceId: req.query.device,
      resolved,
      orgId: readScopeOrg(req),
    });
    res.json(history);
  } catch (err) { sendError(res, err, 503); }
});

async function alertInScope(req, id) {
  const scope = readScopeOrg(req);
  if (!scope || !db.pool) return true; // global scope or no DB: existing behaviour
  try {
    const r = await db.pool.query(
      `SELECT id FROM alert_history WHERE id=$1 AND (organization_id=$2 OR (organization_id IS NULL AND device_id IN (SELECT id FROM devices WHERE organization_id=$2)))`,
      [id, scope]);
    return r.rows.length > 0;
  } catch { return false; }
}

router.post('/history/:id/acknowledge', limiter, validate(alertIdParamSchema, 'params'), validate(acknowledgeSchema), async (req, res) => {
  try {
    if (!(await alertInScope(req, req.params.id))) {
      return sendError(res, Object.assign(new Error('Alert not found'), { code: 'NOT_FOUND' }), 404);
    }
    const acked = await db.acknowledgeAlertHistory(req.params.id, req.user?.sub ?? req.userId ?? 'unknown');
    if (!acked) {
      return sendError(res, Object.assign(new Error('Alert not found'), { code: 'NOT_FOUND' }), 404);
    }
    res.json({ success: true });
  } catch (err) { sendError(res, err); }
});

// Resolution closes the alert lifecycle (acknowledge = someone saw it,
// resolve = the condition is over). Tenant-scoped for non-admin callers.
router.post('/history/:id/resolve', limiter, validate(alertIdParamSchema, 'params'), validate(resolveSchema), async (req, res) => {
  try {
    const row = await db.resolveAlertHistory(req.params.id, req.userId || 'unknown', readScopeOrg(req));
    if (!row) {
      return sendError(res, Object.assign(new Error('Alert not found'), { code: 'NOT_FOUND' }), 404);
    }
    res.json({ success: true, alert: row });
  } catch (err) { sendError(res, err); }
});

router.get('/stats', async (req, res) => {
  try {
    const days = Math.min(parseInt(req.query.days) || 30, 90);
    const stats = await db.getAlertStats(readScopeOrg(req), days);
    res.json(stats);
  } catch (err) {
    logger.warn('[Alerts] stats failed', { error: err.message });
    sendError(res, err, 503);
  }
});

// ============================================================
// Legacy Alerts (backward compat — previously inline in server.js)
// ============================================================

router.get('/', async (req, res) => {
  try {
    const rows = await db.getAlerts(req.query.device, 50, readScopeOrg(req));
    res.json(rows.map(r => ({
      id: r.id, deviceId: r.device_id, sensor: r.sensor, level: r.level,
      title: r.title, detail: r.detail, acknowledged: r.acknowledged, createdAt: r.created_at,
    })));
  } catch (err) {
    sendError(res, err, 503);
  }
});

router.post('/', coreWriteLimiter, withAuditLabel('alert.create', 'alert'), async (req, res) => {
  try {
    // A legacy alert inherits its device's tenant; never write one for a
    // device that belongs to another organization.
    if (req.orgId && req.body.deviceId) {
      const device = await db.getDevice(req.body.deviceId).catch(() => null);
      // NULL owner maps to the default tenant, like everywhere else.
      if (device && !isGlobalTenant(req) && (device.organization_id || 'default') !== req.orgId) {
        return sendError(res, Object.assign(new Error('Device not found'), { code: 'NOT_FOUND' }), 404);
      }
    }
    const row = await db.saveAlert(req.body);
    res.json({ success: true, id: row.id });
  } catch (e) {
    sendError(res, e);
  }
});

router.post('/:id/acknowledge', coreWriteLimiter, validate(alertIdParamSchema, 'params'), validate(acknowledgeSchema), async (req, res) => {
  try {
    await db.acknowledgeAlert(req.params.id);
    res.json({ success: true });
  } catch (e) {
    sendError(res, e);
  }
});

module.exports = router;
