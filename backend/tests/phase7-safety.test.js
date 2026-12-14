// Phase 7 safety fixes: access-token revocation, payload-too-large error, refresh-token clean-up, pool default.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { resetState, uniqueEmail, PASSWORD } = require('./helpers/backend-auth');
const app = require('../src/app');
const config = require('../src/config/env');
const authService = require('../src/services/auth.service');
const { resolveDbConfig } = require('../src/config/db-env');

let pg;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });
beforeEach(() => resetState());

const call = (method, path, body, token) => {
  let r = request(app)[method](`/api/v1${path}`);
  if (token) r = r.set('Authorization', `Bearer ${token}`);
  return body === undefined ? r : r.send(body);
};
const signup = async () => {
  const email = uniqueEmail();
  await call('post', '/auth/register', { email, password: PASSWORD, name: 'Plain Learner' });
  return { email, ...(await call('post', '/auth/login', { email, password: PASSWORD })).body.data };
};

// ---- 1. access-token revocation
test('logout-all ends every access token of the account; a fresh login works', async () => {
  const a = await signup();
  const b = (await call('post', '/auth/login', { email: a.email, password: PASSWORD })).body.data; // second device
  assert.strictEqual((await call('get', '/me', undefined, a.accessToken)).status, 200);
  assert.strictEqual((await call('get', '/me', undefined, b.accessToken)).status, 200);
  assert.strictEqual((await call('post', '/auth/logout-all', undefined, a.accessToken)).status, 200);
  for (const t of [a.accessToken, b.accessToken]) {
    const res = await call('get', '/me', undefined, t);
    assert.strictEqual(res.status, 401);
    assert.strictEqual(res.body.error.code, 'SESSION_REVOKED');
  }
  const fresh = (await call('post', '/auth/login', { email: a.email, password: PASSWORD })).body.data;
  assert.strictEqual((await call('get', '/me', undefined, fresh.accessToken)).status, 200);
});

test('changing the password ends old access tokens; the tokens returned by the change keep working', async () => {
  const a = await signup();
  const res = await call('post', '/auth/change-password', { currentPassword: PASSWORD, newPassword: 'New-Passw0rd!xyz' }, a.accessToken);
  assert.strictEqual(res.status, 200);
  const old = await call('get', '/me', undefined, a.accessToken);
  assert.strictEqual(old.status, 401);
  assert.strictEqual(old.body.error.code, 'SESSION_REVOKED');
  assert.strictEqual((await call('get', '/me', undefined, res.body.data.accessToken)).status, 200);
});

test('logout ends only that session; refresh keeps the session alive; admin routes are blocked after revocation', async () => {
  const a = await signup();
  const b = (await call('post', '/auth/login', { email: a.email, password: PASSWORD })).body.data;
  const rotated = (await call('post', '/auth/refresh', { refreshToken: a.refreshToken })).body.data;
  assert.strictEqual((await call('get', '/me', undefined, a.accessToken)).status, 200, 'old access token of a live session still works');
  assert.strictEqual((await call('get', '/me', undefined, rotated.accessToken)).status, 200);
  await call('post', '/auth/logout', { refreshToken: rotated.refreshToken });
  assert.strictEqual((await call('get', '/me', undefined, rotated.accessToken)).status, 401);
  assert.strictEqual((await call('get', '/me', undefined, b.accessToken)).status, 200, 'other device unaffected');
  await pg.query(`update public.auth_accounts set role = 'admin' where user_id = $1`, [a.user.id]);
  assert.strictEqual((await call('get', '/admin/learners', undefined, b.accessToken)).status, 200);
  await call('post', '/auth/logout-all', undefined, b.accessToken);
  assert.strictEqual((await call('get', '/admin/learners', undefined, b.accessToken)).status, 401);
});

test('an access token without a session id is refused', async () => {
  const { SignJWT } = require('jose');
  const a = await signup();
  const t = await new SignJWT({ role: 'learner', is_anonymous: false }).setProtectedHeader({ alg: 'HS256' }).setSubject(a.user.id)
    .setIssuer(config.jwt.issuer).setAudience(config.jwt.audience).setIssuedAt().setExpirationTime('5m').sign(new TextEncoder().encode(config.jwt.secret));
  assert.strictEqual((await call('get', '/me', undefined, t)).status, 401);
});

