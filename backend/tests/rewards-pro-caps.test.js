// Daily reward caps: free learners are capped, Pro learners are exempt. Pro status comes only from the database.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { resetState } = require('./helpers/backend-auth');
const { newUser } = require('./helpers/auth');
const app = require('../src/app');
const config = require('../src/config/env');
const rewardsSvc = require('../src/services/rewards.service');
const { contentRepository } = require('../src/repositories');

let pg; let bank;
before(async () => { resetState(); pg = await setupDatabase(); bank = new Map((await contentRepository.getSnapshot()).questions.map((x) => [x.id, x])); });
after(async () => { await pg.close(); });

const call = (method, p, u, body) => {
  let r = request(app)[method](`/api/v1${p}`).set(u.headers);
  if (body !== undefined) r = r.send(body);
  return r;
};
const using = async (patch, fn) => {
  const saved = { ...config.rewards };
  Object.assign(config.rewards, patch);
  try { await fn(); } finally { Object.assign(config.rewards, saved); }
};
const setPro = (u, v) => pg.query('update public.user_profiles set is_pro = $2 where user_id = $1', [u.id, v]);
const subj = { kind: 'subject', subjectId: 'coi', count: 5 };
/** Starts a session and answers every question correctly; completing is left to the caller. */
async function prepare(u, body = subj) {
  const s = await call('post', '/quiz-sessions', u, body);
  assert.strictEqual(s.status, 201, JSON.stringify(s.body));
  const qs = (await call('get', `/quiz-sessions/${s.body.data.id}/questions`, u)).body.data.questions;
  for (const q of qs) assert.strictEqual((await call('post', `/quiz-sessions/${s.body.data.id}/answers`, u, { questionId: q.id, chosenIndex: bank.get(q.id).answer })).status, 200);
  return s.body.data.id;
}
const complete = (u, id) => call('post', `/quiz-sessions/${id}/complete`, u);
const play = async (u, body) => (await complete(u, await prepare(u, body))).body.data;
const sum = async (u, kind) => (await pg.query(`select coalesce(sum(amount),0)::int n from public.reward_transactions where user_id = $1 and kind = $2`, [u.id, kind])).rows[0].n;
const totals = async (u) => (await pg.query('select xp_total, coins_total from public.user_stats where user_id = $1', [u.id])).rows[0];
const ensure = async (u) => { await call('get', '/me', u); return u; }; // creates the profile row

test('the approved caps (935 XP / 130 coins) equal three full 20-question sessions plus the 5-question daily quiz', () => {
  const rules = { ...config.rewards, enabled: true };
  const full = (n) => Array.from({ length: n }, () => ({ isCorrect: true }));
  const big = rewardsSvc.calculate(full(20), 'subject', rules);
  const daily = rewardsSvc.calculate(full(5), 'daily', rules);
  assert.deepStrictEqual([big.xp.correct + big.xp.combo, big.coins], [290, 40]);
  assert.deepStrictEqual([daily.xp.correct + daily.xp.combo, daily.xp.dailyBonus, daily.coins], [65, 10, 10]);
  assert.strictEqual(3 * 290 + 65, 935);
  assert.strictEqual(3 * 40 + 10, 130);
});

test('quiz and daily quiz rewards are calculated by the server (quiz: 10/answer + combo, daily adds the 10 XP bonus once a day)', async () => {
  await using({ enabled: true }, async () => {
    const u = await ensure(await newUser());
    const q = await play(u, subj);
    assert.deepStrictEqual([q.rewards.xp, q.rewards.coins], [65, 10]);
    const d = await play(u, { kind: 'daily' });
    assert.deepStrictEqual([d.rewards.xp, d.rewards.coins], [75, 10]);
    const d2 = await play(u, { kind: 'daily' });
    assert.strictEqual(d2.rewards.xp, 65, 'the daily bonus is paid once per day');
  });
});

test('exam rewards follow the approved schedule and are not affected by the quiz caps', () => {
  const on = { enabled: true, exam: config.rewards.exam };
  assert.strictEqual(rewardsSvc.calculateExam({ answered: 5, score: 85, maxScore: 100 }, on).xp, 80);
  assert.strictEqual(rewardsSvc.calculateExam({ answered: 5, score: 50, maxScore: 100 }, on).xp, 60);
});

