const library = require('../repositories/library.repository');
const stats = require('../repositories/stats.repository');
const db = require('../config/database');
const achievements = require('./achievement.service');
const { contentRepository } = require('../repositories');
const AppError = require('../utils/AppError');

const TYPES = ['question', 'law', 'feed', 'judgment', 'tip'];
// Flutter's LibraryState uses these key prefixes: q:, law:, feed:, judg:, tip:
const PREFIX = { question: 'q', law: 'law', feed: 'feed', judgment: 'judg', tip: 'tip' };
const fromPrefix = Object.fromEntries(Object.entries(PREFIX).map(([t, p]) => [p, t]));
const keyOf = (type, id) => `${PREFIX[type]}:${id}`;

/** Title lookup per content type; null means the item does not exist (any more). */
async function titleFinder() {
  const c = await contentRepository.getSnapshot();
  const law = new Map();
  for (const a of c.acts) for (const s of a.sections) law.set(s.id, `${a.code} ${s.number} · ${s.title}`);
  const maps = {
    question: new Map(c.questions.map((q) => [q.id, q.stem])), // the stem only; never the answer
    law,
    feed: new Map(c.feed.map((f) => [f.id, f.title])),
    judgment: new Map(c.judgments.map((j) => [j.id, j.title])),
    tip: new Map(c.tips.map((t) => [t.id, t.title])),
  };
  return (type, id) => (maps[type].has(id) ? maps[type].get(id) : null);
}

async function assertExists(items) {
  const title = await titleFinder();
  for (const it of items) {
    if (title(it.type, it.id) === null) throw new AppError(`${it.type} not found: ${it.id}`, 404, 'NOT_FOUND');
  }
}

const view = (title) => (r) => ({ type: r.type, id: r.id, key: keyOf(r.type, r.id), title: title(r.type, r.id), at: r.at });

async function list(kind, userId, { type, page, limit }) {
  const [title, { total, rows }] = await Promise.all([titleFinder(), library.list(kind, userId, { type, limit, offset: (page - 1) * limit })]);
  return { items: rows.map(view(title)), meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
}

/** All keys at once, in the shape of Flutter's LibraryState: { saved: ["q:bns-1"], read: [...] }. */
async function state(userId) {
  const [saved, read] = await Promise.all([library.allKeys('saved', userId), library.allKeys('read', userId)]);
  return { saved: saved.map((r) => keyOf(r.type, r.id)), read: read.map((r) => keyOf(r.type, r.id)) };
}

async function save(userId, type, id) {
  await assertExists([{ type, id }]);
  await library.add('saved', userId, type, id);
  return { key: keyOf(type, id), saved: true };
}

async function unsave(userId, type, id) {
  const removed = await library.remove('saved', userId, type, id);
  return { key: keyOf(type, id), saved: false, removed };
}

async function afterReadChange(userId) {
  // Reading judgments feeds the "Judgment reader" achievement.
  return db.transaction(async (tx) => {
    await stats.getStats(userId, tx, true);
    return achievements.evaluate(tx, userId);
  });
}

async function markRead(userId, items) {
  await assertExists(items);
  await library.addMany('read', userId, items);
  const unlocked = items.some((i) => i.type === 'judgment') ? await afterReadChange(userId) : [];
  return { read: items.map((i) => keyOf(i.type, i.id)), unlockedAchievements: unlocked };
}

async function markUnread(userId, type, id) {
  const removed = await library.remove('read', userId, type, id);
  return { key: keyOf(type, id), read: false, removed };
}

module.exports = { TYPES, PREFIX, fromPrefix, list, state, save, unsave, markRead, markUnread };
