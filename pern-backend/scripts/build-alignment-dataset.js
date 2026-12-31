#!/usr/bin/env node
// Phase 11 Stage-2 W7 — Generalized station-aligned dataset builder (v2).
//
// Generalizes scripts/build-pm25-dataset.js (kept intact) to pm25/no2/o3 with
// independent per-pollutant configs from services/station-alignment.js.
// SELECT-only against external_readings. Writes NEW files only:
//   docs/phase11/data/manifests/{pm25,no2,o3}-manifest-v2.json
//   docs/phase11/data/manifests/{pm25,no2,o3}-pairs-v2.jsonl
// Never touches docs/phase11/data/pm25-manifest.json / pm25-pairs.jsonl.
// No synthetic labels: every pair is a real aligned observation from the DB.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Client } = require('pg');
const {
  alignStationToGrid, getPollutantConfig, classifyQualityClass,
  extractAveragingPeriod, assessReadiness, normalizeObservation,
} = require('../services/station-alignment');

const DATABASE_URL = process.env.DATABASE_URL || 'postgresql://pern:pern_secret@localhost:5432/pern_clean_dev';
const OUT_DIR = path.resolve(__dirname, '../../docs/phase11/data/manifests');
const POLLUTANTS = ['pm25', 'no2', 'o3'];

function rowToObs(row) {
  const params = row.parameters && typeof row.parameters === 'object' ? row.parameters : {};
  const parameters = {};
  for (const [k, v] of Object.entries(params)) {
    if (v && typeof v === 'object' && Object.prototype.hasOwnProperty.call(v, 'value')) {
      parameters[k] = {
        value: v.value, unit: v.unit ?? v.source_unit ?? null,
        averaging_period: v.averaging_period ?? v.averagingPeriod ?? null,
      };
    } else {
      parameters[k] = { value: v, unit: null };
    }
  }
  const stationId = row.station_id != null
    ? String(row.station_id)
    : (row.geo_scope === 'station' || row.geo_scope === 'point'
        ? `${row.source_type}@${Number(row.latitude).toFixed(5)},${Number(row.longitude).toFixed(5)}`
        : null);
  const raw = row.raw_response && typeof row.raw_response === 'object' ? row.raw_response : {};
  return {
    id: row.id,
    source: row.source_type,
    source_type: row.source_type,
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
    is_simulated: row.is_simulated,
    simulated: raw.simulated ?? row.is_simulated,
    data_quality: row.data_quality,
    qualityClass: row.quality_class ?? raw.qualityClass ?? raw.quality_class ?? null,
    averagingPeriod: row.averaging_period ?? raw.averagingPeriod ?? raw.averaging_period ?? null,
  };
}

/** Deterministic pairs serialization: one JSON object per line, input order preserved. */
function serializePairs(pairs) {
  return pairs.length ? pairs.map((p) => JSON.stringify(p)).join('\n') + '\n' : '';
}

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function countByClass(obsList) {
  const c = { A: 0, B: 0, C: 0, D: 0 };
  for (const o of obsList) c[classifyQualityClass(o)] += 1;
  return c;
}

