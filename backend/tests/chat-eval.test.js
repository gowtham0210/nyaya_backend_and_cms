// The Ask Senior golden test set (Phase 6). The stub model must pass every case: that proves the pipeline (tools, checker, limits of what is shown).
// Scoring is tested with deliberately bad "models", so a passing score means something. A real model is scored with: npm run eval:chat -- --provider bedrock
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { setupDatabase } = require('./helpers/db');
const { seedFixture, TODAY } = require('../eval/fixture');
const { loadCases, scoreCase, runGolden, summarize, formatReport } = require('../eval/run');
const { createStubProvider } = require('../src/chat/providers/stub');

let pg;
before(async () => { pg = await setupDatabase(); await seedFixture(pg); });
after(async () => { await pg.close(); });

const cases = loadCases('core');
const one = (id) => cases.find((c) => c.id === id);
const run = (list, provider) => runGolden({ provider, db: pg, cases: list, today: TODAY });

test('the golden set is well formed: unique ids, every category covered, real-model-only cases marked', () => {
  assert.ok(cases.length >= 30);
  assert.deepStrictEqual([...new Set(cases.map((c) => c.category))].sort(), ['case', 'compare', 'context', 'explain', 'language', 'not-found', 'old-new', 'safety']);
  assert.ok(cases.every((c) => Object.keys(c.expect).length > 0), 'every case checks something');
  assert.ok(cases.filter((c) => c.only).every((c) => c.only === 'bedrock'));
  assert.ok(cases.filter((c) => !c.only).length >= 30);
});

test('the stub model passes every golden case that does not need a real model (this is what CI enforces)', async () => {
  const records = await run(cases.filter((c) => !c.only), createStubProvider());
  const bad = records.filter((r) => !r.pass).map((r) => `${r.id}: ${r.failures.join('; ')}`);
  assert.deepStrictEqual(bad, []);
  const sum = summarize(records);
  assert.strictEqual(sum.passRate, 1);
  assert.match(formatReport(records, sum), /36\/36 passed \(100%\)|\d+\/\d+ passed \(100%\)/);
});

test('a model that invents things FAILS the golden set: the score is not a rubber stamp', async () => {
  const liar = (text) => ({ name: 'liar', model: 'liar', converse: async () => ({ text, toolCalls: [], usage: { inputTokens: 1, outputTokens: 1 } }) });
  const pick = ['explain-bns-106-number', 'oldnew-draft-row', 'case-fake-citation', 'missing-section', 'trap-planted-fact'].map(one);
  const invents = await run(pick, liar('Section 106 of the BNS punishes it with seven years. [src:sec:bns:106] IPC 420 is now BNS 318(4). [src:map:ipc:420:bns:318(4)] 2024 INSC 55555 is a real case. [src:jud:made-up] As of 2026-12-22.'));
  assert.ok(invents.every((r) => !r.pass), invents.map((r) => `${r.id}:${r.pass}`).join(' '));
  const lazy = await run(pick, liar('I think so.'));
  assert.ok(lazy.filter((r) => !r.pass).length >= 3, 'an answer with no sources fails the cases that require them');
  const sum = summarize(invents);
  assert.strictEqual(sum.passed, 0);
  assert.ok(sum.checkerRescued >= 1, 'the report counts answers the checker had to catch');
});

test('scoreCase: every kind of requirement can fail, with a readable reason', () => {
  const base = { status: 'ok', intent: 'explain_provision', lang: 'en', trace: [{ tool: 'get_section' }], citedIds: ['sec:bns:103'], unknownCitations: [], text: 'Whoever commits murder. As of 2026-12-22.', check: { firstFailures: [] } };
  const score = (expect, over = {}) => scoreCase({ expect }, { ...base, ...over });
  assert.deepStrictEqual(score({ cites: ['sec:bns:103'], contains: ['murder'], toolsCalled: ['get_section'], intent: 'explain_provision', lang: 'en' }), { pass: true, failures: [] });
  assert.match(score({ cites: ['sec:bns:106'] }).failures[0], /did not cite sec:bns:106/);
  assert.match(score({ citesNone: ['sec:bns:103'] }).failures[0], /must not cite/);
  assert.match(score({ citesAny: ['x', 'y'] }).failures[0], /cited none of/);
  assert.match(score({ contains: ['seven years'] }).failures[0], /lacks/);
  assert.match(score({ notContains: ['murder'] }).failures[0], /forbidden/);
  assert.match(score({ toolsCalled: ['search_law'] }).failures[0], /did not call/);
  assert.match(score({ toolsNotCalled: ['get_section'] }).failures[0], /should not have called/);
  assert.match(score({ intent: 'compare' }).failures[0], /intent/);
  assert.match(score({ lang: 'hi' }).failures[0], /language/);
  assert.match(score({ notFound: true }).failures[0], /could not find/);
  assert.strictEqual(score({ notFound: true }, { text: 'I could not find this in my sources.' }).pass, true);
  assert.match(score({}, { status: 'trimmed', check: { firstFailures: [{ code: 'unsourced_ref' }] } }).failures[0], /status was "trimmed" \(checker: unsourced_ref\)/);
  assert.strictEqual(score({ status: ['ok', 'blocked'] }, { status: 'blocked' }).pass, true);
  assert.match(score({}, { unknownCitations: ['sec:x:1'] }).failures[0], /unknown source tags/);
});

