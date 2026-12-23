// Judgment tools: get_judgment, check_citation, search_judgments. READ ONLY, and only APPROVED judgments (law_judgments.review_status = 'approved').
//
//   * A judgment is ONE record with MANY citations; any printed form finds it (citation_norm).
//   * Only paragraphs labelled "reasoning" or "decision" carry canQuoteAsHeld = true. Facts and arguments never do.
//   * Overruled / partly overruled / doubted status always travels with the passage, with the case that overruled it.
const { z } = require('zod');
const defaultDb = require('../../config/database');
const ids = require('../ids');
const L = require('./lookup');

const HELD_ROLES = new Set(['reasoning', 'decision']);
const MAX_PARA = 1500;
const NOT_FOUND = 'Not found in the library. Say you could not find it in your sources. Do not cite it, do not describe it from memory.';

const CASE_STOP = new Set(['v', 'vs', 'versus', 'the', 'of', 'and', 'in', 're', 'case', 'retd', 'ors', 'anr', 'state', 'union', 'india']);
const normCitation = (c) => String(c || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const yearOf = (d) => (d ? L.dateOf(d).slice(0, 4) : null);
const STATUS_WORDS = { overruled: 'OVERRULED', partly_overruled: 'PARTLY OVERRULED', doubted: 'DOUBTED' };

const JUDGMENT_SQL = `select j.id, j.passage_id, j.case_name, j.court, j.bench, j.decided_on, j.summary, j.status, j.source_name, j.reviewed_at,
    (select count(*)::int from public.law_judgment_paragraphs p where p.judgment_id = j.id) as paragraph_count
  from public.law_judgments j where j.review_status = 'approved'`;

async function citationsOf(db, judgmentId) {
  return (await db.query('select citation, kind, is_official from public.law_judgment_citations where judgment_id = $1 order by is_official desc, (kind = \'neutral\') desc, kind, citation', [judgmentId])).rows;
}
async function linksOf(db, judgmentId) {
  return (await db.query(
    `select l.relation, l.note, o.case_name, o.court, o.decided_on,
            (select c.citation from public.law_judgment_citations c where c.judgment_id = o.id order by c.is_official desc, c.citation limit 1) as citation
       from public.law_judgment_links l join public.law_judgments o on o.id = l.other_id
      where l.judgment_id = $1 and l.relation in ('overruled_by', 'partly_overruled_by', 'doubted_by') order by o.decided_on nulls last`, [judgmentId])).rows;
}

async function judgmentPassage(db, j, { text } = {}) {
  const cites = await citationsOf(db, j.id);
  const links = await linksOf(db, j.id);
  const warning = STATUS_WORDS[j.status] ? `${STATUS_WORDS[j.status]}${links.length ? ` by ${links.map((l) => `${l.case_name}${l.citation ? ` (${l.citation})` : ''}`).join('; ')}` : ''}. Do not present this case as current law. ` : '';
  return {
    id: ids.judgmentId(j.passage_id),
    kind: 'judgment',
    label: `${j.case_name}, ${j.court}${yearOf(j.decided_on) ? ` (${yearOf(j.decided_on)})` : ''}`,
    text: `${warning}${text ?? j.summary}`.trim(),
    canQuoteAsHeld: false, // our summary, not the court's words
    meta: {
      citations: cites.map((c) => c.citation), officialCitation: (cites.find((c) => c.is_official) || cites[0] || {}).citation || null,
      court: j.court, decidedOn: L.dateOf(j.decided_on), bench: j.bench, status: j.status, overruledBy: links.map((l) => ({ relation: l.relation, caseName: l.case_name, citation: l.citation || null, note: l.note })),
      paragraphCount: j.paragraph_count, contentDate: L.dateOf(j.reviewed_at), isSummary: true,
    },
  };
}

function paragraphPassage(j, p, cites) {
  const c = L.cap(p.text, MAX_PARA);
  return {
    id: ids.paragraphId(j.passage_id, p.para_no),
    kind: 'judgment_paragraph',
    label: `${j.case_name}, para ${p.para_no} (${p.role})`,
    text: c.text,
    canQuoteAsHeld: HELD_ROLES.has(p.role),
    meta: { caseId: ids.judgmentId(j.passage_id), caseName: j.case_name, court: j.court, decidedOn: L.dateOf(j.decided_on), paragraph: p.para_no, role: p.role, status: j.status, officialCitation: cites ? (cites.find((x) => x.is_official) || cites[0] || {}).citation || null : null, truncated: c.truncated },
  };
}

// ---------------------------------------------------------------- get_judgment
async function getJudgment(db, { citation, id, caseName, includeParagraphs = true }) {
  let rows = [];
  if (citation) {
    rows = (await db.query(`${JUDGMENT_SQL} and j.id in (select judgment_id from public.law_judgment_citations where citation_norm = $1)`, [normCitation(citation)])).rows;
  } else if (id) {
    const parsed = ids.parseId(id);
    const key = parsed && parsed.kind === 'jud' ? parsed.key : String(id).toLowerCase().replace(/^jud[-:]/, '');
    rows = (await db.query(`${JUDGMENT_SQL} and lower(j.passage_id) = $1`, [`jud-${key}`])).rows;
  } else if (caseName) {
    const words = String(caseName).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !CASE_STOP.has(w));
    if (words.length) {
      const where = words.map((_, i) => `lower(j.case_name) like '%' || $${i + 1} || '%'`).join(' and ');
      rows = (await db.query(`${JUDGMENT_SQL} and ${where} order by j.decided_on desc nulls last limit 5`, words)).rows;
    }
  }
  if (!rows.length) return { notFound: { reason: 'no_judgment', message: NOT_FOUND } };
  if (rows.length > 1) {
    const list = [];
    for (const j of rows) list.push(await judgmentPassage(db, j));
    list.forEach((p) => { p.meta.ambiguous = true; });
    return { passages: list, notes: ['Several cases match this name. Pick the right one by its citation and call get_judgment again with that citation; do not guess.'] };
  }
  const j = rows[0];
  const passages = [await judgmentPassage(db, j)];
  if (includeParagraphs) {
    const cites = await citationsOf(db, j.id);
    const paras = (await db.query(`select para_no, role, text from public.law_judgment_paragraphs where judgment_id = $1 and role in ('decision', 'reasoning') order by (role = 'decision') desc, para_no limit 8`, [j.id])).rows;
    paras.sort((a, b) => a.para_no - b.para_no).forEach((p) => passages.push(paragraphPassage(j, p, cites)));
  }
  return { passages };
}

