// Daily judgment intake for the legal library. New judgments arrive as DRAFTS only: nothing here approves anything, and Ask Senior never sees a
// draft. An admin reviews each one in the CMS (Legal library review > Judgments) before it can be cited.
//
// Source: a JSON feed you control or license (CHAT_JUDGMENT_FEED_URL, optional CHAT_JUDGMENT_FEED_KEY as a bearer token), or a file:
//   node scripts/import-judgments.js --file judgments.json [--apply]
// Shape: { "items": [ { "caseName", "court", "decidedOn": "2026-12-20", "citations": ["2026 INSC 1234", "(2026) 5 SCC 1"], "sourceName", "sourceUrl",
//                       "summary", "paragraphs": [ { "text", "role": "facts|argument|reasoning|decision|other" } ] } ] }
// No court website is scraped here: use a source whose terms allow it.
//
// ingest(db, items, { apply }) -> { created, skipped: [{ caseName, why }], invalid: [{ index, why }] }
const { citationKind } = require('./import-cms');

const ROLES = new Set(['facts', 'argument', 'reasoning', 'decision', 'other']);
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isoDay = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s ? s : null);
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** One feed item -> a clean record, or { problem }. */
function normalize(raw) {
  if (!raw || typeof raw !== 'object') return { problem: 'not an object' };
  const caseName = text(raw.caseName, 500), court = text(raw.court, 200);
  if (!caseName) return { problem: 'no case name' };
  if (!court) return { problem: 'no court' };
  const citations = [...new Set((Array.isArray(raw.citations) ? raw.citations : []).map((c) => text(c, 120)).filter((c) => c.length >= 3))];
  if (!citations.length) return { problem: 'no citation (nobody could verify a reference to it)' };
  const decidedOn = raw.decidedOn ? isoDay(raw.decidedOn) : null;
  if (raw.decidedOn && !decidedOn) return { problem: `bad date "${raw.decidedOn}" (use YYYY-MM-DD)` };
  const sourceUrl = /^https?:\/\//i.test(text(raw.sourceUrl, 500)) ? text(raw.sourceUrl, 500) : null;
  const neutral = citations.find((c) => citationKind(c) === 'neutral');
  const passageId = `jud-${slug(neutral || `${caseName} ${decidedOn || citations[0]}`)}`.slice(0, 80).replace(/-+$/, '');
  const paragraphs = (Array.isArray(raw.paragraphs) ? raw.paragraphs : []).map((p) => ({ text: text(p && p.text, 20000), role: ROLES.has(p && p.role) ? p.role : 'other' })).filter((p) => p.text);
  return { caseName, court, decidedOn, citations, sourceUrl, sourceName: text(raw.sourceName, 200) || null, summary: text(raw.summary, 5000), passageId, paragraphs };
}

async function ingest(db, items, { apply = false } = {}) {
  const report = { created: 0, skipped: [], invalid: [] };
  const plan = [];
  const seen = new Set();
  (Array.isArray(items) ? items : []).forEach((raw, index) => {
    const j = normalize(raw);
    if (j.problem) { report.invalid.push({ index, why: j.problem }); return; }
    if (seen.has(j.passageId)) { report.skipped.push({ caseName: j.caseName, why: 'listed twice in this feed' }); return; }
    seen.add(j.passageId); plan.push(j);
  });
  const fresh = [];
  for (const j of plan) {
    const norms = j.citations.map((c) => c.toLowerCase().replace(/[^a-z0-9]+/g, ''));
    const dup = (await db.query('select 1 from public.law_judgments where passage_id = $1 union all select 1 from public.law_judgment_citations where citation_norm = any($2::text[]) limit 1', [j.passageId, norms])).rows[0];
    if (dup) report.skipped.push({ caseName: j.caseName, why: 'already in the library' }); else fresh.push(j);
  }
  if (!apply) { report.created = fresh.length; return report; }
  await db.transaction(async (tx) => {
    for (const j of fresh) {
      const row = (await tx.query(
        `insert into public.law_judgments (passage_id, case_name, court, decided_on, summary, source_name, source_url) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
        [j.passageId, j.caseName, j.court, j.decidedOn, j.summary, j.sourceName, j.sourceUrl])).rows[0];
      let official = false;
      for (const c of j.citations) {
        const kind = citationKind(c);
        const isOfficial = !official && kind === 'neutral'; official = official || isOfficial;
        await tx.query('insert into public.law_judgment_citations (judgment_id, kind, citation, is_official) values ($1,$2,$3,$4) on conflict do nothing', [row.id, kind, c, isOfficial]);
      }
      let n = 0;
      for (const p of j.paragraphs) { n += 1; await tx.query('insert into public.law_judgment_paragraphs (judgment_id, para_no, role, text, passage_id) values ($1,$2,$3,$4,$5)', [row.id, n, p.role, p.text, `${j.passageId}-p${n}`]); }
      report.created += 1;
    }
  });
  return report;
}

/** Reads the configured feed. Returns { items } or { error }; never throws. */
async function fetchFeed({ url, key, fetchImpl = globalThis.fetch } = {}) {
  if (!/^https:\/\//i.test(url || '')) return { error: 'The judgment feed must be an https:// address.' };
  try {
    const res = await fetchImpl(url, { headers: { Accept: 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) return { error: `The feed answered ${res.status}.` };
    const j = await res.json();
    const items = Array.isArray(j) ? j : j && j.items;
    return Array.isArray(items) ? { items } : { error: 'The feed has no "items" list.' };
  } catch (e) { return { error: `The feed could not be read (${e && e.name}).` }; }
}

module.exports = { ingest, normalize, fetchFeed };
