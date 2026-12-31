#!/usr/bin/env node
'use strict';

/**
 * Phase 11 Stage 4 W3 — Historical predictor reconstruction fetcher.
 *
 * Generic, reusable, READ-ONLY acquisition layer for the Open-Meteo
 *   - Air Quality API (CAMS pollutants), and
 *   - Historical Weather / Archive API (ECMWF IFS / ERA5 meteorology),
 * for arbitrary UTC date windows and coordinates. It is the generic fetch
 * layer described in docs/phase11/data/egypt/HISTORICAL_PREDICTOR_EXPANSION.md
 * §7 step 2, generalized from the Stage 3 proof-of-concept
 * scripts/probe-historical-aq.js (which first verified the Cairo window).
 *
 * Output contract
 * ---------------
 * Every normalized row has EXACTLY these five keys (no extras):
 *   { ts, source, variable, value, unit }
 *     ts       UTC ISO-8601 instant on the hour, e.g. 2025-02-02T00:00:00.000Z
 *     source   product/provenance token, e.g. openmeteo_aq_cams_europe /
 *              openmeteo_archive_ecmwf_ifs (domain/model pinned in the token)
 *     variable Open-Meteo hourly variable name, e.g. pm2_5 / temperature_2m
 *     value    number, or null when the product exposes no value for the hour
 *     unit     unit string verbatim from hourly_units, e.g. "µg/m³" / "°C"
 *
 * Rows are printed as JSONL on stdout by default (--print rows). An optional
 * --out <path> writes a single cache/envelope JSON containing the request
 * contract, resolved grids, per-variable stats, chunk metadata, completeness
 * report and all normalized rows.
 *
 * Safety / scope (hard constraints)
 * ---------------------------------
 *  - HTTPS GET requests only, to the public keyless Open-Meteo endpoints.
 *  - No `pg`/database import, no connection, no INSERT/UPDATE/DELETE.
 *  - No dotenv and no .env read or write; no environment secrets required.
 *  - The ONLY mutating filesystem call is the optional --out JSON file
 *    itself (writeFileSync). The script never creates directories: the
 *    --out parent directory must already exist and is checked before any
 *    request is made. Without --out the script writes nothing to disk.
 *  - Date ranges are split into date-disjoint chunks (default 10 days); the
 *    merged axis is rebuilt by exact-hour key merge, never blind concat.
 *  - Per-request timeout, bounded retries with backoff (400s fail fast),
 *    and a global request-attempt cap.
 *
 * Examples (run from pern-backend/)
 * ---------------------------------
 *   # Tiny 2-day smoke (one chunk per group, 2 HTTP requests):
 *   node scripts/fetch-historical-predictors.js \
 *     --lat 30.04147 --lon 31.23289 \
 *     --start 2025-02-02 --end 2025-02-03 \
 *     --out "$TEMP/opencode/hist-pred-smoke.json" --print summary
 *
 *   # Full proven Cairo label window (31 days -> 4 chunks/group):
 *   node scripts/fetch-historical-predictors.js \
 *     --lat 30.04147 --lon 31.23289 \
 *     --start 2025-02-02 --end 2025-03-04 \
 *     --vars aq,met --out path/to/cache.json
 *
 *   # NO2/O3/PM10-only reconstruction with the global CAMS domain:
 *   node scripts/fetch-historical-predictors.js --lat .. --lon .. \
 *     --start YYYY-MM-DD --end YYYY-MM-DD --vars aq \
 *     --aq-domain cams_global --aq-vars nitrogen_dioxide,ozone,pm10
 *
 * Requires Node >= 18 (global fetch).
 */

const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------------------
// Constants — exact endpoints/variables proven by probe-historical-aq.js
// ---------------------------------------------------------------------------

const AQ_ENDPOINT = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const ARCHIVE_ENDPOINT = 'https://archive-api.open-meteo.com/v1/archive';

const DEFAULT_AQ_VARIABLES = Object.freeze([
  'pm2_5',
  'pm10',
  'nitrogen_dioxide',
  'ozone',
  'carbon_monoxide',
  'sulphur_dioxide',
]);

