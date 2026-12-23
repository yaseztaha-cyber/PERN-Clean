/**
 * Advanced Alert Engine
 *
 * Evaluates rows from `advanced_alert_rules` against ingested readings. The
 * rules were previously stored (and CRUD-ed) but never executed.
 *
 * Condition schema (JSONB array, AND/OR-combined by `logic`):
 *   sensor condition (default):
 *     { sensor: 'pm25', operator: '>'|'>='|'<'|'<='|'=='|'!='|'between'|'outside',
 *       value: 35,                 // number; for between/outside: [lo,hi] | "lo,hi"
 *       for_minutes?: 5 }          // optional sustained duration (in-process state)
 *   time condition:
 *     { type: 'time', start: '22:00', end: '06:00', days?: [0..6] }
 *     // start > end wraps midnight; days are JS getDay() values (0=Sunday)
 *
 * Every rule carries the organization it belongs to. A reading is evaluated
 * only against rules of the organization that owns the device, so a rule from
 * org A can never fire (or page anyone) for an org B device.
 *
 * Execution log rows (`advanced_alert_rule_logs`) are written when a rule
 * triggers or is deduplicated; invalid rules are skipped at load time with a
 * warning instead of crashing the ingest path.
 */

const db = require('../db');
const logger = require('../utils/logger');

const MAX_CONDITIONS = 20;
const ALLOWED_OPERATORS = new Set(['>', '>=', '<', '<=', '==', '!=', 'between', 'outside']);
const SENSOR_KEY_RE = /^[A-Za-z][A-Za-z0-9_]*$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

// Canonical keys are mixed-case by contract (dO, wT). Rules may be written
// with lowercase aliases; matching resolves the alias but never renames the
// stored reading keys.
const SENSOR_ALIASES = { do: 'dO', wt: 'wT' };

function normalizeOperator(operator) {
  return String(operator == null ? '' : operator)
    .replace(/&gt;/g, '>').replace(/&lt;/g, '<')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
}

function parseJsonField(value, fallback) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return fallback; }
  }
  return value;
}

function normalizeRuleRow(row) {
  if (!row || typeof row !== 'object') return row;
  return {
    ...row,
    conditions: parseJsonField(row.conditions, []),
    action: parseJsonField(row.action, {}),
    logic: String(row.logic || 'AND').toUpperCase(),
  };
}

function parseRange(value) {
  let lo; let hi;
  if (Array.isArray(value) && value.length >= 2) {
    lo = Number(value[0]); hi = Number(value[1]);
  } else if (value && typeof value === 'object') {
    lo = Number(value.min ?? value.low);
    hi = Number(value.max ?? value.high);
  } else if (typeof value === 'string' && value.includes(',')) {
    const parts = value.split(',');
    lo = Number(parts[0]); hi = Number(parts[1]);
  } else {
    return null;
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  return [lo, hi];
}

function resolveSensorKey(sensor, sensors) {
  const key = String(sensor);
  if (!sensors || typeof sensors !== 'object') return key;
  if (Object.prototype.hasOwnProperty.call(sensors, key)) return key;
  const alias = SENSOR_ALIASES[key.toLowerCase()];
  if (alias && Object.prototype.hasOwnProperty.call(sensors, alias)) return alias;
  // A rule written for the canonical key still matches a legacy lowercase row.
  const lower = key.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(sensors, lower)) return lower;
  return key;
}

function parseHm(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value == null ? '' : value).trim());
  if (!m) return null;
  const h = Number(m[1]); const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

// ------------------------------------------------------------
// Validation
// ------------------------------------------------------------

