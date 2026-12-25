const db = require('../config/database');

const SESSION_COLS = `id, user_id, kind, ref_id, question_ids, status, started_at, expires_at, completed_at, total, correct, score, time_taken_seconds, local_day::text as local_day`;
const toSession = (r) => ({
  id: r.id, userId: r.user_id, kind: r.kind, refId: r.ref_id, questionIds: r.question_ids, status: r.status, startedAt: r.started_at,
  expiresAt: r.expires_at, completedAt: r.completed_at, total: r.total, correct: r.correct, score: r.score,
  timeTakenSeconds: r.time_taken_seconds, localDay: r.local_day,
});

async function createSession(userId, { kind, refId, questionIds, ttlMinutes }) {
  // One statement: the session and its ordered question rows (quiz_session_questions) are created together or not at all.
  const r = await db.query(
    `with s as (
       insert into public.quiz_sessions (user_id, kind, ref_id, question_ids, expires_at, total)
       values ($1, $2, $3, $4::jsonb, now() + ($5 || ' minutes')::interval, $6) returning ${SESSION_COLS}
     ), q as (
       insert into public.quiz_session_questions (session_id, position, question_id)
       select s.id, u.ord::smallint, u.qid from s, unnest($7::text[]) with ordinality as u(qid, ord) on conflict do nothing
     )
     select * from s`,
    [userId, kind, refId || null, JSON.stringify(questionIds), String(ttlMinutes), questionIds.length, questionIds]);
  return toSession(r.rows[0]);
}

/** Sessions are always looked up by (id, user): another user's session is indistinguishable from a missing one. */
async function findSession(sessionId, userId, q = db, lock = false) {
  const r = await q.query(`select ${SESSION_COLS} from public.quiz_sessions where id = $1 and user_id = $2 ${lock ? 'for update' : ''}`, [sessionId, userId]);
  return r.rows[0] ? toSession(r.rows[0]) : null;
}

const markStatus = (sessionId, status, q = db) =>
  q.query(`update public.quiz_sessions set status = $2 where id = $1 and status = 'active'`, [sessionId, status]);

async function listAnswers(sessionId, q = db) {
  const r = await q.query('select question_id, seq, chosen_index, is_correct, answered_at from public.quiz_session_answers where session_id = $1 order by seq', [sessionId]);
  return r.rows.map((a) => ({ questionId: a.question_id, seq: a.seq, chosenIndex: a.chosen_index, isCorrect: a.is_correct, answeredAt: a.answered_at }));
}

/** Returns false when this question was already answered in the session. */
async function insertAnswer(sessionId, { questionId, chosenIndex, isCorrect }) {
  const r = await db.query(
    `insert into public.quiz_session_answers (session_id, question_id, seq, chosen_index, is_correct)
     values ($1, $2, (select coalesce(max(seq), 0) + 1 from public.quiz_session_answers where session_id = $1), $3, $4)
     on conflict (session_id, question_id) do nothing`,
    [sessionId, questionId, chosenIndex, isCorrect]);
  return r.rowCount > 0;
}

async function completeSession(sessionId, { correct, score, timeTakenSeconds, localDay }, q) {
  await q.query(
    `update public.quiz_sessions set status = 'completed', completed_at = now(), correct = $2, score = $3, time_taken_seconds = $4, local_day = $5::date where id = $1`,
    [sessionId, correct, score, timeTakenSeconds, localDay]);
}

async function listSessions(userId, { status, kind, limit, offset }) {
  const args = [userId];
  let where = 'user_id = $1';
  if (status) { args.push(status); where += ` and status = $${args.length}`; }
  if (kind) { args.push(kind); where += ` and kind = $${args.length}`; }
  const total = (await db.query(`select count(*)::int as n from public.quiz_sessions where ${where}`, args)).rows[0].n;
  const rows = (await db.query(`select ${SESSION_COLS} from public.quiz_sessions where ${where} order by started_at desc, id limit ${limit} offset ${offset}`, args)).rows;
  return { total, items: rows.map(toSession) };
}

/** Sessions started on a given calendar day in the application timezone (used by the free-tier limit). */
async function countStartedOnDay(userId, day, timezone, excludeKinds) {
  const r = await db.query(
    `select count(*)::int as n from public.quiz_sessions
      where user_id = $1 and (started_at at time zone $2)::date = $3::date and not (kind = any($4::text[]))`,
    [userId, timezone, day, excludeKinds]);
  return r.rows[0].n;
}

const hasCompletedKindOnDay = async (userId, kind, day, q = db) =>
  (await q.query(`select 1 from public.quiz_sessions where user_id = $1 and kind = $2 and status = 'completed' and local_day = $3::date limit 1`, [userId, kind, day])).rowCount > 0;


