/**
 * PERN Assessment Version Service
 * Persists field assessment generations with input evidence provenance.
 * Uses agri_assessment_versions table (created in connection.js).
 *
 * Publication contract:
 *  - A version row represents ONE successful background assessment generation.
 *  - Identical evidence (same deterministic fingerprint) never creates a
 *    second published version: the save is deduplicated in code AND by the
 *    partial unique index uq_agri_av_field_fingerprint.
 *  - Reads return the latest successfully PUBLISHED version only.
 *  - Nothing in this module generates an assessment; generation lives in
 *    agri-assessment-runner.js and is never triggered by a GET.
 */

const crypto = require('crypto');
const logger = require('../utils/logger');
const db = require('../db');

const RULES_VERSION = 'agri-assessment/1.0';

/**
 * Compute a deterministic evidence fingerprint from assessment inputs.
 * Captures the material values actually consumed by the assessment engine
 * (not mere source availability): field ID, NDVI observation identities
 * with quality status and rounded means, weather hour + rounded values,
 * soil statistics, WaPOR period + statistics, crop/season identity, and
 * the assessment rules version. All optional fields default to null so
 * callers with partial evidence still get a stable fingerprint.
 * Uses sorted-key JSON + SHA-256; array order of observations does not matter.
 */
// Deterministic JSON serialization with recursively sorted keys.
// (JSON.stringify with an array replacer would filter nested object keys
// to the top-level list and silently drop material values.)
function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map(k => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

function computeFingerprint(fieldId, evidence) {
  const ndvi = (evidence.ndvi || (evidence.ndviIds || []).map(id => ({ id })))
    .map(o => ({ id: o.id, quality: o.quality || null, mean: o.mean === null || o.mean === undefined ? null : Number(Number(o.mean).toFixed(4)) }))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const normalized = {
    fieldId,
    ndviIds: (evidence.ndviIds || []).slice().sort(),
    ndvi,
    weatherTime: evidence.weatherTime || null,
    weatherValues: evidence.weatherValues || null,
    soilAvailable: !!evidence.soilAvailable,
    soilValues: evidence.soilValues || null,
    waporAvailable: !!evidence.waporAvailable,
    waporPeriod: evidence.waporPeriod || null,
    waporValues: evidence.waporValues || null,
    waporObsIds: (evidence.waporObsIds || []).slice().sort(),
    sentinelAvailable: !!evidence.sentinelAvailable,
    cropEvidence: evidence.cropEvidence || null,
    rulesVersion: evidence.rulesVersion || RULES_VERSION,
  };
  const serialized = stableStringify(normalized);
  return crypto.createHash('sha256').update(serialized).digest('hex');
}

function rowFingerprint(row) {
  if (!row) return null;
  if (row.fingerprint) return row.fingerprint;
  const ev = row.input_evidence;
  if (ev && typeof ev === 'object' && ev.fingerprint) return ev.fingerprint;
  return null;
}

function parseJson(v) {
  if (v == null || typeof v === 'object') return v;
  try { return JSON.parse(v); } catch { return v; }
}

async function findByFingerprint(fieldId, fingerprint, poolArg) {
  const pool = poolArg || db.pool;
  try {
    const { rows } = await pool.query(
      `SELECT id, version, generated_at FROM agri_assessment_versions
        WHERE field_id = $1 AND status = 'published'
          AND (fingerprint = $2 OR input_evidence->>'fingerprint' = $2)
        LIMIT 1`,
      [fieldId, fingerprint]
    );
    return rows[0] || null;
  } catch (err) {
    logger.warn('[AssessmentVersion] fingerprint lookup failed', { fieldId, error: err.message });
    return null;
  }
}

async function saveAssessmentVersion(fieldId, assessment, inputEvidence, fingerprint, poolArg) {
  const pool = poolArg || db.pool;
  // Deduplicate: an identical-evidence generation already published.
  const existing = await findByFingerprint(fieldId, fingerprint, pool);
  if (existing) {
    return { id: existing.id, version: existing.version, generatedAt: existing.generated_at, deduplicated: true };
  }

  const now = new Date();
  const id = `av-${fieldId}-${now.getTime()}`;
  const version = `v${now.getTime()}-${String(fingerprint || '').slice(0, 8)}`;
  try {
    await pool.query(
      `INSERT INTO agri_assessment_versions (id, field_id, version, status, input_evidence, findings, recommendations, summary, assessment_status, confidence, completeness, source_status, fingerprint, assessment, generated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [id, fieldId, version, 'published',
       JSON.stringify({ ...(inputEvidence || {}), fingerprint }), JSON.stringify(assessment.findings || []),
       JSON.stringify(assessment.recommendations || []), assessment.summary || '',
       assessment.status || '', assessment.confidence || '', assessment.completeness || 0,
       JSON.stringify(assessment.sourceStatus || {}), fingerprint || null,
       JSON.stringify(assessment), now.toISOString()]
    );
    return { id, version, generatedAt: now.toISOString() };
  } catch (err) {
    // Unique-index race: a concurrent generation published the same evidence.
    if (err.code === '23505') {
      const raced = await findByFingerprint(fieldId, fingerprint, pool);
      if (raced) return { id: raced.id, version: raced.version, generatedAt: raced.generated_at, deduplicated: true };
    }
    logger.error('[AssessmentVersion] Failed to save', { fieldId, error: err.message });
    return null;
  }
}

const VERSION_COLUMNS = 'id, version, generated_at, input_evidence, findings, recommendations, summary, assessment_status, confidence, completeness, source_status, fingerprint, assessment';

function toVersionObject(r) {
  return {
    id: r.id, version: r.version, generatedAt: r.generated_at,
    inputEvidence: parseJson(r.input_evidence), findings: parseJson(r.findings),
    recommendations: parseJson(r.recommendations), summary: r.summary,
    status: r.assessment_status, confidence: r.confidence,
    completeness: r.completeness, sourceStatus: parseJson(r.source_status),
    fingerprint: rowFingerprint(r),
    assessment: parseJson(r.assessment) || null,
  };
}

async function getLatestPublished(fieldId, poolArg) {
  const pool = poolArg || db.pool;
  try {
    const { rows } = await pool.query(
      `SELECT ${VERSION_COLUMNS} FROM agri_assessment_versions
        WHERE field_id = $1 AND status = 'published'
        ORDER BY generated_at DESC LIMIT 1`,
      [fieldId]
    );
    if (rows.length === 0) return null;
    return toVersionObject(rows[0]);
  } catch (err) {
    logger.error('[AssessmentVersion] Failed to get latest published', { fieldId, error: err.message });
    return null;
  }
}

// Backwards-compatible alias: latest successfully published version.
async function getLatestVersion(fieldId, poolArg) {
  return getLatestPublished(fieldId, poolArg);
}

async function getAssessmentVersions(fieldId, limit = 10, poolArg) {
  const pool = poolArg || db.pool;
  try {
    const { rows } = await pool.query(
      'SELECT id, version, generated_at, assessment_status, summary FROM agri_assessment_versions WHERE field_id = $1 ORDER BY generated_at DESC LIMIT $2',
      [fieldId, limit]
    );
    return rows.map(r => ({ id: r.id, version: r.version, generatedAt: r.generated_at, status: r.assessment_status, summary: r.summary }));
  } catch (err) {
    logger.error('[AssessmentVersion] Failed to list versions', { fieldId, error: err.message });
    return [];
  }
}

module.exports = { computeFingerprint, saveAssessmentVersion, getLatestVersion, getLatestPublished, getAssessmentVersions, findByFingerprint, RULES_VERSION };
