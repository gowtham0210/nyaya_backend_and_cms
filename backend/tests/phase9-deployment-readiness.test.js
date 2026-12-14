// Phase 9 deployment-readiness: (1) PATCH /me never changes the sign-in e-mail; (2) item writes need the version the editor saw (428 / 409);
// (3) a content change reaches every backend instance at once (the cache compares the content version in the database).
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
const A = (m, p, body, h) => call(m, p, body, admin.accessToken, h);
const n = async (sql, p) => (await pg.query(sql, p)).rows[0].n;
const q = (id, extra = {}) => ({ id, subjectId: 'bns', topic: 'T', stem: `Stem ${id}`, options: ['a', 'b', 'c'], answer: 1, ...extra });
const rowVersion = async (p) => (await A('get', p)).body.data.rowVersion;

before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });
beforeEach(async () => { resetState(); await pg.exec(CMS_RESET_SQL); admin = await register('admin'); });

// ---------------------------------------------------------------- 1. PATCH /me and the sign-in e-mail
test('PATCH /me: the same e-mail is accepted as unchanged, a different one is refused and nothing in the request is applied', async () => {
  const u = await register();
  const me = (body) => call('patch', '/me', body, u.accessToken);
  const same = await me({ email: u.email.toUpperCase(), city: 'Chennai' });
  assert.strictEqual(same.status, 200, JSON.stringify(same.body));
  assert.strictEqual(same.body.data.city, 'Chennai', 'the other fields of the request are applied');
  assert.strictEqual(same.body.data.email, u.email);

  const diff = await me({ email: 'someone-else@example.com', city: 'Delhi', name: 'Changed' });
  assert.strictEqual(diff.status, 409);
  assert.strictEqual(diff.body.error.code, 'EMAIL_CHANGE_REQUIRES_VERIFICATION');
  const row = (await pg.query('select p.city, p.name, p.email as profile_email, a.email as login_email from public.user_profiles p join public.auth_accounts a using (user_id) where p.user_id = $1', [u.user.id])).rows[0];
  assert.deepStrictEqual([row.city, row.name, row.profile_email, row.login_email], ['Chennai', 'Test Person', u.email, u.email], 'nothing from the refused request was written; no drift between profile and login');
  assert.strictEqual((await me({ email: '' })).status, 409, 'clearing the e-mail is also a change');
  assert.strictEqual((await call('post', '/auth/login', { email: u.email, password: PASSWORD })).status, 200, 'the login is unchanged');
  assert.strictEqual((await call('post', '/auth/login', { email: 'someone-else@example.com', password: PASSWORD })).status, 401);
  assert.strictEqual(await n(`select count(*)::int n from public.auth_accounts where email = 'someone-else@example.com'`), 0);
  assert.strictEqual((await me({ email: 'not-an-email' })).status, 400, 'format validation is unchanged');
  assert.strictEqual((await me({ city: 'Pune' })).status, 200, 'requests without an e-mail are unaffected');
});

test('PATCH /me: a guest has no login e-mail, so the profile e-mail stays editable as before', async () => {
  const g = (await call('post', '/auth/guest', {})).body.data;
  const r = await call('patch', '/me', { email: 'guest-contact@example.com' }, g.accessToken);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.data.email, 'guest-contact@example.com');
});

