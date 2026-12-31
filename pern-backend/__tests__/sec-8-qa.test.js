/**
 * Subagent 8 (Security/QA) independent contracts for the clean backend.
 *
 * Scope of this file:
 *   1. Access-token revocation denylist (auth.js + middleware/auth-sessions):
 *      explicit revocations (logout, logout-all, refresh reuse) refuse
 *      already-issued access tokens before their natural expiry.
 *   2. Refresh-token rotation invariants, exercised directly against
 *      rotateRefreshToken with a substituted session store (no database).
 *   3. Cross-tenant denial at the route level (devices, automation rules) and
 *      the header-spoofing contract of the tenant resolver.
 *   4. Agriculture tenant scoping: scoped reads, server-stamped owner_org,
 *      foreign id takeover denial and queue enqueue denial.
 *   5. Field-sensors tenant scoping (inventory, assignments, readings, assign).
 *   6. Export CSV tenant scoping.
 *   7. Satellite processing queue tenant scoping (claim/list/stats/drain).
 *
 * No real database, MQTT broker or network connection is used.
 */
const request = require('supertest');
const express = require('express');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');

const auth = require('../auth');
const db = require('../db');
const conn = require('../models/connection');
const authSessions = require('../middleware/auth-sessions');
const { resolveOrgScope } = require('../middleware/tenant');
const authRouter = require('../routes/auth');
const devicesRouter = require('../routes/devices');
const automationRouter = require('../routes/automation-rules');
const agricultureRouter = require('../routes/agriculture');
const fieldSensorsRouter = require('../routes/field-sensors');
const exportRouter = require('../routes/export');
const agriQueue = require('../services/agri-processing-queue');

const JWT_SECRET = auth._JWT_SECRET;
const store = authSessions.sessionStore;
const FAMILY = 'b'.repeat(24);
const sid = (generation) => `${FAMILY}.${generation}`;

function accessToken(payload, options = { expiresIn: '15m' }) {
  return jwt.sign({ sub: 'user-1', ...payload }, JWT_SECRET, options);
}

function refreshToken(payload, options = { expiresIn: '30d' }) {
  return jwt.sign({ sub: 'user-1', type: 'refresh', ...payload }, JWT_SECRET, options);
}

function makeAuthApp() {
  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.use('/api/auth', authRouter);
  return app;
}

function makeRouterApp(router, mount, { orgId = 'org-a', role = 'admin' } = {}) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.user = { sub: 'user-a', role, organization_id: orgId };
    req.userId = 'user-a';
    req.orgId = orgId;
    next();
  });
  app.use(mount, router);
  return app;
}

function protectedApp() {
  const app = express();
  app.get('/protected', auth.authenticateToken, (req, res) => res.json({ sub: req.user.sub }));
  return app;
}

