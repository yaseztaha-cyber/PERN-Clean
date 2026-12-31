/**
 * Reports Routes — report generation and listing.
 *
 * POST /reports/generate returns a real artifact, not a placeholder:
 *  - format "json" (default): structured summary + rows with provenance
 *  - format "csv":  readings CSV (formula-injection safe) with provenance
 *  - format "pdf":  server-rendered PDF (pdfkit) with the same data
 *
 * Every query is tenant-scoped: readings inherit the org of the device that
 * produced them and alert history carries its own organization_id.
 */

const express = require('express');
const PDFDocument = require('pdfkit');
const router = express.Router();
const db = require('../db');
const rateLimiter = require('../middleware/rate-limiter');
const { sendError } = require('../middleware/error-handler');
const { resolveOrgScope } = require('../middleware/tenant');
const { csvCell } = require('./export');
const wf = require('../services/w7-workflows');
const { requireRole } = require('../middleware/rbac');
const limiter = rateLimiter(60000, 10);
const wfLimiter = rateLimiter(60000, 60);

const REPORT_TYPES = [
  { id: 'daily', label: 'Daily Summary', desc: 'EHI + Key Metrics' },
  { id: 'water', label: 'Water Quality Report', desc: 'WQI + Virtual Sensors' },
  { id: 'air', label: 'Air Quality Report', desc: 'AQI + Pollutant Analysis' },
  { id: 'risk', label: 'Risk Assessment', desc: 'Environmental Risk Score' },
  { id: 'vulnerable', label: 'Vulnerable Groups', desc: 'Sensitivity Analysis' },
  { id: 'compliance', label: 'Compliance Report', desc: 'WHO / EPA / Egypt' },
];
const REPORT_TYPE_IDS = new Set(REPORT_TYPES.map(r => r.id));

const SENSOR_GROUPS = {
  water: ['ph', 'tds', 'wT', 'dO', 'ec', 'tur'],
  air: ['pm25', 'pm10', 'no2', 'o3', 'so2', 'co', 'aqi'],
};

function readScopeOrg(req) {
  if (!req.orgId) return null;
  return resolveOrgScope(req).maySelectOrg ? null : req.orgId;
}

function toSummary(readings, alerts) {
  const byProvenance = {};
  const sources = new Set();
  for (const r of readings) {
    const p = r.provenance || 'unknown';
    byProvenance[p] = (byProvenance[p] || 0) + 1;
    if (r.source) sources.add(String(r.source));
  }
  return {
    totalReadings: readings.length,
    totalAlerts: alerts.length,
    byProvenance,
    sources: [...sources].sort(),
  };
}

// Readings store sensors as JSONB; a row may expose it as an object or string.
function sensorsOf(row) {
  const s = row && row.sensors;
  if (!s) return {};
  if (typeof s === 'string') {
    try { return JSON.parse(s) || {}; } catch { return {}; }
  }
  return typeof s === 'object' ? s : {};
}

