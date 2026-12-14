const db = require('../config/database');

// ---- time windows (all computed by PostgreSQL in the application timezone) -------------------------
/** Start/end of the current ISO week (Monday 00:00) or calendar month in `tz`. */
async function currentWindow(period, tz, q = db) {
  const unit = period === 'monthly' ? 'month' : 'week';
  const r = await q.query(
    `select (date_trunc('${unit}', now() at time zone $1::text) at time zone $1::text) as starts_at,
            ((date_trunc('${unit}', now() at time zone $1::text) + interval '1 ${unit}') at time zone $1::text) as ends_at`, [tz]);
  return { startsAt: r.rows[0].starts_at, endsAt: r.rows[0].ends_at };
}

// ---- memberships --------------------------------------------------------------------------------
async function ensureMembership(userId, q = db) {
  await q.query('insert into public.league_memberships (user_id) values ($1) on conflict (user_id) do nothing', [userId]);
  const r = await q.query('select tier_index, joined_at from public.league_memberships where user_id = $1', [userId]);
  return { tierIndex: r.rows[0].tier_index, joinedAt: r.rows[0].joined_at };
}

/** Read-only: a user who never opened the league is in the first tier. */
const currentTier = async (userId, q = db) => {
  const r = await q.query('select tier_index from public.league_memberships where user_id = $1', [userId]);
  return r.rows[0] ? r.rows[0].tier_index : 0;
};

const tierCounts = async () => {
  const r = await db.query(
    `select m.tier_index, count(*)::int as n from public.league_memberships m join public.user_profiles u on u.user_id = m.user_id and u.status = 'active' group by m.tier_index`);
  return new Map(r.rows.map((x) => [x.tier_index, x.n]));
};

// ---- seasons ------------------------------------------------------------------------------------
const toSeason = (r) => ({ id: r.id, startsAt: r.starts_at, endsAt: r.ends_at, status: r.status, processedAt: r.processed_at });
const SEASON_COLS = 'id, starts_at, ends_at, status, processed_at';

/**
 * Makes sure a season row exists for the current week and for every week since the newest known one
 * (so a week nobody visited is still recorded and can be closed later). Returns the current season.
 */
async function ensureSeasons(tz, q = db) {
  const cur = await currentWindow('weekly', tz, q);
  const last = (await q.query('select max(ends_at) as e from public.league_seasons')).rows[0].e;
  let start = last && new Date(last) < new Date(cur.startsAt) ? last : cur.startsAt;
  for (let guard = 0; guard < 60 && new Date(start) <= new Date(cur.startsAt); guard++) {
    const w = await q.query(
      `select (($1::timestamptz at time zone $2::text + interval '1 week') at time zone $2::text) as e`, [start, tz]);
    await q.query('insert into public.league_seasons (starts_at, ends_at) values ($1, $2) on conflict (starts_at) do nothing', [start, w.rows[0].e]);
    start = w.rows[0].e;
  }
  const r = await q.query(`select ${SEASON_COLS} from public.league_seasons where starts_at = $1`, [cur.startsAt]);
  return toSeason(r.rows[0]);
}

async function dueSeasonIds(q = db) {
  const r = await q.query(`select id from public.league_seasons where status = 'open' and ends_at <= now() order by starts_at`);
  return r.rows.map((x) => x.id);
}

async function lockSeason(id, q) {
  const r = await q.query(`select ${SEASON_COLS} from public.league_seasons where id = $1 for update`, [id]);
  return r.rows[0] ? toSeason(r.rows[0]) : null;
}

const markSeasonClosed = (q, id) => q.query(`update public.league_seasons set status = 'closed', processed_at = now() where id = $1`, [id]);

async function findSeason(id, q = db) {
  const r = await q.query(`select ${SEASON_COLS} from public.league_seasons where id = $1`, [id]);
  return r.rows[0] ? toSeason(r.rows[0]) : null;
}

async function listClosedSeasons({ limit, offset }) {
  const total = (await db.query(`select count(*)::int as n from public.league_seasons where status = 'closed'`)).rows[0].n;
  const r = await db.query(`select ${SEASON_COLS} from public.league_seasons where status = 'closed' order by starts_at desc limit ${limit} offset ${offset}`);
  return { total, items: r.rows.map(toSeason) };
}

// ---- ranking from the trusted ledger -----------------------------------------------------------------
/**
 * Builds the ranked-users CTE. Points are always sums of XP rows in reward_transactions (server-written) for the window,
 * or user_stats.xp_total for the all-time board. Only active accounts are ranked.
 *   source: 'ledger'  users with points > 0 in [start, end)           (weekly, monthly, season leaderboards)
 *           'global'  users with a lifetime XP total > 0
 *           'members' every active member of a tier, zero points included
 * `tier` (optional) keeps one league tier; users without a membership row count as tier 0.
 */
