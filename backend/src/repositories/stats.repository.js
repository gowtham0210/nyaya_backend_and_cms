const db = require('../config/database');

const toStats = (r) => ({
  xpTotal: r.xp_total, coinsTotal: r.coins_total, questionsAnswered: r.questions_answered, correctAnswers: r.correct_answers,
  sessionsCompleted: r.sessions_completed, currentStreak: r.current_streak, longestStreak: r.longest_streak, lastActivityDate: r.last_activity_date,
});
const COLS = 'xp_total, coins_total, questions_answered, correct_answers, sessions_completed, current_streak, longest_streak, last_activity_date::text as last_activity_date';

async function getStats(userId, q = db, lock = false) {
  const r = await q.query(`select ${COLS} from public.user_stats where user_id = $1 ${lock ? 'for update' : ''}`, [userId]);
  return r.rows[0] ? toStats(r.rows[0]) : null;
}

/** Appends a ledger row. Returns false if the same reward was already recorded (idempotent). */
async function addReward(q, userId, { kind, amount, reason, sourceType, sourceId }) {
  const r = await q.query(
    `insert into public.reward_transactions (user_id, kind, amount, reason, source_type, source_id) values ($1, $2, $3, $4, $5, $6) on conflict do nothing`,
    [userId, kind, amount, reason, sourceType, sourceId]);
  if (r.rowCount === 0) return false;
  const col = kind === 'xp' ? 'xp_total' : 'coins_total';
  await q.query(`update public.user_stats set ${col} = ${col} + $2, updated_at = now() where user_id = $1`, [userId, amount]);
  return true;
}

/** Ledger amount earned from the user's quiz sessions completed on one local day (used by the daily caps). */
async function quizEarnedOnDay(q, userId, kind, day) {
  const r = await q.query(
    `select coalesce(sum(t.amount), 0)::int as total from public.reward_transactions t
      join public.quiz_sessions s on s.id::text = t.source_id and s.user_id = t.user_id
     where t.user_id = $1 and t.kind = $2 and t.source_type = 'quiz_session' and s.local_day = $3::date`,
    [userId, kind, day]);
  return r.rows[0].total;
}

async function listRewards(userId, { kind, limit, offset }) {
  const args = [userId];
  let where = 'user_id = $1';
  if (kind) { args.push(kind); where += ` and kind = $2`; }
  const total = (await db.query(`select count(*)::int as n from public.reward_transactions where ${where}`, args)).rows[0].n;
  const rows = (await db.query(
    `select id, kind, amount, reason, source_type, source_id, created_at from public.reward_transactions where ${where} order by created_at desc, id limit ${limit} offset ${offset}`, args)).rows;
  return { total, items: rows.map((r) => ({ id: r.id, kind: r.kind, amount: r.amount, reason: r.reason, sourceType: r.source_type, sourceId: r.source_id, createdAt: r.created_at })) };
}

/** Rewards earned by one session: its own ledger rows, plus the once-a-day bonus if this session earned it. */
async function sessionRewards(userId, session, q = db) {
  const r = await q.query(
    `select kind, coalesce(sum(amount), 0)::int as total from public.reward_transactions
      where user_id = $1 and ((source_type = 'quiz_session' and source_id = $2)
         or (source_type = 'daily' and source_id = $3 and created_at >= $4))
      group by kind`,
    [userId, session.id, session.localDay, session.startedAt]);
  const out = { xp: 0, coins: 0 };
  for (const x of r.rows) out[x.kind] = x.total;
  return out;
}

/** Rewards earned by one source (an exam attempt, a battle, ...). */
async function sourceRewards(userId, sourceType, sourceId, q = db) {
  const r = await q.query(
    `select kind, coalesce(sum(amount), 0)::int as total from public.reward_transactions where user_id = $1 and source_type = $2 and source_id = $3 group by kind`,
    [userId, sourceType, sourceId]);
  const out = { xp: 0, coins: 0 };
  for (const x of r.rows) out[x.kind] = x.total;
  return out;
}

/** Adds this session's answers to the lifetime counters. */
const addAnswerTotals = (q, userId, answered, correct) =>
  q.query(`update public.user_stats set questions_answered = questions_answered + $2, correct_answers = correct_answers + $3, sessions_completed = sessions_completed + 1, updated_at = now() where user_id = $1`, [userId, answered, correct]);

/** Records a day of activity. Returns true only the first time that day is recorded. */
async function recordStreakDay(q, userId, day, sessionId) {
  const r = await q.query('insert into public.streak_days (user_id, day, session_id) values ($1, $2::date, $3) on conflict do nothing', [userId, day, sessionId]);
  return r.rowCount > 0;
}

const setStreak = (q, userId, { current, longest, day }) =>
  q.query('update public.user_stats set current_streak = $2, longest_streak = $3, last_activity_date = $4::date, updated_at = now() where user_id = $1', [userId, current, longest, day]);

async function listStreakDays(userId, limit) {
  const r = await db.query(`select day::text as day from public.streak_days where user_id = $1 order by day desc limit ${limit}`, [userId]);
  return r.rows.map((x) => x.day);
}

async function getAchievements(userId, q = db) {
  const r = await q.query('select achievement_id, progress, unlocked_at from public.user_achievements where user_id = $1', [userId]);
  return new Map(r.rows.map((x) => [x.achievement_id, { progress: x.progress, unlockedAt: x.unlocked_at }]));
}

/**
 * Upserts progress (never lowers it) and sets unlocked_at once. Returns true only when this call unlocked it.
 * Callers hold the user's user_stats row lock, so two evaluations cannot both unlock the same achievement.
 */
async function saveAchievement(q, userId, id, progress, unlock) {
  const before = await q.query('select unlocked_at from public.user_achievements where user_id = $1 and achievement_id = $2', [userId, id]);
  const alreadyUnlocked = Boolean(before.rows[0] && before.rows[0].unlocked_at);
  await q.query(
    `insert into public.user_achievements (user_id, achievement_id, progress, unlocked_at) values ($1, $2, $3, case when $4::boolean then now() end)
     on conflict (user_id, achievement_id) do update set progress = greatest(public.user_achievements.progress, excluded.progress),
       unlocked_at = coalesce(public.user_achievements.unlocked_at, excluded.unlocked_at), updated_at = now()`,
    [userId, id, progress, unlock]);
  return unlock && !alreadyUnlocked;
}

module.exports = { getStats, addReward, quizEarnedOnDay, listRewards, sessionRewards, sourceRewards, addAnswerTotals, recordStreakDay, setStreak, listStreakDays, getAchievements, saveAchievement };
