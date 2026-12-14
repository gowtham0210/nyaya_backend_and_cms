// Phase 9 / B2: normalized CMS content tables and the individual CRUD APIs, on the in-memory PostgreSQL (real migrations).
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase, CMS_RESET_SQL } = require('./helpers/db');
const { resetState, uniqueEmail, PASSWORD } = require('./helpers/backend-auth');
const app = require('../src/app');
const store = require('../src/content/cms-store');
const seed = require('../src/data/seed/cms-content.json');
const builtin = require('../src/data/seed/builtin.json');
const { createPostgresContentRepository } = require('../src/repositories/postgres-content.repository');
const db = require('../src/config/database');

let pg; let admin; let learner;
const call = (method, path, body, token, headers = {}) => {
  let r = request(app)[method](`/api/v1${path}`);
  if (token) r = r.set('Authorization', `Bearer ${token}`);
  for (const [k, v] of Object.entries(headers)) r = r.set(k, v);
  return body === undefined ? r : r.send(body);
};
const make = async (role = 'learner') => {
  const email = uniqueEmail();
  const d = (await call('post', '/auth/register', { email, password: PASSWORD, name: 'Test Person' })).body.data;
  if (role === 'admin') {
    await pg.query(`update public.auth_accounts set role = 'admin' where user_id = $1`, [d.user.id]);
    d.accessToken = (await call('post', '/auth/login', { email, password: PASSWORD })).body.data.accessToken;
  }
  return { email, ...d };
};
const A = (m, p, body, h) => call(m, p, body, admin.accessToken, h);
// Existing items are changed only with the rowVersion the caller saw. W reads the item first and sends it (If-Match), like a careful editor.
const W = async (m, p, body, h = {}) => {
  const base = p.split('?')[0].match(/^(\/admin\/cms\/[a-z-]+\/[^/]+)/);
  const got = base ? await A('get', base[1]) : null;
  const v = got && got.status === 200 && got.body.data ? String(got.body.data.rowVersion) : '1';
  return A(m, p, body, { 'If-Match': v, ...h });
};
const n = async (sql, p) => (await pg.query(sql, p)).rows[0].n;
const q = (id, extra = {}) => ({ id, subjectId: 'bns', topic: 'T', stem: `Stem ${id}`, options: ['a', 'b', 'c'], answer: 1, ...extra });

before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });
beforeEach(async () => { resetState(); await pg.exec(CMS_RESET_SQL); admin = await make('admin'); learner = await make(); });

const publishSeed = async () => { const r = await A('put', '/admin/cms/content', { data: seed }); assert.strictEqual(r.status, 200, JSON.stringify(r.body)); return r.body.data; };

// ---------------------------------------------------------------- migration and seed data
test('migration 009: reference data is seeded from builtin.json plus the clat subject; the tables enforce their constraints', async () => {
  const subjects = (await pg.query('select id, origin from public.content_subjects order by id')).rows;
  assert.deepStrictEqual(subjects.map((s) => s.id).sort(), [...builtin.subjects.map((s) => s.id), 'clat'].sort());
  assert.strictEqual(subjects.find((s) => s.id === 'clat').origin, 'added');
  assert.strictEqual(await n('select count(*)::int n from public.content_goals'), builtin.goals.length);
  assert.strictEqual(await n('select count(*)::int n from public.content_passages'), builtin.passages.length);
  // a question cannot have an answer outside its options; links cannot point at a missing question
  await assert.rejects(pg.query(`insert into public.cms_questions (id, position, options, answer) values ('bad', 0, array['a','b'], 5)`));
  await pg.query(`insert into public.cms_judgments (id, position) values ('j1', 0)`);
  await assert.rejects(pg.query(`insert into public.cms_judgment_questions (judgment_id, position, question_id) values ('j1', 0, 'nope')`));
  const rls = await pg.query(`select count(*)::int n from pg_class where relname like 'cms\\_%' and relkind = 'r' and relrowsecurity = false`);
  assert.strictEqual(rls.rows[0].n, 0, 'RLS on for every cms table');
});

