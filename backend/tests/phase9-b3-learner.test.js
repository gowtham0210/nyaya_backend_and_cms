// Phase 9 / B3: learner-side normalization (migration 010): backfill of existing data, dual writes, database-enforced consistency.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const request = require('supertest');
const { PGlite } = require('@electric-sql/pglite');
const { setupDatabase } = require('./helpers/db');
const { resetState, uniqueEmail, PASSWORD } = require('./helpers/backend-auth');
const { newUser } = require('./helpers/auth');
const app = require('../src/app');
const db = require('../src/config/database');
const config = require('../src/config/env');
const stats = require('../src/repositories/stats.repository');
const leagueService = require('../src/services/league.service');
const { contentRepository } = require('../src/repositories');

const MIG = path.join(__dirname, '..', 'migrations');
const migration = (f) => fs.readFileSync(path.join(MIG, f), 'utf8');
const uid = () => crypto.randomUUID();

let pg; let bank;
before(async () => { pg = await setupDatabase(); bank = new Map((await contentRepository.getSnapshot()).questions.map((x) => [x.id, x])); });
after(async () => { await pg.close(); });
beforeEach(() => resetState());

const call = (method, p, u, body) => {
  let r = request(app)[method](`/api/v1${p}`);
  if (u) r = r.set(u.headers);
  return body === undefined ? r : r.send(body);
};
const bearer = (token) => ({ headers: { Authorization: `Bearer ${token}` } });
const n = async (sql, p) => (await pg.query(sql, p)).rows[0].n;
const rejects = (promise, code = '23503') => assert.rejects(promise, (e) => e.code === code, `expected SQLSTATE ${code}`);

