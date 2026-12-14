// Chooses the content repository. Services depend only on { name, getSnapshot() }.
//   CONTENT_SOURCE=mock      bundled seed files (default; local development and tests)
//   CONTENT_SOURCE=postgres  public.cms_content in the application's PostgreSQL database
//   CONTENT_SOURCE=supabase  LEGACY: the CMS developer's Supabase project (to be removed)
// Any other value is an error, so a typo can never silently serve mock content.
const { content } = require('../config/env');
const mock = require('./mock-content.repository');
const { createSupabaseContentRepository } = require('./supabase-content.repository');
const { createPostgresContentRepository } = require('./postgres-content.repository');

function createContentRepository(cfg = content) {
  if (cfg.source === 'supabase') {
    if (!cfg.supabaseUrl || !cfg.supabaseKey) {
      throw new Error('CONTENT_SOURCE=supabase requires SUPABASE_URL and SUPABASE_KEY');
    }
    return createSupabaseContentRepository({ url: cfg.supabaseUrl, key: cfg.supabaseKey, cacheSeconds: cfg.cacheSeconds });
  }
  if (cfg.source === 'postgres') {
    return createPostgresContentRepository({ cacheSeconds: cfg.cacheSeconds });
  }
  if (cfg.source === 'mock') return mock;
  throw new Error(`Unknown CONTENT_SOURCE "${cfg.source}". Use mock, postgres or supabase.`);
}

module.exports = { contentRepository: createContentRepository(), createContentRepository };
