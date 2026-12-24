// The web search service behind the web_search tool, chosen by configuration:
//   CHAT_WEB_SEARCH_PROVIDER = tavily | brave | (empty = off: the tool then says "web search is not available")
//   CHAT_WEB_SEARCH_API_KEY  = the provider's key (server only, never sent to the app)
// The query is written by the model from the learner's question; nothing about the learner (id, email, history) is ever sent. A failure, a timeout
// or a bad reply returns no hits, so the agent says it could not find recent reports instead of failing.
// The reply shapes below follow each provider's public API as documented; confirm them once with a real key before relying on this.
const config = require('../config/env');

const TIMEOUT_MS = 8000;
const clean = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const isHttp = (u) => /^https?:\/\//i.test(String(u || ''));

const adapters = {
  tavily: {
    request: (query, key) => ({ url: 'https://api.tavily.com/search', init: { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify({ query, topic: 'news', max_results: 4, search_depth: 'basic', include_answer: false }) } }),
    hits: (j) => (j && Array.isArray(j.results) ? j.results : []).map((r) => ({ title: r.title, url: r.url, snippet: r.content, date: r.published_date })),
  },
  brave: {
    request: (query, key) => ({ url: `https://api.search.brave.com/res/v1/news/search?${new URLSearchParams({ q: query, count: '4' })}`, init: { method: 'GET', headers: { Accept: 'application/json', 'X-Subscription-Token': key } } }),
    hits: (j) => (j && j.results && Array.isArray(j.results) ? j.results : []).map((r) => ({ title: r.title, url: r.url, snippet: r.description, date: r.page_age || r.age })),
  },
};

/** Returns an async (query) => [{ title, url, snippet, date }] or null when web search is not configured. */
function createWebSearch({ cfg = config.chat.webSearch, fetchImpl = globalThis.fetch } = {}) {
  const adapter = cfg && adapters[String(cfg.provider || '').toLowerCase()];
  if (!adapter || !cfg.apiKey) return null;
  return async function webSearch(query) {
    try {
      const { url, init } = adapter.request(String(query).slice(0, 200), cfg.apiKey);
      const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) { console.error(JSON.stringify({ webSearch: 'http', status: res.status })); return []; }
      return adapter.hits(await res.json())
        .filter((h) => h.title && isHttp(h.url))
        .map((h) => ({ title: clean(h.title).slice(0, 200), url: String(h.url), snippet: clean(h.snippet).slice(0, 600), date: h.date && !Number.isNaN(Date.parse(h.date)) ? new Date(h.date).toISOString().slice(0, 10) : null }));
    } catch (e) {
      console.error(JSON.stringify({ webSearch: 'failed', error: e && e.name })); // never log the key or the URL
      return [];
    }
  };
}

module.exports = { createWebSearch };
