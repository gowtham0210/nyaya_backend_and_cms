// Release schema safeguard. This backend release REQUIRES migrations 009 (normalized CMS tables), 010 (learner
// normalization) and 011 (Legal FAQs). It cannot run on an older schema, and the previous release cannot run on this one. This module only
// READS (select statements on schema_migrations and the catalogs); it never changes anything and never throws.
//   inspectSchema(db)    -> { status, ... } used by /health
//   verifyStartupSchema  -> used by src/server.js: refuses to start when the schema is not complete
// scripts/migrate.js does not load this module or src/server.js, so migrations can always be run.
const REQUIRED_MIGRATIONS = ['009_cms_content_tables.sql', '010_learner_normalization.sql', '011_legal_faqs.sql', '012_quiz_lifelines.sql'];
const REQUIRED_TABLES = [
  // 009
  'content_goals', 'content_subjects', 'content_passages', 'cms_content_state', 'cms_settings', 'cms_questions', 'cms_flashcards',
  'cms_tips', 'cms_old_new', 'cms_acts', 'cms_act_sections', 'cms_feed_items', 'cms_judgments', 'cms_judgment_questions',
  'cms_exams', 'cms_exam_sections', 'cms_exam_section_questions', 'cms_daily_quizzes', 'cms_daily_quiz_questions', 'cms_audit_log',
  // 010
  'battle_questions', 'quiz_session_questions', 'exam_attempt_sections', 'exam_attempt_questions', 'league_season_tiers',
  'auth_sessions', 'migration_archive_010',
  // 011 (the last one is the learner view)
  'legal_faq_categories', 'legal_faqs', 'legal_faqs_published',
  // 012
  'quiz_session_lifelines',
];
const REQUIRED_CONSTRAINTS = ['user_profiles_deleted_consistent', 'battle_answers_question_fk', 'quiz_session_answers_question_fk',
  'exam_attempt_answers_question_fk', 'league_season_results_tier_fk', 'auth_refresh_tokens_session_fk',
  'legal_faq_categories_slug_key', 'legal_faqs_category_id_fkey', 'legal_faqs_status_published_at'];
const REQUIRED_TRIGGERS = ['auth_accounts_email_mirror', 'user_profiles_goal_sync', 'user_settings_goal_force', 'legal_faqs_maintain_dates', 'legal_faq_categories_touch'];

/**
 * status: 'ok' | 'outdated' (a required migration is not recorded) | 'incomplete' (recorded, but a table, constraint or trigger
 * is missing) | 'unknown' (the database could not be read). Constraints that exist but are still NOT VALID do not block; they are
 * reported in notValidated (validating them is a documented post-migration step).
 */
async function inspectSchema(db) {
  const out = { status: 'unknown', required: REQUIRED_MIGRATIONS, latestApplied: null, missingMigrations: [], missingTables: [], missingConstraints: [], missingTriggers: [], notValidated: [] };
  try {
    let applied = [];
    try {
      applied = (await db.query('select name from public.schema_migrations order by name')).rows.map((r) => r.name);
    } catch (e) {
      if (e.code !== '42P01') throw e; // no tracking table at all: nothing applied
    }
    out.latestApplied = applied.length ? applied[applied.length - 1] : null;
    out.missingMigrations = REQUIRED_MIGRATIONS.filter((m) => !applied.includes(m));
    const t = await db.query("select t as name from unnest($1::text[]) t where to_regclass('public.' || t) is null", [REQUIRED_TABLES]);
    out.missingTables = t.rows.map((r) => r.name);
    const c = await db.query("select conname, convalidated from pg_constraint where connamespace = 'public'::regnamespace and conname = any($1::text[])", [REQUIRED_CONSTRAINTS]);
    const have = new Map(c.rows.map((r) => [r.conname, r.convalidated]));
    out.missingConstraints = REQUIRED_CONSTRAINTS.filter((n) => !have.has(n));
    out.notValidated = REQUIRED_CONSTRAINTS.filter((n) => have.get(n) === false);
    const g = await db.query("select tgname from pg_trigger where not tgisinternal and tgname = any($1::text[])", [REQUIRED_TRIGGERS]);
    const tg = new Set(g.rows.map((r) => r.tgname));
    out.missingTriggers = REQUIRED_TRIGGERS.filter((n) => !tg.has(n));
    if (out.missingMigrations.length) out.status = 'outdated';
    else if (out.missingTables.length || out.missingConstraints.length || out.missingTriggers.length) out.status = 'incomplete';
    else out.status = 'ok';
  } catch {
    out.status = 'unknown';
  }
  return out;
}

const STEPS = 'Apply migrations 009, 010, 011 and 012 as described in docs/DATABASE_MIGRATION_PLAN.md (backup first, then `npm run migrate`), then start this release. Nothing was changed.';

/** Human-readable, credential-free explanation of a failed check (names of migrations, tables and constraints only). */
function describeProblem(s) {
  if (s.status === 'unknown') return 'The database could not be read, so the schema version cannot be verified. Check that the database is reachable (for example the SSH tunnel) and that the configured role may read it.';
  const parts = [];
  if (s.missingMigrations.length) parts.push(`migrations not applied: ${s.missingMigrations.join(', ')}`);
  if (s.missingTables.length) parts.push(`missing tables: ${s.missingTables.join(', ')}`);
  if (s.missingConstraints.length) parts.push(`missing constraints: ${s.missingConstraints.join(', ')}`);
  if (s.missingTriggers.length) parts.push(`missing triggers: ${s.missingTriggers.join(', ')}`);
  return `This backend release requires migrations 009, 010, 011 and 012; ${parts.join('; ')}.`;
}

/**
 * Called once before the server listens. `log` and `exit` are injectable for tests.
 * Without a configured database nothing is checked (the API then answers 503 DATABASE_NOT_CONFIGURED, as before).
 */
async function verifyStartupSchema({ db, configured, timeoutMs = 10000, log = console.error, exit = process.exit } = {}) {
  if (!configured) return { status: 'not_configured' };
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve({ status: 'unknown', missingMigrations: [], missingTables: [], missingConstraints: [], missingTriggers: [] }), timeoutMs); });
  const s = await Promise.race([inspectSchema(db), timeout]);
  clearTimeout(timer);
  if (s.status !== 'ok') {
    log(`REFUSING TO START: database schema check failed (${s.status}).\n${describeProblem(s)}\n${s.status === 'unknown' ? '' : STEPS}`.trim());
    exit(1);
  }
  return s;
}

module.exports = { inspectSchema, verifyStartupSchema, describeProblem, REQUIRED_MIGRATIONS, REQUIRED_TABLES, REQUIRED_CONSTRAINTS, REQUIRED_TRIGGERS };
