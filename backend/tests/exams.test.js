const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { newUser } = require('./helpers/auth');
const app = require('../src/app');
const config = require('../src/config/env');
const { contentRepository } = require('../src/repositories');

let pg;
let bank;
let snapshot;
before(async () => {
  pg = await setupDatabase();
  snapshot = await contentRepository.getSnapshot();
  bank = new Map(snapshot.questions.map((q) => [q.id, q]));
});
after(async () => { await pg.close(); });

const call = (method, p, u, body) => {
  let r = request(app)[method](`/api/v1${p}`);
  if (u) r = r.set(u.headers);
  if (body !== undefined) r = r.send(body);
  return r;
};
const start = async (u, examId) => (await call('post', `/exams/${examId}/attempts`, u)).body.data;
const questionsOf = async (u, id) => (await call('get', `/exam-attempts/${id}/questions`, u)).body.data;
const rightIndex = (qid) => bank.get(qid).answer;
const wrongIndex = (qid) => (bank.get(qid).answer + 1) % bank.get(qid).options.length;
const pick = (u, id, qid, chosenIndex) => call('put', `/exam-attempts/${id}/answers/${qid}`, u, { chosenIndex });
const withConfig = async (patch, fn) => {
  const saved = {};
  for (const [section, values] of Object.entries(patch)) { saved[section] = { ...config[section] }; Object.assign(config[section], values); }
  try { await fn(); } finally { for (const [s, v] of Object.entries(saved)) Object.assign(config[s], v); }
};
const makePro = (u) => pg.query('update public.user_profiles set is_pro = true where user_id = $1', [u.id]);

// ---------------- catalogue (public) ----------------
test('catalogue lists every exam with its rules and never leaks answers or question ids', async () => {
  const r = await call('get', '/exams');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.meta.total, 6);
  const clat = r.body.data.find((e) => e.id === 'clat-4');
  assert.deepStrictEqual(
    [clat.kind, clat.durationMin, clat.correctMarks, clat.negativeMarks, clat.questionCount, clat.maxMarks, clat.category, clat.available],
    ['clat', 35, 1, 0.25, 27, 27, 'full-mock', true]);
  assert.strictEqual(clat.sections.length, 5);
  const text = JSON.stringify(r.body);
  for (const leak of ['"answer"', 'correctIndex', 'questionIds', 'explanation', '"stem"']) assert.ok(!text.includes(leak), `leaked ${leak}`);
});

test('filters: kind, category, availability, difficulty, search; sorting and pagination', async () => {
  const ids = async (qs) => (await call('get', `/exams?${qs}`)).body.data.map((e) => e.id);
  assert.deepStrictEqual((await ids('kind=aibe')).sort(), ['aibe-1', 'aibe-2']);
  assert.deepStrictEqual((await ids('kind=clat&category=sectional')).sort(), ['clat-eng', 'clat-legal']);
  assert.deepStrictEqual((await ids('availability=pro')).sort(), ['clat-eng', 'jud-1']);
  assert.deepStrictEqual((await ids('q=procedure')).sort(), ['aibe-2']);
  assert.ok((await ids('available=true')).length === 6);
  const byDuration = (await call('get', '/exams?sort=durationMin&order=desc')).body.data.map((e) => e.durationMin);
  assert.deepStrictEqual(byDuration, [...byDuration].sort((a, b) => b - a));
  const p = await call('get', '/exams?limit=2&page=2');
  assert.deepStrictEqual([p.body.data.length, p.body.meta.page, p.body.meta.totalPages], [2, 2, 3]);
  const diff = (await call('get', '/exams')).body.data.find((e) => e.difficulty);
  assert.ok((await ids(`difficulty=${diff.difficulty}`)).includes(diff.id));
  assert.strictEqual((await call('get', '/exams?kind=gmat')).status, 400);
});

