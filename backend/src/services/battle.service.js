const crypto = require('node:crypto');
const db = require('../config/database');
const repo = require('../repositories/battle.repository');
const stats = require('../repositories/stats.repository');
const users = require('../repositories/users.repository');
const { contentRepository } = require('../repositories');
const rewards = require('./rewards.service');
const achievements = require('./achievement.service');
const league = require('./league.service');
const config = require('../config/env');
const AppError = require('../utils/AppError');

const snap = () => contentRepository.getSnapshot();
const cfg = () => config.arena.battle;
const meta = (page, limit, total) => ({ page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) });

// Topics are the Flutter battle topics ("Mixed", "BNS and BNSS", "Constitution", "Contract") mapped to subject ids.
const TOPICS = {
  mixed: { label: 'Mixed', subjects: ['bns', 'bnss', 'coi', 'ica', 'torts'] },
  'bns-bnss': { label: 'BNS and BNSS', subjects: ['bns', 'bnss'] },
  constitution: { label: 'Constitution', subjects: ['coi'] },
  contract: { label: 'Contract', subjects: ['ica'] },
};
const listTopics = () => Object.entries(TOPICS).map(([id, t]) => ({ id, label: t.label }));

function sample(list, n) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
}

// Served while a round is running: no answer, explanation, references or memory trick.
const publicQuestion = (q) => ({ id: q.id, subjectId: q.subjectId, topic: q.topic, stem: q.stem, options: q.options, difficulty: q.difficulty ?? 1 });
const slotMs = () => (cfg().roundSeconds + cfg().answerGraceSeconds) * 1000;
const profileView = (p) => ({ name: (p && p.name) || 'Learner', city: (p && p.city) || '', avatarUrl: (p && p.avatarUrl) || '' });

/** Anonymous Supabase sessions have no identity to show an opponent, so they need an account unless the team allows them. */
const requireEligible = (user) => {
  if (user.isAnonymous && !config.arena.allowAnonymous) throw new AppError('Create an account to use battles', 403, 'ACCOUNT_REQUIRED');
};

// ---- Creating, listing, joining ------------------------------------------------------------------
async function create(user, { topic, visibility }) {
  requireEligible(user);
  const t = TOPICS[topic];
  if (!t) throw new AppError(`Unknown topic: ${topic}`, 400, 'VALIDATION_ERROR', [{ field: 'topic', message: `One of ${Object.keys(TOPICS).join(', ')}` }]);
  const c = await snap();
  const pool = c.questions.filter((q) => t.subjects.includes(q.subjectId)).map((q) => q.id);
  if (pool.length < cfg().rounds) throw new AppError('Not enough questions for this topic', 422, 'NO_QUESTIONS_AVAILABLE');
  if ((await repo.countOpenByCreator(user.id)) >= cfg().maxOpenPerUser) throw new AppError('You already have the maximum number of open battles', 429, 'TOO_MANY_OPEN_BATTLES', { limit: cfg().maxOpenPerUser });
  const questionIds = sample(pool, cfg().rounds);
  const inviteCode = visibility === 'private' ? crypto.randomBytes(5).toString('hex') : null;
  const b = await db.transaction((tx) => repo.createBattle(tx, { userId: user.id, topic, visibility, inviteCode, questionIds, rounds: cfg().rounds, roundSeconds: cfg().roundSeconds, openMinutes: cfg().openMinutes }));
  return view(user.id, b);
}

async function listOpen(user, { topic, page, limit }) {
  requireEligible(user);
  const { total, items } = await repo.listOpen({ userId: user.id, topic, limit, offset: (page - 1) * limit });
  return { items: items.map((x) => ({ ...x, topicLabel: TOPICS[x.topic] ? TOPICS[x.topic].label : x.topic, creator: profileView(x.creator) })), meta: meta(page, limit, total) };
}

