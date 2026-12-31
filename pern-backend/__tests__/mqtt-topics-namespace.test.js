/**
 * MQTT topic namespace integration (main-agent changes).
 *
 * The clean deployment must be able to move to its own topic root without
 * code changes, while the default stays byte-identical to the historical
 * `pern` namespace so existing firmware keeps working.
 */
const fs = require('fs');
const path = require('path');
const topics = require('../protocols/mqtt-topics');

describe('mqtt topic namespace', () => {
  it('defaults to the historical root for compatibility', () => {
    expect(topics.topicRoot({})).toBe('pern');
    expect(topics.isIsolated({})).toBe(false);
    expect(topics.sensorData('dev-1')).toBe('pern/sensors/dev-1/data');
  });

  it('honours a deployment-specific root', () => {
    const env = { PERN_MQTT_TOPIC_ROOT: 'pern-clean' };
    expect(topics.topicRoot(env)).toBe('pern-clean');
    expect(topics.isIsolated(env)).toBe(true);
    expect(topics.sensorDataWildcard()).toBe('pern/sensors/+/data');
  });

  it('rejects malformed roots instead of building broken topics', () => {
    expect(topics.normalizeRoot('bad root!')).toBe('pern');
    expect(topics.normalizeRoot('/pern-clean/')).toBe('pern-clean');
    expect(topics.normalizeRoot('team/pern')).toBe('team/pern');
  });

  it('parses device ids regardless of root depth', () => {
    expect(topics.relativeParts('pern/devices/d1/heartbeat', {}))
      .toEqual(['devices', 'd1', 'heartbeat']);
    const env = { PERN_MQTT_TOPIC_ROOT: 'team/pern' };
    expect(topics.relativeParts('team/pern/devices/d2/ota/status', env))
      .toEqual(['devices', 'd2', 'ota', 'status']);
    // Foreign deployment topics are never parsed as ours.
    expect(topics.relativeParts('pern/devices/d1/heartbeat', env)).toBeNull();
  });

  it('server.js subscribes through the builder, not literal topics', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    expect(src).not.toMatch(/subscribe\('pern\//);
    expect(src).toMatch(/mqttTopics\.sensorDataWildcard\(\)/);
  });
});
