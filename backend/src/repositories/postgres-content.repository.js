// Reads the CMS content document from PostgreSQL (table public.cms_content, row id = 1) and combines it with the
// built-in content, exactly like the Supabase repository does. Uses the application's existing pg pool; no network
// call to any other service. Selected with CONTENT_SOURCE=postgres.
//
// Behaviour kept identical to the Supabase repository:
//   * no row yet  -> the CMS lists are empty (nothing is invented); built-in lists are still served
//   * result cached for `cacheSeconds`; a failure becomes 503 CONTENT_SOURCE_UNAVAILABLE
// Extra: invalidate() drops the cache of THIS process at once. Other backend instances learn about a change through the database itself:
// every use of the cache first compares the content version (one primary-key lookup) with the version the cache was built from, and reloads when
// they differ. No extra infrastructure (no broker, no LISTEN connection). `cacheSeconds` stays as the longest time a snapshot is kept at all, and
// as the fallback if the version check itself fails.
const builtin = require('../data/seed/builtin.json');
const { buildSnapshot } = require('./content.snapshot');
const AppError = require('../utils/AppError');
const store = require('../content/cms-store');

function createPostgresContentRepository({ db = require('../config/database'), cacheSeconds = 60 } = {}) {
  let cached = null; // { at, snapshot, version }
  let checking = null; // one version lookup at a time, shared by concurrent requests

  // Normalized tables when the content has been imported into them (state row exists), otherwise the legacy document row.
  async function load() {
    let doc;
    let version = null;
    try {
      doc = await db.transaction(async (tx) => {
        await tx.query('set transaction isolation level repeatable read');
        const assembled = await store.assembleDocument(tx);
        if (assembled) { version = assembled.version; return assembled.data; }
        const rows = (await tx.query('select data, version from public.cms_content where id = 1')).rows;
        version = rows[0] ? rows[0].version : 0;
        return rows[0] ? rows[0].data : {};
      });
    } catch (e) {
      if (e instanceof AppError) throw e; // for example DATABASE_NOT_CONFIGURED keeps its own code
      throw new AppError('Content source is unreachable', 503, 'CONTENT_SOURCE_UNAVAILABLE');
    }
    return { snapshot: buildSnapshot(builtin, doc), version };
  }

  // The content version as the database has it now: the normalized state if the content was moved there, else the legacy document row.
  const currentVersion = () => {
    if (!checking) {
      checking = Promise.resolve(db.query('select coalesce((select version from public.cms_content_state where id = 1), (select version from public.cms_content where id = 1), 0) as v'))
        .then((r) => (r && r.rows && r.rows[0] && Number.isInteger(r.rows[0].v) ? r.rows[0].v : null))
        .catch(() => null)
        .finally(() => { checking = null; });
    }
    return checking;
  };

  return {
    name: 'postgres',
    async getSnapshot() {
      if (cached && Date.now() - cached.at < cacheSeconds * 1000) {
        const v = await currentVersion();
        // unknown (the check failed) -> keep serving the cache until it expires, as before; known and equal -> still current
        if (v === null || v === cached.version) return cached.snapshot;
      }
      const loaded = await load();
      cached = { at: Date.now(), snapshot: loaded.snapshot, version: loaded.version };
      return loaded.snapshot;
    },
    invalidate() {
      cached = null;
    },
  };
}

module.exports = { createPostgresContentRepository };
