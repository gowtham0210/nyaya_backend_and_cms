// Phase 9 pre-migration remediation: (1) every content change, item edits included, is a complete history version; (2) safe rollback of 009
// (export and verify before dropping); (3) migration 010 keeps the original values it changes and can give them back; (4) the verification
// SQL runs on the database as it is BEFORE 010 and finds what would break.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const request = require('supertest');
const { PGlite } = require('@electric-sql/pglite');
const { setupDatabase, CMS_RESET_SQL } = require('./helpers/db');
const { resetState, uniqueEmail, PASSWORD } = require('./helpers/backend-auth');
const app = require('../src/app');
const db = require('../src/config/database');
const store = require('../src/content/cms-store');
const exporter = require('../src/content/export');
const seed = require('../src/data/seed/cms-content.json');

const MIG = path.join(__dirname, '..', 'migrations');
const VER = path.join(__dirname, '..', 'verification');
const file = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');
const uid = () => crypto.randomUUID();

let pg; let admin;
const call = (method, p, body, token, headers = {}) => {
  let r = request(app)[method](`/api/v1${p}`);
  if (token) r = r.set('Authorization', `Bearer ${token}`);
  for (const [k, v] of Object.entries(headers)) r = r.set(k, v);
  return body === undefined ? r : r.send(body);
};
const makeAdmin = async () => {
  const email = uniqueEmail();
  const d = (await call('post', '/auth/register', { email, password: PASSWORD, name: 'Test Person' })).body.data;
  await pg.query(`update public.auth_accounts set role = 'admin' where user_id = $1`, [d.user.id]);
  d.accessToken = (await call('post', '/auth/login', { email, password: PASSWORD })).body.data.accessToken;
  return d;
};
const A = (m, p, body, h) => call(m, p, body, admin.accessToken, h);
// Existing items are changed only with the rowVersion the caller saw. W reads the item first and sends it (If-Match), like a careful editor.
const W = async (m, p, body, h = {}) => {
  const base = p.split('?')[0].match(/^(\/admin\/cms\/[a-z-]+\/[^/]+)/);
  const got = base ? await A('get', base[1]) : null;
  const v = got && got.status === 200 && got.body.data ? String(got.body.data.rowVersion) : '1';
  return A(m, p, body, { 'If-Match': v, ...h });
};
const n = async (sql, p) => (await pg.query(sql, p)).rows[0].n;
const q = (id, extra = {}) => ({ id, subjectId: 'bns', topic: 'T', stem: `Stem ${id}`, options: ['a', 'b', 'c'], answer: 1, ...extra });
const doc = async () => (await A('get', '/admin/cms/content')).body.data;
const histVersions = async () => (await pg.query('select version from public.cms_content_history order by version')).rows.map((r) => r.version);

before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });
beforeEach(async () => { resetState(); await pg.exec(CMS_RESET_SQL); admin = await makeAdmin(); });

const publishSeed = async () => { const r = await A('put', '/admin/cms/content', { data: seed }); assert.strictEqual(r.status, 200, JSON.stringify(r.body)); return r.body.data.version; };

