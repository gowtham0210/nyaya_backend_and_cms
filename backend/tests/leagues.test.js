const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { newUser } = require('./helpers/auth');
const app = require('../src/app');
const db = require('../src/config/database');
const config = require('../src/config/env');
const stats = require('../src/repositories/stats.repository');
const leagues = require('../src/services/league.service');

let pg;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });
beforeEach(async () => {
  await pg.exec(`delete from public.reward_transactions; update public.user_stats set xp_total = 0, coins_total = 0;
    delete from public.league_season_results; delete from public.league_seasons; update public.league_memberships set tier_index = 0;`);
});

const call = (method, p, u, body) => {
  let r = request(app)[method](`/api/v1${p}`);
  if (u) r = r.set(u.headers);
  if (body !== undefined) r = r.send(body);
  return r;
};
const using = async (obj, patch, fn) => {
  const saved = { ...obj };
  Object.assign(obj, patch);
  try { await fn(); } finally { Object.assign(obj, saved); }
};
/** A learner with a public name and XP in the ledger (written the way the reward service writes it). */
async function learner(name, xp = 0) {
  const u = await newUser();
  await call('patch', '/me', u, { name, city: 'Delhi' });
  if (xp) await db.transaction((tx) => stats.addReward(tx, u.id, { kind: 'xp', amount: xp, reason: 'test', sourceType: 'test', sourceId: `${u.id}-${xp}` }));
  return u;
}
const names = (r) => r.body.data.map((x) => x.name);

// ---------------- leaderboards ----------------
test('leaderboards need a signed-in learner', async () => {
  for (const p of ['/leaderboards/global', '/leaderboards/weekly', '/leagues', '/me/league']) assert.strictEqual((await call('get', p)).status, 401, p);
});

test('weekly, monthly and global boards rank by ledger XP with shared ranks for ties', async () => {
  const a = await learner('Asha', 50);
  await learner('Bhim', 30);
  await learner('Chitra', 30);
  const d = await learner('Dev', 10);
  await learner('Zero', 0);
  for (const period of ['weekly', 'monthly', 'global']) {
    const r = await call('get', `/leaderboards/${period}`, a);
    assert.strictEqual(r.status, 200, period);
    assert.deepStrictEqual([r.body.data[0].name, r.body.data[0].rank, r.body.data[0].position, r.body.data[0].points], ['Asha', 1, 1, 50], period);
    assert.deepStrictEqual(r.body.data.slice(1, 3).map((x) => [x.rank, x.points]), [[2, 30], [2, 30]], 'ties share rank 2');
    assert.deepStrictEqual(r.body.data.slice(1, 3).map((x) => x.position), [2, 3], 'positions stay unique');
    assert.deepStrictEqual(r.body.data.slice(1, 3).map((x) => x.name).sort(), ['Bhim', 'Chitra']);
    assert.deepStrictEqual(r.body.data[3] && [r.body.data[3].name, r.body.data[3].rank, r.body.data[3].position], ['Dev', 4, 4], 'rank skips after a tie');
    assert.strictEqual(r.body.data[0].isMe, true);
    assert.deepStrictEqual(r.body.meta.me, { rank: 1, position: 1, points: 50 });
    assert.strictEqual(r.body.meta.total, 4);
  }
  const mine = await call('get', '/leaderboards/weekly', d);
  assert.deepStrictEqual(mine.body.meta.me, { rank: 4, position: 4, points: 10 });
  const none = await call('get', '/leaderboards/weekly', await learner('Nobody'));
  assert.deepStrictEqual(none.body.meta.me, { rank: null, position: null, points: 0 });
  const page = await call('get', '/leaderboards/weekly?limit=2&page=2', a);
  assert.deepStrictEqual([page.body.data.length, page.body.data[1].name, page.body.meta.totalPages], [2, 'Dev', 2]);
  assert.strictEqual((await call('get', '/leaderboards/yearly', a)).status, 400);
});

test('boards expose only public profile fields', async () => {
  const a = await learner('Asha', 20);
  await call('patch', '/me', a, { email: 'asha@example.com', phone: '+910000000000' });
  const text = JSON.stringify((await call('get', '/leaderboards/global', a)).body);
  for (const secret of ['asha@example.com', '+910000000000', 'userId', 'user_id', a.id]) assert.ok(!text.includes(secret), `leaked ${secret}`);
});

