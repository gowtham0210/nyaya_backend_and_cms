// Copies CMS acts, sections, old-to-new pairs and judgments into the Ask Senior legal library (migration 013 must be applied).
//   node scripts/import-legal-library.js            -> DRY RUN in a read-only session: reports what would be created, writes nothing
//   IMPORT_CONFIRM_HOST=<host> IMPORT_CONFIRM_DATABASE=<database> node scripts/import-legal-library.js --apply
// Everything is created as a DRAFT; an admin approves it. Approved rows are never changed. Safe to run again.
const { Client } = require('pg');
require('dotenv').config({ quiet: true });
const { resolveDbConfig, dbHostOf } = require('../src/config/db-env');
const { importFromCms } = require('../src/legal/import-cms');

// Same approved target as scripts/migrate.js. Change deliberately, in code review.
const EXPECTED_DATABASE = 'nyaya_v3';
const EXPECTED_USER = 'nyaya_v3_dev';

function databaseOf(cfg) {
  if (cfg.connectionString) {
    try { return decodeURIComponent(new URL(cfg.connectionString).pathname.replace(/^\//, '')) || undefined; } catch { return undefined; }
  }
  return cfg.database;
}

function print(r) {
  if (r.status === 'no-source') { console.log(`RESULT: ${r.message}`); return; }
  const s = r.summary;
  console.log(`CMS source: ${s.acts} acts, ${s.sections} sections (${s.sectionsWithExactText} with exact statutory text), ${s.oldNew} old-to-new pairs (+${s.oldActs} old acts), ${s.judgments} judgments, ${s.citations} citations.`);
  if (r.skipped.plainOnly) console.log(`note: ${r.skipped.plainOnly} section(s) have only the plain-language summary in the CMS. They are imported as headings only; the exact statute text must be added before Senior can quote them.`);
  if (r.skipped.noDate.length) console.log(`note: ${r.skipped.noDate.length} section(s) have text but the act has no known in-force date, so no version was created: ${r.skipped.noDate.join(', ')}`);
  if (r.skipped.ranges.length) { console.log(`needs manual mapping (${r.skipped.ranges.length} range pair(s), not imported):`); r.skipped.ranges.forEach((x) => console.log(`  - ${x}`)); }
  if (r.skipped.unknownRefs.length) { console.log(`unreadable pair(s) (${r.skipped.unknownRefs.length}, not imported):`); r.skipped.unknownRefs.forEach((x) => console.log(`  - ${x}`)); }
  r.warnings.forEach((w) => console.log(`warning: ${w}`));
  if (r.status === 'dry-run') console.log('DRY RUN: nothing written. Re-run with --apply to import as drafts.');
  else {
    const d = r.done;
    console.log(`RESULT: imported as drafts in one transaction: ${d.acts} acts (${d.oldActs} old), ${d.sections} sections, ${d.versions} section versions, ${d.oldNew} old-to-new pairs, ${d.judgments} judgments, ${d.citations} citations. ${d.approvedUntouched} approved row(s) were left untouched.`);
    console.log('Next: review and approve in the CMS. Nothing is served to learners until approved.');
  }
}

async function main() {
  const cfg = resolveDbConfig(process.env);
  const host = dbHostOf(cfg);
  const database = databaseOf(cfg);
  if (!host) { console.error('No database configured (DATABASE_URL / DB_* / PG*). Nothing done.'); process.exit(1); }
  const apply = process.argv.includes('--apply');
  if (apply) {
    if (process.env.IMPORT_CONFIRM_HOST !== host) { console.error(`Refusing to apply: set IMPORT_CONFIRM_HOST=${host} to confirm the target host.`); process.exit(1); }
    if (!database || process.env.IMPORT_CONFIRM_DATABASE !== database) { console.error(`Refusing to apply: set IMPORT_CONFIRM_DATABASE=${database || '<database name>'} to confirm the target database.`); process.exit(1); }
  }
  const { max, ...clientCfg } = cfg;
  const client = new Client(apply ? clientCfg : { ...clientCfg, options: '-c default_transaction_read_only=on' });
  await client.connect();
  try {
    const id = (await client.query('select current_database() as d, current_user as u')).rows[0];
    if (apply && (id.d !== EXPECTED_DATABASE || id.u !== EXPECTED_USER)) {
      console.error(`Refusing to apply: connected to database "${id.d}" as user "${id.u}", expected database "${EXPECTED_DATABASE}" as user "${EXPECTED_USER}". Nothing was written.`);
      process.exitCode = 1;
      return;
    }
    if ((await client.query("select to_regclass('public.law_acts') as t")).rows[0].t === null) {
      console.error('The legal library tables do not exist. Apply migration 013 first (npm run migrate).');
      process.exitCode = 1;
      return;
    }
    console.log(`${apply ? 'APPLY' : 'Dry run (read-only)'} against database "${id.d}" on ${host}.`);
    const db = {
      query: (sql, p) => client.query(sql, p),
      async transaction(fn) {
        await client.query('begin');
        try { const out = await fn({ query: (sql, p) => client.query(sql, p) }); await client.query('commit'); return out; }
        catch (e) { await client.query('rollback').catch(() => {}); throw e; }
      },
    };
    print(await importFromCms(db, { apply }));
  } finally {
    await client.end().catch(() => {});
  }
}
main().catch((e) => { console.error(e.message); process.exit(1); });
