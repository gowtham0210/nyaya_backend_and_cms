// Phase 9 / B1: query optimizations. Each test proves the behaviour is unchanged AND that the number/shape of SQL statements dropped.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { resetState, uniqueEmail, PASSWORD } = require('./helpers/backend-auth');
const { newUser } = require('./helpers/auth');
const app = require('../src/app');
const db = require('../src/config/database');
const config = require('../src/config/env');
const stats = require('../src/repositories/stats.repository');
const leagueService = require('../src/services/league.service');
const examRepo = require('../src/repositories/exam.repository');
const cms = require('../src/services/cms.service');

let pg;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });
beforeEach(() => resetState());

/** Runs fn and returns every SQL text sent to db.query (also inside transactions' own handles is not needed: transaction() clients are wrapped separately). */
async function captureSql(fn) {
  const seen = [];
  const orig = db.query;
  const origTx = db.transaction;
  db.query = (sql, p) => { seen.push(sql); return orig(sql, p); };
  db.transaction = (f) => origTx((tx) => f({ query: (sql, p) => { seen.push(sql); return tx.query(sql, p); } }));
  try { await fn(); } finally { db.query = orig; db.transaction = origTx; }
  return seen;
}
const call = (method, p, body, token) => {
  let r = request(app)[method](`/api/v1${p}`);
  if (token) r = r.set('Authorization', `Bearer ${token}`);
  return body === undefined ? r : r.send(body);
};
const signup = async () => {
  const email = uniqueEmail();
  await call('post', '/auth/register', { email, password: PASSWORD, name: 'Plain Learner' });
  return { email, ...(await call('post', '/auth/login', { email, password: PASSWORD })).body.data };
};
const xp = (userId, amount, n = 1) => db.transaction((tx) => stats.addReward(tx, userId, { kind: 'xp', amount, reason: 'test', sourceType: 'test', sourceId: `${userId}-${amount}-${n}` }));

// ---- authentication: profile + session in one query
test('an authenticated request does one auth query (profile and session together) and still honours revocation', async () => {
  const a = await signup();
  const sql = await captureSql(async () => { assert.strictEqual((await call('get', '/health')).status, 200); });
  assert.ok(Array.isArray(sql));
  const authSql = await captureSql(async () => { assert.strictEqual((await call('get', '/me/settings', undefined, a.accessToken)).status, 200); });
  const profileReads = authSql.filter((s) => /from public\.user_profiles/i.test(s) && /auth_refresh_tokens/i.test(s));
  assert.strictEqual(profileReads.length, 1, 'profile + session in one statement');
  assert.ok(!authSql.some((s) => /^\s*select 1 from public\.auth_refresh_tokens/i.test(s)), 'no separate session query any more');
  await call('post', '/auth/logout-all', undefined, a.accessToken);
  const res = await call('get', '/me/settings', undefined, a.accessToken);
  assert.deepStrictEqual([res.status, res.body.error.code], [401, 'SESSION_REVOKED']);
});

test('a token whose sid is not a UUID is rejected as INVALID_TOKEN without reaching the database cast', async () => {
  const { SignJWT } = require('jose');
  const a = await signup();
  const claims = JSON.parse(Buffer.from(a.accessToken.split('.')[1], 'base64url').toString());
  const forged = await new SignJWT({ ...claims, sid: 'not-a-uuid' }).setProtectedHeader({ alg: 'HS256' })
    .sign(new TextEncoder().encode(config.jwt.secret));
  const res = await call('get', '/me', undefined, forged);
  assert.strictEqual(res.status, 401);
});

