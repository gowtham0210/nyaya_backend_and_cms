// Password reset, admin role, coexistence with legacy Supabase tokens, and rate limiting.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { SignJWT, decodeJwt } = require('jose');
const { setupDatabase } = require('./helpers/db');
const legacy = require('./helpers/auth');
const { sent, tokenOf, enableMail, disableMail, resetState, uniqueEmail, PASSWORD } = require('./helpers/backend-auth');
const { setClock } = require('../src/auth/rate-limit');
const app = require('../src/app');
const config = require('../src/config/env');
const { sha256 } = require('../src/auth/tokens');

let pg;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); disableMail(); });
beforeEach(() => { resetState(); disableMail(); });

const call = (method, path, body, token) => {
  let r = request(app)[method](`/api/v1${path}`);
  if (token) r = r.set('Authorization', `Bearer ${token}`);
  return body === undefined ? r : r.send(body);
};
async function register() {
  const email = uniqueEmail();
  const res = await call('post', '/auth/register', { email, password: PASSWORD });
  return { email, ...res.body.data };
}
const one = async (sql, p) => (await pg.query(sql, p)).rows[0];
const count = async (sql, p) => (await one(sql, p)).n;
const NEW = 'Brand-New-Password-4';

// ------------------------------------------------------------------ forgot / reset

test('with no mail provider configured, forgot-password says so and creates nothing', async () => {
  const r = await register();
  const res = await call('post', '/auth/forgot-password', { email: r.email });
  assert.strictEqual(res.status, 503);
  assert.strictEqual(res.body.error.code, 'EMAIL_NOT_CONFIGURED');
  assert.strictEqual(await count('select count(*)::int n from public.auth_password_resets'), 0);
  assert.strictEqual(sent.length, 0);
});

test('forgot-password answers the same for known and unknown e-mails, and mails only the real one', async () => {
  enableMail();
  const r = await register();
  const known = await call('post', '/auth/forgot-password', { email: r.email });
  const unknown = await call('post', '/auth/forgot-password', { email: uniqueEmail() });
  assert.strictEqual(known.status, 202);
  assert.deepStrictEqual(known.body, unknown.body);
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0].to, r.email);
  assert.strictEqual(await count('select count(*)::int n from public.auth_password_resets'), 1);
});

test('only the hash of the reset token is stored, and the response never carries it', async () => {
  enableMail();
  const r = await register();
  const res = await call('post', '/auth/forgot-password', { email: r.email });
  const raw = tokenOf(sent[0]);
  assert.ok(raw && raw.length >= 40);
  assert.ok(!JSON.stringify(res.body).includes(raw));
  const row = await one('select token_hash from public.auth_password_resets where user_id = $1', [r.user.id]);
  assert.strictEqual(row.token_hash, sha256(raw));
  assert.ok(!JSON.stringify((await pg.query('select * from public.auth_password_resets')).rows).includes(raw));
});

test('a reset token sets a new password once, ends all sessions and clears a lockout', async () => {
  enableMail();
  const r = await register();
  for (let i = 0; i < 5; i++) await call('post', '/auth/login', { email: r.email, password: 'Wrong-Password-1' });
  await call('post', '/auth/forgot-password', { email: r.email });
  const token = tokenOf(sent[0]);
  assert.strictEqual((await call('post', '/auth/reset-password', { token, newPassword: 'short' })).status, 400);
  const ok = await call('post', '/auth/reset-password', { token, newPassword: NEW });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual((await call('post', '/auth/refresh', { refreshToken: r.refreshToken })).status, 401);
  assert.strictEqual((await call('post', '/auth/login', { email: r.email, password: PASSWORD })).status, 401);
  assert.strictEqual((await call('post', '/auth/login', { email: r.email, password: NEW })).status, 200, 'lock cleared');
  const again = await call('post', '/auth/reset-password', { token, newPassword: 'Yet-Another-Pass-5' });
  assert.strictEqual(again.status, 400);
  assert.strictEqual(again.body.error.code, 'INVALID_OR_EXPIRED_RESET_TOKEN');
});

