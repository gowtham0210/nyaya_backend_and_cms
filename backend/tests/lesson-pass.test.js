const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { newUser } = require('./helpers/auth');
const app = require('../src/app');
const config = require('../src/config/env');
const { contentRepository } = require('../src/repositories');
const { totalMarks, requiredMarks, isPassed } = require('../src/utils/passmark');

let pg; let bank; let lesson;
before(async () => {
  pg = await setupDatabase();
  const snap = await contentRepository.getSnapshot();
  bank = new Map(snap.questions.map((q) => [q.id, q]));
  lesson = snap.chapters.flatMap((c) => c.lessons).find((l) => l.questionIds.length >= 4);
});
after(async () => { await pg.close(); });

const call = (method, p, u, body) => {
  let r = request(app)[method](`/api/v1${p}`).set(u.headers);
  if (body !== undefined) r = r.send(body);
  return r;
};

/** Plays one lesson session answering exactly `rightCount` questions correctly and the rest wrongly. Returns the completion result. */
async function play(u, rightCount) {
  const id = (await call('post', '/quiz-sessions', u, { kind: 'lesson', lessonId: lesson.id })).body.data.id;
  const qs = (await call('get', `/quiz-sessions/${id}/questions`, u)).body.data.questions;
  for (const [i, q] of qs.entries()) {
    const right = bank.get(q.id).answer;
    const chosen = i < rightCount ? right : (right + 1) % q.options.length;
    assert.strictEqual((await call('post', `/quiz-sessions/${id}/answers`, u, { questionId: q.id, chosenIndex: chosen })).status, 200);
  }
  const done = await call('post', `/quiz-sessions/${id}/complete`, u);
  assert.strictEqual(done.status, 200, JSON.stringify(done.body));
  return { result: done.body.data, total: qs.length };
}

test('pass mark: 50% of the marks available, rounded up, never a fixed number', () => {
  assert.deepStrictEqual([1, 2, 3, 4, 5, 10].map((n) => requiredMarks(totalMarks(n), 50)), [1, 1, 2, 2, 3, 5]);
  assert.strictEqual(isPassed(2, 4, 50), true);
  assert.strictEqual(isPassed(1, 4, 50), false);
  assert.strictEqual(isPassed(2, 5, 50), false, '2 of 5 is below 50%');
  assert.strictEqual(isPassed(3, 5, 50), true);
  assert.strictEqual(isPassed(0, 0, 50), false, 'nothing to answer never passes');
  assert.strictEqual(requiredMarks(8, 60), 5, 'follows the configured percent');
});

test('lesson result: zero correct does not pass, and says what was needed', async () => {
  const u = await newUser();
  const { result, total } = await play(u, 0);
  assert.strictEqual(result.pass.passed, false);
  assert.strictEqual(result.pass.requiredMarks, Math.ceil(total / 2));
  assert.deepStrictEqual([result.pass.marks, result.pass.totalMarks, result.pass.percent], [0, total, config.quiz.lessonPassPercent]);
});

test('lesson result: exactly half passes, one less does not (4 questions: 2 pass, 1 fails)', async () => {
  const u = await newUser();
  const total = lesson.questionIds.length;
  const need = Math.ceil(total / 2);
  assert.strictEqual((await play(u, need)).result.pass.passed, true);
  assert.strictEqual((await play(u, need - 1)).result.pass.passed, false);
});

test('lesson result: the learner can retry a failed lesson and then pass', async () => {
  const u = await newUser();
  assert.strictEqual((await play(u, 0)).result.pass.passed, false);
  assert.strictEqual((await play(u, lesson.questionIds.length)).result.pass.passed, true);
});

test('other quiz kinds carry no pass verdict', async () => {
  const u = await newUser();
  const id = (await call('post', '/quiz-sessions', u, { kind: 'daily' })).body.data.id;
  const q = (await call('get', `/quiz-sessions/${id}/questions`, u)).body.data.questions[0];
  await call('post', `/quiz-sessions/${id}/answers`, u, { questionId: q.id, chosenIndex: 0 });
  const done = await call('post', `/quiz-sessions/${id}/complete`, u);
  assert.strictEqual(done.body.data.pass, undefined);
});
