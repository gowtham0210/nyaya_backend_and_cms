// Activation readiness: end-to-end behaviour of the server-backed rewards with REWARDS_ENABLED on (in-memory database only).
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { resetState, uniqueEmail, PASSWORD } = require('./helpers/backend-auth');
const { newUser } = require('./helpers/auth');
const app = require('../src/app');
const config = require('../src/config/env');
const { contentRepository } = require('../src/repositories');

let pg; let bank;
before(async () => { resetState(); pg = await setupDatabase(); bank = new Map((await contentRepository.getSnapshot()).questions.map((x) => [x.id, x])); });
after(async () => { await pg.close(); });

const call = (method, p, u, body) => {
  let r = request(app)[method](`/api/v1${p}`);
  if (u) r = r.set(u.headers || { Authorization: `Bearer ${u}` });
  if (body !== undefined) r = r.send(body);
  return r;
};
const using = async (patch, fn) => {
  const saved = { ...config.rewards };
  Object.assign(config.rewards, patch);
  try { await fn(); } finally { Object.assign(config.rewards, saved); }
};
/** Plays a whole quiz session answering `rightCount` questions correctly (in order) and the rest wrongly. */
async function play(u, body = { kind: 'lesson', refId: undefined }, rightCount = Infinity) {
  const s = await call('post', '/quiz-sessions', u, body);
  assert.strictEqual(s.status, 201, JSON.stringify(s.body));
  const id = s.body.data.id;
  const qs = (await call('get', `/quiz-sessions/${id}/questions`, u)).body.data.questions;
  let i = 0;
  for (const q of qs) {
    const right = bank.get(q.id).answer;
    const chosenIndex = i++ < rightCount ? right : (right + 1) % 4;
    assert.strictEqual((await call('post', `/quiz-sessions/${id}/answers`, u, { questionId: q.id, chosenIndex })).status, 200);
  }
  const done = await call('post', `/quiz-sessions/${id}/complete`, u);
  assert.strictEqual(done.status, 200, JSON.stringify(done.body));
  return { id, done: done.body.data, count: qs.length };
}
const subj = { kind: 'subject', subjectId: 'coi', count: 5 };
const me = async (u) => (await call('get', '/me', u)).body.data;
const ledgerSum = async (id, kind) => (await pg.query(`select coalesce(sum(amount),0)::int n from public.reward_transactions where user_id = $1 and kind = $2`, [id, kind])).rows[0].n;

test('rewards off: nothing is paid and /me says the server is not authoritative', async () => {
  const u = await newUser();
  const r = await play(u, subj, 5);
  assert.deepStrictEqual([r.done.rewards.enabled, r.done.rewards.xp, r.done.rewards.coins], [false, 0, 0]);
  assert.strictEqual((await me(u)).rewardsEnabled, false);
  assert.strictEqual(await ledgerSum(u.id, 'xp'), 0);
});

test('rewards on: XP and coins come from the server answers, are idempotent, and match the ledger', async () => {
  await using({ enabled: true }, async () => {
    const u = await newUser();
    const first = await play(u, subj, 4); // 4 right (combo from the 3rd), 1 wrong
    assert.strictEqual(first.done.rewards.xp, 4 * 10 + 2 * 5, '40 + combo on answers 3 and 4');
    assert.strictEqual(first.done.rewards.coins, 8);
    const again = await call('post', `/quiz-sessions/${first.id}/complete`, u);
    assert.strictEqual(again.body.data.alreadyCompleted, true);
    const m = await me(u);
    assert.deepStrictEqual([m.lifetimeXp, m.coins, m.rewardsEnabled], [50, 8, true]);
    assert.strictEqual(await ledgerSum(u.id, 'xp'), 50);
    assert.strictEqual(await ledgerSum(u.id, 'coins'), 8);
    const hist = (await call('get', '/me/rewards', u)).body;
    assert.ok(hist.data.length >= 2, 'transaction history is listed');
  });
});

test('the client cannot name its own reward: extra reward fields are rejected and there is no grant endpoint', async () => {
  await using({ enabled: true }, async () => {
    const u = await newUser();
    const bad = await call('post', '/quiz-sessions', u, { ...subj, xp: 99999, coins: 99999 });
    assert.strictEqual(bad.status, 400, 'unknown fields on a session start are refused');
    const s = (await call('post', '/quiz-sessions', u, subj)).body.data;
    const qs = (await call('get', `/quiz-sessions/${s.id}/questions`, u)).body.data.questions;
    const wrong = (bank.get(qs[0].id).answer + 1) % 4;
    assert.strictEqual((await call('post', `/quiz-sessions/${s.id}/answers`, u, { questionId: qs[0].id, chosenIndex: wrong, xp: 500, isCorrect: true })).status, 400);
    assert.strictEqual((await call('post', `/quiz-sessions/${s.id}/answers`, u, { questionId: qs[0].id, chosenIndex: wrong })).status, 200);
    const done = (await call('post', `/quiz-sessions/${s.id}/complete`, u, { xp: 99999, coins: 99999 })).body.data;
    assert.deepStrictEqual([done.rewards.xp, done.rewards.coins], [0, 0], 'a wrong answer earns nothing whatever the client claims');
    for (const [method, path] of [['post', '/me/rewards'], ['put', '/me/rewards'], ['patch', '/me/rewards'], ['post', '/rewards'], ['post', '/me/xp']]) {
      const r = await call(method, path, u, { kind: 'xp', amount: 1000 });
      assert.ok([404, 405].includes(r.status), `${method} ${path} -> ${r.status}`);
    }
    const patch = await call('patch', '/me', u, { lifetimeXp: 99999, coins: 99999, xp: 99999, streak: 99 });
    assert.ok(patch.status < 500);
    const m = await me(u);
    assert.deepStrictEqual([m.lifetimeXp, m.coins], [0, 0]);
    assert.strictEqual(await ledgerSum(u.id, 'xp'), 0);
  });
});