const DEFAULT_MET_VARIABLES = Object.freeze([
  'temperature_2m',
  'relative_humidity_2m',
  'precipitation',
  'wind_speed_10m',
  'wind_direction_10m',
]);

// 'auto' omits the domains parameter (server-side routing; at Cairo this
// resolves to cams_europe — verified byte-identical in Stage 3).
const AQ_DOMAIN_SLUGS = Object.freeze(['auto', 'cams_europe', 'cams_global']);

// 'default' omits the models parameter (API default = best_match; for the
// Cairo 2025 window verified identical to ecmwf_ifs).
const MET_MODEL_SLUGS = Object.freeze([
  'default',
  'best_match',
  'ecmwf_ifs',
  'era5',
  'era5_land',
  'era5_seamless',
]);

const DEFAULTS = Object.freeze({
  vars: ['aq', 'met'],
  aqDomain: 'cams_europe',
  metModel: 'ecmwf_ifs',
  chunkDays: 10,
  timeoutMs: 25000,
  retries: 3,
  retryBaseMs: 500,
  maxRequests: 120,
  print: 'rows',
});

// ---------------------------------------------------------------------------
// Date / axis helpers (all UTC; window bounds are date-only ISO strings)
// ---------------------------------------------------------------------------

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

function isValidDateString(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return formatDate(parseDate(s)) === s;
}

