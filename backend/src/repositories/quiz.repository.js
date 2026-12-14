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

const hasCompletedKindOnDay = async (userId, kind, day) =>
  (await db.query(`select 1 from public.quiz_sessions where user_id = $1 and kind = $2 and status = 'completed' and local_day = $3::date limit 1`, [userId, kind, day])).rowCount > 0;

module.exports = { createSession, findSession, markStatus, listAnswers, insertAnswer, completeSession, listSessions, countStartedOnDay, hasCompletedKindOnDay };
