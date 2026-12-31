/**
 * MQTT topic namespace for the clean PERN deployment.
 *
 * Broker sharing: the original PERN deployment and this clean successor both
 * default to `mqtt://localhost:1883`, and the broker (mosquitto.conf) allows
 * anonymous clients. Topic text is therefore the only routing boundary:
 * device ids alone do NOT isolate the deployments, because
 * `pern/devices/{id}/...` is identical in both.
 *
 * PERN_MQTT_TOPIC_ROOT selects this deployment's namespace. Every component
 * that publishes or subscribes must use the same value (backend, browser
 * client, and device firmware). It defaults to the historical `pern` root so
 * an unconfigured deployment keeps working; isIsolated() reports whether the
 * root actually differs from that shared default.
 */

const DEFAULT_ROOT = 'pern';

function normalizeRoot(value) {
  const raw = String(value == null ? '' : value).trim().replace(/^\/+|\/+$/g, '');
  if (!raw) return DEFAULT_ROOT;
  // Never build malformed topics from an invalid override.
  if (!/^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/.test(raw)) return DEFAULT_ROOT;
  return raw;
}

function topicRoot(env = process.env) {
  return normalizeRoot(env.PERN_MQTT_TOPIC_ROOT);
}

function isIsolated(env = process.env) {
  return topicRoot(env) !== DEFAULT_ROOT;
}

function topic(...parts) {
  return [topicRoot(), ...parts.filter((p) => p !== undefined && p !== null && p !== '')].join('/');
}

// Topic builders shared by the publish/subscribe paths this backend owns.
const sensorData = (deviceId) => topic('sensors', deviceId, 'data');
const sensorDataWildcard = () => topic('sensors', '+', 'data');
const globalData = (sourceType) => topic('global', sourceType, 'data');
const deviceCommand = (deviceId, actuator) => topic('devices', deviceId, 'actuators', actuator, 'command');
const deviceCommandWildcard = (deviceId) => topic('devices', deviceId, 'actuators', '+', 'command');
const deviceConfig = (deviceId) => topic('devices', deviceId, 'config');
const deviceOta = (deviceId) => topic('devices', deviceId, 'ota');
const deviceStatus = (deviceId) => topic('devices', deviceId, 'status');
const deviceHeartbeat = (deviceId) => topic('devices', deviceId, 'heartbeat');

/** True when `topicText` belongs to this deployment's namespace. */
function isOwnTopic(topicText, env = process.env) {
  const root = topicRoot(env);
  const text = String(topicText || '');
  return text === root || text.startsWith(`${root}/`);
}

/**
 * Topic path parts after this deployment's root, or null for a foreign topic.
 * Lets consumers parse device ids without assuming the root is one segment.
 */
function relativeParts(topicText, env = process.env) {
  const text = String(topicText || '');
  if (!isOwnTopic(text, env)) return null;
  const root = topicRoot(env);
  return text === root ? [] : text.slice(root.length + 1).split('/');
}

module.exports = {
  DEFAULT_ROOT,
  normalizeRoot,
  topicRoot,
  isIsolated,
  topic,
  isOwnTopic,
  relativeParts,
  sensorData,
  sensorDataWildcard,
  globalData,
  deviceCommand,
  deviceCommandWildcard,
  deviceConfig,
  deviceOta,
  deviceStatus,
  deviceHeartbeat,
};
