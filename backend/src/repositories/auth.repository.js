// SQL for auth_accounts, auth_refresh_tokens and auth_password_resets (migration 007). Every function takes an
// optional query runner `q` (the pool by default, or a transaction). Raw tokens and passwords never reach this file:
// it only sees password hashes and SHA-256 token hashes. Times come from the database clock.
const db = require('../config/database');

const ACCOUNT = `a.user_id, a.email, a.password_hash, a.role, a.is_anonymous, a.failed_attempts, a.locked_until,
  (a.locked_until is not null and a.locked_until > now()) as is_locked, a.last_login_at, p.status as profile_status`;

const findByEmail = async (email, q = db) =>
  (await q.query(`select ${ACCOUNT} from public.auth_accounts a join public.user_profiles p on p.user_id = a.user_id where a.email = $1`, [email])).rows[0] || null;

const findById = async (userId, q = db) =>
  (await q.query(`select ${ACCOUNT} from public.auth_accounts a join public.user_profiles p on p.user_id = a.user_id where a.user_id = $1`, [userId])).rows[0] || null;

/** Profile, settings and stats rows exist for every user (same as users.ensureUser), plus the login account. */
async function createUser(q, { userId, email, passwordHash, isAnonymous, name = '' }) {
  await q.query('insert into public.user_profiles (user_id, email, name) values ($1, $2, $3)', [userId, email || '', name]);
  await q.query('insert into public.user_settings (user_id) values ($1)', [userId]);
  await q.query('insert into public.user_stats (user_id) values ($1)', [userId]);
  await q.query('insert into public.auth_accounts (user_id, email, password_hash, is_anonymous) values ($1, $2, $3, $4)', [userId, email || null, passwordHash || null, isAnonymous]);
}

const clearExpiredLock = (userId, q = db) =>
  q.query('update public.auth_accounts set failed_attempts = 0, locked_until = null, updated_at = now() where user_id = $1 and locked_until is not null and locked_until <= now()', [userId]);

async function recordFailedLogin(userId, maxAttempts, lockMinutes, q = db) {
  return (await q.query(
    `update public.auth_accounts set failed_attempts = failed_attempts + 1,
       locked_until = case when failed_attempts + 1 >= $2 then now() + make_interval(mins => $3) else locked_until end, updated_at = now()
     where user_id = $1 returning failed_attempts, (locked_until is not null and locked_until > now()) as is_locked`, [userId, maxAttempts, lockMinutes])).rows[0];
}

const recordSuccessfulLogin = (userId, q = db) =>
  q.query('update public.auth_accounts set failed_attempts = 0, locked_until = null, last_login_at = now(), updated_at = now() where user_id = $1', [userId]);

// ---- refresh tokens
async function insertRefresh(q, { userId, tokenHash, familyId, device, ttlDays }) {
  // The login session row (id = family id) is created with the first token of the family.
  await q.query('insert into public.auth_sessions (id, user_id, device) values ($1, $2, $3) on conflict (id) do nothing', [familyId, userId, device || null]);
  return (await q.query(
    `insert into public.auth_refresh_tokens (user_id, token_hash, family_id, device, expires_at) values ($1, $2, $3, $4, now() + make_interval(days => $5)) returning id`,
    [userId, tokenHash, familyId, device || null, ttlDays])).rows[0].id;
}

/** Locks the row so two simultaneous refreshes with the same token cannot both succeed. */
const findRefreshForUpdate = async (q, tokenHash) =>
  (await q.query(
    `select id, user_id, family_id, device, revoked_at, revoked_reason, (expires_at <= now()) as expired,
       extract(epoch from (now() - revoked_at)) as revoked_age_seconds
     from public.auth_refresh_tokens where token_hash = $1 for update`, [tokenHash])).rows[0] || null;

const markRotated = async (q, id, replacedBy) => {
  await q.query(`update public.auth_refresh_tokens set revoked_at = now(), revoked_reason = 'rotated', replaced_by = $2, last_used_at = now() where id = $1`, [id, replacedBy]);
  await q.query('update public.auth_sessions set last_used_at = now() where id = (select family_id from public.auth_refresh_tokens where id = $1)', [id]);
};

const revokeFamily = async (q, familyId, reason) => {
  await q.query('update public.auth_refresh_tokens set revoked_at = now(), revoked_reason = $2 where family_id = $1 and revoked_at is null', [familyId, reason]);
  await q.query('update public.auth_sessions set revoked_at = now(), revoked_reason = $2 where id = $1 and revoked_at is null', [familyId, reason]);
};

