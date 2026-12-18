const stats = require('../repositories/stats.repository');
const users = require('../repositories/users.repository');
const config = require('../config/env');

/**
 * Pure reward calculation. Amounts depend only on the server-recorded answers and the configured rules,
 * never on anything the client sends. Rewards are zero unless REWARDS_ENABLED=true.
 * `answers` must be in the order they were answered (combo depends on it).
 */
function calculate(answers, kind, rules = config.rewards) {
  const out = { enabled: rules.enabled, xp: { correct: 0, combo: 0, dailyBonus: 0 }, coins: 0 };
  if (!rules.enabled) return out;
  let combo = 0;
  for (const a of answers) {
    combo = a.isCorrect ? combo + 1 : 0;
    if (!a.isCorrect) continue;
    out.xp.correct += rules.xpPerCorrect;
    if (combo >= rules.comboThreshold) out.xp.combo += rules.comboBonusXp;
    out.coins += rules.coinsPerCorrect;
  }
  if (kind === 'daily' && answers.length) out.xp.dailyBonus = rules.dailyBonusXp;
  return out;
}

/**
 * Applies the optional per-day caps (REWARD_DAILY_XP_CAP / REWARD_DAILY_COIN_CAP) to a quiz reward. Pro learners are exempt.
 * The day's total counts every quiz reward already earned that day, including any earned while Pro.
 * Runs inside the transaction that holds the user's stats row lock, so concurrent completions cannot overshoot.
 */
async function applyDailyCaps(tx, userId, calc, day, rules) {
  if (rules.dailyXpCap == null && rules.dailyCoinCap == null) return calc;
  // Pro learners are exempt. The flag is read from the database inside this transaction (not from the request, the token
  // or a cache), so a downgrade takes effect immediately and a client can never claim it.
  if (await users.isPro(userId, tx)) return calc;
  const out = { ...calc, xp: { ...calc.xp } };
  if (rules.dailyXpCap != null) {
    const left = Math.max(0, rules.dailyXpCap - await stats.quizEarnedOnDay(tx, userId, 'xp', day));
    out.xp.correct = Math.min(calc.xp.correct, left);
    out.xp.combo = Math.min(calc.xp.combo, left - out.xp.correct);
  }
  if (rules.dailyCoinCap != null) {
    const left = Math.max(0, rules.dailyCoinCap - await stats.quizEarnedOnDay(tx, userId, 'coins', day));
    out.coins = Math.min(calc.coins, left);
  }
  return out;
}

/** Writes the ledger rows. Each insert is idempotent, so repeating a call can never pay twice. */
async function grant(tx, userId, session, calc, day, rules = config.rewards) {
  if (!calc.enabled) return { xp: 0, coins: 0 };
  calc = await applyDailyCaps(tx, userId, calc, day, rules);
  const src = { sourceType: 'quiz_session', sourceId: session.id };
  const rows = [
    { kind: 'xp', amount: calc.xp.correct, reason: 'correct_answers', ...src },
    { kind: 'xp', amount: calc.xp.combo, reason: 'combo_bonus', ...src },
    { kind: 'coins', amount: calc.coins, reason: 'correct_answers', ...src },
    // Once per user per day, whichever daily-quiz session earns it first.
    { kind: 'xp', amount: calc.xp.dailyBonus, reason: 'daily_bonus', sourceType: 'daily', sourceId: day },
  ];
  for (const r of rows) if (r.amount > 0) await stats.addReward(tx, userId, r);
  return stats.sessionRewards(userId, { ...session, localDay: day }, tx);
}

// ---- Other reward sources (exams, battles) -------------------------------------------------------
// They use the SAME ledger and the same idempotent insert as quizzes (stats.addReward). Every amount comes from
// configuration and is null (= nothing is paid) until a business decision is made.
const amount = (n, times = 1) => (Number.isInteger(n) && n > 0 ? n * times : 0);

/**
 * Approved exam schedule. `r` is the graded attempt: { answered, score, maxScore, timedOut }.
 * Nothing is paid for an abandoned attempt (graded automatically after its deadline; `timedOut` here means that) or one with no answers.
 * The percentage is compared exactly (no rounding), so 69.99% is still in the 50-69 band.
 */
function calculateExam(r, rules = config.rewards) {
  if (!rules.enabled) return { enabled: false, xp: 0, bonusXp: 0, coins: 0, parts: [] };
  const none = { enabled: true, xp: 0, bonusXp: 0, coins: 0, parts: [] };
  const cfg = rules.exam;
  if (!r || r.timedOut || !(r.answered > 0) || !(r.maxScore > 0)) return none;
  const completion = amount(cfg.completionXp);
  if (!completion) return none;
  const eps = 1e-9;
  const tier = (cfg.bonusTiers || []).find((t) => r.score * 100 + eps >= t.minPercent * r.maxScore);
  const bonus = tier ? amount(tier.xp) : 0;
  const parts = [{ reason: 'exam_completion', xp: completion }];
  if (bonus) parts.push({ reason: 'exam_score_bonus', xp: bonus });
  return { enabled: true, xp: completion + bonus, bonusXp: bonus, coins: amount(cfg.coinsPerExam), parts };
}

/** Writes the exam ledger rows (one per reason). Repeating the call can never pay twice (unique ledger key). */
async function grantExam(tx, userId, attemptId, calc) {
  if (!calc.enabled) return { xp: 0, coins: 0 };
  for (const p of calc.parts) await stats.addReward(tx, userId, { kind: 'xp', amount: p.xp, reason: p.reason, sourceType: 'exam_attempt', sourceId: attemptId });
  if (calc.coins > 0) await stats.addReward(tx, userId, { kind: 'coins', amount: calc.coins, reason: 'exam_completion', sourceType: 'exam_attempt', sourceId: attemptId });
  return stats.sourceRewards(userId, 'exam_attempt', attemptId, tx);
}

/** outcome: 'win' | 'draw' | 'loss'. */
function calculateBattle(outcome, rules = config.rewards) {
  if (!rules.enabled) return { enabled: false, xp: 0, coins: 0 };
  const b = rules.battle;
  const [xp, coins] = { win: [b.winXp, b.winCoins], draw: [b.drawXp, b.drawCoins], loss: [b.lossXp, b.lossCoins] }[outcome];
  return { enabled: true, xp: amount(xp), coins: amount(coins) };
}

/** Writes ledger rows for one source. Repeating the call (same user, source and reason) can never pay twice. */
async function grantSource(tx, userId, { sourceType, sourceId, reason }, calc) {
  if (!calc.enabled) return { xp: 0, coins: 0 };
  if (calc.xp > 0) await stats.addReward(tx, userId, { kind: 'xp', amount: calc.xp, reason, sourceType, sourceId });
  if (calc.coins > 0) await stats.addReward(tx, userId, { kind: 'coins', amount: calc.coins, reason, sourceType, sourceId });
  return stats.sourceRewards(userId, sourceType, sourceId, tx);
}

module.exports = { calculate, grant, calculateExam, grantExam, calculateBattle, grantSource };
