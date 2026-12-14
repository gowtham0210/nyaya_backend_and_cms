// Access tokens (short-lived JWT, HS256, signed with the backend's own JWT_SECRET) and opaque refresh/reset tokens.
// Refresh and reset tokens are random strings; only their SHA-256 hash is ever stored.
const crypto = require('node:crypto');
const { SignJWT, jwtVerify, decodeJwt } = require('jose');
const config = require('../config/env');
const AppError = require('../utils/AppError');

const ROLES = new Set(['learner', 'admin']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function key() {
  const secret = config.jwt.secret;
  if (!secret || secret.length < 32) throw new AppError('Authentication is not configured', 503, 'AUTH_NOT_CONFIGURED');
  return new TextEncoder().encode(secret);
}

/** { sub, role, isAnonymous, sid } -> signed JWT. `sid` is the refresh-token family (the login session). */
async function signAccessToken({ userId, role, isAnonymous, sessionId }) {
  return new SignJWT({ role, is_anonymous: Boolean(isAnonymous), sid: sessionId })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(userId)
    .setIssuer(config.jwt.issuer)
    .setAudience(config.jwt.audience)
    .setJti(crypto.randomUUID())
    .setIssuedAt()
    .setExpirationTime(`${config.jwt.accessTtlSeconds}s`)
    .sign(key());
}

/** Verifies signature, algorithm, issuer, audience and expiry, and the shape of the claims. Never trusts Supabase claims. */
async function verifyAccessToken(token) {
  const k = key();
  try {
    const { payload } = await jwtVerify(token, k, { algorithms: ['HS256'], issuer: config.jwt.issuer, audience: config.jwt.audience, requiredClaims: ['sub', 'exp', 'iat'] });
    if (typeof payload.sub !== 'string' || !UUID.test(payload.sub)) throw new Error('bad subject');
    if (!ROLES.has(payload.role)) throw new Error('bad role');
    return payload;
  } catch (e) {
    if (e.code === 'ERR_JWT_EXPIRED') throw new AppError('Access token has expired', 401, 'TOKEN_EXPIRED');
    throw new AppError('Invalid access token', 401, 'INVALID_TOKEN');
  }
}

/** True when the (unverified) token claims to be issued by this backend. Routing hint only; verification follows. */
function isOwnToken(token) {
  try { return decodeJwt(token).iss === config.jwt.issuer; } catch { return false; }
}

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
/** A new opaque token (256 bits of randomness) and the hash to store. */
function newOpaqueToken() {
  const token = crypto.randomBytes(32).toString('base64url');
  return { token, hash: sha256(token) };
}

module.exports = { signAccessToken, verifyAccessToken, isOwnToken, newOpaqueToken, sha256 };
