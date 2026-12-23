/**
 * Alert Engine — evaluates alert rules against incoming sensor data.
 * Writes triggered alerts to alert_history and broadcasts via WebSocket.
 *
 * Tenant isolation: rules carry organization_id and are only evaluated for
 * devices of the same organization. Devices with no org (legacy) map to
 * 'default', matching the tenant middleware's dev fallback.
 *
 * Advanced rules (advanced_alert_rules) are evaluated by
 * services/advanced-alert-engine through the same entry point, so every
 * ingest path that already calls evaluateAlertRules covers both rule types.
 */

const db = require('../db');
const logger = require('../utils/logger');
const advancedAlertEngine = require('./advanced-alert-engine');

let broadcastAlertFn = null;
let rules = [];
const cooldowns = new Map();

// The global sanitizeInput middleware HTML-escapes request bodies, so an
// operator submitted as '>' is persisted as '&gt;' and would never match the
// switch below. Normalize escaped operators back to canonical form at
// evaluation time (and expose it so routes can store canonical values).
function normalizeOperator(operator) {
  return String(operator == null ? '' : operator)
    .replace(/&gt;/g, '>').replace(/&lt;/g, '<')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
}

// Canonical sensor keys are mixed-case (dO, wT). A rule may use a lowercase
// alias; resolve it for matching without ever renaming the stored keys.
const SENSOR_ALIASES = { do: 'dO', wt: 'wT' };

function sensorValue(sensors, sensor) {
  if (!sensors || typeof sensors !== 'object') return undefined;
  if (Object.prototype.hasOwnProperty.call(sensors, sensor)) return sensors[sensor];
  const alias = SENSOR_ALIASES[String(sensor).toLowerCase()];
  if (alias && Object.prototype.hasOwnProperty.call(sensors, alias)) return sensors[alias];
  const lower = String(sensor).toLowerCase();
  if (Object.prototype.hasOwnProperty.call(sensors, lower)) return sensors[lower];
  return undefined;
}

function evaluateCondition(value, operator, threshold) {
  const num = Number(value);
  const thr = Number(threshold);
  if (isNaN(num)) return false;
  switch (normalizeOperator(operator)) {
    case '>': return num > thr;
    case '>=': return num >= thr;
    case '<': return num < thr;
    case '<=': return num <= thr;
    case '==': return Math.abs(num - thr) < 0.01;
    case '!=': return Math.abs(num - thr) >= 0.01;
    case 'between': {
      const parts = String(threshold).split(',');
      if (parts.length < 2) return false;
      const lo = Number(parts[0]), hi = Number(parts[1]);
      return num >= lo && num <= hi;
    }
    case 'outside': {
      const parts = String(threshold).split(',');
      if (parts.length < 2) return false;
      const lo = Number(parts[0]), hi = Number(parts[1]);
      return num < lo || num > hi;
    }
    default: return false;
  }
}

function isInCooldown(ruleId) {
  const last = cooldowns.get(ruleId);
  if (!last) return false;
  return Date.now() - last < 30000;
}

function clearCooldowns() {
  cooldowns.clear();
}

function setCooldown(ruleId) {
  cooldowns.set(ruleId, Date.now());
}

async function deviceOrganization(deviceId) {
  try {
    if (typeof db.getDeviceOrganization === 'function') {
      return (await db.getDeviceOrganization(deviceId)) || 'default';
    }
  } catch { /* fall through */ }
  return 'default';
}

class AlertEngine {
  constructor() {
    this.COOLDOWN_MS = 30000;
    // 0 (not undefined): the empty-rules lazy reload gate compares against
    // this, and Date.now() - undefined is NaN, which never exceeds 60000 —
    // rules were therefore never loaded on the first ingested reading.
    this._lastEmptyLoad = 0;
  }

  setBroadcastAlert(fn) {
    broadcastAlertFn = fn;
    advancedAlertEngine.setBroadcastAlert(fn);
  }

  async loadRules() {
    try {
      rules = await db.getAlertRules();
      logger.info(`[AlertEngine] Loaded ${rules.length} alert rules`);
    } catch {
      rules = [];
    }
  }

  reloadRules(newRules) {
    rules = newRules;
  }

  async evaluateAlertRules(sensorData) {
    // Simulator output must not page anyone — evaluation is a complete no-op
    // for readings the provenance contract (F-05/F-08) labels 'simulated'
    // (see lib/provenance.js).
    if (sensorData && sensorData.provenance === 'simulated') return;

    if (rules.length === 0 && Date.now() - this._lastEmptyLoad > 60000) {
      this._lastEmptyLoad = Date.now();
      await this.loadRules();
    }

    const { device, sensors = {} } = sensorData || {};
    const deviceOrg = rules.length > 0 ? await deviceOrganization(device) : 'default';

    for (const rule of rules) {
      if (!rule.enabled) continue;

      // Tenant isolation: never evaluate org A's rule against org B's device.
      const ruleOrg = rule.organization_id || 'default';
      if (ruleOrg !== '*' && ruleOrg !== deviceOrg) continue;

      const value = sensorValue(sensors, rule.sensor);
      if (value === undefined) continue;

      const num = Number(value);
      if (isNaN(num)) continue;

      if (isInCooldown(rule.id)) continue;

      const triggered = evaluateCondition(num, rule.operator, rule.threshold);

      if (triggered) {
        setCooldown(rule.id);

        const message = `Alert: ${rule.name} — ${rule.sensor}=${num} (threshold ${rule.threshold}) on ${device}`;

        const entry = await db.triggerAlert({
          alertRuleId: rule.id,
          deviceId: device,
          sensor: rule.sensor,
          value: num,
          severity: rule.severity || 'warning',
          message,
          organizationId: ruleOrg,
        }).catch(() => ({ id: Date.now() }));

        if (broadcastAlertFn) {
          broadcastAlertFn({
            device,
            sensor: rule.sensor,
            level: rule.severity || 'warning',
            title: rule.name,
            detail: message,
            alertId: entry.id,
            timestamp: Date.now(),
          });
        }
      }
    }

    // Advanced multi-condition rules share the same ingest entry point.
    // (The advanced engine resolves the device org itself, with the same
    // cache, so an empty simple-rule snapshot cannot skew its tenant scope.)
    try {
      await advancedAlertEngine.evaluate(sensorData);
    } catch (err) {
      logger.warn('[AlertEngine] Advanced rule evaluation failed', { error: err.message });
    }
  }

  startEscalationChecker(intervalMs = 60000) {
    return setInterval(() => {
      const cutoff = Date.now() - 60000;
      for (const [key, ts] of cooldowns.entries()) {
        if (ts < cutoff) cooldowns.delete(key);
      }
    }, intervalMs);
  }
}

const alertEngine = new AlertEngine();

module.exports = alertEngine;
module.exports.evaluateCondition = evaluateCondition;
module.exports.normalizeOperator = normalizeOperator;
module.exports.isInCooldown = isInCooldown;
module.exports.clearCooldowns = clearCooldowns;
module.exports.AlertEngine = AlertEngine;
module.exports.sensorValue = sensorValue;
module.exports.SENSOR_ALIASES = SENSOR_ALIASES;
