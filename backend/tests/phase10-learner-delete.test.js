// Admin learner removal: default = close the account (row kept); ?permanent=true = delete the whole record.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase, CMS_RESET_SQL } = require('./helpers/db');
const { resetState, uniqueEmail, PASSWORD } = require('./helpers/backend-auth');
const app = require('../src/app');
const db = require('../src/config/database');
const seed = require('../src/data/seed/cms-content.json');
const { createPostgresContentRepository } = require('../src/repositories/postgres-content.repository');

let pg; let admin;
const call = (method, p, body, token, headers = {}) => {
  let r = request(app)[method](`/api/v1${p}`);
  if (token) r = r.set('Authorization', `Bearer ${token}`);
  for (const [k, v] of Object.entries(headers)) r = r.set(k, v);
  return body === undefined ? r : r.send(body);
};
const register = async (role = 'learner') => {
  const email = uniqueEmail();
  const d = (await call('post', '/auth/register', { email, password: PASSWORD, name: 'Test Person' })).body.data;
  if (role === 'admin') {
    await pg.query(`update public.auth_accounts set role = 'admin' where user_id = $1`, [d.user.id]);
    d.accessToken = (await call('post', '/auth/login', { email, password: PASSWORD })).body.data.accessToken;
  }
  return { email, ...d };
};
const A = (m, p, body) => call(m, p, body, admin.accessToken);
const n = async (sql, p) => (await pg.query(sql, p)).rows[0].n;
const rows = async (id) => ({
  profile: await n('select count(*)::int n from public.user_profiles where user_id = $1', [id]),
  account: await n('select count(*)::int n from public.auth_accounts where user_id = $1', [id]),
  settings: await n('select count(*)::int n from public.user_settings where user_id = $1', [id]),
  stats: await n('select count(*)::int n from public.user_stats where user_id = $1', [id]),
  sessions: await n('select count(*)::int n from public.auth_refresh_tokens where user_id = $1', [id]).catch(() => 0),
});

before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });
beforeEach(async () => { resetState(); await pg.exec(CMS_RESET_SQL); admin = await register('admin'); });

test('default delete closes the account and keeps the row; ?permanent=true removes every row of the user, including the uuid', async () => {
  const u = await register();
  const before = await rows(u.user.id);
  assert.deepStrictEqual([before.profile, before.account, before.settings, before.stats], [1, 1, 1, 1]);

  const soft = await A('delete', `/admin/learners/${u.user.id}`);
  assert.deepStrictEqual([soft.status, soft.body.data.status], [200, 'deleted']);
  assert.strictEqual((await rows(u.user.id)).profile, 1, 'the default keeps the (scrubbed) row');
  assert.strictEqual((await A('delete', `/admin/learners/${u.user.id}`)).status, 404, 'a closed account is not in the learner list any more');

  const hard = await A('delete', `/admin/learners/${u.user.id}?permanent=true`);
  assert.deepStrictEqual([hard.status, hard.body.data.permanent, hard.body.data.id], [200, true, u.user.id]);
  const after = await rows(u.user.id);
  assert.deepStrictEqual([after.profile, after.account, after.settings, after.stats, after.sessions], [0, 0, 0, 0, 0]);
  assert.strictEqual((await A('delete', `/admin/learners/${u.user.id}?permanent=true`)).status, 404, 'already gone');
});

test('permanent delete of an active learner removes the whole record at once, with the history that belongs to them', async () => {
  const keep = await register();
  const u = await register();
  await pg.query(`insert into public.saved_items (user_id, item_type, item_id) values ($1, 'tip', 't1')`, [u.user.id]);
  await pg.query(`insert into public.saved_items (user_id, item_type, item_id) values ($1, 'tip', 't1')`, [keep.user.id]);
  const hard = await A('delete', `/admin/learners/${u.user.id}?permanent=true`);
  assert.strictEqual(hard.status, 200, JSON.stringify(hard.body));
  assert.strictEqual(await n('select count(*)::int n from public.saved_items where user_id = $1', [u.user.id]), 0);
  assert.strictEqual(await n('select count(*)::int n from public.saved_items where user_id = $1', [keep.user.id]), 1, 'other users are untouched');
  assert.strictEqual((await rows(keep.user.id)).profile, 1);
  // the deleted learner's old token no longer works
  assert.strictEqual((await call('get', '/me', undefined, u.accessToken)).status, 401);
});

test('permanent delete refuses yourself, other admins, bad input, learners and anonymous callers', async () => {
  const other = await register('admin');
  assert.strictEqual((await A('delete', `/admin/learners/${admin.user.id}?permanent=true`)).body.error.code, 'CANNOT_REMOVE_SELF');
  assert.strictEqual((await A('delete', `/admin/learners/${other.user.id}?permanent=true`)).body.error.code, 'CANNOT_REMOVE_ADMIN');
  assert.strictEqual((await rows(other.user.id)).profile, 1);
  assert.strictEqual((await A('delete', `/admin/learners/${admin.user.id.replace(/.$/, '0')}?permanent=maybe`)).status, 400);
  const u = await register();
  assert.strictEqual((await call('delete', `/admin/learners/${u.user.id}?permanent=true`, undefined, u.accessToken)).status, 403);
  assert.strictEqual((await call('delete', `/admin/learners/${u.user.id}?permanent=true`)).status, 401);
  assert.strictEqual((await rows(u.user.id)).profile, 1);
});
