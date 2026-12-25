const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { newUser } = require('./helpers/auth');
const app = require('../src/app');
const config = require('../src/config/env');
const chests = require('../src/services/chest.service');
const { localDay, nextResetAt, startOfLocalDay } = require('../src/utils/time');

let pg;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });

const call = (method, p, u, body) => {
  let r = request(app)[method](`/api/v1${p}`).set(u.headers);
  if (body !== undefined) r = r.send(body);
  return r;
};
const status = (u) => call('get', '/me/daily-chest', u);
const claim = (u) => call('post', '/me/daily-chest/claim', u);
const coins = async (u) => (await call('get', '/me', u)).body.data.coins;

async function finishDailyQuiz(u) {
  const id = (await call('post', '/quiz-sessions', u, { kind: 'daily' })).body.data.id;
  const qs = (await call('get', `/quiz-sessions/${id}/questions`, u)).body.data.questions;
  await call('post', `/quiz-sessions/${id}/answers`, u, { questionId: qs[0].id, chosenIndex: 0 });
  assert.strictEqual((await call('post', `/quiz-sessions/${id}/complete`, u)).status, 200);
}

async function withRewards(fn) {
  const saved = { ...config.rewards };
  config.rewards.enabled = true;
  try { await fn(); } finally { Object.assign(config.rewards, saved); }
}

test('daily chest: the reset is the start of the next server day, in the application timezone', () => {
  const at = new Date('2026-12-24T20:00:00Z'); // 01:30 on 25 December in India
  assert.strictEqual(localDay(at, 'Asia/Kolkata'), '2026-12-25');
  assert.strictEqual(nextResetAt(at, 'Asia/Kolkata').toISOString(), '2026-12-25T18:30:00.000Z');
  assert.strictEqual(startOfLocalDay('2026-12-26', 'Asia/Kolkata').toISOString(), '2026-12-25T18:30:00.000Z');
  assert.strictEqual(nextResetAt(new Date('2026-07-01T12:00:00Z'), 'America/New_York').toISOString(), '2026-07-02T04:00:00.000Z', 'daylight saving time');
  const r = nextResetAt(at, 'Asia/Kolkata').getTime() - at.getTime();
  assert.ok(r > 0 && r <= 24 * 3600 * 1000);
});

test('daily chest: reports the server clock and nothing is paid while rewards are off', async () => {
  const u = await newUser();
  assert.strictEqual(config.rewards.enabled, false);
  const s = await status(u);
  assert.strictEqual(s.status, 200);
  assert.deepStrictEqual([s.body.data.enabled, s.body.data.state], [false, 'locked']);
  assert.ok(Math.abs(new Date(s.body.data.serverTime) - Date.now()) < 5000, 'serverTime is the server clock');
  assert.ok(new Date(s.body.data.resetAt) > new Date(s.body.data.serverTime));
  const c = await claim(u);
  assert.strictEqual(c.status, 200);
  assert.deepStrictEqual([c.body.data.enabled, c.body.data.claimed, c.body.data.coins], [false, false, 0]);
});

test('daily chest: locked until the daily quiz is done, then pays once per day', async () => {
  await withRewards(async () => {
    const u = await newUser();
    assert.strictEqual((await status(u)).body.data.state, 'locked');
    const locked = await claim(u);
    assert.strictEqual(locked.status, 409);
    assert.strictEqual(locked.body.error.code, 'CHEST_LOCKED');
    await finishDailyQuiz(u);
    assert.strictEqual((await status(u)).body.data.state, 'available');
    const before = await coins(u);
    const r = await claim(u);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual([r.body.data.claimed, r.body.data.coins], [true, config.rewards.dailyChestCoins]);
    assert.strictEqual(await coins(u), before + config.rewards.dailyChestCoins);
    assert.strictEqual((await status(u)).body.data.state, 'claimed');
    const again = await claim(u);
    assert.deepStrictEqual([again.status, again.body.data.claimed, again.body.data.alreadyClaimed, again.body.data.coins], [200, false, true, 0]);
    assert.strictEqual(await coins(u), before + config.rewards.dailyChestCoins, 'a second claim pays nothing');
  });
});

test('daily chest: parallel claims pay exactly once', async () => {
  await withRewards(async () => {
    const u = await newUser();
    await finishDailyQuiz(u);
    const before = await coins(u);
    const rs = await Promise.all([claim(u), claim(u), claim(u)]);
    assert.ok(rs.every((r) => r.status === 200));
    assert.strictEqual(rs.filter((r) => r.body.data.claimed).length, 1);
    assert.strictEqual(await coins(u), before + config.rewards.dailyChestCoins);
  });
});

test('daily chest: a new server day opens a new chest (the device clock is never used)', async () => {
  await withRewards(async () => {
    const u = await newUser();
    await finishDailyQuiz(u);
    const today = new Date();
    const first = await chests.claimDaily(u.id, today);
    assert.strictEqual(first.claimed, true);
    assert.strictEqual((await chests.claimDaily(u.id, today)).alreadyClaimed, true);
    const tomorrow = new Date(nextResetAt(today).getTime() + 60 * 1000); // one minute into the next server day
    const st = await chests.dailyStatus(u.id, tomorrow);
    assert.strictEqual(st.state, 'locked', "the new day's quiz is not done yet, so the new chest waits for it");
    assert.notStrictEqual(st.day, first.day);
  });
});

test('daily chest: needs a signed-in learner', async () => {
  assert.strictEqual((await request(app).get('/api/v1/me/daily-chest')).status, 401);
  assert.strictEqual((await request(app).post('/api/v1/me/daily-chest/claim')).status, 401);
});
