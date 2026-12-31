/**
 * PERN Real Automation Engine (Server-Side)
 * Receives sensor data from server.js MQTT handler (no duplicate MQTT client)
 * Evaluates rules, dispatches MQTT actuator commands, and writes to alert_history.
 */

const fetch = require('node-fetch');
const db = require('../db');
const logger = require('../utils/logger');
const mqttTopics = require('../protocols/mqtt-topics');

let mqttClientRef = null;
let broadcastAlertRef = null;

function parseAction(action) {
  if (!action) return null;
  if (typeof action === 'object') return action;
  if (typeof action === 'string') {
    try { return JSON.parse(action); } catch { return null; }
  }
  return null;
}

// The global sanitizeInput middleware HTML-escapes request bodies, so an
//operator submitted as '>' is persisted as '&gt;' and would never match the
// switch in evaluateRules. Normalize escaped operators back to canonical form.
function normalizeOperator(operator) {
  return String(operator == null ? '' : operator)
    .replace(/&gt;/g, '>').replace(/&lt;/g, '<')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
}

function normalizeRule(rule) {
  const operator = normalizeOperator(rule.operator);
  let threshold = rule.threshold;
  if (operator === 'between' || operator === 'outside') {
    if (!String(threshold).includes(',') && rule.threshold_max != null && rule.threshold_max !== '') {
      threshold = `${rule.threshold},${rule.threshold_max}`;
    } else {
      threshold = String(rule.threshold);
    }
  }
  return { ...rule, operator, threshold, action: parseAction(rule.action) };
}

// Canonical actuator payload (matches POST /devices/:id/actuator contract).
function buildActuatorPayload(rule, timestamp = Date.now()) {
  const action = (rule && rule.action) || {};
  const command = action.command || 'off';
  return {
    device: action.device,
    actuator: action.actuator,
    command,
    params: action.params || {},
    state: command,
    source: `automation:${rule.id}`,
    timestamp,
  };
}

// Canonical sensor keys are mixed-case (dO, wT); rules may use lowercase
// aliases. Resolve for matching only — stored reading keys are never renamed.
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

class AutomationEngine {
  constructor() {
    this.rules = [];
    this.isRunning = false;
    this.lastTriggered = new Map();
    this.COOLDOWN_MS = 60000;
  }

  setMqttClient(client) {
    mqttClientRef = client;
  }

  setBroadcastAlert(fn) {
    broadcastAlertRef = fn;
  }

  async start() {
    if (this.isRunning) return;
    await this.loadRulesFromDatabase();
    this.isRunning = true;
    logger.info(`[AutomationEngine] Engine running with ${this.rules.length} active rules`);
  }

  async loadRulesFromDatabase() {
    try {
      const dbRules = await db.getAutomationRules();
      this.rules = dbRules
        .filter(r => r.enabled)
        .map(normalizeRule);
      logger.info(`Loaded ${this.rules.length} automation rules from database`);
    } catch (error) {
      logger.error('Failed to load rules from DB', { error: error.message });
      this.rules = [];
    }
  }

  reloadRules(newRules) {
    this.rules = (newRules || [])
      .filter(r => r.enabled)
      .map(normalizeRule);
    logger.info(`[AutomationEngine] Reloaded ${this.rules.length} active rules`);
  }

  async evaluateRules(sensorData) {
    // Simulator output never actuates hardware or raises alerts — evaluation
    // is a complete no-op for readings the provenance contract (F-05/F-08)
    // labels 'simulated' (see lib/provenance.js).
    if (sensorData && sensorData.provenance === 'simulated') return;

    const { device, sensors = {} } = sensorData;

    // Tenant isolation: a rule only runs for devices of its own organization.
    // Devices without an org (legacy) map to 'default', like tenant.js.
    let deviceOrg = 'default';
    if (device) {
      try {
        deviceOrg = (typeof db.getDeviceOrganization === 'function'
          ? await db.getDeviceOrganization(device)
          : 'default') || 'default';
      } catch { deviceOrg = 'default'; }
    }

    for (const rule of this.rules) {
      try {
      if (!rule.enabled) continue;

      const ruleOrg = rule.organization_id || 'default';
      if (ruleOrg !== '*' && ruleOrg !== deviceOrg) continue;

      const sensorValueRaw = sensorValue(sensors, rule.sensor);
      if (sensorValueRaw === undefined) continue;

      const numericValue = Number(sensorValueRaw);
      if (isNaN(numericValue)) continue;

      let triggered = false;
      switch (normalizeOperator(rule.operator)) {
        case '>': triggered = numericValue > rule.threshold; break;
        case '<': triggered = numericValue < rule.threshold; break;
        case '>=': triggered = numericValue >= rule.threshold; break;
        case '<=': triggered = numericValue <= rule.threshold; break;
        case '==': triggered = Math.abs(numericValue - rule.threshold) < 0.1; break;
        case '!=': triggered = Math.abs(numericValue - rule.threshold) >= 0.1; break;
        case 'between': {
          const parts = String(rule.threshold).split(',');
          const low = parts.length >= 2 ? Number(parts[0]) : rule.threshold;
          const high = parts.length >= 2 ? Number(parts[1]) : rule.threshold;
          triggered = numericValue >= low && numericValue <= high;
          break;
        }
        case 'outside': {
          const parts = String(rule.threshold).split(',');
          const low = parts.length >= 2 ? Number(parts[0]) : rule.threshold;
          const high = parts.length >= 2 ? Number(parts[1]) : rule.threshold;
          triggered = numericValue < low || numericValue > high;
          break;
        }
      }

      if (triggered) {
        const lastFire = this.lastTriggered.get(rule.id) || 0;
        if (Date.now() - lastFire < this.COOLDOWN_MS) continue;
        this.lastTriggered.set(rule.id, Date.now());

        db.saveAutomationLog({
          ruleId: rule.id,
          ruleName: rule.name,
          sensor: rule.sensor,
          value: numericValue
        }).catch(() => {});

        await this.executeAction(rule, numericValue, device);
      }
      } catch (e) {
        logger.error(`[AutomationEngine] Rule ${rule.id} evaluation failed`, { error: e.message });
      }
    }
  }

