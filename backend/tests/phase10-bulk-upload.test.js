// Complete bulk upload: every CMS bulk category, atomic and partial modes, per-record results, versions, retries, authorization, limits.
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

const BULK = (name, items, extra = {}, mode = '') => A('post', `/admin/cms/${name}/bulk${mode}`, { items, ...extra });
const content = async () => (await A('get', '/admin/cms/content')).body.data;
const version = async () => (await content()).version;
const fc = (id, extra = {}) => ({ id, front: `front ${id}`, back: `back ${id}`, ...extra });

// ---------------------------------------------------------------- response shape, every item category
test('every item category: bulk create returns success/total/created/updated/skipped/failed and one result per record', async () => {
  const cases = {
    questions: [q('bq1'), q('bq2')],
    flashcards: [fc('bf1'), fc('bf2')],
    tips: [{ id: 'bt1', title: 'T1', body: 'B1' }, { id: 'bt2', title: 'T2', body: 'B2' }],
    'old-new': [{ oldRef: 'IPC 1', newRef: 'BNS 1', topic: 'x', change: 'c' }, { oldRef: 'IPC 2', newRef: 'BNS 2' }],
    acts: [{ id: 'ba1', code: 'A1', title: 'Act 1', sections: [] }, { id: 'ba2', code: 'A2', title: 'Act 2', sections: [{ id: 'ba2-1', number: '1', title: 'S' }] }],
    feed: [{ id: 'bn1', kind: 'news', title: 'N1' }, { id: 'bn2', kind: 'article', title: 'N2' }],
    judgments: [{ id: 'bj1', title: 'J1', questionIds: ['bq1'] }, { id: 'bj2', title: 'J2' }],
    'daily-quizzes': [{ id: 'bd1', title: 'D1', questionIds: ['bq1', 'bq2'] }, { id: 'bd2', title: 'D2', questionIds: [] }],
    exams: [{ id: 'be1', kind: 'mock', title: 'E1', durationMin: 30, sections: [{ name: 'A', questionIds: ['bq1'] }] }, { id: 'be2', kind: 'mock', title: 'E2', durationMin: 30, sections: [{ name: 'A', questionIds: ['bq2'] }] }],
  };
  for (const [name, items] of Object.entries(cases)) {
    const r = await BULK(name, items);
    assert.strictEqual(r.status, 200, `${name}: ${JSON.stringify(r.body)}`);
    const d = r.body.data;
    assert.deepStrictEqual([d.success, d.mode, d.total, d.created, d.updated, d.skipped, d.failed], [true, 'atomic', 2, 2, 0, 0, 0], name);
    assert.deepStrictEqual(d.results.map((x) => [x.index, x.status]), [[0, 'created'], [1, 'created']], name);
    assert.ok(Number.isInteger(d.version), name);
  }
  assert.strictEqual((await A('get', '/admin/cms/flashcards/bf1')).status, 200);
});

// ---------------------------------------------------------------- updates, versions, retries
test('updates need the rowVersion; a retried import is reported as skipped and writes nothing', async () => {
  await BULK('flashcards', [fc('u1'), fc('u2')]);
  const v1 = await rowVersion('/admin/cms/flashcards/u1');
  const ok = await BULK('flashcards', [fc('u1', { front: 'changed', rowVersion: v1 }), fc('u3')]);
  assert.deepStrictEqual([ok.body.data.created, ok.body.data.updated, ok.body.data.failed], [1, 1, 0]);
  assert.deepStrictEqual(ok.body.data.results.map((x) => x.status), ['updated', 'created']);
  const before = await version();
  const retry = await BULK('flashcards', [fc('u1', { front: 'changed', rowVersion: v1 }), fc('u3')]);
  assert.strictEqual(retry.status, 200, JSON.stringify(retry.body));
  assert.deepStrictEqual([retry.body.data.created, retry.body.data.updated, retry.body.data.skipped], [0, 0, 2]);
  assert.match(retry.body.data.results[0].reason, /unchanged/);
  assert.strictEqual(await version(), before, 'nothing written = no new content version');
  assert.strictEqual(retry.body.data.version, before);
});

