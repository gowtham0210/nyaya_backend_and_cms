const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { newUser } = require('./helpers/auth');
const app = require('../src/app');
const config = require('../src/config/env');
const { contentRepository } = require('../src/repositories');

let pg;
let bank;
before(async () => {
  pg = await setupDatabase();
  bank = new Map((await contentRepository.getSnapshot()).questions.map((q) => [q.id, q]));
});
after(async () => { await pg.close(); });

const call = (method, p, u, body) => {
  let r = request(app)[method](`/api/v1${p}`);
  if (u) r = r.set(u.headers);
  if (body !== undefined) r = r.send(body);
  return r;
};
const using = async (obj, patch, fn) => {
  const saved = { ...obj };
  Object.assign(obj, patch);
  try { await fn(); } finally { Object.assign(obj, saved); }
};
const player = async (name) => { const u = await newUser(); await call('patch', '/me', u, { name, city: 'Pune' }); return u; };

/** Two players in a running battle. */
async function startBattle(topic = 'mixed', visibility = 'public') {
  const a = await player('Asha'), b = await player('Bhim');
  const made = await call('post', '/battles', a, { topic, visibility });
  assert.strictEqual(made.status, 201, JSON.stringify(made.body));
  const id = made.body.data.id;
  const joined = await call('post', `/battles/${id}/join`, b, visibility === 'private' ? { inviteCode: made.body.data.inviteCode } : undefined);
  assert.strictEqual(joined.status, 200, JSON.stringify(joined.body));
  return { a, b, id, made: made.body.data };
}
/** Plays n rounds for a user. plan[i] = 'right' | 'wrong'. Returns the last answer response. */
async function play(u, id, plan) {
  let last;
  for (const how of plan) {
    const cur = (await call('get', `/battles/${id}/question`, u)).body.data;
    const q = bank.get(cur.question.id);
    const chosenIndex = how === 'right' ? q.answer : (q.answer + 1) % q.options.length;
    last = await call('post', `/battles/${id}/answers`, u, { questionId: q.id, chosenIndex });
    assert.strictEqual(last.status, 200, JSON.stringify(last.body));
  }
  return last;
}
const ROUNDS = () => config.arena.battle.rounds;
const all = (how, n = ROUNDS()) => Array(n).fill(how);

// ---------------- eligibility and creation ----------------
test('battles need a signed-in, non-anonymous account (anonymous sessions only when the team allows them)', async () => {
  assert.strictEqual((await call('get', '/battles')).status, 401);
  assert.strictEqual((await call('post', '/battles', undefined, { topic: 'mixed' })).status, 401);
  const anon = await newUser({ is_anonymous: true });
  const r = await call('post', '/battles', anon, { topic: 'mixed' });
  assert.strictEqual(r.status, 403);
  assert.strictEqual(r.body.error.code, 'ACCOUNT_REQUIRED');
  assert.strictEqual((await call('get', '/battles', anon)).status, 403);
  await using(config.arena, { allowAnonymous: true }, async () => assert.strictEqual((await call('post', '/battles', anon, { topic: 'mixed' })).status, 201));
});

test('create validates the request and never returns the questions or answers', async () => {
  const a = await player('Asha');
  assert.strictEqual((await call('post', '/battles', a, { topic: 'astrology' })).status, 400);
  assert.strictEqual((await call('post', '/battles', a, {})).status, 400);
  assert.strictEqual((await call('post', '/battles', a, { topic: 'mixed', winner: 'me' })).status, 400);
  assert.strictEqual((await call('post', '/battles', a, { topic: 'mixed', visibility: 'secret' })).status, 400);
  const r = await call('post', '/battles', a, { topic: 'bns-bnss' });
  assert.strictEqual(r.status, 201);
  const d = r.body.data;
  assert.deepStrictEqual([d.status, d.visibility, d.rounds, d.roundSeconds, d.topicLabel], ['open', 'public', 5, 15, 'BNS and BNSS']);
  assert.strictEqual(d.inviteCode, undefined, 'public battles have no code');
  assert.ok(!/questionIds|stem|answer|explanation/.test(JSON.stringify(r.body)));
  const topics = (await call('get', '/battles/topics', a)).body.data;
  assert.deepStrictEqual(topics.map((t) => t.label), ['Mixed', 'BNS and BNSS', 'Constitution', 'Contract']);
});

