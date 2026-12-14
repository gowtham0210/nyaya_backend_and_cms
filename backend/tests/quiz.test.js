const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { newUser, uuid } = require('./helpers/auth');
const app = require('../src/app');
const db = require('../src/config/database');
const config = require('../src/config/env');
const { contentRepository } = require('../src/repositories');

let pg;
let bank; // question id -> question (WITH answers: test-side knowledge only)
before(async () => {
  pg = await setupDatabase();
  bank = new Map((await contentRepository.getSnapshot()).questions.map((q) => [q.id, q]));
});
after(async () => { await pg.close(); });

const call = (method, p, u, body) => {
  let r = request(app)[method](`/api/v1${p}`).set(u.headers);
  if (body !== undefined) r = r.send(body);
  return r;
};
const start = async (u, body) => (await call('post', '/quiz-sessions', u, body)).body.data;
const questionsOf = async (u, id) => (await call('get', `/quiz-sessions/${id}/questions`, u)).body.data.questions;
/** Answers questions in order; plan[i] = true for a right answer, false for a wrong one. */
async function play(u, sessionId, plan) {
  const qs = await questionsOf(u, sessionId);
  const out = [];
  for (let i = 0; i < plan.length; i++) {
    const real = bank.get(qs[i].id);
    const chosenIndex = plan[i] ? real.answer : (real.answer + 1) % real.options.length;
    out.push(await call('post', `/quiz-sessions/${sessionId}/answers`, u, { questionId: qs[i].id, chosenIndex }));
  }
  return out;
}
const withConfig = async (patch, fn) => {
  const saved = {};
  for (const [section, values] of Object.entries(patch)) { saved[section] = { ...config[section] }; Object.assign(config[section], values); }
  try { await fn(); } finally { for (const [s, v] of Object.entries(saved)) Object.assign(config[s], v); }
};

// ---------------- starting ----------------
test('daily quiz metadata', async () => {
  const u = await newUser();
  const r = await call('get', '/quizzes/daily', u);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.data.questionCount, 5);
  assert.strictEqual(r.body.data.completedToday, false);
  assert.ok(!JSON.stringify(r.body).includes('questionIds'), 'ids stay server-side');
});

test('start a session for every supported kind', async () => {
  const u = await newUser();
  const daily = await call('post', '/quiz-sessions', u, { kind: 'daily' });
  assert.strictEqual(daily.status, 201);
  assert.deepStrictEqual([daily.body.data.kind, daily.body.data.total, daily.body.data.status], ['daily', 5, 'active']);
  const subject = await start(u, { kind: 'subject', subjectId: 'coi', count: 4 });
  assert.strictEqual(subject.total, 4);
  const lesson = await start(u, { kind: 'lesson', lessonId: 'bns-body-1' });
  assert.ok(lesson.total > 0);
  const defaults = await start(u, { kind: 'subject', subjectId: 'coi' });
  assert.strictEqual(defaults.total, 10);
});

test('start validation and unknown content', async () => {
  const u = await newUser();
  const cases = [
    [{ kind: 'bogus' }, 400], [{}, 400], [{ kind: 'lesson' }, 400], [{ kind: 'subject', subjectId: 'coi', count: 0 }, 400],
    [{ kind: 'subject', subjectId: 'coi', count: 21 }, 400], [{ kind: 'daily', extra: 1 }, 400],
    [{ kind: 'lesson', lessonId: 'nope' }, 404], [{ kind: 'subject', subjectId: 'nope' }, 404], [{ kind: 'judgment', judgmentId: 'nope' }, 404],
  ];
  for (const [body, status] of cases) assert.strictEqual((await call('post', '/quiz-sessions', u, body)).status, status, JSON.stringify(body));
});