test('free learner: the XP cap stops further XP (coins are unaffected without a coin cap)', async () => {
  await using({ enabled: true, dailyXpCap: 100, dailyCoinCap: null }, async () => {
    const u = await ensure(await newUser());
    assert.strictEqual((await play(u)).rewards.xp, 65);
    const second = await play(u);
    assert.deepStrictEqual([second.rewards.xp, second.rewards.coins], [35, 10], 'only the 35 XP left under the cap; coins uncapped');
    const third = await play(u);
    assert.deepStrictEqual([third.rewards.xp, third.rewards.coins], [0, 10]);
    assert.strictEqual(await sum(u, 'xp'), 100);
    assert.strictEqual(await sum(u, 'coins'), 30);
  });
});

test('free learner: the coin cap stops further coins (XP unaffected without an XP cap)', async () => {
  await using({ enabled: true, dailyXpCap: null, dailyCoinCap: 15 }, async () => {
    const u = await ensure(await newUser());
    assert.strictEqual((await play(u)).rewards.coins, 10);
    const second = await play(u);
    assert.deepStrictEqual([second.rewards.coins, second.rewards.xp], [5, 65]);
    const third = await play(u);
    assert.deepStrictEqual([third.rewards.coins, third.rewards.xp], [0, 65]);
    assert.strictEqual(await sum(u, 'coins'), 15);
  });
});

test('Pro learner is exempt from both caps; a free learner doing the same is capped', async () => {
  await using({ enabled: true, dailyXpCap: 70, dailyCoinCap: 12 }, async () => {
    const pro = await ensure(await newUser()); await setPro(pro, true);
    const free = await ensure(await newUser());
    for (let i = 0; i < 3; i++) { await play(pro); await play(free); }
    assert.deepStrictEqual([await sum(pro, 'xp'), await sum(pro, 'coins')], [195, 30], 'Pro earns everything');
    assert.deepStrictEqual([await sum(free, 'xp'), await sum(free, 'coins')], [70, 12], 'free is held to the caps');
    const t = await totals(pro);
    assert.deepStrictEqual([t.xp_total, t.coins_total], [195, 30], 'user_stats matches the ledger');
  });
});

test('Pro status comes from the database only: a client or token claim cannot exempt a free learner', async () => {
  await using({ enabled: true, dailyXpCap: 70, dailyCoinCap: 12 }, async () => {
    const u = await ensure(await newUser({ isPro: true, is_pro: true, app_metadata: { isPro: true }, role: 'authenticated' }));
    assert.strictEqual((await call('patch', '/me', u, { isPro: true })).status, 400, 'the profile route refuses isPro');
    assert.strictEqual((await call('post', '/quiz-sessions', u, { ...subj, isPro: true })).status, 400);
    for (let i = 0; i < 3; i++) await play(u);
    assert.strictEqual(await sum(u, 'xp'), 70);
  });
});

test('switching Pro -> Free: the cap applies again at once and counts what was earned earlier that day', async () => {
  await using({ enabled: true, dailyXpCap: 100, dailyCoinCap: 20 }, async () => {
    const u = await ensure(await newUser()); await setPro(u, true);
    await play(u); await play(u); await play(u); // 195 XP as Pro
    await setPro(u, false);
    const after = await play(u);
    assert.deepStrictEqual([after.rewards.xp, after.rewards.coins], [0, 0], 'already over the free cap today');
    await setPro(u, true);
    assert.strictEqual((await play(u)).rewards.xp, 65, 'and Pro again pays at once');
  });
});

test('duplicate completions never pay twice and do not use up extra cap', async () => {
  await using({ enabled: true, dailyXpCap: 100, dailyCoinCap: 100 }, async () => {
    const u = await ensure(await newUser());
    const id = await prepare(u);
    for (let i = 0; i < 3; i++) assert.strictEqual((await complete(u, id)).status, 200);
    assert.strictEqual(await sum(u, 'xp'), 65);
    assert.strictEqual((await play(u)).rewards.xp, 35, 'the cap was charged once, not three times');
  });
});

test('concurrent completions of several sessions cannot overshoot the cap', async () => {
  await using({ enabled: true, dailyXpCap: 100, dailyCoinCap: 15 }, async () => {
    const u = await ensure(await newUser());
    const ids = [];
    for (let i = 0; i < 4; i++) ids.push(await prepare(u));
    const res = await Promise.all(ids.flatMap((id) => [complete(u, id), complete(u, id)])); // each one also submitted twice
    assert.ok(res.every((r) => r.status === 200), JSON.stringify(res.map((r) => r.status)));
    assert.strictEqual(await sum(u, 'xp'), 100);
    assert.strictEqual(await sum(u, 'coins'), 15);
    const t = await totals(u);
    assert.deepStrictEqual([t.xp_total, t.coins_total], [100, 15]);
  });
});