/** Exact expected UTC hour labels for the inclusive date window. */
function expectedHourlyLabels(start, end) {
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

/** Split [start,end] into date-disjoint chunks of at most chunkDays days. */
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

/**
 * Convert an Open-Meteo hourly label to a canonical UTC ISO instant.
 * With timezone=UTC the API returns naive "YYYY-MM-DDTHH:MM" labels that are
 * already UTC; we stamp them with .000Z rather than relying on host timezone.
 * Labels that already carry an offset/Z are parsed normally.
 */
function hourLabelToIso(label) {
  if (typeof label !== 'string') return label;
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(label)) {
    const t = Date.parse(label);
    return Number.isNaN(t) ? label : new Date(t).toISOString();
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(label);
  if (!m) return label;
  const [, y, mo, d, h, mi, se] = m;
  return `${y}-${mo}-${d}T${h}:${mi}:${se || '00'}.000Z`;
}

// ---------------------------------------------------------------------------
// URL + HTTP (GET only, timeout, retry/backoff, cap)
// ---------------------------------------------------------------------------

function buildUrl(base, params) {
  const qs = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v)).replace(/%2C/gi, ',')}`)
    .join('&');
  return `${base}?${qs}`;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One GET with timeout. Retry policy is handled by getJsonWithRetry.
 * Returns a normalized attempt result; never throws for HTTP/network errors.
 */
async function getJsonOnce(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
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
    const ms = Date.now() - started;
    if (res.ok && json && json.error !== true) {
      return {
        ok: true, httpStatus: res.status, json, ms,
        error: null, retryable: false,
      };
    }
    const reason = (json && (json.reason || (json.error === true ? 'api error' : null)))
      || parseError
      || text.slice(0, 200)
      || `HTTP ${res.status}`;
    // 400-class errors (bad slug, out-of-domain, date out of range) are
    // deterministic and must not be retried. 429 / 5xx / transport are.
    const retryable = res.status === 429 || res.status >= 500;
    return {
      ok: false, httpStatus: res.status, json, ms,
      error: `HTTP ${res.status}: ${reason}`, retryable,
    };
  } catch (err) {
    const ms = Date.now() - started;
    const aborted = err && err.name === 'AbortError';
    return {
      ok: false, httpStatus: null, json: null, ms,
      error: aborted ? `timeout after ${timeoutMs}ms` : (err && err.message) || String(err),
      retryable: true,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @param {object} ctx shared counters/loggers
 * @returns {Promise<object>} final attempt result plus `attempts`.
 */
async function getJsonWithRetry(url, opts, ctx) {
  const { timeoutMs, retries, retryBaseMs, maxRequests, label, diag } = opts;
  let last = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    ctx.attempts += 1;
    if (ctx.attempts > maxRequests) {
      throw new Error(`global request-attempt cap ${maxRequests} exceeded (${label})`);
    }
    const r = await getJsonOnce(url, timeoutMs);
    r.attempts = attempt + 1;
    if (r.ok) return r;
    last = r;
    if (!r.retryable || attempt === retries) return r;
    const backoff = retryBaseMs * 2 ** attempt + Math.floor(Math.random() * retryBaseMs);
    diag(`  [retry] ${label} attempt ${attempt + 1} failed (${r.error}); next in ${backoff}ms`);
    await sleep(backoff);
  }
  return last;
}

// ---------------------------------------------------------------------------
// Argument parsing / validation
// ---------------------------------------------------------------------------

const VALUE_FLAGS = new Set([
  '--lat', '--lon', '--start', '--end', '--vars',
  '--aq-domain', '--met-model', '--aq-vars', '--met-vars',
  '--chunk-days', '--timeout-ms', '--retries', '--max-requests',
  '--out', '--print',
]);

function camelCase(flag) {
  return flag.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

function parseArgs(argv) {
  const opts = { help: false, quiet: false, strict: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { opts.help = true; continue; }
    if (a === '--quiet') { opts.quiet = true; continue; }
    if (a === '--strict') { opts.strict = true; continue; }
    if (a === '--') {
      throw new Error('unexpected "--" separator; all options are named flags');
    }
    if (a.startsWith('--')) {
      if (!VALUE_FLAGS.has(a)) throw new Error(`unknown argument: ${a}`);
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) throw new Error(`${a} requires a value`);
      i += 1;
      opts[camelCase(a)] = v;
    } else {
      throw new Error(`unexpected positional argument: ${a} (all inputs are --flags)`);
    }
  }
  return opts;
}

function csvList(v, fallback) {
  if (v === undefined || v === null || String(v).trim() === '') return fallback.slice();
  return String(v).split(',').map((s) => s.trim()).filter(Boolean);
}

function buildConfig(opts) {
  const lat = Number(opts.lat);
  const lon = Number(opts.lon);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new Error('--lat is required and must be a number in [-90, 90]');
  }
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
    throw new Error('--lon is required and must be a number in [-180, 180]');
  }
  const start = opts.start;
  const end = opts.end;
  if (!isValidDateString(start)) throw new Error('--start is required and must be YYYY-MM-DD');
  if (!isValidDateString(end)) throw new Error('--end is required and must be YYYY-MM-DD');
  if (parseDate(start) > parseDate(end)) throw new Error('--start must be <= --end');

  const vars = csvList(opts.vars, DEFAULTS.vars).map((s) => s.toLowerCase());
  for (const v of vars) {
    if (v !== 'aq' && v !== 'met') throw new Error(`--vars accepts only "aq" and "met" tokens, got: ${v}`);
  }
  if (!vars.length) throw new Error('--vars must include at least one of aq,met');
  if (new Set(vars).size !== vars.length) throw new Error('--vars contains a duplicate group');

  const aqDomain = opts.aqDomain || DEFAULTS.aqDomain;
  if (!AQ_DOMAIN_SLUGS.includes(aqDomain)) {
    throw new Error(`--aq-domain must be one of ${AQ_DOMAIN_SLUGS.join('|')}`);
  }
  const metModel = opts.metModel || DEFAULTS.metModel;
  if (!MET_MODEL_SLUGS.includes(metModel)) {
    throw new Error(`--met-model must be one of ${MET_MODEL_SLUGS.join('|')}`);
  }

  const aqVars = csvList(opts.aqVars, DEFAULT_AQ_VARIABLES);
  const metVars = csvList(opts.metVars, DEFAULT_MET_VARIABLES);
  if (!aqVars.length) throw new Error('--aq-vars must not be empty when provided');
  if (!metVars.length) throw new Error('--met-vars must not be empty when provided');

  const chunkDays = opts.chunkDays === undefined ? DEFAULTS.chunkDays : Number(opts.chunkDays);
  if (!Number.isInteger(chunkDays) || chunkDays < 1 || chunkDays > 31) {
    throw new Error('--chunk-days must be an integer in [1, 31]');
  }
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULTS.timeoutMs : Number(opts.timeoutMs);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000) {
    throw new Error('--timeout-ms must be an integer in [1000, 120000]');
  }
  const retries = opts.retries === undefined ? DEFAULTS.retries : Number(opts.retries);
  if (!Number.isInteger(retries) || retries < 0 || retries > 6) {
    throw new Error('--retries must be an integer in [0, 6]');
  }
  const maxRequests = opts.maxRequests === undefined ? DEFAULTS.maxRequests : Number(opts.maxRequests);
  if (!Number.isInteger(maxRequests) || maxRequests < 1 || maxRequests > 1000) {
    throw new Error('--max-requests must be an integer in [1, 1000]');
  }
  const print = opts.print || DEFAULTS.print;
  if (!['rows', 'summary', 'none'].includes(print)) {
    throw new Error('--print must be one of rows|summary|none');
  }

  return {
    lat, lon, start, end, vars,
    aqDomain, metModel, aqVars, metVars,
    chunkDays, timeoutMs, retries,
    retryBaseMs: DEFAULTS.retryBaseMs,
    maxRequests,
    out: opts.out ? path.resolve(opts.out) : null,
    print,
    quiet: opts.quiet === true,
    strict: opts.strict === true,
  };
}

function helpText() {
  return `fetch-historical-predictors.js — Stage4 W3 read-only Open-Meteo reconstruction fetcher

