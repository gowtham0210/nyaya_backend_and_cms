const { contentRepository } = require('../repositories');
const AppError = require('../utils/AppError');
const { paginate, matches, sortBy } = require('../utils/query');

const notFound = (what, id) => new AppError(`${what} not found: ${id}`, 404, 'NOT_FOUND');
const snap = () => contentRepository.getSnapshot();

async function listGoals() {
  return (await snap()).goals;
}

// Per-user mastery/accuracy and unit complete/current are user state. They belong to the
// future progress API and are intentionally not returned here.
const subjectView = (s, questions) => ({ ...s, totalQuestions: questions.filter((q) => q.subjectId === s.id).length });

async function listSubjects({ goal }) {
  const c = await snap();
  const list = goal ? c.subjects.filter((s) => s.examRelevance.includes(goal)) : c.subjects;
  return list.map((s) => subjectView(s, c.questions));
}

async function getSubject(id) {
  const c = await snap();
  const s = c.subjects.find((x) => x.id === id);
  if (!s) throw notFound('Subject', id);
  return subjectView(s, c.questions);
}

const lessonView = ({ questionIds, ...rest }) => ({ ...rest, questionIds, questionCount: questionIds.length });
const chapterSummary = (ch) => ({ id: ch.id, subjectId: ch.subjectId, title: ch.title, part: ch.part, lessonCount: ch.lessons.length });

async function listChapters({ subjectId }) {
  const c = await snap();
  return c.chapters.filter((ch) => !subjectId || ch.subjectId === subjectId).map(chapterSummary);
}

async function getChapter(id) {
  const ch = (await snap()).chapters.find((x) => x.id === id);
  if (!ch) throw notFound('Chapter', id);
  return { ...chapterSummary(ch), lessons: ch.lessons.map(lessonView) };
}

async function getLesson(id) {
  for (const ch of (await snap()).chapters) {
    const l = ch.lessons.find((x) => x.id === id);
    if (l) return { ...lessonView(l), subjectId: ch.subjectId };
  }
  throw notFound('Lesson', id);
}

async function listFlashcards({ subjectId, q }, paging) {
  const c = await snap();
  const list = c.flashcards.filter((f) => (!subjectId || f.subjectId === subjectId) && (!q || matches(q, f.front, f.back, f.ref)));
  return paginate(list, paging);
}

const OLD_PREFIX = { ipc: 'IPC', crpc: 'CrPC', evidence: 'Evidence' };
async function listOldNew({ regime, q }, paging) {
  const c = await snap();
  const list = c.oldNew.filter(
    (o) => (!regime || o.oldRef.startsWith(OLD_PREFIX[regime])) && (!q || matches(q, o.oldRef, o.newRef, o.topic, o.change))
  );
  return paginate(list, paging);
}

async function listTips({ category, q, sort, order }, paging) {
  const c = await snap();
  let list = c.tips.filter((t) => (!category || t.category === category) && (!q || matches(q, t.title, t.body, t.ref)));
  // Tip dates are relative text in the mock data ("Today"), so only title sorting is offered.
  if (sort === 'title') list = sortBy(list, (t) => t.title.toLowerCase(), order);
  return paginate(list, paging);
}

async function getTip(id) {
  const t = (await snap()).tips.find((x) => x.id === id);
  if (!t) throw notFound('Tip', id);
  return t;
}

module.exports = { listGoals, listSubjects, getSubject, listChapters, getChapter, getLesson, listFlashcards, listOldNew, listTips, getTip };