function readingTimestamp(row) {
  if (row.created_at) return new Date(row.created_at).toISOString();
  if (row.timestamp !== undefined && row.timestamp !== null) {
    const n = Number(row.timestamp);
    const d = Number.isFinite(n) ? new Date(n) : new Date(row.timestamp);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return '';
}

function reportFileName(type, ext) {
  const safeType = String(type || 'report').replace(/[^a-z0-9_-]/gi, '') || 'report';
  return `pern-${safeType}-report-${new Date().toISOString().slice(0, 10)}.${ext}`;
}

function buildCsv(readings) {
  // Union of sensor keys across rows, in first-seen order: no reading's data
  // is dropped and no column is invented.
  const sensorKeys = [];
  for (const r of readings) {
    for (const k of Object.keys(sensorsOf(r))) {
      if (!sensorKeys.includes(k)) sensorKeys.push(k);
    }
  }
  const headers = ['timestamp', 'device', 'provenance', 'source', ...sensorKeys];
  const lines = [headers.map(csvCell).join(',')];
  for (const r of readings) {
    const s = sensorsOf(r);
    lines.push([
      readingTimestamp(r),
      r.device_id || r.device || '',
      r.provenance || 'unknown',
      r.source || '',
      ...sensorKeys.map(k => (s[k] === undefined || s[k] === null ? '' : s[k])),
    ].map(csvCell).join(','));
  }
  return lines.join('\n');
}

// Latin-1-safe text for the built-in PDF fonts (no embedded font files).
function pdfSafe(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ')
    .replace(/[^\u0000-\u00FF]/g, '?');
}

function renderPdf(report) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 48, bufferPages: true });
    const chunks = [];
    doc.on('data', c => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(20).text(pdfSafe('PERN Environmental Report'), { align: 'left' });
    doc.moveDown(0.3);
    doc.fontSize(10).fillColor('#444');
    doc.text(pdfSafe(`Generated: ${report.generatedAt}`));
    doc.text(pdfSafe(`Report type: ${report.type}${REPORT_TYPE_IDS.has(report.type) ? '' : ' (custom)'}`));
    doc.text(pdfSafe(`Device: ${report.device}`));
    doc.text(pdfSafe(`Range: ${report.dateRange.from || 'beginning'} -> ${report.dateRange.to || 'now'}`));
    doc.fillColor('black');
    doc.moveDown(0.8);

    doc.fontSize(14).text('Summary', { underline: true });
    doc.fontSize(10);
    doc.text(pdfSafe(`Readings: ${report.summary.totalReadings}`));
    doc.text(pdfSafe(`Alerts: ${report.summary.totalAlerts}`));
    doc.text(pdfSafe(`Sources: ${report.summary.sources.length ? report.summary.sources.join(', ') : 'none'}`));
    const prov = Object.entries(report.summary.byProvenance);
    doc.text(pdfSafe(`Provenance: ${prov.length ? prov.map(([k, v]) => `${k}=${v}`).join(', ') : 'none'}`));
    if (report.parameterFocus) {
      doc.text(pdfSafe(`Parameter focus (${report.type}): ${report.parameterFocus.join(', ')}`));
    }
    doc.moveDown(0.8);

    doc.fontSize(14).text(`Readings (${report.readings.length} shown)`, { underline: true });
    doc.fontSize(9);
    if (report.readings.length === 0) {
      doc.text('No readings matched the requested filters.');
    }
    for (const r of report.readings) {
      const sensors = Object.entries(sensorsOf(r))
        .map(([k, v]) => `${k}=${v}`)
        .join(' ');
      doc.text(pdfSafe(`${readingTimestamp(r)}  ${r.device_id || r.device || ''}  [${r.provenance || 'unknown'}]  ${sensors}`), { lineGap: 1 });
    }
    doc.moveDown(0.8);

    doc.fontSize(14).text(`Alerts (${report.alerts.length} shown)`, { underline: true });
    doc.fontSize(9);
    if (report.alerts.length === 0) {
      doc.text('No alerts in the requested window.');
    }
    for (const a of report.alerts) {
      doc.text(pdfSafe(`${a.triggered_at || ''}  ${a.severity || ''}  ${a.device_id || ''}  ${a.sensor || ''}=${a.value ?? ''}  ${a.message || ''}`), { lineGap: 1 });
    }

    doc.moveDown(1);
    doc.fontSize(8).fillColor('#666').text(pdfSafe(
      'Values are stored as ingested. Provenance labels each row (measured, external_observation, forecast, simulated, derived). '
      + 'Missing parameters are omitted, never filled with estimates.'
    ));
    doc.end();
  });
}

router.get('/available', (req, res) => {
  res.json(REPORT_TYPES.map(r => ({ ...r })));
});