test('expired, unknown and superseded reset tokens are refused', async () => {
  enableMail();
  const r = await register();
  await call('post', '/auth/forgot-password', { email: r.email });
  const first = tokenOf(sent[0]);
  await call('post', '/auth/forgot-password', { email: r.email });
  const second = tokenOf(sent[1]);
  assert.strictEqual((await call('post', '/auth/reset-password', { token: first, newPassword: NEW })).status, 400, 'older link no longer works');
  assert.strictEqual((await call('post', '/auth/reset-password', { token: 'x'.repeat(43), newPassword: NEW })).status, 400);
  await pg.query(`update public.auth_password_resets set created_at = now() - interval '2 hours', expires_at = now() - interval '90 minutes' where user_id = $1`, [r.user.id]);
  assert.strictEqual((await call('post', '/auth/reset-password', { token: second, newPassword: NEW })).status, 400);
  assert.strictEqual((await call('post', '/auth/login', { email: r.email, password: PASSWORD })).status, 200, 'password unchanged');
});

test('two simultaneous uses of one reset token: exactly one wins', async () => {
  enableMail();
  const r = await register();
  await call('post', '/auth/forgot-password', { email: r.email });
  const token = tokenOf(sent[0]);
  const res = await Promise.all([call('post', '/auth/reset-password', { token, newPassword: NEW }), call('post', '/auth/reset-password', { token, newPassword: 'Second-Winner-Pass-8' })]);
  assert.deepStrictEqual(res.map((x) => x.status).sort(), [200, 400]);
});

test('a failing mail provider does not leak whether the account exists', async () => {
  const mailer = require('../src/auth/mailer');
  config.mail.appBaseUrl = 'https://app.example.test';
  mailer.setMailer({ isConfigured: () => true, sendPasswordReset: async () => { throw new Error('smtp down'); } });
  const r = await register();
  const known = await call('post', '/auth/forgot-password', { email: r.email });
  const unknown = await call('post', '/auth/forgot-password', { email: uniqueEmail() });
  assert.strictEqual(known.status, unknown.status);
  assert.deepStrictEqual(known.body, unknown.body);
});

// ------------------------------------------------------------------ admin

test('admin rights come from the database: an promoted account passes, learners and forged claims do not', async () => {
  const admin = await register();
  const learner = await register();
  await pg.query(`update public.auth_accounts set role = 'admin' where user_id = $1`, [admin.user.id]);
  const url = '/admin/league/seasons/close-due';
  assert.strictEqual((await call('post', url, {}, admin.accessToken)).status, 200);
  assert.strictEqual((await call('post', url, {}, learner.accessToken)).status, 403);
  // a hand-made token claiming admin for the learner, signed with the right secret
  const forged = await new SignJWT({ role: 'admin', is_anonymous: false, sid: decodeJwt(learner.accessToken).sid })
    .setProtectedHeader({ alg: 'HS256' }).setSubject(learner.user.id).setIssuer(config.jwt.issuer).setAudience(config.jwt.audience)
    .setIssuedAt().setExpirationTime('10m').sign(new TextEncoder().encode(config.jwt.secret));
  assert.strictEqual((await call('post', url, {}, forged)).status, 403);
  assert.strictEqual((await call('post', url, {})).status, 401);
});

// ------------------------------------------------------------------ coexistence with Supabase tokens

test('backend tokens work on protected routes, and an expired one reports TOKEN_EXPIRED', async () => {
  const r = await register();
  for (const p of ['/me', '/me/settings', '/me/account']) assert.strictEqual((await call('get', p, undefined, r.accessToken)).status, 200, p);
  config.jwt.accessTtlSeconds = -60;
  const login = await call('post', '/auth/login', { email: r.email, password: PASSWORD });
  const res = await call('get', '/me', undefined, login.body.data.accessToken);
  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.body.error.code, 'TOKEN_EXPIRED');
});

test('legacy Supabase tokens and backend tokens are both accepted side by side', async () => {
  const r = await register();
  const old = await legacy.newUser();
  assert.strictEqual((await call('get', '/me', undefined, r.accessToken)).status, 200);
  assert.strictEqual((await request(app).get('/api/v1/me').set(old.headers)).status, 200);
});

