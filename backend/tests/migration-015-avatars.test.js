// Migration 015 (user_avatars) at the database level, on the in-memory PostgreSQL with the real migration files.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { setupDatabase } = require('./helpers/db');

let pg;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });

const one = async (sql, p) => (await pg.query(sql, p)).rows[0];
const newUser = async () => {
  const id = crypto.randomUUID();
  await pg.query("insert into public.user_profiles (user_id, email, name) values ($1, $2, 'Learner')", [id, `${id}@example.com`]);
  return id;
};
const png = (n = 40) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(n, 7)]);
const insert = (id, buf, type = 'image/png', size = buf.length) =>
  pg.query('insert into public.user_avatars (user_id, content_type, data, byte_size) values ($1, $2, $3, $4)', [id, type, buf, size]);

test('the table has the documented columns, one picture per user, RLS on and no policy', async () => {
  const cols = (await pg.query("select column_name, is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'user_avatars' order by column_name")).rows;
  assert.deepStrictEqual(cols.map((c) => c.column_name), ['byte_size', 'content_type', 'created_at', 'data', 'id', 'updated_at', 'user_id']);
  assert.ok(cols.every((c) => c.is_nullable === 'NO' || c.is_nullable === 'no'));
  assert.strictEqual((await one("select relrowsecurity from pg_class where oid = 'public.user_avatars'::regclass")).relrowsecurity, true);
  assert.strictEqual((await one("select count(*)::int n from pg_policies where tablename = 'user_avatars'")).n, 0);
  const pk = await one("select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey) where i.indrelid = 'public.user_avatars'::regclass and i.indisprimary");
  assert.strictEqual(pk.attname, 'user_id');
});

test('insert, read back, replace in place (one row), and the record id and creation time stay', async () => {
  const u = await newUser();
  await insert(u, png());
  const a = await one('select id, created_at, updated_at, byte_size, data from public.user_avatars where user_id = $1', [u]);
  assert.match(a.id, /^[0-9a-f-]{36}$/);
  assert.strictEqual(a.byte_size, png().length);
  assert.ok(Buffer.compare(Buffer.from(a.data), png()) === 0);
  await new Promise((r) => setTimeout(r, 20));
  const bigger = png(100);
  await pg.query(`insert into public.user_avatars (user_id, content_type, data, byte_size) values ($1, 'image/png', $2, $3)
    on conflict (user_id) do update set content_type = excluded.content_type, data = excluded.data, byte_size = excluded.byte_size, updated_at = now()`, [u, bigger, bigger.length]);
  const b = await one('select id, created_at, updated_at, byte_size from public.user_avatars where user_id = $1', [u]);
  assert.strictEqual(b.id, a.id);
  assert.strictEqual(new Date(b.created_at).getTime(), new Date(a.created_at).getTime());
  assert.ok(new Date(b.updated_at) > new Date(a.updated_at));
  assert.strictEqual(b.byte_size, bigger.length);
  assert.strictEqual((await one('select count(*)::int n from public.user_avatars where user_id = $1', [u])).n, 1);
});

test('a second picture row for the same user is refused', async () => {
  const u = await newUser();
  await insert(u, png());
  await assert.rejects(insert(u, png(60)), /duplicate key|unique/i);
});

test('constraints: unknown user, wrong type, empty, over 2 MB, size that does not match the bytes', async () => {
  const u = await newUser();
  await assert.rejects(insert(crypto.randomUUID(), png()), /foreign key|violates/i);
  await assert.rejects(insert(u, png(), 'image/gif'), /check|violates/i);
  await assert.rejects(insert(u, png(), 'image/svg+xml'), /check|violates/i);
  await assert.rejects(insert(u, Buffer.alloc(0), 'image/png', 0), /check|violates/i);
  const big = Buffer.alloc(2 * 1024 * 1024 + 1, 1);
  await assert.rejects(insert(u, big, 'image/png', big.length), /check|violates/i);
  await assert.rejects(insert(u, png(), 'image/png', 5), /user_avatars_size_matches_data|check/i);
  for (const t of ['image/jpeg', 'image/webp']) { // the other two allowed types
    const v = await newUser();
    await insert(v, png(), t);
  }
  assert.strictEqual((await one('select count(*)::int n from public.user_avatars where user_id = $1', [u])).n, 0);
  const exactly = Buffer.alloc(2 * 1024 * 1024, 1); // 2 MB exactly is allowed
  await insert(u, exactly, 'image/png', exactly.length);
});

test('deleting the picture leaves the user; deleting the user removes the picture; other users are untouched', async () => {
  const a = await newUser(); const b = await newUser(); const c = await newUser();
  await insert(a, png()); await insert(b, png()); await insert(c, png());
  const before = (await one('select count(*)::int n from public.user_profiles')).n;
  await pg.query('delete from public.user_avatars where user_id = $1', [a]);
  assert.strictEqual((await one('select count(*)::int n from public.user_profiles where user_id = $1', [a])).n, 1);
  await pg.query('delete from public.user_profiles where user_id = $1', [b]); // cascade
  assert.strictEqual((await one('select count(*)::int n from public.user_avatars where user_id = $1', [b])).n, 0);
  assert.strictEqual((await one('select count(*)::int n from public.user_avatars where user_id = $1', [c])).n, 1);
  assert.strictEqual((await one('select count(*)::int n from public.user_profiles')).n, before - 1);
});

test('the migration is purely additive: it creates one table and touches no existing table', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'migrations', '015_user_avatars.sql'), 'utf8')
    .split('\n').filter((l) => !l.trim().startsWith('--')).join('\n'); // the rollback lives in comments
  assert.deepStrictEqual([...sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(\S+)/gi)].map((m) => m[1]), ['public.user_avatars']);
  assert.ok(!/\b(drop|truncate|delete\s+from|update\s)\b/i.test(sql), 'no destructive statement');
  assert.ok(!/alter\s+table\s+(?!public\.user_avatars)/i.test(sql), 'no other table is altered');
});
