// Statute tools: get_section and search_law. READ ONLY, and only APPROVED content (law_acts, law_section_versions: review_status = 'approved').
const { z } = require('zod');
const defaultDb = require('../../config/database');
const ids = require('../ids');
const L = require('./lookup');
const { mappingsFor, mappingPassage } = require('./mapping');

const MAX_TEXT = 6000;     // a whole section
const MAX_HIT_TEXT = 1200; // a search hit (the model calls get_section for the rest)
const NOT_FOUND = 'Not found in the library. Say you could not find it in your sources. Do not answer from memory or guess a number.';

const VERSION_SQL = `
  select s.id as section_id, s.number, s.heading, s.chapter, a.id as act_id, a.code as act_code, a.title as act_title, a.jurisdiction, a.state,
         v.id as version_id, v.version, v.text, v.valid_from, v.valid_to, v.status, v.amendment_note, v.reviewed_at
  from public.law_sections s
  join public.law_acts a on a.id = s.act_id and a.review_status = 'approved'
  join public.law_section_versions v on v.section_id = s.id and v.review_status = 'approved'`;
const IN_FORCE = `v.valid_from <= $3::date and (v.valid_to is null or v.valid_to > $3::date)`;

const label = (r, sub = '') => `Sec. ${r.number}${sub} ${r.act_code}${r.heading ? ` · ${r.heading}` : ''}`;

async function sectionPassage(db, r, { asOf, sub, part, mappings }) {
  const { text, truncated } = L.cap(part ? part.text : r.text, MAX_TEXT);
  const m = mappings || (await mappingsFor(db, r.act_code, r.number));
  return {
    id: ids.sectionId(r.act_code, r.number, sub),
    kind: part ? 'section_part' : 'section',
    label: label(r, sub),
    text,
    canQuoteAsHeld: false,
    meta: {
      act: r.act_code, actTitle: r.act_title, section: r.number, subSection: sub || null, heading: r.heading, chapter: r.chapter,
      state: r.state, version: r.version, validFrom: L.dateOf(r.valid_from), validTo: L.dateOf(r.valid_to), status: r.status,
      amendmentNote: r.amendment_note, asOf, contentDate: L.dateOf(r.reviewed_at), truncated,
      oldRefs: m.new.map((x) => `${x.old_act} ${x.old_section}`), newRefs: m.old.filter((x) => x.new_act).map((x) => `${x.new_act} ${x.new_section}`),
    },
  };
}

/** One section as it read on `asOf`. Returns { passages } or { notFound: { reason, message } }. */
async function getSection(db, { act, section, subSection, asOf, state }) {
  const code = L.canonicalAct(act);
  const date = asOf || L.todayISO();
  const whole = L.normSection(section);
  const split = L.splitSub(section);
  const tryNumbers = [...new Set([whole, split.base])];
  let rows = [];
  let usedNumber = whole;
  for (const n of tryNumbers) {
    rows = (await db.query(`${VERSION_SQL} where lower(a.code) = $1 and upper(s.number) = $2 and ${IN_FORCE} order by a.state nulls first, v.version desc`, [code, n, date])).rows;
    if (rows.length) { usedNumber = n; break; }
  }
  let repealedNote = null;
  if (!rows.length) {
    // A repealed section (IPC 302, CrPC 438) is still taught: show its last approved text, clearly marked as no longer in force.
    for (const n of tryNumbers) {
      rows = (await db.query(`${VERSION_SQL} where lower(a.code) = $1 and upper(s.number) = $2 and v.status = 'repealed' and v.valid_to <= $3::date order by v.valid_to desc, v.version desc limit 1`, [code, n, date])).rows;
      if (rows.length) { usedNumber = n; repealedNote = `Repealed: this section stopped applying on ${L.dateOf(rows[0].valid_to)}. It is shown for reference and does not apply to offences committed after that date.`; break; }
    }
  }
  if (!rows.length) return { notFound: await whyMissing(db, code, tryNumbers, date) };

  let pool = rows;
  if (state) pool = rows.filter((r) => String(r.state || '').toLowerCase() === String(state).toLowerCase());
  else if (rows.some((r) => !r.state)) pool = rows.filter((r) => !r.state);
  else return { notFound: { reason: 'needs_state', message: `${act.toUpperCase()} exists for several states (${[...new Set(rows.map((r) => r.state))].join(', ')}). Ask the learner which state; do not guess.` } };
  if (!pool.length) return { notFound: { reason: 'no_state_version', message: `${NOT_FOUND} (No approved text for state "${state}".)` } };
  const r = pool[0];

  const wantSub = L.normLabel(subSection || (usedNumber === split.base && split.sub ? split.sub : ''));
  let part = null;
  const parts = (await db.query('select label, text from public.law_section_parts where version_id = $1 order by position, label', [r.version_id])).rows;
  if (wantSub) {
    part = parts.find((p) => p.label.toLowerCase() === wantSub.toLowerCase());
    if (!part) return { notFound: { reason: 'no_sub_section', message: `Section ${r.number} ${r.act_code} has no sub-section ${wantSub} in the approved text${parts.filter((p) => p.label).length ? ` (it has: ${parts.filter((p) => p.label).map((p) => p.label).join(', ')})` : ''}. Do not guess its content.` } };
  }
  const p = await sectionPassage(db, r, { asOf: date, sub: part ? part.label : '', part });
  p.meta.subSections = parts.map((x) => x.label).filter(Boolean);
  if (repealedNote) { p.meta.repealed = true; p.meta.note = repealedNote; p.text = `${repealedNote}\n\n${p.text}`; }
  return { passages: [p] };
}