test('the questions follow the topic and the number of rounds', async () => {
  const a = await player('Asha');
  const id = (await call('post', '/battles', a, { topic: 'constitution' })).body.data.id;
  const row = (await pg.query('select question_ids from public.battles where id = $1', [id])).rows[0];
  assert.strictEqual(row.question_ids.length, 5);
  assert.strictEqual(new Set(row.question_ids).size, 5, 'no repeated question');
  for (const qid of row.question_ids) assert.strictEqual(bank.get(qid).subjectId, 'coi');
});

test('open battles list: public only, never your own, filtered by topic', async () => {
  const a = await player('Asha'), b = await player('Bhim');
  const pub = (await call('post', '/battles', a, { topic: 'contract' })).body.data.id;
  const priv = (await call('post', '/battles', a, { topic: 'contract', visibility: 'private' })).body.data;
  assert.ok(priv.inviteCode && priv.inviteCode.length >= 8);
  const forB = (await call('get', '/battles?topic=contract', b)).body;
  assert.ok(forB.data.some((x) => x.id === pub));
  assert.ok(!forB.data.some((x) => x.id === priv.id), 'private battles are not listed');
  assert.strictEqual(forB.data.find((x) => x.id === pub).creator.name, 'Asha');
  assert.ok(!(await call('get', '/battles?topic=contract', a)).body.data.some((x) => x.id === pub), 'own battles are not offered');
  assert.ok(!(await call('get', '/battles?topic=mixed', b)).body.data.some((x) => x.id === pub));
  assert.ok(!JSON.stringify(forB).includes(a.id), 'user ids are not exposed');
});

test('a user may only keep a limited number of battles open at once', async () => {
  const a = await player('Asha');
  await using(config.arena.battle, { maxOpenPerUser: 2 }, async () => {
    assert.strictEqual((await call('post', '/battles', a, { topic: 'mixed' })).status, 201);
    assert.strictEqual((await call('post', '/battles', a, { topic: 'mixed' })).status, 201);
    const r = await call('post', '/battles', a, { topic: 'mixed' });
    assert.strictEqual(r.status, 429);
    assert.strictEqual(r.body.error.code, 'TOO_MANY_OPEN_BATTLES');
  });
});

// ---------------- joining ----------------
test('joining: one opponent, never yourself, never twice, never a full battle', async () => {
  const a = await player('Asha'), b = await player('Bhim'), c = await player('Chitra');
  const id = (await call('post', '/battles', a, { topic: 'mixed' })).body.data.id;
  const own = await call('post', `/battles/${id}/join`, a);
  assert.strictEqual(own.status, 409);
  assert.strictEqual(own.body.error.code, 'ALREADY_JOINED');
  const ok = await call('post', `/battles/${id}/join`, b);
  assert.strictEqual(ok.status, 200);
  assert.deepStrictEqual([ok.body.data.status, ok.body.data.opponent.name], ['active', 'Asha']);
  const again = await call('post', `/battles/${id}/join`, b);
  assert.strictEqual(again.status, 409);
  assert.strictEqual(again.body.error.code, 'ALREADY_JOINED');
  const late = await call('post', `/battles/${id}/join`, c);
  assert.strictEqual(late.status, 409);
  assert.strictEqual(late.body.error.code, 'BATTLE_NOT_OPEN');
  assert.strictEqual((await pg.query('select count(*)::int as n from public.battle_players where battle_id = $1', [id])).rows[0].n, 2);
  assert.strictEqual((await call('post', '/battles/11111111-1111-4111-8111-111111111111/join', c)).status, 404);
  assert.strictEqual((await call('post', '/battles/not-a-uuid/join', c)).status, 400);
});

