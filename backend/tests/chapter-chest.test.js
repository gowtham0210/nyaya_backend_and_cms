const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { newUser } = require('./helpers/auth');
const app = require('../src/app');
const config = require('../src/config/env');
const { contentRepository } = require('../src/repositories');

let pg;
let chapter;
before(async () => {
  pg = await setupDatabase();
  chapter = (await contentRepository.getSnapshot()).chapters.find((c) => c.lessons.length >= 2);
});
after(async () => { await pg.close(); });

const call = (method, p, u, body) => {
  let r = request(app)[method](`/api/v1${p}`).set(u.headers);
  if (body !== undefined) r = r.send(body);
  return r;
};
const claim = (u, id = chapter.id) => call('post', `/me/chapter-chests/${id}/claim`, u);
const coins = async (u) => (await call('get', '/me/quiz-stats', u)).body.data.coinsTotal ?? (await call('get', '/me', u)).body.data.coins;

// A lesson counts toward the chest only when it is PASSED (at least the pass mark), so the test answers every question correctly.
async function finishLesson(u, lesson) {
  const s = (await call('post', '/quiz-sessions', u, { kind: 'lesson', lessonId: lesson.id })).body.data;
  const id = s.id || s.sessionId;
  const bank = new Map((await contentRepository.getSnapshot()).questions.map((q) => [q.id, q]));
  const qs = (await call('get', `/quiz-sessions/${id}/questions`, u)).body.data.questions;
  for (const q of qs) await call('post', `/quiz-sessions/${id}/answers`, u, { questionId: q.id, chosenIndex: bank.get(q.id).answer });
  const done = await call('post', `/quiz-sessions/${id}/complete`, u);
  assert.strictEqual(done.status, 200, JSON.stringify(done.body));
  assert.strictEqual(done.body.data.pass.passed, true);
}

test('chapter chest: pays nothing while rewards are off', async () => {
  const u = await newUser();
  assert.strictEqual(config.rewards.enabled, false);
  const r = await claim(u);
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(r.body.data, { chapterId: chapter.id, enabled: false, claimed: false, alreadyClaimed: false, coins: 0 });
});

test('chapter chest: unknown chapter is 404', async () => {
  assert.strictEqual((await claim(await newUser(), 'no-such-chapter')).status, 404);
});

test('chapter chest: locked until every lesson is done, then pays once', async () => {
  const saved = { ...config.rewards };
  config.rewards.enabled = true;
  try {
    const u = await newUser();
    const locked = await claim(u);
    assert.strictEqual(locked.status, 409);
    assert.strictEqual(locked.body.error.code, 'CHEST_LOCKED');
    for (const l of chapter.lessons.slice(0, -1)) await finishLesson(u, l);
    assert.strictEqual((await claim(u)).status, 409, 'one lesson still missing');
    await finishLesson(u, chapter.lessons[chapter.lessons.length - 1]);
    const before = await coins(u);
    const r = await claim(u);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.data.claimed, true);
    assert.strictEqual(r.body.data.coins, config.rewards.chapterChestCoins);
    assert.strictEqual(await coins(u), before + config.rewards.chapterChestCoins);
    const again = await claim(u);
    assert.strictEqual(again.status, 200);
    assert.deepStrictEqual([again.body.data.claimed, again.body.data.alreadyClaimed, again.body.data.coins], [false, true, 0]);
    assert.strictEqual(await coins(u), before + config.rewards.chapterChestCoins, 'a second claim pays nothing');
  } finally { Object.assign(config.rewards, saved); }
});

test('chapter chest: a lesson that was completed but not passed does not count', async () => {
  const saved = { ...config.rewards };
  config.rewards.enabled = true;
  try {
    const u = await newUser();
    for (const l of chapter.lessons.slice(0, -1)) await finishLesson(u, l);
    const last = chapter.lessons[chapter.lessons.length - 1];
    const id = (await call('post', '/quiz-sessions', u, { kind: 'lesson', lessonId: last.id })).body.data.id;
    const bank = new Map((await contentRepository.getSnapshot()).questions.map((q) => [q.id, q]));
    const qs = (await call('get', `/quiz-sessions/${id}/questions`, u)).body.data.questions;
    for (const q of qs) await call('post', `/quiz-sessions/${id}/answers`, u, { questionId: q.id, chosenIndex: (bank.get(q.id).answer + 1) % q.options.length }); // every answer wrong
    const done = await call('post', `/quiz-sessions/${id}/complete`, u);
    assert.strictEqual(done.body.data.pass.passed, false);
    const r = await claim(u);
    assert.strictEqual(r.status, 409, 'a failed final lesson keeps the chest locked');
    assert.strictEqual(r.body.error.code, 'CHEST_LOCKED');
    await finishLesson(u, last); // retry and pass
    assert.strictEqual((await claim(u)).body.data.claimed, true);
  } finally { Object.assign(config.rewards, saved); }
});

test('chapter chest: needs a signed-in learner', async () => {
  const r = await request(app).post(`/api/v1/me/chapter-chests/${chapter.id}/claim`);
  assert.strictEqual(r.status, 401);
});
