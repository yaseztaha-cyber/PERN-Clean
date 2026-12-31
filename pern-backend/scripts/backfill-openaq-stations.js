#!/usr/bin/env node
/**
 * Phase 11 Stage-2 W2 — Bounded OpenAQ historical backfill.
 *
 * Discovers OpenAQ v3 locations near a point, fetches hourly per-sensor
 * measurements for a bounded window, groups them into external_readings
 * rows (one row per station per observed hour, same shape the live
 * ingestion path persists), and inserts ONLY parameter values that are not
 * already stored.
 *
 * Idempotency: external_readings has no unique constraint (verified
 * 2026-12-30: PK only), so dedupe is query-before-insert on
 * (source_type='openaq', source_id, observed_at, parameter). Re-running
 * inserts nothing already present. Existing rows are never updated/deleted.
 *
 * Safety: dry-run by default; --write is required to insert. The target
 * database must be pern_clean_dev unless --allow-any-db is passed. No
 * simulated data is ever written: the adapter's historical functions throw
 * on failure instead of falling back.
 *
 * RETENTION CONFLICT (verified live 2026-12-30): services/data-retention.js
 * deletes external_readings rows with timestamp older than 90 days, hourly.
 * The live OpenAQ path sets timestamp = observed_at, so historical rows
 * (observed 2025) are purged within one retention cycle — a first W2 write
 * of 717 rows was deleted this way. This script therefore defaults to
 * timestamp = observed_at (matching the live path) but REFUSES --write when
 * the window is retention-expired unless --timestamp-retrieval is passed,
 * which stamps timestamp = retrieval instant while observed_at keeps the
 * true provider time (retrieved_at is NOW() either way). The retention rule
 * itself is orchestrator-owned and flagged in docs/phase11/W2_PROGRESS.md.
 *
 * Usage:
 *   node scripts/backfill-openaq-stations.js [--dry-run|--write]
 *     [--lat 30.05] [--lng 31.25] [--radius-m 25000] [--max-stations 5]
 *     [--days 30] | [--from ISO --to ISO]
 *     [--params pm25,no2,o3] [--page-size 500] [--max-pages 10]
 */
const path = require('path');
try { require('dotenv').config({ path: path.join(__dirname, '..', '.env') }); } catch { /* env may be preset */ }
const { Client } = require('pg');
const openaq = require('../services/sources/openaq-source');
const normalizer = require('../services/data-normalizer');

const ALLOWED_PARAMS = new Set(['pm25', 'no2', 'o3']);

function parseArgs(argv) {
  const args = {
    write: false, lat: 30.05, lng: 31.25, radiusM: 25000, maxStations: 5,
    days: 30, from: null, to: null, params: ['pm25', 'no2', 'o3'],
    pageSize: 500, maxPages: 10, allowAnyDb: false, timestampRetrieval: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => argv[++i];
    if (a === '--write') args.write = true;
    else if (a === '--dry-run') args.write = false;
    else if (a === '--allow-any-db') args.allowAnyDb = true;
    else if (a === '--timestamp-retrieval') args.timestampRetrieval = true;
    else if (a === '--lat') args.lat = Number(val());
    else if (a === '--lng') args.lng = Number(val());
    else if (a === '--radius-m') args.radiusM = Number(val());
    else if (a === '--max-stations') args.maxStations = Number(val());
    else if (a === '--days') args.days = Number(val());
    else if (a === '--from') args.from = val();
    else if (a === '--to') args.to = val();
    else if (a === '--params') args.params = String(val()).split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--page-size') args.pageSize = Number(val());
    else if (a === '--max-pages') args.maxPages = Number(val());
    else throw new Error(`unknown argument: ${a}`);
  }
  args.maxStations = Math.min(20, Math.max(1, Math.round(args.maxStations) || 5));
  args.pageSize = Math.min(1000, Math.max(1, Math.round(args.pageSize) || 500));
  args.maxPages = Math.min(50, Math.max(1, Math.round(args.maxPages) || 10));
  args.params = args.params.filter((p) => ALLOWED_PARAMS.has(p));
  if (!args.params.length) throw new Error('--params must include at least one of pm25,no2,o3');
  if (!Number.isFinite(args.lat) || !Number.isFinite(args.lng)) throw new Error('--lat/--lng must be finite');
  return args;
}

function windowFor(args, nowMs = Date.now()) {
  const toMs = args.to ? Date.parse(args.to) : nowMs;
  const days = Math.min(92, Math.max(1, Math.round(args.days) || 30));
  const fromMs = args.from ? Date.parse(args.from) : toMs - days * 86400000;
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) throw new Error('invalid backfill window');
  return { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() };
}

/**
 * Group parsed sensor measurements into per-station hourly rows.
 * Input items: {station, sensor, measurement:{parameter,value,unit,observed_at}}
 * Returns {groups:[{station, observed_at, parameters:{param:{value,unit}}}],
 *          rejected:{negative, unsupported_param, duplicate_in_fetch}}
 * Later values for the same (station,hour,param) win and are counted as
 * duplicates-in-fetch (pagination overlap guard).
 */
