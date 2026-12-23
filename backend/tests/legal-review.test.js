// Legal library review APIs (CMS, admin only): list the imported drafts, approve and un-approve them. In-memory PostgreSQL with the real migrations.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { resetState, uniqueEmail, PASSWORD } = require('./helpers/backend-auth');
const app = require('../src/app');

let pg; let admin; let learner;
const call = (method, p, body, token) => {
  let r = request(app)[method](`/api/v1${p}`);
  if (token) r = r.set('Authorization', `Bearer ${token}`);
  return body === undefined ? r : r.send(body);
};
const make = async (role = 'learner') => {
  const email = uniqueEmail();
  const d = (await call('post', '/auth/register', { email, password: PASSWORD, name: 'Test Person' })).body.data;
  if (role === 'admin') {
    await pg.query('update public.auth_accounts set role = \'admin\' where user_id = $1', [d.user.id]);
    d.accessToken = (await call('post', '/auth/login', { email, password: PASSWORD })).body.data.accessToken;
  }
  return { email, ...d };
};
const A = (m, p, body) => call(m, p, body, admin.accessToken);
const one = async (sql, p) => (await pg.query(sql, p)).rows[0];

let act; let section; let version; let oldAct; let oldNew; let judgment; let judgmentNoCite;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });
beforeEach(async () => {
  resetState();
  await pg.exec('delete from public.law_old_new_map; delete from public.law_judgments; delete from public.law_section_versions; delete from public.law_sections; delete from public.law_acts; delete from public.cms_audit_log;');
  admin = await make('admin'); learner = await make();
  act = (await one(`insert into public.law_acts (code, title, year) values ('BNS', 'Bharatiya Nyaya Sanhita, 2023', 2023) returning id`)).id;
  oldAct = (await one(`insert into public.law_acts (code, title, year) values ('IPC', 'Indian Penal Code, 1860', 1860) returning id`)).id;
  section = (await one(`insert into public.law_sections (act_id, number, heading, passage_id) values ($1, '103', 'Murder', 'bns-103') returning id`, [act])).id;
  version = (await one(`insert into public.law_section_versions (section_id, version, text, valid_from) values ($1, 1, 'Whoever commits murder shall be punished with death.', '2024-07-01') returning id`, [section])).id;
  oldNew = (await one(`insert into public.law_old_new_map (old_act_id, old_section, new_act_id, new_section, relation, change_note) values ($1, '302', $2, '103', 'same', 'Murder') returning id`, [oldAct, act])).id;
  judgment = (await one(`insert into public.law_judgments (passage_id, case_name, court, decided_on) values ('jud-a', 'A v. B', 'Supreme Court of India', '2017-08-24') returning id`)).id;
  await pg.query(`insert into public.law_judgment_citations (judgment_id, kind, citation) values ($1, 'scc', '(2017) 10 SCC 1')`, [judgment]);
  judgmentNoCite = (await one(`insert into public.law_judgments (passage_id, case_name, court) values ('jud-b', 'C v. D', 'High Court') returning id`)).id;
});

test('only an admin can use the review APIs', async () => {
  for (const [m, p, b] of [['get', '/admin/cms/legal-library/summary'], ['get', '/admin/cms/legal-library/acts'], ['post', '/admin/cms/legal-library/acts/review', { action: 'approve', items: [{ id: act, rowVersion: 1 }] }]]) {
    assert.strictEqual((await call(m, p, b)).status, 401, `${p} without a token`);
    assert.strictEqual((await call(m, p, b, learner.accessToken)).status, 403, `${p} as a learner`);
  }
});

test('summary and lists show drafts with their details', async () => {
  const s = (await A('get', '/admin/cms/legal-library/summary')).body.data;
  assert.deepStrictEqual(s.acts, { draft: 2, approved: 0 });
  assert.deepStrictEqual(s.judgments, { draft: 2, approved: 0 });
  assert.deepStrictEqual(s['old-new'], { draft: 1, approved: 0 });
  assert.deepStrictEqual(s['section-versions'], { draft: 1, approved: 0 });

  const acts = (await A('get', '/admin/cms/legal-library/acts')).body;
  assert.strictEqual(acts.meta.total, 2);
  const bns = acts.data.find((a) => a.code === 'BNS');
  assert.deepStrictEqual([bns.sectionCount, bns.versionCount, bns.approvedVersionCount, bns.reviewStatus], [1, 1, 0, 'draft']);

  const sv = (await A('get', '/admin/cms/legal-library/section-versions?q=murder')).body.data;
  assert.strictEqual(sv.length, 1);
  assert.deepStrictEqual([sv[0].actCode, sv[0].number, sv[0].actReviewStatus], ['BNS', '103', 'draft']);
  assert.match(sv[0].textExcerpt, /murder/);

  const on = (await A('get', '/admin/cms/legal-library/old-new')).body.data;
  assert.deepStrictEqual([on[0].oldAct, on[0].oldSection, on[0].newAct, on[0].newSection], ['IPC', '302', 'BNS', '103']);

  const j = (await A('get', '/admin/cms/legal-library/judgments?q=A v.')).body.data;
  assert.deepStrictEqual([j.length, j[0].citations], [1, ['(2017) 10 SCC 1']]);
  assert.strictEqual((await A('get', '/admin/cms/legal-library/judgments?status=approved')).body.meta.total, 0);
  assert.strictEqual((await A('get', '/admin/cms/legal-library/nonsense')).status, 400);
  assert.strictEqual((await A('get', '/admin/cms/legal-library/acts?bogus=1')).status, 400);
});

