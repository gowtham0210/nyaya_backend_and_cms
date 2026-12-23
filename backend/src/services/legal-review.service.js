// Legal library review (CMS, admin only): lists the imported draft content and lets an admin approve or un-approve it.
// Only APPROVED rows are served to Ask Senior (views law_sections_current and law_judgments_approved), so this is the gate.
//
// * Approve / un-approve are all-or-nothing: if any item in the request fails, nothing changes and the error names the item.
// * Acts, old-to-new pairs and judgments carry a row_version: the reviewer sends the version they saw (409 if stale, 428 if missing).
//   Section versions have none (their text is never edited after import), so the id alone is enough.
// * A judgment needs at least one citation before it can be approved: without one, nobody can verify a reference to it.
// * Every change writes an audit row (public.cms_audit_log) in the same transaction.
const db = require('../config/database');
const AppError = require('../utils/AppError');
const { escapeLike } = require('../repositories/legal-faq.repository');

const conflict = (message, code, details) => new AppError(message, 409, code, details);

/** One entry per kind: table, audit entity name, whether it has row_version, and the list SQL. */
const KINDS = {
  acts: {
    table: 'public.law_acts', entity: 'law_act', versioned: true,
    search: ['a.code', 'a.title'],
    select: `select a.id, a.code, a.title, a.year, a.jurisdiction, a.state, a.review_status, a.reviewed_at, a.row_version,
        (select count(*)::int from public.law_sections s where s.act_id = a.id) as section_count,
        (select count(*)::int from public.law_section_versions v join public.law_sections s on s.id = v.section_id where s.act_id = a.id) as version_count,
        (select count(*)::int from public.law_section_versions v join public.law_sections s on s.id = v.section_id where s.act_id = a.id and v.review_status = 'approved') as approved_version_count,
        (select r.code from public.law_acts r where r.id = a.replaced_by_id) as replaced_by_code
      from public.law_acts a`,
    alias: 'a', order: 'a.code, a.state nulls first',
    view: (r) => ({ id: r.id, code: r.code, title: r.title, year: r.year, jurisdiction: r.jurisdiction, state: r.state, reviewStatus: r.review_status, reviewedAt: r.reviewed_at, rowVersion: r.row_version, sectionCount: r.section_count, versionCount: r.version_count, approvedVersionCount: r.approved_version_count, replacedByCode: r.replaced_by_code }),
  },
  'section-versions': {
    table: 'public.law_section_versions', entity: 'law_section_version', versioned: false,
    search: ['a.code', 's.number', 's.heading', 'v.text'],
    select: `select v.id, a.code as act_code, a.review_status as act_review_status, s.number, s.heading, v.version, v.status, v.valid_from, v.valid_to, v.review_status, v.reviewed_at,
        left(v.text, 400) as text_excerpt, char_length(v.text) as text_length
      from public.law_section_versions v join public.law_sections s on s.id = v.section_id join public.law_acts a on a.id = s.act_id`,
    alias: 'v', order: 'a.code, s.position, s.number, v.version',
    view: (r) => ({ id: r.id, actCode: r.act_code, actReviewStatus: r.act_review_status, number: r.number, heading: r.heading, version: r.version, status: r.status, validFrom: r.valid_from, validTo: r.valid_to, reviewStatus: r.review_status, reviewedAt: r.reviewed_at, textExcerpt: r.text_excerpt, textLength: r.text_length }),
  },
  'old-new': {
    table: 'public.law_old_new_map', entity: 'law_old_new', versioned: true,
    search: ['o.code', 'm.old_section', 'n.code', 'm.new_section', 'm.change_note'],
    select: `select m.id, o.code as old_act, m.old_section, n.code as new_act, m.new_section, m.relation, m.change_note, m.review_status, m.reviewed_at, m.row_version
      from public.law_old_new_map m join public.law_acts o on o.id = m.old_act_id left join public.law_acts n on n.id = m.new_act_id`,
    alias: 'm', order: 'o.code, m.old_section, m.id',
    view: (r) => ({ id: r.id, oldAct: r.old_act, oldSection: r.old_section, newAct: r.new_act, newSection: r.new_section, relation: r.relation, changeNote: r.change_note, reviewStatus: r.review_status, reviewedAt: r.reviewed_at, rowVersion: r.row_version }),
  },
  judgments: {
    table: 'public.law_judgments', entity: 'law_judgment', versioned: true,
    search: ['j.case_name', 'j.court', 'j.passage_id'],
    select: `select j.id, j.passage_id, j.case_name, j.court, j.decided_on, j.status, j.review_status, j.reviewed_at, j.row_version,
        coalesce((select array_agg(c.citation order by c.is_official desc, c.citation) from public.law_judgment_citations c where c.judgment_id = j.id), '{}') as citations,
        (select count(*)::int from public.law_judgment_paragraphs p where p.judgment_id = j.id) as paragraph_count
      from public.law_judgments j`,
    alias: 'j', order: 'j.decided_on desc nulls last, j.case_name',
    view: (r) => ({ id: r.id, passageId: r.passage_id, caseName: r.case_name, court: r.court, decidedOn: r.decided_on, status: r.status, citations: r.citations, paragraphCount: r.paragraph_count, reviewStatus: r.review_status, reviewedAt: r.reviewed_at, rowVersion: r.row_version }),
  },
};

