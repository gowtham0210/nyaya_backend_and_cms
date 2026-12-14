const { test, before, after } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { token, newUser, uuid } = require('./helpers/auth');
const app = require('../src/app');
const db = require('../src/config/database');
const { requireUser, requireRole } = require('../src/middleware/auth');
const errorHandler = require('../src/middleware/errorHandler');

let pg;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });

const api = (p) => request(app).get(`/api/v1${p}`);

test('no token, malformed header, garbage token -> 401', async () => {
  for (const [header, code] of [[undefined, 'UNAUTHENTICATED'], ['Token abc', 'UNAUTHENTICATED'], ['Bearer not.a.jwt', 'INVALID_TOKEN']]) {
    const r = await api('/me').set(header ? { Authorization: header } : {});
    assert.strictEqual(r.status, 401);
    assert.strictEqual(r.body.success, false);
    assert.strictEqual(r.body.error.code, code);
  }
});

test('expired, wrongly signed, wrong audience and anon-role tokens are rejected', async () => {
  const expired = await token(uuid(), {}, { exp: Math.floor(Date.now() / 1000) - 60 });
  assert.strictEqual((await api('/me').set('Authorization', `Bearer ${expired}`)).body.error.code, 'TOKEN_EXPIRED');
  const forged = await token(uuid(), {}, { secret: 'a-different-secret-entirely-0123456789' });
  assert.strictEqual((await api('/me').set('Authorization', `Bearer ${forged}`)).body.error.code, 'INVALID_TOKEN');
  const aud = await token(uuid(), {}, { aud: 'something-else' });
  assert.strictEqual((await api('/me').set('Authorization', `Bearer ${aud}`)).status, 401);
  const anonKey = await token(uuid(), { role: 'anon' }); // the public anon API key is not a user session
  assert.strictEqual((await api('/me').set('Authorization', `Bearer ${anonKey}`)).status, 401);
});

test('a valid token creates the profile on first use and never echoes secrets', async () => {
  const u = await newUser({ email: 'asha@example.com' });
  const r = await api('/me').set(u.headers);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.data.id, u.id);
  assert.strictEqual(r.body.data.email, 'asha@example.com');
  const text = JSON.stringify(r.body);
  assert.ok(!/password|otp|token|secret/i.test(text), 'no sensitive fields in the response');
});

test('anonymous Supabase sessions (the app\'s default) are accepted', async () => {
  const u = await newUser({ is_anonymous: true });
  const r = await api('/me/account').set(u.headers);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.data.isAnonymous, true);
});

test('role-based authorization: learner vs admin', async () => {
  const learner = await newUser();
  const admin = await newUser();
  await db.query('insert into public.admins (user_id) values ($1)', [admin.id]);
  const probe = express();
  probe.get('/admin-only', requireUser(), requireRole('admin'), (req, res) => res.json({ ok: true }));
  probe.get('/learner', requireUser(), requireRole('learner'), (req, res) => res.json({ ok: true }));
  probe.use(errorHandler);
  assert.strictEqual((await request(probe).get('/admin-only')).status, 401);
  const denied = await request(probe).get('/admin-only').set(learner.headers);
  assert.strictEqual(denied.status, 403);
  assert.strictEqual(denied.body.error.code, 'FORBIDDEN');
  assert.strictEqual((await request(probe).get('/admin-only').set(admin.headers)).status, 200);
  assert.strictEqual((await request(probe).get('/learner').set(learner.headers)).status, 200);
  assert.deepStrictEqual((await api('/me/account').set(admin.headers)).body.data.roles, ['learner', 'admin']);
  assert.deepStrictEqual((await api('/me/account').set(learner.headers)).body.data.roles, ['learner']);
});

test('every /me and quiz endpoint rejects unauthenticated requests; Phase 1 stays public', async () => {
  for (const p of ['/me', '/me/settings', '/me/saved', '/me/read', '/me/library', '/me/quiz-stats', '/me/rewards', '/me/streak', '/me/achievements', '/quizzes/daily', `/quiz-sessions/${uuid()}`]) {
    assert.strictEqual((await api(p)).status, 401, p);
  }
  for (const p of ['/subjects', '/laws', '/feed', '/achievements']) assert.strictEqual((await api(p)).status, 200, p);
  assert.strictEqual((await api('/does-not-exist')).status, 404);
});
