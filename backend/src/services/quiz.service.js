const db = require('../config/database');
const quizRepo = require('../repositories/quiz.repository');
const stats = require('../repositories/stats.repository');
const { contentRepository } = require('../repositories');
const rewards = require('./rewards.service');
const streaks = require('./streak.service');
const achievements = require('./achievement.service');
const config = require('../config/env');
const AppError = require('../utils/AppError');
const { localDay } = require('../utils/time');
const passmark = require('../utils/passmark');
const crypto = require('node:crypto');

const snap = () => contentRepository.getSnapshot();

// ---- Question projections -------------------------------------------------------------------
// Served before an answer: no answer, explanation, refs, memory trick or audience percentage.
const publicQuestion = (q, passages) => {
  const passage = q.passageId ? passages.get(q.passageId) : null;
  return {
    id: q.id, subjectId: q.subjectId, topic: q.topic, stem: q.stem, options: q.options, section: q.section || '',
    difficulty: q.difficulty ?? 1, passageId: q.passageId || null,
    passage: passage ? { id: passage.id, title: passage.title, section: passage.section, text: passage.text, source: passage.source } : null,
  };
};
// Served only after the answer is locked in (or the session is completed).
const feedback = (q) => ({ correctIndex: q.answer, explanation: q.explanation, refs: q.refs || [], memoryTrick: q.memoryTrick || null });

// ---- Daily quiz (same rule as the Flutter app's pickDailyQuiz) ---------------------------------
function pickDailyQuiz(list, today) {
  let exact, fallback, past;
  for (const d of list) {
    if (!d.date) fallback = fallback || d;
    else if (d.date === today) exact = exact || d;
    else if (d.date < today && (!past || d.date > past.date)) past = d;
  }
  return exact || fallback || past || null;
}

async function getDailyQuiz(userId) {
  const c = await snap();
  const today = localDay();
  const dq = pickDailyQuiz(c.dailyQuizzes, today);
  if (!dq) throw new AppError('No daily quiz is published', 404, 'NOT_FOUND');
  const ids = new Set(c.questions.map((q) => q.id));
  return {
    id: dq.id, title: dq.title, chip: dq.chip, minutes: dq.minutes, xp: dq.xp, date: today,
    questionCount: dq.questionIds.filter((i) => ids.has(i)).length,
    completedToday: await quizRepo.hasCompletedKindOnDay(userId, 'daily', today),
  };
}

// ---- Starting a session ------------------------------------------------------------------------
function sample(list, n) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
}

async function resolveQuestions(body, c) {
  const notFound = (what, id) => new AppError(`${what} not found: ${id}`, 404, 'NOT_FOUND');
  let ids, refId;
  if (body.kind === 'daily') {
    const dq = pickDailyQuiz(c.dailyQuizzes, localDay());
    if (!dq) throw new AppError('No daily quiz is published', 404, 'NOT_FOUND');
    ids = dq.questionIds; refId = dq.id;
  } else if (body.kind === 'lesson') {
    const lesson = c.chapters.flatMap((ch) => ch.lessons).find((l) => l.id === body.lessonId);
    if (!lesson) throw notFound('Lesson', body.lessonId);
    ids = lesson.questionIds; refId = lesson.id;
  } else if (body.kind === 'judgment') {
    const j = c.judgments.find((x) => x.id === body.judgmentId);
    if (!j) throw notFound('Judgment', body.judgmentId);
    ids = j.questionIds || []; refId = j.id;
  } else {
    if (!c.subjects.some((s) => s.id === body.subjectId)) throw notFound('Subject', body.subjectId);
    // The app may name the exact questions it is showing (practice, review, mixed sets); otherwise a random sample.
    if (body.questionIds) { ids = body.questionIds.slice(0, config.quiz.maxSubjectQuestions); refId = body.subjectId; }
    else {
      const pool = c.questions.filter((q) => q.subjectId === body.subjectId).map((q) => q.id);
      ids = sample(pool, Math.min(body.count || 10, config.quiz.maxSubjectQuestions)); refId = body.subjectId;
    }
  }
  const known = new Set(c.questions.map((q) => q.id));
  ids = [...new Set(ids)].filter((i) => known.has(i));
  if (!ids.length) throw new AppError('No questions are available for this quiz', 422, 'NO_QUESTIONS_AVAILABLE');
  return { ids, refId };
}

