/**
 * PERN Source Health Cache
 * Caches source-health snapshots per field to avoid repeated remote calls.
 * TTL: 60 seconds. Single-flight dedup prevents concurrent refreshes.
 */

const cache = new Map(); // fieldId -> { at, value }
const inflight = new Map(); // fieldId -> Promise
const TTL = 60 * 1000;

function get(fieldId) {
  const entry = cache.get(fieldId);
  if (entry && Date.now() - entry.at < TTL) return entry.value;
  return null;
}

function set(fieldId, value) {
  cache.set(fieldId, { at: Date.now(), value });
}

function invalidate(fieldId) {
  cache.delete(fieldId);
}

function getInflight(fieldId) {
  return inflight.get(fieldId) || null;
}

function setInflight(fieldId, promise) {
  inflight.set(fieldId, promise);
}

function clearInflight(fieldId) {
  inflight.delete(fieldId);
}

module.exports = { get, set, invalidate, getInflight, setInflight, clearInflight, TTL };