// Password hashing and access-token verification. Pure unit tests: no database.
const { test } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { SignJWT } = require('jose');
const { JWT_SECRET, resetState } = require('./helpers/backend-auth');
const config = require('../src/config/env');
const { hashPassword, verifyPassword } = require('../src/auth/password');
const { signAccessToken, verifyAccessToken, isOwnToken, newOpaqueToken, sha256 } = require('../src/auth/tokens');

// The exact pattern migration 007 enforces on auth_accounts.password_hash.
const DB_ARGON2 = /^\$argon2(id|i|d)\$(v=[0-9]+\$)?m=[0-9]+,t=[0-9]+,p=[0-9]+\$[A-Za-z0-9+/]{11,}\$[A-Za-z0-9+/]{16,}$/;
const USER = '11111111-2222-4333-8444-555555555555';
const enc = (s) => new TextEncoder().encode(s);

// ------------------------------------------------------------------ passwords

test('Node argon2 matches the RFC 9106 Argon2id test vector (the primitive is correct)', async () => {
  const tag = await new Promise((res, rej) => crypto.argon2('argon2id', {
    message: Buffer.alloc(32, 1), nonce: Buffer.alloc(16, 2), secret: Buffer.alloc(8, 3), associatedData: Buffer.alloc(12, 4),
    parallelism: 4, tagLength: 32, memory: 32, passes: 3,
  }, (e, k) => (e ? rej(e) : res(k))));
  assert.strictEqual(tag.toString('hex'), '0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659');
});