// ---------------------------------------------------------------- F-1: item edits are history versions
test('every item create, update, patch, delete and bulk is one history version holding the complete document', async () => {
  const v0 = await publishSeed();
  const steps = [];
  const snap = async (label) => {
    const d = await doc();
    const h = (await A('get', `/admin/cms/content/history/${d.version}`));
    assert.strictEqual(h.status, 200, `${label}: the current version is in the history`);
    assert.deepStrictEqual(h.body.data.data, d.data, `${label}: the snapshot is the complete assembled document`);
    assert.strictEqual(h.body.data.isCurrent, true);
    const legacy = (await pg.query('select data, version from public.cms_content where id = 1')).rows[0];
    assert.strictEqual(legacy.version, d.version, `${label}: the whole-document row is current too`);
    assert.strictEqual(store.canon(legacy.data), store.canon(d.data));
    steps.push(d.version);
    return d;
  };
  const c = await A('post', '/admin/cms/questions', q('rem-q1'));
  assert.strictEqual(c.status, 201, JSON.stringify(c.body));
  const d1 = await snap('create');
  assert.strictEqual(d1.version, v0 + 1);
  assert.ok(d1.data.questions.some((x) => x.id === 'rem-q1'));
  assert.strictEqual((await W('put', '/admin/cms/questions/rem-q1', q('rem-q1', { stem: 'Replaced' }))).status, 200);
  await snap('replace');
  assert.strictEqual((await W('patch', '/admin/cms/questions/rem-q1', { topic: 'Patched' })).status, 200);
  const d3 = await snap('patch');
  assert.strictEqual(d3.data.questions.find((x) => x.id === 'rem-q1').topic, 'Patched');
  const bulk = await A('post', '/admin/cms/flashcards/bulk', { items: [{ id: 'rem-f1', front: 'F1', back: 'B1' }, { id: 'rem-f2', front: 'F2', back: 'B2' }] });
  assert.strictEqual(bulk.status, 200, JSON.stringify(bulk.body));
  const d4 = await snap('bulk');
  assert.strictEqual(d4.version, d3.version + 1, 'a bulk request is one version');
  assert.strictEqual((await W('delete', '/admin/cms/flashcards/rem-f2')).status, 200);
  const d5 = await snap('delete');
  assert.ok(!d5.data.flashcards.some((x) => x.id === 'rem-f2'));
  assert.strictEqual((await A('put', '/admin/cms/settings/featured-judgment', { judgmentId: seed.judgments[0].id })).status, 200);
  await snap('featured judgment');
  assert.deepStrictEqual(steps, steps.map((_, i) => v0 + 1 + i), 'version numbers are consecutive');
  assert.deepStrictEqual(await histVersions(), [v0, ...steps], 'history has exactly one row per change');
  const list = (await A('get', '/admin/cms/content/history?limit=50')).body;
  assert.strictEqual(list.data.filter((x) => x.isCurrent).length, 1);
  assert.match(list.data[0].note, /setting|judg/i, 'the note says what changed');
});

test('a refused or conflicting item write creates no version and no history row', async () => {
  const v0 = await publishSeed();
  assert.strictEqual((await A('post', '/admin/cms/questions', q('rem-bad', { answer: 9 }))).status, 400);
  assert.strictEqual((await A('post', '/admin/cms/questions', q('rem-ok'))).status, 201);
  assert.strictEqual((await A('post', '/admin/cms/questions', q('rem-ok'))).status, 409, 'duplicate id');
  assert.strictEqual((await A('patch', '/admin/cms/questions/rem-ok', { topic: 'x' }, { 'If-Match': '999' })).status, 409, 'stale row version');
  assert.strictEqual((await W('delete', '/admin/cms/questions/missing')).status, 404);
  assert.deepStrictEqual(await histVersions(), [v0, v0 + 1]);
  assert.strictEqual((await doc()).version, v0 + 1);
});

test('if the snapshot cannot be written the item edit is rolled back with it', async () => {
  const v0 = await publishSeed();
  await pg.exec(`create or replace function public.__fail_hist() returns trigger language plpgsql as $$ begin raise exception 'history is read-only for this test'; end $$;
    create trigger __fail_hist before insert on public.cms_content_history for each row execute function public.__fail_hist();`);
  try {
    const r = await A('post', '/admin/cms/questions', q('rem-atomic'));
    assert.ok(r.status >= 500, `got ${r.status}`);
  } finally {
    await pg.exec('drop trigger __fail_hist on public.cms_content_history; drop function public.__fail_hist();');
  }
  assert.strictEqual(await n(`select count(*)::int n from public.cms_questions where id = 'rem-atomic'`), 0, 'the item is not there');
  assert.strictEqual((await doc()).version, v0, 'the version did not move');
  assert.strictEqual(await n('select version n from public.cms_content where id = 1'), v0);
});

test('restore after item edits: it is a new version, nothing else is lost, and the edits stay in history', async () => {
  const v0 = await publishSeed();
  await A('post', '/admin/cms/questions', q('rem-r1'));
  await A('post', '/admin/cms/tips', { id: 'rem-t1', title: 'Tip', body: 'Body' });
  const vMid = (await doc()).version;
  const docMid = (await doc()).data;
  await W('patch', '/admin/cms/questions/rem-r1', { topic: 'Later edit' });
  await W('delete', '/admin/cms/tips/rem-t1');
  const vLate = (await doc()).version;
  const docLate = (await doc()).data;
  assert.notStrictEqual(store.canon(docMid), store.canon(docLate));

  const r = await A('post', '/admin/cms/content/restore', { version: vMid });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.strictEqual(r.body.data.version, vLate + 1, 'restore is a new version');
  assert.deepStrictEqual((await doc()).data, docMid, 'the content is exactly the restored version');
  assert.strictEqual(await n(`select count(*)::int n from public.cms_tips where id = 'rem-t1'`), 1, 'the tip that was deleted later is back');
  // the state before the restore is still a version and can be restored again
  assert.deepStrictEqual((await A('get', `/admin/cms/content/history/${vLate}`)).body.data.data, docLate);
  assert.strictEqual((await A('post', '/admin/cms/content/restore', { version: vLate })).status, 200);
  assert.deepStrictEqual((await doc()).data, docLate);
  // restoring the original bundled version brings the original content back, items included
  assert.strictEqual((await A('post', '/admin/cms/content/restore', { version: v0 })).status, 200);
  assert.deepStrictEqual((await doc()).data, seed);
  // and item edits keep working on top of a restore
  assert.strictEqual((await A('post', '/admin/cms/questions', q('rem-after'))).status, 201);
  const d = await doc();
  assert.deepStrictEqual((await A('get', `/admin/cms/content/history/${d.version}`)).body.data.data, d.data);
});

