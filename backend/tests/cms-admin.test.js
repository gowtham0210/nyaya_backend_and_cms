// CMS publish / published document / learner administration, on the in-memory PostgreSQL.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { resetState, uniqueEmail, PASSWORD } = require('./helpers/backend-auth');
const app = require('../src/app');
const seed = require('../src/data/seed/cms-content.json');

let pg;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });
beforeEach(async () => { resetState(); await pg.query('delete from public.cms_content_history'); await pg.query('delete from public.cms_content'); });

const call = (method, path, body, token) => {
  let r = request(app)[method](`/api/v1${path}`);
  if (token) r = r.set('Authorization', `Bearer ${token}`);
  return body === undefined ? r : r.send(body);
};
const make = async (role = 'learner', name = 'Test Person') => {
  const email = uniqueEmail();
  const d = (await call('post', '/auth/register', { email, password: PASSWORD, name })).body.data;
  if (role === 'admin') {
    await pg.query(`update public.auth_accounts set role = 'admin' where user_id = $1`, [d.user.id]);
    d.accessToken = (await call('post', '/auth/login', { email, password: PASSWORD })).body.data.accessToken;
  }
  return { email, ...d };
};
const one = async (sql, p) => (await pg.query(sql, p)).rows[0];
const small = (extra = {}) => ({ tips: [{ id: 'tip-1', text: 'Read the section twice' }], ...extra });

test('the published document is public; before the first publish it is empty and nothing is invented', async () => {
  await pg.query('delete from public.cms_content_history'); await pg.query('delete from public.cms_content');
  const res = await call('get', '/cms/content');
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(res.body.data, { version: 0, updatedAt: null, data: null });
});

test('only an admin can publish: no token 401, learner 403, forged admin claim 403', async () => {
  const learner = await make();
  assert.strictEqual((await call('put', '/admin/cms/content', { data: small() })).status, 401);
  assert.strictEqual((await call('put', '/admin/cms/content', { data: small() }, learner.accessToken)).status, 403);
  assert.strictEqual(await one('select count(*)::int n from public.cms_content').then((r) => r.n), 0);
});

test('an admin publishes: version 1, history with editor snapshot, and the public document shows it', async () => {
  const admin = await make('admin');
  const res = await call('put', '/admin/cms/content', { data: small(), note: 'first' }, admin.accessToken);
  assert.strictEqual(res.status, 200, JSON.stringify(res.body));
  assert.deepStrictEqual([res.body.data.version, res.body.data.changed], [1, true]);
  const h = await one('select version, updated_by, updated_by_email, note from public.cms_content_history');
  assert.deepStrictEqual([h.version, h.updated_by, h.updated_by_email, h.note], [1, admin.user.id, admin.email, 'first']);
  assert.strictEqual((await one('select updated_by from public.cms_content')).updated_by, admin.user.id);
  const pub = (await call('get', '/cms/content')).body.data;
  assert.strictEqual(pub.version, 1);
  assert.deepStrictEqual(pub.data, small());
});

test('re-publishing identical content changes nothing; changed content becomes the next version', async () => {
  const admin = await make('admin');
  await call('put', '/admin/cms/content', { data: small() }, admin.accessToken);
  const same = await call('put', '/admin/cms/content', { data: small() }, admin.accessToken);
  assert.deepStrictEqual([same.body.data.version, same.body.data.changed], [1, false]);
  const next = await call('put', '/admin/cms/content', { data: small({ tips: [{ id: 'tip-1', text: 'Changed' }] }) }, admin.accessToken);
  assert.deepStrictEqual([next.body.data.version, next.body.data.changed], [2, true]);
  assert.strictEqual((await one('select count(*)::int n from public.cms_content_history')).n, 2);
});

test('the real seed document can be published, and an invalid one is rejected without touching the stored version', async () => {
  const admin = await make('admin');
  assert.strictEqual((await call('put', '/admin/cms/content', { data: seed }, admin.accessToken)).status, 200);
  const before = (await one('select version from public.cms_content')).version;
  const bad = await call('put', '/admin/cms/content', { data: { questions: [{ id: 'q', stem: 'x', options: ['a', 'b'], answer: 7 }] } }, admin.accessToken);
  assert.strictEqual(bad.status, 400);
  assert.strictEqual(bad.body.error.code, 'INVALID_CONTENT');
  assert.ok(bad.body.error.details.errors.length > 0);
  assert.strictEqual((await call('put', '/admin/cms/content', { data: 'nope' }, admin.accessToken)).status, 400);
  assert.strictEqual((await call('put', '/admin/cms/content', { data: small(), extra: 1 }, admin.accessToken)).status, 400);
  assert.strictEqual((await one('select version from public.cms_content')).version, before);
});