// ---------------------------------------------------------------- whole-document compatibility (lossless round trip)
test('publishing the bundled document stores it in the tables and returns the identical document', async () => {
  await publishSeed();
  const got = (await A('get', '/admin/cms/content')).body.data.data;
  assert.deepStrictEqual(got, seed, 'document identical after the round trip (includes opponents/league in the archive)');
  assert.strictEqual(await n('select count(*)::int n from public.cms_questions'), seed.questions.length);
  assert.strictEqual(await n('select count(*)::int n from public.cms_act_sections'), seed.acts.reduce((t, a) => t + a.sections.length, 0));
  assert.strictEqual(await n('select count(*)::int n from public.cms_exam_section_questions'), seed.exams.reduce((t, e) => t + e.sections.reduce((u, s) => u + s.questionIds.length, 0), 0));
  assert.strictEqual(await n('select count(*)::int n from public.cms_questions where subject_id = $1', ['clat']), seed.questions.filter((x) => x.subjectId === 'clat').length, 'clat questions kept');
});

test('unknown fields, odd values and absent lists survive the round trip', async () => {
  const doc = { tips: [{ id: 't1', title: 'x', text: 'legacy field', extraNumber: 5, nothing: null }], questions: [{ id: 'q1', stem: 's', options: ['a', 'b'], answer: 0, passageId: null, weird: { a: [1, 2] } }], flavour: { keep: true } };
  assert.strictEqual((await A('put', '/admin/cms/content', { data: doc })).status, 200);
  assert.deepStrictEqual((await A('get', '/admin/cms/content')).body.data.data, doc);
});

test('whole-document save still removes items that are no longer in the document, and refuses a stale baseVersion after an item edit', async () => {
  await publishSeed();
  const v = (await A('get', '/admin/cms/content')).body.data.version;
  assert.strictEqual((await A('post', '/admin/cms/tips', { id: 'tip-new', title: 'T', body: 'B' })).status, 201);
  const stale = await A('put', '/admin/cms/content', { data: { ...seed, tips: [] }, baseVersion: v });
  assert.deepStrictEqual([stale.status, stale.body.error.code], [409, 'VERSION_CONFLICT']);
  const cur = (await A('get', '/admin/cms/content')).body.data;
  const ok = await A('put', '/admin/cms/content', { data: { ...cur.data, tips: [] }, baseVersion: cur.version });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(await n('select count(*)::int n from public.cms_tips'), 0);
  assert.strictEqual(await n('select count(*)::int n from public.cms_questions'), seed.questions.length, 'untouched lists keep their rows');
});

test('a document that only exists in the legacy table is moved into the tables on the first item write, without losing anything', async () => {
  await pg.query('insert into public.cms_content (id, data, version) values (1, $1::jsonb, 4)', [JSON.stringify(seed)]);
  assert.strictEqual(await n('select count(*)::int n from public.cms_questions'), 0);
  assert.deepStrictEqual((await call('get', '/cms/content')).body.data.version, 4, 'served from the legacy row until then');
  assert.strictEqual((await A('post', '/admin/cms/flashcards', { id: 'fc-x', front: 'F', back: 'B' })).status, 201);
  assert.strictEqual(await n('select count(*)::int n from public.cms_questions'), seed.questions.length);
  const doc = (await A('get', '/admin/cms/content')).body.data;
  assert.strictEqual(doc.version, 5, 'legacy version 4 imported, then one edit');
  assert.deepStrictEqual(doc.data.flashcards.at(-1), { id: 'fc-x', front: 'F', back: 'B' });
  assert.deepStrictEqual({ ...doc.data, flashcards: seed.flashcards }, seed, 'everything else identical');
});

// ---------------------------------------------------------------- public / learner side
test('the public document and the content snapshot see item edits; answers stay hidden', async () => {
  await publishSeed();
  assert.strictEqual((await A('post', '/admin/cms/questions', q('new-1', { explanation: 'secret', refs: ['x'] }))).status, 201);
  const pub = (await call('get', '/cms/content')).body.data.data;
  const row = pub.questions.find((x) => x.id === 'new-1');
  assert.ok(row && row.options.length === 3);
  for (const f of ['answer', 'explanation', 'refs', 'memoryTrick', 'chosenPct']) assert.ok(!(f in row), `${f} must not be public`);
  const snap = await createPostgresContentRepository({ db, cacheSeconds: 0 }).getSnapshot();
  assert.ok(snap.questions.some((x) => x.id === 'new-1' && x.answer === 1));
  assert.strictEqual(snap.questions.length, seed.questions.length + 1);
});

