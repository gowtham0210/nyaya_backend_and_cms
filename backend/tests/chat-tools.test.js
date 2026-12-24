// Ask Senior tools (Phase 2) on the in-memory PostgreSQL with the real migrations: only approved content, versions by date, exact lookups,
// overruled warnings, held-vs-argument paragraphs, mapping rows, and the learner's own data only. No model is involved.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { setupDatabase } = require('./helpers/db');
const { runTool, renderForModel, toolSpecs, toolNames } = require('../src/chat/tools');
const { fuse } = require('../src/chat/tools/sections');
const { parseRefs, splitSub, canonicalAct } = require('../src/chat/tools/lookup');
const ids = require('../src/chat/ids');

let pg;
const q = (sql, p) => pg.query(sql, p);
const one = async (sql, p) => (await q(sql, p)).rows[0];
const ctx = {};
const run = (name, input, c = ctx) => runTool(name, input, c);

const act = async (code, title, { state = null, status = 'approved' } = {}) => (await one(
  `insert into public.law_acts (code, title, jurisdiction, state, review_status, reviewed_at) values ($1, $2, $3, $4, $5, case when $5 = 'approved' then now() end) returning id`,
  [code, title, state ? 'state' : 'central', state, status])).id;
const section = async (actId, number, heading, passage) => (await one('insert into public.law_sections (act_id, number, heading, passage_id) values ($1,$2,$3,$4) returning id', [actId, number, heading, passage])).id;
const version = async (sectionId, n, text, from, to = null, { status = 'in_force', review = 'approved', parts = [] } = {}) => {
  const v = (await one(
    `insert into public.law_section_versions (section_id, version, text, valid_from, valid_to, status, review_status, reviewed_at) values ($1,$2,$3,$4,$5,$6,$7, case when $7 = 'approved' then now() end) returning id`,
    [sectionId, n, text, from, to, status, review])).id;
  for (const [label, t, i] of parts) await q('insert into public.law_section_parts (version_id, label, position, text, passage_id) values ($1,$2,$3,$4,$5)', [v, label, i, t, `p-${v}-${i}`]);
  return v;
};
const mapping = (oa, os, na, ns, relation, note, review = 'approved') => q(
  `insert into public.law_old_new_map (old_act_id, old_section, new_act_id, new_section, relation, change_note, review_status, reviewed_at) values ($1,$2,$3,$4,$5,$6,$7, case when $7 = 'approved' then now() end)`, [oa, os, na, ns, relation, note, review]);
const judgment = async (key, name, court, date, summary, cites, { status = 'good_law', review = 'approved' } = {}) => {
  const j = (await one(
    `insert into public.law_judgments (passage_id, case_name, court, decided_on, summary, status, review_status, reviewed_at) values ($1,$2,$3,$4,$5,$6,$7, case when $7 = 'approved' then now() end) returning id`,
    [`jud-${key}`, name, court, date, summary, status, review])).id;
  for (const [kind, c, official] of cites) await q('insert into public.law_judgment_citations (judgment_id, kind, citation, is_official) values ($1,$2,$3,$4)', [j, kind, c, !!official]);
  return j;
};
const para = (j, key, n, role, text) => q('insert into public.law_judgment_paragraphs (judgment_id, para_no, role, text, passage_id) values ($1,$2,$3,$4,$5)', [j, n, role, text, `jud-${key}-p${n}`]);