test('rewards belong to the authenticated user: other accounts cannot complete or read a session, balances stay separate', async () => {
  await using({ enabled: true }, async () => {
    const a = await newUser(); const b = await newUser();
    const s = (await call('post', '/quiz-sessions', a, subj)).body.data;
    const qs = (await call('get', `/quiz-sessions/${s.id}/questions`, a)).body.data.questions;
    await call('post', `/quiz-sessions/${s.id}/answers`, a, { questionId: qs[0].id, chosenIndex: bank.get(qs[0].id).answer });
    assert.strictEqual((await call('post', `/quiz-sessions/${s.id}/complete`, b)).status, 404);
    assert.strictEqual((await call('get', `/quiz-sessions/${s.id}/result`, b)).status, 404);
    assert.strictEqual((await call('post', `/quiz-sessions/${s.id}/answers`, b, { questionId: qs[0].id, chosenIndex: 0 })).status, 404);
    await call('post', `/quiz-sessions/${s.id}/complete`, a);
    assert.strictEqual((await me(a)).lifetimeXp, 10);
    assert.strictEqual((await me(b)).lifetimeXp, 0);
    assert.strictEqual((await call('get', '/me/rewards', a)).status, 200);
    assert.strictEqual((await call('get', '/me/rewards')).status, 401);
    assert.strictEqual((await call('get', '/me')).status, 401);
  });
});

test('rewards survive logout and a login on another device, with a separate account staying separate', async () => {
  await using({ enabled: true }, async () => {
    const email = uniqueEmail();
    const reg = (await request(app).post('/api/v1/auth/register').send({ email, password: PASSWORD, name: 'Device One' })).body.data;
    await play(reg.accessToken, subj, 5);
    const before = (await call('get', '/me', reg.accessToken)).body.data;
    await request(app).post('/api/v1/auth/logout').set('Authorization', `Bearer ${reg.accessToken}`).send({ refreshToken: reg.refreshToken });
    const other = (await request(app).post('/api/v1/auth/register').send({ email: uniqueEmail(), password: PASSWORD, name: 'Other' })).body.data;
    const login = (await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD })).body.data;
    const after2 = (await call('get', '/me', login.accessToken)).body.data;
    assert.deepStrictEqual([after2.lifetimeXp, after2.coins, after2.streak], [before.lifetimeXp, before.coins, before.streak]);
    assert.ok(after2.lifetimeXp > 0);
    assert.strictEqual((await call('get', '/me', other.accessToken)).body.data.lifetimeXp, 0);
  });
});

test('the first activity of the day starts a streak and repeating it the same day does not grow it', async () => {
  await using({ enabled: true }, async () => {
    const u = await newUser();
    await play(u, subj, 2);
    await play(u, subj, 2);
    const s = (await call('get', '/me/streak', u)).body.data;
    assert.strictEqual(s.current, 1);
    assert.strictEqual((await me(u)).streak, 1);
  });
});

test('weekly leaderboard and league points use the server ledger and agree with each other', async () => {
  await using({ enabled: true }, async () => {
    const hi = await newUser(); const lo = await newUser();
    await call('patch', '/me', hi, { name: 'Weekly High' });
    await call('patch', '/me', lo, { name: 'Weekly Low' });
    await play(hi, subj, 5);
    await play(lo, subj, 1);
    const board = (await call('get', '/leaderboards/weekly', hi)).body.data;
    const find = (n) => board.find((x) => x.name === n);
    assert.ok(find('Weekly High') && find('Weekly Low'));
    assert.ok(find('Weekly High').points > find('Weekly Low').points);
    assert.ok(find('Weekly High').rank < find('Weekly Low').rank);
    assert.strictEqual(find('Weekly High').points, await ledgerSum(hi.id, 'xp'), 'weekly points equal the ledger');
    const lg = (await call('get', '/me/league', hi)).body.data;
    assert.strictEqual(lg.points, await ledgerSum(hi.id, 'xp'), 'league points use the same ledger XP');
  });
});

test('daily XP and coin caps stop quiz farming and never touch the stored totals consistency', async () => {
  await using({ enabled: true, dailyXpCap: 60, dailyCoinCap: 10 }, async () => {
    const u = await newUser();
    const r1 = await play(u, subj, 5); // 50 + 15 combo = 65 -> capped at 60 XP, 10 coins
    assert.deepStrictEqual([r1.done.rewards.xp, r1.done.rewards.coins], [60, 10]);
    const r2 = await play(u, subj, 5);
    assert.deepStrictEqual([r2.done.rewards.xp, r2.done.rewards.coins], [0, 0], 'the cap is spent for today');
    const m = await me(u);
    assert.deepStrictEqual([m.lifetimeXp, m.coins], [60, 10]);
    assert.strictEqual(await ledgerSum(u.id, 'xp'), 60);
    await call('post', `/quiz-sessions/${r1.id}/complete`, u);
    assert.strictEqual((await me(u)).lifetimeXp, 60, 'a repeated completion cannot pay more');
  });
});

test('without caps (default) nothing is limited', async () => {
  assert.strictEqual(config.rewards.dailyXpCap, null);
  assert.strictEqual(config.rewards.dailyCoinCap, null);
});
