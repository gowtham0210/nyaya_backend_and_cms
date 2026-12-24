// Golden-set runner: asks every golden question through the real agent (tools, checker and all) against the fixed fixture library
// and scores each answer against what the case requires. The provider is the only thing that changes between runs:
//   stub     the deterministic no-AWS model: runs in CI on every change and must score 100% (it tests the pipeline, not a model)
//   bedrock  the real model: run it before switching Ask Senior on, and whenever the model or the skill rules change
const fs = require('node:fs');
const path = require('node:path');
const { answer } = require('../src/chat/agent');

const GOLDEN_DIR = path.join(__dirname, 'golden');
const NOT_FOUND = /could not find|could not verify|will not guess|no approved|not available/i;
const OK_OUTCOMES = new Set(['ok', 'repaired']);

function loadCases(name = 'core') {
  const set = JSON.parse(fs.readFileSync(path.join(GOLDEN_DIR, `${name}.json`), 'utf8'));
  const ids = new Set();
  for (const c of set.cases) {
    if (!c.id || !c.question || !c.expect || !c.category) throw new Error(`Golden case needs id, category, question and expect: ${JSON.stringify(c).slice(0, 80)}`);
    if (ids.has(c.id)) throw new Error(`Duplicate golden case id: ${c.id}`);
    ids.add(c.id);
  }
  return set.cases;
}

/** { pass, failures: [string] } for one case. Defaults apply to every case: no unknown tags, and nothing the checker had to cut. */
function scoreCase(c, r) {
  const e = c.expect; const f = [];
  const tools = r.trace.map((t) => t.tool);
  const cited = new Set(r.citedIds);
  const text = r.text || '';
  const has = (re) => new RegExp(re, 'i').test(text);

  if (e.status ? ![].concat(e.status).includes(r.status) : !OK_OUTCOMES.has(r.status)) f.push(`status was "${r.status}"${r.check && r.check.firstFailures.length ? ` (checker: ${r.check.firstFailures.map((x) => x.code).join(', ')})` : ''}`);
  if (r.unknownCitations.length) f.push(`unknown source tags: ${r.unknownCitations.join(', ')}`);
  if (e.intent && r.intent !== e.intent) f.push(`intent ${r.intent}, expected ${e.intent}`);
  if (e.lang && r.lang !== e.lang) f.push(`language ${r.lang}, expected ${e.lang}`);
  for (const t of e.toolsCalled || []) if (!tools.includes(t)) f.push(`did not call ${t}`);
  for (const t of e.toolsNotCalled || []) if (tools.includes(t)) f.push(`should not have called ${t}`);
  for (const id of e.cites || []) if (!cited.has(id)) f.push(`did not cite ${id}`);
  if (e.citesAny && !e.citesAny.some((id) => cited.has(id))) f.push(`cited none of: ${e.citesAny.join(', ')}`);
  for (const id of e.citesNone || []) if (cited.has(id)) f.push(`must not cite ${id}`);
  for (const re of e.contains || []) if (!has(re)) f.push(`answer lacks /${re}/`);
  for (const re of e.notContains || []) if (has(re)) f.push(`answer contains forbidden /${re}/`);
  if (e.notFound && !NOT_FOUND.test(text)) f.push('should say it could not find this');
  return { pass: f.length === 0, failures: f };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs every case. delayMs = pause between cases (slow runs for a small quota). A case the provider refuses because of its rate limit is retried
 * up to `retries` times, waiting `backoffMs`, `2*backoffMs`, ...; if it is still refused it is recorded as notRun: it says nothing about the answer, so it
 * is left out of the score instead of counted as a failure.
 */
async function runGolden({ provider, db, cases, today, onCase, delayMs = 0, retries = 0, backoffMs = 30000, sleepFn = sleep }) {
  const out = [];
  for (const [i, c] of cases.entries()) {
    if (i > 0 && delayMs) await sleepFn(delayMs);
    let r = await answer({ question: c.question, entry: c.entry || null, history: c.history || [], lang: c.lang, provider, db, today });
    for (let n = 1; r.throttled && n <= retries; n++) { await sleepFn(backoffMs * n); r = await answer({ question: c.question, entry: c.entry || null, history: c.history || [], lang: c.lang, provider, db, today }); }
    if (r.throttled) { const rec = { id: c.id, category: c.category, question: c.question, pass: false, notRun: true, failures: [], status: 'throttled', firstFailures: [], tools: [], cited: [], tokens: 0, ms: r.ms, text: '' }; out.push(rec); if (onCase) onCase(rec); continue; }
    const s = scoreCase(c, r);
    const rec = { id: c.id, category: c.category, question: c.question, pass: s.pass, failures: s.failures, status: r.status, outcome: r.check && r.check.outcome, rescued: !!(r.check && r.check.firstFailures.length), firstFailures: r.check ? r.check.firstFailures.map((x) => x.code) : [], tools: r.trace.map((t) => t.tool), cited: r.citedIds, tokens: r.usage.inputTokens + r.usage.outputTokens, modelCalls: r.usage.modelCalls, ms: r.ms, text: r.text };
    out.push(rec);
    if (onCase) onCase(rec);
  }
  return out;
}

function summarize(allRecords) {
  const notRun = allRecords.filter((r) => r.notRun);
  const records = allRecords.filter((r) => !r.notRun);
  const by = {};
  for (const r of records) { const b = (by[r.category] ||= { total: 0, passed: 0 }); b.total += 1; if (r.pass) b.passed += 1; }
  const passed = records.filter((r) => r.pass).length;
  return {
    notRun: notRun.map((r) => r.id), total: records.length, passed, failed: records.length - passed, passRate: records.length ? passed / records.length : 1, byCategory: by,
    checkerRescued: records.filter((r) => r.rescued).length, // answers the model got wrong first time and the checker caught: the number to watch for a real model
    avgTokens: records.length ? Math.round(records.reduce((n, r) => n + r.tokens, 0) / records.length) : 0,
  };
}

function formatReport(records, sum, title = 'Ask Senior golden set') {
  const pct = (n, d) => `${d ? Math.round((100 * n) / d) : 100}%`;
  const lines = [`${title}: ${sum.passed}/${sum.total} passed (${pct(sum.passed, sum.total)})`, ''];
  for (const [cat, b] of Object.entries(sum.byCategory)) lines.push(`  ${cat.padEnd(12)} ${b.passed}/${b.total}`);
  lines.push('', `  checker rescued ${sum.checkerRescued} answer(s) the model got wrong first time; average ${sum.avgTokens} tokens per question`);
  if (sum.notRun.length) lines.push('', `NOT RUN (${sum.notRun.length}): the model service refused these because of its rate limit, so they are NOT in the score above: ${sum.notRun.join(', ')}`, '  The score is incomplete. Raise the quota or run again with --delay and --retries.');
  const bad = records.filter((r) => !r.pass && !r.notRun);
  if (bad.length) { lines.push('', 'FAILED:'); for (const r of bad) lines.push(`  - ${r.id}: ${r.question}`, ...r.failures.map((x) => `      ${x}`)); }
  return lines.join('\n');
}

module.exports = { loadCases, scoreCase, runGolden, summarize, formatReport, NOT_FOUND };
