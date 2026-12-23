/**
 * PERN Soil Intelligence — Canonical Soil Property Catalog
 *
 * Defines all SoilGrids properties, their WCS map files, native units,
 * conversion factors to conventional units, depth intervals, and evidence
 * classifications. Source-agnostic: any provider maps to these canonical
 * definitions while preserving native units and metadata.
 *
 * Unit conversions verified against ISRIC SoilGrids documentation:
 * https://docs.isric.org/globaldata/soilgrids/SoilGrids_faqs_01.html
 * conventional_value = raw_value / divisor
 */

const EVIDENCE_TYPES = Object.freeze({
  MAPPED_ESTIMATE: 'mapped_estimate',
  LAB_MEASUREMENT: 'laboratory_measurement',
  SENSOR_MEASUREMENT: 'physical_sensor_measurement',
  DERIVED_METRIC: 'derived_metric',
});

const DEPTH_INTERVALS = Object.freeze([
  { code: '0-5', label: '0–5 cm', minCm: 0, maxCm: 5 },
  { code: '5-15', label: '5–15 cm', minCm: 5, maxCm: 15 },
  { code: '15-30', label: '15–30 cm', minCm: 15, maxCm: 30 },
  { code: '30-60', label: '30–60 cm', minCm: 30, maxCm: 60 },
  { code: '60-100', label: '60–100 cm', minCm: 60, maxCm: 100 },
  { code: '100-200', label: '100–200 cm', minCm: 100, maxCm: 200 },
]);

/**
 * Canonical soil properties. Each has:
 * - mapFile: WCS map parameter value (verified live)
 * - nativeUnit: unit as stored in the raster
 * - divisor: divide raw value by this to get conventional unit
 * - unit: conventional display unit
 * - category: grouping for UI
 */
const SOIL_PROPERTIES = Object.freeze({
  sand: { key: 'sand', label: 'Sand Content', mapFile: 'sand.map', nativeUnit: 'g/kg', divisor: 10, unit: '%', category: 'texture', description: 'Mineral particles 0.05–2.0 mm' },
  silt: { key: 'silt', label: 'Silt Content', mapFile: 'silt.map', nativeUnit: 'g/kg', divisor: 10, unit: '%', category: 'texture', description: 'Mineral particles 0.002–0.05 mm' },
  clay: { key: 'clay', label: 'Clay Content', mapFile: 'clay.map', nativeUnit: 'g/kg', divisor: 10, unit: '%', category: 'texture', description: 'Mineral particles < 0.002 mm' },
  phh2o: { key: 'phh2o', label: 'Soil pH (H₂O)', mapFile: 'phh2o.map', nativeUnit: 'pH×10', divisor: 10, unit: 'pH', category: 'chemical', description: 'Acidity/alkalinity in water suspension' },
  soc: { key: 'soc', label: 'Soil Organic Carbon', mapFile: 'soc.map', nativeUnit: 'dg/kg', divisor: 10, unit: 'g/kg', category: 'carbon', description: 'Organic carbon concentration (NOT organic matter)' },
  nitrogen: { key: 'nitrogen', label: 'Total Nitrogen', mapFile: 'nitrogen.map', nativeUnit: 'cg/kg', divisor: 100, unit: 'g/kg', category: 'chemical', description: 'Total nitrogen (NOT plant-available N)' },
  bdod: { key: 'bdod', label: 'Bulk Density', mapFile: 'bdod.map', nativeUnit: 'cg/cm³', divisor: 100, unit: 'kg/dm³', category: 'physical', description: 'Dry soil mass per unit volume (fine earth)' },
  cec: { key: 'cec', label: 'Cation Exchange Capacity', mapFile: 'cec.map', nativeUnit: 'mmol(c)/kg', divisor: 10, unit: 'cmol(c)/kg', category: 'chemical', description: 'CEC buffered at pH 7' },
  cfvo: { key: 'cfvo', label: 'Coarse Fragments', mapFile: 'cfvo.map', nativeUnit: 'vol‰', divisor: 10, unit: 'vol%', category: 'physical', description: 'Volumetric content of gravel/coarse fragments' },
  ocd: { key: 'ocd', label: 'Organic Carbon Density', mapFile: 'ocd.map', nativeUnit: 'hg/m³', divisor: 10, unit: 'kg/m³', category: 'carbon', description: 'Organic carbon mass per volume (NOT concentration)' },
  ocs: { key: 'ocs', label: 'Organic Carbon Stock', mapFile: 'ocs.map', nativeUnit: 't/ha', divisor: 10, unit: 'kg/m²', category: 'carbon', description: 'Organic carbon stock (0-30cm only). NOT concentration.' },
  wv0010: { key: 'wv0010', label: 'Water Content at 10 kPa', mapFile: 'wv0010.map', nativeUnit: '10⁻³ cm³/cm³', divisor: 10, unit: '%', category: 'water', description: 'Modelled volumetric water content at 10 kPa (field capacity proxy)' },
  wv003: { key: 'wv003', label: 'Water Content at 33 kPa', mapFile: 'wv003.map', nativeUnit: '10⁻³ cm³/cm³', divisor: 10, unit: '%', category: 'water', description: 'Modelled volumetric water content at 33 kPa. Map file not found in live service.' },
  wv1500: { key: 'wv1500', label: 'Water Content at 1500 kPa', mapFile: 'wv1500.map', nativeUnit: '10⁻³ cm³/cm³', divisor: 10, unit: '%', category: 'water', description: 'Modelled volumetric water content at 1500 kPa (wilting point proxy)' },
});

const SOURCES = Object.freeze({
  SOILGRIDS: {
    code: 'soilgrids',
    label: 'ISRIC SoilGrids',
    evidenceType: EVIDENCE_TYPES.MAPPED_ESTIMATE,
    resolution: '250 m',
    description: 'Global predictive soil-property maps at ~250 m resolution. Mapped estimates, not physical samples.',
    wcsEndpoint: 'https://maps.isric.org/mapserv',
    wcsVersion: '1.0.0',
    status: 'available',
    statusNote: 'WCS 1.0.0 verified. Per-property availability varies: GetCoverage succeeds for nitrogen, phh2o, bdod, cec, wv0010; fails for sand/silt (GDAL tile read error), clay/soc/ocd/ocs/cfvo/wv1500 (metadata/file access errors). Availability checked live per request.',
  },
  HWSD: { code: 'hwsd', label: 'FAO/IIASA HWSD v2.2', evidenceType: EVIDENCE_TYPES.MAPPED_ESTIMATE, resolution: '1 km', status: 'not_configured' },
  SENSOR: { code: 'sensor', label: 'PERN Physical Sensor', evidenceType: EVIDENCE_TYPES.SENSOR_MEASUREMENT, resolution: 'point', status: 'available' },
  LAB: { code: 'laboratory', label: 'Laboratory Analysis', evidenceType: EVIDENCE_TYPES.LAB_MEASUREMENT, resolution: 'sample', status: 'no_persistence' },
});

function getProperty(key) { return SOIL_PROPERTIES[key] || null; }
function getDepthInterval(code) { return DEPTH_INTERVALS.find((d) => d.code === code) || null; }
function getSource(code) { return SOURCES[code] || null; }

/** Convert a raw mapped value to conventional unit. */
function toConventional(propertyKey, rawValue) {
  const p = getProperty(propertyKey);
  if (!p || rawValue === null || rawValue === undefined) return null;
  return rawValue / p.divisor;
}

module.exports = {
  EVIDENCE_TYPES, DEPTH_INTERVALS, SOIL_PROPERTIES, SOURCES,
  getProperty, getDepthInterval, getSource, toConventional,
};