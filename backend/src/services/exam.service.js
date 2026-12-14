const db = require('../config/database');
const examRepo = require('../repositories/exam.repository');
const stats = require('../repositories/stats.repository');
const { contentRepository } = require('../repositories');
const rewards = require('./rewards.service');
const achievements = require('./achievement.service');
const config = require('../config/env');
const AppError = require('../utils/AppError');
const { paginate, sortBy, matches } = require('../utils/query');

const snap = () => contentRepository.getSnapshot();
const round = (n, d = 3) => Number(n.toFixed(d));

// ---- Exam definitions (read from the CMS document; nothing is invented) --------------------------
/**
 * An exam can only be taken when its own record carries the rules: duration, marks per correct answer and the
 * negative marking. Missing rules are never defaulted: the exam is listed as unavailable (RULES_NOT_CONFIGURED).
 */
function rulesOf(e) {
  const ok = Number.isInteger(e.durationMin) && e.durationMin > 0
    && typeof e.correctMarks === 'number' && e.correctMarks > 0
    && typeof e.negativeMarks === 'number' && e.negativeMarks >= 0;
  return ok ? { durationMin: e.durationMin, correctMarks: e.correctMarks, negativeMarks: e.negativeMarks } : null;
}

// The CMS exam record has no category field yet. Derived: a `category` on the record wins; otherwise past papers, then exams
// whose title says "Sectional", otherwise a full mock. Needs a decision (see the API documentation).
const categoryOf = (e) => (['full-mock', 'sectional', 'past-paper'].includes(e.category) ? e.category : e.pastPaper ? 'past-paper' : /sectional/i.test(e.title || '') ? 'sectional' : 'full-mock');

/** Resolves an exam record against the question bank. Questions that no longer exist are dropped. */
function resolve(e, byId) {
  const sections = (e.sections || [])
    .map((s) => ({ name: s.name, questionIds: [...new Set(s.questionIds || [])].filter((id) => byId.has(id)) }))
    .filter((s) => s.questionIds.length);
  const ids = sections.flatMap((s) => s.questionIds);
  const rules = rulesOf(e);
  const diffs = ids.map((id) => byId.get(id).difficulty ?? 1);
  const unavailableReason = !rules ? 'RULES_NOT_CONFIGURED' : !ids.length ? 'NO_QUESTIONS' : null;
  return { e, sections, ids, rules, unavailableReason, difficulty: diffs.length ? Math.round(diffs.reduce((a, b) => a + b, 0) / diffs.length) : null };
}

/** Public projection: no question ids, no answers. */
const summary = (x) => ({
  id: x.e.id, kind: x.e.kind, title: x.e.title, subtitle: x.e.subtitle || '', category: categoryOf(x.e),
  pastPaper: Boolean(x.e.pastPaper), freeToAttempt: x.e.freeToAttempt !== false, difficulty: x.difficulty, participants: x.e.participants ?? 0,
  durationMin: x.rules ? x.rules.durationMin : null, correctMarks: x.rules ? x.rules.correctMarks : null, negativeMarks: x.rules ? x.rules.negativeMarks : null,
  questionCount: x.ids.length, maxMarks: x.rules ? round(x.ids.length * x.rules.correctMarks) : null,
  sections: x.sections.map((s) => ({ name: s.name, questionCount: s.questionIds.length })),
  available: x.unavailableReason === null, unavailableReason: x.unavailableReason,
});

async function resolveAll() {
  const c = await snap();
  const byId = new Map(c.questions.map((q) => [q.id, q]));
  return { c, byId, exams: c.exams.map((e) => resolve(e, byId)) };
}

async function findExam(examId) {
  const { c, byId, exams } = await resolveAll();
  const x = exams.find((e) => e.e.id === examId);
  if (!x) throw new AppError(`Exam not found: ${examId}`, 404, 'NOT_FOUND');
  return { c, byId, x };
}

// ---- Catalogue (public) -----------------------------------------------------------------------------
const SORTS = {
  title: (x) => x.title.toLowerCase(), durationMin: (x) => x.durationMin ?? 0, questionCount: (x) => x.questionCount,
  participants: (x) => x.participants, difficulty: (x) => x.difficulty ?? 0, kind: (x) => `${x.kind}${x.title}`.toLowerCase(),
};

