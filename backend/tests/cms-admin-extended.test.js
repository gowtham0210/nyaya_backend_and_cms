// CMS admin API: history and restore, learner search/detail/status, authorization sweep, sensitive-data sweep, audit log.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { resetState, uniqueEmail, PASSWORD } = require('./helpers/backend-auth');
const app = require('../src/app');

let pg;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });
beforeEach(async () => { resetState(); await pg.query('delete from public.cms_content_history'); await pg.query('delete from public.cms_content'); });

const call = (m, p, body, tok) => { let r = request(app)[m](`/api/v1${p}`); if (tok) r = r.set('Authorization', `Bearer ${tok}`); return body === undefined ? r : r.send(body); };
const make = async (role = 'learner', name = 'Test Person', extra = {}) => {
  const email = uniqueEmail();
  const d = (await call('post', '/auth/register', { email, password: PASSWORD, name })).body.data;
  if (role === 'admin') { await pg.query(`update public.auth_accounts set role = 'admin' where user_id = $1`, [d.user.id]); d.accessToken = (await call('post', '/auth/login', { email, password: PASSWORD })).body.data.accessToken; }
  if (extra.city) await pg.query('update public.user_profiles set city = $2 where user_id = $1', [d.user.id, extra.city]);
  return { email, ...d };
};
const doc = (id) => ({ tips: [{ id, text: `tip ${id}` }] });
const one = async (sql, p) => (await pg.query(sql, p)).rows[0];

// ---------------------------------------------------------------- authorization sweep

const ADMIN_ROUTES = [
  ['get', '/admin/cms/content/history'], ['get', '/admin/cms/content/history/1'], ['post', '/admin/cms/content/restore', { version: 1 }],
  ['put', '/admin/cms/content', { data: {} }], ['get', '/admin/learners'], ['get', '/admin/learners/00000000-0000-4000-8000-000000000000'],
  ['patch', '/admin/learners/00000000-0000-4000-8000-000000000000/status', { status: 'active' }], ['delete', '/admin/learners/00000000-0000-4000-8000-000000000000'],
];

test('EVERY admin route: no token 401, learner 403 (even with a forged admin claim), guest 403', async () => {
  const learner = await make();
  const guest = (await call('post', '/auth/guest', {})).body.data;
  const { SignJWT } = require('jose'); const config = require('../src/config/env');
  const forged = await new SignJWT({ role: 'admin', is_anonymous: false, sid: require('jose').decodeJwt(learner.accessToken).sid }).setProtectedHeader({ alg: 'HS256' })
    .setSubject(learner.user.id).setIssuer(config.jwt.issuer).setAudience(config.jwt.audience).setIssuedAt().setExpirationTime('5m').sign(new TextEncoder().encode(config.jwt.secret));
  for (const [m, p, b] of ADMIN_ROUTES) {
    assert.strictEqual((await call(m, p, b)).status, 401, `${m} ${p} without token`);
    for (const tok of [learner.accessToken, guest.accessToken, forged]) assert.strictEqual((await call(m, p, b, tok)).status, 403, `${m} ${p} as non-admin`);
  }
  assert.strictEqual(await one('select count(*)::int n from public.cms_content').then((r) => r.n), 0, 'nothing was written');
});

test('the public document stays public and a deactivated or deleted admin loses access immediately', async () => {
  assert.strictEqual((await call('get', '/cms/content')).status, 200);
  const admin = await make('admin');
  assert.strictEqual((await call('get', '/admin/learners', undefined, admin.accessToken)).status, 200);
  await pg.query(`update public.user_profiles set status = 'deactivated' where user_id = $1`, [admin.user.id]);
  assert.strictEqual((await call('get', '/admin/learners', undefined, admin.accessToken)).status, 403);
  await pg.query(`update public.auth_accounts set role = 'learner' where user_id = $1`, [admin.user.id]);
  await pg.query(`update public.user_profiles set status = 'active' where user_id = $1`, [admin.user.id]);
  assert.strictEqual((await call('get', '/admin/learners', undefined, admin.accessToken)).status, 403, 'role revoked in the database applies to the still-valid token');
});

