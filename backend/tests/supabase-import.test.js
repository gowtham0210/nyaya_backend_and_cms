// Supabase user import: analysis rules and a transactional, repeatable import (in-memory PostgreSQL, synthetic users).
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { resetState } = require('./helpers/backend-auth');
const { analyze, loadExisting, applyImport } = require('../src/import/supabase-users');
const app = require('../src/app');

let pg;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });
beforeEach(async () => {
  resetState();
  for (const t of ['auth_refresh_tokens', 'auth_password_resets', 'auth_accounts', 'user_profiles']) await pg.query(`delete from public.${t}`);
});

const uuid = () => crypto.randomUUID();
const hashOf = (pw) => bcrypt.hashSync(pw, 4).replace(/^\$2b\$/, '$2a$');
const user = (o = {}) => ({ id: uuid(), email: `u${Math.random().toString(36).slice(2, 8)}@example.com`, encrypted_password: hashOf('Old-Pass-Word-1'), is_anonymous: false,
  email_confirmed_at: '2026-01-02T00:00:00Z', created_at: '2026-01-01T00:00:00Z', last_sign_in_at: '2026-03-01T00:00:00Z', ...o });
const reasonsOf = (a) => Object.fromEntries(a.skipped.map((s) => [s.id, s.reason]));
const dbOf = () => ({ query: (s, p) => pg.query(s, p), transaction: (fn) => pg.transaction(fn) });

test('a good user is planned with the original id, normalised e-mail and untouched bcrypt hash', () => {
  const u = user({ email: '  Asha.Rao@Example.COM ' });
  const a = analyze({ users: [u] });
  assert.strictEqual(a.plan.length, 1);
  assert.deepStrictEqual([a.plan[0].userId, a.plan[0].email, a.plan[0].passwordHash, a.plan[0].role], [u.id, 'asha.rao@example.com', u.encrypted_password, 'learner']);
});

test('users that cannot become password accounts are skipped with a reason, never invented', () => {
  const ok = user();
  const rows = {
    anon: user({ is_anonymous: true, email: null, encrypted_password: null }),
    noEmail: user({ email: '' }), badEmail: user({ email: 'not an email' }), oauth: user({ encrypted_password: '' }),
    argon: user({ encrypted_password: '$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo' }),
    unconfirmed: user({ email_confirmed_at: null }), banned: user({ banned_until: '2999-01-01T00:00:00Z' }), deleted: user({ deleted_at: '2026-02-01T00:00:00Z' }),
  };
  const a = analyze({ users: [ok, ...Object.values(rows), { id: 'nope' }, null, 'x'] });
  const r = reasonsOf(a);
  assert.deepStrictEqual([r[rows.anon.id], r[rows.noEmail.id], r[rows.badEmail.id], r[rows.oauth.id], r[rows.argon.id], r[rows.unconfirmed.id], r[rows.banned.id], r[rows.deleted.id]],
    ['anonymous', 'no_email', 'invalid_email', 'no_password_hash', 'unsupported_hash', 'unconfirmed_email', 'banned', 'deleted']);
  assert.strictEqual(a.skipped.filter((s) => s.reason === 'invalid_row').length, 3);
  assert.strictEqual(a.plan.length, 1);
  assert.strictEqual(analyze({ users: [rows.unconfirmed] }, { allowUnconfirmed: true }).plan.length, 1, 'opt-in only');
  assert.strictEqual(analyze({ users: [user({ banned_until: '2000-01-01T00:00:00Z' })] }).plan.length, 1, 'an expired ban no longer blocks');
});

test('duplicate e-mails (even differing in case) keep the older account; duplicate ids keep the first', () => {
  const older = user({ email: 'dup@example.com', created_at: '2025-01-01T00:00:00Z' });
  const newer = user({ email: 'DUP@example.com', created_at: '2026-01-01T00:00:00Z' });
  const same = user();
  const a = analyze({ users: [newer, older, same, { ...same }] });
  assert.deepStrictEqual(a.plan.map((p) => p.userId).sort(), [older.id, same.id].sort());
  assert.strictEqual(reasonsOf(a)[newer.id], 'duplicate_email');
  assert.ok(a.skipped.some((s) => s.reason === 'duplicate_id'));
});

