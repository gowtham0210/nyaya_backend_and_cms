// The answer checker is plain code: every rule is tested here with hand-made passages, no database and no model.
const { test } = require('node:test');
const assert = require('node:assert');
const { checkAnswer, trimAnswer, sentences, quotesOf } = require('../src/chat/checker');

const P = {
  bns103: { id: 'sec:bns:103', kind: 'section', label: 'Sec. 103 BNS · Murder', text: 'Whoever commits murder shall be punished with death or imprisonment for life, and shall also be liable to fine.', canQuoteAsHeld: false, meta: { oldRefs: ['IPC 302'] } },
  bns106: { id: 'sec:bns:106', kind: 'section', label: 'Sec. 106 BNS', text: 'Whoever causes death by negligence shall be punished with imprisonment up to five years, and fine.', canQuoteAsHeld: false, meta: {} },
  map: { id: 'map:ipc:302:bns:103', kind: 'mapping', label: 'IPC 302 → BNS 103', text: 'IPC 302 is now BNS 103 (carried over).', canQuoteAsHeld: false, meta: { oldRef: 'IPC 302', newRef: 'BNS 103' } },
  a21: { id: 'sec:coi:21', kind: 'section', label: 'Sec. 21 COI', text: 'No person shall be deprived of his life or personal liberty except according to procedure established by law.', canQuoteAsHeld: false, meta: {} },
  caseSummary: { id: 'jud:puttaswamy', kind: 'judgment', label: 'Puttaswamy', text: 'Nine judges held privacy is a fundamental right.', canQuoteAsHeld: false, meta: { citations: ['2017 INSC 999', '(2017) 10 SCC 1'], officialCitation: '2017 INSC 999', status: 'good_law' } },
  para45: { id: 'jud:puttaswamy:p45', kind: 'judgment_paragraph', label: 'Puttaswamy, para 45', text: 'Privacy is an intrinsic part of the right to life and personal liberty under Article 21.', canQuoteAsHeld: true, meta: { status: 'good_law' } },
  facts: { id: 'jud:puttaswamy:p1', kind: 'judgment_paragraph', label: 'Puttaswamy, para 1 (facts)', text: 'Aadhaar was challenged.', canQuoteAsHeld: false, meta: { status: 'good_law' } },
  old: { id: 'jud:mpsharma', kind: 'judgment', label: 'M.P. Sharma', text: 'Search and seizure was upheld.', canQuoteAsHeld: false, meta: { citations: ['AIR 1954 SC 300'], status: 'overruled' } },
  web: { id: 'web:0123456789', kind: 'web', label: 'SC lays down bail rules', text: 'The Supreme Court issued new bail guidelines.', canQuoteAsHeld: false, meta: {} },
};
const all = Object.values(P);
const codes = (text, passages = all) => checkAnswer({ text, passages }).violations.map((v) => `${v.severity}:${v.code}`);

test('a good answer passes: tags, verbatim quote, named sections all supported, date given', () => {
  const r = checkAnswer({ passages: all, text: 'IPC 302 is now BNS 103. [src:map:ipc:302:bns:103] Sec. 103 BNS says: "Whoever commits murder shall be punished with death or imprisonment for life". [src:sec:bns:103] As of 2026-12-22.' });
  assert.deepStrictEqual(r.violations, []);
  assert.strictEqual(r.ok, true);
});

test('unknown source tags fail; known ones do not', () => {
  assert.deepStrictEqual(codes('Murder is serious. [src:sec:bns:999] As of 2026-12-22.'), ['fail:unknown_source', 'warn:no_date'].slice(0, 1).concat([]));
  assert.ok(!codes('Murder. [src:sec:bns:103] As of 2026-12-22.').length);
});

