# MQTT isolation between the original PERN app and PERN-Clean

## Current situation (verified 2026-12-23)

- Both deployments default to the same broker (`MQTT_BROKER=mqtt://localhost:1883`).
- The broker config in this repo (`mosquitto.conf`) allows anonymous clients and
  declares two listeners: `1883` (MQTT) and `9001` (MQTT over WebSocket).
- In the running local broker only **1883** is reachable. A TCP probe of 9001
  fails, and an mqtt-over-WebSocket connect to `ws://localhost:9001` errors.
  The browser "live MQTT" client therefore cannot connect locally even though
  the backend's TCP link is up. (The k8s manifest does expose 9001, so this is
  a deployment/config issue, not a code one.)
- Topic names are identical in both deployments: `pern/sensors/{device}/data`,
  `pern/devices/{device}/...`. Device ids alone do not isolate anything.

## What this backend does about it

- `protocols/mqtt-topics.js` is the single topic builder. `PERN_MQTT_TOPIC_ROOT`
  selects the namespace (default `pern` for backward compatibility).
  `isIsolated()` is false while the root is the shared default, and
  `GET /api/protocols/status` reports `{ topic_root, isolated }`.
- Publishing paths owned by this backend use the builder: global ingestion,
  protocol adapter commands, the device actuator/config routes, and the
  automation engine.
- Device ownership gates: actuator/config/OTA routes only address devices
  registered in this deployment and owned by the caller's organization
  (unknown ids are 404 with a tenant context), and the automation engine will
  not publish an actuator command unless the target device exists and belongs
  to the rule's organization.

## Inbound channel authorization

`protocols/mqtt-inbound-auth.js` defines the policy for every device-facing
channel: foreign namespace rejected; payload `device` may not disagree with the
topic device; the sensor channel keeps its historical rule (device API key
required only when `ENFORCE_DEVICE_AUTH=true`); device feedback/control
channels (status, heartbeat, actuator status, OTA status, config ack) also
require the device to be registered in this deployment, and the same key check
when enforcement is on.

`server.js` owns the shared MQTT client and is not part of this change, so the
policy is not yet wired into its message handler. Wiring is one call per
message before the channel handlers:

```js
const { authorizeInbound } = require('./protocols/mqtt-inbound-auth');
const verdict = await authorizeInbound({ topic, payload });
if (!verdict.accepted) {
  logger.warn('[MQTT] Rejected inbound message', { channel: verdict.channel, reason: verdict.reason });
  return;
}
```

The `routes/actuators.js` HTTP command path now applies the same device
ownership policy as `routes/devices.js` (foreign/unknown device → uniform 404).

## What still has to change for full isolation

1. Point the clean deployment at a **different broker** (or a broker ACL /
   credentials that only grant its namespace). This is the only complete fix
   because anonymous clients can subscribe to anything.
2. If a namespace is used instead, set `PERN_MQTT_TOPIC_ROOT` identically for:
   - backend `server.js` subscriptions (`pern/sensors/+/data`, `pern/devices/...`),
   - `routes/actuators.js` and `services/mqtt-ota.js` publishers,
   - the frontend MQTT client (`VITE_MQTT_BROKER_WS` and its topic filters),
   - device firmware.
3. Restrict the broker (disable `allow_anonymous`, per-deployment credentials).
4. Expose port 9001 from the broker if the browser client is expected to use
   live MQTT; otherwise disable the live-MQTT toggle in the UI.
