const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { newUser } = require('./helpers/auth');
const app = require('../src/app');
const config = require('../src/config/env');
const { contentRepository } = require('../src/repositories');

let pg; let bank; let lessons;
before(async () => {
  pg = await setupDatabase();
  const snap = await contentRepository.getSnapshot();
  bank = new Map(snap.questions.map((q) => [q.id, q]));
  lessons = snap.chapters.flatMap((c) => c.lessons).filter((l) => l.questionIds.length >= 4).slice(0, 3);
});
after(async () => { await pg.close(); });

const call = (method, p, u, body) => {
  let r = request(app)[method](`/api/v1${p}`).set(u.headers);
  if (body !== undefined) r = r.send(body);
  return r;
};
const progress = async (u) => (await call('get', '/me/learning-progress', u)).body.data;

/** Plays one lesson answering `rightCount` questions correctly and the rest wrongly. */
async function play(u, lesson, rightCount) {
  const id = (await call('post', '/quiz-sessions', u, { kind: 'lesson', lessonId: lesson.id })).body.data.id;
  const qs = (await call('get', `/quiz-sessions/${id}/questions`, u)).body.data.questions;
  for (const [i, q] of qs.entries()) {
    const right = bank.get(q.id).answer;
    const chosen = i < rightCount ? right : (right + 1) % q.options.length;
    await call('post', `/quiz-sessions/${id}/answers`, u, { questionId: q.id, chosenIndex: chosen });
  }
  assert.strictEqual((await call('post', `/quiz-sessions/${id}/complete`, u)).status, 200);
  return qs.length;
}

test('needs a signed-in learner', async () => {
  const r = await request(app).get('/api/v1/me/learning-progress');
  assert.strictEqual(r.status, 401);
});

test('a new learner has no progress', async () => {
  const u = await newUser();
  const p = await progress(u);
  assert.deepStrictEqual([p.completedLessonIds, p.lessons, p.passPercent], [[], [], config.quiz.lessonPassPercent]);
});

test('three passed lessons are all there when the learner comes back (same account, any device, any time)', async () => {
  const u = await newUser();
  for (const l of lessons) await play(u, l, l.questionIds.length);
  // "Another device": a fresh request with the same account and nothing else.
  const p = await progress(u);
  assert.deepStrictEqual([...p.completedLessonIds].sort(), lessons.map((l) => l.id).sort());
  for (const l of p.lessons) {
    assert.strictEqual(l.passed, true);
    assert.strictEqual(l.attempts, 1);
    assert.strictEqual(l.bestCorrect, l.bestTotal, 'the best attempt had every question right');
    assert.ok(l.lastAttemptAt);
  }
});

test('a failed attempt is kept as an attempt but does not complete the lesson', async () => {
  const u = await newUser();
  await play(u, lessons[0], 0);
  const p = await progress(u);
  assert.deepStrictEqual(p.completedLessonIds, []);
  assert.strictEqual(p.lessons.length, 1);
  assert.deepStrictEqual([p.lessons[0].lessonId, p.lessons[0].passed, p.lessons[0].attempts], [lessons[0].id, false, 1]);
});

test('passing on retry completes it; the earlier failure stays in the history; one row per lesson', async () => {
  const u = await newUser();
  const total = await play(u, lessons[0], 0);
  await play(u, lessons[0], total);
  const p = await progress(u);
  assert.deepStrictEqual(p.completedLessonIds, [lessons[0].id]);
  assert.strictEqual(p.lessons.length, 1, 'no duplicate record');
  assert.deepStrictEqual([p.lessons[0].passed, p.lessons[0].attempts], [true, 2]);
  assert.strictEqual(p.lessons[0].bestCorrect, total, 'the best attempt is the one reported');
});

test('a pass is never undone by a worse attempt afterwards', async () => {
  const u = await newUser();
  const total = await play(u, lessons[0], lessons[0].questionIds.length);
  await play(u, lessons[0], 0);
  const p = await progress(u);
  assert.deepStrictEqual(p.completedLessonIds, [lessons[0].id]);
  assert.strictEqual(p.lessons[0].attempts, 2);
  assert.strictEqual(total, lessons[0].questionIds.length);
});

test('progress belongs to the account: another learner sees none of it', async () => {
  const a = await newUser();
  const b = await newUser();
  await play(a, lessons[0], lessons[0].questionIds.length);
  assert.deepStrictEqual((await progress(b)).completedLessonIds, []);
  assert.deepStrictEqual((await progress(a)).completedLessonIds, [lessons[0].id]);
});

test('the Daily Quiz neither adds to nor removes from learning progress, and its own rules are unchanged', async () => {
  const u = await newUser();
  await play(u, lessons[0], lessons[0].questionIds.length);
  const before = await progress(u);
  const id = (await call('post', '/quiz-sessions', u, { kind: 'daily' })).body.data.id;
  const qs = (await call('get', `/quiz-sessions/${id}/questions`, u)).body.data.questions;
  await call('post', `/quiz-sessions/${id}/answers`, u, { questionId: qs[0].id, chosenIndex: 0 });
  assert.strictEqual((await call('post', `/quiz-sessions/${id}/complete`, u)).status, 200);
  assert.deepStrictEqual(await progress(u), before);
});