router.post('/generate', limiter, async (req, res) => {
  const { type, device, dateRange, format } = req.body || {};
  if (!type) return sendError(res, Object.assign(new Error('Report type required'), { code: 'VALIDATION_ERROR' }), 400);
  const fmt = String(format || 'json').toLowerCase();
  if (!['json', 'csv', 'pdf'].includes(fmt)) {
    return sendError(res, Object.assign(new Error(`Unsupported format "${format}" (use json, csv or pdf)`), { code: 'VALIDATION_ERROR' }), 400);
  }

  try {
    const limit = 200;
    const orgId = readScopeOrg(req);
    const readings = await db.getReadingsByDateRange(
      dateRange?.from, dateRange?.to, device, limit, orgId
    );
    const alerts = await db.getAlertHistory({
      limit: 100,
      deviceId: device || undefined,
      orgId,
    });

    const summary = toSummary(readings, alerts);
    const report = {
      type,
      format: fmt,
      generatedAt: new Date().toISOString(),
      device: device || 'all',
      dateRange: { from: dateRange?.from || null, to: dateRange?.to || null },
      summary,
      // Input provenance / traceability: every row below is a persisted
      // sensor_readings/alert_history row; provenance+source travel per row
      // and are aggregated here so a reader can tell measured vs external vs
      // forecast/simulated/derived inputs without guessing.
      provenance: {
        byProvenance: summary.byProvenance,
        sources: summary.sources,
        note: 'Readings are persisted rows (sensor_readings) filtered by device+dateRange; alerts are alert_history rows. Missing parameters are omitted, never estimated. Observation time is the row timestamp/created_at.',
        readingRowCount: readings.length,
        alertRowCount: alerts.length,
      },
      readings: readings.slice(0, 50).map(r => ({
        device_id: r.device_id || r.device || null,
        timestamp: readingTimestamp(r) || null,
        created_at: r.created_at || null,
        provenance: r.provenance || 'unknown',
        source: r.source || '',
        source_type: r.source_type || null,
        observed_at: r.observed_at || null,
        sensors: sensorsOf(r),
      })),
      alerts: alerts.slice(0, 20),
    };
    if (SENSOR_GROUPS[type]) report.parameterFocus = SENSOR_GROUPS[type];

    if (fmt === 'json') return res.json(report);

    if (readings.length === 0 && alerts.length === 0) {
      // Honest empty state: no artifact is generated for an empty window.
      return sendError(res, Object.assign(
        new Error('No readings or alerts match the report filters — nothing to generate.'),
        { code: 'EXPORT_EMPTY' },
      ), 404);
    }

    if (fmt === 'csv') {
      if (readings.length === 0) {
        return sendError(res, Object.assign(
          new Error('No readings match the report filters — nothing to export as CSV.'),
          { code: 'EXPORT_EMPTY' },
        ), 404);
      }
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${reportFileName(type, 'csv')}"`);
      return res.send(buildCsv(readings));
    }

    const pdf = await renderPdf(report);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${reportFileName(type, 'pdf')}"`);
    res.setHeader('Content-Length', String(pdf.length));
    return res.send(pdf);
  } catch (err) {
    sendError(res, err);
  }
});

// ============================================================
// W7: saved investigations + environmental watchlists (DB-backed, 0003)
// Attached to this already-mounted router (/api/reports) so no server.js
// change is needed. All routes require tenant context; rows are owner-scoped
// (tenants-wide visibility only for org-scope admins via resolveOrgScope).
// ============================================================
function wfScope(req, res) {
  const orgId = wf.orgOf(req);
  if (!orgId) { sendError(res, Object.assign(new Error('Organization context required'), { code: 'ORG_REQUIRED' }), 403); return null; }
  const adminWide = resolveOrgScope(req).maySelectOrg === true && req.user?.role === 'admin';
  return { orgId, owner: wf.ownerOf(req), adminWide };
}
const wfErr = (res, msg) => sendError(res, Object.assign(new Error(msg), { code: 'VALIDATION_ERROR' }), 400);
const wf404 = (res, what = 'Not found') => sendError(res, Object.assign(new Error(what), { code: 'NOT_FOUND' }), 404);

// Provenance summary over persisted readings (tenant-scoped via device org).
router.get('/provenance-summary', wfLimiter, async (req, res) => {
  const s = wfScope(req, res); if (!s) return;
  try {
    const orgId = readScopeOrg(req);
    const rows = orgId
      ? (await db.pool.query(`SELECT COALESCE(provenance,'unknown') AS provenance, COALESCE(source,'') AS source, COUNT(*)::int AS count, MIN(created_at) AS first_at, MAX(created_at) AS last_at FROM sensor_readings WHERE device_id IN (SELECT id FROM devices WHERE organization_id=$1) GROUP BY provenance, source ORDER BY count DESC LIMIT 200`, [orgId])).rows
      : (await db.pool.query(`SELECT COALESCE(provenance,'unknown') AS provenance, COALESCE(source,'') AS source, COUNT(*)::int AS count, MIN(created_at) AS first_at, MAX(created_at) AS last_at FROM sensor_readings GROUP BY provenance, source ORDER BY count DESC LIMIT 200`)).rows;
    res.json({ rows, generatedAt: new Date().toISOString(), scope: orgId || 'all-tenant-scope' });
  } catch (err) { sendError(res, err, 503); }
});

// Scheduled briefs: NO user-facing scheduler is wired for W7 (global-ingestion
// cron is W6-owned and not a brief scheduler), so this is honestly unavailable.
router.get('/scheduled-briefs', wfLimiter, (req, res) => {
  res.status(501).json({ available: false, reason: 'Scheduled briefs unavailable: no brief scheduler is wired (server.js does not start one for reports). Create a report on demand instead.', generatedAt: new Date().toISOString() });
});

// Provider evidence audit (W7): credential presence by env-var name only,
// keyless vs credentialed classification, persisted-row evidence and runtime
// state — kept separate so stored rows never masquerade as live availability.
router.get('/provider-evidence', wfLimiter, async (req, res) => {
  const s = wfScope(req, res); if (!s) return;
  try {
    const { sourceHealth, providerEvidence } = require('../services/source-trust');
    const health = await sourceHealth({}).catch(() => null);
    res.json(providerEvidence({ health }));
  } catch (err) { sendError(res, err, 503); }
});

