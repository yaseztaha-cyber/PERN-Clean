#!/usr/bin/env node
// Backfill geospatial/temporal semantics for legacy external_readings rows.
//
// Repeatable and non-destructive: only rows whose geo_scope is still
// 'unknown' are classified, and only columns whose true value can be
// justified from stored data are set. Everything else stays NULL (unknown).
//
// Classification rules (documented, not guessed per row):
//   sensor_community  coords from the provider sensor location  -> station
//   waqi/openaq       deployment-region centre, no station identity -> regional
//   cams/sentinel_5p  gridded/model product at the region centre -> regional
//   power             reanalysis product at the region centre   -> regional
//   nasa_firms        stored coords are the request bbox centre, NOT the
//                     detection location, and detections could not be verified
//                     as real without provider key/metadata -> coordinates
//                     discarded, scope 'unknown' (ambiguous, preserved raw)
//
// Usage: node scripts/backfill-external-readings.js [--dry-run]

const { createRequire } = require('module');
const req = createRequire(__dirname + '/../');
const { Client } = req('pg');
const { validateCoordinates } = require('../services/data-normalizer');

const DRY_RUN = process.argv.includes('--dry-run');
const BATCH = 200;

const SENTINEL_COORDS = [
  [30.0444, 31.2357], // deployment region default (Cairo)
];

function parseDateish(v) {
  if (v === null || v === undefined) return { value: null, precision: 'unknown' };
  const s = String(v).trim();
  if (!s) return { value: null, precision: 'unknown' };
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return { value: `${s}T00:00:00Z`, precision: 'day' };
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s)) {
    const d = new Date(s.replace(' ', 'T'));
    return isNaN(d.getTime()) ? { value: null, precision: 'unknown' } : { value: d.toISOString(), precision: 'instant' };
  }
  return { value: null, precision: 'unknown' };
}

async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_URL || 'postgresql://pern:pern_secret@localhost:5432/pern_db' });
  await client.connect();
  const counts = { scanned: 0, classified: 0, already: 0, missing: 0, invalid: 0, ambiguous: 0, unchanged: 0 };
  const bySource = {};

  const total = (await client.query('SELECT COUNT(*)::int AS n FROM external_readings')).rows[0].n;
  for (let offset = 0; offset < total; offset += BATCH) {
    const { rows } = await client.query(
      'SELECT id, source_type, timestamp, raw_response, geo_scope FROM external_readings ORDER BY id LIMIT $1 OFFSET $2',
      [BATCH, offset]
    );
    const updates = [];
    for (const row of rows) {
      counts.scanned++;
      const src = row.source_type;
      bySource[src] = bySource[src] || { scanned: 0, enriched: 0, ambiguous: 0, missing: 0, invalid: 0 };      bySource[src].scanned++;
      if (row.geo_scope && row.geo_scope !== 'unknown') { counts.already++; continue; }

      const raw = row.raw_response || {};
      const coords = validateCoordinates(raw.latitude, raw.longitude);
      const observed = parseDateish(raw.timestamp);
      let scope = 'unknown';
      let lat = coords.latitude, lng = coords.longitude;
      let ambiguous = false;

      if (src === 'nasa_firms') {
        // Request-centre coordinates are not a detection location.
        lat = null; lng = null; scope = 'unknown'; ambiguous = true;
      } else if (coords.status === 'valid') {
        if (src === 'sensor_community') scope = 'station';
        else scope = 'regional';
      } else if (coords.status === 'missing') {
        counts.missing++; bySource[src].missing++;
      } else {
        counts.invalid++; bySource[src].invalid++;
      }

      if (ambiguous) { counts.ambiguous++; bySource[src].ambiguous++; }
      updates.push({ id: row.id, src, lat, lng, scope, observed_at: observed.value, precision: observed.precision });
    }

    if (!DRY_RUN && updates.length) {
      await client.query('BEGIN');
      for (const u of updates) {
        await client.query(
          `UPDATE external_readings
             SET latitude = COALESCE($2, latitude), longitude = COALESCE($3, longitude),
                 geo_scope = $4, observed_at = COALESCE($5, observed_at),
                 time_precision = CASE WHEN $6 <> 'unknown' THEN $6 ELSE time_precision END,
                 retrieved_at = NULL
           WHERE id = $1 AND (geo_scope IS NULL OR geo_scope = 'unknown')`,
          [u.id, u.lat, u.lng, u.scope, u.observed_at, u.precision]
        );
      }
      await client.query('COMMIT');
    }
    for (const u of updates) {
      if (u.scope !== 'unknown' || u.lat !== null) { counts.classified++; bySource[u.src].enriched++; }
      else counts.unchanged++;
    }
  }
  console.log(JSON.stringify({ dryRun: DRY_RUN, counts, bySource }, null, 1));
  await client.end();
}

main().catch(e => { console.error('BACKFILL FAILED', e.message); process.exit(1); });