test('missing and stale rowVersion: 428 / 409 and nothing is saved (atomic); each reported with its code (partial)', async () => {
  await BULK('flashcards', [fc('v1'), fc('v2')]);
  const v = await rowVersion('/admin/cms/flashcards/v1');
  const missing = await BULK('flashcards', [fc('v9'), fc('v1', { front: 'x' })]);
  assert.deepStrictEqual([missing.status, missing.body.error.code, missing.body.error.details.id], [428, 'PRECONDITION_REQUIRED', 'v1']);
  assert.strictEqual(await n(`select count(*)::int n from public.cms_flashcards where id = 'v9'`), 0);
  const stale = await BULK('flashcards', [fc('v1', { front: 'x', rowVersion: v + 7 })]);
  assert.deepStrictEqual([stale.status, stale.body.error.code], [409, 'VERSION_CONFLICT']);
  const part = await BULK('flashcards', [fc('v1', { front: 'x' }), fc('v2', { front: 'x', rowVersion: 99 }), fc('v9')], {}, '?partial=true');
  assert.strictEqual(part.status, 200);
  const d = part.body.data;
  assert.deepStrictEqual([d.success, d.mode, d.created, d.failed], [false, 'partial', 1, 2]);
  assert.deepStrictEqual(d.results.map((x) => [x.id, x.status, x.code]), [['v1', 'failed', 'PRECONDITION_REQUIRED'], ['v2', 'failed', 'VERSION_CONFLICT'], ['v9', 'created', undefined]]);
  assert.ok(d.results[0].reason.length > 5, 'every failure carries a reason');
});

test('concurrent import: a second import with the same old rowVersion cannot overwrite the first', async () => {
  await BULK('flashcards', [fc('c1')]);
  const v = await rowVersion('/admin/cms/flashcards/c1');
  const [a, b] = await Promise.all([BULK('flashcards', [fc('c1', { front: 'A', rowVersion: v })]), BULK('flashcards', [fc('c1', { front: 'B', rowVersion: v })])]);
  assert.deepStrictEqual([a.status, b.status].sort(), [200, 409]);
  const front = (await A('get', '/admin/cms/flashcards/c1')).body.data.front;
  assert.strictEqual(front, a.status === 200 ? 'A' : 'B');
});

// ---------------------------------------------------------------- validation, duplicates, atomic / partial
test('invalid records and duplicate ids: atomic refuses everything with per-record errors; partial saves the valid ones', async () => {
  const items = [fc('x1'), { id: 'x2', front: 5, back: 'b' }, fc('x1', { front: 'dup' }), { front: 'no id', back: 'b' }, fc('x5')];
  const refused = await BULK('flashcards', items);
  assert.deepStrictEqual([refused.status, refused.body.error.details.errorCount], [400, 3]);
  assert.deepStrictEqual(refused.body.error.details.errors.map((e) => e.index), [1, 2, 3]);
  assert.strictEqual(await n('select count(*)::int n from public.cms_flashcards'), 0, 'atomic: nothing written');
  const part = await BULK('flashcards', items, {}, '?partial=true');
  const d = part.body.data;
  assert.deepStrictEqual([d.total, d.created, d.failed, d.success], [5, 2, 3, false]);
  assert.deepStrictEqual(d.results.map((x) => x.status), ['created', 'failed', 'failed', 'failed', 'created']);
  assert.ok(d.results.filter((x) => x.status === 'failed').every((x) => x.reason && x.errors.length), 'no record is dropped silently');
  assert.strictEqual(await n('select count(*)::int n from public.cms_flashcards'), 2);
});

test('old-new rows have no id: an identical stored row or a repeat in the same request is a duplicate', async () => {
  const row = { oldRef: 'IPC 300', newRef: 'BNS 103', topic: 'murder' };
  assert.strictEqual((await BULK('old-new', [row])).body.data.created, 1);
  const again = await BULK('old-new', [row, { oldRef: 'IPC 9', newRef: 'BNS 9' }], {}, '?partial=true');
  assert.deepStrictEqual([again.body.data.created, again.body.data.skipped], [1, 1]);
  assert.match(again.body.data.results[0].reason, /duplicate/);
  const inBatch = await BULK('old-new', [{ oldRef: 'a', newRef: 'b' }, { oldRef: 'a', newRef: 'b' }]);
  assert.strictEqual(inBatch.status, 400);
  assert.strictEqual(await n('select count(*)::int n from public.cms_old_new'), 2);
});

