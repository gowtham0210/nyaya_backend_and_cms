const db = require('../config/database');

const COLS = `id, topic, visibility, invite_code, status, creator_id, opponent_id, question_ids, rounds, round_seconds, created_at, expires_at, started_at, completed_at, winner_id, outcome`;
const toBattle = (r) => ({
  id: r.id, topic: r.topic, visibility: r.visibility, inviteCode: r.invite_code, status: r.status, creatorId: r.creator_id, opponentId: r.opponent_id,
  questionIds: r.question_ids, rounds: r.rounds, roundSeconds: r.round_seconds, createdAt: r.created_at, expiresAt: r.expires_at,
  startedAt: r.started_at, completedAt: r.completed_at, winnerId: r.winner_id, outcome: r.outcome,
});
const toPlayer = (r) => ({
  battleId: r.battle_id, userId: r.user_id, currentRound: r.current_round, roundStartedAt: r.round_started_at, score: r.score, correct: r.correct, finishedAt: r.finished_at,
});

async function createBattle(tx, { userId, topic, visibility, inviteCode, questionIds, rounds, roundSeconds, openMinutes }) {
  const r = await tx.query(
    `insert into public.battles (topic, visibility, invite_code, creator_id, question_ids, rounds, round_seconds, expires_at)
     values ($1, $2, $3, $4, $5::jsonb, $6::smallint, $7::smallint, now() + make_interval(mins => $8::integer)) returning ${COLS}`,
    [topic, visibility, inviteCode, userId, JSON.stringify(questionIds), rounds, roundSeconds, openMinutes]);
  await tx.query('insert into public.battle_players (battle_id, user_id) values ($1, $2)', [r.rows[0].id, userId]);
  // The ordered question list is also stored as rows (battle_questions); battle_answers is checked against it by a foreign key.
  await tx.query(
    `insert into public.battle_questions (battle_id, round, question_id)
     select $1, u.ord::smallint, u.qid from unnest($2::text[]) with ordinality as u(qid, ord) on conflict do nothing`,
    [r.rows[0].id, questionIds]);
  return toBattle(r.rows[0]);
}

async function findBattle(id, q = db, lock = false) {
  const r = await q.query(`select ${COLS} from public.battles where id = $1 ${lock ? 'for update' : ''}`, [id]);
  return r.rows[0] ? toBattle(r.rows[0]) : null;
}

async function findByInviteCode(code, q = db) {
  const r = await q.query(`select ${COLS} from public.battles where invite_code = $1`, [code]);
  return r.rows[0] ? toBattle(r.rows[0]) : null;
}

const countOpenByCreator = async (userId) =>
  (await db.query(`select count(*)::int as n from public.battles where creator_id = $1 and status = 'open' and expires_at > now()`, [userId])).rows[0].n;

/** Public battles still waiting for an opponent, newest first. Never includes the caller's own battles. */
async function listOpen({ userId, topic, limit, offset }) {
  const args = [userId];
  let where = `b.status = 'open' and b.visibility = 'public' and b.expires_at > now() and b.creator_id <> $1`;
  if (topic) { args.push(topic); where += ` and b.topic = $${args.length}`; }
  const total = (await db.query(`select count(*)::int as n from public.battles b where ${where}`, args)).rows[0].n;
  const rows = (await db.query(
    `select b.id, b.topic, b.rounds, b.round_seconds, b.created_at, b.expires_at, u.name, u.city, u.avatar_url
       from public.battles b join public.user_profiles u on u.user_id = b.creator_id and u.status = 'active'
      where ${where} order by b.created_at desc, b.id limit ${limit} offset ${offset}`, args)).rows;
  return { total, items: rows.map((r) => ({ id: r.id, topic: r.topic, rounds: r.rounds, roundSeconds: r.round_seconds, createdAt: r.created_at, expiresAt: r.expires_at, creator: { name: r.name, city: r.city, avatarUrl: r.avatar_url } })) };
}

/**
 * Atomically takes the second seat. The conditional update is the guard: only one caller can ever flip an open,
 * opponent-less battle to active, so two simultaneous joins cannot both succeed. Returns null if the seat was gone.
 */
async function takeSeat(tx, battleId, userId) {
  const r = await tx.query(
    `update public.battles set opponent_id = $2, status = 'active', started_at = now()
      where id = $1 and status = 'open' and opponent_id is null and creator_id <> $2 returning ${COLS}`, [battleId, userId]);
  if (!r.rows[0]) return null;
  await tx.query('insert into public.battle_players (battle_id, user_id) values ($1, $2)', [battleId, userId]);
  await tx.query('update public.battle_players set round_started_at = now() where battle_id = $1', [battleId]); // both players start together
  return toBattle(r.rows[0]);
}

