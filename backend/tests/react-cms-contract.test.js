// The backend side of the React CMS contract (cms-web/src/api.ts): CORS from http://localhost:8100, admin identity,
// versioned publish, answer stripping for learners, learner administration. In-memory PostgreSQL only.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { resetState, uniqueEmail, PASSWORD } = require('./helpers/backend-auth');
const app = require('../src/app');
const seed = require('../src/data/seed/cms-content.json');

const ORIGIN = 'http://localhost:8100';
let pg;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });
beforeEach(async () => { resetState(); await pg.query('delete from public.cms_content_history'); await pg.query('delete from public.cms_content'); });

const call = (method, path, body, token) => {
  let r = request(app)[method](`/api/v1${path}`).set('Origin', ORIGIN);
  if (token) r = r.set('Authorization', `Bearer ${token}`);
  return body === undefined ? r : r.send(body);
};
const make = async (admin = false, name = 'Test Person') => {
  const email = uniqueEmail();
  const d = (await call('post', '/auth/register', { email, password: PASSWORD, name })).body.data;
  if (admin) await pg.query(`update public.auth_accounts set role = 'admin' where user_id = $1`, [d.user.id]);
  return { email, ...(await call('post', '/auth/login', { email, password: PASSWORD })).body.data };
};
const one = async (sql, p) => (await pg.query(sql, p)).rows[0];

test('CORS: the React CMS origin passes the preflight for login, publish and delete; another origin gets no header', async () => {
  for (const [method, path] of [['POST', '/auth/login'], ['POST', '/auth/refresh'], ['PUT', '/admin/cms/content'], ['DELETE', '/admin/learners/x']]) {
    const res = await request(app).options(`/api/v1${path}`).set('Origin', ORIGIN)
      .set('Access-Control-Request-Method', method).set('Access-Control-Request-Headers', 'content-type,authorization');
    assert.strictEqual(res.status, 204, `${method} ${path}`);
    assert.strictEqual(res.headers['access-control-allow-origin'], ORIGIN);
    assert.match(res.headers['access-control-allow-methods'], new RegExp(method));
  }
  const bad = await request(app).options('/api/v1/auth/login').set('Origin', 'http://localhost:9999').set('Access-Control-Request-Method', 'POST');
  assert.strictEqual(bad.headers['access-control-allow-origin'], undefined);
});

test('admin identity: /me/account lists the admin role only for an account that has it in the database', async () => {
  const learner = await make();
  const admin = await make(true);
  assert.deepStrictEqual((await call('get', '/me/account', undefined, learner.accessToken)).body.data.roles, ['learner']);
  assert.deepStrictEqual((await call('get', '/me/account', undefined, admin.accessToken)).body.data.roles, ['learner', 'admin']);
  assert.strictEqual((await call('get', '/admin/learners?limit=1', undefined, learner.accessToken)).status, 403);
  assert.strictEqual((await call('get', '/admin/cms/content')).status, 401);
});

test('load and save: empty before the first publish, versioned afterwards, answers only for admins', async () => {
  const admin = await make(true);
  const empty = await call('get', '/admin/cms/content', undefined, admin.accessToken);
  assert.deepStrictEqual([empty.status, empty.body.data.version, empty.body.data.data], [200, 0, null]);

  const first = await call('put', '/admin/cms/content', { data: seed }, admin.accessToken);
  assert.deepStrictEqual([first.status, first.body.data.version], [200, 1]);
  const edited = structuredClone(seed);
  edited.questions[0].stem += ' (edited)';
  const second = await call('put', '/admin/cms/content', { data: edited, baseVersion: 1 }, admin.accessToken);
  assert.deepStrictEqual([second.status, second.body.data.version, second.body.data.changed], [200, 2, true]);
  assert.strictEqual((await one('select data from public.cms_content')).data.questions[0].stem, edited.questions[0].stem);

  const stale = await call('put', '/admin/cms/content', { data: seed, baseVersion: 1 }, admin.accessToken);
  assert.deepStrictEqual([stale.status, stale.body.error.code], [409, 'VERSION_CONFLICT']);
  assert.strictEqual((await one('select version from public.cms_content')).version, 2);

  const full = (await call('get', '/admin/cms/content', undefined, admin.accessToken)).body.data;
  assert.ok(full.data.questions[0].answer !== undefined);
  const pub = (await call('get', '/cms/content')).body.data;
  assert.strictEqual(pub.data.questions[0].answer, undefined);
  assert.strictEqual(pub.data.questions[0].stem, edited.questions[0].stem);
});

test('an invalid document is a 400 INVALID_CONTENT with the reasons; a learner gets 403; nothing is written', async () => {
  const admin = await make(true);
  const learner = await make();
  const bad = await call('put', '/admin/cms/content', { data: { questions: 'not a list' } }, admin.accessToken);
  assert.strictEqual(bad.status, 400);
  assert.strictEqual(bad.body.error.code, 'INVALID_CONTENT');
  assert.ok(bad.body.error.details.errors.length > 0);
  assert.strictEqual((await call('put', '/admin/cms/content', { data: seed }, learner.accessToken)).status, 403);
  assert.strictEqual((await one('select count(*)::int n from public.cms_content')).n, 0);
});

test('learner list has the fields the CMS shows, never lists admins, and delete removes the learner from the list', async () => {
  const admin = await make(true, 'CMS Admin');
  const l = await make(false, 'Asha Rao');
  const list = (await call('get', '/admin/learners?limit=500', undefined, admin.accessToken)).body.data;
  const mine = list.find((u) => u.id === l.user.id);
  assert.ok(mine);
  for (const k of ['name', 'handle', 'city', 'lifetimeXp', 'lastSeen', 'registeredAt']) assert.ok(k in mine, k);
  assert.ok(!list.some((u) => u.id === admin.user.id));
  assert.strictEqual((await call('delete', `/admin/learners/${l.user.id}`, undefined, admin.accessToken)).status, 200);
  assert.ok(!(await call('get', '/admin/learners?limit=500', undefined, admin.accessToken)).body.data.some((u) => u.id === l.user.id));
});
