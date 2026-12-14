// Loads the bundled CMS seed document into public.cms_content (only if it is empty).
//   node scripts/seed-content.js            -> DRY RUN, read-only session: validates and reports, writes nothing
//   SEED_CONFIRM_HOST=<host> SEED_CONFIRM_DATABASE=<database> node scripts/seed-content.js --apply
// With --apply it first checks, before connecting, that both confirmations match the configured target, and after
// connecting that the server reports the expected database and user. It never overwrites existing content.
const path = require('path');
const { Client } = require('pg');
require('dotenv').config({ quiet: true });
const { resolveDbConfig, dbHostOf } = require('../src/config/db-env');
const { seedContent } = require('../src/content/seed-content');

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
  const line = (s) => console.log(s);
  const lists = Object.entries(r.counts || {}).map(([k, v]) => `${k}=${v}`).join(', ');
  if (r.counts) line(`Document: ${r.bytes} bytes, sha256 ${r.sha256 || '(not computed)'}\nContents: ${lists}`);
  for (const w of r.warnings || []) line(`warning: ${w}`);
  const mode = r.dryRun ? 'DRY RUN (nothing written): ' : '';
  switch (r.status) {
    case 'invalid': line('RESULT: invalid document, nothing written:'); r.errors.forEach((e) => line(`  - ${e}`)); break;
    case 'would-seed': line(`${mode}cms_content is empty, so --apply would insert the document as version 1 and add history entry 1.`); break;
    case 'seeded': line('RESULT: seeded. cms_content version 1 and history entry 1 were written in one transaction.'); break;
    case 'exists': line(`${mode}RESULT: content already exists (version ${r.version}, updated ${new Date(r.updatedAt).toISOString()}). Nothing was changed; existing content is never overwritten.`); break;
    case 'inconsistent': line(`${mode}RESULT: cms_content is empty but cms_content_history has ${r.historyRows} row(s). Nothing was changed; a person must decide how to repair this.`); break;
    default: line(`RESULT: ${r.status}`);
  }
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
  const doc = require(path.join('..', 'src', 'data', 'seed', 'cms-content.json'));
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
    console.log(`${apply ? 'APPLY' : 'Dry run (read-only)'} against database "${id.d}" on ${host}.`);
    const db = {
      query: (sql, p) => client.query(sql, p),
      async transaction(fn) {
        await client.query('begin');
        try { const out = await fn({ query: (sql, p) => client.query(sql, p) }); await client.query('commit'); return out; }
        catch (e) { await client.query('rollback').catch(() => {}); throw e; }
      },
    };
    const result = await seedContent(db, doc, { apply });
    print(result);
    if (result.status === 'invalid' || result.status === 'inconsistent') process.exitCode = 2;
  } finally {
    await client.end().catch(() => {});
  }
}
main().catch((e) => { console.error(e.message); process.exit(1); });
