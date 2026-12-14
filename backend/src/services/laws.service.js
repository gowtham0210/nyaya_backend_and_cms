const { contentRepository } = require('../repositories');
const AppError = require('../utils/AppError');
const { paginate, matches } = require('../utils/query');
const { actSummary, sectionSummary, sectionDetail } = require('../utils/projections');

const snap = () => contentRepository.getSnapshot();

async function findAct(actId) {
  const a = (await snap()).acts.find((x) => x.id === actId);
  if (!a) throw new AppError(`Act not found: ${actId}`, 404, 'NOT_FOUND');
  return a;
}

async function listActs({ kind }) {
  return (await snap()).acts.filter((a) => !kind || a.kind === kind).map(actSummary);
}

async function getAct(actId) {
  const a = await findAct(actId);
  const parts = [];
  for (const s of a.sections) {
    const p = parts.find((x) => x.name === s.part);
    if (p) p.sectionCount += 1;
    else parts.push({ name: s.part, sectionCount: 1 });
  }
  return { ...actSummary(a), parts };
}

async function listSections(actId, { part, q }, paging) {
  const a = await findAct(actId);
  const list = a.sections.filter((s) => (!part || s.part === part) && (!q || matches(q, s.number, s.title, s.plain, s.keywords.join(' '))));
  const { items, meta } = paginate(list, paging);
  return { items: items.map(sectionSummary), meta };
}

async function getSection(actId, sectionId) {
  const a = await findAct(actId);
  const s = a.sections.find((x) => x.id === sectionId);
  if (!s) throw new AppError(`Section not found: ${sectionId}`, 404, 'NOT_FOUND');
  return sectionDetail(s, a.id);
}

module.exports = { listActs, getAct, listSections, getSection };
