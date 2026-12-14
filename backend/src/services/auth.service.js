// Backend-owned authentication: registration, login, guest accounts, refresh-token rotation with reuse detection,
// logout, password change and reset. Uses only auth_accounts, auth_refresh_tokens and auth_password_resets
// (migration 007) plus the existing user_profiles / user_settings / user_stats rows.
const crypto = require('node:crypto');
const db = require('../config/database');
const config = require('../config/env');
const AppError = require('../utils/AppError');
const repo = require('../repositories/auth.repository');
const { hashPassword, verifyPassword, needsRehash, burnTime } = require('../auth/password');
const { signAccessToken, newOpaqueToken, sha256 } = require('../auth/tokens');
const mailer = require('../auth/mailer');

const INVALID_CREDENTIALS = () => new AppError('Incorrect email or password', 401, 'INVALID_CREDENTIALS');
const isUnique = (e) => e && e.code === '23505';
const userView = (a) => ({ id: a.user_id, email: a.email || null, role: a.role, isAnonymous: a.is_anonymous });

/** Creates a refresh token in `familyId` (a new family when omitted) and the matching access token. */
async function issueSession(q, account, { familyId = crypto.randomUUID(), device } = {}) {
  const refresh = newOpaqueToken();
  await repo.insertRefresh(q, { userId: account.user_id, tokenHash: refresh.hash, familyId, device, ttlDays: config.jwt.refreshTtlDays });
  const accessToken = await signAccessToken({ userId: account.user_id, role: account.role, isAnonymous: account.is_anonymous, sessionId: familyId });
  return {
    user: userView(account), accessToken, refreshToken: refresh.token, tokenType: 'Bearer',
    expiresIn: config.jwt.accessTtlSeconds, refreshExpiresIn: config.jwt.refreshTtlDays * 86400,
  };
}

const requireConfigured = () => {
  // Fails early with 503 AUTH_NOT_CONFIGURED (same check the token signer does) before touching the database.
  if (!config.jwt.secret || config.jwt.secret.length < 32) throw new AppError('Authentication is not configured', 503, 'AUTH_NOT_CONFIGURED');
};

async function register({ email, password, name, device }) {
  requireConfigured();
  const passwordHash = await hashPassword(password);
  const userId = crypto.randomUUID();
  try {
    return await db.transaction(async (tx) => {
      await repo.createUser(tx, { userId, email, passwordHash, isAnonymous: false, name: name || '' });
      return issueSession(tx, { user_id: userId, email, role: 'learner', is_anonymous: false }, { device });
    });
  } catch (e) {
    if (isUnique(e)) throw new AppError('This email is already registered', 409, 'EMAIL_ALREADY_REGISTERED');
    throw e;
  }
}

async function guest({ device } = {}) {
  requireConfigured();
  const userId = crypto.randomUUID();
  return db.transaction(async (tx) => {
    await repo.createUser(tx, { userId, isAnonymous: true });
    return issueSession(tx, { user_id: userId, email: null, role: 'learner', is_anonymous: true }, { device });
  });
}

async function login({ email, password, device }) {
  requireConfigured();
  let account = await repo.findByEmail(email);
  if (!account || !account.password_hash) { await burnTime(password); throw INVALID_CREDENTIALS(); }
  if (account.is_locked) throw lockedError();
  if (account.locked_until) { await repo.clearExpiredLock(account.user_id); account = { ...account, failed_attempts: 0 }; }
  if (!(await verifyPassword(password, account.password_hash))) {
    const r = await repo.recordFailedLogin(account.user_id, config.security.lockout.maxAttempts, config.security.lockout.minutes);
    if (r && r.is_locked) throw lockedError();
    throw INVALID_CREDENTIALS();
  }
  await repo.recordSuccessfulLogin(account.user_id);
  if (needsRehash(account.password_hash)) { // imported bcrypt hash: move this user to Argon2id now that the password is known
    try { await repo.rehashPassword(db, account.user_id, account.password_hash, await hashPassword(password)); } catch { /* try again next login */ }
  }
  return db.transaction((tx) => issueSession(tx, account, { device }));
}
const lockedError = () => new AppError('Too many failed attempts. Try again later or reset your password.', 429, 'ACCOUNT_LOCKED', { retryAfterMinutes: config.security.lockout.minutes });

/** Deletes refresh tokens expired for longer than the retention period, in small batches. Active tokens are never deleted. */
async function purgeExpiredRefreshTokens() {
  const { retentionDays, batchSize } = config.security.refreshCleanup;
  let total = 0;
  for (let i = 0; i < 100; i++) { // hard cap per run
    const n = await repo.deleteExpiredRefreshTokens(retentionDays, batchSize);
    total += n;
    if (n < batchSize) break;
  }
  return total;
}

