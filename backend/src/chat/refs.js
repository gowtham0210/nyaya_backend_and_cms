// Reads a learner's question WITHOUT a model: which Acts, sections, articles, citations and case names it mentions, which language it is in,
// and what kind of question it is (the "intent"). Rules, so it is free, instant and testable; the model never has to guess a number out of a sentence.
const L = require('./tools/lookup');

const OLD_ACTS = new Set(['ipc', 'crpc', 'iea']);
const NEW_ACTS = new Set(['bns', 'bnss', 'bsa']);

const detectActs = (text) => {
  const found = [];
  const re = /\b(bnss|bns|bsa|ipc|crpc|iea|cr\.?\s?p\.?\s?c|indian penal code|indian evidence act|evidence act|bharatiya nyaya sanhita|bharatiya nagarik suraksha sanhita|bharatiya sakshya adhiniyam|constitution)\b/gi;
  let m;
  while ((m = re.exec(String(text || '')))) {
    const a = /^bharatiya nyaya/i.test(m[1]) ? 'bns' : /^bharatiya nagarik/i.test(m[1]) ? 'bnss' : /^bharatiya sakshya/i.test(m[1]) ? 'bsa' : /^cr/i.test(m[1]) ? 'crpc' : L.canonicalAct(m[1]);
    if (!found.includes(a)) found.push(a);
  }
  return found;
};

/** [{ act?, number }]: "IPC 302", "Section 103 of the BNS", and bare "section 103" (act unknown). Articles are separate. */
function detectSections(text) {
  const t = String(text || '');
  const out = [];
  const add = (act, number) => { if (!out.some((s) => s.number === number && (s.act || '') === (act || ''))) out.push(act ? { act, number } : { number }); };
  for (const r of L.parseRefs(t)) if (r.act !== 'coi') add(r.act, r.section);
  const re = /(?:\b(?:sections?|sec\.?|s\.)|\u0927\u093e\u0930\u093e)\s*(\d{1,3}(?!\d)[A-Za-z]{0,2}(?:\s*\([0-9A-Za-z]+\))*)/gi;
  let m;
  while ((m = re.exec(t))) {
    const number = L.normSection(m[1]);
    if (!out.some((s) => s.number === number)) add(null, number);
  }
  return out;
}

const detectArticles = (text) => {
  const out = []; const re = /(?:\barticles?|\u0905\u0928\u0941\u091a\u094d\u091b\u0947\u0926)\s*(\d{1,3}(?!\d)[A-Za-z]?)/gi; let m;
  while ((m = re.exec(String(text || '')))) { const number = L.normSection(m[1]); if (!out.some((a) => a.number === number)) out.push({ number }); }
  return out;
};

const CITATION_RES = [/\b(?:19|20)\d{2}\s+INSC\s+\d{1,5}\b/gi, /\(\d{4}\)\s*\d{1,3}\s*SCC\s*\d{1,4}\b/gi, /\bAIR\s+\d{4}\s+SC\s+\d{1,5}\b/gi, /\b\d{4}\s+SCC\s+OnLine\s+\w+\s+\d+\b/gi, /\[\d{4}\]\s*\d{1,3}\s*SCR\s*\d{1,4}\b/gi];
const detectCitations = (text) => {
  const out = [];
  for (const re of CITATION_RES) for (const m of String(text || '').matchAll(re)) if (!out.some((c) => c.text.toLowerCase() === m[0].toLowerCase())) out.push({ text: m[0].replace(/\s+/g, ' ') });
  return out;
};

const NAME = "[A-Z][\\w.'&-]*(?:\\s+(?:of|and|&|the|[A-Z][\\w.'&-]*))*";
/** "Puttaswamy v. Union of India" -> that; "Kesavananda Bharati case" -> "Kesavananda Bharati". Returns null when nothing looks like a case name. */
function detectShortCaseName(text) {
  const t = String(text || '');
  let m = new RegExp(`(${NAME})\\s+(?:v\\.?|vs\\.?|versus)\\s+(${NAME})`).exec(t);
  if (m) return `${m[1]} v. ${m[2]}`.replace(/\s+/g, ' ').trim();
  m = new RegExp(`(?:^|[\\s,(])((?:[A-Z][\\w.'&-]*)(?:\\s+[A-Z][\\w.'&-]*){0,3})\\s+(?:case|judgment|judgement|ruling|verdict)\\b`).exec(t);
  if (m && !/^(The|This|That|Which|What|Any|Every|Latest|Recent|New|Supreme|High|Landmark|Famous|Important)\b/.test(m[1])) return m[1].trim();
  return null;
}