Usage (from pern-backend/):
  node scripts/fetch-historical-predictors.js --lat <n> --lon <n> \\
    --start YYYY-MM-DD --end YYYY-MM-DD [options]

Required:
  --lat <n>              Latitude, [-90,90] (Cairo station: 30.04147)
  --lon <n>              Longitude, [-180,180] (Cairo station: 31.23289)
  --start <YYYY-MM-DD>   First UTC date, inclusive
  --end <YYYY-MM-DD>     Last UTC date, inclusive

Selection:
  --vars <aq,met>        Groups to fetch (default: aq,met)
  --aq-domain <slug>     auto|cams_europe|cams_global (default: cams_europe;
                         at Cairo auto resolves to cams_europe anyway)
  --met-model <slug>     default|best_match|ecmwf_ifs|era5|era5_land|
                         era5_seamless (default: ecmwf_ifs; "default" omits
                         the models parameter and uses the API default)
  --aq-vars <csv>        Override AQ hourly variables
                         (default: ${DEFAULT_AQ_VARIABLES.join(',')})
  --met-vars <csv>       Override met hourly variables
                         (default: ${DEFAULT_MET_VARIABLES.join(',')})

Reliability:
  --chunk-days <1..31>   Date-disjoint chunk size (default 10)
  --timeout-ms <n>       Per-request abort timeout (default 25000)
  --retries <0..6>       Retries for 429/5xx/network/timeout (default 3;
                         HTTP 400 errors fail immediately)
  --max-requests <n>     Global HTTP attempt cap (default 120)

Output:
  --out <path>           Write cache/envelope JSON (the only file write;
                         its parent directory must already exist — the
                         script never creates directories)
  --print <rows|summary|none>
                         stdout mode (default rows = JSONL normalized rows;
                         summary = human report; diagnostics always stderr)
  --strict               Exit non-zero if any merged value is null as well
                         as on structural axis/conflict problems
  --quiet                Suppress progress/report diagnostics on stderr
  -h, --help             Show this help

Normalized row schema (exactly five keys):
  {"ts":"2025-02-02T00:00:00.000Z","source":"openmeteo_aq_cams_europe",
   "variable":"pm2_5","value":16.6,"unit":"µg/m³"}