test('exam kinds, details and 404', async () => {
  const kinds = (await call('get', '/exams/kinds')).body.data;
  assert.deepStrictEqual(kinds.map((k) => [k.kind, k.exams]).sort(), [['aibe', 2], ['clat', 3], ['judiciary', 1]]);
  const d = (await call('get', '/exams/aibe-1')).body.data;
  assert.ok(d.instructions.length > 0);
  assert.deepStrictEqual(d.sections.map((s) => s.name), ['Constitutional Law', 'Criminal Law (BNS)', 'Criminal Procedure (BNSS)', 'Evidence (BSA)', 'Contract and Torts']);
  assert.strictEqual((await call('get', '/exams/nope')).status, 404);
});

test('an exam without its own rules is listed as unavailable and cannot be started (rules are never invented)', async () => {
  const exam = snapshot.exams.find((e) => e.id === 'aibe-2');
  const saved = exam.durationMin;
  delete exam.durationMin;
  try {
    const d = (await call('get', '/exams/aibe-2')).body.data;
    assert.deepStrictEqual([d.available, d.unavailableReason, d.durationMin], [false, 'RULES_NOT_CONFIGURED', null]);
    const u = await newUser();
    const r = await call('post', '/exams/aibe-2/attempts', u);
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.body.error.code, 'EXAM_UNAVAILABLE');
    assert.strictEqual((await call('get', '/exams?available=false')).body.data.length, 1);
  } finally { exam.durationMin = saved; }
});

// ---------------- starting ----------------
test('authentication is required for attempts', async () => {
  assert.strictEqual((await call('post', '/exams/aibe-1/attempts')).status, 401);
  assert.strictEqual((await call('get', '/exam-attempts/11111111-1111-4111-8111-111111111111')).status, 401);
  assert.strictEqual((await call('get', '/me/exam-attempts')).status, 401);
});

test('start creates a unique attempt with the server clock; starting again resumes it', async () => {
  const u = await newUser();
  const r = await call('post', '/exams/aibe-1/attempts', u);
  assert.strictEqual(r.status, 201);
  const a = r.body.data;
  assert.deepStrictEqual([a.status, a.durationMin, a.counts.total, a.counts.answered, a.counts.unanswered], ['in_progress', 30, 25, 0, 25]);
  assert.ok(a.remainingSeconds > 1790 && a.remainingSeconds <= 1800);
  assert.strictEqual(r.body.meta.resumed, false);
  const again = await call('post', '/exams/aibe-1/attempts', u);
  assert.strictEqual(again.status, 200);
  assert.strictEqual(again.body.data.id, a.id);
  assert.strictEqual(again.body.meta.resumed, true);
  const other = await newUser();
  assert.notStrictEqual((await start(other, 'aibe-1')).id, a.id);
});

test('exams that are not free need a Pro account', async () => {
  const u = await newUser();
  const denied = await call('post', '/exams/jud-1/attempts', u);
  assert.strictEqual(denied.status, 403);
  assert.strictEqual(denied.body.error.code, 'PRO_REQUIRED');
  await call('get', '/me', u);
  await makePro(u);
  assert.strictEqual((await call('post', '/exams/jud-1/attempts', u)).status, 201);
});

// ---------------- questions ----------------
test('questions never carry answers, explanations or other hidden fields', async () => {
  const u = await newUser();
  const a = await start(u, 'aibe-1');
  const data = await questionsOf(u, a.id);
  assert.strictEqual(data.questions.length, 25);
  const text = JSON.stringify(data);
  for (const leak of ['"answer"', 'correctIndex', 'explanation', 'memoryTrick', 'chosenPct', '"refs"', '"isCorrect"']) assert.ok(!text.includes(leak), `leaked ${leak}`);
  assert.strictEqual(data.questions[0].section, 'Constitutional Law');
  assert.deepStrictEqual(data.sections.map((s) => s.questionIds.length), [8, 6, 4, 3, 4]);
  const single = await call('get', `/exam-attempts/${a.id}/questions/${data.questions[3].id}`, u);
  assert.strictEqual(single.status, 200);
  assert.ok(!JSON.stringify(single.body).includes('explanation'));
  assert.strictEqual((await call('get', `/exam-attempts/${a.id}/questions/c-l1`, u)).status, 404);
});

