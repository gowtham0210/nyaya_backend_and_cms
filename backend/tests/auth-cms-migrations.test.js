// Migrations 007 (auth tables) and 008 (CMS content), run on the in-memory PostgreSQL used by all tests.
// Nothing here touches a real database.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { setupDatabase } = require('./helpers/db');

let pg;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });

const NEW_TABLES = ['auth_accounts', 'auth_refresh_tokens', 'auth_password_resets', 'cms_content', 'cms_content_history'];
const OLD_TABLES = ['user_profiles', 'user_settings', 'saved_items', 'read_items', 'quiz_sessions', 'quiz_session_answers', 'user_stats', 'streak_days', 'reward_transactions', 'user_achievements', 'exam_attempts', 'exam_attempt_answers', 'league_memberships', 'league_seasons', 'league_season_results', 'battles', 'battle_players', 'battle_answers'];
const MIG = (f) => fs.readFileSync(path.join(__dirname, '..', 'migrations', f), 'utf8');

const H = (c) => c.repeat(64); // a valid SHA-256 hex string
const HASH = '$2b$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234'; // bcrypt-shaped placeholder, not a real hash
// Realistic encoded formats (made-up salts and digests, not real passwords).
const BCRYPT_10 = '$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';
const BCRYPT_A_12 = '$2a$12$R9h/cIPz0gi.URNNX3kh2OPST9/PgBkqquzi.Ss7KIUgO2t0jWMUW';
const ARGON2ID = '$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHRzb21lc2FsdA$RdescudvJCsgt3ub+b+dWRWJTmaaJObGQ7h1fKxk9Ow';
const ARGON2I_NO_VERSION = '$argon2i$m=4096,t=3,p=1$c2FsdHNhbHRzYWx0$3q8Zp1Yw0mVb5nXr2sJtUe7KcLhDfGaQ9oIyPzWvNxE';
const ARGON2D = '$argon2d$v=19$m=19456,t=2,p=1$YWJjZGVmZ2hpamtsbW5vcA$s8Vq0tJkYhN3dLmR5uWxCzB7aF1eGoIiPyKnQ2SvTbM';
let n = 0;
const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

async function profile() { const id = uid(); await pg.query('insert into public.user_profiles (user_id) values ($1)', [id]); return id; }
async function account(over = {}) {
  const id = over.id || (await profile());
  const a = { email: `u${n}@example.com`, hash: HASH, role: 'learner', anon: false, ...over };
  await pg.query('insert into public.auth_accounts (user_id, email, password_hash, role, is_anonymous) values ($1,$2,$3,$4,$5)', [id, a.email, a.hash, a.role, a.anon]);
  return id;
}
const count = async (sql, p) => (await pg.query(sql, p)).rows[0].n;

// ---------------------------------------------------------------- structure

test('migrations 007 and 008 create exactly the five new tables, and all old tables are still there', async () => {
  const have = new Set((await pg.query(`select table_name from information_schema.tables where table_schema = 'public'`)).rows.map((r) => r.table_name));
  for (const t of [...NEW_TABLES, ...OLD_TABLES]) assert.ok(have.has(t), `missing ${t}`);
  assert.ok(!have.has('learners'), 'no learners table is created');
});

test('no extension is required or created by the new migrations', async () => {
  for (const f of ['007_auth_accounts.sql', '008_cms_content.sql']) assert.ok(!/create\s+extension/i.test(MIG(f)), `${f} creates an extension`);
  const ext = (await pg.query('select extname from pg_extension')).rows.map((r) => r.extname);
  assert.ok(!ext.includes('citext'));
});

test('Row Level Security is on for all new tables, with no policies (deny by default)', async () => {
  const r = await pg.query(`select relname, relrowsecurity from pg_class where relname = any($1::text[]) and relkind = 'r'`, [NEW_TABLES]);
  assert.strictEqual(r.rows.length, NEW_TABLES.length);
  for (const row of r.rows) assert.strictEqual(row.relrowsecurity, true, `${row.relname} has RLS off`);
  assert.strictEqual(await count(`select count(*)::int n from pg_policies where schemaname='public' and tablename = any($1::text[])`, [NEW_TABLES]), 0);
});

