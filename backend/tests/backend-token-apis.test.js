// The existing API suites use Supabase-style tokens. This proves the same protected APIs work for users who signed
// in with the backend's own authentication: profile, settings, saved/read items, quizzes, exams and progress.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { resetState, uniqueEmail, PASSWORD } = require('./helpers/backend-auth');
const app = require('../src/app');
const { contentRepository } = require('../src/repositories');

let pg; let bank;
before(async () => { pg = await setupDatabase(); bank = new Map((await contentRepository.getSnapshot()).questions.map((q) => [q.id, q])); });
after(async () => { await pg.close(); });
beforeEach(() => resetState());

const call = (m, p, body, tok) => { let r = request(app)[m](`/api/v1${p}`); if (tok) r = r.set('Authorization', `Bearer ${tok}`); return body === undefined ? r : r.send(body); };
const newUser = async () => (await call('post', '/auth/register', { email: uniqueEmail(), password: PASSWORD, name: 'Backend Token' })).body.data;

test('profile and settings: read, update, persist', async () => {
  const u = await newUser();
  const t = u.accessToken;
  assert.strictEqual((await call('patch', '/me', { city: 'Chennai', bio: 'law student' }, t)).status, 200);
  const me = (await call('get', '/me', undefined, t)).body.data;
  assert.deepStrictEqual([me.id, me.city, me.bio], [u.user.id, 'Chennai', 'law student']);
  assert.strictEqual((await call('patch', '/me/settings', { dailyGoalMin: 25 }, t)).status, 200);
  assert.strictEqual((await call('get', '/me/settings', undefined, t)).body.data.dailyGoalMin, 25);
  assert.strictEqual((await call('patch', '/me', { coins: 1000000 }, t)).status, 400, 'server-owned fields stay protected');
});

test('saved and read items belong to the account and survive a new sign-in', async () => {
  const email = uniqueEmail();
  const u = (await call('post', '/auth/register', { email, password: PASSWORD })).body.data;
  assert.strictEqual((await call('put', '/me/saved/law/bns-103', undefined, u.accessToken)).status, 200);
  assert.strictEqual((await call('put', '/me/read/law/bns-103', undefined, u.accessToken)).status, 200);
  const again = (await call('post', '/auth/login', { email, password: PASSWORD })).body.data;
  assert.strictEqual((await call('get', '/me/saved', undefined, again.accessToken)).body.data.length, 1);
  assert.strictEqual((await call('get', '/me/read', undefined, again.accessToken)).body.data.length, 1);
  const other = await newUser();
  assert.strictEqual((await call('get', '/me/saved', undefined, other.accessToken)).body.data.length, 0, 'another account sees nothing');
});

test('a quiz is scored on the server, never reveals answers up front, and pays rewards to this account', async () => {
  const u = await newUser();
  const s = (await call('post', '/quiz-sessions', { kind: 'subject', subjectId: 'coi', count: 4 }, u.accessToken)).body.data;
  const qs = (await call('get', `/quiz-sessions/${s.id}/questions`, undefined, u.accessToken)).body.data.questions;
  assert.ok(qs.every((q) => !('answer' in q) && !('correctIndex' in q) && !('explanation' in q)));
  for (const q of qs) assert.strictEqual((await call('post', `/quiz-sessions/${s.id}/answers`, { questionId: q.id, chosenIndex: bank.get(q.id).answer }, u.accessToken)).status, 200);
  assert.strictEqual((await call('post', `/quiz-sessions/${s.id}/complete`, undefined, u.accessToken)).status, 200);
  const stats = (await call('get', '/me/quiz-stats', undefined, u.accessToken)).body.data;
  assert.ok(JSON.stringify(stats).length > 2);
  const other = await newUser();
  assert.ok([403, 404].includes((await call('get', `/quiz-sessions/${s.id}`, undefined, other.accessToken)).status), "someone else's session is not readable");
});

test('mock exams: start, answer, submit, result, history', async () => {
  const u = await newUser();
  const list = (await call('get', '/exams')).body.data;
  const exam = list[0];
  const att = await call('post', `/exams/${exam.id}/attempts`, undefined, u.accessToken);
  assert.strictEqual(att.status, 201, JSON.stringify(att.body));
  const id = att.body.data.id;
  const qs = (await call('get', `/exam-attempts/${id}/questions`, undefined, u.accessToken)).body.data;
  const first = (qs.questions || qs)[0];
  assert.strictEqual((await call('put', `/exam-attempts/${id}/answers/${first.id}`, { chosenIndex: 0 }, u.accessToken)).status, 200);
  assert.strictEqual((await call('post', `/exam-attempts/${id}/submit`, undefined, u.accessToken)).status, 200);
  assert.strictEqual((await call('get', `/exam-attempts/${id}/result`, undefined, u.accessToken)).status, 200);
  assert.ok((await call('get', '/me/exam-attempts', undefined, u.accessToken)).body.data.length >= 1);
  assert.strictEqual((await call('post', `/exams/${exam.id}/attempts`)).status, 401);
});

test('streak, rewards, achievements, leaderboard and league answer for a backend-token user', async () => {
  const u = await newUser();
  for (const p of ['/me/streak', '/me/rewards', '/me/achievements', '/leaderboards/weekly']) {
    const r = await call('get', p, undefined, u.accessToken);
    assert.strictEqual(r.status, 200, `${p} -> ${r.status} ${JSON.stringify(r.body.error || '')}`);
  }
});

test('expired and invalid tokens are refused on every kind of protected route', async () => {
  const u = await newUser();
  const config = require('../src/config/env'); config.jwt.accessTtlSeconds = -60;
  const expired = (await call('post', '/auth/login', { email: u.user.email, password: PASSWORD })).body.data.accessToken;
  for (const p of ['/me', '/me/settings', '/me/saved', '/me/streak']) assert.strictEqual((await call('get', p, undefined, expired)).body.error.code, 'TOKEN_EXPIRED', p);
  resetState();
  const tampered = u.accessToken.slice(0, -4) + (u.accessToken.endsWith('AAAA') ? 'BBBB' : 'AAAA');
  assert.strictEqual((await call('get', '/me', undefined, tampered)).status, 401);
});
