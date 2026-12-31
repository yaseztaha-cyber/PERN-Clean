/**
 * Smart Field Sensor Network Routes
 *
 * Field-to-device assignment (with temporal history), device inventory,
 * sensor reading history, and device health. Uses the existing devices and
 * sensor_readings tables plus the new agri_field_sensor_assignments table.
 */

const express = require('express');
const router = express.Router();
const db = require('../db');
const { resolveOrgScope } = require('../middleware/tenant');

const ASSIGN_TTL_MS = 60000;

// Tenant helpers: req.orgId is resolved server-side by middleware/tenant.js.
// Admin and the loopback demo identity may operate across organizations.
// Without a tenant context (unit tests) the historical behavior is kept.
function isGlobalTenant(req) {
  return resolveOrgScope(req).maySelectOrg;
}

function readScopeOrg(req) {
  if (!req.orgId) return null;
  return isGlobalTenant(req) ? null : req.orgId;
}

// True when the row behind `id` exists and belongs to another organization.
// Unknown ids are left to the route's own queries (empty result / 404), which
// keeps the endpoints honest without inventing rows.
async function crossTenant(queryable, sql, id, column, req) {
  if (!req.orgId || isGlobalTenant(req)) return false;
  const { rows } = await queryable.query(sql, [id]);
  if (rows.length === 0) return false;
  return (rows[0][column] || 'default') !== req.orgId;
}

function fieldCrossTenant(req, fieldId, queryable = db.pool) {
  return crossTenant(queryable, 'SELECT owner_org FROM agri_fields WHERE id = $1', fieldId, 'owner_org', req);
}

function deviceCrossTenant(req, deviceId, queryable = db.pool) {
  return crossTenant(queryable, 'SELECT organization_id FROM devices WHERE id = $1', deviceId, 'organization_id', req);
}

function computeHealth(lastSeen, expectedIntervalS) {
  if (!lastSeen) return 'never_seen';
  const ageMs = Date.now() - new Date(lastSeen).getTime();
  const intervalMs = (expectedIntervalS || 300) * 1000;
  if (ageMs > intervalMs * 10) return 'offline';
  if (ageMs > intervalMs * 3) return 'stale';
  return 'connected';
}

/**
 * GET /api/field-sensors/devices
 * List all registered devices with connection status.
 */
router.get('/devices', async (req, res) => {
  try {
    const { rows } = await db.pool.query(
      `SELECT id, name, type, region, status, last_seen FROM devices
        WHERE ($1::text IS NULL OR organization_id = $1)
        ORDER BY name`,
      [readScopeOrg(req)]
    );
    res.json(rows.map((d) => ({
      id: d.id, name: d.name, type: d.type, region: d.region,
      status: d.status, lastSeen: d.last_seen,
      connection: computeHealth(d.last_seen),
    })));
  } catch (err) {
    res.status(500).json({ error: 'Device list failed', detail: err.message });
  }
});

/**
 * GET /api/field-sensors/fields/:fieldId/devices
 * Active sensor assignments for a field.
 */
router.get('/fields/:fieldId/devices', async (req, res) => {
  try {
    if (await fieldCrossTenant(req, req.params.fieldId)) {
      return res.status(404).json({ error: 'Field not found' });
    }
    const { rows } = await db.pool.query(
      `SELECT a.id, a.device_id, a.assigned_at, a.installation_notes, a.latitude, a.longitude,
              d.name, d.type, d.status, d.last_seen
       FROM agri_field_sensor_assignments a
       LEFT JOIN devices d ON d.id = a.device_id
       WHERE a.field_id = $1 AND a.status = 'active'
       ORDER BY a.assigned_at DESC`,
      [req.params.fieldId]
    );
    res.json(rows.map((r) => ({
      assignmentId: r.id, deviceId: r.device_id, name: r.name, type: r.type,
      status: r.status, lastSeen: r.last_seen, assignedAt: r.assigned_at,
      notes: r.installation_notes, latitude: r.latitude, longitude: r.longitude,
      connection: computeHealth(r.last_seen),
    })));
  } catch (err) {
    res.status(500).json({ error: 'Field devices failed', detail: err.message });
  }
});

/**
 * POST /api/field-sensors/fields/:fieldId/devices/:deviceId/assign
 * Assign a device to a field. Closes any prior active assignment (reassignment).
 */
router.post('/fields/:fieldId/devices/:deviceId/assign', async (req, res) => {
  const { fieldId, deviceId } = req.params;
  const { notes, latitude, longitude, assignedBy } = req.body || {};
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    // Verify field and device exist and belong to the caller's organization
    // (admins/demo may operate across orgs; no tenant context keeps the
    // historical open behavior for unit tests).
    const field = await client.query('SELECT id, owner_org FROM agri_fields WHERE id = $1', [fieldId]);
    if (field.rows.length === 0) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Field not found' }); }
    if (req.orgId && !isGlobalTenant(req) && (field.rows[0].owner_org || 'default') !== req.orgId) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Field not found' });
    }
    const dev = await client.query('SELECT id, organization_id FROM devices WHERE id = $1', [deviceId]);
    if (dev.rows.length === 0) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Device not found' }); }
    if (req.orgId && !isGlobalTenant(req) && (dev.rows[0].organization_id || 'default') !== req.orgId) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Device not found' });
    }
    // Close any active assignment for this device (reassignment)
    await client.query(
      `UPDATE agri_field_sensor_assignments SET status = 'reassigned', unassigned_at = NOW(), updated_at = NOW()
       WHERE device_id = $1 AND status = 'active'`, [deviceId]
    );
    // Create new active assignment
    const result = await client.query(
      `INSERT INTO agri_field_sensor_assignments
         (field_id, device_id, assigned_at, status, assigned_by, installation_notes, latitude, longitude)
       VALUES ($1,$2,NOW(),'active',$3,$4,$5,$6) RETURNING *`,
      [fieldId, deviceId, assignedBy || null, notes || null, latitude ?? null, longitude ?? null]
    );
    await client.query('COMMIT');
    res.status(201).json({ success: true, assignment: result.rows[0] });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: 'Assignment failed', detail: err.message });
  } finally {
    client.release();
  }
});

