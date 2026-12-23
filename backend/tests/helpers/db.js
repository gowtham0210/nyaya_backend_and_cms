// Test database: PGlite is a real PostgreSQL engine running in-process, so the actual migration files,
// constraints, row locks and transactions are exercised. It is used ONLY by tests, never by the app.
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const db = require('../../src/config/database');

const MIGRATIONS = path.join(__dirname, '..', '..', 'migrations');

const wrap = (c) => ({
  query: async (sql, params) => {
    const r = await c.query(sql, params);
    return { rows: r.rows, rowCount: r.affectedRows || r.rows.length };
  },
});

async function setupDatabase() {
  const pg = new PGlite();
  // The CMS developer's `admins` table (supabase/schema.sql) is created without the auth.users reference.
  await pg.exec('create table public.admins (user_id uuid primary key)');
  // PGlite has no pgvector; the embeddings migration (needs the real extension) is checked on a real database, not here.
  const NEEDS_PGVECTOR = /_pgvector\.sql$/;
  for (const f of fs.readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql') && !NEEDS_PGVECTOR.test(x)).sort()) {
    await pg.exec(fs.readFileSync(path.join(MIGRATIONS, f), 'utf8'));
  }
  db.setAdapter({ ...wrap(pg), transaction: (fn) => pg.transaction((tx) => fn(wrap(tx))) });
  return pg;
}

/** Empties every CMS content table (legacy document tables and the normalized ones), children first. For test isolation only. */
const CMS_RESET_SQL = `delete from public.cms_audit_log; delete from public.cms_daily_quiz_questions; delete from public.cms_daily_quizzes;
  delete from public.cms_exam_section_questions; delete from public.cms_exam_sections; delete from public.cms_exams; delete from public.cms_judgment_questions;
  delete from public.cms_judgments; delete from public.cms_feed_items; delete from public.cms_act_sections; delete from public.cms_acts; delete from public.cms_old_new;
  delete from public.cms_tips; delete from public.cms_flashcards; delete from public.cms_questions; delete from public.cms_settings; delete from public.cms_content_state;
  delete from public.cms_content_history; delete from public.cms_content;`;

module.exports = { setupDatabase, CMS_RESET_SQL };