async function listExams(f) {
  const { exams } = await resolveAll();
  let list = exams.map(summary);
  if (f.kind) list = list.filter((x) => x.kind === f.kind);
  if (f.category) list = list.filter((x) => x.category === f.category);
  if (f.difficulty) list = list.filter((x) => x.difficulty === f.difficulty);
  if (f.availability) list = list.filter((x) => (f.availability === 'free') === x.freeToAttempt);
  if (f.available !== undefined) list = list.filter((x) => x.available === f.available);
  if (f.q) list = list.filter((x) => matches(f.q, x.title, x.subtitle));
  list = sortBy(list, SORTS[f.sort || 'kind'], f.order || 'asc');
  return paginate(list, f);
}

async function listKinds() {
  const { exams } = await resolveAll();
  const out = new Map();
  for (const x of exams.map(summary)) {
    const k = out.get(x.kind) || { kind: x.kind, exams: 0, available: 0, categories: {} };
    k.exams++;
    if (x.available) k.available++;
    k.categories[x.category] = (k.categories[x.category] || 0) + 1;
    out.set(x.kind, k);
  }
  return [...out.values()];
}

async function getExam(examId) {
  const { x } = await findExam(examId);
  return { ...summary(x), instructions: x.e.instructions || [] };
}

// ---- Attempts ---------------------------------------------------------------------------------------
const answerState = (a) => ({ chosenIndex: a ? a.chosenIndex : null, markedForReview: a ? a.marked : false });

function attemptView(a, answers = [], now = new Date()) {
  const answered = answers.filter((x) => x.chosenIndex !== null && x.chosenIndex !== undefined).length;
  const remaining = a.status === 'in_progress' ? Math.max(0, Math.ceil((new Date(a.expiresAt) - now) / 1000)) : 0;
  return {
    id: a.id, examId: a.examId, kind: a.kind, title: a.title, status: a.status, startedAt: a.startedAt, expiresAt: a.expiresAt, submittedAt: a.submittedAt,
    durationMin: a.durationMin, remainingSeconds: remaining, serverTime: now.toISOString(),
    rules: { correctMarks: a.correctMarks, negativeMarks: a.negativeMarks },
    counts: { total: a.totalQuestions, answered, unanswered: a.totalQuestions - answered, markedForReview: answers.filter((x) => x.marked).length },
    sections: a.sections.map((s) => ({ name: s.name, questionCount: s.questionIds.length })),
  };
}

const allIds = (a) => a.sections.flatMap((s) => s.questionIds);
const graceMs = () => config.exams.submitGraceSeconds * 1000;
/** True once the attempt can no longer accept changes (deadline plus the configured grace). */
const isExpired = (a, now = new Date()) => a.status === 'in_progress' && now.getTime() > new Date(a.expiresAt).getTime() + graceMs();

async function startAttempt(user, examId) {
  const { x } = await findExam(examId);
  if (x.unavailableReason) throw new AppError('This exam cannot be started yet', 409, 'EXAM_UNAVAILABLE', { reason: x.unavailableReason });
  if (x.e.freeToAttempt === false && !user.isPro) throw new AppError('This exam needs a Pro plan', 403, 'PRO_REQUIRED');
  const running = await examRepo.findRunning(user.id, examId);
  if (running && !isExpired(running)) return { attempt: attemptView(running, await examRepo.listAnswers(running.id)), resumed: true };
  if (running) await finalizeById(user.id, running.id); // overdue: it is graded as timed out, then a fresh one starts
  const created = await examRepo.createAttempt(user.id, {
    examId, kind: x.e.kind, title: x.e.title, sections: x.sections, totalQuestions: x.ids.length, ...x.rules,
  });
  if (!created) { // lost a race with a parallel start: resume the winner
    const again = await examRepo.findRunning(user.id, examId);
    return { attempt: attemptView(again, await examRepo.listAnswers(again.id)), resumed: true };
  }
  return { attempt: attemptView(created), resumed: false };
}

async function loadOwned(attemptId, userId, q = db, lock = false) {
  const a = await examRepo.findAttempt(attemptId, userId, q, lock);
  if (!a) throw new AppError(`Exam attempt not found: ${attemptId}`, 404, 'NOT_FOUND'); // also hides other users' attempts
  return a;
}