  async executeAction(rule, currentValue, sourceDevice) {
    const message = `Automation ${rule.name}: ${rule.sensor}=${currentValue} (threshold ${rule.threshold}) on ${sourceDevice}`;
    logger.info(`[AutomationEngine] Rule triggered: ${rule.name} → ${rule.sensor}=${currentValue}`);

    // 1. Send ntfy push notification
    try {
      const topic = process.env.NTFY_TOPIC || 'pern-platform-alerts-2026';
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        await fetch(`https://ntfy.sh/${topic}`, {
          method: 'POST',
          headers: { 'Title': `Automation: ${rule.name}`, 'Priority': '4', 'Tags': 'automation,pern' },
          body: message,
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      logger.error('[AutomationEngine] ntfy failed', { error: err.message });
    }

    // 2. Write to alert_history (so Alerts page sees it)
    try {
      const alertEntry = await db.triggerAlert({
        alertRuleId: rule.id,
        deviceId: sourceDevice,
        sensor: rule.sensor,
        value: currentValue,
        severity: rule.severity || 'warning',
        message,
        organizationId: rule.organization_id || 'default',
      });

      if (broadcastAlertRef) {
        broadcastAlertRef({
          device: sourceDevice,
          sensor: rule.sensor,
          level: rule.severity || 'warning',
          title: rule.name,
          detail: message,
          alertId: alertEntry.id,
        });
      }
    } catch (err) {
      logger.error('[AutomationEngine] alert_history write failed', { error: err.message });
    }

    // 3. Server-side actuator MQTT command (if rule has an action with device/actuator)
    if (rule.action && rule.action.device && rule.action.actuator && mqttClientRef && mqttClientRef.connected) {
      // Device ownership gate: a rule may only actuate a device registered in
      // THIS deployment and owned by the rule's organization. Without it a
      // rule could publish commands to an arbitrary device id (for example an
      // original-deployment device on a shared broker).
      const target = await db.getDevice(rule.action.device).catch(() => null);
      const targetOrg = target ? (target.organization_id || 'default') : null;
      const ruleOrg = rule.organization_id || 'default';
      if (!target || (ruleOrg !== '*' && targetOrg !== ruleOrg)) {
        logger.warn('[AutomationEngine] Actuator command suppressed: target device is not owned by the rule organization', {
          ruleId: rule.id, targetDevice: rule.action.device, ruleOrg, targetOrg,
        });
        return;
      }
      const actuatorTopic = mqttTopics.deviceCommand(rule.action.device, rule.action.actuator);
      const payload = JSON.stringify(buildActuatorPayload(rule));
      mqttClientRef.publish(actuatorTopic, payload, { qos: 1 }, (err) => {
        if (err) {
          logger.error('[AutomationEngine] MQTT actuator publish failed', { error: err.message });
        } else {
          logger.info(`[AutomationEngine] Actuator command: ${rule.action.device}/${rule.action.actuator} → ${rule.action.command}`);
        }
      });

      // Persist the actuator command audit
      db.logActuatorCommand({
        deviceId: rule.action.device,
        actuator: rule.action.actuator,
        command: rule.action.command,
        params: {},
        userId: `automation:${rule.id}`,
        orgId: rule.organization_id || 'default',
        timestamp: Date.now(),
      }).catch(() => {});
    }
  }

  stop() {
    this.isRunning = false;
    logger.info('[AutomationEngine] Stopped');
  }
}

module.exports = new AutomationEngine();
module.exports.sensorValue = sensorValue;
module.exports.SENSOR_ALIASES = SENSOR_ALIASES;