// ---------------------------------------------------------------- authorization
test('every item API needs an admin: 401 without a token, 403 for a learner', async () => {
  const paths = ['questions', 'flashcards', 'tips', 'old-new', 'acts', 'feed', 'judgments', 'exams', 'daily-quizzes'].map((r) => `/admin/cms/${r}`);
  for (const p of [...paths, '/admin/cms/audit', '/admin/cms/settings/featured-judgment']) {
    assert.strictEqual((await call('get', p)).status, 401, p);
    assert.strictEqual((await call('get', p, undefined, learner.accessToken)).status, 403, p);
  }
  assert.strictEqual((await call('post', '/admin/cms/tips', { id: 'x', title: 't', body: 'b' }, learner.accessToken)).status, 403);
  assert.strictEqual((await call('delete', '/admin/cms/tips/x', undefined, learner.accessToken)).status, 403);
  assert.strictEqual(await n('select count(*)::int n from public.cms_tips'), 0);
});

// ---------------------------------------------------------------- CRUD, one resource at a time
test('questions: create, read, replace, patch, list with filters, delete', async () => {
  const c = await A('post', '/admin/cms/questions', q('q-1'));
  assert.strictEqual(c.status, 201);
  assert.deepStrictEqual([c.body.data.id, c.body.data.rowVersion, c.headers.etag, c.headers.location], ['q-1', 1, '"1"', '/api/v1/admin/cms/questions/q-1']);
  assert.strictEqual((await A('post', '/admin/cms/questions', q('q-1'))).body.error.code, 'ALREADY_EXISTS');
  await A('post', '/admin/cms/questions', q('q-2', { subjectId: 'clat', topic: 'Grammar rules' }));
  const one = await A('get', '/admin/cms/questions/q-1');
  assert.deepStrictEqual([one.body.data.answer, one.body.data.options], [1, ['a', 'b', 'c']], 'admin sees the answer');
  const put = await A('put', '/admin/cms/questions/q-1', { stem: 'New stem', options: ['x', 'y'], answer: 0, subjectId: 'bns' }, { 'If-Match': '1' });
  assert.deepStrictEqual([put.status, put.body.data.rowVersion, put.body.data.stem, put.body.data.topic], [200, 2, 'New stem', undefined], 'PUT replaces: omitted optional fields disappear');
  const patch = await A('patch', '/admin/cms/questions/q-1', { explanation: 'because', topic: 'Topic' }, { 'If-Match': '2' });
  assert.deepStrictEqual([patch.status, patch.body.data.rowVersion, patch.body.data.stem, patch.body.data.explanation], [200, 3, 'New stem', 'because']);
  const cleared = await W('patch', '/admin/cms/questions/q-1', { explanation: null });
  assert.ok(!('explanation' in cleared.body.data));
  const clat = await A('get', '/admin/cms/questions?subjectId=clat');
  assert.deepStrictEqual([clat.body.data.map((x) => x.id), clat.body.meta.total], [['q-2'], 1]);
  const search = await A('get', '/admin/cms/questions?q=grammar');
  assert.deepStrictEqual(search.body.data.map((x) => x.id), ['q-2']);
  const page = await A('get', '/admin/cms/questions?limit=1&offset=1');
  assert.deepStrictEqual([page.body.data.map((x) => x.id), page.body.meta], [['q-2'], { total: 2, limit: 1, offset: 1 }]);
  const del = await W('delete', '/admin/cms/questions/q-1');
  assert.deepStrictEqual([del.status, del.body.data.deleted], [200, true]);
  assert.strictEqual((await A('get', '/admin/cms/questions/q-1')).status, 404);
});

test('validation: unknown fields, wrong types, bad answer index, unknown subject, missing required fields are 400s and write nothing', async () => {
  const bad = async (body, field) => {
    const r = await A('post', '/admin/cms/questions', body);
    assert.strictEqual(r.status, 400, JSON.stringify(body));
    assert.ok(JSON.stringify(r.body.error.details).includes(field), `${field}: ${JSON.stringify(r.body.error)}`);
  };
  await bad(q('b1', { bogus: 1 }), 'bogus');
  await bad(q('b2', { answer: 3 }), 'answer');
  await bad(q('b3', { options: ['only'] }), 'options');
  await bad(q('b4', { stem: 5 }), 'stem');
  await bad({ id: 'b5', stem: 's' }, 'options');
  await bad(q('bad id!'), 'id');
  const sub = await A('post', '/admin/cms/questions', q('b6', { subjectId: 'astrology' }));
  assert.deepStrictEqual([sub.status, sub.body.error.code], [400, 'UNKNOWN_REFERENCE']);
  assert.strictEqual((await A('post', '/admin/cms/questions', q('ok', { subjectId: 'clat', passageId: builtin.passages[0].id }))).status, 201, 'clat subject and a built-in passage are valid');
  assert.strictEqual(await n('select count(*)::int n from public.cms_questions'), 1);
  assert.strictEqual((await W('patch', '/admin/cms/questions/ok', { answer: 9 })).status, 400, 'patch cannot break the answer/options rule');
});