// ---------------------------------------------------------------- 2. mandatory version on item writes
test('single items: PUT, PATCH and DELETE without a version are 428 and change nothing; a stale version is 409; the right one works', async () => {
  assert.strictEqual((await A('post', '/admin/cms/questions', q('v-1'))).status, 201, 'creating needs no version');
  const hist = await n('select count(*)::int n from public.cms_content_history');
  const ver = await n('select version n from public.cms_content_state');
  for (const [m, body] of [['put', q('v-1', { stem: 'No version' })], ['patch', { topic: 'No version' }], ['delete', undefined]]) {
    const r = await A(m, '/admin/cms/questions/v-1', body);
    assert.strictEqual(r.status, 428, `${m}: ${JSON.stringify(r.body)}`);
    assert.strictEqual(r.body.error.code, 'PRECONDITION_REQUIRED');
  }
  assert.strictEqual((await A('get', '/admin/cms/questions/v-1')).body.data.stem, 'Stem v-1', 'nothing changed');
  assert.strictEqual(await n('select count(*)::int n from public.cms_content_history'), hist, 'no version, no history row');
  assert.strictEqual(await n('select version n from public.cms_content_state'), ver);

  const v = await rowVersion('/admin/cms/questions/v-1');
  assert.strictEqual((await A('patch', '/admin/cms/questions/v-1', { topic: 'Header' }, { 'If-Match': String(v) })).status, 200, 'If-Match header');
  const v2 = await rowVersion('/admin/cms/questions/v-1');
  assert.strictEqual((await A('put', '/admin/cms/questions/v-1', { ...q('v-1', { stem: 'Body' }), rowVersion: v2 })).status, 200, 'rowVersion in the body');
  const stale = await A('patch', '/admin/cms/questions/v-1', { topic: 'Stale' }, { 'If-Match': String(v) });
  assert.strictEqual(stale.status, 409);
  assert.strictEqual(stale.body.error.code, 'VERSION_CONFLICT');
  assert.strictEqual(stale.body.error.details.current.stem, 'Body', 'the response carries the current item so the editor can merge');
  assert.strictEqual((await A('delete', '/admin/cms/questions/v-1', undefined, { 'If-Match': String(v) })).status, 409);
  const v3 = await rowVersion('/admin/cms/questions/v-1');
  assert.strictEqual((await A('delete', '/admin/cms/questions/v-1', undefined, { 'If-Match': String(v3) })).status, 200);
  // order of checks: a missing item is 404; a body that is wrong by itself is 400 before the version is looked at; one that is wrong only against the stored item needs the version first
  assert.strictEqual((await A('patch', '/admin/cms/questions/nope', { topic: 'x' })).status, 404);
  assert.strictEqual((await A('post', '/admin/cms/questions', q('v-2'))).status, 201);
  assert.strictEqual((await A('put', '/admin/cms/questions/v-2', { stem: 5 })).status, 400);
  assert.strictEqual((await A('patch', '/admin/cms/questions/v-2', { answer: 99 }, { 'If-Match': String(await rowVersion('/admin/cms/questions/v-2')) })).status, 400);
});

test('every resource enforces it, and so do the act section routes (the act is the concurrency token)', async () => {
  const bodies = {
    flashcards: { id: 'r-fc', front: 'F', back: 'B' }, tips: { id: 'r-tip', title: 'T', body: 'B' },
    feed: { id: 'r-feed', kind: 'news', title: 'T', summary: 'S' }, acts: { id: 'r-act', code: 'RA', title: 'Act', sections: [{ id: 'r-s1', number: '1', title: 'One' }] },
    judgments: { id: 'r-j', title: 'J', court: 'C' }, exams: { id: 'r-ex', kind: 'clat', title: 'E', durationMin: 10, sections: [{ name: 'S', questionIds: ['r-q'] }] },
    'daily-quizzes': { id: 'r-dq', date: '2026-01-01', title: 'D', questionIds: [] },
  };
  assert.strictEqual((await A('post', '/admin/cms/questions', q('r-q'))).status, 201);
  for (const [res, b] of Object.entries(bodies)) {
    const c = await A('post', `/admin/cms/${res}`, b);
    assert.strictEqual(c.status, 201, `${res}: ${JSON.stringify(c.body)}`);
    assert.strictEqual((await A('delete', `/admin/cms/${res}/${b.id}`)).status, 428, `${res}: delete needs a version`);
    const patchBody = res === 'flashcards' ? { front: 'x' } : { title: 'x' };
    const pr = await A('patch', `/admin/cms/${res}/${b.id}`, patchBody);
    assert.strictEqual(pr.status, 428, `${res}: patch needs a version (${JSON.stringify(pr.body)})`);
  }
  const on = await A('post', '/admin/cms/old-new', { oldRef: 'IPC 1', newRef: 'BNS 1', topic: 'T', change: 'C' });
  assert.strictEqual((await A('delete', `/admin/cms/old-new/${on.body.data.id}`)).status, 428, 'old-new too');
  // sections
  assert.strictEqual((await A('post', '/admin/cms/acts/r-act/sections', { id: 'r-s2', number: '2', title: 'Two' })).status, 428);
  assert.strictEqual((await A('patch', '/admin/cms/acts/r-act/sections/r-s1', { plain: 'x' })).status, 428);
  assert.strictEqual((await A('delete', '/admin/cms/acts/r-act/sections/r-s1')).status, 428);
  assert.strictEqual((await A('get', '/admin/cms/acts/r-act/sections')).body.meta.total, 1, 'nothing changed');
  const v = await rowVersion('/admin/cms/acts/r-act');
  assert.strictEqual((await A('post', '/admin/cms/acts/r-act/sections', { id: 'r-s2', number: '2', title: 'Two' }, { 'If-Match': String(v) })).status, 201);
  assert.strictEqual((await A('delete', '/admin/cms/acts/r-act/sections/r-s2', undefined, { 'If-Match': String(v) })).status, 409, 'the first section edit moved the act version');
});

