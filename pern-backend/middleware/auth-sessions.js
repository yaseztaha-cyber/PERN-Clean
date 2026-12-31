/**
 * Refresh-token session lifecycle: rotation, reuse detection, revocation.
 *
 * WHY THIS SHAPE
 * The baseline `sessions` table has no refresh-token columns (id, user_id,
 * user_agent, ip, created_at, last_active_at, revoked), so a session ROW is the
 * refresh-token state:
 *
 *     sessions.id = "<family>.<generation>"
 *
 *   - <family>    24 hex chars, one per login/device.
 *   - <generation> starts at 1 and increments on every successful refresh.
 *
 * The refresh JWT carries { sub, type: 'refresh', sid, jti } where `sid` is the
 * current session row id. Only the newest generation of a family is active.
 *
 * ROTATION
 * A refresh atomically claims its row:
 *     UPDATE sessions SET revoked = true WHERE id = $1 AND revoked = false
 * Exactly one concurrent request can win; the winner inserts generation + 1
 * and returns a new refresh token.
 *
 * REUSE DETECTION
 * Presenting a refresh token whose row is already revoked means the token was
 * rotated (or the session was revoked) and is being replayed. The whole family
 * is revoked. A replay within REUSE_GRACE_MS of the rotation is treated as a
 * concurrent/retried refresh instead: it is refused (409) but the family is
 * NOT destroyed, so a lost response does not log a user out everywhere.
 *
 * RETENTION
 * After rotation the immediately previous revoked row is kept so its replay is
 * still recognized; older revoked rows of the family are pruned. A token older
 * than that is simply unknown (still 401).
 *
 * FAIL-CLOSED
 * If the session store is unreachable, rotation returns 'unavailable'
 * (HTTP 503) and mints nothing. Access tokens stay stateless and short-lived
 * (ACCESS_EXPIRES): a revoked session blocks refresh immediately, and its
 * access token dies with its 15-minute expiry at the latest. Explicit
 * revocations are additionally recorded in auth.js's short-lived, process-local
 * access-token denylist, so the instance that handled the logout (or detected
 * reuse) refuses the access token immediately instead of at expiry.
 *
 * Legacy tokens issued before rotation existed carry no `sid`. They are still
 * accepted once and upgraded to a stateful token (documented transition; they
 * cannot be replay-checked and expire within JWT_REFRESH_EXPIRES).
 */

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const db = require('../db');
const logger = require('../utils/logger');
const { _JWT_SECRET, noteAccessTokenRevoked } = require('../auth');

const REFRESH_EXPIRES = process.env.JWT_REFRESH_EXPIRES || '30d';
const REUSE_GRACE_MS = Number(process.env.REFRESH_REUSE_GRACE_MS || 10000);
const SESSION_ID_RE = /^([0-9a-f]{24})\.(\d{1,6})$/;

function newFamilyId() {
  return crypto.randomBytes(12).toString('hex');
}

function makeSessionId(family, generation) {
  return `${family}.${generation}`;
}

function parseSessionId(sessionId) {
  if (typeof sessionId !== 'string') return null;
  const match = SESSION_ID_RE.exec(sessionId);
  if (!match) return null;
  return { family: match[1], generation: Number(match[2]) };
}

function signRefreshToken(userId, sessionId) {
  const payload = {
    sub: userId,
    type: 'refresh',
    jti: crypto.randomBytes(16).toString('hex'),
  };
  if (sessionId) payload.sid = sessionId;
  return jwt.sign(payload, _JWT_SECRET, { expiresIn: REFRESH_EXPIRES });
}

/**
 * The only SQL in this module. Kept as an object of small methods so tests can
 * substitute it (vi.spyOn(sessionStore, 'claim')) without a database.
 * Every method rejects on store failure; callers decide how to fail.
 */
