/**
 * W7 workflows: saved investigations + watchlists (DB-backed, migration 0003),
 * rule description understandability, explicit unavailable scheduled briefs.
 * Real DB rows are created in a w7-test org and deleted in afterAll.
 * No notifications/actuators are invoked.
 */
const request = require('supertest');
const express = require('express');
const db = require('../db');
const wf = require('../services/w7-workflows');
const reportsRouter = require('../routes/reports');

const ORG = 'w7-test-org';
const OWNER = 'w7-test-owner';

function makeApp(orgId = ORG, role = 'supervisor') {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = { sub: OWNER, role }; req.orgId = orgId; next(); });
  app.use('/reports', reportsRouter);
  return app;
}

describe('W7 rule description', () => {
  it('renders a plain-language summary for a sensor condition', () => {
    const d = wf.describeRule({ sensor: 'pm25', operator: '&gt;', threshold: 35 });
    expect(d.plain).toContain('pm25 > 35');
  });
  it('renders AND multi-condition rules', () => {
    const d = wf.describeRule({ logic: 'AND', conditions: [{ sensor: 'pm25', operator: '>', value: 35 }, { sensor: 'temp', operator: '<', value: 40 }], action: { type: 'notification' } });
    expect(d.plain).toContain('pm25 > 35');
    expect(d.plain).toContain('temp < 40');
    expect(d.plain).toContain('send a notification');
  });
});

describe('W7 validators', () => {
  it('rejects investigation without title', () => {
    expect(wf.normalizeInvestigation({}).error).toMatch(/title/);
  });
  it('rejects investigation with end before start', () => {
    const r = wf.normalizeInvestigation({ title: 'x', period_start: '2026-01-10', period_end: '2026-01-01' });
    expect(r.error).toMatch(/period_end/);
  });
  it('rejects bad status and bad item type', () => {
    expect(wf.normalizeInvestigation({ title: 'x', status: 'bogus' }).error).toMatch(/status/);
    expect(wf.normalizeWatchlistItem({ item_type: 'bogus', item_ref: 'a' }).error).toMatch(/item_type/);
  });
  it('accepts a valid investigation', () => {
    const r = wf.normalizeInvestigation({ title: 'Cairo PM spike', location_label: 'Cairo', device_id: 'ESP32-Cairo-001', variable: 'pm25', period_start: '2026-01-01', period_end: '2026-01-07', notes: 'check' });
    expect(r.error).toBeUndefined();
    expect(r.value.variable).toBe('pm25');
  });
});

describe('W7 router guards + unavailable scheduled briefs', () => {
  it('400s investigation create without title', async () => {
    const res = await request(makeApp()).post('/reports/investigations').send({});
    expect(res.status).toBe(400);
  });
  it('returns 501 explicitly unavailable for scheduled briefs (no fake scheduling)', async () => {
    const res = await request(makeApp()).get('/reports/scheduled-briefs');
    expect(res.status).toBe(501);
    expect(res.body.available).toBe(false);
  });
  it('403s when tenant context is missing', async () => {
    const app = express(); app.use(express.json());
    app.use((req, res, next) => { req.user = { sub: OWNER, role: 'supervisor' }; next(); });
    app.use('/reports', reportsRouter);
    const res = await request(app).get('/reports/investigations');
    expect(res.status).toBe(403);
  });
});

describe('W7 saved investigations + watchlists (real DB, migration 0003)', () => {
  let invId; let watchId;
  afterAll(async () => {
    await db.pool.query(`DELETE FROM saved_investigations WHERE organization_id=$1`, [ORG]).catch(() => {});
    await db.pool.query(`DELETE FROM environmental_watchlists WHERE organization_id=$1`, [ORG]).catch(() => {});
  });

  it('DB is available (migration 0003 applied)', () => {
    expect(db.isAvailable()).toBe(true);
  });

  it('creates, lists (owner-scoped), reopens, updates and deletes an investigation', async () => {
    const n = wf.normalizeInvestigation({ title: 'W7 probe investigation', location_label: 'Cairo lab', device_id: 'ESP32-Cairo-001', variable: 'pm25', period_start: '2026-01-01', period_end: '2026-01-07', notes: 'probe' });
    const row = await wf.createInvestigation(ORG, OWNER, n.value);
    invId = row.id;
    expect(row.title).toBe('W7 probe investigation');
    const mine = await wf.listInvestigations(ORG, OWNER);
    expect(mine.some(r => r.id === invId)).toBe(true);
    const others = await wf.listInvestigations(ORG, 'someone-else');
    expect(others.some(r => r.id === invId)).toBe(false);
    const reopened = await wf.getInvestigation(invId, ORG, OWNER);
    expect(reopened.variable).toBe('pm25');
    const upd = await wf.updateInvestigation(invId, ORG, OWNER, { ...n.value, status: 'closed', notes: 'done' });
    expect(upd.status).toBe('closed');
    expect(await wf.deleteInvestigation(invId, ORG, OWNER)).toBe(true);
    expect(await wf.getInvestigation(invId, ORG, OWNER)).toBeNull();
  }, 15000);

  it('creates a watchlist, adds location/station/variable items, lists and deletes it', async () => {
    const w = await wf.createWatchlist(ORG, OWNER, { name: 'W7 probe watch', description: 'probe' });
    watchId = w.id;
    const it1 = await wf.addWatchlistItem(watchId, ORG, { item_type: 'device', item_ref: 'ESP32-Cairo-001', label: 'Cairo ESP32', metadata: {} });
    expect(it1.item_type).toBe('device');
    await wf.addWatchlistItem(watchId, ORG, { item_type: 'variable', item_ref: 'pm25', label: 'PM2.5', metadata: {} });
    await wf.addWatchlistItem(watchId, ORG, { item_type: 'location', item_ref: 'Cairo', label: 'Cairo', metadata: {} });
    const lists = await wf.listWatchlists(ORG, OWNER);
    const found = lists.find(x => x.id === watchId);
    expect(found.items.length).toBe(3);
    expect(await wf.deleteWatchlist(watchId, ORG, OWNER)).toBe(true);
    const after = await wf.listWatchlists(ORG, OWNER);
    expect(after.some(x => x.id === watchId)).toBe(false);
  }, 15000);
});