// ---------------- never leaking answers ----------------
test('the questions of a session never contain answers, explanations or hints', async () => {
  const u = await newUser();
  const s = await start(u, { kind: 'daily' });
  const r = await call('get', `/quiz-sessions/${s.id}/questions`, u);
  assert.strictEqual(r.body.data.questions.length, 5);
  const text = JSON.stringify(r.body);
  for (const key of ['"answer"', 'explanation', 'chosenPct', 'memoryTrick', '"refs"', 'correctIndex']) assert.ok(!text.includes(key), `leaks ${key}`);
  assert.deepStrictEqual(Object.keys(r.body.data.questions[0]).sort(), ['answered', 'difficulty', 'id', 'options', 'passage', 'passageId', 'section', 'stem', 'subjectId', 'topic']);
  // The session list and details do not carry them either.
  assert.ok(!/explanation|"answer"/.test(JSON.stringify((await call('get', `/quiz-sessions/${s.id}`, u)).body)));
});

test('a passage-based question carries its passage text (needed to answer it) but still no answer', async () => {
  const u = await newUser();
  const { ensureUser } = require('../src/repositories/users.repository');
  await ensureUser(u.id);
  const withPassage = [...bank.values()].find((q) => q.passageId);
  const session = await require('../src/repositories/quiz.repository').createSession(u.id, { kind: 'daily', refId: 'test', questionIds: [withPassage.id], ttlMinutes: 30 });
  const r = await call('get', `/quiz-sessions/${session.id}/questions`, u);
  const q = r.body.data.questions[0];
  assert.strictEqual(q.passage.id, withPassage.passageId);
  assert.ok(q.passage.text.length > 50);
  assert.ok(!/explanation|"answer"|correctIndex/.test(JSON.stringify(r.body)));
});

// ---------------- answering ----------------
test('answers are checked on the server and feedback is returned after locking in', async () => {
  const u = await newUser();
  const s = await start(u, { kind: 'daily' });
  const [right, wrong] = await play(u, s.id, [true, false]);
  assert.strictEqual(right.body.data.correct, true);
  assert.strictEqual(wrong.body.data.correct, false);
  assert.strictEqual(typeof wrong.body.data.correctIndex, 'number');
  assert.ok(wrong.body.data.explanation);
  assert.strictEqual((await call('get', `/quiz-sessions/${s.id}`, u)).body.data.answered, 2);
});

test('duplicate answers, foreign questions, bad indexes and client-supplied scores are rejected', async () => {
  const u = await newUser();
  const s = await start(u, { kind: 'daily' });
  const [q0] = await questionsOf(u, s.id);
  const url = `/quiz-sessions/${s.id}/answers`;
  assert.strictEqual((await call('post', url, u, { questionId: q0.id, chosenIndex: 0 })).status, 200);
  const dup = await call('post', url, u, { questionId: q0.id, chosenIndex: 1 });
  assert.strictEqual(dup.status, 409);
  assert.strictEqual(dup.body.error.code, 'ALREADY_ANSWERED');
  const other = [...bank.keys()].find((id) => !(['bns-5', 'coi-2', 'bns-1', 'coi-3', 'bns-8']).includes(id));
  assert.strictEqual((await call('post', url, u, { questionId: other, chosenIndex: 0 })).body.error.code, 'QUESTION_NOT_IN_SESSION');
  const [, q1] = await questionsOf(u, s.id);
  assert.strictEqual((await call('post', url, u, { questionId: q1.id, chosenIndex: 7 })).status, 400);
  assert.strictEqual((await call('post', url, u, { questionId: q1.id, chosenIndex: -1 })).status, 400);
  for (const extra of [{ correct: true }, { score: 5 }, { xp: 999 }, { isCorrect: true }]) {
    assert.strictEqual((await call('post', url, u, { questionId: q1.id, chosenIndex: 0, ...extra })).status, 400, JSON.stringify(extra));
  }
  assert.strictEqual((await call('get', `/quiz-sessions/${s.id}`, u)).body.data.answered, 1, 'rejected answers were not stored');
});

test('one user cannot read, answer or complete another user\'s session', async () => {
  const owner = await newUser();
  const thief = await newUser();
  const s = await start(owner, { kind: 'daily' });
  const [q0] = await questionsOf(owner, s.id);
  for (const [method, path, body] of [
    ['get', `/quiz-sessions/${s.id}`], ['get', `/quiz-sessions/${s.id}/questions`], ['get', `/quiz-sessions/${s.id}/result`],
    ['post', `/quiz-sessions/${s.id}/answers`, { questionId: q0.id, chosenIndex: 0 }], ['post', `/quiz-sessions/${s.id}/complete`],
  ]) assert.strictEqual((await call(method, path, thief, body)).status, 404, `${method} ${path}`);
  assert.strictEqual((await call('get', `/quiz-sessions/${s.id}`, owner)).status, 200);
  assert.strictEqual((await call('get', '/quiz-sessions/not-a-uuid', owner)).status, 400);
  assert.strictEqual((await call('get', `/quiz-sessions/${uuid()}`, owner)).status, 404);
});