const sessionStore = {
  async get(id) {
    const result = await db.query(
      `SELECT id, user_id, revoked, created_at, last_active_at FROM sessions WHERE id = $1`,
      [id]
    );
    return (result.rows || [])[0] || null;
  },
  async claim(id) {
    const result = await db.query(
      `UPDATE sessions SET revoked = true, last_active_at = NOW()
       WHERE id = $1 AND revoked = false
       RETURNING id, user_id`,
      [id]
    );
    return (result.rows || [])[0] || null;
  },
  async insert({ id, userId, userAgent, ip }) {
    await db.query(
      `INSERT INTO sessions (id, user_id, user_agent, ip) VALUES ($1, $2, $3, $4)`,
      [id, userId, userAgent || '', ip || '']
    );
  },
  async unrevoke(id) {
    await db.query(`UPDATE sessions SET revoked = false WHERE id = $1`, [id]);
  },
  async revoke(id) {
    await db.query(`UPDATE sessions SET revoked = true WHERE id = $1 AND revoked = false`, [id]);
  },
  async revokeFamily(family) {
    await db.query(
      `UPDATE sessions SET revoked = true WHERE split_part(id, '.', 1) = $1`,
      [family]
    );
  },
  async revokeAll(userId) {
    await db.query(
      `UPDATE sessions SET revoked = true WHERE user_id = $1 AND revoked = false`,
      [userId]
    );
  },
  async pruneFamily(family, keepId) {
    await db.query(
      `DELETE FROM sessions
       WHERE split_part(id, '.', 1) = $1 AND revoked = true AND id <> $2`,
      [family, keepId]
    );
  },
};

/**
 * Starts a session for a freshly authenticated user (login, register, 2FA).
 * Persistence is best-effort: an unreachable store must not block the login
 * itself (the user row was already read from the same DB). Returns the refresh
 * token bound to the new session.
 */
async function createSessionForUser({ userId, userAgent, ip }) {
  const family = newFamilyId();
  const sessionId = makeSessionId(family, 1);
  try {
    await db.createSession({
      id: sessionId,
      user_id: userId,
      user_agent: userAgent || '',
      ip: ip || '',
    });
  } catch (err) {
    logger.warn('[Auth] Could not persist session at login', { error: err.message });
  }
  return { sessionId, family, refreshToken: signRefreshToken(userId, sessionId) };
}

/**
 * Rotates a refresh token.
 * @returns {Promise<
 *   { ok: true, userId: string, sessionId: string, refreshToken: string, upgraded?: boolean } |
 *   { ok: false, reason: 'invalid'|'invalid-type'|'expired'|'unknown-session'|'reuse'|'reuse-recent'|'unavailable' }
 * >}
 */
