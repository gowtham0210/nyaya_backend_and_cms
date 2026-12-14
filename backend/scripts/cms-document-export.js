// Rollback helper for migration 009 (see docs/PHASE9_B2_CMS_NORMALIZATION_AND_CRUD.md, "Rollback").
//   node scripts/cms-document-export.js                      -> read-only check: does cms_content equal what the content tables hold?
//   node scripts/cms-document-export.js --out export.json    -> read-only: also writes the assembled document to a file (only if the check passed or
//                                                                --allow-mismatch is given; the file is a second copy, nothing in the database changes)
//   SEED_CONFIRM_HOST=<host> SEED_CONFIRM_DATABASE=<database> node scripts/cms-document-export.js --restore-legacy
//                                                              -> ONE transaction: write the assembled document into cms_content, verify, commit.
// Never drops anything. Run it, read "ok": true, keep the file, and only then drop the content tables (rollback block of 009).
const fs = require('node:fs');
const { Client } = require('pg');
require('dotenv').config({ quiet: true });
const { resolveDbConfig, dbHostOf } = require('../src/config/db-env');
const exporter = require('../src/content/export');

const databaseOf = (cfg) => {
  if (cfg.connectionString) { try { return decodeURIComponent(new URL(cfg.connectionString).pathname.replace(/^\//, '')) || undefined; } catch { return undefined; } }
  return cfg.database;
};

async function main() {
  const cfg = resolveDbConfig(process.env);
  const host = dbHostOf(cfg);
  const database = databaseOf(cfg);
  if (!host) { console.error('No database configured (DATABASE_URL / DB_* / PG*). Nothing done.'); process.exit(1); }
  const restore = process.argv.includes('--restore-legacy');
  const outIdx = process.argv.indexOf('--out');
  const out = outIdx > 0 ? process.argv[outIdx + 1] : null;
  if (restore) {
    if (process.env.SEED_CONFIRM_HOST !== host) { console.error(`Refusing: set SEED_CONFIRM_HOST=${host} to confirm the target host.`); process.exit(1); }
    if (!database || process.env.SEED_CONFIRM_DATABASE !== database) { console.error(`Refusing: set SEED_CONFIRM_DATABASE=${database || '<database name>'} to confirm the target database.`); process.exit(1); }
  }
  const { max, ...clientCfg } = cfg;
  const client = new Client(restore ? clientCfg : { ...clientCfg, options: '-c default_transaction_read_only=on' });
  await client.connect();
  try {
    console.log(`${restore ? 'RESTORE-LEGACY' : 'Read-only check'} against database "${(await client.query('select current_database() d')).rows[0].d}" on ${host}.`);
    if (!restore) {
      await client.query('begin isolation level repeatable read read only');
      const r = await exporter.verify(client);
      await client.query('commit');
      const { data, ...rest } = r;
      console.log(JSON.stringify(rest, null, 2));
      if (out) {
        if (!data) { console.error('No document in the content tables; nothing to write.'); process.exitCode = 1; return; }
        if (!r.ok && !process.argv.includes('--allow-mismatch')) { console.error('Not writing the file: cms_content differs from the tables. Run with --restore-legacy first, or --allow-mismatch to export the table version anyway.'); process.exitCode = 1; return; }
        fs.writeFileSync(out, JSON.stringify({ version: r.version, data }, null, 2), { flag: 'wx' });
        console.log(`Wrote ${out}`);
      }
      if (!r.ok && r.tables) process.exitCode = 2;
      return;
    }
    await client.query('begin');
    try {
      const res = await exporter.restoreLegacy(client);
      await client.query('commit');
      console.log(`RESULT: ${JSON.stringify(res)}`);
    } catch (e) {
      await client.query('rollback');
      console.error(`RESULT: rolled back, nothing written. ${e.message}`);
      process.exitCode = 1;
    }
  } finally { await client.end(); }
}
main().catch((e) => { console.error(e.message); process.exit(1); });
