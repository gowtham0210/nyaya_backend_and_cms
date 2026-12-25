// Local grounding check: a real tag on a made-up claim is caught, honest paraphrase is not, and it never needs AWS.
const { test } = require('node:test');
const assert = require('node:assert');
const { groundingReport } = require('../src/chat/grounding');

const P = (id, label, text) => ({ id, label, text, kind: 'section', meta: {}, canQuoteAsHeld: false });
const murder = P('sec:bns:103', 'Sec. 103 BNS · Murder', 'Whoever commits murder shall be punished with death or imprisonment for life, and shall also be liable to fine.');
const theft = P('sec:bns:303', 'Sec. 303 BNS · Theft', 'Whoever, intending to take dishonestly any movable property out of the possession of any person without that person\'s consent, moves that property, commits theft.');

test('a faithful paraphrase of the cited source is grounded', () => {
  const r = groundingReport({ answer: 'Whoever commits murder is punished with death or imprisonment for life, and a fine as well. [src:sec:bns:103]', passages: [murder] });
  assert.deepStrictEqual([r.supported, r.ungrounded.length, r.checked], [true, 0, 1]);
});

test('a real tag stuck on a claim the source never makes is ungrounded, and withholds when most of the answer is like that', () => {
  const bad = 'Murder requires proof that the accused planned the killing weeks beforehand with accomplices. [src:sec:bns:103] Theft covers any dishonest removal of movable property from a person. [src:sec:bns:103]';
  const r = groundingReport({ answer: bad, passages: [murder, theft] });
  assert.strictEqual(r.checked, 2);
  assert.strictEqual(r.ungrounded.length, 2);
  assert.strictEqual(r.supported, false);
});

test('one loose sentence among grounded ones does not withhold the answer', () => {
  const mixed = 'Whoever commits murder is punished with death or imprisonment for life. [src:sec:bns:103] Courts sometimes consider planning, motive, premeditation and accomplices carefully. [src:sec:bns:103] Whoever commits murder shall also be liable to fine, besides death or imprisonment. [src:sec:bns:103]';
  const r = groundingReport({ answer: mixed, passages: [murder] });
  assert.strictEqual(r.ungrounded.length, 1);
  assert.strictEqual(r.supported, true);
});

test('an honest "I could not find support" sentence is not judged by word overlap, so it never withholds a good answer', () => {
  const answer = 'Whoever commits murder is punished with death or imprisonment for life. [src:sec:bns:103] I could not find support for the three year punishment you mentioned in my sources. [src:sec:bns:103]';
  const r = groundingReport({ answer, passages: [murder] });
  assert.deepStrictEqual([r.supported, r.ungrounded.length, r.checked], [true, 0, 1]);
});

test('"Example:" and "Where to read more" lines are illustrations, not claims, so word overlap does not judge them', () => {
  const answer = 'Whoever commits murder is punished with death or imprisonment for life. [src:sec:bns:103] **Example:** A shopkeeper convicted after planning the killing with accomplices may be sentenced accordingly. [src:sec:bns:103]';
  const r = groundingReport({ answer, passages: [murder] });
  assert.deepStrictEqual([r.supported, r.ungrounded.length, r.checked], [true, 0, 1]);
});

test('untagged, unknown-tag and very short sentences are not judged here; no passages means nothing to check', () => {
  assert.strictEqual(groundingReport({ answer: 'Study help, not legal advice.', passages: [murder] }).checked, 0);
  assert.strictEqual(groundingReport({ answer: 'Planned killing with accomplices weeks beforehand. [src:sec:bns:999]', passages: [murder] }).checked, 0);
  assert.strictEqual(groundingReport({ answer: 'Murder. [src:sec:bns:103]', passages: [murder] }).checked, 0);
  assert.deepStrictEqual(groundingReport({ answer: '', passages: [] }), { supported: true, ungrounded: [], checked: 0 });
});

test('the agent withholds an answer the local check finds ungrounded, with no provider guard configured', async () => {
  const { setupDatabase } = require('./helpers/db');
  const pg = await setupDatabase();
  await require('../eval/fixture').seedFixture(pg);
  const { answer } = require('../src/chat/agent');
  const scripted = (finalText) => ({
    name: 'scripted', model: 's',
    converse: async ({ messages }) => {
      const last = messages[messages.length - 1];
      if (last.role === 'user' && last.content[0].toolResult) return { text: finalText, toolCalls: [], assistantContent: [], usage: { inputTokens: 1, outputTokens: 1 }, stopReason: 'end_turn' };
      const call = { toolUseId: 't1', name: 'get_section', input: { act: 'BNS', section: '103' } };
      return { text: '', toolCalls: [{ id: 't1', name: call.name, input: call.input }], assistantContent: [{ toolUse: call }], usage: { inputTokens: 1, outputTokens: 1 }, stopReason: 'tool_use' };
    },
  });
  const common = { question: 'Explain Section 103 of the BNS', db: pg, today: '2026-12-22' };
  const bad = await answer({ ...common, provider: scripted('Murder requires proof that the accused planned the killing weeks beforehand with several accomplices. [src:sec:bns:103] Study help, not legal advice. As of 2026-12-22.') });
  assert.strictEqual(bad.status, 'unverified');
  assert.ok(bad.trace.some((t) => t.tool === 'grounding' && t.ok === false));
  const good = await answer({ ...common, provider: scripted('Whoever commits murder shall be punished with death or imprisonment for life, and shall also be liable to fine. [src:sec:bns:103] Study help, not legal advice. As of 2026-12-22.') });
  assert.strictEqual(good.status, 'ok');
});
