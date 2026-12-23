/**
 * Alert Model
 * Alerts (legacy), alert rules (user-configurable), alert history, and
 * advanced-alert execution logs.
 *
 * Alert history is tenant-owned: organization_id is stamped when a rule fires
 * (the rule's org) and every read can be scoped to the caller's tenant. The
 * column is added lazily so the model works against a database that predates
 * this contract (see ensureAlertSchema).
 */

const { pool, withFallback, memory, dbAvailable } = require('./connection');
const logger = require('../utils/logger');

// ============================================================
// LAZY SCHEMA (owned by this model, not by connection.js)
// ============================================================
// ADD COLUMN IF NOT EXISTS / CREATE TABLE IF NOT EXISTS are idempotent, so the
// memoized promise runs them once per process. Each statement is isolated:
// a restricted database user that cannot ALTER must not disable the rest of
// the model (reads fall back to the legacy column set).

let schemaReady = null;

function ensureAlertSchema() {
  if (schemaReady) return schemaReady;
  if (!dbAvailable()) return Promise.resolve(false);

  const statements = [
    `ALTER TABLE alert_history ADD COLUMN IF NOT EXISTS dedup_key VARCHAR(255)`,
    `ALTER TABLE alert_history ADD COLUMN IF NOT EXISTS resolved BOOLEAN DEFAULT FALSE`,
    `ALTER TABLE alert_history ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMP`,
    `ALTER TABLE alert_history ADD COLUMN IF NOT EXISTS resolved_by VARCHAR(100)`,
    `ALTER TABLE alert_history ADD COLUMN IF NOT EXISTS organization_id VARCHAR(100)`,
    `CREATE INDEX IF NOT EXISTS idx_alert_history_dedup ON alert_history (dedup_key, resolved)`,
    `CREATE INDEX IF NOT EXISTS idx_alert_history_org ON alert_history (organization_id, triggered_at DESC)`,
    `CREATE TABLE IF NOT EXISTS advanced_alert_rule_logs (
       id SERIAL PRIMARY KEY,
       rule_id VARCHAR(50),
       organization_id VARCHAR(100),
       device_id VARCHAR(100),
       triggered BOOLEAN DEFAULT FALSE,
       deduplicated BOOLEAN DEFAULT FALSE,
       alert_history_id INTEGER,
       condition_results JSONB DEFAULT '[]'::jsonb,
       error TEXT,
       evaluated_at TIMESTAMP DEFAULT NOW()
     )`,
    `CREATE INDEX IF NOT EXISTS idx_aar_logs_rule ON advanced_alert_rule_logs (rule_id, evaluated_at DESC)`,
  ];

  const p = (async () => {
    let ok = true;
    for (const sql of statements) {
      try {
        await pool.query(sql);
      } catch (err) {
        ok = false;
        logger.warn('[DB] ensureAlertSchema statement failed', { error: err.message, sql: sql.slice(0, 60) });
      }
    }
    if (!ok) {
      // Retry on a later call; partial progress is idempotent.
      schemaReady = null;
    }
    return ok;
  })();

  schemaReady = p;
  return p;
}

// ============================================================
// ALERTS (legacy — kept for backward compat)
// ============================================================

async function saveAlert(alert) {
  try {
    const result = await withFallback(() => pool.query(
      `INSERT INTO alerts (device_id, sensor, level, title, detail)
       VALUES ($1, $2, $3, $4, $5) RETURNING id, created_at`,
      [alert.deviceId, alert.sensor, alert.level, alert.title, alert.detail]
    ));
    return result.rows[0];
  } catch (err) { logger.warn("[DB] saveAlert failed", { error: err.message });
    const row = {
      id: memory.alerts.length + 1,
      device_id: alert.deviceId,
      sensor: alert.sensor,
      level: alert.level,
      title: alert.title,
      detail: alert.detail,
      acknowledged: false,
      created_at: new Date(),
    };
    memory.alerts.push(row);
    if (memory.alerts.length > 1000) memory.alerts.splice(0, memory.alerts.length - 1000);
    return row;
  }
}