test('whole-document save after item edits: stale baseVersion is refused, a fresh one is accepted, and both leave a complete history', async () => {
  const v0 = await publishSeed();
  await A('post', '/admin/cms/questions', q('rem-w1'));
  const stale = await A('put', '/admin/cms/content', { data: seed, baseVersion: v0 });
  assert.strictEqual(stale.status, 409);
  const cur = await doc();
  const next = { ...cur.data, tips: cur.data.tips.slice(0, 1) };
  const ok = await A('put', '/admin/cms/content', { data: next, baseVersion: cur.version });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.body.data.version, cur.version + 1);
  assert.deepStrictEqual((await A('get', `/admin/cms/content/history/${ok.body.data.version}`)).body.data.data, next);
});

test('the first item edit on a document that only exists in the legacy table keeps the legacy version in the history', async () => {
  await pg.exec(`delete from public.cms_audit_log; delete from public.cms_content_history; delete from public.cms_content;`);
  await pg.query('insert into public.cms_content (id, data, version) values (1, $1::jsonb, 7)', [JSON.stringify(seed)]);
  assert.strictEqual((await A('post', '/admin/cms/questions', q('rem-legacy'))).status, 201);
  assert.deepStrictEqual(await histVersions(), [7, 8]);
  assert.deepStrictEqual((await A('get', '/admin/cms/content/history/7')).body.data.data, seed, 'the state before the first edit can be restored');
  assert.strictEqual((await A('post', '/admin/cms/content/restore', { version: 7 })).status, 200);
  assert.deepStrictEqual((await doc()).data, seed);
});

// ---------------------------------------------------------------- 009 rollback: export, verify, restore into the legacy store
test('009 rollback: the export check passes, notices a stale legacy row, repairs it, and only then are the tables dropped without loss', async () => {
  await publishSeed();
  await A('post', '/admin/cms/questions', q('rem-x1'));
  await W('patch', '/admin/cms/questions/rem-x1', { topic: 'item level edit' });
  await A('post', '/admin/cms/old-new', { oldRef: 'IPC 1', newRef: 'BNS 1', topic: 'T', change: 'C' });
  const expected = (await doc()).data;

  const ok = await db.transaction((tx) => exporter.verify(tx));
  assert.strictEqual(ok.ok, true, JSON.stringify({ ...ok, data: undefined }));

  // simulate a database where the whole-document row is behind (for example edits made before this fix was deployed)
  await pg.query(`update public.cms_content set data = $1::jsonb, version = version - 2`, [JSON.stringify(seed)]);
  const stale = await db.transaction((tx) => exporter.verify(tx));
  assert.strictEqual(stale.ok, false);
  assert.strictEqual(stale.legacyEqualsTables, false);

  // a failed verification writes nothing: break the history row of the current version so the check after the export cannot pass
  const v = (await doc()).version;
  const savedHist = (await pg.query('select data from public.cms_content_history where version = $1', [v])).rows[0].data;
  await pg.query(`update public.cms_content_history set data = '{"x":1}'::jsonb where version = $1`, [v]);
  await assert.rejects(db.transaction((tx) => exporter.restoreLegacy(tx)), /Verification failed/);
  assert.strictEqual((await pg.query('select version from public.cms_content where id = 1')).rows[0].version, v - 2, 'rolled back: cms_content untouched');
  await pg.query('update public.cms_content_history set data = $1::jsonb where version = $2', [JSON.stringify(savedHist), v]);

  const done = await db.transaction((tx) => exporter.restoreLegacy(tx));
  assert.strictEqual(done.status, 'exported');
  assert.strictEqual(done.ok, true);
  const after = (await pg.query('select data, version from public.cms_content where id = 1')).rows[0];
  assert.strictEqual(store.canon(after.data), store.canon(expected), 'the legacy row now holds every item-level edit');
  assert.strictEqual(after.version, v);
  assert.strictEqual((await db.transaction((tx) => exporter.restoreLegacy(tx))).status, 'already-current', 'repeatable');

  // now the documented rollback: drop the tables (statements are taken from the migration file, not retyped here)
  const text = file(MIG, '009_cms_content_tables.sql');
  const block = text.slice(text.indexOf('-- ---------------------------------------------------------------- ROLLBACK'));
  const sql = block.split('\n').map((l) => l.replace(/^--\s?/, '')).join('\n').match(/drop table[^;]*;/i);
  assert.ok(sql, 'the rollback block contains the drop statement');
  await pg.exec(sql[0]);
  assert.strictEqual(await n(`select count(*)::int n from information_schema.tables where table_schema='public' and table_name like 'cms\\_%' escape '\\' and table_name not in ('cms_content','cms_content_history')`), 0);
  assert.strictEqual(store.canon((await pg.query('select data from public.cms_content where id = 1')).rows[0].data), store.canon(expected), 'nothing lost by the rollback');
  // 009 can be applied again afterwards (it is repeatable) and the content moves back in, unchanged
  await pg.exec(text);
  assert.strictEqual(await n('select count(*)::int n from public.cms_content_state'), 0);
  assert.strictEqual((await A('post', '/admin/cms/questions', q('rem-x2'))).status, 201);
  const re = (await doc()).data;
  assert.deepStrictEqual(re.questions.filter((x) => x.id.startsWith('rem-')).map((x) => x.id).sort(), ['rem-x1', 'rem-x2']);
});

