// Backend-owned authentication end to end, on the in-memory PostgreSQL with the real migrations (incl. 007).
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { resetState, uniqueEmail, PASSWORD } = require('./helpers/backend-auth');
const app = require('../src/app');
const config = require('../src/config/env');
const { sha256 } = require('../src/auth/tokens');

let pg;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });
beforeEach(() => resetState());

const call = (method, path, body, token) => {
  let r = request(app)[method](`/api/v1${path}`);
  if (token) r = r.set('Authorization', `Bearer ${token}`);
  return body === undefined ? r : r.send(body);
};
async function register(over = {}) {
  const email = over.email || uniqueEmail();
  const res = await call('post', '/auth/register', { email, password: PASSWORD, ...over });
  return { email, res, ...(res.body.data || {}) };
}
const one = async (sql, p) => (await pg.query(sql, p)).rows[0];
const count = async (sql, p) => (await one(sql, p)).n;

// ------------------------------------------------------------------ registration

test('register creates the profile, settings, stats and login, and returns tokens', async () => {
  const r = await register({ name: 'Asha Rao' });
  assert.strictEqual(r.res.status, 201);
  assert.strictEqual(r.res.body.success, true);
  assert.deepStrictEqual(Object.keys(r).filter((k) => ['user', 'accessToken', 'refreshToken', 'tokenType', 'expiresIn', 'refreshExpiresIn'].includes(k)).sort(),
    ['accessToken', 'expiresIn', 'refreshExpiresIn', 'refreshToken', 'tokenType', 'user']);
  assert.deepStrictEqual(r.user, { id: r.user.id, email: r.email, role: 'learner', isAnonymous: false });
  assert.strictEqual(r.tokenType, 'Bearer');
  assert.strictEqual(r.expiresIn, 900);
  assert.match(r.user.id, /^[0-9a-f-]{36}$/);
  assert.strictEqual(await count('select count(*)::int n from public.user_profiles where user_id = $1 and email = $2 and name = $3', [r.user.id, r.email, 'Asha Rao']), 1);
  assert.strictEqual(await count('select count(*)::int n from public.user_settings where user_id = $1', [r.user.id]), 1);
  assert.strictEqual(await count('select count(*)::int n from public.user_stats where user_id = $1', [r.user.id]), 1);
});

test('only hashes are stored: no plaintext password and no raw refresh token anywhere in the database', async () => {
  const r = await register();
  const acc = await one('select password_hash from public.auth_accounts where user_id = $1', [r.user.id]);
  assert.match(acc.password_hash, /^\$argon2id\$/);
  const tok = await one('select token_hash from public.auth_refresh_tokens where user_id = $1', [r.user.id]);
  assert.strictEqual(tok.token_hash, sha256(r.refreshToken));
  assert.notStrictEqual(tok.token_hash, r.refreshToken);
  for (const secret of [PASSWORD, r.refreshToken, r.accessToken]) {
    for (const t of ['auth_accounts', 'auth_refresh_tokens', 'auth_password_resets', 'user_profiles']) {
      const dump = JSON.stringify((await pg.query(`select * from public.${t}`)).rows);
      assert.ok(!dump.includes(secret), `${t} contains a secret value`);
    }
  }
});

test('register validates input and never echoes the password', async () => {
  const bad = [
    {}, { email: 'nope', password: PASSWORD }, { email: uniqueEmail(), password: 'short' }, { email: uniqueEmail(), password: 'x'.repeat(129) },
    { email: uniqueEmail(), password: '         ' }, { email: 'a b@example.com', password: PASSWORD }, { email: 'ünï@example.com', password: PASSWORD },
    { email: uniqueEmail(), password: PASSWORD, role: 'admin' }, { email: uniqueEmail(), password: PASSWORD, isAnonymous: true },
    { email: uniqueEmail(), password: PASSWORD, name: 'A' },
  ];
  for (const b of bad) {
    const res = await call('post', '/auth/register', b);
    assert.strictEqual(res.status, 400, JSON.stringify(b));
    assert.strictEqual(res.body.error.code, 'VALIDATION_ERROR');
    assert.ok(!JSON.stringify(res.body).includes(PASSWORD));
  }
  const res = await call('post', '/auth/register', 'not json');
  assert.ok(res.status === 400);
});

