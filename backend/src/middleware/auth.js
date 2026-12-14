// Authentication middleware. Two kinds of access token are accepted:
//   1. the backend's own (HS256, signed with JWT_SECRET, issued by /auth/*) - the target
//   2. LEGACY Supabase Auth tokens, only while AUTH_ALLOW_SUPABASE is not 'false' (transition period)
// The kind is chosen from the token's issuer claim; each kind is then fully verified. Either way the result is the
// same req.user shape, so no controller or service changes: { id, isAnonymous, status, isPro, authSource }.
// Authorization (admin) is always read from the database, never from a token claim.
const { jwtVerify, createRemoteJWKSet } = require('jose');
const config = require('../config/env');
const AppError = require('../utils/AppError');
const users = require('../repositories/users.repository');
const { verifyAccessToken, isOwnToken } = require('../auth/tokens');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let keyCache = { id: null, key: null };

function verificationKey() {
  const { jwtSecret, jwksUrl } = config.auth;
  const id = jwtSecret ? `s:${jwtSecret}` : `j:${jwksUrl}`;
  if (keyCache.id === id) return keyCache.key;
  if (jwtSecret) keyCache = { id, key: { key: new TextEncoder().encode(jwtSecret), algorithms: ['HS256'] } };
  else if (jwksUrl) keyCache = { id, key: { key: createRemoteJWKSet(new URL(jwksUrl)), algorithms: ['ES256', 'RS256'] } };
  else throw new AppError('Authentication is not configured', 503, 'AUTH_NOT_CONFIGURED');
  return keyCache.key;
}

/** LEGACY: verifies a Supabase Auth access token. */
async function verifyToken(token) {
  const { key, algorithms } = verificationKey();
  try {
    const { payload } = await jwtVerify(token, key, { algorithms, audience: config.auth.audience });
    if (payload.role !== 'authenticated' || !payload.sub) throw new Error('not an authenticated user token');
    return payload;
  } catch (e) {
    if (e.code === 'ERR_JWT_EXPIRED') throw new AppError('Access token has expired', 401, 'TOKEN_EXPIRED');
    throw new AppError('Invalid access token', 401, 'INVALID_TOKEN');
  }
}

/** Requires a valid access token and an account that may use the API. */
const requireUser = ({ allowDeactivated = false } = {}) => async (req, res, next) => {
  try {
    const header = req.get('authorization') || '';
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    if (!match) throw new AppError('Missing bearer token', 401, 'UNAUTHENTICATED');
    const token = match[1];

    let id; let isAnonymous; let profile; let authSource; let sid; let sidValid = false;
    if (isOwnToken(token)) {
      const claims = await verifyAccessToken(token);
      id = claims.sub; isAnonymous = claims.is_anonymous === true; authSource = 'backend'; sid = claims.sid;
      // Our tokens belong to accounts that already have a profile. Never create one here, so a deleted user's
      // still-unexpired token cannot bring the account back.
      // One query returns the profile and whether the session (refresh-token family) is still active.
      sidValid = typeof sid === 'string' && UUID.test(sid);
      profile = await users.findProfileWithSession(id, sidValid ? sid : null);
      if (!profile) throw new AppError('Invalid access token', 401, 'INVALID_TOKEN');
    } else {
      if (!config.auth.allowSupabase) throw new AppError('Invalid access token', 401, 'INVALID_TOKEN');
      const claims = await verifyToken(token);
      id = claims.sub; isAnonymous = claims.is_anonymous === true; authSource = 'supabase';
      profile = await users.ensureUser(id, { email: claims.email });
    }
    if (profile.status === 'deleted') throw new AppError('This account has been deleted', 403, 'ACCOUNT_DELETED');
    if (profile.status === 'deactivated' && !allowDeactivated) throw new AppError('This account is deactivated', 403, 'ACCOUNT_DEACTIVATED');
    if (authSource === 'backend') {
      // An access token is only as good as the login session (refresh-token family) it was issued for. Logout, logout-all,
      // password change/reset, deactivation and reuse detection revoke the session, which ends its access tokens too.
      // Checked after the account-status checks so a deactivated or deleted account keeps its specific error.
      if (!sidValid) throw new AppError('Invalid access token', 401, 'INVALID_TOKEN');
      if (!profile.sessionActive) throw new AppError('This session has ended. Please sign in again.', 401, 'SESSION_REVOKED');
    }
    req.user = { id, isAnonymous, status: profile.status, isPro: profile.isPro, authSource };
    next();
  } catch (e) {
    next(e);
  }
};

/** Role check. Learner = any signed-in user; admin = auth_accounts.role = 'admin' (or the legacy Supabase admins table). Use after requireUser. */
const requireRole = (role) => async (req, res, next) => {
  try {
    if (role === 'learner') return next();
    if (role === 'admin' && (await users.isAdmin(req.user.id))) return next();
    throw new AppError('You do not have permission to do this', 403, 'FORBIDDEN');
  } catch (e) {
    next(e);
  }
};

module.exports = { requireUser, requireRole, verifyToken };