Safety: HTTPS GET only; no pg/database import; no dotenv/.env access; the
only filesystem write is the optional --out JSON.
`;
}

// ---------------------------------------------------------------------------
// Group fetch + exact-hour axis merge
// ---------------------------------------------------------------------------

function pickGrid(json) {
  return {
    latitude: json.latitude ?? null,
    longitude: json.longitude ?? null,
    elevation: json.elevation ?? null,
    timezone: json.timezone ?? null,
    utc_offset_seconds: json.utc_offset_seconds ?? null,
    generationtime_ms: json.generationtime_ms ?? null,
  };
}

function variableStats(axis, expectedLabels, variable) {
  let nonNull = 0;
  let nulls = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const label of expectedLabels) {
    const slot = axis.get(label);
    const has = slot && Object.prototype.hasOwnProperty.call(slot, variable);
    const v = has ? slot[variable] : null;
    if (v === null || v === undefined || Number.isNaN(v)) {
      nulls += 1;
      continue;
    }
    nonNull += 1;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return {
    expected: expectedLabels.length,
    nonNull,
    nulls,
    min: Number.isFinite(min) ? min : null,
    max: Number.isFinite(max) ? max : null,
  };
}

/**
 * Fetch one product group in chunks and merge onto the exact expected axis.
 *
 * Merge semantics:
 *  - each returned hour label indexes a Map (chunks are date-disjoint, so
 *    duplicate hours are unexpected but handled);
 *  - duplicate (hour,variable) values that agree are harmless; a disagreement
 *    is counted as a conflict and the first non-null value is retained;
 *  - rows are later emitted by walking the EXPECTED axis, so missing hours
 *    become explicit null slots and extra hours are reported, never silently
 *    concatenated into the output.
 */
async function fetchGroup(groupCfg, cfg, expectedLabels, ctx) {
  const { key, endpoint, variables, source, extraParams } = groupCfg;
  const ranges = chunkRanges(cfg.start, cfg.end, cfg.chunkDays);
  const axis = new Map();
  const units = {};
  const chunks = [];
  let grid = null;
  let duplicateHours = 0;
  let valueConflicts = 0;

  ctx.diag(`[${key}] source=${source} variables=${variables.length} chunks=${ranges.length} (${cfg.chunkDays}-day)`);

  for (let ci = 0; ci < ranges.length; ci += 1) {
    const [chunkStart, chunkEnd] = ranges[ci];
    const params = {
      latitude: cfg.lat,
      longitude: cfg.lon,
      start_date: chunkStart,
      end_date: chunkEnd,
      hourly: variables.join(','),
      timezone: 'UTC',
      ...extraParams,
    };
    const url = buildUrl(endpoint, params);
    ctx.diag(`[${key}] chunk ${ci + 1}/${ranges.length} ${chunkStart}..${chunkEnd} GET`);
    const r = await getJsonWithRetry(url, {
      timeoutMs: cfg.timeoutMs,
      retries: cfg.retries,
      retryBaseMs: cfg.retryBaseMs,
      maxRequests: cfg.maxRequests,
      label: `${key} ${chunkStart}..${chunkEnd}`,
      diag: ctx.diag,
    }, ctx);

    const h = r.json && r.json.hourly ? r.json.hourly : null;
    chunks.push({
      group: key,
      index: ci + 1,
      chunksTotal: ranges.length,
      start: chunkStart,
      end: chunkEnd,
      url,
      httpStatus: r.httpStatus,
      ok: r.ok,
      attempts: r.attempts,
      elapsedMs: r.ms,
      returnedRows: h && Array.isArray(h.time) ? h.time.length : 0,
      firstHour: h && h.time && h.time[0] ? h.time[0] : null,
      lastHour: h && h.time && h.time.length ? h.time[h.time.length - 1] : null,
      error: r.error,
    });

    if (!r.ok || !h || !Array.isArray(h.time)) {
      throw new Error(`[${key}] chunk ${chunkStart}..${chunkEnd} failed after ${r.attempts} attempt(s): ${r.error || 'missing hourly.time'}`);
    }

    if (!grid) grid = pickGrid(r.json);
    const hourlyUnits = r.json.hourly_units || {};
    for (const [uName, uVal] of Object.entries(hourlyUnits)) {
      if (uName !== 'time') units[uName] = uVal;
    }
    for (const v of variables) {
      if (!Array.isArray(h[v]) || h[v].length !== h.time.length) {
        throw new Error(`[${key}] chunk ${chunkStart}..${chunkEnd}: variable "${v}" missing or length != time axis`);
      }
    }

    for (let i = 0; i < h.time.length; i += 1) {
      const label = h.time[i];
      let slot = axis.get(label);
      if (!slot) {
        slot = {};
        axis.set(label, slot);
      } else {
        duplicateHours += 1;
      }
      for (const v of variables) {
        const incoming = h[v][i] === undefined ? null : h[v][i];
        if (!Object.prototype.hasOwnProperty.call(slot, v)) {
          slot[v] = incoming;
          continue;
        }
        const prev = slot[v];
        if (prev === incoming) continue;
        const prevEmpty = prev === null || prev === undefined;
        const nextEmpty = incoming === null || incoming === undefined;
        if (prevEmpty && !nextEmpty) {
          slot[v] = incoming; // fill a gap from a duplicate chunk
        } else if (!prevEmpty && nextEmpty) {
          // keep the populated value
        } else {
          valueConflicts += 1; // two populated values disagree; keep first
        }
      }
    }
  }

  const expectedSet = new Set(expectedLabels);
  const returnedLabels = [...axis.keys()];
  const missingHours = expectedLabels.filter((l) => !axis.has(l));
  const extraHours = returnedLabels.filter((l) => !expectedSet.has(l));

  const variableStatsMap = {};
  for (const v of variables) {
    variableStatsMap[v] = { unit: units[v] ?? null, ...variableStats(axis, expectedLabels, v) };
  }

  const rows = [];
  for (const label of expectedLabels) {
    const slot = axis.get(label) || {};
    for (const v of variables) {
      const raw = Object.prototype.hasOwnProperty.call(slot, v) ? slot[v] : null;
      rows.push({
        ts: hourLabelToIso(label),
        source,
        variable: v,
        value: raw === undefined ? null : raw,
        unit: units[v] ?? null,
      });
    }
  }

  const completeness = {
    group: key,
    source,
    endpoint,
    domain: key === 'aq' ? cfg.aqDomain : undefined,
    model: key === 'met' ? cfg.metModel : undefined,
    variables,
    chunks: ranges.length,
    expectedHours: expectedLabels.length,
    returnedAxisHours: axis.size,
    exactAxis: missingHours.length === 0 && extraHours.length === 0,
    missingHours: missingHours.length,
    extraHours: extraHours.length,
    duplicateHourLabels: duplicateHours,
    valueConflicts,
    missingSample: missingHours.slice(0, 5),
    extraSample: extraHours.slice(0, 5),
    variableStats: variableStatsMap,
  };

  return {
    key, source, endpoint, variables, grid, units, chunks, rows, completeness,
  };
}

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

function renderReport(cfg, results, allRows, nullRows, structuralOk, ok) {
  const lines = [];
  lines.push('=== Stage4 W3 historical predictor fetch — report ===');
  lines.push(`generatedAtUtc: ${new Date().toISOString()}`);
  lines.push(`window: ${cfg.start} .. ${cfg.end} inclusive = ${daysInclusive(cfg.start, cfg.end)} days = ${expectedHourlyLabels(cfg.start, cfg.end).length} hourly slots; timezone=UTC`);
  lines.push(`coordinates: lat=${cfg.lat} lon=${cfg.lon}`);
  lines.push(`groups: ${cfg.vars.join(',')} | aqDomain=${cfg.aqDomain} metModel=${cfg.metModel} | chunkDays=${cfg.chunkDays}`);
  lines.push(`requests(attempts): ${results.reduce((n, r) => n + r.chunks.reduce((m, c) => m + c.attempts, 0), 0)} | rows: ${allRows.length} | null-valued rows: ${nullRows}`);
  lines.push('');

  for (const r of results) {
    const c = r.completeness;
    lines.push(`--- [${r.key}] ${r.source} ---`);
    lines.push(`endpoint: ${r.endpoint}`);
    lines.push(`chunks: ${c.chunks} | axis expected=${c.expectedHours} returned=${c.returnedAxisHours} exact=${c.exactAxis} missing=${c.missingHours} extra=${c.extraHours} dupLabels=${c.duplicateHourLabels} conflicts=${c.valueConflicts}`);
    if (r.grid) lines.push(`resolved grid: ${JSON.stringify(r.grid)}`);
    for (const [v, s] of Object.entries(c.variableStats)) {
      lines.push(
        `  ${v.padEnd(22)} unit=${String(s.unit).padEnd(7)} n=${s.expected} nonNull=${s.nonNull} nulls=${s.nulls} min=${s.min} max=${s.max}`,
      );
    }
    const firstUrl = r.chunks[0] ? r.chunks[0].url : null;
    if (firstUrl) lines.push(`first chunk URL: ${firstUrl}`);
    lines.push('');
  }

  lines.push('sample normalized rows (first 3 / last 2):');
  const sampleIdx = new Set([0, 1, 2, allRows.length - 2, allRows.length - 1]);
  [...sampleIdx].filter((i) => i >= 0 && i < allRows.length).forEach((i) => {
    lines.push(`  ${JSON.stringify(allRows[i])}`);
  });
  lines.push('');
  lines.push(`structural exact-axis/conflict check: ${structuralOk ? 'PASS' : 'FAIL'}`);
  if (cfg.strict) lines.push(`strict null check: ${nullRows === 0 ? 'PASS' : `FAIL (${nullRows} null rows)`}`);
  lines.push(`verdict: ${ok ? 'PASS' : 'FAIL'} — ${ok
    ? 'all chunks merged onto the exact expected UTC hour axis.'
    : 'axis/conflict/strict problems detected; inspect completeness in the cache JSON.'}`);
  if (cfg.out) lines.push(`cache JSON: ${cfg.out}`);
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`argument error: ${err.message}`);
    console.error('Run with --help for usage.');
    process.exit(2);
  }
  if (opts.help) {
    process.stdout.write(helpText());
    return;
  }

  let cfg;
  try {
    cfg = buildConfig(opts);
  } catch (err) {
    console.error(`configuration error: ${err.message}`);
    console.error('Run with --help for usage.');
    process.exit(2);
  }

  if (typeof fetch !== 'function') {
    throw new Error('global fetch is unavailable; this script requires Node >= 18');
  }

  // Validate the optional output location BEFORE any network activity. The
  // script never creates directories, so the only mutating fs call later is
  // writeFileSync on this exact file.
  if (cfg.out) {
    const outDir = path.dirname(cfg.out);
    let dirExists = false;
    try {
      dirExists = fs.statSync(outDir).isDirectory();
    } catch {
      dirExists = false;
    }
    if (!dirExists) {
      console.error(`configuration error: --out parent directory does not exist or is not a directory: ${outDir}`);
      console.error('Create it first (the fetcher never creates directories) or omit --out.');
      process.exit(2);
    }
  }

  const diag = (msg) => { if (!cfg.quiet) console.error(msg); };
  const expectedLabels = expectedHourlyLabels(cfg.start, cfg.end);

  diag('=== Stage4 W3 historical predictor fetch ===');
  diag(`window ${cfg.start}..${cfg.end} (${daysInclusive(cfg.start, cfg.end)}d, ${expectedLabels.length}h); coords ${cfg.lat},${cfg.lon}; timezone=UTC`);
  diag('safety: GET-only; no pg/db import; no dotenv/.env; only write is optional --out JSON');

  const groupCfgs = [];
  if (cfg.vars.includes('aq')) {
    groupCfgs.push({
      key: 'aq',
      endpoint: AQ_ENDPOINT,
      variables: cfg.aqVars,
      source: `openmeteo_aq_${cfg.aqDomain}`,
      extraParams: cfg.aqDomain === 'auto' ? {} : { domains: cfg.aqDomain },
    });
  }
  if (cfg.vars.includes('met')) {
    groupCfgs.push({
      key: 'met',
      endpoint: ARCHIVE_ENDPOINT,
      variables: cfg.metVars,
      source: `openmeteo_archive_${cfg.metModel}`,
      extraParams: cfg.metModel === 'default' ? {} : { models: cfg.metModel },
    });
  }

  const ctx = { attempts: 0, diag };
  const results = [];
  for (const g of groupCfgs) {
    // Sequential on purpose: polite to the free API and deterministic.
    // eslint-disable-next-line no-await-in-loop
    results.push(await fetchGroup(g, cfg, expectedLabels, ctx));
  }

  // Deterministic ordering: ts, requested group order, requested variable order.
  const groupRank = new Map(groupCfgs.map((g, i) => [g.source, i]));
  const variableRank = new Map();
  for (const g of groupCfgs) {
    g.variables.forEach((v, i) => variableRank.set(`${g.source}|${v}`, i));
  }
  const allRows = results.flatMap((r) => r.rows);
  allRows.sort((a, b) => {
    if (a.ts !== b.ts) return a.ts < b.ts ? -1 : 1;
    const ga = groupRank.get(a.source) ?? 99;
    const gb = groupRank.get(b.source) ?? 99;
    if (ga !== gb) return ga - gb;
    const va = variableRank.get(`${a.source}|${a.variable}`) ?? 99;
    const vb = variableRank.get(`${b.source}|${b.variable}`) ?? 99;
    return va - vb;
  });

  const nullRows = allRows.reduce((n, r) => (r.value === null ? n + 1 : n), 0);
  const structuralOk = results.every(
    (r) => r.completeness.exactAxis && r.completeness.valueConflicts === 0,
  );
  const ok = structuralOk && (!cfg.strict || nullRows === 0);

  const units = {};
  for (const r of results) Object.assign(units, r.units);

  const envelope = {
    schema: 'pern-clean/historical-predictors-cache@1',
    tool: 'pern-backend/scripts/fetch-historical-predictors.js',
    generatedAt: new Date().toISOString(),
    ok,
    strict: cfg.strict,
    request: {
      latitude: cfg.lat,
      longitude: cfg.lon,
      start: cfg.start,
      end: cfg.end,
      timezone: 'UTC',
      vars: cfg.vars,
      aqDomain: cfg.aqDomain,
      metModel: cfg.metModel,
      aqVariables: cfg.aqVars,
      metVariables: cfg.metVars,
      chunkDays: cfg.chunkDays,
      timeoutMs: cfg.timeoutMs,
      retries: cfg.retries,
    },
    endpoints: { aq: AQ_ENDPOINT, archive: ARCHIVE_ENDPOINT },
    resolvedGrid: Object.fromEntries(results.map((r) => [r.key, r.grid])),
    units,
    sources: results.map((r) => r.source),
    requestAttempts: ctx.attempts,
    rowCount: allRows.length,
    nullRowCount: nullRows,
    completeness: results.map((r) => r.completeness),
    chunks: results.flatMap((r) => r.chunks),
    rows: allRows,
  };

  if (cfg.out) {
    fs.writeFileSync(cfg.out, `${JSON.stringify(envelope, null, 2)}\n`, 'utf8');
    diag(`cache written: ${cfg.out} (${allRows.length} rows, ${Buffer.byteLength(JSON.stringify(envelope), 'utf8')} bytes envelope)`);
  }

  if (cfg.print === 'rows') {
    process.stdout.write(`${allRows.map((r) => JSON.stringify(r)).join('\n')}\n`);
  }

  const report = renderReport(cfg, results, allRows, nullRows, structuralOk, ok);
  if (cfg.print === 'summary') {
    console.log(report);
  } else if (cfg.print === 'rows' && !cfg.quiet) {
    console.error(`\n${report}`);
  }

  if (!ok) process.exitCode = 1;
}

main().catch((err) => {
  console.error('FETCH FATAL:', err && err.stack ? err.stack : err);
  process.exit(1);
});
