// Import judgments from a JSON file into the legal library as DRAFTS (see src/legal/judgment-feed.js for the shape).
//   node scripts/import-judgments.js --file judgments.json            DRY RUN: reports what would be created, writes nothing
//   IMPORT_CONFIRM_HOST=<host> IMPORT_CONFIRM_DATABASE=<database> node scripts/import-judgments.js --file judgments.json --apply
const fs = require('node:fs');
const { Client } = require('pg');
require('dotenv').config({ quiet: true });
const { resolveDbConfig, dbHostOf } = require('../src/config/db-env');
const { ingest } = require('../src/legal/judgment-feed');

const EXPECTED_DATABASE = 'nyaya_v3';
const EXPECTED_USER = 'nyaya_v3_dev';

(async () => {
  const i = process.argv.indexOf('--file');
  if (i < 0 || !process.argv[i + 1]) { console.error('Give the file: --file judgments.json'); process.exit(1); }
  let items;
  try { const j = JSON.parse(fs.readFileSync(process.argv[i + 1], 'utf8')); items = Array.isArray(j) ? j : j.items; } catch (e) { console.error(`Cannot read the file: ${e.message}`); process.exit(1); }
  const apply = process.argv.includes('--apply');
  const cfg = resolveDbConfig();
  const client = new Client({ ...cfg });
  if (apply) {
    const url = cfg.connectionString && new URL(cfg.connectionString);
    const database = url ? decodeURIComponent(url.pathname.replace(/^\//, '')) : cfg.database;
    const user = url ? decodeURIComponent(url.username) : cfg.user;
    if (database !== EXPECTED_DATABASE || user !== EXPECTED_USER) { console.error(`Refusing: this script only writes to ${EXPECTED_DATABASE} as ${EXPECTED_USER}.`); process.exit(1); }
    if (process.env.IMPORT_CONFIRM_HOST !== dbHostOf(cfg) || process.env.IMPORT_CONFIRM_DATABASE !== database) { console.error('Refusing: set IMPORT_CONFIRM_HOST and IMPORT_CONFIRM_DATABASE to the exact host and database you mean.'); process.exit(1); }
  }
  await client.connect();
  try {
    if (!apply) await client.query('begin read only');
    const db = { query: (s, p) => client.query(s, p), transaction: async (fn) => { await client.query('begin'); try { const r = await fn({ query: (s, p) => client.query(s, p) }); await client.query('commit'); return r; } catch (e) { await client.query('rollback'); throw e; } } };
    const r = await ingest(db, items, { apply });
    console.log(`${apply ? 'Created' : 'Would create'} ${r.created} draft judgment(s). Skipped ${r.skipped.length}, unusable ${r.invalid.length}.`);
    r.skipped.forEach((s) => console.log(`  skipped: ${s.caseName} (${s.why})`));
    r.invalid.forEach((s) => console.log(`  unusable #${s.index}: ${s.why}`));
    if (!apply) console.log('DRY RUN: nothing written. Re-run with --apply to import as drafts.');
  } finally { await client.end(); }
})().catch((e) => { console.error(`Failed: ${e.message}`); process.exit(1); });
