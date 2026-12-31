/**
 * W7 workflows: saved investigations + environmental watchlists.
 * Genuine DB-backed CRUD, tenant + owner scoped, parameterized queries only.
 * Owner scope: admins (resolveOrgScope maySelectOrg) may list across owners
 * within their org context the route passes; non-admins only see their own rows.
 */
const db = require('../db');

const INVESTIGATION_STATUSES = new Set(['open', 'closed']);
const WATCHLIST_ITEM_TYPES = new Set(['location', 'station', 'device', 'variable']);
const MAX_TITLE = 300;

function cleanStr(v, max = 300) {
  if (v == null) return null;
  const s = String(v).trim().slice(0, max);
  return s === '' ? null : s;
}
function parseDate(v, field) {
  if (v == null || v === '') return { value: null };
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return { error: `${field} must be a valid date` };
  return { value: d.toISOString() };
}

/** Validate/normalize an investigation payload. Returns {value}|{error}. */
function normalizeInvestigation(body = {}) {
  const title = cleanStr(body.title, MAX_TITLE);
  if (!title) return { error: 'title is required' };
  const status = cleanStr(body.status, 30) || 'open';
  if (!INVESTIGATION_STATUSES.has(status)) return { error: `status must be one of ${[...INVESTIGATION_STATUSES].join(', ')}` };
  const ps = parseDate(body.period_start ?? body.periodStart, 'period_start');
  if (ps.error) return ps;
  const pe = parseDate(body.period_end ?? body.periodEnd, 'period_end');
  if (pe.error) return pe;
  if (ps.value && pe.value && new Date(pe.value) < new Date(ps.value)) return { error: 'period_end must be >= period_start' };
  let parameters = {};
  if (body.parameters != null) {
    if (typeof body.parameters === 'string') {
      try { parameters = JSON.parse(body.parameters); } catch { return { error: 'parameters must be valid JSON' }; }
    } else if (typeof body.parameters === 'object' && !Array.isArray(body.parameters)) parameters = body.parameters;
    else return { error: 'parameters must be an object' };
  }
  return { value: {
    title,
    location_label: cleanStr(body.location_label ?? body.locationLabel),
    device_id: cleanStr(body.device_id ?? body.deviceId, 200),
    variable: cleanStr(body.variable, 100),
    period_start: ps.value, period_end: pe.value,
    status, notes: body.notes != null ? String(body.notes).slice(0, 5000) : null,
    parameters,
  } };
}

function normalizeWatchlist(body = {}) {
  const name = cleanStr(body.name, MAX_TITLE);
  if (!name) return { error: 'name is required' };
  return { value: { name, description: body.description != null ? String(body.description).slice(0, 2000) : null } };
}

function normalizeWatchlistItem(body = {}) {
  const itemType = cleanStr(body.item_type ?? body.itemType, 30);
  if (!itemType || !WATCHLIST_ITEM_TYPES.has(itemType)) return { error: `item_type must be one of ${[...WATCHLIST_ITEM_TYPES].join(', ')}` };
  const itemRef = cleanStr(body.item_ref ?? body.itemRef ?? body.ref);
  if (!itemRef) return { error: 'item_ref is required' };
  let metadata = {};
  if (body.metadata != null) {
    if (typeof body.metadata === 'string') { try { metadata = JSON.parse(body.metadata); } catch { return { error: 'metadata must be valid JSON' }; } }
    else if (typeof body.metadata === 'object') metadata = body.metadata;
  }
  return { value: { item_type: itemType, item_ref: itemRef, label: cleanStr(body.label), metadata } };
}