function rankedSql(source, tier) {
  const args = [];
  const arg = (v) => { args.push(v); return `$${args.length}`; };
  let base;
  if (source === 'global') {
    base = `select s.user_id, s.xp_total as points from public.user_stats s where s.xp_total > 0`;
  } else {
    const s = arg(null), e = arg(null); // filled in by the caller (positions 1 and 2)
    const pts = `select r.user_id, sum(r.amount)::int as points from public.reward_transactions r
                 where r.kind = 'xp' and r.created_at >= ${s} and r.created_at < ${e} group by r.user_id having sum(r.amount) > 0`;
    base = source === 'members'
      // members = rows in league_memberships plus anyone who earned points without having opened the league yet (tier 0)
      ? `select m.user_id, coalesce(p.points, 0) as points from public.league_memberships m left join (${pts}) p on p.user_id = m.user_id
         union all select p.user_id, p.points from (${pts}) p where not exists (select 1 from public.league_memberships x where x.user_id = p.user_id)`
      : pts;
  }
  const tierFilter = tier === undefined || tier === null ? '' : ` and coalesce(m2.tier_index, 0) = ${arg(tier)}`;
  const sql = `with base as (${base}),
    ranked as (
      select b.user_id, b.points, u.name, u.city, u.avatar_url, coalesce(m2.tier_index, 0) as tier_index,
             rank() over (order by b.points desc) as rank,
             row_number() over (order by b.points desc, b.user_id) as position
        from base b
        join public.user_profiles u on u.user_id = b.user_id and u.status = 'active'
        left join public.league_memberships m2 on m2.user_id = b.user_id
       where true${tierFilter}
    )`;
  return { sql, args, windowed: source !== 'global' };
}

/**
 * One statement returns the total, the requested page and (optionally) the caller's own row. The `ranked` CTE is referenced
 * three times, so PostgreSQL computes it once (it is materialized) instead of the previous three separate ranking passes.
 */
async function leaderboard({ source, start, end, tier }, { limit, offset, meId }, q = db) {
  const b = rankedSql(source, tier);
  const args = b.args.map((v, i) => (b.windowed && i === 0 ? start : b.windowed && i === 1 ? end : v));
  const cols = `user_id, points, name, city, avatar_url, tier_index::int as tier_index, rank::int as rank, position::int as position`;
  const nulls = `null::uuid as user_id, null::int as points, null::text as name, null::text as city, null::text as avatar_url, null::int as tier_index, null::int as rank, null::int as position`;
  const parts = [
    `select 'total' as k, ${nulls}, count(*)::int as n from ranked`,
    `(select 'page' as k, ${cols}, 0 as n from ranked order by position limit ${Number(limit)} offset ${Number(offset)})`,
  ];
  const params = [...args];
  if (meId) {
    params.push(meId);
    parts.push(`select 'me' as k, ${cols}, 0 as n from ranked where user_id = $${params.length}`);
  }
  const all = (await q.query(`${b.sql} ${parts.join(' union all ')}`, params)).rows;
  const total = all.find((r) => r.k === 'total').n;
  const rows = all.filter((r) => r.k === 'page').sort((x, y) => x.position - y.position);
  let me = null;
  if (meId) {
    const m = all.find((r) => r.k === 'me');
    me = m ? { rank: m.rank, position: m.position, points: m.points } : { rank: null, position: null, points: 0 };
  }
  return { total, rows: rows.map((r) => ({ userId: r.user_id, rank: r.rank, position: r.position, points: r.points, name: r.name, city: r.city, avatarUrl: r.avatar_url, tierIndex: r.tier_index })), me };
}

/**
 * Every ranked participant (points > 0) of EVERY tier for a window, in one pass. Ranks and participant counts are per tier
 * (competition ranking, ties share a rank). Used when closing a season.
 */
async function seasonStandingsAll(start, end, q) {
  const b = rankedSql('ledger', undefined);
  const rows = (await q.query(
    `${b.sql} select user_id, tier_index::int as tier_index, points,
        rank() over (partition by tier_index order by points desc)::int as tier_rank,
        count(*) over (partition by tier_index)::int as participants
       from ranked order by tier_index, points desc, user_id`, [start, end])).rows;
  return rows.map((r) => ({ userId: r.user_id, tierIndex: r.tier_index, points: r.points, rank: r.tier_rank, participants: r.participants }));
}

/** Gives a membership row (tier 0) to everyone who earned XP in the window but never opened the league. */
const backfillMemberships = (q, start, end) =>
  q.query(
    `insert into public.league_memberships (user_id)
     select distinct r.user_id from public.reward_transactions r join public.user_profiles u on u.user_id = r.user_id and u.status = 'active'
      where r.kind = 'xp' and r.created_at >= $1 and r.created_at < $2 on conflict (user_id) do nothing`, [start, end]);

