const crypto = require('node:crypto');
const { SignJWT } = require('jose');
const config = require('../../src/config/env');

// A random secret per test process: nothing is hard-coded.
const SECRET = crypto.randomBytes(32).toString('hex');
config.auth.jwtSecret = SECRET;

const uuid = () => crypto.randomUUID();

async function token(sub = uuid(), claims = {}, { secret = SECRET, exp = '1h', aud = 'authenticated' } = {}) {
  return new SignJWT({ role: 'authenticated', ...claims })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(sub)
    .setAudience(aud)
    .setIssuedAt()
    .setExpirationTime(exp)
    .sign(new TextEncoder().encode(secret));
}

/** A new learner: { id, headers } ready for supertest .set(headers). */
async function newUser(claims) {
  const id = uuid();
  return { id, headers: { Authorization: `Bearer ${await token(id, claims)}` } };
}

module.exports = { token, newUser, uuid, SECRET };
