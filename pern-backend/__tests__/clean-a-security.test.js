/**
 * Subagent A security suite: refresh-token lifecycle + tenant isolation
 * contract.
 *
 * Refresh state lives in the `sessions` table (see middleware/auth-sessions),
 * so the tests substitute `sessionStore` method-by-method and never touch a
 * real database. db.query itself is a tripwire: any unmocked path fails loudly.
 */
const request = require('supertest');
const express = require('express');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');

const { _JWT_SECRET: JWT_SECRET, authenticateToken } = require('../auth');
const db = require('../db');
const authRouter = require('../routes/auth');
const authSessions = require('../middleware/auth-sessions');
const { resolveTenant, resolveOrgScope } = require('../middleware/tenant');

const store = authSessions.sessionStore;

const FAMILY = 'a'.repeat(24);
const sid = (generation) => `${FAMILY}.${generation}`;

let passwordHash;

function makeAuthApp() {
  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.use('/api/auth', authRouter);
  return app;
}

function refreshTokenFor(payload, options = { expiresIn: '30d' }) {
  return jwt.sign({ sub: 'user-1', type: 'refresh', ...payload }, JWT_SECRET, options);
}

function refreshCookieFrom(res) {
  const raw = (res.headers['set-cookie'] || []).find((c) => c.startsWith('pern_refresh_token='));
  if (!raw) return null;
  const value = raw.split(';')[0].slice('pern_refresh_token='.length);
  return value || null;
}

function refreshCookieCleared(res) {
  const raw = (res.headers['set-cookie'] || []).find((c) => c.startsWith('pern_refresh_token='));
  if (!raw) return false;
  return raw.startsWith('pern_refresh_token=;') || /Expires=Thu, 01 Jan 1970/.test(raw);
}

beforeAll(async () => {
  passwordHash = await bcrypt.hash('testpassword123', 4);
});