async function freeLimitInfo(userId, isPro) {
  const limit = config.limits.freeDailySessionLimit;
  if (isPro || limit === null) return { limit: null, used: null, remaining: null, isPro, enforced: false };
  const used = await quizRepo.countStartedOnDay(userId, localDay(), config.app.timezone, config.limits.exemptKinds);
  return { limit, used, remaining: Math.max(0, limit - used), isPro, enforced: true };
}

const sessionView = (s, answered = 0) => ({
  id: s.id, kind: s.kind, refId: s.refId, status: s.status, total: s.total, answered,
  startedAt: s.startedAt, expiresAt: s.expiresAt, completedAt: s.completedAt,
});

async function startSession(user, body) {
  const c = await snap();
  if (!config.limits.exemptKinds.includes(body.kind)) {
    const info = await freeLimitInfo(user.id, user.isPro);
    if (info.enforced && info.remaining <= 0) throw new AppError('Free quiz limit for today reached', 403, 'FREE_LIMIT_REACHED', { limit: info.limit });
  }
  const { ids, refId } = await resolveQuestions(body, c);
  const s = await quizRepo.createSession(user.id, { kind: body.kind, refId, questionIds: ids, ttlMinutes: config.quiz.sessionTtlMinutes });
  return sessionView(s);
}

// ---- Session access ----------------------------------------------------------------------------
async function loadOwned(sessionId, userId, q = db, lock = false) {
  const s = await quizRepo.findSession(sessionId, userId, q, lock);
  if (!s) throw new AppError(`Quiz session not found: ${sessionId}`, 404, 'NOT_FOUND'); // also hides other users' sessions
  return s;
}

/** Throws unless the session can still accept answers. Lazily marks an overdue session as expired. */
async function assertActive(s, q = db) {
  if (s.status === 'active' && new Date(s.expiresAt) <= new Date()) {
    await quizRepo.markStatus(s.id, 'expired', q);
    throw new AppError('Quiz session has expired', 410, 'SESSION_EXPIRED');
  }
  if (s.status === 'expired') throw new AppError('Quiz session has expired', 410, 'SESSION_EXPIRED');
  if (s.status !== 'active') throw new AppError(`Quiz session is ${s.status}`, 409, 'SESSION_NOT_ACTIVE');
}

async function getSession(userId, sessionId) {
  const s = await loadOwned(sessionId, userId);
  return sessionView(s, (await quizRepo.listAnswers(s.id)).length);
}

async function getQuestions(userId, sessionId) {
  const s = await loadOwned(sessionId, userId);
  await assertActive(s);
  const c = await snap();
  const byId = new Map(c.questions.map((q) => [q.id, q]));
  const passages = new Map(c.passages.map((p) => [p.id, p]));
  const answered = new Set((await quizRepo.listAnswers(s.id)).map((a) => a.questionId));
  return {
    session: sessionView(s, answered.size),
    questions: s.questionIds.filter((id) => byId.has(id)).map((id) => ({ ...publicQuestion(byId.get(id), passages), answered: answered.has(id) })),
  };
}