let userA; let userB;
before(async () => {
  pg = await setupDatabase();
  const bns = await act('BNS', 'Bharatiya Nyaya Sanhita, 2023'); const ipc = await act('IPC', 'Indian Penal Code, 1860'); const coi = await act('COI', 'Constitution of India');
  await act('DRAFTACT', 'Not reviewed yet', { status: 'draft' });
  const murder = await section(bns, '103', 'Murder', 'bns-103');
  await version(murder, 1, 'OLD WORDING: whoever commits murder shall be punished with death.', '2024-07-01', '2025-01-01', { status: 'amended' });
  await version(murder, 2, 'Whoever commits murder shall be punished with death or imprisonment for life, and shall also be liable to fine.', '2025-01-01', null, {
    parts: [['(1)', 'Whoever commits murder shall be punished with death or imprisonment for life.', 0], ['(2)', 'Where a group of five or more persons commits murder on a ground such as race or caste, each member shall be punished.', 1]] });
  await section(bns, '106', 'Death by negligence', 'bns-106'); // exists, but no exact text yet
  const hidden = await section(bns, '110', 'Draft only', 'bns-110'); await version(hidden, 1, 'unapproved wording secretword', '2024-07-01', null, { review: 'draft' });
  const ipc302 = await section(ipc, '302', 'Punishment for murder', 'ipc-302');
  await version(ipc302, 1, 'Whoever commits murder shall be punished with death, or imprisonment for life, and shall also be liable to fine.', '1860-10-06', '2024-07-01', { status: 'repealed' });
  const a21 = await section(coi, '21', 'Protection of life and personal liberty', 'coi-21');
  await version(a21, 1, 'No person shall be deprived of his life or personal liberty except according to procedure established by law.', '1950-01-26');
  const tn = await act('RENT', 'Rent Act', { state: 'Tamil Nadu' }); const kl = await act('RENT', 'Rent Act', { state: 'Kerala' });
  await version(await section(tn, '5', 'Fair rent', 'rent-tn-5'), 1, 'In Tamil Nadu the fair rent is fixed by the Controller.', '2000-01-01');
  await version(await section(kl, '5', 'Fair rent', 'rent-kl-5'), 1, 'In Kerala the fair rent is fixed by the Rent Control Court.', '2000-01-01');

  await mapping(ipc, '302', bns, '103', 'same', 'Murder: same core; adds group murder in 103(2).');
  await mapping(ipc, '304A', bns, '106(1)', 'changed', 'Death by negligence: lower cap for medical practitioners.');
  await mapping(ipc, '309', null, null, 'omitted', 'Attempt to suicide: omitted.');
  await mapping(ipc, '420', bns, '318(4)', 'changed', 'DRAFT ROW', 'draft');

  const put = await judgment('puttaswamy', 'K.S. Puttaswamy (Retd.) v. Union of India', 'Supreme Court of India', '2017-08-24', 'A nine-judge Bench held that privacy is a fundamental right.', [['neutral', '2017 INSC 999', true], ['scc', '(2017) 10 SCC 1']]);
  await para(put, 'puttaswamy', 1, 'facts', 'Aadhaar was challenged and the question of privacy was referred to nine judges.');
  await para(put, 'puttaswamy', 10, 'argument', 'The petitioners argued that privacy is a fundamental right and the State argued otherwise.');
  await para(put, 'puttaswamy', 45, 'reasoning', 'Privacy is an intrinsic part of the right to life and personal liberty under Article 21.');
  await para(put, 'puttaswamy', 300, 'decision', 'We hold that the right to privacy is a constitutionally protected fundamental right.');
  const mps = await judgment('mpsharma', 'M.P. Sharma v. Satish Chandra', 'Supreme Court of India', '1954-03-15', 'Search and seizure did not violate any right of privacy. Mentions privacy only briefly.', [['air', 'AIR 1954 SC 300', true]], { status: 'overruled' });
  await q(`insert into public.law_judgment_links (judgment_id, other_id, relation, note) values ($1,$2,'overruled_by','on privacy')`, [mps, put]);
  await judgment('secret', 'Secret v. Case', 'Supreme Court of India', '2020-01-01', 'Not reviewed zzdraftmarker.', [['neutral', '2020 INSC 5', true]], { review: 'draft' });
  await judgment('singh1', 'Singh v. State of Punjab', 'Punjab and Haryana High Court', '2001-05-05', 'A bail case.', [['scc', '(2001) 1 SCC 11']]);
  await judgment('singh2', 'Singh v. State of Bihar', 'Patna High Court', '2010-06-06', 'A land case.', [['scc', '(2010) 2 SCC 22']]);

  userA = '11111111-1111-4111-8111-111111111111'; userB = '22222222-2222-4222-8222-222222222222';
  for (const u of [userA, userB]) await q('insert into public.user_profiles (user_id) values ($1)', [u]);
  await q(`insert into public.user_settings (user_id, lang, goal_id, explanation) values ($1, 'hi', 'judiciary', 'simple')`, [userA]);
  await q(`insert into public.cms_questions (id, position, stem, topic, section) values ('q1', 0, 'Which Article protects life?', 'Constitution', 'Art. 21'), ('q2', 1, 'Punishment for murder?', 'BNS', 'Sec. 103')`);
  for (const [u, qid] of [[userA, 'q1'], [userA, 'q2'], [userB, 'q2']]) {
    const s = (await one(`insert into public.quiz_sessions (user_id, kind, question_ids, expires_at, total) values ($1, 'daily', '[]', now() + interval '1 day', 2) returning id`, [u])).id;
    await q('insert into public.quiz_session_questions (session_id, position, question_id) values ($1, 1, $2)', [s, qid]);
    await q('insert into public.quiz_session_answers (session_id, question_id, seq, chosen_index, is_correct) values ($1, $2, 1, 0, false)', [s, qid]);
  }
});
after(async () => { await pg.close(); });