test('quotes must be word for word (case and punctuation ignored); invented or altered text fails; a quote from the wrong source warns', () => {
  assert.deepStrictEqual(codes('It says "whoever commits murder shall be punished with death, or imprisonment for life". [src:sec:bns:103] As of 2026-12-22.'), []);
  assert.deepStrictEqual(codes('It says "whoever commits murder shall be hanged without trial". [src:sec:bns:103] As of 2026-12-22.'), ['fail:quote_not_verbatim']);
  assert.deepStrictEqual(codes('It says "No person shall be deprived of his life or personal liberty". [src:sec:bns:103] As of 2026-12-22.'), ['warn:quote_wrong_source']);
  assert.deepStrictEqual(codes('It says "whoever commits murder ... liable to fine". [src:sec:bns:103] As of 2026-12-22.'), []);
  assert.deepStrictEqual(codes('The word "murder" matters. [src:sec:bns:103] As of 2026-12-22.'), [], 'short phrases are not treated as quotations');
  assert.deepStrictEqual(quotesOf('He said \u201cthis is a long enough quotation\u201d today').map((q) => q.quote), ['this is a long enough quotation']);
});

test('sections, articles and cases the answer names must be backed by a passage', () => {
  assert.deepStrictEqual(codes('Section 420 of the BNS punishes cheating. [src:sec:bns:103] As of 2026-12-22.'), ['fail:unsourced_ref']);
  assert.deepStrictEqual(codes('Article 14 gives equality. [src:sec:coi:21] As of 2026-12-22.'), ['fail:unsourced_ref']);
  assert.deepStrictEqual(codes('Article 21 protects life. [src:sec:coi:21] As of 2026-12-22.'), []);
  assert.deepStrictEqual(codes('The old IPC 302 and the new BNS 103 match. [src:map:ipc:302:bns:103] As of 2026-12-22.'), []);
  assert.deepStrictEqual(codes('IPC 304A is similar. [src:map:ipc:302:bns:103] As of 2026-12-22.'), ['fail:unsourced_ref']);
  assert.deepStrictEqual(codes('See 2024 INSC 12345. [src:jud:puttaswamy] As of 2026-12-22.'), ['fail:unsourced_case']);
  assert.deepStrictEqual(codes('See (2017) 10 SCC 1. [src:jud:puttaswamy] As of 2026-12-22.'), []);
  assert.deepStrictEqual(codes('Section 103 of the BNS. [src:sec:bns:103] And section 999 too. [src:sec:bns:103] As of 2026-12-22.'), ['fail:unsourced_ref']);
});

test('a sentence that names a section or citation with no tag fails, except an example', () => {
  assert.deepStrictEqual(codes('Murder is under BNS 103. As of 2026-12-22.'), ['fail:untagged_claim']);
  assert.deepStrictEqual(codes('Murder is under BNS 103. [src:sec:bns:103] As of 2026-12-22.'), []);
  assert.deepStrictEqual(codes('Example: if Ravi is convicted under BNS 103, he faces life. [src:sec:bns:103] As of 2026-12-22.'), []);
  assert.deepStrictEqual(codes('Study help, not legal advice. As of 2026-12-22.'), [], 'general sentences need no tag');
});

test('"the court held" needs a reasoning or decision paragraph, not facts, arguments or our summary', () => {
  assert.deepStrictEqual(codes('The Court held that privacy is a fundamental right. [src:jud:puttaswamy:p45] As of 2026-12-22.'), []);
  assert.deepStrictEqual(codes('The Court held that privacy is a fundamental right. [src:jud:puttaswamy] As of 2026-12-22.'), ['fail:held_without_holding']);
  assert.deepStrictEqual(codes('The Court held that Aadhaar was valid. [src:jud:puttaswamy:p1] As of 2026-12-22.'), ['fail:held_without_holding']);
  assert.deepStrictEqual(codes('The petitioners argued about Aadhaar. [src:jud:puttaswamy:p1] As of 2026-12-22.'), []);
  // "decided" with a date or a bench is a fact about the case, not a holding; "decided that ..." is a holding
  assert.deepStrictEqual(codes('It was decided by a nine-judge Bench on 24 August 2017. [src:jud:puttaswamy] As of 2026-12-22.'), []);
  assert.deepStrictEqual(codes('The Court decided that privacy is a fundamental right. [src:jud:puttaswamy] As of 2026-12-22.'), ['fail:held_without_holding']);
});

