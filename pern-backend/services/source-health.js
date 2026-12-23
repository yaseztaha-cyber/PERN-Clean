/**
 * PERN Source Health Service
 * Reports the availability, freshness, and usability of each data source
 * for a given field. Does not fabricate data or claim freshness from retrieval time.
 */

const MS_DAY = 86400000;

function freshnessClass(obsDate, staleDays) {
  if (!obsDate) return 'unknown';
  const t = Date.parse(obsDate);
  if (Number.isNaN(t)) return 'unknown';
  const age = Math.floor((Date.now() - t) / MS_DAY);
  if (age <= 1) return 'current';
  if (age <= staleDays) return 'recent';
  return 'stale';
}

function sourceStatus(name, available, obsDate, staleDays, dataType, note) {
  return {
    source: name,
    dataType,
    available,
    freshness: available ? freshnessClass(obsDate, staleDays) : 'unavailable',
    observationDate: obsDate || null,
    staleDays,
    usable: available && freshnessClass(obsDate, staleDays) !== 'stale',
    note: note || null,
  };
}

/**
 * Build a source-health report for a field.
 * @param {object} args
 * @param {object} args.field
 * @param {object} args.weather - Open-Meteo response or null
 * @param {Array}  args.products - NDVI products
 * @param {object} args.soil - soil texture result or null
 * @param {object} args.wapor - WaPOR result or null
 * @param {boolean} args.perAiAvailable
 */
function buildSourceHealth({ field, weather, products, soil, wapor, perAiAvailable }) {
  const sources = [];

  // Weather (Open-Meteo)
  const weatherTime = weather?.current?.time || null;
  sources.push(sourceStatus('weather', !!weather?.current, weatherTime, 2, 'observed+forecast',
    weather ? 'Open-Meteo short-term forecast' : 'Weather provider unavailable or no valid location'));

  // Sentinel-2 / NDVI
  const latestNdvi = (products || [])
    .filter(p => p.observedAt)
    .sort((a, b) => new Date(b.observedAt) - new Date(a.observedAt))[0];
  sources.push(sourceStatus('sentinel_ndvi', (products || []).length > 0, latestNdvi?.observedAt, 180, 'satellite_derived',
    (products || []).length === 0 ? 'No stored NDVI products' : `${products.length} product(s)`));

  // SoilGrids (mapped baseline — historical, not time-stale)
  const soilAvailable = !!soil?.fractions?.sand?.mean;
  sources.push({
    source: 'soilgrids',
    dataType: 'modeled_estimate',
    available: soilAvailable,
    freshness: soilAvailable ? 'historical' : 'unavailable',
    observationDate: null,
    staleDays: null,
    usable: soilAvailable,
    note: soil ? 'Texture + properties available' : 'SoilGrids unavailable or processing failed',
  });

  // WaPOR
  const waporDate = wapor?.aeti?.period ? wapor.aeti.period.split(/[^\d-]/)[0].trim() : null;
  sources.push(sourceStatus('wapor', !!wapor?.aeti?.mean, waporDate, 30, 'satellite_derived',
    wapor ? 'AETI available' : 'WaPOR unavailable'));

  // Sensors
  sources.push(sourceStatus('sensors', false, null, 0, 'measured',
    'No field-device association in current schema'));

  // pern-ai
  sources.push({
    source: 'pern_ai',
    dataType: 'processing_service',
    available: !!perAiAvailable,
    freshness: perAiAvailable ? 'current' : 'unavailable',
    observationDate: null,
    staleDays: 0,
    usable: !!perAiAvailable,
    note: perAiAvailable ? 'Raster processing available' : 'pern-ai service unavailable',
  });

  const available = sources.filter(s => s.available).length;
  const stale = sources.filter(s => s.freshness === 'stale').length;
  const unavailable = sources.filter(s => !s.available).length;

  return {
    fieldId: field.id,
    generatedAt: new Date().toISOString(),
    sources,
    summary: {
      total: sources.length,
      available,
      stale,
      unavailable,
      usable: available - stale,
    },
  };
}

module.exports = { buildSourceHealth };