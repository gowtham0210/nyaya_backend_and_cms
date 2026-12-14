// Phase: battles, leagues and achievements on the backend. Reuses the same helpers as battles/leagues tests.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { newUser } = require('./helpers/auth');
const app = require('../src/app');
const config = require('../src/config/env');
const db = require('../src/config/database');
const { contentRepository } = require('../src/repositories');

let pg; let bank;
before(async () => { pg = await setupDatabase(); bank = new Map((await contentRepository.getSnapshot()).questions.map((q) => [q.id, q])); });
after(async () => { await pg.close(); });

const call = (method, p, u, body) => { let r = request(app)[method](`/api/v1${p}`); if (u) r = r.set(u.headers); if (body !== undefined) r = r.send(body); return r; };
const using = async (obj, patch, fn) => { const saved = { ...obj }; Object.assign(obj, patch); try { await fn(); } finally { Object.assign(obj, saved); } };
const player = async (name) => { const u = await newUser(); await call('patch', '/me', u, { name, city: 'Pune' }); return u; };
const achievementsOf = async (u) => new Map((await call('get', '/me/achievements', u)).body.data.map((a) => [a.id, a]));

async function playBattle(winnerRight = true) {
  const a = await player('Asha'), b = await player('Bhim');
  const made = await call('post', '/battles', a, { topic: 'mixed', visibility: 'public' });
  const id = made.body.data.id;
  await call('post', `/battles/${id}/join`, b);
  const rounds = config.arena.battle.rounds;
  for (const [u, right] of [[a, winnerRight], [b, false]]) {
    for (let i = 0; i < rounds; i++) {
      const cur = (await call('get', `/battles/${id}/question`, u)).body.data;
      const q = bank.get(cur.question.id);
      await call('post', `/battles/${id}/answers`, u, { questionId: q.id, chosenIndex: right ? q.answer : (q.answer + 1) % q.options.length });
    }
  }
  return { a, b, id };
}

test('"First victory" unlocks for the human winner only, once, and the loser gets nothing', async () => {
  const { a, b, id } = await playBattle(true);
  assert.strictEqual((await call('get', `/battles/${id}/result`, a)).body.data.outcome, 'win');
  const winner = await achievementsOf(a), loser = await achievementsOf(b);
  assert.strictEqual(winner.get('a2').earned, true);
  assert.strictEqual(winner.get('a2').tracked, true);
  assert.strictEqual(loser.get('a2').earned, false);
  await call('get', `/battles/${id}/result`, a); await call('post', `/battles/${id}/complete`, a); await call('post', `/battles/${id}/complete`, a);
  const rows = (await pg.query(`select count(*)::int n from public.user_achievements where user_id = $1 and achievement_id = 'a2'`, [a.id])).rows[0].n;
  assert.strictEqual(rows, 1, 'stored once however often it is re-evaluated');
});

test('achievement rewards are paid once even when many requests re-evaluate at the same time', async () => {
  await using(config.rewards, { enabled: true, achievementRewards: { a2: { coins: 25 } } }, async () => {
    const { a, id } = await playBattle(true);
    await Promise.all([1, 2, 3, 4].map(() => call('post', `/battles/${id}/complete`, a)));
    const ledger = (await pg.query(`select kind, amount from public.reward_transactions where user_id = $1 and source_type = 'achievement'`, [a.id])).rows;
    assert.deepStrictEqual(ledger.map((r) => [r.kind, r.amount]), [['coins', 25]], 'one ledger row, one payment');
    const st = (await pg.query('select coins_total from public.user_stats where user_id = $1', [a.id])).rows[0];
    assert.strictEqual(st.coins_total, 25);
  });
});
test('server-calculated progress: reading five judgments completes "Judgment reader" and a repeat read does not re-award', async () => {
  const u = await newUser();
  const j = (await contentRepository.getSnapshot()).judgments.slice(0, 5).map((x) => ({ type: 'judgment', id: x.id }));
  assert.strictEqual(j.length >= 5, true);
  const r1 = await call('post', '/me/read/bulk', u, { items: j });
  assert.strictEqual(r1.status, 200);
  assert.deepStrictEqual(r1.body.data.unlockedAchievements, ['a4']);
  const r2 = await call('post', '/me/read/bulk', u, { items: j });
  assert.deepStrictEqual(r2.body.data.unlockedAchievements, [], 'already unlocked: reported once');
  assert.strictEqual((await achievementsOf(u)).get('a4').earned, true);
});

test('weekly leaderboard counts only real learners and ranks them by ledger XP; a battle win is on the ledger once', async () => {
  await using(config.rewards, { enabled: true, battle: { winXp: 30, drawXp: 10, lossXp: 5, winCoins: null, drawCoins: null, lossCoins: null } }, async () => {
    const { a, b, id } = await playBattle(true);
    await call('get', `/battles/${id}/result`, a);
    await call('get', `/battles/${id}/result`, a);
    const board = (await call('get', '/leaderboards/weekly', a)).body;
    const names = board.data.map((x) => x.name);
    assert.ok(names.indexOf('Asha') < names.indexOf('Bhim'), 'winner (30 XP) ranks above loser (5 XP)');
    const mine = board.data.find((x) => x.isMe);
    assert.strictEqual(mine.points, 30);
    const rows = (await pg.query(`select reason, amount from public.reward_transactions where user_id = $1 and source_type = 'battle'`, [a.id])).rows;
    assert.deepStrictEqual(rows.map((r) => [r.reason, r.amount]), [['battle_win', 30]]);
    const lg = (await call('get', '/me/league', b)).body.data;
    assert.strictEqual(lg.points, 5);
    assert.strictEqual(lg.participants >= 2, true);
  });
});

test('the client cannot choose its own battle score or rewards', async () => {
  const { a, id } = await playBattle(true);
  const cur = (await call('get', `/battles/${id}/question`, a));
  const forged = await call('post', `/battles/${id}/answers`, a, { questionId: 'x', chosenIndex: 0, score: 9999, points: 9999, xp: 9999 });
  assert.strictEqual(forged.status, 400, 'unknown fields are rejected');
  assert.ok(cur.status === 200 || cur.status === 409);
});

test('"Mock master" counts a submitted full mock with at least one answer, once per attempt', async () => {
  const u = await newUser();
  const att = (await call('post', '/exams/aibe-1/attempts', u)).body.data;
  const qs = (await call('get', `/exam-attempts/${att.id}/questions`, u)).body.data.questions;
  await call('put', `/exam-attempts/${att.id}/answers/${qs[0].id}`, u, { chosenIndex: 0 });
  assert.strictEqual((await achievementsOf(u)).get('a7').progress, 0, 'not counted before it is submitted');
  await call('post', `/exam-attempts/${att.id}/submit`, u);
  await call('post', `/exam-attempts/${att.id}/submit`, u);
  assert.strictEqual((await achievementsOf(u)).get('a7').progress, 1);
  const empty = (await call('post', '/exams/aibe-1/attempts', u)).body.data;
  await call('post', `/exam-attempts/${empty.id}/submit`, u);
  assert.strictEqual((await achievementsOf(u)).get('a7').progress, 1, 'a submit with no answers does not count');
});