async function rotateRefreshToken(token, context = {}) {
  let decoded;
  try {
    decoded = jwt.verify(token, _JWT_SECRET, { algorithms: ['HS256'] });
  } catch (err) {
    return { ok: false, reason: err && err.name === 'TokenExpiredError' ? 'expired' : 'invalid' };
  }
  if (!decoded || decoded.type !== 'refresh') return { ok: false, reason: 'invalid-type' };
  const userId = decoded.sub;
  if (!userId) return { ok: false, reason: 'invalid' };

  const parsed = parseSessionId(decoded.sid);
  if (!parsed) {
    // Legacy / pre-rotation token: cannot be replay-checked, upgrade it.
    try {
      const created = await createSessionForUser({
        userId,
        userAgent: context.userAgent,
        ip: context.ip,
      });
      return {
        ok: true,
        userId,
        sessionId: created.sessionId,
        refreshToken: created.refreshToken,
        upgraded: true,
      };
    } catch (err) {
      // Preserve pre-rotation behavior: still rotate statelessly.
      logger.warn('[Auth] Could not upgrade legacy refresh token', { error: err.message });
      return {
        ok: true,
        userId,
        sessionId: null,
        refreshToken: signRefreshToken(userId, null),
        upgraded: false,
        degraded: true,
      };
    }
  }

  let claimed = null;
  try {
    claimed = await sessionStore.claim(decoded.sid);
    if (!claimed) {
      const row = await sessionStore.get(decoded.sid);
      if (row && row.revoked) {
        const revokedAt = row.last_active_at ? new Date(row.last_active_at).getTime() : 0;
        const recentlyRotated = revokedAt > 0 && Date.now() - revokedAt < REUSE_GRACE_MS;
        if (recentlyRotated) return { ok: false, reason: 'reuse-recent' };
        await sessionStore.revokeFamily(parsed.family);
        noteAccessTokenRevoked({ family: parsed.family, userId });
        return { ok: false, reason: 'reuse' };
      }
      return { ok: false, reason: 'unknown-session' };
    }
    if (claimed.user_id !== userId) {
      // A valid token cannot name another user's session; treat as tampering.
      await sessionStore.revokeFamily(parsed.family);
      noteAccessTokenRevoked({ family: parsed.family, userId });
      return { ok: false, reason: 'reuse' };
    }
    const nextId = makeSessionId(parsed.family, parsed.generation + 1);
    await sessionStore.insert({
      id: nextId,
      userId,
      userAgent: context.userAgent,
      ip: context.ip,
    });
    try {
      await sessionStore.pruneFamily(parsed.family, decoded.sid);
    } catch (err) {
      logger.warn('[Auth] Could not prune rotated sessions', { error: err.message });
    }
    return { ok: true, userId, sessionId: nextId, refreshToken: signRefreshToken(userId, nextId) };
  } catch (err) {
    if (claimed) {
      // Claim succeeded but the follow-up write failed: restore the row so the
      // client can retry instead of being locked out by reuse detection.
      try { await sessionStore.unrevoke(claimed.id); } catch { /* best effort */ }
    }
    logger.warn('[Auth] Session store unavailable during refresh', { error: err.message });
    return { ok: false, reason: 'unavailable' };
  }
}

/**
 * Best-effort revocation for POST /logout. Prefers the refresh cookie (it
 * names the session); an access token with `sid` works too. Legacy tokens
 * without a session id keep the old semantics (revoke every session of the
 * user). Never throws.
 */
async function revokeCurrentSession({ accessToken, refreshToken } = {}) {
  let userId = null;
  let sessionId = null;
  for (const token of [refreshToken, accessToken]) {
    if (!token) continue;
    try {
      const decoded = jwt.verify(token, _JWT_SECRET, { algorithms: ['HS256'] });
      if (!userId && decoded && decoded.sub) userId = decoded.sub;
      if (!sessionId && decoded && typeof decoded.sid === 'string') sessionId = decoded.sid;
    } catch { /* try the next token */ }
  }
  if (!userId) return { userId: null, revoked: false };
  try {
    if (sessionId) {
      await sessionStore.revoke(sessionId);
      noteAccessTokenRevoked({ sessionId, userId });
    } else {
      await sessionStore.revokeAll(userId);
      noteAccessTokenRevoked({ userId });
    }
    return { userId, revoked: true };
  } catch (err) {
    logger.warn('[Auth] Could not revoke session on logout', { error: err.message });
    return { userId, revoked: false };
  }
}

/** Revokes every session of the user. Returns false when the store failed. */
async function revokeAllSessions(userId) {
  if (!userId) return false;
  try {
    await sessionStore.revokeAll(userId);
    noteAccessTokenRevoked({ userId });
    return true;
  } catch (err) {
    logger.warn('[Auth] Could not revoke all sessions', { error: err.message });
    return false;
  }
}

module.exports = {
  createSessionForUser,
  rotateRefreshToken,
  revokeCurrentSession,
  revokeAllSessions,
  signRefreshToken,
  parseSessionId,
  makeSessionId,
  newFamilyId,
  sessionStore,
  REFRESH_EXPIRES,
  REUSE_GRACE_MS,
};
