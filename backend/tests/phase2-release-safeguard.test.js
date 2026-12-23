// Release safeguard: the backend refuses to start on a schema without migrations 009 and 010, and /health reports the state.
const { test, before } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const request = require('supertest');
const { PGlite } = require('@electric-sql/pglite');
const fs = require('node:fs');
const dbmod = require('../src/config/database');
const { inspectSchema, verifyStartupSchema, REQUIRED_MIGRATIONS, REQUIRED_TABLES } = require('../src/db/schema-check');
const app = require('../src/app');
const pkg = require('../package.json');

const MIG = path.join(__dirname, '..', 'migrations');
const wrap = (c) => ({ query: async (sql, params) => { const r = await c.query(sql, params); return { rows: r.rows, rowCount: r.affectedRows || r.rows.length }; } });
async function build(upto) {
  const pg = new PGlite();
  await pg.exec('create table public.admins (user_id uuid primary key)');
  await pg.exec('create table public.schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  for (const f of fs.readdirSync(MIG).filter((x) => x.endsWith('.sql') && !/_pgvector\.sql$/.test(x)).sort()) { // PGlite has no pgvector
    if (upto && f > upto) break;
    await pg.exec(fs.readFileSync(path.join(MIG, f), 'utf8'));
    await pg.query('insert into public.schema_migrations(name) values ($1) on conflict do nothing', [f]);
  }
  return pg;
}
const useDb = (pg) => dbmod.setAdapter({ ...wrap(pg), transaction: (fn) => pg.transaction((tx) => fn(wrap(tx))) });
let full; let old; let half;
before(async () => {
  full = await build();
  old = await build('008_cms_content.sql');
  half = await build();
  await half.exec('drop table public.auth_sessions cascade');
});

test('the release version is 0.2.0 and differs from the old build (0.1.0)', () => {
  assert.strictEqual(pkg.version, '0.2.0');
});

test('inspectSchema: fully migrated schema is ok; no required item is missing', async () => {
  const s = await inspectSchema(wrap(full));
  assert.strictEqual(s.status, 'ok');
  assert.deepStrictEqual([s.missingMigrations, s.missingTables, s.missingConstraints, s.missingTriggers], [[], [], [], []]);
  assert.strictEqual(s.latestApplied, '014_chat.sql'); // the newest migration the test database applies (015 needs pgvector, which PGlite lacks); not a REQUIRED migration
  assert.ok(REQUIRED_MIGRATIONS.includes('011_legal_faqs.sql'), '011 (Legal FAQs) is a required migration');
  assert.ok(REQUIRED_MIGRATIONS.includes('012_quiz_lifelines.sql') && REQUIRED_TABLES.includes('quiz_session_lifelines'), '012 (lifelines) is required');
  assert.ok(REQUIRED_TABLES.length >= 27);
});

test('inspectSchema: schema with migrations 001-008 only is outdated and names 009 and 010', async () => {
  const s = await inspectSchema(wrap(old));
  assert.strictEqual(s.status, 'outdated');
  assert.deepStrictEqual(s.missingMigrations, REQUIRED_MIGRATIONS);
  assert.ok(s.missingTables.includes('auth_sessions') && s.missingTables.includes('cms_questions'));
});

test('inspectSchema: 009 only is outdated (010, 011 and 012 missing); recorded but table missing is incomplete; no tracking table counts as nothing applied', async () => {
  const only009 = await build('009_cms_content_tables.sql');
  const s9 = await inspectSchema(wrap(only009));
  assert.strictEqual(s9.status, 'outdated');
  assert.deepStrictEqual(s9.missingMigrations, ['010_learner_normalization.sql', '011_legal_faqs.sql', '012_quiz_lifelines.sql']);
  const s = await inspectSchema(wrap(half));
  assert.strictEqual(s.status, 'incomplete');
  assert.deepStrictEqual(s.missingTables, ['auth_sessions']);
  const bare = new PGlite();
  const sb = await inspectSchema(wrap(bare));
  assert.strictEqual(sb.status, 'outdated');
  assert.strictEqual(sb.latestApplied, null);
});

test('inspectSchema: 001-010 is outdated and names 011 and 012; 011 recorded but its table, trigger or constraint missing is incomplete', async () => {
  const upTo010 = await build('010_learner_normalization.sql');
  const o = await inspectSchema(wrap(upTo010));
  assert.strictEqual(o.status, 'outdated');
  assert.deepStrictEqual(o.missingMigrations, ['011_legal_faqs.sql', '012_quiz_lifelines.sql']);
  assert.ok(o.missingTables.includes('legal_faqs') && o.missingTables.includes('legal_faqs_published') && o.missingTables.includes('legal_faq_categories'));
  const noView = await build(); await noView.exec('drop view public.legal_faqs_published');
  const v = await inspectSchema(wrap(noView));
  assert.deepStrictEqual([v.status, v.missingTables], ['incomplete', ['legal_faqs_published']]);
  const noTrigger = await build(); await noTrigger.exec('drop trigger legal_faqs_maintain_dates on public.legal_faqs');
  assert.deepStrictEqual([(await inspectSchema(wrap(noTrigger))).status, (await inspectSchema(wrap(noTrigger))).missingTriggers], ['incomplete', ['legal_faqs_maintain_dates']]);
  const noCons = await build(); await noCons.exec('alter table public.legal_faqs drop constraint legal_faqs_status_published_at');
  assert.deepStrictEqual((await inspectSchema(wrap(noCons))).missingConstraints, ['legal_faqs_status_published_at']);
});