test('simultaneous joins: exactly one player gets the seat', async () => {
  const a = await player('Asha');
  const rivals = await Promise.all([1, 2, 3, 4, 5, 6].map((i) => player(`Rival${i}`)));
  const id = (await call('post', '/battles', a, { topic: 'mixed' })).body.data.id;
  const out = await Promise.all(rivals.map((u) => call('post', `/battles/${id}/join`, u)));
  assert.strictEqual(out.filter((r) => r.status === 200).length, 1);
  assert.ok(out.filter((r) => r.status !== 200).every((r) => r.status === 409 && r.body.error.code === 'BATTLE_NOT_OPEN'));
  assert.strictEqual((await pg.query('select count(*)::int as n from public.battle_players where battle_id = $1', [id])).rows[0].n, 2);
});

test('private battles need the invite code and look non-existent without it', async () => {
  const a = await player('Asha'), b = await player('Bhim'), c = await player('Chitra');
  const made = (await call('post', '/battles', a, { topic: 'mixed', visibility: 'private' })).body.data;
  assert.strictEqual((await call('post', `/battles/${made.id}/join`, b)).status, 404);
  assert.strictEqual((await call('post', `/battles/${made.id}/join`, b, { inviteCode: 'wrongcode1' })).status, 404);
  assert.strictEqual((await call('get', `/battles/${made.id}`, b)).status, 404);
  const ok = await call('post', `/battles/${made.id}/join`, b, { inviteCode: made.inviteCode });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.body.data.inviteCode, undefined, 'the code is not shown once the battle started');
  assert.strictEqual((await call('post', `/battles/${made.id}/join`, c, { inviteCode: made.inviteCode })).status, 409);
});

test('an open battle expires, and can be cancelled only by its creator', async () => {
  const a = await player('Asha'), b = await player('Bhim');
  const old = (await call('post', '/battles', a, { topic: 'mixed' })).body.data.id;
  await pg.query(`update public.battles set expires_at = now() - interval '1 minute' where id = $1`, [old]);
  assert.ok(!(await call('get', '/battles', b)).body.data.some((x) => x.id === old));
  const gone = await call('post', `/battles/${old}/join`, b);
  assert.strictEqual(gone.status, 410);
  assert.strictEqual(gone.body.error.code, 'BATTLE_EXPIRED');
  assert.strictEqual((await call('get', `/battles/${old}`, a)).body.data.status, 'expired');
  const id = (await call('post', '/battles', a, { topic: 'mixed' })).body.data.id;
  assert.strictEqual((await call('post', `/battles/${id}/cancel`, b)).status, 404);
  const c = await call('post', `/battles/${id}/cancel`, a);
  assert.strictEqual(c.body.data.status, 'cancelled');
  assert.strictEqual((await call('post', `/battles/${id}/join`, b)).status, 409);
  assert.strictEqual((await call('post', `/battles/${id}/cancel`, a)).status, 409);
});

// ---------------- playing ----------------
test('the question endpoint serves one question at a time without any answer data', async () => {
  const { a, id } = await startBattle();
  const r = await call('get', `/battles/${id}/question`, a);
  assert.strictEqual(r.status, 200);
  const d = r.body.data;
  assert.deepStrictEqual([d.round, d.rounds, d.finished], [1, 5, false]);
  assert.ok(d.secondsLeft > 0 && d.secondsLeft <= 15);
  assert.ok(d.question.stem && d.question.options.length >= 2);
  assert.ok(!/"answer"|explanation|correctIndex|memoryTrick|refs/.test(JSON.stringify(r.body)));
  const open = await player('Waiting');
  const waiting = (await call('post', '/battles', open, { topic: 'mixed' })).body.data.id;
  assert.strictEqual((await call('get', `/battles/${waiting}/question`, open)).body.error.code, 'BATTLE_NOT_STARTED');
});