function groupMeasurements(items, params) {
  const wanted = new Set(params);
  const rejected = { negative: 0, unsupported_param: 0, duplicate_in_fetch: 0 };
  const byKey = new Map();
  for (const { station, measurement } of items) {
    if (!wanted.has(measurement.parameter)) { rejected.unsupported_param++; continue; }
    if (measurement.value < 0) { rejected.negative++; continue; }
    const key = `${station.source_id}|${measurement.observed_at}`;
    let g = byKey.get(key);
    if (!g) {
      g = { station, observed_at: measurement.observed_at, parameters: {} };
      byKey.set(key, g);
    }
    if (g.parameters[measurement.parameter] !== undefined) rejected.duplicate_in_fetch++;
    g.parameters[measurement.parameter] = { value: measurement.value, unit: measurement.unit };
  }
  const groups = [...byKey.values()].sort((a, b) => a.observed_at.localeCompare(b.observed_at));
  return { groups, rejected };
}

/** Existing (source_id|observed_at_iso|parameter) keys from DB rows. */
function existingParamKeys(rows) {
  const keys = new Set();
  for (const row of rows || []) {
    const observedIso = row.observed_at ? new Date(row.observed_at).toISOString() : null;
    if (!observedIso || !row.parameters) continue;
    for (const p of Object.keys(row.parameters)) keys.add(`${row.source_id}|${observedIso}|${p}`);
  }
  return keys;
}

/**
 * Decide inserts: for each group, only parameters not already stored.
 * Returns {inserts:[{group, parameters}], duplicateParams, newParams}.
 */
function planInserts(groups, existingKeys) {
  const inserts = [];
  let duplicateParams = 0;
  let newParams = 0;
  for (const g of groups) {
    const fresh = {};
    for (const [p, v] of Object.entries(g.parameters)) {
      if (existingKeys.has(`${g.station.source_id}|${g.observed_at}|${p}`)) duplicateParams++;
      else { fresh[p] = v; newParams++; }
    }
    if (Object.keys(fresh).length) inserts.push({ group: g, parameters: fresh });
  }
  return { inserts, duplicateParams, newParams };
}

const INSERT_SQL = `INSERT INTO external_readings (source_type, source_id, virtual_sensor_id, timestamp, parameters, raw_response, data_quality, provenance,
  latitude, longitude, geo_scope, station_id, station_name, observed_at, retrieved_at, time_precision, is_simulated)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,NOW(),$15,$16) RETURNING id`;