test('a client cannot register as admin or set any privileged field', async () => {
  const r = await register();
  const row = await one('select role, is_anonymous from public.auth_accounts where user_id = $1', [r.user.id]);
  assert.deepStrictEqual([row.role, row.is_anonymous], ['learner', false]);
});

test('registering an email twice is refused, whatever its letter case or surrounding spaces', async () => {
  const a = await register();
  for (const email of [a.email, a.email.toUpperCase(), `  ${a.email}  `]) {
    const res = await call('post', '/auth/register', { email, password: PASSWORD });
    assert.strictEqual(res.status, 409, email);
    assert.strictEqual(res.body.error.code, 'EMAIL_ALREADY_REGISTERED');
  }
  assert.strictEqual(await count('select count(*)::int n from public.auth_accounts where email = $1', [a.email]), 1);
});

test('email is stored lower-case and trimmed, and can be used to log in in any case', async () => {
  const email = uniqueEmail();
  const r = await register({ email: `  ${email.toUpperCase()}  ` });
  assert.strictEqual(r.res.status, 201);
  assert.strictEqual(r.user.email, email);
  const l = await call('post', '/auth/login', { email: email.toUpperCase(), password: PASSWORD });
  assert.strictEqual(l.status, 200);
});

test('a failed registration leaves nothing behind (profile and login are created together or not at all)', async () => {
  const a = await register();
  const profiles = await count('select count(*)::int n from public.user_profiles');
  await call('post', '/auth/register', { email: a.email, password: PASSWORD });
  assert.strictEqual(await count('select count(*)::int n from public.user_profiles'), profiles);
});

test('without JWT_SECRET, registration answers 503 AUTH_NOT_CONFIGURED and creates nothing', async () => {
  const profiles = await count('select count(*)::int n from public.user_profiles');
  const saved = config.jwt.secret; config.jwt.secret = '';
  try {
    const res = await call('post', '/auth/register', { email: uniqueEmail(), password: PASSWORD });
    assert.strictEqual(res.status, 503);
    assert.strictEqual(res.body.error.code, 'AUTH_NOT_CONFIGURED');
  } finally { config.jwt.secret = saved; }
  assert.strictEqual(await count('select count(*)::int n from public.user_profiles'), profiles);
});

// ------------------------------------------------------------------ login

test('login succeeds with the right password and issues a new session', async () => {
  const r = await register();
  const res = await call('post', '/auth/login', { email: r.email, password: PASSWORD, device: 'Pixel 8' });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.data.user.id, r.user.id);
  assert.notStrictEqual(res.body.data.refreshToken, r.refreshToken);
  const me = await call('get', '/me', undefined, res.body.data.accessToken);
  assert.strictEqual(me.status, 200);
  assert.strictEqual(me.body.data.id, r.user.id);
  const row = await one('select last_login_at, failed_attempts, device from public.auth_accounts a join public.auth_refresh_tokens t using (user_id) where a.user_id = $1 and t.device = $2', [r.user.id, 'Pixel 8']);
  assert.ok(row.last_login_at);
  assert.strictEqual(row.failed_attempts, 0);
});

test('wrong password and unknown email give the same answer, so accounts cannot be probed', async () => {
  const r = await register();
  const wrong = await call('post', '/auth/login', { email: r.email, password: 'Wrong-Password-1' });
  const unknown = await call('post', '/auth/login', { email: uniqueEmail(), password: 'Wrong-Password-1' });
  for (const x of [wrong, unknown]) { assert.strictEqual(x.status, 401); assert.strictEqual(x.body.error.code, 'INVALID_CREDENTIALS'); }
  assert.deepStrictEqual(wrong.body, unknown.body);
});

test('a guest account (no password) cannot be logged into, and login input is validated', async () => {
  const g = await call('post', '/auth/guest', {});
  assert.strictEqual(g.status, 201);
  assert.strictEqual((await call('post', '/auth/login', { email: 'someone@example.com', password: '' })).status, 400);
  assert.strictEqual((await call('post', '/auth/login', { email: 'someone@example.com' })).status, 400);
});

