// Test database: PGlite is a real PostgreSQL engine running in-process, so the actual migration files,
// constraints, row locks and transactions are exercised. It is used ONLY by tests, never by the app.
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const db = require('../../src/config/database');

const MIGRATIONS = path.join(__dirname, '..', '..', 'migrations');

const wrap = (c) => ({
  query: async (sql, params) => {
    const r = await c.query(sql, params);
    return { rows: r.rows, rowCount: r.affectedRows || r.rows.length };
  },
});

async function setupDatabase() {
  const pg = new PGlite();
  // The CMS developer's `admins` table (supabase/schema.sql) is created without the auth.users reference.
  await pg.exec('create table public.admins (user_id uuid primary key)');
  for (const f of fs.readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql')).sort()) {
    await pg.exec(fs.readFileSync(path.join(MIGRATIONS, f), 'utf8'));
  }
  db.setAdapter({ ...wrap(pg), transaction: (fn) => pg.transaction((tx) => fn(wrap(tx))) });
  return pg;
}

module.exports = { setupDatabase };