/** Why nothing came back, so the model says the right thing (no such act / no such section / section exists but its exact text is not approved yet). */
async function whyMissing(db, code, numbers, date) {
  const act = (await db.query(`select id, review_status from public.law_acts where lower(code) = $1 order by review_status = 'approved' desc limit 1`, [code])).rows[0];
  if (!act || act.review_status !== 'approved') return { reason: 'no_act', message: NOT_FOUND };
  const sec = (await db.query(`select s.id from public.law_sections s join public.law_acts a on a.id = s.act_id and a.review_status = 'approved' where lower(a.code) = $1 and upper(s.number) = any($2::text[]) limit 1`, [code, numbers])).rows[0];
  if (!sec) return { reason: 'no_section', message: NOT_FOUND };
  const any = (await db.query(`select 1 from public.law_section_versions v where v.section_id = $1 and v.review_status = 'approved' limit 1`, [sec.id])).rows[0];
  return any
    ? { reason: 'not_in_force_on_date', message: `No approved version of this section was in force on ${date}. ${NOT_FOUND}` }
    : { reason: 'no_text', message: `This section is in the library but its exact text has not been approved yet, so you cannot state or quote what it says. ${NOT_FOUND}` };
}

// ---------------------------------------------------------------- search_law
/** Reciprocal-rank fusion of several ranked lists of ids (earlier lists win ties). Pure, so it is tested on its own. */
function fuse(lists, k = 60) {
  const score = new Map();
  lists.forEach((list) => list.forEach((id, i) => score.set(id, (score.get(id) || 0) + 1 / (k + i + 1))));
  return [...score.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

async function ftsSections(db, { query, code, date, state, limit }) {
  const args = [query, date];
  let where = `v.review_status = 'approved' and v.valid_from <= $2::date and (v.valid_to is null or v.valid_to > $2::date)
     and (v.search @@ q.q or to_tsvector('english', s.heading) @@ q.q)`;
  if (code) { args.push(code); where += ` and lower(a.code) = $${args.length}`; }
  if (state) { args.push(String(state).toLowerCase()); where += ` and lower(a.state) = $${args.length}`; } else where += ' and a.state is null';
  args.push(limit);
  return (await db.query(
    `select s.id as section_id, s.number, s.heading, s.chapter, a.code as act_code, a.title as act_title, a.jurisdiction, a.state,
            v.id as version_id, v.version, v.text, v.valid_from, v.valid_to, v.status, v.amendment_note, v.reviewed_at,
            ts_rank(v.search, q.q) + ts_rank(to_tsvector('english', s.heading), q.q) * 2 as rank
       from public.law_section_versions v
       join public.law_sections s on s.id = v.section_id
       join public.law_acts a on a.id = s.act_id and a.review_status = 'approved',
       (select ${L.tsq('$1')} as q) q
      where ${where} order by rank desc, a.code, s.position limit $${args.length}`, args)).rows;
}

/** Meaning search (pgvector). Optional: returns [] unless an embeddings function is supplied AND migration 015 exists. */
async function vectorSections(db, { embed, query, code, date, state, limit }) {
  if (typeof embed !== 'function') return [];
  const has = (await db.query("select to_regclass('public.law_section_embeddings') as t")).rows[0].t;
  if (!has) return [];
  const vec = await embed(query);
  const args = [`[${vec.join(',')}]`, date]; let where = `v.review_status = 'approved' and v.valid_from <= $2::date and (v.valid_to is null or v.valid_to > $2::date)`;
  if (code) { args.push(code); where += ` and lower(a.code) = $${args.length}`; }
  if (state) { args.push(String(state).toLowerCase()); where += ` and lower(a.state) = $${args.length}`; } else where += ' and a.state is null';
  args.push(limit);
  return (await db.query(
    `select s.id as section_id, s.number, s.heading, s.chapter, a.code as act_code, a.title as act_title, a.jurisdiction, a.state,
            v.id as version_id, v.version, v.text, v.valid_from, v.valid_to, v.status, v.amendment_note, v.reviewed_at
       from public.law_section_embeddings e
       join public.law_section_versions v on v.id = e.version_id
       join public.law_sections s on s.id = v.section_id
       join public.law_acts a on a.id = s.act_id and a.review_status = 'approved'
      where ${where} order by e.embedding <=> $1::vector limit $${args.length}`, args)).rows;
}

async function searchLaw(db, { query, act, state, asOf, limit = 6 }, ctx = {}) {
  const date = asOf || L.todayISO();
  const code = act ? L.canonicalAct(act) : null;
  const passages = []; const seen = new Set();
  const push = (p) => { if (!seen.has(p.id)) { seen.add(p.id); passages.push(p); } };

  // 1. Exact references named in the question go straight to that record, before any search.
  for (const ref of L.parseRefs(query).slice(0, 4)) {
    if (code && ref.act !== code) continue;
    const r = await getSection(db, { act: ref.act, section: ref.section, asOf: date, state });
    if (r.passages) { r.passages[0].meta.matchedBy = 'exact'; r.passages.forEach(push); }
    const maps = await mappingsFor(db, ref.act, ref.section);
    for (const m of [...maps.old, ...maps.new].slice(0, 2)) push(mappingPassage(m));
  }

  // 2. Word search and meaning search, combined. Both only see approved text in force on the date.
  const [fts, vec] = await Promise.all([
    ftsSections(db, { query, code, date, state, limit: limit * 2 }),
    vectorSections(db, { embed: ctx.embed, query, code, date, state, limit: limit * 2 }),
  ]);
  const byId = new Map([...fts, ...vec].map((r) => [r.version_id, r]));
  for (const vid of fuse([fts.map((r) => r.version_id), vec.map((r) => r.version_id)])) {
    if (passages.length >= limit) break;
    const r = byId.get(vid);
    const maps = await mappingsFor(db, r.act_code, r.number);
    const p = await sectionPassage(db, { ...r, text: r.text }, { asOf: date, sub: '', mappings: maps });
    const c = L.cap(r.text, MAX_HIT_TEXT); p.text = c.text; p.meta.truncated = c.truncated; p.meta.matchedBy = vec.some((x) => x.version_id === vid) ? 'meaning+words' : 'words';
    push(p);
  }
  const out = passages.slice(0, limit);
  return out.length ? { passages: out } : { notFound: { reason: 'no_match', message: NOT_FOUND } };
}

// ---------------------------------------------------------------- tool definitions
const actField = z.string().trim().min(1).max(60).describe('Act code or name, e.g. BNS, BNSS, BSA, IPC, CrPC, Evidence Act, COI (Constitution)');
const stateField = z.string().trim().min(1).max(60).optional().describe('State, only for a state Act or a state amendment');
const asOfField = z.string().trim().refine(L.validDate, 'asOf must be a real date, YYYY-MM-DD').optional().describe('Date the law should be read as of, YYYY-MM-DD. Default: today');

const tools = [
  {
    name: 'get_section',
    description: 'Fetch the exact text of one section (or sub-section) of an Indian Act or Article of the Constitution, as in force on a date. ALWAYS call this before explaining or quoting what a section says. Returns the passage with its source ID.',
    schema: z.object({ act: actField, section: z.string().trim().min(1).max(30).describe('Section or Article number, e.g. "103", "304A", "103(1)", "21"'), subSection: z.string().trim().min(1).max(20).optional().describe('Sub-section, e.g. "(1)" or "1"'), asOf: asOfField, state: stateField }).strict(),
    run: (input, ctx) => getSection(ctx.db || defaultDb, input),
  },
  {
    name: 'search_law',
    description: 'Search the statutes (acts and sections) for a topic or question. Exact references in the query (e.g. "Section 103 BNS", "IPC 302", "Article 21") go straight to that section; otherwise word and meaning search find the best sections in force on the date. Use get_section afterwards for the full text of the one you will cite.',
    schema: z.object({ query: z.string().trim().min(2).max(500), act: actField.optional(), state: stateField, asOf: asOfField, limit: z.number().int().min(1).max(10).optional() }).strict(),
    run: (input, ctx) => searchLaw(ctx.db || defaultDb, input, ctx),
  },
];

module.exports = { tools, getSection, searchLaw, fuse };
