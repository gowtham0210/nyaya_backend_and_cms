// The Flutter client (lib/data/remote) depends on these exact request and response shapes. If one of these tests
// fails, the app breaks: change the backend and the client together.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { resetState, uniqueEmail, PASSWORD } = require('./helpers/backend-auth');
const app = require('../src/app');

let pg;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });
beforeEach(() => resetState());

const call = (m, p, body, tok) => { let r = request(app)[m](`/api/v1${p}`); if (tok) r = r.set('Authorization', `Bearer ${tok}`); return body === undefined ? r : r.send(body); };

test('every sign-in style response has exactly what BackendAuth reads', async () => {
  const email = uniqueEmail();
  const reg = await call('post', '/auth/register', { email, password: PASSWORD, name: 'Asha Rao' });
  const login = await call('post', '/auth/login', { email, password: PASSWORD });
  const guest = await call('post', '/auth/guest', {});
  for (const res of [reg, login, guest]) {
    const d = res.body.data;
    assert.strictEqual(typeof d.accessToken, 'string');
    assert.strictEqual(typeof d.refreshToken, 'string');
    assert.strictEqual(typeof d.expiresIn, 'number');
    assert.deepStrictEqual(Object.keys(d.user).sort(), ['email', 'id', 'isAnonymous', 'role']);
  }
  assert.strictEqual(guest.body.data.user.email, null);
  const refreshed = await call('post', '/auth/refresh', { refreshToken: login.body.data.refreshToken });
  assert.deepStrictEqual(Object.keys(refreshed.body.data).sort(), Object.keys(login.body.data).sort());
});

test('error responses carry { error: { code, message } } with the codes the client maps to messages', async () => {
  const e1 = await call('post', '/auth/login', { email: uniqueEmail(), password: 'whatever-1' });
  assert.deepStrictEqual([e1.status, e1.body.error.code, typeof e1.body.error.message], [401, 'INVALID_CREDENTIALS', 'string']);
  const reg = await call('post', '/auth/register', { email: uniqueEmail(), password: PASSWORD });
  const dup = await call('post', '/auth/register', { email: reg.body.data.user.email, password: PASSWORD });
  assert.strictEqual(dup.body.error.code, 'EMAIL_ALREADY_REGISTERED');
  assert.strictEqual((await call('post', '/auth/forgot-password', { email: reg.body.data.user.email })).body.error.code, 'EMAIL_NOT_CONFIGURED');
  assert.strictEqual((await call('post', '/auth/reset-password', { token: 'x'.repeat(43), newPassword: PASSWORD })).body.error.code, 'INVALID_OR_EXPIRED_RESET_TOKEN');
  const expiredToken = reg.body.data.accessToken;
  const config = require('../src/config/env'); config.jwt.accessTtlSeconds = -60;
  const login = await call('post', '/auth/login', { email: reg.body.data.user.email, password: PASSWORD });
  assert.strictEqual((await call('get', '/me', undefined, login.body.data.accessToken)).body.error.code, 'TOKEN_EXPIRED');
  assert.ok(expiredToken);
});

test('GET /me returns the profile fields the app copies after sign-in', async () => {
  const reg = (await call('post', '/auth/register', { email: uniqueEmail(), password: PASSWORD, name: 'Asha Rao' })).body.data;
  const me = (await call('get', '/me', undefined, reg.accessToken)).body.data;
  for (const k of ['name', 'handle', 'city', 'college', 'bio', 'email', 'phone', 'goalId']) assert.ok(k in me, `GET /me lacks ${k}`);
  assert.strictEqual(me.name, 'Asha Rao');
});

test('PATCH /me accepts what CmsRemote.registerUser sends, including a guest saving its profile', async () => {
  const guest = (await call('post', '/auth/guest', {})).body.data;
  const body = { name: 'Asha Rao', handle: '@asha.rao', city: 'Chennai', college: 'Law College', bio: 'b'.repeat(80), goalId: 'clat', phone: '+91 98765 43210' };
  const res = await call('patch', '/me', body, guest.accessToken);
  assert.strictEqual(res.status, 200, JSON.stringify(res.body));
  assert.strictEqual(res.body.data.name, 'Asha Rao');
  // and the fields the client deliberately never sends are refused if someone tries
  for (const bad of [{ isPro: true }, { lifetimeXp: 9999 }, { coins: 5 }]) assert.strictEqual((await call('patch', '/me', bad, guest.accessToken)).status, 400);
});

test('DELETE /me with the confirmation word is what the app calls to delete the account', async () => {
  const reg = (await call('post', '/auth/register', { email: uniqueEmail(), password: PASSWORD })).body.data;
  assert.strictEqual((await call('delete', '/me', { confirm: 'DELETE' }, reg.accessToken)).status, 200);
});

test('published CMS content: the shape CmsRemote.fetch reads, readable without a token', async () => {
  await pg.query('delete from public.cms_content_history'); await pg.query('delete from public.cms_content');
  const empty = await call('get', '/cms/content');
  assert.deepStrictEqual(Object.keys(empty.body.data).sort(), ['data', 'updatedAt', 'version']);
  const email = uniqueEmail();
  const admin = (await call('post', '/auth/register', { email, password: PASSWORD })).body.data;
  await pg.query(`update public.auth_accounts set role = 'admin' where user_id = $1`, [admin.user.id]);
  const tok = (await call('post', '/auth/login', { email, password: PASSWORD })).body.data.accessToken;
  assert.strictEqual((await call('put', '/admin/cms/content', { data: { tips: [{ id: 't1' }] } }, tok)).status, 200);
  const full = await call('get', '/cms/content');
  assert.deepStrictEqual(full.body.data.data, { tips: [{ id: 't1' }] });
  const list = await call('get', '/admin/learners?limit=500', undefined, tok);
  assert.strictEqual(list.status, 200);
  assert.ok(Array.isArray(list.body.data));
});