/** The ranked-user count of each tier for a season (the fact `participants` of every result of that tier refers to). */
const insertTiers = (q, seasonId, tiers) => (tiers.length === 0 ? Promise.resolve() : q.query(
  `insert into public.league_season_tiers (season_id, tier_index, participants)
   select $1::uuid, u.tier_index, u.participants from unnest($2::int[], $3::int[]) as u(tier_index, participants) on conflict (season_id, tier_index) do nothing`,
  [seasonId, tiers.map((t) => t.tierIndex), tiers.map((t) => t.participants)]));

/** Inserts many season results in one statement. rows = [{seasonId,userId,tierIndex,points,finalRank,participants,zone,applied,newTierIndex}] */
const insertResults = (q, rows) => (rows.length === 0 ? Promise.resolve() : q.query(
  `insert into public.league_season_results (season_id, user_id, tier_index, points, final_rank, participants, zone, applied, new_tier_index)
   select $1::uuid, u.user_id, u.tier_index, u.points, u.final_rank, u.participants, u.zone, $2::boolean, u.new_tier_index
     from unnest($3::uuid[], $4::int[], $5::int[], $6::int[], $7::int[], $8::text[], $9::int[]) as u(user_id, tier_index, points, final_rank, participants, zone, new_tier_index)
   on conflict (season_id, user_id) do nothing`,
  [rows[0].seasonId, rows[0].applied, rows.map((r) => r.userId), rows.map((r) => r.tierIndex), rows.map((r) => r.points), rows.map((r) => r.finalRank),
    rows.map((r) => r.participants), rows.map((r) => r.zone), rows.map((r) => r.newTierIndex)]));

/** Moves many users between tiers in one statement. moves = [{userId, tierIndex}] */
const setTiers = (q, moves) => (moves.length === 0 ? Promise.resolve() : q.query(
  `update public.league_memberships m set tier_index = v.tier_index, updated_at = now()
     from unnest($1::uuid[], $2::int[]) as v(user_id, tier_index) where m.user_id = v.user_id`,
  [moves.map((x) => x.userId), moves.map((x) => x.tierIndex)]));

const toResult = (r) => ({
  seasonId: r.season_id, startsAt: r.starts_at, endsAt: r.ends_at, tierIndex: r.tier_index, points: r.points, finalRank: r.final_rank,
  participants: r.participants, zone: r.zone, applied: r.applied, newTierIndex: r.new_tier_index,
});
const RESULT_SQL = `select r.season_id, s.starts_at, s.ends_at, r.tier_index, r.points, r.final_rank, r.participants, r.zone, r.applied, r.new_tier_index
  from public.league_season_results r join public.league_seasons s on s.id = r.season_id`;

async function userHistory(userId, { limit, offset }) {
  const total = (await db.query('select count(*)::int as n from public.league_season_results where user_id = $1', [userId])).rows[0].n;
  const r = await db.query(`${RESULT_SQL} where r.user_id = $1 order by s.starts_at desc limit ${limit} offset ${offset}`, [userId]);
  return { total, items: r.rows.map(toResult) };
}

async function seasonResults(seasonId, { tier, limit, offset }) {
  const args = [seasonId];
  let where = 'r.season_id = $1';
  if (tier !== undefined) { args.push(tier); where += ` and r.tier_index = $${args.length}`; }
  const total = (await db.query(`select count(*)::int as n from public.league_season_results r where ${where}`, args)).rows[0].n;
  const rows = (await db.query(
    `select r.user_id, r.tier_index, r.points, r.final_rank, r.participants, r.zone, r.applied, r.new_tier_index, u.name, u.city, u.avatar_url
       from public.league_season_results r join public.user_profiles u on u.user_id = r.user_id
      where ${where} order by r.tier_index desc, r.final_rank, r.user_id limit ${limit} offset ${offset}`, args)).rows;
  return { total, items: rows.map((x) => ({ userId: x.user_id, tierIndex: x.tier_index, points: x.points, finalRank: x.final_rank, participants: x.participants, zone: x.zone, applied: x.applied, newTierIndex: x.new_tier_index, name: x.name, city: x.city, avatarUrl: x.avatar_url })) };
}

async function seasonSummary(userId) {
  const r = await db.query(
    `select count(*)::int as seasons, coalesce(sum(case when new_tier_index > tier_index then 1 else 0 end), 0)::int as promotions,
            coalesce(sum(case when new_tier_index < tier_index then 1 else 0 end), 0)::int as demotions,
            coalesce(min(final_rank), 0)::int as best_rank, coalesce(max(points), 0)::int as best_points
       from public.league_season_results where user_id = $1`, [userId]);
  const x = r.rows[0];
  return { seasonsPlayed: x.seasons, promotions: x.promotions, demotions: x.demotions, bestRank: x.seasons ? x.best_rank : null, bestPoints: x.best_points };
}

module.exports = {
  currentWindow, ensureMembership, currentTier, tierCounts, ensureSeasons, dueSeasonIds, lockSeason, markSeasonClosed, findSeason, listClosedSeasons,
  leaderboard, seasonStandingsAll, backfillMemberships, insertTiers, insertResults, setTiers, userHistory, seasonResults, seasonSummary,
};