/** Human-readable rule description (shared wording used by API + tests). */
function describeRule(rule = {}) {
  const conds = Array.isArray(rule.conditions) ? rule.conditions
    : (rule.sensor ? [{ sensor: rule.sensor, operator: rule.operator, value: rule.threshold }] : []);
  const parts = conds.map(c => {
    if (c.type === 'time' || c.start !== undefined) return `time window ${c.start}-${c.end}${Array.isArray(c.days) ? ` on days [${c.days.join(',')}]` : ''}`;
    const op = String(c.operator || '>').replace(/&gt;/g, '>').replace(/&lt;/g, '<');
    const val = Array.isArray(c.value) ? c.value.join('..') : (c.value ?? c.threshold ?? '');
    return `${c.sensor} ${op} ${val}${c.for_minutes ? ` sustained ${c.for_minutes} min` : ''}`;
  });
  const logic = String(rule.logic || 'AND').toUpperCase();
  const action = rule.action;
  let actionText = 'raise an alert / notification';
  if (action && typeof action === 'object') {
    if (action.type === 'notification') actionText = 'send a notification';
    else if (action.device || action.actuator) actionText = `command ${action.actuator || 'actuator'} ${action.command || ''} on ${action.device || ''}`.trim();
    else if (action.type) actionText = `action: ${action.type}`;
  } else if (rule.notification_channels) actionText = 'raise an alert';
  return { summary: parts.length ? parts.join(logic === 'OR' ? ' OR ' : ' AND ') : 'no conditions',
           logic, action: actionText,
           cooldown_minutes: rule.cooldown_minutes ?? null,
           plain: `Fire when ${parts.join(logic === 'OR' ? ' any of these holds: ' : ' all of these hold: ')} — then ${actionText}.` };
}

function ownerOf(req) {
  return String(req.user?.sub ?? req.user?.id ?? req.userId ?? req.user?.email ?? 'unknown-user').slice(0, 200);
}
function orgOf(req) { return req.orgId ? String(req.orgId) : null; }

// ---- DB helpers (pool parameterized). Tables created by migration 0003. ----
async function listInvestigations(orgId, ownerUserId, { adminWide = false, limit = 50 } = {}) {
  const lim = Math.min(Math.max(parseInt(limit) || 50, 1), 200);
  if (adminWide) {
    const r = await db.pool.query(`SELECT * FROM saved_investigations WHERE organization_id=$1 ORDER BY updated_at DESC LIMIT $2`, [orgId, lim]);
    return r.rows;
  }
  const r = await db.pool.query(`SELECT * FROM saved_investigations WHERE organization_id=$1 AND owner_user_id=$2 ORDER BY updated_at DESC LIMIT $3`, [orgId, ownerUserId, lim]);
  return r.rows;
}
async function getInvestigation(id, orgId, ownerUserId, adminWide = false) {
  const r = adminWide
    ? await db.pool.query(`SELECT * FROM saved_investigations WHERE id=$1 AND organization_id=$2`, [id, orgId])
    : await db.pool.query(`SELECT * FROM saved_investigations WHERE id=$1 AND organization_id=$2 AND owner_user_id=$3`, [id, orgId, ownerUserId]);
  return r.rows[0] || null;
}
async function createInvestigation(orgId, ownerUserId, v) {
  const r = await db.pool.query(
    `INSERT INTO saved_investigations (organization_id,owner_user_id,title,location_label,device_id,variable,period_start,period_end,status,notes,parameters)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb) RETURNING *`,
    [orgId, ownerUserId, v.title, v.location_label, v.device_id, v.variable, v.period_start, v.period_end, v.status, v.notes, JSON.stringify(v.parameters)]);
  return r.rows[0];
}
async function updateInvestigation(id, orgId, ownerUserId, v, adminWide = false) {
  const where = adminWide ? `id=$1 AND organization_id=$2` : `id=$1 AND organization_id=$2 AND owner_user_id=$3`;
  const params = adminWide ? [id, orgId] : [id, orgId, ownerUserId];
  const n = params.length + 1;
  const r = await db.pool.query(
    `UPDATE saved_investigations SET title=$${n},location_label=$${n+1},device_id=$${n+2},variable=$${n+3},period_start=$${n+4},period_end=$${n+5},status=$${n+6},notes=$${n+7},parameters=$${n+8}::jsonb,updated_at=now()
     WHERE ${where} RETURNING *`,
    [...params, v.title, v.location_label, v.device_id, v.variable, v.period_start, v.period_end, v.status, v.notes, JSON.stringify(v.parameters)]);
  return r.rows[0] || null;
}
async function deleteInvestigation(id, orgId, ownerUserId, adminWide = false) {
  const r = adminWide
    ? await db.pool.query(`DELETE FROM saved_investigations WHERE id=$1 AND organization_id=$2`, [id, orgId])
    : await db.pool.query(`DELETE FROM saved_investigations WHERE id=$1 AND organization_id=$2 AND owner_user_id=$3`, [id, orgId, ownerUserId]);
  return r.rowCount > 0;
}