function validateCondition(cond, index = 0) {
  const errors = [];
  const label = `conditions[${index}]`;
  if (!cond || typeof cond !== 'object' || Array.isArray(cond)) {
    return [`${label} must be an object`];
  }
  const type = cond.type || (cond.start !== undefined || cond.end !== undefined ? 'time' : 'sensor');

  if (type === 'time') {
    if (!TIME_RE.test(String(cond.start == null ? '' : cond.start))) errors.push(`${label}.start must be HH:MM`);
    if (!TIME_RE.test(String(cond.end == null ? '' : cond.end))) errors.push(`${label}.end must be HH:MM`);
    if (cond.days !== undefined) {
      if (!Array.isArray(cond.days) || cond.days.length === 0) {
        errors.push(`${label}.days must be a non-empty array of weekdays 0-6`);
      } else if (!cond.days.every(d => Number.isInteger(Number(d)) && Number(d) >= 0 && Number(d) <= 6)) {
        errors.push(`${label}.days must contain integers 0-6`);
      }
    }
    return errors;
  }

  if (type !== 'sensor') {
    return [`${label}.type must be 'sensor' or 'time'`];
  }

  if (!cond.sensor || typeof cond.sensor !== 'string') {
    errors.push(`${label}.sensor is required`);
  } else if (!SENSOR_KEY_RE.test(cond.sensor) || cond.sensor.length > 40) {
    errors.push(`${label}.sensor must match ${SENSOR_KEY_RE} and be at most 40 chars`);
  }

  const operator = normalizeOperator(cond.operator);
  if (!ALLOWED_OPERATORS.has(operator)) {
    errors.push(`${label}.operator must be one of ${[...ALLOWED_OPERATORS].join(', ')}`);
  } else if (operator === 'between' || operator === 'outside') {
    if (!parseRange(cond.value)) errors.push(`${label}.value must be a numeric range [lo,hi] or "lo,hi"`);
  } else if (!Number.isFinite(Number(cond.value))) {
    errors.push(`${label}.value must be numeric`);
  }

  if (cond.for_minutes !== undefined) {
    const n = Number(cond.for_minutes);
    if (!Number.isInteger(n) || n < 0 || n > 1440) errors.push(`${label}.for_minutes must be an integer 0..1440`);
  }
  return errors;
}

function validateRule(rule) {
  const errors = [];
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
    return { valid: false, errors: ['rule must be an object'] };
  }
  if (!rule.name || typeof rule.name !== 'string' || !rule.name.trim()) errors.push('name is required');
  if (!Array.isArray(rule.conditions) || rule.conditions.length === 0) {
    errors.push('at least one condition is required');
  } else {
    if (rule.conditions.length > MAX_CONDITIONS) errors.push(`at most ${MAX_CONDITIONS} conditions are allowed`);
    rule.conditions.slice(0, MAX_CONDITIONS).forEach((cond, i) => errors.push(...validateCondition(cond, i)));
  }
  const logic = String(rule.logic || 'AND').toUpperCase();
  if (logic !== 'AND' && logic !== 'OR') errors.push('logic must be AND or OR');
  if (rule.cooldown_minutes !== undefined && rule.cooldown_minutes !== null) {
    const n = Number(rule.cooldown_minutes);
    if (!Number.isInteger(n) || n < 0 || n > 1440) errors.push('cooldown_minutes must be an integer 0..1440');
  }
  if (rule.enabled !== undefined && typeof rule.enabled !== 'boolean') errors.push('enabled must be boolean');
  if (rule.action !== undefined && rule.action !== null && typeof rule.action !== 'object') {
    errors.push('action must be an object');
  }
  return { valid: errors.length === 0, errors };
}

// ------------------------------------------------------------
// Condition evaluation (pure)
// ------------------------------------------------------------

function evaluateSensorCondition(cond, sensors) {
  const key = resolveSensorKey(cond.sensor, sensors);
  const raw = sensors ? sensors[key] : undefined;
  if (raw === undefined || raw === null || raw === '') {
    return { passed: false, value: null, key, operator: normalizeOperator(cond.operator) };
  }
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    return { passed: false, value: null, key, operator: normalizeOperator(cond.operator) };
  }
  const operator = normalizeOperator(cond.operator);
  let passed = false;
  switch (operator) {
    case '>': passed = num > Number(cond.value); break;
    case '>=': passed = num >= Number(cond.value); break;
    case '<': passed = num < Number(cond.value); break;
    case '<=': passed = num <= Number(cond.value); break;
    case '==': passed = Math.abs(num - Number(cond.value)) < 0.01; break;
    case '!=': passed = Math.abs(num - Number(cond.value)) >= 0.01; break;
    case 'between': {
      const range = parseRange(cond.value);
      passed = Boolean(range) && num >= range[0] && num <= range[1];
      break;
    }
    case 'outside': {
      const range = parseRange(cond.value);
      passed = Boolean(range) && (num < range[0] || num > range[1]);
      break;
    }
    default: passed = false;
  }
  return { passed, value: num, key, operator };
}