// ---------------------------------------------------------------- history and restore

test('history lists every version newest first with the editor, note and size, but not the content', async () => {
  const a = await make('admin');
  for (const id of ['a', 'b', 'c']) await call('put', '/admin/cms/content', { data: doc(id), note: `note ${id}` }, a.accessToken);
  const res = await call('get', '/admin/cms/content/history', undefined, a.accessToken);
  assert.deepStrictEqual(res.body.data.map((h) => h.version), [3, 2, 1]);
  assert.deepStrictEqual(res.body.data.map((h) => h.isCurrent), [true, false, false]);
  assert.strictEqual(res.body.data[0].updatedByEmail, a.email);
  assert.strictEqual(res.body.data[0].note, 'note c');
  assert.ok(res.body.data[0].sizeBytes > 0 && !('data' in res.body.data[0]));
  assert.strictEqual(res.body.meta.total, 3);
  assert.deepStrictEqual((await call('get', '/admin/cms/content/history?limit=1&offset=1', undefined, a.accessToken)).body.data.map((h) => h.version), [2]);
  assert.strictEqual((await call('get', '/admin/cms/content/history?limit=0', undefined, a.accessToken)).status, 400);
});

test('one version can be read in full; unknown or malformed versions are refused', async () => {
  const a = await make('admin');
  await call('put', '/admin/cms/content', { data: doc('a') }, a.accessToken);
  await call('put', '/admin/cms/content', { data: doc('b') }, a.accessToken);
  const v1 = (await call('get', '/admin/cms/content/history/1', undefined, a.accessToken)).body.data;
  assert.deepStrictEqual([v1.version, v1.data, v1.isCurrent], [1, doc('a'), false]);
  assert.strictEqual((await call('get', '/admin/cms/content/history/99', undefined, a.accessToken)).status, 404);
  assert.strictEqual((await call('get', '/admin/cms/content/history/abc', undefined, a.accessToken)).status, 400);
});

test('restore publishes an old version again as a NEW version and never rewrites history', async () => {
  const a = await make('admin');
  await call('put', '/admin/cms/content', { data: doc('a') }, a.accessToken);
  await call('put', '/admin/cms/content', { data: doc('b') }, a.accessToken);
  const r = await call('post', '/admin/cms/content/restore', { version: 1 }, a.accessToken);
  assert.deepStrictEqual([r.status, r.body.data.version, r.body.data.restoredFrom, r.body.data.changed], [200, 3, 1, true]);
  assert.deepStrictEqual((await call('get', '/cms/content')).body.data.data, doc('a'));
  const h = (await pg.query('select version, note from public.cms_content_history order by version')).rows;
  assert.deepStrictEqual(h.map((x) => x.version), [1, 2, 3]);
  assert.strictEqual(h[2].note, 'Restored from version 1');
  assert.strictEqual((await call('post', '/admin/cms/content/restore', { version: 3 }, a.accessToken)).body.data.changed, false, 'restoring what is already live changes nothing');
  assert.strictEqual((await call('post', '/admin/cms/content/restore', { version: 42 }, a.accessToken)).status, 404);
  assert.strictEqual((await call('post', '/admin/cms/content/restore', { version: 0 }, a.accessToken)).status, 400);
});

test('the very first publishes racing each other (no row to lock yet) still get distinct versions', async () => {
  const a = await make('admin');
  const out = await Promise.all(['x', 'y', 'z', 'w'].map((id) => call('put', '/admin/cms/content', { data: doc(id) }, a.accessToken)));
  assert.ok(out.every((r) => r.status === 200), JSON.stringify(out.map((r) => r.body.error)));
  assert.deepStrictEqual(out.map((r) => r.body.data.version).sort(), [1, 2, 3, 4]);
  const cur = await one('select version, data from public.cms_content');
  const last = await one('select data from public.cms_content_history where version = $1', [cur.version]);
  assert.deepStrictEqual(cur.data, last.data, 'the live document equals the newest history entry');
});

