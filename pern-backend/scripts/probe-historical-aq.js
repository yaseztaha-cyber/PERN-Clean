#!/usr/bin/env node
'use strict';

/**
 * Phase 11 Stage 3 W3 — Historical Predictor Acquisition probe (Cairo).
 *
 * NEW FILE (W3 deliverable). READ-ONLY BY CONSTRUCTION:
 *   - HTTP GET requests only, to the public Open-Meteo APIs (keyless).
 *   - No database driver is imported, no connection is opened, no INSERT/UPDATE.
 *   - No .env file is read or written; no file on disk is written by this probe.
 *   - All output is stdout.
 *
 * Target window: the 717 OpenAQ Cairo #1621200 PM2.5 Class-A labels,
 *   2025-02-02 .. 2025-03-04 inclusive, station coords 30.04147,31.23289.
 *   Stored grid predictors are 2026-11/12, so this probes historically
 *   compatible predictors for the ACTUAL label window.
 *
 * Verifies:
 *   1. Air Quality API start_date/end_date for the window with
 *      pm2_5, pm10, nitrogen_dioxide, ozone, carbon_monoxide, sulphur_dioxide.
 *   2. Historical Weather (archive-api) met for the window:
 *      temperature_2m, relative_humidity_2m, precipitation,
 *      wind_speed_10m, wind_direction_10m.
 *   3. Domain/model attribution (which CAMS domain / archive model serves Cairo).
 *   4. Historical-depth boundaries (2013 CAMS-Europe floor; 1940 ERA5;
 *      pre-Aug-2022 cams_global behaviour; invalid model slug error).
 *   5. Chunked acquisition + merge continuity (the resilient backfill path).
 *
 * Run from pern-backend/:  node scripts/probe-historical-aq.js
 * Exit code 0 only if both full-window requests and both chunked merges verify.
 */

const AQ_ENDPOINT = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const ARCHIVE_ENDPOINT = 'https://archive-api.open-meteo.com/v1/archive';

const TARGET = Object.freeze({
  latitude: 30.04147,
  longitude: 31.23289,
  label: 'OpenAQ station 1621200 "Cairo" (AirNow Government Monitor)',
});
const START_DATE = '2025-02-02';
const END_DATE = '2025-03-04';
const TIMEZONE = 'UTC';

const AQ_VARIABLES = Object.freeze([
  'pm2_5',
  'pm10',
  'nitrogen_dioxide',
  'ozone',
  'carbon_monoxide',
  'sulphur_dioxide',
]);
const MET_VARIABLES = Object.freeze([
  'temperature_2m',
  'relative_humidity_2m',
  'precipitation',
  'wind_speed_10m',
  'wind_direction_10m',
]);
// ERA5-Land does not expose wind/precip through Open-Meteo (arrays come back null).
const MET_SURFACE_VARIABLES = Object.freeze([
  'temperature_2m',
  'relative_humidity_2m',
  'precipitation',
]);

const CHUNK_DAYS = 10;
const REQUEST_TIMEOUT_MS = 25000;
const MAX_REQUESTS = 40;

let requestCount = 0;

// ---------------------------------------------------------------------------
// Geo + date helpers (all UTC; window is date-only ISO)
// ---------------------------------------------------------------------------

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function formatDate(dt) {
  return dt.toISOString().slice(0, 10);
}

function addDays(s, n) {
  const d = parseDate(s);
  d.setUTCDate(d.getUTCDate() + n);
  return formatDate(d);
}

function daysInclusive(a, b) {
  return Math.round((parseDate(b) - parseDate(a)) / 86400000) + 1;
}

function expectedHourlyTimes(start, end) {
  const days = daysInclusive(start, end);
  const startMs = parseDate(start).getTime();
  const out = [];
  for (let i = 0; i < days; i += 1) {
    const day = formatDate(new Date(startMs + i * 86400000));
    for (let h = 0; h < 24; h += 1) {
      out.push(`${day}T${String(h).padStart(2, '0')}:00`);
    }
  }
  return out;
}