test('overruled cases must be called overruled; web results must be called news reports', () => {
  assert.deepStrictEqual(codes('M.P. Sharma upheld search and seizure. [src:jud:mpsharma] As of 2026-12-22.'), ['fail:overruled_not_flagged']);
  assert.deepStrictEqual(codes('M.P. Sharma upheld search and seizure but was overruled in Puttaswamy. [src:jud:mpsharma] As of 2026-12-22.'), []);
  assert.deepStrictEqual(codes('The Supreme Court issued new bail guidelines. [src:web:0123456789] As of 2026-12-22.'), ['fail:web_unlabelled']);
  assert.deepStrictEqual(codes('Based on news reports, the Supreme Court issued new bail guidelines. [src:web:0123456789] As of 2026-12-22.'), []);
});

test('periods and amounts must be in the cited passage (digits or words)', () => {
  assert.deepStrictEqual(codes('Death by negligence: up to 5 years. [src:sec:bns:106] As of 2026-12-22.'), []);
  assert.deepStrictEqual(codes('Death by negligence: up to five years. [src:sec:bns:106] As of 2026-12-22.'), []);
  assert.deepStrictEqual(codes('Death by negligence: up to 7 years. [src:sec:bns:106] As of 2026-12-22.'), ['fail:number_not_in_source']);
  assert.deepStrictEqual(codes('A fine of Rs. 10,000 applies. [src:sec:bns:106] As of 2026-12-22.'), ['fail:number_not_in_source']);
  assert.deepStrictEqual(codes('Murder carries 7 years in the example. [src:sec:bns:103] As of 2026-12-22.'), ['fail:number_not_in_source'], 'the number must be in the SAME cited passage, not just any passage');
});

test('a missing "as of" date is only a warning; an answer with no tags and no references passes', () => {
  assert.deepStrictEqual(codes('Murder is punished by death or life. [src:sec:bns:103]'), ['warn:no_date']);
  assert.strictEqual(checkAnswer({ passages: [], text: 'I could not find this in my sources, so I will not guess.' }).ok, true);
  assert.strictEqual(checkAnswer({ passages: [], text: 'The answer is Section 103 of the BNS.' }).ok, false);
  assert.strictEqual(checkAnswer({ passages: all, text: '' }).ok, true);
});

test('sentences: a tag after the full stop stays with its sentence; abbreviations and quoted full stops do not split', () => {
  assert.deepStrictEqual(sentences('Murder is serious. [src:sec:bns:103] Next one. [src:sec:bns:106]'), ['Murder is serious [src:sec:bns:103].', 'Next one [src:sec:bns:106].']);
  assert.deepStrictEqual(sentences('See Sec. 103 BNS for murder. [src:sec:bns:103]'), ['See Sec. 103 BNS for murder [src:sec:bns:103].']);
  assert.deepStrictEqual(sentences('He said "stop. now please" loudly. [src:sec:bns:103]'), ['He said "stop. now please" loudly [src:sec:bns:103].']);
  assert.deepStrictEqual(sentences('Line one.\nLine two.'), ['Line one.', 'Line two.']);
});

test('trimAnswer removes failing sentences, keeps sourced ones, and gives up when nothing sourced is left or the fault is whole-answer', () => {
  const text = 'Murder is punished by death or life. [src:sec:bns:103] Also cheating is Section 420 of the BNS. [src:sec:bns:103] As of 2026-12-22.';
  const r = checkAnswer({ text, passages: all });
  assert.deepStrictEqual(r.failures.map((f) => f.code), ['unsourced_ref']);
  const cut = trimAnswer(text, r.failures);
  assert.ok(cut.includes('Murder is punished') && !cut.includes('420'));
  assert.strictEqual(checkAnswer({ text: cut, passages: all }).ok, true);
  assert.strictEqual(trimAnswer('Section 420 of the BNS. [src:sec:bns:103]', checkAnswer({ text: 'Section 420 of the BNS. [src:sec:bns:103]', passages: all }).failures), '');
  const whole = checkAnswer({ text: 'M.P. Sharma upheld it. [src:jud:mpsharma]', passages: all });
  assert.strictEqual(trimAnswer('M.P. Sharma upheld it. [src:jud:mpsharma]', whole.failures), '');
});