// ---------------------------------------------------------------- backfill of existing data (migration 010 on a populated database)
test('migration 010 on a database that already holds learner data: backfills every new table, keeps the old columns, validates cleanly', async () => {
  const old = new PGlite();
  await old.exec('create table public.admins (user_id uuid primary key)');
  for (const f of fs.readdirSync(MIG).filter((x) => x.endsWith('.sql') && x < '010').sort()) await old.exec(migration(f));
  const [u1, u2, u3] = [uid(), uid(), uid()];
  for (const u of [u1, u2, u3]) await old.query('insert into public.user_profiles (user_id, email) values ($1, $2)', [u, `${u}@example.com`]);
  for (const u of [u1, u2, u3]) await old.query('insert into public.user_settings (user_id) values ($1)', [u]);
  // battles
  const b = (await old.query(`insert into public.battles (topic, visibility, status, creator_id, opponent_id, question_ids, rounds, round_seconds, expires_at, started_at)
    values ('mixed','public','active',$1,$2,'["q1","q2","q3"]'::jsonb,3,15, now() + interval '1 day', now()) returning id`, [u1, u2])).rows[0].id;
  await old.query('insert into public.battle_players (battle_id, user_id, score) values ($1,$2,10), ($1,$3,0)', [b, u1, u2]);
  await old.query(`insert into public.battle_answers (battle_id, user_id, round, question_id, chosen_index, is_correct, points) values ($1,$2,1,'q1',0,true,10), ($1,$2,2,'q2',1,false,0)`, [b, u1]);
  // quiz
  const qs = (await old.query(`insert into public.quiz_sessions (user_id, kind, question_ids, expires_at, total) values ($1,'lesson','["a","b","c"]'::jsonb, now() + interval '1 hour', 3) returning id`, [u1])).rows[0].id;
  await old.query(`insert into public.quiz_session_answers (session_id, question_id, seq, chosen_index, is_correct) values ($1,'a',1,0,true), ($1,'c',2,1,false)`, [qs]);
  // exam attempt with a question repeated in two sections
  const ea = (await old.query(`insert into public.exam_attempts (user_id, exam_id, exam_kind, title, sections, total_questions, duration_min, correct_marks, negative_marks, expires_at)
    values ($1,'e1','clat','T','[{"name":"S1","questionIds":["x","y"]},{"name":"S2","questionIds":["y","z"]}]'::jsonb,3,10,1,0.25, now() + interval '1 hour') returning id`, [u1])).rows[0].id;
  await old.query(`insert into public.exam_attempt_answers (attempt_id, question_id, chosen_index) values ($1,'z',1), ($1,'x',0)`, [ea]);
  // league results
  const season = (await old.query(`insert into public.league_seasons (starts_at, ends_at, status) values (now() - interval '14 days', now() - interval '7 days', 'closed') returning id`)).rows[0].id;
  await old.query(`insert into public.league_season_results (season_id, user_id, tier_index, points, final_rank, participants, zone, applied, new_tier_index)
    values ($1,$2,1,50,1,3,'promotion',false,1), ($1,$3,1,30,2,3,'safe',false,1), ($1,$4,0,10,1,1,'promotion',false,0)`, [season, u1, u2, u3]);
  // auth: two sessions (one fully revoked), a token chain inside the first
  const hash = (c) => c.repeat(64);
  const pw = `$2a$10$${'a'.repeat(53)}`;
  await old.query('insert into public.auth_accounts (user_id, email, password_hash) values ($1,$2,$3)', [u1, 'one@example.com', pw]);
  const f1 = uid(); const f2 = uid();
  await old.query(`insert into public.auth_refresh_tokens (user_id, token_hash, family_id, device, expires_at, revoked_at, revoked_reason) values ($1,$2,$3,'phone', now() + interval '1 day', now(), 'rotated')`, [u1, hash('a'), f1]);
  await old.query(`insert into public.auth_refresh_tokens (user_id, token_hash, family_id, device, expires_at) values ($1,$2,$3,'phone', now() + interval '1 day')`, [u1, hash('b'), f1]);
  await old.query(`insert into public.auth_refresh_tokens (user_id, token_hash, family_id, device, expires_at, revoked_at, revoked_reason) values ($1,$2,$3,'laptop', now() + interval '1 day', now(), 'logout')`, [u1, hash('c'), f2]);
  // duplicated facts: settings goal changed later than the profile goal; account e-mail differs from the profile e-mail
  await old.query(`update public.user_profiles set goal_id = 'clat', updated_at = now() - interval '2 days' where user_id = $1`, [u2]);
  await old.query(`update public.user_settings set goal_id = 'aibe', updated_at = now() where user_id = $1`, [u2]);

  const counts = async () => Object.fromEntries((await Promise.all(['public.battles', 'public.quiz_sessions', 'public.exam_attempts', 'public.battle_answers', 'public.quiz_session_answers', 'public.exam_attempt_answers', 'public.league_season_results', 'public.auth_refresh_tokens', 'public.user_profiles']
    .map(async (t) => [t, (await old.query(`select count(*)::int n from ${t}`)).rows[0].n]))));
  const before = await counts();
  await old.exec(migration('010_learner_normalization.sql'));
  assert.deepStrictEqual(await counts(), before, 'no existing row was added or removed');
  const q = async (sql, p) => (await old.query(sql, p)).rows;
  assert.deepStrictEqual((await q('select round, question_id from public.battle_questions where battle_id = $1 order by round', [b])).map((r) => [r.round, r.question_id]), [[1, 'q1'], [2, 'q2'], [3, 'q3']]);
  assert.deepStrictEqual((await q('select position, question_id from public.quiz_session_questions where session_id = $1 order by position', [qs])).map((r) => [r.position, r.question_id]), [[1, 'a'], [2, 'b'], [3, 'c']]);
  assert.deepStrictEqual((await q('select position, name from public.exam_attempt_sections where attempt_id = $1 order by position', [ea])).map((r) => [r.position, r.name]), [[0, 'S1'], [1, 'S2']]);
  assert.deepStrictEqual((await q('select question_id, section_position, position from public.exam_attempt_questions where attempt_id = $1 order by section_position, position', [ea])).map((r) => [r.question_id, r.section_position, r.position]),
    [['x', 0, 0], ['y', 0, 1], ['z', 1, 1]], 'a repeated question is kept once at its first place');
  assert.deepStrictEqual((await q('select tier_index, participants from public.league_season_tiers where season_id = $1 order by tier_index', [season])).map((r) => [r.tier_index, r.participants]), [[0, 1], [1, 3]]);
  const sessions = await q('select id, user_id, device, revoked_at is not null as revoked, revoked_reason from public.auth_sessions order by device');
  assert.deepStrictEqual(sessions.map((s) => [s.id, s.device, s.revoked, s.revoked_reason]), [[f2, 'laptop', true, 'logout'], [f1, 'phone', false, null]], 'a session is revoked only when all of its tokens are');
  assert.strictEqual((await q('select goal_id from public.user_profiles where user_id = $1', [u2]))[0].goal_id, 'aibe', 'the more recent change wins');
  assert.strictEqual((await q('select goal_id from public.user_settings where user_id = $1', [u2]))[0].goal_id, 'aibe');
  assert.strictEqual((await q('select email from public.user_profiles where user_id = $1', [u1]))[0].email, 'one@example.com', 'profile e-mail follows the login');
  // every NOT VALID constraint can now be validated
  for (const [t, c] of [['battle_answers', 'battle_answers_question_fk'], ['quiz_session_answers', 'quiz_session_answers_question_fk'], ['exam_attempt_answers', 'exam_attempt_answers_question_fk'],
    ['league_season_results', 'league_season_results_tier_fk'], ['auth_refresh_tokens', 'auth_refresh_tokens_session_fk'], ['user_profiles', 'user_profiles_deleted_consistent']]) {
    await old.exec(`alter table public.${t} validate constraint ${c}`);
  }
  // running the migration again changes nothing (repeatable)
  const snap = async () => JSON.stringify((await Promise.all(['battle_questions', 'quiz_session_questions', 'exam_attempt_questions', 'league_season_tiers', 'auth_sessions'].map((t) => old.query(`select count(*)::int n from public.${t}`)))).map((r) => r.rows[0].n));
  const first = await snap();
  await old.exec(migration('010_learner_normalization.sql'));
  assert.strictEqual(await snap(), first);
  // the old columns are all still there
  assert.strictEqual((await q(`select count(*)::int n from information_schema.columns where table_schema='public' and ((table_name='battle_answers' and column_name='question_id') or (table_name='battles' and column_name='question_ids') or (table_name='quiz_sessions' and column_name='question_ids') or (table_name='exam_attempts' and column_name='sections') or (table_name='league_season_results' and column_name='participants') or (table_name='auth_refresh_tokens' and column_name in ('user_id','device')) or (table_name='user_settings' and column_name='goal_id'))`))[0].n, 8);
  await old.close();
});