// ---------------------------------------------------------------- related records
test('references are checked: unknown questions refuse (atomic) or fail the record (partial); relationships are kept', async () => {
  await BULK('questions', [q('r1')]);
  const bad = await BULK('judgments', [{ id: 'rj1', title: 'ok', questionIds: ['r1'] }, { id: 'rj2', title: 'bad', questionIds: ['nope'] }]);
  assert.deepStrictEqual([bad.status, bad.body.error.code], [400, 'UNKNOWN_REFERENCE']);
  assert.strictEqual(await n('select count(*)::int n from public.cms_judgments'), 0);
  const part = await BULK('judgments', [{ id: 'rj1', title: 'ok', questionIds: ['r1'] }, { id: 'rj2', title: 'bad', questionIds: ['nope'] }], {}, '?partial=true');
  assert.deepStrictEqual(part.body.data.results.map((x) => [x.id, x.status, x.code]), [['rj1', 'created', undefined], ['rj2', 'failed', 'UNKNOWN_REFERENCE']]);
  assert.strictEqual(await n('select count(*)::int n from public.cms_judgment_questions'), 1);
  const badSubject = await BULK('questions', [q('r2', { subjectId: 'no-such-subject' })]);
  assert.strictEqual(badSubject.status, 400);
});

test('exam import brings its new questions in the same transaction: all-or-nothing', async () => {
  const exam = { id: 'ex1', kind: 'mock', title: 'Mock', durationMin: 20, sections: [{ name: 'A', questionIds: ['eq1', 'eq2'] }] };
  const ok = await BULK('exams', [exam], { questions: [q('eq1'), q('eq2')] });
  assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
  assert.deepStrictEqual([ok.body.data.created, ok.body.data.questions.created], [1, 2]);
  assert.strictEqual((await A('get', '/admin/cms/exams/ex1')).body.data.sections[0].questionIds.length, 2);
  // an exam that refers to a question that does not exist rolls the new questions back too
  const broken = { id: 'ex2', kind: 'mock', title: 'Broken', durationMin: 20, sections: [{ name: 'A', questionIds: ['eq3', 'ghost'] }] };
  const bad = await BULK('exams', [broken], { questions: [q('eq3')] });
  assert.deepStrictEqual([bad.status, bad.body.error.code], [400, 'UNKNOWN_REFERENCE']);
  assert.strictEqual(await n(`select count(*)::int n from public.cms_questions where id = 'eq3'`), 0, 'the question created earlier in the same request was rolled back');
  assert.strictEqual(await n(`select count(*)::int n from public.cms_exams where id = 'ex2'`), 0);
  // an invalid new question refuses the request before anything is written
  const badQ = await BULK('exams', [exam], { questions: [{ id: 'eq9', stem: 's' }] });
  assert.strictEqual(badQ.status, 400);
  assert.strictEqual(badQ.body.error.details.errors[0].resource, 'questions');
});