test('with legacy verification switched off, Supabase tokens are refused but backend tokens still work', async () => {
  const r = await register();
  const old = await legacy.newUser();
  config.auth.allowSupabase = false;
  const res = await request(app).get('/api/v1/me').set(old.headers);
  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.body.error.code, 'INVALID_TOKEN');
  assert.strictEqual((await call('get', '/me', undefined, r.accessToken)).status, 200);
});

test('a backend token for a profile that no longer exists is refused and never recreates it', async () => {
  const r = await register();
  await pg.query('delete from public.user_profiles where user_id = $1', [r.user.id]);
  const res = await call('get', '/me', undefined, r.accessToken);
  assert.strictEqual(res.status, 401);
  assert.strictEqual(await count('select count(*)::int n from public.user_profiles where user_id = $1', [r.user.id]), 0);
});

test('tokens signed with the wrong secret, issuer or audience are refused', async () => {
  const r = await register();
  const make = (o = {}) => new SignJWT({ role: 'learner', is_anonymous: false, sid: decodeJwt(r.accessToken).sid })
    .setProtectedHeader({ alg: 'HS256' }).setSubject(r.user.id).setIssuer(o.iss || config.jwt.issuer).setAudience(o.aud || config.jwt.audience)
    .setIssuedAt().setExpirationTime('10m').sign(new TextEncoder().encode(o.secret || config.jwt.secret));
  assert.strictEqual((await call('get', '/me', undefined, await make())).status, 200);
  for (const o of [{ secret: 'z'.repeat(40) }, { aud: 'other' }]) assert.strictEqual((await call('get', '/me', undefined, await make(o))).status, 401);
  config.auth.allowSupabase = false;
  assert.strictEqual((await call('get', '/me', undefined, await make({ iss: 'someone-else' }))).status, 401);
});

test('content endpoints stay public and need no token', async () => {
  const res = await request(app).get('/api/v1/exams/kinds');
  assert.strictEqual(res.status, 200);
});

// ------------------------------------------------------------------ rate limiting

test('login is limited per client; the response says when to retry; the window resets', async () => {
  config.security.rateLimits.login.max = 3;
  let now = 1_000_000; setClock(() => now);
  const email = uniqueEmail();
  for (let i = 0; i < 3; i++) assert.strictEqual((await call('post', '/auth/login', { email, password: 'Wrong-Password-1' })).status, 401);
  const blocked = await call('post', '/auth/login', { email, password: 'Wrong-Password-1' });
  assert.strictEqual(blocked.status, 429);
  assert.strictEqual(blocked.body.error.code, 'RATE_LIMITED');
  assert.ok(Number(blocked.headers['retry-after']) >= 1);
  now += config.security.rateLimits.login.windowMs + 1;
  assert.strictEqual((await call('post', '/auth/login', { email, password: 'Wrong-Password-1' })).status, 401);
});

test('forgot-password is limited per e-mail address as well as per client', async () => {
  enableMail();
  config.security.rateLimits.forgot.max = 2;
  const email = uniqueEmail();
  assert.strictEqual((await call('post', '/auth/forgot-password', { email })).status, 202);
  assert.strictEqual((await call('post', '/auth/forgot-password', { email })).status, 202);
  assert.strictEqual((await call('post', '/auth/forgot-password', { email })).status, 429);
});

test('registration and guest creation are limited', async () => {
  config.security.rateLimits.register.max = 2;
  config.security.rateLimits.guest.max = 1;
  assert.strictEqual((await call('post', '/auth/register', { email: uniqueEmail(), password: PASSWORD })).status, 201);
  assert.strictEqual((await call('post', '/auth/register', { email: uniqueEmail(), password: PASSWORD })).status, 201);
  assert.strictEqual((await call('post', '/auth/register', { email: uniqueEmail(), password: PASSWORD })).status, 429);
  assert.strictEqual((await call('post', '/auth/guest', {})).status, 201);
  assert.strictEqual((await call('post', '/auth/guest', {})).status, 429);
});
