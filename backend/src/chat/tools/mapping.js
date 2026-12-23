// old_to_new_law: the admin-approved table that maps IPC / CrPC / Evidence Act sections to BNS / BNSS / BSA (and back). READ ONLY.
// A row is served only when an admin approved it (law_old_new_map.review_status = 'approved'). No row means "say so": never guess a number.
const { z } = require('zod');
const defaultDb = require('../../config/database');
const ids = require('../ids');
const L = require('./lookup');

const EFFECTIVE = '2024-07-01'; // BNS, BNSS and BSA replaced IPC, CrPC and the Evidence Act on this date
const NO_ROW = 'There is no approved mapping row for this section. Say that you could not find the old/new equivalent in your sources. Never guess the new number.';

const MAP_SQL = `
  select o.code as old_act, m.old_section, n.code as new_act, m.new_section, m.relation, m.change_note, m.reviewed_at
  from public.law_old_new_map m
  join public.law_acts o on o.id = m.old_act_id
  left join public.law_acts n on n.id = m.new_act_id
  where m.review_status = 'approved'`;

/** Approved rows where this act+section is on the old side (old) or the new side (new). "106" also finds "106(1)". */
async function mappingsFor(db, act, section) {
  const code = L.canonicalAct(act); const sec = L.normSection(section); const base = L.splitSub(section).base;
  const nums = [...new Set([sec, base])];
  const old = (await db.query(`${MAP_SQL} and lower(o.code) = $1 and upper(m.old_section) = any($2::text[]) order by o.code, m.old_section`, [code, nums])).rows;
  const nw = (await db.query(
    `${MAP_SQL} and lower(n.code) = $1 and (upper(m.new_section) = any($2::text[]) or upper(m.new_section) like $3) order by o.code, m.old_section`,
    [code, nums, `${base}(%`])).rows;
  return { old, new: nw };
}

const RELATION_WORDS = { same: 'carried over', changed: 'changed', merged: 'merged with other sections', split: 'split into several sections', omitted: 'omitted from the new law', new: 'new provision' };

function mappingPassage(m) {
  const oldRef = `${m.old_act} ${m.old_section}`;
  const newRef = m.new_act ? `${m.new_act} ${m.new_section}` : null;
  const text = `${oldRef} ${newRef ? `is now ${newRef}` : 'has no equivalent in the new law'} (${RELATION_WORDS[m.relation] || m.relation}).${m.change_note ? ` ${m.change_note}` : ''}`;
  return {
    id: ids.mappingId(m.old_act, m.old_section, m.new_act, m.new_section),
    kind: 'mapping',
    label: `${oldRef} → ${newRef || 'omitted'}`,
    text,
    canQuoteAsHeld: false,
    meta: { oldRef, newRef, relation: m.relation, effectiveFrom: EFFECTIVE, note: 'Offences committed before 1 July 2024 are still dealt with under the old law.', contentDate: L.dateOf(m.reviewed_at) },
  };
}

async function oldToNewLaw(db, { act, section }) {
  const m = await mappingsFor(db, act, section);
  const rows = [...m.old, ...m.new].filter((r, i, all) => all.findIndex((x) => x.old_act === r.old_act && x.old_section === r.old_section && x.new_act === r.new_act && x.new_section === r.new_section) === i);
  if (!rows.length) return { notFound: { reason: 'no_mapping', message: NO_ROW } };
  return { passages: rows.slice(0, 6).map(mappingPassage) };
}

const tools = [{
  name: 'old_to_new_law',
  description: 'Find the new-law equivalent of an old section (IPC to BNS, CrPC to BNSS, Evidence Act to BSA), or the old equivalent of a new one, from the admin-checked mapping table. REQUIRED whenever the learner names an old law. If it finds no row, say so; never guess.',
  schema: z.object({ act: z.string().trim().min(1).max(60).describe('IPC, CrPC, Evidence Act, BNS, BNSS or BSA'), section: z.string().trim().min(1).max(30).describe('Section number, e.g. "302", "304A", "103"') }).strict(),
  run: (input, ctx) => oldToNewLaw(ctx.db || defaultDb, input),
}];

module.exports = { tools, mappingsFor, mappingPassage, oldToNewLaw };
