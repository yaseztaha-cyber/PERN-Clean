/**
 * Backend stability & foundation regressions.
 *
 * Covers concrete bugs fixed in this pass:
 *  - rate-limiter cleanup parsed maxRequests as the window, wiping live counters
 *  - auth limiters shared one per-IP bucket across every limiter instance
 *  - refresh / 2FA-pending JWTs were accepted as API access tokens
 *  - /api/auth/me and the 2FA management routes accepted non-access tokens
 *  - deleteVirtualSensor's unparenthesized OR bypassed organization scoping
 *  - device metadata saves wiped tags and dropped 0 latitude/longitude
 *  - organization owner changes were silently discarded on conflict
 *  - error handler wrote a second response after headers were sent
 *  - drifted-table archive kept schema-global constraint names
 */

const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');
const speakeasy = require('speakeasy');

const db = require('../db');
const { pool } = require('../models/connection');
const { _JWT_SECRET: JWT_SECRET, authenticateToken } = require('../auth');
const rateLimiter = require('../middleware/rate-limiter');
const { authRateLimiter } = require('../middleware/auth-rate-limiter');
const errorHandler = require('../middleware/error-handler');
const { sendError } = require('../middleware/error-handler');
const { createApiAuthGate } = require('../middleware/api-auth-gate');
const { resolveTenant } = require('../middleware/tenant');
const authRouter = require('../routes/auth');
const systemRouter = require('../routes/system');
const { version: PACKAGE_VERSION } = require('../package.json');

function makeRes() {
  return {
    headers: {},
    statusCode: 200,
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json: vi.fn(),
  };
}

