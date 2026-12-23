const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { setupDatabase } = require('./helpers/db');
const { importFromCms, parseRef, citationKind, isoDate } = require('../src/legal/import-cms');
const db = require('../src/config/database');
const seed = require('../src/data/seed/cms-content.json');

let pg;
const q = (sql, p) => pg.query(sql, p);
const n = async (sql) => (await q(sql)).rows[0].n;

before(async () => {
  pg = await setupDatabase();
  let pos = 0;
  for (const a of seed.acts) {
    await q('insert into public.cms_acts (id, position, code, title, year, replaces, kind) values ($1,$2,$3,$4,$5,$6,$7)', [a.id, pos++, a.code, a.title, a.year, a.replaces, a.kind]);
    let sp = 0;
    for (const s of a.sections) await q('insert into public.cms_act_sections (act_id, id, position, number, title, plain, part, text, old_ref) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [a.id, s.id, sp++, s.number, s.title, s.plain, s.part, s.text, s.oldRef]);
  }
  pos = 0;
  for (const o of seed.oldNew) await q('insert into public.cms_old_new (position, old_ref, new_ref, topic, change) values ($1,$2,$3,$4,$5)', [pos++, o.oldRef, o.newRef, o.topic, o.change]);
  pos = 0;
  for (const j of seed.judgments) await q('insert into public.cms_judgments (id, position, title, court, date, citation, summary) values ($1,$2,$3,$4,$5,$6,$7)', [j.id, pos++, j.title, j.court, j.date, j.citation, j.summary]);
});
after(async () => { await pg.close(); });

test('parseRef reads single sections and refuses ranges and unknown laws', () => {
  assert.deepStrictEqual(parseRef('IPC 302', 'old'), { act: 'IPC', section: '302' });
  assert.deepStrictEqual(parseRef('Evidence Act 65B', 'old'), { act: 'IEA', section: '65B' });
  assert.deepStrictEqual(parseRef('BNS 106(1)', 'new'), { act: 'BNS', section: '106(1)' });
  assert.match(parseRef('IPC 299-300', 'old').problem, /range/);
  assert.match(parseRef('BNS 63-64', 'new').problem, /range/);
  assert.match(parseRef('XYZ 1', 'old').problem, /unknown/);
  assert.match(parseRef('IPC 1', 'new').problem, /unknown/);
});

test('citation kind and date parsing', () => {
  assert.strictEqual(citationKind('2024 INSC 123'), 'neutral');
  assert.strictEqual(citationKind('(2017) 10 SCC 1'), 'scc');
  assert.strictEqual(citationKind('[1978] 2 SCR 621'), 'scr');
  assert.strictEqual(citationKind('AIR 1973 SC 1461'), 'air');
  assert.strictEqual(isoDate('24 Aug 2017'), '2017-08-24');
  assert.strictEqual(isoDate('not a date'), null);
});

test('dry run reports the plan and writes nothing', async () => {
  const r = await importFromCms(db, { apply: false });
  assert.strictEqual(r.status, 'dry-run');
  assert.strictEqual(r.summary.acts, 7);
  assert.strictEqual(r.summary.sections, 72);
  assert.strictEqual(r.summary.judgments, 6);
  assert.strictEqual(r.skipped.ranges.length, 3, 'IPC 299-300, 376 and 498A are ranges');
  assert.strictEqual(r.summary.oldNew, 17);
  assert.strictEqual(await n('select count(*)::int n from public.law_acts'), 0);
});

test('apply imports drafts: old acts, exact text only, citations, and never the plain summary as statute text', async () => {
  const r = await importFromCms(db, { apply: true });
  assert.strictEqual(r.status, 'imported');
  assert.strictEqual(await n('select count(*)::int n from public.law_acts'), 10, '7 CMS acts + IPC, CrPC, IEA');
  assert.strictEqual(await n(`select count(*)::int n from public.law_acts where review_status <> 'draft'`), 0);
  assert.strictEqual(await n('select count(*)::int n from public.law_sections'), 72);
  // BNS 3(5)'s passage id and the IPC -> BNS link
  assert.strictEqual(await n(`select count(*)::int n from public.law_sections where passage_id = 'bns-3-5'`), 1);
  assert.strictEqual(await n(`select count(*)::int n from public.law_acts i join public.law_acts b on b.id = i.replaced_by_id where i.code = 'IPC' and b.code = 'BNS' and i.repealed_on = '2024-07-01'`), 1);
  // Only sections that have real statute text get a version (COI 2 + BNS 1 in the seed); plain summaries never do.
  const withText = seed.acts.filter((a) => ['COI', 'BNS', 'BNSS', 'BSA'].includes(a.code)).flatMap((a) => a.sections).filter((s) => s.text).length;
  assert.strictEqual(await n('select count(*)::int n from public.law_section_versions'), withText);
  assert.strictEqual(await n('select count(*)::int n from public.law_section_parts'), withText);
  assert.strictEqual(await n(`select count(*)::int n from public.law_section_versions v join public.law_sections s on s.id = v.section_id where v.text = '' `), 0);
  // old-to-new: IPC 302 -> BNS 103 exists as a draft; a range pair does not
  assert.strictEqual(await n(`select count(*)::int n from public.law_old_new_map m join public.law_acts o on o.id = m.old_act_id join public.law_acts nw on nw.id = m.new_act_id where o.code = 'IPC' and m.old_section = '302' and nw.code = 'BNS' and m.new_section = '103' and m.review_status = 'draft'`), 1);
  assert.strictEqual(await n(`select count(*)::int n from public.law_old_new_map where old_section like '%-%'`), 0);
  // judgments and citation lookup by a differently printed form
  assert.strictEqual(await n('select count(*)::int n from public.law_judgments'), 6);
  assert.strictEqual(await n(`select count(*)::int n from public.law_judgment_citations where citation_norm = '201710scc1'`), 1);
  assert.strictEqual(await n(`select count(*)::int n from public.law_judgments where decided_on = '2017-08-24' and passage_id = 'jud-puttaswamy'`), 1);
  // nothing is served: the read views show approved content only
  assert.strictEqual(await n('select count(*)::int n from public.law_sections_current'), 0);
  assert.strictEqual(await n('select count(*)::int n from public.law_judgments_approved'), 0);
});

test('running it again is safe; approved rows are never changed, drafts are refreshed', async () => {
  await q(`update public.law_acts set review_status = 'approved', reviewed_at = now() where code = 'BNS'`);
  await q(`update public.law_acts set title = 'BNS (approved title)' where code = 'BNS'`);
  await q(`update public.cms_acts set title = 'Renamed in the CMS' where code in ('BNS', 'RTI')`);
  const before = await n('select count(*)::int n from public.law_sections');
  const r = await importFromCms(db, { apply: true });
  assert.strictEqual(r.done.acts + r.done.sections + r.done.oldNew + r.done.judgments + r.done.citations + r.done.versions, 0, 'nothing new to create');
  assert.ok(r.done.approvedUntouched >= 1);
  assert.strictEqual(await n('select count(*)::int n from public.law_sections'), before);
  assert.strictEqual((await q(`select title from public.law_acts where code = 'BNS'`)).rows[0].title, 'BNS (approved title)');
  assert.strictEqual((await q(`select title from public.law_acts where code = 'RTI'`)).rows[0].title, 'Renamed in the CMS');
});

test('an empty CMS reports no-source instead of importing nothing silently', async () => {
  const empty = { query: async () => ({ rows: [] }), transaction: async () => {} };
  const r = await importFromCms(empty, { apply: true });
  assert.strictEqual(r.status, 'no-source');
});