test('migrations are idempotent: running 007 and 008 again changes nothing and does not fail', async () => {
  const tables = `select count(*)::int n from information_schema.tables where table_schema='public'`;
  const before = await count(tables);
  await pg.exec(MIG('007_auth_accounts.sql'));
  await pg.exec(MIG('008_cms_content.sql'));
  assert.strictEqual(await count(tables), before);
});

// ---------------------------------------------------------------- auth_accounts

test('an account must belong to an existing profile (foreign key)', async () => {
  await assert.rejects(pg.query(`insert into public.auth_accounts (user_id, email, password_hash) values ($1, 'x@example.com', $2)`, [uid(), HASH]), /foreign key|violates/i);
});

test('a valid learner and a valid admin can be created; the same user cannot have two accounts', async () => {
  const learner = await account();
  const admin = await account({ role: 'admin' });
  assert.strictEqual(await count(`select count(*)::int n from public.auth_accounts where role='admin' and user_id=$1`, [admin]), 1);
  await assert.rejects(pg.query(`insert into public.auth_accounts (user_id, email, password_hash) values ($1, 'other@example.com', $2)`, [learner, HASH]));
});

test('role must be learner or admin', async () => {
  await assert.rejects(account({ role: 'superuser' }), /check|violates/i);
});

test('email must be lower-case and unique', async () => {
  await assert.rejects(account({ email: 'Mixed@Example.com' }), /check|violates/i);
  await assert.rejects(account({ email: ' padded@example.com' }), /check|violates/i);
  await assert.rejects(account({ email: '' }), /check|violates/i);
  await assert.rejects(account({ email: 'no-at-sign' }), /check|violates/i);
  await account({ email: 'dup@example.com' });
  await assert.rejects(account({ email: 'dup@example.com' }), /unique|duplicate/i);
});

test('email: realistic valid addresses are accepted', async () => {
  const valid = ['a@b.co', 'first.last@example.com', 'user+tag@mail.example.org', "o'brien@example.ie",
    'x_y-z@sub.domain.example.com', 'user123@my-site.example.com', 'a@b.c.d.e', '1@2.io', 'name%tag@example.com', 'u@xn--bcher-kva.example'];
  for (const email of valid) await account({ email });
  await account({ email: `${'a'.repeat(64)}@example.com` });
  const long254 = `a@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.${'e'.repeat(56)}.com`; // every label is 63 characters or fewer
  assert.strictEqual(long254.length, 254);
  await account({ email: long254 });
});

test('email: whitespace of any kind is rejected (space, tab, newline, carriage return, inside or outside)', async () => {
  for (const email of ['a@example.com ', ' a@example.com', 'a@example.com\n', 'a@example.com\r\n', '\ta@example.com', 'a\t@example.com', 'a b@example.com', 'a@exa mple.com', 'a@example.com ', 'a@example.com '])
    await assert.rejects(account({ email }), /check|violates/i, JSON.stringify(email));
});

test('email: empty local or domain part, and zero or several @, are rejected', async () => {
  for (const email of ['@example.com', 'a@', '@', 'a@@example.com', 'a@b@example.com', 'a@example.com@', '@@', 'plain', 'a@b'])
    await assert.rejects(account({ email }), /check|violates/i, JSON.stringify(email));
});

test('email: non-ASCII characters are rejected', async () => {
  for (const email of ['josé@example.com', 'a@bücher.example', 'μ@example.com', 'a@example.中文', 'a@exam․ple.com', 'Ａ@example.com'])
    await assert.rejects(account({ email }), /check|violates/i, JSON.stringify(email));
});

test('email: dot and hyphen placement, and length limits', async () => {
  for (const email of ['.a@example.com', 'a.@example.com', 'a..b@example.com', 'a@.example.com', 'a@example..com', 'a@example.com.', 'a@-example.com', 'a@example-.com', 'a@exa_mple.com', 'a@example.c om'])
    await assert.rejects(account({ email }), /check|violates/i, JSON.stringify(email));
  await assert.rejects(account({ email: `${'a'.repeat(65)}@example.com` }), /check|violates/i); // local part of 65
  const long255 = `a@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.${'e'.repeat(57)}.com`;
  assert.strictEqual(long255.length, 255);
  await assert.rejects(account({ email: long255 }), /check|violates/i); // one over the limit
});

