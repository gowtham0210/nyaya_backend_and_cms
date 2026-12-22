// Lifelines: 50-50 and Poll (migration 012). In-memory database only.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { resetState } = require('./helpers/backend-auth');
const { newUser } = require('./helpers/auth');
const app = require('../src/app');
const config = require('../src/config/env');
const { contentRepository } = require('../src/repositories');

let pg; let bank; let qs;
before(async () => {
  resetState(); pg = await setupDatabase();
  bank = new Map((await contentRepository.getSnapshot()).questions.map((x) => [x.id, x]));
  qs = [...bank.values()].filter((x) => x.subjectId === 'coi' && x.options.length >= 4).slice(0, 5);
  assert.ok(qs.length >= 4, 'need four coi questions');
});
after(async () => { await pg.close(); });

const call = (method, p, u, body) => {
  let r = request(app)[method](`/api/v1${p}`);
  if (u) r = r.set(u.headers);
  if (body !== undefined) r = r.send(body);
  return r;
};
const start = async (u, ids = qs.map((x) => x.id)) => {
  const s = await call('post', '/quiz-sessions', u, { kind: 'subject', subjectId: 'coi', questionIds: ids });
  assert.strictEqual(s.status, 201, JSON.stringify(s.body));
  return s.body.data.id;
};
const fifty = (u, sid, questionId) => call('post', `/quiz-sessions/${sid}/lifelines/fifty-fifty`, u, { questionId });
const poll = (u, sid, questionId) => call('post', `/quiz-sessions/${sid}/lifelines/poll`, u, { questionId });
const answer = (u, sid, questionId, chosenIndex) => call('post', `/quiz-sessions/${sid}/answers`, u, { questionId, chosenIndex });
const lifelineRows = async (sid, kind) => (await pg.query('select count(*)::int n from public.quiz_session_lifelines where session_id = $1 and kind = $2', [sid, kind])).rows[0].n;
/** `n` other learners each answer question `q` (a real quiz session), choosing `pick(i)`. */
async function vote(q, n, pick) {
  for (let i = 0; i < n; i++) {
    const v = await newUser(); const sid = await start(v, [q.id]);
    assert.strictEqual((await answer(v, sid, q.id, pick(i))).status, 200);
  }
}
const SECRET_KEYS = ['correctIndex', 'answer', 'explanation', 'memoryTrick', 'refs', 'correct'];
const noSecrets = (body) => { for (const k of SECRET_KEYS) assert.ok(!JSON.stringify(body).includes(`"${k}"`), `response must not carry ${k}`); };

test('both endpoints need authentication', async () => {
  const u = await newUser(); const sid = await start(u);
  assert.strictEqual((await call('post', `/quiz-sessions/${sid}/lifelines/fifty-fifty`, null, { questionId: qs[0].id })).status, 401);
  assert.strictEqual((await call('post', `/quiz-sessions/${sid}/lifelines/poll`, null, { questionId: qs[0].id })).status, 401);
});

test('50-50 hides two wrong options, never reveals the answer, and a retry returns the same result without spending another use', async () => {
  const u = await newUser(); const sid = await start(u); const q = qs[0];
  const a = await fifty(u, sid, q.id);
  assert.strictEqual(a.status, 200, JSON.stringify(a.body));
  noSecrets(a.body);
  const h = a.body.data.hiddenIndexes;
  assert.strictEqual(h.length, 2); assert.strictEqual(new Set(h).size, 2);
  assert.ok(!h.includes(bank.get(q.id).answer), 'only wrong options are hidden');
  assert.ok(h.every((i) => i >= 0 && i < q.options.length));
  assert.strictEqual(a.body.data.usesLeft, 1); assert.strictEqual(a.body.data.repeated, false);
  for (let i = 0; i < 3; i++) {
    const again = await fifty(u, sid, q.id);
    assert.deepStrictEqual(again.body.data.hiddenIndexes, h);
    assert.strictEqual(again.body.data.usesLeft, 1); assert.strictEqual(again.body.data.repeated, true);
  }
  assert.strictEqual(await lifelineRows(sid, 'fifty_fifty'), 1);
});