// ---- Answering ---------------------------------------------------------------------------------
async function submitAnswer(userId, sessionId, { questionId, chosenIndex }) {
  const s = await loadOwned(sessionId, userId);
  await assertActive(s);
  if (!s.questionIds.includes(questionId)) throw new AppError('This question is not part of the quiz session', 400, 'QUESTION_NOT_IN_SESSION');
  const q = (await snap()).questions.find((x) => x.id === questionId);
  if (!q) throw new AppError('Question is no longer available', 410, 'QUESTION_UNAVAILABLE');
  if (chosenIndex >= q.options.length) throw new AppError('Option index out of range', 400, 'VALIDATION_ERROR', [{ field: 'chosenIndex', message: `Must be 0-${q.options.length - 1}` }]);
  if ((await quizRepo.hiddenOptions(s.id, questionId)).includes(chosenIndex)) throw new AppError('This option was removed by 50-50', 400, 'OPTION_ELIMINATED');
  const isCorrect = chosenIndex === q.answer; // decided here, never by the client
  const inserted = await quizRepo.insertAnswer(s.id, { questionId, chosenIndex, isCorrect });
  if (!inserted) throw new AppError('This question was already answered', 409, 'ALREADY_ANSWERED');
  return { questionId, chosenIndex, correct: isCorrect, ...feedback(q) };
}

// ---- Lifelines ---------------------------------------------------------------------------------
// 50-50 hides two WRONG options; Poll shows how other learners really answered. Neither response contains the correct
// answer, and neither is allowed once the question is answered. A lifeline is only recorded (spent) when it succeeded.
async function lifelinePrelude(tx, userId, sessionId, questionId, kind) {
  const s = await loadOwned(sessionId, userId, tx, true); // row lock: two parallel calls cannot both pass the limit
  await assertActive(s, tx);
  if (!s.questionIds.includes(questionId)) throw new AppError('This question is not part of the quiz session', 400, 'QUESTION_NOT_IN_SESSION');
  const q = (await snap()).questions.find((x) => x.id === questionId);
  if (!q) throw new AppError('Question is no longer available', 410, 'QUESTION_UNAVAILABLE');
  const earlier = await quizRepo.findLifeline(s.id, questionId, kind, tx);
  if ((await quizRepo.listAnswers(s.id, tx)).some((a) => a.questionId === questionId)) throw new AppError('This question was already answered', 409, 'ALREADY_ANSWERED');
  return { s, q, earlier };
}
const spendCheck = async (tx, s, kind) => {
  if ((await quizRepo.countLifelines(s.id, kind, tx)) >= config.quiz.lifelineLimit) throw new AppError('No uses of this lifeline are left in this quiz', 409, 'LIFELINE_LIMIT_REACHED', { limit: config.quiz.lifelineLimit });
};
const usesLeft = async (tx, s, kind) => Math.max(0, config.quiz.lifelineLimit - (await quizRepo.countLifelines(s.id, kind, tx)));

async function useFiftyFifty(userId, sessionId, { questionId }) {
  return db.transaction(async (tx) => {
    const { s, q, earlier } = await lifelinePrelude(tx, userId, sessionId, questionId, 'fifty_fifty');
    if (earlier) return { questionId, hiddenIndexes: earlier.hiddenIndexes, usesLeft: await usesLeft(tx, s, 'fifty_fifty'), repeated: true }; // a retry: same answer, not spent again
    if (q.options.length < 4) throw new AppError('50-50 needs a question with at least four options', 422, 'LIFELINE_NOT_AVAILABLE');
    await spendCheck(tx, s, 'fifty_fifty');
    const wrong = q.options.map((_, i) => i).filter((i) => i !== q.answer);
    for (let i = wrong.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [wrong[i], wrong[j]] = [wrong[j], wrong[i]]; }
    const hiddenIndexes = wrong.slice(0, 2).sort((a, b) => a - b);
    await quizRepo.insertLifeline(s.id, questionId, 'fifty_fifty', { hiddenIndexes }, tx);
    return { questionId, hiddenIndexes, usesLeft: await usesLeft(tx, s, 'fifty_fifty'), repeated: false };
  });
}