test('hashPassword produces an Argon2id PHC string that the database check accepts', async () => {
  const h = await hashPassword('Correct-Horse-Battery-9');
  assert.match(h, DB_ARGON2);
  assert.match(h, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  assert.ok(h.length <= 255);
  assert.ok(!h.includes('Correct-Horse'), 'plaintext is not in the hash');
});

test('every hash has its own random salt, and verification accepts only the right password', async () => {
  const [a, b] = await Promise.all([hashPassword('same password 123'), hashPassword('same password 123')]);
  assert.notStrictEqual(a, b);
  assert.ok(await verifyPassword('same password 123', a));
  assert.ok(await verifyPassword('same password 123', b));
  for (const wrong of ['same password 124', 'Same password 123', 'same password 123 ', '', 'x'.repeat(200)]) assert.strictEqual(await verifyPassword(wrong, a), false);
});

test('unicode passwords work and are not normalised away', async () => {
  const h = await hashPassword('pässwörd-中文-12');
  assert.ok(await verifyPassword('pässwörd-中文-12', h));
  assert.strictEqual(await verifyPassword('passw0rd-12', h), false);
});

test('malformed, unsupported or hostile stored hashes verify as false instead of throwing', async () => {
  const good = await hashPassword('abc12345');
  const bad = [null, undefined, '', 'plaintext', '$2b$10$' + 'a'.repeat(53), good.replace('argon2id', 'argon2i'), good + 'x$', good.replace('m=19456', 'm=99999999999'),
    good.replace('t=2', 't=0'), good.replace('p=1', 'p=999'), good.replace(/\$[^$]+$/, '$'), '$argon2id$v=19$m=19456,t=2,p=1$$', 12345, {}];
  for (const h of bad) assert.strictEqual(await verifyPassword('abc12345', h), false, String(h).slice(0, 40));
});

// ------------------------------------------------------------------ access tokens

test('a signed access token verifies and carries exactly the expected claims', async () => {
  resetState();
  const t = await signAccessToken({ userId: USER, role: 'learner', isAnonymous: false, sessionId: crypto.randomUUID() });
  const p = await verifyAccessToken(t);
  assert.strictEqual(p.sub, USER);
  assert.strictEqual(p.role, 'learner');
  assert.strictEqual(p.is_anonymous, false);
  assert.strictEqual(p.iss, config.jwt.issuer);
  assert.strictEqual(p.aud, config.jwt.audience);
  assert.ok(p.exp - p.iat === config.jwt.accessTtlSeconds);
  assert.ok(isOwnToken(t));
  assert.ok(!t.includes(JWT_SECRET));
});

test('expired tokens are reported as TOKEN_EXPIRED', async () => {
  resetState();
  const t = await new SignJWT({ role: 'learner' }).setProtectedHeader({ alg: 'HS256' }).setSubject(USER).setIssuer(config.jwt.issuer).setAudience(config.jwt.audience)
    .setIssuedAt(Math.floor(Date.now() / 1000) - 3600).setExpirationTime(Math.floor(Date.now() / 1000) - 60).sign(enc(JWT_SECRET));
  await assert.rejects(verifyAccessToken(t), { code: 'TOKEN_EXPIRED', statusCode: 401 });
});

test('tokens with a wrong secret, issuer, audience, algorithm, role, subject or no expiry are rejected', async () => {
  resetState();
  const make = (over = {}, { secret = JWT_SECRET, alg = 'HS256', sub = USER, iss = config.jwt.issuer, aud = config.jwt.audience, exp = '5m' } = {}) => {
    let j = new SignJWT({ role: 'learner', ...over }).setProtectedHeader({ alg }).setSubject(sub).setIssuer(iss).setAudience(aud).setIssuedAt();
    if (exp) j = j.setExpirationTime(exp);
    return j.sign(enc(secret));
  };
  const cases = {
    'wrong secret': make({}, { secret: 'x'.repeat(40) }),
    'wrong issuer': make({}, { iss: 'someone-else' }),
    'wrong audience': make({}, { aud: 'other-api' }),
    'HS512 instead of HS256': make({}, { alg: 'HS512' }),
    'unknown role': make({ role: 'superuser' }),
    'Supabase-style role': make({ role: 'authenticated' }),
    'subject is not a uuid': make({}, { sub: 'not-a-uuid' }),
    'no expiry': make({}, { exp: null }),
  };
  for (const [name, p] of Object.entries(cases)) await assert.rejects(verifyAccessToken(await p), { code: 'INVALID_TOKEN', statusCode: 401 }, name);
  await assert.rejects(verifyAccessToken('not.a.jwt'), { code: 'INVALID_TOKEN' });
  const unsigned = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: USER, role: 'admin', iss: config.jwt.issuer })).toString('base64url')}.`;
  await assert.rejects(verifyAccessToken(unsigned), { code: 'INVALID_TOKEN' });
});

test('a Supabase-style token is not treated as one of ours', async () => {
  const sb = await new SignJWT({ role: 'authenticated' }).setProtectedHeader({ alg: 'HS256' }).setSubject(USER).setAudience('authenticated').setExpirationTime('5m').sign(enc('whatever'));
  assert.strictEqual(isOwnToken(sb), false);
  assert.strictEqual(isOwnToken('garbage'), false);
});

test('without a strong JWT_SECRET tokens cannot be issued or verified (503 AUTH_NOT_CONFIGURED)', async () => {
  resetState();
  for (const secret of ['', 'short-secret']) {
    config.jwt.secret = secret;
    await assert.rejects(signAccessToken({ userId: USER, role: 'learner', isAnonymous: false, sessionId: USER }), { code: 'AUTH_NOT_CONFIGURED', statusCode: 503 });
    await assert.rejects(verifyAccessToken('a.b.c'), { code: 'AUTH_NOT_CONFIGURED' });
  }
  resetState();
});

test('opaque tokens are 256-bit random values and only their SHA-256 is derived for storage', () => {
  const a = newOpaqueToken(); const b = newOpaqueToken();
  assert.notStrictEqual(a.token, b.token);
  assert.ok(a.token.length >= 43);
  assert.match(a.hash, /^[0-9a-f]{64}$/);
  assert.strictEqual(a.hash, sha256(a.token));
  assert.notStrictEqual(a.hash, a.token);
});
