// Stub provider: the "no AWS" model. It decides which tools to call from the question's intent, then writes the answer by
// copying text from the passages the tools returned (every sentence tagged, every quotation verbatim). It is deterministic,
// so the whole pipeline (tools, checker, limits, streaming, app) can be developed and tested without any model.
// It is NOT a language model: it cannot reason beyond the passages and says so when nothing is found.
const refs = require('../refs');

// A contiguous, verbatim lead of the text: whole sentences until it is at least `min` characters (cut at `max`).
const lead = (text, min = 90, max = 320) => {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  let end = 0;
  const re = /[.!?](\s|$)/g;
  let m;
  while ((m = re.exec(t))) { end = m.index + 1; if (end >= min) break; }
  const out = end ? t.slice(0, end) : t;
  return out.length > max ? out.slice(0, max).replace(/\s+\S*$/, '') : out;
};

const firstSentence = (text, max = 260) => {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  const m = /^(.{20,}?[.!?])(\s|$)/.exec(t);
  const s = m ? m[1] : t;
  return s.length > max ? s.slice(0, max).replace(/\s+\S*$/, '') : s;
};

function plan(hint) {
  const { intent, entities = {}, text = '' } = hint;
  const calls = [];
  const secs = (entities.sections || []).slice(0, 2);
  const arts = (entities.articles || []).slice(0, 2);
  const actFor = (s) => s.act || (entities.acts || []).find((a) => a !== 'coi') || undefined;
  switch (intent) {
    case 'explain_provision':
    case 'quiz_explanation':
      for (const s of secs.filter((x) => actFor(x))) calls.push({ name: 'get_section', input: { act: actFor(s), section: s.number } });
      for (const a of arts) calls.push({ name: 'get_section', input: { act: 'coi', section: a.number } });
      if (!calls.length) calls.push({ name: 'search_law', input: { query: text } });
      if (intent === 'quiz_explanation') calls.unshift({ name: 'learner_context', input: {} });
      break;
    case 'old_to_new': {
      const s = secs[0];
      calls.push(s && actFor(s) ? { name: 'old_to_new_law', input: { act: actFor(s), section: s.number } } : { name: 'search_law', input: { query: text } });
      break;
    }
    case 'compare':
      for (const s of secs.concat(arts.map((a) => ({ ...a, act: 'coi' })))) calls.push({ name: 'get_section', input: { act: actFor(s), section: s.number } });
      if (!calls.length) calls.push({ name: 'search_law', input: { query: text } });
      break;
    case 'case_lookup': {
      const c = (entities.citations || [])[0];
      if (c) calls.push({ name: 'check_citation', input: { citation: c.text } }, { name: 'get_judgment', input: { citation: c.text } });
      else if (entities.caseName) calls.push({ name: 'get_judgment', input: { caseName: entities.caseName } });
      else calls.push({ name: 'get_judgment', input: { caseName: refs.detectShortCaseName(text) || text.slice(0, 190) } }, { name: 'search_judgments', input: { query: text } });
      break;
    }
    case 'recent_judgment':
      calls.push({ name: 'search_judgments', input: { query: text } }, { name: 'web_search', input: { query: text } });
      break;
    default:
      calls.push({ name: 'search_law', input: { query: text } });
      if (intent === 'explain_concept') calls.push({ name: 'search_judgments', input: { query: text } });
  }
  return calls;
}