test('validation finds rows that do not fit: an answer to a question that was never served', async () => {
  const old = new PGlite();
  await old.exec('create table public.admins (user_id uuid primary key)');
  for (const f of fs.readdirSync(MIG).filter((x) => x.endsWith('.sql') && x < '010').sort()) await old.exec(migration(f));
  const u = uid();
  await old.query('insert into public.user_profiles (user_id) values ($1)', [u]);
  const s = (await old.query(`insert into public.quiz_sessions (user_id, kind, question_ids, expires_at, total) values ($1,'lesson','["a"]'::jsonb, now() + interval '1 hour', 1) returning id`, [u])).rows[0].id;
  await old.query(`insert into public.quiz_session_answers (session_id, question_id, seq, chosen_index, is_correct) values ($1,'ghost',1,0,false)`, [s]);
  await old.exec(migration('010_learner_normalization.sql')); // applies: the constraint is NOT VALID, existing rows are not checked
  await assert.rejects(old.exec('alter table public.quiz_session_answers validate constraint quiz_session_answers_question_fk'), (e) => e.code === '23503');
  await assert.rejects(old.query(`insert into public.quiz_session_answers (session_id, question_id, seq, chosen_index, is_correct) values ($1,'ghost2',2,0,false)`, [s]), (e) => e.code === '23503', 'new bad rows are refused at once');
  await old.close();
});

// ---------------------------------------------------------------- quiz sessions
test('a quiz session stores its ordered questions as rows; the database refuses answers to questions that were not served', async () => {
  const u = await newUser();
  const r = await call('post', '/quiz-sessions', u, { kind: 'daily' });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  const id = r.body.data.id;
  const legacy = (await pg.query('select question_ids from public.quiz_sessions where id = $1', [id])).rows[0].question_ids;
  const rows = (await pg.query('select question_id from public.quiz_session_questions where session_id = $1 order by position', [id])).rows.map((x) => x.question_id);
  assert.deepStrictEqual(rows, legacy, 'same questions in the same order');
  const first = (await call('get', `/quiz-sessions/${id}/questions`, u)).body.data.questions[0];
  const ans = await call('post', `/quiz-sessions/${id}/answers`, u, { questionId: first.id, chosenIndex: 0 });
  assert.strictEqual(ans.status, 200);
  await rejects(pg.query(`insert into public.quiz_session_answers (session_id, question_id, seq, chosen_index, is_correct) values ($1, 'not-served', 9, 0, false)`, [id]));
  const other = await newUser();
  assert.strictEqual((await call('get', `/quiz-sessions/${id}/questions`, other)).status, 404, 'isolation: another learner cannot see the session');
});

