// PostgreSQL content repository, seed loader and repository selection. Uses the in-memory PostgreSQL that all
// tests use; nothing here touches a real database or the network.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase, CMS_RESET_SQL } = require('./helpers/db');
const { newUser } = require('./helpers/auth');
const db = require('../src/config/database');
const app = require('../src/app');
const builtin = require('../src/data/seed/builtin.json');
const seed = require('../src/data/seed/cms-content.json');
const { buildSnapshot } = require('../src/repositories/content.snapshot');
const { createPostgresContentRepository } = require('../src/repositories/postgres-content.repository');
const { createContentRepository, contentRepository } = require('../src/repositories');
const { seedContent } = require('../src/content/seed-content');
const { validateContentDocument } = require('../src/content/content-document');

let pg;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });

const clone = (x) => JSON.parse(JSON.stringify(x));
const one = async (sql, p) => (await pg.query(sql, p)).rows[0];
const reset = async () => { await pg.exec(CMS_RESET_SQL); };
const repo = (cacheSeconds = 0) => createPostgresContentRepository({ db, cacheSeconds });

// ------------------------------------------------------------------ validator

test('the bundled seed document passes validation with no errors', () => {
  const r = validateContentDocument(seed, builtin);
  assert.deepStrictEqual(r.errors, []);
  assert.strictEqual(r.counts.questions, 81);
  assert.strictEqual(r.counts.exams, 6);
  assert.ok(r.warnings.some((w) => /"clat"/.test(w)), 'the 27 clat questions are reported as a warning, not an error');
});

test('validation rejects documents that would break the APIs', () => {
  const bad = (mutate, pattern) => {
    const d = clone(seed); mutate(d);
    const r = validateContentDocument(d, builtin);
    assert.ok(r.errors.some((e) => pattern.test(e)), `expected an error matching ${pattern}, got ${JSON.stringify(r.errors)}`);
  };
  assert.deepStrictEqual(validateContentDocument([], builtin).errors, ['content document must be a JSON object']);
  assert.deepStrictEqual(validateContentDocument(null, builtin).errors, ['content document must be a JSON object']);
  bad((d) => { d.questions = 'nope'; }, /questions must be an array/);
  bad((d) => { d.featuredJudgmentId = 5; }, /featuredJudgmentId must be a string/);
  bad((d) => { delete d.questions[0].id; }, /needs a non-empty string id/);
  bad((d) => { d.questions[1].id = d.questions[0].id; }, /duplicate id/);
  bad((d) => { d.questions[0].answer = 9; }, /answer index outside/);
  bad((d) => { d.questions[0].options = ['only one']; }, /at least two string options/);
  bad((d) => { d.exams[0].sections[0].questionIds.push('does-not-exist'); }, /unknown question "does-not-exist"/);
  bad((d) => { d.dailyQuizzes[0].questionIds = ['ghost']; }, /unknown question "ghost"/);
  bad((d) => { d.judgments[0].questionIds = ['ghost']; }, /unknown question "ghost"/);
  bad((d) => { d.exams[0].sections = []; }, /at least one section/);
  bad((d) => { d.acts[0].sections[1].id = d.acts[0].sections[0].id; }, /duplicate section id/);
  bad((d) => { d.padding = 'x'.repeat(6 * 1024 * 1024); }, /limit/);
});

test('unknown top-level keys are allowed (seed carries opponents and league); a stale featured judgment is only a warning', () => {
  const d = clone(seed); d.featuredJudgmentId = 'no-such-judgment'; d.somethingNew = { a: 1 };
  const r = validateContentDocument(d, builtin);
  assert.deepStrictEqual(r.errors, []);
  assert.ok(r.warnings.some((w) => /featuredJudgmentId/.test(w)));
});

// ------------------------------------------------------------------ repository