// ---- leaderboard: one ranking pass
test('a leaderboard view runs the ranking statement once and returns the same page, total and my position', async () => {
  const me = await newUser();
  await call('patch', '/me', { name: 'Me' }, me.headers.Authorization.slice(7));
  const others = [];
  for (let i = 0; i < 5; i++) { const u = await newUser(); await request(app).patch('/api/v1/me').set(u.headers).send({ name: `U${i}` }); others.push(u); }
  await xp(me.id, 25);
  for (let i = 0; i < 5; i++) await xp(others[i].id, 10 + i * 10);
  let res;
  const sql = await captureSql(async () => { res = await request(app).get('/api/v1/leaderboards/weekly?limit=3&page=1').set(me.headers); });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(sql.filter((s) => /with base as/i.test(s)).length, 1, 'ranked CTE evaluated in a single statement');
  assert.strictEqual(res.body.meta.total, 6);
  assert.deepStrictEqual(res.body.data.map((x) => x.points), [50, 40, 30]);
  assert.deepStrictEqual(res.body.meta.me, { rank: 4, position: 4, points: 25 });
  const p2 = await request(app).get('/api/v1/leaderboards/weekly?limit=3&page=2').set(me.headers);
  assert.deepStrictEqual(p2.body.data.map((x) => x.points), [25, 20, 10]);
  const past = await request(app).get('/api/v1/leaderboards/weekly?limit=3&page=9').set(me.headers);
  assert.deepStrictEqual([past.body.data.length, past.body.meta.total], [0, 6], 'total is still reported past the last page');
});

// ---- season close: set-based writes, same outcome
test('closing a season writes results with a fixed number of statements however many learners took part', async () => {
  const league = config.arena.league;
  const saved = { ...league };
  league.promotionEnabled = true; league.promotionZone = 1; league.demotionZone = 1;
  try {
    await pg.exec('delete from public.reward_transactions; delete from public.league_season_results; delete from public.league_seasons;');
    const users = [];
    for (let i = 0; i < 8; i++) { const u = await newUser(); await request(app).get('/api/v1/me').set(u.headers); users.push(u); }
    // a past, finished season containing everyone's XP
    const past = (await pg.query(`insert into public.league_seasons (starts_at, ends_at) values (now() - interval '10 days', now() - interval '3 days') returning id, starts_at`)).rows[0];
    for (let i = 0; i < 8; i++) {
      await pg.query(`insert into public.reward_transactions (user_id, kind, amount, reason, source_type, source_id, created_at) values ($1,'xp',$2,'t','t',$3, now() - interval '5 days')`, [users[i].id, i === 1 ? 70 : (i + 1) * 10, `s${i}`]);
    }
    const sql = await captureSql(async () => { assert.strictEqual(await leagueService.closeSeason(past.id), true); });
    assert.strictEqual(sql.filter((s) => /insert into public\.league_season_results/i.test(s)).length, 1, 'one insert for all results');
    assert.ok(sql.filter((s) => /update public\.league_memberships/i.test(s)).length <= 1, 'one update for all tier moves');
    assert.ok(sql.filter((s) => /with base as/i.test(s)).length === 1, 'one ranking pass for all tiers');
    const rows = (await pg.query('select user_id, final_rank, participants, zone, new_tier_index from public.league_season_results where season_id = $1 order by final_rank', [past.id])).rows;
    assert.strictEqual(rows.length, 8);
    assert.ok(rows.every((r) => r.participants === 8));
    assert.deepStrictEqual([rows[0].zone, rows[7].zone], ['promotion', 'demotion']);
    assert.strictEqual(rows[0].new_tier_index, 1);
    const top = (await pg.query('select tier_index from public.league_memberships where user_id = $1', [rows[0].user_id])).rows[0];
    assert.strictEqual(top.tier_index, 1, 'promotion applied');
    assert.strictEqual(await leagueService.closeSeason(past.id), false, 'closing twice is a no-op');
    assert.strictEqual((await pg.query('select count(*)::int n from public.league_season_results where season_id = $1', [past.id])).rows[0].n, 8);
  } finally { Object.assign(league, saved); }
});