test('flashcards, tips, feed, old-new: full CRUD with generated ids for old-new', async () => {
  assert.strictEqual((await A('post', '/admin/cms/flashcards', { id: 'fc-1', front: 'F', back: 'B', subjectId: 'bns' })).status, 201);
  assert.strictEqual((await A('post', '/admin/cms/tips', { id: 't-1', title: 'T', body: 'B', date: '1 Jan 2026' })).status, 201);
  assert.strictEqual((await A('post', '/admin/cms/feed', { id: 'f-1', kind: 'news', title: 'T', body: ['p1', 'p2'], tags: ['a'], readMin: 2 })).status, 201);
  const on = await A('post', '/admin/cms/old-new', { oldRef: 'IPC 302', newRef: 'BNS 103', topic: 'Murder' });
  assert.strictEqual(on.status, 201);
  assert.ok(Number.isInteger(on.body.data.id));
  assert.strictEqual((await W('patch', `/admin/cms/old-new/${on.body.data.id}`, { change: 'renumbered' })).body.data.change, 'renumbered');
  assert.strictEqual((await A('get', '/admin/cms/old-new?q=murder')).body.meta.total, 1);
  const doc = (await A('get', '/admin/cms/content')).body.data.data;
  assert.deepStrictEqual(doc.oldNew, [{ oldRef: 'IPC 302', newRef: 'BNS 103', topic: 'Murder', change: 'renumbered' }], 'old-new has no id in the document');
  assert.deepStrictEqual(doc.feed[0], { id: 'f-1', kind: 'news', title: 'T', body: ['p1', 'p2'], tags: ['a'], readMin: 2 });
  assert.strictEqual((await W('delete', `/admin/cms/old-new/${on.body.data.id}`)).status, 200);
  assert.strictEqual((await A('get', '/admin/cms/old-new/99999')).status, 404);
  assert.strictEqual((await A('get', '/admin/cms/old-new/abc')).status, 404);
  assert.strictEqual((await W('delete', '/admin/cms/flashcards/fc-1')).status, 200);
  assert.strictEqual((await W('delete', '/admin/cms/flashcards/fc-1')).status, 404);
});

test('judgments, daily quizzes and exams keep their question links; unknown questions are refused', async () => {
  for (const id of ['q-a', 'q-b', 'q-c']) await A('post', '/admin/cms/questions', q(id));
  const bad = await A('post', '/admin/cms/judgments', { id: 'j-bad', title: 'T', questionIds: ['q-a', 'ghost'] });
  assert.deepStrictEqual([bad.status, bad.body.error.code], [400, 'UNKNOWN_REFERENCE']);
  assert.strictEqual((await A('post', '/admin/cms/judgments', { id: 'j-1', title: 'Case', court: 'SC', questionIds: ['q-b', 'q-a'] })).status, 201);
  assert.strictEqual((await A('post', '/admin/cms/daily-quizzes', { id: 'dq-1', title: 'Quiz', minutes: 4, xp: 50, questionIds: ['q-c'] })).status, 201);
  const ex = await A('post', '/admin/cms/exams', { id: 'ex-1', kind: 'clat', title: 'Mock 1', durationMin: 120, correctMarks: 1, negativeMarks: 0.25, freeToAttempt: true,
    sections: [{ name: 'English', questionIds: ['q-a', 'q-b'] }, { name: 'Legal', questionIds: ['q-c', 'q-a'] }], instructions: ['Be calm'] });
  assert.strictEqual(ex.status, 201, JSON.stringify(ex.body));
  const got = (await A('get', '/admin/cms/exams/ex-1')).body.data;
  assert.deepStrictEqual(got.sections, [{ name: 'English', questionIds: ['q-a', 'q-b'] }, { name: 'Legal', questionIds: ['q-c', 'q-a'] }], 'order kept, a question may repeat across sections');
  assert.strictEqual(got.negativeMarks, 0.25);
  assert.deepStrictEqual((await A('get', '/admin/cms/judgments/j-1')).body.data.questionIds, ['q-b', 'q-a'], 'order kept');
  const list = (await A('get', '/admin/cms/exams')).body.data;
  assert.ok(!('sections' in list[0]), 'lists stay light: sections only on the single-item call');
  const upd = await W('put', '/admin/cms/exams/ex-1', { kind: 'clat', title: 'Mock 1b', durationMin: 90, sections: [{ name: 'Only', questionIds: ['q-c'] }] });
  assert.deepStrictEqual([upd.status, upd.body.data.sections, upd.body.data.rowVersion], [200, [{ name: 'Only', questionIds: ['q-c'] }], 2]);
  assert.strictEqual(await n('select count(*)::int n from public.cms_exam_section_questions where exam_id = $1', ['ex-1']), 1);
  assert.strictEqual((await A('post', '/admin/cms/exams', { id: 'ex-2', kind: 'clat', title: 'x', durationMin: 1, sections: [] })).status, 400);
});

