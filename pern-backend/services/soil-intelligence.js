/**
 * PERN Soil Intelligence Analysis Engine
 *
 * Source-agnostic analysis of soil evidence. Produces an honest report from
 * whatever evidence is available (mapped estimates, sensor measurements,
 * laboratory results), explicitly distinguishing evidence types and never
 * fabricating values.
 */

const soilCatalog = require('./soil-catalog');

/**
 * Assess spatial support for a field given a source resolution.
 * Returns a support level and warning.
 */
function assessSpatialSupport(fieldAreaHa, sourceResolutionM) {
  if (!fieldAreaHa || !sourceResolutionM) {
    return { level: 'unknown', warning: 'Field area or source resolution unknown.' };
  }
  // Approximate: 1 ha = 10,000 m². A pixel of resolution R covers R² m².
  const pixelAreaM2 = sourceResolutionM * sourceResolutionM;
  const fieldAreaM2 = fieldAreaHa * 10000;
  const approxPixels = fieldAreaM2 / pixelAreaM2;
  if (approxPixels < 1) {
    return { level: 'insufficient', warning: `Field is smaller than a single ${sourceResolutionM} m source pixel. Mapped statistics are not meaningful at this resolution.` };
  }
  if (approxPixels < 10) {
    return { level: 'limited', warning: `Field intersects only ~${Math.round(approxPixels)} source pixels at ${sourceResolutionM} m resolution. Statistics have limited spatial support.` };
  }
  return { level: 'adequate', warning: null };
}

/**
 * Build a soil intelligence report from available evidence.
 *
 * @param {object} field { id, name, area_hectares, boundary_geojson }
 * @param {object} evidence { mapped: [], sensors: [], laboratory: [] }
 * @returns {object} report
 */
function buildReport(field, evidence = {}) {
  const mapped = evidence.mapped || [];
  const sensors = evidence.sensors || [];
  const laboratory = evidence.laboratory || [];

  const findings = [];
  const missing = [];
  const nextInvestigations = [];

  // Texture
  const sand = mapped.find((m) => m.property === 'sand');
  const clay = mapped.find((m) => m.property === 'clay');
  if (sand && clay) {
    findings.push(`Mapped soil has ${sand.mean?.toFixed(1)}% sand and ${clay.mean?.toFixed(1)}% clay (source: ${sand.source}, ${sand.resolution}).`);
  } else {
    missing.push('Soil texture (sand/silt/clay) not available from mapped sources.');
  }

  // pH
  const ph = mapped.find((m) => m.property === 'ph');
  if (ph) {
    findings.push(`Mapped soil pH is ${ph.mean?.toFixed(1)} (source: ${ph.source}).`);
  } else {
    missing.push('Soil pH not available from mapped sources.');
    nextInvestigations.push('Obtain a laboratory pH measurement.');
  }

  // Organic carbon
  const soc = mapped.find((m) => m.property === 'soc');
  if (soc) {
    findings.push(`Mapped soil organic carbon is ${soc.mean?.toFixed(1)} ${soc.unit} (source: ${soc.source}). Note: organic carbon, not organic matter.`);
  }

  // Sensors
  if (sensors.length > 0) {
    findings.push(`${sensors.length} physical sensor measurement(s) available at specific installation depths.`);
  } else {
    missing.push('No physical soil sensors associated with this field.');
  }

  // Laboratory
  if (laboratory.length > 0) {
    findings.push(`${laboratory.length} laboratory sample(s) available.`);
  } else {
    missing.push('No laboratory soil analyses for this field.');
    nextInvestigations.push('Collect a soil sample for laboratory analysis.');
  }

  // Spatial support
  const resolution = mapped[0]?.resolutionM || null;
  const support = assessSpatialSupport(field.area_hectares, resolution);

  // Reliability
  const reliability = {
    mappedCount: mapped.length,
    sensorCount: sensors.length,
    laboratoryCount: laboratory.length,
    spatialSupport: support,
    overall: mapped.length > 0 ? 'limited_evidence' : 'insufficient_data',
  };

  return {
    fieldId: field.id,
    fieldName: field.name,
    generatedAt: new Date().toISOString(),
    evidenceTypes: {
      mapped: mapped.length,
      sensors: sensors.length,
      laboratory: laboratory.length,
    },
    findings,
    missing,
    nextInvestigations,
    spatialSupport: support,
    reliability,
    disclaimer: 'Mapped soil values are predictive estimates, not physical samples. Physical sensor values are point measurements at installation depth, not field-wide. Laboratory values are sample-specific. This report is heuristic and not a calibrated probability.',
  };
}