/**
 * POST /api/field-sensors/fields/:fieldId/devices/:deviceId/unassign
 */
router.post('/fields/:fieldId/devices/:deviceId/unassign', async (req, res) => {
  try {
    if (await fieldCrossTenant(req, req.params.fieldId)) {
      return res.status(404).json({ error: 'Field not found' });
    }
    const result = await db.pool.query(
      `UPDATE agri_field_sensor_assignments SET status = 'unassigned', unassigned_at = NOW(), updated_at = NOW()
       WHERE field_id = $1 AND device_id = $2 AND status = 'active' RETURNING *`,
      [req.params.fieldId, req.params.deviceId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Active assignment not found' });
    res.json({ success: true, assignment: result.rows[0] });
  } catch (err) {
    res.status(500).json({ error: 'Unassign failed', detail: err.message });
  }
});

/**
 * GET /api/field-sensors/devices/:deviceId/assignments
 * Full assignment history for a device.
 */
router.get('/devices/:deviceId/assignments', async (req, res) => {
  try {
    if (await deviceCrossTenant(req, req.params.deviceId)) {
      return res.status(404).json({ error: 'Device not found' });
    }
    const { rows } = await db.pool.query(
      `SELECT * FROM agri_field_sensor_assignments WHERE device_id = $1 ORDER BY assigned_at DESC`,
      [req.params.deviceId]
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Assignment history failed', detail: err.message });
  }
});

/**
 * GET /api/field-sensors/devices/:deviceId/readings
 * Sensor reading history for a device (paginated).
 */
router.get('/devices/:deviceId/readings', async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 200, 1000);
  const mapRow = (r, recordedAtKey) => ({
    id: r.id, deviceId: r.device_id, sensors: r.sensors, recordedAt: r[recordedAtKey],
  });
  try {
    if (await deviceCrossTenant(req, req.params.deviceId)) {
      return res.status(404).json({ error: 'Device not found' });
    }
    const { rows } = await db.pool.query(
      `SELECT id, device_id, sensors, recorded_at FROM device_readings
       WHERE device_id = $1 ORDER BY recorded_at DESC LIMIT $2`,
      [req.params.deviceId, limit]
    );
    // Empty is not an error: fall back to sensor_readings too (the previous
    // code only fell back when the query threw, so a device with readings in
    // sensor_readings but none in device_readings returned []).
    if (rows.length > 0) return res.json(rows.map((r) => mapRow(r, 'recorded_at')));
  } catch (err) {
    // Fall through to sensor_readings below.
  }
  try {
    const { rows } = await db.pool.query(
      `SELECT id, device_id, sensors, created_at FROM sensor_readings
       WHERE device_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [req.params.deviceId, limit]
    );
    return res.json(rows.map((r) => mapRow(r, 'created_at')));
  } catch (e2) {
    return res.status(500).json({ error: 'Readings failed', detail: e2.message });
  }
});

/**
 * GET /api/field-sensors/fields/:fieldId/readings
 * Latest readings across all devices assigned to a field.
 */
router.get('/fields/:fieldId/readings', async (req, res) => {
  try {
    if (await fieldCrossTenant(req, req.params.fieldId)) {
      return res.status(404).json({ error: 'Field not found' });
    }
    const { rows } = await db.pool.query(
      `SELECT a.device_id, d.name, d.type, d.last_seen,
              dr.sensors AS latest_sensors, dr.recorded_at AS latest_recorded_at
       FROM agri_field_sensor_assignments a
       LEFT JOIN devices d ON d.id = a.device_id
       LEFT JOIN LATERAL (
         SELECT sensors, recorded_at FROM device_readings
         WHERE device_id = a.device_id ORDER BY recorded_at DESC LIMIT 1
       ) dr ON true
       WHERE a.field_id = $1 AND a.status = 'active'
       ORDER BY a.assigned_at DESC`,
      [req.params.fieldId]
    );
    const devices = rows.map((r) => ({
      deviceId: r.device_id, name: r.name, type: r.type, lastSeen: r.last_seen,
      connection: computeHealth(r.last_seen),
      // The endpoint promises readings: include each device's latest one
      // instead of only echoing the assignment (it previously returned none).
      latestReading: r.latest_sensors || null,
      recordedAt: r.latest_recorded_at || null,
    }));
    res.json({ fieldId: req.params.fieldId, devices });
  } catch (err) {
    res.status(500).json({ error: 'Field readings failed', detail: err.message });
  }
});

module.exports = router;