const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { newUser, uuid } = require('./helpers/auth');
const app = require('../src/app');
const db = require('../src/config/database');
const config = require('../src/config/env');
const rewards = require('../src/services/rewards.service');
const streaks = require('../src/services/streak.service');
const achievements = require('../src/services/achievement.service');
const users = require('../src/repositories/users.repository');
const stats = require('../src/repositories/stats.repository');
const { localDay, addDays } = require('../src/utils/time');

let pg;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });

const ans = (...flags) => flags.map((isCorrect) => ({ isCorrect }));
const RULES = { enabled: true, xpPerCorrect: 10, comboThreshold: 3, comboBonusXp: 5, dailyBonusXp: 10, coinsPerCorrect: 2 };

// ---------------- reward calculation (pure) ----------------
test('rewards.calculate: per-answer xp, combo bonus, coins and the daily bonus', () => {
  assert.deepStrictEqual(rewards.calculate(ans(true, true, true, true, true), 'daily', RULES), { enabled: true, xp: { correct: 50, combo: 15, dailyBonus: 10 }, coins: 10 });
  assert.deepStrictEqual(rewards.calculate(ans(true, true, false, true, true), 'lesson', RULES), { enabled: true, xp: { correct: 40, combo: 0, dailyBonus: 0 }, coins: 8 }, 'a wrong answer resets the combo');
  assert.deepStrictEqual(rewards.calculate(ans(false, false), 'daily', RULES).xp, { correct: 0, combo: 0, dailyBonus: 10 }, 'daily bonus is for completing, not for being right');
  assert.deepStrictEqual(rewards.calculate([], 'subject', RULES), { enabled: true, xp: { correct: 0, combo: 0, dailyBonus: 0 }, coins: 0 });
});

test('rewards.calculate pays nothing while rules are not approved', () => {
  const r = rewards.calculate(ans(true, true, true), 'daily', { ...RULES, enabled: false });
  assert.deepStrictEqual(r, { enabled: false, xp: { correct: 0, combo: 0, dailyBonus: 0 }, coins: 0 });
  assert.strictEqual(config.rewards.enabled, false, 'default configuration has rewards off');
});

test('rewards.grant is idempotent at the database level', async () => {
  const id = uuid();
  await users.ensureUser(id);
  const session = { id: uuid(), startedAt: new Date(Date.now() - 1000) };
  const calc = rewards.calculate(ans(true, true, true), 'lesson', RULES);
  for (let i = 0; i < 3; i++) await db.transaction((tx) => rewards.grant(tx, id, session, calc, '2026-12-10'));
  const s = await stats.getStats(id);
  assert.deepStrictEqual([s.xpTotal, s.coinsTotal], [35, 6]);
  assert.strictEqual((await stats.listRewards(id, { limit: 50, offset: 0 })).total, 3);
});

test('the ledger refuses a zero amount and a negative balance', async () => {
  const id = uuid();
  await users.ensureUser(id);
  await assert.rejects(pg.query(`insert into public.reward_transactions (user_id, kind, amount, reason, source_type, source_id) values ($1, 'xp', 0, 'x', 'x', 'x')`, [id]));
  await assert.rejects(pg.query('update public.user_stats set coins_total = -1 where user_id = $1', [id]));
});

// ---------------- dates ----------------
test('localDay uses the application timezone, not UTC', () => {
  const instant = new Date('2026-12-10T19:00:00Z'); // 00:30 on the 11th in India
  assert.strictEqual(localDay(instant, 'Asia/Kolkata'), '2026-12-11');
  assert.strictEqual(localDay(instant, 'UTC'), '2026-12-10');
  assert.strictEqual(localDay(new Date('2026-12-10T18:29:59Z'), 'Asia/Kolkata'), '2026-12-10');
  assert.strictEqual(localDay(new Date('2026-12-10T18:30:00Z'), 'Asia/Kolkata'), '2026-12-11', 'the day flips at local midnight');
  assert.strictEqual(config.app.timezone, 'Asia/Kolkata');
});

test('addDays handles month, year and leap-day boundaries', () => {
  assert.strictEqual(addDays('2026-12-31', 1), '2027-01-01');
  assert.strictEqual(addDays('2027-03-01', -1), '2027-02-28');
  assert.strictEqual(addDays('2028-02-28', 1), '2028-02-29');
  assert.strictEqual(addDays('2028-03-01', -1), '2028-02-29');
});

// ---------------- streaks ----------------
async function streakFor(days, { kind = 'daily', id = uuid() } = {}) {
  await users.ensureUser(id);
  let last;
  for (const day of days) last = await db.transaction((tx) => streaks.recordActivity(tx, id, { day, sessionId: null, kind }));
  return { last, stats: await stats.getStats(id), id };
}

test('streak: consecutive days grow, the same day never double counts', async () => {
  const { last, stats: s } = await streakFor(['2026-12-08', '2026-12-08', '2026-12-09', '2026-12-09', '2026-12-10']);
  assert.deepStrictEqual([s.currentStreak, s.longestStreak, s.lastActivityDate], [3, 3, '2026-12-10']);
  assert.strictEqual(last.increased, true, 'the last call was the first activity of a new day');
});

