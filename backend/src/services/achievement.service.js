const stats = require('../repositories/stats.repository');
const library = require('../repositories/library.repository');
const { contentRepository } = require('../repositories');
const config = require('../config/env');

// Which catalogue achievements the backend can measure today (a1, a2, a4, a7, a8, a9). The rest depend on features
// that do not exist on the server yet (chests, mistakes notebook, drills).
const METRICS = {
  a1: async (s) => s.longestStreak,                       // "7-day streak"
  // Competitive (human vs human) battle wins only. Practice battles against bots are local and never count.
  a2: async (s, q, userId) => (await q.query(`select count(*)::int n from public.battles where status = 'completed' and winner_id = $1`, [userId])).rows[0].n,
  // Submitted full-mock attempts with at least one answer (the catalogue says "2 of 5 full mocks").
  a7: async (s, q, userId) => {
    const { categoryOf } = require('./exam.service');
    const { exams } = await contentRepository.getSnapshot();
    const full = new Set(exams.filter((e) => categoryOf(e) === 'full-mock').map((e) => e.id));
    const rows = (await q.query(`select exam_id from public.exam_attempts where user_id = $1 and status = 'submitted' and (correct + wrong) > 0`, [userId])).rows;
    return rows.filter((r) => full.has(r.exam_id)).length;
  },
  a4: async (s, q, userId) => library.countByType('read', userId, 'judgment', q), // "Read 5 judgments"
  a8: async (s) => s.coinsTotal,                          // "1,000 coins"
  a9: async (s) => s.longestStreak,                       // "Month of law" (12 of 30 days in the mock = streak)
};
const UNTRACKED_REASON = {
  a3: 'Needs the mistakes notebook (not built)', a5: 'Needs old-to-new drills (not defined)',
  a6: 'Needs reward chests (not built)',
};

async function catalogue() {
  const { achievements } = await contentRepository.getSnapshot();
  return achievements.map((a) => ({ ...a, tracked: a.id in METRICS }));
}

/**
 * Recomputes progress and unlocks. Call inside a transaction that already holds the user's user_stats row lock
 * (stats.getStats(..., lock=true)), so concurrent evaluations cannot double-unlock or double-reward.
 */
async function evaluate(q, userId) {
  const { achievements } = await contentRepository.getSnapshot();
  const s = await stats.getStats(userId, q);
  const unlocked = [];
  for (const a of achievements) {
    const metric = METRICS[a.id];
    if (!metric) continue;
    const value = await metric(s, q, userId);
    const fresh = await stats.saveAchievement(q, userId, a.id, Math.min(value, a.target), value >= a.target);
    if (!fresh) continue;
    unlocked.push(a.id);
    const reward = config.rewards.enabled && config.rewards.achievementRewards[a.id];
    if (reward) {
      for (const [kind, amount] of Object.entries(reward)) {
        await stats.addReward(q, userId, { kind: kind === 'coins' ? 'coins' : 'xp', amount, reason: 'achievement', sourceType: 'achievement', sourceId: a.id });
      }
    }
  }
  return unlocked;
}

async function listForUser(userId) {
  const [cat, mine] = await Promise.all([catalogue(), stats.getAchievements(userId)]);
  return cat.map((a) => {
    const m = mine.get(a.id);
    const progress = m ? m.progress : 0;
    return { ...a, progress, earned: Boolean(m && m.unlockedAt), unlockedAt: m ? m.unlockedAt : null, note: a.tracked ? undefined : UNTRACKED_REASON[a.id] };
  });
}

module.exports = { catalogue, evaluate, listForUser, METRICS };