function rowParams(insert, { timestampRetrieval = false, nowIso = null } = {}) {
  const { group, parameters } = insert;
  const st = group.station;
  // Default matches the live path (timestamp = observed_at). With
  // timestampRetrieval the row timestamp is the retrieval instant so the
  // 90-day retention purge (keyed on `timestamp`) does not delete the
  // historical evidence immediately; observed_at always carries the true
  // provider instant either way.
  const timestamp = timestampRetrieval ? (nowIso || new Date().toISOString()) : group.observed_at;
  const normalized = normalizer.normalizeReading({
    source_type: 'openaq',
    source_id: st.source_id,
    latitude: st.latitude,
    longitude: st.longitude,
    timestamp,
    observed_at: group.observed_at,
    time_precision: 'hour',
    station_id: st.station_id,
    station_name: st.station_name,
    is_simulated: false,
    parameters,
    raw_response: {
      source: 'openaq_historical_backfill',
      station_id: st.station_id,
      station_name: st.station_name,
      latitude: st.latitude,
      longitude: st.longitude,
      observed_at: group.observed_at,
      timestamp_mode: timestampRetrieval ? 'retrieval' : 'observed',
      parameters,
    },
    source_quality: 0.8,
  });
  return normalizer.toDBRow(normalized);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { from, to } = windowFor(args);
  const databaseUrl = process.env.DATABASE_URL || 'postgresql://pern:pern_secret@localhost:5432/pern_clean_dev';
  let dbName = '';
  try { dbName = new URL(databaseUrl).pathname.replace(/^\//, ''); } catch { /* checked below */ }
  if (!args.allowAnyDb && dbName !== 'pern_clean_dev') {
    throw new Error(`refusing to run against database "${dbName || '(unknown)'}": expected pern_clean_dev (use --allow-any-db to override)`);
  }
  if (!openaq.isConfigured()) throw new Error('OPENAQ_API_KEY is not set; backfill refused (no synthetic data)');

  const retentionConflict = !args.timestampRetrieval && Date.parse(to) < Date.now() - 90 * 86400000;
  if (args.write && retentionConflict) {
    throw new Error('refusing --write: window ends before the 90-day retention horizon and timestamp=observed_at rows would be purged by services/data-retention.js within one cycle (verified live: 717 rows deleted). Pass --timestamp-retrieval to stamp timestamp=retrieval while keeping observed_at=true provider time.');
  }

  const summary = {
    mode: args.write ? 'write' : 'dry-run', db: dbName, window: { from, to },
    timestampMode: args.timestampRetrieval ? 'retrieval' : 'observed', retentionConflict,
    params: args.params, stations: [], requests: 0,
    fetchedMeasurements: 0, rejected: { negative: 0, unsupported_param: 0, duplicate_in_fetch: 0, unparseable: 0 },
    groups: 0, ingestedRows: 0, ingestedParams: 0, duplicateParams: 0, truncatedSensors: [],
  };

  const locations = await openaq.discoverLocations({ lat: args.lat, lng: args.lng, radiusM: args.radiusM, limit: 20 });
  summary.requests++;
  const stations = locations.filter((l) => l.sensors.some((s) => args.params.includes(s.parameter))).slice(0, args.maxStations);
  if (!stations.length) throw new Error('no stations with requested parameters near coordinates');

  const items = [];
  for (const station of stations) {
    const stSummary = { station_id: station.station_id, station_name: station.station_name, source_id: station.source_id, latitude: station.latitude, longitude: station.longitude, sensors: [] };
    for (const sensor of station.sensors.filter((s) => args.params.includes(s.parameter))) {
      const res = await openaq.fetchSensorMeasurements(sensor.sensor_id, { from, to, limit: args.pageSize, maxPages: args.maxPages });
      summary.requests += res.pages;
      if (res.truncated) summary.truncatedSensors.push(sensor.sensor_id);
      summary.fetchedMeasurements += res.measurements.length;
      summary.rejected.unparseable += Math.max(0, res.rawCount - res.measurements.length);
      stSummary.sensors.push({
        sensor_id: sensor.sensor_id, parameter: sensor.parameter, unit: sensor.unit,
        fetched: res.measurements.length, raw: res.rawCount, pages: res.pages, truncated: res.truncated,
      });
      for (const m of res.measurements) items.push({ station, sensor, measurement: m });
    }
    summary.stations.push(stSummary);
  }

  const { groups, rejected } = groupMeasurements(items, args.params);
  summary.groups = groups.length;
  for (const k of Object.keys(summary.rejected)) if (k !== 'unparseable') summary.rejected[k] += rejected[k];

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const sourceIds = stations.map((s) => s.source_id);
    // Pad the lookup window by 48h: observed_at is a naive TIMESTAMP, so the
    // session timezone can shift stored values by hours across the window
    // edges (verified live: 2 of 717 rows fell outside a strict [from,to)
    // lookup and would have been re-inserted). Dedupe keys themselves are
    // compared on the stored+returned instants, so padding is the safe fix.
    const padFrom = new Date(Date.parse(from) - 172800000).toISOString();
    const padTo = new Date(Date.parse(to) + 172800000).toISOString();
    const { rows: existing } = await client.query(
      `SELECT source_id, observed_at, parameters FROM external_readings
        WHERE source_type = 'openaq' AND source_id = ANY($1) AND observed_at >= $2 AND observed_at < $3`,
      [sourceIds, padFrom, padTo]);
    const plan = planInserts(groups, existingParamKeys(existing));
    summary.duplicateParams = plan.duplicateParams;
    summary.ingestedRows = plan.inserts.length;
    summary.ingestedParams = plan.newParams;

    const before = (await client.query("SELECT COUNT(*)::int AS n FROM external_readings WHERE source_type='openaq' AND observed_at >= $1 AND observed_at < $2", [from, to])).rows[0].n;
    if (args.write && plan.inserts.length) {
      const retrievalIso = new Date().toISOString();
      await client.query('BEGIN');
      try {
        for (const ins of plan.inserts) {
          const r = rowParams(ins, { timestampRetrieval: args.timestampRetrieval, nowIso: retrievalIso });
          await client.query(INSERT_SQL, [
            r.sourceType, r.sourceId, r.virtualSensorId ?? null,
            r.timestamp ? new Date(r.timestamp) : new Date(),
            JSON.stringify(r.parameters || {}), JSON.stringify(r.rawResponse || {}),
            r.dataQuality ?? 0.5, r.provenance || 'external_observation',
            r.latitude ?? null, r.longitude ?? null, r.geoScope || 'unknown',
            r.stationId ?? null, r.stationName ?? null,
            r.observedAt ? new Date(r.observedAt) : null,
            r.timePrecision || 'unknown', !!r.isSimulated,
          ]);
        }
        await client.query('COMMIT');
      } catch (e) { await client.query('ROLLBACK'); throw e; }
    }
    const after = (await client.query("SELECT COUNT(*)::int AS n FROM external_readings WHERE source_type='openaq' AND observed_at >= $1 AND observed_at < $2", [from, to])).rows[0].n;
    summary.rowsInWindowBefore = before;
    summary.rowsInWindowAfter = after;
  } finally {
    await client.end();
  }
  console.log(JSON.stringify(summary, null, 1));
  return summary;
}

if (require.main === module) {
  main().catch((e) => { console.error('BACKFILL FAILED', e.message); process.exit(1); });
}

module.exports = { parseArgs, windowFor, groupMeasurements, existingParamKeys, planInserts, rowParams, ALLOWED_PARAMS };
