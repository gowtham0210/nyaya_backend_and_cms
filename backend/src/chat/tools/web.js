// web_search: only for what the library cannot hold (recent judgments, news). The search service is injected as ctx.webSearch(query) -> [{ title, url, snippet, date }].
// Without one the tool says "not available", so the agent works fine with no web at all. Results are NEWS REPORTS, never statute text or a verified judgment.
const { z } = require('zod');
const ids = require('../ids');
const L = require('./lookup');

async function webSearch(ctx, { query }) {
  if (typeof ctx.webSearch !== 'function') return { notFound: { reason: 'web_unavailable', message: 'Web search is not available. Say you could not find recent reports in your sources.' } };
  const hits = (await ctx.webSearch(query) || []).slice(0, 4);
  if (!hits.length) return { notFound: { reason: 'no_match', message: 'No web reports found. Say so; do not guess.' } };
  return {
    passages: hits.map((h) => ({
      id: ids.webId(h.url), kind: 'web', label: h.title, text: L.cap(String(h.snippet || ''), 600).text, canQuoteAsHeld: false,
      meta: { url: h.url, publishedOn: L.dateOf(h.date), contentDate: L.dateOf(h.date), note: 'News report, not a verified judgment. Label it "based on news reports".' },
    })),
    notes: ['These are news reports. Never present them as the court\'s own words or as statute text, and do not give a case citation from them.'],
  };
}

const tools = [{
  name: 'web_search',
  description: 'Search the web for RECENT news about a judgment or law change that the library may not have yet. Results are news reports only; label them "based on news reports". Never use it for statute text or to confirm a citation.',
  schema: z.object({ query: z.string().trim().min(3).max(200) }).strict(),
  run: (input, ctx) => webSearch(ctx, input),
}];

module.exports = { tools, webSearch };