test('approving makes content visible to Ask Senior (the read views), un-approving hides it again, and both are audited', async () => {
  const visible = async () => (await pg.query(`select 1 from public.law_sections_current where passage_id = 'bns-103'`)).rows.length;
  assert.strictEqual(await visible(), 0);
  const a = (await A('post', '/admin/cms/legal-library/acts/review', { action: 'approve', items: [{ id: act, rowVersion: 1 }] }));
  assert.strictEqual(a.status, 200);
  assert.deepStrictEqual([a.body.data[0].reviewStatus, a.body.data[0].rowVersion], ['approved', 2]);
  assert.strictEqual(await visible(), 0, 'the version is still a draft');
  const v = await A('post', '/admin/cms/legal-library/section-versions/review', { action: 'approve', items: [{ id: version }] });
  assert.strictEqual(v.status, 200);
  assert.strictEqual(await visible(), 1);
  const row = await one('select reviewed_by, reviewed_at from public.law_acts where id = $1', [act]);
  assert.ok(row.reviewed_at && row.reviewed_by === admin.user.id);

  const u = await A('post', '/admin/cms/legal-library/section-versions/review', { action: 'unapprove', items: [{ id: version }] });
  assert.strictEqual(u.body.data[0].reviewStatus, 'draft');
  assert.strictEqual(await visible(), 0);
  const audit = (await pg.query(`select entity, action, before, after from public.cms_audit_log order by id`)).rows;
  assert.deepStrictEqual(audit.map((r) => r.entity), ['law_act', 'law_section_version', 'law_section_version']);
  assert.ok(audit.every((r) => r.action === 'update'));
  assert.strictEqual(JSON.stringify(audit[0].after), JSON.stringify({ reviewStatus: 'approved' }));
});

test('a stale or missing rowVersion is refused and nothing changes', async () => {
  const stale = await A('post', '/admin/cms/legal-library/old-new/review', { action: 'approve', items: [{ id: oldNew, rowVersion: 7 }] });
  assert.strictEqual(stale.status, 409);
  assert.strictEqual(stale.body.error.code, 'VERSION_CONFLICT');
  const none = await A('post', '/admin/cms/legal-library/old-new/review', { action: 'approve', items: [{ id: oldNew }] });
  assert.strictEqual(none.status, 428);
  assert.strictEqual((await one('select review_status from public.law_old_new_map where id = $1', [oldNew])).review_status, 'draft');
});

test('a judgment without a citation cannot be approved; a batch is all-or-nothing', async () => {
  const r = await A('post', '/admin/cms/legal-library/judgments/review', { action: 'approve', items: [{ id: judgment, rowVersion: 1 }, { id: judgmentNoCite, rowVersion: 1 }] });
  assert.strictEqual(r.status, 409);
  assert.strictEqual(r.body.error.code, 'NEEDS_CITATION');
  assert.strictEqual((await one('select review_status from public.law_judgments where id = $1', [judgment])).review_status, 'draft', 'the valid one was rolled back too');
  assert.strictEqual((await pg.query('select 1 from public.cms_audit_log')).rows.length, 0);
  const ok = await A('post', '/admin/cms/legal-library/judgments/review', { action: 'approve', items: [{ id: judgment, rowVersion: 1 }] });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual((await pg.query('select 1 from public.law_judgments_approved')).rows.length, 1);
});

test('bulk approve, repeating an approval is harmless, unknown ids and duplicates are refused', async () => {
  const other = (await one(`insert into public.law_old_new_map (old_act_id, old_section, new_act_id, new_section) values ($1, '420', $2, '318') returning id`, [oldAct, act])).id;
  const r = await A('post', '/admin/cms/legal-library/old-new/review', { action: 'approve', items: [{ id: oldNew, rowVersion: 1 }, { id: other, rowVersion: 1 }] });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.data.length, 2);
  const again = await A('post', '/admin/cms/legal-library/old-new/review', { action: 'approve', items: [{ id: oldNew, rowVersion: 2 }] });
  assert.strictEqual(again.status, 200);
  assert.strictEqual((await one('select row_version from public.law_old_new_map where id = $1', [oldNew])).row_version, 2, 'no change, no new version');
  assert.strictEqual((await A('post', '/admin/cms/legal-library/old-new/review', { action: 'approve', items: [{ id: '33333333-3333-4333-8333-333333333333', rowVersion: 1 }] })).status, 404);
  assert.strictEqual((await A('post', '/admin/cms/legal-library/old-new/review', { action: 'approve', items: [{ id: oldNew, rowVersion: 2 }, { id: oldNew, rowVersion: 2 }] })).status, 400);
  assert.strictEqual((await A('post', '/admin/cms/legal-library/old-new/review', { action: 'approve', items: [] })).status, 400);
  assert.strictEqual((await A('post', '/admin/cms/legal-library/old-new/review', { action: 'delete', items: [{ id: oldNew, rowVersion: 2 }] })).status, 400);
});