// ---------------- completing and scoring ----------------
test('server-side scoring, idempotent completion, result review, history and stats', async () => {
  const u = await newUser();
  const s = await start(u, { kind: 'daily' });
  assert.strictEqual((await call('get', `/quiz-sessions/${s.id}/result`, u)).body.error.code, 'SESSION_NOT_COMPLETED');
  assert.strictEqual((await call('post', `/quiz-sessions/${s.id}/complete`, u)).body.error.code, 'NO_ANSWERS_SUBMITTED');
  await play(u, s.id, [true, true, false, true]); // 4 of 5 answered, 3 right
  const done = await call('post', `/quiz-sessions/${s.id}/complete`, u, { score: 5, xp: 9999 });
  assert.strictEqual(done.status, 200, 'extra body fields are simply ignored: the score is never taken from the client');
  const d = done.body.data;
  assert.deepStrictEqual([d.score, d.maxScore, d.correct, d.wrong, d.skipped, d.accuracy, d.accuracyPercent], [3, 5, 3, 1, 1, 0.6, 60]);
  assert.ok(d.timeTakenSeconds >= 0);
  assert.strictEqual(d.alreadyCompleted, false);
  assert.strictEqual(d.review.length, 5);
  assert.strictEqual(d.review.filter((r) => r.chosenIndex === null).length, 1);
  assert.ok(d.review.every((r) => typeof r.correctIndex === 'number'));

  const again = await call('post', `/quiz-sessions/${s.id}/complete`, u);
  assert.strictEqual(again.body.data.alreadyCompleted, true);
  assert.strictEqual(again.body.data.score, 3);
  assert.deepStrictEqual((await call('get', `/quiz-sessions/${s.id}/result`, u)).body.data.score, 3);

  // Answers can no longer be added, and the questions are closed.
  const [q0] = d.review;
  assert.strictEqual((await call('post', `/quiz-sessions/${s.id}/answers`, u, { questionId: q0.questionId, chosenIndex: 0 })).body.error.code, 'SESSION_NOT_ACTIVE');
  assert.strictEqual((await call('get', `/quiz-sessions/${s.id}/questions`, u)).status, 409);

  const stats = (await call('get', '/me/quiz-stats', u)).body.data;
  assert.deepStrictEqual([stats.sessionsCompleted, stats.questionsAnswered, stats.correctAnswers, stats.accuracy], [1, 4, 3, 0.75], 'completed twice, counted once');
  const hist = await call('get', '/me/quiz-sessions?status=completed', u);
  assert.strictEqual(hist.body.meta.total, 1);
  assert.strictEqual(hist.body.data[0].score, 3);
  assert.strictEqual((await call('get', '/me/quiz-sessions?status=bogus', u)).status, 400);
  assert.strictEqual((await call('get', '/me', u)).body.data.questionsAnswered, 4);
});

test('quiz history is private to each user', async () => {
  const a = await newUser();
  const b = await newUser();
  await start(a, { kind: 'daily' });
  assert.strictEqual((await call('get', '/me/quiz-sessions', a)).body.meta.total, 1);
  assert.strictEqual((await call('get', '/me/quiz-sessions', b)).body.meta.total, 0);
});

// ---------------- expiry ----------------
test('an expired session rejects answers and completion, and is marked expired', async () => {
  const u = await newUser();
  const s = await start(u, { kind: 'daily' });
  await play(u, s.id, [true]);
  await db.query(`update public.quiz_sessions set expires_at = now() - interval '1 minute' where id = $1`, [s.id]);
  const [, q1] = [null, { id: 'bns-1' }];
  const late = await call('post', `/quiz-sessions/${s.id}/answers`, u, { questionId: q1.id, chosenIndex: 0 });
  assert.strictEqual(late.status, 410);
  assert.strictEqual(late.body.error.code, 'SESSION_EXPIRED');
  const comp = await call('post', `/quiz-sessions/${s.id}/complete`, u);
  assert.strictEqual(comp.status, 410);
  assert.strictEqual((await call('get', `/quiz-sessions/${s.id}`, u)).body.data.status, 'expired', 'the expiry was persisted, not rolled back');
  assert.strictEqual((await call('get', `/quiz-sessions/${s.id}/questions`, u)).status, 410);
  assert.strictEqual((await call('get', '/me/quiz-stats', u)).body.data.sessionsCompleted, 0);
});