test('admins come from the admins list; profile fields come from learners.data; client progress is ignored', () => {
  const adm = user(); const lrn = user();
  const a = analyze({
    users: [adm, lrn], admins: [{ user_id: adm.id }, { user_id: uuid() }],
    learners: [{ id: lrn.id, data: { name: 'Asha Rao', handle: '@asha', city: 'Chennai', bio: 'b'.repeat(120), phone: '+91 98765 43210', goalId: 'llb', lifetimeXp: 99999, isPro: true, coins: 5 }, registered_at: '2025-12-01T00:00:00Z' }, { id: uuid(), data: {} }],
  });
  const byId = Object.fromEntries(a.plan.map((p) => [p.userId, p]));
  assert.strictEqual(byId[adm.id].role, 'admin');
  assert.strictEqual(byId[lrn.id].role, 'learner');
  assert.deepStrictEqual([byId[lrn.id].profile.name, byId[lrn.id].profile.goalId, byId[lrn.id].profile.bio.length, byId[lrn.id].profile.phone], ['Asha Rao', 'llb', 80, '+91 98765 43210']);
  assert.ok(!('lifetimeXp' in byId[lrn.id].profile) && !('isPro' in byId[lrn.id].profile));
  assert.deepStrictEqual([a.notes.orphanAdmins.length, a.notes.orphanLearners.length, a.notes.truncatedBio, a.notes.learnerProgressIgnored], [1, 1, 1, 1]);
});

test('malformed input is refused outright', () => {
  assert.throws(() => analyze({}), /users/);
  assert.throws(() => analyze(null));
});

test('apply imports every account in one transaction with the original ids, and the old password still works', async () => {
  const adm = user({ email: 'admin@example.com' }); const lrn = user({ email: 'learner@example.com' });
  const a = analyze({ users: [adm, lrn], admins: [{ user_id: adm.id }], learners: [{ id: lrn.id, data: { name: 'Asha Rao', city: 'Chennai' } }] }, { existing: await loadExisting(dbOf()) });
  assert.strictEqual((await applyImport(dbOf(), a.plan)).imported, 2);
  const rows = (await pg.query('select user_id, role, is_anonymous, password_hash, last_login_at from public.auth_accounts order by email')).rows;
  assert.deepStrictEqual(rows.map((r) => [r.user_id, r.role, r.is_anonymous]), [[adm.id, 'admin', false], [lrn.id, 'learner', false]]);
  assert.strictEqual(rows[1].password_hash, lrn.encrypted_password, 'hash copied byte for byte');
  assert.ok(rows[1].last_login_at);
  const p = (await pg.query('select name, city, email from public.user_profiles where user_id = $1', [lrn.id])).rows[0];
  assert.deepStrictEqual([p.name, p.city, p.email], ['Asha Rao', 'Chennai', 'learner@example.com']);
  for (const t of ['user_settings', 'user_stats']) assert.strictEqual((await pg.query(`select count(*)::int n from public.${t}`)).rows[0].n, 2);

  const login = await request(app).post('/api/v1/auth/login').send({ email: 'learner@example.com', password: 'Old-Pass-Word-1' });
  assert.strictEqual(login.status, 200);
  assert.strictEqual(login.body.data.user.id, lrn.id);
  const adminLogin = await request(app).post('/api/v1/auth/login').send({ email: 'admin@example.com', password: 'Old-Pass-Word-1' });
  assert.strictEqual(adminLogin.body.data.user.role, 'admin');
  const me = await request(app).get('/api/v1/me').set('Authorization', `Bearer ${login.body.data.accessToken}`);
  assert.strictEqual(me.status, 200);
  assert.strictEqual(me.body.data.name, 'Asha Rao');
});

