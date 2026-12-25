// Local grounding check: does each tagged sentence say what its cited source says? It needs no AWS and no model. A sentence is "ungrounded" when
// most of its meaningful words appear nowhere in the passages it cites (it was probably written from memory and tagged to look sourced).
// The answer checker proves the tags, quotes, numbers and references; this catches the rest: a real tag stuck on a made-up claim.
//
// groundingReport({ answer, passages }) -> { supported, ungrounded: [{ sentence, coverage }], checked }
//   supported = false only when at least half of the checked sentences are ungrounded, so one loose paraphrase never withholds a good answer.
const { sentences } = require('./checker');

const TAG = /\[src:([^\]\s]+)\]/gi;
const STOP = new Set(('this that these those there their about which would could should shall under after before where while when what whom whose with without within '
  + 'from into onto upon than then them they have been being were also such only more most some other each every very often means mean said says section sections '
  + 'article articles act acts law laws learner study help answer question punished punishable liable fine imprisonment court courts case cases').split(' '));
// A sentence that says something is NOT in the sources ("I could not find support for...", "the section does not provide...") is an honest
// refusal, not a claim copied from them, so word overlap cannot judge it. It is skipped (the checker still proves its tags and numbers).
const ABSENCE = /\b(could not|couldn't|cannot|can't|unable to|do(?:es)? not (?:say|state|provide|mention|contain|list|support|include|find)|(?:not|no) (?:found|support|mention)|not (?:in|found in) my sources|not supported)\b/i;
// Same idea as the answer checker's EXEMPT: "Example: ..." and "Where to read more: ..." lines illustrate or point, they do not restate the source.
const ILLUSTRATION = /^[\s*_>#-]*(example|for example|e\.g\.|where to read more|उदाहरण)\b/i;
const stem = (w) => w.slice(0, 5);
const words = (s) => String(s || '').toLowerCase().replace(TAG, ' ').split(/[^\p{L}\p{M}]+/u).filter((w) => w.length >= 5 && !STOP.has(w));

function groundingReport({ answer, passages, lang = 'en' }) {
  // Source text is English: a Hindi answer cannot share words with it, so only the checker (tags, quotes, numbers) judges it.
  if (lang && lang !== 'en') return { supported: true, ungrounded: [], checked: 0, skipped: true };
  const byId = new Map((passages || []).map((p) => [p.id.toLowerCase(), p]));
  const bag = new Map(); // passage id -> set of word stems
  const stems = (p) => { if (!bag.has(p.id)) bag.set(p.id, new Set(words(`${p.label} ${p.text}`).map(stem))); return bag.get(p.id); };
  const ungrounded = [];
  let checked = 0;
  for (const s of sentences(answer)) {
    const tags = [...s.matchAll(TAG)].map((m) => m[1].toLowerCase()).filter((t) => byId.has(t));
    const mine = [...new Set(words(s))];
    if (!tags.length || mine.length < 4) continue; // untagged sentences are the checker's job; very short ones carry too little to judge
    if (ABSENCE.test(s)) continue; // a refusal or "not in the sources" sentence is not a claim to check
    if (ILLUSTRATION.test(s)) continue; // an example the model made up to explain, or a pointer to read more, is not a quotation of the source
    checked++;
    const have = new Set(); for (const t of tags) for (const x of stems(byId.get(t))) have.add(x);
    const hit = mine.filter((w) => have.has(stem(w))).length;
    const coverage = hit / mine.length;
    if (coverage < 0.15) ungrounded.push({ sentence: s, coverage: Math.round(coverage * 100) / 100 });
  }
  return { supported: !checked || ungrounded.length * 2 < checked, ungrounded, checked };
}

module.exports = { groundingReport };
