// CMS content and learner administration. The CMS (Flutter) reaches PostgreSQL only through these APIs.
//   * published document: public read (the app needs it on start-up, before anyone signs in)
//   * publish / learners: admin only (the route checks the role in the database, never the token claim)
const db = require('../config/database');
const AppError = require('../utils/AppError');
const builtin = require('../data/seed/builtin.json');
const { validateContentDocument } = require('../content/content-document');
const store = require('../content/cms-store');
const profileService = require('./profile.service');
const authRepo = require('../repositories/auth.repository');
const { audit } = require('../utils/audit');

const invalidate = () => {
  publishedCache = null;
  try { const r = require('../repositories').contentRepository; if (r && typeof r.invalidate === 'function') r.invalidate(); } catch { /* cache only */ }
};

/**
 * The CMS document as published. `data` is null until the first publish (the app then uses its built-in content).
 * Once the content has been imported into the normalized tables (first publish, first item edit or the backfill script) the document is
 * rebuilt from them; before that the legacy document row is served unchanged.
 */
// The assembled document is rebuilt from about twenty tables, which costs many database round trips (about 2.3 s through the
// SSH tunnel to the shared database, more than the Flutter app's 2 s start-up timeout). So a copy is kept and reused while the content
// version in the database is unchanged: one primary-key lookup per request. Any content change bumps the version, so every instance sees it at
// once. The copy is current for as long as the version is unchanged; if the version lookup fails, it is served for at most CONTENT_CACHE_SECONDS.
let publishedCache = null; // { at, version, value }
let versionCheck = null;
const contentVersion = () => {
  if (!versionCheck) {
    versionCheck = Promise.resolve(db.query('select coalesce((select version from public.cms_content_state where id = 1), (select version from public.cms_content where id = 1), 0) as v'))
      .then((r) => (r && r.rows && r.rows[0] && Number.isInteger(r.rows[0].v) ? r.rows[0].v : null))
      .catch(() => null)
      .finally(() => { versionCheck = null; });
  }
  return versionCheck;
};

async function loadPublished() {
  const assembled = await readSnapshot((q) => store.assembleDocument(q));
  if (assembled) return { version: assembled.version, updatedAt: assembled.updatedAt, data: assembled.data };
  const { rows } = await db.query('select data, version, updated_at from public.cms_content where id = 1');
  if (!rows[0]) return { version: 0, updatedAt: null, data: null };
  return { version: rows[0].version, updatedAt: rows[0].updated_at, data: rows[0].data };
}

async function getPublished() {
  const maxAge = Math.max(1, require('../config/env').content.cacheSeconds) * 1000;
  if (publishedCache) {
    // The version in the database decides: unchanged -> the copy is current, however old it is. Only when the lookup itself fails is the age limit used.
    const v = await contentVersion();
    if (v === publishedCache.version || (v === null && Date.now() - publishedCache.at < maxAge)) return structuredClone(publishedCache.value);
  }
  const value = await loadPublished();
  publishedCache = { at: Date.now(), version: value.version, value };
  return structuredClone(value);
}

/** Runs `fn` on one consistent snapshot of the database (a repeatable-read transaction), so a document is never assembled half old, half new. */
const readSnapshot = (fn) => db.transaction(async (tx) => {
  await tx.query('set transaction isolation level repeatable read');
  return fn(tx);
});

// Fields that reveal or explain the right answer. The public document never carries them: learners get them from the
// quiz/exam session APIs, one question at a time and only after answering.
const ANSWER_FIELDS = ['answer', 'explanation', 'refs', 'memoryTrick', 'chosenPct'];

/** Copy of the document safe for learners: question answers and explanations removed. */
function stripAnswers(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.questions)) return data;
  return {
    ...data,
    questions: data.questions.map((q) => {
      if (!q || typeof q !== 'object') return q;
      const copy = { ...q };
      for (const f of ANSWER_FIELDS) delete copy[f];
      return copy;
    }),
  };
}

/** Public/learner view of the published document (no answers). */
async function getPublishedPublic() {
  const cur = await getPublished();
  return { ...cur, data: stripAnswers(cur.data) };
}

