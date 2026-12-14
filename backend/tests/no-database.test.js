const { test } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const config = require('../src/config/env');
const { newUser } = require('./helpers/auth');
const app = require('../src/app');

// This file never calls setupDatabase(): it checks the honest behaviour when PostgreSQL is not configured.
test('without PostgreSQL, user APIs answer 503 DATABASE_NOT_CONFIGURED (nothing is faked in memory)', async () => {
  const u = await newUser();
  const r = await request(app).get('/api/v1/me').set(u.headers);
  assert.strictEqual(r.status, 503);
  assert.strictEqual(r.body.error.code, 'DATABASE_NOT_CONFIGURED');
});

test('without an auth secret or Supabase URL, auth answers 503 AUTH_NOT_CONFIGURED', async () => {
  const secret = config.auth.jwtSecret;
  config.auth.jwtSecret = '';
  config.auth.jwksUrl = '';
  try {
    const r = await request(app).get('/api/v1/me').set('Authorization', 'Bearer abc.def.ghi');
    assert.strictEqual(r.status, 503);
    assert.strictEqual(r.body.error.code, 'AUTH_NOT_CONFIGURED');
  } finally {
    config.auth.jwtSecret = secret;
  }
});

test('Phase 1 content works without a database', async () => {
  assert.strictEqual((await request(app).get('/api/v1/subjects')).status, 200);
  assert.strictEqual((await request(app).get('/api/v1/health')).body.data.database, 'not_configured');
});