test('CLAT questions point at their passages (one passage list, questions link by passageId)', async () => {
  const u = await newUser();
  const a = await start(u, 'clat-legal');
  const data = await questionsOf(u, a.id);
  assert.strictEqual(data.questions.length, 9);
  const passageIds = new Set(data.passages.map((p) => p.id));
  assert.ok(passageIds.size >= 1);
  const linked = data.questions.filter((q) => q.passageId);
  assert.ok(linked.length > 0);
  for (const q of linked) assert.ok(passageIds.has(q.passageId), `${q.id} -> ${q.passageId}`);
  for (const q of data.questions) assert.strictEqual(q.section, 'Legal Reasoning');
  for (const p of data.passages) assert.ok(p.text.length > 50);
  const one = (await call('get', `/exam-attempts/${a.id}/questions/${linked[0].id}`, u)).body.data;
  assert.strictEqual(one.passage.id, linked[0].passageId);
  // the structure matches the stored bank
  for (const q of linked) assert.strictEqual(bank.get(q.id).passageId, q.passageId);
});

// ---------------- saving answers ----------------
test('answers can be saved, changed, cleared and marked; nothing reveals correctness', async () => {
  const u = await newUser();
  const a = await start(u, 'aibe-1');
  const [q1, q2, q3] = (await questionsOf(u, a.id)).questions;
  let r = await pick(u, a.id, q1.id, wrongIndex(q1.id));
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual([r.body.data.chosenIndex, r.body.data.markedForReview, r.body.data.attempt.counts.answered], [wrongIndex(q1.id), false, 1]);
  assert.ok(!JSON.stringify(r.body).match(/isCorrect|"correct"|correctIndex|explanation/), 'no correctness in save responses');
  r = await pick(u, a.id, q1.id, rightIndex(q1.id)); // change of mind
  assert.strictEqual(r.body.data.chosenIndex, rightIndex(q1.id));
  r = await call('put', `/exam-attempts/${a.id}/answers/${q2.id}`, u, { markedForReview: true });
  assert.deepStrictEqual([r.body.data.chosenIndex, r.body.data.markedForReview], [null, true]);
  await pick(u, a.id, q2.id, 1);
  r = await call('put', `/exam-attempts/${a.id}/answers/${q2.id}`, u, { chosenIndex: null }); // clear keeps the mark
  assert.deepStrictEqual([r.body.data.chosenIndex, r.body.data.markedForReview], [null, true]);
  r = await call('put', `/exam-attempts/${a.id}/answers`, u, { answers: [{ questionId: q3.id, chosenIndex: 0, markedForReview: true }, { questionId: q1.id, markedForReview: true }] });
  assert.strictEqual(r.status, 200);
  const state = await questionsOf(u, a.id);
  const by = Object.fromEntries(state.questions.map((q) => [q.id, q.status]));
  assert.deepStrictEqual([by[q1.id], by[q2.id], by[q3.id]], ['answeredMarked', 'marked', 'answeredMarked']);
  assert.deepStrictEqual(state.attempt.counts, { total: 25, answered: 2, unanswered: 23, markedForReview: 3 });
});

