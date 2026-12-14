const { Pool } = require('pg');
const { db } = require('./env');
const AppError = require('../utils/AppError');

let pool = null;

/** True only when connection details were supplied via environment variables. */
const isConfigured = () => Boolean(db.connectionString || (db.host && db.database && db.user));

/** Lazily creates the pool, so the app can start before a database exists. */
function getPool() {
  if (!isConfigured()) return null;
  if (!pool) {
    pool = new Pool({ ...db, connectionTimeoutMillis: 3000 });
    pool.on('error', (err) => console.error('Unexpected PostgreSQL pool error:', err.message));
  }
  return pool;
}

/** Returns 'not_configured' | 'up' | 'down'. Never throws. */
async function checkConnection() {
  const p = getPool();
  if (!p) return 'not_configured';
  try {
    await p.query('SELECT 1');
    return 'up';
  } catch {
    return 'down';
  }
}

// ---- Query interface used by repositories: { query(sql, params), transaction(fn(tx)) } ----
// `adapter` is normally built from the pg pool; tests inject a PGlite adapter via setAdapter().
let adapter = null;
const wrap = (c) => ({ query: async (sql, params) => { const r = await c.query(sql, params); return { rows: r.rows, rowCount: r.rowCount }; } });

function pgAdapter(p) {
  return {
    ...wrap(p),
    async transaction(fn) {
      const c = await p.connect();
      try {
        await c.query('BEGIN');
        const out = await fn(wrap(c));
        await c.query('COMMIT');
        return out;
      } catch (e) {
        await c.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    },
  };
}

function getAdapter() {
  if (adapter) return adapter;
  const p = getPool();
  if (!p) throw new AppError('PostgreSQL is not configured', 503, 'DATABASE_NOT_CONFIGURED');
  adapter = pgAdapter(p);
  return adapter;
}

const setAdapter = (a) => { adapter = a; };
const query = (sql, params) => getAdapter().query(sql, params);
const transaction = (fn) => getAdapter().transaction(fn);

async function closePool() {
  adapter = null;
  if (pool) {
    await pool.end();
    pool = null;
  }
}

/** True when a database can be queried: configured through the environment, or a test adapter is installed. */
const isAvailable = () => Boolean(adapter) || isConfigured();

module.exports = { isAvailable, isConfigured, getPool, checkConnection, closePool, query, transaction, setAdapter };