const revokeAllForUser = async (userId, reason, q = db) => {
  await q.query('update public.auth_refresh_tokens set revoked_at = now(), revoked_reason = $2 where user_id = $1 and revoked_at is null', [userId, reason]);
  await q.query('update public.auth_sessions set revoked_at = now(), revoked_reason = $2 where user_id = $1 and revoked_at is null', [userId, reason]);
};

/** True while the login session (refresh-token family) still has an unrevoked, unexpired refresh token. */
const sessionActive = async (familyId, q = db) =>
  (await q.query('select 1 from public.auth_refresh_tokens where family_id = $1 and revoked_at is null and expires_at > now() limit 1', [familyId])).rowCount > 0;

/** Deletes refresh tokens that expired more than `retentionDays` ago, at most `batch` rows. Never touches unexpired tokens. Returns rows deleted. */
async function deleteExpiredRefreshTokens(retentionDays, batch, q = db) {
  const r = await q.query(
    `delete from public.auth_refresh_tokens where id in (
       select id from public.auth_refresh_tokens where expires_at < now() - make_interval(days => $1) limit $2)`, [retentionDays, batch]);
  // Sessions that no longer have any token carry no information any more.
  await q.query('delete from public.auth_sessions s where not exists (select 1 from public.auth_refresh_tokens t where t.family_id = s.id) and s.created_at < now() - make_interval(days => $1)', [retentionDays]);
  return r.rowCount;
}

const familyOfToken = async (tokenHash, q = db) =>
  (await q.query('select family_id from public.auth_refresh_tokens where token_hash = $1', [tokenHash])).rows[0] || null;

// ---- password reset
const supersedeResets = (q, userId) =>
  q.query('update public.auth_password_resets set used_at = now() where user_id = $1 and used_at is null', [userId]);

const insertReset = (q, { userId, tokenHash, ttlMinutes }) =>
  q.query('insert into public.auth_password_resets (user_id, token_hash, expires_at) values ($1, $2, now() + make_interval(mins => $3))', [userId, tokenHash, ttlMinutes]);

/** Atomic single use: only one caller can flip used_at from null, and only before expiry. Returns the user id or null. */
const redeemReset = async (q, tokenHash) =>
  (await q.query('update public.auth_password_resets set used_at = now() where token_hash = $1 and used_at is null and expires_at > now() returning user_id', [tokenHash])).rows[0]?.user_id || null;

// ---- account changes
const setPassword = (q, userId, passwordHash) =>
  q.query('update public.auth_accounts set password_hash = $2, password_changed_at = now(), failed_attempts = 0, locked_until = null, updated_at = now() where user_id = $1', [userId, passwordHash]);

// Replaces a legacy hash with an equivalent Argon2id one. Guarded by the old value so a concurrent password change wins.
const rehashPassword = (q, userId, oldHash, newHash) =>
  q.query('update public.auth_accounts set password_hash = $3, updated_at = now() where user_id = $1 and password_hash = $2', [userId, oldHash, newHash]);

async function upgradeGuest(q, userId, { email, passwordHash }) {
  const r = await q.query(
    'update public.auth_accounts set email = $2, password_hash = $3, is_anonymous = false, password_changed_at = now(), updated_at = now() where user_id = $1 and is_anonymous returning user_id',
    [userId, email, passwordHash]);
  if (r.rowCount) await q.query('update public.user_profiles set email = $2, updated_at = now() where user_id = $1', [userId, email]);
  return r.rowCount > 0;
}

/** Removes the login (and, by cascade, its refresh and reset tokens). The profile row is handled by the profile service. */
const deleteAccount = (userId, q = db) => q.query('delete from public.auth_accounts where user_id = $1', [userId]);

const isAdmin = async (userId, q = db) =>
  (await q.query(`select 1 from public.auth_accounts where user_id = $1 and role = 'admin'`, [userId])).rowCount > 0;

module.exports = {
  findByEmail, findById, createUser, clearExpiredLock, recordFailedLogin, recordSuccessfulLogin,
  insertRefresh, findRefreshForUpdate, markRotated, revokeFamily, revokeAllForUser, familyOfToken, sessionActive, deleteExpiredRefreshTokens,
  supersedeResets, insertReset, redeemReset, setPassword, rehashPassword, upgradeGuest, deleteAccount, isAdmin,
};
