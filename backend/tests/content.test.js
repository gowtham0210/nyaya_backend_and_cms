const { test } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const app = require('../src/app');

const get = (p) => request(app).get(`/api/v1${p}`);

const ENDPOINTS = [
  '/goals', '/subjects', '/subjects/coi', '/chapters', '/laws', '/laws/bns', '/laws/bns/sections',
  '/tips', '/flashcards', '/old-new', '/feed', '/judgments', '/judgments/today',
  '/rights-packs', '/case-stories', '/maxims', '/search?q=murder',
];

test('every content endpoint returns the success envelope', async () => {
  for (const p of ENDPOINTS) {
    const res = await get(p);
    assert.strictEqual(res.status, 200, p);
    assert.strictEqual(res.body.success, true, p);
    assert.ok('data' in res.body, p);
  }
});

test('no response ever contains quiz-answer fields', async () => {
  const forbidden = new Set(['answer', 'explanation', 'chosenPct', 'memoryTrick']);
  const walk = (v, path) => {
    if (Array.isArray(v)) return v.forEach((x) => walk(x, path));
    if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        assert.ok(!forbidden.has(k), `${path} leaks "${k}"`);
        walk(x, path);
      }
    }
  };
  const detail = ['/chapters/bns-body', '/lessons/bns-body-1', '/laws/bns/sections/bns-103', '/feed/hc-1', '/judgments/puttaswamy'];
  for (const p of [...ENDPOINTS, ...detail]) {
    const res = await get(p);
    assert.strictEqual(res.status, 200, `${p} must be a real 200 response, not a 404`);
    walk(res.body, p);
  }
});

test('subjects: totalQuestions derived, per-user state absent', async () => {
  const { body } = await get('/subjects/coi');
  assert.strictEqual(body.data.totalQuestions, 16);
  assert.ok(!('mastery' in body.data) && !('accuracy' in body.data));
  const filtered = await get('/subjects?goal=jud');
  assert.ok(filtered.body.data.every((s) => s.examRelevance.includes('jud')));
});

test('chapters and lessons', async () => {
  const list = await get('/chapters?subjectId=bns');
  assert.ok(list.body.data.length >= 1);
  const ch = await get(`/chapters/${list.body.data[0].id}`);
  assert.ok(ch.body.data.lessons.length >= 1);
  const lesson = ch.body.data.lessons[0];
  assert.strictEqual(lesson.questionCount, lesson.questionIds.length);
  const l = await get(`/lessons/${lesson.id}`);
  assert.strictEqual(l.body.data.id, lesson.id);
});

test('pagination meta and limit validation', async () => {
  const res = await get('/feed?limit=3&page=2');
  assert.strictEqual(res.body.data.length, 3);
  assert.deepStrictEqual(res.body.meta, { page: 2, limit: 3, total: 12, totalPages: 4 });
  const bad = await get('/feed?limit=500');
  assert.strictEqual(bad.status, 400);
  assert.strictEqual(bad.body.error.code, 'VALIDATION_ERROR');
  assert.ok(bad.body.error.details[0].field === 'limit');
});

test('feed filters and sorting', async () => {
  const hc = await get('/feed?kind=highCourt');
  assert.ok(hc.body.data.length > 0 && hc.body.data.every((f) => f.kind === 'highCourt'));
  assert.ok(!('body' in hc.body.data[0]), 'list omits article body');
  const court = await get('/feed?court=Delhi%20High%20Court');
  assert.ok(court.body.data.every((f) => f.court === 'Delhi High Court'));
  const dates = (await get('/feed?sort=date&order=asc')).body.data.map((f) => Date.parse(f.date));
  assert.deepStrictEqual(dates, [...dates].sort((a, b) => a - b));
  assert.strictEqual((await get('/feed?kind=bogus')).status, 400);
  const detail = await get('/feed/hc-1');
  assert.ok(Array.isArray(detail.body.data.body));
});

test('judgments: list, today, detail, 404', async () => {
  const list = await get('/judgments?sort=title&order=asc');
  const titles = list.body.data.map((j) => j.title.toLowerCase());
  assert.deepStrictEqual(titles, [...titles].sort());
  const today = await get('/judgments/today');
  assert.strictEqual(today.body.data.id, 'puttaswamy');
  assert.ok(Array.isArray(today.body.data.questionIds));
  assert.strictEqual((await get('/judgments/nope')).status, 404);
});

test('laws: acts, sections, filters, detail', async () => {
  const acts = await get('/laws');
  assert.strictEqual(acts.body.data.length, 7);
  assert.ok(acts.body.data.every((a) => typeof a.sectionCount === 'number'));
  assert.strictEqual((await get('/laws?kind=Constitution')).body.data.length, 1);
  const act = await get('/laws/bns');
  assert.ok(act.body.data.parts.length >= 1);
  const search = await get('/laws/bns/sections?q=murder');
  assert.ok(search.body.data.length >= 1);
  const sec = await get(`/laws/bns/sections/${search.body.data[0].id}`);
  assert.strictEqual(sec.body.data.actId, 'bns');
  assert.ok('text' in sec.body.data);
  assert.strictEqual((await get('/laws/zzz')).status, 404);
  assert.strictEqual((await get('/laws/bns/sections/zzz')).status, 404);
});

test('old-new, flashcards, tips, rights packs', async () => {
  const ipc = await get('/old-new?regime=ipc&limit=100');
  assert.ok(ipc.body.data.every((o) => o.oldRef.startsWith('IPC')));
  assert.strictEqual((await get('/old-new?regime=zzz')).status, 400);
  const fc = await get('/flashcards?subjectId=bns');
  assert.ok(fc.body.data.every((f) => f.subjectId === 'bns'));
  const tips = await get('/tips');
  assert.ok((await get(`/tips/${tips.body.data[0].id}`)).body.data.body);
  const packs = await get('/rights-packs');
  const pack = await get(`/rights-packs/${packs.body.data[0].id}`);
  assert.ok(pack.body.data.items[0].q.en);
  assert.strictEqual(pack.body.data.items.length, packs.body.data[0].itemCount);
});

test('search validation and grouping', async () => {
  assert.strictEqual((await get('/search?q=a')).status, 400);
  assert.strictEqual((await get('/search')).status, 400);
  const only = await get('/search?q=privacy&types=judgments');
  assert.deepStrictEqual(Object.keys(only.body.data), ['judgments']);
  assert.strictEqual((await get('/search?q=privacy&types=bogus')).status, 400);
});
