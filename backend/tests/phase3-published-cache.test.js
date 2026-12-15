// GET /cms/content (the app's start-up request) must not rebuild the document from ~20 tables on every call: that took ~2.3 s through the
// tunnel to the shared database and exceeded the Flutter app's 2 s timeout. It reuses a copy while the content version is unchanged,
// and every change shows at once.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase, CMS_RESET_SQL } = require('./helpers/db');
const { resetState, uniqueEmail, PASSWORD } = require('./helpers/backend-auth');
const app = require('../src/app');
const db = require('../src/config/database');
const cmsService = require('../src/services/cms.service');
const seed = require('../src/data/seed/cms-content.json');

let pg; let admin;
const call = (method, p, body, token) => {
  let r = request(app)[method](`/api/v1${p}`);
  if (token) r = r.set('Authorization', `Bearer ${token}`);
  return body === undefined ? r : r.send(body);
};
const A = (m, p, body) => call(m, p, body, admin.accessToken);

before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });
beforeEach(async () => {
  resetState(); await pg.exec(CMS_RESET_SQL);
  const email = uniqueEmail();
  const d = (await call('post', '/auth/register', { email, password: PASSWORD, name: 'Test Person' })).body.data;
  await pg.query(`update public.auth_accounts set role = 'admin' where user_id = $1`, [d.user.id]);
  admin = { accessToken: (await call('post', '/auth/login', { email, password: PASSWORD })).body.data.accessToken };
  const pub = await A('put', '/admin/cms/content', { data: seed, note: 'seed' });
  assert.strictEqual(pub.status, 200, JSON.stringify(pub.body));
  cmsService.invalidate && cmsService.invalidate();
});

/** Counts the database calls made while `fn` runs. */
async function counting(fn) {
  const q = db.query; const t = db.transaction; let queries = 0; let transactions = 0;
  db.query = (...a) => { queries += 1; return q(...a); };
  db.transaction = (...a) => { transactions += 1; return t(...a); };
  try { await fn(); } finally { db.query = q; db.transaction = t; }
  return { queries, transactions };
}

test('the second request for the published document costs one version lookup and no rebuild', async () => {
  const first = await call('get', '/cms/content');
  assert.strictEqual(first.status, 200);
  const cost = await counting(async () => { const r = await call('get', '/cms/content'); assert.strictEqual(r.status, 200); assert.deepStrictEqual(r.body, first.body); });
  assert.deepStrictEqual(cost, { queries: 1, transactions: 0 });
});

test('a content change shows immediately: item create, patch, delete and whole-document publish', async () => {
  const flash = async () => (await call('get', '/cms/content')).body.data.data.flashcards;
  const before = (await flash()).length;
  const c = await A('post', '/admin/cms/flashcards', { id: 'fc-cache-1', front: 'F', back: 'B' });
  assert.strictEqual(c.status, 201, JSON.stringify(c.body));
  assert.strictEqual((await flash()).length, before + 1);
  const p = await A('patch', '/admin/cms/flashcards/fc-cache-1', { front: 'F2', rowVersion: c.body.data.rowVersion });
  assert.strictEqual(p.status, 200, JSON.stringify(p.body));
  assert.strictEqual((await flash()).find((x) => x.id === 'fc-cache-1').front, 'F2');
  const d = await A('delete', '/admin/cms/flashcards/fc-cache-1', undefined);
  assert.strictEqual(d.status, 428);
  const del = await call('delete', '/admin/cms/flashcards/fc-cache-1', undefined, admin.accessToken).set('If-Match', String(p.body.data.rowVersion));
  assert.strictEqual(del.status, 200, JSON.stringify(del.body));
  assert.strictEqual((await flash()).length, before);
  const cur = (await call('get', '/cms/content')).body.data;
  const pub = await A('put', '/admin/cms/content', { data: { ...seed, flashcards: [] }, baseVersion: cur.version });
  assert.strictEqual(pub.status, 200, JSON.stringify(pub.body));
  assert.strictEqual((await flash()).length, 0);
});

test('a change made behind this process (another instance) is seen on the next request, without waiting for the cache to expire', async () => {
  const first = (await call('get', '/cms/content')).body.data;
  await pg.query(`update public.cms_content_state set version = version + 1`);
  await pg.query(`update public.cms_flashcards set front = 'changed elsewhere' where id = (select id from public.cms_flashcards order by id limit 1)`);
  const next = (await call('get', '/cms/content')).body.data;
  assert.strictEqual(next.version, first.version + 1);
  assert.ok(next.data.flashcards.some((f) => f.front === 'changed elsewhere'));
});

test('the cached copy cannot be altered by a caller, and the public view still hides answers', async () => {
  const a = await cmsService.getPublished();
  a.data.flashcards.length = 0;
  const b = await cmsService.getPublished();
  assert.ok(b.data.flashcards.length > 0);
  const pub = (await call('get', '/cms/content')).body.data.data;
  assert.ok(pub.questions.length > 0);
  for (const qn of pub.questions) for (const k of ['answer', 'explanation']) assert.ok(!(k in qn), `${k} leaked`);
});

test('if the version lookup fails the cached copy is served instead of an error', async () => {
  await call('get', '/cms/content');
  const q = db.query;
  db.query = (sql, ...r) => (/cms_content_state where id = 1/.test(sql) ? Promise.reject(new Error('down')) : q(sql, ...r));
  try {
    const r = await call('get', '/cms/content');
    assert.strictEqual(r.status, 200);
  } finally { db.query = q; }
});

test('an old copy is still current while the version is unchanged (no rebuild after the age limit)', async () => {
  await call('get', '/cms/content');
  const realNow = Date.now;
  Date.now = () => realNow() + 3600 * 1000; // an hour later
  try {
    const cost = await counting(async () => { assert.strictEqual((await call('get', '/cms/content')).status, 200); });
    assert.deepStrictEqual(cost, { queries: 1, transactions: 0 });
  } finally { Date.now = realNow; }
});
