// Atomic breakdown: turn one question into the small lookups it needs, so no part is left to the model's memory.
//   "Compare IPC 302 and Article 21"  ->  get_section(ipc 302), old_to_new_law(ipc 302), get_section(coi 21)
// The agent checks these off as the model calls tools, and runs any the model skipped before it accepts an answer.
const L = require('./tools/lookup');
const { OLD_ACTS } = require('./refs');

const MAX_NEEDS = 6;

function breakdown({ intent, entities, text, entry }) {
  const needs = []; const notes = [];
  const add = (tool, input, why) => { if (!needs.some((n) => n.tool === tool && JSON.stringify(n.input) === JSON.stringify(input))) needs.push({ tool, input, why }); };
  const oneAct = (entities.acts || []).filter((a) => a !== 'coi');
  const defaultAct = oneAct.length === 1 ? oneAct[0] : null;

  if (intent === 'quiz_explanation') add('learner_context', {}, 'what the learner is looking at');
  for (const s of entities.sections || []) {
    const act = s.act || defaultAct;
    if (!act) { notes.push(`The learner wrote "section ${s.number}" without naming the Act. Ask which Act (BNS, BNSS, BSA, IPC, CrPC...) or say you need it. Do not guess.`); continue; }
    add('get_section', { act, section: s.number }, `exact text of ${act.toUpperCase()} ${s.number}`);
    if (OLD_ACTS.has(act)) add('old_to_new_law', { act, section: s.number }, `new-law equivalent of ${act.toUpperCase()} ${s.number}`);
  }
  for (const a of entities.articles || []) add('get_section', { act: 'coi', section: a.number }, `text of Article ${a.number}`);
  for (const c of entities.citations || []) { add('check_citation', { citation: c.text }, `is ${c.text} real`); add('get_judgment', { citation: c.text }, `the case at ${c.text}`); }
  if (!(entities.citations || []).length && entities.caseName && intent !== 'recent_judgment') add('get_judgment', { caseName: entities.caseName }, `the case "${entities.caseName}"`);
  if (intent === 'recent_judgment') { add('search_judgments', { query: text.slice(0, 300) }, 'judgments in the library'); add('web_search', { query: text.slice(0, 200) }, 'recent news the library may not have'); }
  if (!needs.some((n) => n.tool !== 'learner_context') && intent !== 'personal_situation') add('search_law', { query: text.slice(0, 300) }, 'find the relevant law');
  if (intent === 'personal_situation' && !needs.length) add('search_law', { query: text.slice(0, 300) }, 'general information for study');
  return { needs: needs.slice(0, MAX_NEEDS), notes };
}

const sameSection = (a, b) => L.normSection(a) === L.normSection(b) || L.splitSub(a).base === L.splitSub(b).base;
const sameInput = (need, input) => Object.entries(need.input).every(([k, v]) => {
  const got = input && input[k];
  if (got == null) return false;
  if (k === 'act') return L.canonicalAct(got) === L.canonicalAct(v);
  if (k === 'section') return sameSection(got, v);
  if (k === 'citation' || k === 'caseName') return String(got).toLowerCase().replace(/[^a-z0-9]/g, '') === String(v).toLowerCase().replace(/[^a-z0-9]/g, '');
  return true; // free-text queries: any call to the tool counts
});
/** Needs that no call made so far satisfies. `calls` = [{ name, input }]. */
const unmet = (needs, calls) => needs.filter((n) => !calls.some((c) => c.name === n.tool && sameInput(n, c.input)));

/** After old_to_new_law the NEW section must be read too (the skill: name both sections). */
function followUps(passages, calls) {
  const out = [];
  for (const p of passages) {
    if (p.kind !== 'mapping' || !p.meta || !p.meta.newRef) continue;
    const m = /^(\S+)\s+(.+)$/.exec(p.meta.newRef);
    if (m) out.push({ tool: 'get_section', input: { act: m[1], section: m[2] }, why: `new section ${p.meta.newRef}` });
  }
  return unmet(out, calls);
}

module.exports = { breakdown, unmet, followUps };