// ---------------------------------------------------------------- 010: originals are archived, rollback gives them back, verification SQL runs before 010
async function legacyDb() {
  const old = new PGlite();
  await old.exec('create table public.admins (user_id uuid primary key)');
  for (const f of fs.readdirSync(MIG).filter((x) => x.endsWith('.sql') && x < '010').sort()) await old.exec(file(MIG, f));
  return old;
}
const results = async (db0, f) => Object.fromEntries((await db0.query(file(VER, f))).rows.map((r) => [Number(r.n), { severity: r.severity, name: r.check_name, v: Number(r.violations) }]));

test('pre-010 verification SQL runs on the database as it is before 010, is read-only, and finds every row that would break a new constraint', async () => {
  const old = await legacyDb();
  const [u1, u2, u3, u4] = [uid(), uid(), uid(), uid()];
  for (const u of [u1, u2, u3, u4]) await old.query('insert into public.user_profiles (user_id, email) values ($1, $2)', [u, `${u}@example.com`]);
  for (const u of [u1, u2, u3]) await old.query('insert into public.user_settings (user_id) values ($1)', [u]);
  const clean = await results(old, 'pre-010-verify.sql');
  assert.ok(Object.keys(clean).length >= 20);
  for (const [k, r] of Object.entries(clean)) if (r.severity === 'BLOCKER') assert.strictEqual(r.v, 0, `clean database: check ${k} (${r.name})`);

  // violations: deleted XOR deleted_at; an answer to a question that was not served; a tier with two participant counts; a family with two users
  await old.query(`update public.user_profiles set status = 'deleted' where user_id = $1`, [u3]);
  const b = (await old.query(`insert into public.battles (topic, visibility, status, creator_id, opponent_id, question_ids, rounds, round_seconds, expires_at, started_at)
    values ('mixed','public','active',$1,$2,'["q1","q2"]'::jsonb,2,15, now() + interval '1 day', now()) returning id`, [u1, u2])).rows[0].id;
  await old.query('insert into public.battle_players (battle_id, user_id, score) values ($1,$2,0), ($1,$3,0)', [b, u1, u2]);
  await old.query(`insert into public.battle_answers (battle_id, user_id, round, question_id, chosen_index, is_correct, points) values ($1,$2,1,'zzz',0,false,0)`, [b, u1]);
  const season = (await old.query(`insert into public.league_seasons (starts_at, ends_at, status) values (now() - interval '14 days', now() - interval '7 days', 'closed') returning id`)).rows[0].id;
  await old.query(`insert into public.league_season_results (season_id, user_id, tier_index, points, final_rank, participants, zone, applied, new_tier_index)
    values ($1,$2,1,50,1,3,'safe',false,1), ($1,$3,1,30,2,2,'safe',false,1)`, [season, u1, u2]);
  const pw = `$2a$10$${'a'.repeat(53)}`;
  await old.query('insert into public.auth_accounts (user_id, email, password_hash) values ($1,$2,$3), ($4,$5,$3)', [u1, 'one@example.com', pw, u2, 'two@example.com']);
  const fam = uid();
  await old.query(`insert into public.auth_refresh_tokens (user_id, token_hash, family_id, expires_at) values ($1,$2,$3, now() + interval '1 day'), ($4,$5,$3, now() + interval '1 day')`, [u1, 'a'.repeat(64), fam, u2, 'b'.repeat(64)]);
  const dirty = await results(old, 'pre-010-verify.sql');
  assert.strictEqual(dirty[1].v, 1, 'deleted/deleted_at');
  assert.strictEqual(dirty[2].v, 1, 'unserved battle answer');
  assert.strictEqual(dirty[5].v, 1, 'tier with two participant counts');
  assert.strictEqual(dirty[6].v, 1, 'family shared by two users');
  assert.strictEqual(dirty[12].v, 2, 'two profiles whose e-mail will be replaced');
  // and the constraint really does reject the ordinary update of such a row once 010 is applied (the reason for the check)
  await old.exec(file(MIG, '010_learner_normalization.sql'));
  await assert.rejects(old.query(`update public.user_profiles set name = 'x' where user_id = $1`, [u3]), /user_profiles_deleted_consistent|violates check/);
  await old.close();
});