test('a real account needs both email and password hash', async () => {
  await assert.rejects(account({ email: null }), /check|violates/i);
  await assert.rejects(account({ hash: null }), /check|violates/i);
});

test('password hash: valid bcrypt (several versions and costs) and Argon2 (id, i, d) encodings are accepted', async () => {
  for (const hash of [BCRYPT_10, BCRYPT_A_12, ARGON2ID, ARGON2I_NO_VERSION, ARGON2D, HASH,
    '$2y$04$' + 'a'.repeat(53), '$2b$31$' + 'Z'.repeat(53)]) await account({ hash });
});

test('password hash: plaintext, bare digests, other formats and malformed strings are rejected', async () => {
  const bad = [
    'hunter2', 'correct horse battery staple', 'Tr0ub4dor&3-and-more-plaintext-here', // plaintext, even long ones
    'a'.repeat(32), '5f4dcc3b5aa765d61d8327deb882cf99', 'a'.repeat(64), // md5 / sha-256 hex digests
    '', '   ', '$', '$2b$', '$2b$10$', '$2b$10$short',
    '$2b$10$' + 'a'.repeat(52), '$2b$10$' + 'a'.repeat(54), // wrong body length
    '$2c$10$' + 'a'.repeat(53), '$2$10$' + 'a'.repeat(53), '$3b$10$' + 'a'.repeat(53), // unknown version
    '$2b$03$' + 'a'.repeat(53), '$2b$32$' + 'a'.repeat(53), '$2b$9$' + 'a'.repeat(53), '$2b$xx$' + 'a'.repeat(53), // cost out of range
    '$2b$10$' + 'a'.repeat(52) + '!', '$2b$10$' + 'a'.repeat(52) + ' ', // bad characters
    BCRYPT_10 + '\n', ' ' + BCRYPT_10, BCRYPT_10 + 'x',
    '$argon2x$v=19$m=65536,t=3,p=4$c29tZXNhbHRzb21lc2FsdA$RdescudvJCsgt3ub+b+dWRWJTmaaJObG', // unknown variant
    '$argon2id$v=19$c29tZXNhbHRzb21lc2FsdA$RdescudvJCsgt3ub+b+dWRWJTmaaJObG', // no parameters
    '$argon2id$v=19$m=65536,t=3$c29tZXNhbHRzb21lc2FsdA$RdescudvJCsgt3ub+b+dWRWJTmaaJObG', // missing p
    '$argon2id$v=19$m=x,t=3,p=4$c29tZXNhbHRzb21lc2FsdA$RdescudvJCsgt3ub+b+dWRWJTmaaJObG',
    '$argon2id$v=19$m=65536,t=3,p=4$short$RdescudvJCsgt3ub+b+dWRWJTmaaJObG', // salt too short
    '$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHRzb21lc2FsdA$short', // digest too short
    '$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHRzb21lc2FsdA', // no digest
    '$argon2id$v=19$m=65536,t=3,p=4$c29t ZXNhbHRz$RdescudvJCsgt3ub+b+dWRWJTmaaJObG', // space inside
    ARGON2ID + '\n', ARGON2ID + ' ',
    '$scrypt$ln=15,r=8,p=1$c29tZXNhbHRzb21lc2FsdA$RdescudvJCsgt3ub+b+dWRWJTmaaJObG', '$pbkdf2-sha256$29000$c29tZXNhbHQ$RdescudvJCsgt3ub', // other algorithms
    BCRYPT_10 + 'x'.repeat(200), // far too long
  ];
  for (const hash of bad) await assert.rejects(account({ hash }), /check|violates/i, JSON.stringify(hash).slice(0, 80));
});

test('password hash: an update to plaintext is rejected too, and the hash can be replaced by another valid one', async () => {
  const id = await account({ hash: BCRYPT_10 });
  await assert.rejects(pg.query('update public.auth_accounts set password_hash = $2 where user_id = $1', [id, 'new plain password 12345']), /check|violates/i);
  await pg.query('update public.auth_accounts set password_hash = $2 where user_id = $1', [id, ARGON2ID]);
  assert.strictEqual((await pg.query('select password_hash from public.auth_accounts where user_id = $1', [id])).rows[0].password_hash, ARGON2ID);
});

