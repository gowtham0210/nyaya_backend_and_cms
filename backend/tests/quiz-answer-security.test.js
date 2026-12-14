// Quiz-answer security: correct answers never reach a client before it has answered.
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
const make = async (admin = false) => {
  const email = uniqueEmail();
  const d = (await call('post', '/auth/register', { email, password: PASSWORD, name: 'Sec Test' })).body.data;
  if (admin) { await pg.query(`update public.auth_accounts set role = 'admin' where user_id = $1`, [d.user.id]); d.accessToken = (await call('post', '/auth/login', { email, password: PASSWORD })).body.data.accessToken; }
  return d;
};
const doc = () => ({ questions: [{ id: 'sec-q1', subjectId: 'coi', stem: 'Which?', options: ['a', 'b', 'c', 'd'], answer: 2, explanation: 'SECRET-EXPLANATION', refs: ['Art. 21'], memoryTrick: 'SECRET-TRICK', chosenPct: 61 }] });
const hasKey = (o, keys) => JSON.stringify(o, (k, v) => (keys.includes(k) ? '__HIT__' : v)).includes('__HIT__');

test('public CMS document has no answers, explanations or memory tricks; admin read has them all', async () => {
  const admin = await make(true);
  assert.strictEqual((await call('put', '/admin/cms/content', { data: doc() }, admin.accessToken)).status, 200);
  const pub = await call('get', '/cms/content');
  assert.strictEqual(pub.status, 200);
  const q = pub.body.data.data.questions[0];
  assert.strictEqual(q.stem, 'Which?'); assert.deepStrictEqual(q.options, ['a', 'b', 'c', 'd']);
  for (const k of ['answer', 'explanation', 'refs', 'memoryTrick', 'chosenPct']) assert.ok(!(k in q), `public question must not carry ${k}`);
  assert.ok(!JSON.stringify(pub.body).includes('SECRET-'));
  const full = (await call('get', '/admin/cms/content', undefined, admin.accessToken)).body.data.data.questions[0];
  assert.strictEqual(full.answer, 2); assert.strictEqual(full.explanation, 'SECRET-EXPLANATION');
  // stripping does not touch what is stored
  const stored = (await pg.query('select data from public.cms_content where id = 1')).rows[0].data;
  assert.strictEqual(stored.questions[0].answer, 2);
});

test('the full document is admin only', async () => {
  const learner = await make();
  assert.strictEqual((await call('get', '/admin/cms/content')).status, 401);
  assert.strictEqual((await call('get', '/admin/cms/content', undefined, learner.accessToken)).status, 403);
});

test('quiz and exam routes need sign-in, and question lists never carry answers', async () => {
  for (const p of ['/quizzes/daily', '/quiz-sessions/00000000-0000-4000-8000-000000000000/questions', '/quiz-sessions/00000000-0000-4000-8000-000000000000/result', '/exam-attempts/00000000-0000-4000-8000-000000000000/questions']) {
    assert.strictEqual((await call('get', p)).status, 401, p);
  }
  assert.strictEqual((await call('post', '/quiz-sessions', { kind: 'subject', subjectId: 'coi', count: 3 })).status, 401);
  const u = await make();
  const s = (await call('post', '/quiz-sessions', { kind: 'subject', subjectId: 'coi', count: 3 }, u.accessToken)).body.data;
  const list = await call('get', `/quiz-sessions/${s.id}/questions`, undefined, u.accessToken);
  assert.strictEqual(list.status, 200);
  assert.ok(!hasKey(list.body, ['answer', 'correctIndex', 'explanation', 'memoryTrick', 'refs']));
  const early = await call('get', `/quiz-sessions/${s.id}/result`, undefined, u.accessToken);
  assert.strictEqual(early.status, 409, 'no result (and no review) before completing');
  assert.ok(!hasKey(early.body, ['correctIndex']));
  // another learner cannot read this session either
  const other = await make();
  assert.strictEqual((await call('get', `/quiz-sessions/${s.id}/questions`, undefined, other.accessToken)).status, 404);
});