test('bulk: new items need no version; changing an existing item needs its rowVersion (428 / 409, all or nothing; per item with ?partial=true)', async () => {
  const mk = await A('post', '/admin/cms/flashcards/bulk', { items: [{ id: 'b1', front: 'one', back: 'x' }, { id: 'b2', front: 'two', back: 'x' }] });
  assert.deepStrictEqual([mk.status, mk.body.data.created], [200, 2], 'creating in bulk needs no version');
  const hist = await n('select count(*)::int n from public.cms_content_history');

  const missing = await A('post', '/admin/cms/flashcards/bulk', { items: [{ id: 'b3', front: 'new', back: 'x' }, { id: 'b1', front: 'changed', back: 'x' }] });
  assert.strictEqual(missing.status, 428, JSON.stringify(missing.body));
  assert.strictEqual(missing.body.error.code, 'PRECONDITION_REQUIRED');
  assert.strictEqual(missing.body.error.details.id, 'b1');
  assert.strictEqual(await n(`select count(*)::int n from public.cms_flashcards where id = 'b3'`), 0, 'all or nothing: the new item was not written either');
  assert.strictEqual((await A('get', '/admin/cms/flashcards/b1')).body.data.front, 'one');
  assert.strictEqual(await n('select count(*)::int n from public.cms_content_history'), hist, 'no history row for a refused request');

  const v1 = await rowVersion('/admin/cms/flashcards/b1');
  const stale = await A('post', '/admin/cms/flashcards/bulk', { items: [{ id: 'b1', front: 'changed', back: 'x', rowVersion: v1 + 5 }] });
  assert.strictEqual(stale.status, 409);
  assert.strictEqual(stale.body.error.code, 'VERSION_CONFLICT');
  assert.strictEqual((await A('get', '/admin/cms/flashcards/b1')).body.data.front, 'one');

  const ok = await A('post', '/admin/cms/flashcards/bulk', { items: [{ id: 'b1', front: 'changed', back: 'x', rowVersion: v1 }, { id: 'b3', front: 'new', back: 'x' }] });
  assert.deepStrictEqual([ok.status, ok.body.data.created, ok.body.data.updated], [200, 1, 1]);
  assert.strictEqual((await A('get', '/admin/cms/flashcards/b1')).body.data.rowVersion, v1 + 1);

  const v2 = await rowVersion('/admin/cms/flashcards/b2');
  const part = await A('post', '/admin/cms/flashcards/bulk?partial=true', { items: [
    { id: 'b1', front: 'no version', back: 'x' }, { id: 'b2', front: 'right', back: 'x', rowVersion: v2 }, { id: 'b3', front: 'stale', back: 'x', rowVersion: 999 }, { id: 'b4', front: 'new', back: 'x' }] });
  assert.strictEqual(part.status, 200, JSON.stringify(part.body));
  assert.deepStrictEqual([part.body.data.created, part.body.data.updated], [1, 1]);
  assert.deepStrictEqual(part.body.data.errors.map((e) => [e.id, e.code]).sort(), [['b1', 'PRECONDITION_REQUIRED'], ['b3', 'VERSION_CONFLICT']]);
  assert.strictEqual((await A('get', '/admin/cms/flashcards/b2')).body.data.front, 'right');
  assert.strictEqual((await A('get', '/admin/cms/flashcards/b1')).body.data.front, 'changed', 'the refused items kept their content');
});

test('compatibility: whole-document save keeps its optional baseVersion, and creating items needs nothing new', async () => {
  const r = await A('put', '/admin/cms/content', { data: seed });
  assert.strictEqual(r.status, 200, 'no baseVersion: still accepted (the contract the React CMS uses)');
  const cur = (await A('get', '/admin/cms/content')).body.data;
  assert.strictEqual((await A('put', '/admin/cms/content', { data: { ...cur.data, tips: cur.data.tips.slice(0, 1) }, baseVersion: cur.version })).status, 200);
  assert.strictEqual((await A('put', '/admin/cms/content', { data: seed, baseVersion: 1 })).status, 409, 'a stale baseVersion is still refused');
  assert.strictEqual((await A('post', '/admin/cms/questions', q('compat-1'))).status, 201);
  assert.strictEqual((await A('put', '/admin/cms/settings/featured-judgment', { judgmentId: seed.judgments[0].id })).status, 200, 'the featured-judgment setting has no row version (single value, last write wins)');
});