const statusColumn = (k) => `${KINDS[k].alias}.review_status`;

async function summary() {
  const out = {};
  for (const [kind, k] of Object.entries(KINDS)) {
    const rows = (await db.query(`select review_status, count(*)::int as n from ${k.table} group by review_status`)).rows;
    const n = (s) => (rows.find((r) => r.review_status === s) || { n: 0 }).n;
    out[kind] = { draft: n('draft'), approved: n('approved') };
  }
  return out;
}

async function list(kind, { status, q, limit, offset }) {
  const k = KINDS[kind];
  const cond = []; const args = [];
  if (status) { args.push(status); cond.push(`${statusColumn(kind)} = $${args.length}`); }
  if (q) { args.push(escapeLike(q)); cond.push(`(${k.search.map((c) => `${c} ilike '%' || $${args.length} || '%' escape '\\'`).join(' or ')})`); }
  const where = cond.length ? `where ${cond.join(' and ')}` : '';
  const total = (await db.query(`select count(*)::int as n from (${k.select} ${where}) x`, args)).rows[0].n;
  const rows = (await db.query(`${k.select} ${where} order by ${k.order} limit $${args.length + 1} offset $${args.length + 2}`, [...args, limit, offset])).rows;
  return { items: rows.map(k.view), total };
}

/** Approve or un-approve the given rows in ONE transaction. Returns the updated rows as the list view shows them. */
async function review(admin, kind, { action, items }) {
  const k = KINDS[kind];
  const approve = action === 'approve';
  const seen = new Set();
  for (const it of items) {
    if (seen.has(it.id)) throw new AppError('Invalid request', 400, 'VALIDATION_ERROR', [{ field: 'items', message: `${it.id} is listed twice` }]);
    seen.add(it.id);
  }
  return db.transaction(async (tx) => {
    const who = (await tx.query('select email from public.auth_accounts where user_id = $1', [admin.id])).rows[0];
    if (!who || !who.email) throw new AppError('Admin account has no e-mail', 409, 'ADMIN_EMAIL_REQUIRED');
    const ids = [];
    for (const it of items) {
      const cur = (await tx.query(`select * from ${k.table} where id = $1::uuid for update`, [it.id])).rows[0];
      if (!cur) throw new AppError(`Item not found: ${it.id}`, 404, 'NOT_FOUND');
      if (k.versioned) {
        if (it.rowVersion === undefined) throw new AppError(`Send the rowVersion you last saw for ${it.id}. Reload the list first.`, 428, 'PRECONDITION_REQUIRED');
        if (cur.row_version !== it.rowVersion) throw conflict('Someone else changed this item. Reload the list before reviewing.', 'VERSION_CONFLICT', { id: it.id, currentRowVersion: cur.row_version });
      }
      if (approve && kind === 'judgments') {
        const n = (await tx.query('select count(*)::int as n from public.law_judgment_citations where judgment_id = $1', [it.id])).rows[0].n;
        if (!n) throw conflict(`"${cur.case_name}" has no citation, so nobody could verify a reference to it. Add a citation before approving.`, 'NEEDS_CITATION', { id: it.id });
      }
      const next = approve ? 'approved' : 'draft';
      if (cur.review_status !== next) {
        await tx.query(
          `update ${k.table} set review_status = $2, reviewed_by = $3, reviewed_at = ${approve ? 'now()' : 'null'}${k.versioned ? ', row_version = row_version + 1' : ''} where id = $1::uuid`,
          [it.id, next, approve ? admin.id : null]);
        await tx.query(
          `insert into public.cms_audit_log (entity, entity_id, action, actor_id, actor_email, content_version, before, after) values ($1,$2,'update',$3,$4,null,$5::jsonb,$6::jsonb)`,
          [k.entity, it.id, admin.id, who.email, JSON.stringify({ reviewStatus: cur.review_status }), JSON.stringify({ reviewStatus: next })]);
      }
      ids.push(it.id);
    }
    const rows = (await tx.query(`${k.select} where ${k.alias}.id = any($1::uuid[]) order by ${k.order}`, [ids])).rows;
    return rows.map(k.view);
  });
}

module.exports = { summary, list, review, KINDS };