async function publish(admin, { data, baseVersion, note }) {
  const check = validateContentDocument(data, builtin);
  if (check.errors.length) throw new AppError('The content document is not valid', 400, 'INVALID_CONTENT', { errors: check.errors.slice(0, 50), errorCount: check.errors.length });
  const result = await db.transaction(async (tx) => {
    // One publisher at a time (also against item edits), including the very first publish when there is no row to lock yet.
    await tx.query("select pg_advisory_xact_lock(hashtext('nyaya.cms_content'))");
    const state = await store.getState(tx);
    const legacy = (await tx.query('select data, version from public.cms_content where id = 1 for update')).rows[0];
    const curVersion = state ? state.version : (legacy ? legacy.version : 0);
    if (baseVersion !== undefined && curVersion !== baseVersion) {
      throw new AppError('Someone else published a newer version. Reload before saving.', 409, 'VERSION_CONFLICT', { currentVersion: curVersion });
    }
    const who = (await tx.query('select email from public.auth_accounts where user_id = $1', [admin.id])).rows[0];
    if (!who || !who.email) throw new AppError('Admin account has no e-mail', 409, 'ADMIN_EMAIL_REQUIRED');
    const curData = state ? (await store.assembleDocument(tx)).data : (legacy ? legacy.data : null);
    if (curData && store.canon(curData) === store.canon(data)) return { version: curVersion, changed: false };
    const version = curVersion + 1;
    const imported = await store.importDocument(tx, data, admin.id);
    await tx.query(
      `insert into public.cms_content_state (id, version, present_keys, extra, updated_by) values (1, $1, $2::text[], $3::jsonb, $4)
       on conflict (id) do update set version = excluded.version, present_keys = excluded.present_keys, extra = excluded.extra, updated_by = excluded.updated_by, updated_at = now()`,
      [version, imported.present, JSON.stringify(imported.extra), admin.id]);
    // The legacy document row stays the whole-document archive (and keeps history/restore working).
    if (legacy) await tx.query('update public.cms_content set data = $1::jsonb, version = $2, updated_by = $3, updated_at = now() where id = 1', [JSON.stringify(data), version, admin.id]);
    else await tx.query('insert into public.cms_content (id, data, version, updated_by) values (1, $1::jsonb, $2, $3)', [JSON.stringify(data), version, admin.id]);
    await tx.query('insert into public.cms_content_history (version, data, updated_by, updated_by_email, note) values ($1, $2::jsonb, $3, $4, $5)', [version, JSON.stringify(data), admin.id, who.email, note || null]);
    await tx.query(
      'insert into public.cms_audit_log (entity, entity_id, action, actor_id, actor_email, content_version, after) values ($1, $2, $3, $4, $5, $6, $7::jsonb)',
      ['content', 'document', 'import', admin.id, who.email, version, JSON.stringify({ stats: imported.stats, note: note || null })]);
    return { version, changed: true };
  });
  if (result.changed) invalidate(); // the public APIs show the new content at once
  audit('cms.publish', admin.id, null, { version: result.version, changed: result.changed });
  return { ...result, warnings: check.warnings };
}

// ---------------------------------------------------------------- history

const historyRow = (r) => ({ version: r.version, updatedBy: r.updated_by, updatedByEmail: r.updated_by_email, note: r.note, createdAt: r.created_at, sizeBytes: r.size_bytes, isCurrent: r.is_current });

async function listHistory({ limit, offset }) {
  const { rows } = await db.query(
    `select h.version, h.updated_by, h.updated_by_email, h.note, h.created_at, pg_column_size(h.data)::int as size_bytes,
            (h.version = c.version) as is_current, count(*) over ()::int as total
       from public.cms_content_history h left join public.cms_content c on c.id = 1
      order by h.version desc limit $1 offset $2`, [limit, offset]);
  return { items: rows.map(historyRow), total: rows[0] ? rows[0].total : 0 };
}

async function getHistoryVersion(version) {
  const { rows } = await db.query(
    `select h.version, h.updated_by, h.updated_by_email, h.note, h.created_at, h.data, pg_column_size(h.data)::int as size_bytes, (h.version = c.version) as is_current
       from public.cms_content_history h left join public.cms_content c on c.id = 1 where h.version = $1`, [version]);
  if (!rows[0]) throw new AppError('That version does not exist', 404, 'NOT_FOUND');
  return { ...historyRow(rows[0]), data: rows[0].data };
}

/** Publishes an earlier version again as a NEW version (history is never rewritten). */
async function restore(admin, { version, note }) {
  const old = await getHistoryVersion(version);
  const out = await publish(admin, { data: old.data, note: note || `Restored from version ${version}` });
  audit('cms.restore', admin.id, null, { from: version, version: out.version });
  return { ...out, restoredFrom: version };
}

const learnerRow = (r) => ({
  id: r.user_id, name: r.name, handle: r.handle, email: r.account_email || r.email, phone: r.phone, city: r.city, college: r.college,
  bio: r.bio, goalId: r.goal_id, isPro: r.is_pro, status: r.status, isAnonymous: Boolean(r.is_anonymous),
  lifetimeXp: r.xp_total || 0, coins: r.coins_total || 0, streak: r.current_streak || 0, bestStreak: r.longest_streak || 0,
  questionsAnswered: r.questions_answered || 0,
  accuracy: r.questions_answered ? Math.round((100 * r.correct_answers) / r.questions_answered) : 0,
  registeredAt: r.created_at, lastSeen: r.last_seen,
});

const SORTS = {
  lastSeen: 'last_seen desc, p.user_id', registered: 'p.created_at desc, p.user_id', name: "lower(p.name) asc, p.user_id", xp: 'coalesce(s.xp_total, 0) desc, p.user_id',
};
const escapeLike = (t) => t.replace(/[\\%_]/g, (c) => `\\${c}`);