/** Largest-remainder rounding so the shown percentages add up to exactly 100. */
function toPercentages(votes, total) {
  const exact = votes.map((v) => (100 * v) / total);
  const out = exact.map(Math.floor);
  let left = 100 - out.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => [e - Math.floor(e), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; left > 0; k++, left--) out[order[k % order.length][1]] += 1;
  return out;
}

async function usePoll(userId, sessionId, { questionId }) {
  return db.transaction(async (tx) => {
    const { s, q, earlier } = await lifelinePrelude(tx, userId, sessionId, questionId, 'poll');
    if (earlier) return { questionId, available: true, percentages: earlier.percentages, sampleSize: earlier.sampleSize, usesLeft: await usesLeft(tx, s, 'poll'), repeated: true };
    await spendCheck(tx, s, 'poll');
    const { voters, votes } = await quizRepo.pollVotes(questionId, userId, q.options.length, tx);
    if (voters < config.quiz.pollMinVotes) {
      // Not spent: nothing is recorded (the transaction ends with no insert). The sample size says how far away it is.
      throw new AppError('Not enough real votes yet for a poll on this question', 409, 'NOT_ENOUGH_VOTES', { minVotes: config.quiz.pollMinVotes, sampleSize: voters });
    }

    const percentages = toPercentages(votes, voters);
    await quizRepo.insertLifeline(s.id, questionId, 'poll', { percentages, sampleSize: voters }, tx);
    return { questionId, available: true, percentages, sampleSize: voters, usesLeft: await usesLeft(tx, s, 'poll'), repeated: false };
  });
}

// ---- Completing --------------------------------------------------------------------------------
const accuracyOf = (correct, total) => (total ? Number((correct / total).toFixed(3)) : 0);

function lessonPass(s) {
  const percent = config.quiz.lessonPassPercent;
  const marks = passmark.totalMarks(s.total);
  return { percent, totalMarks: marks, marks: s.status === 'completed' ? s.score : null, requiredMarks: passmark.requiredMarks(marks, percent), passed: s.status === 'completed' && passmark.isPassed(s.score, marks, percent) };
}

async function buildResult(userId, s, { withReview = true } = {}) {
  const c = await snap();
  const byId = new Map(c.questions.map((q) => [q.id, q]));
  const answers = await quizRepo.listAnswers(s.id);
  const given = new Map(answers.map((a) => [a.questionId, a]));
  const earned = await stats.sessionRewards(userId, s);
  const answered = answers.length;
  return {
    sessionId: s.id, kind: s.kind, refId: s.refId, status: s.status,
    score: s.score, maxScore: s.total, total: s.total, correct: s.correct, wrong: answered - s.correct, skipped: s.total - answered,
    accuracy: accuracyOf(s.correct, s.total), accuracyPercent: Math.round(accuracyOf(s.correct, s.total) * 100),
    timeTakenSeconds: s.timeTakenSeconds, completedAt: s.completedAt, localDay: s.localDay,
    rewards: { enabled: config.rewards.enabled, xp: earned.xp, coins: earned.coins },
    // Lesson quizzes only: whether the learner reached the pass mark, so the next level may open. Decided here from the server's own marking.
    pass: s.kind === 'lesson' ? lessonPass(s) : undefined,
    review: withReview ? s.questionIds.filter((id) => byId.has(id)).map((id) => {
      const q = byId.get(id);
      const a = given.get(id);
      return { questionId: id, stem: q.stem, options: q.options, chosenIndex: a ? a.chosenIndex : null, correct: a ? a.isCorrect : null, ...feedback(q) };
    }) : undefined,
  };
}