test('ranking cannot be influenced by the client', async () => {
  const a = await learner('Asha', 10);
  const b = await learner('Bhim', 5);
  for (const field of ['xp', 'weeklyXp', 'lifetimeXp', 'points', 'coins']) assert.strictEqual((await call('patch', '/me', b, { [field]: 99999 })).status, 400, field);
  assert.strictEqual((await call('patch', '/me/settings', b, { weeklyXp: 99999 })).status, 400);
  assert.deepStrictEqual(names(await call('get', '/leaderboards/global', a)), ['Asha', 'Bhim']);
});

test('weekly only counts XP inside the season window; deactivated accounts drop off the board', async () => {
  const a = await learner('Asha', 40);
  const b = await learner('Bhim', 100);
  await pg.query(`update public.reward_transactions set created_at = now() - interval '3 weeks' where user_id = $1`, [b.id]);
  assert.deepStrictEqual(names(await call('get', '/leaderboards/weekly', a)), ['Asha']);
  assert.deepStrictEqual(names(await call('get', '/leaderboards/global', a)), ['Bhim', 'Asha']);
  await call('post', '/me/deactivate', b);
  assert.deepStrictEqual(names(await call('get', '/leaderboards/global', a)), ['Asha']);
});

// ---------------- leagues ----------------
test('leagues use the Flutter tier names and order; everyone starts in the first', async () => {
  const u = await learner('Asha');
  const r = (await call('get', '/leagues', u)).body.data;
  assert.deepStrictEqual(r.leagues.map((l) => l.name), ['Tribunal', 'District Court', 'Sessions Court', 'High Court', 'Supreme Court', 'Constitution Bench']);
  assert.deepStrictEqual(r.leagues.map((l) => l.index), [0, 1, 2, 3, 4, 5]);
  assert.deepStrictEqual([r.current.name, r.leagues[0].isCurrent, r.leagues[0].memberCount >= 1], ['Tribunal', true, true]);
  assert.ok(r.season.secondsLeft > 0);
  assert.strictEqual((await call('get', '/leagues/high', u)).body.data.name, 'High Court');
  assert.strictEqual((await call('get', '/leagues/3', u)).body.data.id, 'high');
  assert.strictEqual((await call('get', '/leagues/nope', u)).status, 404);
  assert.strictEqual((await call('get', '/leagues/9', u)).status, 404);
});

test('the weekly season is a Monday-to-Monday window in the application timezone', async () => {
  const u = await learner('Asha');
  const { season } = (await call('get', '/leagues', u)).body.data;
  const r = await pg.query(`select extract(isodow from $1::timestamptz at time zone $2)::int as dow, extract(hour from $1::timestamptz at time zone $2)::int as h,
    ($3::timestamptz - $1::timestamptz) as span`, [season.startsAt, config.app.timezone, season.endsAt]);
  assert.deepStrictEqual([r.rows[0].dow, r.rows[0].h], [1, 0]);
  assert.strictEqual(new Date(season.endsAt) - new Date(season.startsAt), 7 * 24 * 3600 * 1000);
  assert.ok(new Date(season.startsAt) <= new Date() && new Date() < new Date(season.endsAt));
});

test('league members list everyone in the tier (zero points included); the league board only those with points', async () => {
  const a = await learner('Asha', 30);
  await learner('Bhim', 10);
  const idle = await learner('Idle');
  await call('get', '/leagues', idle); // joining the league is lazy
  await call('get', '/leagues', a);
  const members = await call('get', '/leagues/tribunal/members', a);
  assert.deepStrictEqual(names(members).slice(0, 2), ['Asha', 'Bhim']);
  assert.ok(names(members).includes('Idle'));
  assert.strictEqual(members.body.data.find((x) => x.name === 'Idle').points, 0);
  const board = await call('get', '/leaderboards/league/tribunal', a);
  assert.ok(!names(board).includes('Idle'));
  assert.deepStrictEqual(names(board).slice(0, 2), ['Asha', 'Bhim']);
  assert.strictEqual((await call('get', '/leaderboards/league/high', a)).body.data.length, 0);
  const mine = (await call('get', '/me/league', a)).body.data;
  assert.deepStrictEqual([mine.league.name, mine.points, mine.rank, mine.participants], ['Tribunal', 30, 1, 2]);
});

