// Development only: the real app on a LOCAL database that is saved to disk (backend/.localdb), with the real Ask Senior model from .env.
//   node scripts/local-stack.js [port]        (default 5000)
// PGlite is a real PostgreSQL engine running inside this process. Use it when no hosted database is reachable. It is NOT for production.
// First run: applies every migration (except the pgvector one), publishes the bundled CMS content, imports the law library from it and
// APPROVES it (demo content, not reviewed by a lawyer), creates a demo admin and learner (passwords go to .localdb/logins.txt, never printed),
// and switches Ask Senior on with a $5 daily cap. Later runs keep the data and only start the server.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
for (const k of ['DATABASE_URL', 'DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD', 'DB_SSL', 'PGHOST', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGPASSWORD']) process.env[k] = ''; // never a real database
process.env.CONTENT_SOURCE = 'mock';
const { PGlite } = require('@electric-sql/pglite');
const db = require('../src/config/database');
const config = require('../src/config/env');

const ROOT = path.join(__dirname, '..', '.localdb');
const port = Number(process.argv[2]) || 5000;
config.jwt.secret = config.jwt.secret || crypto.createHash('sha256').update(ROOT).digest('hex');
config.auth.allowSupabase = false;
config.corsOrigins = { includes: (o) => /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(String(o)) };
for (const k of Object.keys(config.security.rateLimits)) config.security.rateLimits[k].max = 100000;

const wrap = (c) => ({ query: async (sql, p) => { const r = await c.query(sql, p); return { rows: r.rows, rowCount: r.affectedRows || r.rows.length }; } });

(async () => {
  fs.mkdirSync(ROOT, { recursive: true });
  const pg = new PGlite(path.join(ROOT, 'pg'));
  await pg.waitReady;
  const fresh = (await pg.query("select to_regclass('public.admins') as t")).rows[0].t === null;
  if (fresh) {
    await pg.exec('create table public.admins (user_id uuid primary key)');
    const dir = path.join(__dirname, '..', 'migrations');
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql') && !/_pgvector\.sql$/.test(x)).sort()) await pg.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
  }
  db.setAdapter({ ...wrap(pg), transaction: (fn) => pg.transaction((tx) => fn(wrap(tx))) });
  const app = require('../src/app');
  const server = app.listen(port, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${port}/api/v1`;
  const call = async (m, p, b, t) => { const r = await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };

  if (fresh) {
    const pw = () => `Local-${crypto.randomBytes(9).toString('base64url')}-9!`;
    const adminPw = pw(), learnerPw = pw();
    const a = await call('POST', '/auth/register', { email: 'admin@local.test', password: adminPw, name: 'Local Admin' });
    if (a.status !== 201) throw new Error(`admin: ${JSON.stringify(a.body)}`);
    await pg.query("update public.auth_accounts set role = 'admin' where user_id = $1", [a.body.data.user.id]);
    await call('POST', '/auth/register', { email: 'learner@local.test', password: learnerPw, name: 'Local Learner' });
    const login = await call('POST', '/auth/login', { email: 'admin@local.test', password: adminPw });
    const pub = await call('PUT', '/admin/cms/content', { data: require('../src/data/seed/cms-content.json'), note: 'local seed' }, login.body.data.accessToken);
    if (pub.status !== 200) throw new Error(`publish: ${JSON.stringify(pub.body)}`);
    const { importFromCms } = require('../src/legal/import-cms');
    const imp = await importFromCms({ ...wrap(pg), transaction: (fn) => pg.transaction((tx) => fn(wrap(tx))) }, { apply: true });
    console.log('law import:', imp.status, JSON.stringify(imp.summary));
    // Demo only: approve the imported drafts so Ask Senior can use them. Real content must be reviewed in the CMS.
    const by = a.body.data.user.id;
    await pg.query("update public.law_acts set review_status = 'approved', reviewed_at = now(), reviewed_by = $1 where review_status = 'draft'", [by]);
    await pg.query("update public.law_section_versions set review_status = 'approved', reviewed_at = now(), reviewed_by = $1 where review_status = 'draft'", [by]);
    await pg.query("update public.law_old_new_map set review_status = 'approved', reviewed_at = now(), reviewed_by = $1 where review_status = 'draft'", [by]);
    await pg.query("update public.law_judgments j set review_status = 'approved', reviewed_at = now(), reviewed_by = $1 where review_status = 'draft' and exists (select 1 from public.law_judgment_citations c where c.judgment_id = j.id)", [by]);
    await pg.query('update public.chat_service_state set enabled = true, free_daily_questions = 5, daily_cap_micro_usd = 5000000');
    fs.writeFileSync(path.join(ROOT, 'logins.txt'), `admin@local.test\n${adminPw}\nlearner@local.test\n${learnerPw}\n`);
  }
  const n = async (t) => (await pg.query(`select count(*)::int as n from public.${t}`)).rows[0].n;
  console.log(`LOCAL stack ready: ${base}  (provider=${config.chat.provider}; sections ${await n('law_sections')}, judgments ${await n('law_judgments')}). Logins: backend/.localdb/logins.txt`);
})().catch((e) => { console.error(e); process.exit(1); });