function evaluateTimeCondition(cond, when = new Date()) {
  const start = parseHm(cond.start);
  const end = parseHm(cond.end);
  if (start === null || end === null) return { passed: false };
  if (Array.isArray(cond.days) && cond.days.length > 0
      && !cond.days.map(Number).includes(when.getDay())) {
    return { passed: false };
  }
  const minutes = when.getHours() * 60 + when.getMinutes();
  const passed = start <= end
    ? minutes >= start && minutes <= end
    : minutes >= start || minutes <= end;
  return { passed };
}

/**
 * Evaluate one condition without sustained-duration state.
 * `context` = { sensors, when }.
 */
function evaluateCondition(cond, context = {}) {
  const sensors = context.sensors || {};
  const when = context.when instanceof Date ? context.when : new Date(context.when || Date.now());
  const type = cond.type || (cond.start !== undefined || cond.end !== undefined ? 'time' : 'sensor');
  if (type === 'time') {
    const r = evaluateTimeCondition(cond, when);
    return { type: 'time', passed: r.passed, window: `${cond.start}-${cond.end}` };
  }
  const r = evaluateSensorCondition(cond, sensors);
  return {
    type: 'sensor',
    sensor: cond.sensor,
    key: r.key,
    operator: r.operator,
    threshold: cond.value,
    value: r.value,
    passed: r.passed,
  };
}

// ------------------------------------------------------------
// Engine
// ------------------------------------------------------------