// ---------------------------------------------------------------- check_citation
async function checkCitation(db, { citation }) {
  const norm = normCitation(citation);
  if (!norm) return { notFound: { reason: 'empty', message: NOT_FOUND } };
  const hit = (await db.query(
    `select j.id, j.passage_id, j.case_name, j.court, j.decided_on, j.summary, j.status, j.review_status, j.reviewed_at, c.citation as matched, j.bench, j.source_name,
            (select count(*)::int from public.law_judgment_paragraphs p where p.judgment_id = j.id) as paragraph_count
       from public.law_judgment_citations c join public.law_judgments j on j.id = c.judgment_id where c.citation_norm = $1`, [norm])).rows[0];
  if (!hit) return { notFound: { reason: 'unknown_citation', message: `"${citation}" is not a citation of any judgment in the library. It may be invalid or simply not in the library. Do not cite it.` } };
  if (hit.review_status !== 'approved') return { notFound: { reason: 'not_reviewed', message: `"${citation}" is in the library but has not been reviewed yet, so it cannot be verified. Do not cite it.` } };
  const p = await judgmentPassage(db, hit, { text: `Verified: "${hit.matched}" is a citation of ${hit.case_name}, ${hit.court}.` });
  p.meta.matchedForm = hit.matched; p.meta.exists = true;
  return { passages: [p] };
}

