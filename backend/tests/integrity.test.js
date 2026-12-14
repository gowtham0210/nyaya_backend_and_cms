const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { setupDatabase } = require('./helpers/db');
const { runChecks } = require('../src/db/integrity');

let pg;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });
const failing = async () => (await runChecks(pg)).filter((r) => !r.ok).map((r) => r.name);

test('a clean database passes every check', async () => {
  assert.deepStrictEqual(await failing(), []);
});

test('the checks only read: no statement other than SELECT is issued', async () => {
  const seen = [];
  await runChecks({ query: (s, p) => { seen.push(s.trim().split(/\s+/)[0].toLowerCase()); return pg.query(s, p); } });
  assert.ok(seen.length > 10);
  assert.deepStrictEqual([...new Set(seen)], ['select']);
});

test('real inconsistencies are detected', async () => {
  const id = crypto.randomUUID();
  await pg.query(`insert into public.user_profiles (user_id, email) values ($1, 'a@example.com')`, [id]); // no stats, no settings
  await pg.query(`insert into public.auth_accounts (user_id, email, password_hash) values ($1, 'b@example.com', '$2a$10$${'a'.repeat(53)}')`, [id]); // e-mail differs
  // the database mirrors the login e-mail into the profile, so the mismatch has to be made behind its back
  await pg.query(`update public.user_profiles set email = 'a@example.com' where user_id = $1`, [id]);
  await pg.query(`insert into public.cms_content (id, data, version) values (1, '{"a":1}', 3)`);
  await pg.query(`insert into public.cms_content_history (version, data) values (1, '{"a":0}'), (3, '{"a":2}')`);
  const bad = await failing();
  for (const expected of ['every live profile has a stats row', 'every active profile has a settings row', 'profile e-mail matches the login e-mail',
    'history has no gaps (versions 1..N)', 'live document equals the newest history entry']) assert.ok(bad.includes(expected), `not detected: ${expected}`);
  await pg.query(`update public.user_profiles set status = 'deactivated' where user_id = $1`, [id]);
  await pg.query(`with f as (select gen_random_uuid() as id), s as (insert into public.auth_sessions (id, user_id) select f.id, $1 from f)
    insert into public.auth_refresh_tokens (user_id, token_hash, family_id, expires_at) select $1, $2, f.id, now() + interval '1 day' from f`, [id, 'a'.repeat(64)]);
  assert.ok((await failing()).includes('no active session belongs to a deactivated or deleted profile'));
});

// ---------------------------------------------------------------- reward ledger

test('the ledger checks pass when totals equal the ledger and catch every kind of mismatch', async () => {
  const id = crypto.randomUUID();
  await pg.query(`insert into public.user_profiles (user_id, email) values ($1, 'l@example.com')`, [id]);
  await pg.query(`insert into public.user_stats (user_id, xp_total, coins_total) values ($1, 60, 0)`, [id]).catch(() => pg.query(`update public.user_stats set xp_total = 60 where user_id = $1`, [id]));
  await pg.query(`update public.user_stats set xp_total = 60, coins_total = 0 where user_id = $1`, [id]);
  await pg.query(`insert into public.reward_transactions (user_id, kind, amount, reason, source_type, source_id) values ($1, 'xp', 50, 'exam_completion', 'daily', 'd1'), ($1, 'xp', 10, 'exam_score_bonus', 'daily', 'd1')`, [id]);
  const ok = await failing();
  for (const n of ['stored XP equals the XP ledger for every learner', 'stored coins equal the coin ledger for every learner']) assert.ok(!ok.includes(n), n);
  await pg.query(`update public.user_stats set xp_total = 61, coins_total = 5 where user_id = $1`, [id]);
  await pg.query(`insert into public.reward_transactions (user_id, kind, amount, reason, source_type, source_id) values ($1, 'xp', 5, 'x', 'quiz_session', 'no-such'), ($1, 'xp', 5, 'x', 'exam_attempt', 'no-such'), ($1, 'xp', 5, 'x', 'battle', 'no-such'), ($1, 'coins', 1, 'x', 'exam_attempt', 'no-such')`, [id]);
  const bad = await failing();
  for (const n of ['stored XP equals the XP ledger for every learner', 'stored coins equal the coin ledger for every learner', 'quiz rewards point at a completed session of the same learner',
    'exam rewards point at a submitted attempt of the same learner', 'battle rewards point at a completed battle the learner played', 'no exam attempt paid coins (not part of the approved schedule)']) assert.ok(bad.includes(n), `not detected: ${n}`);
  await pg.query('delete from public.reward_transactions where user_id = $1', [id]);
  await pg.query('delete from public.user_profiles where user_id = $1', [id]);
});