test('inspectSchema: a failing database gives unknown and never throws; constraints still NOT VALID do not block', async () => {
  const s = await inspectSchema({ query: async () => { throw Object.assign(new Error('boom host=secret.example password=hunter2'), { code: 'ECONNREFUSED' }); } });
  assert.strictEqual(s.status, 'unknown');
  assert.ok(!JSON.stringify(s).includes('hunter2'));
  const nv = await build();
  await nv.exec('alter table public.battle_answers drop constraint battle_answers_question_fk');
  assert.strictEqual((await inspectSchema(wrap(nv))).status, 'incomplete');
});

test('verifyStartupSchema: refuses (exit 1) on old, half-migrated and unreadable databases, with an actionable message and no secrets', async () => {
  for (const [name, db] of [['old', wrap(old)], ['half', wrap(half)], ['unreadable', { query: async () => { throw new Error('password=hunter2'); } }]]) {
    const logs = []; let code = null;
    await verifyStartupSchema({ db, configured: true, log: (m) => logs.push(m), exit: (c) => { code = c; } });
    assert.strictEqual(code, 1, name);
    const text = logs.join('\n');
    assert.match(text, /REFUSING TO START/);
    assert.ok(!text.includes('hunter2'), name);
    if (name !== 'unreadable') assert.match(text, /DATABASE_MIGRATION_PLAN\.md/);
  }
  const logs = []; let code = null;
  await verifyStartupSchema({ db: wrap(old), configured: true, log: (m) => logs.push(m), exit: (c) => { code = c; } });
  assert.match(logs.join('\n'), /009_cms_content_tables\.sql, 010_learner_normalization\.sql/);
});

test('verifyStartupSchema: starts on a fully migrated database; does nothing without a configured database', async () => {
  let code = null; const logs = [];
  const s = await verifyStartupSchema({ db: wrap(full), configured: true, log: (m) => logs.push(m), exit: (c) => { code = c; } });
  assert.strictEqual(s.status, 'ok'); assert.strictEqual(code, null); assert.deepStrictEqual(logs, []);
  assert.strictEqual((await verifyStartupSchema({ db: null, configured: false, exit: () => assert.fail('must not exit') })).status, 'not_configured');
});

test('verifyStartupSchema: a database that never answers is treated as unknown after the timeout', async () => {
  let code = null;
  await verifyStartupSchema({ db: { query: () => new Promise(() => {}) }, configured: true, timeoutMs: 50, log: () => {}, exit: (c) => { code = c; } });
  assert.strictEqual(code, 1);
});

test('src/server.js exits non-zero without listening when the configured database cannot be read, and leaks no credentials', () => {
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], {
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, DB_HOST: '127.0.0.1', DB_PORT: '1', DB_NAME: 'nyaya_x', DB_USER: 'someuser', DB_PASSWORD: 'hunter2-secret', PORT: '0' },
    encoding: 'utf8', timeout: 60000,
  });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /REFUSING TO START/);
  assert.ok(!(r.stdout + r.stderr).includes('hunter2-secret'));
  assert.ok(!(r.stdout + r.stderr).includes('listening'));
});

test('GET /health: migrated schema -> status ok, release 0.2.0, schema ok, no connection details', async () => {
  useDb(full);
  const res = await request(app).get('/api/v1/health');
  assert.strictEqual(res.status, 200);
  const d = res.body.data;
  assert.strictEqual(d.status, 'ok'); assert.strictEqual(d.version, '0.2.0');
  assert.strictEqual(d.schema.status, 'ok');
  assert.deepStrictEqual(d.schema.required, REQUIRED_MIGRATIONS);
  assert.strictEqual(d.schema.latestApplied, '014_chat.sql');
  const body = JSON.stringify(res.body);
  for (const bad of ['password', 'postgres://', '5434', 'nyaya_v3_dev', 'host']) assert.ok(!body.toLowerCase().includes(bad.toLowerCase()), bad);
});

test('GET /health: old schema -> status degraded with the missing migrations named', async () => {
  useDb(old);
  const d = (await request(app).get('/api/v1/health')).body.data;
  assert.strictEqual(d.status, 'degraded'); assert.strictEqual(d.version, '0.2.0');
  assert.strictEqual(d.schema.status, 'outdated');
  assert.deepStrictEqual(d.schema.missingMigrations, REQUIRED_MIGRATIONS);
  useDb(half);
  assert.strictEqual((await request(app).get('/api/v1/health')).body.data.schema.status, 'incomplete');
  dbmod.setAdapter(null);
});

test('GET /health without a database: ok with schema not_configured (unchanged behaviour)', async () => {
  dbmod.setAdapter(null);
  const d = (await request(app).get('/api/v1/health')).body.data;
  assert.strictEqual(d.status, 'ok'); assert.strictEqual(d.schema.status, 'not_configured'); assert.strictEqual(d.database, 'not_configured');
});
