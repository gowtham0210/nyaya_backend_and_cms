// SMTP password-reset e-mail (mocked transport, no network) and bcrypt compatibility for imported Supabase users.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const request = require('supertest');
const nodemailer = require('nodemailer');
const bcrypt = require('bcryptjs');
const { setupDatabase } = require('./helpers/db');
const { resetState, uniqueEmail, PASSWORD } = require('./helpers/backend-auth');
const mailer = require('../src/auth/mailer');
const { verifyPassword, needsRehash, hashPassword } = require('../src/auth/password');
const app = require('../src/app');
const config = require('../src/config/env');

let pg;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); mailer.setMailer(null); });
beforeEach(() => { resetState(); mailer.setMailer(null); });

const call = (m, p, body) => request(app)[m](`/api/v1${p}`).send(body);
const one = async (sql, p) => (await pg.query(sql, p)).rows[0];

// A transport that records every message and renders it with nodemailer's JSON transport (no network).
function recordingTransport() {
  const inner = nodemailer.createTransport({ jsonTransport: true });
  const sent = [];
  return { sent, sendMail: async (m) => { sent.push(m); return inner.sendMail(m); } };
}
const smtpCfg = (over = {}) => ({ nodeEnv: 'test', mail: { transport: 'smtp', from: 'Nyaya Kural <no-reply@example.test>', appBaseUrl: 'https://app.example.test', smtp: { host: 'smtp.example.test', port: 587, secure: false, user: '', password: '' }, ...over } });

// ---------------------------------------------------------------- mailer

test('smtp mailer is configured only with a host and a from-address', () => {
  assert.strictEqual(mailer.createSmtpMailer({ cfg: smtpCfg() }).isConfigured(), true);
  assert.strictEqual(mailer.createSmtpMailer({ cfg: smtpCfg({ from: '' }) }).isConfigured(), false);
  assert.strictEqual(mailer.createSmtpMailer({ cfg: smtpCfg({ smtp: { host: '', port: 587 } }) }).isConfigured(), false);
  assert.strictEqual(mailer.create({ nodeEnv: 'test', mail: { transport: 'smtp', from: '', smtp: { host: '' } } }).isConfigured(), false, 'MAIL_TRANSPORT=smtp without settings is not "configured"');
  assert.strictEqual(mailer.create({ nodeEnv: 'test', mail: { transport: 'none' } }).isConfigured(), false);
});

test('the reset e-mail carries the link and expiry, escapes HTML, and never contains a password', async () => {
  const t = recordingTransport();
  const m = mailer.createSmtpMailer({ cfg: smtpCfg(), transport: t });
  await m.sendPasswordReset({ to: 'a@example.com', link: 'https://app.example.test/reset-password?token=abc&x="1"', expiresMinutes: 30 });
  const msg = t.sent[0];
  assert.strictEqual(msg.to, 'a@example.com');
  assert.match(msg.from, /no-reply@example.test/);
  assert.match(msg.subject, /Reset your Nyaya Kural password/);
  assert.ok(msg.text.includes('token=abc&x="1"') && msg.text.includes('30 minutes'));
  assert.ok(msg.html.includes('token=abc&amp;x=&quot;1&quot;') && !msg.html.includes('x="1"'));
});

test('forgot-password sends one real reset e-mail through the smtp mailer and the link completes the reset', async () => {
  const t = recordingTransport();
  config.mail.appBaseUrl = 'https://app.example.test';
  mailer.setMailer(mailer.createSmtpMailer({ cfg: smtpCfg(), transport: t }));
  const email = uniqueEmail();
  const reg = (await call('post', '/auth/register', { email, password: PASSWORD })).body.data;
  const res = await call('post', '/auth/forgot-password', { email });
  assert.strictEqual(res.status, 202);
  assert.strictEqual(t.sent.length, 1);
  assert.ok(!JSON.stringify(res.body).includes('token='), 'the API response never carries the link');
  const link = new URL(t.sent[0].text.match(/https:\/\/\S+/)[0]);
  assert.strictEqual(link.origin + link.pathname, 'https://app.example.test/reset-password');
  const token = link.searchParams.get('token');
  const NEW = 'Fresh-Password-Mail-3';
  assert.strictEqual((await call('post', '/auth/reset-password', { token, newPassword: NEW })).status, 200);
  assert.strictEqual((await call('post', '/auth/reset-password', { token, newPassword: 'Another-Pass-Word-9' })).status, 400, 'single use');
  assert.strictEqual((await call('post', '/auth/refresh', { refreshToken: reg.refreshToken })).status, 401, 'old sessions ended');
  assert.strictEqual((await call('post', '/auth/login', { email, password: NEW })).status, 200);
  assert.strictEqual((await call('post', '/auth/reset-password', { token: 'x'.repeat(43), newPassword: NEW })).status, 400, 'invalid token');
});