// ---------------------------------------------------------------- search_judgments
async function searchJudgments(db, { query, court, yearFrom, yearTo, onlyHeld = false, limit = 8 }) {
  const args = [query]; let where = `j.review_status = 'approved' and p.search @@ q.q`;
  if (court) { args.push(String(court).replace(/[\\%_]/g, '\\$&')); where += ` and j.court ilike '%' || $${args.length} || '%' escape '\\'`; }
  if (yearFrom) { args.push(`${yearFrom}-01-01`); where += ` and j.decided_on >= $${args.length}::date`; }
  if (yearTo) { args.push(`${yearTo}-12-31`); where += ` and j.decided_on <= $${args.length}::date`; }
  if (onlyHeld) where += ` and p.role in ('reasoning', 'decision')`;
  args.push(limit);
  const hits = (await db.query(
    `select j.id, j.passage_id, j.case_name, j.court, j.decided_on, j.status, p.para_no, p.role, p.text,
            ts_rank(p.search, q.q) * case when p.role in ('reasoning', 'decision') then 1.0 else 0.5 end as rank
       from public.law_judgment_paragraphs p join public.law_judgments j on j.id = p.judgment_id, (select ${L.tsq('$1')} as q) q
      where ${where} order by rank desc, j.decided_on desc nulls last, p.para_no limit $${args.length}`, args)).rows;
  const passages = [];
  for (const h of hits) { const cites = await citationsOf(db, h.id); passages.push(paragraphPassage(h, h, cites)); }
  if (passages.length < limit && !onlyHeld) {
    // Cases whose name or summary matches but whose paragraphs are not in the library yet: name them, flagged as summary only.
    const have = new Set(hits.map((h) => h.id));
    const fa = [query]; let fw = '';
    if (court) { fa.push(String(court).replace(/[\\%_]/g, '\\$&')); fw += ` and j.court ilike '%' || $${fa.length} || '%' escape '\\'`; }
    if (yearFrom) { fa.push(`${yearFrom}-01-01`); fw += ` and j.decided_on >= $${fa.length}::date`; }
    if (yearTo) { fa.push(`${yearTo}-12-31`); fw += ` and j.decided_on <= $${fa.length}::date`; }
    const more = (await db.query(`${JUDGMENT_SQL} and to_tsvector('english', j.case_name || ' ' || j.summary) @@ ${L.tsq('$1')}${fw} order by j.decided_on desc nulls last limit 5`, fa)).rows;
    for (const j of more) if (!have.has(j.id) && passages.length < limit) passages.push(await judgmentPassage(db, j));
  }
  return passages.length ? { passages } : { notFound: { reason: 'no_match', message: NOT_FOUND } };
}

// ---------------------------------------------------------------- tool definitions
const tools = [
  {
    name: 'get_judgment',
    description: 'Fetch one judgment from the library by any citation form (neutral, SCR, SCC, AIR), by its ID, or by case name. Returns the case record (all citations, court, date, status, and which case overruled it, if any) and its key reasoning and decision paragraphs. Only paragraphs with canQuoteAsHeld=true may be presented as what the court held.',
    schema: z.object({ citation: z.string().trim().min(3).max(120).optional(), id: z.string().trim().min(3).max(120).optional().describe('A source ID such as jud:2024-insc-123'), caseName: z.string().trim().min(2).max(200).optional(), includeParagraphs: z.boolean().optional() }).strict()
      .refine((v) => [v.citation, v.id, v.caseName].filter(Boolean).length === 1, 'Give exactly one of citation, id or caseName'),
    run: (input, ctx) => getJudgment(ctx.db || defaultDb, input),
  },
  {
    name: 'check_citation',
    description: 'Check whether a case citation exists in the library and is the official form of a real judgment, and whether that judgment has been overruled. Call this before you give ANY case citation in an answer. If it is not found, do not cite it.',
    schema: z.object({ citation: z.string().trim().min(3).max(120).describe('The citation as written, e.g. "2024 INSC 123" or "(2017) 10 SCC 1"') }).strict(),
    run: (input, ctx) => checkCitation(ctx.db || defaultDb, input),
  },
  {
    name: 'search_judgments',
    description: 'Search judgment paragraphs for what courts have said about a topic. Each hit is one paragraph with its case, paragraph number and role (facts, argument, reasoning, decision). Only canQuoteAsHeld=true paragraphs may be presented as what the court held; facts and arguments must be labelled as such.',
    schema: z.object({ query: z.string().trim().min(2).max(300), court: z.string().trim().min(2).max(100).optional(), yearFrom: z.number().int().min(1800).max(2100).optional(), yearTo: z.number().int().min(1800).max(2100).optional(), onlyHeld: z.boolean().optional().describe('Only reasoning and decision paragraphs'), limit: z.number().int().min(1).max(15).optional() }).strict(),
    run: (input, ctx) => searchJudgments(ctx.db || defaultDb, input),
  },
];

module.exports = { tools, getJudgment, checkCitation, searchJudgments, normCitation };
