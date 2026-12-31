/**
 * MQTT Protocol Adapter (Main Protocol)
 * Uses the shared MQTT client from server.js to avoid duplicate connections.
 */

const ProtocolAdapter = require('./protocol-adapter');
const logger = require('../utils/logger');
const mqttTopics = require('./mqtt-topics');

class MqttAdapter extends ProtocolAdapter {
  constructor(brokerUrl = 'mqtt://localhost:1883') {
    super('MQTT');
    this.brokerUrl = brokerUrl;
    this.client = null;
    // True only when this adapter created the client itself (connect()
    // fallback). A client injected via setClient() belongs to server.js and
    // must never be ended here.
    this.ownsClient = false;
    this.dataCallback = null;
    this._boundClient = null;
  }

  // Attach connect/close listeners once per client: setClient() may be called
  // repeatedly and duplicate listeners would leak.
  _bindLifecycle(client) {
    if (this._boundClient === client) return;
    this._boundClient = client;
    client.on('connect', () => { this.isConnected = true; });
    client.on('close', () => { this.isConnected = false; });
  }

  setClient(sharedClient) {
    if (!sharedClient) return;
    // Adopt the shared client, closing a fallback connection we own first.
    if (this.ownsClient) this._closeOwnedClient();
    this.client = sharedClient;
    this.ownsClient = false;
    this.isConnected = Boolean(sharedClient.connected);
    this._bindLifecycle(sharedClient);
  }

  connect(mqttLib) {
    if (this.client) return;
    // Fallback: create own client only if no shared client is set.
    // mqttLib is injectable for tests/embedding; defaults to the mqtt package.
    const mqtt = mqttLib || require('mqtt');
    const client = mqtt.connect(this.brokerUrl);
    this.client = client;
    this.ownsClient = true;
    this._bindLifecycle(client);

    client.on('connect', () => {
      logger.info('[MQTT Adapter] Connected', { brokerUrl: this.brokerUrl });
      this.isConnected = true;
      client.subscribe(mqttTopics.sensorDataWildcard());
    });

    client.on('error', (err) => {
      // mqtt.js keeps retrying after an error; the owned client is closed by
      // disconnect()/setClient(). Log so the failure is visible, not silent.
      logger.error('[MQTT Adapter] Client error', { error: err.message });
    });

    client.on('message', (topic, message) => {
      try {
        const payload = JSON.parse(message.toString());
        if (topic.includes('/sensors/') && payload.sensors && this.dataCallback) {
          const device = topic.split('/')[2];
          this.dataCallback({
            device: device || payload.device || 'unknown',
            timestamp: payload.timestamp || Date.now(),
            sensors: payload.sensors,
            protocol: 'mqtt'
          });
        }
      } catch (err) {
        logger.error('[MQTT Adapter] Parse error', { error: err.message });
      }
    });
  }

  _closeOwnedClient() {
    if (this.client && this.ownsClient) {
      try {
        this.client.end(true);
      } catch (err) {
        logger.warn('[MQTT Adapter] Failed to close client', { error: err.message });
      }
    }
    this.client = null;
    this.ownsClient = false;
    this._boundClient = null;
    this.isConnected = false;
  }

  disconnect() {
    // Only the fallback client is ours to close; the shared server.js client
    // is shut down by the server itself.
    this._closeOwnedClient();
    logger.info('[MQTT Adapter] Disconnected');
  }

  sendCommand(deviceId, command) {
    if (!this.client || !this.isConnected) {
      return { success: false, message: 'MQTT not connected' };
    }

    const topic = mqttTopics.deviceCommand(deviceId, command.actuator || 'relay');
    this.client.publish(topic, JSON.stringify(command));

    return { success: true };
  }
}

module.exports = MqttAdapter;