test('acts and their sections: item API and section sub-API', async () => {
  const act = await A('post', '/admin/cms/acts', { id: 'bns', code: 'BNS', title: 'Bharatiya Nyaya Sanhita', year: 2023, sections: [{ id: 'bns-1', number: '1', title: 'Short title', keywords: ['title'] }] });
  assert.strictEqual(act.status, 201, JSON.stringify(act.body));
  const add = await A('post', '/admin/cms/acts/bns/sections', { id: 'bns-2', number: '2', title: 'Definitions' }, { 'If-Match': '1' });
  assert.deepStrictEqual([add.status, add.body.data.rowVersion, add.body.data.sections.map((s) => s.id)], [201, 2, ['bns-1', 'bns-2']]);
  assert.strictEqual((await W('post', '/admin/cms/acts/bns/sections', { id: 'bns-2', title: 'dup' })).body.error.code, 'ALREADY_EXISTS');
  const patch = await W('patch', '/admin/cms/acts/bns/sections/bns-2', { plain: 'Plain words' });
  assert.strictEqual(patch.status, 200);
  assert.deepStrictEqual((await A('get', '/admin/cms/acts/bns/sections/bns-2')).body.data, { id: 'bns-2', number: '2', title: 'Definitions', plain: 'Plain words' });
  assert.strictEqual((await A('get', '/admin/cms/acts/bns/sections')).body.meta.total, 2);
  assert.strictEqual((await W('delete', '/admin/cms/acts/bns/sections/bns-1')).status, 200);
  assert.strictEqual((await A('get', '/admin/cms/acts/bns/sections/bns-1')).status, 404);
  assert.deepStrictEqual((await A('get', '/admin/cms/content')).body.data.data.acts[0].sections.map((s) => s.id), ['bns-2']);
  assert.strictEqual((await A('get', '/admin/cms/acts')).body.data[0].sections, undefined);
});

// ---------------------------------------------------------------- concurrency
test('optimistic concurrency: a stale If-Match or rowVersion gets 409 with the current item; nothing is overwritten', async () => {
  await A('post', '/admin/cms/tips', { id: 't', title: 'one', body: 'b' });
  await A('patch', '/admin/cms/tips/t', { title: 'two' }, { 'If-Match': '1' });
  const stale = await A('patch', '/admin/cms/tips/t', { title: 'three' }, { 'If-Match': '1' });
  assert.deepStrictEqual([stale.status, stale.body.error.code, stale.body.error.details.currentRowVersion, stale.body.error.details.current.title], [409, 'VERSION_CONFLICT', 2, 'two']);
  const staleBody = await A('put', '/admin/cms/tips/t', { title: 'x', body: 'y', rowVersion: 1 });
  assert.strictEqual(staleBody.status, 409);
  assert.strictEqual((await A('delete', '/admin/cms/tips/t', undefined, { 'If-Match': '1' })).status, 409);
  assert.strictEqual((await A('get', '/admin/cms/tips/t')).body.data.title, 'two');
  assert.strictEqual((await A('patch', '/admin/cms/tips/t', { title: 'x' }, { 'If-Match': 'abc' })).status, 400);
  // echoing a GET response back is fine (response-only fields are ignored)
  const g = (await A('get', '/admin/cms/tips/t')).body.data;
  assert.strictEqual((await W('put', '/admin/cms/tips/t', { ...g, title: 'echo' })).status, 200);
});