test('empty table: CMS lists are empty (nothing invented), built-in content is still served', async () => {
  await reset();
  const s = await repo().getSnapshot();
  assert.deepStrictEqual([s.questions, s.exams, s.judgments, s.acts, s.feed], [[], [], [], [], []]);
  assert.ok(s.subjects.length > 0 && s.goals.length > 0, 'built-in lists present');
  assert.strictEqual(repo().name, 'postgres');
});

test('seeded content produces exactly the same snapshot as the bundled mock repository', async () => {
  await reset();
  const r = await seedContent(db, seed, { apply: true });
  assert.strictEqual(r.status, 'seeded');
  const fromDb = await repo().getSnapshot();
  const mock = require('../src/repositories/mock-content.repository');
  assert.deepStrictEqual(fromDb, await mock.getSnapshot());
  assert.deepStrictEqual(fromDb, buildSnapshot(builtin, seed));
});

test('the stored document equals the seed exactly: structure, key content and every ID are preserved', async () => {
  const stored = (await one('select data, version from public.cms_content where id = 1'));
  assert.deepStrictEqual(stored.data, seed); // includes opponents and league, which the backend itself ignores
  assert.strictEqual(stored.version, 1);
  for (const k of ['questions', 'flashcards', 'tips', 'acts', 'feed', 'exams', 'judgments', 'dailyQuizzes']) {
    assert.deepStrictEqual(stored.data[k].map((x) => x.id), seed[k].map((x) => x.id), `${k} ids and their order`);
  }
  assert.strictEqual(stored.data.questions.length, 81);
  assert.ok(stored.data.questions.some((q) => q.id === 'bns-1') && stored.data.judgments.some((j) => j.id === 'puttaswamy'));
  assert.deepStrictEqual(stored.data.exams[0].sections, seed.exams[0].sections);
});

test('result is cached for the TTL; invalidate() and a zero TTL see changes', async () => {
  const cached = repo(60);
  const first = await cached.getSnapshot();
  assert.strictEqual(first.tips.length, seed.tips.length);
  await pg.query(`update public.cms_content set data = jsonb_set(data, '{tips}', '[]'::jsonb)`);
  assert.strictEqual((await cached.getSnapshot()).tips.length, seed.tips.length, 'still cached');
  cached.invalidate();
  assert.strictEqual((await cached.getSnapshot()).tips.length, 0, 'invalidate() reloads');
  assert.strictEqual((await repo(0).getSnapshot()).tips.length, 0, 'ttl 0 always reloads');
  await pg.query('update public.cms_content set data = $1::jsonb', [JSON.stringify(seed)]); // restore
});

test('database failure becomes 503 CONTENT_SOURCE_UNAVAILABLE; a missing database keeps its own error code', async () => {
  const failing = createPostgresContentRepository({ db: { query: async () => { throw new Error('connection refused'); }, transaction: async () => { throw new Error('connection refused'); } }, cacheSeconds: 0 });
  await assert.rejects(failing.getSnapshot(), { code: 'CONTENT_SOURCE_UNAVAILABLE', statusCode: 503 });
  const AppError = require('../src/utils/AppError');
  const unconfigured = createPostgresContentRepository({ db: { query: async () => { throw new AppError('PostgreSQL is not configured', 503, 'DATABASE_NOT_CONFIGURED'); }, transaction: async () => { throw new AppError('PostgreSQL is not configured', 503, 'DATABASE_NOT_CONFIGURED'); } }, cacheSeconds: 0 });
  await assert.rejects(unconfigured.getSnapshot(), { code: 'DATABASE_NOT_CONFIGURED' });
});

test('the postgres repository makes no HTTP request', async () => {
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (...a) => { calls += 1; return realFetch(...a); };
  try { await repo().getSnapshot(); } finally { globalThis.fetch = realFetch; }
  assert.strictEqual(calls, 0);
});

// ------------------------------------------------------------------ seed loader

test('seed loader: dry run validates and reports, and writes nothing', async () => {
  await reset();
  const r = await seedContent(db, seed, { apply: false });
  assert.deepStrictEqual([r.status, r.dryRun], ['would-seed', true]);
  assert.strictEqual((await one('select count(*)::int n from public.cms_content')).n, 0);
  assert.strictEqual((await one('select count(*)::int n from public.cms_content_history')).n, 0);
});