/** Grades and stores an overdue attempt, then returns it. Used whenever an expired attempt is touched. */
async function finalizeById(userId, attemptId) {
  const c = await snap();
  return db.transaction(async (tx) => {
    const a = await loadOwned(attemptId, userId, tx, true);
    if (a.status === 'submitted') return a;
    await grade(tx, userId, a, c, { timedOut: isExpired(a), automatic: true });
    return loadOwned(attemptId, userId, tx);
  });
}

async function getAttempt(userId, attemptId) {
  let a = await loadOwned(attemptId, userId);
  if (isExpired(a)) a = await finalizeById(userId, attemptId);
  return attemptView(a, await examRepo.listAnswers(a.id));
}

/** Throws unless answers can still be changed. */
const assertOpen = (a) => {
  if (a.status === 'submitted') throw new AppError('This exam has already been submitted', 409, 'EXAM_ALREADY_SUBMITTED');
};

/** Loads an attempt for reading questions or saving answers; an overdue attempt is graded and reported as expired. */
async function openAttempt(userId, attemptId) {
  const a = await loadOwned(attemptId, userId);
  assertOpen(a);
  if (isExpired(a)) {
    await finalizeById(userId, attemptId);
    throw new AppError('The exam time is over; it was submitted automatically', 410, 'EXAM_EXPIRED');
  }
  return a;
}

// Served while the exam runs: no answer, explanation, references, memory trick or audience percentage.
const publicQuestion = (q, section) => ({
  id: q.id, subjectId: q.subjectId, topic: q.topic, stem: q.stem, options: q.options, section, difficulty: q.difficulty ?? 1, passageId: q.passageId || null,
});
const passageView = (p) => ({ id: p.id, title: p.title, section: p.section, text: p.text, source: p.source || '' });
const paletteStatus = (s) => (s.chosenIndex !== null && s.markedForReview ? 'answeredMarked' : s.markedForReview ? 'marked' : s.chosenIndex !== null ? 'answered' : 'unanswered');

async function getQuestions(userId, attemptId) {
  const a = await openAttempt(userId, attemptId);
  const c = await snap();
  const byId = new Map(c.questions.map((q) => [q.id, q]));
  const given = new Map((await examRepo.listAnswers(a.id)).map((x) => [x.questionId, x]));
  const questions = [];
  for (const s of a.sections) {
    for (const id of s.questionIds) {
      const q = byId.get(id);
      if (!q) continue;
      const st = answerState(given.get(id));
      questions.push({ ...publicQuestion(q, s.name), ...st, status: paletteStatus(st) });
    }
  }
  const passageIds = new Set(questions.map((q) => q.passageId).filter(Boolean));
  // Passages are sent once and questions point at them by passageId (the same one-column structure the Flutter app uses).
  const passages = c.passages.filter((p) => passageIds.has(p.id)).map(passageView);
  return { attempt: attemptView(a, [...given.values()]), sections: a.sections.map((s) => ({ name: s.name, questionIds: s.questionIds })), questions, passages };
}

async function getQuestion(userId, attemptId, questionId) {
  const a = await openAttempt(userId, attemptId);
  const section = a.sections.find((s) => s.questionIds.includes(questionId));
  if (!section) throw new AppError('This question is not part of the exam attempt', 404, 'NOT_FOUND');
  const c = await snap();
  const q = c.questions.find((x) => x.id === questionId);
  if (!q) throw new AppError('Question is no longer available', 410, 'QUESTION_UNAVAILABLE');
  const given = (await examRepo.listAnswers(a.id)).find((x) => x.questionId === questionId);
  const st = answerState(given);
  const passage = q.passageId ? c.passages.find((p) => p.id === q.passageId) : null;
  return { ...publicQuestion(q, section.name), ...st, status: paletteStatus(st), passage: passage ? passageView(passage) : null };
}

// ---- Saving answers ---------------------------------------------------------------------------------
/**
 * Saves or changes answers until the attempt is submitted. Correctness is never revealed here.
 * `items`: [{ questionId, chosenIndex?: number|null, markedForReview?: boolean }]. All-or-nothing, under a row lock
 * so a save can never interleave with the final submit.
 */