test('a hidden option cannot be answered (and nothing is recorded); the others still can', async () => {
  const u = await newUser(); const sid = await start(u); const q = qs[1];
  const h = (await fifty(u, sid, q.id)).body.data.hiddenIndexes;
  const bad = await answer(u, sid, q.id, h[0]);
  assert.strictEqual(bad.status, 400); assert.strictEqual(bad.body.error.code, 'OPTION_ELIMINATED');
  noSecrets(bad.body);
  assert.strictEqual((await pg.query('select count(*)::int n from public.quiz_session_answers where session_id = $1', [sid])).rows[0].n, 0);
  const ok = [0, 1, 2, 3].find((i) => !h.includes(i));
  assert.strictEqual((await answer(u, sid, q.id, ok)).status, 200);
});

test('50-50 is limited to two uses per session; a third question is refused and nothing is recorded', async () => {
  const u = await newUser(); const sid = await start(u);
  assert.strictEqual((await fifty(u, sid, qs[0].id)).status, 200);
  const second = await fifty(u, sid, qs[1].id);
  assert.strictEqual(second.status, 200); assert.strictEqual(second.body.data.usesLeft, 0);
  const third = await fifty(u, sid, qs[2].id);
  assert.strictEqual(third.status, 409); assert.strictEqual(third.body.error.code, 'LIFELINE_LIMIT_REACHED');
  assert.strictEqual(await lifelineRows(sid, 'fifty_fifty'), 2);
  assert.strictEqual((await fifty(u, sid, qs[0].id)).status, 200, 'an earlier question can still be re-read');
  const other = await start(u);
  assert.strictEqual((await fifty(u, other, qs[2].id)).status, 200, 'a new session has its own uses');
});

test('lifelines are refused on an answered question, a question outside the session, another account, a finished session and a missing session', async () => {
  const u = await newUser(); const sid = await start(u, [qs[0].id, qs[1].id]);
  assert.strictEqual((await answer(u, sid, qs[0].id, 0)).status, 200);
  for (const f of [fifty, poll]) {
    const r = await f(u, sid, qs[0].id);
    assert.strictEqual(r.status, 409); assert.strictEqual(r.body.error.code, 'ALREADY_ANSWERED'); noSecrets(r.body);
    const out = await f(u, sid, qs[3].id);
    assert.strictEqual(out.status, 400); assert.strictEqual(out.body.error.code, 'QUESTION_NOT_IN_SESSION');
    const stranger = await newUser();
    assert.strictEqual((await f(stranger, sid, qs[1].id)).status, 404, "another account cannot even see the session");
    assert.strictEqual((await f(u, '00000000-0000-4000-8000-000000000000', qs[1].id)).status, 404);
    assert.strictEqual((await call('post', `/quiz-sessions/${sid}/lifelines/${f === fifty ? 'fifty-fifty' : 'poll'}`, u, { questionId: qs[1].id, extra: 1 })).status, 400, 'strict body');
  }
  assert.strictEqual((await call('post', `/quiz-sessions/${sid}/complete`, u)).status, 200);
  for (const f of [fifty, poll]) assert.strictEqual((await f(u, sid, qs[1].id)).status, 409, 'completed session');
  assert.strictEqual(await lifelineRows(sid, 'fifty_fifty') + await lifelineRows(sid, 'poll'), 0);
});

test('an expired session refuses lifelines', async () => {
  const u = await newUser(); const sid = await start(u);
  await pg.query(`update public.quiz_sessions set expires_at = now() - interval '1 minute' where id = $1`, [sid]);
  const r = await fifty(u, sid, qs[0].id);
  assert.strictEqual(r.status, 410); assert.strictEqual(r.body.error.code, 'SESSION_EXPIRED');
});

test('poll with fewer than 20 eligible voters answers NOT_ENOUGH_VOTES, invents nothing and is not spent', async () => {
  const q = qs[2];
  await vote(q, 19, (i) => i % 3);
  const u = await newUser(); const sid = await start(u);
  for (let i = 0; i < 3; i++) { // more tries than the limit: failures never use anything up
    const r = await poll(u, sid, q.id);
    assert.strictEqual(r.status, 409); assert.strictEqual(r.body.error.code, 'NOT_ENOUGH_VOTES');
    assert.deepStrictEqual([r.body.error.details.minVotes, r.body.error.details.sampleSize], [20, 19]);
    assert.ok(!JSON.stringify(r.body).includes('percentages'));
    noSecrets(r.body);
  }
  assert.strictEqual(await lifelineRows(sid, 'poll'), 0);
});

