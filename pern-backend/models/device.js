/**
 * Device Model
 * Devices, device readings, device health, firmware versions, device metadata,
 * device API keys, and actuator commands.
 */

const { pool, withFallback, memory } = require('./connection');
const logger = require('../utils/logger');
const { normalizeProvenance, normalizeSource } = require('../lib/provenance');

// ============================================================
// DEVICES
// ============================================================

async function upsertDevice(device) {
  const { id, name, type, region, status, lastSeen } = device;
  const seenAt = new Date(lastSeen || Date.now());
  const orgId = device.organization_id ?? device.organizationId ?? null;
  try {
    // Tenant-aware variant: organization_id is only written when the caller
    // supplies one (seed/internal writes keep the column default). On conflict
    // an existing owner is never reassigned.
    if (orgId) {
      return await withFallback(() => pool.query(
        `INSERT INTO devices (id, name, type, region, status, last_seen, organization_id)
         VALUES ($1::text, COALESCE(NULLIF($2::text, ''), $1::text), COALESCE(NULLIF($3::text, ''), 'Generic'), $4::text, COALESCE(NULLIF($5::text, ''), 'online'), $6::timestamp, $7::text)
         ON CONFLICT (id) DO UPDATE SET
           name = COALESCE(NULLIF($2, ''), devices.name),
           type = COALESCE(NULLIF($3, ''), devices.type),
           region = COALESCE($4, devices.region),
           status = COALESCE(NULLIF($5, ''), devices.status),
           last_seen = $6,
           organization_id = COALESCE(devices.organization_id, EXCLUDED.organization_id)`,
        [id, name || '', type || '', region || null, status || '', seenAt, orgId]
      ));
    }
    // Partial-update semantics: a PUT that omits name/type/region/status must
    // not reset them to defaults. The same parameters are reused inside the
    // DO UPDATE clause so an omitted value keeps the stored column.
    return await withFallback(() => pool.query(
      `INSERT INTO devices (id, name, type, region, status, last_seen)
       VALUES ($1::text, COALESCE(NULLIF($2::text, ''), $1::text), COALESCE(NULLIF($3::text, ''), 'Generic'), $4::text, COALESCE(NULLIF($5::text, ''), 'online'), $6::timestamp)
       ON CONFLICT (id) DO UPDATE SET
         name = COALESCE(NULLIF($2, ''), devices.name),
         type = COALESCE(NULLIF($3, ''), devices.type),
         region = COALESCE($4, devices.region),
         status = COALESCE(NULLIF($5, ''), devices.status),
         last_seen = $6`,
      [id, name || '', type || '', region || null, status || '', seenAt]
    ));
  } catch (err) { logger.warn("[DB] upsertDevice failed", { error: err.message });
    memory.devices = memory.devices || {};
    const existing = memory.devices[id] || {};
    memory.devices[id] = {
      id,
      name: name || existing.name || id,
      type: type || existing.type || 'Generic',
      region: region || existing.region || null,
      status: status || existing.status || 'online',
      last_seen: seenAt,
    };
  }
}

// devices.status is a connection flag that touchDevice()/heartbeat only ever
// write as 'online', so stale devices would be listed as online forever.
// Derive online/offline from last_seen freshness for the list response; the
// detailed multi-dimensional state stays in GET /devices/:id/health-status.
// A stored non-online status is preserved (never upgraded) so a device marked
// offline by an operator or seed is not silently reported online.
const DEVICE_ONLINE_WINDOW_MS = 5 * 60 * 1000;

function deriveDeviceStatus(storedStatus, lastSeen, now = Date.now()) {
  if (storedStatus && storedStatus !== 'online') return storedStatus;
  const seen = lastSeen ? new Date(lastSeen).getTime() : NaN;
  if (!Number.isFinite(seen)) return 'offline';
  return now - seen <= DEVICE_ONLINE_WINDOW_MS ? 'online' : 'offline';
}

