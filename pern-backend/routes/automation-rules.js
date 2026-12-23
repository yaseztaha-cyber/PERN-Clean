/**
 * Automation Rules Routes — CRUD for automation rules and logs
 */

const express = require('express');
const router = express.Router();
const db = require('../db');
const logger = require('../utils/logger');
const rateLimiter = require('../middleware/rate-limiter');
const { requireRole } = require('../middleware/rbac');
const { withAuditLabel } = require('../middleware/audit-logger');
const { sendError } = require('../middleware/error-handler');
const { validate, z } = require('../middleware/validate');
const { resolveOrgScope } = require('../middleware/tenant');
const automationEngine = require('../services/automation-engine');

const coreWriteLimiter = rateLimiter(60000, 60);

// Tenant context comes from middleware/tenant.js (req.orgId). resolveOrgScope
// is the shared helper deciding who may operate across organizations.
function isGlobalTenant(req) {
  return resolveOrgScope(req).maySelectOrg;
}
function readScopeOrg(req) {
  if (!req.orgId) return null;
  return isGlobalTenant(req) ? null : req.orgId;
}

const automationRuleSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  sensor: z.string().optional(),
  operator: z.string().optional(),
  threshold: z.any().optional(),
  action: z.any().optional(),
  enabled: z.any().optional(),
}).passthrough();

// The global sanitizeInput middleware HTML-escapes request bodies, so an
// operator submitted as '>' arrives as '&gt;'. Store the canonical form.
function decodeOperator(operator) {
  return String(operator == null ? '' : operator)
    .replace(/&gt;/g, '>').replace(/&lt;/g, '<')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
}

// Re-sync the running engine from the database (source of truth). The old code
// reloaded from the per-process in-memory array, which is empty at boot, so
// creating/deleting one rule silently disabled every other rule until restart.
async function reloadEngine(req) {
  const memoryRules = req.app.get('automationRules') || [];
  await automationEngine.loadRulesFromDatabase();
  if (automationEngine.rules.length === 0 && memoryRules.length > 0) {
    automationEngine.reloadRules(memoryRules);
    return;
  }
  // A rule whose DB write failed is still in the in-memory fallback; keep it
  // executing instead of dropping it on the floor.
  const loadedIds = new Set(automationEngine.rules.map(r => r.id));
  const missing = memoryRules.filter(r => !loadedIds.has(r.id));
  if (missing.length > 0) {
    automationEngine.reloadRules([...automationEngine.rules, ...missing]);
  }
}

router.get('/rules', async (req, res) => {
  try {
    const rules = await db.getAutomationRules(readScopeOrg(req));
    const fallback = req.app.get('automationRules') || [];
    const rows = rules.length > 0 ? rules : fallback;
    res.json(rows.map(r => ({ ...r, operator: decodeOperator(r.operator) })));
  } catch {
    const fallback = req.app.get('automationRules') || [];
    res.json(fallback.map(r => ({ ...r, operator: decodeOperator(r.operator) })));
  }
});

router.post('/rules', coreWriteLimiter, requireRole('admin', 'supervisor'), withAuditLabel('rule.save', 'automation_rule'), validate(automationRuleSchema), async (req, res) => {
  const rule = {
    ...req.body,
    id: req.body.id || 'r' + Date.now(),
    operator: decodeOperator(req.body.operator) || req.body.operator,
  };
  const automationRules = req.app.get('automationRules') || [];
  try {
    // An id is client-suppliable: never let an upsert move or touch a rule
    // that belongs to another organization.
    const existingRule = await db.getAutomationRule(rule.id).catch(() => null);
    if (existingRule && !isGlobalTenant(req) && existingRule.organization_id
        && existingRule.organization_id !== req.orgId) {
      return sendError(res, Object.assign(new Error('Rule not found'), { code: 'NOT_FOUND' }), 404);
    }
    // The organization always comes from the server-side tenant context.
    rule.organization_id = existingRule?.organization_id || req.orgId || rule.organization_id || 'default';
    await db.saveAutomationRule(rule);
    const existing = automationRules.findIndex(r => r.id === rule.id);
    if (existing >= 0) automationRules[existing] = rule;
    else automationRules.push(rule);
    await reloadEngine(req);
    res.json(rule);
  } catch (e) {
    sendError(res, e);
  }
});

router.delete('/rules/:id', coreWriteLimiter, requireRole('admin'), withAuditLabel('rule.delete', 'automation_rule'), async (req, res) => {
  const automationRules = req.app.get('automationRules') || [];
  try {
    const existing = await db.getAutomationRule(req.params.id).catch(() => null);
    if (existing && !isGlobalTenant(req) && existing.organization_id
        && existing.organization_id !== req.orgId) {
      return sendError(res, Object.assign(new Error('Rule not found'), { code: 'NOT_FOUND' }), 404);
    }
    const filtered = automationRules.filter(r => r.id !== req.params.id);
    req.app.set('automationRules', filtered);
    await db.deleteAutomationRule(req.params.id);
    await reloadEngine(req);
    res.json({ success: true });
  } catch (e) {
    sendError(res, e);
  }
});

router.get('/logs', async (req, res) => {
  try {
    const logs = await db.getAutomationLogs(30, readScopeOrg(req));
    const fallback = req.app.get('automationLogs') || [];
    res.json(logs.length > 0 ? logs : fallback);
  } catch {
    const fallback = req.app.get('automationLogs') || [];
    res.json(fallback);
  }
});

module.exports = router;
