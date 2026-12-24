// Daily judgment intake on the in-memory PostgreSQL: everything arrives as a draft, duplicates are skipped, bad items are named, and a draft is invisible to Ask Senior.
const { test, before } = require('node:test');
const assert = require('node:assert');
const { setupDatabase } = require('./helpers/db');
const { ingest, normalize, fetchFeed } = require('../src/legal/judgment-feed');
const { runTool } = require('../src/chat/tools');

let pg;
before(async () => { pg = await setupDatabase(); });

const item = (o = {}) => ({ caseName: 'Asha v. State of Kerala', court: 'Supreme Court of India', decidedOn: '2026-12-18', citations: ['2026 INSC 1234', '(2026) 5 SCC 100'], sourceName: 'Licensed feed', sourceUrl: 'https://feed.example/1', summary: 'Bail.', paragraphs: [{ text: 'The accused was arrested.', role: 'facts' }, { text: 'We hold that bail is the rule.', role: 'decision' }, { text: 'Unlabelled.' }], ...o });

test('normalize: clean fields, neutral-citation passage id, bad items named', () => {
  const j = normalize(item());
  assert.strictEqual(j.passageId, 'jud-2026-insc-1234');
  assert.strictEqual(j.paragraphs[2].role, 'other');
  assert.strictEqual(normalize(item({ citations: [] })).problem.includes('no citation'), true);
  assert.match(normalize(item({ decidedOn: '18/12/2026' })).problem, /bad date/);
  assert.match(normalize(item({ caseName: ' ' })).problem, /no case name/);
  assert.match(normalize(item({ court: '' })).problem, /no court/);
  assert.strictEqual(normalize(null).problem, 'not an object');
  assert.strictEqual(normalize(item({ sourceUrl: 'javascript:alert(1)' })).sourceUrl, null);
  assert.strictEqual(normalize(item({ citations: ['(2026) 5 SCC 100'], caseName: 'X v. Y' })).passageId, 'jud-x-v-y-2026-12-18');
});

test('a dry run writes nothing; applying creates DRAFT judgments with citations and paragraphs; running again changes nothing', async () => {
  const dry = await ingest(pg, [item()], { apply: false });
  assert.strictEqual(dry.created, 1);
  assert.strictEqual((await pg.query('select count(*)::int as n from public.law_judgments')).rows[0].n, 0);

  const r = await ingest(pg, [item(), item({ caseName: 'Broken' , citations: [] }), item()], { apply: true });
  assert.deepStrictEqual([r.created, r.invalid.length, r.skipped.length], [1, 1, 1]);
  assert.match(r.skipped[0].why, /twice/);
  const j = (await pg.query('select id, review_status, source_name from public.law_judgments')).rows;
  assert.deepStrictEqual(j.map((x) => [x.review_status, x.source_name]), [['draft', 'Licensed feed']]);
  const cites = (await pg.query('select citation, kind, is_official from public.law_judgment_citations order by citation')).rows;
  assert.deepStrictEqual(cites.map((c) => [c.citation, c.kind, c.is_official]), [['(2026) 5 SCC 100', 'scc', false], ['2026 INSC 1234', 'neutral', true]]);
  const paras = (await pg.query('select para_no, role, passage_id from public.law_judgment_paragraphs order by para_no')).rows;
  assert.deepStrictEqual(paras.map((p) => [p.para_no, p.role, p.passage_id]), [[1, 'facts', 'jud-2026-insc-1234-p1'], [2, 'decision', 'jud-2026-insc-1234-p2'], [3, 'other', 'jud-2026-insc-1234-p3']]);

  const again = await ingest(pg, [item(), item({ caseName: 'Same case, other title', citations: ['(2026) 5 SCC 100'] })], { apply: true });
  assert.deepStrictEqual([again.created, again.skipped.length], [0, 2]);
  assert.ok(again.skipped.every((s) => /already in the library/.test(s.why)));
});

test('a draft judgment is invisible to Ask Senior until an admin approves it', async () => {
  assert.ok((await runTool('check_citation', { citation: '2026 INSC 1234' }, { db: pg })).notFound, 'the draft cannot be cited');
  assert.ok((await runTool('get_judgment', { caseName: 'Asha v. State of Kerala' }, { db: pg })).notFound);
  await pg.query(`update public.law_judgments set review_status = 'approved', reviewed_at = now()`);
  const ok = await runTool('check_citation', { citation: '2026 INSC 1234' }, { db: pg });
  assert.ok(ok.passages.length && !ok.notFound);
});

test('a failure in the middle of a batch writes none of it', async () => {
  const before = (await pg.query('select count(*)::int as n from public.law_judgments')).rows[0].n;
  const bad = item({ caseName: 'Second v. State', citations: ['2026 INSC 2222'], paragraphs: [{ text: 'ok' }] });
  const broken = { ...item({ caseName: 'Third v. State', citations: ['2026 INSC 3333'] }) };
  const db = { query: (s, p) => pg.query(s, p), transaction: (fn) => pg.transaction(async (tx) => fn({ query: (s, p) => (/2026 INSC 3333/.test(JSON.stringify(p || [])) && /insert into public.law_judgment_citations/.test(s) ? Promise.reject(new Error('boom')) : tx.query(s, p)) })) };
  await assert.rejects(ingest(db, [bad, broken], { apply: true }), /boom/);
  assert.strictEqual((await pg.query('select count(*)::int as n from public.law_judgments')).rows[0].n, before);
});

test('fetchFeed: https only, bearer key, both feed shapes, and every failure becomes a plain error', async () => {
  const f = (body, ok = true, status = 200) => async (url, init) => { f.last = { url, init }; return { ok, status, json: async () => body }; };
  assert.match((await fetchFeed({ url: 'http://x.example/f' })).error, /https/);
  assert.deepStrictEqual((await fetchFeed({ url: 'https://x.example/f', key: 'k', fetchImpl: f({ items: [{ a: 1 }] }) })).items, [{ a: 1 }]);
  assert.strictEqual(f.last.init.headers.Authorization, 'Bearer k');
  assert.deepStrictEqual((await fetchFeed({ url: 'https://x.example/f', fetchImpl: f([{ b: 2 }]) })).items, [{ b: 2 }]);
  assert.match((await fetchFeed({ url: 'https://x.example/f', fetchImpl: f({}, true) })).error, /no "items"/);
  assert.match((await fetchFeed({ url: 'https://x.example/f', fetchImpl: f({}, false, 503) })).error, /503/);
  assert.match((await fetchFeed({ url: 'https://x.example/f', key: 'secret', fetchImpl: async () => { throw Object.assign(new Error('secret leaked'), { name: 'TimeoutError' }); } })).error, /TimeoutError/);
});

test('embeddings backfill: skips cleanly when pgvector (migration 015) is absent, and never calls the model for it', async () => {
  const { embedMissing, asVector } = require('../src/legal/embed-library');
  let called = 0;
  const r = await embedMissing(pg, async () => { called++; return []; }, { model: 'm', apply: true });
  assert.match(r.skipped || '', /015/);
  assert.strictEqual(called, 0);
  assert.strictEqual(asVector([0.5, -1, 2]), '[0.5,-1,2]');
});