async function getAlerts(deviceId, limit = 50, orgId = null) {
  try {
    const conditions = [];
    const params = [];
    let idx = 1;
    if (deviceId) { conditions.push(`a.device_id = $${idx++}`); params.push(deviceId); }
    // Legacy rows have no org column: ownership is the device's org.
    if (orgId) {
      conditions.push(`a.device_id IN (SELECT id FROM devices WHERE organization_id = $${idx++})`);
      params.push(orgId);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    params.push(limit);
    const result = await withFallback(() => pool.query(
      `SELECT a.* FROM alerts a ${where} ORDER BY a.created_at DESC LIMIT $${idx}`,
      params
    ));
    return result.rows;
  } catch (err) { logger.warn("[DB] getAlerts failed", { error: err.message });
    const rows = deviceId
      ? memory.alerts.filter(a => a.device_id === deviceId)
      : memory.alerts;
    return rows.slice(-limit);
  }
}

async function acknowledgeAlert(id) {
  try {
    return await withFallback(() => pool.query(`UPDATE alerts SET acknowledged = true WHERE id = $1`, [id]));
  } catch (err) { logger.warn("[DB] acknowledgeAlert failed", { error: err.message });
    const row = memory.alerts.find(a => a.id === Number(id));
    if (row) row.acknowledged = true;
  }
}

// ============================================================
// ALERT RULES (new — user-configurable)
// ============================================================

async function getAlertRules(orgId) {
  if (!dbAvailable()) return [];
  try {
    const query = orgId
      ? `SELECT * FROM alert_rules WHERE organization_id = $1 ORDER BY created_at DESC`
      : `SELECT * FROM alert_rules ORDER BY created_at DESC`;
    const params = orgId ? [orgId] : [];
    const result = await pool.query(query, params);
    return result.rows;
  } catch (err) { logger.warn("[DB] getAlertRules failed", { error: err.message });
    return [];
  }
}

async function getAlertRule(id) {
  try {
    const result = await pool.query(`SELECT * FROM alert_rules WHERE id = $1`, [id]);
    return result.rows[0] || null;
  } catch (err) { logger.warn("[DB] getAlertRule failed", { error: err.message });
    return null;
  }
}

async function saveAlertRule(rule) {
  const channelsJson = typeof rule.notification_channels === 'object'
    ? JSON.stringify(rule.notification_channels)
    : JSON.stringify(rule.notification_channels || ['ntfy']);
  const orgId = rule.organization_id || 'default';

  try {
    // Tenant guard: an upsert by id must never move an existing rule to the
    // caller's organization (id is client-suppliable). A rule with no owner
    // (legacy row) may be adopted; a rule owned by another org stays put.
    await pool.query(
      `INSERT INTO alert_rules (id, name, sensor, operator, threshold, severity, notification_channels, enabled, organization_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name, sensor = EXCLUDED.sensor, operator = EXCLUDED.operator,
         threshold = EXCLUDED.threshold, severity = EXCLUDED.severity,
         notification_channels = EXCLUDED.notification_channels, enabled = EXCLUDED.enabled,
         organization_id = EXCLUDED.organization_id
       WHERE alert_rules.organization_id IS NULL OR alert_rules.organization_id = EXCLUDED.organization_id`,
      [rule.id, rule.name, rule.sensor, rule.operator, rule.threshold,
       rule.severity || 'warning', channelsJson, rule.enabled !== false, orgId]
    );
  } catch (err) {
    logger.error('[DB] saveAlertRule failed', { error: err.message });
    throw err;
  }
}

async function deleteAlertRule(id) {
  try {
    return await pool.query(`DELETE FROM alert_rules WHERE id = $1`, [id]);
  } catch (err) { logger.warn("[DB] deleteAlertRule failed", { error: err.message });
  }
}

// ============================================================
// ALERT HISTORY
// ============================================================

// INSERT is attempted with the extended column set first; on a database where
// ensureAlertSchema could not add them, the legacy shape still stores the
// alert instead of losing it.
async function triggerAlert(entry) {
  await ensureAlertSchema();
  const legacyInsert = () => withFallback(() => pool.query(
    `INSERT INTO alert_history (alert_rule_id, device_id, sensor, value, severity, message)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, triggered_at`,
    [entry.alertRuleId, entry.deviceId, entry.sensor, entry.value, entry.severity, entry.message]
  ));
  try {
    const result = await withFallback(() => pool.query(
      `INSERT INTO alert_history (alert_rule_id, device_id, sensor, value, severity, message, dedup_key, organization_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, triggered_at`,
      [entry.alertRuleId, entry.deviceId, entry.sensor, entry.value, entry.severity,
       entry.message, entry.dedupKey || null, entry.organizationId || null]
    ));
    return result.rows[0];
  } catch (err) {
    logger.warn("[DB] triggerAlert failed", { error: err.message });
    try {
      const result = await legacyInsert();
      return result.rows[0];
    } catch (legacyErr) {
      logger.warn("[DB] triggerAlert legacy insert failed", { error: legacyErr.message });
      return { id: Date.now(), triggered_at: new Date() };
    }
  }
}

// Deduplication probe for the advanced alert engine: an unresolved alert with
// the same rule/device/sensor fingerprint inside the rule's cooldown window.
async function findOpenAlertByDedupKey(dedupKey, since) {
  if (!dedupKey) return null;
  await ensureAlertSchema();
  try {
    const result = await pool.query(
      `SELECT id, triggered_at FROM alert_history
       WHERE dedup_key = $1 AND COALESCE(resolved, false) = false AND triggered_at >= $2
       ORDER BY triggered_at DESC LIMIT 1`,
      [dedupKey, since || new Date(0)]
    );
    return result.rows[0] || null;
  } catch (err) { logger.warn("[DB] findOpenAlertByDedupKey failed", { error: err.message });
    return null;
  }
}

async function getAlertHistory(options = {}) {
  await ensureAlertSchema();
  const { limit = 50, severity, acknowledged, deviceId, orgId = null, resolved } = options;
  const conditions = [];
  const params = [];
  let idx = 1;
  if (severity) { conditions.push(`severity = $${idx++}`); params.push(severity); }
  if (acknowledged !== undefined) { conditions.push(`acknowledged = $${idx++}`); params.push(acknowledged); }
  if (deviceId) { conditions.push(`device_id = $${idx++}`); params.push(deviceId); }
  if (resolved !== undefined) { conditions.push(`COALESCE(resolved, false) = $${idx++}`); params.push(resolved); }
  if (orgId) {
    // New rows carry the rule's org. Legacy rows (NULL) fall back to the
    // owning device so history never leaks across tenants after the upgrade.
    conditions.push(`(organization_id = $${idx} OR (organization_id IS NULL AND device_id IN (SELECT id FROM devices WHERE organization_id = $${idx})))`);
    params.push(orgId);
    idx++;
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  try {
    const result = await pool.query(
      `SELECT * FROM alert_history ${where} ORDER BY triggered_at DESC LIMIT $${idx}`,
      [...params, limit]
    );
    return result.rows;
  } catch (err) { logger.warn("[DB] getAlertHistory failed", { error: err.message });
    return [];
  }
}

async function acknowledgeAlertHistory(id, userId) {
  try {
    const result = await pool.query(
      `UPDATE alert_history SET acknowledged = true, acknowledged_by = $2, acknowledged_at = NOW()
       WHERE id = $1 RETURNING id`,
      [id, userId || 'unknown']
    );
    return result.rows[0] || null;
  } catch (err) { logger.warn("[DB] acknowledgeAlertHistory failed", { error: err.message });
    return null;
  }
}

// Resolution is a separate lifecycle step from acknowledgement: an alert can
// be acknowledged (someone saw it) while the underlying condition persists.
// orgId (optional) makes the write tenant-safe: a caller from another org gets
// no row back (route answers 404) instead of mutating foreign history.
async function resolveAlertHistory(id, userId, orgId = null) {
  await ensureAlertSchema();
  try {
    const params = [id, userId || 'unknown'];
    let scope = '';
    if (orgId) { params.push(orgId); scope = ` AND organization_id = $3`; }
    const result = await pool.query(
      `UPDATE alert_history
       SET resolved = true, resolved_at = NOW(), resolved_by = $2
       WHERE id = $1 AND COALESCE(resolved, false) = false${scope}
       RETURNING id, resolved, resolved_at, resolved_by`,
      params
    );
    return result.rows[0] || null;
  } catch (err) { logger.warn("[DB] resolveAlertHistory failed", { error: err.message });
    return null;
  }
}

async function updateAlertSeverity(id, newSeverity) {
  try {
    return await pool.query(
      `UPDATE alert_history SET severity = $2 WHERE id = $1`,
      [id, newSeverity]
    );
  } catch (err) { logger.warn("[DB] updateAlertSeverity failed", { error: err.message });
  }
}

async function getUnacknowledgedAlertCount(severity, orgId = null) {
  try {
    const conditions = ['acknowledged = false'];
    const params = [];
    let idx = 1;
    if (severity) { conditions.push(`severity = $${idx++}`); params.push(severity); }
    if (orgId) { conditions.push(`organization_id = $${idx++}`); params.push(orgId); }
    const result = await pool.query(
      `SELECT COUNT(*)::int as count FROM alert_history WHERE ${conditions.join(' AND ')}`,
      params
    );
    return result.rows[0]?.count || 0;
  } catch (err) { logger.warn("[DB] getUnacknowledgedAlertCount failed", { error: err.message });
    return 0;
  }
}

async function getAlertStats(orgId = null, days = 30) {
  await ensureAlertSchema();
  const params = [orgId, days];
  const result = await pool.query(
    `SELECT severity, acknowledged, COALESCE(resolved, false) AS resolved, COUNT(*)::int as count
     FROM alert_history
     WHERE triggered_at > NOW() - ($2::int * INTERVAL '1 day')
       AND ($1::text IS NULL
            OR organization_id = $1
            OR (organization_id IS NULL AND device_id IN (SELECT id FROM devices WHERE organization_id = $1)))
     GROUP BY severity, acknowledged, resolved`,
    params
  );
  const stats = { total: 0, bySeverity: {}, acknowledged: 0, unacknowledged: 0, resolved: 0, unresolved: 0 };
  for (const row of result.rows) {
    stats.total += row.count;
    stats.bySeverity[row.severity] = (stats.bySeverity[row.severity] || 0) + row.count;
    if (row.acknowledged) stats.acknowledged += row.count;
    else stats.unacknowledged += row.count;
    if (row.resolved) stats.resolved += row.count;
    else stats.unresolved += row.count;
  }
  return stats;
}

// ============================================================
// ADVANCED ALERT RULES + EXECUTION LOG
// ============================================================

async function getAdvancedAlertRules(options = {}) {
  const { organizationId = null, enabledOnly = false } = options;
  if (!dbAvailable()) return [];
  const conditions = [];
  const params = [];
  let idx = 1;
  if (organizationId) { conditions.push(`organization_id = $${idx++}`); params.push(organizationId); }
  if (enabledOnly) conditions.push(`enabled = true`);
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  try {
    const result = await pool.query(
      `SELECT * FROM advanced_alert_rules ${where} ORDER BY created_at DESC`,
      params
    );
    return result.rows;
  } catch (err) { logger.warn("[DB] getAdvancedAlertRules failed", { error: err.message });
    return [];
  }
}

async function getAdvancedAlertRule(id) {
  try {
    const result = await pool.query(`SELECT * FROM advanced_alert_rules WHERE id = $1`, [id]);
    return result.rows[0] || null;
  } catch (err) { logger.warn("[DB] getAdvancedAlertRule failed", { error: err.message });
    return null;
  }
}

async function logAdvancedAlertExecution(entry) {
  await ensureAlertSchema();
  try {
    await pool.query(
      `INSERT INTO advanced_alert_rule_logs
         (rule_id, organization_id, device_id, triggered, deduplicated, alert_history_id, condition_results, error)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [entry.ruleId, entry.organizationId || null, entry.deviceId || null,
       entry.triggered === true, entry.deduplicated === true,
       entry.alertHistoryId || null, JSON.stringify(entry.conditionResults || []),
       entry.error || null]
    );
  } catch (err) { logger.warn("[DB] logAdvancedAlertExecution failed", { error: err.message }); }
}

async function getAdvancedAlertLogs(ruleId = null, limit = 50, orgId = null) {
  await ensureAlertSchema();
  const conditions = [];
  const params = [];
  let idx = 1;
  if (ruleId) { conditions.push(`rule_id = $${idx++}`); params.push(ruleId); }
  if (orgId) { conditions.push(`organization_id = $${idx++}`); params.push(orgId); }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  try {
    const result = await pool.query(
      `SELECT * FROM advanced_alert_rule_logs ${where} ORDER BY evaluated_at DESC LIMIT $${idx}`,
      [...params, limit]
    );
    return result.rows;
  } catch (err) { logger.warn("[DB] getAdvancedAlertLogs failed", { error: err.message });
    return [];
  }
}

module.exports = {
  saveAlert, getAlerts, acknowledgeAlert, updateAlertSeverity,
  getAlertRules, getAlertRule, saveAlertRule, deleteAlertRule,
  triggerAlert, findOpenAlertByDedupKey, getAlertHistory, acknowledgeAlertHistory,
  resolveAlertHistory, getUnacknowledgedAlertCount, getAlertStats,
  getAdvancedAlertRules, getAdvancedAlertRule, logAdvancedAlertExecution, getAdvancedAlertLogs,
  ensureAlertSchema,
};