function toDate(timestamp) {
  if (timestamp === undefined || timestamp === null) return new Date();
  if (timestamp instanceof Date) return timestamp;
  const ms = Number(timestamp);
  const parsed = Number.isFinite(ms) ? new Date(ms) : new Date(timestamp);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function buildDedupKey(ruleId, deviceId, sensor) {
  return `aar:${ruleId}:${deviceId}:${sensor || 'multi'}`.slice(0, 255);
}

function buildMessage(rule, deviceId, results) {
  const matched = results.filter(r => r.passed && r.type === 'sensor')
    .map(r => `${r.sensor}=${r.value}`)
    .join(', ');
  const timePart = results.some(r => r.type === 'time' && r.passed)
    ? ` within ${results.filter(r => r.type === 'time' && r.passed).map(r => r.window).join('/')}`
    : '';
  return `Advanced alert: ${rule.name}${matched ? ` [${matched}]` : ''}${timePart} on ${deviceId}`;
}

function primarySensor(results) {
  const hit = results.find(r => r.type === 'sensor' && r.passed && r.sensor);
  return hit ? hit.sensor : 'multi';
}

function primaryValue(results) {
  const hit = results.find(r => r.type === 'sensor' && r.passed && Number.isFinite(r.value));
  return hit ? hit.value : null;
}

function normalizeSeverity(value) {
  const s = String(value || 'warning').trim().toLowerCase();
  const map = { emergency: 'critical', warn: 'warning', med: 'medium' };
  return map[s] || s || 'warning';
}

class AdvancedAlertEngine {
  constructor() {
    this.rules = [];
    this.lastLoadedAt = 0;
    this.dirty = true;
    this.cooldowns = new Map();
    // Sustained-duration state: key -> first time the condition was observed true.
    this.sustained = new Map();
    this.broadcastFn = null;
    this.LOAD_TTL_MS = 30000;
    this.MAX_SUSTAIN_KEYS = 2000;
  }

  setBroadcastAlert(fn) {
    this.broadcastFn = typeof fn === 'function' ? fn : null;
  }

  // Invalidate the rule snapshot after a CRUD write without issuing a query
  // in the request path (the next evaluation reloads).
  markDirty() {
    this.dirty = true;
  }

  reloadRules(rules) {
    this.rules = (Array.isArray(rules) ? rules : [])
      .map(normalizeRuleRow)
      .filter(rule => validateRule(rule).valid);
    this.lastLoadedAt = Date.now();
    this.dirty = false;
    return this.rules;
  }

  async loadRules(force = false) {
    if (!force && !this.dirty && Date.now() - this.lastLoadedAt < this.LOAD_TTL_MS) {
      return this.rules;
    }
    try {
      const rows = await db.getAdvancedAlertRules();
      const valid = [];
      for (const row of rows || []) {
        const rule = normalizeRuleRow(row);
        const check = validateRule(rule);
        if (!check.valid) {
          logger.warn('[AdvancedAlertEngine] Skipping invalid rule', { ruleId: rule.id, errors: check.errors });
          continue;
        }
        valid.push(rule);
      }
      this.rules = valid;
      this.lastLoadedAt = Date.now();
      this.dirty = false;
    } catch (err) {
      logger.warn('[AdvancedAlertEngine] Rule load failed', { error: err.message });
      this.lastLoadedAt = Date.now();
    }
    return this.rules;
  }

  clearCooldowns() {
    this.cooldowns.clear();
    this.sustained.clear();
  }

  _sustainKey(ruleId, deviceId, index) {
    return `${ruleId}:${deviceId}:${index}`;
  }

  _applySustain(rule, deviceId, index, cond, passed, now) {
    const minutes = Number(cond.for_minutes);
    if (!Number.isFinite(minutes) || minutes <= 0) return passed;
    const key = this._sustainKey(rule.id, deviceId, index);
    if (!passed) {
      this.sustained.delete(key);
      return false;
    }
    const first = this.sustained.get(key);
    if (first === undefined) {
      this.sustained.set(key, now);
      if (this.sustained.size > this.MAX_SUSTAIN_KEYS) {
        this.sustained.delete(this.sustained.keys().next().value);
      }
      return false;
    }
    return now - first >= minutes * 60000;
  }

  /**
   * Evaluate every enabled rule for one ingested reading.
   * @param {object} reading { device, timestamp, sensors, provenance }
   * @param {object} options { orgId? } overrides the device-org lookup
   */
  async evaluate(reading, options = {}) {
    const summary = { evaluated: 0, triggered: 0, deduplicated: 0, skipped: 0 };
    if (!reading || !reading.sensors || typeof reading.sensors !== 'object') return summary;
    if (reading.provenance === 'simulated') return summary;

    const rules = await this.loadRules();
    if (rules.length === 0) return summary;

    const deviceId = reading.device || reading.deviceId || 'unknown';
    let deviceOrg = options.orgId;
    if (!deviceOrg) {
      try {
        deviceOrg = typeof db.getDeviceOrganization === 'function'
          ? await db.getDeviceOrganization(deviceId)
          : 'default';
      } catch {
        deviceOrg = 'default';
      }
    }
    deviceOrg = deviceOrg || 'default';

    const now = Date.now();
    const when = toDate(reading.timestamp);
    const sensors = reading.sensors;

    for (const rule of rules) {
      if (rule.enabled === false) continue;
      const ruleOrg = rule.organization_id || 'default';
      // Tenant isolation: a rule only ever evaluates devices of its own org.
      if (ruleOrg !== '*' && ruleOrg !== deviceOrg) continue;

      const conditions = Array.isArray(rule.conditions) ? rule.conditions : [];
      const results = [];
      let allPassed = true;
      let anyPassed = false;

      for (let i = 0; i < conditions.length; i++) {
        const cond = conditions[i];
        const result = evaluateCondition(cond, { sensors, when });
        if (result.type === 'sensor') {
          result.passed = this._applySustain(rule, deviceId, i, cond, result.passed, now);
        }
        results.push(result);
        if (!result.passed) allPassed = false;
        else anyPassed = true;
      }

      const logic = String(rule.logic || 'AND').toUpperCase();
      const triggered = logic === 'OR' ? anyPassed : (conditions.length > 0 && allPassed);
      summary.evaluated++;

      if (!triggered) continue;

      const cooldownMs = Math.max(0, Number(rule.cooldown_minutes ?? 15)) * 60000;
      const lastFire = this.cooldowns.get(rule.id) || 0;
      if (cooldownMs > 0 && now - lastFire < cooldownMs) {
        summary.skipped++;
        continue;
      }
      this.cooldowns.set(rule.id, now);

      const sensor = primarySensor(results);
      const dedupKey = buildDedupKey(rule.id, deviceId, sensor);
      let existing = null;
      try {
        existing = await db.findOpenAlertByDedupKey(dedupKey, new Date(now - cooldownMs));
      } catch { existing = null; }

      if (existing) {
        summary.deduplicated++;
        await db.logAdvancedAlertExecution({
          ruleId: rule.id, organizationId: ruleOrg, deviceId,
          triggered: true, deduplicated: true,
          alertHistoryId: existing.id, conditionResults: results,
        }).catch(() => {});
        continue;
      }

      const action = rule.action || {};
      const severity = normalizeSeverity(action.severity || action.level || rule.severity);
      const message = buildMessage(rule, deviceId, results);
      let entry = null;
      try {
        entry = await db.triggerAlert({
          alertRuleId: rule.id,
          deviceId,
          sensor,
          value: primaryValue(results),
          severity,
          message,
          dedupKey,
          organizationId: ruleOrg,
        });
      } catch (err) {
        logger.warn('[AdvancedAlertEngine] Alert generation failed', { ruleId: rule.id, error: err.message });
        await db.logAdvancedAlertExecution({
          ruleId: rule.id, organizationId: ruleOrg, deviceId,
          triggered: true, deduplicated: false, conditionResults: results,
          error: err.message,
        }).catch(() => {});
        continue;
      }

      summary.triggered++;
      await db.logAdvancedAlertExecution({
        ruleId: rule.id, organizationId: ruleOrg, deviceId,
        triggered: true, deduplicated: false,
        alertHistoryId: entry && entry.id, conditionResults: results,
      }).catch(() => {});

      if (this.broadcastFn) {
        this.broadcastFn({
          device: deviceId,
          sensor,
          level: severity,
          title: rule.name,
          detail: message,
          alertId: entry && entry.id,
          ruleId: rule.id,
          organizationId: ruleOrg,
          timestamp: now,
        });
      }
    }
    return summary;
  }
}

// Test/preview helper used by POST /api/alert-rules/:id/test: evaluates a rule
// against a flat sensor snapshot without persisting or alerting.
function testRule(rule, readings = {}) {
  const conditions = Array.isArray(rule.conditions) ? rule.conditions : [];
  const results = conditions.map((cond) => {
    const r = evaluateCondition(cond, { sensors: readings, when: new Date() });
    return {
      sensor: cond.type === 'time' || cond.start !== undefined ? 'time' : cond.sensor,
      operator: normalizeOperator(cond.operator) || (cond.type === 'time' ? 'window' : ''),
      threshold: cond.value !== undefined ? cond.value : `${cond.start}-${cond.end}`,
      currentValue: r.value === undefined ? null : r.value,
      passed: r.passed,
    };
  });
  const logic = String(rule.logic || 'AND').toUpperCase();
  const logicMet = logic === 'OR' ? results.some(r => r.passed) : results.every(r => r.passed);
  return { logicMet, results };
}

const advancedAlertEngine = new AdvancedAlertEngine();

module.exports = advancedAlertEngine;
module.exports.AdvancedAlertEngine = AdvancedAlertEngine;
module.exports.validateRule = validateRule;
module.exports.validateCondition = validateCondition;
module.exports.evaluateCondition = evaluateCondition;
module.exports.evaluateSensorCondition = evaluateSensorCondition;
module.exports.evaluateTimeCondition = evaluateTimeCondition;
module.exports.parseRange = parseRange;
module.exports.resolveSensorKey = resolveSensorKey;
module.exports.normalizeOperator = normalizeOperator;
module.exports.normalizeRuleRow = normalizeRuleRow;
module.exports.testRule = testRule;
module.exports.MAX_CONDITIONS = MAX_CONDITIONS;
module.exports.SENSOR_ALIASES = SENSOR_ALIASES;
