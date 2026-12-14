const stats = require('../repositories/stats.repository');
const achievements = require('./achievement.service');
const config = require('../config/env');
const { addDays } = require('../utils/time');

/**
 * Counts `day` as active for the user. Runs inside the quiz-completion transaction.
 *  - A day counts once (streak_days primary key), so several quizzes on one day never inflate the streak.
 *  - Yesterday active -> streak + 1; otherwise the streak restarts at 1. (Reset rule is an assumption pending approval.)
 */
async function recordActivity(tx, userId, { day, sessionId, kind }) {
  if (!config.streak.enabled) return null;
  if (config.streak.counts === 'daily' && kind !== 'daily') return null;
  const s = await stats.getStats(userId, tx, true);
  const first = await stats.recordStreakDay(tx, userId, day, sessionId);
  if (!first) return { current: s.currentStreak, longest: s.longestStreak, increased: false };
  const continues = s.lastActivityDate === addDays(day, -1);
  const current = continues ? s.currentStreak + 1 : 1;
  const longest = Math.max(s.longestStreak, current);
  await stats.setStreak(tx, userId, { current, longest, day });
  return { current, longest, increased: true };
}

async function getStreak(userId) {
  const [s, days, catalogue] = await Promise.all([stats.getStats(userId), stats.listStreakDays(userId, 60), achievements.listForUser(userId)]);
  // Streak milestones are the streak-based achievements in the catalogue (a1 = 7 days, a9 = 30 days).
  const milestones = catalogue.filter((a) => ['a1', 'a9'].includes(a.id)).map((a) => ({ achievementId: a.id, title: a.title, target: a.target, reached: a.earned, unlockedAt: a.unlockedAt }));
  return { current: s.currentStreak, longest: s.longestStreak, lastActivityDate: s.lastActivityDate, recentDays: days, milestones };
}

module.exports = { recordActivity, getStreak };