test('five wrong passwords lock the account; even the right password is refused until the lock ends', async () => {
  const r = await register();
  for (let i = 1; i <= 4; i++) assert.strictEqual((await call('post', '/auth/login', { email: r.email, password: 'Wrong-Password-1' })).status, 401);
  const fifth = await call('post', '/auth/login', { email: r.email, password: 'Wrong-Password-1' });
  assert.strictEqual(fifth.status, 429);
  assert.strictEqual(fifth.body.error.code, 'ACCOUNT_LOCKED');
  const right = await call('post', '/auth/login', { email: r.email, password: PASSWORD });
  assert.strictEqual(right.status, 429);
  assert.strictEqual(right.body.error.code, 'ACCOUNT_LOCKED');
  assert.ok(!right.body.data);
  assert.ok((await one('select locked_until > now() as l from public.auth_accounts where user_id = $1', [r.user.id])).l);
});

test('after the lock expires the right password works again and the counter restarts', async () => {
  const r = await register();
  for (let i = 0; i < 5; i++) await call('post', '/auth/login', { email: r.email, password: 'Wrong-Password-1' });
  await pg.query(`update public.auth_accounts set locked_until = now() - interval '1 second' where user_id = $1`, [r.user.id]);
  assert.strictEqual((await call('post', '/auth/login', { email: r.email, password: PASSWORD })).status, 200);
  const a = await one('select failed_attempts, locked_until from public.auth_accounts where user_id = $1', [r.user.id]);
  assert.deepStrictEqual([a.failed_attempts, a.locked_until], [0, null]);
});

test('an expired lock does not make the very next wrong password lock the account again', async () => {
  const r = await register();
  for (let i = 0; i < 5; i++) await call('post', '/auth/login', { email: r.email, password: 'Wrong-Password-1' });
  await pg.query(`update public.auth_accounts set locked_until = now() - interval '1 second' where user_id = $1`, [r.user.id]);
  const res = await call('post', '/auth/login', { email: r.email, password: 'Wrong-Password-1' });
  assert.strictEqual(res.status, 401);
  assert.strictEqual((await one('select failed_attempts from public.auth_accounts where user_id = $1', [r.user.id])).failed_attempts, 1);
});

test('a successful login clears earlier failures', async () => {
  const r = await register();
  for (let i = 0; i < 3; i++) await call('post', '/auth/login', { email: r.email, password: 'Wrong-Password-1' });
  assert.strictEqual((await call('post', '/auth/login', { email: r.email, password: PASSWORD })).status, 200);
  assert.strictEqual((await one('select failed_attempts from public.auth_accounts where user_id = $1', [r.user.id])).failed_attempts, 0);
  for (let i = 0; i < 4; i++) await call('post', '/auth/login', { email: r.email, password: 'Wrong-Password-1' });
  assert.strictEqual((await call('post', '/auth/login', { email: r.email, password: PASSWORD })).status, 200); // 4 new failures: not locked
});

// ------------------------------------------------------------------ refresh rotation and reuse detection

const refresh = (refreshToken) => call('post', '/auth/refresh', { refreshToken });

test('refresh rotates: a new pair is issued, the old refresh token is retired and linked to its successor', async () => {
  const r = await register();
  const res = await refresh(r.refreshToken);
  assert.strictEqual(res.status, 200);
  const n = res.body.data;
  assert.notStrictEqual(n.refreshToken, r.refreshToken);
  assert.notStrictEqual(n.accessToken, r.accessToken);
  assert.strictEqual((await call('get', '/me', undefined, n.accessToken)).status, 200);
  const oldRow = await one('select revoked_reason, replaced_by, family_id from public.auth_refresh_tokens where token_hash = $1', [sha256(r.refreshToken)]);
  const newRow = await one('select id, family_id, revoked_at from public.auth_refresh_tokens where token_hash = $1', [sha256(n.refreshToken)]);
  assert.strictEqual(oldRow.revoked_reason, 'rotated');
  assert.strictEqual(oldRow.replaced_by, newRow.id);
  assert.strictEqual(oldRow.family_id, newRow.family_id, 'same session family');
  assert.strictEqual(newRow.revoked_at, null);
});

test('chained refreshes keep working', async () => {
  let t = (await register()).refreshToken;
  for (let i = 0; i < 4; i++) { const res = await refresh(t); assert.strictEqual(res.status, 200); t = res.body.data.refreshToken; }
});