async function join(user, battleId, { inviteCode }) {
  requireEligible(user);
  const out = await db.transaction(async (tx) => {
    const b = await repo.findBattle(battleId, tx, true); // row lock: simultaneous joins run one after the other
    // A private battle looks non-existent without its code, so ids cannot be probed.
    if (!b || (b.visibility === 'private' && !(b.creatorId === user.id || b.opponentId === user.id) && b.inviteCode !== inviteCode)) throw new AppError(`Battle not found: ${battleId}`, 404, 'NOT_FOUND');
    if (b.creatorId === user.id || b.opponentId === user.id) throw new AppError('You are already in this battle', 409, 'ALREADY_JOINED');
    if (b.status === 'open' && new Date(b.expiresAt) <= new Date()) { await repo.setStatus(tx, b.id, 'expired'); return { expired: true }; }
    if (b.status === 'expired') return { expired: true };
    if (b.status !== 'open') throw new AppError('This battle is no longer open', 409, 'BATTLE_NOT_OPEN');
    const joined = await repo.takeSeat(tx, b.id, user.id);
    if (!joined) throw new AppError('This battle is no longer open', 409, 'BATTLE_NOT_OPEN');
    return { battle: joined };
  });
  if (out.expired) throw new AppError('This battle has expired', 410, 'BATTLE_EXPIRED');
  return view(user.id, out.battle);
}

async function cancel(user, battleId) {
  const out = await db.transaction(async (tx) => {
    const b = await repo.findBattle(battleId, tx, true);
    if (!b || b.creatorId !== user.id) throw new AppError(`Battle not found: ${battleId}`, 404, 'NOT_FOUND');
    if (b.status !== 'open') throw new AppError('Only a battle that is still waiting for an opponent can be cancelled', 409, 'BATTLE_NOT_OPEN');
    await repo.setStatus(tx, b.id, 'cancelled');
    return repo.findBattle(b.id, tx);
  });
  return view(user.id, out);
}

// ---- Round engine --------------------------------------------------------------------------------------
/**
 * Rounds a player did not answer in time are recorded as timeouts (no points) by the server, so a missing player can
 * never stall a battle. Called under the battle row lock before any read or write of a running battle.
 */
async function settlePlayer(tx, b, p, now) {
  let { currentRound, roundStartedAt } = p;
  if (p.finishedAt || !roundStartedAt) return p;
  let changed = false;
  while (currentRound <= b.rounds && now.getTime() > new Date(roundStartedAt).getTime() + slotMs()) {
    const qid = b.questionIds[currentRound - 1];
    const at = new Date(new Date(roundStartedAt).getTime() + slotMs());
    await repo.insertAnswer(tx, b.id, p.userId, { round: currentRound, questionId: qid, chosenIndex: null, isCorrect: false, points: 0, answeredAt: at });
    currentRound++; roundStartedAt = at; changed = true;
  }
  if (!changed) return p;
  const finished = currentRound > b.rounds;
  await repo.advancePlayer(tx, b.id, p.userId, { nextRound: Math.min(currentRound, b.rounds + 1), roundStartedAt, addScore: 0, addCorrect: 0, finished });
  return { ...p, currentRound, roundStartedAt, finishedAt: finished ? roundStartedAt : null };
}

/** Expires stale open battles, times out late rounds and finishes the battle once both players are done. Returns fresh state. */
async function refresh(tx, b, now = new Date()) {
  if (b.status === 'open' && new Date(b.expiresAt) <= now) await repo.setStatus(tx, b.id, 'expired');
  else if (b.status === 'active') {
    let ps = await repo.players(b.id, tx);
    ps = await Promise.all(ps.map((p) => settlePlayer(tx, b, p, now)));
    if (ps.length === 2 && ps.every((p) => p.finishedAt)) await finalize(tx, b);
  }
  return repo.findBattle(b.id, tx);
}