// ---------------- rewards ----------------
test('rewards are OFF by default: scoring works but nothing is paid', async () => {
  const u = await newUser();
  const s = await start(u, { kind: 'daily' });
  await play(u, s.id, [true, true, true, true, true]);
  const d = (await call('post', `/quiz-sessions/${s.id}/complete`, u)).body.data;
  assert.deepStrictEqual(d.rewards, { enabled: false, xp: 0, coins: 0 });
  assert.strictEqual((await call('get', '/rewards', u)).status, 404);
  assert.strictEqual((await call('get', '/me/rewards', u)).body.meta.total, 0);
  assert.strictEqual((await call('get', '/me', u)).body.data.lifetimeXp, 0);
});

test('with rewards enabled: server-calculated, recorded in the ledger, paid exactly once', async () => {
  await withConfig({ rewards: { enabled: true } }, async () => {
    const u = await newUser();
    const s = await start(u, { kind: 'daily' });
    await play(u, s.id, [true, true, true, true, true]);
    const d = (await call('post', `/quiz-sessions/${s.id}/complete`, u)).body.data;
    // 5 correct x 10 xp + combo bonus on answers 3,4,5 (3 x 5) + daily bonus 10 = 75 xp; 5 x 2 = 10 coins
    assert.deepStrictEqual(d.rewards, { enabled: true, xp: 75, coins: 10 });
    const me = (await call('get', '/me', u)).body.data;
    assert.deepStrictEqual([me.lifetimeXp, me.coins], [75, 10]);
    const ledger = (await call('get', '/me/rewards', u)).body.data;
    assert.deepStrictEqual(ledger.map((r) => `${r.kind}:${r.reason}:${r.amount}`).sort(), ['coins:correct_answers:10', 'xp:combo_bonus:15', 'xp:correct_answers:50', 'xp:daily_bonus:10']);
    assert.strictEqual((await call('get', '/me/rewards?kind=coins', u)).body.meta.total, 1);

    // Completing again, or via a retry, pays nothing more.
    await call('post', `/quiz-sessions/${s.id}/complete`, u);
    assert.strictEqual((await call('get', '/me', u)).body.data.lifetimeXp, 75);
    assert.strictEqual((await call('get', '/me/rewards', u)).body.meta.total, 4);
    assert.deepStrictEqual((await call('get', `/quiz-sessions/${s.id}/result`, u)).body.data.rewards, { enabled: true, xp: 75, coins: 10 });
  });
});

test('the daily bonus is paid once per day even across several daily sessions', async () => {
  await withConfig({ rewards: { enabled: true } }, async () => {
    const u = await newUser();
    const first = await start(u, { kind: 'daily' });
    await play(u, first.id, [true, false]);
    await call('post', `/quiz-sessions/${first.id}/complete`, u);
    const second = await start(u, { kind: 'daily' });
    await play(u, second.id, [true, false]);
    const d2 = (await call('post', `/quiz-sessions/${second.id}/complete`, u)).body.data;
    assert.strictEqual(d2.rewards.xp, 10, 'only the per-answer xp the second time');
    const bonus = (await call('get', '/me/rewards?kind=xp&limit=50', u)).body.data.filter((r) => r.reason === 'daily_bonus');
    assert.strictEqual(bonus.length, 1);
  });
});

