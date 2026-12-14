const db = require('../config/database');

const TABLES = { saved: { table: 'public.saved_items', ts: 'created_at' }, read: { table: 'public.read_items', ts: 'read_at' } };
const t = (kind) => TABLES[kind];

async function add(kind, userId, type, id) {
  const { table } = t(kind);
  await db.query(`insert into ${table} (user_id, item_type, item_id) values ($1, $2, $3) on conflict do nothing`, [userId, type, id]);
}

async function remove(kind, userId, type, id) {
  const { table } = t(kind);
  const r = await db.query(`delete from ${table} where user_id = $1 and item_type = $2 and item_id = $3`, [userId, type, id]);
  return r.rowCount > 0;
}

async function addMany(kind, userId, items) {
  const { table } = t(kind);
  await db.transaction(async (tx) => {
    for (const it of items) await tx.query(`insert into ${table} (user_id, item_type, item_id) values ($1, $2, $3) on conflict do nothing`, [userId, it.type, it.id]);
  });
}

async function list(kind, userId, { type, limit, offset }) {
  const { table, ts } = t(kind);
  const where = type ? 'user_id = $1 and item_type = $2' : 'user_id = $1';
  const args = type ? [userId, type] : [userId];
  const total = (await db.query(`select count(*)::int as n from ${table} where ${where}`, args)).rows[0].n;
  const rows = (await db.query(
    `select item_type, item_id, ${ts} as at from ${table} where ${where} order by ${ts} desc, item_id asc limit ${limit} offset ${offset}`, args)).rows;
  return { total, rows: rows.map((r) => ({ type: r.item_type, id: r.item_id, at: r.at })) };
}

async function allKeys(kind, userId) {
  const { table } = t(kind);
  const r = await db.query(`select item_type, item_id from ${table} where user_id = $1 order by item_type, item_id`, [userId]);
  return r.rows.map((x) => ({ type: x.item_type, id: x.item_id }));
}

const countByType = async (kind, userId, type, q = db) =>
  (await q.query(`select count(*)::int as n from ${t(kind).table} where user_id = $1 and item_type = $2`, [userId, type])).rows[0].n;

module.exports = { add, remove, addMany, list, allKeys, countByType };
