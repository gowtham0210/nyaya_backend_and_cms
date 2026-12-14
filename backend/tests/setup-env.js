// Preloaded by `npm test` (node --require). Blanks every database variable BEFORE dotenv runs, so the test
// suite can never connect to a real or shared database, whatever is in the developer's .env.
// (dotenv does not override variables that are already set, and empty values count as unset.)
for (const k of ['DATABASE_URL', 'DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD', 'DB_SSL', 'DB_POOL_MAX',
  'PGHOST', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGSSL', 'PGPOOL_MAX']) {
  process.env[k] = '';
}
// Same for content and auth: tests use the bundled seed data and their own test secrets, never a developer's
// real Supabase project from .env.
process.env.CONTENT_SOURCE = 'mock';
for (const k of ['SUPABASE_URL', 'SUPABASE_KEY', 'SUPABASE_JWT_SECRET', 'CORS_ORIGINS']) process.env[k] = '';