// ---------------------------------------------------------------- battles
test('a battle stores its rounds as rows; an answer must carry that round’s question', async () => {
  const mk = async (name) => { const u = await newUser(); await call('patch', '/me', u, { name }); return u; };
  const a = await mk('Asha'); const b = await mk('Bhim');
  const made = await call('post', '/battles', a, { topic: 'mixed', visibility: 'public' });
  const id = made.body.data.id;
  assert.strictEqual((await call('post', `/battles/${id}/join`, b)).status, 200);
  const legacy = (await pg.query('select question_ids from public.battles where id = $1', [id])).rows[0].question_ids;
  const rows = (await pg.query('select question_id from public.battle_questions where battle_id = $1 order by round', [id])).rows.map((x) => x.question_id);
  assert.deepStrictEqual(rows, legacy);
  const cur = (await call('get', `/battles/${id}/question`, a)).body.data.question;
  assert.strictEqual(cur.id, rows[0]);
  const ok = await call('post', `/battles/${id}/answers`, a, { questionId: cur.id, chosenIndex: bank.get(cur.id).answer });
  assert.strictEqual(ok.status, 200);
  // the redundant question_id column cannot disagree with the round's question any more
  await rejects(pg.query(`insert into public.battle_answers (battle_id, user_id, round, question_id, chosen_index, is_correct) values ($1, $2, 1, $3, 0, false)`, [id, b.id, rows[1]]));
  await rejects(pg.query(`insert into public.battle_answers (battle_id, user_id, round, question_id, chosen_index, is_correct) values ($1, $2, 2, 'not-this-round', 0, false)`, [id, a.id]));
});

// ---------------------------------------------------------------- exam attempts
test('an exam attempt stores its sections and questions as rows next to the snapshot; answers must belong to the attempt', async () => {
  const u = await newUser();
  const r = await call('post', '/exams/aibe-1/attempts', u);
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  const id = r.body.data.id;
  const snap = (await pg.query('select sections from public.exam_attempts where id = $1', [id])).rows[0].sections;
  const secs = (await pg.query('select position, name from public.exam_attempt_sections where attempt_id = $1 order by position', [id])).rows;
  assert.deepStrictEqual(secs.map((s) => s.name), snap.map((s) => s.name));
  const qs = (await pg.query('select question_id, section_position, position from public.exam_attempt_questions where attempt_id = $1 order by section_position, position', [id])).rows;
  const expected = [];
  const seen = new Set();
  snap.forEach((s, si) => s.questionIds.forEach((q, qi) => { if (!seen.has(q)) { seen.add(q); expected.push([q, si, qi]); } }));
  assert.deepStrictEqual(qs.map((x) => [x.question_id, x.section_position, x.position]), expected);
  const q0 = qs[0].question_id;
  const save = await call('put', `/exam-attempts/${id}/answers/${q0}`, u, { chosenIndex: 0 });
  assert.strictEqual(save.status, 200, JSON.stringify(save.body));
  await rejects(pg.query(`insert into public.exam_attempt_answers (attempt_id, question_id, chosen_index) values ($1, 'foreign-question', 0)`, [id]));
  assert.strictEqual((await call('get', `/exam-attempts/${id}`, await newUser())).status, 404, 'isolation holds');
});

// ---------------------------------------------------------------- league seasons
test('closing a season records each tier’s participant count once; results must agree with it', async () => {
  const league = config.arena.league;
  const saved = { ...league };
  league.promotionEnabled = false;
  try {
    await pg.exec('delete from public.reward_transactions; delete from public.league_season_results; delete from public.league_season_tiers; delete from public.league_seasons;');
    const users = [];
    for (let i = 0; i < 4; i++) { const u = await newUser(); await call('get', '/me', u); users.push(u); }
    const past = (await pg.query(`insert into public.league_seasons (starts_at, ends_at) values (now() - interval '10 days', now() - interval '3 days') returning id`)).rows[0];
    for (let i = 0; i < 4; i++) await pg.query(`insert into public.reward_transactions (user_id, kind, amount, reason, source_type, source_id, created_at) values ($1,'xp',$2,'t','t',$3, now() - interval '5 days')`, [users[i].id, (i + 1) * 10, `s${i}`]);
    assert.strictEqual(await leagueService.closeSeason(past.id), true);
    const tiers = (await pg.query('select tier_index, participants from public.league_season_tiers where season_id = $1', [past.id])).rows;
    assert.deepStrictEqual(tiers, [{ tier_index: 0, participants: 4 }]);
    assert.strictEqual(await n('select count(*)::int n from public.league_season_results where season_id = $1', [past.id]), 4);
    await rejects(pg.query('update public.league_season_results set participants = 9 where season_id = $1', [past.id]));
    await rejects(pg.query('update public.league_season_tiers set participants = 9 where season_id = $1', [past.id]), '23503'); // would orphan the results
  } finally { Object.assign(league, saved); }
});

