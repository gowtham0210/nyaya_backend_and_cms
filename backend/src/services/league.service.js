const db = require('../config/database');
const repo = require('../repositories/league.repository');
const config = require('../config/env');
const AppError = require('../utils/AppError');

// Tier names and order come from the Flutter LeagueTier enum (index 0..5 is what the app stores as leagueIndex).
const TIERS = [
  { index: 0, id: 'tribunal', name: 'Tribunal' },
  { index: 1, id: 'district', name: 'District Court' },
  { index: 2, id: 'sessions', name: 'Sessions Court' },
  { index: 3, id: 'high', name: 'High Court' },
  { index: 4, id: 'supreme', name: 'Supreme Court' },
  { index: 5, id: 'bench', name: 'Constitution Bench' },
];
const tz = () => config.app.timezone;
const zones = () => ({ promotionZone: config.arena.league.promotionZone, demotionZone: config.arena.league.demotionZone, promotionEnabled: config.arena.league.promotionEnabled });

function tierOf(param) {
  const t = TIERS.find((x) => x.id === String(param).toLowerCase()) || (/^\d+$/.test(String(param)) ? TIERS[Number(param)] : undefined);
  if (!t) throw new AppError(`League not found: ${param}`, 404, 'NOT_FOUND');
  return t;
}

/** The zone a rank falls in. Ranks are competition ranks (ties share one), so tied users share their fate. */
function zoneFor(rank, participants) {
  const z = zones();
  if (rank <= z.promotionZone) return 'promotion';
  if (rank > participants - z.demotionZone) return 'demotion';
  return 'safe';
}

// ---- seasons -------------------------------------------------------------------------------------
/** Closes one finished season: records every ranked user's result and (only when switched on) moves users between tiers. */
async function closeSeason(seasonId) {
  return db.transaction(async (tx) => {
    const s = await repo.lockSeason(seasonId, tx); // concurrent closers wait here, then see 'closed'
    if (!s || s.status === 'closed' || new Date(s.endsAt) > new Date()) return false;
    await repo.backfillMemberships(tx, s.startsAt, s.endsAt);
    const apply = config.arena.league.promotionEnabled;
    // Standings of every tier are read in ONE pass BEFORE anyone moves (a promoted user must not be ranked again in the tier above),
    // then results and tier moves are written as two set-based statements instead of one statement per participant.
    const standings = await repo.seasonStandingsAll(s.startsAt, s.endsAt, tx);
    const results = [];
    const moves = [];
    for (const r of standings) {
      const zone = zoneFor(r.rank, r.participants);
      const target = apply ? Math.min(5, Math.max(0, r.tierIndex + (zone === 'promotion' ? 1 : zone === 'demotion' ? -1 : 0))) : r.tierIndex;
      results.push({ seasonId: s.id, userId: r.userId, tierIndex: r.tierIndex, points: r.points, finalRank: r.rank, participants: r.participants, zone, applied: apply, newTierIndex: target });
      if (target !== r.tierIndex) moves.push({ userId: r.userId, tierIndex: target });
    }
    const tiers = [...new Map(results.map((r) => [r.tierIndex, { tierIndex: r.tierIndex, participants: r.participants }])).values()];
    await repo.insertTiers(tx, s.id, tiers); // before the results: results reference their tier's participant count
    await repo.insertResults(tx, results);
    await repo.setTiers(tx, moves);
    await repo.markSeasonClosed(tx, s.id);
    return true;
  });
}

/** Creates the current (and any missed) season rows and closes every season that has ended. Safe to call repeatedly. */
async function maintain() {
  const current = await repo.ensureSeasons(tz());
  const closed = [];
  for (const id of await repo.dueSeasonIds()) if (await closeSeason(id)) closed.push(id);
  return { current, closed };
}

const seasonView = (s) => ({ id: s.id, startsAt: s.startsAt, endsAt: s.endsAt, status: s.status, secondsLeft: Math.max(0, Math.ceil((new Date(s.endsAt) - Date.now()) / 1000)) });
const tierView = (i) => ({ index: i, id: TIERS[i].id, name: TIERS[i].name });
const meta = (page, limit, total) => ({ page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) });

// ---- leaderboards ------------------------------------------------------------------------------------
const entry = (r, userId) => ({
  rank: r.rank, position: r.position, name: r.name || 'Learner', city: r.city || '', avatarUrl: r.avatarUrl || '',
  points: r.points, league: tierView(r.tierIndex), isMe: r.userId === userId,
});

async function windowFor(period) {
  if (period === 'global') return {};
  if (period === 'weekly') {
    const { current } = await maintain();
    return { start: current.startsAt, end: current.endsAt }; // the weekly board is the current league season
  }
  const w = await repo.currentWindow('monthly', tz());
  return { start: w.startsAt, end: w.endsAt };
}

