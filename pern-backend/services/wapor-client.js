/**
 * FAO WaPOR v3 Provider Adapter
 *
 * Discovers WaPOR v3 mapsets and raster metadata from the official FAO
 * catalog API. Handles pagination, missing mapsets, and provider errors.
 *
 * WaPOR v3 requires NO API key or credentials.
 *
 * API base: https://data.apps.fao.org/gismgr/api/v2/catalog/workspaces/WAPOR-3
 */

const WAPOR_BASE = 'https://data.apps.fao.org/gismgr/api/v2/catalog/workspaces/WAPOR-3';

const MAPSET_PRODUCTS = {
  'L2-AETI-D': { label: 'Actual Evapotranspiration & Interception (Dekadal, 100m)', variable: 'aeti', unit: 'mm/day' },
  'L2-RSM-D': { label: 'Relative Soil Moisture (Dekadal, 100m)', variable: 'rsm', unit: '%' },
  'L2-NPP-D': { label: 'Net Primary Production (Dekadal, 100m)', variable: 'npp', unit: 'g/m²/day' },
};

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`WaPOR API error: ${res.status} ${res.statusText}`);
  return res.json();
}

/**
 * Fetch all mapset catalog pages, following rel="next" links.
 */
async function fetchAllMapsets() {
  const all = [];
  let url = `${WAPOR_BASE}/mapsets`;
  let pages = 0;
  while (url && pages < 20) {
    const data = await fetchJson(url);
    const items = data.response?.items || [];
    all.push(...items);
    const next = (data.response?.links || []).find((l) => l.rel === 'next');
    url = next?.href || null;
    pages++;
  }
  return all;
}

/**
 * Fetch rasters for a mapset, following pagination.
 */
async function fetchRasters(mapsetCode, maxPages = 5) {
  const all = [];
  let url = `${WAPOR_BASE}/mapsets/${mapsetCode}/rasters`;
  let pages = 0;
  while (url && pages < maxPages) {
    const data = await fetchJson(url);
    const items = data.response?.items || [];
    all.push(...items);
    const next = (data.response?.links || []).find((l) => l.rel === 'next');
    url = next?.href || null;
    pages++;
  }
  return all;
}

/**
 * Discover available mapsets, optionally filtered to known products.
 */
async function discoverMapsets(options = {}) {
  const all = await fetchAllMapsets();
  const filtered = options.onlyKnown
    ? all.filter((m) => MAPSET_PRODUCTS[m.code])
    : all;
  return filtered.map((m) => ({
    code: m.code,
    caption: m.caption,
    measureUnit: m.measureUnit,
    scale: m.scale,
    offset: m.offset,
    tags: m.tags,
    product: MAPSET_PRODUCTS[m.code] || null,
  }));
}

/**
 * Find available raster periods for a mapset, optionally filtered by date range.
 */
async function findAvailablePeriods(mapsetCode, options = {}) {
  const rasters = await fetchRasters(mapsetCode);
  let periods = rasters.map((r) => {
    const dim = r.dimensions?.[0]?.member;
    return {
      code: r.code,
      startDate: dim?.startDate || null,
      endDate: dim?.endDate || null,
      caption: dim?.caption || null,
      downloadUrl: r.downloadUrl || null,
      measureUnit: r.measureUnit || null,
      scale: r.scale,
      offset: r.offset,
      srs: r.srs || null,
      extent: r.extent || null,
      width: r.width || null,
      height: r.height || null,
      noDataValue: r.noDataValue ?? null,
    };
  });
  if (options.startDate) {
    periods = periods.filter((p) => p.startDate && p.startDate >= options.startDate);
  }
  if (options.endDate) {
    periods = periods.filter((p) => p.endDate && p.endDate <= options.endDate);
  }
  return periods;
}

/**
 * Check whether a field location is covered by a WaPOR mapset level.
 * Uses the mapset's spatial extent (srs/extent) to test intersection.
 */
function isCovered(extent, latitude, longitude) {
  if (!extent) return true; // cannot determine → assume covered (caller handles)
  const [minX, minY, maxX, maxY] = extent.wgs84 || extent.srs || [];
  if (!minX || !minY || !maxX || !maxY) return true;
  return longitude >= minX && longitude <= maxX && latitude >= minY && latitude <= maxY;
}

module.exports = {
  WAPOR_BASE,
  MAPSET_PRODUCTS,
  fetchAllMapsets,
  fetchRasters,
  discoverMapsets,
  findAvailablePeriods,
  isCovered,
};