// ---------------------------------------------------------------- get_section
test('get_section returns the exact text in force today, with its source ID and old/new references', async () => {
  const r = await run('get_section', { act: 'bns', section: '103' });
  assert.strictEqual(r.passages.length, 1);
  const p = r.passages[0];
  assert.strictEqual(p.id, 'sec:bns:103');
  assert.match(p.text, /^Whoever commits murder shall be punished with death or imprisonment for life/);
  assert.deepStrictEqual([p.meta.version, p.meta.validFrom, p.meta.validTo, p.meta.oldRefs], [2, '2025-01-01', null, ['IPC 302']]);
  assert.strictEqual(p.label, 'Sec. 103 BNS · Murder');
  assert.strictEqual(p.canQuoteAsHeld, false);
  assert.deepStrictEqual(p.meta.subSections, ['(1)', '(2)']);
});

test('get_section reads the version in force on a date, and says so when none was', async () => {
  assert.match((await run('get_section', { act: 'BNS', section: 'Section 103', asOf: '2024-12-01' })).passages[0].text, /OLD WORDING/);
  const before = await run('get_section', { act: 'BNS', section: '103', asOf: '2024-01-01' });
  assert.strictEqual(before.notFound.reason, 'not_in_force_on_date');
  assert.match((await run('get_section', { act: 'IPC', section: '302', asOf: '2020-01-01' })).passages[0].meta.newRefs.join(), /BNS 103/);
  assert.strictEqual((await run('get_section', { act: 'IPC', section: '302' })).passages[0].meta.status, 'repealed');
});

test('get_section: sub-sections, aliases and the Constitution', async () => {
  const sub = (await run('get_section', { act: 'BNS', section: '103(2)' })).passages[0];
  assert.deepStrictEqual([sub.id, sub.kind, sub.meta.subSection], ['sec:bns:103(2)', 'section_part', '(2)']);
  assert.match(sub.text, /group of five or more/);
  assert.strictEqual((await run('get_section', { act: 'BNS', section: '103', subSection: '1' })).passages[0].id, 'sec:bns:103(1)');
  const none = await run('get_section', { act: 'BNS', section: '103', subSection: '(9)' });
  assert.strictEqual(none.notFound.reason, 'no_sub_section');
  assert.match(none.notFound.message, /\(1\), \(2\)/);
  assert.strictEqual((await run('get_section', { act: 'Constitution', section: 'Article 21' })).passages[0].id, 'sec:coi:21');
});