async function leaderboard(userId, period, { page, limit }) {
  const w = await windowFor(period);
  const out = await repo.leaderboard({ source: period === 'global' ? 'global' : 'ledger', start: w.start, end: w.end }, { limit, offset: (page - 1) * limit, meId: userId });
  return {
    items: out.rows.map((r) => entry(r, userId)),
    meta: { ...meta(page, limit, out.total), period, startsAt: w.start || null, endsAt: w.end || null, me: out.me },
  };
}

async function leagueLeaderboard(userId, tierParam, { page, limit }) {
  const t = tierOf(tierParam);
  const { current } = await maintain();
  const out = await repo.leaderboard({ source: 'ledger', start: current.startsAt, end: current.endsAt, tier: t.index }, { limit, offset: (page - 1) * limit, meId: userId });
  return { items: out.rows.map((r) => entry(r, userId)), meta: { ...meta(page, limit, out.total), league: tierView(t.index), season: seasonView(current), me: out.me } };
}

async function leagueMembers(userId, tierParam, { page, limit }) {
  const t = tierOf(tierParam);
  const { current } = await maintain();
  const out = await repo.leaderboard({ source: 'members', start: current.startsAt, end: current.endsAt, tier: t.index }, { limit, offset: (page - 1) * limit, meId: userId });
  return { items: out.rows.map((r) => entry(r, userId)), meta: { ...meta(page, limit, out.total), league: tierView(t.index), season: seasonView(current) } };
}

// ---- leagues -----------------------------------------------------------------------------------------
async function listLeagues(userId) {
  const { current } = await maintain();
  const mine = await repo.ensureMembership(userId);
  const counts = await repo.tierCounts();
  return {
    current: tierView(mine.tierIndex), season: seasonView(current), rules: { ...zones(), source: 'config' },
    leagues: TIERS.map((t) => ({ ...tierView(t.index), memberCount: counts.get(t.index) || 0, isCurrent: t.index === mine.tierIndex })),
  };
}

async function getLeague(userId, tierParam) {
  const t = tierOf(tierParam);
  const { current } = await maintain();
  const mine = await repo.ensureMembership(userId);
  const counts = await repo.tierCounts();
  return { ...tierView(t.index), memberCount: counts.get(t.index) || 0, isCurrent: t.index === mine.tierIndex, season: seasonView(current), rules: zones() };
}

async function myLeague(userId) {
  const { current } = await maintain();
  const mine = await repo.ensureMembership(userId);
  const out = await repo.leaderboard({ source: 'ledger', start: current.startsAt, end: current.endsAt, tier: mine.tierIndex }, { limit: 1, offset: 0, meId: userId });
  const ranked = out.me.rank !== null;
  return {
    league: tierView(mine.tierIndex), season: seasonView(current), points: out.me.points, rank: out.me.rank, position: out.me.position,
    participants: out.total, zone: ranked ? zoneFor(out.me.rank, out.total) : 'safe', rules: zones(),
    summary: await repo.seasonSummary(userId),
  };
}

async function myHistory(userId, { page, limit }) {
  const { total, items } = await repo.userHistory(userId, { limit, offset: (page - 1) * limit });
  return { items: items.map((x) => ({ ...x, league: tierView(x.tierIndex), newLeague: tierView(x.newTierIndex), moved: x.newTierIndex - x.tierIndex })), meta: meta(page, limit, total) };
}

async function seasons({ page, limit }) {
  await maintain();
  const { total, items } = await repo.listClosedSeasons({ limit, offset: (page - 1) * limit });
  return { items, meta: meta(page, limit, total) };
}

async function seasonStandings(userId, seasonId, { tier, page, limit }) {
  const s = await repo.findSeason(seasonId);
  if (!s || s.status !== 'closed') throw new AppError(`Season not found or not finished: ${seasonId}`, 404, 'NOT_FOUND');
  const t = tier === undefined ? undefined : tierOf(tier).index;
  const { total, items } = await repo.seasonResults(seasonId, { tier: t, limit, offset: (page - 1) * limit });
  return {
    items: items.map((x) => ({ rank: x.finalRank, name: x.name || 'Learner', city: x.city || '', avatarUrl: x.avatarUrl || '', points: x.points, league: tierView(x.tierIndex), zone: x.zone, applied: x.applied, newLeague: tierView(x.newTierIndex), isMe: x.userId === userId })),
    meta: { ...meta(page, limit, total), season: { id: s.id, startsAt: s.startsAt, endsAt: s.endsAt } },
  };
}

module.exports = { TIERS, tierOf, zoneFor, maintain, closeSeason, leaderboard, leagueLeaderboard, leagueMembers, listLeagues, getLeague, myLeague, myHistory, seasons, seasonStandings };