function buildManifest(pollutant, rows, stationObs, gridSeries) {
  const config = getPollutantConfig(pollutant);
  const res = alignStationToGrid(stationObs, gridSeries, { pollutant });
  const pairsText = serializePairs(res.pairs);
  const rawPairsText = serializePairs(res.rawPairsBeforeQualityGate);
  const stations = [...new Set(res.pairs.map((p) => String(p.stationId)))].sort();
  const rawStations = [...new Set(
    [...res.pairs, ...res.rawPairsBeforeQualityGate].map((p) => String(p.stationId)),
  )].sort();
  const perStation = {};
  for (const p of res.pairs) perStation[p.stationId] = (perStation[p.stationId] || 0) + 1;
  const rawPerStation = {};
  for (const p of [...res.pairs, ...res.rawPairsBeforeQualityGate]) {
    rawPerStation[p.stationId] = (rawPerStation[p.stationId] || 0) + 1;
  }
  const predictorSources = {};
  for (const p of res.pairs) predictorSources[p.predictors[0].source] = (predictorSources[p.predictors[0].source] || 0) + 1;
  const targetTimes = res.pairs.map((p) => p.targetTime).sort();
  const rawTargetTimes = [...res.pairs, ...res.rawPairsBeforeQualityGate].map((p) => p.targetTime).sort();
  const declared = (list) => list.filter((o) => extractAveragingPeriod(o, pollutant) !== null).length;
  const readiness = assessReadiness(res.pairs.length, stations.length);
  const blockers = [];
  if (readiness.shortfall.pairs > 0) blockers.push(`Eligible pairs ${res.pairs.length} < gate ${readiness.gate.minPairs} (shortfall ${readiness.shortfall.pairs}).`);
  if (readiness.shortfall.stations > 0) blockers.push(`Eligible stations ${stations.length} < gate ${readiness.gate.minStations} (shortfall ${readiness.shortfall.stations}).`);
  if (res.rawPairsBeforeQualityGate.length > 0) blockers.push(`${res.rawPairsBeforeQualityGate.length} aligned pair(s) excluded from eligible counts by quality-class gating (target class C/D).`);
  if (declared(stationObs) === 0) blockers.push('No station candidate declares an averaging period (DB has no such field); compatibility is undeclared-assumed, not verified. Use strictAveraging for a verified subset.');

  return {
    manifest: {
      schemaVersion: 2,
      datasetVersion: 'v2',
      generatedAt: new Date().toISOString(),
      generator: 'pern-backend/scripts/build-alignment-dataset.js',
      pollutant,
      config,
      window: res.window,
      sourceDatabase: 'pern_clean_dev (PostgreSQL)',
      sourceTable: 'external_readings',
      groundTruthRule: 'station-scope rows with trusted provenance only; labels eligible for the gate only at quality Class A/B (classifyQualityClass); Class C community and Class D/simulated/seeded excluded from eligible counts',
      counts: {
        totalExternalRows: rows.length,
        stationCandidates: stationObs.length,
        gridCandidates: gridSeries.length,
        rawEligibleTargets: res.rawEligibleTargetObs,
        eligibleTargets: res.eligibleTargetObs,
        eligibleGrid: res.eligibleGridObs,
        rawAlignedPairs: res.pairs.length + res.rawPairsBeforeQualityGate.length,
        alignedPairs: res.pairs.length,
        eligiblePairs: res.pairs.length,
        distinctStations: rawStations.length,
        eligibleDistinctStations: stations.length,
      },
      checksum: {
        algorithm: 'sha256',
        pairsFile: `${pollutant}-pairs-v2.jsonl`,
        sha256: sha256Hex(pairsText),
        pairsBytes: Buffer.byteLength(pairsText, 'utf8'),
        pairsLines: res.pairs.length,
        rawPairsSha256BeforeQualityGate: sha256Hex(rawPairsText),
      },
      stations: { eligible: stations, raw: rawStations, stationCount: stations.length },
      geographicCoverage: {
        stations,
        stationCount: stations.length,
        latitudeRange: stations.length ? [Math.min(...res.pairs.map((p) => p.latitude)), Math.max(...res.pairs.map((p) => p.latitude))] : null,
        longitudeRange: stations.length ? [Math.min(...res.pairs.map((p) => p.longitude)), Math.max(...res.pairs.map((p) => p.longitude))] : null,
        perStation,
        rawPerStation,
      },
      temporalCoverage: {
        targetTimeRange: targetTimes.length ? [targetTimes[0], targetTimes[targetTimes.length - 1]] : null,
        rawTargetTimeRange: rawTargetTimes.length ? [rawTargetTimes[0], rawTargetTimes[rawTargetTimes.length - 1]] : null,
        predictorSources,
      },
      qualityClassCounts: {
        stationCandidates: countByClass(stationObs),
        gridCandidates: countByClass(gridSeries),
        normalizedEligibleTargets: res.qualityClassCounts,
        normalizedEligibleGrid: res.predictorQualityClassCounts,
      },
      averaging: {
        configPeriod: config.averagingPeriod,
        strictAveraging: config.strictAveraging,
        declaredStationCandidates: declared(stationObs),
        declaredGridCandidates: declared(gridSeries),
        excludedAveragingPeriodMismatch: res.averagingExcluded,
        note: 'Undeclared periods are recorded as null and treated as compatible only in non-strict mode; declared-vs-declared mismatches are rejected.',
      },
      leakageGuard: {
        ...res.leakageGuard,
        rule: 'predictorTime in [targetTime-maxTimeDeltaMin, targetTime]; predictor stationId != target stationId; neighbour features exclude target station',
      },
      spatialSensitivityKm: res.spatialSensitivity,
      exclusions: res.exclusions,
      predictorExclusions: res.predictorExclusions,
      readiness: { ...readiness, verdict: readiness.verdict },
      feasibility: {
        trainingFeasible: readiness.passes,
        blockers,
        recommendation: readiness.passes
          ? 'Gate met on eligible (Class A/B) pairs; proceed to independent validation before any registry promotion.'
          : 'Do not train/promote on this data. Verdict DATA_INSUFFICIENT until eligible Class A/B pairs >=500 and stations >=20.',
      },
    },
    pairsText,
    res,
  };
}

async function main() {
  const client = new Client({ connectionString: DATABASE_URL });
  await client.connect();
  const { rows } = await client.query('SELECT * FROM external_readings ORDER BY id');
  await client.end();

  const obsAll = rows.map(rowToObs);
  const stationObs = obsAll.filter((o) => o.geoScope === 'station' || o.geoScope === 'point' || o.geoScope === null);
  const gridSeries = obsAll.filter((o) => o.geoScope === 'regional' || o.geoScope === 'unknown');

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const summary = {};
  for (const pollutant of POLLUTANTS) {
    const { manifest, pairsText } = buildManifest(pollutant, rows, stationObs, gridSeries);
    fs.writeFileSync(path.join(OUT_DIR, `${pollutant}-pairs-v2.jsonl`), pairsText);
    fs.writeFileSync(path.join(OUT_DIR, `${pollutant}-manifest-v2.json`), JSON.stringify(manifest, null, 2) + '\n');
    summary[pollutant] = {
      counts: manifest.counts, checksumSha256: manifest.checksum.sha256,
      readiness: manifest.readiness, spatialSensitivityKm: Object.fromEntries(
        Object.entries(manifest.spatialSensitivityKm).map(([k, v]) => [k, { pairs: v.pairs, rawPairsBeforeQualityGate: v.rawPairsBeforeQualityGate }]),
      ),
    };
    console.log(pollutant, JSON.stringify(manifest.counts), manifest.readiness.verdict, manifest.checksum.sha256);
  }
  return summary;
}

if (require.main === module) {
  main().then(() => console.log('manifests written:', OUT_DIR)).catch((err) => { console.error(err); process.exit(1); });
}

module.exports = { rowToObs, serializePairs, sha256Hex, buildManifest, POLLUTANTS, OUT_DIR };
