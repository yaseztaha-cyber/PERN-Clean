/**
 * Authentication Middleware
 * Supports local JWT (primary) and Logto OIDC (fallback)
 * Production requires explicit configuration.
 */

const jwt = require('jsonwebtoken');
const logger = require('./utils/logger');
const { sendError } = require('./middleware/error-handler');

const crypto = require('crypto');

// Production validation: JWT_SECRET must be set in production
const _JWT_SECRET = (() => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      logger.error('[Auth] FATAL: JWT_SECRET required in production');
      process.exit(1);
    }
    return crypto.randomBytes(32).toString('hex');
  }
  if (secret.length < 32) {
    if (process.env.NODE_ENV === 'production') {
      logger.error('[Auth] FATAL: JWT_SECRET must be at least 32 characters in production');
      process.exit(1);
    }
    logger.warn('[Auth] JWT_SECRET should be at least 32 characters');
  }
  return secret;
})();

const isEnforceAuth = () => {
  const val = process.env.ENFORCE_AUTH;
  // Production MUST have ENFORCE_AUTH=true explicitly
  if (process.env.NODE_ENV === 'production') {
    if (val !== 'true') {
      logger.error('[Auth] FATAL: ENFORCE_AUTH must be explicitly set to "true" in production');
      process.exit(1);
    }
    return true;
  }
  // Development/test: default false unless explicitly true
  return val === 'true';
};
const ENFORCE_AUTH = isEnforceAuth;

/**
 * Explicit demo mode (F-01 remediation).
 *
 * Demo access is granted ONLY when ALL of the following hold:
 *   1. DEMO_MODE === 'true' (explicit opt-in via server environment — never
 *      inferred from a client constant, header, query param, or payload), AND
 *   2. NODE_ENV !== 'production', AND
 *   3. the request originates from loopback (verified local environment).
 *
 * The demo identity always carries `demo: true` so UIs must label it.
 */
const DEMO_USER = Object.freeze({ sub: 'demo-user', role: 'supervisor', demo: true });

function isDemoMode() {
  return process.env.DEMO_MODE === 'true' && process.env.NODE_ENV !== 'production';
}

/**
 * Fail-closed guard for process startup. Throws when demo mode is requested
 * in production. server.js converts this into a fatal exit; tests assert
 * the throw directly without exiting the test runner.
 */
function assertDemoConfigValid(env = process.env) {
  if (env.DEMO_MODE === 'true' && env.NODE_ENV === 'production') {
    throw new Error('[Demo] FATAL: DEMO_MODE must not be enabled in production');
  }
}

function isLoopbackIp(ip) {
  if (!ip || typeof ip !== 'string') return false;
  const normalized = ip.trim().toLowerCase();
  return normalized === '127.0.0.1'
    || normalized === '::1'
    || normalized === '::ffff:127.0.0.1'
    || normalized === 'localhost';
}

/**
 * Remote address straight from the socket. Deliberately NOT req.ip: with
 * `trust proxy` enabled req.ip follows X-Forwarded-For, which is
 * client-spoofable and must never gate demo access.
 */
function getRemoteAddress(req) {
  return (req && req.socket && req.socket.remoteAddress) || (req && req.ip) || '';
}

/**
 * Returns the demo identity when this request is eligible for demo access,
 * otherwise null. Eligibility is server-side only.
 */
function grantDemoIdentity(req) {
  if (!isDemoMode()) return null;
  if (!isLoopbackIp(getRemoteAddress(req))) return null;
  return { ...DEMO_USER };
}

// ---------------------------------------------------------------------------
// Access-token revocation denylist (short-lived, process-local)
// ---------------------------------------------------------------------------
// Access tokens stay stateless and short-lived (JWT_ACCESS_EXPIRES, 15m by
// default), so the refresh session is the source of truth for revocation.
// This denylist closes most of the gap between an explicit revocation event
// (logout, logout-all, refresh-token reuse detection) and that expiry: the
// instance that handled the event rejects the access token immediately.
// It is deliberately bounded (TTL + max entries) and NOT shared between
// instances - other replicas still rely on the short token lifetime.
const ACCESS_DENYLIST_TTL_MS = (() => {
  const configured = Number(process.env.ACCESS_DENYLIST_TTL_MS);
  return Number.isFinite(configured) && configured > 0 ? configured : 16 * 60 * 1000;
})();
const ACCESS_DENYLIST_MAX = 10000;
const _deniedSessions = new Map(); // session id -> expiresAt
const _deniedFamilies = new Map(); // session family -> expiresAt
const _deniedUsers = new Map(); // user id -> { revokedAtSec, expiresAt }

function _pruneDenylist(now = Date.now()) {
  for (const map of [_deniedSessions, _deniedFamilies, _deniedUsers]) {
    for (const [key, value] of map) {
      const expiresAt = typeof value === 'number' ? value : value.expiresAt;
      if (expiresAt <= now) map.delete(key);
    }
    // Bound memory: a flood of revocations must not grow unbounded.
    while (map.size > ACCESS_DENYLIST_MAX) map.delete(map.keys().next().value);
  }
}

/**
 * Records an explicit revocation so already-issued access tokens are refused
 * by this process. Accepts any combination of session id, session family, and
 * user id. Never throws.
 */
function noteAccessTokenRevoked({ sessionId, family, userId } = {}) {
  try {
    const expiresAt = Date.now() + ACCESS_DENYLIST_TTL_MS;
    if (sessionId) _deniedSessions.set(String(sessionId), expiresAt);
    if (family) _deniedFamilies.set(String(family), expiresAt);
    if (userId) {
      _deniedUsers.set(String(userId), {
        revokedAtSec: Math.floor(Date.now() / 1000),
        expiresAt,
      });
    }
    _pruneDenylist();
  } catch { /* revocation bookkeeping must never break the caller */ }
}