test('migration 010 archives every original value before changing it, is repeatable, and the documented rollback restores them', async () => {
  const old = await legacyDb();
  const [u1, u2, u3, u4] = [uid(), uid(), uid(), uid()];
  for (const u of [u1, u2, u3, u4]) await old.query('insert into public.user_profiles (user_id, email) values ($1, $2)', [u, `${u}@profile.example`]);
  for (const u of [u1, u2, u3, u4]) await old.query('insert into public.user_settings (user_id) values ($1)', [u]);
  const pw = `$2a$10$${'a'.repeat(53)}`;
  await old.query('insert into public.auth_accounts (user_id, email, password_hash) values ($1,$2,$3), ($4,$5,$3)', [u1, 'one@example.com', pw, u3, 'three@example.com']);
  // u1: profile e-mail differs from the account; u2: settings goal is newer; u3: settings goal older (the profile wins) and e-mail differs; u4: nothing differs
  await old.query(`update public.user_profiles set goal_id = 'clat', updated_at = now() - interval '2 days'`);
  await old.query(`update public.user_settings set goal_id = 'aibe', updated_at = now() where user_id = $1`, [u2]);
  await old.query(`update public.user_profiles set goal_id = 'llb', updated_at = now() where user_id = $1`, [u3]);
  await old.query(`update public.user_settings set goal_id = 'jud', updated_at = now() - interval '5 days' where user_id = $1`, [u3]);
  const snapshot = async () => ({
    p: (await old.query('select user_id, goal_id, email, updated_at from public.user_profiles order by user_id')).rows,
    s: (await old.query('select user_id, goal_id from public.user_settings order by user_id')).rows,
  });
  const orig = await snapshot();
  const pre = await results(old, 'pre-010-verify.sql');
  assert.deepStrictEqual([pre[10].v, pre[11].v, pre[12].v], [1, 1, 2], 'the pre-check predicts what will be archived: 1 profile goal, 1 settings goal, 2 e-mails');

  await old.exec(file(MIG, '010_learner_normalization.sql'));
  const arch = (await old.query('select table_name, column_name, user_id, original_value, new_value, reason from public.migration_archive_010 order by table_name, column_name, user_id')).rows;
  assert.strictEqual(arch.length, 4);
  const by = (t, c, u) => arch.find((a) => a.table_name === t && a.column_name === c && a.user_id === u);
  assert.deepStrictEqual([by('user_profiles', 'goal_id', u2).original_value, by('user_profiles', 'goal_id', u2).new_value], ['clat', 'aibe']);
  assert.deepStrictEqual([by('user_settings', 'goal_id', u3).original_value, by('user_settings', 'goal_id', u3).new_value], ['jud', 'llb']);
  assert.deepStrictEqual([by('user_profiles', 'email', u1).original_value, by('user_profiles', 'email', u1).new_value], [`${u1}@profile.example`, 'one@example.com']);
  assert.ok(arch.every((a) => a.reason && a.user_id), 'every row has a user id and a reason');
  const post = await results(old, 'post-010-verify.sql');
  for (const [k, r] of Object.entries(post)) if (r.severity === 'BLOCKER') assert.strictEqual(r.v, 0, `post-010 check ${k} (${r.name})`);
  assert.deepStrictEqual([post[20].v, post[21].v, post[22].v], [1, 1, 2]);

  // repeatable: the archive keeps the first originals and gets no duplicates
  await old.exec(file(MIG, '010_learner_normalization.sql'));
  assert.strictEqual((await old.query('select count(*)::int n from public.migration_archive_010')).rows[0].n, 4);
  // a learner edits u1's goal after the migration; rollback must keep that edit
  await old.query(`update public.user_profiles set goal_id = 'me' where user_id = $1`, [u1]);

  // the rollback statements are taken from the migration file
  const text = file(MIG, '010_learner_normalization.sql');
  const block = text.slice(text.indexOf('-- ---------------------------------------------------------------- ROLLBACK'));
  const stmts = block.split('\n').map((l) => l.replace(/^--\s?/, '')).join('\n').match(/(?:drop (?:trigger|function|table)|alter table|update public\.)[^;]*;/gi);
  assert.ok(stmts.length >= 14, `found ${stmts.length} rollback statements`);
  await old.exec(`begin; ${stmts.join('\n')} commit;`);
  const back = await snapshot();
  const strip = (x) => x.map(({ updated_at, ...r }) => r);
  const expected = strip(orig.p).map((r) => (r.user_id === u1 ? { ...r, goal_id: 'me' } : r));
  assert.deepStrictEqual(strip(back.p), expected, 'profiles are back to their original goal and e-mail; the later edit survives');
  assert.deepStrictEqual(back.s, orig.s.map((r) => (r.user_id === u1 ? { ...r, goal_id: 'me' } : r)), 'settings goals are back (u1 follows the learner\'s later edit made while the trigger was active)');
  const gone = (await old.query(`select count(*)::int n from information_schema.tables where table_schema='public' and table_name in ('auth_sessions','battle_questions','quiz_session_questions','exam_attempt_sections','exam_attempt_questions','league_season_tiers')`)).rows[0].n;
  assert.strictEqual(gone, 0, 'the six new tables are dropped');
  assert.strictEqual((await old.query('select count(*)::int n from public.migration_archive_010')).rows[0].n, 4, 'the archive is kept');
  assert.strictEqual((await old.query(`select count(*)::int n from pg_trigger where tgname in ('user_profiles_goal_sync','user_settings_goal_force','auth_accounts_email_mirror')`)).rows[0].n, 0);
  // and 010 can be applied once more after the rollback
  await old.exec(text);
  await old.close();
});