/** Decides the winner and pays the configured rewards through the Phase 3 ledger. Runs once: only an 'active' battle completes. */
async function finalize(tx, b) {
  const ps = await repo.players(b.id, tx);
  const [x, y] = ps;
  const draw = x.score === y.score;
  const winnerId = draw ? null : (x.score > y.score ? x.userId : y.userId);
  await repo.completeBattle(tx, b.id, { winnerId, outcome: draw ? 'draw' : 'win' });
  for (const p of [...ps].sort((m, n) => (m.userId < n.userId ? -1 : 1))) { // fixed order: no deadlocks between two finishing battles
    await stats.getStats(p.userId, tx, true);
    const result = draw ? 'draw' : p.userId === winnerId ? 'win' : 'loss';
    await rewards.grantSource(tx, p.userId, { sourceType: 'battle', sourceId: b.id, reason: `battle_${result}` }, rewards.calculateBattle(result));
    await achievements.evaluate(tx, p.userId);
  }
}

/** Applies timeouts / expiry / completion in a transaction of its own, so it is kept even if the caller's action is then refused. */
async function settleNow(battleId, userId) {
  await db.transaction(async (tx) => {
    const { b, mine } = await loadFor(tx, battleId, userId);
    if (!b || !mine) throw notFound(battleId);
    await refresh(tx, b);
  });
}

async function loadFor(tx, battleId, userId) {
  const b = await repo.findBattle(battleId, tx, true);
  const mine = b ? (await repo.players(b.id, tx)).find((p) => p.userId === userId) : null;
  if (!b || !mine) return { b, mine: null };
  return { b, mine };
}
const notFound = (id) => new AppError(`Battle not found: ${id}`, 404, 'NOT_FOUND');

// ---- Detail ---------------------------------------------------------------------------------------------
async function view(userId, b, { opponentDetail } = {}) {
  const ps = await repo.players(b.id);
  const mine = ps.find((p) => p.userId === userId);
  const theirs = ps.find((p) => p.userId !== userId);
  const done = b.status === 'completed';
  let opponent = null;
  if (theirs) {
    const prof = await users.findProfile(theirs.userId);
    const answered = (await repo.answers(b.id)).filter((a) => a.userId === theirs.userId).length;
    // The opponent's score stays hidden until the battle is over.
    opponent = { ...profileView(prof), answeredRounds: answered, finished: Boolean(theirs.finishedAt), ...(done ? { score: theirs.score, correct: theirs.correct } : {}) };
  }
  return {
    id: b.id, topic: b.topic, topicLabel: TOPICS[b.topic] ? TOPICS[b.topic].label : b.topic, visibility: b.visibility, status: b.status,
    inviteCode: b.creatorId === userId && b.visibility === 'private' && b.status === 'open' ? b.inviteCode : undefined,
    rounds: b.rounds, roundSeconds: b.roundSeconds, createdAt: b.createdAt, expiresAt: b.expiresAt, startedAt: b.startedAt, completedAt: b.completedAt,
    me: mine ? { score: mine.score, correct: mine.correct, currentRound: Math.min(mine.currentRound, b.rounds), finished: Boolean(mine.finishedAt) } : null,
    opponent,
    result: done ? { outcome: b.outcome === 'draw' ? 'draw' : b.winnerId === userId ? 'win' : 'loss', winner: b.winnerId === null ? null : b.winnerId === userId ? 'me' : 'opponent' } : null,
    ...(opponentDetail || {}),
  };
}

async function getBattle(userId, battleId) {
  const out = await db.transaction(async (tx) => {
    const { b, mine } = await loadFor(tx, battleId, userId);
    if (!b) throw notFound(battleId);
    if (!mine) { // not a participant: only open public battles are visible, as a summary
      if (b.visibility === 'public' && b.status === 'open' && new Date(b.expiresAt) > new Date()) return { summary: b };
      throw notFound(battleId);
    }
    return { battle: await refresh(tx, b) };
  });
  if (out.summary) {
    const b = out.summary;
    return { id: b.id, topic: b.topic, topicLabel: TOPICS[b.topic] ? TOPICS[b.topic].label : b.topic, visibility: b.visibility, status: b.status, rounds: b.rounds, roundSeconds: b.roundSeconds, expiresAt: b.expiresAt, creator: profileView(await users.findProfile(b.creatorId)), me: null };
  }
  return view(userId, out.battle);
}