test('concurrent completion requests never double-reward', async () => {
  await withConfig({ rewards: { enabled: true } }, async () => {
    const u = await newUser();
    const s = await start(u, { kind: 'daily' });
    await play(u, s.id, [true, true, true, true, true]);
    const results = await Promise.all(Array.from({ length: 6 }, () => call('post', `/quiz-sessions/${s.id}/complete`, u)));
    assert.ok(results.every((r) => r.status === 200));
    assert.strictEqual(results.filter((r) => r.body.data.alreadyCompleted === false).length, 1, 'exactly one request did the work');
    assert.strictEqual((await call('get', '/me', u)).body.data.lifetimeXp, 75);
    assert.strictEqual((await call('get', '/me/rewards', u)).body.meta.total, 4);
    assert.strictEqual((await call('get', '/me/quiz-stats', u)).body.data.sessionsCompleted, 1);
  });
});

test('concurrent duplicate answers store a single answer', async () => {
  const u = await newUser();
  const s = await start(u, { kind: 'daily' });
  const [q0] = await questionsOf(u, s.id);
  const rs = await Promise.all(Array.from({ length: 5 }, () => call('post', `/quiz-sessions/${s.id}/answers`, u, { questionId: q0.id, chosenIndex: 0 })));
  assert.deepStrictEqual(rs.map((r) => r.status).sort(), [200, 409, 409, 409, 409]);
});

// ---------------- free usage limit ----------------
test('free-tier limit is configurable, exempts daily quizzes and Pro users', async () => {
  await withConfig({ limits: { freeDailySessionLimit: 2 } }, async () => {
    const free = await newUser();
    assert.strictEqual((await call('post', '/quiz-sessions', free, { kind: 'subject', subjectId: 'coi' })).status, 201);
    assert.strictEqual((await call('post', '/quiz-sessions', free, { kind: 'subject', subjectId: 'coi' })).status, 201);
    const blocked = await call('post', '/quiz-sessions', free, { kind: 'subject', subjectId: 'coi' });
    assert.strictEqual(blocked.status, 403);
    assert.strictEqual(blocked.body.error.code, 'FREE_LIMIT_REACHED');
    assert.strictEqual((await call('post', '/quiz-sessions', free, { kind: 'daily' })).status, 201, 'daily quizzes are exempt');
    assert.deepStrictEqual((await call('get', '/me/quiz-stats', free)).body.data.freeUsage, { limit: 2, used: 2, remaining: 0, isPro: false, enforced: true });

    const pro = await newUser();
    await call('get', '/me', pro);
    await db.query('update public.user_profiles set is_pro = true where user_id = $1', [pro.id]);
    for (let i = 0; i < 4; i++) assert.strictEqual((await call('post', '/quiz-sessions', pro, { kind: 'subject', subjectId: 'coi' })).status, 201);
    assert.strictEqual((await call('get', '/me/quiz-stats', pro)).body.data.freeUsage.enforced, false);
  });
});

test('no free limit is enforced until one is configured', async () => {
  const u = await newUser();
  for (let i = 0; i < 4; i++) assert.strictEqual((await call('post', '/quiz-sessions', u, { kind: 'subject', subjectId: 'coi' })).status, 201);
  assert.strictEqual((await call('get', '/me/quiz-stats', u)).body.data.freeUsage.enforced, false);
});

// ---------------- streak through the API ----------------
test('completing quizzes on the same day counts the day once', async () => {
  const u = await newUser();
  for (let i = 0; i < 3; i++) {
    const s = await start(u, { kind: 'subject', subjectId: 'coi', count: 2 });
    await play(u, s.id, [true]);
    await call('post', `/quiz-sessions/${s.id}/complete`, u);
  }
  const streak = (await call('get', '/me/streak', u)).body.data;
  assert.deepStrictEqual([streak.current, streak.longest, streak.recentDays.length], [1, 1, 1]);
  assert.strictEqual((await call('get', '/quizzes/daily', u)).body.data.completedToday, false, 'only daily-kind completions mark the daily quiz done');
  const me = (await call('get', '/me', u)).body.data;
  assert.deepStrictEqual([me.streak, me.bestStreak], [1, 1]);
});

test('the daily quiz is marked completed after finishing it', async () => {
  const u = await newUser();
  const s = await start(u, { kind: 'daily' });
  await play(u, s.id, [true]);
  await call('post', `/quiz-sessions/${s.id}/complete`, u);
  assert.strictEqual((await call('get', '/quizzes/daily', u)).body.data.completedToday, true);
});
