const { test } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const app = require('../src/app');

test('GET /api/v1/health returns ok envelope', async () => {
  const res = await request(app).get('/api/v1/health');
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.success, true);
  assert.strictEqual(res.body.data.status, 'ok');
  assert.ok(['not_configured', 'up', 'down'].includes(res.body.data.database));
});

test('unknown route returns 404 error envelope', async () => {
  const res = await request(app).get('/api/v1/nope');
  assert.strictEqual(res.status, 404);
  assert.strictEqual(res.body.success, false);
  assert.strictEqual(res.body.error.code, 'NOT_FOUND');
});

test('disallowed CORS origin is rejected', async () => {
  const res = await request(app).get('/api/v1/health').set('Origin', 'http://evil.example');
  assert.strictEqual(res.status, 403);
  assert.strictEqual(res.body.error.code, 'CORS_FORBIDDEN');
});

test('allowed CORS origin is accepted', async () => {
  const res = await request(app).get('/api/v1/health').set('Origin', 'http://localhost:5173');
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.headers['access-control-allow-origin'], 'http://localhost:5173');
});