/**
 * True when a verified access-token payload was explicitly revoked. Session
 * and family entries always win; the user-level entry only covers tokens
 * issued at or before the revocation (iat, second precision).
 */
function isAccessTokenRevoked(decoded) {
  if (!decoded || typeof decoded !== 'object') return false;
  _pruneDenylist();
  if (typeof decoded.sid === 'string' && decoded.sid) {
    if (_deniedSessions.has(decoded.sid)) return true;
    const family = decoded.sid.split('.')[0];
    if (family && _deniedFamilies.has(family)) return true;
  }
  if (typeof decoded.sub === 'string' && decoded.sub) {
    const entry = _deniedUsers.get(decoded.sub);
    if (entry && (typeof decoded.iat !== 'number' || decoded.iat <= entry.revokedAtSec)) {
      return true;
    }
  }
  return false;
}

/** Test-only: clears the denylist between cases. */
function _resetAccessDenylist() {
  _deniedSessions.clear();
  _deniedFamilies.clear();
  _deniedUsers.clear();
}

/**
 * Express middleware for verifying JWT tokens.
 * Supports local self-hosted JWT and Logto OIDC tokens.
 * Never accepts an arbitrary token without cryptographic verification.
 */
async function authenticateToken(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match ? match[1] : null;

  if (!token) {
    if (isEnforceAuth()) {
      return sendError(res, Object.assign(new Error('Unauthorized: Access token is missing'), { code: 'UNAUTHORIZED' }), 401);
    }
    const demo = grantDemoIdentity(req);
    if (demo) {
      req.user = demo;
      req.userId = demo.sub;
      return next();
    }
    return sendError(res, Object.assign(new Error('Unauthorized: Access token is missing'), { code: 'UNAUTHORIZED' }), 401);
  }

  // Try local JWT first (primary authentication method)
  try {
    const decoded = jwt.verify(token, _JWT_SECRET, {
      algorithms: ['HS256'], // Explicitly allow only HS256
      clockTolerance: 30, // 30 seconds clock skew tolerance
    });
    // Refresh and 2FA-pending tokens are signed with the same secret but are
    // step tokens of the auth flow, never API credentials. They are consumed
    // only by their own routes (POST /api/auth/refresh reads the cookie;
    // POST /api/auth/2fa/login reads the temp token from the body), which are
    // mounted before any authenticateToken gate and call jwt.verify directly.
    if (decoded && (decoded.type === 'refresh' || decoded.type === '2fa-pending')) {
      return sendError(res, Object.assign(
        new Error('Unauthorized: token type is not valid for API access'),
        { code: 'UNAUTHORIZED' },
      ), 401);
    }
    // Explicitly revoked access token (logout / logout-all / refresh reuse):
    // the short-lived denylist refuses it before its natural expiry.
    if (isAccessTokenRevoked(decoded)) {
      return sendError(res, Object.assign(
        new Error('Unauthorized: token has been revoked'),
        { code: 'UNAUTHORIZED' },
      ), 401);
    }
    req.user = decoded;
    req.userId = req.user?.sub || 'anonymous';
    return next();
  } catch (localErr) {
    // If local JWT fails and Logto is properly configured, try Logto JWKS
    const logtoEndpoint = process.env.LOGTO_ENDPOINT;
    const logtoAppId = process.env.LOGTO_APP_ID;
    
    // Only attempt Logto if BOTH endpoint and app ID are configured and not using placeholder values
    const logtoConfigured = logtoEndpoint && 
                           logtoAppId && 
                           logtoEndpoint !== 'http://localhost:3001' &&
                           logtoEndpoint !== 'https://your-tenant.logto.app' &&
                           logtoAppId !== 'your-logto-app-id';
    
    if (logtoConfigured) {
      try {
        const { createRemoteJWKSet, jwtVerify } = require('jose');
        const jwks = createRemoteJWKSet(new URL(`${logtoEndpoint}/oidc/jwks`));
        const { payload } = await jwtVerify(token, jwks, {
          issuer: `${logtoEndpoint}/oidc`,
          audience: logtoAppId,
          algorithms: ['RS256'], // Logto uses RS256
          clockTolerance: 30,
        });
        req.user = payload;
        req.userId = req.user?.sub || 'anonymous';
        logger.info('[Auth] Logto OIDC token verified', { sub: req.userId });
        return next();
      } catch (logtoErr) {
        logger.warn('[Auth] Logto token verification failed', { error: logtoErr.message });
        // Fall through to error handling
      }
    }

    // If we reach here, token is invalid for both local and Logto
    // A token was provided but invalid — do not fall through to demo identity.
    // Demo identity is only a fallback when no token was presented at all.
    return sendError(res, Object.assign(new Error('Unauthorized: Invalid token'), { code: 'UNAUTHORIZED' }), 401);
  }
}

module.exports = {
  authenticateToken,
  ENFORCE_AUTH,
  isEnforceAuth,
  _JWT_SECRET,
  DEMO_USER,
  isDemoMode,
  assertDemoConfigValid,
  isLoopbackIp,
  getRemoteAddress,
  grantDemoIdentity,
  noteAccessTokenRevoked,
  isAccessTokenRevoked,
  _resetAccessDenylist,
  ACCESS_DENYLIST_TTL_MS,
};