// ---------------------------------------------------------------- laws (act sections)
test('act sections bulk: needs the act rowVersion, merges by section id, skips identical sections, reports unknown acts', async () => {
  await BULK('acts', [{ id: 'la1', code: 'BNS', title: 'Act', sections: [{ id: 'la1-1', number: '1', title: 'One' }] }]);
  const S = (id, extra = {}) => ({ id, number: id.split('-')[1], title: `Sec ${id}`, ...extra });
  const noVer = await A('post', '/admin/cms/act-sections/bulk', { items: [{ actId: 'la1', section: S('la1-2') }] });
  assert.deepStrictEqual([noVer.status, noVer.body.error.code], [428, 'PRECONDITION_REQUIRED']);
  const v = await rowVersion('/admin/cms/acts/la1');
  const ok = await A('post', '/admin/cms/act-sections/bulk', { items: [
    { actId: 'la1', rowVersion: v, section: S('la1-2') }, { actId: 'la1', rowVersion: v, section: S('la1-1', { title: 'One (changed)' }) }, { actId: 'la1', rowVersion: v, section: S('la1-3') }] });
  assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
  assert.deepStrictEqual([ok.body.data.created, ok.body.data.updated, ok.body.data.failed], [2, 1, 0]);
  const act = (await A('get', '/admin/cms/acts/la1')).body.data;
  assert.deepStrictEqual(act.sections.map((s) => s.id), ['la1-1', 'la1-2', 'la1-3']);
  assert.strictEqual(act.sections[0].title, 'One (changed)');
  assert.strictEqual(act.rowVersion, v + 1, 'one act change = one rowVersion bump');
  const stale = await A('post', '/admin/cms/act-sections/bulk', { items: [{ actId: 'la1', rowVersion: v, section: S('la1-4') }] });
  assert.strictEqual(stale.status, 409);
  const retry = await A('post', '/admin/cms/act-sections/bulk', { items: [{ actId: 'la1', rowVersion: v, section: S('la1-3') }] });
  assert.deepStrictEqual([retry.status, retry.body.data.skipped], [200, 1], 'a retried section is skipped, not a conflict');
  const part = await A('post', '/admin/cms/act-sections/bulk?partial=true', { items: [{ actId: 'zz', section: S('zz-1') }, { actId: 'la1', rowVersion: v + 1, section: S('la1-5') }, { actId: 'la1', section: { title: 'no id' } }] });
  assert.deepStrictEqual(part.body.data.results.map((x) => x.status), ['failed', 'created', 'failed']);
  assert.strictEqual(part.body.data.results[0].code, 'UNKNOWN_REFERENCE');
  const dup = await A('post', '/admin/cms/act-sections/bulk', { items: [{ actId: 'la1', rowVersion: v + 2, section: S('la1-6') }, { actId: 'la1', rowVersion: v + 2, section: S('la1-6') }] });
  assert.strictEqual(dup.status, 400);
});

// ---------------------------------------------------------------- opponents and league
test('opponents and league bulk: new entries need no version, changing an entry needs baseVersion, identical entries are skipped', async () => {
  const o = await A('post', '/admin/cms/opponents/bulk', { items: [{ name: 'Asha', city: 'Pune', xp: 100, won: 3, lost: 1 }, { name: 'Ravi', city: 'Goa', xp: 50 }] });
  assert.strictEqual(o.status, 200, JSON.stringify(o.body));
  assert.ok(o.body.data, JSON.stringify(o.body)); assert.deepStrictEqual([o.body.data.created, o.body.data.success], [2, true]);
  assert.deepStrictEqual((await content()).data.opponents.map((x) => x.name), ['Asha', 'Ravi']);
  const dup = await A('post', '/admin/cms/opponents/bulk', { items: [{ name: 'Asha', city: 'Pune', xp: 100, won: 3, lost: 1 }] });
  assert.deepStrictEqual([dup.body.data.created, dup.body.data.skipped], [0, 1]);
  const noBase = await A('post', '/admin/cms/opponents/bulk', { items: [{ name: 'Asha', city: 'Pune', xp: 999 }] });
  assert.deepStrictEqual([noBase.status, noBase.body.error.code], [428, 'PRECONDITION_REQUIRED']);
  const v = await version();
  const stale = await A('post', '/admin/cms/opponents/bulk', { baseVersion: v - 1, items: [{ name: 'Asha', city: 'Pune', xp: 999 }] });
  assert.deepStrictEqual([stale.status, stale.body.error.code], [409, 'VERSION_CONFLICT']);
  const up = await A('post', '/admin/cms/opponents/bulk', { baseVersion: v, items: [{ name: 'Asha', city: 'Pune', xp: 999 }, { name: 'New', xp: 1 }] });
  assert.deepStrictEqual([up.body.data.created, up.body.data.updated], [1, 1]);
  const names = (await content()).data.opponents.map((x) => [x.name, x.xp]);
  assert.deepStrictEqual(names, [['New', 1], ['Asha', 999], ['Ravi', 50]]);
  assert.strictEqual((await content()).data.opponents[1].won, 3, 'fields not sent are kept');

  const l = await A('post', '/admin/cms/league/bulk', { items: [{ name: 'A', xp: 10 }, { name: 'B', xp: 30 }, { name: 'C', city: 'X', xp: 20 }, { name: 'D', xp: -1 }, { name: 'B', xp: 5 }] }, undefined);
  assert.strictEqual(l.status, 400);
  const lp = await A('post', '/admin/cms/league/bulk?partial=true', { items: [{ name: 'A', xp: 10 }, { name: 'B', xp: 30 }, { name: 'C', city: 'X', xp: 20 }, { name: 'D', xp: -1 }, { name: 'B', xp: 5 }] });
  assert.deepStrictEqual([lp.body.data.created, lp.body.data.failed], [3, 2]);
  assert.deepStrictEqual((await content()).data.league.map((x) => x.name), ['B', 'C', 'A'], 'league stays sorted by xp');
});