async function getDevices(orgId = null) {
  try {
    const result = await withFallback(() => pool.query(
      orgId
        ? `SELECT id, name, type, status, last_seen, organization_id FROM devices WHERE organization_id = $1 ORDER BY last_seen DESC`
        : `SELECT id, name, type, status, last_seen FROM devices ORDER BY last_seen DESC`,
      orgId ? [orgId] : []
    ));
    const now = Date.now();
    return result.rows.map(r => ({ ...r, status: deriveDeviceStatus(r.status, r.last_seen, now) }));
  } catch (err) { logger.warn("[DB] getDevices failed", { error: err.message });
    const now = Date.now();
    return Object.values(memory.devices || {})
      .map(r => ({ ...r, status: deriveDeviceStatus(r.status, r.last_seen, now) }));
  }
}

async function getDevice(id, orgId = null) {
  try {
    const result = orgId
      ? await pool.query(`SELECT * FROM devices WHERE id = $1 AND organization_id = $2`, [id, orgId])
      : await pool.query(`SELECT * FROM devices WHERE id = $1`, [id]);
    return result.rows[0] || null;
  } catch (err) { logger.warn("[DB] getDevice failed", { error: err.message });
    return null;
  }
}

async function deleteDevice(id) {
  try {
    return await pool.query(`DELETE FROM devices WHERE id = $1`, [id]);
  } catch (err) { logger.warn("[DB] deleteDevice failed", { error: err.message });
  }
}

// ---- Device API keys (per-device authentication) ----

async function storeDeviceApiKey(deviceId, keyHash) {
  try {
    return await withFallback(() => pool.query(
      `INSERT INTO device_api_keys (device_id, key_hash) VALUES ($1, $2)
       ON CONFLICT (device_id) DO UPDATE SET key_hash = EXCLUDED.key_hash, created_at = NOW()`,
      [deviceId, keyHash]
    ));
  } catch (err) { logger.warn("[DB] storeDeviceApiKey failed", { error: err.message });
    memory.deviceApiKeys[deviceId] = { key_hash: keyHash, created_at: new Date() };
  }
}

async function getDeviceApiKeyHash(deviceId) {
  try {
    const result = await withFallback(() => pool.query(
      `SELECT key_hash FROM device_api_keys WHERE device_id = $1`, [deviceId]
    ));
    return result.rows[0]?.key_hash || null;
  } catch (err) { logger.warn("[DB] getDeviceApiKeyHash failed", { error: err.message });
    return memory.deviceApiKeys[deviceId]?.key_hash || null;
  }
}

async function revokeDeviceApiKey(deviceId) {
  try {
    await withFallback(() => pool.query(`DELETE FROM device_api_keys WHERE device_id = $1`, [deviceId]));
  } catch (err) { logger.warn("[DB] revokeDeviceApiKey failed", { error: err.message });
    delete memory.deviceApiKeys[deviceId];
  }
}

async function deviceHasApiKey(deviceId) {
  const hash = await getDeviceApiKeyHash(deviceId);
  return Boolean(hash);
}

// ============================================================
// DEVICE READINGS
// ============================================================

async function getDeviceReadings(deviceId, limit = 50) {
  try {
    const result = await withFallback(() => pool.query(
      `SELECT id, device_id, sensors, recorded_at, COALESCE(provenance, 'unknown') AS provenance, COALESCE(source, '') AS source,
              COALESCE(source_type, 'unknown') AS source_type, source_id, observed_at,
              latitude, longitude, location_id, measurement_method, calibration_id,
              sequence_number, raw_value, derived_from, metadata
       FROM device_readings WHERE device_id = $1 ORDER BY recorded_at DESC LIMIT $2`,
      [deviceId, limit]
    ));
    return result.rows;
  } catch (err) { logger.warn("[DB] getDeviceReadings failed", { error: err.message }); }

  if (!memory.deviceReadings[deviceId]) return [];
  return (memory.deviceReadings[deviceId] || []).slice(-limit).reverse().map(r => ({
    ...r,
    provenance: r.provenance || 'unknown',
    source: r.source || '',
  }));
}

