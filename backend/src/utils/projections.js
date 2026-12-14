// Field projections: what each endpoint returns. Names match the Flutter models.
// Fields that would reveal quiz answers are never part of any projection here.
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));

const actSummary = (a) => ({ ...pick(a, ['id', 'code', 'title', 'subtitle', 'year', 'replaces', 'kind']), sectionCount: a.sections.length });
const sectionSummary = (s) => pick(s, ['id', 'number', 'title', 'plain', 'part', 'oldRef', 'keywords']);
const sectionDetail = (s, actId) => ({ actId, ...pick(s, ['id', 'number', 'title', 'plain', 'part', 'text', 'oldRef', 'example', 'keywords']) });

const judgmentSummary = (j) => ({
  ...pick(j, ['id', 'title', 'court', 'date', 'bench', 'citation', 'summary', 'outcome', 'readSeconds']),
  quizQs: j.questionIds && j.questionIds.length ? j.questionIds.length : 2, // same rule as the Flutter model
});
const judgmentDetail = (j) => ({ ...judgmentSummary(j), ...pick(j, ['facts', 'issue', 'held', 'whyItMatters']), questionIds: j.questionIds || [] });

const feedSummary = (f) => pick(f, ['id', 'kind', 'title', 'summary', 'date', 'readMin', 'source', 'court', 'tags']);
const feedDetail = (f) => ({ ...feedSummary(f), ...pick(f, ['body', 'takeaway']) });

module.exports = { pick, actSummary, sectionSummary, sectionDetail, judgmentSummary, judgmentDetail, feedSummary, feedDetail };
