/**
 * Tenant-context resolution.
 *
 * CONTRACT: resolveOrgScope(req) -> Object.freeze({
 *   orgId:        string | null, // server-resolved tenant; the ONLY value routes may use
 *   source:       'jwt' | 'jwt-header-agree' | 'admin-header' | 'demo-header' | 'dev-default' | 'none',
 *   enforced:     boolean,       // whether auth is enforced in this process
 *   jwtOrgId:     string | null, // org asserted by the verified identity
 *   headerOrgId:  string | null, // raw X-Organization-Id / X-Org-Id (untrusted)
 *   headerTrusted:boolean,       // true only when the header was actually used
 *   maySelectOrg: boolean,       // admin or demo identity
 * })
 *
 * GUARANTEES
 * 1. Identity comes only from req.user, populated by authenticateToken.
 *    A request with no verified identity NEVER gets a tenant from a header.
 * 2. X-Organization-Id (or X-Org-Id) is honored only when:
 *      a. the caller is an admin, or
 *      b. the caller is the loopback demo identity, or
 *      c. the header exactly equals the organization already asserted by JWT.
 *    Otherwise the JWT organization wins and the header is ignored.
 * 3. With no resolved org: non-enforcing dev mode falls back to 'default';
 *    enforcing mode yields orgId: null and callers must respond 403.
 * 4. The helper is synchronous and pure: it performs NO membership check.
 *    Before serving org-scoped data, pair it with requireOrgMembership().
 *
 * resolveTenant is the Express adapter: it stores the scope on req.orgScope,
 * sets req.orgId, and answers 403 when no tenant can be resolved.
 */

const { sendError } = require('./error-handler');

function _isEnforceAuth() {
  try {
    const { isEnforceAuth } = require('../auth');
    if (typeof isEnforceAuth === 'function') return isEnforceAuth();
  } catch { /* fallback below */ }
  const val = process.env.ENFORCE_AUTH;
  if (val === undefined || val === '') return process.env.NODE_ENV === 'production';
  return val === 'true';
}

function _firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return null;
}

function _headerValue(raw) {
  if (Array.isArray(raw)) return _firstString(...raw);
  return _firstString(raw);
}

function resolveOrgScope(req) {
  const user = (req && req.user) || null;
  const headers = (req && req.headers) || {};

  const jwtOrgId = _firstString(
    user && user.organization_id,
    user && user.organizationId,
    user && user.org_id,
    user && user.orgId,
  );
  const headerOrgId = _headerValue(headers['x-organization-id']) || _headerValue(headers['x-org-id']);

  // Admin and demo identities may explicitly select an org. Everyone else
  // may only echo the org their JWT already asserts.
  const maySelectOrg = Boolean(user) && (user.role === 'admin' || user.demo === true);
  const enforced = _isEnforceAuth();

  let orgId = null;
  let source = 'none';
  let headerTrusted = false;

  if (headerOrgId && maySelectOrg) {
    headerTrusted = true;
    orgId = headerOrgId;
    source = user.demo === true && user.role !== 'admin' ? 'demo-header' : 'admin-header';
  } else if (headerOrgId && jwtOrgId && headerOrgId === jwtOrgId) {
    headerTrusted = true;
    orgId = jwtOrgId;
    source = 'jwt-header-agree';
  } else if (jwtOrgId) {
    orgId = jwtOrgId;
    source = 'jwt';
  } else if (!enforced) {
    // Dev convenience only: no identity, no header trust, still a tenant.
    orgId = 'default';
    source = 'dev-default';
  }

  return Object.freeze({
    orgId,
    source,
    enforced,
    jwtOrgId,
    headerOrgId,
    headerTrusted,
    maySelectOrg,
  });
}

function resolveTenant(req, res, next) {
  const scope = resolveOrgScope(req);
  req.orgScope = scope;
  if (scope.orgId) {
    req.orgId = scope.orgId;
    return next();
  }
  return sendError(
    res,
    Object.assign(new Error('Organization context required'), { code: 'ORG_REQUIRED' }),
    403
  );
}

module.exports = { resolveTenant, resolveOrgScope };
