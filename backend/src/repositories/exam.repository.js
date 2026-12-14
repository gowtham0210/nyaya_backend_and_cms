const db = require('../config/database');

const ATTEMPT_COLS = `id, user_id, exam_id, exam_kind, title, status, sections, total_questions, duration_min, correct_marks::float8 as correct_marks,
  negative_marks::float8 as negative_marks, started_at, expires_at, submitted_at, timed_out, correct, wrong, skipped, score::float8 as score,
  max_score::float8 as max_score, time_taken_seconds, section_scores`;
// List and analytics queries do not need the (large) `sections` snapshot; stats additionally need section_scores.
const LIST_COLS = `id, user_id, exam_id, exam_kind, title, status, total_questions, duration_min, correct_marks::float8 as correct_marks,
  negative_marks::float8 as negative_marks, started_at, expires_at, submitted_at, timed_out, correct, wrong, skipped, score::float8 as score,
  max_score::float8 as max_score, time_taken_seconds`;
const STATS_COLS = `${LIST_COLS}, section_scores`;
const toAttempt = (r) => ({
  id: r.id, userId: r.user_id, examId: r.exam_id, kind: r.exam_kind, title: r.title, status: r.status, sections: r.sections,
  totalQuestions: r.total_questions, durationMin: r.duration_min, correctMarks: r.correct_marks, negativeMarks: r.negative_marks,
  startedAt: r.started_at, expiresAt: r.expires_at, submittedAt: r.submitted_at, timedOut: r.timed_out, correct: r.correct, wrong: r.wrong,
  skipped: r.skipped, score: r.score, maxScore: r.max_score, timeTakenSeconds: r.time_taken_seconds, sectionScores: r.section_scores,
});

/** Inserts a new attempt. Returns null if the user already has a running attempt for this exam (unique index). */
async function createAttempt(userId, a, q = db) {
  const r = await q.query(
    `insert into public.exam_attempts (user_id, exam_id, exam_kind, title, sections, total_questions, duration_min, correct_marks, negative_marks, expires_at)
     values ($1, $2, $3, $4, $5::jsonb, $6, $7::integer, $8, $9, now() + make_interval(mins => $7::integer))
     on conflict do nothing returning ${ATTEMPT_COLS}`,
    [userId, a.examId, a.kind, a.title, JSON.stringify(a.sections), a.totalQuestions, a.durationMin, a.correctMarks, a.negativeMarks]);
  if (!r.rows[0]) return null;
  // The snapshot of the structure is also stored as rows; answers are checked against exam_attempt_questions by a foreign key.
  // A question that appears in two sections is kept once, at its first place.
  const secs = a.sections || [];
  const id = r.rows[0].id;
  if (secs.length) {
    await q.query('insert into public.exam_attempt_sections (attempt_id, position, name) select $1, u.ord::smallint - 1, u.name from unnest($2::text[]) with ordinality as u(name, ord) on conflict do nothing',
      [id, secs.map((s) => s.name || '')]);
    const seen = new Set();
    const qs = [];
    secs.forEach((s, si) => (s.questionIds || []).forEach((qid, qi) => { if (!seen.has(qid)) { seen.add(qid); qs.push({ qid, si, qi }); } }));
    if (qs.length) {
      await q.query(
        `insert into public.exam_attempt_questions (attempt_id, question_id, section_position, position)
         select $1, u.qid, u.si, u.qi from unnest($2::text[], $3::smallint[], $4::smallint[]) as u(qid, si, qi) on conflict do nothing`,
        [id, qs.map((x) => x.qid), qs.map((x) => x.si), qs.map((x) => x.qi)]);
    }
  }
  return toAttempt(r.rows[0]);
}

/** Attempts are always looked up by (id, user): another user's attempt is indistinguishable from a missing one. */
async function findAttempt(attemptId, userId, q = db, lock = false) {
  const r = await q.query(`select ${ATTEMPT_COLS} from public.exam_attempts where id = $1 and user_id = $2 ${lock ? 'for update' : ''}`, [attemptId, userId]);
  return r.rows[0] ? toAttempt(r.rows[0]) : null;
}