// ---- Playing --------------------------------------------------------------------------------------------
function assertPlayable(b) {
  if (b.status === 'open') throw new AppError('The battle is waiting for an opponent', 409, 'BATTLE_NOT_STARTED');
  if (b.status === 'completed') throw new AppError('This battle is already over', 409, 'BATTLE_COMPLETED');
  if (b.status !== 'active') throw new AppError(`This battle is ${b.status}`, b.status === 'expired' ? 410 : 409, b.status === 'expired' ? 'BATTLE_EXPIRED' : 'BATTLE_NOT_ACTIVE');
}

async function currentQuestion(userId, battleId) {
  const c = await snap();
  await settleNow(battleId, userId);
  return db.transaction(async (tx) => {
    const { b, mine } = await loadFor(tx, battleId, userId);
    if (!b || !mine) throw notFound(battleId);
    assertPlayable(b);
    const me = (await repo.players(b.id, tx)).find((p) => p.userId === userId);
    if (me.finishedAt) return { battleId: b.id, finished: true, question: null, round: null, rounds: b.rounds };
    const q = c.questions.find((x) => x.id === b.questionIds[me.currentRound - 1]);
    if (!q) throw new AppError('Question is no longer available', 410, 'QUESTION_UNAVAILABLE');
    const left = Math.max(0, Math.ceil((new Date(me.roundStartedAt).getTime() + slotMs() - Date.now()) / 1000));
    return { battleId: b.id, finished: false, round: me.currentRound, rounds: b.rounds, secondsLeft: Math.min(left, cfg().roundSeconds), question: publicQuestion(q) };
  });
}

async function submitAnswer(userId, battleId, { questionId, chosenIndex }) {
  const c = await snap();
  await settleNow(battleId, userId); // times out late rounds first; kept even if this answer is then refused
  return db.transaction(async (tx) => {
    const { b, mine } = await loadFor(tx, battleId, userId);
    if (!b || !mine) throw notFound(battleId);
    assertPlayable(b);
    const me = (await repo.players(b.id, tx)).find((p) => p.userId === userId);
    if (me.finishedAt) throw new AppError('You have already answered every round', 409, 'ALREADY_FINISHED');
    const expected = b.questionIds[me.currentRound - 1];
    if (questionId !== expected) throw new AppError('That is not the current question', 409, 'NOT_CURRENT_QUESTION', { round: me.currentRound });
    const q = c.questions.find((x) => x.id === expected);
    if (!q) throw new AppError('Question is no longer available', 410, 'QUESTION_UNAVAILABLE');
    if (chosenIndex >= q.options.length) throw new AppError('Option index out of range', 400, 'VALIDATION_ERROR', [{ field: 'chosenIndex', message: `Must be 0-${q.options.length - 1}` }]);
    const isCorrect = chosenIndex === q.answer; // decided here, never by the client
    const points = isCorrect ? cfg().pointsPerCorrect : 0;
    const now = new Date();
    await repo.insertAnswer(tx, b.id, userId, { round: me.currentRound, questionId, chosenIndex, isCorrect, points, answeredAt: now });
    const finished = me.currentRound >= b.rounds;
    await repo.advancePlayer(tx, b.id, userId, { nextRound: me.currentRound + 1, roundStartedAt: now, addScore: points, addCorrect: isCorrect ? 1 : 0, finished });
    let status = 'active';
    const ps = await repo.players(b.id, tx);
    if (ps.length === 2 && ps.every((p) => p.finishedAt)) { await finalize(tx, b); status = 'completed'; }
    const after = ps.find((p) => p.userId === userId);
    return {
      round: me.currentRound, questionId, chosenIndex, correct: isCorrect, points, score: after.score, correctIndex: q.answer, explanation: q.explanation,
      finished, nextRound: finished ? null : me.currentRound + 1, battleStatus: status,
    };
  });
}