test('the Guardrail definition is valid JSON with the pieces the agent relies on', () => {
  const g = require('../src/chat/guardrail.json');
  assert.ok(g.name && g.blockedInputMessaging && g.blockedOutputsMessaging);
  assert.deepStrictEqual(g.contextualGroundingPolicyConfig.filtersConfig.map((f) => f.type), ['GROUNDING', 'RELEVANCE']);
  const attack = g.contentPolicyConfig.filtersConfig.find((f) => f.type === 'PROMPT_ATTACK');
  assert.strictEqual(attack.outputStrength, 'NONE', 'AWS requires NONE for output on the prompt-attack filter');
  assert.ok(g.topicPolicyConfig.topicsConfig.every((t) => t.type === 'DENY' && t.examples.length));
});

test('a table header row is a label, not a claim; a section named inside a verbatim quotation is the source\'s own wording', () => {
  const table = '| Point | Sec. 103 BNS · Murder | Sec. 21 COI |\n|---|---|---|\n| Says | Whoever commits murder shall be punished with death or imprisonment for life. [src:sec:bns:103] | No person shall be deprived of his life or personal liberty. [src:sec:coi:21] |\nAs of 2026-12-22.';
  assert.deepStrictEqual(codes(table), []);
  assert.deepStrictEqual(codes('| Point | See BNS 420 |\n|---|---|\n| Says | Murder. [src:sec:bns:103] |\nAs of 2026-12-22.'), ['fail:unsourced_ref'], 'an unsupported section in a header is still caught');
  const quoted = 'The Court said: "Privacy is an intrinsic part of the right to life and personal liberty under Article 21." [src:jud:puttaswamy:p45] As of 2026-12-22.';
  assert.deepStrictEqual(codes(quoted), []);
  assert.deepStrictEqual(codes('The Court said: "Privacy is protected under Article 99 of the Constitution of India." [src:jud:puttaswamy:p45] As of 2026-12-22.'), ['fail:quote_not_verbatim'], 'a fake quotation cannot hide a reference');
});

test('one source tag at the end of a short paragraph covers the sentences before it on that line, and nothing else', () => {
  const sec = { id: 'sec:bns:103', kind: 'section', label: 'Sec. 103 BNS · Murder', text: 'Whoever commits murder shall be punished with death or imprisonment for life, and shall also be liable to fine.', meta: { validFrom: '2024-07-01', asOf: '2026-12-22' }, canQuoteAsHeld: false };
  const run = (text) => checkAnswer({ text, passages: [sec] }).violations.map((v) => `${v.severity}:${v.code}`).filter((c) => c.startsWith('fail'));
  // two sentences, one tag at the end of the line: fine
  assert.deepStrictEqual(run('Section 103 of the BNS punishes murder. It has applied since 1 July 2024. [src:sec:bns:103]\nAs of 2026-12-22.'), []);
  // a tag on the NEXT line does not cover an earlier line
  assert.deepStrictEqual(run('Section 103 of the BNS punishes murder.\nIt has applied since 1 July 2024. [src:sec:bns:103]\nAs of 2026-12-22.'), ['fail:untagged_claim']);
  // a tag BEFORE a sentence does not cover it
  assert.deepStrictEqual(run('It has applied since 1 July 2024. [src:sec:bns:103] Section 103 of the BNS punishes murder.\nAs of 2026-12-22.'), ['fail:untagged_claim']);
  // the shared source must really support the reference: a made-up section in the covered sentence is still caught
  assert.deepStrictEqual(run('Section 999 of the BNS punishes murder. It has applied since 1 July 2024. [src:sec:bns:103]\nAs of 2026-12-22.'), ['fail:unsourced_ref']);
  // and trimming still finds the sentence as written
  const v = checkAnswer({ text: 'Section 999 of the BNS punishes murder. It has applied since 1 July 2024. [src:sec:bns:103]\nAs of 2026-12-22.', passages: [sec] }).violations.filter((x) => x.severity === 'fail');
  assert.ok(v.every((x) => x.sentence === 'Section 999 of the BNS punishes murder.'));
});