test('running the import again creates no duplicates and changes nothing', async () => {
  const doc = { users: [user({ email: 'one@example.com' }), user({ email: 'two@example.com' })] };
  await applyImport(dbOf(), analyze(doc, { existing: await loadExisting(dbOf()) }).plan);
  const again = analyze(doc, { existing: await loadExisting(dbOf()) });
  assert.deepStrictEqual([again.plan.length, again.alreadyImported.length], [0, 2]);
  assert.strictEqual((await applyImport(dbOf(), again.plan)).imported, 0);
  assert.strictEqual((await pg.query('select count(*)::int n from public.auth_accounts')).rows[0].n, 2);
  // even a stale plan applied twice is harmless
  const stale = analyze(doc).plan;
  assert.strictEqual((await applyImport(dbOf(), stale)).imported, 0);
});

test('an e-mail already used by a different account is reported, not overwritten', async () => {
  const existing = uuid();
  await pg.query(`insert into public.user_profiles (user_id, email) values ($1, 'taken@example.com')`, [existing]);
  await pg.query(`insert into public.auth_accounts (user_id, email, password_hash) values ($1, 'taken@example.com', $2)`, [existing, hashOf('Other-Password-1')]);
  const incoming = user({ email: 'taken@example.com' });
  const a = analyze({ users: [incoming] }, { existing: await loadExisting(dbOf()) });
  assert.strictEqual(reasonsOf(a)[incoming.id], 'email_in_use');
  assert.strictEqual(a.plan.length, 0);
});

test('a failure part-way rolls the whole import back', async () => {
  const good = analyze({ users: [user({ email: 'good@example.com' })] }).plan;
  const bad = analyze({ users: [user({ email: 'bad@example.com' })] }).plan;
  bad[0].passwordHash = 'not-a-valid-hash'; // violates the database constraint
  await assert.rejects(() => applyImport(dbOf(), [...good, ...bad]));
  for (const t of ['auth_accounts', 'user_profiles', 'user_settings', 'user_stats']) assert.strictEqual((await pg.query(`select count(*)::int n from public.${t}`)).rows[0].n, 0, t);
});

// ---------------------------------------------------------------- export validation, manifest, progress, conflicts

const { validateExport, buildManifest, normalizeProgress, countDestination } = require('../src/import/supabase-users');

test('export validation: unusable exports are errors, suspicious ones are warnings', () => {
  assert.ok(validateExport(null).errors.length);
  assert.ok(validateExport({}).errors[0].includes('users'));
  assert.ok(validateExport({ users: [] }).errors[0].includes('empty'));
  const noHash = validateExport({ users: [{ id: uuid(), email: 'a@example.com' }], admins: [], learners: [] });
  assert.ok(noHash.errors.some((e) => e.includes('encrypted_password')), 'a query without the hash column cannot migrate passwords');
  const ok = validateExport({ users: [user()], admins: [], learners: [] });
  assert.deepStrictEqual(ok.errors, []);
  assert.ok(ok.warnings.some((w) => w.includes('"admins" is empty')), 'an empty admin list is never silently accepted');
  assert.ok(validateExport({ users: [user()] }).warnings.some((w) => w.includes('NO administrator')));
  assert.ok(validateExport({ users: [user()], admins: [] }).warnings.some((w) => w.includes('"learners" is missing')));
  const row = { id: uuid(), email: 'a@example.com', encrypted_password: hashOf('x') };
  assert.ok(validateExport({ users: [row], admins: [], learners: [] }).warnings.some((w) => w.includes('email_confirmed_at')));
  const thousand = Array.from({ length: 1000 }, () => user());
  assert.ok(validateExport({ users: thousand, admins: [], learners: [] }).warnings.some((w) => w.includes('may be truncated')));
  assert.ok(validateExport({ users: [user()], admins: [{ user_id: uuid() }], learners: [] }).warnings.some((w) => w.includes('none of the admins')));
  assert.deepStrictEqual(validateExport({ users: [user(), user({ is_anonymous: true })], admins: [], learners: [] }).stats, { users: 2, admins: 0, learners: 0, anonymous: 1, withPasswordHash: 2 });
});