test('invalid answers are rejected and change nothing', async () => {
  const u = await newUser();
  const a = await start(u, 'aibe-1');
  const [q1, q2] = (await questionsOf(u, a.id)).questions;
  assert.strictEqual((await pick(u, a.id, q1.id, 9)).status, 400); // out of range for this question
  assert.strictEqual((await pick(u, a.id, q1.id, -1)).status, 400);
  assert.strictEqual((await pick(u, a.id, q1.id, 'A')).status, 400);
  assert.strictEqual((await pick(u, a.id, 'c-l1', 0)).status, 400); // not part of this exam
  assert.strictEqual((await call('put', `/exam-attempts/${a.id}/answers/${q1.id}`, u, {})).status, 400);
  assert.strictEqual((await call('put', `/exam-attempts/${a.id}/answers/${q1.id}`, u, { chosenIndex: 0, isCorrect: true })).status, 400);
  assert.strictEqual((await call('put', `/exam-attempts/${a.id}/answers/${q1.id}`, u, { chosenIndex: 0, score: 100 })).status, 400);
  // a bulk request with one bad item saves none of it
  const bulk = await call('put', `/exam-attempts/${a.id}/answers`, u, { answers: [{ questionId: q1.id, chosenIndex: 0 }, { questionId: q2.id, chosenIndex: 99 }] });
  assert.strictEqual(bulk.status, 400);
  assert.strictEqual((await questionsOf(u, a.id)).attempt.counts.answered, 0);
  assert.strictEqual((await call('put', `/exam-attempts/${a.id}/answers`, u, { answers: [{ questionId: q1.id, chosenIndex: 0 }, { questionId: q1.id, chosenIndex: 1 }] })).status, 400);
  assert.strictEqual((await call('get', '/exam-attempts/not-a-uuid', u)).status, 400);
});

// ---------------- evaluation ----------------
test('CLAT evaluation applies the exam negative marking and reports sections', async () => {
  const u = await newUser();
  const a = await start(u, 'clat-4');
  const data = await questionsOf(u, a.id);
  const eng = data.questions.filter((q) => q.section === 'English Language');
  const legal = data.questions.filter((q) => q.section === 'Legal Reasoning');
  for (const q of eng.slice(0, 4)) await pick(u, a.id, q.id, rightIndex(q.id)); // 4 right
  for (const q of eng.slice(4, 5)) await pick(u, a.id, q.id, wrongIndex(q.id)); // 1 wrong
  for (const q of legal.slice(0, 2)) await pick(u, a.id, q.id, wrongIndex(q.id)); // 2 wrong
  const r = await call('post', `/exam-attempts/${a.id}/submit`, u);
  assert.strictEqual(r.status, 200);
  const x = r.body.data;
  assert.deepStrictEqual([x.correct, x.wrong, x.skipped, x.total], [4, 3, 20, 27]);
  assert.strictEqual(x.score, 3.25); // 4 x 1 - 3 x 0.25
  assert.strictEqual(x.maxScore, 27);
  assert.strictEqual(x.percentage, 12.04);
  assert.strictEqual(x.accuracy, 0.571);
  assert.strictEqual(x.timedOut, false);
  const secEng = x.sectionScores.find((s) => s.name === 'English Language');
  assert.deepStrictEqual([secEng.correct, secEng.wrong, secEng.skipped, secEng.score, secEng.max], [4, 1, 1, 3.75, 6]);
  const secLegal = x.sectionScores.find((s) => s.name === 'Legal Reasoning');
  assert.deepStrictEqual([secLegal.correct, secLegal.wrong, secLegal.score], [0, 2, -0.5]);
  assert.strictEqual(x.sectionScores.length, 5);
  assert.strictEqual(x.review.length, 27);
  const rv = x.review.find((q) => q.questionId === eng[0].id);
  assert.deepStrictEqual([rv.correct, rv.chosenIndex, rv.correctIndex], [true, rightIndex(eng[0].id), rightIndex(eng[0].id)]);
});

test('AIBE evaluation: no negative marking, subject-wise scores', async () => {
  const u = await newUser();
  const a = await start(u, 'aibe-1');
  const data = await questionsOf(u, a.id);
  const [first, ...rest] = data.questions;
  await pick(u, a.id, first.id, wrongIndex(first.id));
  for (const q of rest.slice(0, 5)) await pick(u, a.id, q.id, rightIndex(q.id));
  const x = (await call('post', `/exam-attempts/${a.id}/submit`, u)).body.data;
  assert.deepStrictEqual([x.correct, x.wrong, x.skipped, x.score, x.rules.negativeMarks], [5, 1, 19, 5, 0]);
  assert.strictEqual(x.sectionScores[0].name, 'Constitutional Law');
  assert.strictEqual(x.sectionScores.length, 5);
  assert.strictEqual(x.maxScore, 25);
});

