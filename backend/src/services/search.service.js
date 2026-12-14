const { contentRepository } = require('../repositories');
const { matches } = require('../utils/query');
const { sectionSummary, judgmentSummary, feedSummary } = require('../utils/projections');

// Global search (Flutter: Search screen). Quiz questions are deliberately not searchable.
async function search({ q, types, limit }) {
  const c = await contentRepository.getSnapshot();
  const want = (t) => types.includes(t);
  const out = {};
  if (want('laws')) {
    const hits = [];
    for (const a of c.acts) {
      for (const s of a.sections) {
        if (matches(q, s.number, s.title, s.plain, s.keywords.join(' '), `${a.code} ${s.number}`)) hits.push({ actId: a.id, actCode: a.code, ...sectionSummary(s) });
      }
    }
    out.laws = hits.slice(0, limit);
  }
  if (want('judgments')) out.judgments = c.judgments.filter((j) => matches(q, j.title, j.summary, j.citation)).slice(0, limit).map(judgmentSummary);
  if (want('feed')) out.feed = c.feed.filter((f) => matches(q, f.title, f.summary)).slice(0, limit).map(feedSummary);
  if (want('tips')) out.tips = c.tips.filter((t) => matches(q, t.title, t.body, t.ref)).slice(0, limit);
  return out;
}

module.exports = { search };