async function saveAnswers(userId, attemptId, items) {
  const c = await snap();
  const byId = new Map(c.questions.map((q) => [q.id, q]));
  const out = await db.transaction(async (tx) => {
    const a = await loadOwned(attemptId, userId, tx, true);
    assertOpen(a);
    if (isExpired(a)) {
      await grade(tx, userId, a, c, { timedOut: true, automatic: true }); // commit the automatic submission, then report it below
      return { expired: true };
    }
    const inAttempt = new Set(allIds(a));
    for (const it of items) {
      if (!inAttempt.has(it.questionId)) throw new AppError(`Question is not part of this exam: ${it.questionId}`, 400, 'QUESTION_NOT_IN_EXAM');
      const q = byId.get(it.questionId);
      if (typeof it.chosenIndex === 'number' && (!q || it.chosenIndex >= q.options.length)) {
        throw new AppError('Option index out of range', 400, 'VALIDATION_ERROR', [{ field: 'chosenIndex', message: `Must be 0-${(q ? q.options.length : 1) - 1}` }]);
      }
    }
    for (const it of items) {
      await examRepo.upsertAnswer(tx, a.id, it.questionId, {
        chosenIndex: it.chosenIndex, marked: it.markedForReview, setChoice: 'chosenIndex' in it, setMarked: 'markedForReview' in it,
      });
    }
    return { attempt: a, answers: await examRepo.listAnswers(a.id, tx) };
  });
  if (out.expired) throw new AppError('The exam time is over; it was submitted automatically', 410, 'EXAM_EXPIRED');
  const given = new Map(out.answers.map((x) => [x.questionId, x]));
  return {
    saved: items.map((it) => ({ questionId: it.questionId, ...answerState(given.get(it.questionId)) })),
    attempt: attemptView(out.attempt, out.answers),
  };
}

// ---- Evaluation -------------------------------------------------------------------------------------
/**
 * Pure scoring. score = correct x correctMarks - wrong x negativeMarks (negative marking comes from the exam's own
 * rules, snapshotted at start). Unanswered, and questions deleted since the exam started, score nothing.
 */
function evaluate(a, byId, answers) {
  const given = new Map(answers.map((x) => [x.questionId, x]));
  const sectionScores = []; // an array: the order of sections must survive storage as jsonb
  const verdicts = new Map();
  let correct = 0, wrong = 0, skipped = 0;
  for (const s of a.sections) {
    let c = 0, w = 0, k = 0;
    for (const id of s.questionIds) {
      const q = byId.get(id);
      const g = given.get(id);
      if (!q || !g || g.chosenIndex === null || g.chosenIndex === undefined) { k++; continue; }
      const ok = g.chosenIndex === q.answer; // decided here, never by the client
      verdicts.set(id, ok);
      if (ok) c++; else w++;
    }
    const score = round(c * a.correctMarks - w * a.negativeMarks);
    sectionScores.push({ name: s.name, correct: c, wrong: w, skipped: k, score, max: round(s.questionIds.length * a.correctMarks) });
    correct += c; wrong += w; skipped += k;
  }
  const score = round(correct * a.correctMarks - wrong * a.negativeMarks);
  return { correct, wrong, skipped, score, maxScore: round(a.totalQuestions * a.correctMarks), sectionScores, verdicts };
}

/** Grades an attempt inside the caller's transaction (the attempt row must be locked). Idempotent per attempt. */
// `automatic`: the server graded it because the deadline passed and nobody submitted (an abandoned attempt): no reward.
async function grade(tx, userId, a, c, { timedOut, automatic = false }) {
  const byId = new Map(c.questions.map((q) => [q.id, q]));
  const answers = await examRepo.listAnswers(a.id, tx);
  const r = evaluate(a, byId, answers);
  const now = new Date();
  const end = timedOut ? new Date(a.expiresAt) : now;
  const timeTakenSeconds = Math.max(0, Math.round((Math.min(end, now) - new Date(a.startedAt)) / 1000));
  for (const [qid, ok] of r.verdicts) await examRepo.setAnswerCorrectness(tx, a.id, qid, ok);
  await stats.getStats(userId, tx, true); // lock the user's counters for the reward below
  await examRepo.submitAttempt(tx, a.id, { ...r, timedOut, timeTakenSeconds });
  // Phase 3 reward service and ledger. Pays nothing unless rewards AND the exam amounts are configured.
  await rewards.grantExam(tx, userId, a.id, rewards.calculateExam({ answered: r.correct + r.wrong, score: r.score, maxScore: r.maxScore, timedOut: automatic }));
  await achievements.evaluate(tx, userId); // idempotent: an achievement unlocks (and pays, if configured) only once
  return r;
}

