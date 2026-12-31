/**
 * Inbound MQTT channel authorization (device-facing channels).
 *
 * The shared MQTT client lives in server.js; this module is the policy that
 * each inbound message is checked against, so every channel follows the same
 * rules instead of only `<root>/sensors/{id}/data` being checked:
 *
 *  - foreign namespace (another deployment's topic root): rejected.
 *  - sensor data: the historical rule. When ENFORCE_DEVICE_AUTH=true a valid
 *    per-device API key is required; otherwise accepted (the device is
 *    auto-registered downstream).
 *  - device feedback/control channels (status, heartbeat, actuator status,
 *    OTA status, config ack): the device must be registered in this
 *    deployment, and when ENFORCE_DEVICE_AUTH=true a valid per-device API key
 *    is required as well.
 *  - a payload `device` that disagrees with the topic's device id is rejected
 *    (topic is authoritative; the payload cannot claim another device).
 *
 * authorizeInbound() is async because key verification and device lookup are
 * database-backed. It returns { accepted, channel, deviceId, reason } and
 * never throws.
 */

const mqttTopics = require('./mqtt-topics');

const DEVICE_CHANNELS = new Set([
  'sensor_data', 'device_status', 'device_heartbeat', 'actuator_status', 'ota_status', 'config_ack',
]);

/** Classify a topic into a channel + topic-supplied device id. */
function classifyTopic(topicText, env = process.env) {
  const rel = mqttTopics.relativeParts(topicText, env);
  if (rel === null) return { kind: 'foreign', deviceId: null };
  if (rel[0] === 'sensors' && rel[2] === 'data') return { kind: 'sensor_data', deviceId: rel[1] || null };
  if (rel[0] === 'devices') {
    const deviceId = rel[1] || null;
    if (rel[2] === 'status' && rel.length === 3) return { kind: 'device_status', deviceId };
    if (rel[2] === 'heartbeat' && rel.length === 3) return { kind: 'device_heartbeat', deviceId };
    if (rel[2] === 'actuators' && rel[4] === 'status') return { kind: 'actuator_status', deviceId };
    if (rel[2] === 'ota' && rel[3] === 'status') return { kind: 'ota_status', deviceId };
    if (rel[2] === 'config' && rel[3] === 'ack') return { kind: 'config_ack', deviceId };
    return { kind: 'device_other', deviceId };
  }
  // Legacy single-segment actuator feedback topic has no device in the topic.
  if (rel.length === 1 && rel[0] === 'actuator-status') return { kind: 'actuator_status', deviceId: null };
  return { kind: 'other', deviceId: null };
}

function reject(reason, channel, deviceId = null) {
  return { accepted: false, reason, channel, deviceId };
}

/**
 * @param {object} input
 * @param {string} input.topic  raw MQTT topic
 * @param {object} [input.payload] parsed JSON payload
 * @param {object} [input.env]  environment (tests/config)
 * @param {object} [input.deps] { verifyDeviceApiKey, getDevice } injectable for tests
 */
async function authorizeInbound({ topic, payload = {}, env = process.env, deps = {} }) {
  try {
    const channel = classifyTopic(topic, env);
    if (channel.kind === 'foreign') return reject('foreign_namespace', channel.kind);
    if (!DEVICE_CHANNELS.has(channel.kind)) return { accepted: true, channel: channel.kind, deviceId: channel.deviceId };

    const claimed = payload && typeof payload.device === 'string' && payload.device.trim()
      ? payload.device.trim()
      : null;
    // The topic names the device for every channel except the legacy
    // actuator-status topic; a payload may never claim a different device.
    if (channel.deviceId && claimed && claimed !== channel.deviceId) {
      return reject('device_mismatch', channel.kind, channel.deviceId);
    }
    const deviceId = channel.deviceId || claimed;
    if (!deviceId) return reject('missing_device_id', channel.kind);

    const enforce = env.ENFORCE_DEVICE_AUTH === 'true';
    if (enforce) {
      const verify = deps.verifyDeviceApiKey
        || require('../middleware/device-auth').verifyDeviceApiKey;
      const ok = await verify(deviceId, payload.apiKey || '');
      if (!ok) return reject('invalid_device_key', channel.kind, deviceId);
    }

    if (channel.kind !== 'sensor_data') {
      const getDevice = deps.getDevice || require('../db').getDevice;
      const device = await getDevice(deviceId).catch(() => null);
      if (!device) return reject('unknown_device', channel.kind, deviceId);
    }

    return { accepted: true, channel: channel.kind, deviceId };
  } catch (err) {
    return reject(`internal_error: ${err.message}`, 'error');
  }
}

module.exports = {
  DEVICE_CHANNELS,
  classifyTopic,
  authorizeInbound,
};