test('concurrent edits of different items both succeed with distinct content versions; of the same item exactly one wins', async () => {
  await A('post', '/admin/cms/tips', { id: 'a', title: 'a', body: 'b' });
  await A('post', '/admin/cms/tips', { id: 'b', title: 'b', body: 'b' });
  const [r1, r2] = await Promise.all([W('patch', '/admin/cms/tips/a', { title: 'a2' }), W('patch', '/admin/cms/tips/b', { title: 'b2' })]);
  assert.deepStrictEqual([r1.status, r2.status], [200, 200]);
  const same = await Promise.all([1, 2, 3].map((i) => A('patch', '/admin/cms/tips/a', { title: `w${i}' ` }, { 'If-Match': '2' })));
  assert.deepStrictEqual(same.map((r) => r.status).sort(), [200, 409, 409]);
  const versions = (await pg.query('select content_version from public.cms_audit_log where content_version is not null order by id')).rows.map((r) => r.content_version);
  assert.strictEqual(new Set(versions).size, versions.length, 'content versions never repeat');
});

// ---------------------------------------------------------------- referential protection
test('a question that is used cannot be deleted; the usage call lists what uses it; detach works for judgments and daily quizzes only', async () => {
  for (const id of ['q-1', 'q-2']) await A('post', '/admin/cms/questions', q(id));
  await A('post', '/admin/cms/judgments', { id: 'j', title: 'J', questionIds: ['q-1'] });
  await A('post', '/admin/cms/daily-quizzes', { id: 'd', title: 'D', questionIds: ['q-1', 'q-2'] });
  const u = await A('get', '/admin/cms/questions/q-1/usage');
  assert.deepStrictEqual(u.body.data.content, [{ type: 'judgment', id: 'j' }, { type: 'daily-quiz', id: 'd' }]);
  assert.strictEqual(u.body.data.deletable, false);
  const del = await W('delete', '/admin/cms/questions/q-1');
  assert.deepStrictEqual([del.status, del.body.error.code], [409, 'REFERENCED']);
  assert.strictEqual(await n('select count(*)::int n from public.cms_questions where id = $1', ['q-1']), 1);
  const det = await W('delete', '/admin/cms/questions/q-1?force=detach');
  assert.strictEqual(det.status, 200);
  assert.deepStrictEqual((await A('get', '/admin/cms/daily-quizzes/d')).body.data.questionIds, ['q-2']);
  assert.deepStrictEqual((await A('get', '/admin/cms/judgments/j')).body.data.questionIds, []);
  // exams can never be detached
  await A('post', '/admin/cms/exams', { id: 'e', kind: 'clat', title: 'E', durationMin: 10, sections: [{ name: 'S', questionIds: ['q-2'] }] });
  const blocked = await W('delete', '/admin/cms/questions/q-2?force=detach');
  assert.deepStrictEqual([blocked.status, blocked.body.error.code], [409, 'REFERENCED']);
  assert.strictEqual((await W('delete', '/admin/cms/exams/e')).status, 200, 'an unused exam can go');
});

test('learner history blocks deletion: answered questions, saved items, exams that have attempts, the featured judgment', async () => {
  await A('post', '/admin/cms/questions', q('hist'));
  await A('post', '/admin/cms/tips', { id: 'tip-s', title: 'T', body: 'B' });
  await A('post', '/admin/cms/exams', { id: 'ex', kind: 'clat', title: 'E', durationMin: 10, sections: [{ name: 'S', questionIds: ['hist'] }] });
  await A('post', '/admin/cms/judgments', { id: 'jj', title: 'J' });
  const uid = learner.user.id;
  const sess = (await pg.query(`insert into public.quiz_sessions (user_id, kind, question_ids, expires_at, total) values ($1, 'lesson', '["hist"]'::jsonb, now() + interval '1 hour', 1) returning id`, [uid])).rows[0];
  await pg.query(`insert into public.quiz_session_questions (session_id, position, question_id) values ($1, 1, 'hist') on conflict do nothing`, [sess.id]);
  await pg.query(`insert into public.quiz_session_answers (session_id, question_id, seq, chosen_index, is_correct) values ($1, 'hist', 1, 0, false)`, [sess.id]);
  await pg.query(`insert into public.saved_items (user_id, item_type, item_id) values ($1, 'tip', 'tip-s')`, [uid]);
  await pg.query(`insert into public.exam_attempts (user_id, exam_id, exam_kind, title, sections, total_questions, duration_min, correct_marks, negative_marks, expires_at)
     values ($1, 'ex', 'clat', 'E', '[]'::jsonb, 1, 10, 1, 0, now() + interval '1 hour')`, [uid]);
  await A('put', '/admin/cms/settings/featured-judgment', { judgmentId: 'jj' });
  for (const [p, type] of [['/admin/cms/tips/tip-s', 'library'], ['/admin/cms/exams/ex', 'exam-attempts']]) {
    const r = await W('delete', p);
    assert.deepStrictEqual([r.status, r.body.error.code, r.body.error.details.usedBy[0].type], [409, 'HAS_LEARNER_HISTORY', type], p);
  }
  const fj = await W('delete', '/admin/cms/judgments/jj');
  assert.deepStrictEqual([fj.status, fj.body.error.code], [409, 'REFERENCED']);
  const hq = await W('delete', '/admin/cms/questions/hist?force=detach');
  assert.deepStrictEqual([hq.status, hq.body.error.code, hq.body.error.details.usedBy[0].type], [409, 'HAS_LEARNER_HISTORY', 'quizAnswers'], 'learner history is never detachable');
  assert.strictEqual(await n('select count(*)::int n from public.saved_items where user_id = $1', [uid]), 1, 'learner data untouched');
});