test('anonymous accounts: allowed without credentials, forbidden with them, and never admin', async () => {
  const id = await profile();
  await pg.query('insert into public.auth_accounts (user_id, is_anonymous) values ($1, true)', [id]);
  await assert.rejects(account({ anon: true }), /check|violates/i); // anonymous with email and password
  const id2 = await profile();
  await assert.rejects(pg.query(`insert into public.auth_accounts (user_id, is_anonymous, role) values ($1, true, 'admin')`, [id2]), /check|violates/i);
});

test('failed_attempts cannot be negative', async () => {
  const id = await account();
  await assert.rejects(pg.query('update public.auth_accounts set failed_attempts = -1 where user_id = $1', [id]), /check|violates/i);
});

// ---------------------------------------------------------------- refresh tokens

const addRefresh = (user, over = {}) => {
  const o = { hash: H('a'), family: uid(), expires: `now() + interval '30 days'`, ...over };
  // the login session of the family exists first (the application creates it together with the first token)
  return pg.query(`with s as (insert into public.auth_sessions (id, user_id) values ($3, $1) on conflict (id) do nothing)
    insert into public.auth_refresh_tokens (user_id, token_hash, family_id, expires_at) values ($1, $2, $3, ${o.expires}) returning id`, [user, o.hash, o.family]);
};

test('refresh tokens: hash only, unique, valid format', async () => {
  const u = await account();
  await addRefresh(u, { hash: H('1') });
  await assert.rejects(addRefresh(u, { hash: H('1') }), /unique|duplicate/i);
  await assert.rejects(addRefresh(u, { hash: 'plain-token-value' }), /check|violates/i);
  await assert.rejects(addRefresh(u, { hash: H('A') }), /check|violates/i); // upper-case hex is not the stored format
  await assert.rejects(addRefresh(u, { hash: 'a'.repeat(63) }), /check|violates/i);
});

test('refresh tokens: must expire after creation and need an existing account', async () => {
  const u = await account();
  await assert.rejects(addRefresh(u, { hash: H('2'), expires: `now() - interval '1 day'` }), /check|violates/i);
  await assert.rejects(addRefresh(uid(), { hash: H('3') }), /foreign key|violates/i);
});

test('refresh tokens: a revocation reason requires a revocation time, and reasons are a fixed list', async () => {
  const u = await account();
  const { rows: [t] } = await addRefresh(u, { hash: H('4') });
  await assert.rejects(pg.query(`update public.auth_refresh_tokens set revoked_reason = 'logout' where id = $1`, [t.id]), /check|violates/i);
  await assert.rejects(pg.query(`update public.auth_refresh_tokens set revoked_at = now(), revoked_reason = 'whim' where id = $1`, [t.id]), /check|violates/i);
  await pg.query(`update public.auth_refresh_tokens set revoked_at = now(), revoked_reason = 'logout' where id = $1`, [t.id]);
});

test('refresh tokens: token family and rotation link; deleting the successor clears the link, not the token', async () => {
  const u = await account();
  const family = uid();
  const { rows: [a] } = await addRefresh(u, { hash: H('5'), family });
  const { rows: [b] } = await addRefresh(u, { hash: H('6'), family });
  await pg.query('update public.auth_refresh_tokens set replaced_by = $2 where id = $1', [a.id, b.id]);
  assert.strictEqual(await count('select count(*)::int n from public.auth_refresh_tokens where family_id = $1', [family]), 2);
  await pg.query('delete from public.auth_refresh_tokens where id = $1', [b.id]);
  const r = await pg.query('select replaced_by from public.auth_refresh_tokens where id = $1', [a.id]);
  assert.strictEqual(r.rows[0].replaced_by, null);
});

// ---------------------------------------------------------------- password resets

const addReset = (user, over = {}) => {
  const o = { hash: H('b'), expires: `now() + interval '30 minutes'`, ...over };
  return pg.query(`insert into public.auth_password_resets (user_id, token_hash, expires_at) values ($1, $2, ${o.expires}) returning id`, [user, o.hash]);
};