test('post-009 verification SQL: clean after item edits, and it notices a missing history row', async () => {
  await publishSeed();
  await A('post', '/admin/cms/questions', q('rem-v1', { subjectId: 'clat' }));
  const r = await results(pg, 'post-009-verify.sql');
  for (const [k, x] of Object.entries(r)) if (x.severity === 'BLOCKER') assert.strictEqual(x.v, 0, `post-009 check ${k} (${x.name})`);
  await pg.query('delete from public.cms_content_history where version = (select version from public.cms_content where id = 1)');
  assert.strictEqual((await results(pg, 'post-009-verify.sql'))[3].v, 1);
});

test('pre-009 verification SQL: clean on the bundled document, finds a bad document before the move', async () => {
  const old = await legacyDb();
  await old.query('insert into public.cms_content (id, data, version) values (1, $1::jsonb, 3)', [JSON.stringify(seed)]);
  const ok = await results(old, 'pre-009-verify.sql');
  for (const [k, x] of Object.entries(ok)) if (x.severity === 'BLOCKER') assert.strictEqual(x.v, 0, `pre-009 check ${k} (${x.name})`);
  assert.strictEqual(ok[21].v, seed.questions.length);
  const bad = JSON.parse(JSON.stringify(seed));
  bad.questions[0].answer = 99;
  bad.questions.push({ ...bad.questions[1] });
  bad.judgments[0].questionIds = ['nope'];
  await old.query('update public.cms_content set data = $1::jsonb', [JSON.stringify(bad)]);
  const r = await results(old, 'pre-009-verify.sql');
  assert.strictEqual(r[2].v, 1, 'duplicate id');
  assert.strictEqual(r[3].v >= 1, true, 'answer outside options');
  assert.strictEqual(r[4].v >= 1, true, 'unknown question reference');
  await old.close();
});
