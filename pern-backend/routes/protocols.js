/**
 * Protocol Status API
 */

const express = require('express');
const router = express.Router();
const protocolManager = require('../protocols/protocol-manager');
const mqttTopics = require('../protocols/mqtt-topics');
const db = require('../db');
const logger = require('../utils/logger');

/**
 * GET /api/protocols/status
 * Responds with BOTH shapes because two clients exist:
 *  - `protocols`: { [name]: connected } map consumed by the frontend
 *    ProtocolStatus / SystemStatus pages.
 *  - `adapters`: the original [{ name, connected }] list (kept for
 *    backward-compatible API consumers).
 */
router.get('/status', (req, res) => {
  const adapters = protocolManager.getStatus();
  // MQTT is managed by server.js and stored on the app — check req.app
  const mqttClient = req.app.get('mqttClient');
  if (mqttClient && !adapters.some(p => p.name === 'MQTT')) {
    adapters.push({ name: 'MQTT', connected: Boolean(mqttClient.connected) });
  }
  const protocols = {};
  for (const p of adapters) protocols[p.name] = Boolean(p.connected);
  res.json({
    protocols,
    adapters,
    // Broker sharing is a real deployment hazard: the original PERN app and
    // this clean successor can point at the same Mosquitto broker. Until the
    // topic root is changed everywhere (backend, browser client, firmware)
    // the two deployments share `pern/...` topics.
    mqtt: {
      topic_root: mqttTopics.topicRoot(),
      isolated: mqttTopics.isIsolated(),
    },
    timestamp: new Date().toISOString()
  });
});

// Get connected devices per protocol
router.get('/devices', async (req, res) => {
  try {
    const devices = await db.getDevices();
    const protocols = protocolManager.getStatus();

    const devicesByProtocol = {};
    for (const proto of protocols) {
      devicesByProtocol[proto.name] = {
        connected: proto.connected,
        deviceCount: devices.filter(d => {
          if (proto.name === 'MQTT') return d.type === 'mqtt' || d.type === 'esp32' || d.type === 'nodemcu';
          if (proto.name === 'HTTP') return d.type === 'http' || d.type === 'http-device';
          if (proto.name === 'WebSocket') return d.type === 'websocket' || d.type === 'ws-device';
          return false;
        }).length,
      };
    }

    res.json({
      protocols: devicesByProtocol,
      totalDevices: devices.length,
      devices: devices.slice(0, 50),
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    logger.error('[Protocols] Failed to list devices', { error: err.message });
    res.json({ protocols: {}, totalDevices: 0, devices: [], timestamp: new Date().toISOString() });
  }
});

module.exports = router;