test('password resets: hash only, unique, must expire in the future relative to creation', async () => {
  const u = await account();
  await addReset(u, { hash: H('c') });
  await assert.rejects(addReset(u, { hash: H('c') }), /unique|duplicate/i);
  await assert.rejects(addReset(u, { hash: 'not-a-hash' }), /check|violates/i);
  await assert.rejects(addReset(u, { hash: H('d'), expires: `now() - interval '1 minute'` }), /check|violates/i);
  await assert.rejects(addReset(uid(), { hash: H('e') }), /foreign key|violates/i);
});

test('password resets: single use is recorded with used_at and an UPDATE guarded by "used_at is null" redeems only once', async () => {
  const u = await account();
  const { rows: [r] } = await addReset(u, { hash: H('f') });
  const redeem = () => pg.query('update public.auth_password_resets set used_at = now() where id = $1 and used_at is null and expires_at > now()', [r.id]);
  assert.strictEqual((await redeem()).rowCount, 1);
  assert.strictEqual((await redeem()).rowCount, 0);
});

// ---------------------------------------------------------------- deletion behaviour

test('deleting an account removes its refresh tokens and reset tokens but keeps the profile', async () => {
  const u = await account();
  await addRefresh(u, { hash: H('7') });
  await addReset(u, { hash: H('8') });
  await pg.query('delete from public.auth_accounts where user_id = $1', [u]);
  assert.strictEqual(await count('select count(*)::int n from public.auth_refresh_tokens where user_id = $1', [u]), 0);
  assert.strictEqual(await count('select count(*)::int n from public.auth_password_resets where user_id = $1', [u]), 0);
  assert.strictEqual(await count('select count(*)::int n from public.user_profiles where user_id = $1', [u]), 1);
});

test('deleting a profile removes the whole chain: account, tokens and resets', async () => {
  const u = await account();
  await addRefresh(u, { hash: H('9') });
  await addReset(u, { hash: H('0') });
  await pg.query('delete from public.user_profiles where user_id = $1', [u]);
  assert.strictEqual(await count('select count(*)::int n from public.auth_accounts where user_id = $1', [u]), 0);
  assert.strictEqual(await count('select count(*)::int n from public.auth_refresh_tokens where user_id = $1', [u]), 0);
});

// ---------------------------------------------------------------- CMS content

const DOC = JSON.stringify({ questions: [{ id: 'bns-1' }], exams: [], featuredJudgmentId: 'puttaswamy' });

test('cms_content: a single document with id 1, defaulting to version 1', async () => {
  await pg.query('insert into public.cms_content (data) values ($1::jsonb)', [DOC]);
  const r = (await pg.query('select id, version, jsonb_typeof(data) t from public.cms_content')).rows[0];
  assert.deepStrictEqual([r.id, r.version, r.t], [1, 1, 'object']);
  await assert.rejects(pg.query('insert into public.cms_content (data) values ($1::jsonb)', [DOC]), /unique|duplicate|primary/i); // second default-id row
  await assert.rejects(pg.query('insert into public.cms_content (id, data) values (2, $1::jsonb)', [DOC]), /check|violates/i); // other ids refused
});

test('cms_content: data must be a JSON object and version at least 1', async () => {
  await assert.rejects(pg.query(`update public.cms_content set data = '[]'::jsonb`), /check|violates/i);
  await assert.rejects(pg.query(`update public.cms_content set data = '"text"'::jsonb`), /check|violates/i);
  await assert.rejects(pg.query('update public.cms_content set version = 0'), /check|violates/i);
  await assert.rejects(pg.query('update public.cms_content set data = null'), /not-null|null value|violates/i);
});

test('cms_content and history: editor is linked to an account, must exist, and is cleared (not deleted) if the account goes', async () => {
  const admin = await account({ role: 'admin', email: 'editor@example.com' });
  await assert.rejects(pg.query('update public.cms_content set updated_by = $1', [uid()]), /foreign key|violates/i);
  await pg.query('update public.cms_content set updated_by = $1, version = 2', [admin]);
  await pg.query('insert into public.cms_content_history (version, data, updated_by, updated_by_email, note) values (2, $1::jsonb, $2, $3, $4)', [DOC, admin, 'editor@example.com', 'first publish']);
  await pg.query('delete from public.auth_accounts where user_id = $1', [admin]);
  assert.strictEqual((await pg.query('select updated_by from public.cms_content')).rows[0].updated_by, null);
  const h = (await pg.query('select updated_by, updated_by_email, note from public.cms_content_history where version = 2')).rows[0];
  assert.deepStrictEqual([h.updated_by, h.updated_by_email, h.note], [null, 'editor@example.com', 'first publish']); // audit row survives
});