/** Explicit completion: only possible once the battle is over. Repeating it returns the same result. */
async function complete(userId, battleId) {
  const before = await repo.findBattle(battleId);
  await settleNow(battleId, userId);
  const state = await db.transaction(async (tx) => {
    const { b, mine } = await loadFor(tx, battleId, userId);
    if (!b || !mine) throw notFound(battleId);
    if (b.status === 'completed') return { done: true, alreadyCompleted: before.status === 'completed' };
    assertPlayable(b);
    const me = (await repo.players(b.id, tx)).find((p) => p.userId === userId);
    throw new AppError(me.finishedAt ? 'Waiting for your opponent to finish' : 'Answer every round before completing', 409, 'BATTLE_NOT_FINISHED', { round: me.currentRound, rounds: b.rounds });
  });
  return { ...(await result(userId, battleId)), alreadyCompleted: state.alreadyCompleted };
}

async function result(userId, battleId) {
  const c = await snap();
  const b = await repo.findBattle(battleId);
  const ps = b ? await repo.players(battleId) : [];
  const mine = ps.find((p) => p.userId === userId);
  if (!b || !mine) throw notFound(battleId);
  let fresh = b;
  if (b.status === 'active') fresh = await db.transaction(async (tx) => refresh(tx, await repo.findBattle(battleId, tx, true)));
  if (fresh.status !== 'completed') throw new AppError('The battle is not over yet', 409, 'BATTLE_NOT_COMPLETED'); // answers stay hidden until then
  const players2 = await repo.players(battleId);
  const answers = await repo.answers(battleId);
  const them = players2.find((p) => p.userId !== userId);
  const me2 = players2.find((p) => p.userId === userId);
  const byId = new Map(c.questions.map((q) => [q.id, q]));
  const earned = await stats.sourceRewards(userId, 'battle', battleId);
  const pick = (uid, round) => {
    const a = answers.find((x) => x.userId === uid && x.round === round);
    return a ? { chosenIndex: a.chosenIndex, correct: a.isCorrect, points: a.points, timedOut: a.chosenIndex === null } : null;
  };
  return {
    battleId, topic: fresh.topic, status: fresh.status, completedAt: fresh.completedAt,
    outcome: fresh.outcome === 'draw' ? 'draw' : fresh.winnerId === userId ? 'win' : 'loss',
    me: { score: me2.score, correct: me2.correct }, opponent: { ...profileView(await users.findProfile(them.userId)), score: them.score, correct: them.correct },
    rounds: fresh.questionIds.map((id, i) => {
      const q = byId.get(id);
      return {
        round: i + 1, questionId: id, stem: q ? q.stem : null, options: q ? q.options : [], correctIndex: q ? q.answer : null, explanation: q ? q.explanation : null,
        me: pick(userId, i + 1), opponent: pick(them.userId, i + 1),
      };
    }),
    rewards: { enabled: config.rewards.enabled, xp: earned.xp, coins: earned.coins },
  };
}

// ---- History and statistics ---------------------------------------------------------------------------------
async function history(userId, { status, page, limit }) {
  const { total, items } = await repo.listForUser(userId, { status, limit, offset: (page - 1) * limit });
  return {
    items: items.map(({ winnerId, ...x }) => ({
      ...x, topicLabel: TOPICS[x.topic] ? TOPICS[x.topic].label : x.topic, opponent: x.opponent ? profileView(x.opponent) : null,
      result: x.status !== 'completed' ? null : x.outcome === 'draw' ? 'draw' : winnerId === userId ? 'win' : 'loss',
      opponentScore: x.status === 'completed' ? x.opponentScore : null,
    })),
    meta: meta(page, limit, total),
  };
}

async function battleStats(userId) {
  const s = await repo.statsFor(userId);
  const lg = await league.myLeague(userId);
  return {
    played: s.played, wins: s.wins, losses: s.losses, draws: s.draws,
    winPercentage: s.played ? Number(((s.wins / s.played) * 100).toFixed(2)) : 0,
    totalPoints: s.total_points, bestScore: s.best_score, correctAnswers: s.correct_answers,
    currentRank: lg.rank, league: lg.league, season: { points: lg.points, rank: lg.rank, participants: lg.participants, zone: lg.zone, endsAt: lg.season.endsAt }, seasonsSummary: lg.summary,
  };
}

module.exports = { TOPICS, listTopics, create, listOpen, join, cancel, getBattle, currentQuestion, submitAnswer, complete, result, history, battleStats };