// ---------------------------------------------------------------- 3. content cache across instances
test('two backend instances: a CMS write through one is visible to the other at once, without waiting for the cache to expire', async () => {
  // two separate caches over the same database = two server processes (each keeps its own in-memory cache; 10 minutes would never expire here)
  const a = createPostgresContentRepository({ db, cacheSeconds: 600 });
  const b = createPostgresContentRepository({ db, cacheSeconds: 600 });
  assert.strictEqual((await A('put', '/admin/cms/content', { data: seed })).status, 200);
  const before = (await b.getSnapshot()).flashcards.length;
  await a.getSnapshot();
  assert.strictEqual((await b.getSnapshot()).flashcards.length, before, 'cached, unchanged');

  // the write goes through the HTTP app (its own cache is a third instance); neither a nor b is told about it
  assert.strictEqual((await A('post', '/admin/cms/flashcards', { id: 'two-inst', front: 'F', back: 'B' })).status, 201);
  for (const [name, repo] of [['instance A', a], ['instance B', b]]) {
    assert.strictEqual((await repo.getSnapshot()).flashcards.some((f) => f.id === 'two-inst'), true, `${name} sees the new flashcard`);
  }
  // update, delete, bulk, whole-document publish and restore are all seen the same way
  const v = await rowVersion('/admin/cms/flashcards/two-inst');
  await A('patch', '/admin/cms/flashcards/two-inst', { front: 'Changed' }, { 'If-Match': String(v) });
  assert.strictEqual((await b.getSnapshot()).flashcards.find((f) => f.id === 'two-inst').front, 'Changed');
  await A('post', '/admin/cms/flashcards/bulk', { items: [{ id: 'two-bulk', front: 'x', back: 'y' }] });
  assert.strictEqual((await b.getSnapshot()).flashcards.some((f) => f.id === 'two-bulk'), true);
  const cur = (await A('get', '/admin/cms/content')).body.data;
  await A('put', '/admin/cms/content', { data: { ...cur.data, flashcards: [] }, baseVersion: cur.version });
  assert.strictEqual((await a.getSnapshot()).flashcards.length, 0);
  assert.strictEqual((await A('post', '/admin/cms/content/restore', { version: cur.version })).status, 200);
  assert.strictEqual((await b.getSnapshot()).flashcards.some((f) => f.id === 'two-inst'), true, 'restore reaches the other instance too');
  await A('delete', '/admin/cms/flashcards/two-inst', undefined, { 'If-Match': String(await rowVersion('/admin/cms/flashcards/two-inst')) });
  assert.strictEqual((await a.getSnapshot()).flashcards.some((f) => f.id === 'two-inst'), false);
});

test('the version check costs one tiny query per use, a failing check falls back to the cache, and a document that only exists in the legacy table works', async () => {
  const statements = [];
  const counting = { query: (s, p) => { statements.push(s); return db.query(s, p); }, transaction: (f) => db.transaction(f) };
  const repo = createPostgresContentRepository({ db: counting, cacheSeconds: 600 });
  await pg.exec(`delete from public.cms_audit_log; delete from public.cms_content_history; delete from public.cms_content; delete from public.cms_content_state`);
  await pg.query('insert into public.cms_content (id, data, version) values (1, $1::jsonb, 4)', [JSON.stringify(seed)]);
  const first = await repo.getSnapshot();
  assert.ok(first.flashcards.length > 0);
  statements.length = 0;
  await repo.getSnapshot(); await repo.getSnapshot();
  assert.strictEqual(statements.length, 2, 'two cache hits = two one-row version lookups, no document load');
  assert.match(statements[0], /select coalesce\(\(select version from public\.cms_content_state/);
  // a legacy-only change (an old build or a manual update) is noticed through cms_content.version
  await pg.query(`update public.cms_content set data = jsonb_set(data, '{flashcards}', '[]'::jsonb), version = 5`);
  assert.strictEqual((await repo.getSnapshot()).flashcards.length, 0, 'legacy version bump reloads');
  // the check itself failing must not take the learner API down: the cache is served until it expires
  const flaky = { query: () => Promise.reject(new Error('boom')), transaction: (f) => db.transaction(f) };
  const r2 = createPostgresContentRepository({ db: flaky, cacheSeconds: 600 });
  const s1 = await r2.getSnapshot();
  assert.strictEqual(await r2.getSnapshot(), s1, 'cache served when the version lookup fails');
});
