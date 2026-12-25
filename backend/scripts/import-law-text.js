// Imports EXACT statute text from a CSV spreadsheet into the Ask Senior legal library as DRAFTS (migration 013 must be applied).
//   node scripts/import-law-text.js --file ../my-law-text.csv            -> DRY RUN in a read-only session: reports what would change, writes nothing
//   IMPORT_CONFIRM_HOST=<host> IMPORT_CONFIRM_DATABASE=<database> node scripts/import-law-text.js --file ../my-law-text.csv --apply
// Template and instructions: ../docs/law-text-template.csv and ../docs/LAW_TEXT_IMPORT.md.
// Every version is created as a DRAFT; an admin compares it with the official text and approves it in the CMS.
// Approved text is never changed. With --apply, ANY error in the file stops everything (nothing is written).
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
require('dotenv').config({ quiet: true });
const { resolveDbConfig, dbHostOf } = require('../src/config/db-env');
const { importLawText } = require('../src/legal/import-text');

// Same approved target as scripts/migrate.js and import-legal-library.js. Change deliberately, in code review.
const EXPECTED_DATABASE = 'nyaya_v3';
const EXPECTED_USER = 'nyaya_v3_dev';

const databaseOf = (cfg) => {
  if (cfg.connectionString) {
    try { return decodeURIComponent(new URL(cfg.connectionString).pathname.replace(/^\//, '')) || undefined; } catch { return undefined; }
  }
  return cfg.database;
};

function print(r) {
  const s = r.summary;
  console.log(`File: ${s.rows} section row(s) read.`);
  console.log(`  new sections to create:      ${s.createSections}`);
  console.log(`  new text versions (drafts):  ${s.createVersions}`);
  console.log(`  existing drafts to update:   ${s.updateDrafts}`);
  console.log(`  already identical (skipped): ${s.unchanged}`);
  if (s.approvedDiffers.length) console.log(`  APPROVED text differs from the file (left alone, needs a new version in the CMS): ${s.approvedDiffers.join(', ')}`);
  if (s.noSource.length) console.log(`  note: ${s.noSource.length} row(s) have no source_url, so the reviewer cannot trace them: ${s.noSource.slice(0, 20).join(', ')}${s.noSource.length > 20 ? ', ...' : ''}`);
  s.warnings.forEach((w) => console.log(`  warning: ${w}`));
  if (s.errors.length) { console.log(`\n${s.errors.length} PROBLEM(S) TO FIX IN THE FILE:`); s.errors.forEach((e) => console.log(`  - ${e}`)); }
  if (r.status === 'dry-run') console.log('\nDRY RUN: nothing written. Re-run with --apply to import as drafts.');
  else if (r.status === 'dry-run-errors') console.log('\nDRY RUN: nothing written. Fix the problems above first; --apply refuses to run while there are any.');
  else if (r.status === 'refused') console.log('\nREFUSED: nothing was written because the file has problems (listed above).');
  else console.log(`\nRESULT: imported as drafts in one transaction: ${r.done.sections} section(s) created, ${r.done.versions} version(s) added, ${r.done.draftsUpdated} draft(s) updated.\nNext: an admin compares each section with the official text and approves it in the CMS. Nothing is served to learners until approved.`);
}

async function main() {
  const fi = process.argv.indexOf('--file');
  const file = fi > -1 ? process.argv[fi + 1] : null;
  if (!file) { console.error('Usage: node scripts/import-law-text.js --file <path to .csv> [--apply]\nTemplate: ../docs/law-text-template.csv'); process.exit(1); }
  const abs = path.resolve(file);
  if (!fs.existsSync(abs)) { console.error(`File not found: ${abs}`); process.exit(1); }
  const csv = fs.readFileSync(abs, 'utf8');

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
    const result = await importLawText(db, csv, { apply });
    print(result);
    if (result.status === 'refused' || result.status === 'dry-run-errors') process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}
main().catch((e) => { console.error(e.message); process.exit(1); });