test('get_section never guesses: unknown act, unknown section, text not approved yet, draft act, draft version', async () => {
  const reason = async (input) => (await run('get_section', input)).notFound.reason;
  assert.strictEqual(await reason({ act: 'XYZ', section: '1' }), 'no_act');
  assert.strictEqual(await reason({ act: 'DRAFTACT', section: '1' }), 'no_act');
  assert.strictEqual(await reason({ act: 'BNS', section: '9999' }), 'no_section');
  assert.strictEqual(await reason({ act: 'BNS', section: '106' }), 'no_text');
  assert.strictEqual(await reason({ act: 'BNS', section: '110' }), 'no_text', 'an unapproved version is invisible');
  const r = await run('get_section', { act: 'BNS', section: '106' });
  assert.match(r.notFound.message, /could not find|cannot state or quote/);
});

test('get_section: a state law needs the state, and gives that state\'s text', async () => {
  const none = await run('get_section', { act: 'RENT', section: '5' });
  assert.strictEqual(none.notFound.reason, 'needs_state');
  assert.match(none.notFound.message, /Kerala/);
  assert.match((await run('get_section', { act: 'RENT', section: '5', state: 'kerala' })).passages[0].text, /Rent Control Court/);
});

// ---------------------------------------------------------------- search_law
test('search_law: an exact reference goes straight to the section, with its mapping row', async () => {
  const r = await run('search_law', { query: 'What is the punishment under IPC 302?' });
  assert.strictEqual(r.passages[0].id, 'sec:ipc:302');
  assert.strictEqual(r.passages[0].meta.matchedBy, 'exact');
  assert.ok(r.passages.some((p) => p.id === 'map:ipc:302:bns:103'));
  const art = await run('search_law', { query: 'explain article 21' });
  assert.strictEqual(art.passages[0].id, 'sec:coi:21');
});

test('search_law: word search finds text and headings, in force on the date, approved only', async () => {
  assert.strictEqual((await run('search_law', { query: 'personal liberty procedure established by law' })).passages[0].id, 'sec:coi:21');
  assert.ok((await run('search_law', { query: 'murder' })).passages.some((p) => p.id === 'sec:bns:103'));
  const old = await run('search_law', { query: 'OLD WORDING', asOf: '2024-12-01' });
  assert.strictEqual(old.passages[0].meta.version, 1);
  assert.strictEqual((await run('search_law', { query: 'OLD WORDING' })).notFound.reason, 'no_match', 'superseded text is not searchable today');
  assert.strictEqual((await run('search_law', { query: 'secretword' })).notFound.reason, 'no_match', 'draft text is invisible');
  assert.ok((await run('search_law', { query: 'murder', act: 'IPC' })).passages.every((p) => p.meta.act === 'IPC'));
  assert.strictEqual((await run('search_law', { query: 'murder', limit: 1 })).passages.length, 1);
});

test('search_law: the meaning-search leg is skipped (never called) when migration 015 is not there', async () => {
  let called = false;
  const r = await run('search_law', { query: 'murder' }, { embed: async () => { called = true; return []; } });
  assert.ok(r.passages.length > 0);
  assert.strictEqual(called, false);
});

test('fuse: reciprocal-rank fusion keeps items found by both lists on top', () => {
  assert.deepStrictEqual(fuse([['a', 'b', 'c'], ['c', 'a', 'd']]).slice(0, 2), ['a', 'c']);
  assert.deepStrictEqual(fuse([['a', 'b']]), ['a', 'b']);
  assert.deepStrictEqual(fuse([[], []]), []);
});

// ---------------------------------------------------------------- old_to_new_law
test('old_to_new_law: from an approved row, both directions, base section finds a sub-section row', async () => {
  const r = await run('old_to_new_law', { act: 'IPC', section: '302' });
  const p = r.passages[0];
  assert.deepStrictEqual([p.id, p.label, p.meta.newRef, p.meta.effectiveFrom], ['map:ipc:302:bns:103', 'IPC 302 → BNS 103', 'BNS 103', '2024-07-01']);
  assert.match(p.text, /IPC 302 is now BNS 103 \(carried over\)\. Murder: same core/);
  assert.strictEqual((await run('old_to_new_law', { act: 'BNS', section: '103' })).passages[0].meta.oldRef, 'IPC 302');
  assert.strictEqual((await run('old_to_new_law', { act: 'bns', section: '106' })).passages[0].meta.oldRef, 'IPC 304A', 'BNS 106 finds the row for 106(1)');
  assert.strictEqual((await run('old_to_new_law', { act: 'ipc', section: '304a' })).passages[0].meta.newRef, 'BNS 106(1)');
});