// ---------------------------------------------------------------------------
// 1. Access-token revocation denylist
// ---------------------------------------------------------------------------
describe('access-token revocation denylist', () => {
  beforeEach(() => auth._resetAccessDenylist());
  afterEach(() => auth._resetAccessDenylist());

  it('accepts a valid access token before any revocation', async () => {
    const res = await request(protectedApp())
      .get('/protected')
      .set('Authorization', `Bearer ${accessToken({ sid: sid(1) })}`);
    expect(res.status).toBe(200);
  });

  it('rejects an access token whose session was revoked (logout)', async () => {
    const token = accessToken({ sid: sid(1) });
    auth.noteAccessTokenRevoked({ sessionId: sid(1) });
    const res = await request(protectedApp())
      .get('/protected')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
  });

  it('rejects every generation of a family revoked by reuse detection', async () => {
    auth.noteAccessTokenRevoked({ family: FAMILY });
    for (const generation of [1, 2, 3]) {
      const res = await request(protectedApp())
        .get('/protected')
        .set('Authorization', `Bearer ${accessToken({ sid: sid(generation) })}`);
      expect(res.status, `generation ${generation}`).toBe(401);
    }
  });

  it('leaves other sessions and other users untouched', async () => {
    auth.noteAccessTokenRevoked({ sessionId: sid(1) });
    const other = 'c'.repeat(24) + '.1';
    const res1 = await request(protectedApp())
      .get('/protected')
      .set('Authorization', `Bearer ${accessToken({ sid: other })}`);
    const res2 = await request(protectedApp())
      .get('/protected')
      .set('Authorization', `Bearer ${accessToken({ sub: 'user-2', sid: sid(1) })}`);
    // same sid, different user: the sid entry still denies it (sessions are
    // keyed by id; a token naming someone else's session is never valid).
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(401);
  });

  it('user-level revocation covers only tokens issued at/before it', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    auth.noteAccessTokenRevoked({ userId: 'user-1' });
    expect(auth.isAccessTokenRevoked({ sub: 'user-1', iat: nowSec - 60 })).toBe(true);
    expect(auth.isAccessTokenRevoked({ sub: 'user-1', iat: nowSec + 60 })).toBe(false);
    // A token without iat cannot be ordered against the revocation: deny.
    expect(auth.isAccessTokenRevoked({ sub: 'user-1' })).toBe(true);
  });

  it('entries expire after the configured TTL', () => {
    vi.useFakeTimers();
    try {
      auth.noteAccessTokenRevoked({ sessionId: sid(1) });
      expect(auth.isAccessTokenRevoked({ sid: sid(1) })).toBe(true);
      vi.advanceTimersByTime(auth.ACCESS_DENYLIST_TTL_MS + 1);
      expect(auth.isAccessTokenRevoked({ sid: sid(1) })).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('logout feeds the denylist for the revoked session', async () => {
    vi.restoreAllMocks();
    vi.spyOn(store, 'revoke').mockResolvedValue(undefined);
    const token = accessToken({ sid: sid(1) });

    const res = await request(makeAuthApp())
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(store.revoke).toHaveBeenCalledWith(sid(1));
    expect(auth.isAccessTokenRevoked(jwt.decode(token))).toBe(true);
  });

  it('logout-all feeds the user-level denylist entry', async () => {
    vi.restoreAllMocks();
    vi.spyOn(store, 'revokeAll').mockResolvedValue(undefined);
    const token = accessToken({ sid: sid(1) });

    const res = await request(makeAuthApp())
      .post('/api/auth/logout-all')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(auth.isAccessTokenRevoked(jwt.decode(token))).toBe(true);
  });

  it('refresh-token reuse detection feeds the family denylist', async () => {
    vi.restoreAllMocks();
    vi.spyOn(store, 'claim').mockResolvedValue(null);
    vi.spyOn(store, 'get').mockResolvedValue({
      id: sid(1),
      user_id: 'user-1',
      revoked: true,
      last_active_at: new Date(Date.now() - 60_000),
    });
    const revokeFamily = vi.spyOn(store, 'revokeFamily').mockResolvedValue(undefined);

    const res = await request(makeAuthApp())
      .post('/api/auth/refresh')
      .set('Cookie', [`pern_refresh_token=${refreshToken({ sid: sid(1) })}`]);

    expect(res.status).toBe(401);
    expect(revokeFamily).toHaveBeenCalledWith(FAMILY);
    expect(auth.isAccessTokenRevoked({ sid: sid(2) })).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 2. Refresh rotation invariants (direct, store substituted)
// ---------------------------------------------------------------------------
describe('refresh rotation invariants', () => {
  const STORE_METHODS = ['get', 'claim', 'insert', 'unrevoke', 'revoke', 'revokeFamily', 'revokeAll', 'pruneFamily'];

  beforeEach(() => {
    vi.restoreAllMocks();
    for (const method of STORE_METHODS) {
      vi.spyOn(store, method).mockResolvedValue(method === 'get' || method === 'claim' ? null : undefined);
    }
  });

  afterEach(() => vi.restoreAllMocks());

  it('rotates to the next generation and prunes older revoked rows', async () => {
    store.claim.mockResolvedValue({ id: sid(1), user_id: 'user-1' });

    const out = await authSessions.rotateRefreshToken(refreshToken({ sid: sid(1) }), { userAgent: 'ua', ip: '1.2.3.4' });

    expect(out.ok).toBe(true);
    expect(out.sessionId).toBe(sid(2));
    expect(store.claim).toHaveBeenCalledWith(sid(1));
    expect(store.insert).toHaveBeenCalledWith(expect.objectContaining({ id: sid(2), userId: 'user-1' }));
    expect(store.pruneFamily).toHaveBeenCalledWith(FAMILY, sid(1));
    expect(jwt.decode(out.refreshToken).sid).toBe(sid(2));
  });

  it('revokes the family when a rotated token is replayed after the grace window', async () => {
    store.claim.mockResolvedValue(null);
    store.get.mockResolvedValue({
      id: sid(1), user_id: 'user-1', revoked: true,
      last_active_at: new Date(Date.now() - authSessions.REUSE_GRACE_MS - 1000),
    });

    const out = await authSessions.rotateRefreshToken(refreshToken({ sid: sid(1) }));

    expect(out).toEqual({ ok: false, reason: 'reuse' });
    expect(store.revokeFamily).toHaveBeenCalledWith(FAMILY);
  });

  it('does not destroy the family for a replay inside the grace window', async () => {
    store.claim.mockResolvedValue(null);
    store.get.mockResolvedValue({ id: sid(1), user_id: 'user-1', revoked: true, last_active_at: new Date() });

    const out = await authSessions.rotateRefreshToken(refreshToken({ sid: sid(1) }));

    expect(out).toEqual({ ok: false, reason: 'reuse-recent' });
    expect(store.revokeFamily).not.toHaveBeenCalled();
  });

  it('reports an unknown session without revoking anything', async () => {
    store.claim.mockResolvedValue(null);
    store.get.mockResolvedValue(null);

    const out = await authSessions.rotateRefreshToken(refreshToken({ sid: sid(9) }));

    expect(out).toEqual({ ok: false, reason: 'unknown-session' });
    expect(store.revokeFamily).not.toHaveBeenCalled();
  });

  it('restores the claimed row when the follow-up write fails (store unavailable)', async () => {
    store.claim.mockResolvedValue({ id: sid(1), user_id: 'user-1' });
    store.insert.mockRejectedValue(new Error('db down'));

    const out = await authSessions.rotateRefreshToken(refreshToken({ sid: sid(1) }));

    expect(out).toEqual({ ok: false, reason: 'unavailable' });
    expect(store.unrevoke).toHaveBeenCalledWith(sid(1));
  });

  it('revokes the family when a token names another user\'s session', async () => {
    store.claim.mockResolvedValue({ id: sid(1), user_id: 'someone-else' });

    const out = await authSessions.rotateRefreshToken(refreshToken({ sid: sid(1) }));

    expect(out).toEqual({ ok: false, reason: 'reuse' });
    expect(store.revokeFamily).toHaveBeenCalledWith(FAMILY);
    expect(store.insert).not.toHaveBeenCalled();
  });

  it('never consumes an access token as a refresh token', async () => {
    const out = await authSessions.rotateRefreshToken(accessToken({ sid: sid(1) }));
    expect(out).toEqual({ ok: false, reason: 'invalid-type' });
    expect(store.claim).not.toHaveBeenCalled();
  });

  it('rejects an expired refresh token without touching the store', async () => {
    const out = await authSessions.rotateRefreshToken(refreshToken({ sid: sid(1) }, { expiresIn: -10 }));
    expect(out).toEqual({ ok: false, reason: 'expired' });
    expect(store.claim).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// 3. Cross-tenant denial
// ---------------------------------------------------------------------------
describe('cross-tenant denial', () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it('device list is scoped to the caller org (null scope only for admins)', async () => {
    const list = vi.spyOn(db, 'getDevices').mockResolvedValue([]);

    await request(makeRouterApp(devicesRouter, '/api/devices', { orgId: 'org-a', role: 'operator' })).get('/api/devices');
    expect(list).toHaveBeenLastCalledWith('org-a');

    await request(makeRouterApp(devicesRouter, '/api/devices', { orgId: 'org-a', role: 'admin' })).get('/api/devices');
    expect(list).toHaveBeenLastCalledWith(null);
  });

  it('a foreign device cannot be updated and is reported as 404', async () => {
    vi.spyOn(db, 'getDevice').mockResolvedValue({ id: 'dev-b', organization_id: 'org-b' });
    const upsert = vi.spyOn(db, 'upsertDevice').mockResolvedValue({});

    const res = await request(makeRouterApp(devicesRouter, '/api/devices', { orgId: 'org-a', role: 'operator' }))
      .put('/api/devices/dev-b')
      .send({ name: 'pwned' });

    expect(res.status).toBe(404);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('a same-org device update keeps the stored owner', async () => {
    vi.spyOn(db, 'getDevice').mockResolvedValue({ id: 'dev-a', organization_id: 'org-a' });
    const upsert = vi.spyOn(db, 'upsertDevice').mockResolvedValue({});

    const res = await request(makeRouterApp(devicesRouter, '/api/devices', { orgId: 'org-a', role: 'operator' }))
      .put('/api/devices/dev-a')
      .send({ name: 'renamed' });

    expect(res.status).toBe(200);
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ id: 'dev-a', organization_id: 'org-a' }));
  });

  it('an automation rule owned by another org cannot be overwritten by id', async () => {
    vi.spyOn(db, 'getAutomationRule').mockResolvedValue({ id: 'r1', organization_id: 'org-b' });
    const save = vi.spyOn(db, 'saveAutomationRule').mockResolvedValue({});

    const res = await request(makeRouterApp(automationRouter, '/api/automation', { orgId: 'org-a', role: 'supervisor' }))
      .post('/api/automation/rules')
      .send({ id: 'r1', name: 'overwritten', sensor: 'pm25', operator: '>', threshold: 1 });

    expect(res.status).toBe(404);
    expect(save).not.toHaveBeenCalled();
  });

  it('an automation rule from another org cannot be deleted by a non-admin', async () => {
    vi.spyOn(db, 'getAutomationRule').mockResolvedValue({ id: 'r1', organization_id: 'org-b' });
    const del = vi.spyOn(db, 'deleteAutomationRule').mockResolvedValue({});

    const res = await request(makeRouterApp(automationRouter, '/api/automation', { orgId: 'org-a', role: 'supervisor' }))
      .delete('/api/automation/rules/r1');

    expect(res.status).toBe(403);
    expect(del).not.toHaveBeenCalled();
  });

  it('a spoofed X-Organization-Id never changes the tenant of a viewer', () => {
    const scope = resolveOrgScope({
      user: { role: 'viewer', organization_id: 'org-a' },
      headers: { 'x-organization-id': 'org-b' },
    });
    expect(scope.orgId).toBe('org-a');
    expect(scope.headerTrusted).toBe(false);
    expect(scope.source).toBe('jwt');
  });

  it('a tenant header without any verified identity resolves to nothing in enforcing mode', () => {
    const previous = process.env.ENFORCE_AUTH;
    process.env.ENFORCE_AUTH = 'true';
    try {
      const scope = resolveOrgScope({ headers: { 'x-org-id': 'org-b' } });
      expect(scope.orgId).toBeNull();
      expect(scope.headerTrusted).toBe(false);
    } finally {
      process.env.ENFORCE_AUTH = previous;
    }
  });
});

// ---------------------------------------------------------------------------
// 4. Agriculture tenant scoping (reads, creates, queue)
// ---------------------------------------------------------------------------
const POLYGON = {
  type: 'Polygon',
  coordinates: [[[31, 30], [31, 31], [32, 31], [32, 30], [31, 30]]],
};

describe('agriculture tenant scoping', () => {
  afterEach(() => vi.restoreAllMocks());

  const agriApp = (orgId = 'org-a', role = 'viewer') =>
    makeRouterApp(agricultureRouter, '/api/agriculture', { orgId, role });

  it('farm and field lists are scoped to the caller org', async () => {
    const query = vi.spyOn(conn.pool, 'query').mockResolvedValue({ rows: [] });

    await request(agriApp('org-a')).get('/api/agriculture/farms');
    expect(query.mock.calls.at(-1)[0]).toMatch(/COALESCE\(owner_org, 'default'\) = \$1/);
    expect(query.mock.calls.at(-1)[1]).toEqual(['org-a']);

    await request(agriApp('org-a')).get('/api/agriculture/fields');
    expect(query.mock.calls.at(-1)[0]).toMatch(/COALESCE\(f\.owner_org, 'default'\) = \$1/);
    expect(query.mock.calls.at(-1)[1]).toEqual(['org-a']);
  });

  it('admin list scope is global (no org filter)', async () => {
    const query = vi.spyOn(conn.pool, 'query').mockResolvedValue({ rows: [] });
    await request(agriApp('org-a', 'admin')).get('/api/agriculture/farms');
    expect(query.mock.calls.at(-1)[1]).toEqual([null]);
  });

  it('a foreign field detail is denied for a non-member', async () => {
    vi.spyOn(conn.pool, 'query').mockResolvedValue({ rows: [{ id: 'f-b', owner_org: 'org-b' }] });
    vi.spyOn(db, 'isOrganizationMember').mockResolvedValue(false);

    const res = await request(agriApp('org-a')).get('/api/agriculture/fields/f-b');

    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/Access denied/);
  });

  it('a member of the owning org can read the field detail', async () => {
    vi.spyOn(conn.pool, 'query').mockResolvedValue({ rows: [{ id: 'f-a', owner_org: 'org-a' }] });
    vi.spyOn(db, 'isOrganizationMember').mockResolvedValue(true);

    const res = await request(agriApp('org-a')).get('/api/agriculture/fields/f-a');

    expect(res.status).toBe(200);
  });

  it('farm create stamps the server org and ignores body owner_org', async () => {
    const calls = [];
    vi.spyOn(conn.pool, 'query').mockImplementation(async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [] };
    });

    const res = await request(agriApp('org-a')).post('/api/agriculture/farms')
      .send({ id: 'farm-1', name: 'Farm', owner_org: 'org-b' });

    expect(res.status).toBe(200);
    const insert = calls.find((c) => c.sql.includes('INSERT INTO agri_farms'));
    expect(insert.params).toEqual(['farm-1', 'Farm', 'org-a', '']);
    expect(JSON.stringify(insert.params)).not.toContain('org-b');
  });

  it('farm upsert cannot hijack another org farm', async () => {
    const query = vi.spyOn(conn.pool, 'query').mockImplementation(async (sql) =>
      (sql.includes('SELECT owner_org FROM agri_farms') ? { rows: [{ owner_org: 'org-b' }] } : { rows: [] }));

    const res = await request(agriApp('org-a')).post('/api/agriculture/farms')
      .send({ id: 'farm-b', name: 'Hijack' });

    expect(res.status).toBe(404);
    expect(query.mock.calls.some((c) => String(c[0]).includes('INSERT INTO agri_farms'))).toBe(false);
  });

  it('field create stamps the server org even when the body claims another', async () => {
    const calls = [];
    vi.spyOn(conn.pool, 'query').mockImplementation(async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes('SELECT owner_org FROM agri_fields')) return { rows: [{ owner_org: 'org-a' }] };
      return { rows: [] };
    });

    const res = await request(agriApp('org-a')).post('/api/agriculture/fields')
      .send({ id: 'field-a', name: 'A', boundary_geojson: POLYGON, owner_org: 'org-b' });

    expect(res.status).toBe(200);
    const insert = calls.find((c) => c.sql.includes('INSERT INTO agri_fields'));
    expect(insert.params[10]).toBe('org-a');
    expect(JSON.stringify(insert.params)).not.toContain('org-b');
  });

  it('field create cannot overwrite another org field by id', async () => {
    const query = vi.spyOn(conn.pool, 'query').mockImplementation(async (sql) =>
      (sql.includes('SELECT owner_org FROM agri_fields') ? { rows: [{ owner_org: 'org-b' }] } : { rows: [] }));

    const res = await request(agriApp('org-a')).post('/api/agriculture/fields')
      .send({ id: 'field-b', name: 'B', boundary_geojson: POLYGON });

    expect(res.status).toBe(404);
    expect(query.mock.calls.some((c) => String(c[0]).includes('INSERT INTO agri_fields'))).toBe(false);
  });

  it('queue enqueue for a foreign field is denied', async () => {
    vi.spyOn(conn.pool, 'query').mockImplementation(async (sql) =>
      (sql.includes('SELECT owner_org FROM agri_fields') ? { rows: [{ owner_org: 'org-b' }] } : { rows: [] }));
    vi.spyOn(db, 'isOrganizationMember').mockResolvedValue(false);
    const enqueue = vi.spyOn(agriQueue, 'enqueueJob');

    const res = await request(agriApp('org-a'))
      .post('/api/agriculture/satellite/processing-jobs')
      .send({ fieldId: 'f-b', acquisitionId: 'acq-1' });

    expect(res.status).toBe(403);
    expect(enqueue).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// 5. Field-sensors tenant scoping
// ---------------------------------------------------------------------------
describe('field-sensors tenant scoping', () => {
  afterEach(() => vi.restoreAllMocks());

  const fsApp = (orgId = 'org-a', role = 'viewer') =>
    makeRouterApp(fieldSensorsRouter, '/api/field-sensors', { orgId, role });

  it('device inventory is scoped to the caller org', async () => {
    const query = vi.spyOn(conn.pool, 'query').mockResolvedValue({ rows: [] });
    await request(fsApp('org-a')).get('/api/field-sensors/devices');
    expect(query.mock.calls.at(-1)[0]).toMatch(/organization_id = \$1/);
    expect(query.mock.calls.at(-1)[1]).toEqual(['org-a']);
  });

  it('foreign field assignments are denied', async () => {
    vi.spyOn(conn.pool, 'query').mockImplementation(async (sql) =>
      (sql.includes('FROM agri_fields') ? { rows: [{ owner_org: 'org-b' }] } : { rows: [] }));

    const res = await request(fsApp('org-a')).get('/api/field-sensors/fields/f-b/devices');
    expect(res.status).toBe(404);
  });

  it('foreign device readings are denied', async () => {
    vi.spyOn(conn.pool, 'query').mockImplementation(async (sql) =>
      (sql.includes('FROM devices') ? { rows: [{ organization_id: 'org-b' }] } : { rows: [] }));

    const res = await request(fsApp('org-a')).get('/api/field-sensors/devices/dev-b/readings');
    expect(res.status).toBe(404);
  });

  it('assigning a device to a foreign field is denied and rolled back', async () => {
    const client = {
      query: vi.fn(async (sql) => {
        if (sql.includes('FROM agri_fields')) return { rows: [{ id: 'f-b', owner_org: 'org-b' }] };
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    vi.spyOn(conn.pool, 'connect').mockResolvedValue(client);

    const res = await request(fsApp('org-a'))
      .post('/api/field-sensors/fields/f-b/devices/dev-1/assign')
      .send({});

    expect(res.status).toBe(404);
    expect(client.query.mock.calls.some((c) => String(c[0]).includes('ROLLBACK'))).toBe(true);
    expect(client.query.mock.calls.some((c) => String(c[0]).includes('INSERT INTO agri_field_sensor_assignments'))).toBe(false);
    expect(client.release).toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// 6. Export CSV tenant scoping
// ---------------------------------------------------------------------------
describe('export CSV tenant scoping', () => {
  afterEach(() => vi.restoreAllMocks());

  const exportApp = (orgId = 'org-a', role = 'viewer') =>
    makeRouterApp(exportRouter, '/api/export', { orgId, role });

  it('readings export passes the caller org to the query', async () => {
    const get = vi.spyOn(db, 'getReadingsByDateRange').mockResolvedValue([
      { device_id: 'd1', created_at: new Date().toISOString(), sensors: { pm25: 1 } },
    ]);

    const res = await request(exportApp()).get('/api/export/readings/csv');

    expect(res.status).toBe(200);
    expect(get).toHaveBeenCalledWith(null, null, null, 500, 'org-a');
  });

  it('alert export passes the caller org to the query', async () => {
    const get = vi.spyOn(db, 'getAlertHistory').mockResolvedValue([
      { id: 1, triggered_at: '2026-01-01T00:00:00Z', device_id: 'd1', severity: 'warning', acknowledged: false },
    ]);

    const res = await request(exportApp()).get('/api/export/alerts/csv');

    expect(res.status).toBe(200);
    expect(get).toHaveBeenCalledWith(expect.objectContaining({ orgId: 'org-a' }));
  });

  it('admin exports are global', async () => {
    const get = vi.spyOn(db, 'getReadingsByDateRange').mockResolvedValue([
      { device_id: 'd1', created_at: new Date().toISOString(), sensors: {} },
    ]);
    await request(exportApp('org-a', 'admin')).get('/api/export/readings/csv');
    expect(get).toHaveBeenCalledWith(null, null, null, 500, null);
  });
});

// ---------------------------------------------------------------------------
// 7. Satellite processing queue tenant scoping
// ---------------------------------------------------------------------------
describe('satellite queue tenant scoping', () => {
  const fakePool = () => ({ query: vi.fn(async () => ({ rows: [] })) });

  it('claimNextJob filters by field owner when an org is given', async () => {
    const pool = fakePool();
    await agriQueue.claimNextJob(pool, { organizationId: 'org-a' });
    expect(pool.query.mock.calls[0][0]).toMatch(/owner_org/);
    expect(pool.query.mock.calls[0][1]).toEqual(['org-a']);
  });

  it('claimNextJob stays unfiltered for the system scheduler', async () => {
    const pool = fakePool();
    await agriQueue.claimNextJob(pool);
    expect(pool.query.mock.calls[0][0]).not.toMatch(/owner_org/);
  });

  it('listJobs with an org joins the field owner', async () => {
    const pool = fakePool();
    await agriQueue.listJobs(pool, { organizationId: 'org-a' });
    expect(pool.query.mock.calls[0][0]).toMatch(/JOIN agri_fields/);
    expect(pool.query.mock.calls[0][1]).toEqual(['org-a', 50]);
  });

  it('getQueueStats with an org joins the field owner', async () => {
    const pool = fakePool();
    await agriQueue.getQueueStats(pool, null, 'org-a');
    expect(pool.query.mock.calls[0][0]).toMatch(/JOIN agri_fields/);
    expect(pool.query.mock.calls[0][1]).toEqual(['org-a']);
  });

  it('processPendingJobs forwards the org filter to the claim', async () => {
    const pool = fakePool();
    const summary = await agriQueue.processPendingJobs(pool, { limit: 1, organizationId: 'org-a' });
    expect(summary.processed).toBe(0);
    expect(pool.query.mock.calls[0][0]).toMatch(/owner_org/);
    expect(pool.query.mock.calls[0][1]).toEqual(['org-a']);
  });
});