// ---------------------------------------------------------------- login sessions
test('every login has a session row (id = family = access-token sid); logout, logout-all and refresh keep it in step', async () => {
  const email = uniqueEmail();
  await call('post', '/auth/register', undefined, { email, password: PASSWORD, name: 'Plain Learner' });
  const login = async () => (await call('post', '/auth/login', undefined, { email, password: PASSWORD })).body.data;
  const a = await login(); const b = await login();
  const sid = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()).sid;
  const rows = (await pg.query('select id, revoked_at from public.auth_sessions where user_id = $1', [a.user.id])).rows;
  assert.ok(rows.some((r) => r.id === sid(a.accessToken)) && rows.some((r) => r.id === sid(b.accessToken)));
  assert.ok(rows.every((r) => r.revoked_at === null));
  const rotated = (await call('post', '/auth/refresh', undefined, { refreshToken: a.refreshToken })).body.data;
  assert.strictEqual(sid(rotated.accessToken), sid(a.accessToken), 'refresh stays in the same session');
  assert.strictEqual(await n('select count(*)::int n from public.auth_sessions where user_id = $1', [a.user.id]), 3, 'register + two logins; refresh adds none');
  assert.ok((await pg.query('select last_used_at from public.auth_sessions where id = $1', [sid(a.accessToken)])).rows[0].last_used_at);
  await call('post', '/auth/logout', undefined, { refreshToken: rotated.refreshToken });
  const s1 = (await pg.query('select revoked_reason from public.auth_sessions where id = $1', [sid(a.accessToken)])).rows[0];
  assert.strictEqual(s1.revoked_reason, 'logout');
  assert.strictEqual((await pg.query('select revoked_at from public.auth_sessions where id = $1', [sid(b.accessToken)])).rows[0].revoked_at, null, 'the other device is untouched');
  assert.strictEqual((await call('get', '/me', bearer(b.accessToken))).status, 200);
  assert.strictEqual((await call('post', '/auth/logout-all', bearer(b.accessToken))).status, 200);
  assert.strictEqual(await n('select count(*)::int n from public.auth_sessions where user_id = $1 and revoked_at is null', [a.user.id]), 0);
  const gone = await call('get', '/me', bearer(b.accessToken));
  assert.deepStrictEqual([gone.status, gone.body.error.code], [401, 'SESSION_REVOKED']);
  // a reused (rotated) refresh token revokes its session with the recorded reason
  const c = await login();
  const first = (await call('post', '/auth/refresh', undefined, { refreshToken: c.refreshToken })).body.data;
  config.security.refreshReuseGraceSeconds = 0;
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual((await call('post', '/auth/refresh', undefined, { refreshToken: c.refreshToken })).status, 401);
  assert.strictEqual((await pg.query('select revoked_reason from public.auth_sessions where id = $1', [sid(c.accessToken)])).rows[0].revoked_reason, 'reuse_detected');
  assert.ok(first.refreshToken);
  // deleting the account removes its sessions with it
  const d = await login();
  assert.ok(await n('select count(*)::int n from public.auth_sessions where user_id = $1', [d.user.id]) >= 1);
  await pg.query('delete from public.auth_accounts where user_id = $1', [d.user.id]);
  assert.strictEqual(await n('select count(*)::int n from public.auth_sessions where user_id = $1', [d.user.id]), 0);
});