test('the client cannot influence the score', async () => {
  const u = await newUser();
  const a = await start(u, 'aibe-1');
  const [q] = (await questionsOf(u, a.id)).questions;
  await pick(u, a.id, q.id, wrongIndex(q.id));
  const r = await call('post', `/exam-attempts/${a.id}/submit`, u);
  assert.strictEqual(r.body.data.correct, 0);
  // a body on submit is not accepted as a score source: it is simply ignored
  const again = await request(app).post(`/api/v1/exam-attempts/${a.id}/submit`).set(u.headers).send({ score: 25, correct: 25 });
  assert.strictEqual(again.body.data.correct, 0);
});

test('submit is final: duplicates return the same result, answers are locked, review opens only afterwards', async () => {
  const u = await newUser();
  const a = await start(u, 'aibe-1');
  const [q1, q2] = (await questionsOf(u, a.id)).questions;
  await pick(u, a.id, q1.id, rightIndex(q1.id));
  const early = await call('get', `/exam-attempts/${a.id}/result`, u);
  assert.strictEqual(early.status, 409);
  assert.strictEqual(early.body.error.code, 'EXAM_NOT_SUBMITTED');
  assert.ok(!JSON.stringify(early.body).includes('correctIndex'));
  const first = await call('post', `/exam-attempts/${a.id}/submit`, u);
  assert.strictEqual(first.body.data.alreadySubmitted, false);
  const second = await call('post', `/exam-attempts/${a.id}/submit`, u);
  assert.strictEqual(second.status, 200);
  assert.strictEqual(second.body.data.alreadySubmitted, true);
  assert.strictEqual(second.body.data.score, first.body.data.score);
  assert.strictEqual(second.body.data.submittedAt, first.body.data.submittedAt);
  const late = await pick(u, a.id, q2.id, 0);
  assert.strictEqual(late.status, 409);
  assert.strictEqual(late.body.error.code, 'EXAM_ALREADY_SUBMITTED');
  assert.strictEqual((await call('get', `/exam-attempts/${a.id}/questions`, u)).status, 409);
  const res = await call('get', `/exam-attempts/${a.id}/result`, u);
  assert.strictEqual(res.status, 200);
  assert.ok(res.body.data.review);
  assert.strictEqual((await call('get', `/exam-attempts/${a.id}/result?review=false`, u)).body.data.review, undefined);
  // the exam can be taken again after submission
  const retry = await call('post', '/exams/aibe-1/attempts', u);
  assert.strictEqual(retry.status, 201);
  assert.notStrictEqual(retry.body.data.id, a.id);
});

// ---------------- expiry ----------------
const expire = (id) => pg.query(`update public.exam_attempts set started_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' where id = $1`, [id]);

test('an expired attempt is graded automatically from the answers saved in time', async () => {
  const u = await newUser();
  const a = await start(u, 'aibe-1');
  const [q1, q2] = (await questionsOf(u, a.id)).questions;
  await pick(u, a.id, q1.id, rightIndex(q1.id));
  await pick(u, a.id, q2.id, wrongIndex(q2.id));
  await expire(a.id);
  const view = (await call('get', `/exam-attempts/${a.id}`, u)).body.data;
  assert.deepStrictEqual([view.status, view.remainingSeconds], ['submitted', 0]);
  const res = (await call('get', `/exam-attempts/${a.id}/result`, u)).body.data;
  assert.deepStrictEqual([res.timedOut, res.correct, res.wrong, res.score], [true, 1, 1, 1]);
  assert.strictEqual(res.timeTakenSeconds, 3600, 'time taken is capped at the deadline');
});

test('saving or fetching questions after the deadline fails with 410 and the attempt is submitted', async () => {
  const u = await newUser();
  const a = await start(u, 'aibe-1');
  const [q1] = (await questionsOf(u, a.id)).questions;
  await pick(u, a.id, q1.id, rightIndex(q1.id));
  await expire(a.id);
  const late = await pick(u, a.id, q1.id, wrongIndex(q1.id));
  assert.strictEqual(late.status, 410);
  assert.strictEqual(late.body.error.code, 'EXAM_EXPIRED');
  const res = (await call('get', `/exam-attempts/${a.id}/result`, u)).body.data;
  assert.deepStrictEqual([res.timedOut, res.correct], [true, 1], 'the late change was not applied');
  assert.strictEqual((await call('post', `/exam-attempts/${a.id}/submit`, u)).body.data.alreadySubmitted, true);
});

