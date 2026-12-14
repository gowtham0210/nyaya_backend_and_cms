// Moves the CMS document from public.cms_content into the normalized content tables (migration 009 must already be applied).
//   node scripts/backfill-cms-content.js            -> DRY RUN in a read-only session: reports counts, problems and what would happen, writes nothing
//   SEED_CONFIRM_HOST=<host> SEED_CONFIRM_DATABASE=<database> node scripts/backfill-cms-content.js --apply
// --apply runs in ONE transaction: import, rebuild the document from the tables, compare it with the legacy document, and only then commit.
// Any difference rolls everything back. The legacy document and its history are never modified. Safe to run again (it then reports
// "already-migrated"). The first item edit or whole-document publish through the API does the same move automatically, so this script is optional.
const { Client } = require('pg');
require('dotenv').config({ quiet: true });
const { resolveDbConfig, dbHostOf } = require('../src/config/db-env');
const backfill = require('../src/content/backfill');

const EXPECTED_DATABASE = 'nyaya_v3';
const EXPECTED_USER = 'nyaya_v3_dev';

function databaseOf(cfg) {
  if (cfg.connectionString) {
    try { return decodeURIComponent(new URL(cfg.connectionString).pathname.replace(/^\//, '')) || undefined; } catch { return undefined; }
  }
  return cfg.database;
}

async function main() {
  const cfg = resolveDbConfig(process.env);
  const host = dbHostOf(cfg);
  const database = databaseOf(cfg);
  if (!host) { console.error('No database configured (DATABASE_URL / DB_* / PG*). Nothing done.'); process.exit(1); }
  const apply = process.argv.includes('--apply');
  if (apply) {
    if (process.env.SEED_CONFIRM_HOST !== host) { console.error(`Refusing to apply: set SEED_CONFIRM_HOST=${host} to confirm the target host.`); process.exit(1); }
    if (!database || process.env.SEED_CONFIRM_DATABASE !== database) { console.error(`Refusing to apply: set SEED_CONFIRM_DATABASE=${database || '<database name>'} to confirm the target database.`); process.exit(1); }
  }
  const { max, ...clientCfg } = cfg;
  const client = new Client(apply ? clientCfg : { ...clientCfg, options: '-c default_transaction_read_only=on' });
  await client.connect();
  try {
    const id = (await client.query('select current_database() as d, current_user as u')).rows[0];
    if (apply && (id.d !== EXPECTED_DATABASE || id.u !== EXPECTED_USER)) {
      console.error(`Refusing to apply: connected to database "${id.d}" as user "${id.u}", expected "${EXPECTED_DATABASE}" as "${EXPECTED_USER}". Nothing was written.`);
      process.exitCode = 1;
      return;
    }
    console.log(`${apply ? 'APPLY' : 'Dry run (read-only)'} against database "${id.d}" on ${host}.`);
    const rep = await backfill.plan(client);
    console.log(JSON.stringify(rep, null, 2));
    if (rep.errors && rep.errors.length) { console.error('The legacy document has errors; fix them first. Nothing written.'); process.exitCode = 1; return; }
    if (!apply) { console.log('Dry run only. Nothing was written. Add --apply with the confirmations to perform the move.'); return; }
    await client.query('begin');
    try {
      const out = await backfill.apply(client);
      await client.query('commit');
      console.log(`RESULT: ${JSON.stringify(out)}`);
    } catch (e) {
      await client.query('rollback');
      console.error(`RESULT: rolled back, nothing written. ${e.message}`);
      process.exitCode = 1;
    }
  } finally {
    await client.end();
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