async function complete(userId, sessionId) {
  const outcome = await db.transaction(async (tx) => {
    const s = await loadOwned(sessionId, userId, tx, true); // row lock: concurrent calls run one after the other
    if (s.status === 'completed') return { session: s, fresh: false };
    if (s.status === 'expired' || (s.status === 'active' && new Date(s.expiresAt) <= new Date())) {
      await quizRepo.markStatus(s.id, 'expired', tx); // committed, then reported below (throwing here would roll it back)
      return { expired: true };
    }
    await assertActive(s, tx);
    const answers = await quizRepo.listAnswers(s.id, tx);
    if (!answers.length) throw new AppError('Answer at least one question before completing', 422, 'NO_ANSWERS_SUBMITTED');
    const correct = answers.filter((a) => a.isCorrect).length;
    const now = new Date();
    const day = localDay(now);
    const timeTakenSeconds = Math.max(0, Math.round((now - new Date(s.startedAt)) / 1000));
    await stats.getStats(userId, tx, true); // lock the user's counters for the rest of the transaction
    await quizRepo.completeSession(s.id, { correct, score: correct, timeTakenSeconds, localDay: day }, tx);
    await stats.addAnswerTotals(tx, userId, answers.length, correct);
    await rewards.grant(tx, userId, s, rewards.calculate(answers, s.kind), day);
    await streaks.recordActivity(tx, userId, { day, sessionId: s.id, kind: s.kind });
    const unlocked = await achievements.evaluate(tx, userId);
    return { session: await quizRepo.findSession(s.id, userId, tx), fresh: true, unlocked };
  });
  if (outcome.expired) throw new AppError('Quiz session has expired', 410, 'SESSION_EXPIRED');
  const result = await buildResult(userId, outcome.session);
  const st = await stats.getStats(userId);
  return { ...result, alreadyCompleted: !outcome.fresh, unlockedAchievements: outcome.unlocked || [], streak: { current: st.currentStreak, longest: st.longestStreak } };
}

async function getResult(userId, sessionId) {
  const s = await loadOwned(sessionId, userId);
  if (s.status !== 'completed') throw new AppError('Quiz session is not completed yet', 409, 'SESSION_NOT_COMPLETED');
  return buildResult(userId, s);
}

// ---- History and statistics --------------------------------------------------------------------
async function history(userId, { status, kind, page, limit }) {
  const { total, items } = await quizRepo.listSessions(userId, { status, kind, limit, offset: (page - 1) * limit });
  return {
    items: items.map((s) => ({ ...sessionView(s), correct: s.correct, score: s.score, accuracy: s.status === 'completed' ? accuracyOf(s.correct, s.total) : null, timeTakenSeconds: s.timeTakenSeconds })),
    meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

async function quizStats(user) {
  const s = await stats.getStats(user.id);
  return {
    xp: s.xpTotal, coins: s.coinsTotal, sessionsCompleted: s.sessionsCompleted, questionsAnswered: s.questionsAnswered,
    correctAnswers: s.correctAnswers, accuracy: accuracyOf(s.correctAnswers, s.questionsAnswered),
    streak: { current: s.currentStreak, longest: s.longestStreak, lastActivityDate: s.lastActivityDate },
    freeUsage: await freeLimitInfo(user.id, user.isPro),
    rewardsEnabled: config.rewards.enabled,
  };
}

const rewardHistory = async (userId, { kind, page, limit }) => {
  const { total, items } = await stats.listRewards(userId, { kind, limit, offset: (page - 1) * limit });
  return { items, meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
};

/**
 * The learner's Continue Learning progress, from what they have actually finished: every lesson attempted, its best score and
 * whether it was passed, and the ids that unlock the next lesson. Never changed by the Daily Quiz or its reset.
 */
async function learningProgress(userId) {
  const percent = config.quiz.lessonPassPercent;
  const lessons = await quizRepo.lessonProgress(userId, percent);
  return {
    passPercent: percent,
    completedLessonIds: lessons.filter((l) => l.passed).map((l) => l.lessonId),
    lessons,
  };
}

module.exports = { learningProgress, getDailyQuiz, startSession, getSession, getQuestions, submitAnswer, useFiftyFifty, usePoll, complete, getResult, history, quizStats, rewardHistory, pickDailyQuiz };