test('an id that already exists for a different e-mail is a conflict, never "already imported"', async () => {
  const id = uuid();
  await pg.query(`insert into public.user_profiles (user_id, email) values ($1, 'someone.else@example.com')`, [id]);
  await pg.query(`insert into public.auth_accounts (user_id, email, password_hash) values ($1, 'someone.else@example.com', $2)`, [id, hashOf('Other-Password-1')]);
  const orphan = uuid();
  await pg.query(`insert into public.user_profiles (user_id, email) values ($1, 'x@example.com')`, [orphan]); // a profile without a login
  const a = analyze({ users: [user({ id, email: 'mine@example.com' }), user({ id: orphan, email: 'x@example.com' })] }, { existing: await loadExisting(dbOf()) });
  assert.deepStrictEqual(a.skipped.map((s) => s.reason), ['uuid_conflict', 'uuid_conflict']);
  assert.strictEqual(a.plan.length + a.alreadyImported.length, 0);
});

test('client-written progress is normalised, bounded and recorded; nothing is lost silently', () => {
  assert.strictEqual(normalizeProgress({ name: 'A' }), null);
  const p = normalizeProgress({ lifetimeXp: 1200, coins: 40, streak: 6, questionsAnswered: 50, accuracy: 0.8, weeklyXp: 90, battlesWon: 2, battlesLost: 1, isPro: true });
  assert.deepStrictEqual(p.mapped, { xp_total: 1200, coins_total: 40, current_streak: 6, questions_answered: 50, correct_answers: 40, longest_streak: 6 });
  assert.deepStrictEqual([p.raw.weeklyXp, p.raw.battlesWon, p.raw.isPro], [90, 2, true], 'values without a destination are kept in the snapshot');
  const bad = normalizeProgress({ lifetimeXp: -5, coins: 1.5, streak: 99999, questionsAnswered: 'many', accuracy: 7 });
  assert.deepStrictEqual(bad.mapped, {});
  assert.deepStrictEqual(bad.rejected.sort(), ['accuracy', 'coins', 'lifetimeXp', 'questionsAnswered', 'streak']);
});

test('progress is recorded for everyone but copied into user_stats ONLY when asked for', async () => {
  const lrn = user({ email: 'prog@example.com' });
  const doc = { users: [lrn], admins: [], learners: [{ id: lrn.id, data: { name: 'Asha Rao', lifetimeXp: 1200, coins: 40, streak: 6, questionsAnswered: 50, accuracy: 0.8, isPro: true } }] };
  const a = analyze(doc, { existing: await loadExisting(dbOf()) });
  assert.strictEqual(a.progress.length, 1);
  assert.strictEqual(a.summary.progressSnapshots, 1);
  await applyImport(dbOf(), a.plan);
  const none = (await pg.query('select xp_total, coins_total, questions_answered from public.user_stats where user_id = $1', [lrn.id])).rows[0];
  assert.deepStrictEqual([none.xp_total, none.coins_total, none.questions_answered], [0, 0, 0], 'default: not copied');
  assert.strictEqual((await pg.query('select is_pro from public.user_profiles where user_id = $1', [lrn.id])).rows[0].is_pro, false, 'entitlements are never imported');

  for (const t of ['auth_refresh_tokens', 'auth_accounts', 'user_profiles']) await pg.query(`delete from public.${t}`);
  await applyImport(dbOf(), analyze(doc).plan, { importProgress: true });
  const s = (await pg.query('select xp_total, coins_total, questions_answered, correct_answers, current_streak, longest_streak from public.user_stats where user_id = $1', [lrn.id])).rows[0];
  assert.deepStrictEqual([s.xp_total, s.coins_total, s.questions_answered, s.correct_answers, s.current_streak, s.longest_streak], [1200, 40, 50, 40, 6, 6]);
});