async function findRunning(userId, examId, q = db, lock = false) {
  const r = await q.query(`select ${ATTEMPT_COLS} from public.exam_attempts where user_id = $1 and exam_id = $2 and status = 'in_progress' ${lock ? 'for update' : ''}`, [userId, examId]);
  return r.rows[0] ? toAttempt(r.rows[0]) : null;
}

async function listAnswers(attemptId, q = db) {
  const r = await q.query('select question_id, chosen_index, marked_for_review, is_correct, updated_at from public.exam_attempt_answers where attempt_id = $1', [attemptId]);
  return r.rows.map((a) => ({ questionId: a.question_id, chosenIndex: a.chosen_index, marked: a.marked_for_review, isCorrect: a.is_correct, updatedAt: a.updated_at }));
}

/** Upserts one answer. `setChoice` / `setMarked` say which of the two fields the caller supplied; the other keeps its value. */
const upsertAnswer = (q, attemptId, questionId, { chosenIndex, marked, setChoice, setMarked }) =>
  q.query(
    `insert into public.exam_attempt_answers (attempt_id, question_id, chosen_index, marked_for_review)
     values ($1, $2, case when $5::boolean then $3::smallint end, case when $6::boolean then $4::boolean else false end)
     on conflict (attempt_id, question_id) do update set
       chosen_index = case when $5::boolean then $3::smallint else public.exam_attempt_answers.chosen_index end,
       marked_for_review = case when $6::boolean then $4::boolean else public.exam_attempt_answers.marked_for_review end,
       updated_at = now()`,
    [attemptId, questionId, chosenIndex ?? null, marked ?? false, Boolean(setChoice), Boolean(setMarked)]);

const setAnswerCorrectness = (q, attemptId, questionId, isCorrect) =>
  q.query('update public.exam_attempt_answers set is_correct = $3 where attempt_id = $1 and question_id = $2', [attemptId, questionId, isCorrect]);

async function submitAttempt(q, attemptId, r) {
  await q.query(
    `update public.exam_attempts set status = 'submitted', submitted_at = now(), timed_out = $2, correct = $3, wrong = $4, skipped = $5,
       score = $6, max_score = $7, time_taken_seconds = $8, section_scores = $9::jsonb where id = $1`,
    [attemptId, r.timedOut, r.correct, r.wrong, r.skipped, r.score, r.maxScore, r.timeTakenSeconds, JSON.stringify(r.sectionScores)]);
}

async function listAttempts(userId, { examId, kind, status, sort, order, limit, offset }) {
  const args = [userId];
  let where = 'user_id = $1';
  if (examId) { args.push(examId); where += ` and exam_id = $${args.length}`; }
  if (kind) { args.push(kind); where += ` and exam_kind = $${args.length}`; }
  if (status) { args.push(status); where += ` and status = $${args.length}`; }
  const col = { startedAt: 'started_at', score: 'score', submittedAt: 'submitted_at' }[sort] || 'started_at';
  const dir = order === 'asc' ? 'asc' : 'desc';
  const total = (await db.query(`select count(*)::int as n from public.exam_attempts where ${where}`, args)).rows[0].n;
  const rows = (await db.query(`select ${LIST_COLS} from public.exam_attempts where ${where} order by ${col} ${dir} nulls last, id limit ${limit} offset ${offset}`, args)).rows;
  return { total, items: rows.map(toAttempt) };
}

/** Submitted attempts, newest first (analytics are computed from these rows; capped at 1000). */
async function listSubmitted(userId, { examId, kind, withSectionScores = false } = {}, q = db) {
  const args = [userId];
  let where = `user_id = $1 and status = 'submitted'`;
  if (examId) { args.push(examId); where += ` and exam_id = $${args.length}`; }
  if (kind) { args.push(kind); where += ` and exam_kind = $${args.length}`; }
  const rows = (await q.query(`select ${withSectionScores ? STATS_COLS : LIST_COLS} from public.exam_attempts where ${where} order by submitted_at desc, id limit 1000`, args)).rows;
  return rows.map(toAttempt);
}

module.exports = { createAttempt, findAttempt, findRunning, listAnswers, upsertAnswer, setAnswerCorrectness, submitAttempt, listAttempts, listSubmitted };