/**
 * Validate soil texture composition inputs.
 * Returns { valid: boolean, errors: string[], normalized?: {sand,silt,clay} }.
 *
 * Accepts original measured percentages, never mutates them. If the sum is
 * within a documented tolerance of 100%, an explicit calculation-only
 * normalized representation is returned for positioning on the texture
 * triangle. Materially invalid sums are rejected.
 */
const TEXTURE_SUM_TOLERANCE = 5; // percent; compositions must sum to 100 +/- 5

function validateTextureInput(sand, silt, clay) {
  const errors = [];
  const vals = { sand, silt, clay };
  for (const [name, v] of Object.entries(vals)) {
    if (v === null || v === undefined) { errors.push(`${name} is missing`); continue; }
    if (typeof v !== 'number') { errors.push(`${name} must be numeric`); continue; }
    if (!Number.isFinite(v)) { errors.push(`${name} must be finite`); continue; }
    if (v < 0) errors.push(`${name} cannot be negative`);
    if (v > 100) errors.push(`${name} cannot exceed 100%`);
  }
  if (errors.length > 0) return { valid: false, errors };

  const sum = sand + silt + clay;
  if (sum <= 0) return { valid: false, errors: ['composition total must be greater than zero'] };
  if (Math.abs(sum - 100) > TEXTURE_SUM_TOLERANCE) {
    return { valid: false, errors: [`composition sums to ${sum.toFixed(2)}%, outside 100 +/- ${TEXTURE_SUM_TOLERANCE}%`] };
  }
  // Calculation-only normalization (original values are preserved by caller)
  return {
    valid: true,
    errors: [],
    normalized: {
      sand: (sand / sum) * 100,
      silt: (silt / sum) * 100,
      clay: (clay / sum) * 100,
    },
  };
}

/**
 * USDA soil texture classification from sand/silt/clay percentages.
 *
 * Reference: USDA-NRCS Soil Texture Calculator and Field Book for Describing
 * and Sampling Soils. Implements the standard USDA textural triangle. The
 * sandy classes use the classic "silt + 1.5 * clay" boundary; the remaining
 * classes use the official clay/silt/sand thresholds.
 *
 * Returns a texture class string, or null if the composition is invalid.
 * The class describes the *aggregate* composition supplied — for a field
 * average it describes the aggregate, not every pixel's class.
 * Boundary convention: class membership is inclusive of its lower clay bound
 * and upper bounds are exclusive, matching the standard triangle reading.
 */
function classifyTexture(sand, silt, clay) {
  const check = validateTextureInput(sand, silt, clay);
  if (!check.valid) return null;
  const { sand: s, silt: si, clay: c } = check.normalized;

  // Sandy index used for the sandy classes on the USDA triangle
  const sc = si + 1.5 * c;

  // Clay and clay-rich classes (clay >= 40)
  if (c >= 40) {
    if (si >= 40) return 'silty clay';
    if (s >= 45) return 'sandy clay';
    return 'clay';
  }
  // Clay 35-40 band: sandy clay (high sand), silty clay loam (high silt),
  // otherwise clay loam. (The pure clay class begins at clay = 40.)
  if (c >= 35) {
    if (s >= 45) return 'sandy clay';
    if (si >= 40) return 'silty clay loam';
    return 'clay loam';
  }

  // Clay loam group (clay 27-35)
  if (c >= 27) {
    if (s >= 45) return 'sandy clay loam';
    if (si >= 40) return 'silty clay loam';
    return 'clay loam';
  }

  // Transitional band (clay 20-27): loam, sandy clay loam, silt loam
  if (c >= 20) {
    if (s <= 52 && si <= 50) return 'loam';
    if (s >= 45) return 'sandy clay loam';
    if (si >= 50) return 'silt loam';
    return 'loam';
  }

  // Low-clay classes
  if (si >= 80) return 'silt';
  if (si >= 50) return 'silt loam';
  if (sc >= 30 && s >= 43) return 'sandy loam';
  if (sc >= 15 && s >= 70) return 'loamy sand';
  if (s >= 85) return 'sand';
  if (s >= 43) return 'sandy loam';
  // Remainder of the low-clay triangle (e.g. silty, low-sand corners)
  if (si >= 50) return 'silt loam';
  return 'loam';
}

module.exports = {
  assessSpatialSupport,
  buildReport,
  classifyTexture,
  validateTextureInput,
  TEXTURE_SUM_TOLERANCE,
};