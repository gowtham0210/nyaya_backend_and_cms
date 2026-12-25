const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { newUser } = require('./helpers/auth');
const app = require('../src/app');
const { sniff, MAX_BYTES } = require('../src/services/avatar.service');

let pg;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });

// A real 1x1 PNG and a minimal JPEG / WebP header; only the leading bytes are inspected.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([4, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(20, 1)]);

const put = (u, buf, name = 'a.png', type = 'image/png') => request(app).put('/api/v1/me/avatar').set(u.headers).attach('file', buf, { filename: name, contentType: type });
const me = async (u) => (await request(app).get('/api/v1/me').set(u.headers)).body.data;

test('avatar: the image type comes from the bytes, not the name or declared type', () => {
  assert.strictEqual(sniff(PNG), 'image/png');
  assert.strictEqual(sniff(JPEG), 'image/jpeg');
  assert.strictEqual(sniff(WEBP), 'image/webp');
  assert.strictEqual(sniff(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.strictEqual(sniff(Buffer.from('GIF89a......')), null);
});

test('avatar: upload stores the picture, saves its address in the profile and serves it publicly', async () => {
  const u = await newUser();
  assert.ok(!(await me(u)).avatarUrl);
  const r = await put(u, PNG);
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  const url = r.body.data.avatarUrl;
  assert.match(url, /^\/api\/v1\/avatars\/[0-9a-f-]{36}\?v=\d+$/);
  assert.strictEqual((await me(u)).avatarUrl, url, 'the profile carries the address (so it survives logout, login and restart)');
  const img = await request(app).get(url); // no token: other learners and the leaderboards load it too
  assert.strictEqual(img.status, 200);
  assert.strictEqual(img.headers['content-type'], 'image/png');
  assert.match(img.headers['cache-control'], /max-age/);
  assert.ok(Buffer.compare(img.body, PNG) === 0);
});

test('avatar: a new picture replaces the old one and gets a new address', async () => {
  const u = await newUser();
  const a = (await put(u, PNG)).body.data.avatarUrl;
  await new Promise((r) => setTimeout(r, 15));
  const b = (await put(u, JPEG, 'b.jpg', 'image/jpeg')).body.data.avatarUrl;
  assert.notStrictEqual(a, b);
  assert.strictEqual((await request(app).get(b)).headers['content-type'], 'image/jpeg');
  assert.strictEqual((await pg.query('select count(*)::int n from public.user_avatars where user_id = $1', [u.id])).rows[0].n, 1);
});

test('avatar: refuses other formats, a lying content type, a file that is too large and an empty request', async () => {
  const u = await newUser();
  const svg = await put(u, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'), 'x.svg', 'image/svg+xml');
  assert.deepStrictEqual([svg.status, svg.body.error.code], [415, 'UNSUPPORTED_IMAGE']);
  const lie = await put(u, Buffer.from('not an image at all, just text'), 'fake.png', 'image/png');
  assert.strictEqual(lie.status, 415);
  const big = await put(u, Buffer.concat([PNG, Buffer.alloc(MAX_BYTES, 0)]));
  assert.deepStrictEqual([big.status, big.body.error.code], [413, 'PAYLOAD_TOO_LARGE']);
  const none = await request(app).put('/api/v1/me/avatar').set(u.headers);
  assert.strictEqual(none.status, 400);
  assert.ok(!(await me(u)).avatarUrl, 'nothing was saved by the refused requests');
});

test('avatar: needs a signed-in learner to upload or remove; a missing or malformed id is not served', async () => {
  assert.strictEqual((await request(app).put('/api/v1/me/avatar').attach('file', PNG, 'a.png')).status, 401);
  assert.strictEqual((await request(app).delete('/api/v1/me/avatar')).status, 401);
  assert.strictEqual((await request(app).get('/api/v1/avatars/00000000-0000-4000-8000-000000000000')).status, 404);
  assert.strictEqual((await request(app).get('/api/v1/avatars/not-a-uuid')).status, 400);
});

test('avatar: removing it clears the profile and the stored picture', async () => {
  const u = await newUser();
  const url = (await put(u, PNG)).body.data.avatarUrl;
  const del = await request(app).delete('/api/v1/me/avatar').set(u.headers);
  assert.strictEqual(del.status, 200);
  assert.ok(!(await me(u)).avatarUrl);
  assert.strictEqual((await request(app).get(url)).status, 404);
});

test('avatar: deleting the account erases the picture', async () => {
  const u = await newUser();
  await put(u, PNG);
  const users = require('../src/repositories/users.repository');
  await users.scrubAccount(u.id);
  assert.strictEqual((await pg.query('select count(*)::int n from public.user_avatars where user_id = $1', [u.id])).rows[0].n, 0);
});