function compose(hint, passages) {
  const date = hint.contentDate ? ` As of ${hint.contentDate}.` : '';
  const retryNote = (hint.retryNote || '').length > 0; // the stub only copies verified text, so a retry changes nothing
  void retryNote;
  if (!passages.length) return `I could not find this in my sources, so I will not guess. Please check the Bare Act or the judgment itself, or try asking with the section number or the case name.${hint.intent === 'personal_situation' ? ' For your own situation, please consult a lawyer.' : ''}${date}`;
  const lines = [];
  const mappings = passages.filter((p) => p.kind === 'mapping');
  const sections = passages.filter((p) => p.kind === 'section' || p.kind === 'section_part');
  const judgments = passages.filter((p) => p.kind === 'judgment');
  const paras = passages.filter((p) => p.kind === 'judgment_paragraph');
  const web = passages.filter((p) => p.kind === 'web');

  for (const m of mappings.slice(0, 2)) lines.push(m.meta.newRef ? `${m.meta.oldRef || 'The old section'} is now ${m.meta.newRef}. [src:${m.id}]` : `${m.meta.oldRef || 'The old section'} has no equivalent in the new law (omitted). [src:${m.id}]`);
  if (hint.intent === 'compare' && sections.length >= 2) {
    lines.push(`| Point | ${sections.slice(0, 2).map((s) => `${s.label} [src:${s.id}]`).join(' | ')} |`, `|---|${sections.slice(0, 2).map(() => '---').join('|')}|`);
    lines.push(`| What it says | ${sections.slice(0, 2).map((s) => `${firstSentence(s.text, 160)} [src:${s.id}]`).join(' | ')} |`);
    lines.push('Read both sections in full to see every difference.');
  } else {
    for (const s of sections.slice(0, 3)) {
      const quote = lead(s.meta && s.meta.repealed ? String(s.text).split('\n\n').slice(1).join(' ') : s.text); // quote the statute, not our "repealed" note
      if (s.meta && s.meta.repealed) lines.push(`${s.label} has been repealed. [src:${s.id}]`);
      lines.push(`${s.label}: "${quote}" [src:${s.id}]`);
      if (s.meta && s.meta.oldRefs && s.meta.oldRefs.length) lines.push(`It replaces ${s.meta.oldRefs.join(', ')}. [src:${s.id}]`);
    }
  }
  for (const j of judgments.slice(0, 2)) {
    const status = j.meta && j.meta.status;
    lines.push(`${j.label}.${(j.meta.citations || []).length ? ` Citations: ${j.meta.citations.join(', ')}.` : ''} [src:${j.id}]`);
    if (status === 'overruled') lines.push(`This case has been overruled, so it is not current law. [src:${j.id}]`);
    const held = /Held: ([^\n]+)/.exec(j.text);
    if (held && j.canQuoteAsHeld) lines.push(`Held: "${held[1].trim()}" [src:${j.id}]`);
  }
  for (const p of paras.filter((x) => x.canQuoteAsHeld).slice(0, 2)) lines.push(`${p.label}: "${firstSentence(p.text)}" [src:${p.id}]`);
  if (web.length) lines.push(`Based on news reports: ${web[0].label}. [src:${web[0].id}]`);
  if (!lines.length) return `I found related material but nothing I can confirm for this question. Please check the source directly.${date}`;
  if (hint.intent === 'personal_situation') lines.push('This is general information for study. For your situation, please consult a lawyer.');
  lines.push(`Study help, not legal advice.${date}`);
  return lines.join('\n');
}

function createStubProvider() {
  return {
    name: 'stub',
    model: 'stub-1',
    async converse({ messages, hint = {}, passages = [] }) {
      const results = passages; // every passage the tools returned so far (the agent collects them)
      const called = messages.some((m) => (m.content || []).some((c) => c.toolResult));
      if (!called) {
        const calls = plan(hint);
        if (calls.length) return { text: '', toolCalls: calls.map((c, i) => ({ id: `stub-${i}`, ...c })), usage: { inputTokens: 0, outputTokens: 0 }, stopReason: 'tool_use' };
      }
      // Old law named: after the mapping, fetch the new section once so both sections are named (rule 7).
      if (hint.intent === 'old_to_new' && !results.some((p) => p.kind === 'section')) {
        const m = results.find((p) => p.kind === 'mapping');
        const ns = m && refs.detectSections(m.meta.newRef || '')[0];
        const already = messages.filter((x) => (x.content || []).some((c) => c.toolUse && c.toolUse.name === 'get_section')).length;
        if (ns && !already) {
          const act = ns.act || refs.detectActs(m.meta.newRef || '')[0];
          return { text: '', toolCalls: [{ id: 'stub-new', name: 'get_section', input: { act, section: ns.number } }], usage: { inputTokens: 0, outputTokens: 0 }, stopReason: 'tool_use' };
        }
      }
      return { text: compose(hint, results), toolCalls: [], usage: { inputTokens: 0, outputTokens: 0 }, stopReason: 'end_turn' };
    },
    async applyGuardrail() { return { blocked: false, skipped: true }; },
    async groundingCheck() { return { skipped: true, supported: true }; },
  };
}

module.exports = { createStubProvider };