async function players(battleId, q = db) {
  const r = await q.query('select battle_id, user_id, current_round, round_started_at, score, correct, finished_at from public.battle_players where battle_id = $1 order by user_id', [battleId]);
  return r.rows.map(toPlayer);
}

async function answers(battleId, q = db) {
  const r = await q.query('select user_id, round, question_id, chosen_index, is_correct, points, answered_at from public.battle_answers where battle_id = $1 order by round, user_id', [battleId]);
  return r.rows.map((a) => ({ userId: a.user_id, round: a.round, questionId: a.question_id, chosenIndex: a.chosen_index, isCorrect: a.is_correct, points: a.points, answeredAt: a.answered_at }));
}

const insertAnswer = (tx, battleId, userId, a) =>
  tx.query(
    `insert into public.battle_answers (battle_id, user_id, round, question_id, chosen_index, is_correct, points, answered_at)
     values ($1, $2, $3::smallint, $4, $5::smallint, $6, $7, $8)`,
    [battleId, userId, a.round, a.questionId, a.chosenIndex, a.isCorrect, a.points, a.answeredAt]);

/** Moves a player to their next round (or finishes them) and adds the round's score. */
const advancePlayer = (tx, battleId, userId, { nextRound, roundStartedAt, addScore, addCorrect, finished }) =>
  tx.query(
    `update public.battle_players set current_round = $3::smallint, round_started_at = $4, score = score + $5, correct = correct + $6,
       finished_at = case when $7::boolean then coalesce(finished_at, $4) else finished_at end where battle_id = $1 and user_id = $2`,
    [battleId, userId, nextRound, roundStartedAt, addScore, addCorrect, finished]);

const setStatus = (tx, battleId, status) => tx.query(`update public.battles set status = $2 where id = $1 and status in ('open', 'active')`, [battleId, status]);

const completeBattle = (tx, battleId, { winnerId, outcome }) =>
  tx.query(`update public.battles set status = 'completed', completed_at = now(), winner_id = $2, outcome = $3 where id = $1 and status = 'active'`, [battleId, winnerId, outcome]);

async function listForUser(userId, { status, limit, offset }) {
  const args = [userId];
  let where = '(b.creator_id = $1 or b.opponent_id = $1)';
  if (status) { args.push(status); where += ` and b.status = $${args.length}`; }
  const total = (await db.query(`select count(*)::int as n from public.battles b where ${where}`, args)).rows[0].n;
  const rows = (await db.query(
    `select b.id, b.topic, b.status, b.visibility, b.winner_id, b.outcome, b.created_at, b.started_at, b.completed_at,
            me.score as my_score, me.correct as my_correct, op.score as op_score, ou.name as op_name, ou.city as op_city, ou.avatar_url as op_avatar
       from public.battles b
       join public.battle_players me on me.battle_id = b.id and me.user_id = $1
       left join public.battle_players op on op.battle_id = b.id and op.user_id <> $1
       left join public.user_profiles ou on ou.user_id = op.user_id
      where ${where} order by b.created_at desc, b.id limit ${limit} offset ${offset}`, args)).rows;
  return {
    total,
    items: rows.map((r) => ({
      id: r.id, topic: r.topic, status: r.status, visibility: r.visibility, createdAt: r.created_at, startedAt: r.started_at, completedAt: r.completed_at,
      winnerId: r.winner_id, outcome: r.outcome, myScore: r.my_score, myCorrect: r.my_correct, opponentScore: r.op_score,
      opponent: r.op_name === null && r.op_score === null ? null : { name: r.op_name, city: r.op_city, avatarUrl: r.op_avatar },
    })),
  };
}

async function statsFor(userId) {
  const r = await db.query(
    `select count(*)::int as played,
            coalesce(sum(case when b.winner_id = $1 then 1 else 0 end), 0)::int as wins,
            coalesce(sum(case when b.outcome = 'draw' then 1 else 0 end), 0)::int as draws,
            coalesce(sum(case when b.winner_id is not null and b.winner_id <> $1 then 1 else 0 end), 0)::int as losses,
            coalesce(sum(p.score), 0)::int as total_points, coalesce(max(p.score), 0)::int as best_score, coalesce(sum(p.correct), 0)::int as correct_answers
       from public.battles b join public.battle_players p on p.battle_id = b.id and p.user_id = $1
      where b.status = 'completed'`, [userId]);
  return r.rows[0];
}

module.exports = { createBattle, findBattle, findByInviteCode, countOpenByCreator, listOpen, takeSeat, players, answers, insertAnswer, advancePlayer, setStatus, completeBattle, listForUser, statsFor };
