const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { newUser } = require('./helpers/auth');
const app = require('../src/app');

let pg;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });

const call = (method, p, u, body) => {
  let r = request(app)[method](`/api/v1${p}`).set(u.headers);
  if (body !== undefined) r = r.send(body);
  return r;
};

// ---------------- profile ----------------
test('GET /me returns the Flutter UserProfile shape with zeroed server-owned stats', async () => {
  const u = await newUser();
  const { body } = await call('get', '/me', u);
  assert.deepStrictEqual(
    { goalId: body.data.goalId, lifetimeXp: body.data.lifetimeXp, coins: body.data.coins, streak: body.data.streak, bestStreak: body.data.bestStreak, isPro: body.data.isPro, accuracy: body.data.accuracy },
    { goalId: 'clat', lifetimeXp: 0, coins: 0, streak: 0, bestStreak: 0, isPro: false, accuracy: 0 });
});

test('PATCH /me updates the profile; handle gets its @', async () => {
  const u = await newUser();
  const r = await call('patch', '/me', u, { name: 'Aarav Sharma', handle: 'aarav.law', city: 'Delhi', college: 'DPS', bio: 'CLAT aspirant', goalId: 'aibe', email: 'a@example.com', phone: '+91 98765 43210' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.data.handle, '@aarav.law');
  assert.strictEqual(r.body.data.goalId, 'aibe');
  assert.strictEqual((await call('get', '/me', u)).body.data.name, 'Aarav Sharma');
});

test('PATCH /me validates input and refuses server-owned fields', async () => {
  const u = await newUser();
  const bad = [
    [{ name: 'A' }, 'name'], [{ bio: 'x'.repeat(81) }, 'bio'], [{ email: 'nope' }, 'email'], [{ phone: 'abc' }, 'phone'],
    [{ handle: 'has space' }, 'handle'], [{ avatarUrl: 'http://insecure.example/a.png' }, 'avatarUrl'], [{}, ''],
  ];
  for (const [body] of bad) assert.strictEqual((await call('patch', '/me', u, body)).status, 400, JSON.stringify(body));
  for (const field of ['isPro', 'coins', 'lifetimeXp', 'streak', 'status', 'id']) {
    const r = await call('patch', '/me', u, { [field]: field === 'isPro' ? true : 99999 });
    assert.strictEqual(r.status, 400, field);
  }
  assert.strictEqual((await call('patch', '/me', u, { goalId: 'not-a-goal' })).status, 400);
  const me = (await call('get', '/me', u)).body.data;
  assert.strictEqual(me.isPro, false);
  assert.strictEqual(me.coins, 0);
});

test('avatar reference can be set and cleared', async () => {
  const u = await newUser();
  assert.strictEqual((await call('patch', '/me', u, { avatarUrl: 'https://cdn.example/a.png' })).body.data.avatarUrl, 'https://cdn.example/a.png');
  assert.strictEqual((await call('patch', '/me', u, { avatarUrl: null })).body.data.avatarUrl, null);
});

test('users cannot see or change each other\'s profile', async () => {
  const a = await newUser();
  const b = await newUser();
  await call('patch', '/me', a, { name: 'Alice' });
  await call('patch', '/me', b, { name: 'Bob' });
  assert.strictEqual((await call('get', '/me', a)).body.data.name, 'Alice');
  assert.strictEqual((await call('get', '/me', b)).body.data.name, 'Bob');
});

// ---------------- account lifecycle ----------------
test('deactivate blocks the account, reactivate restores it', async () => {
  const u = await newUser();
  await call('get', '/me', u);
  assert.strictEqual((await call('post', '/me/deactivate', u)).body.data.status, 'deactivated');
  const blocked = await call('get', '/me', u);
  assert.strictEqual(blocked.status, 403);
  assert.strictEqual(blocked.body.error.code, 'ACCOUNT_DEACTIVATED');
  assert.strictEqual((await call('get', '/me/account', u)).body.data.status, 'deactivated');
  assert.strictEqual((await call('post', '/me/reactivate', u)).body.data.status, 'active');
  assert.strictEqual((await call('get', '/me', u)).status, 200);
});

test('delete requires an explicit confirmation, erases personal data and blocks the account', async () => {
  const u = await newUser({ email: 'gone@example.com' });
  await call('patch', '/me', u, { name: 'Delete Me', phone: '+91 99999 99999', bio: 'bye' });
  await call('put', '/me/saved/tip/tip-1', u);
  assert.strictEqual((await call('delete', '/me', u)).status, 400);
  assert.strictEqual((await call('delete', '/me', u, { confirm: 'yes' })).status, 400);
  assert.strictEqual((await call('delete', '/me', u, { confirm: 'DELETE' })).body.data.status, 'deleted');
  const after = await call('get', '/me', u);
  assert.strictEqual(after.status, 403);
  assert.strictEqual(after.body.error.code, 'ACCOUNT_DELETED');
  assert.strictEqual((await call('post', '/me/reactivate', u)).status, 403, 'a deleted account cannot come back');
  const db = require('../src/config/database');
  const row = (await db.query('select name, email, phone, bio, status from public.user_profiles where user_id = $1', [u.id])).rows[0];
  assert.deepStrictEqual(row, { name: '', email: '', phone: '', bio: '', status: 'deleted' });
  assert.strictEqual((await db.query('select 1 from public.saved_items where user_id = $1', [u.id])).rowCount, 0);
});

// ---------------- settings ----------------
test('settings default to the Flutter defaults and update partially', async () => {
  const u = await newUser();
  const d = (await call('get', '/me/settings', u)).body.data;
  assert.deepStrictEqual(d, {
    themeMode: 0, lang: 'en', sound: true, haptics: true, streakReminder: true, leagueUpdates: true, judgmentOfDay: true,
    friendChallenges: false, examAlerts: true, reminderHour: 20, reminderMinute: 0, dailyGoalMin: 10, examDays: 52,
    explanation: 'exam', goalId: 'clat', hindiRights: false,
  });
  const r = await call('patch', '/me/settings', u, { lang: 'hi', themeMode: 2, streakReminder: false, reminderHour: 7, reminderMinute: 30 });
  assert.strictEqual(r.body.data.lang, 'hi');
  assert.strictEqual(r.body.data.themeMode, 2);
  assert.strictEqual(r.body.data.sound, true, 'untouched fields keep their value');
});

test('settings validation', async () => {
  const u = await newUser();
  for (const body of [{ lang: 'fr' }, { themeMode: 3 }, { reminderHour: 24 }, { reminderMinute: 60 }, { dailyGoalMin: 0 }, { explanation: 'x' }, { sound: 'yes' }, { signedIn: true }, { goalId: 'zzz' }, {}]) {
    assert.strictEqual((await call('patch', '/me/settings', u, body)).status, 400, JSON.stringify(body));
  }
});

// ---------------- saved / read ----------------
const ITEMS = { law: 'bns-103', feed: 'hc-1', judgment: 'puttaswamy', tip: 'tip-1', question: 'bns-1' };

test('save, list, filter by category, unsave', async () => {
  const u = await newUser();
  for (const [type, id] of Object.entries(ITEMS)) assert.strictEqual((await call('put', `/me/saved/${type}/${id}`, u)).body.data.saved, true);
  const all = await call('get', '/me/saved', u);
  assert.strictEqual(all.body.meta.total, 5);
  assert.ok(all.body.data.every((i) => i.title), 'items carry their title');
  assert.ok(!JSON.stringify(all.body).includes('explanation'));
  const laws = await call('get', '/me/saved?type=law', u);
  assert.deepStrictEqual(laws.body.data.map((i) => i.key), ['law:bns-103']);
  const un = await call('delete', '/me/saved/law/bns-103', u);
  assert.deepStrictEqual([un.body.data.saved, un.body.data.removed], [false, true]);
  assert.strictEqual((await call('delete', '/me/saved/law/bns-103', u)).body.data.removed, false, 'removing twice is harmless');
  assert.strictEqual((await call('get', '/me/saved', u)).body.meta.total, 4);
});

test('saving is idempotent, validates type and id, and rejects unknown content', async () => {
  const u = await newUser();
  await call('put', '/me/saved/tip/tip-1', u);
  await call('put', '/me/saved/tip/tip-1', u);
  assert.strictEqual((await call('get', '/me/saved', u)).body.meta.total, 1);
  assert.strictEqual((await call('put', '/me/saved/video/x', u)).status, 400);
  const missing = await call('put', '/me/saved/tip/does-not-exist', u);
  assert.strictEqual(missing.status, 404);
  assert.strictEqual((await call('get', '/me/saved?type=bogus', u)).status, 400);
});

test('saved list paginates and is private to each user', async () => {
  const a = await newUser();
  const b = await newUser();
  for (const id of ['bns-2', 'bns-4', 'bns-38']) await call('put', `/me/saved/law/${id}`, a);
  const page = await call('get', '/me/saved?limit=2&page=2', a);
  assert.deepStrictEqual(page.body.meta, { page: 2, limit: 2, total: 3, totalPages: 2 });
  assert.strictEqual(page.body.data.length, 1);
  assert.strictEqual((await call('get', '/me/saved', b)).body.meta.total, 0);
});

test('read / unread, bulk mark and the LibraryState key format', async () => {
  const u = await newUser();
  assert.strictEqual((await call('put', '/me/read/feed/hc-1', u)).body.data.read[0], 'feed:hc-1');
  await call('post', '/me/read/bulk', u, { items: [{ type: 'law', id: 'bns-103' }, { type: 'tip', id: 'tip-1' }] });
  await call('put', '/me/saved/question/bns-1', u);
  const state = (await call('get', '/me/library', u)).body.data;
  assert.deepStrictEqual(state.read.sort(), ['feed:hc-1', 'law:bns-103', 'tip:tip-1']);
  assert.deepStrictEqual(state.saved, ['q:bns-1']);
  const un = await call('delete', '/me/read/feed/hc-1', u);
  assert.strictEqual(un.body.data.removed, true);
  assert.strictEqual((await call('get', '/me/read', u)).body.meta.total, 2);
  assert.strictEqual((await call('post', '/me/read/bulk', u, { items: [] })).status, 400);
  assert.strictEqual((await call('post', '/me/read/bulk', u, { items: [{ type: 'law', id: 'nope' }] })).status, 404);
});

test('reading 5 judgments unlocks the "Judgment reader" achievement (a4)', async () => {
  const u = await newUser();
  const ids = ['puttaswamy', 'kesavananda', 'maneka', 'vishaka', 'navtej'];
  for (const id of ids.slice(0, 4)) assert.deepStrictEqual((await call('put', `/me/read/judgment/${id}`, u)).body.data.unlockedAchievements, []);
  assert.deepStrictEqual((await call('put', `/me/read/judgment/${ids[4]}`, u)).body.data.unlockedAchievements, ['a4']);
  const a4 = (await call('get', '/me/achievements', u)).body.data.find((a) => a.id === 'a4');
  assert.deepStrictEqual([a4.earned, a4.progress], [true, 5]);
  // Re-reading never unlocks it a second time.
  assert.deepStrictEqual((await call('put', `/me/read/judgment/${ids[0]}`, u)).body.data.unlockedAchievements, []);
});
