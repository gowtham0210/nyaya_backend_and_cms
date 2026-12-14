const { test } = require('node:test');
const assert = require('node:assert');
const { resolveDbConfig, dbHostOf } = require('../src/config/db-env');

test('nothing set: no database configured, defaults only', () => {
  const c = resolveDbConfig({});
  assert.strictEqual(c.host, undefined);
  assert.strictEqual(c.connectionString, undefined);
  assert.strictEqual(c.port, 5432);
  assert.strictEqual(c.ssl, false);
  assert.strictEqual(c.max, 5); // below the shared role's 10-connection limit
});

test('DB_* names are read', () => {
  const c = resolveDbConfig({ DB_HOST: '127.0.0.1', DB_PORT: '5434', DB_NAME: 'n', DB_USER: 'u', DB_PASSWORD: 'p', DB_SSL: 'true' });
  assert.deepStrictEqual([c.host, c.port, c.database, c.user, c.password], ['127.0.0.1', 5434, 'n', 'u', 'p']);
  assert.deepStrictEqual(c.ssl, { rejectUnauthorized: false });
});

test('legacy PG* names still work unchanged', () => {
  const c = resolveDbConfig({ PGHOST: 'h', PGPORT: '6000', PGDATABASE: 'd', PGUSER: 'u', PGPASSWORD: 'p', PGSSL: 'true', PGPOOL_MAX: '3' });
  assert.deepStrictEqual([c.host, c.port, c.database, c.user, c.password, c.max], ['h', 6000, 'd', 'u', 'p', 3]);
  assert.deepStrictEqual(c.ssl, { rejectUnauthorized: false });
});

test('precedence: DB_* beats PG* per variable; PG* fills the gaps; empty counts as unset', () => {
  const c = resolveDbConfig({ DB_HOST: 'new', PGHOST: 'old', PGDATABASE: 'olddb', DB_USER: '', PGUSER: 'olduser', DB_SSL: 'false', PGSSL: 'true' });
  assert.strictEqual(c.host, 'new');
  assert.strictEqual(c.database, 'olddb');
  assert.strictEqual(c.user, 'olduser');
  assert.strictEqual(c.ssl, false);
});

test('precedence: DATABASE_URL beats everything and individual fields are ignored', () => {
  const c = resolveDbConfig({ DATABASE_URL: 'postgres://u:p@dbhost:5432/x', DB_HOST: 'other', PGHOST: 'other2' });
  assert.strictEqual(c.connectionString, 'postgres://u:p@dbhost:5432/x');
  assert.strictEqual(c.host, undefined);
  assert.strictEqual(dbHostOf(c), 'dbhost');
});

test('dbHostOf never returns credentials', () => {
  assert.strictEqual(dbHostOf(resolveDbConfig({ DB_HOST: '127.0.0.1', DB_PASSWORD: 'secret' })), '127.0.0.1');
  assert.strictEqual(dbHostOf(resolveDbConfig({ DATABASE_URL: 'not a url' })), undefined);
});