test('answers are checked by the server; feedback only covers the answered round', async () => {
  const { a, id } = await startBattle();
  const q = (await call('get', `/battles/${id}/question`, a)).body.data.question;
  const real = bank.get(q.id);
  const wrong = await call('post', `/battles/${id}/answers`, a, { questionId: q.id, chosenIndex: (real.answer + 1) % real.options.length });
  assert.deepStrictEqual([wrong.body.data.correct, wrong.body.data.points, wrong.body.data.correctIndex, wrong.body.data.nextRound], [false, 0, real.answer, 2]);
  const q2 = (await call('get', `/battles/${id}/question`, a)).body.data.question;
  assert.notStrictEqual(q2.id, q.id);
  const right = await call('post', `/battles/${id}/answers`, a, { questionId: q2.id, chosenIndex: bank.get(q2.id).answer });
  assert.deepStrictEqual([right.body.data.correct, right.body.data.points, right.body.data.score], [true, 10, 10]);
});

test('invalid, repeated and out-of-turn answers are refused', async () => {
  const { a, b, id } = await startBattle();
  const q = (await call('get', `/battles/${id}/question`, a)).body.data.question;
  const post = (u, body) => call('post', `/battles/${id}/answers`, u, body);
  assert.strictEqual((await post(a, { questionId: q.id, chosenIndex: 99 })).status, 400);
  assert.strictEqual((await post(a, { questionId: q.id, chosenIndex: -1 })).status, 400);
  assert.strictEqual((await post(a, { questionId: q.id })).status, 400);
  assert.strictEqual((await post(a, { questionId: q.id, chosenIndex: 0, isCorrect: true })).status, 400);
  assert.strictEqual((await post(a, { questionId: q.id, chosenIndex: 0, points: 50 })).status, 400);
  const skip = await post(a, { questionId: 'bns-1', chosenIndex: 0 }); // not this round's question
  assert.strictEqual(skip.status, 409);
  assert.strictEqual(skip.body.error.code, 'NOT_CURRENT_QUESTION');
  assert.strictEqual((await post(a, { questionId: q.id, chosenIndex: 0 })).status, 200);
  const dup = await post(a, { questionId: q.id, chosenIndex: bank.get(q.id).answer }); // same round again
  assert.strictEqual(dup.status, 409);
  assert.strictEqual(dup.body.error.code, 'NOT_CURRENT_QUESTION');
  assert.strictEqual((await pg.query('select count(*)::int as n from public.battle_answers where battle_id = $1 and user_id = $2', [id, a.id])).rows[0].n, 1);
  await play(a, id, all('right', 4));
  const extra = await post(a, { questionId: q.id, chosenIndex: 0 });
  assert.strictEqual(extra.status, 409);
  assert.strictEqual(extra.body.error.code, 'ALREADY_FINISHED');
  assert.strictEqual((await post(b, { questionId: q.id, chosenIndex: 0 })).status, 200, 'the opponent has their own rounds');
});