test('old_to_new_law: omitted sections say so; draft rows and unknown sections give "no mapping"', async () => {
  const om = (await run('old_to_new_law', { act: 'IPC', section: '309' })).passages[0];
  assert.deepStrictEqual([om.id, om.meta.newRef], ['map:ipc:309:none:none', null]);
  assert.match(om.text, /has no equivalent in the new law/);
  const draft = await run('old_to_new_law', { act: 'IPC', section: '420' });
  assert.strictEqual(draft.notFound.reason, 'no_mapping');
  assert.match(draft.notFound.message, /Never guess/);
  assert.strictEqual((await run('old_to_new_law', { act: 'IPC', section: '999' })).notFound.reason, 'no_mapping');
});

// ---------------------------------------------------------------- check_citation
test('check_citation: any printed form of a citation verifies the same judgment', async () => {
  for (const c of ['2017 INSC 999', '(2017) 10 SCC 1', '2017  10 s.c.c. 1']) {
    const r = await run('check_citation', { citation: c });
    assert.strictEqual(r.passages[0].id, 'jud:puttaswamy', c);
    assert.strictEqual(r.passages[0].meta.officialCitation, '2017 INSC 999');
    assert.deepStrictEqual(r.passages[0].meta.citations, ['2017 INSC 999', '(2017) 10 SCC 1']);
  }
});

test('check_citation: an overruled case is flagged with the case that overruled it; unknown and unreviewed citations are refused', async () => {
  const r = (await run('check_citation', { citation: 'AIR 1954 SC 300' })).passages[0];
  assert.match(r.text, /^OVERRULED by .*Do not present this case as current law\. Verified:/);
  assert.strictEqual(r.meta.status, 'overruled');
  assert.match(r.meta.overruledBy[0].caseName, /Puttaswamy/);
  assert.strictEqual((await run('check_citation', { citation: '2024 INSC 123456' })).notFound.reason, 'unknown_citation');
  const draft = await run('check_citation', { citation: '2020 INSC 5' });
  assert.strictEqual(draft.notFound.reason, 'not_reviewed');
  assert.match(draft.notFound.message, /Do not cite it/);
});

// ---------------------------------------------------------------- get_judgment
test('get_judgment: returns the case and only reasoning/decision paragraphs, marked as quotable as held', async () => {
  const r = await run('get_judgment', { citation: '(2017) 10 SCC 1' });
  assert.strictEqual(r.passages[0].id, 'jud:puttaswamy');
  assert.strictEqual(r.passages[0].canQuoteAsHeld, false, 'the summary is ours, not the court\'s words');
  const paras = r.passages.slice(1);
  assert.deepStrictEqual(paras.map((p) => [p.id, p.meta.role, p.canQuoteAsHeld]), [['jud:puttaswamy:p45', 'reasoning', true], ['jud:puttaswamy:p300', 'decision', true]]);
  assert.ok(!r.passages.some((p) => /Aadhaar was challenged|petitioners argued/.test(p.text)), 'facts and arguments are not offered as held');
  assert.strictEqual((await run('get_judgment', { citation: '2017 INSC 999', includeParagraphs: false })).passages.length, 1);
});

