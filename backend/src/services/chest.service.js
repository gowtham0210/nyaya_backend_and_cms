const db = require('../config/database');
const quizRepo = require('../repositories/quiz.repository');
const stats = require('../repositories/stats.repository');
const { contentRepository } = require('../repositories');
const rewards = require('./rewards.service');
const config = require('../config/env');
const AppError = require('../utils/AppError');
const { localDay, nextResetAt } = require('../utils/time');

const SOURCE = 'chapter_chest';
const DAILY_SOURCE = 'daily_chest';

/**
 * Claims the reward chest at the end of a chapter. Server-decided: the amount comes from configuration, the chapter must
 * exist, and every lesson in it must have a PASSED lesson quiz session for this learner (see utils/passmark.js). Paid once per learner per
 * chapter through the same idempotent ledger as every other reward, so repeating the call never pays twice.
 * While REWARDS_ENABLED is off nothing is paid and nothing is recorded (`enabled: false`).
 */
async function claim(userId, chapterId) {
  const chapter = (await contentRepository.getSnapshot()).chapters.find((c) => c.id === chapterId);
  if (!chapter) throw new AppError(`Chapter not found: ${chapterId}`, 404, 'NOT_FOUND');
  const rules = config.rewards;
  const coins = Number.isInteger(rules.chapterChestCoins) && rules.chapterChestCoins > 0 ? rules.chapterChestCoins : 0;
  if (!rules.enabled || !coins) return { chapterId, enabled: !!rules.enabled, claimed: false, alreadyClaimed: false, coins: 0 };
  const lessons = (chapter.lessons || []).map((l) => l.id);
  if (!lessons.length) throw new AppError('This chapter has no lessons', 422, 'CHEST_NOT_AVAILABLE');
  return db.transaction(async (tx) => {
    await stats.getStats(userId, tx, true); // one claim at a time per learner
    const done = await quizRepo.completedLessonIds(userId, lessons, config.quiz.lessonPassPercent, tx);
    if (lessons.some((id) => !done.has(id))) throw new AppError('Finish every lesson in this chapter to open its chest', 409, 'CHEST_LOCKED');
    const fresh = await stats.addReward(tx, userId, { kind: 'coins', amount: coins, reason: 'chapter_chest', sourceType: SOURCE, sourceId: chapterId });
    const st = await stats.getStats(userId, tx);
    return { chapterId, enabled: true, claimed: fresh, alreadyClaimed: !fresh, coins: fresh ? coins : 0, coinsTotal: st.coinsTotal };
  });
}

// ---- Daily chest -----------------------------------------------------------------------------------------------
// One chest per learner per calendar day in the application timezone, opened after that day's daily quiz. EVERYTHING is decided on the
// server: which day it is (the server clock, never the device's), whether the quiz was completed, and that the chest is paid once.
// The reset instant is the start of the next server day. Paid through the same idempotent ledger (source_id = the day), so a repeated
// call, a restart or a changed device clock can never pay it twice.

const dailyCoins = () => (Number.isInteger(config.rewards.dailyChestCoins) && config.rewards.dailyChestCoins > 0 ? config.rewards.dailyChestCoins : 0);

async function claimedOnDay(userId, day, q = db) {
  const r = await q.query(`select 1 from public.reward_transactions where user_id = $1 and source_type = $2 and source_id = $3 limit 1`, [userId, DAILY_SOURCE, day]);
  return r.rowCount > 0;
}

/**
 * The daily chest right now. `state` is `locked` (today's daily quiz is not finished), `available` or `claimed`. `serverTime` and
 * `resetAt` are ISO instants from the server clock: the client counts down to `resetAt` from `serverTime`, so a wrong device clock changes nothing.
 */
async function dailyStatus(userId, now = new Date()) {
  const day = localDay(now);
  const coins = dailyCoins();
  const enabled = !!config.rewards.enabled && coins > 0;
  const base = { day, serverTime: now.toISOString(), resetAt: nextResetAt(now).toISOString(), enabled, coins };
  if (!enabled) return { ...base, state: 'locked' };
  if (await claimedOnDay(userId, day)) return { ...base, state: 'claimed' };
  const done = await quizRepo.hasCompletedKindOnDay(userId, 'daily', day);
  return { ...base, state: done ? 'available' : 'locked' };
}

async function claimDaily(userId, now = new Date()) {
  const day = localDay(now);
  const coins = dailyCoins();
  const base = { day, serverTime: now.toISOString(), resetAt: nextResetAt(now).toISOString() };
  if (!config.rewards.enabled || !coins) return { ...base, enabled: !!config.rewards.enabled, claimed: false, alreadyClaimed: false, coins: 0 };
  return db.transaction(async (tx) => {
    await stats.getStats(userId, tx, true); // one claim at a time per learner
    if (await claimedOnDay(userId, day, tx)) return { ...base, enabled: true, claimed: false, alreadyClaimed: true, coins: 0, coinsTotal: (await stats.getStats(userId, tx)).coinsTotal };
    if (!(await quizRepo.hasCompletedKindOnDay(userId, 'daily', day, tx))) throw new AppError("Finish today's daily quiz to open the chest", 409, 'CHEST_LOCKED');
    const fresh = await stats.addReward(tx, userId, { kind: 'coins', amount: coins, reason: 'daily_chest', sourceType: DAILY_SOURCE, sourceId: day });
    const st = await stats.getStats(userId, tx);
    return { ...base, enabled: true, claimed: fresh, alreadyClaimed: !fresh, coins: fresh ? coins : 0, coinsTotal: st.coinsTotal };
  });
}

module.exports = { claim, dailyStatus, claimDaily };
