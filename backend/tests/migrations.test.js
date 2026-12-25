const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { setupDatabase } = require('./helpers/db');

let pg;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });

const TABLES = ['user_profiles', 'user_settings', 'saved_items', 'read_items', 'quiz_sessions', 'quiz_session_answers', 'user_stats', 'streak_days', 'reward_transactions', 'user_achievements', 'exam_attempts', 'exam_attempt_answers', 'league_memberships', 'league_seasons', 'league_season_results', 'battles', 'battle_players', 'battle_answers', 'user_avatars'];

test('all migrations apply on a clean database', async () => {
  const r = await pg.query(`select table_name from information_schema.tables where table_schema = 'public'`);
  const have = new Set(r.rows.map((x) => x.table_name));
  for (const t of TABLES) assert.ok(have.has(t), `missing table ${t}`);
});

test('Row Level Security is enabled on every new table (Supabase public API cannot reach them)', async () => {
  const r = await pg.query(`select relname, relrowsecurity from pg_class where relname = any($1::text[]) and relkind = 'r'`, [TABLES]);
  assert.strictEqual(r.rows.length, TABLES.length);
  for (const row of r.rows) assert.strictEqual(row.relrowsecurity, true, `${row.relname} has RLS off`);
  const policies = await pg.query(`select count(*)::int as n from pg_policies where schemaname = 'public' and tablename = any($1::text[])`, [TABLES]);
  assert.strictEqual(policies.rows[0].n, 0, 'no policies: deny by default');
});

test('database constraints reject invalid rows', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  await pg.query('insert into public.user_profiles (user_id) values ($1)', [id]);
  await assert.rejects(pg.query(`update public.user_profiles set status = 'banned' where user_id = $1`, [id]));
  await assert.rejects(pg.query(`insert into public.user_settings (user_id, reminder_hour) values ($1, 30)`, [id]));
  await assert.rejects(pg.query(`insert into public.saved_items (user_id, item_type, item_id) values ($1, 'video', 'x')`, [id]));
  await assert.rejects(pg.query('insert into public.user_stats (user_id, xp_total) values ($1, -5)', [id]));
});
