// Validation of the CMS content document (the JSON stored in public.cms_content.data).
// Pure functions, no I/O. Used by the seed loader now and by the admin API later.
//
// `errors`   block publishing: the document would break the public APIs or quiz/exam logic.
// `warnings` are reported but do not block: they describe data that is odd but already works today
//            (for example questions that use the subject id "clat", which is not a built-in subject).
// Unknown top-level keys are allowed and kept as they are (the seed also carries `opponents` and `league`).

const MAX_BYTES = 5 * 1024 * 1024;

// Lists whose items must each have a unique, non-empty string `id`.
const ID_LISTS = ['questions', 'flashcards', 'tips', 'acts', 'feed', 'exams', 'judgments', 'dailyQuizzes'];
// Lists the backend reads that may legitimately have no `id` on their items.
const PLAIN_LISTS = ['oldNew'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.trim() !== '';

function validateContentDocument(doc, builtin = {}) {
  const errors = [];
  const warnings = [];
  const err = (m) => errors.push(m);

  if (!isObj(doc)) return { errors: ['content document must be a JSON object'], warnings, counts: {} };
  const size = Buffer.byteLength(JSON.stringify(doc));
  if (size > MAX_BYTES) err(`document is ${size} bytes; the limit is ${MAX_BYTES}`);

  for (const k of [...ID_LISTS, ...PLAIN_LISTS]) {
    if (k in doc && !Array.isArray(doc[k])) err(`${k} must be an array`);
  }
  if ('featuredJudgmentId' in doc && typeof doc.featuredJudgmentId !== 'string') err('featuredJudgmentId must be a string');

  const list = (k) => (Array.isArray(doc[k]) ? doc[k] : []);

  // Every id-keyed list: each item an object with a unique non-empty string id.
  const idSets = {};
  for (const k of ID_LISTS) {
    const seen = new Set();
    list(k).forEach((item, i) => {
      if (!isObj(item)) return err(`${k}[${i}] must be an object`);
      if (!isStr(item.id)) return err(`${k}[${i}] needs a non-empty string id`);
      if (seen.has(item.id)) err(`${k} has a duplicate id "${item.id}"`);
      seen.add(item.id);
    });
    idSets[k] = seen;
  }
  list('oldNew').forEach((item, i) => { if (!isObj(item)) err(`oldNew[${i}] must be an object`); });

  // Questions: the quiz and exam logic depends on options and the answer index.
  const subjects = new Set((builtin.subjects || []).map((s) => s.id));
  const unknownSubjects = new Map();
  list('questions').forEach((q, i) => {
    if (!isObj(q)) return;
    const at = `questions[${i}] (${q.id})`;
    if (!Array.isArray(q.options) || q.options.length < 2 || !q.options.every((o) => typeof o === 'string')) err(`${at} needs at least two string options`);
    else if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer >= q.options.length) err(`${at} has an answer index outside its options`);
    if (!isStr(q.stem)) err(`${at} needs a stem`);
    if (subjects.size && isStr(q.subjectId) && !subjects.has(q.subjectId)) unknownSubjects.set(q.subjectId, (unknownSubjects.get(q.subjectId) || 0) + 1);
  });
  for (const [id, n] of unknownSubjects) warnings.push(`${n} question(s) use subjectId "${id}", which is not a built-in subject`);

  // Cross-references by id.
  const qids = idSets.questions;
  const refs = (where, ids) => {
    if (ids === undefined) return;
    if (!Array.isArray(ids)) return err(`${where} questionIds must be an array`);
    for (const id of ids) if (!qids.has(id)) err(`${where} refers to unknown question "${id}"`);
  };
  list('exams').forEach((e) => {
    if (!isObj(e)) return;
    if (!Array.isArray(e.sections) || !e.sections.length) return err(`exam "${e.id}" needs at least one section`);
    e.sections.forEach((s, j) => {
      if (!isObj(s) || !isStr(s.name)) return err(`exam "${e.id}" section ${j} needs a name`);
      refs(`exam "${e.id}" section "${s.name}"`, s.questionIds);
    });
  });
  list('dailyQuizzes').forEach((d) => isObj(d) && refs(`dailyQuiz "${d.id}"`, d.questionIds));
  list('judgments').forEach((j) => isObj(j) && refs(`judgment "${j.id}"`, j.questionIds));

  // Acts: each section needs an id, unique within the act (law/section URLs depend on them).
  list('acts').forEach((a) => {
    if (!isObj(a)) return;
    if (!Array.isArray(a.sections)) return err(`act "${a.id}" needs a sections array`);
    const seen = new Set();
    a.sections.forEach((s, j) => {
      if (!isObj(s) || !isStr(s.id)) return err(`act "${a.id}" section ${j} needs a string id`);
      if (seen.has(s.id)) err(`act "${a.id}" has a duplicate section id "${s.id}"`);
      seen.add(s.id);
    });
  });

  if (typeof doc.featuredJudgmentId === 'string' && doc.featuredJudgmentId !== '' && !idSets.judgments.has(doc.featuredJudgmentId)) {
    warnings.push(`featuredJudgmentId "${doc.featuredJudgmentId}" matches no judgment; the first judgment is used instead`);
  }

  const counts = Object.fromEntries(Object.entries(doc).map(([k, v]) => [k, Array.isArray(v) ? v.length : typeof v]));
  return { errors, warnings, counts, bytes: size };
}

module.exports = { validateContentDocument, MAX_BYTES, ID_LISTS };