test('submitting after the deadline is accepted but flagged as timed out; a new attempt can then start', async () => {
  const u = await newUser();
  const a = await start(u, 'aibe-2');
  await expire(a.id);
  const r = await call('post', `/exam-attempts/${a.id}/submit`, u);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.data.timedOut, true);
  const next = await call('post', '/exams/aibe-2/attempts', u);
  assert.strictEqual(next.status, 201);
  assert.notStrictEqual(next.body.data.id, a.id);
  // starting over an overdue running attempt grades the old one first
  await expire(next.body.data.id);
  const third = await call('post', '/exams/aibe-2/attempts', u);
  assert.strictEqual(third.status, 201);
  const old = await call('get', `/exam-attempts/${next.body.data.id}/result`, u);
  assert.strictEqual(old.body.data.timedOut, true);
});

// ---------------- isolation ----------------
test("one learner cannot touch another's attempt", async () => {
  const owner = await newUser();
  const other = await newUser();
  const a = await start(owner, 'aibe-1');
  const [q1] = (await questionsOf(owner, a.id)).questions;
  const probes = [
    call('get', `/exam-attempts/${a.id}`, other),
    call('get', `/exam-attempts/${a.id}/questions`, other),
    call('get', `/exam-attempts/${a.id}/questions/${q1.id}`, other),
    pick(other, a.id, q1.id, 0),
    call('put', `/exam-attempts/${a.id}/answers`, other, { answers: [{ questionId: q1.id, chosenIndex: 0 }] }),
    call('post', `/exam-attempts/${a.id}/submit`, other),
    call('get', `/exam-attempts/${a.id}/result`, other),
  ];
  for (const r of await Promise.all(probes)) assert.strictEqual(r.status, 404);
  assert.strictEqual((await questionsOf(owner, a.id)).attempt.counts.answered, 0, 'nothing was changed');
  assert.strictEqual((await call('get', '/me/exam-attempts', other)).body.meta.total, 0);
});

// ---------------- history and analytics ----------------
async function take(u, examId, rightCount, wrongCount = 0) {
  const a = await start(u, examId);
  const qs = (await questionsOf(u, a.id)).questions;
  for (const q of qs.slice(0, rightCount)) await pick(u, a.id, q.id, rightIndex(q.id));
  for (const q of qs.slice(rightCount, rightCount + wrongCount)) await pick(u, a.id, q.id, wrongIndex(q.id));
  return (await call('post', `/exam-attempts/${a.id}/submit`, u)).body.data;
}