function chunkRanges(start, end, chunkDays) {
  const ranges = [];
  let cur = start;
  while (parseDate(cur) <= parseDate(end)) {
    const candidateEnd = addDays(cur, chunkDays - 1);
    const chunkEnd = parseDate(candidateEnd) > parseDate(end) ? end : candidateEnd;
    ranges.push([cur, chunkEnd]);
    cur = addDays(chunkEnd, 1);
  }
  return ranges;
}

// ---------------------------------------------------------------------------
// HTTP (GET only)
// ---------------------------------------------------------------------------

function buildUrl(base, params) {
  const qs = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v)).replace(/%2C/gi, ',')}`)
    .join('&');
  return `${base}?${qs}`;
}

async function getJson(label, url) {
  requestCount += 1;
  if (requestCount > MAX_REQUESTS) {
    throw new Error(`request cap ${MAX_REQUESTS} exceeded (${label})`);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const started = Date.now();
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    const text = await res.text();
    let json = null;
    let parseError = null;
    try {
      json = JSON.parse(text);
    } catch (err) {
      parseError = err.message;
    }
    return {
      label,
      url,
      httpStatus: res.status,
      ok: res.ok,
      ms: Date.now() - started,
      json,
      parseError,
      textHead: text.slice(0, 300),
    };
  } catch (err) {
    return {
      label,
      url,
      httpStatus: null,
      ok: false,
      ms: Date.now() - started,
      error: err.name === 'AbortError' ? `timeout after ${REQUEST_TIMEOUT_MS}ms` : err.message,
    };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Summaries / printing
// ---------------------------------------------------------------------------

function variableStats(values) {
  const arr = Array.isArray(values) ? values : [];
  let nonNull = 0;
  let nulls = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const v of arr) {
    if (v === null || v === undefined || Number.isNaN(v)) {
      nulls += 1;
      continue;
    }
    nonNull += 1;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return {
    n: arr.length,
    nonNull,
    nulls,
    first: arr[0] ?? null,
    last: arr[arr.length - 1] ?? null,
    min: Number.isFinite(min) ? min : null,
    max: Number.isFinite(max) ? max : null,
  };
}

function sampleRows(hourly, variables, indexes) {
  return indexes.map((i) => {
    const row = { i, time: hourly.time[i] };
    for (const v of variables) row[v] = hourly[v] ? hourly[v][i] : undefined;
    return row;
  });
}

function verifyWindow(json, variables, expectedTimes) {
  const h = json && json.hourly ? json.hourly : {};
  const times = Array.isArray(h.time) ? h.time : [];
  const timeOk = times.length === expectedTimes.length
    && times.every((t, i) => t === expectedTimes[i]);
  const varsOk = variables.every(
    (v) => Array.isArray(h[v]) && h[v].length === expectedTimes.length,
  );
  const populated = variables.every(
    (v) => Array.isArray(h[v]) && h[v].some((x) => x !== null && x !== undefined),
  );
  return { pass: timeOk && varsOk && populated, timeOk, varsOk, populated, rows: times.length };
}

function gridDistanceLine(j) {
  if (!j || typeof j.latitude !== 'number') return 'grid distance: n/a';
  const d = haversineKm(TARGET.latitude, TARGET.longitude, j.latitude, j.longitude);
  return `grid distance from station: ${d.toFixed(2)} km (station ${TARGET.latitude},${TARGET.longitude} -> cell ${j.latitude},${j.longitude})`;
}

function printFullResult(title, result, variables, expectedTimes) {
  console.log(`\n=== ${title} ===`);
  console.log('request URL:', result.url);
  if (result.error) {
    console.log('REQUEST ERROR:', result.error);
    return { pass: false };
  }
  console.log(`status: HTTP ${result.httpStatus} ok=${result.ok} elapsedMs=${result.ms}`);
  if (!result.json) {
    console.log('NON-JSON RESPONSE:', result.parseError, result.textHead);
    return { pass: false };
  }
  if (result.json.error === true || result.ok === false) {
    console.log('API ERROR BODY:', JSON.stringify({ error: result.json.error, reason: result.json.reason }));
    return { pass: false };
  }
  const j = result.json;
  const h = j.hourly || {};
  console.log('resolved grid:', JSON.stringify({
    latitude: j.latitude,
    longitude: j.longitude,
    elevation: j.elevation,
    timezone: j.timezone,
    utc_offset_seconds: j.utc_offset_seconds,
    generationtime_ms: j.generationtime_ms,
  }));
  console.log(gridDistanceLine(j));
  console.log('hourly_units:', JSON.stringify(j.hourly_units || {}));
  const times = h.time || [];
  console.log(`time axis: ${times.length} rows; first=${times[0]}; last=${times[times.length - 1]}`);
  for (const v of variables) {
    const s = variableStats(h[v]);
    console.log(
      `  ${v.padEnd(22)} n=${s.n} nonNull=${s.nonNull} nulls=${s.nulls} `
      + `first=${s.first} last=${s.last} min=${s.min} max=${s.max}`,
    );
  }
  const indexes = [0, Math.floor(times.length / 2), times.length - 1];
  console.log('sample rows (first / middle / last):');
  for (const row of sampleRows(h, variables, indexes)) console.log('  ', JSON.stringify(row));
  const verification = verifyWindow(j, variables, expectedTimes);
  console.log('window verification:', JSON.stringify(verification));
  return verification;
}

function printVariant(title, result, variables) {
  console.log(`\n--- ${title} ---`);
  console.log('request URL:', result.url);
  if (result.error) {
    console.log(`NETWORK ERROR: ${result.error}`);
    return null;
  }
  if (!result.json) {
    console.log(`HTTP ${result.httpStatus}; non-JSON head: ${result.textHead}`);
    return null;
  }
  if (result.json.error === true || result.ok === false) {
    console.log(`HTTP ${result.httpStatus} API ERROR: ${JSON.stringify({ error: result.json.error, reason: result.json.reason })}`);
    return null;
  }
  const j = result.json;
  const h = j.hourly || {};
  const t = h.time || [];
  const counts = variables
    .map((v) => {
      const arr = h[v] || [];
      const nonNull = arr.filter((x) => x !== null && x !== undefined).length;
      return `${v}: ${nonNull}/${arr.length} nonNull first=${arr[0]}`;
    })
    .join(' | ');
  const dist = (() => {
    const d = haversineKm(TARGET.latitude, TARGET.longitude, j.latitude, j.longitude);
    return ` dist=${d.toFixed(1)}km`;
  })();
  console.log(
    `HTTP ${result.httpStatus} ok=${result.ok} elapsedMs=${result.ms} `
    + `grid=${j.latitude},${j.longitude} elev=${j.elevation}${dist} `
    + `times=${t.length} [${t[0]} .. ${t[t.length - 1]}]`,
  );
  console.log(`  ${counts}`);
  return j;
}

async function fetchChunked(title, endpoint, variables, extraParams, expectedTimes) {
  console.log(`\n=== CHUNKED PATH: ${title} (chunkDays=${CHUNK_DAYS}) ===`);
  const ranges = chunkRanges(START_DATE, END_DATE, CHUNK_DAYS);
  const merged = { time: [] };
  for (const v of variables) merged[v] = [];

  for (const [chunkStart, chunkEnd] of ranges) {
    const params = {
      latitude: TARGET.latitude,
      longitude: TARGET.longitude,
      start_date: chunkStart,
      end_date: chunkEnd,
      hourly: variables.join(','),
      timezone: TIMEZONE,
      ...extraParams,
    };
    const url = buildUrl(endpoint, params);
    const r = await getJson(`${title} ${chunkStart}..${chunkEnd}`, url);
    if (!r.ok || !r.json || r.json.error === true || !r.json.hourly) {
      console.log(
        `chunk ${chunkStart}..${chunkEnd}: FAIL HTTP ${r.httpStatus} `
        + `${r.json && r.json.reason ? r.json.reason : r.error || r.textHead}`,
      );
      return { pass: false };
    }
    const h = r.json.hourly;
    console.log(
      `chunk ${chunkStart}..${chunkEnd}: HTTP ${r.httpStatus} rows=${h.time.length} `
      + `first=${h.time[0]} last=${h.time[h.time.length - 1]}`,
    );
    merged.time.push(...h.time);
    for (const v of variables) merged[v].push(...h[v]);
  }

  const exact = merged.time.length === expectedTimes.length
    && merged.time.every((t, i) => t === expectedTimes[i]);
  let strictlyIncreasing = true;
  for (let i = 1; i < merged.time.length; i += 1) {
    if (merged.time[i] <= merged.time[i - 1]) {
      strictlyIncreasing = false;
      break;
    }
  }
  console.log(
    `merged: rows=${merged.time.length} expected=${expectedTimes.length} `
    + `exactWindowMatch=${exact} strictlyIncreasing=${strictlyIncreasing}`,
  );
  for (const v of variables) {
    const s = variableStats(merged[v]);
    console.log(`  ${v.padEnd(22)} n=${s.n} nonNull=${s.nonNull} nulls=${s.nulls}`);
  }
  return { pass: exact && strictlyIncreasing, merged };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const expectedTimes = expectedHourlyTimes(START_DATE, END_DATE);
  const dayCount = daysInclusive(START_DATE, END_DATE);

  console.log('=== Phase 11 Stage 3 W3 — historical predictor probe (Cairo) ===');
  console.log('generatedAtUtc:', new Date().toISOString());
  console.log('node:', process.version, 'platform:', process.platform);
  console.log('target:', TARGET.label, `(${TARGET.latitude}, ${TARGET.longitude})`);
  console.log(
    `window: ${START_DATE} .. ${END_DATE} inclusive = ${dayCount} days `
    + `= ${expectedTimes.length} hourly slots; timezone=${TIMEZONE}`,
  );
  console.log(
    `safety: GET-only; no pg/db import; no .env read/write; no file writes; `
    + `request cap ${MAX_REQUESTS}; timeout ${REQUEST_TIMEOUT_MS}ms`,
  );

  if (typeof fetch !== 'function') {
    throw new Error('global fetch is unavailable; this probe requires Node >= 18');
  }

  const checks = [];

  // 1. Air Quality — full window, one shot ----------------------------------
  const aqUrl = buildUrl(AQ_ENDPOINT, {
    latitude: TARGET.latitude,
    longitude: TARGET.longitude,
    start_date: START_DATE,
    end_date: END_DATE,
    hourly: AQ_VARIABLES.join(','),
    timezone: TIMEZONE,
  });
  const aqResult = await getJson('aq-full-window', aqUrl);
  const aqVerification = printFullResult(
    '1/5 AIR QUALITY API — full label window, one request (default domain=auto)',
    aqResult,
    AQ_VARIABLES,
    expectedTimes,
  );
  checks.push(['AQ one-shot: 744h x 6 pollutants complete', aqVerification.pass === true]);

  // 2. Archive met — full window, default model ------------------------------
  const metUrl = buildUrl(ARCHIVE_ENDPOINT, {
    latitude: TARGET.latitude,
    longitude: TARGET.longitude,
    start_date: START_DATE,
    end_date: END_DATE,
    hourly: MET_VARIABLES.join(','),
    timezone: TIMEZONE,
  });
  const metResult = await getJson('met-full-window-default', metUrl);
  const metVerification = printFullResult(
    '2/5 HISTORICAL WEATHER ARCHIVE — full label window, default model',
    metResult,
    MET_VARIABLES,
    expectedTimes,
  );
  checks.push(['MET one-shot: 744h x 5 variables complete', metVerification.pass === true]);

  // 3. Domain / model attribution on a bounded 2-day slice -------------------
  const sliceStart = START_DATE;
  const sliceEnd = addDays(START_DATE, 1);
  console.log(`\n=== 3/5 ATTRIBUTION MATRIX (bounded slice ${sliceStart}..${sliceEnd}) ===`);

  const aqSlices = {};
  for (const domain of [undefined, 'cams_europe', 'cams_global']) {
    const params = {
      latitude: TARGET.latitude,
      longitude: TARGET.longitude,
      start_date: sliceStart,
      end_date: sliceEnd,
      hourly: AQ_VARIABLES.join(','),
      timezone: TIMEZONE,
    };
    if (domain) params.domains = domain;
    const url = buildUrl(AQ_ENDPOINT, params);
    const r = await getJson(`aq-domain-${domain || 'default'}`, url);
    const j = printVariant(`AQ domains=${domain || '(default=auto)'}`, r, AQ_VARIABLES);
    aqSlices[domain || 'default'] = j;
  }
  for (const domain of ['cams_europe', 'cams_global']) {
    const a = aqSlices.default && aqSlices.default.hourly.pm2_5;
    const b = aqSlices[domain] && aqSlices[domain].hourly.pm2_5;
    if (!a || !b) {
      console.log(`ATTRIBUTION: default vs ${domain}: unavailable`);
      continue;
    }
    const same = a.length === b.length && a.every((v, i) => v === b[i]);
    const sameGrid = aqSlices.default.latitude === aqSlices[domain].latitude
      && aqSlices.default.longitude === aqSlices[domain].longitude;
    console.log(
      `ATTRIBUTION: default === ${domain} (pm2_5 series): ${same}; same grid cell: ${sameGrid}`,
    );
  }

  // Domain-routing negative controls: points outside the CAMS Europe domain.
  for (const [name, lat, lon] of [['Lagos', 6.5244, 3.3792], ['Aswan', 24.09, 32.9]]) {
    const url = buildUrl(AQ_ENDPOINT, {
      latitude: lat,
      longitude: lon,
      start_date: sliceStart,
      end_date: sliceEnd,
      hourly: 'pm2_5',
      timezone: TIMEZONE,
      domains: 'cams_europe',
    });
    const r = await getJson(`aq-europe-out-of-domain-${name}`, url);
    printVariant(`AQ domains=cams_europe at ${name} (${lat},${lon}) — expected out-of-domain error`, r, ['pm2_5']);
  }

  const metSlices = {};
  const metModels = [undefined, 'best_match', 'ecmwf_ifs', 'era5', 'era5_land', 'era5_seamless'];
  for (const model of metModels) {
    const params = {
      latitude: TARGET.latitude,
      longitude: TARGET.longitude,
      start_date: sliceStart,
      end_date: sliceEnd,
      hourly: MET_VARIABLES.join(','),
      timezone: TIMEZONE,
    };
    if (model) params.models = model;
    const url = buildUrl(ARCHIVE_ENDPOINT, params);
    const r = await getJson(`met-model-${model || 'default'}`, url);
    const j = printVariant(`MET models=${model || '(default)'} full variable set`, r, MET_VARIABLES);
    metSlices[model || 'default'] = j;
  }
  const defaultMet = metSlices.default;
  if (defaultMet && defaultMet.hourly) {
    for (const model of ['best_match', 'ecmwf_ifs', 'era5', 'era5_land', 'era5_seamless']) {
      const j = metSlices[model];
      if (!j || !j.hourly || !j.hourly.temperature_2m) {
        console.log(`ATTRIBUTION: default vs ${model}: unavailable (see error above)`);
        continue;
      }
      const sameT = defaultMet.hourly.temperature_2m
        .every((v, i) => v === j.hourly.temperature_2m[i]);
      const windA = defaultMet.hourly.wind_speed_10m || [];
      const windB = j.hourly.wind_speed_10m || [];
      const windPopulated = windB.some((v) => v !== null && v !== undefined);
      const sameW = windPopulated && windA.length === windB.length
        && windA.every((v, i) => v === windB[i]);
      const sameGrid = defaultMet.latitude === j.latitude && defaultMet.longitude === j.longitude;
      console.log(
        `ATTRIBUTION: default vs ${model}: tempIdentical=${sameT}; `
        + `windIdentical=${sameW}${windPopulated ? '' : ' (model wind null/absent)'}; `
        + `gridIdentical=${sameGrid} (default ${defaultMet.latitude},${defaultMet.longitude} `
        + `vs ${model} ${j.latitude},${j.longitude})`,
      );
    }
  }

  // 4. Depth boundaries ------------------------------------------------------
  console.log('\n=== 4/5 HISTORICAL-DEPTH / SLUG BOUNDARY CHECKS (2-day slices) ===');

  const aqOldEuropeUrl = buildUrl(AQ_ENDPOINT, {
    latitude: TARGET.latitude,
    longitude: TARGET.longitude,
    start_date: '2010-02-02',
    end_date: '2010-02-03',
    hourly: 'pm2_5',
    timezone: TIMEZONE,
  });
  const aqOldEurope = await getJson('aq-default-2010-floor', aqOldEuropeUrl);
  printVariant('AQ default(auto) 2010-02-02..03 (expected 2013 CAMS-Europe floor)', aqOldEurope, ['pm2_5']);

  const aq2021GlobalUrl = buildUrl(AQ_ENDPOINT, {
    latitude: TARGET.latitude,
    longitude: TARGET.longitude,
    start_date: '2021-02-02',
    end_date: '2021-02-03',
    hourly: 'pm2_5',
    timezone: TIMEZONE,
    domains: 'cams_global',
  });
  const aq2021Global = await getJson('aq-cams_global-2021', aq2021GlobalUrl);
  printVariant('AQ domains=cams_global 2021-02-02..03 (global archive starts Aug 2022)', aq2021Global, ['pm2_5']);

  const oldEra5Url = buildUrl(ARCHIVE_ENDPOINT, {
    latitude: TARGET.latitude,
    longitude: TARGET.longitude,
    start_date: '1940-01-02',
    end_date: '1940-01-03',
    hourly: 'temperature_2m',
    timezone: TIMEZONE,
    models: 'era5',
  });
  const oldEra5 = await getJson('era5-boundary-1940', oldEra5Url);
  printVariant('ARCHIVE models=era5 1940-01-02..03 (documented ERA5 start)', oldEra5, ['temperature_2m']);

  const badSlugUrl = buildUrl(ARCHIVE_ENDPOINT, {
    latitude: TARGET.latitude,
    longitude: TARGET.longitude,
    start_date: sliceStart,
    end_date: sliceEnd,
    hourly: 'temperature_2m',
    timezone: TIMEZONE,
    models: 'ifs',
  });
  const badSlug = await getJson('archive-invalid-slug-ifs', badSlugUrl);
  printVariant("ARCHIVE models=ifs (invalid slug; correct is ecmwf_ifs)", badSlug, ['temperature_2m']);

  // 5. Chunked acquisition path ---------------------------------------------
  const aqChunk = await fetchChunked(
    'AQ pollutants',
    AQ_ENDPOINT,
    AQ_VARIABLES,
    {},
    expectedTimes,
  );
  checks.push(['AQ chunked merge reconstructs exact 744h window', aqChunk.pass === true]);

  const metChunk = await fetchChunked(
    'MET archive',
    ARCHIVE_ENDPOINT,
    MET_VARIABLES,
    {},
    expectedTimes,
  );
  checks.push(['MET chunked merge reconstructs exact 744h window', metChunk.pass === true]);

  // Verdict ------------------------------------------------------------------
  console.log('\n=== 5/5 VERDICT ===');
  for (const [name, pass] of checks) console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}`);
  const allPass = checks.every(([, pass]) => pass);
  console.log(
    allPass
      ? 'PROBE VERDICT: PASS — historically compatible hourly AQ + met predictors are retrievable for the exact 2025-02-02..2025-03-04 label window (one-shot and chunked).'
      : 'PROBE VERDICT: FAIL — one or more primary/chunked checks failed; inspect output above.',
  );
  console.log(
    `requests made: ${requestCount}/${MAX_REQUESTS}; no database contacted; `
    + 'no .env read; no file written by this probe.',
  );
  process.exitCode = allPass ? 0 : 1;
}

main().catch((err) => {
  console.error('PROBE FATAL:', err && err.stack ? err.stack : err);
  process.exit(1);
});
