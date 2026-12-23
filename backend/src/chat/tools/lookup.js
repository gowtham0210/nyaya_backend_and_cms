// Shared helpers for the chat tools: act names, section numbers, dates, and finding "Section 103 BNS" / "IPC 302" / "Article 21" in text.
const ACT_ALIASES = {
  ipc: 'ipc', indianpenalcode: 'ipc',
  crpc: 'crpc', codeofcriminalprocedure: 'crpc',
  iea: 'iea', evidenceact: 'iea', indianevidenceact: 'iea',
  bns: 'bns', bharatiyanyayasanhita: 'bns',
  bnss: 'bnss', bharatiyanagariksurakshasanhita: 'bnss',
  bsa: 'bsa', bharatiyasakshyaadhiniyam: 'bsa',
  coi: 'coi', constitution: 'coi', constitutionofindia: 'coi',
};
/** "Evidence Act" / "IEA" / "bns" -> the lower-case code the library compares against (lower(law_acts.code)). */
const canonicalAct = (s) => {
  const key = String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return ACT_ALIASES[key] || String(s || '').trim().toLowerCase();
};

/** "Section 304a" -> "304A"; "103 (1)" -> "103(1)"; "Art. 21" -> "21". Upper-case, no spaces. */
const normSection = (s) => String(s || '').trim().replace(/^(sections?|sec\.?|s\.|articles?|art\.?)\s*/i, '').replace(/\s+/g, '').toUpperCase();
/** "103(1)(a)" -> { base: "103", sub: "(1)(a)" }; "3(5)" is also reported as base 3, sub (5): callers try the whole number first. */
function splitSub(ref) {
  const m = /^([0-9]*[A-Z]*[0-9]*[A-Z]*?)((?:\([0-9A-Za-z]+\))+)$/.exec(normSection(ref));
  return m && m[1] ? { base: m[1], sub: m[2] } : { base: normSection(ref), sub: '' };
}
/** "1" -> "(1)"; "(1)(a)" stays. Used for sub-section labels. */
const normLabel = (s) => { const t = String(s || '').replace(/\s+/g, ''); return t && !t.startsWith('(') ? `(${t})` : t; };

const todayISO = () => new Date().toISOString().slice(0, 10);
const validDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !Number.isNaN(new Date(`${s}T00:00:00Z`).getTime()) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const dateOf = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ? String(d).slice(0, 10) : null);

const cap = (text, max) => (text.length > max ? { text: `${text.slice(0, max).replace(/\s+\S*$/, '')}…`, truncated: true } : { text, truncated: false });

const ACT_WORDS = 'bnss|bns|bsa|ipc|crpc|iea|evidence act|indian penal code|indian evidence act|constitution';
const SEC = '\\d{1,3}(?!\\d)[A-Za-z]{0,2}(?:\\s*\\([0-9A-Za-z]+\\))*';
/** Finds exact references in free text: "Section 103 of the BNS", "IPC 302", "BNSS section 35", "Article 21". Order of appearance, no duplicates. */
function parseRefs(text) {
  const out = []; const seen = new Set();
  const add = (act, section) => {
    const a = canonicalAct(act); const s = normSection(section);
    if (!s || !/^[A-Z]*\d/.test(s) || Number.parseInt(s.replace(/^\D+/, ''), 10) >= 1000) return; // "BNS 2023" is a year, not a section
    const k = `${a}|${s}`; if (!seen.has(k)) { seen.add(k); out.push({ act: a, section: s }); }
  };
  const t = String(text || '');
  const hits = [];
  for (const m of t.matchAll(new RegExp(`\\b(?:section|sec\\.?|s\\.)\\s*(${SEC})\\s*(?:of\\s+(?:the\\s+)?)?(${ACT_WORDS})\\b`, 'gi'))) hits.push([m.index, m[2], m[1]]);
  for (const m of t.matchAll(new RegExp(`\\b(${ACT_WORDS})\\s*(?:section|sec\\.?|s\\.)?\\s*[-:]?\\s*(${SEC})`, 'gi'))) hits.push([m.index, m[1], m[2]]);
  for (const m of t.matchAll(/\barticle\s*(\d{1,3}[A-Za-z]{0,2})\b/gi)) hits.push([m.index, 'coi', m[1]]);
  hits.sort((a, b) => a[0] - b[0]).forEach(([, act, sec]) => add(act, sec));
  return out;
}

/** SQL for a forgiving word query: every meaningful word, OR-ed (ts_rank then prefers rows that match more of them). Natural questions rarely match all words. */
const tsq = (param) => `replace(plainto_tsquery('english', ${param})::text, '&', '|')::tsquery`;

module.exports = { tsq, canonicalAct, normSection, splitSub, normLabel, todayISO, validDate, dateOf, cap, parseRefs };
