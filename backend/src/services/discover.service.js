const { contentRepository } = require('../repositories');
const AppError = require('../utils/AppError');
const { paginate, matches, toTime, sortBy } = require('../utils/query');
const { judgmentSummary, judgmentDetail, feedSummary, feedDetail } = require('../utils/projections');

const snap = () => contentRepository.getSnapshot();
const notFound = (what, id) => new AppError(`${what} not found: ${id}`, 404, 'NOT_FOUND');

async function listFeed({ kind, court, tag, q, sort, order }, paging) {
  const c = await snap();
  let list = c.feed.filter(
    (f) => (!kind || f.kind === kind) && (!court || f.court === court) && (!tag || f.tags.includes(tag)) && (!q || matches(q, f.title, f.summary, f.source))
  );
  list = sort === 'title' ? sortBy(list, (f) => f.title.toLowerCase(), order) : sortBy(list, (f) => toTime(f.date), order);
  const { items, meta } = paginate(list, paging);
  return { items: items.map(feedSummary), meta };
}

async function getFeedItem(id) {
  const f = (await snap()).feed.find((x) => x.id === id);
  if (!f) throw notFound('Feed item', id);
  return feedDetail(f);
}

async function listJudgments({ court, q, sort, order }, paging) {
  const c = await snap();
  let list = c.judgments.filter((j) => (!court || j.court === court) && (!q || matches(q, j.title, j.summary, j.citation)));
  list = sort === 'title' ? sortBy(list, (j) => j.title.toLowerCase(), order) : sortBy(list, (j) => toTime(j.date), order);
  const { items, meta } = paginate(list, paging);
  return { items: items.map(judgmentSummary), meta };
}

// Same rule as the Flutter app: the CMS-featured judgment, else the first one.
async function getJudgmentOfTheDay() {
  const c = await snap();
  const j = c.judgments.find((x) => x.id === c.featuredJudgmentId) || c.judgments[0];
  if (!j) throw notFound('Judgment of the day', 'today');
  return judgmentDetail(j);
}

async function getJudgment(id) {
  const j = (await snap()).judgments.find((x) => x.id === id);
  if (!j) throw notFound('Judgment', id);
  return judgmentDetail(j);
}

const packSummary = (p) => ({ id: p.id, title: p.title, subtitle: p.subtitle, icon: p.icon, itemCount: p.items.length });

async function listRightsPacks() {
  return (await snap()).rightsPacks.map(packSummary);
}

async function getRightsPack(id) {
  const p = (await snap()).rightsPacks.find((x) => x.id === id);
  if (!p) throw notFound('Rights pack', id);
  return { ...packSummary(p), items: p.items };
}

async function listCaseStories() {
  return (await snap()).caseStories;
}

async function listMaxims() {
  return (await snap()).maxims;
}

module.exports = { listFeed, getFeedItem, listJudgments, getJudgmentOfTheDay, getJudgment, listRightsPacks, getRightsPack, listCaseStories, listMaxims };