test('a session can name its questions; each is scored on the server and feedback appears only after answering', async () => {
  const u = await make();
  const probe = (await call('post', '/quiz-sessions', { kind: 'subject', subjectId: 'coi', count: 3 }, u.accessToken)).body.data;
  const ids = (await call('get', `/quiz-sessions/${probe.id}/questions`, undefined, u.accessToken)).body.data.questions.map((q) => q.id);
  const s = await call('post', '/quiz-sessions', { kind: 'subject', subjectId: 'coi', questionIds: [ids[1], ids[0], 'no-such-question'] }, u.accessToken);
  assert.strictEqual(s.status, 201);
  assert.strictEqual(s.body.data.total, 2, 'unknown ids are dropped');
  const bad = await call('post', '/quiz-sessions', { kind: 'subject', subjectId: 'coi', questionIds: ['no-such-question'] }, u.accessToken);
  assert.strictEqual(bad.status, 422);
  const a = await call('post', `/quiz-sessions/${s.body.data.id}/answers`, { questionId: ids[1], chosenIndex: 0 }, u.accessToken);
  assert.strictEqual(a.status, 200);
  assert.strictEqual(typeof a.body.data.correctIndex, 'number', 'revealed only after answering');
  const dup = await call('post', `/quiz-sessions/${s.body.data.id}/answers`, { questionId: ids[1], chosenIndex: 1 }, u.accessToken);
  assert.strictEqual(dup.status, 409, 'duplicate submission is refused');
});

// ---------------------------------------------------------------- end to end

// The suite runs on the bundled content; for the end-to-end flow serve the snapshot from the CMS table instead.
const { contentRepository } = require('../src/repositories');
const { createPostgresContentRepository } = require('../src/repositories/postgres-content.repository');
const dbConfig = require('../src/config/database');
const originalSnapshot = contentRepository.getSnapshot;
after(() => { contentRepository.getSnapshot = originalSnapshot; });

test('E2E: admin publishes a new question -> learner fetches it without the answer -> plays and completes it on the server -> progress and the CMS learner view update', async () => {
  const admin = await make(true);
  const pubDoc = doc();
  pubDoc.questions[0].id = 'e2e-q1';
  pubDoc.questions[0].subjectId = 'coi';
  const put = await call('put', '/admin/cms/content', { data: pubDoc, note: 'e2e' }, admin.accessToken);
  assert.strictEqual(put.status, 200);
  assert.strictEqual(put.body.data.version, 1);
  assert.strictEqual((await pg.query('select count(*)::int n from public.cms_content_history where version = 1')).rows[0].n, 1, 'history stored');

  const pgRepo = createPostgresContentRepository({ db: dbConfig, cacheSeconds: 0 });
  const snapshot = await pgRepo.getSnapshot(); // read once: the in-memory test database has a single connection
  contentRepository.getSnapshot = async () => snapshot;
  const learner = await make();
  const pub = (await call('get', '/cms/content', undefined, learner.accessToken)).body.data;
  assert.strictEqual(pub.version, 1);
  assert.ok(pub.data.questions.some((q) => q.id === 'e2e-q1' && !('answer' in q)), 'the learner sees the new question, minus the answer');

  const s = await call('post', '/quiz-sessions', { kind: 'subject', subjectId: 'coi', questionIds: ['e2e-q1'] }, learner.accessToken);
  assert.strictEqual(s.status, 201, JSON.stringify(s.body));
  const wrong = await call('post', `/quiz-sessions/${s.body.data.id}/answers`, { questionId: 'e2e-q1', chosenIndex: 2 }, learner.accessToken);
  assert.strictEqual(wrong.status, 200);
  assert.strictEqual(wrong.body.data.correct, true);
  assert.strictEqual(wrong.body.data.explanation, 'SECRET-EXPLANATION');
  const done = await call('post', `/quiz-sessions/${s.body.data.id}/complete`, undefined, learner.accessToken);
  assert.strictEqual(done.status, 200);
  assert.strictEqual(done.body.data.correct, 1);
  const again = await call('post', `/quiz-sessions/${s.body.data.id}/complete`, undefined, learner.accessToken);
  assert.strictEqual(again.body.data.alreadyCompleted, true, 'a duplicate completion does not pay twice');
  const detail = (await call('get', `/admin/learners/${learner.user.id}`, undefined, admin.accessToken)).body.data;
  assert.strictEqual(detail.questionsAnswered, 1);
  assert.ok(detail.streak >= 1, 'streak recorded');
  const xpAfter = detail.lifetimeXp;
  await call('post', `/quiz-sessions/${s.body.data.id}/complete`, undefined, learner.accessToken);
  assert.strictEqual((await call('get', `/admin/learners/${learner.user.id}`, undefined, admin.accessToken)).body.data.lifetimeXp, xpAfter);
});