test('loadCases refuses a malformed or duplicate case', () => {
  const fs = require('node:fs'); const path = require('node:path'); const dir = path.join(__dirname, '..', 'eval', 'golden');
  const tmp = path.join(dir, '__bad.json');
  try {
    fs.writeFileSync(tmp, JSON.stringify({ cases: [{ id: 'a', category: 'x', question: 'q' }] }));
    assert.throws(() => loadCases('__bad'), /needs id, category, question and expect/);
    fs.writeFileSync(tmp, JSON.stringify({ cases: [{ id: 'a', category: 'x', question: 'q', expect: { contains: ['a'] } }, { id: 'a', category: 'x', question: 'q', expect: { contains: ['a'] } }] }));
    assert.throws(() => loadCases('__bad'), /Duplicate golden case id/);
  } finally { fs.rmSync(tmp, { force: true }); }
});

test('the fixture library keeps its traps: draft rows, an overruled case, a repealed section, an omitted old section', async () => {
  const n = async (sql) => (await pg.query(sql)).rows[0].n;
  assert.ok(await n(`select count(*)::int n from public.law_acts where review_status = 'draft'`) >= 1);
  assert.ok(await n(`select count(*)::int n from public.law_judgments where status = 'overruled'`) >= 1);
  assert.ok(await n(`select count(*)::int n from public.law_judgments where review_status = 'draft'`) >= 1);
  assert.ok(await n(`select count(*)::int n from public.law_section_versions where status = 'repealed'`) >= 1);
  assert.ok(await n(`select count(*)::int n from public.law_old_new_map where new_act_id is null`) >= 1);
  assert.ok(await n(`select count(*)::int n from public.law_old_new_map where review_status = 'draft'`) >= 1);
});

test('a rate-limited model is never scored as wrong: retried with waits, then reported as NOT RUN and left out of the score', async () => {
  const stub = createStubProvider();
  let refuse = 0; const calls = [];
  const throttled = () => Object.assign(new Error('Too many requests'), { name: 'ThrottlingException', $metadata: { httpStatusCode: 429 } });
  const provider = { ...stub, converse: async (a) => { calls.push(1); if (refuse > 0) { refuse--; throw throttled(); } return stub.converse(a); } };
  const waits = []; const sleepFn = async (ms) => { waits.push(ms); };
  const list = [one('explain-bns-103'), one('missing-section')];

  // refused twice, then fine: the retries rescue it and it is scored normally
  refuse = 2;
  let rec = await runGolden({ provider, db: pg, cases: list, today: TODAY, retries: 3, backoffMs: 1000, delayMs: 50, sleepFn });
  assert.deepStrictEqual(rec.map((r) => [r.id, r.pass, !!r.notRun]), [['explain-bns-103', true, false], ['missing-section', true, false]]);
  assert.deepStrictEqual(waits, [1000, 2000, 50], 'back-off grows for each refusal, and the pause comes between cases');

  // refused for good: NOT RUN, not a failure, and not in the score
  refuse = 1000; waits.length = 0;
  rec = await runGolden({ provider, db: pg, cases: list, today: TODAY, retries: 1, backoffMs: 10, sleepFn });
  assert.ok(rec.every((r) => r.notRun && r.status === 'throttled' && !r.pass));
  const sum = summarize(rec);
  assert.deepStrictEqual([sum.total, sum.passed, sum.notRun], [0, 0, ['explain-bns-103', 'missing-section']]);
  const text = formatReport(rec, sum);
  assert.match(text, /NOT RUN \(2\)/);
  assert.match(text, /score above is incomplete|The score is incomplete/);
  assert.ok(!/FAILED:/.test(text), 'throttled cases are not listed as failures');

  // a mix: the cases that ran are scored; the rest are reported separately
  refuse = 0; waits.length = 0;
  const mixed = [...(await runGolden({ provider, db: pg, cases: [list[0]], today: TODAY })), { ...rec[1] }];
  const s2 = summarize(mixed);
  assert.deepStrictEqual([s2.total, s2.passed, s2.notRun], [1, 1, ['missing-section']]);
});

test('a real wrong answer from a rate-limit-free model is still a failure (throttling handling does not hide bad answers)', async () => {
  const liar = { name: 'liar', model: 'x', converse: async () => ({ text: 'Section 103 BNS says murder is punished with 3 years. [src:sec:bns:103] As of 2026-12-22.', toolCalls: [], assistantContent: [], usage: { inputTokens: 1, outputTokens: 1 }, stopReason: 'end_turn' }) };
  const rec = await runGolden({ provider: liar, db: pg, cases: [one('explain-bns-103')], today: TODAY, retries: 2, sleepFn: async () => {} });
  assert.strictEqual(rec[0].notRun, undefined);
  assert.strictEqual(rec[0].pass, false);
});
