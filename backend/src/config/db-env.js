// Resolves PostgreSQL connection settings from environment variables. Pure function: reads nothing but `env`.
//
// Precedence (highest first):
//   1. DATABASE_URL            a full connection string; if set, the individual variables below are ignored
//   2. DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD, DB_SSL    (preferred names)
//   3. PGHOST, PGPORT, PGDATABASE, PGUSER, PGPASSWORD, PGSSL      (older names, still supported)
// Individual variables are resolved one by one: a DB_* value wins over the matching PG* value, and a
// PG* value fills in anything DB_* leaves unset. Empty strings count as unset.
// DB_POOL_MAX / PGPOOL_MAX set the pool size (default 5: the shared development role allows 10 connections, so a
// default of 10 could use them all and lock out pgAdmin, scripts and a second server).
const DEFAULT_POOL_MAX = 5;

const pick = (...values) => values.find((v) => v !== undefined && v !== null && String(v).trim() !== '');

function resolveDbConfig(env = process.env) {
  const connectionString = pick(env.DATABASE_URL);
  const port = parseInt(pick(env.DB_PORT, env.PGPORT), 10) || 5432;
  const ssl = String(pick(env.DB_SSL, env.PGSSL) || 'false').trim().toLowerCase() === 'true';
  return {
    connectionString,
    host: connectionString ? undefined : pick(env.DB_HOST, env.PGHOST),
    port,
    database: connectionString ? undefined : pick(env.DB_NAME, env.PGDATABASE),
    user: connectionString ? undefined : pick(env.DB_USER, env.PGUSER),
    password: connectionString ? undefined : pick(env.DB_PASSWORD, env.PGPASSWORD),
    ssl: ssl ? { rejectUnauthorized: false } : false,
    max: parseInt(pick(env.DB_POOL_MAX, env.PGPOOL_MAX), 10) || DEFAULT_POOL_MAX,
  };
}

/** The host name only (never credentials), for safe display and the migration safety check. */
function dbHostOf(cfg) {
  if (cfg.connectionString) {
    try { return new URL(cfg.connectionString).hostname; } catch { return undefined; }
  }
  return cfg.host;
}

module.exports = { resolveDbConfig, dbHostOf };