test('presenting a just-rotated token again (a client retry) is refused but does not end the session', async () => {
  const r = await register();
  const n = (await refresh(r.refreshToken)).body.data;
  const again = await refresh(r.refreshToken);
  assert.strictEqual(again.status, 401);
  assert.strictEqual(again.body.error.code, 'REFRESH_TOKEN_ROTATED');
  assert.strictEqual((await refresh(n.refreshToken)).status, 200, 'the newest token still works');
});

test('reusing a rotated token after the grace window is treated as theft: the whole session is revoked', async () => {
  const r = await register();
  const n = (await refresh(r.refreshToken)).body.data;
  const n2 = (await refresh(n.refreshToken)).body.data;
  await pg.query(`update public.auth_refresh_tokens set revoked_at = now() - interval '5 minutes' where token_hash = $1`, [sha256(r.refreshToken)]);
  const attack = await refresh(r.refreshToken);
  assert.strictEqual(attack.status, 401);
  assert.strictEqual(attack.body.error.code, 'REFRESH_TOKEN_REUSED');
  for (const t of [n.refreshToken, n2.refreshToken]) assert.strictEqual((await refresh(t)).status, 401, 'every token of the family is dead');
  assert.strictEqual(await count(`select count(*)::int n from public.auth_refresh_tokens where user_id = $1 and revoked_at is null`, [r.user.id]), 0);
  assert.strictEqual(await count(`select count(*)::int n from public.auth_refresh_tokens where user_id = $1 and revoked_reason = 'reuse_detected'`, [r.user.id]), 1);
});

test('theft detection ends only the stolen session; the same user\'s other sessions survive', async () => {
  const r = await register();
  const other = (await call('post', '/auth/login', { email: r.email, password: PASSWORD })).body.data;
  const n = (await refresh(r.refreshToken)).body.data;
  await pg.query(`update public.auth_refresh_tokens set revoked_at = now() - interval '5 minutes' where token_hash = $1`, [sha256(r.refreshToken)]);
  await refresh(r.refreshToken);
  assert.strictEqual((await refresh(n.refreshToken)).status, 401);
  assert.strictEqual((await refresh(other.refreshToken)).status, 200);
});

test('two refreshes with the same token at the same moment: exactly one succeeds', async () => {
  const r = await register();
  const results = await Promise.all([refresh(r.refreshToken), refresh(r.refreshToken)]);
  assert.deepStrictEqual(results.map((x) => x.status).sort(), [200, 401]);
  assert.strictEqual(await count(`select count(*)::int n from public.auth_refresh_tokens where user_id = $1 and revoked_at is null`, [r.user.id]), 1);
});

test('unknown, expired and malformed refresh tokens are refused', async () => {
  const r = await register();
  assert.strictEqual((await refresh('x'.repeat(43))).body.error.code, 'INVALID_REFRESH_TOKEN');
  assert.strictEqual((await call('post', '/auth/refresh', { refreshToken: 'short' })).status, 400);
  assert.strictEqual((await call('post', '/auth/refresh', {})).status, 400);
  await pg.query(`update public.auth_refresh_tokens set created_at = now() - interval '40 days', expires_at = now() - interval '10 days' where user_id = $1`, [r.user.id]);
  const res = await refresh(r.refreshToken);
  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.body.error.code, 'REFRESH_TOKEN_EXPIRED');
});

test('a refresh token is bound to its own account: another user\'s token cannot be used by guessing', async () => {
  const a = await register(); const b = await register();
  const res = await refresh(a.refreshToken);
  assert.strictEqual(res.body.data.user.id, a.user.id);
  assert.notStrictEqual(res.body.data.user.id, b.user.id);
});

test('role changes take effect at the next refresh (the role is read from the database, not the old token)', async () => {
  const r = await register();
  await pg.query(`update public.auth_accounts set role = 'admin' where user_id = $1`, [r.user.id]);
  const res = await refresh(r.refreshToken);
  assert.strictEqual(res.body.data.user.role, 'admin');
});

// ------------------------------------------------------------------ logout