test('seed loader: apply writes the document as version 1 plus history entry 1 in one transaction', async () => {
  const r = await seedContent(db, seed, { apply: true });
  assert.deepStrictEqual([r.status, r.version], ['seeded', 1]);
  const c = await one('select version, updated_by from public.cms_content where id = 1');
  assert.deepStrictEqual([c.version, c.updated_by], [1, null]);
  const h = await one('select version, updated_by, updated_by_email, note, data from public.cms_content_history');
  assert.deepStrictEqual([h.version, h.updated_by, h.updated_by_email], [1, null, null]);
  assert.match(h.note, /Initial seed from .*cms-content\.json \(sha256 [0-9a-f]{64}\)/);
  assert.deepStrictEqual(h.data, seed);
  assert.strictEqual((await one('select count(*)::int n from public.cms_content_history')).n, 1);
});

test('seed loader: running it again never overwrites existing content, in dry-run or apply mode', async () => {
  await pg.query(`update public.cms_content set data = jsonb_set(data, '{tips}', '[]'::jsonb), version = 7`); // an editor changed things
  const before = await one('select data, version, updated_at from public.cms_content where id = 1');
  for (const apply of [false, true, true]) {
    const r = await seedContent(db, seed, { apply });
    assert.strictEqual(r.status, 'exists');
    assert.strictEqual(r.version, 7);
  }
  const after = await one('select data, version, updated_at from public.cms_content where id = 1');
  assert.deepStrictEqual(after, before, 'content row untouched');
  assert.strictEqual((await one('select count(*)::int n from public.cms_content_history')).n, 1, 'no extra history');
});

test('seed loader: two concurrent runs seed exactly once', async () => {
  await reset();
  const results = await Promise.all([seedContent(db, seed, { apply: true }), seedContent(db, seed, { apply: true })]);
  assert.deepStrictEqual(results.map((r) => r.status).sort(), ['exists', 'seeded']);
  assert.strictEqual((await one('select count(*)::int n from public.cms_content_history')).n, 1);
});

test('seed loader: an invalid document is rejected before anything is written', async () => {
  await reset();
  const d = clone(seed); d.questions[0].answer = 99;
  const r = await seedContent(db, d, { apply: true });
  assert.strictEqual(r.status, 'invalid');
  assert.ok(r.errors.length > 0 && r.sha256 === null);
  assert.strictEqual((await one('select count(*)::int n from public.cms_content')).n, 0);
  assert.strictEqual((await one('select count(*)::int n from public.cms_content_history')).n, 0);
});

test('seed loader: history without a content row is reported as inconsistent and left alone', async () => {
  await reset();
  await pg.query(`insert into public.cms_content_history (version, data) values (5, '{}'::jsonb)`);
  for (const apply of [false, true]) assert.strictEqual((await seedContent(db, seed, { apply })).status, 'inconsistent');
  assert.strictEqual((await one('select count(*)::int n from public.cms_content')).n, 0);
  assert.strictEqual((await one('select count(*)::int n from public.cms_content_history')).n, 1);
  await reset();
});

test('seed loader: a failure part-way rolls the whole transaction back (no content without history)', async () => {
  await reset();
  const failing = { query: (s, p) => db.query(s, p), transaction: (fn) => db.transaction((tx) => fn({
    query: (sql, p) => { if (/insert into public\.cms_content_history/.test(sql)) throw new Error('simulated failure'); return tx.query(sql, p); },
  })) };
  await assert.rejects(seedContent(failing, seed, { apply: true }), /simulated failure/);
  assert.strictEqual((await one('select count(*)::int n from public.cms_content')).n, 0, 'content insert was rolled back');
  assert.strictEqual((await one('select count(*)::int n from public.cms_content_history')).n, 0);
});