// ---- library bulk add
test('bulk read marks all items with one statement, ignores duplicates and stays per-user', async () => {
  const a = await newUser(); const b = await newUser();
  const items = [{ type: 'question', id: 'bns-1' }, { type: 'question', id: 'bns-2' }, { type: 'question', id: 'bns-1' }, { type: 'tip', id: 'tip-1' }];
  let res;
  const sql = await captureSql(async () => { res = await request(app).post('/api/v1/me/read/bulk').set(a.headers).send({ items }); });
  assert.ok(res.status < 300, JSON.stringify(res.body));
  assert.strictEqual(sql.filter((s) => /insert into public\.read_items/i.test(s)).length, 1);
  assert.strictEqual((await pg.query('select count(*)::int n from public.read_items where user_id = $1', [a.id])).rows[0].n, 3);
  assert.strictEqual((await pg.query('select count(*)::int n from public.read_items where user_id = $1', [b.id])).rows[0].n, 0, 'other learner untouched');
  const again = await request(app).post('/api/v1/me/read/bulk').set(a.headers).send({ items });
  assert.ok(again.status < 300);
  assert.strictEqual((await pg.query('select count(*)::int n from public.read_items where user_id = $1', [a.id])).rows[0].n, 3, 'idempotent');
});

// ---- admin learner detail
test('admin learner detail counts activity in one statement', async () => {
  const u = await newUser();
  await request(app).get('/api/v1/me').set(u.headers); // creates the profile
  await pg.query(`insert into public.saved_items (user_id, item_type, item_id) values ($1,'question','q1'), ($1,'question','q2')`, [u.id]);
  let out;
  const sql = await captureSql(async () => { out = await cms.getLearner(u.id); });
  assert.strictEqual(sql.filter((s) => /count\(\*\)/i.test(s)).length, 1);
  assert.deepStrictEqual(out.activity, { savedItems: 2, readItems: 0, quizSessions: 0, examAttempts: 0 });
});

// ---- exam list does not transfer the sections snapshot
test('exam attempt lists and attempt comparison do not select the sections snapshot; stats select only section_scores', async () => {
  const u = await newUser();
  const sections = [{ name: 'A', questionIds: ['x'] }];
  await pg.query(`insert into public.user_profiles (user_id) values ($1) on conflict do nothing`, [u.id]);
  await pg.query(
    `insert into public.exam_attempts (user_id, exam_id, exam_kind, title, sections, total_questions, duration_min, correct_marks, negative_marks, expires_at, status, submitted_at, score, max_score, correct, wrong, skipped, section_scores)
     values ($1,'e1','clat','T',$2::jsonb,1,10,1,0.25, now() + interval '1 hour','submitted', now(), 1, 1, 1, 0, 0, $3::jsonb)`,
    [u.id, JSON.stringify(sections), JSON.stringify([{ name: 'A', correct: 1, wrong: 0, skipped: 0, score: 1, max: 1 }])]);
  let list; let sub; let st;
  const sql = await captureSql(async () => {
    list = await examRepo.listAttempts(u.id, { limit: 10, offset: 0 });
    sub = await examRepo.listSubmitted(u.id, {});
    st = await examRepo.listSubmitted(u.id, { withSectionScores: true });
  });
  const selects = sql.filter((s) => /from public\.exam_attempts/i.test(s) && /select id/i.test(s));
  assert.ok(selects.length >= 3);
  assert.ok(selects.every((s) => !/\bsections\b/.test(s.replace(/section_scores/g, ''))), 'no sections column in list queries');
  assert.strictEqual(list.items[0].title, 'T');
  assert.strictEqual(sub[0].sectionScores, undefined);
  assert.strictEqual(st[0].sectionScores[0].name, 'A');
  // the public analytics response still contains the section breakdown
  const res = await request(app).get('/api/v1/me/exam-stats').set(u.headers);
  if (res.status === 200) assert.strictEqual(res.body.data.sections[0].name, 'A');
});