beforeEach(() => {
  vi.restoreAllMocks();
  // Session store: all methods safe by default, overridden per test.
  for (const method of ['get', 'claim', 'insert', 'unrevoke', 'revoke', 'revokeFamily', 'revokeAll', 'pruneFamily']) {
    vi.spyOn(store, method).mockResolvedValue(method === 'get' || method === 'claim' ? null : undefined);
  }
  vi.spyOn(db, 'query').mockRejectedValue(new Error('unexpected db.query in security tests'));
  vi.spyOn(db, 'createSession').mockResolvedValue({});
  vi.spyOn(db, 'getUser').mockResolvedValue({
    id: 'user-1', email: 'u@example.com', name: 'U', role: 'viewer', organization_id: 'org-a',
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Refresh-token lifecycle
// ---------------------------------------------------------------------------
describe('refresh-token lifecycle', () => {
  it('login binds the refresh cookie and access token to a persisted session', async () => {
    vi.spyOn(db, 'getUserByEmail').mockResolvedValue({
      id: 'user-1', email: 'u@example.com', name: 'U', role: 'viewer',
      password_hash: passwordHash, email_verified: true, two_factor_enabled: false,
      organization_id: 'org-a',
    });
    vi.spyOn(db, 'updateUserLastLogin').mockResolvedValue({});

    const res = await request(makeAuthApp())
      .post('/api/auth/login')
      .send({ email: 'u@example.com', password: 'testpassword123' });

    expect(res.status).toBe(200);
    const sessionId = jwt.decode(refreshCookieFrom(res)).sid;
    expect(sessionId).toMatch(/^[0-9a-f]{24}\.1$/);
    expect(db.createSession).toHaveBeenCalledWith(expect.objectContaining({
      id: sessionId, user_id: 'user-1',
    }));
    const access = jwt.decode(res.body.accessToken);
    expect(access.sid).toBe(sessionId);
    expect(access.type).toBeUndefined();
  });

  it('rotates a stateful refresh token to the next generation', async () => {
    store.claim.mockResolvedValue({ id: sid(1), user_id: 'user-1' });

    const res = await request(makeAuthApp())
      .post('/api/auth/refresh')
      .set('Cookie', [`pern_refresh_token=${refreshTokenFor({ sid: sid(1) })}`]);

    expect(res.status).toBe(200);
    expect(store.claim).toHaveBeenCalledWith(sid(1));
    expect(store.insert).toHaveBeenCalledWith(expect.objectContaining({
      id: sid(2), userId: 'user-1',
    }));
    expect(store.pruneFamily).toHaveBeenCalledWith(FAMILY, sid(1));
    expect(jwt.decode(refreshCookieFrom(res)).sid).toBe(sid(2));
    expect(jwt.decode(refreshCookieFrom(res)).type).toBe('refresh');
    expect(jwt.decode(res.body.accessToken).sid).toBe(sid(2));
  });

  it('detects reuse of an already-rotated token and revokes the whole family', async () => {
    store.claim.mockResolvedValue(null);
    store.get.mockResolvedValue({
      id: sid(1), user_id: 'user-1', revoked: true,
      last_active_at: new Date(Date.now() - 60_000),
    });

    const res = await request(makeAuthApp())
      .post('/api/auth/refresh')
      .set('Cookie', [`pern_refresh_token=${refreshTokenFor({ sid: sid(1) })}`]);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_REUSE');
    expect(store.revokeFamily).toHaveBeenCalledWith(FAMILY);
    expect(store.insert).not.toHaveBeenCalled();
    expect(refreshCookieCleared(res)).toBe(true);
  });

  it('does not destroy the family for a replay within the race grace window', async () => {
    store.claim.mockResolvedValue(null);
    store.get.mockResolvedValue({
      id: sid(1), user_id: 'user-1', revoked: true, last_active_at: new Date(),
    });

    const res = await request(makeAuthApp())
      .post('/api/auth/refresh')
      .set('Cookie', [`pern_refresh_token=${refreshTokenFor({ sid: sid(1) })}`]);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('REFRESH_RACE');
    expect(store.revokeFamily).not.toHaveBeenCalled();
    expect(refreshCookieCleared(res)).toBe(false);
  });

  it('rejects a refresh token whose session row is unknown', async () => {
    store.claim.mockResolvedValue(null);
    store.get.mockResolvedValue(null);

    const res = await request(makeAuthApp())
      .post('/api/auth/refresh')
      .set('Cookie', [`pern_refresh_token=${refreshTokenFor({ sid: sid(1) })}`]);

    expect(res.status).toBe(401);
    expect(store.revokeFamily).not.toHaveBeenCalled();
    expect(refreshCookieCleared(res)).toBe(true);
  });

  it('fails closed with 503 when the session store is unavailable', async () => {
    store.claim.mockRejectedValue(new Error('db down'));

    const res = await request(makeAuthApp())
      .post('/api/auth/refresh')
      .set('Cookie', [`pern_refresh_token=${refreshTokenFor({ sid: sid(1) })}`]);

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SESSION_STORE_UNAVAILABLE');
    expect(store.insert).not.toHaveBeenCalled();
    expect(refreshCookieCleared(res)).toBe(false);
  });

  it('upgrades a legacy token without a session id to a stateful session', async () => {
    const res = await request(makeAuthApp())
      .post('/api/auth/refresh')
      .set('Cookie', [`pern_refresh_token=${refreshTokenFor({})}`]);

    expect(res.status).toBe(200);
    expect(db.createSession).toHaveBeenCalled();
    expect(jwt.decode(refreshCookieFrom(res)).sid).toMatch(/^[0-9a-f]{24}\.1$/);
    expect(jwt.decode(res.body.accessToken).sub).toBe('user-1');
  });

  it('rejects an access token presented in the refresh cookie', async () => {
    const accessToken = jwt.sign({ sub: 'user-1', sid: sid(1) }, JWT_SECRET, { expiresIn: '15m' });

    const res = await request(makeAuthApp())
      .post('/api/auth/refresh')
      .set('Cookie', [`pern_refresh_token=${accessToken}`]);

    expect(res.status).toBe(401);
    expect(store.claim).not.toHaveBeenCalled();
    expect(refreshCookieCleared(res)).toBe(true);
  });

  it('rejects an expired refresh token and clears the cookie', async () => {
    const expired = refreshTokenFor({ sid: sid(1) }, { expiresIn: -10 });

    const res = await request(makeAuthApp())
      .post('/api/auth/refresh')
      .set('Cookie', [`pern_refresh_token=${expired}`]);

    expect(res.status).toBe(401);
    expect(store.claim).not.toHaveBeenCalled();
    expect(refreshCookieCleared(res)).toBe(true);
  });

  it('keeps token-type separation: a refresh token is not an API credential', async () => {
    const app = express();
    app.get('/whoami', authenticateToken, (req, res) => res.json({ sub: req.user.sub }));
    const token = refreshTokenFor({ sid: sid(1) });

    const res = await request(app).get('/whoami').set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(401);
  });

  it('logout revokes only the current session', async () => {
    const accessToken = jwt.sign({ sub: 'user-1', sid: sid(1) }, JWT_SECRET, { expiresIn: '15m' });

    const res = await request(makeAuthApp())
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(res.status).toBe(200);
    expect(store.revoke).toHaveBeenCalledWith(sid(1));
    expect(store.revokeAll).not.toHaveBeenCalled();
    expect(refreshCookieCleared(res)).toBe(true);
  });

  it('logout keeps legacy revoke-all semantics for tokens without a session id', async () => {
    const accessToken = jwt.sign({ sub: 'user-1' }, JWT_SECRET, { expiresIn: '15m' });

    const res = await request(makeAuthApp())
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(res.status).toBe(200);
    expect(store.revokeAll).toHaveBeenCalledWith('user-1');
  });

  it('logout-all revokes every session of the caller', async () => {
    const accessToken = jwt.sign({ sub: 'user-1', sid: sid(1) }, JWT_SECRET, { expiresIn: '15m' });

    const res = await request(makeAuthApp())
      .post('/api/auth/logout-all')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(res.status).toBe(200);
    expect(store.revokeAll).toHaveBeenCalledWith('user-1');
    expect(refreshCookieCleared(res)).toBe(true);
  });

  it('logout-all reports 503 instead of pretending success when the store fails', async () => {
    store.revokeAll.mockRejectedValue(new Error('db down'));
    const accessToken = jwt.sign({ sub: 'user-1', sid: sid(1) }, JWT_SECRET, { expiresIn: '15m' });

    const res = await request(makeAuthApp())
      .post('/api/auth/logout-all')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(res.status).toBe(503);
  });

  it('logout-all requires an access token (refresh token rejected)', async () => {
    const res = await request(makeAuthApp())
      .post('/api/auth/logout-all')
      .set('Authorization', `Bearer ${refreshTokenFor({ sid: sid(1) })}`);

    expect(res.status).toBe(401);
    expect(store.revokeAll).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Tenant isolation contract
// ---------------------------------------------------------------------------
describe('tenant isolation contract (resolveOrgScope)', () => {
  it('never trusts X-Organization-Id alone (no identity)', () => {
    const scope = resolveOrgScope({ headers: { 'x-organization-id': 'org-evil' } });
    expect(scope.orgId).toBeNull();
    expect(scope.headerTrusted).toBe(false);
    expect(scope.source).toBe('none');
  });

  it('does not use the header in non-enforcing mode either', () => {
    const previous = process.env.ENFORCE_AUTH;
    process.env.ENFORCE_AUTH = 'false';
    try {
      const scope = resolveOrgScope({ user: { role: 'viewer' }, headers: { 'x-organization-id': 'org-evil' } });
      expect(scope.orgId).toBe('default');
      expect(scope.source).toBe('dev-default');
      expect(scope.headerTrusted).toBe(false);
    } finally {
      process.env.ENFORCE_AUTH = previous;
    }
  });

  it('ignores a conflicting header for non-admin identities', () => {
    const scope = resolveOrgScope({
      user: { role: 'viewer', organization_id: 'org-real' },
      headers: { 'x-organization-id': 'org-evil' },
    });
    expect(scope.orgId).toBe('org-real');
    expect(scope.source).toBe('jwt');
    expect(scope.headerTrusted).toBe(false);
  });

  it('accepts a header that agrees with the JWT organization', () => {
    const scope = resolveOrgScope({
      user: { role: 'viewer', organization_id: 'org-a' },
      headers: { 'x-organization-id': 'org-a' },
    });
    expect(scope.orgId).toBe('org-a');
    expect(scope.source).toBe('jwt-header-agree');
    expect(scope.headerTrusted).toBe(true);
  });

  it('reads the camelCase organizationId claim and the X-Org-Id alias', () => {
    const scope = resolveOrgScope({
      user: { role: 'viewer', organizationId: 'org-c' },
      headers: { 'x-org-id': 'org-c' },
    });
    expect(scope.orgId).toBe('org-c');
    expect(scope.jwtOrgId).toBe('org-c');
  });

  it('lets admins select an organization explicitly', () => {
    const scope = resolveOrgScope({
      user: { role: 'admin', organization_id: 'org-a' },
      headers: { 'x-organization-id': 'org-b' },
    });
    expect(scope.orgId).toBe('org-b');
    expect(scope.source).toBe('admin-header');
    expect(scope.headerTrusted).toBe(true);
  });

  it('lets the demo identity select an organization', () => {
    const scope = resolveOrgScope({
      user: { role: 'supervisor', demo: true },
      headers: { 'x-organization-id': 'demo-org' },
    });
    expect(scope.orgId).toBe('demo-org');
    expect(scope.source).toBe('demo-header');
  });

  it('returns a frozen scope object', () => {
    const scope = resolveOrgScope({ user: { role: 'viewer', organization_id: 'org-a' } });
    expect(Object.isFrozen(scope)).toBe(true);
  });

  it('resolveTenant stores the scope and rejects a header-only request in enforcing mode', async () => {
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const next = vi.fn();
    const req = { user: { role: 'viewer' }, headers: { 'x-organization-id': 'org-evil' } };

    resolveTenant(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
    expect(req.orgId).toBeUndefined();
    expect(req.orgScope.orgId).toBeNull();
  });

  it('resolveTenant sets req.orgId from the JWT organization', () => {
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const next = vi.fn();
    const req = { user: { role: 'viewer', organization_id: 'org-a' }, headers: {} };

    resolveTenant(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(req.orgId).toBe('org-a');
    expect(req.orgScope.source).toBe('jwt');
  });
});