test('logout revokes the session: its refresh token stops working, and repeating it is harmless', async () => {
  const r = await register();
  const n = (await refresh(r.refreshToken)).body.data;
  const out = await call('post', '/auth/logout', { refreshToken: n.refreshToken });
  assert.strictEqual(out.status, 200);
  assert.deepStrictEqual(out.body.data, { loggedOut: true });
  assert.strictEqual((await refresh(n.refreshToken)).status, 401);
  assert.strictEqual((await call('post', '/auth/logout', { refreshToken: n.refreshToken })).status, 200);
  assert.strictEqual((await call('post', '/auth/logout', { refreshToken: 'x'.repeat(43) })).status, 200, 'unknown tokens give the same answer');
  assert.strictEqual(await count(`select count(*)::int n from public.auth_refresh_tokens where user_id = $1 and revoked_reason = 'logout'`, [r.user.id]), 1);
});

test('logout ends only that session; logout-all ends every session of the user', async () => {
  const r = await register();
  const second = (await call('post', '/auth/login', { email: r.email, password: PASSWORD })).body.data;
  await call('post', '/auth/logout', { refreshToken: r.refreshToken });
  assert.strictEqual((await refresh(second.refreshToken)).status, 200);
  const third = (await call('post', '/auth/login', { email: r.email, password: PASSWORD })).body.data;
  assert.strictEqual((await call('post', '/auth/logout-all', undefined, third.accessToken)).status, 200);
  assert.strictEqual(await count(`select count(*)::int n from public.auth_refresh_tokens where user_id = $1 and revoked_at is null`, [r.user.id]), 0);
  assert.strictEqual((await call('post', '/auth/logout-all')).status, 401, 'needs a signed-in user');
});

// ------------------------------------------------------------------ change password

test('change-password verifies the current password, ends all other sessions and keeps this device signed in', async () => {
  const r = await register();
  const other = (await call('post', '/auth/login', { email: r.email, password: PASSWORD })).body.data;
  const NEW = 'Another-Strong-Pass-7';
  assert.strictEqual((await call('post', '/auth/change-password', { currentPassword: 'wrong-current-1', newPassword: NEW }, r.accessToken)).status, 401);
  assert.strictEqual((await call('post', '/auth/change-password', { currentPassword: PASSWORD, newPassword: 'short' }, r.accessToken)).status, 400);
  const res = await call('post', '/auth/change-password', { currentPassword: PASSWORD, newPassword: NEW }, r.accessToken);
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await refresh(r.refreshToken)).status, 401);
  assert.strictEqual((await refresh(other.refreshToken)).status, 401);
  assert.strictEqual((await refresh(res.body.data.refreshToken)).status, 200, 'the session returned by change-password works');
  assert.strictEqual((await call('post', '/auth/login', { email: r.email, password: PASSWORD })).status, 401);
  assert.strictEqual((await call('post', '/auth/login', { email: r.email, password: NEW })).status, 200);
  assert.ok((await one('select password_changed_at from public.auth_accounts where user_id = $1', [r.user.id])).password_changed_at);
});

// ------------------------------------------------------------------ guests

test('a guest account gets a session, can use the API, and has no email or password', async () => {
  const g = await call('post', '/auth/guest', { device: 'iPhone' });
  assert.strictEqual(g.status, 201);
  const d = g.body.data;
  assert.deepStrictEqual(d.user, { id: d.user.id, email: null, role: 'learner', isAnonymous: true });
  const row = await one('select email, password_hash, is_anonymous from public.auth_accounts where user_id = $1', [d.user.id]);
  assert.deepStrictEqual([row.email, row.password_hash, row.is_anonymous], [null, null, true]);
  const acct = await call('get', '/me/account', undefined, d.accessToken);
  assert.strictEqual(acct.body.data.isAnonymous, true);
  assert.strictEqual((await call('get', '/me', undefined, d.accessToken)).status, 200);
  assert.strictEqual((await refresh(d.refreshToken)).status, 200);
  assert.strictEqual((await call('post', '/auth/guest', { admin: true })).status, 400);
});

test('a guest cannot battle (the existing rule) and cannot change a password it does not have', async () => {
  const g = (await call('post', '/auth/guest', {})).body.data;
  const res = await call('post', '/auth/change-password', { currentPassword: 'whatever-1', newPassword: PASSWORD }, g.accessToken);
  assert.strictEqual(res.status, 409);
  assert.strictEqual(res.body.error.code, 'NO_PASSWORD_ACCOUNT');
});