// ---------------------------------------------------------------- duplicated facts
test('goal: the profile is the single source; the settings copy always follows, whichever API is used', async () => {
  const goals = (await contentRepository.getSnapshot()).goals.map((g) => g.id);
  assert.ok(goals.length >= 2);
  const [g1, g2] = goals.filter((g) => g !== 'clat').slice(0, 2);
  const u = await newUser();
  await call('get', '/me', u);
  const goalIn = async () => ({ p: (await call('get', '/me', u)).body.data.goalId, s: (await call('get', '/me/settings', u)).body.data.goalId });
  assert.strictEqual((await call('patch', '/me/settings', u, { goalId: g1 })).status, 200);
  assert.deepStrictEqual(await goalIn(), { p: g1, s: g1 }, 'a change through settings shows on the profile');
  assert.strictEqual((await call('patch', '/me', u, { goalId: g2 })).status, 200);
  assert.deepStrictEqual(await goalIn(), { p: g2, s: g2 }, 'a change through the profile shows in settings');
  assert.strictEqual((await call('patch', '/me/settings', u, { goalId: 'nonsense' })).status, 400);
  // the database itself prevents divergence
  await pg.query(`update public.user_settings set goal_id = $2 where user_id = $1`, [u.id, g1]);
  assert.strictEqual((await pg.query('select goal_id from public.user_settings where user_id = $1', [u.id])).rows[0].goal_id, g2, 'a direct write to the copy is overridden');
  await pg.query(`update public.user_profiles set goal_id = $2 where user_id = $1`, [u.id, g1]);
  assert.strictEqual((await pg.query('select goal_id from public.user_settings where user_id = $1', [u.id])).rows[0].goal_id, g1);
});

test('e-mail: the profile copy follows the login e-mail; deleted profiles are not touched', async () => {
  const email = uniqueEmail();
  const reg = (await call('post', '/auth/register', undefined, { email, password: PASSWORD, name: 'Mail Person' })).body.data;
  const read = async () => (await pg.query('select email from public.user_profiles where user_id = $1', [reg.user.id])).rows[0].email;
  assert.strictEqual(await read(), email);
  await pg.query('update public.auth_accounts set email = $2 where user_id = $1', [reg.user.id, 'changed@example.com']);
  assert.strictEqual(await read(), 'changed@example.com');
  const other = await call('post', '/auth/register', undefined, { email: uniqueEmail(), password: PASSWORD, name: 'Other' });
  assert.notStrictEqual((await pg.query('select email from public.user_profiles where user_id = $1', [other.body.data.user.id])).rows[0].email, 'changed@example.com', 'only that learner changed');
  await pg.query(`update public.user_profiles set status = 'deleted', deleted_at = now(), email = '' where user_id = $1`, [reg.user.id]);
  await pg.query('update public.auth_accounts set email = $2 where user_id = $1', [reg.user.id, 'again@example.com']);
  assert.strictEqual(await read(), '', 'a deleted (scrubbed) profile keeps no e-mail');
});

test('lifecycle: status "deleted" and deleted_at go together', async () => {
  const u = await newUser();
  await call('get', '/me', u);
  await rejects(pg.query(`update public.user_profiles set status = 'deleted' where user_id = $1`, [u.id]), '23514');
  await rejects(pg.query(`update public.user_profiles set deleted_at = now() where user_id = $1`, [u.id]), '23514');
  const del = await call('delete', '/me', u, { confirm: 'DELETE' });
  assert.ok(del.status < 300, JSON.stringify(del.body));
  const row = (await pg.query('select status, deleted_at from public.user_profiles where user_id = $1', [u.id])).rows[0];
  assert.deepStrictEqual([row.status, row.deleted_at !== null], ['deleted', true]);
});

// ---------------------------------------------------------------- the reward path is unchanged
test('learner progress is intact after the changes: a quiz reward lands once in the ledger and in user_stats (75 XP, 10 coins)', async () => {
  const saved = config.rewards.enabled;
  config.rewards.enabled = true;
  try {
    const u = await newUser();
    await call('get', '/me', u);
    const id = (await call('post', '/quiz-sessions', u, { kind: 'daily' })).body.data.id;
    const qs = (await call('get', `/quiz-sessions/${id}/questions`, u)).body.data.questions;
    for (const q of qs) assert.strictEqual((await call('post', `/quiz-sessions/${id}/answers`, u, { questionId: q.id, chosenIndex: bank.get(q.id).answer })).status, 200);
    const done = await call('post', `/quiz-sessions/${id}/complete`, u);
    assert.deepStrictEqual(done.body.data.rewards, { enabled: true, xp: 75, coins: 10 });
    assert.strictEqual((await call('post', `/quiz-sessions/${id}/complete`, u)).status, 200, 'completing again is harmless');
    const ledger = (await pg.query(`select coalesce(sum(amount),0)::int n from public.reward_transactions where user_id = $1 and kind = 'xp'`, [u.id])).rows[0].n;
    const total = (await pg.query('select xp_total from public.user_stats where user_id = $1', [u.id])).rows[0].xp_total;
    assert.deepStrictEqual([ledger, total], [75, 75], 'paid exactly once');
  } finally { config.rewards.enabled = saved; }
  void stats; void db;
});