/** Rotates the refresh token. A rotated token shown again after the grace window means theft: the whole session is revoked. */
async function refresh({ refreshToken, device }) {
  requireConfigured();
  const out = await db.transaction(async (tx) => {
    const row = await repo.findRefreshForUpdate(tx, sha256(refreshToken));
    if (!row) return { err: ['INVALID_REFRESH_TOKEN', 'Invalid refresh token'] };
    if (row.revoked_at) {
      if (row.revoked_reason !== 'rotated') return { err: ['INVALID_REFRESH_TOKEN', 'Invalid refresh token'] };
      if (Number(row.revoked_age_seconds) <= config.security.refreshReuseGraceSeconds) return { err: ['REFRESH_TOKEN_ROTATED', 'This refresh token was just replaced; use the newest one'] };
      await repo.revokeFamily(tx, row.family_id, 'reuse_detected'); // committed below, then the request is refused
      return { err: ['REFRESH_TOKEN_REUSED', 'Refresh token reuse detected; please sign in again'] };
    }
    if (row.expired) return { err: ['REFRESH_TOKEN_EXPIRED', 'Refresh token has expired; please sign in again'] };
    const account = await repo.findById(row.user_id, tx);
    if (!account || account.profile_status === 'deleted') return { err: ['INVALID_REFRESH_TOKEN', 'Invalid refresh token'] };
    const session = await issueSession(tx, account, { familyId: row.family_id, device: device || row.device });
    // The new token was just inserted; link the old one to it.
    const created = (await tx.query('select id from public.auth_refresh_tokens where token_hash = $1', [sha256(session.refreshToken)])).rows[0].id;
    await repo.markRotated(tx, row.id, created);
    return { session };
  });
  if (out.err) throw new AppError(out.err[1], 401, out.err[0]);
  return out.session;
}

/** Ends the session that owns this refresh token. Always succeeds, so a client cannot probe which tokens exist. */
async function logout({ refreshToken }) {
  const row = await repo.familyOfToken(sha256(refreshToken));
  if (row) await repo.revokeFamily(db, row.family_id, 'logout');
  return { loggedOut: true };
}

async function logoutAll(userId) {
  await repo.revokeAllForUser(userId, 'logout_all');
  return { loggedOut: true };
}

async function changePassword(userId, { currentPassword, newPassword, device }) {
  requireConfigured();
  const account = await repo.findById(userId);
  if (!account || !account.password_hash) throw new AppError('This account has no password. Sign in with email first.', 409, 'NO_PASSWORD_ACCOUNT');
  if (!(await verifyPassword(currentPassword, account.password_hash))) throw new AppError('Current password is incorrect', 401, 'INVALID_CREDENTIALS');
  const passwordHash = await hashPassword(newPassword);
  return db.transaction(async (tx) => {
    await repo.setPassword(tx, userId, passwordHash);
    await repo.revokeAllForUser(userId, 'password_changed', tx);
    return issueSession(tx, account, { device });
  });
}

/** Turns a guest account into a real one, keeping the same user id and therefore all progress. */
async function upgrade(userId, { email, password, device }) {
  requireConfigured();
  const account = await repo.findById(userId);
  if (!account) throw new AppError('This session does not belong to a backend account', 409, 'NO_BACKEND_ACCOUNT');
  if (!account.is_anonymous) throw new AppError('This account is already registered', 409, 'ALREADY_REGISTERED');
  const passwordHash = await hashPassword(password);
  try {
    return await db.transaction(async (tx) => {
      const ok = await repo.upgradeGuest(tx, userId, { email, passwordHash });
      if (!ok) throw new AppError('This account is already registered', 409, 'ALREADY_REGISTERED');
      await repo.revokeAllForUser(userId, 'logout_all', tx);
      return issueSession(tx, { ...account, email, is_anonymous: false }, { device });
    });
  } catch (e) {
    if (isUnique(e)) throw new AppError('This email is already registered', 409, 'EMAIL_ALREADY_REGISTERED');
    throw e;
  }
}

/** Always answers the same way whether or not the email exists. Refuses (503) when no mail provider is configured. */
async function forgotPassword({ email }) {
  if (!mailer.isConfigured() || !config.mail.appBaseUrl) {
    throw new AppError('Password reset e-mail is not available yet: no e-mail provider is configured.', 503, 'EMAIL_NOT_CONFIGURED');
  }
  const account = await repo.findByEmail(email);
  if (account && account.password_hash && account.profile_status !== 'deleted') {
    const reset = newOpaqueToken();
    await db.transaction(async (tx) => {
      await repo.supersedeResets(tx, account.user_id);
      await repo.insertReset(tx, { userId: account.user_id, tokenHash: reset.hash, ttlMinutes: config.security.resetTtlMinutes });
    });
    try {
      await mailer.sendPasswordReset({ to: email, link: `${config.mail.appBaseUrl}/reset-password?token=${reset.token}`, expiresMinutes: config.security.resetTtlMinutes });
    } catch (e) {
      console.warn(`Password reset e-mail could not be sent: ${e.message}`); // never log the token or link
    }
  }
  return { requested: true };
}

async function resetPassword({ token, newPassword }) {
  const passwordHash = await hashPassword(newPassword);
  const ok = await db.transaction(async (tx) => {
    const userId = await repo.redeemReset(tx, sha256(token));
    if (!userId) return false;
    await repo.setPassword(tx, userId, passwordHash);
    await repo.supersedeResets(tx, userId);
    await repo.revokeAllForUser(userId, 'password_changed', tx);
    return true;
  });
  if (!ok) throw new AppError('This reset link is invalid or has expired', 400, 'INVALID_OR_EXPIRED_RESET_TOKEN');
  return { reset: true };
}

module.exports = { register, guest, login, refresh, logout, logoutAll, changePassword, upgrade, forgotPassword, resetPassword, purgeExpiredRefreshTokens };
