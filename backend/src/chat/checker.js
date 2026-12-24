// The answer checker: plain code, no model, that reads the finished answer against the passages the tools returned.
// The model can write anything; this decides what the learner may see. A "fail" violation means the answer must not be shown as written.
//
//   unknown_source       a [src:...] tag no tool returned
//   quote_not_verbatim   text in quote marks that is in no passage (word for word, ignoring case and punctuation)
//   unsourced_ref        a section or article the answer names that no passage supports
//   unsourced_case       a case citation (INSC / SCC / AIR / SCR) that no judgment passage carries
//   held_without_holding "the court held" backed only by facts, arguments or our summary (not canQuoteAsHeld)
//   overruled_not_flagged  an overruled case cited without saying it was overruled
//   web_unlabelled       a web result used without "based on news reports"
//   number_not_in_source years / months / days / rupees that the cited passages do not contain
//   untagged_claim       a sentence naming a section, article or citation with no source tag
//   (warn) quote_wrong_source, no_date, doubted_case
const refs = require('./refs');
const L = require('./tools/lookup');
const { normCitation } = require('./tools/judgments');

const TAG = /\[src:([^\]\s]+)\]/gi;
const norm = (s) => String(s || '').toLowerCase().replace(TAG, ' ').replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
const wordsOf = (s) => norm(s).split(' ').filter(Boolean);

/** Sentences with the tags kept inside them. "Text. [src:a]" is read as "Text [src:a]." so a tag belongs to the sentence before it. */
function sentences(text) {
  let t = String(text || '').replace(/\r/g, '');
  t = t.replace(/"[^"\n]*"|\u201c[^\u201d\n]*\u201d/g, (q) => q.replace(/[.!?।]/g, (c) => `\u0002${c.charCodeAt(0)}\u0002`)); // a full stop inside quote marks does not end the sentence
  t = t.replace(/\b[A-Z]\.(?=[A-Z]\b)|\b([A-Z]\.[A-Z])\./g, (m, g) => (g ? `${g}\u0001` : `${m[0]}\u0001`)); // initials such as "K.S." and "M.P." do not end a sentence
  t = t.replace(/\b(Rs|Sec|Secs|Art|Arts|No|Nos|Dr|Mr|Mrs|Ms|v|vs|s|ss|cl|Cl|Ch|Pt|para|paras|Ors|Anr|etc|viz|cf|e\.g|i\.e)\./g, '$1\u0001');
  t = t.replace(/([.!?।])\s*((?:\[src:[^\]\s]+\]\s*)+)/gi, (m, p, tags) => ` ${tags.trim()}${p} `);
  const out = [];
  for (const line of t.split('\n')) {
    for (const part of line.split(/(?<=[.!?।])\s+(?=\S)/)) { const s = part.replace(/\u0001/g, '.').replace(/\u0002(\d+)\u0002/g, (m, n) => String.fromCharCode(Number(n))).trim(); if (s) out.push(s); }
  }
  return out;
}
const tagsOf = (s) => [...String(s).matchAll(TAG)].map((m) => m[1].toLowerCase());

function quotesOf(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/"([^"\n]{10,}?)"|\u201c([^\u201d\n]{10,}?)\u201d/g)) {
    const q = (m[1] || m[2]).trim();
    const frags = q.split(/\u2026|\.\.\./).map((f) => f.trim()).filter((f) => wordsOf(f).length >= 3);
    if (wordsOf(q).length >= 4 && frags.length) out.push({ quote: q, frags });
  }
  return out;
}