test('get_judgment: by ID and by name; an overruled case carries a warning; an ambiguous name asks for a citation', async () => {
  assert.strictEqual((await run('get_judgment', { id: 'jud:puttaswamy' })).passages[0].label, 'K.S. Puttaswamy (Retd.) v. Union of India, Supreme Court of India (2017)');
  assert.strictEqual((await run('get_judgment', { caseName: 'puttaswamy' })).passages[0].id, 'jud:puttaswamy');
  const mps = (await run('get_judgment', { caseName: 'M.P. Sharma' })).passages[0];
  assert.match(mps.text, /^OVERRULED by K\.S\. Puttaswamy.*Do not present this case as current law\./);
  const amb = await run('get_judgment', { caseName: 'Singh v. State' });
  assert.strictEqual(amb.passages.length, 2);
  assert.ok(amb.passages.every((p) => p.meta.ambiguous));
  assert.match(amb.notes[0], /citation/);
  assert.strictEqual((await run('get_judgment', { caseName: 'Secret v. Case' })).notFound.reason, 'no_judgment', 'drafts are invisible');
  assert.strictEqual((await run('get_judgment', { caseName: 'Nobody v. Nothing' })).notFound.reason, 'no_judgment');
});

// ---------------------------------------------------------------- search_judgments
test('search_judgments: paragraph hits with roles; held paragraphs rank first; onlyHeld drops facts and arguments', async () => {
  const r = await run('search_judgments', { query: 'privacy fundamental right' });
  const roles = r.passages.filter((p) => p.kind === 'judgment_paragraph').map((p) => p.meta.role);
  assert.ok(roles.length >= 3);
  assert.ok(['reasoning', 'decision'].includes(roles[0]));
  assert.ok(r.passages.every((p) => p.kind !== 'judgment_paragraph' || p.canQuoteAsHeld === ['reasoning', 'decision'].includes(p.meta.role)));
  const held = await run('search_judgments', { query: 'privacy fundamental right', onlyHeld: true });
  assert.ok(held.passages.length >= 1 && held.passages.every((p) => p.canQuoteAsHeld));
});

test('search_judgments: filters, summary-only cases are flagged, drafts hidden', async () => {
  assert.strictEqual((await run('search_judgments', { query: 'privacy', court: 'High Court' })).notFound.reason, 'no_match');
  assert.strictEqual((await run('search_judgments', { query: 'privacy', yearFrom: 2020 })).notFound.reason, 'no_match');
  const withSummary = await run('search_judgments', { query: 'search and seizure' });
  assert.ok(withSummary.passages.some((p) => p.id === 'jud:mpsharma' && p.meta.isSummary));
  assert.strictEqual((await run('search_judgments', { query: 'zzdraftmarker' })).notFound.reason, 'no_match');
});

// ---------------------------------------------------------------- learner_context
test('learner_context: only the signed-in learner\'s own data; takes no input; no user means no context', async () => {
  const a = (await run('learner_context', {}, { userId: userA, entry: { type: 'quiz', id: 'q1' } })).context;
  const goal = (await one('select goal_id from public.user_settings where user_id = $1', [userA])).goal_id; // the database keeps it in step with the profile
  assert.deepStrictEqual([a.language, a.examGoal, a.explanationStyle, a.lookingAt], ['hi', goal, 'simple', { type: 'quiz', id: 'q1' }]);
  assert.deepStrictEqual(a.recentMistakes.map((m) => m.questionId).sort(), ['q1', 'q2']);
  assert.match(a.recentMistakes.find((m) => m.questionId === 'q1').question, /Which Article/);
  assert.deepStrictEqual(a.weakTopics.map((w) => w.topic).sort(), ['BNS', 'Constitution']);
  const b = (await run('learner_context', {}, { userId: userB })).context;
  assert.deepStrictEqual(b.recentMistakes.map((m) => m.questionId), ['q2'], 'learner B never sees learner A\'s mistakes');
  assert.strictEqual(b.language, 'en');
  assert.strictEqual((await run('learner_context', {}, {})).notFound.reason, 'no_user');
  const smuggle = await run('learner_context', { userId: userA }, { userId: userB });
  assert.strictEqual(smuggle.error.code, 'invalid_input', 'the model cannot ask for another learner');
});