// ---------------------------------------------------------------- authorization, limits
test('authorization and limits', async () => {
  const learner = await register();
  for (const p of ['flashcards', 'act-sections', 'opponents', 'league', 'exams']) {
    assert.strictEqual((await call('post', `/admin/cms/${p}/bulk`, { items: [{}] })).status, 401, p);
    assert.strictEqual((await call('post', `/admin/cms/${p}/bulk`, { items: [{}] }, learner.accessToken)).status, 403, p);
  }
  assert.strictEqual((await BULK('flashcards', [])).status, 400);
  assert.strictEqual((await A('post', '/admin/cms/flashcards/bulk', {})).status, 400);
  const big = await BULK('flashcards', Array.from({ length: 500 }, (_, i) => fc(`big${i}`)));
  assert.deepStrictEqual([big.status, big.body.data.created], [200, 500], 'the maximum batch (500) is accepted in one transaction');
  assert.strictEqual((await BULK('flashcards', Array.from({ length: 501 }, (_, i) => fc(`over${i}`)))).status, 400);
  assert.strictEqual(await n(`select count(*)::int n from public.cms_flashcards where id like 'over%'`), 0);
  assert.strictEqual((await A('post', '/admin/cms/flashcards/bulk?partial=maybe', { items: [fc('z')] })).status, 400);
});

test('compatibility: a bulk import is one history version, and the whole-document API sees and can still replace the result', async () => {
  await BULK('flashcards', [fc('h0')]); // the very first write also moves the legacy document into the tables
  const before = await content();
  const r = await BULK('flashcards', [fc('h1'), fc('h2')]);
  assert.strictEqual(r.body.data.version, before.version + 1, JSON.stringify([before.version, r.body.data.version]));
  assert.strictEqual(await n(`select count(*)::int n from public.cms_content_history where version = $1`, [r.body.data.version]), 1);
  const doc = await content();
  assert.ok(doc.data.flashcards.some((f) => f.id === 'h1'));
  const put = await A('put', '/admin/cms/content', { data: { ...doc.data, flashcards: doc.data.flashcards.filter((f) => f.id !== 'h2') }, baseVersion: doc.version });
  assert.strictEqual(put.status, 200, JSON.stringify(put.body));
  assert.strictEqual((await A('get', '/admin/cms/flashcards/h2')).status, 404);
});

test('JSON bulk: null means "not set" (the CMS document carries passageId: null), so CMS-parsed questions import', async () => {
  const r = await BULK('questions', [q('nl1', { passageId: null, section: null, memoryTrick: null, explanation: 'e', refs: [], difficulty: 2, chosenPct: 0 })]);
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  const got = (await A('get', '/admin/cms/questions/nl1')).body.data;
  assert.strictEqual(got.passageId, undefined);
  const again = await BULK('questions', [q('nl1', { passageId: null, section: null, memoryTrick: null, explanation: 'e', refs: [], difficulty: 2, chosenPct: 0 })]);
  assert.strictEqual(again.body.data.skipped, 1, 'a retry is recognised as unchanged');
});