router.get('/investigations', wfLimiter, async (req, res) => {
  const s = wfScope(req, res); if (!s) return;
  try { res.json(await wf.listInvestigations(s.orgId, s.owner, { adminWide: s.adminWide, limit: req.query.limit })); }
  catch (err) { sendError(res, err, 503); }
});
router.post('/investigations', wfLimiter, async (req, res) => {
  const s = wfScope(req, res); if (!s) return;
  const n = wf.normalizeInvestigation(req.body || {});
  if (n.error) return wfErr(res, n.error);
  try { const row = await wf.createInvestigation(s.orgId, s.owner, n.value); res.status(201).json({ success: true, investigation: row }); }
  catch (err) { sendError(res, err, 503); }
});
router.get('/investigations/:id', wfLimiter, async (req, res) => {
  const s = wfScope(req, res); if (!s) return;
  try { const row = await wf.getInvestigation(req.params.id, s.orgId, s.owner, s.adminWide); if (!row) return wf404(res, 'Investigation not found'); res.json(row); }
  catch (err) { sendError(res, err, 503); }
});
router.put('/investigations/:id', wfLimiter, async (req, res) => {
  const s = wfScope(req, res); if (!s) return;
  const n = wf.normalizeInvestigation(req.body || {});
  if (n.error) return wfErr(res, n.error);
  try { const row = await wf.updateInvestigation(req.params.id, s.orgId, s.owner, n.value, s.adminWide); if (!row) return wf404(res, 'Investigation not found'); res.json({ success: true, investigation: row }); }
  catch (err) { sendError(res, err, 503); }
});
router.delete('/investigations/:id', wfLimiter, requireRole('admin', 'supervisor'), async (req, res) => {
  const s = wfScope(req, res); if (!s) return;
  try { const ok = await wf.deleteInvestigation(req.params.id, s.orgId, s.owner, s.adminWide); if (!ok) return wf404(res, 'Investigation not found'); res.json({ success: true }); }
  catch (err) { sendError(res, err, 503); }
});

router.get('/watchlists', wfLimiter, async (req, res) => {
  const s = wfScope(req, res); if (!s) return;
  try { res.json(await wf.listWatchlists(s.orgId, s.owner, s.adminWide)); }
  catch (err) { sendError(res, err, 503); }
});
router.post('/watchlists', wfLimiter, async (req, res) => {
  const s = wfScope(req, res); if (!s) return;
  const n = wf.normalizeWatchlist(req.body || {});
  if (n.error) return wfErr(res, n.error);
  try { const row = await wf.createWatchlist(s.orgId, s.owner, n.value); res.status(201).json({ success: true, watchlist: row }); }
  catch (err) { sendError(res, err, 503); }
});
router.delete('/watchlists/:id', wfLimiter, requireRole('admin', 'supervisor'), async (req, res) => {
  const s = wfScope(req, res); if (!s) return;
  try { const ok = await wf.deleteWatchlist(req.params.id, s.orgId, s.owner, s.adminWide); if (!ok) return wf404(res, 'Watchlist not found'); res.json({ success: true }); }
  catch (err) { sendError(res, err, 503); }
});
router.post('/watchlists/:id/items', wfLimiter, async (req, res) => {
  const s = wfScope(req, res); if (!s) return;
  const w = await wf.getWatchlist(req.params.id, s.orgId, s.owner, s.adminWide).catch(() => null);
  if (!w) return wf404(res, 'Watchlist not found');
  const n = wf.normalizeWatchlistItem(req.body || {});
  if (n.error) return wfErr(res, n.error);
  try { const item = await wf.addWatchlistItem(w.id, s.orgId, n.value); res.status(201).json({ success: true, item }); }
  catch (err) { sendError(res, err, 503); }
});
router.delete('/watchlists/:id/items/:itemId', wfLimiter, async (req, res) => {
  const s = wfScope(req, res); if (!s) return;
  const w = await wf.getWatchlist(req.params.id, s.orgId, s.owner, s.adminWide).catch(() => null);
  if (!w) return wf404(res, 'Watchlist not found');
  try { const ok = await wf.removeWatchlistItem(w.id, req.params.itemId, s.orgId); if (!ok) return wf404(res, 'Watchlist item not found'); res.json({ success: true }); }
  catch (err) { sendError(res, err, 503); }
});

module.exports = router;