test('zone rule: promotion for the top ranks, demotion for the bottom ranks, shared ranks share the fate', async () => {
  await using(config.arena.league, { promotionZone: 7, demotionZone: 5 }, () => {
    assert.strictEqual(leagues.zoneFor(1, 30), 'promotion');
    assert.strictEqual(leagues.zoneFor(7, 30), 'promotion');
    assert.strictEqual(leagues.zoneFor(8, 30), 'safe');
    assert.strictEqual(leagues.zoneFor(25, 30), 'safe');
    assert.strictEqual(leagues.zoneFor(26, 30), 'demotion');
    assert.strictEqual(leagues.zoneFor(30, 30), 'demotion');
    assert.strictEqual(leagues.zoneFor(3, 5), 'promotion', 'promotion wins when the zones overlap');
  });
});

/**
 * Moves the current season (and its ledger rows) into last week so it has finished.
 * Seasons are Monday-aligned weeks in the app timezone (Asia/Kolkata). The finished season must be the previous such
 * week, ending exactly at this week's Monday 00:00; a rolling "now minus N days" is not week-aligned and breaks the
 * lookup of the current season on Mondays.
 */
async function endCurrentSeason() {
  const tz = config.app.timezone;
  const monday = `(date_trunc('week', now() at time zone $1::text) at time zone $1::text)`;
  const s = (await pg.query(`select id from public.league_seasons where status = 'open' order by starts_at limit 1`)).rows[0];
  await pg.query(`update public.reward_transactions set created_at = ${monday} - interval '2 days'`, [tz]);
  await pg.query(`update public.league_seasons set starts_at = ${monday} - interval '7 days', ends_at = ${monday} where id = $2`, [tz, s.id]);
  return s.id;
}
const tierOfUser = async (id) => (await pg.query('select tier_index from public.league_memberships where user_id = $1', [id])).rows[0].tier_index;

async function seasonOfFour() {
  const a = await learner('Asha', 100), b = await learner('Bhim', 60), c = await learner('Chitra', 20), d = await learner('Dev', 5);
  const idle = await learner('Idle');
  for (const u of [a, b, c, d, idle]) await call('get', '/me/league', u);
  return { a, b, c, d, idle, id: await endCurrentSeason() };
}

test('closing a season records history but moves nobody while promotion is not approved (default)', async () => {
  const s = await seasonOfFour();
  assert.strictEqual(config.arena.league.promotionEnabled, false);
  const closed = await leagues.maintain();
  assert.deepStrictEqual(closed.closed, [s.id]);
  assert.deepStrictEqual(await Promise.all([s.a, s.b, s.c, s.d].map((u) => tierOfUser(u.id))), [0, 0, 0, 0]);
  const hist = (await call('get', '/me/league/history', s.a)).body.data;
  assert.deepStrictEqual([hist.length, hist[0].points, hist[0].finalRank, hist[0].zone, hist[0].applied, hist[0].moved], [1, 100, 1, 'promotion', false, 0]);
  assert.deepStrictEqual((await call('get', '/me/league/history', s.idle)).body.data, [], 'users without points are not ranked');
});

test('with promotion switched on, promotion and demotion move users between tiers and are stored in history', async () => {
  await using(config.arena.league, { promotionEnabled: true, promotionZone: 1, demotionZone: 1 }, async () => {
    const s = await seasonOfFour();
    // put Chitra and Dev one tier up so demotion is possible
    await pg.query('update public.league_memberships set tier_index = 1 where user_id = any($1::uuid[])', [[s.c.id, s.d.id]]);
    const stand = await call('get', '/leagues', s.a); // lazily closes the finished season
    assert.strictEqual(stand.status, 200);
    assert.deepStrictEqual(await Promise.all([s.a, s.b, s.c, s.d].map((u) => tierOfUser(u.id))), [1, 0, 2, 0]);
    // tier 0: Asha(100) and Bhim(60) -> Asha promoted (1 up), Bhim demoted but already at the bottom. tier 1: Chitra(20) and Dev(5) -> Chitra up, Dev down.
    const ha = (await call('get', '/me/league/history', s.a)).body.data[0];
    assert.deepStrictEqual([ha.league.name, ha.newLeague.name, ha.moved, ha.zone, ha.applied], ['Tribunal', 'District Court', 1, 'promotion', true]);
    const hb = (await call('get', '/me/league/history', s.b)).body.data[0];
    assert.deepStrictEqual([hb.zone, hb.moved, hb.finalRank, hb.participants], ['demotion', 0, 2, 2]);
    const hc = (await call('get', '/me/league/history', s.c)).body.data[0];
    assert.deepStrictEqual([hc.league.name, hc.newLeague.name, hc.finalRank], ['District Court', 'Sessions Court', 1]);
    const hd = (await call('get', '/me/league/history', s.d)).body.data[0];
    assert.deepStrictEqual([hd.newLeague.name, hd.moved], ['Tribunal', -1]);
    // a promoted user is ranked once, in the tier they played in
    assert.strictEqual((await pg.query('select count(*)::int as n from public.league_season_results where season_id = $1', [s.id])).rows[0].n, 4);
    assert.strictEqual((await call('get', '/me/league', s.a)).body.data.league.name, 'District Court');
    const summary = (await call('get', '/me/league', s.a)).body.data.summary;
    assert.deepStrictEqual([summary.seasonsPlayed, summary.promotions, summary.bestRank], [1, 1, 1]);
  });
});