const WORD_NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fourteen: 14, fifteen: 15, twenty: 20, thirty: 30, sixty: 60, ninety: 90 };
const NUM_RE = /(?:\b(\d[\d,]*(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen|fifteen|twenty|thirty|sixty|ninety)[\s-]*(?:years?|months?|days?|rupees|lakhs?|crores?|per ?cent|%)|(?:rs\.?|\u20b9)\s*(\d[\d,]*))/gi;
const numbersWithUnits = (text) => [...String(text || '').replace(TAG, ' ').matchAll(NUM_RE)].map((m) => { const v = (m[1] || m[2]).toLowerCase().replace(/,/g, ''); return WORD_NUM[v] != null ? String(WORD_NUM[v]) : v; });
const numbersAny = (text) => {
  const set = new Set([...String(text || '').matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => m[0].replace(/,/g, '')));
  for (const [w, n] of Object.entries(WORD_NUM)) if (new RegExp(`\\b${w}\\b`, 'i').test(text)) set.add(String(n));
  return set;
};

/** act:number pairs the passages support (sections read, plus old/new references named in mappings and section meta). */
function knownRefs(passages) {
  const known = new Set(); const numbers = new Set();
  const addRef = (act, number) => { const a = L.canonicalAct(act); const n = L.normSection(number); const base = L.splitSub(n).base; known.add(`${a}:${n}`); known.add(`${a}:${base}`); numbers.add(n); numbers.add(base); };
  const addText = (s) => { for (const r of L.parseRefs(String(s || ''))) addRef(r.act, r.section); };
  for (const p of passages) {
    const id = /^sec:([a-z0-9]+):(.+)$/.exec(p.id);
    if (id) addRef(id[1], id[2]);
    const m = p.meta || {};
    for (const r of [...(m.oldRefs || []), ...(m.newRefs || []), m.oldRef, m.newRef]) if (r) addText(r);
    if (p.kind === 'mapping') addText(p.label);
  }
  return { known, numbers };
}

// "decided" alone is often just the date or the bench ("decided by a nine-judge Bench on ..."), so only "decided that" counts as a holding.
const HELD = /\b(held|holds|ruled|laid down|observed that the court|court said)\b|\bdecided\s+that\b/i;
const OVERRULED_SAID = /overrul|no longer (good )?law|not (current|good) law|not current/i;
const EXEMPT = /^(example|for example|e\.g\.|उदाहरण)/i;

/**
 * checkAnswer({ text, passages, today? }) -> { ok, violations: [{ code, severity, detail, sentence? }], failures, stats }
 * `passages` = every passage the tools returned in this conversation.
 */
function checkAnswer({ text, passages = [] }) {
  const violations = [];
  const original = new Map(); // a sentence read together with a shared tag -> the sentence as written, so trimming can find and cut it
  const add = (code, severity, detail, sentence) => violations.push({ code, severity, detail, ...(sentence ? { sentence: original.get(sentence) || sentence } : {}) });
  const byId = new Map(passages.map((p) => [p.id.toLowerCase(), p]));
  const all = String(text || '');
  const sents = sentences(all);
  const cited = [...new Set(tagsOf(all))];

  for (const id of cited) if (!byId.has(id)) add('unknown_source', 'fail', `[src:${id}] was not returned by any tool`, sents.find((s) => tagsOf(s).includes(id)));

  // Quotes: word for word from a passage.
  const passageNorm = passages.map((p) => ({ id: p.id.toLowerCase(), n: ` ${norm(p.text)} ` }));
  for (const { quote, frags } of quotesOf(all)) {
    const sentence = sents.find((s) => s.includes(quote.slice(0, 20)));
    const sentTags = sentence ? tagsOf(sentence) : [];
    const where = frags.map((f) => passageNorm.filter((p) => p.n.includes(` ${norm(f)} `)).map((p) => p.id));
    if (where.some((w) => !w.length)) add('quote_not_verbatim', 'fail', `"${quote.slice(0, 80)}" is not word for word in any source`, sentence);
    else if (sentTags.length && !where.every((w) => w.some((id) => sentTags.includes(id)))) add('quote_wrong_source', 'warn', `"${quote.slice(0, 80)}" is in a source other than the one tagged`, sentence);
  }

  // Sections, articles and case citations the answer names.
  const { known, numbers: knownNumbers } = knownRefs(passages);
  const judgmentCites = new Set(); const stripSpaces = (c) => normCitation(c);
  for (const p of passages) { for (const c of (p.meta && p.meta.citations) || []) judgmentCites.add(stripSpaces(c)); if (p.meta && p.meta.officialCitation) judgmentCites.add(stripSpaces(p.meta.officialCitation)); }
  // A reference is also supported when the passage cited in the SAME sentence itself names it (a judgment paragraph that says "Article 21").
  const refsIn = (t) => { const set = new Set(); for (const r of L.parseRefs(t)) { set.add(`${r.act}:${L.normSection(r.section)}`); } for (const a of refs.detectArticles(t)) set.add(`coi:${L.normSection(a.number)}`); for (const x of refs.detectSections(t)) if (!x.act) set.add(`:${L.normSection(x.number)}`); return set; };
  const check = (s) => {
    const body = s.replace(TAG, ' ').replace(/"[^"\n]*"|\u201c[^\u201d\n]*\u201d/g, ' '); // quoted text is checked word for word above, so a fake quotation cannot hide a reference and a real one is the source's own wording
    const citedHere = new Set(); for (const id of tagsOf(s)) if (byId.has(id)) for (const k of refsIn(byId.get(id).text)) citedHere.add(k);
    const named = [];
    for (const r of L.parseRefs(body)) named.push({ act: r.act, number: r.section });
    for (const a of refs.detectArticles(body)) named.push({ act: 'coi', number: a.number });
    for (const x of refs.detectSections(body)) if (!x.act) named.push({ act: null, number: x.number });
    const seenRefs = new Set();
    for (const r of named) {
      const key = `${r.act}:${L.normSection(r.number)}`; if (seenRefs.has(key)) continue; seenRefs.add(key);
      const n = L.normSection(r.number); const base = L.splitSub(n).base;
      const ok = (r.act ? known.has(`${r.act}:${n}`) || known.has(`${r.act}:${base}`) : knownNumbers.has(n) || knownNumbers.has(base)) || citedHere.has(`${r.act || ''}:${n}`) || citedHere.has(`${r.act || ''}:${base}`);
      if (!ok) add('unsourced_ref', 'fail', `${r.act ? r.act.toUpperCase() : 'Section'} ${r.number} is named but no source for it was found`, s);
    }
    const cites = refs.detectCitations(body);
    for (const c of cites) if (!judgmentCites.has(stripSpaces(c.text))) add('unsourced_case', 'fail', `${c.text} is not a citation of any case the tools returned`, s);
    return { hasRef: named.length > 0 || cites.length > 0 };
  };

  // A table's header row only labels the columns; it is not a claim, so it needs no tag (what it names is still checked).
  const rawLines = all.split('\n').map((l) => l.trim());
  const headers = new Set(rawLines.filter((l, i) => /^\|/.test(l) && /^\|?\s*:?-{3,}/.test(rawLines[i + 1] || '')));
  // A real model often ends a short paragraph with ONE tag that covers its sentences. Within one line (never across lines or bullets), a sentence with
  // no tag of its own is read together with the first tagged sentence after it; the same checks then apply to it with that source.
  const shared = new Map();
  for (const line of all.split('\n')) {
    const ss = sentences(line); let carry = [];
    for (let i = ss.length - 1; i >= 0; i--) { const t = tagsOf(ss[i]); if (t.length) carry = t; else if (carry.length) shared.set(ss[i], carry); }
  }
  for (const s0 of sents) {
    const s = shared.has(s0) ? `${s0} ${shared.get(s0).map((t) => `[src:${t}]`).join(' ')}` : s0;
    if (s !== s0) original.set(s, s0);
    const tags = tagsOf(s).filter((id) => byId.has(id));
    const { hasRef } = check(s);
    if (hasRef && !tagsOf(s).length && !EXEMPT.test(s) && !headers.has(s)) add('untagged_claim', 'fail', 'names a section, article or citation without a [src:...] tag', s);
    if (tags.length && HELD.test(s)) {
      const ps = tags.map((id) => byId.get(id));
      if (ps.some((p) => p.kind === 'judgment' || p.kind === 'judgment_paragraph') && !ps.some((p) => p.canQuoteAsHeld)) add('held_without_holding', 'fail', 'says what a court held, but the cited passage is not a reasoning or decision paragraph', s);
    }
    if (tags.length && !EXEMPT.test(s)) {
      const pool = new Set(); for (const id of tags) for (const n of numbersAny(byId.get(id).text)) pool.add(n);
      for (const n of numbersWithUnits(s)) if (!pool.has(n)) add('number_not_in_source', 'fail', `"${n}" (a period or amount) is not in the cited source`, s);
    }
  }

  const citedPassages = cited.map((id) => byId.get(id)).filter(Boolean);
  for (const p of citedPassages) {
    const st = p.meta && p.meta.status;
    if ((st === 'overruled' || st === 'partly_overruled') && !OVERRULED_SAID.test(all)) add('overruled_not_flagged', 'fail', `${p.label} is ${st.replace('_', ' ')} but the answer does not say so`);
    if (st === 'doubted' && !/doubt/i.test(all)) add('doubted_case', 'warn', `${p.label} has been doubted; mention it`);
  }
  if (citedPassages.some((p) => p.kind === 'web') && !/news report|समाचार/i.test(all)) add('web_unlabelled', 'fail', 'uses a web result without saying "based on news reports"');
  if (citedPassages.length && !/\bas of\b|\u0915\u0947 \u0905\u0928\u0941\u0938\u093e\u0930|\u0924\u0915/i.test(all)) add('no_date', 'warn', 'does not say "as of <date>"');

  const failures = violations.filter((v) => v.severity === 'fail');
  return { ok: failures.length === 0, violations, failures, stats: { sentences: sents.length, cited: cited.length, quotes: quotesOf(all).length } };
}

/** Drops the sentences that failed. Returns the remaining text, or '' if nothing is left that still carries a source tag. */
function trimAnswer(text, failures) {
  const bad = new Set(failures.map((f) => f.sentence).filter(Boolean));
  if (failures.some((f) => !f.sentence)) return ''; // a whole-answer failure (overruled, web label): cannot be fixed by cutting
  const kept = sentences(text).filter((s) => !bad.has(s));
  return kept.some((s) => tagsOf(s).length) ? kept.join('\n') : '';
}

const describe = (failures) => failures.map((f) => `- ${f.code}: ${f.detail}${f.sentence ? ` (in: "${f.sentence.slice(0, 120)}")` : ''}`).join('\n');

module.exports = { checkAnswer, trimAnswer, sentences, quotesOf, describe, norm };