// ---------------------------------------------------------------------------
// Rate limiter cleanup
// ---------------------------------------------------------------------------
describe('rate-limiter in-memory cleanup', () => {
  afterEach(() => rateLimiter.__resetInMemoryWindows());

  it('keeps live counters for the configured window (IPv6 key)', () => {
    const limiter = rateLimiter(60000, 2); // 2 requests / 60s
    const req = { ip: '::1' };
    const res = makeRes();
    const next = vi.fn();

    limiter(req, res, next);
    limiter(req, res, next);
    expect(next).toHaveBeenCalledTimes(2);

    // A cleanup tick at the same instant must not treat the 60s window as
    // 2ms (old bug: last key segment = maxRequests) and delete the bucket.
    rateLimiter.__cleanupInMemoryWindows(Date.now());

    limiter(req, res, next);
    expect(next).toHaveBeenCalledTimes(2);
    expect(res.statusCode).toBe(429);
  });

  it('does drop counters once the window has really elapsed', () => {
    const limiter = rateLimiter(60000, 1);
    const req = { ip: '10.0.0.7' };
    const res = makeRes();
    const next = vi.fn();

    limiter(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);

    rateLimiter.__cleanupInMemoryWindows(Date.now() + 120000);

    limiter(req, res, next);
    expect(next).toHaveBeenCalledTimes(2);
    expect(res.statusCode).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// Validation write-back
// ---------------------------------------------------------------------------
describe('validate middleware', () => {
  it('replaces a getter-only req.query (Express 5) with the parsed data', () => {
    const { validate, z } = require('../middleware/validate');
    const original = { page: '1' };
    const req = { body: {}, params: {} };
    Object.defineProperty(req, 'query', { get: () => original, configurable: true });
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const schema = z.object({ page: z.coerce.number() });

    validate(schema, 'query')(req, res, () => {});

    expect(req.query).toEqual({ page: 1 });
    expect(original).toEqual({ page: '1' }); // raw query untouched
  });
});

// ---------------------------------------------------------------------------
// Auth limiter isolation
// ---------------------------------------------------------------------------
describe('auth rate limiter isolation', () => {
  afterEach(() => require('../middleware/auth-rate-limiter').__resetAuthAttempts());

  it('does not share a bucket between two limiters with identical budgets', () => {
    const loginLimiter = authRateLimiter(2, 60000);
    const twoFaLimiter = authRateLimiter(2, 60000);
    const req = { ip: '10.1.2.3' };

    const loginRes = makeRes();
    const loginNext = vi.fn();
    loginLimiter(req, loginRes, loginNext);
    loginLimiter(req, loginRes, loginNext);
    loginLimiter(req, loginRes, loginNext); // third login is blocked
    expect(loginNext).toHaveBeenCalledTimes(2);
    expect(loginRes.statusCode).toBe(429);

    const twoFaRes = makeRes();
    const twoFaNext = vi.fn();
    twoFaLimiter(req, twoFaRes, twoFaNext);
    expect(twoFaNext).toHaveBeenCalledTimes(1);
    expect(twoFaRes.statusCode).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// Token-type confusion at the API gate
// ---------------------------------------------------------------------------
describe('api auth gate token types', () => {
  function buildApp() {
    const app = express();
    app.use('/api', createApiAuthGate(['/api/health']));
    app.get('/api/health', (req, res) => res.json({ ok: true }));
    app.get('/api/protected', (req, res) => res.json({ ok: true, sub: req.userId }));
    return app;
  }

  it('rejects a refresh token used as an access token', async () => {
    const token = jwt.sign({ sub: 'user-1', type: 'refresh' }, JWT_SECRET, { expiresIn: '30d' });
    const res = await request(buildApp()).get('/api/protected').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects a 2fa-pending token used as an access token', async () => {
    const token = jwt.sign({ sub: 'user-1', type: '2fa-pending' }, JWT_SECRET, { expiresIn: '5m' });
    const res = await request(buildApp()).get('/api/protected').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
  });

  it('still accepts a real access token and keeps the public probe open', async () => {
    const token = jwt.sign({ sub: 'user-1', role: 'viewer' }, JWT_SECRET, { expiresIn: '15m' });
    const app = buildApp();
    const ok = await request(app).get('/api/protected').set('Authorization', `Bearer ${token}`);
    expect(ok.status).toBe(200);
    expect(ok.body.sub).toBe('user-1');
    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// /me and 2FA management routes
// ---------------------------------------------------------------------------
describe('auth routes token types', () => {
  function buildAuthApp() {
    const app = express();
    app.use(cookieParser());
    app.use(express.json());
    app.use('/api/auth', authRouter);
    return app;
  }

  afterEach(() => vi.restoreAllMocks());

  it('/me rejects a refresh token instead of returning the user profile', async () => {
    vi.spyOn(db, 'getUser').mockResolvedValue({ id: 'user-1', email: 'u@example.com', role: 'admin' });
    const token = jwt.sign({ sub: 'user-1', type: 'refresh' }, JWT_SECRET, { expiresIn: '30d' });
    const res = await request(buildAuthApp()).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
    expect(db.getUser).not.toHaveBeenCalled();
  });

  it('/me keeps the demo fallback for an unverifiable token in demo mode', async () => {
    const previous = process.env.DEMO_MODE;
    process.env.DEMO_MODE = 'true';
    try {
      const res = await request(buildAuthApp())
        .get('/api/auth/me')
        .set('Authorization', 'Bearer demo-token');
      expect(res.status).toBe(200);
      expect(res.body.demo).toBe(true);
    } finally {
      process.env.DEMO_MODE = previous;
    }
  });

  it('2fa/setup refuses to overwrite the secret with a 2fa-pending token', async () => {
    vi.spyOn(db, 'getUser').mockResolvedValue({ id: 'user-1', email: 'u@example.com' });
    const setSecret = vi.spyOn(db, 'setTwoFactorSecret').mockResolvedValue();
    const pending = jwt.sign({ sub: 'user-1', type: '2fa-pending' }, JWT_SECRET, { expiresIn: '5m' });
    const res = await request(buildAuthApp())
      .post('/api/auth/2fa/setup')
      .set('Authorization', `Bearer ${pending}`);
    expect(res.status).toBe(401);
    expect(setSecret).not.toHaveBeenCalled();
  });

  it('2fa/setup still works with a real access token', async () => {
    vi.spyOn(db, 'getUser').mockResolvedValue({ id: 'user-1', email: 'u@example.com' });
    vi.spyOn(db, 'setTwoFactorSecret').mockResolvedValue();
    const access = jwt.sign({ sub: 'user-1', role: 'viewer' }, JWT_SECRET, { expiresIn: '15m' });
    const res = await request(buildAuthApp())
      .post('/api/auth/2fa/setup')
      .set('Authorization', `Bearer ${access}`);
    expect(res.status).toBe(200);
    expect(res.body.secret).toBeTruthy();
  });

  it('2fa/setup reports an invalid token as 401, not 500', async () => {
    const res = await request(buildAuthApp())
      .post('/api/auth/2fa/setup')
      .set('Authorization', 'Bearer not-a-jwt');
    expect(res.status).toBe(401);
  });

  it('/sessions rejects a refresh token', async () => {
    const getSessions = vi.spyOn(db, 'getSessionsByUser').mockResolvedValue([]);
    const token = jwt.sign({ sub: 'user-1', type: 'refresh' }, JWT_SECRET, { expiresIn: '30d' });
    const res = await request(buildAuthApp()).get('/api/auth/sessions').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
    expect(getSessions).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Model fixes
// ---------------------------------------------------------------------------
describe('model regressions', () => {
  afterEach(() => vi.restoreAllMocks());

  it('deleteVirtualSensor parenthesizes the OR so org scoping applies to both id planes', async () => {
    const spy = vi.spyOn(pool, 'query').mockResolvedValue({ rows: [] });
    await db.deleteVirtualSensor('42', { organizationId: 'org-a' });
    const [sql, params] = spy.mock.calls[0];
    expect(sql).toContain('(id::text = $1 OR source_id = $1)');
    expect(sql).toContain("COALESCE(organization_id, 'default') = $2");
    expect(params).toEqual(['42', 'org-a']);
  });

  function captureMetadataQueries() {
    const calls = [];
    vi.spyOn(pool, 'query').mockImplementation(async (sql, params) => {
      calls.push({ sql, params });
      if (/SELECT config, tags FROM device_metadata/.test(sql)) {
        return { rows: [{ config: { existing: true }, tags: ['alpha', 'beta'] }] };
      }
      return { rows: [] };
    });
    return calls;
  }

  it('upsertDeviceMetadata keeps tags when a calibration-only save omits them', async () => {
    const calls = captureMetadataQueries();
    await db.upsertDeviceMetadata({ device_id: 'dev-1', pm25: { offset: null, multiplier: 2 } });
    const insert = calls.find(c => c.sql.startsWith('INSERT INTO device_metadata'));
    expect(insert).toBeDefined();
    expect(insert.params[5]).toBe(JSON.stringify(['alpha', 'beta']));
    expect(JSON.parse(insert.params[6]).pm25).toEqual({ offset: 0, multiplier: 2 });
    expect(JSON.parse(insert.params[6]).existing).toBe(true);
  });

  it('upsertDeviceMetadata still replaces tags when they are supplied', async () => {
    const calls = captureMetadataQueries();
    await db.upsertDeviceMetadata({ device_id: 'dev-1', tags: ['gamma'] });
    const insert = calls.find(c => c.sql.startsWith('INSERT INTO device_metadata'));
    expect(insert.params[5]).toBe(JSON.stringify(['gamma']));
  });

  it('upsertDeviceMetadata persists 0 latitude/longitude', async () => {
    const calls = captureMetadataQueries();
    await db.upsertDeviceMetadata({ device_id: 'dev-1', location_lat: 0, location_lng: 0 });
    const insert = calls.find(c => c.sql.startsWith('INSERT INTO device_metadata'));
    expect(insert.params[2]).toBe(0);
    expect(insert.params[3]).toBe(0);
  });

  it('upsertOrganization persists owner changes on conflict', async () => {
    const spy = vi.spyOn(pool, 'query').mockResolvedValue({ rows: [] });
    await db.upsertOrganization({ id: 'org-1', name: 'Org', ownerId: 'owner-b', settings: { a: 1 } });
    const [sql, params] = spy.mock.calls[0];
    expect(sql).toMatch(/owner_id = COALESCE\(NULLIF\(EXCLUDED\.owner_id, ''\), organizations\.owner_id\)/);
    expect(params[3]).toBe('owner-b');
    expect(params[4]).toBe(JSON.stringify({ a: 1 }));
  });
});

// ---------------------------------------------------------------------------
// Error handling
// ---------------------------------------------------------------------------
describe('error handler after headers sent', () => {
  it('delegates to next instead of writing a second response', () => {
    const next = vi.fn();
    const err = new Error('stream broke');
    errorHandler(err, { path: '/api/stream' }, { headersSent: true }, next);
    expect(next).toHaveBeenCalledWith(err);
  });

  it('sendError is a no-op once headers were sent', () => {
    const res = { headersSent: true, status: vi.fn() };
    sendError(res, new Error('late failure'), 500);
    expect(res.status).not.toHaveBeenCalled();
  });

  it('still writes the canonical envelope before headers are sent', () => {
    const res = { headersSent: false, status: vi.fn().mockReturnThis(), json: vi.fn(), req: { path: '/x' } };
    sendError(res, Object.assign(new Error('bad input'), { code: 'BAD_REQUEST' }), 400);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json.mock.calls[0][0]).toMatchObject({
      success: false,
      error: { code: 'BAD_REQUEST', message: 'bad input' },
      path: '/x',
    });
  });
});

// ---------------------------------------------------------------------------
// Drift archive
// ---------------------------------------------------------------------------
describe('drift archive', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'models', 'connection.js'), 'latin1');

  it('moves the archived table out of public so schema-global names are freed', () => {
    expect(src).toMatch(/CREATE SCHEMA IF NOT EXISTS pern_legacy/);
    expect(src).toMatch(/ALTER TABLE \$\{archive\} SET SCHEMA pern_legacy/);
  });

  it('still renames (never drops) the drifted table', () => {
    expect(src).toMatch(/ALTER TABLE IF EXISTS \$\{check\.table\} RENAME TO \$\{archive\}/);
    expect(src).not.toMatch(/DROP\s+TABLE/i);
  });
});

// ---------------------------------------------------------------------------
// Root token-type enforcement (auth.js) + legitimate flows
// ---------------------------------------------------------------------------
describe('authenticateToken token types', () => {
  function buildApp() {
    const app = express();
    app.get('/whoami', authenticateToken, (req, res) => res.json({ sub: req.user.sub }));
    return app;
  }

  it('rejects a refresh token', async () => {
    const token = jwt.sign({ sub: 'u1', type: 'refresh' }, JWT_SECRET, { expiresIn: '30d' });
    const res = await request(buildApp()).get('/whoami').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
  });

  it('rejects a 2fa-pending token', async () => {
    const token = jwt.sign({ sub: 'u1', type: '2fa-pending' }, JWT_SECRET, { expiresIn: '5m' });
    const res = await request(buildApp()).get('/whoami').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
  });

  it('accepts an access token', async () => {
    const token = jwt.sign({ sub: 'u1', role: 'viewer' }, JWT_SECRET, { expiresIn: '15m' });
    const res = await request(buildApp()).get('/whoami').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.sub).toBe('u1');
  });
});

describe('legitimate step-token flows still work', () => {
  function buildAuthApp() {
    const app = express();
    app.use(cookieParser());
    app.use(express.json());
    app.use('/api/auth', authRouter);
    return app;
  }

  afterEach(() => vi.restoreAllMocks());

  it('/refresh still consumes a refresh token from its cookie', async () => {
    vi.spyOn(db, 'getUser').mockResolvedValue({
      id: 'u1', email: 'u@example.com', name: 'U', role: 'viewer', organization_id: 'default',
    });
    const refresh = jwt.sign({ sub: 'u1', type: 'refresh' }, JWT_SECRET, { expiresIn: '30d' });
    const res = await request(buildAuthApp())
      .post('/api/auth/refresh')
      .set('Cookie', [`pern_refresh_token=${refresh}`]);
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeTruthy();
  });

  it('/2fa/login still consumes a 2fa-pending token from the body', async () => {
    const secret = speakeasy.generateSecret({ length: 20 }).base32;
    const code = speakeasy.totp({ secret, encoding: 'base32' });
    vi.spyOn(db, 'getUser').mockResolvedValue({
      id: 'u1', email: 'u@example.com', name: 'U', role: 'viewer', organization_id: 'default',
    });
    vi.spyOn(db, 'getTwoFactorSecret').mockResolvedValue({ two_factor_secret: secret, two_factor_enabled: true });
    vi.spyOn(db, 'updateUserLastLogin').mockResolvedValue({});
    const temp = jwt.sign({ sub: 'u1', type: '2fa-pending' }, JWT_SECRET, { expiresIn: '5m' });
    const res = await request(buildAuthApp()).post('/api/auth/2fa/login').send({ tempToken: temp, code });
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Tenant header trust policy
// ---------------------------------------------------------------------------
describe('tenant resolution policy', () => {
  function run(req) {
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const next = vi.fn();
    resolveTenant(req, res, next);
    return { res, next };
  }

  it('prefers the JWT org over a conflicting header (viewer)', () => {
    const req = { user: { role: 'viewer', organization_id: 'org-real' }, headers: { 'x-organization-id': 'org-evil' } };
    const { next } = run(req);
    expect(next).toHaveBeenCalled();
    expect(req.orgId).toBe('org-real');
  });

  it('ignores the header when the caller has no JWT org and is not admin', () => {
    // ENFORCE_AUTH=true (setup.js): no trusted org -> 403, header not used.
    const req = { user: { role: 'viewer' }, headers: { 'x-organization-id': 'org-evil' } };
    const { res, next } = run(req);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
    expect(req.orgId).toBeUndefined();
  });

  it('honors the header for admins', () => {
    const req = { user: { role: 'admin', organization_id: 'org-a' }, headers: { 'x-organization-id': 'org-b' } };
    run(req);
    expect(req.orgId).toBe('org-b');
  });

  it('keeps demo identity able to select its org', () => {
    const req = { user: { role: 'supervisor', demo: true }, headers: { 'x-organization-id': 'demo-org' } };
    run(req);
    expect(req.orgId).toBe('demo-org');
  });

  it('accepts a header consistent with the JWT org', () => {
    const req = { user: { role: 'viewer', organization_id: 'org-a' }, headers: { 'x-organization-id': 'org-a' } };
    run(req);
    expect(req.orgId).toBe('org-a');
  });

  it('falls back to the default org in non-enforcing mode', () => {
    const previous = process.env.ENFORCE_AUTH;
    process.env.ENFORCE_AUTH = 'false';
    try {
      const req = { user: { role: 'viewer' }, headers: { 'x-organization-id': 'org-evil' } };
      run(req);
      expect(req.orgId).toBe('default');
    } finally {
      process.env.ENFORCE_AUTH = previous;
    }
  });
});

// ---------------------------------------------------------------------------
// Version single source of truth + server hardening
// ---------------------------------------------------------------------------
describe('version and server hardening', () => {
  it('/api/health reports the package.json version', async () => {
    const app = express();
    app.set('sensorReadings', []);
    app.set('transportStats', { http: {}, mqtt: {}, ws: {}, adapter: {} });
    app.set('mqttClient', null);
    app.use(systemRouter);
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(PACKAGE_VERSION);
  });

  const serverSrc = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');

  it('authenticates /api-docs', () => {
    expect(serverSrc).toMatch(/app\.use\('\/api-docs', authenticateToken/);
  });

  it('authenticates /metrics before mounting the system router', () => {
    const metricsIdx = serverSrc.indexOf("app.use('/metrics', authenticateToken)");
    const systemIdx = serverSrc.indexOf("app.use(require('./routes/system'))");
    expect(metricsIdx).toBeGreaterThan(-1);
    expect(systemIdx).toBeGreaterThan(-1);
    expect(metricsIdx).toBeLessThan(systemIdx);
  });

  it('exits instead of staying alive after a failed listen', () => {
    expect(serverSrc).toMatch(/err\.syscall === 'listen'[\s\S]{0,200}process\.exit\(1\)/);
  });

  it('handles SIGBREAK for graceful shutdown on Windows', () => {
    expect(serverSrc).toContain("process.on('SIGBREAK'");
  });
});