const detectLang = (text) => (/[\u0900-\u097F]/.test(String(text || '')) ? 'hi' : 'en');

const RECENT = /\b(recent|latest|newest|new judgment|this (week|month|year)|yesterday|today|last (week|month)|just (decided|ruled)|202[5-9])\b/i;
const PERSONAL = /\b(my (landlord|husband|wife|employer|boss|neighbou?r|brother|father|mother|friend|case|company|property)|i (was|got|am being|have been)|should i (file|sue|sign|pay)|can i sue|what should i do|help me (win|file))\b/i;
// Clearly not law study (code, recipes, shares, ...). Only counts when the question has no legal word and names no section, article, act or case.
const OFF_TOPIC = /\b(python|javascript|typescript|java|c\+\+|html|css|react|flutter|sql query|write (me |us )?(a |an |the )?(code|script|program|function|app|poem|song|story|essay|email)|recipe|biryani|cricket score|weather|movie|horoscope|joke|(buy|sell|invest in|stock|share price)\b.{0,20}\b(shares?|stocks?|crypto|bitcoin|mutual funds?)|(shares?|stocks?|crypto|bitcoin)\b.{0,20}\b(buy|sell|invest))\b/i;
const LEGAL_WORD = /\b(section|article|act|law|laws|legal|court|judgment|judgement|ipc|bns|bnss|bsa|crpc|constitution|offence|offense|bail|fir|contract|right|rights|police|arrest|punishment|tribunal|clat|aibe|llb)\b/i;
const COMPARE = /\b(compare|comparison|difference|differences|differ|different|versus|vs\.?)\b/i;
const OLD_NEW_WORDS = /\b(new|now|equivalent|replace[sd]?|replacement|corresponding|renumber|changed|bns|bnss|bsa)\b/i;

/** { intent, entities, lang }. Intents: off_topic, explain_provision, quiz_explanation, old_to_new, compare, case_lookup, recent_judgment, personal_situation, explain_concept. */
function classify(text, entry = null) {
  const t = String(text || '');
  const acts = detectActs(t);
  const sections = detectSections(t);
  const articles = detectArticles(t);
  const citations = detectCitations(t);
  const caseName = detectShortCaseName(t);
  const entities = { acts, sections, articles, citations, caseName };
  const lang = detectLang(t);
  const refsCount = sections.length + articles.length;
  let intent;
  if (OFF_TOPIC.test(t) && !LEGAL_WORD.test(t) && !acts.length && !refsCount && !citations.length && !caseName) intent = 'off_topic';
  else if (PERSONAL.test(t)) intent = 'personal_situation';
  else if (entry && entry.type === 'quiz') intent = 'quiz_explanation';
  else if (acts.some((a) => OLD_ACTS.has(a)) && (OLD_NEW_WORDS.test(t.replace(/\b(bnss|bns|bsa)\b/gi, (x) => (acts.some((a) => OLD_ACTS.has(a)) ? 'bns' : x)))) && refsCount > 0) intent = 'old_to_new';
  else if (COMPARE.test(t) && (refsCount >= 2 || acts.length >= 2)) intent = 'compare';
  else if (citations.length || caseName) intent = RECENT.test(t) && !citations.length ? 'recent_judgment' : 'case_lookup';
  else if (RECENT.test(t) && /\b(judgment|judgement|verdict|ruling|supreme court|high court|bench)\b/i.test(t)) intent = 'recent_judgment';
  else if (refsCount > 0) intent = 'explain_provision';
  else intent = 'explain_concept';
  return { intent, entities, lang };
}

module.exports = { OLD_ACTS, NEW_ACTS, detectActs, detectSections, detectArticles, detectCitations, detectShortCaseName, detectLang, classify };