// ---------------------------------------------------------------- registry, validation, rendering
test('runTool: unknown tools, bad input and unknown fields are refused; a failing tool leaks nothing', async () => {
  assert.strictEqual((await run('delete_everything', {})).error.code, 'unknown_tool');
  assert.strictEqual((await run('get_section', { act: 'BNS' })).error.code, 'invalid_input');
  assert.strictEqual((await run('get_section', { act: 'BNS', section: '103', extra: 1 })).error.code, 'invalid_input');
  assert.strictEqual((await run('get_section', { act: 'BNS', section: '103', asOf: '2024-13-45' })).error.code, 'invalid_input');
  assert.strictEqual((await run('get_judgment', { citation: 'x x x', caseName: 'Some case' })).error.code, 'invalid_input', 'exactly one lookup key');
  const failing = await runTool('get_section', { act: 'BNS', section: '103' }, { db: { query: async () => { throw new Error('connection string postgres://secret'); } } });
  assert.strictEqual(failing.error.code, 'tool_failed');
  assert.ok(!JSON.stringify(failing).includes('secret'));
});

test('toolSpecs: every tool has a name, a description and a plain JSON-schema object', () => {
  const specs = toolSpecs();
  assert.deepStrictEqual(specs.map((s) => s.name).sort(), ['check_citation', 'find_flashcards', 'get_judgment', 'get_quiz_question', 'get_section', 'learner_context', 'old_to_new_law', 'practice_questions', 'search_judgments', 'search_law', 'web_search'].sort());
  assert.deepStrictEqual(toolNames().sort(), specs.map((s) => s.name).sort());
  for (const s of specs) {
    assert.ok(s.description.length > 40, s.name);
    assert.strictEqual(s.inputSchema.type, 'object');
    assert.strictEqual(s.inputSchema.additionalProperties, false);
    assert.ok(!('$schema' in s.inputSchema));
  }
});

test('renderForModel: shows the ID to cite, the date, the quotable flag and the not-found instruction', async () => {
  const sec = renderForModel(await run('get_section', { act: 'BNS', section: '103' }));
  assert.match(sec, /\[id: sec:bns:103\] Sec\. 103 BNS · Murder \(in force from 2025-01-01 · as of \d{4}-\d{2}-\d{2}.*replaced: IPC 302\)/);
  const jud = renderForModel(await run('get_judgment', { citation: '2017 INSC 999' }));
  assert.match(jud, /\[id: jud:puttaswamy:p45\].*canQuoteAsHeld: yes/);
  const argument = renderForModel(await run('search_judgments', { query: 'petitioners argued' }));
  assert.match(argument, /canQuoteAsHeld: NO \(facts\/argument: label it as such\)/);
  assert.match(renderForModel(await run('get_section', { act: 'BNS', section: '9999' })), /NOT FOUND \(no_section\).*Do not answer from memory/);
  assert.match(renderForModel(await run('check_citation', { citation: 'AIR 1954 SC 300' })), /status: overruled/);
  assert.match(renderForModel(await run('get_section', { act: 'BNS' })), /^ERROR \(invalid_input\)/);
});

test('IDs: every ID a tool returns parses back, and the lookup helpers behave', async () => {
  for (const [name, input] of [['get_section', { act: 'BNS', section: '103(2)' }], ['old_to_new_law', { act: 'IPC', section: '309' }], ['get_judgment', { citation: '2017 INSC 999' }]]) {
    for (const p of (await run(name, input)).passages) assert.ok(ids.parseId(p.id), `${p.id} should parse`);
  }
  assert.deepStrictEqual(ids.parseId('sec:bns:3(5)'), { kind: 'sec', act: 'bns', ref: '3(5)' });
  assert.deepStrictEqual(ids.parseId('jud:2024-insc-123:p45'), { kind: 'jud', key: '2024-insc-123', para: 45 });
  assert.strictEqual(ids.parseId('sec:bns:'), null);
  assert.strictEqual(ids.parseId('made up'), null);
  assert.deepStrictEqual(parseRefs('BNS 2023 and Section 103 of the BNS'), [{ act: 'bns', section: '103' }]);
  assert.deepStrictEqual(splitSub('103(1)(a)'), { base: '103', sub: '(1)(A)' });
  assert.strictEqual(canonicalAct('Indian Evidence Act'), 'iea');
});