// ---------------------------------------------------------------- learners

test('learner search, status filter, sort and paging', async () => {
  const a = await make('admin');
  const asha = await make('learner', 'Asha Rao', { city: 'Chennai' });
  const bala = await make('learner', 'Bala Iyer', { city: 'Madurai' });
  const chitra = await make('learner', 'Chitra 100%', { city: 'Chennai' });
  await pg.query('update public.user_stats set xp_total = 500 where user_id = $1', [bala.user.id]);
  await pg.query('delete from public.user_profiles where user_id <> all ($1::uuid[])', [[a, asha, bala, chitra].map((u) => u.user.id)]); // earlier tests' learners
  const list = async (qs) => (await call('get', `/admin/learners${qs}`, undefined, a.accessToken)).body;
  const names = async (qs) => (await list(qs)).data.map((u) => u.name);
  assert.deepStrictEqual(await names('?q=asha'), ['Asha Rao']);
  assert.deepStrictEqual((await names('?q=chennai')).sort(), ['Asha Rao', 'Chitra 100%']);
  assert.deepStrictEqual(await names(`?q=${encodeURIComponent(asha.email.toUpperCase())}`), ['Asha Rao'], 'e-mail match ignores case');
  assert.deepStrictEqual(await names('?q=%25'), ['Chitra 100%'], 'a literal % is not a wildcard');
  assert.deepStrictEqual(await names('?q=nobody-here'), []);
  assert.deepStrictEqual(await names('?sort=name'), ['Asha Rao', 'Bala Iyer', 'Chitra 100%']);
  assert.strictEqual((await names('?sort=xp'))[0], 'Bala Iyer');
  const page = await list('?sort=name&limit=2&offset=2');
  assert.deepStrictEqual([page.data.map((u) => u.name), page.meta.total], [['Chitra 100%'], 3]);
  await call('patch', `/admin/learners/${asha.user.id}/status`, { status: 'deactivated' }, a.accessToken);
  assert.deepStrictEqual(await names('?status=deactivated'), ['Asha Rao']);
  assert.strictEqual((await names('?status=active')).includes('Asha Rao'), false);
  assert.strictEqual((await call('get', '/admin/learners?sort=password', undefined, a.accessToken)).status, 400);
  assert.strictEqual((await call('get', `/admin/learners?q=${'x'.repeat(101)}`, undefined, a.accessToken)).status, 400);
  assert.ok(chitra);
});

test('SQL-looking search text is just text', async () => {
  const a = await make('admin');
  const r = await call('get', `/admin/learners?q=${encodeURIComponent("'; drop table public.user_profiles; --")}`, undefined, a.accessToken);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(await one('select count(*)::int n from public.user_profiles').then((x) => x.n > 0), true);
});

test('learner detail: profile, progress and activity counts; unknown, deleted and admin ids are 404', async () => {
  const a = await make('admin');
  const l = await make('learner', 'Detail Person', { city: 'Salem' });
  await call('put', '/me/saved/law/bns-103', undefined, l.accessToken);
  const d = (await call('get', `/admin/learners/${l.user.id}`, undefined, a.accessToken)).body.data;
  assert.deepStrictEqual([d.id, d.name, d.city, d.email, d.activity.savedItems, d.activity.quizSessions], [l.user.id, 'Detail Person', 'Salem', l.email, 1, 0]);
  assert.strictEqual((await call('get', `/admin/learners/${a.user.id}`, undefined, a.accessToken)).status, 404, 'admins are not learners');
  assert.strictEqual((await call('get', '/admin/learners/00000000-0000-4000-8000-000000000000', undefined, a.accessToken)).status, 404);
  assert.strictEqual((await call('get', '/admin/learners/not-a-uuid', undefined, a.accessToken)).status, 400);
  await call('delete', `/admin/learners/${l.user.id}`, undefined, a.accessToken);
  assert.strictEqual((await call('get', `/admin/learners/${l.user.id}`, undefined, a.accessToken)).status, 404);
});