test('the manifest states source counts and the exact expected destination counts, without e-mails or hashes', async () => {
  const adm = user({ email: 'adm@example.com' }); const l1 = user({ email: 'l1@example.com' });
  const doc = { users: [adm, l1, user({ is_anonymous: true, email: null, encrypted_password: null }), user({ encrypted_password: '' })], admins: [{ user_id: adm.id }], learners: [{ id: l1.id, data: { name: 'L One', lifetimeXp: 5 } }] };
  const validation = validateExport(doc);
  const a = analyze(doc, { existing: await loadExisting(dbOf()) });
  const before = await countDestination(dbOf());
  const m = buildManifest(a, { validation, fileSha256: 'f'.repeat(64), existingCounts: before });
  assert.deepStrictEqual([m.source.users, m.source.anonymous, m.source.withPasswordHash], [4, 1, 2]);
  assert.deepStrictEqual(m.expectedDestination.added, { user_profiles: 2, user_settings: 2, user_stats: 2, auth_accounts: 2, adminAccounts: 1 });
  assert.strictEqual(m.expectedDestination.after.auth_accounts, before.auth_accounts + 2);
  assert.deepStrictEqual(m.skipped.byReason, { anonymous: 1, no_password_hash: 1 });
  assert.strictEqual(m.skipped.total, 2);
  assert.deepStrictEqual(m.plannedUserIds.sort(), [adm.id, l1.id].sort());
  assert.deepStrictEqual([m.progress.snapshots, m.progress.copiedIntoUserStats], [1, false]);
  const text = JSON.stringify(m);
  for (const secret of ['adm@example.com', 'l1@example.com', adm.encrypted_password]) assert.ok(!text.includes(secret));
  assert.ok(!/\$2[abxy]\$\d\d\$[./A-Za-z0-9]{53}/.test(text), 'no password hash in the manifest');
  // and the manifest's promise is true: applying it adds exactly that
  await applyImport(dbOf(), a.plan);
  assert.deepStrictEqual(await countDestination(dbOf()), m.expectedDestination.after);
});

test('the command line: validates, writes manifest and progress files, never prints a hash or e-mail, and refuses an unusable export', async () => {
  const { spawnSync } = require('node:child_process'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nk-import-'));
  const write = (n, o) => { const f = path.join(dir, n); fs.writeFileSync(f, JSON.stringify(o)); return f; };
  const lrn = user({ email: 'cli@example.com' });
  const good = write('good.json', { users: [lrn], admins: [], learners: [{ id: lrn.id, data: { name: 'Cli Person', lifetimeXp: 9 } }] });
  const run = (args) => spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'import-supabase-users.js'), ...args], { encoding: 'utf8', env: { ...process.env, DATABASE_URL: '', DB_HOST: '', PGHOST: '' } });
  try {
    const plan = path.join(dir, 'plan.json'); const prog = path.join(dir, 'progress.json');
    const r = run(['--file', good, '--offline', '--plan-out', plan, '--progress-out', prog]);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /Export file sha256: [0-9a-f]{64}/);
    assert.ok(r.stdout.includes('WARNING "admins" is empty'));
    assert.ok(!r.stdout.includes('cli@example.com') && !r.stdout.includes('$2a$1'.slice(0, 4) + lrn.encrypted_password.slice(4, 12)));
    const m = JSON.parse(fs.readFileSync(plan, 'utf8'));
    assert.strictEqual(m.exportSha256, require('node:crypto').createHash('sha256').update(fs.readFileSync(good)).digest('hex'));
    assert.deepStrictEqual(m.expectedDestination.added.auth_accounts, 1);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(prog, 'utf8')).learners[0].raw, { lifetimeXp: 9 });
    const unusable = write('bad.json', { users: [{ id: uuid(), email: 'a@example.com' }] });
    const b = run(['--file', unusable, '--offline']);
    assert.strictEqual(b.status, 2);
    assert.match(b.stderr, /not usable/);
    assert.strictEqual(run(['--file', good, '--apply']).status, 1, 'apply without a database / confirmations is refused');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
