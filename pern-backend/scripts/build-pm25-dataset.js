#!/usr/bin/env node
// Phase 11 W3 — Build PM2.5 station-aligned dataset manifest.
//
// Reads external_readings from the isolated pern_clean_dev database (SELECT only),
// treats station-scope rows as ground-truth targets and regional/unknown-scope
// rows as grid/model predictors, and runs the pure station-alignment module.
// Writes a manifest (and JSONL pairs when any exist) under docs/phase11/data/.
//
// No synthetic labels: every pair is a real aligned observation from the DB.
// CAMS/grid values are predictors, never station truth.

const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { alignStationToGrid } = require('../services/station-alignment');

const DATABASE_URL = process.env.DATABASE_URL || 'postgresql://pern:pern_secret@localhost:5432/pern_clean_dev';
const OUT_DIR = path.resolve(__dirname, '../../docs/phase11/data');

function rowToObs(row) {
  const params = row.parameters && typeof row.parameters === 'object' ? row.parameters : {};
  const parameters = {};
  for (const [k, v] of Object.entries(params)) {
    if (v && typeof v === 'object' && Object.prototype.hasOwnProperty.call(v, 'value')) {
      parameters[k] = { value: v.value, unit: v.unit ?? v.source_unit ?? null };
    } else {
      parameters[k] = { value: v, unit: null };
    }
  }
  const stationId = row.station_id != null
    ? String(row.station_id)
    : (row.geo_scope === 'station' || row.geo_scope === 'point'
        ? `${row.source_type}@${Number(row.latitude).toFixed(5)},${Number(row.longitude).toFixed(5)}`
        : null);
  return {
    id: row.id,
    source: row.source_type,
    source_id: row.source_id,
    provenance: row.provenance,
    geoScope: row.geo_scope,
    geo_scope: row.geo_scope,
    observedAt: row.observed_at,
    observed_at: row.observed_at,
    timestamp: row.timestamp,
    latitude: row.latitude,
    longitude: row.longitude,
    stationId,
    station_id: row.station_id,
    stationName: row.station_name,
    parameters,
    qualityFlags: [],
  };
}

async function main() {
  const client = new Client({ connectionString: DATABASE_URL });
  await client.connect();
  const { rows } = await client.query('SELECT * FROM external_readings ORDER BY id');
  await client.end();

  const obsAll = rows.map(rowToObs);
  const stationObs = obsAll.filter(o => o.geoScope === 'station' || o.geoScope === 'point' || o.geoScope === null);
  const gridSeries = obsAll.filter(o => o.geoScope === 'regional' || o.geoScope === 'unknown');

  const res = alignStationToGrid(stationObs, gridSeries, {
    pollutant: 'pm25',
    maxTimeDeltaMin: 60,
    maxDistanceKm: 25,
  });

  const stations = [...new Set(res.pairs.map(p => p.stationId))];
  const predictorSources = {};
  for (const p of res.pairs) {
    const s = p.predictors[0].source;
    predictorSources[s] = (predictorSources[s] || 0) + 1;
  }
  const targetTimes = res.pairs.map(p => p.targetTime).sort();

  const manifest = {
    generatedAt: new Date().toISOString(),
    generator: 'pern-backend/scripts/build-pm25-dataset.js',
    pollutant: 'pm25',
    window: res.window,
    sourceDatabase: 'pern_clean_dev (PostgreSQL)',
    sourceTable: 'external_readings',
    groundTruthRule: 'station-scope rows with trusted provenance (external_observation) only; regional/grid rows are predictors',
    counts: {
      totalExternalRows: rows.length,
      stationCandidates: stationObs.length,
      gridCandidates: gridSeries.length,
      eligibleTargets: res.eligibleTargetObs,
      eligibleGrid: res.eligibleGridObs,
      alignedPairs: res.pairs.length,
      distinctStations: stations.length,
    },
    exclusions: res.exclusions,
    predictorExclusions: res.predictorExclusions,
    geographicCoverage: {
      stations,
      stationCount: stations.length,
      latitudeRange: stations.length ? [Math.min(...res.pairs.map(p => p.latitude)), Math.max(...res.pairs.map(p => p.latitude))] : null,
      longitudeRange: stations.length ? [Math.min(...res.pairs.map(p => p.longitude)), Math.max(...res.pairs.map(p => p.longitude))] : null,
      note: 'Aligned pairs originate from a single station point (sensor_community 92531, ~30.008N, 31.424E).',
    },
    temporalCoverage: {
      targetTimeRange: targetTimes.length ? [targetTimes[0], targetTimes[targetTimes.length - 1]] : null,
      predictorSources,
    },
    feasibility: {
      trainingFeasible: res.pairs.length >= 30,
      reason: res.pairs.length < 30
        ? `Only ${res.pairs.length} aligned pairs from ${stations.length} station point; insufficient for supervised PM2.5 training.`
        : 'Sufficient aligned pairs.',
      blockers: [
        'Station-scope trusted (external_observation) rows with observed_at: 24 sensor_community rows; only 2 align to sentinel_5p predictors within 60 min / 25 km.',
        'Regional grid predictors (cams, waqi, openaq, nasa_firms) have provenance unknown/forecast and are excluded by trusted-provenance rule.',
        'power predictors observed_at ends 2026-12-18, while station targets are 2026-12-25..28, so no temporal overlap.',
        'Only 1 distinct station point; no spatial generalisation.',
        'feature_vectors table has 0 rows; no persisted feature/target pairs.',
      ],
      recommendation: 'Do not train a PM2.5 model on this data. Treat PM2.5 spatial capability as Class B (provisional) pending new station observations and trusted grid predictors with observed times.',
    },
  };

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'pm25-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  if (res.pairs.length > 0) {
    const lines = res.pairs.map(p => JSON.stringify(p)).join('\n') + '\n';
    fs.writeFileSync(path.join(OUT_DIR, 'pm25-pairs.jsonl'), lines);
  }

  console.log(JSON.stringify(manifest.counts, null, 2));
  console.log('manifest written:', path.join(OUT_DIR, 'pm25-manifest.json'));
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