test('deactivating a learner ends their sessions; reactivating lets them back; admins cannot be targeted', async () => {
  const a = await make('admin');
  const l = await make();
  assert.strictEqual((await call('patch', `/admin/learners/${l.user.id}/status`, { status: 'deactivated' }, a.accessToken)).body.data.status, 'deactivated');
  assert.strictEqual((await call('post', '/auth/refresh', { refreshToken: l.refreshToken })).status, 401);
  assert.strictEqual((await call('get', '/me', undefined, l.accessToken)).body.error.code, 'ACCOUNT_DEACTIVATED');
  assert.strictEqual((await call('patch', `/admin/learners/${l.user.id}/status`, { status: 'active' }, a.accessToken)).status, 200);
  const back = (await call('post', '/auth/login', { email: l.email, password: PASSWORD })).body.data;
  assert.strictEqual((await call('get', '/me', undefined, back.accessToken)).status, 200);
  assert.strictEqual((await call('patch', `/admin/learners/${a.user.id}/status`, { status: 'deactivated' }, a.accessToken)).status, 404);
  assert.strictEqual((await call('patch', `/admin/learners/${l.user.id}/status`, { status: 'deleted' }, a.accessToken)).status, 400);
  assert.strictEqual((await call('patch', `/admin/learners/${l.user.id}/status`, { status: 'active', role: 'admin' }, a.accessToken)).status, 400);
});

// ---------------------------------------------------------------- sensitive data and audit

test('no admin response ever contains a password, hash, token or secret', async () => {
  const a = await make('admin');
  const l = await make();
  await call('put', '/admin/cms/content', { data: doc('a') }, a.accessToken);
  const bodies = [];
  for (const [m, p, b] of [['get', '/admin/learners'], ['get', `/admin/learners/${l.user.id}`], ['get', '/admin/cms/content/history'], ['get', '/admin/cms/content/history/1'], ['get', '/cms/content'],
    ['put', '/admin/cms/content', { data: doc('a') }], ['post', '/admin/cms/content/restore', { version: 1 }], ['patch', `/admin/learners/${l.user.id}/status`, { status: 'deactivated' }]]) {
    bodies.push(JSON.stringify((await call(m, p, b, a.accessToken)).body));
  }
  const all = bodies.join('\n');
  for (const needle of ['argon2', '$2a$', '$2b$', 'passwordHash', 'password_hash', 'refreshToken', 'refresh_token', 'token_hash', 'jwt', PASSWORD, l.refreshToken, l.accessToken, a.accessToken]) {
    assert.ok(!all.toLowerCase().includes(String(needle).toLowerCase()), `response contains "${String(needle).slice(0, 12)}"`);
  }
  for (const k of ['password', 'hash', 'secret', 'failed_attempts', 'locked']) assert.ok(!new RegExp(`"[a-zA-Z_]*${k}[a-zA-Z_]*":`, 'i').test(all), `a field name contains "${k}"`);
});

test('admin actions are written to the server log with ids only: no e-mail, name or content', async () => {
  const a = await make('admin');
  const l = await make('learner', 'Private Name');
  const lines = [];
  const orig = console.info; console.info = (s) => lines.push(String(s));
  try {
    await call('put', '/admin/cms/content', { data: doc('secret-text') }, a.accessToken);
    await call('patch', `/admin/learners/${l.user.id}/status`, { status: 'deactivated' }, a.accessToken);
    await call('delete', `/admin/learners/${l.user.id}`, undefined, a.accessToken);
  } finally { console.info = orig; }
  const audits = lines.filter((x) => x.includes('"audit"')).map((x) => JSON.parse(x));
  assert.deepStrictEqual(audits.map((x) => x.audit), ['cms.publish', 'learner.deactivate', 'learner.delete']);
  assert.ok(audits.every((x) => x.by === a.user.id));
  assert.strictEqual(audits[2].target, l.user.id);
  const text = lines.join('\n');
  for (const secret of [a.email, l.email, 'Private Name', 'secret-text']) assert.ok(!text.includes(secret));
});