test('history, comparison with the previous attempt, best and average scores', async () => {
  const u = await newUser();
  const first = await take(u, 'aibe-1', 10, 5); // 10/25
  const second = await take(u, 'aibe-1', 15, 5); // 15/25
  const third = await take(u, 'aibe-1', 12, 0); // 12/25
  assert.strictEqual(first.comparison.attemptNumber, 1);
  assert.strictEqual(first.comparison.previous, null);
  assert.strictEqual(second.comparison.previous.attemptId, first.attemptId);
  assert.strictEqual(second.comparison.previous.scoreDelta, 5);
  assert.strictEqual(second.comparison.previous.percentageDelta, 20);
  assert.strictEqual(third.comparison.previous.attemptId, second.attemptId);
  assert.strictEqual(third.comparison.bestPrevious.attemptId, second.attemptId);
  assert.strictEqual(third.comparison.bestPrevious.percentageDelta, -12);
  assert.strictEqual(third.comparison.attemptNumber, 3);

  const list = (await call('get', '/me/exam-attempts?sort=submittedAt&order=desc', u)).body;
  assert.deepStrictEqual(list.data.map((x) => x.attemptId), [third.attemptId, second.attemptId, first.attemptId]);
  assert.strictEqual(list.meta.total, 3);
  assert.strictEqual((await call('get', '/me/exam-attempts?kind=clat', u)).body.meta.total, 0);
  assert.strictEqual((await call('get', '/me/exam-attempts?examId=aibe-1&status=submitted&limit=2', u)).body.data.length, 2);

  const s = (await call('get', '/me/exam-stats', u)).body.data;
  assert.deepStrictEqual([s.overall.attempts, s.overall.bestScore, s.overall.bestPercentage, s.overall.averageScore], [3, 15, 60, 12.333]);
  assert.strictEqual(s.overall.averagePercentage, 49.33);
  assert.strictEqual(s.overall.accuracy, 0.787); // 37 right / (37 + 10 wrong)
  assert.strictEqual(s.byExam.length, 1);
  assert.strictEqual(s.byExam[0].latest.attemptId, third.attemptId);
  assert.strictEqual(s.byKind[0].kind, 'aibe');
  const con = s.sections.find((x) => x.name === 'Constitutional Law');
  assert.strictEqual(con.attempts, 3);
  assert.strictEqual(s.timeline.length, 3);
  assert.strictEqual((await call('get', '/me/exam-stats?kind=clat', u)).body.data.overall.attempts, 0);
});

test('stats of a new learner are empty, and are never mixed with another learner', async () => {
  const fresh = await newUser();
  const s = (await call('get', '/me/exam-stats', fresh)).body.data;
  assert.deepStrictEqual([s.overall.attempts, s.overall.bestScore, s.overall.averageScore], [0, null, null]);
});

// ---------------- rewards ----------------
test('no exam reward is paid while REWARDS_ENABLED is off', async () => {
  const u = await newUser();
  const x = await take(u, 'aibe-1', 5);
  assert.deepStrictEqual(x.rewards, { enabled: false, xp: 0, coins: 0 });
});

test('approved schedule: completion 50 XP plus 10/20/30 by score band, exact boundaries, no coins', () => {
  const rewards = require('../src/services/rewards.service');
  const on = { enabled: true, exam: require('../src/config/env').rewards.exam };
  const xp = (score, extra = {}) => rewards.calculateExam({ answered: 5, score, maxScore: 100, timedOut: false, ...extra }, on).xp;
  assert.strictEqual(xp(0), 50, 'completion only');
  assert.strictEqual(xp(49.99), 50);
  assert.strictEqual(xp(50), 60, '50% starts the +10 band');
  assert.strictEqual(xp(69.99), 60);
  assert.strictEqual(xp(70), 70, '70% starts the +20 band');
  assert.strictEqual(xp(84.99), 70);
  assert.strictEqual(xp(85), 80, '85% starts the +30 band');
  assert.strictEqual(xp(100), 80);
  assert.strictEqual(xp(-12.5), 50, 'negative marking can push the score below zero: still only completion');
  assert.strictEqual(rewards.calculateExam({ answered: 5, score: 90, maxScore: 100 }, on).coins, 0, 'no coins');
  assert.strictEqual(xp(90, { timedOut: true }), 0, 'abandoned attempt graded by the server: nothing');
  assert.strictEqual(xp(90, { answered: 0 }), 0, 'nothing answered: nothing');
  assert.strictEqual(rewards.calculateExam({ answered: 5, score: 90, maxScore: 100 }, { enabled: false, exam: on.exam }).xp, 0);
});