test('winner, loser and the final result; the opponent score stays hidden until the end', async () => {
  const { a, b, id } = await startBattle();
  await play(a, id, all('right')); // 5 x 10
  const early = await call('get', `/battles/${id}`, a);
  assert.deepStrictEqual([early.body.data.status, early.body.data.me.finished, early.body.data.result], ['active', true, null]);
  assert.strictEqual(early.body.data.opponent.score, undefined, 'opponent score hidden');
  assert.strictEqual((await call('get', `/battles/${id}/result`, a)).body.error.code, 'BATTLE_NOT_COMPLETED');
  const wait = await call('post', `/battles/${id}/complete`, a);
  assert.strictEqual(wait.status, 409);
  assert.strictEqual(wait.body.error.code, 'BATTLE_NOT_FINISHED');
  const last = await play(b, id, ['right', 'right', 'right', 'wrong', 'wrong']); // 30
  assert.strictEqual(last.body.data.battleStatus, 'completed');
  const ra = (await call('get', `/battles/${id}/result`, a)).body.data;
  assert.deepStrictEqual([ra.outcome, ra.me.score, ra.opponent.score, ra.opponent.name], ['win', 50, 30, 'Bhim']);
  const rb = (await call('get', `/battles/${id}/result`, b)).body.data;
  assert.deepStrictEqual([rb.outcome, rb.me.score, rb.opponent.score], ['loss', 30, 50]);
  assert.strictEqual(ra.rounds.length, 5);
  assert.ok(ra.rounds.every((r) => r.correctIndex !== null && r.me && r.opponent));
  assert.deepStrictEqual(ra.rounds.map((r) => r.opponent.correct), [true, true, true, false, false]);
  const done = await call('post', `/battles/${id}/complete`, a);
  assert.strictEqual(done.status, 200);
  assert.deepStrictEqual([done.body.data.alreadyCompleted, done.body.data.outcome], [true, 'win']);
  const detail = (await call('get', `/battles/${id}`, b)).body.data;
  assert.deepStrictEqual([detail.status, detail.result.outcome, detail.opponent.score], ['completed', 'loss', 50]);
  assert.strictEqual((await call('post', `/battles/${id}/answers`, b, { questionId: bank.keys().next().value, chosenIndex: 0 })).body.error.code, 'BATTLE_COMPLETED');
});

test('equal scores are a draw, including 0-0', async () => {
  let { a, b, id } = await startBattle();
  await play(a, id, ['right', 'wrong', 'right', 'wrong', 'right']);
  await play(b, id, ['wrong', 'right', 'right', 'right', 'wrong']);
  let r = (await call('get', `/battles/${id}/result`, a)).body.data;
  assert.deepStrictEqual([r.outcome, r.me.score, r.opponent.score], ['draw', 30, 30]);
  assert.strictEqual((await call('get', `/battles/${id}/result`, b)).body.data.outcome, 'draw');
  assert.strictEqual((await pg.query('select winner_id, outcome from public.battles where id = $1', [id])).rows[0].winner_id, null);
  ({ a, b, id } = await startBattle());
  await play(a, id, all('wrong'));
  await play(b, id, all('wrong'));
  r = (await call('get', `/battles/${id}/result`, b)).body.data;
  assert.deepStrictEqual([r.outcome, r.me.score], ['draw', 0]);
});

test('private battle data is invisible to everyone else', async () => {
  const { a, id } = await startBattle();
  const outsider = await player('Outsider');
  const q = (await call('get', `/battles/${id}/question`, a)).body.data.question;
  const probes = [
    call('get', `/battles/${id}`, outsider), call('get', `/battles/${id}/question`, outsider), call('get', `/battles/${id}/result`, outsider),
    call('post', `/battles/${id}/answers`, outsider, { questionId: q.id, chosenIndex: 0 }), call('post', `/battles/${id}/complete`, outsider),
    call('post', `/battles/${id}/cancel`, outsider),
  ];
  for (const r of await Promise.all(probes)) assert.strictEqual(r.status, 404);
  assert.strictEqual((await call('get', '/me/battles', outsider)).body.meta.total, 0);
  assert.strictEqual((await call('post', `/battles/${id}/join`, outsider)).status, 409, 'a running battle cannot be joined');
});

// ---------------- time limits ----------------
const age = (id, userId, seconds) => pg.query(`update public.battle_players set round_started_at = now() - ($3 || ' seconds')::interval where battle_id = $1 and user_id = $2`, [id, userId, String(seconds)]);