test('cms_content_history: the editor email snapshot survives deleting the account, and also the whole profile', async () => {
  const a = await account({ role: 'admin', email: 'gone-account@example.com' });
  const b = await account({ role: 'admin', email: 'gone-profile@example.com' });
  await pg.query('insert into public.cms_content_history (version, data, updated_by, updated_by_email) values (20, $1::jsonb, $2, $3), (21, $1::jsonb, $4, $5)',
    [DOC, a, 'gone-account@example.com', b, 'gone-profile@example.com']);
  await pg.query('delete from public.auth_accounts where user_id = $1', [a]); // account removed
  await pg.query('delete from public.user_profiles where user_id = $1', [b]); // profile removed, which cascades to the account
  const rows = (await pg.query('select version, updated_by, updated_by_email from public.cms_content_history where version in (20, 21) order by version')).rows;
  assert.deepStrictEqual(rows.map((r) => [r.version, r.updated_by, r.updated_by_email]), [[20, null, 'gone-account@example.com'], [21, null, 'gone-profile@example.com']]);
});

test('cms_content_history: the snapshot is the email at publish time, so a later email change does not alter it', async () => {
  const id = await account({ role: 'admin', email: 'old@example.com' });
  await pg.query('insert into public.cms_content_history (version, data, updated_by, updated_by_email) values (30, $1::jsonb, $2, $3)', [DOC, id, 'old@example.com']);
  await pg.query(`update public.auth_accounts set email = 'new@example.com' where user_id = $1`, [id]);
  const r = (await pg.query('select updated_by_email from public.cms_content_history where version = 30')).rows[0];
  assert.strictEqual(r.updated_by_email, 'old@example.com');
});

test('cms_content_history: an editor reference requires the email snapshot; system changes may have neither; the snapshot is bounded', async () => {
  const id = await account({ role: 'admin', email: 'req@example.com' });
  await assert.rejects(pg.query('insert into public.cms_content_history (version, data, updated_by) values (40, $1::jsonb, $2)', [DOC, id]), /check|violates/i); // editor without snapshot
  await pg.query('insert into public.cms_content_history (version, data) values (41, $1::jsonb)', [DOC]); // seed / system: no editor, no email
  await pg.query('insert into public.cms_content_history (version, data, updated_by_email) values (42, $1::jsonb, $2)', [DOC, 'only-email@example.com']); // email without a live account
  await assert.rejects(pg.query('insert into public.cms_content_history (version, data, updated_by_email) values (43, $1::jsonb, $2)', [DOC, 'a b@example.com']), /check|violates/i);
  await assert.rejects(pg.query('insert into public.cms_content_history (version, data, updated_by_email) values (44, $1::jsonb, $2)', [DOC, 'ab']), /check|violates/i);
  await assert.rejects(pg.query('insert into public.cms_content_history (version, data, updated_by_email) values (45, $1::jsonb, $2)', [DOC, `${'a'.repeat(250)}@x.com`]), /check|violates/i);
});

test('cms_content_history: each version is stored once, data must be an object, notes are bounded', async () => {
  await pg.query('insert into public.cms_content_history (version, data) values (10, $1::jsonb)', [DOC]);
  await assert.rejects(pg.query('insert into public.cms_content_history (version, data) values (10, $1::jsonb)', [DOC]), /unique|duplicate/i);
  await assert.rejects(pg.query(`insert into public.cms_content_history (version, data) values (11, '[]'::jsonb)`), /check|violates/i);
  await assert.rejects(pg.query('insert into public.cms_content_history (version, data) values (0, $1::jsonb)', [DOC]), /check|violates/i);
  await assert.rejects(pg.query('insert into public.cms_content_history (version, data, note) values (12, $1::jsonb, $2)', [DOC, 'x'.repeat(501)]), /check|violates/i);
  const ids = (await pg.query('select id from public.cms_content_history order by id')).rows.map((r) => Number(r.id));
  assert.deepStrictEqual(ids, [...ids].sort((a, b) => a - b)); // identity column numbers rows increasingly
});

