/**
 * API auth gate — applies authenticateToken to every /api path EXCEPT an
 * explicit public allowlist (health probes must be reachable unauthenticated
 * when ENFORCE_AUTH=true; the health routes are declared "no auth").
 */

const { authenticateToken } = require('../auth');
const { sendError } = require('./error-handler');

// Tokens that authenticate a *step* of the auth flow, never an API request.
// A refresh token or a 2FA-pending token is signed with the same secret as an
// access token; without this check they pass authenticateToken and open the
// whole /api surface (with header-based org switching).
const NON_ACCESS_TOKEN_TYPES = new Set(['refresh', '2fa-pending']);

function createApiAuthGate(publicPaths = []) {
  const allowed = new Set(publicPaths);
  const prefixes = publicPaths.filter(p => p.endsWith('/*')).map(p => p.slice(0, -1));
  const isAllowed = (path) => allowed.has(path) || prefixes.some(p => path.startsWith(p));
  return (req, res, next) => {
    const path = (req.originalUrl || req.url || '').split('?')[0];
    if (isAllowed(path)) return next();
    return authenticateToken(req, res, (err) => {
      if (err) return next(err);
      if (req.user && NON_ACCESS_TOKEN_TYPES.has(req.user.type)) {
        return sendError(res, Object.assign(
          new Error('Unauthorized: token type is not valid for API access'),
          { code: 'UNAUTHORIZED' },
        ), 401);
      }
      return next();
    });
  };
}


/**
 * Wrap any /api middleware so the public paths skip it entirely (e.g.
 * resolveTenant would 403 the token-less health probe with ORG_REQUIRED).
 */
function createPublicPathBypass(publicPaths = [], middleware) {
  const allowed = new Set(publicPaths);
  const prefixes = publicPaths.filter(p => p.endsWith('/*')).map(p => p.slice(0, -1));
  const isAllowed = (path) => allowed.has(path) || prefixes.some(p => path.startsWith(p));
  return (req, res, next) => {
    const path = (req.originalUrl || req.url || '').split('?')[0];
    if (isAllowed(path)) return next();
    return middleware(req, res, next);
  };
}

module.exports = { createApiAuthGate, createPublicPathBypass };