async function submit(userId, attemptId) {
  const c = await snap();
  const out = await db.transaction(async (tx) => {
    const a = await loadOwned(attemptId, userId, tx, true); // row lock: concurrent submits run one after the other
    if (a.status === 'submitted') return { fresh: false };
    await grade(tx, userId, a, c, { timedOut: isExpired(a) });
    return { fresh: true };
  });
  return { ...(await buildResult(userId, await loadOwned(attemptId, userId), { review: true, c })), alreadySubmitted: !out.fresh };
}

const accuracyOf = (correct, wrong) => (correct + wrong ? round(correct / (correct + wrong)) : 0);
const pct = (score, max) => (max ? round((score / max) * 100, 2) : 0);

async function comparison(userId, a) {
  const history = (await examRepo.listSubmitted(userId, { examId: a.examId })).filter((x) => x.id !== a.id && new Date(x.submittedAt) <= new Date(a.submittedAt));
  const brief = (x) => ({ attemptId: x.id, submittedAt: x.submittedAt, score: x.score, maxScore: x.maxScore, percentage: pct(x.score, x.maxScore) });
  const prev = history[0] || null; // newest first
  const best = history.reduce((m, x) => (!m || pct(x.score, x.maxScore) > pct(m.score, m.maxScore) ? x : m), null);
  const here = pct(a.score, a.maxScore);
  return {
    attemptNumber: history.length + 1,
    previous: prev ? { ...brief(prev), scoreDelta: round(a.score - prev.score), percentageDelta: round(here - pct(prev.score, prev.maxScore), 2) } : null,
    bestPrevious: best ? { ...brief(best), percentageDelta: round(here - pct(best.score, best.maxScore), 2) } : null,
  };
}

async function buildResult(userId, a, { review = true, c } = {}) {
  c = c || (await snap());
  const byId = new Map(c.questions.map((q) => [q.id, q]));
  const answers = await examRepo.listAnswers(a.id);
  const given = new Map(answers.map((x) => [x.questionId, x]));
  const earned = await stats.sourceRewards(userId, 'exam_attempt', a.id);
  const out = {
    attemptId: a.id, examId: a.examId, kind: a.kind, title: a.title, status: a.status, submittedAt: a.submittedAt, timedOut: a.timedOut,
    timeTakenSeconds: a.timeTakenSeconds, durationMin: a.durationMin, rules: { correctMarks: a.correctMarks, negativeMarks: a.negativeMarks },
    total: a.totalQuestions, correct: a.correct, wrong: a.wrong, skipped: a.skipped, score: a.score, maxScore: a.maxScore,
    percentage: pct(a.score, a.maxScore), accuracy: accuracyOf(a.correct, a.wrong),
    sectionScores: (a.sectionScores || []).map((s) => ({ ...s, percentage: pct(s.score, s.max), accuracy: accuracyOf(s.correct, s.wrong) })),
    rewards: { enabled: config.rewards.enabled, xp: earned.xp, coins: earned.coins },
    comparison: await comparison(userId, a),
  };
  if (review) {
    const passageIds = new Set();
    out.review = a.sections.flatMap((s) => s.questionIds.map((id) => {
      const q = byId.get(id);
      const g = given.get(id);
      if (!q) return { questionId: id, section: s.name, available: false };
      if (q.passageId) passageIds.add(q.passageId);
      return {
        questionId: id, section: s.name, stem: q.stem, options: q.options, passageId: q.passageId || null,
        chosenIndex: g && g.chosenIndex !== null ? g.chosenIndex : null, markedForReview: g ? g.marked : false, correct: g && g.isCorrect !== null ? g.isCorrect : null,
        correctIndex: q.answer, explanation: q.explanation, refs: q.refs || [], memoryTrick: q.memoryTrick || null,
      };
    }));
    out.passages = c.passages.filter((p) => passageIds.has(p.id)).map(passageView);
  }
  return out;
}