async function listWatchlists(orgId, ownerUserId, adminWide = false) {
  const r = adminWide
    ? await db.pool.query(`SELECT w.*, COALESCE(json_agg((i.id, i.item_type, i.item_ref, i.label, i.metadata, i.created_at) ORDER BY i.created_at) FILTER (WHERE i.id IS NOT NULL),'[]'::json) AS items FROM environmental_watchlists w LEFT JOIN watchlist_items i ON i.watchlist_id=w.id WHERE w.organization_id=$1 GROUP BY w.id ORDER BY w.updated_at DESC`, [orgId])
    : await db.pool.query(`SELECT w.*, COALESCE(json_agg((i.id, i.item_type, i.item_ref, i.label, i.metadata, i.created_at) ORDER BY i.created_at) FILTER (WHERE i.id IS NOT NULL),'[]'::json) AS items FROM environmental_watchlists w LEFT JOIN watchlist_items i ON i.watchlist_id=w.id WHERE w.organization_id=$1 AND w.owner_user_id=$2 GROUP BY w.id ORDER BY w.updated_at DESC`, [orgId, ownerUserId]);
  return r.rows;
}
async function getWatchlist(id, orgId, ownerUserId, adminWide = false) {
  const r = adminWide
    ? await db.pool.query(`SELECT * FROM environmental_watchlists WHERE id=$1 AND organization_id=$2`, [id, orgId])
    : await db.pool.query(`SELECT * FROM environmental_watchlists WHERE id=$1 AND organization_id=$2 AND owner_user_id=$3`, [id, orgId, ownerUserId]);
  return r.rows[0] || null;
}
async function createWatchlist(orgId, ownerUserId, v) {
  const r = await db.pool.query(`INSERT INTO environmental_watchlists (organization_id,owner_user_id,name,description) VALUES ($1,$2,$3,$4) RETURNING *`, [orgId, ownerUserId, v.name, v.description]);
  return { ...r.rows[0], items: [] };
}
async function deleteWatchlist(id, orgId, ownerUserId, adminWide = false) {
  const r = adminWide
    ? await db.pool.query(`DELETE FROM environmental_watchlists WHERE id=$1 AND organization_id=$2`, [id, orgId])
    : await db.pool.query(`DELETE FROM environmental_watchlists WHERE id=$1 AND organization_id=$2 AND owner_user_id=$3`, [id, orgId, ownerUserId]);
  return r.rowCount > 0;
}
async function addWatchlistItem(watchlistId, orgId, item) {
  const r = await db.pool.query(
    `INSERT INTO watchlist_items (watchlist_id,organization_id,item_type,item_ref,label,metadata) VALUES ($1,$2,$3,$4,$5,$6::jsonb)
     ON CONFLICT (watchlist_id,item_type,item_ref) DO UPDATE SET label=EXCLUDED.label, metadata=EXCLUDED.metadata RETURNING *`,
    [watchlistId, orgId, item.item_type, item.item_ref, item.label, JSON.stringify(item.metadata)]);
  await db.pool.query(`UPDATE environmental_watchlists SET updated_at=now() WHERE id=$1`, [watchlistId]).catch(() => {});
  return r.rows[0];
}
async function removeWatchlistItem(watchlistId, itemId, orgId) {
  const r = await db.pool.query(`DELETE FROM watchlist_items WHERE id=$1 AND watchlist_id=$2 AND organization_id=$3`, [itemId, watchlistId, orgId]);
  return r.rowCount > 0;
}

module.exports = {
  INVESTIGATION_STATUSES, WATCHLIST_ITEM_TYPES,
  normalizeInvestigation, normalizeWatchlist, normalizeWatchlistItem, describeRule,
  ownerOf, orgOf,
  listInvestigations, getInvestigation, createInvestigation, updateInvestigation, deleteInvestigation,
  listWatchlists, getWatchlist, createWatchlist, deleteWatchlist, addWatchlistItem, removeWatchlistItem,
};