test('streak: a missed day restarts the streak but keeps the longest', async () => {
  const { stats: s } = await streakFor(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-05']);
  assert.deepStrictEqual([s.currentStreak, s.longestStreak], [1, 3]);
});

test('streak: month, year and leap-day boundaries', async () => {
  assert.strictEqual((await streakFor(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'])).stats.currentStreak, 4);
  assert.strictEqual((await streakFor(['2028-02-28', '2028-02-29', '2028-03-01'])).stats.currentStreak, 3);
  assert.strictEqual((await streakFor(['2027-02-28', '2027-03-01'])).stats.currentStreak, 2, '2027 is not a leap year');
});

test('streak: only the first activity of a day moves the counters (idempotent per day)', async () => {
  const id = uuid();
  const { stats: s } = await streakFor(['2026-12-10', '2026-12-10', '2026-12-10'], { id });
  assert.strictEqual(s.currentStreak, 1);
  assert.strictEqual((await stats.listStreakDays(id, 10)).length, 1);
});

test('streak history lists recent active days, newest first', async () => {
  const { id } = await streakFor(['2026-12-08', '2026-12-09', '2026-12-10']);
  assert.deepStrictEqual(await stats.listStreakDays(id, 2), ['2026-12-10', '2026-12-09']);
});

test('streak configuration: "daily" counts only the daily quiz; disabled counts nothing', async () => {
  const saved = { ...config.streak };
  try {
    config.streak.counts = 'daily';
    assert.strictEqual((await streakFor(['2026-12-10'], { kind: 'lesson' })).stats.currentStreak, 0);
    assert.strictEqual((await streakFor(['2026-12-10'], { kind: 'daily' })).stats.currentStreak, 1);
    config.streak.enabled = false;
    assert.strictEqual((await streakFor(['2026-12-10'], { kind: 'daily' })).stats.currentStreak, 0);
  } finally { Object.assign(config.streak, saved); }
});

// ---------------- achievements ----------------
test('catalogue comes from the Flutter definitions and says which are measurable yet', async () => {
  const r = await request(app).get('/api/v1/achievements');
  assert.strictEqual(r.body.data.length, 9);
  assert.deepStrictEqual(r.body.data.filter((a) => a.tracked).map((a) => a.id), ['a1', 'a2', 'a4', 'a7', 'a8', 'a9']);
  assert.ok(!('progress' in r.body.data[0]), 'mock progress values are not part of the catalogue');
});

test('"Week warrior" unlocks at a 7-day streak, exactly once', async () => {
  const days = Array.from({ length: 7 }, (_, i) => addDays('2026-12-01', i));
  const id = uuid();
  await users.ensureUser(id);
  for (const day of days) {
    await db.transaction(async (tx) => {
      await streaks.recordActivity(tx, id, { day, sessionId: null, kind: 'daily' });
      const unlocked = await achievements.evaluate(tx, id);
      if (day !== days[6]) assert.deepStrictEqual(unlocked, [], day);
      else assert.deepStrictEqual(unlocked, ['a1']);
    });
  }
  assert.deepStrictEqual(await db.transaction((tx) => achievements.evaluate(tx, id)), [], 'never unlocks twice');
  const mine = await achievements.listForUser(id);
  const a1 = mine.find((a) => a.id === 'a1');
  assert.deepStrictEqual([a1.earned, a1.progress], [true, 7]);
  assert.ok(a1.unlockedAt);
  assert.strictEqual(mine.find((a) => a.id === 'a9').progress, 7, 'a9 (30-day) shows progress');
  assert.strictEqual(mine.find((a) => a.id === 'a9').earned, false);
  const milestones = (await streaks.getStreak(id)).milestones;
  assert.deepStrictEqual(milestones.map((m) => [m.achievementId, m.reached]), [['a1', true], ['a9', false]]);
});

test('"Coin collector" follows the coin balance; reward association is off unless configured', async () => {
  const id = uuid();
  await users.ensureUser(id);
  await pg.query('update public.user_stats set coins_total = 999 where user_id = $1', [id]);
  assert.deepStrictEqual(await db.transaction((tx) => achievements.evaluate(tx, id)), []);
  await pg.query('update public.user_stats set coins_total = 1000 where user_id = $1', [id]);
  assert.deepStrictEqual(await db.transaction((tx) => achievements.evaluate(tx, id)), ['a8']);
  assert.strictEqual((await stats.listRewards(id, { limit: 10, offset: 0 })).total, 0, 'no approved achievement rewards');
});

test('achievement rewards are paid once when configured and rewards are enabled', async () => {
  const saved = { enabled: config.rewards.enabled, achievementRewards: config.rewards.achievementRewards };
  try {
    config.rewards.enabled = true;
    config.rewards.achievementRewards = { a8: { xp: 25 } };
    const id = uuid();
    await users.ensureUser(id);
    await pg.query('update public.user_stats set coins_total = 1000 where user_id = $1', [id]);
    await db.transaction((tx) => achievements.evaluate(tx, id));
    await db.transaction((tx) => achievements.evaluate(tx, id));
    const s = await stats.getStats(id);
    assert.strictEqual(s.xpTotal, 25);
    assert.strictEqual((await stats.listRewards(id, { limit: 10, offset: 0 })).total, 1);
  } finally { Object.assign(config.rewards, saved); }
});

test('GET /me/achievements and /me/streak work through the API for a new user', async () => {
  const u = await newUser();
  const a = await request(app).get('/api/v1/me/achievements').set(u.headers);
  assert.strictEqual(a.body.data.length, 9);
  assert.ok(a.body.data.every((x) => x.earned === false && x.progress === 0));
  assert.ok(a.body.data.find((x) => x.id === 'a3').note, 'untracked ones explain why');
  const s = await request(app).get('/api/v1/me/streak').set(u.headers);
  assert.deepStrictEqual([s.body.data.current, s.body.data.longest, s.body.data.lastActivityDate, s.body.data.recentDays], [0, 0, null, []]);
});