async function getResult(userId, attemptId, { review = true } = {}) {
  let a = await loadOwned(attemptId, userId);
  if (isExpired(a)) a = await finalizeById(userId, attemptId); // time ran out: grade what was saved
  if (a.status !== 'submitted') throw new AppError('The exam has not been submitted yet', 409, 'EXAM_NOT_SUBMITTED'); // answers stay hidden until then
  return buildResult(userId, a, { review });
}

// ---- History and analytics ----------------------------------------------------------------------------
const listItem = (a) => ({
  attemptId: a.id, examId: a.examId, kind: a.kind, title: a.title, status: a.status, startedAt: a.startedAt, submittedAt: a.submittedAt,
  timedOut: a.timedOut, correct: a.correct, wrong: a.wrong, skipped: a.skipped, score: a.score, maxScore: a.maxScore,
  percentage: a.status === 'submitted' ? pct(a.score, a.maxScore) : null, timeTakenSeconds: a.timeTakenSeconds,
});

async function history(userId, f) {
  const { total, items } = await examRepo.listAttempts(userId, { ...f, offset: (f.page - 1) * f.limit });
  return { items: items.map(listItem), meta: { page: f.page, limit: f.limit, total, totalPages: Math.max(1, Math.ceil(total / f.limit)) } };
}

async function examStats(userId, f) {
  const rows = await examRepo.listSubmitted(userId, { ...f, withSectionScores: true }); // newest first
  const sum = (arr, fn) => arr.reduce((t, x) => t + fn(x), 0);
  const agg = (arr) => {
    const percentages = arr.map((x) => pct(x.score, x.maxScore));
    const correct = sum(arr, (x) => x.correct), wrong = sum(arr, (x) => x.wrong);
    return {
      attempts: arr.length,
      bestScore: arr.length ? Math.max(...arr.map((x) => x.score)) : null,
      bestPercentage: arr.length ? Math.max(...percentages) : null,
      averageScore: arr.length ? round(sum(arr, (x) => x.score) / arr.length) : null,
      averagePercentage: arr.length ? round(sum(percentages, (x) => x) / arr.length, 2) : null,
      accuracy: accuracyOf(correct, wrong), correct, wrong, skipped: sum(arr, (x) => x.skipped),
      averageTimeSeconds: arr.length ? Math.round(sum(arr, (x) => x.timeTakenSeconds || 0) / arr.length) : null,
    };
  };
  const group = (key) => {
    const m = new Map();
    for (const r of rows) m.set(r[key], [...(m.get(r[key]) || []), r]);
    return m;
  };
  const sections = new Map();
  for (const r of rows) {
    for (const s of r.sectionScores || []) {
      const name = s.name;
      const t = sections.get(name) || { name, attempts: 0, correct: 0, wrong: 0, skipped: 0, score: 0, max: 0 };
      t.attempts++; t.correct += s.correct; t.wrong += s.wrong; t.skipped += s.skipped; t.score = round(t.score + s.score); t.max = round(t.max + s.max);
      sections.set(name, t);
    }
  }
  return {
    overall: agg(rows),
    byKind: [...group('kind')].map(([kind, arr]) => ({ kind, ...agg(arr) })),
    byExam: [...group('examId')].map(([examId, arr]) => ({ examId, title: arr[0].title, ...agg(arr), latest: { attemptId: arr[0].id, percentage: pct(arr[0].score, arr[0].maxScore), submittedAt: arr[0].submittedAt } })),
    sections: [...sections.values()].map((t) => ({ ...t, accuracy: accuracyOf(t.correct, t.wrong), percentage: pct(t.score, t.max) })),
    timeline: rows.slice(0, 20).reverse().map((x) => ({ attemptId: x.id, examId: x.examId, submittedAt: x.submittedAt, percentage: pct(x.score, x.maxScore) })),
  };
}

module.exports = { listExams, listKinds, getExam, startAttempt, getAttempt, getQuestions, getQuestion, saveAnswers, submit, getResult, history, examStats, evaluate, rulesOf, categoryOf };
