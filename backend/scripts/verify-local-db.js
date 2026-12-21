// Read-only check of the LOCAL database named in backend/.env.local. It reads ONLY that file (never backend/.env), refuses
// anything that is not this computer or that uses the production tunnel port 5434, opens a read-only session, and prints
// no password or secret. Nothing is created, changed or applied.
//   node scripts/verify-local-db.js
const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');
const { Client } = require('pg');

const file = path.join(__dirname, '..', '.env.local');
if (!fs.existsSync(file)) { console.error('backend/.env.local does not exist.'); process.exit(1); }
const env = dotenv.parse(fs.readFileSync(file));
const need = ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'];
const missing = need.filter((k) => !env[k]);
console.log(`Target from .env.local: host=${env.DB_HOST} port=${env.DB_PORT} database=${env.DB_NAME} user=${env.DB_USER} password=${env.DB_PASSWORD ? 'set' : 'EMPTY'}`);
if (missing.length) { console.error(`Fill in: ${missing.join(', ')}`); process.exit(1); }
if (!['127.0.0.1', 'localhost', '::1'].includes(env.DB_HOST)) { console.error('Refusing: DB_HOST is not this computer.'); process.exit(1); }
if (String(env.DB_PORT) === '5434') { console.error('Refusing: port 5434 is the production tunnel.'); process.exit(1); }

(async () => {
  const c = new Client({ host: env.DB_HOST, port: Number(env.DB_PORT), database: env.DB_NAME, user: env.DB_USER, password: env.DB_PASSWORD, ssl: env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false, connectionTimeoutMillis: 8000 });
  try { await c.connect(); } catch (e) { console.error(`Could not connect: ${e.code || ''} ${e.message}`); process.exit(2); }
  try {
    await c.query('set default_transaction_read_only = on');
    const id = (await c.query(`select current_database() db, current_user usr, inet_server_port() port, inet_server_addr()::text addr, current_setting('server_version') ver`)).rows[0];
    console.log(`Connected: database=${id.db} user=${id.usr} server_port=${id.port} server_addr=${id.addr} PostgreSQL ${id.ver}`);
    const tracking = (await c.query(`select to_regclass('public.schema_migrations') t`)).rows[0].t;
    const files = fs.readdirSync(path.join(__dirname, '..', 'migrations')).filter((f) => f.endsWith('.sql')).sort();
    if (!tracking) console.log('Migration tracking table: MISSING (no migrations recorded)');
    else {
      const applied = new Set((await c.query('select name from public.schema_migrations')).rows.map((r) => r.name));
      const pending = files.filter((f) => !applied.has(f));
      console.log(`Migrations: ${applied.size} applied, ${files.length} in the repo, pending: ${pending.length ? pending.join(', ') : 'none'}`);
    }
    const t = (await c.query(`select table_name from information_schema.tables where table_schema='public' and table_name in ('legal_faq_categories','legal_faqs','auth_accounts','cms_content','profiles') order by 1`)).rows.map((r) => r.table_name);
    console.log(`Key tables present: ${t.join(', ') || 'none'}`);
    if (t.includes('legal_faqs')) console.log(`Legal FAQs: ${(await c.query('select count(*)::int n from public.legal_faq_categories')).rows[0].n} categories, ${(await c.query('select count(*)::int n from public.legal_faqs')).rows[0].n} FAQs`);
    if (t.includes('auth_accounts')) {
      const a = (await c.query(`select count(*)::int total, count(*) filter (where role = 'admin')::int admins from public.auth_accounts`)).rows[0];
      console.log(`Accounts: ${a.total} total, ${a.admins} admin(s)`);
    }
    console.log('Read-only check finished. Nothing was changed.');
  } finally { await c.end(); }
})().catch((e) => { console.error(`Check failed: ${e.message}`); process.exit(1); });