// ---------------------------------------------------------------- bulk, settings, audit
test('bulk upsert: creates and updates in one transaction; invalid rows refuse everything unless ?partial=true', async () => {
  const ok = await A('post', '/admin/cms/flashcards/bulk', { items: [{ id: 'b1', front: 'f1', back: 'b1' }, { id: 'b2', front: 'f2', back: 'b2' }] });
  assert.deepStrictEqual([ok.status, ok.body.data.created, ok.body.data.updated], [200, 2, 0]);
  const again = await A('post', '/admin/cms/flashcards/bulk', { items: [{ id: 'b1', front: 'changed', back: 'b1', rowVersion: 1 }, { id: 'b3', front: 'f3', back: 'b3' }] });
  assert.deepStrictEqual([again.body.data.created, again.body.data.updated], [1, 1]);
  assert.strictEqual((await A('get', '/admin/cms/flashcards/b1')).body.data.front, 'changed');
  const mixed = [{ id: 'b4', front: 'f', back: 'b' }, { id: 'b5', front: 5, back: 'b' }, { id: 'b4', front: 'dup', back: 'x' }];
  const refused = await A('post', '/admin/cms/flashcards/bulk', { items: mixed });
  assert.deepStrictEqual([refused.status, refused.body.error.details.errorCount], [400, 2]);
  assert.strictEqual(await n('select count(*)::int n from public.cms_flashcards'), 3, 'nothing written');
  const part = await A('post', '/admin/cms/flashcards/bulk?partial=true', { items: mixed });
  assert.deepStrictEqual([part.status, part.body.data.created, part.body.data.errors.length], [200, 1, 2]);
  assert.strictEqual((await A('post', '/admin/cms/flashcards/bulk', { items: [] })).status, 400);
  assert.strictEqual((await A('post', '/admin/cms/flashcards/bulk', { items: Array.from({ length: 501 }, (_, i) => ({ id: `x${i}`, front: 'f', back: 'b' })) })).status, 400);
});

test('featured judgment setting and the audit trail', async () => {
  await A('post', '/admin/cms/judgments', { id: 'j1', title: 'One' });
  assert.deepStrictEqual((await A('get', '/admin/cms/settings/featured-judgment')).body.data, { judgmentId: null });
  assert.strictEqual((await A('put', '/admin/cms/settings/featured-judgment', { judgmentId: 'nope' })).body.error.code, 'UNKNOWN_REFERENCE');
  assert.strictEqual((await A('put', '/admin/cms/settings/featured-judgment', { judgmentId: 'j1' })).status, 200);
  assert.strictEqual((await A('get', '/admin/cms/content')).body.data.data.featuredJudgmentId, 'j1');
  await W('patch', '/admin/cms/judgments/j1', { title: 'Two' });
  await W('delete', '/admin/cms/judgments/j1?force=detach').catch(() => {});
  const log = await A('get', '/admin/cms/audit?entity=judgment&entityId=j1');
  assert.deepStrictEqual(log.body.data.map((r) => r.action).reverse().slice(0, 2), ['create', 'update']);
  const upd = log.body.data.find((r) => r.action === 'update');
  assert.deepStrictEqual([upd.before.title, upd.after.title, upd.actorEmail], ['One', 'Two', admin.email]);
  assert.ok(Number.isInteger(upd.version));
  const all = await A('get', '/admin/cms/audit?limit=2');
  assert.strictEqual(all.body.data.length, 2);
  assert.ok(all.body.meta.total >= 4);
  // no secrets in the audit trail
  assert.ok(!JSON.stringify(all.body).includes(PASSWORD));
});