test('a submitted exam pays once, as two ledger rows, and retries or concurrent submits change nothing', async () => {
  const u = await newUser();
  await withConfig({ rewards: { enabled: true } }, async () => {
    const a = await start(u, 'aibe-1');
    const qs = (await questionsOf(u, a.id)).questions;
    for (const q of qs.slice(0, 4)) await pick(u, a.id, q.id, rightIndex(q.id));
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => call('post', `/exam-attempts/${a.id}/submit`, u)));
    assert.ok(results.every((r) => r.status === 200));
    assert.strictEqual(results.filter((r) => r.body.data.alreadySubmitted === false).length, 1, 'graded exactly once');
    const data = results[0].body.data;
    const pctNow = (data.score / data.maxScore) * 100;
    const bonus = pctNow >= 85 ? 30 : pctNow >= 70 ? 20 : pctNow >= 50 ? 10 : 0;
    assert.deepStrictEqual([data.rewards.xp, data.rewards.coins], [50 + bonus, 0]);
    const ledger = await pg.query(`select kind, amount, reason, source_type from public.reward_transactions where user_id = $1 order by reason`, [u.id]);
    const expected = bonus ? [['xp', 50, 'exam_completion', 'exam_attempt'], ['xp', bonus, 'exam_score_bonus', 'exam_attempt']] : [['xp', 50, 'exam_completion', 'exam_attempt']];
    assert.deepStrictEqual(ledger.rows.map((r) => [r.kind, r.amount, r.reason, r.source_type]), expected);
    const st = await pg.query('select xp_total, coins_total from public.user_stats where user_id = $1', [u.id]);
    assert.deepStrictEqual([st.rows[0].xp_total, st.rows[0].coins_total], [50 + bonus, 0]);
    await call('post', `/exam-attempts/${a.id}/submit`, u); // later duplicate
    assert.strictEqual((await pg.query('select count(*)::int as n from public.reward_transactions where user_id = $1', [u.id])).rows[0].n, expected.length);
  });
});

test('an attempt the server had to grade after its deadline (abandoned) earns nothing, and a submit with no answers earns nothing', async () => {
  const u = await newUser();
  await withConfig({ rewards: { enabled: true } }, async () => {
    const empty = await start(u, 'aibe-1');
    const r1 = await call('post', `/exam-attempts/${empty.id}/submit`, u);
    assert.strictEqual(r1.status, 200);
    assert.strictEqual(r1.body.data.rewards.xp, 0, 'no answers, no reward');
    const ab = await start(u, 'aibe-1');
    const qs = (await questionsOf(u, ab.id)).questions;
    await pick(u, ab.id, qs[0].id, rightIndex(qs[0].id));
    await expire(ab.id);
    const res = await call('get', `/exam-attempts/${ab.id}/result`, u); // touching it makes the server grade it
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.data.rewards.xp, 0, 'abandoned: graded by the server, never submitted by the learner');
    assert.strictEqual((await pg.query('select count(*)::int n from public.reward_transactions where user_id = $1', [u.id])).rows[0].n, 0);
  });
});

// ---------------- concurrency ----------------
test('parallel starts create a single running attempt', async () => {
  const u = await newUser();
  const res = await Promise.all([1, 2, 3, 4].map(() => call('post', '/exams/aibe-2/attempts', u)));
  assert.ok(res.every((r) => r.status === 200 || r.status === 201));
  assert.strictEqual(new Set(res.map((r) => r.body.data.id)).size, 1);
  assert.strictEqual((await pg.query(`select count(*)::int as n from public.exam_attempts where user_id = $1`, [u.id])).rows[0].n, 1);
});

test('answers saved in parallel with the submit are either fully counted or rejected, never half-applied', async () => {
  const u = await newUser();
  const a = await start(u, 'aibe-1');
  const qs = (await questionsOf(u, a.id)).questions;
  const calls = [...qs.slice(0, 6).map((q) => pick(u, a.id, q.id, rightIndex(q.id))), call('post', `/exam-attempts/${a.id}/submit`, u)];
  const out = await Promise.all(calls);
  const submit = out[out.length - 1];
  assert.strictEqual(submit.status, 200);
  const stored = await pg.query(`select count(*)::int as n from public.exam_attempt_answers where attempt_id = $1 and chosen_index is not null`, [a.id]);
  const final = (await call('get', `/exam-attempts/${a.id}/result`, u)).body.data;
  assert.strictEqual(final.correct, stored.rows[0].n, 'the score matches exactly the answers that were stored');
  for (const r of out.slice(0, -1)) assert.ok([200, 409].includes(r.status));
});
