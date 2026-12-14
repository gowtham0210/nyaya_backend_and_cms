// Applies backend/migrations/*.sql in order and records them in public.schema_migrations.
// SAFETY: writes nothing unless run with --apply AND BOTH confirmations match the configured target:
//   MIGRATE_CONFIRM_HOST     must equal the database host
//   MIGRATE_CONFIRM_DATABASE must equal the database name
// so a migration cannot hit the wrong (e.g. production) database by accident. Both are checked before connecting.
//   node scripts/migrate.js            -> dry run, READ-ONLY: lists pending migrations. The session is opened
//                                         read-only, so the server itself rejects any write; the tracking table
//                                         is not created (if it is missing, every migration is pending).
//   MIGRATE_CONFIRM_HOST=<host> MIGRATE_CONFIRM_DATABASE=<database> node scripts/migrate.js --apply
// After connecting, --apply also checks the identity the SERVER reports (current_database(), current_user)
// against EXPECTED_DATABASE / EXPECTED_USER below, and refuses to write anything if either differs.
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
require('dotenv').config({ quiet: true });
const { resolveDbConfig, dbHostOf } = require('../src/config/db-env');

// The only target this runner may apply to (approved by the team). Change deliberately, in code review.
const EXPECTED_DATABASE = 'nyaya_v3';
const EXPECTED_USER = 'nyaya_v3_dev';

const DIR = path.join(__dirname, '..', 'migrations');
const files = () => fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();

/** The database name only (never credentials), from DATABASE_URL or DB_NAME / PGDATABASE. */
function dbNameOf(cfg) {
  if (cfg.connectionString) {
    try { return decodeURIComponent(new URL(cfg.connectionString).pathname.replace(/^\//, '')) || undefined; } catch { return undefined; }
  }
  return cfg.database;
}

async function main() {
  const cfg = resolveDbConfig(process.env);
  const host = dbHostOf(cfg);
  const database = dbNameOf(cfg);
  if (!host) {
    console.log('No database configured (DATABASE_URL / DB_* / PG*). Migrations found:\n' + files().map((f) => '  - ' + f).join('\n'));
    return;
  }
  const apply = process.argv.includes('--apply');
  if (apply) {
    // Both confirmations are checked BEFORE any connection is opened.
    if (process.env.MIGRATE_CONFIRM_HOST !== host) {
      console.error(`Refusing to apply: set MIGRATE_CONFIRM_HOST=${host} to confirm the target host.`);
      process.exit(1);
    }
    if (!database || process.env.MIGRATE_CONFIRM_DATABASE !== database) {
      console.error(`Refusing to apply: set MIGRATE_CONFIRM_DATABASE=${database || '<database name>'} to confirm the target database.`);
      process.exit(1);
    }
  }
  const { max, ...clientCfg } = cfg; // pool size does not apply to a single Client
  // Dry run: ask the server for a read-only session, so even a bug here could not write anything.
  const client = new Client(apply ? clientCfg : { ...clientCfg, options: '-c default_transaction_read_only=on' });
  await client.connect();
  if (apply) {
    // Runtime identity safeguard: trust what the server says we are connected to, not just the configuration.
    // Runs BEFORE schema_migrations is created or any migration SQL is executed.
    const id = (await client.query('select current_database() as d, current_user as u')).rows[0];
    if (id.d !== EXPECTED_DATABASE || id.u !== EXPECTED_USER) {
      console.error(`Refusing to apply: connected to database "${id.d}" as user "${id.u}", expected database "${EXPECTED_DATABASE}" as user "${EXPECTED_USER}". Nothing was written.`);
      await client.end().catch(() => {});
      process.exit(1);
    }
  }
  const trackingExists = (await client.query("select to_regclass('public.schema_migrations') as t")).rows[0].t !== null;
  if (apply && !trackingExists) {
    await client.query('create table if not exists public.schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  }
  const done = trackingExists || apply
    ? new Set((await client.query('select name from public.schema_migrations')).rows.map((r) => r.name))
    : new Set(); // dry run and no tracking table yet: nothing has been applied
  if (!apply) {
    const db = (await client.query('select current_database() as d')).rows[0].d;
    console.log(`Dry run (read-only) against database "${db}" on ${host}. Tracking table ${trackingExists ? 'exists' : 'does not exist yet; all migrations are pending'}.`);
  }
  for (const f of files().filter((x) => !done.has(x))) {
    if (!apply) { console.log('pending:', f); continue; }
    await client.query('begin');
    try {
      await client.query(fs.readFileSync(path.join(DIR, f), 'utf8'));
      await client.query('insert into public.schema_migrations(name) values ($1)', [f]);
      await client.query('commit');
      console.log('applied:', f);
    } catch (e) {
      await client.query('rollback');
      throw e;
    }
  }
  await client.end();
}
main().catch((e) => { console.error(e.message); process.exit(1); });