// Accept epoch ms, numeric strings or ISO strings; an invalid timestamp falls
// back to server time (same policy as lib/timestamps.sanitizeTimestamp).
function toObservedAt(timestamp) {
  if (timestamp === undefined || timestamp === null || timestamp === '') return new Date();
  const ms = Number(timestamp);
  const parsed = Number.isFinite(ms) ? new Date(ms) : new Date(timestamp);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

async function saveDeviceReading(deviceId, sensors, meta = {}) {
  const provenance = normalizeProvenance(meta.provenance);
  const source = normalizeSource(meta.source);
  const sourceType = meta.source_type || provenance || 'unknown';
  const sourceId = meta.source_id || deviceId || '';
  const observedAt = toObservedAt(meta.timestamp);
  const seqNum = meta.seq != null ? Number(meta.seq) : (meta.sequence != null ? Number(meta.sequence) : null);
  const rawValue = meta.raw_value ? (typeof meta.raw_value === 'string' ? meta.raw_value : JSON.stringify(meta.raw_value)) : JSON.stringify(sensors);
  const metadata = meta.metadata ? (typeof meta.metadata === 'string' ? meta.metadata : JSON.stringify(meta.metadata)) : '{}';
  try {
    // Idempotency guard (mirrors saveSensorReading): devices retry identical
    // payloads after HTTP timeouts or MQTT redelivery. The key is
    // (device_id, observed_at, sensors) so a retry is skipped while a
    // different payload at the same instant is still stored. Explicit casts
    // are required: with INSERT ... SELECT PostgreSQL cannot deduce parameter
    // types consistently (42P08). No schema change and no effect on existing
    // rows (observed_at is NULL on legacy rows, which simply never match).
    return await withFallback(() => pool.query(
      `INSERT INTO device_readings (device_id, sensors, provenance, source, source_type, source_id, observed_at, measurement_method, sequence_number, raw_value, metadata)
       SELECT $1::text, $2::jsonb, $3::text, $4::text, $5::text, $6::text, $7::timestamp, $8::text, $9::bigint, $10::jsonb, $11::jsonb
       WHERE NOT EXISTS (
         SELECT 1 FROM device_readings
         WHERE device_id = $1::text AND observed_at = $7::timestamp AND sensors = $2::jsonb
       )`,
      [deviceId, sensors, provenance, source, sourceType, sourceId, observedAt, meta.measurement_method || 'direct', seqNum, rawValue, metadata]
    ));
  } catch (err) { logger.warn("[DB] saveDeviceReading failed", { error: err.message });
    if (!memory.deviceReadings[deviceId]) memory.deviceReadings[deviceId] = [];
    memory.deviceReadings[deviceId].push({ sensors, recorded_at: new Date(), provenance, source, source_type: sourceType, sequence_number: seqNum });
    if (memory.deviceReadings[deviceId].length > 500) memory.deviceReadings[deviceId].splice(0, memory.deviceReadings[deviceId].length - 500);
  }
}

// ============================================================
// DEVICE HEALTH
// ============================================================

async function saveDeviceHealth(data) {
  const client = await pool.connect();
  try {
    await client.query(`
      INSERT INTO device_health (device_id, rssi, free_heap, uptime_seconds, firmware_version, ip_address, wifi_channel, cpu_freq, actuators)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
    `, [
      data.deviceId,
      data.rssi ?? null,
      data.freeHeap ?? null,
      data.uptime ?? null,
      data.firmwareVersion ?? null,
      data.ip ?? null,
      data.wifiChannel ?? null,
      data.cpuFreq ?? null,
      JSON.stringify(data.actuators || {}),
    ]);

    await client.query(`
      INSERT INTO devices (id, name, type, status, last_seen)
      VALUES ($1, $1, 'ESP32', 'online', NOW())
      ON CONFLICT (id) DO UPDATE SET status = 'online', last_seen = NOW()
    `, [data.deviceId]);
  } finally {
    client.release();
  }
}

async function getLatestDeviceHealth(deviceId) {
  try {
    const { rows } = await pool.query(`
      SELECT * FROM device_health WHERE device_id = $1 ORDER BY recorded_at DESC LIMIT 1
    `, [deviceId]);
    return rows[0] || null;
  } catch (err) { logger.warn("[DB] getLatestDeviceHealth failed", { error: err.message });
    return null;
  }
}

async function getDeviceHealthHistory(deviceId, limit = 50) {
  try {
    const { rows } = await pool.query(`
      SELECT * FROM device_health WHERE device_id = $1 ORDER BY recorded_at DESC LIMIT $2
    `, [deviceId, limit]);
    return rows;
  } catch (err) { logger.warn("[DB] getDeviceHealthHistory failed", { error: err.message });
    return [];
  }
}

// ============================================================
// FIRMWARE VERSIONS
// ============================================================

async function getFirmwareVersions(deviceType) {
  try {
    const query = deviceType
      ? `SELECT * FROM firmware_versions WHERE device_type = $1 ORDER BY released_at DESC`
      : `SELECT * FROM firmware_versions ORDER BY released_at DESC`;
    const params = deviceType ? [deviceType] : [];
    const result = await pool.query(query, params);
    return result.rows;
  } catch (err) { logger.warn("[DB] getFirmwareVersions failed", { error: err.message });
    return [];
  }
}

async function getLatestFirmware(deviceType) {
  try {
    const result = await pool.query(
      `SELECT * FROM firmware_versions WHERE device_type = $1 ORDER BY released_at DESC LIMIT 1`,
      [deviceType]
    );
    return result.rows[0] || null;
  } catch (err) { logger.warn("[DB] getLatestFirmware failed", { error: err.message });
    return null;
  }
}

async function saveFirmwareVersion(fw) {
  try {
    return await pool.query(
      `INSERT INTO firmware_versions (device_type, version, changelog, download_url)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (device_type, version) DO UPDATE SET changelog = EXCLUDED.changelog, download_url = EXCLUDED.download_url`,
      [fw.device_type, fw.version, fw.changelog || '', fw.download_url || '']
    );
  } catch (err) { logger.warn("[DB] saveFirmwareVersion failed", { error: err.message });
  }
}

async function deleteFirmwareVersion(id) {
  try {
    return await pool.query(`DELETE FROM firmware_versions WHERE id = $1`, [id]);
  } catch (err) { logger.warn("[DB] deleteFirmwareVersion failed", { error: err.message });
  }
}

// ============================================================
// DEVICE METADATA
// ============================================================

// Columns of device_metadata that upsertDeviceMetadata writes directly.
// Any other top-level key carrying a calibration-shaped object
// ({ offset, multiplier, ... }) is a per-sensor calibration entry posted by
// the Calibration page (POST /devices/:id/metadata passes the body through
// with .passthrough()); those entries are persisted inside the config JSON.
const DEVICE_METADATA_COLUMNS = new Set([
  'device_id', 'firmware_version', 'location_lat', 'location_lng',
  'description', 'tags', 'config',
]);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isCalibrationEntry(v) {
  return isPlainObject(v)
    && (Object.prototype.hasOwnProperty.call(v, 'offset')
      || Object.prototype.hasOwnProperty.call(v, 'multiplier'));
}

// Null-safety for calibration entries: a null/non-finite offset must never
// reach clients (the Calibration page reads entry.offset unguarded) or be
// persisted. Missing/null offset -> 0, missing/null multiplier -> 1.
function normalizeCalibrationEntry(entry) {
  // Number(null) === 0 and Number('') === 0, both finite, so a naive
  // Number() coercion would persist a null multiplier as 0 (silently
  // zeroing calibrated readings). Treat null/undefined/'' as missing.
  const isMissing = (v) => v === null || v === undefined || v === '';
  const offset = isMissing(entry.offset) ? 0 : Number(entry.offset);
  const multiplier = isMissing(entry.multiplier) ? 1 : Number(entry.multiplier);
  return {
    ...entry,
    offset: Number.isFinite(offset) ? offset : 0,
    multiplier: Number.isFinite(multiplier) ? multiplier : 1,
  };
}

async function getDeviceMetadata(deviceId) {
  try {
    const result = await pool.query(`SELECT * FROM device_metadata WHERE device_id = $1`, [deviceId]);
    const row = result.rows[0] || null;
    if (!row) return null;
    // Strip null-valued keys: consumers iterate Object.entries(row) and
    // read entry fields (e.g. calibration `offset`) without a null guard,
    // so a NULL location_lat/last_config_push crashed the Calibration page
    // with "Cannot read properties of null (reading 'offset')". Absent keys
    // behave identically for the internal `existing?.field || default`
    // callers. Calibration entries persisted in config are also surfaced
    // top-level (row keys win on collision) so the page's expected
    // { sensor: { offset, multiplier } } map round-trips.
    const clean = {};
    for (const [k, v] of Object.entries(row)) {
      if (v !== null) clean[k] = v;
    }
    const calibrations = {};
    if (isPlainObject(clean.config)) {
      for (const [k, v] of Object.entries(clean.config)) {
        if (isCalibrationEntry(v)) calibrations[k] = normalizeCalibrationEntry(v);
      }
    }
    return { ...calibrations, ...clean };
  } catch (err) { logger.warn("[DB] getDeviceMetadata failed", { error: err.message });
    return null;
  }
}

async function upsertDeviceMetadata(meta) {
  // Always merge config with existing to avoid overwriting administrative state
  let mergedConfig = {};
  let existingTags = [];
  try {
    const existing = await pool.query(`SELECT config, tags FROM device_metadata WHERE device_id = $1`, [meta.device_id]);
    if (existing.rows.length > 0) {
      existingTags = Array.isArray(existing.rows[0].tags) ? existing.rows[0].tags : [];
      if (existing.rows[0].config) {
        const existingConfig = typeof existing.rows[0].config === 'string' ? JSON.parse(existing.rows[0].config) : existing.rows[0].config;
        mergedConfig = { ...existingConfig };
      }
    }
  } catch (e) { /* ignore */ }
  // A calibration-only save omits tags: carry the stored ones through instead
  // of letting the column default overwrite them with '[]'.
  const tagsJson = meta.tags == null ? JSON.stringify(existingTags) : JSON.stringify(meta.tags);
  if (meta.config && typeof meta.config === 'object') {
    mergedConfig = { ...mergedConfig, ...meta.config };
  }
  // Persist per-sensor calibration entries posted as top-level keys
  // ({ pm25: { offset, multiplier, lastCalibrated } }). Previously these
  // were silently dropped while the route answered { success: true }, so
  // calibrations never survived a save. Null/non-object entries are
  // dropped; null offsets normalize to 0 (see normalizeCalibrationEntry).
  for (const [key, value] of Object.entries(meta)) {
    if (DEVICE_METADATA_COLUMNS.has(key)) continue;
    if (!isCalibrationEntry(value)) continue;
    mergedConfig[key] = normalizeCalibrationEntry(value);
  }
  const configJson = JSON.stringify(mergedConfig);
  try {
    return await pool.query(
      `INSERT INTO device_metadata (device_id, firmware_version, location_lat, location_lng, description, tags, config)
       VALUES ($1, $2, $3, $4, $5, COALESCE($6::jsonb, '[]'::jsonb), $7)
       ON CONFLICT (device_id) DO UPDATE SET
         firmware_version = COALESCE(NULLIF(EXCLUDED.firmware_version, ''), device_metadata.firmware_version),
         location_lat = COALESCE(EXCLUDED.location_lat, device_metadata.location_lat),
         location_lng = COALESCE(EXCLUDED.location_lng, device_metadata.location_lng),
         description = COALESCE(NULLIF(EXCLUDED.description, ''), device_metadata.description),
         tags = COALESCE(EXCLUDED.tags, device_metadata.tags),
         config = EXCLUDED.config`,
      [meta.device_id, meta.firmware_version || '', meta.location_lat ?? null,
       meta.location_lng ?? null, meta.description || '', tagsJson, configJson]
    );
  } catch (err) { logger.warn("[DB] upsertDeviceMetadata failed", { error: err.message });
  }
}

async function updateDeviceConfigPush(deviceId) {
  try {
    return await pool.query(
      `UPDATE device_metadata SET last_config_push = NOW() WHERE device_id = $1`, [deviceId]
    );
  } catch (err) { logger.warn("[DB] updateDeviceConfigPush failed", { error: err.message });
  }
}

async function getAllDeviceMetadata() {
  try {
    const result = await pool.query(`SELECT * FROM device_metadata ORDER BY created_at DESC`);
    return result.rows;
  } catch (err) { logger.warn("[DB] getAllDeviceMetadata failed", { error: err.message });
    return [];
  }
}

// ============================================================
// ACTUATOR COMMANDS
// ============================================================

async function logActuatorCommand(entry) {
  try {
    return await withFallback(() => pool.query(
      `INSERT INTO actuator_commands (device_id, actuator, command, params, user_id, organization_id, timestamp)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [entry.deviceId, entry.actuator, entry.command, JSON.stringify(entry.params), entry.userId, entry.orgId, entry.timestamp]
    ));
  } catch (err) { logger.warn("[DB] logActuatorCommand failed", { error: err.message });
  }
}

async function getActuatorCommands(orgId, limit = 50) {
  try {
    const query = orgId
      ? `SELECT * FROM actuator_commands WHERE organization_id = $1 ORDER BY created_at DESC LIMIT $2`
      : `SELECT * FROM actuator_commands ORDER BY created_at DESC LIMIT $1`;
    const params = orgId ? [orgId, limit] : [limit];
    const result = await withFallback(() => pool.query(query, params));
    return result.rows;
  } catch (err) { logger.warn("[DB] getActuatorCommands failed", { error: err.message });
    return [];
  }
}

// ============================================================
// DEVICE HEALTH CHECK — determines operational state from telemetry
// ============================================================
async function checkDeviceHealth(deviceId) {
  const now = Date.now();
  const result = {
    deviceId,
    connection: { state: 'UNKNOWN', lastSeen: null, secondsSinceLastSeen: null },
    measurementHealth: { state: 'UNKNOWN', reasons: [] },
    administrative: { state: 'ACTIVE' },
    overall: { state: 'UNKNOWN' },
    evaluatedAt: new Date(now).toISOString(),
    dataSufficiency: 'INSUFFICIENT',
  };

  try {
    const device = await getDevice(deviceId);
    if (!device) {
      result.connection.state = 'UNKNOWN';
      result.measurementHealth.state = 'UNKNOWN';
      result.measurementHealth.reasons.push({ code: 'DEVICE_NOT_FOUND', message: 'Device not found in registry' });
      result.overall.state = 'UNKNOWN';
      result.dataSufficiency = 'INSUFFICIENT';
      return result;
    }

    // Administrative state from device_metadata config (not devices.status which tracks connection)
    let adminState = 'ACTIVE';
    try {
      const meta = await getDeviceMetadata(deviceId);
      if (meta && meta.config && meta.config.administrative_state === 'maintenance') {
        adminState = 'MAINTENANCE';
      }
    } catch (e) { /* default to ACTIVE */ }
    result.administrative.state = adminState;

    // Connection state based on last_seen timestamp
    const lastSeen = device.last_seen ? new Date(device.last_seen).getTime() : 0;
    const ageMs = lastSeen > 0 ? now - lastSeen : Infinity;
    const secondsSinceLastSeen = lastSeen > 0 ? Math.round(ageMs / 1000) : null;
    result.connection.lastSeen = lastSeen > 0 ? new Date(lastSeen).toISOString() : null;
    result.connection.secondsSinceLastSeen = secondsSinceLastSeen;

    const OFFLINE_THRESHOLD_MS = 5 * 60 * 1000;
    const connectionState = (lastSeen > 0 && ageMs <= OFFLINE_THRESHOLD_MS) ? 'ONLINE' : 'OFFLINE';
    result.connection.state = connectionState;

    // Measurement health evaluation
    const reasons = [];
    let invalidCount = 0;
    let validCount = 0;
    const MIN_SAMPLES = 3;
    const EVAL_WINDOW_MINUTES = 60;
    const windowMs = EVAL_WINDOW_MINUTES * 60 * 1000;
    const windowStart = now - windowMs;

    // Count valid/invalid from recent readings
    const readings = await getDeviceReadings(deviceId, 50);
    const recentReadings = readings.filter(r => {
      const ts = r.recorded_at ? new Date(r.recorded_at).getTime() : 0;
      return ts >= windowStart;
    });

    for (const r of recentReadings) {
      const sensors = r.sensors || {};
      // Count each reading exactly once: a DHT22 failure is invalid; a
      // healthy DHT22 flag or any finite numeric sensor is valid. (The old
      // code capped generic valid readings at 1 via Math.max, so a device
      // that never reports dht22_ok could not reach MIN_SAMPLES.)
      const dhtFailed = sensors.dht22_ok === 0;
      const dhtOk = sensors.dht22_ok === 1;
      const hasValid = Object.entries(sensors).some(
        ([k, v]) => typeof v === 'number' && Number.isFinite(v) && k !== 'dht22_ok' && k !== 'ph_calibrated'
      );
      if (dhtFailed) invalidCount++;
      else if (dhtOk || hasValid) validCount++;
      // Check for null/missing calibrated values when raw present
      if (sensors.ph_raw != null && sensors.ph == null && sensors.ph_calibrated === 0) {
        // Raw present but not calibrated — not invalid, just uncalibrated
      }
    }

    const totalSamples = invalidCount + validCount;
    result.dataSufficiency = totalSamples >= MIN_SAMPLES ? 'SUFFICIENT' : 'INSUFFICIENT';

    // Invalid ratio check (only if sufficient samples)
    if (totalSamples >= MIN_SAMPLES) {
      const invalidRatio = totalSamples > 0 ? invalidCount / totalSamples : 0;
      if (invalidRatio > 0.3) {
        reasons.push({
          code: 'HIGH_INVALID_MEASUREMENT_RATE',
          message: 'Invalid readings exceeded the configured threshold',
          invalidCount,
          validCount,
          invalidRatio: Math.round(invalidRatio * 1000) / 1000,
          windowMinutes: EVAL_WINDOW_MINUTES,
        });
      }
    }

    // Sensor disconnection check
    if (readings.length > 0) {
      const latest = readings[0];
      const sensors = latest.sensors || {};
      if (sensors.dht22_ok === 0) {
        reasons.push({ code: 'SENSOR_DISCONNECTED', message: 'DHT22 sensor reporting failures', sensor: 'dht22' });
      }
    }

    // Calibration check
    const health = await getLatestDeviceHealth(deviceId);
    if (health && health.calibration_age_days && health.calibration_age_days > 90) {
      reasons.push({ code: 'CALIBRATION_EXPIRED', message: 'Calibration expired (' + health.calibration_age_days + ' days)', sensor: 'ph' });
    }

    // Determine measurement health state
    if (reasons.length > 0) {
      result.measurementHealth.state = 'DEGRADED';
    } else if (totalSamples >= MIN_SAMPLES) {
      result.measurementHealth.state = 'HEALTHY';
    } else {
      result.measurementHealth.state = 'UNKNOWN';
    }
    result.measurementHealth.reasons = reasons;

    // Overall state: worst of connection, measurement, administrative
    let overall = connectionState;
    if (result.measurementHealth.state === 'DEGRADED') overall = 'DEGRADED';
    if (connectionState === 'OFFLINE') overall = 'OFFLINE';
    if (adminState === 'MAINTENANCE') overall = 'MAINTENANCE';
    result.overall.state = overall;

    return result;
  } catch (err) {
    logger.warn('[DB] checkDeviceHealth failed', { error: err.message });
    result.connection.state = 'UNKNOWN';
    result.measurementHealth.state = 'UNKNOWN';
    result.measurementHealth.reasons.push({ code: 'HEALTH_CHECK_FAILED', message: 'Health check failed: ' + err.message });
    result.overall.state = 'UNKNOWN';
    result.dataSufficiency = 'INSUFFICIENT';
    return result;
  }
}

// ============================================================
// DEVICE ’ ORGANIZATION RESOLUTION (tenant scoping for engines)
// ============================================================
// Short-lived cache: the alert/automation engines resolve the owning org for
// every ingested reading. Disabled under NODE_ENV=test so test doubles that
// swap devices between cases never see a stale value.
const deviceOrgCache = new Map();

async function getDeviceOrganization(deviceId) {
  if (!deviceId) return 'default';
  const ttl = process.env.NODE_ENV === 'test' ? 0 : 30000;
  const cached = deviceOrgCache.get(deviceId);
  if (cached && Date.now() - cached.at < ttl) return cached.org;
  try {
    const result = await pool.query(`SELECT organization_id FROM devices WHERE id = $1`, [deviceId]);
    const org = result.rows[0]?.organization_id || 'default';
    deviceOrgCache.set(deviceId, { org, at: Date.now() });
    if (deviceOrgCache.size > 1000) deviceOrgCache.delete(deviceOrgCache.keys().next().value);
    return org;
  } catch (err) {
    logger.warn('[DB] getDeviceOrganization failed', { error: err.message });
    return 'default';
  }
}

// ============================================================
// DEVICE TOUCH (status + last_seen only, preserves metadata)
// ============================================================
async function touchDevice(deviceId) {
  try {
    return await withFallback(() => pool.query(
      `INSERT INTO devices (id, name, type, status, last_seen) VALUES ($1, $1, 'ESP32', 'online', NOW())
       ON CONFLICT (id) DO UPDATE SET status = 'online', last_seen = NOW()`,
      [deviceId]
    ));
  } catch (err) {
    logger.warn("[DB] touchDevice failed", { error: err.message });
    memory.devices = memory.devices || {};
    if (!memory.devices[deviceId]) {
      memory.devices[deviceId] = { id: deviceId, name: deviceId, type: 'ESP32', status: 'online', last_seen: new Date() };
    } else {
      memory.devices[deviceId].status = 'online';
      memory.devices[deviceId].last_seen = new Date();
    }
  }
}

module.exports = {
  upsertDevice, getDevices, getDevice, deleteDevice, touchDevice, checkDeviceHealth, deriveDeviceStatus, getDeviceOrganization,
  storeDeviceApiKey, getDeviceApiKeyHash, revokeDeviceApiKey, deviceHasApiKey,
  getDeviceReadings, saveDeviceReading,
  saveDeviceHealth, getLatestDeviceHealth, getDeviceHealthHistory,
  getFirmwareVersions, getLatestFirmware, saveFirmwareVersion, deleteFirmwareVersion,
  getDeviceMetadata, upsertDeviceMetadata, updateDeviceConfigPush, getAllDeviceMetadata,
  logActuatorCommand, getActuatorCommands,
};