test('the 1 MB body limit does not apply to CMS routes (documents up to the 5 MB validator limit are accepted)', async () => {
  const big = { tips: Array.from({ length: 6000 }, (_, i) => ({ id: `t${i}`, title: `Title ${i}`, body: 'x'.repeat(200) })) };
  assert.ok(JSON.stringify(big).length > 1024 * 1024);
  const r = await A('put', '/admin/cms/content', { data: big });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body).slice(0, 300));
  assert.strictEqual(await n('select count(*)::int n from public.cms_tips'), 6000);
  const learnerBig = await call('patch', '/me', { bio: 'x'.repeat(1.2 * 1024 * 1024) }, learner.accessToken);
  assert.strictEqual(learnerBig.status, 413, 'other routes keep the 1 MB limit');
});

test('history and restore keep working on top of the tables', async () => {
  await publishSeed();
  const v1 = (await A('get', '/admin/cms/content')).body.data.version;
  const d2 = { ...seed, tips: seed.tips.slice(0, 2) };
  assert.strictEqual((await A('put', '/admin/cms/content', { data: d2 })).status, 200);
  assert.strictEqual(await n('select count(*)::int n from public.cms_tips'), 2);
  const r = await A('post', '/admin/cms/content/restore', { version: v1 });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.deepStrictEqual((await A('get', '/admin/cms/content')).body.data.data, seed);
  assert.strictEqual(await n('select count(*)::int n from public.cms_tips'), seed.tips.length);
  assert.strictEqual((await A('get', '/admin/cms/content/history')).body.meta.total, 3);
});

test('importing an unchanged document writes nothing: row versions do not move', async () => {
  await publishSeed();
  const before = (await pg.query('select id, row_version from public.cms_questions order by id')).rows;
  const doc = (await A('get', '/admin/cms/content')).body.data.data;
  const r = await A('put', '/admin/cms/content', { data: { ...doc, tips: doc.tips.map((t) => ({ ...t })) } });
  assert.strictEqual(r.body.data.changed, false);
  const changedOne = { ...doc, questions: doc.questions.map((x, i) => (i === 0 ? { ...x, topic: `${x.topic} (edited)` } : x)) };
  await A('put', '/admin/cms/content', { data: changedOne });
  const after2 = (await pg.query('select id, row_version from public.cms_questions order by id')).rows;
  const moved = after2.filter((a, i) => a.row_version !== before[i].row_version);
  assert.deepStrictEqual(moved.map((m) => m.id), [doc.questions[0].id], 'only the edited question was rewritten');
});

test('backfill script logic: dry-run report, verified move, repeatable, and an invalid legacy document is refused without writes', async () => {
  const backfill = require('../src/content/backfill');
  assert.strictEqual((await backfill.plan(pg)).status, 'no-document');
  await pg.query('insert into public.cms_content (id, data, version) values (1, $1::jsonb, 7)', [JSON.stringify(seed)]);
  const rep = await backfill.plan(pg);
  assert.deepStrictEqual([rep.status, rep.legacyVersion, rep.unknownSubjects, rep.unknownPassages, rep.errors], ['would-migrate', 7, [], [], []], 'clat is a known subject now');
  assert.strictEqual(await n('select count(*)::int n from public.cms_questions'), 0, 'dry run wrote nothing');
  const done = await db.transaction((tx) => backfill.apply(tx));
  assert.deepStrictEqual([done.status, done.version], ['migrated', 7]);
  assert.deepStrictEqual((await A('get', '/admin/cms/content')).body.data, { version: 7, updatedAt: (await A('get', '/admin/cms/content')).body.data.updatedAt, data: seed });
  assert.strictEqual((await db.transaction((tx) => backfill.apply(tx))).status, 'already-migrated');
  assert.strictEqual((await backfill.plan(pg)).status, 'already-migrated');
  assert.strictEqual(await n('select count(*)::int n from public.cms_content_history'), 1, 'the moved version is recorded in the history once (the legacy document itself is unchanged)');
  // invalid document: refused, nothing written
  await pg.exec(CMS_RESET_SQL);
  await pg.query('insert into public.cms_content (id, data, version) values (1, $1::jsonb, 2)', [JSON.stringify({ questions: [{ id: 'q', stem: 's', options: ['a'], answer: 0 }] })]);
  await assert.rejects(db.transaction((tx) => backfill.apply(tx)), { code: 'INVALID_CONTENT' });
  assert.strictEqual(await n('select count(*)::int n from public.cms_questions'), 0);
  assert.strictEqual(await n('select count(*)::int n from public.cms_content_state'), 0);
});