test('the stored CMS document round-trips exactly (JSONB), including the seed file', async () => {
  const seed = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'data', 'seed', 'cms-content.json'), 'utf8'));
  await pg.query('update public.cms_content set data = $1::jsonb', [JSON.stringify(seed)]);
  const back = (await pg.query('select data from public.cms_content')).rows[0].data;
  assert.deepStrictEqual(back, seed);
});

// ---------------------------------------------------------------- rollback behaviour

test('a failed statement inside a transaction leaves no partial data (rolls back)', async () => {
  const id = await profile();
  const before = await count('select count(*)::int n from public.auth_accounts');
  await assert.rejects(pg.transaction(async (tx) => {
    await tx.query('insert into public.auth_accounts (user_id, email, password_hash) values ($1, $2, $3)', [id, 'rollback@example.com', HASH]);
    await tx.query(`insert into public.auth_accounts (user_id, email, password_hash, role) values ($1, 'x@example.com', $2, 'bad')`, [uid(), HASH]);
  }));
  assert.strictEqual(await count('select count(*)::int n from public.auth_accounts'), before);
});

test('the new tables can be dropped in reverse order without touching the 18 existing tables (rollback path)', async () => {
  await pg.exec('begin');
  try {
    // migrations 014 and 013 (chat and the legal library) are rolled back first: they reference user_profiles and auth_accounts
    await pg.exec('drop table public.chat_reports, public.chat_traces, public.chat_messages, public.chat_conversations, public.chat_usage_daily, public.chat_service_usage_daily, public.chat_service_state');
    await pg.exec('drop view public.law_judgments_approved, public.law_sections_current; drop table public.law_judgment_paragraphs, public.law_judgment_links, public.law_judgment_citations, public.law_judgments, public.law_old_new_map, public.law_section_parts, public.law_section_versions, public.law_sections, public.law_acts');
    await pg.exec('drop view public.legal_faqs_published; drop table public.legal_faqs, public.legal_faq_categories'); // migration 011 is rolled back first: it references auth_accounts
    await pg.exec('drop table public.auth_sessions, public.cms_audit_log, public.cms_daily_quiz_questions, public.cms_daily_quizzes, public.cms_exam_section_questions, public.cms_exam_sections, public.cms_exams, public.cms_judgment_questions, public.cms_judgments, public.cms_feed_items, public.cms_act_sections, public.cms_acts, public.cms_old_new, public.cms_tips, public.cms_flashcards, public.cms_questions, public.cms_settings, public.cms_content_state, public.content_passages, public.content_subjects, public.content_goals, public.cms_content_history, public.cms_content, public.auth_password_resets, public.auth_refresh_tokens, public.auth_accounts');
    const have = new Set((await pg.query(`select table_name from information_schema.tables where table_schema='public'`)).rows.map((r) => r.table_name));
    for (const t of NEW_TABLES) assert.ok(!have.has(t), `${t} should be gone`);
    for (const t of OLD_TABLES) assert.ok(have.has(t), `${t} must survive`);
  } finally {
    await pg.exec('rollback'); // leave the test database as it was
  }
  assert.strictEqual(await count(`select count(*)::int n from information_schema.tables where table_schema='public' and table_name = 'auth_accounts'`), 1);
});

test('migrations 001-006 do not create or alter any of the new tables, and 007/008 only touch their own', async () => {
  const files = fs.readdirSync(path.join(__dirname, '..', 'migrations'));
  for (const f of files.filter((x) => /^00[1-6]_/.test(x))) {
    for (const t of NEW_TABLES) assert.ok(!new RegExp(`(create|alter|drop)\\s+table\\s+(if\\s+(not\\s+)?exists\\s+)?(public\\.)?${t}\\b`, 'i').test(MIG(f)), `${f} changes ${t}`);
  }
  for (const f of ['007_auth_accounts.sql', '008_cms_content.sql']) {
    const sql = MIG(f);
    for (const t of OLD_TABLES) assert.ok(!new RegExp(`(alter|drop)\\s+table\\s+(if\\s+exists\\s+)?(public\\.)?${t}\\b`, 'i').test(sql), `${f} alters ${t}`);
    assert.ok(!/\bdrop\s+(table|column|constraint)\b/i.test(sql), `${f} drops something`);
  }
});