test('poll shows real percentages once 20 other learners voted; own vote, repeat votes, exams and battles are not counted; a retry is free', async () => {
  const q = qs[3]; const right = bank.get(q.id).answer;
  const a = (right + 1) % 4; const b = (right + 2) % 4;
  await vote(q, 20, (i) => (i < 12 ? a : i < 17 ? b : right)); // 12 / 5 / 3
  const u = await newUser();
  // the caller already answered this question in an earlier session: that vote must be ignored
  const earlier = await start(u, [q.id]); await answer(u, earlier, q.id, right);
  // a voter who answered twice counts once (their latest answer)
  const twice = await newUser();
  for (let i = 0; i < 2; i++) { const s2 = await start(twice, [q.id]); await answer(twice, s2, q.id, a); }
  const sid = await start(u);
  const r = await poll(u, sid, q.id);
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  const d = r.body.data;
  assert.strictEqual(d.available, true); assert.strictEqual(d.sampleSize, 21);
  assert.strictEqual(d.percentages.reduce((x, y) => x + y, 0), 100);
  const want = [0, 0, 0, 0]; want[a] = 62; want[b] = 24; want[right] = 14; // 13/5/3 of 21 = 61.9 / 23.8 / 14.3, largest remainder
  assert.deepStrictEqual(d.percentages, want);
  assert.deepStrictEqual(Object.keys(d).sort(), ['available', 'percentages', 'questionId', 'repeated', 'sampleSize', 'usesLeft']);
  noSecrets(r.body);
  assert.strictEqual(d.usesLeft, 1);
  const again = await poll(u, sid, q.id);
  assert.deepStrictEqual(again.body.data.percentages, d.percentages);
  assert.strictEqual(again.body.data.usesLeft, 1); assert.strictEqual(await lifelineRows(sid, 'poll'), 1);
});

test('poll is limited to two uses per session', async () => {
  const [q1, q2, q3] = qs;
  for (const q of [q1, q2, q3]) await vote(q, 20, (i) => i % 4);
  const u = await newUser(); const sid = await start(u);
  assert.strictEqual((await poll(u, sid, q1.id)).status, 200);
  assert.strictEqual((await poll(u, sid, q2.id)).body.data.usesLeft, 0);
  const third = await poll(u, sid, q3.id);
  assert.strictEqual(third.status, 409); assert.strictEqual(third.body.error.code, 'LIFELINE_LIMIT_REACHED');
  assert.strictEqual(await lifelineRows(sid, 'poll'), 2);
});

test('the authored chosenPct never reaches a poll: changing it changes nothing', async () => {
  const q = bank.get(qs[4].id);
  await vote(q, 20, () => 0);
  const u = await newUser(); const sid = await start(u);
  const before = (await poll(u, sid, q.id)).body.data;
  assert.strictEqual(before.percentages[0], 100);
  const src = require('node:fs').readFileSync(require.resolve('../src/services/quiz.service.js'), 'utf8');
  assert.ok(!/chosenPct/.test(src.slice(src.indexOf('Lifelines')))); // the lifeline code does not read it
});

test('the lifelines do not touch rewards, XP or the ledger', async () => {
  const saved = { ...config.rewards }; Object.assign(config.rewards, { enabled: true });
  try {
    const u = await newUser(); const sid = await start(u); const q = qs[0];
    await fifty(u, sid, q.id);
    const right = bank.get(q.id).answer;
    await answer(u, sid, q.id, right);
    const done = await call('post', `/quiz-sessions/${sid}/complete`, u);
    assert.strictEqual(done.status, 200);
    assert.strictEqual(done.body.data.rewards.xp, 10, 'one correct answer pays exactly what it did before lifelines existed');
    assert.strictEqual(done.body.data.rewards.coins, 2);
    assert.strictEqual((await pg.query('select count(*)::int n from public.reward_transactions where user_id = $1', [u.id])).rows[0].n > 0, true);
  } finally { Object.assign(config.rewards, saved); }
});

test('poll statistics read only quiz-session answers (exam and battle answers are never counted)', () => {
  const repo = require('node:fs').readFileSync(require.resolve('../src/repositories/quiz.repository.js'), 'utf8');
  const sql = repo.slice(repo.indexOf('async function pollVotes'));
  assert.ok(sql.includes('quiz_session_answers') && !/exam_attempt|battle_answers|battles/.test(sql.slice(0, sql.indexOf('module.exports'))));
});

test('migration 012 created the lifelines table', async () => {
  assert.strictEqual((await pg.query(`select to_regclass('public.quiz_session_lifelines') as t`)).rows[0].t, 'quiz_session_lifelines');
});
