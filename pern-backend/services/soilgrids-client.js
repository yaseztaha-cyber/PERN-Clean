/**
 * ISRIC SoilGrids Provider Adapter (WCS 1.0.0)
 *
 * Property-aware adapter using the verified WCS 1.0.0 protocol.
 * Each property has its own .map file supplied via the `map` query parameter.
 *
 * Verified working: GetCapabilities, DescribeCoverage, GetCoverage (image/tiff).
 *
 * Availability/coverage probes are remote WCS calls, so successful answers are
 * cached (default 10 min) and failures briefly (default 30 s): the on-demand
 * discovery route stays responsive and a dead provider is not hammered, while
 * a transient outage is retried soon. Failures are returned as
 * `{ available: false, detail }` and never thrown to callers.
 */

const soilCatalog = require('./soil-catalog');

const WCS_BASE = 'https://maps.isric.org/mapserv';
const WCS_VERSION = '1.0.0';
// WebDAV VRT base — works for properties where WCS GetCoverage fails
// (sand, silt, clay). VRT is read via GDAL vsicurl with windowed access.
const WEBDAV_BASE = 'https://files.isric.org/soilgrids/latest/data';

const REQUEST_TIMEOUT_MS = 15000;
const CACHE_TTL_MS = Math.max(0, Number(process.env.SOILGRIDS_CACHE_TTL_MS ?? 10 * 60 * 1000));
const FAILURE_TTL_MS = Math.max(0, Number(process.env.SOILGRIDS_FAILURE_TTL_MS ?? 30 * 1000));

const _cache = new Map(); // key -> { at, ttl, value }
const _inflight = new Map(); // key -> Promise

function _cacheGet(key) {
  const hit = _cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at >= hit.ttl) {
    _cache.delete(key);
    return null;
  }
  return hit.value;
}

function _cacheSet(key, value, ttl) {
  _cache.set(key, { at: Date.now(), ttl, value });
}

/** Single-flight + TTL memoization for a remote probe. */
function _cached(key, ttlFor, loader, force = false) {
  if (!force) {
    const hit = _cacheGet(key);
    if (hit !== null) return Promise.resolve(hit);
    const running = _inflight.get(key);
    if (running) return running;
  }
  const promise = Promise.resolve()
    .then(loader)
    .then((value) => {
      _cacheSet(key, value, ttlFor(value));
      return value;
    })
    .finally(() => {
      if (_inflight.get(key) === promise) _inflight.delete(key);
    });
  _inflight.set(key, promise);
  return promise;
}

/** Drop all memoized availability/coverage probes (tests, manual refresh). */
function clearCache() {
  _cache.clear();
  _inflight.clear();
}

function buildVrtUrl(propertyKey, depth, quantile) {
  return `${WEBDAV_BASE}/${propertyKey}/${propertyKey}_${depth}cm_${quantile}.vrt`;
}

function buildCapabilitiesUrl(mapFile) {
  return `${WCS_BASE}?map=/map/${mapFile}&SERVICE=WCS&VERSION=${WCS_VERSION}&REQUEST=GetCapabilities`;
}

function buildGetCoverageUrl(mapFile, coverage, bbox, width, height) {
  const params = new URLSearchParams({
    map: `/map/${mapFile}`,
    SERVICE: 'WCS',
    VERSION: WCS_VERSION,
    REQUEST: 'GetCoverage',
    coverage,
    BBOX: bbox,
    CRS: 'EPSG:4326',
    FORMAT: 'image/tiff',
    WIDTH: String(width),
    HEIGHT: String(height),
  });
  return WCS_BASE + '?' + params.toString();
}

async function _fetchText(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'PERN/1.0' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  return { res, text: await res.text() };
}

async function _probeAvailability(mapFile) {
  try {
    const { res, text } = await _fetchText(buildCapabilitiesUrl(mapFile));
    const ok = res.ok && (text.includes('WCS_Capabilities') || text.includes('CoverageDescription'));
    if (ok) return { available: true, detail: 'WCS 1.0.0 GetCapabilities succeeded' };
    if (text.includes('Unable to access file')) return { available: false, detail: 'map file not found' };
    return { available: false, detail: `status ${res.status}` };
  } catch (e) { return { available: false, detail: e.message }; }
}

async function checkAvailability(mapFile, options = {}) {
  const key = `availability:${mapFile}`;
  return _cached(
    key,
    (result) => (result.available ? CACHE_TTL_MS : FAILURE_TTL_MS),
    () => _probeAvailability(mapFile),
    options.force === true
  );
}

async function _probeCoverages(mapFile) {
  const { text } = await _fetchText(buildCapabilitiesUrl(mapFile));
  return [...text.matchAll(/<name>([^<]+)<\/name>/g)].map((m) => m[1]).filter((n) => n !== 'MapServer WCS');
}

async function discoverCoverages(mapFile, options = {}) {
  const key = `coverages:${mapFile}`;
  return _cached(
    key,
    () => CACHE_TTL_MS,
    async () => {
      try { return await _probeCoverages(mapFile); } catch { return []; }
    },
    options.force === true
  );
}

/**
 * Discover all properties with live availability and coverage counts.
 * One failing property degrades to `available: false` with its detail; it
 * never fails the whole discovery.
 */
async function discoverAllProperties(options = {}) {
  const results = [];
  for (const prop of Object.values(soilCatalog.SOIL_PROPERTIES)) {
    const avail = await checkAvailability(prop.mapFile, options);
    let coverages = [];
    if (avail.available) {
      coverages = await discoverCoverages(prop.mapFile, options);
    }
    results.push({
      key: prop.key, label: prop.label, mapFile: prop.mapFile,
      nativeUnit: prop.nativeUnit, unit: prop.unit, divisor: prop.divisor,
      category: prop.category, description: prop.description,
      available: avail.available, availabilityDetail: avail.detail,
      coverageCount: coverages.length,
      sampleCoverages: coverages.slice(0, 6),
    });
  }
  return results;
}

/**
 * Fetch a raster subset for a coverage. Returns { bytes, contentType }.
 */
async function fetchRaster(mapFile, coverage, bbox, width, height) {
  const url = buildGetCoverageUrl(mapFile, coverage, bbox, width, height);
  const res = await fetch(url, {
    headers: { 'User-Agent': 'PERN/1.0' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const ct = res.headers.get('content-type') || '';
  if (!res.ok) throw new Error(`WCS GetCoverage failed: ${res.status}`);
  if (!ct.includes('image') && !ct.includes('tiff') && !ct.includes('octet-stream')) {
    const text = await res.text();
    throw new Error(`WCS returned non-raster: ${text.slice(0, 200)}`);
  }
  return { bytes: Buffer.from(await res.arrayBuffer()), contentType: ct };
}

module.exports = {
  WCS_BASE, WCS_VERSION, WEBDAV_BASE,
  CACHE_TTL_MS, FAILURE_TTL_MS,
  buildCapabilitiesUrl, buildGetCoverageUrl, buildVrtUrl,
  checkAvailability, discoverCoverages, discoverAllProperties, fetchRaster,
  clearCache,
};