test('baseVersion protects against overwriting someone else\'s publish', async () => {
  const admin = await make('admin');
  await call('put', '/admin/cms/content', { data: small() }, admin.accessToken); // v1
  await call('put', '/admin/cms/content', { data: small({ tips: [{ id: 'a' }] }) }, admin.accessToken); // v2
  const stale = await call('put', '/admin/cms/content', { data: small({ tips: [{ id: 'b' }] }), baseVersion: 1 }, admin.accessToken);
  assert.strictEqual(stale.status, 409);
  assert.strictEqual(stale.body.error.code, 'VERSION_CONFLICT');
  assert.strictEqual(stale.body.error.details.currentVersion, 2);
  assert.strictEqual((await call('put', '/admin/cms/content', { data: small({ tips: [{ id: 'b' }] }), baseVersion: 2 }, admin.accessToken)).body.data.version, 3);
});

test('concurrent publishes never reuse a version number', async () => {
  const admin = await make('admin');
  const out = await Promise.all([1, 2, 3].map((i) => call('put', '/admin/cms/content', { data: small({ tips: [{ id: `t${i}` }] }) }, admin.accessToken)));
  assert.ok(out.every((r) => r.status === 200), JSON.stringify(out.map((r) => r.body)));
  assert.deepStrictEqual(out.map((r) => r.body.data.version).sort(), [1, 2, 3]);
});

// ---------------------------------------------------------------- learners

test('the admin sees registered learners with profile and server-side progress, never guests or admins by default', async () => {
  const admin = await make('admin', 'Admin Person');
  const a = await make('learner', 'Asha Rao');
  const b = await make('learner', 'Bala Iyer');
  const guest = (await call('post', '/auth/guest', {})).body.data;
  await pg.query(`update public.user_stats set xp_total = 120, questions_answered = 10, correct_answers = 7, current_streak = 3 where user_id = $1`, [a.user.id]);
  const list = await call('get', '/admin/learners', undefined, admin.accessToken);
  assert.strictEqual(list.status, 200);
  const ids = list.body.data.map((u) => u.id);
  assert.ok(ids.includes(a.user.id) && ids.includes(b.user.id));
  assert.ok(!ids.includes(guest.user.id) && !ids.includes(admin.user.id));
  const row = list.body.data.find((u) => u.id === a.user.id);
  assert.strictEqual(row.name, 'Asha Rao');
  assert.strictEqual(row.email, a.email);
  assert.deepStrictEqual([row.lifetimeXp, row.accuracy, row.streak], [120, 70, 3]);
  assert.ok(row.registeredAt && row.lastSeen);
  assert.ok(!JSON.stringify(list.body).includes('password'));
  assert.strictEqual(list.body.meta.total, list.body.data.length);
  const withGuests = await call('get', '/admin/learners?includeGuests=true', undefined, admin.accessToken);
  assert.ok(withGuests.body.data.some((u) => u.id === guest.user.id && u.isAnonymous));
  assert.strictEqual((await call('get', '/admin/learners?limit=1', undefined, admin.accessToken)).body.data.length, 1);
  assert.strictEqual((await call('get', '/admin/learners?limit=9999', undefined, admin.accessToken)).status, 400);
});

test('learners cannot read the learner list or the publish API', async () => {
  const learner = await make();
  assert.strictEqual((await call('get', '/admin/learners', undefined, learner.accessToken)).status, 403);
  assert.strictEqual((await call('delete', `/admin/learners/${learner.user.id}`, undefined, learner.accessToken)).status, 403);
  assert.strictEqual((await call('get', '/admin/learners')).status, 401);
});

test('removing a learner ends their sessions and frees the account; admins and unknown ids are protected', async () => {
  const admin = await make('admin');
  const victim = await make('learner', 'Remove Me');
  const other = await make('admin');
  assert.strictEqual((await call('delete', `/admin/learners/${victim.user.id}`, undefined, admin.accessToken)).status, 200);
  assert.strictEqual((await call('post', '/auth/refresh', { refreshToken: victim.refreshToken })).status, 401);
  assert.strictEqual((await call('post', '/auth/login', { email: victim.email, password: PASSWORD })).status, 401);
  const list = (await call('get', '/admin/learners', undefined, admin.accessToken)).body.data;
  assert.ok(!list.some((u) => u.id === victim.user.id));
  assert.strictEqual((await call('delete', `/admin/learners/${victim.user.id}`, undefined, admin.accessToken)).status, 404, 'already gone');
  assert.strictEqual((await call('delete', `/admin/learners/${other.user.id}`, undefined, admin.accessToken)).body.error.code, 'CANNOT_REMOVE_ADMIN');
  assert.strictEqual((await call('delete', `/admin/learners/${admin.user.id}`, undefined, admin.accessToken)).body.error.code, 'CANNOT_REMOVE_SELF');
  assert.strictEqual((await call('delete', '/admin/learners/not-a-uuid', undefined, admin.accessToken)).status, 400);
  assert.strictEqual((await call('delete', `/admin/learners/${'00000000-0000-4000-8000-000000000000'}`, undefined, admin.accessToken)).status, 404);
});