test('a round answered too late is recorded as a timeout with no points', async () => {
  const { a, id } = await startBattle();
  const q = (await call('get', `/battles/${id}/question`, a)).body.data.question;
  await age(id, a.id, 20); // round time is 15 s
  const late = await call('post', `/battles/${id}/answers`, a, { questionId: q.id, chosenIndex: bank.get(q.id).answer });
  assert.strictEqual(late.status, 409);
  assert.strictEqual(late.body.error.code, 'NOT_CURRENT_QUESTION', 'the late answer is not accepted');
  const row = (await pg.query('select chosen_index, is_correct, points, round from public.battle_answers where battle_id = $1 and user_id = $2', [id, a.id])).rows;
  assert.deepStrictEqual(row.map((x) => [x.round, x.chosen_index, x.is_correct, x.points]), [[1, null, false, 0]], 'the timeout was kept');
  const now = (await call('get', `/battles/${id}/question`, a)).body.data;
  assert.strictEqual(now.round, 2);
});

test('a player who disappears cannot stall the battle: their rounds time out and the other player is paid out', async () => {
  const { a, b, id } = await startBattle();
  await play(a, id, all('right'));
  await age(id, b.id, 600);
  const done = await call('post', `/battles/${id}/complete`, a);
  assert.strictEqual(done.status, 200, JSON.stringify(done.body));
  assert.deepStrictEqual([done.body.data.outcome, done.body.data.me.score, done.body.data.opponent.score], ['win', 50, 0]);
  const rb = (await call('get', `/battles/${id}/result`, b)).body.data;
  assert.strictEqual(rb.outcome, 'loss');
  assert.ok(rb.rounds.every((r) => r.opponent.correct === true && r.me.timedOut === true));
});

// ---------------- rewards through the Phase 3 ledger ----------------
const ledger = (id) => pg.query(`select user_id, kind, amount, reason, source_type from public.reward_transactions where source_id = $1 order by reason, kind`, [id]);

test('no battle reward is paid by default', async () => {
  const { a, b, id } = await startBattle();
  await play(a, id, all('right'));
  await play(b, id, all('wrong'));
  assert.strictEqual((await ledger(id)).rows.length, 0);
  assert.deepStrictEqual((await call('get', `/battles/${id}/result`, a)).body.data.rewards, { enabled: false, xp: 0, coins: 0 });
  await using(config.rewards, { enabled: true }, async () => {
    const x = await startBattle();
    await play(x.a, x.id, all('right'));
    await play(x.b, x.id, all('wrong'));
    assert.strictEqual((await ledger(x.id)).rows.length, 0, 'rewards enabled but no battle amounts approved');
  });
});

test('configured rewards are written once to the shared ledger, even when both finish at the same moment', async () => {
  await using(config.rewards, { enabled: true, battle: { winXp: 20, drawXp: 8, lossXp: 5, winCoins: 4, drawCoins: 1, lossCoins: 0 } }, async () => {
    const { a, b, id } = await startBattle();
    await play(a, id, all('right', 4));
    await play(b, id, all('wrong', 4));
    const finals = await Promise.all([play(a, id, ['right']), play(b, id, ['wrong'])]); // last round of both, in parallel
    assert.ok(finals.every((r) => r.status === 200));
    const rows = (await ledger(id)).rows;
    const by = (uid) => rows.filter((r) => r.user_id === uid).map((r) => `${r.kind}:${r.amount}:${r.reason}`).sort();
    assert.deepStrictEqual(by(a.id), ['coins:4:battle_win', 'xp:20:battle_win']);
    assert.deepStrictEqual(by(b.id), ['xp:5:battle_loss']);
    assert.ok(rows.every((r) => r.source_type === 'battle'));
    const st = await pg.query('select user_id, xp_total, coins_total from public.user_stats where user_id = any($1::uuid[])', [[a.id, b.id]]);
    const tot = Object.fromEntries(st.rows.map((r) => [r.user_id, [r.xp_total, r.coins_total]]));
    assert.deepStrictEqual([tot[a.id], tot[b.id]], [[20, 4], [5, 0]]);
    // asking again, completing again or reading the result never pays twice
    await Promise.all([call('post', `/battles/${id}/complete`, a), call('post', `/battles/${id}/complete`, b), call('get', `/battles/${id}`, a), call('get', `/battles/${id}/result`, b)]);
    assert.strictEqual((await ledger(id)).rows.length, 3);
    const res = (await call('get', `/battles/${id}/result`, a)).body.data;
    assert.deepStrictEqual([res.rewards.enabled, res.rewards.xp, res.rewards.coins], [true, 20, 4]);
    // battle XP is what the league board ranks
    const board = (await call('get', '/leaderboards/weekly?limit=100', a)).body.data;
    assert.strictEqual(board.find((x) => x.isMe).points >= 20, true);
  });
});

