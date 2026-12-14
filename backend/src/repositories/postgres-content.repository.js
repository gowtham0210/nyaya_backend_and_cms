// Reads the CMS content document from PostgreSQL (table public.cms_content, row id = 1) and combines it with the
// built-in content, exactly like the Supabase repository does. Uses the application's existing pg pool; no network
// call to any other service. Selected with CONTENT_SOURCE=postgres.
//
// Behaviour kept identical to the Supabase repository:
//   * no row yet  -> the CMS lists are empty (nothing is invented); built-in lists are still served
//   * result cached for `cacheSeconds`; a failure becomes 503 CONTENT_SOURCE_UNAVAILABLE
// Extra: invalidate() drops the cache so a future admin API can make a publish visible immediately.
const builtin = require('../data/seed/builtin.json');
const { buildSnapshot } = require('./content.snapshot');
const AppError = require('../utils/AppError');

function createPostgresContentRepository({ db = require('../config/database'), cacheSeconds = 60 } = {}) {
  let cached = null; // { at, snapshot }

  async function load() {
    let rows;
    try {
      rows = (await db.query('select data from public.cms_content where id = 1')).rows;
    } catch (e) {
      if (e instanceof AppError) throw e; // for example DATABASE_NOT_CONFIGURED keeps its own code
      throw new AppError('Content source is unreachable', 503, 'CONTENT_SOURCE_UNAVAILABLE');
    }
    return buildSnapshot(builtin, rows[0] ? rows[0].data : {});
  }

  return {
    name: 'postgres',
    async getSnapshot() {
      if (cached && Date.now() - cached.at < cacheSeconds * 1000) return cached.snapshot;
      const snapshot = await load();
      cached = { at: Date.now(), snapshot };
      return snapshot;
    },
    invalidate() {
      cached = null;
    },
  };
}

module.exports = { createPostgresContentRepository };