test('an unknown address gets no e-mail, and a provider failure is not visible to the caller', async () => {
  const t = recordingTransport();
  config.mail.appBaseUrl = 'https://app.example.test';
  mailer.setMailer(mailer.createSmtpMailer({ cfg: smtpCfg(), transport: t }));
  assert.strictEqual((await call('post', '/auth/forgot-password', { email: uniqueEmail() })).status, 202);
  assert.strictEqual(t.sent.length, 0);
  const email = uniqueEmail();
  await call('post', '/auth/register', { email, password: PASSWORD });
  mailer.setMailer(mailer.createSmtpMailer({ cfg: smtpCfg(), transport: { sendMail: async () => { throw new Error('smtp refused'); } } }));
  assert.strictEqual((await call('post', '/auth/forgot-password', { email })).status, 202);
});

test('an expired reset link is refused', async () => {
  const t = recordingTransport();
  config.mail.appBaseUrl = 'https://app.example.test';
  mailer.setMailer(mailer.createSmtpMailer({ cfg: smtpCfg(), transport: t }));
  const email = uniqueEmail();
  await call('post', '/auth/register', { email, password: PASSWORD });
  await call('post', '/auth/forgot-password', { email });
  const token = new URL(t.sent[0].text.match(/https:\/\/\S+/)[0]).searchParams.get('token');
  await pg.query(`update public.auth_password_resets set created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour'`);
  const res = await call('post', '/auth/reset-password', { token, newPassword: 'Fresh-Password-Mail-3' });
  assert.strictEqual(res.status, 400);
  assert.strictEqual(res.body.error.code, 'INVALID_OR_EXPIRED_RESET_TOKEN');
});

test('the console transport is refused in production', async () => {
  const m = mailer.create({ nodeEnv: 'production', mail: { transport: 'console' } });
  assert.strictEqual(m.isConfigured(), false);
  await assert.rejects(() => m.sendPasswordReset({ to: 'a@example.com', link: 'x', expiresMinutes: 1 }));
});

// ---------------------------------------------------------------- bcrypt (imported Supabase users)

const supabaseLikeHash = (pw, cost = 10) => bcrypt.hashSync(pw, cost).replace(/^\$2b\$/, '$2a$'); // GoTrue writes $2a$

async function importedUser(pw) {
  const id = crypto.randomUUID();
  const email = uniqueEmail();
  const hash = supabaseLikeHash(pw);
  await pg.query(`insert into public.user_profiles (user_id, name, email) values ($1, 'Imported', $2)`, [id, email]);
  await pg.query(`insert into public.auth_accounts (user_id, email, password_hash, role, is_anonymous) values ($1, $2, $3, 'learner', false)`, [id, email, hash]);
  return { id, email, hash };
}

test('bcrypt hashes verify, malformed or expensive ones do not, and nothing new is ever stored as bcrypt', async () => {
  const h = supabaseLikeHash('Old-Supabase-Pass-1');
  assert.strictEqual(await verifyPassword('Old-Supabase-Pass-1', h), true);
  assert.strictEqual(await verifyPassword('wrong', h), false);
  assert.strictEqual(await verifyPassword('x', h.slice(0, -3)), false);
  assert.strictEqual(await verifyPassword('x', '$2a$31$' + 'a'.repeat(53)), false, 'cost 31 would take hours: refused');
  assert.strictEqual(needsRehash(h), true);
  assert.strictEqual(needsRehash(await hashPassword('z')), false);
  assert.match(await hashPassword('z'), /^\$argon2id\$/);
});

test('an imported user logs in with the old password, and the hash silently becomes Argon2id', async () => {
  const u = await importedUser('Old-Supabase-Pass-1');
  const bad = await call('post', '/auth/login', { email: u.email, password: 'Wrong-Password-1' });
  assert.strictEqual(bad.status, 401);
  const ok = await call('post', '/auth/login', { email: u.email, password: 'Old-Supabase-Pass-1' });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.body.data.user.id, u.id, 'the original user id is kept');
  const row = await one('select password_hash, password_changed_at from public.auth_accounts where user_id = $1', [u.id]);
  assert.match(row.password_hash, /^\$argon2id\$/);
  assert.strictEqual(row.password_changed_at, null, 'a silent rehash is not a password change');
  assert.strictEqual((await call('post', '/auth/login', { email: u.email, password: 'Old-Supabase-Pass-1' })).status, 200, 'works again with the new hash');
});

test('an imported user can reset the password through e-mail like anyone else', async () => {
  const t = recordingTransport();
  config.mail.appBaseUrl = 'https://app.example.test';
  mailer.setMailer(mailer.createSmtpMailer({ cfg: smtpCfg(), transport: t }));
  const u = await importedUser('Old-Supabase-Pass-1');
  await call('post', '/auth/forgot-password', { email: u.email });
  assert.strictEqual(t.sent.length, 1);
  const token = new URL(t.sent[0].text.match(/https:\/\/\S+/)[0]).searchParams.get('token');
  assert.strictEqual((await call('post', '/auth/reset-password', { token, newPassword: 'Brand-New-Pass-77' })).status, 200);
  assert.strictEqual((await call('post', '/auth/login', { email: u.email, password: 'Old-Supabase-Pass-1' })).status, 401);
  assert.strictEqual((await call('post', '/auth/login', { email: u.email, password: 'Brand-New-Pass-77' })).status, 200);
});