const LEARNER_SELECT = `select p.user_id, p.name, p.handle, p.email, p.phone, p.city, p.college, p.bio, p.goal_id, p.is_pro, p.status, p.created_at,
            a.email as account_email, a.is_anonymous, coalesce(a.last_login_at, p.updated_at) as last_seen,
            s.xp_total, s.coins_total, s.current_streak, s.longest_streak, s.questions_answered, s.correct_answers`;
const LEARNER_FROM = `from public.user_profiles p
       left join public.auth_accounts a on a.user_id = p.user_id
       left join public.user_stats s on s.user_id = p.user_id`;

async function listLearners({ limit, offset, includeGuests, q, status, sort = 'lastSeen' }) {
  const params = [limit, offset, includeGuests];
  const where = ["p.status <> 'deleted'", "coalesce(a.role, 'learner') = 'learner'", '($3::boolean or coalesce(a.is_anonymous, false) = false)'];
  if (status) { params.push(status); where.push(`p.status = $${params.length}`); }
  if (q) {
    params.push(`%${escapeLike(q)}%`);
    const i = params.length;
    where.push(`(p.name ilike $${i} or p.handle ilike $${i} or coalesce(a.email, p.email) ilike $${i} or p.city ilike $${i} or p.college ilike $${i} or p.phone ilike $${i})`);
  }
  const { rows } = await db.query(
    `${LEARNER_SELECT}, count(*) over ()::int as total ${LEARNER_FROM} where ${where.join(' and ')} order by ${SORTS[sort] || SORTS.lastSeen} limit $1 offset $2`, params);
  return { items: rows.map(learnerRow), total: rows[0] ? rows[0].total : 0 };
}

async function loadLearner(id) {
  const { rows } = await db.query(`${LEARNER_SELECT}, coalesce(a.role, 'learner') as role ${LEARNER_FROM} where p.user_id = $1 and p.status <> 'deleted'`, [id]);
  if (!rows[0] || rows[0].role !== 'learner') throw new AppError('Learner not found', 404, 'NOT_FOUND');
  return rows[0];
}

/** One learner with activity counts. Only profile and progress: never credentials, tokens or hashes. */
async function getLearner(id) {
  const row = await loadLearner(id);
  const c = (await db.query(
    `select (select count(*)::int from public.saved_items where user_id = $1) as saved_items,
            (select count(*)::int from public.read_items where user_id = $1) as read_items,
            (select count(*)::int from public.quiz_sessions where user_id = $1) as quiz_sessions,
            (select count(*)::int from public.exam_attempts where user_id = $1) as exam_attempts`, [id])).rows[0];
  return {
    ...learnerRow(row),
    activity: { savedItems: c.saved_items, readItems: c.read_items, quizSessions: c.quiz_sessions, examAttempts: c.exam_attempts },
  };
}

async function setLearnerStatus(adminId, id, status) {
  await loadLearner(id); // 404 for unknown, deleted and non-learner accounts
  if (status === 'deactivated') await profileService.deactivate(id); // also revokes every session
  else await profileService.reactivate(id);
  audit(`learner.${status === 'deactivated' ? 'deactivate' : 'reactivate'}`, adminId, id);
  return { id, status };
}

/**
 * Default: the account is closed the way a learner closes their own (personal data scrubbed, sessions revoked, the row stays so history keeps its owner).
 * permanent = true: the whole record is deleted, including the user id. Every table that refers to the user (account, settings, saved/read items,
 * stats, quiz and exam history, rewards, streaks, battles, league results, sessions) is removed by the database (ON DELETE CASCADE); a battle the user
 * won keeps its row with the winner cleared. Cannot be undone. Also works on an account that was already closed the default way.
 */
async function removeLearner(adminId, id, { permanent = false } = {}) {
  if (id === adminId) throw new AppError('You cannot remove your own account here', 409, 'CANNOT_REMOVE_SELF');
  const { rows } = await db.query(
    `select p.user_id, p.status, coalesce(a.role, 'learner') as role from public.user_profiles p left join public.auth_accounts a on a.user_id = p.user_id
      where p.user_id = $1${permanent ? '' : " and p.status <> 'deleted'"}`, [id]);
  if (!rows[0]) throw new AppError('Learner not found', 404, 'NOT_FOUND');
  if (rows[0].role !== 'learner') throw new AppError('Admin accounts cannot be removed from the learner list', 409, 'CANNOT_REMOVE_ADMIN');
  if (!permanent) {
    const out = await profileService.deleteAccount(id);
    audit('learner.delete', adminId, id);
    return out;
  }
  const gone = await db.query("delete from public.user_profiles where user_id = $1 and not exists (select 1 from public.auth_accounts a where a.user_id = $1 and a.role <> 'learner')", [id]);
  if (!gone.rowCount) throw new AppError('Learner not found', 404, 'NOT_FOUND');
  audit('learner.delete.permanent', adminId, id);
  return { id, deleted: true, permanent: true };
}

module.exports = { invalidate, getPublished, getPublishedPublic, stripAnswers, publish, listHistory, getHistoryVersion, restore, listLearners, getLearner, setLearnerStatus, removeLearner };