test('the tools only ever read: no write statement appears in any tool source', () => {
  const dir = path.join(__dirname, '..', 'src', 'chat', 'tools');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.ok(!/\b(insert\s+into|update\s+public\.|delete\s+from|drop\s+table|truncate\s)/i.test(src), `${f} contains a write statement`);
  }
});

test('practice tools: the open quiz question, practice questions with the answer hidden from the learner, and flashcards; all labelled study material', async () => {
  await q(`insert into public.cms_questions (id, position, subject_id, topic, stem, options, answer, explanation, refs, section) values
    ('pq-1', 900, 'bns', 'Bail', 'Which court may grant anticipatory bail?', array['Magistrate','Court of Session','Police','Any court'], 1, 'Only the High Court or Court of Session.', array['BNSS Sec. 482'], 'BNSS 482'),
    ('pq-2', 901, 'bns', 'Cheating', 'Cheating is defined in?', array['Sec. 318','Sec. 103'], 0, null, null, null)`);
  await q(`insert into public.cms_flashcards (id, position, front, back, subject_id, ref) values ('pf-1', 900, 'Anticipatory bail', 'Bail before arrest', 'bns', 'BNSS Sec. 482')`);

  // the question the learner has open is read from the app's own entry, never from the model
  const open = await run('get_quiz_question', {}, { entry: { type: 'quiz', id: 'pq-1' } });
  assert.strictEqual(open.passages[0].id, 'quiz:pq-1');
  assert.strictEqual(open.passages[0].kind, 'quiz');
  assert.match(open.passages[0].text, /Correct answer: B\. Court of Session/);
  assert.match(open.passages[0].text, /BNSS Sec\. 482.*get_section/);
  assert.strictEqual(open.passages[0].canQuoteAsHeld, false);
  assert.strictEqual((await run('get_quiz_question', {})).notFound.reason, 'no_question');
  assert.strictEqual((await run('get_quiz_question', { questionId: 'nope' })).notFound.reason, 'no_match');
  assert.strictEqual((await run('get_quiz_question', { questionId: 'pq-2' })).passages[0].id, 'quiz:pq-2');

  const prac = await run('practice_questions', { topic: 'bail' });
  assert.strictEqual(prac.passages.length, 1);
  assert.match(prac.passages[0].text, /Do NOT tell the learner until they have answered/);
  assert.ok(prac.notes[0].includes('ONE question'));
  assert.strictEqual((await run('practice_questions', { topic: 'zzzz nothing' })).notFound.reason, 'no_match');
  assert.strictEqual((await run('practice_questions', { topic: 'a' })).error.code, 'invalid_input');
  assert.strictEqual((await run('practice_questions', { topic: 'cheating', count: 99 })).error.code, 'invalid_input');
  // a "%" typed by the model is a plain character, not a wildcard that matches everything
  assert.strictEqual((await run('practice_questions', { topic: '%%' })).notFound.reason, 'no_match');

  const cards = await run('find_flashcards', { topic: 'anticipatory' });
  assert.strictEqual(cards.passages[0].id, 'card:pf-1');
  assert.match(cards.passages[0].text, /Front: Anticipatory bail\nBack: Bail before arrest/);
  assert.strictEqual((await run('find_flashcards', { topic: 'zzzz nothing' })).notFound.reason, 'no_match');
  assert.match(renderForModel(cards), /\[id: card:pf-1\]/);

  assert.deepStrictEqual(ids.parseId('quiz:pq-1'), { kind: 'quiz', key: 'pq-1' });
  assert.deepStrictEqual(ids.parseId('card:pf-1'), { kind: 'card', key: 'pf-1' });
  assert.strictEqual(ids.parseId('quiz:'), null);
});
