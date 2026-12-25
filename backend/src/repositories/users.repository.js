const db = require('../config/database');
const authRepo = require('./auth.repository');

const PROFILE_COLS = `user_id, name, handle, city, college, bio, goal_id, email, phone, avatar_url, is_pro, status, created_at`;
const toProfile = (r) => ({
  id: r.user_id, name: r.name, handle: r.handle, city: r.city, college: r.college, bio: r.bio, goalId: r.goal_id,
  email: r.email, phone: r.phone, avatarUrl: r.avatar_url, isPro: r.is_pro, status: r.status, joined: r.created_at,
});

// Flutter AppSettings fields <-> columns (only fields that persist on the server).
const SETTINGS_MAP = {
  themeMode: 'theme_mode', lang: 'lang', sound: 'sound', haptics: 'haptics', streakReminder: 'streak_reminder',
  leagueUpdates: 'league_updates', judgmentOfDay: 'judgment_of_day', friendChallenges: 'friend_challenges',
  examAlerts: 'exam_alerts', reminderHour: 'reminder_hour', reminderMinute: 'reminder_minute', dailyGoalMin: 'daily_goal_min',
  examDays: 'exam_days', explanation: 'explanation', goalId: 'goal_id', hindiRights: 'hindi_rights',
};
const toSettings = (r) => Object.fromEntries(Object.entries(SETTINGS_MAP).map(([k, col]) => [k, r[col]]));

async function findProfile(userId, q = db) {
  const r = await q.query(`select ${PROFILE_COLS} from public.user_profiles where user_id = $1`, [userId]);
  return r.rows[0] ? toProfile(r.rows[0]) : null;
}

/** Pro flag read straight from the database (inside the caller's transaction when `q` is a tx). Never from the client or a token. */
async function isPro(userId, q = db) {
  const r = await q.query('select is_pro from public.user_profiles where user_id = $1', [userId]);
  return r.rows[0] ? r.rows[0].is_pro === true : false;
}

/**
 * Profile plus "is this login session still active?" in ONE round trip (used on every authenticated request).
 * `sessionId` null -> sessionActive is false. Same predicate as auth.repository.sessionActive.
 */
async function findProfileWithSession(userId, sessionId, q = db) {
  const r = await q.query(
    `select ${PROFILE_COLS}, exists (select 1 from public.auth_refresh_tokens t where t.family_id = $2::uuid and t.revoked_at is null and t.expires_at > now()) as session_active
       from public.user_profiles where user_id = $1`, [userId, sessionId]);
  return r.rows[0] ? { ...toProfile(r.rows[0]), sessionActive: r.rows[0].session_active } : null;
}

/** Lazily creates the profile, settings and stats rows the first time a Supabase user calls the API. */
async function ensureUser(userId, { email } = {}) {
  const existing = await findProfile(userId);
  if (existing) return existing;
  return db.transaction(async (tx) => {
    await tx.query('insert into public.user_profiles (user_id, email) values ($1, $2) on conflict (user_id) do nothing', [userId, email || '']);
    await tx.query('insert into public.user_settings (user_id) values ($1) on conflict (user_id) do nothing', [userId]);
    await tx.query('insert into public.user_stats (user_id) values ($1) on conflict (user_id) do nothing', [userId]);
    return findProfile(userId, tx);
  });
}

const PROFILE_FIELDS = { name: 'name', handle: 'handle', city: 'city', college: 'college', bio: 'bio', goalId: 'goal_id', email: 'email', phone: 'phone', avatarUrl: 'avatar_url' };

async function updateProfile(userId, patch) {
  const sets = [];
  const vals = [userId];
  for (const [k, col] of Object.entries(PROFILE_FIELDS)) {
    if (k in patch) { vals.push(patch[k]); sets.push(`${col} = $${vals.length}`); }
  }
  if (sets.length) await db.query(`update public.user_profiles set ${sets.join(', ')}, updated_at = now() where user_id = $1`, vals);
  return findProfile(userId);
}

const setStatus = (userId, status) =>
  db.query('update public.user_profiles set status = $2, updated_at = now() where user_id = $1', [userId, status]);

/** Soft delete: personal data is erased and the account can no longer be used. Quiz history stays, unlinked from any identity. */
async function scrubAccount(userId) {
  await db.transaction(async (tx) => {
    await tx.query(
      `update public.user_profiles set name = '', handle = '', city = '', college = '', bio = '', email = '', phone = '',
         avatar_url = null, status = 'deleted', deleted_at = now(), updated_at = now() where user_id = $1`, [userId]);
    await tx.query('delete from public.saved_items where user_id = $1', [userId]);
    await tx.query('delete from public.read_items where user_id = $1', [userId]);
    await tx.query('delete from public.user_settings where user_id = $1', [userId]);
    await tx.query('delete from public.user_avatars where user_id = $1', [userId]); // the picture is personal data too
  });
}

async function getSettings(userId) {
  const r = await db.query('select * from public.user_settings where user_id = $1', [userId]);
  return toSettings(r.rows[0]);
}

async function updateSettings(userId, patch) {
  const sets = [];
  const vals = [userId];
  for (const [k, col] of Object.entries(SETTINGS_MAP)) {
    if (k in patch) { vals.push(patch[k]); sets.push(`${col} = $${vals.length}`); }
  }
  if (sets.length) {
    await db.transaction(async (tx) => {
      // The goal lives on the profile; the settings copy is kept equal by a database trigger. Writing the profile first makes the change stick.
      if ('goalId' in patch) await tx.query('update public.user_profiles set goal_id = $2, updated_at = now() where user_id = $1', [userId, patch.goalId]);
      await tx.query(`update public.user_settings set ${sets.join(', ')}, updated_at = now() where user_id = $1`, vals);
    });
  }
  return getSettings(userId);
}

/** Admin = the backend's own role (auth_accounts.role), or, during the Supabase transition, a row in the legacy `admins` table. */
async function isAdmin(userId) {
  if (await authRepo.isAdmin(userId)) return true;
  try {
    const r = await db.query('select 1 from public.admins where user_id = $1', [userId]);
    return r.rowCount > 0;
  } catch (e) {
    if (e.code === '42P01') return false; // legacy table missing: no legacy admins
    throw e;
  }
}

module.exports = {
  findProfileWithSession, findProfile, isPro, ensureUser, updateProfile, setStatus, scrubAccount, getSettings, updateSettings, isAdmin, SETTINGS_MAP };