// ---- Lifelines (50-50 and Poll) ---------------------------------------------------------------
const toLifeline = (r) => (r ? { kind: r.kind, questionId: r.question_id, hiddenIndexes: r.hidden_indexes, percentages: r.percentages, sampleSize: r.sample_size } : null);

async function findLifeline(sessionId, questionId, kind, q = db) {
  const r = await q.query('select kind, question_id, hidden_indexes, percentages, sample_size from public.quiz_session_lifelines where session_id = $1 and question_id = $2 and kind = $3', [sessionId, questionId, kind]);
  return toLifeline(r.rows[0]);
}
const countLifelines = async (sessionId, kind, q = db) =>
  (await q.query('select count(*)::int as n from public.quiz_session_lifelines where session_id = $1 and kind = $2', [sessionId, kind])).rows[0].n;
async function insertLifeline(sessionId, questionId, kind, { hiddenIndexes = null, percentages = null, sampleSize = null }, q = db) {
  await q.query(
    'insert into public.quiz_session_lifelines (session_id, question_id, kind, hidden_indexes, percentages, sample_size) values ($1, $2, $3, $4::smallint[], $5::smallint[], $6)',
    [sessionId, questionId, kind, hiddenIndexes, percentages, sampleSize]);
}
/** Options the session's owner may no longer choose for this question (hidden by 50-50). */
async function hiddenOptions(sessionId, questionId, q = db) {
  return (await findLifeline(sessionId, questionId, 'fifty_fifty', q))?.hiddenIndexes || [];
}
/**
 * Real votes for one question: ONE vote per OTHER learner (their latest answer), from quiz sessions only. Exam and battle
 * answers live in other tables and are never read. Returns the number of distinct voters and the votes per option.
 */
async function pollVotes(questionId, excludeUserId, optionCount, q = db) {
  const r = await q.query(
    `select chosen_index, count(*)::int as n from (
       select distinct on (s.user_id) s.user_id, a.chosen_index
         from public.quiz_session_answers a join public.quiz_sessions s on s.id = a.session_id
        where a.question_id = $1 and s.user_id <> $2
        order by s.user_id, a.answered_at desc
     ) v group by chosen_index`,
    [questionId, excludeUserId]);
  const votes = Array(optionCount).fill(0);
  for (const row of r.rows) if (row.chosen_index < optionCount) votes[row.chosen_index] += row.n;
  return { voters: votes.reduce((a, b) => a + b, 0), votes };
}

/**
 * Which of these lessons the learner has PASSED (used to open a chapter chest): a completed lesson quiz whose marks reach `passPercent`
 * of the marks available (one per question, see utils/passmark.js). A completed session below the pass mark does not count.
 */
async function completedLessonIds(userId, lessonIds, passPercent, q = db) {
  if (!lessonIds.length) return new Set();
  const r = await q.query(`select distinct ref_id from public.quiz_sessions where user_id = $1 and kind = 'lesson' and status = 'completed' and total > 0 and score * 100 >= total * $3 and ref_id = any($2::text[])`, [userId, lessonIds, passPercent]);
  return new Set(r.rows.map((x) => x.ref_id));
}

/**
 * One row per lesson the learner has finished at least once, taken from their completed lesson sessions (nothing is stored
 * twice): the attempts, the best attempt, the latest one, and whether any attempt reached the pass mark.
 * The learner's permanent learning progress is this query's answer, so it follows the account to any device.
 */
async function lessonProgress(userId, passPercent, q = db) {
  const r = await q.query(
    `select distinct on (ref_id) ref_id, score, total, correct, completed_at,
            (count(*) over w)::int as attempts,
            bool_or(total > 0 and score * 100 >= total * $2) over w as passed,
            max(completed_at) over w as last_at
       from public.quiz_sessions
      where user_id = $1 and kind = 'lesson' and status = 'completed' and ref_id is not null
     window w as (partition by ref_id)
      order by ref_id, (score::float / nullif(total, 0)) desc nulls last, completed_at desc`,
    [userId, passPercent]);
  return r.rows.map((x) => ({ lessonId: x.ref_id, attempts: x.attempts, passed: x.passed, bestScore: x.score, bestTotal: x.total, bestCorrect: x.correct, lastAttemptAt: x.last_at }));
}

module.exports = { lessonProgress, completedLessonIds, findLifeline, countLifelines, insertLifeline, hiddenOptions, pollVotes, createSession, findSession, markStatus, listAnswers, insertAnswer, completeSession, listSessions, countStartedOnDay, hasCompletedKindOnDay };