test('draws are rewarded with the draw amounts', async () => {
  await using(config.rewards, { enabled: true, battle: { winXp: 20, drawXp: 8, lossXp: 5, winCoins: null, drawCoins: null, lossCoins: null } }, async () => {
    const { a, b, id } = await startBattle();
    await play(a, id, all('wrong'));
    await play(b, id, all('wrong'));
    const rows = (await ledger(id)).rows;
    assert.deepStrictEqual(rows.map((r) => `${r.kind}:${r.amount}:${r.reason}`).sort(), ['xp:8:battle_draw', 'xp:8:battle_draw']);
  });
});

// ---------------- history and statistics ----------------
test('history and statistics: wins, losses, draws, win percentage and points', async () => {
  const me = await player('Me'), x = await player('Rival');
  async function fight(plan1, plan2) {
    const id = (await call('post', '/battles', me, { topic: 'mixed' })).body.data.id;
    await call('post', `/battles/${id}/join`, x);
    await play(me, id, plan1);
    await play(x, id, plan2);
    return id;
  }
  const w1 = await fight(all('right'), all('wrong')); // win 50-0
  await fight(all('right', 3).concat(all('wrong', 2)), all('right', 4).concat(all('wrong', 1))); // loss 30-40
  await fight(all('right', 2).concat(all('wrong', 3)), all('right', 2).concat(all('wrong', 3))); // draw 20-20
  await fight(all('right', 4).concat(all('wrong', 1)), all('right', 1).concat(all('wrong', 4))); // win 40-10
  const open = (await call('post', '/battles', me, { topic: 'mixed' })).body.data.id; // not completed: not counted
  const s = (await call('get', '/me/battle-stats', me)).body.data;
  assert.deepStrictEqual([s.played, s.wins, s.losses, s.draws, s.winPercentage, s.totalPoints, s.bestScore, s.correctAnswers], [4, 2, 1, 1, 50, 140, 50, 14]);
  assert.strictEqual(s.league.name, 'Tribunal');
  const profile = (await call('get', '/me', me)).body.data;
  assert.deepStrictEqual([profile.battlesWon, profile.battlesLost, profile.leagueIndex], [2, 1, 0], 'GET /me carries the Flutter UserProfile arena fields');
  assert.ok('rank' in s.season && 'points' in s.season && 'zone' in s.season);
  const mine = await call('get', '/me/battles', me);
  assert.strictEqual(mine.body.meta.total, 5);
  const done = (await call('get', '/me/battles?status=completed', me)).body;
  assert.deepStrictEqual(done.data.map((b) => b.result).sort(), ['draw', 'loss', 'win', 'win']);
  const first = done.data.find((b) => b.id === w1);
  assert.deepStrictEqual([first.myScore, first.opponentScore, first.opponent.name], [50, 0, 'Rival']);
  const pending = (await call('get', '/me/battles?status=open', me)).body.data;
  assert.deepStrictEqual([pending.length, pending[0].id, pending[0].result, pending[0].opponentScore], [1, open, null, null]);
  assert.strictEqual((await call('get', '/me/battles?limit=2&page=3', me)).body.data.length, 1);
  const xs = (await call('get', '/me/battle-stats', x)).body.data;
  assert.deepStrictEqual([xs.played, xs.wins, xs.losses, xs.draws], [4, 1, 2, 1]);
  const fresh = (await call('get', '/me/battle-stats', await player('New'))).body.data;
  assert.deepStrictEqual([fresh.played, fresh.winPercentage, fresh.totalPoints], [0, 0, 0]);
});