test('closing is idempotent, even when several requests close the same season at once', async () => {
  await using(config.arena.league, { promotionEnabled: true, promotionZone: 1, demotionZone: 1 }, async () => {
    const s = await seasonOfFour();
    const out = await Promise.all([1, 2, 3, 4].map(() => leagues.maintain()));
    assert.strictEqual(out.flatMap((o) => o.closed).filter((x) => x === s.id).length, 1, 'closed exactly once');
    assert.strictEqual((await pg.query('select count(*)::int as n from public.league_season_results where season_id = $1', [s.id])).rows[0].n, 4);
    assert.strictEqual(await tierOfUser(s.a.id), 1, 'promoted once, not once per call');
    await leagues.maintain();
    assert.strictEqual(await tierOfUser(s.a.id), 1);
  });
});

test('season history lists finished seasons and their standings; the open season is not listed', async () => {
  const s = await seasonOfFour();
  await leagues.maintain();
  const list = (await call('get', '/leagues/seasons', s.a)).body;
  assert.deepStrictEqual([list.data.length, list.data[0].id, list.data[0].status], [1, s.id, 'closed']);
  const st = await call('get', `/leagues/seasons/${s.id}/standings?tier=tribunal`, s.a);
  assert.deepStrictEqual(st.body.data.map((x) => [x.name, x.rank, x.points, x.isMe]), [['Asha', 1, 100, true], ['Bhim', 2, 60, false], ['Chitra', 3, 20, false], ['Dev', 4, 5, false]]);
  const open = (await call('get', '/leagues', s.a)).body.data.season.id;
  assert.strictEqual((await call('get', `/leagues/seasons/${open}/standings`, s.a)).status, 404);
  assert.strictEqual((await call('get', '/leagues/seasons/not-a-uuid/standings', s.a)).status, 400);
});

test('a missed week is still recorded: gaps between seasons are filled and closed', async () => {
  const u = await learner('Asha', 10);
  await call('get', '/leagues', u);
  const cur = (await pg.query(`select id, starts_at from public.league_seasons where status = 'open'`)).rows[0];
  // pretend the app was not used for three weeks: the newest known season ended three weeks ago
  await pg.query(`update public.league_seasons set starts_at = starts_at - interval '4 weeks', ends_at = ends_at - interval '4 weeks' where id = $1`, [cur.id]);
  const r = await leagues.maintain();
  const rows = (await pg.query(`select status, starts_at from public.league_seasons order by starts_at`)).rows;
  assert.strictEqual(rows.length, 5, 'the original old week plus three missed weeks plus the current week');
  assert.deepStrictEqual(rows.map((x) => x.status), ['closed', 'closed', 'closed', 'closed', 'open']);
  assert.strictEqual(r.closed.length, 4);
  assert.ok(new Date(r.current.startsAt) <= new Date() && new Date() < new Date(r.current.endsAt));
});

test('only an admin can force a season close', async () => {
  const u = await learner('Asha');
  assert.strictEqual((await call('post', '/admin/league/seasons/close-due', u)).status, 403);
  await pg.query('insert into public.admins (user_id) values ($1)', [u.id]);
  const r = await call('post', '/admin/league/seasons/close-due', u);
  assert.strictEqual(r.status, 200);
  assert.ok(Array.isArray(r.body.data.closedSeasonIds));
});