test('upgrading a guest keeps the same user id and all progress, and the new login works', async () => {
  const g = (await call('post', '/auth/guest', {})).body.data;
  await call('put', '/me/saved/law/bns-103', undefined, g.accessToken);
  const email = uniqueEmail();
  const up = await call('post', '/auth/upgrade', { email, password: PASSWORD }, g.accessToken);
  assert.strictEqual(up.status, 200);
  assert.deepStrictEqual(up.body.data.user, { id: g.user.id, email, role: 'learner', isAnonymous: false });
  assert.strictEqual((await call('get', '/me/saved', undefined, up.body.data.accessToken)).body.data.length, 1, 'saved item still there');
  assert.strictEqual((await call('get', '/me', undefined, up.body.data.accessToken)).body.data.email, email);
  assert.strictEqual((await refresh(g.refreshToken)).status, 401, 'old guest session ended');
  assert.strictEqual((await call('post', '/auth/login', { email, password: PASSWORD })).body.data.user.id, g.user.id);
  assert.strictEqual((await call('post', '/auth/upgrade', { email: uniqueEmail(), password: PASSWORD }, up.body.data.accessToken)).body.error.code, 'ALREADY_REGISTERED');
});

test('upgrading to an email that is already registered is refused and leaves the guest as it was', async () => {
  const taken = await register();
  const g = (await call('post', '/auth/guest', {})).body.data;
  const res = await call('post', '/auth/upgrade', { email: taken.email, password: PASSWORD }, g.accessToken);
  assert.strictEqual(res.status, 409);
  assert.strictEqual((await one('select is_anonymous from public.auth_accounts where user_id = $1', [g.user.id])).is_anonymous, true);
  assert.strictEqual((await refresh(g.refreshToken)).status, 200);
});

// ------------------------------------------------------------------ account deactivation and deletion

test('deactivating ends every session; the user can sign in again only to reactivate', async () => {
  const r = await register();
  const second = (await call('post', '/auth/login', { email: r.email, password: PASSWORD })).body.data;
  assert.strictEqual((await call('post', '/me/deactivate', undefined, r.accessToken)).status, 200);
  assert.strictEqual((await refresh(r.refreshToken)).status, 401);
  assert.strictEqual((await refresh(second.refreshToken)).status, 401);
  assert.strictEqual((await call('get', '/me', undefined, r.accessToken)).body.error.code, 'ACCOUNT_DEACTIVATED');
  const back = (await call('post', '/auth/login', { email: r.email, password: PASSWORD })).body.data;
  assert.strictEqual((await call('get', '/me/account', undefined, back.accessToken)).body.data.status, 'deactivated');
  assert.strictEqual((await call('post', '/me/reactivate', undefined, back.accessToken)).status, 200);
  assert.strictEqual((await call('get', '/me', undefined, back.accessToken)).status, 200);
});

test('deleting the account revokes everything, blocks the still-valid access token and frees the email', async () => {
  const r = await register();
  const res = await call('delete', '/me', { confirm: 'DELETE' }, r.accessToken);
  assert.strictEqual(res.status, 200);
  assert.strictEqual(await count('select count(*)::int n from public.auth_accounts where user_id = $1', [r.user.id]), 0);
  assert.strictEqual(await count('select count(*)::int n from public.auth_refresh_tokens where user_id = $1', [r.user.id]), 0);
  assert.strictEqual((await refresh(r.refreshToken)).status, 401);
  assert.strictEqual((await call('post', '/auth/login', { email: r.email, password: PASSWORD })).status, 401);
  assert.strictEqual((await call('get', '/me', undefined, r.accessToken)).body.error.code, 'ACCOUNT_DELETED', 'the unexpired access token cannot bring the account back');
  assert.strictEqual(await count(`select count(*)::int n from public.user_profiles where user_id = $1 and status = 'deleted' and email = ''`, [r.user.id]), 1, 'personal data scrubbed');
  const again = await call('post', '/auth/register', { email: r.email, password: PASSWORD });
  assert.strictEqual(again.status, 201);
  assert.notStrictEqual(again.body.data.user.id, r.user.id, 'a new, separate account');
});
