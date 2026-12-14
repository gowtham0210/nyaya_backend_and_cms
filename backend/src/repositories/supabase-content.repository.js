// Reads the CMS-published content document (table public.cms_content, row id = 1)
// from the CMS developer's Supabase project over its REST API.
// Credentials come from the environment. Built-in (non-CMS) content still comes from the seed file.
const builtin = require('../data/seed/builtin.json');
const { buildSnapshot } = require('./content.snapshot');
const AppError = require('../utils/AppError');

function createSupabaseContentRepository({ url, key, cacheSeconds, fetchImpl = fetch }) {
  let cached = null; // { at, snapshot }

  async function load() {
    let res;
    try {
      res = await fetchImpl(`${url}/rest/v1/cms_content?id=eq.1&select=data`, {
        headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      throw new AppError('Content source is unreachable', 503, 'CONTENT_SOURCE_UNAVAILABLE');
    }
    if (!res.ok) throw new AppError(`Content source returned ${res.status}`, 503, 'CONTENT_SOURCE_UNAVAILABLE');
    const rows = await res.json();
    // Nothing published yet: serve the built-in lists empty rather than invent content.
    const data = Array.isArray(rows) && rows[0] ? rows[0].data : {};
    return buildSnapshot(builtin, data);
  }

  return {
    name: 'supabase',
    async getSnapshot() {
      if (cached && Date.now() - cached.at < cacheSeconds * 1000) return cached.snapshot;
      const snapshot = await load();
      cached = { at: Date.now(), snapshot };
      return snapshot;
    },
  };
}

module.exports = { createSupabaseContentRepository };