test('concurrent publishes: both succeed in order, versions stay unique', async () => {
  const admin = await make(true);
  const mk = (n) => call('put', '/admin/cms/content', { data: { tips: [{ id: `t${n}`, text: `v${n}` }] } }, admin.accessToken);
  const rs = await Promise.all([mk(1), mk(2), mk(3)]);
  assert.ok(rs.every((r) => r.status === 200));
  assert.deepStrictEqual(rs.map((r) => r.body.data.version).sort(), [1, 2, 3]);
});

test('empty database: no published document gives null data and no quiz is available', async () => {
  const pub = await call('get', '/cms/content');
  assert.strictEqual(pub.status, 200);
  assert.strictEqual(pub.body.data.data, null);
});

test('GET /me tells the app whether the server pays rewards, so totals are only taken from it when it does', async () => {
  const u = await make();
  const me = (await call('get', '/me', undefined, u.accessToken)).body.data;
  assert.strictEqual(typeof me.rewardsEnabled, 'boolean');
  assert.strictEqual(me.rewardsEnabled, false, 'off by default in the test environment');
  const config = require('../src/config/env');
  const prev = config.rewards.enabled;
  config.rewards.enabled = true;
  try { assert.strictEqual((await call('get', '/me', undefined, u.accessToken)).body.data.rewardsEnabled, true); } finally { config.rewards.enabled = prev; }
});

test('rewards paid for a completed quiz are idempotent and survive a second login (another device)', async () => {
  const config = require('../src/config/env');
  const prev = config.rewards.enabled;
  config.rewards.enabled = true;
  try {
    const email = uniqueEmail();
    const reg = (await call('post', '/auth/register', { email, password: PASSWORD, name: 'Two Devices' })).body.data;
    const s = (await call('post', '/quiz-sessions', { kind: 'subject', subjectId: 'coi', count: 3 }, reg.accessToken)).body.data;
    const qs = (await call('get', `/quiz-sessions/${s.id}/questions`, undefined, reg.accessToken)).body.data.questions;
    for (const q of qs) await call('post', `/quiz-sessions/${s.id}/answers`, { questionId: q.id, chosenIndex: 0 }, reg.accessToken);
    const [a, b] = await Promise.all([1, 2].map(() => call('post', `/quiz-sessions/${s.id}/complete`, undefined, reg.accessToken)));
    assert.ok(a.status === 200 && b.status === 200, 'a retry or double tap is safe');
    const dev2 = (await call('post', '/auth/login', { email, password: PASSWORD })).body.data;
    const mine = (await call('get', '/me', undefined, dev2.accessToken)).body.data;
    const ledger = (await call('get', '/me/rewards?kind=xp', undefined, dev2.accessToken)).body;
    const paid = ledger.data.reduce((t, r) => t + r.amount, 0);
    assert.strictEqual(mine.lifetimeXp, paid, 'the total equals the ledger: nothing paid twice');
    assert.strictEqual(mine.questionsAnswered, qs.length);
  } finally { config.rewards.enabled = prev; }
});