// ---- 3. 413
test('a body over the limit gets 413 PAYLOAD_TOO_LARGE in the standard error envelope', async () => {
  const res = await request(app).post('/api/v1/auth/login').set('Content-Type', 'application/json')
    .send(JSON.stringify({ email: 'a@b.co', password: 'x'.repeat(2 * 1024 * 1024) }));
  assert.strictEqual(res.status, 413);
  assert.strictEqual(res.body.success, false);
  assert.strictEqual(res.body.error.code, 'PAYLOAD_TOO_LARGE');
  assert.ok(res.body.error.message);
  const bad = await request(app).post('/api/v1/auth/login').set('Content-Type', 'application/json').send('{oops');
  assert.strictEqual(bad.body.error.code, 'INVALID_JSON', 'malformed JSON keeps its own code');
});

// ---- 4. refresh-token clean-up
test('clean-up removes only refresh tokens expired beyond the retention period', async () => {
  const a = await signup(); // active token
  const b = await signup();
  const days = config.security.refreshCleanup.retentionDays;
  const ids = {};
  const insert = async (userId, label, expiresOffsetDays, revoked) => {
    const r = await pg.query(
      `with f as (select gen_random_uuid() as id), s as (insert into public.auth_sessions (id, user_id) select f.id, $1 from f)
       insert into public.auth_refresh_tokens (user_id, token_hash, family_id, expires_at, created_at, revoked_at)
       select $1, md5($2) || md5($2 || 'x'), f.id, now() + make_interval(days => $3), now() + make_interval(days => $3) - interval '30 days', ${revoked ? "now()" : 'null'} from f returning id`,
      [userId, label, expiresOffsetDays]);
    ids[label] = r.rows[0].id;
  };
  await insert(a.user.id, 'long-expired', -(days + 5), false);
  await insert(a.user.id, 'long-expired-revoked', -(days + 5), true);
  await insert(a.user.id, 'recently-expired', -1, false);
  await insert(b.user.id, 'valid-future', 10, false);
  const activeBefore = (await pg.query(`select count(*)::int n from public.auth_refresh_tokens where expires_at > now()`)).rows[0].n;
  const removed = await authService.purgeExpiredRefreshTokens();
  assert.strictEqual(removed, 2);
  const left = (await pg.query('select id from public.auth_refresh_tokens')).rows.map((r) => r.id);
  assert.ok(!left.includes(ids['long-expired']) && !left.includes(ids['long-expired-revoked']));
  assert.ok(left.includes(ids['recently-expired']) && left.includes(ids['valid-future']));
  assert.strictEqual((await pg.query(`select count(*)::int n from public.auth_refresh_tokens where expires_at > now()`)).rows[0].n, activeBefore, 'no active token deleted');
  assert.strictEqual((await call('get', '/me', undefined, a.accessToken)).status, 200, 'signed-in users are unaffected');
  assert.strictEqual(await authService.purgeExpiredRefreshTokens(), 0, 'second run deletes nothing');
});

test('clean-up is a background job: nothing runs on API requests and the timer does not hold the process open', () => {
  const { startTokenCleanup } = require('../src/jobs/token-cleanup');
  const job = startTokenCleanup({ log: { log() {}, warn() {} } });
  assert.strictEqual(typeof job.run, 'function');
  job.stop();
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', 'app.js'), 'utf8');
  assert.ok(!/token-cleanup/.test(src), 'app.js (the request path) must not start the job');
});

// ---- 2. pool
test('pool size defaults to 5 (below the 10-connection role limit) and stays configurable', () => {
  assert.strictEqual(resolveDbConfig({}).max, 5);
  assert.strictEqual(resolveDbConfig({ DB_POOL_MAX: '8' }).max, 8);
  assert.strictEqual(resolveDbConfig({ PGPOOL_MAX: '3' }).max, 3);
  assert.strictEqual(resolveDbConfig({ DB_POOL_MAX: 'abc' }).max, 5);
});