// ------------------------------------------------------------------ repository selection

test('repository selection: mock, postgres and legacy supabase; anything else is an error', () => {
  assert.strictEqual(createContentRepository({ source: 'mock' }).name, 'mock');
  const p = createContentRepository({ source: 'postgres', cacheSeconds: 5 });
  assert.strictEqual(p.name, 'postgres');
  assert.strictEqual(typeof p.getSnapshot, 'function');
  assert.strictEqual(typeof p.invalidate, 'function');
  assert.strictEqual(createContentRepository({ source: 'supabase', supabaseUrl: 'https://example.invalid', supabaseKey: 'k', cacheSeconds: 1 }).name, 'supabase');
  assert.throws(() => createContentRepository({ source: 'supabase', supabaseUrl: '', supabaseKey: '' }), /SUPABASE_URL/);
  assert.throws(() => createContentRepository({ source: 'postgress' }), /Unknown CONTENT_SOURCE "postgress"/);
  assert.throws(() => createContentRepository({ source: '' }), /Unknown CONTENT_SOURCE/);
});

test('postgres mode needs no Supabase settings', () => {
  const p = createContentRepository({ source: 'postgres', supabaseUrl: '', supabaseKey: '', cacheSeconds: 1 });
  assert.strictEqual(p.name, 'postgres');
});

test('the application default is still the bundled mock content', () => {
  assert.strictEqual(contentRepository.name, 'mock');
});

// ------------------------------------------------------------------ existing APIs on the postgres source

const PUBLIC = ['/goals', '/subjects', '/subjects/coi', '/chapters', '/laws', '/laws/bns', '/laws/bns/sections', '/laws/bns/sections/bns-103',
  '/tips', '/flashcards', '/old-new', '/feed', '/feed/hc-1', '/judgments', '/judgments/today', '/judgments/puttaswamy', '/rights-packs',
  '/case-stories', '/maxims', '/search?q=murder', '/achievements', '/exams', '/exams/kinds', `/exams/${seed.exams[0].id}`];

async function withPostgresSource(fn) {
  await reset();
  await seedContent(db, seed, { apply: true });
  const original = contentRepository.getSnapshot;
  const pgRepo = repo(0);
  contentRepository.getSnapshot = () => pgRepo.getSnapshot(); // every service reads through this one object
  try { return await fn(); } finally { contentRepository.getSnapshot = original; }
}

test('Phase 1 and 4 public APIs return identical responses from PostgreSQL and from the mock source', async () => {
  const mockBodies = {};
  for (const p of PUBLIC) { const r = await request(app).get(`/api/v1${p}`); assert.strictEqual(r.status, 200, `mock ${p}`); mockBodies[p] = r.body; }
  await withPostgresSource(async () => {
    for (const p of PUBLIC) {
      const r = await request(app).get(`/api/v1${p}`);
      assert.strictEqual(r.status, 200, `postgres ${p}`);
      assert.deepStrictEqual(r.body, mockBodies[p], `${p} differs between sources`);
    }
  });
});

test('quiz sessions (Phases 2-3) start and serve questions from the PostgreSQL source without leaking answers', async () => {
  await withPostgresSource(async () => {
    const u = await newUser();
    const call = (m, p, body) => { let r = request(app)[m](`/api/v1${p}`).set(u.headers); if (body) r = r.send(body); return r; };
    const s = (await call('post', '/quiz-sessions', { kind: 'subject', subjectId: 'coi', count: 4 })).body.data;
    assert.ok(s && s.id, 'session created');
    const qs = (await call('get', `/quiz-sessions/${s.id}/questions`)).body.data.questions;
    assert.strictEqual(qs.length, 4);
    for (const q of qs) for (const k of ['answer', 'explanation', 'chosenPct', 'memoryTrick']) assert.ok(!(k in q), `question leaks ${k}`);
  });
});

test('the application is back on the mock source after these tests', () => {
  assert.strictEqual(contentRepository.name, 'mock');
});
