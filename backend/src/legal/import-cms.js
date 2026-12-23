// Copies the CMS acts, sections, old-to-new pairs and judgments (cms_* tables) into the Ask Senior legal library (law_* tables, migration 013).
//
// What it does NOT do, on purpose:
//   * It never imports the learner-friendly "plain" summary as section text. The library holds the statute's exact wording, because
//     quotations are checked against it; a paraphrase would make a wrong quotation "pass". A section gets a version and a part only
//     when the CMS row has real statutory text (cms_act_sections.text), and the act has a known in-force date.
//   * It never approves anything. Every row is created as a draft; an admin approves it in the CMS, and only approved rows are served.
//   * It never changes an approved row. Re-running is safe: drafts are refreshed from the CMS, approved rows are left alone.
//   * It does not guess ranges. "IPC 299-300 -> BNS 100-101" and similar are reported for a person to map section by section.
//
// db = { query(sql, params), transaction(fn) } (same shape as src/config/database.js).
const NEW_ACTS_IN_FORCE = { COI: '1950-01-26', BNS: '2024-07-01', BNSS: '2024-07-01', BSA: '2024-07-01' };
const REPEALED_ON = '2024-07-01';
// Old laws that appear in the old-to-new table, and the new law that replaced each (from 1 July 2024).
const OLD_ACTS = {
  IPC: { title: 'Indian Penal Code, 1860', year: 1860, replacedBy: 'BNS' },
  CrPC: { title: 'Code of Criminal Procedure, 1973', year: 1973, replacedBy: 'BNSS' },
  IEA: { title: 'Indian Evidence Act, 1872', year: 1872, replacedBy: 'BSA' },
};
const OLD_PREFIX = { IPC: 'IPC', CRPC: 'CrPC', 'EVIDENCE ACT': 'IEA', IEA: 'IEA' };
const NEW_CODES = new Set(['BNS', 'BNSS', 'BSA']);

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** "IPC 302" -> { act: 'IPC', section: '302' }; ranges, lists and unknown prefixes -> { problem }. */
function parseRef(ref, side) {
  const m = /^(.+?)\s+(\S+)$/.exec(String(ref || '').trim());
  if (!m) return { problem: `cannot read "${ref}"` };
  const prefix = m[1].trim().toUpperCase();
  const act = side === 'old' ? OLD_PREFIX[prefix] : (NEW_CODES.has(prefix) ? prefix : null);
  if (!act) return { problem: `unknown ${side} law "${m[1]}"` };
  if (/[-–,]/.test(m[2])) return { problem: `"${ref}" is a range or list` };
  return { act, section: m[2] };
}

function citationKind(c) {
  if (/INSC/i.test(c)) return 'neutral';
  if (/\bSCR\b/i.test(c)) return 'scr';
  if (/\bSCC\b/i.test(c)) return 'scc';
  if (/^\s*AIR\b/i.test(c)) return 'air';
  return 'other';
}

function isoDate(s) {
  if (!s) return null;
  const d = new Date(`${s} UTC`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

// A deliberately conservative guess; every row is a draft that an admin reviews.
const relationOf = (change) => (/^(definitions?\s+|punishment structure\s+)?carried over\.?$/i.test(String(change || '').trim()) ? 'same' : 'changed');

async function readCms(db) {
  const q = async (sql) => (await db.query(sql)).rows;
  return {
    acts: await q('select id, code, title, year, replaces, kind from public.cms_acts order by position'),
    sections: await q('select act_id, id, number, title, part, text from public.cms_act_sections order by act_id, position'),
    oldNew: await q('select id, old_ref, new_ref, topic, change from public.cms_old_new order by position'),
    judgments: await q('select id, title, court, date, citation, summary from public.cms_judgments order by position'),
  };
}

/** Pure: turns the CMS rows into what should exist in the library, plus everything a person should look at. */
function buildPlan(cms) {
  const warnings = [];
  const plan = { acts: [], sections: [], versions: [], oldActs: [], oldNew: [], judgments: [], citations: [], skipped: { ranges: [], plainOnly: 0, noDate: [], unknownRefs: [] }, warnings };

  const codes = new Set();
  for (const a of cms.acts) {
    const code = String(a.code || '').trim();
    if (!/^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$/.test(code)) { warnings.push(`act ${a.id}: code "${a.code}" is not usable, skipped`); continue; }
    if (codes.has(code)) { warnings.push(`act ${a.id}: duplicate code ${code}, skipped`); continue; }
    codes.add(code);
    plan.acts.push({ cmsRef: a.id, code, title: a.title, year: a.year || null, inForceFrom: NEW_ACTS_IN_FORCE[code] || null });
  }
  const actByCms = new Map(plan.acts.map((a) => [a.cmsRef, a]));

  const passageSeen = new Set();
  for (const s of cms.sections) {
    const act = actByCms.get(s.act_id);
    if (!act) continue;
    const number = String(s.number || '').trim();
    if (!number || number.length > 20) { warnings.push(`section ${s.id}: number "${s.number}" is not usable, skipped`); continue; }
    const passageId = `${slug(act.code)}-${slug(number)}`;
    if (!slug(number) || passageSeen.has(passageId)) { warnings.push(`section ${s.id}: passage id ${passageId} is not unique, skipped`); continue; }
    passageSeen.add(passageId);
    plan.sections.push({ actCode: act.code, cmsRef: s.id, number, heading: String(s.title || '').slice(0, 500), chapter: s.part ? String(s.part).slice(0, 300) : null, passageId, position: plan.sections.length });
    const text = String(s.text || '').trim();
    if (!text) { plan.skipped.plainOnly += 1; continue; }
    if (!act.inForceFrom) { plan.skipped.noDate.push(`${act.code} ${number}`); continue; }
    plan.versions.push({ passageId, text, validFrom: act.inForceFrom });
  }

  const needOld = new Set();
  for (const r of cms.oldNew) {
    const o = parseRef(r.old_ref, 'old'); const n = parseRef(r.new_ref, 'new');
    if (o.problem || n.problem) {
      const why = o.problem || n.problem;
      (/range or list/.test(why) ? plan.skipped.ranges : plan.skipped.unknownRefs).push(`${r.old_ref} -> ${r.new_ref} (${why})`);
      continue;
    }
    needOld.add(o.act);
    plan.oldNew.push({ cmsRef: r.id, oldAct: o.act, oldSection: o.section, newAct: n.act, newSection: n.section, relation: relationOf(r.change), note: [r.topic, r.change].filter(Boolean).join(': ').slice(0, 2000) });
  }
  for (const code of needOld) {
    const info = OLD_ACTS[code];
    plan.oldActs.push({ code, title: info.title, year: info.year, repealedOn: REPEALED_ON, replacedBy: info.replacedBy });
  }
  for (const m of plan.oldNew) if (!codes.has(m.newAct)) warnings.push(`old-to-new ${m.oldAct} ${m.oldSection}: ${m.newAct} is not in cms_acts, the row will fail unless that act is added first`);

  const norms = new Map();
  for (const j of cms.judgments) {
    const passageId = `jud-${slug(j.id)}`;
    plan.judgments.push({ cmsRef: j.id, passageId, caseName: j.title, court: j.court || 'Unknown', decidedOn: isoDate(j.date), summary: String(j.summary || '').slice(0, 5000) });
    const cite = String(j.citation || '').trim();
    if (!cite) { warnings.push(`judgment ${j.id}: no citation`); continue; }
    const norm = cite.toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (norms.has(norm)) { warnings.push(`judgment ${j.id}: citation "${cite}" is also used by ${norms.get(norm)}, citation skipped`); continue; }
    norms.set(norm, j.id);
    plan.citations.push({ passageId, kind: citationKind(cite), citation: cite });
  }
  return plan;
}

async function applyPlan(tx, plan) {
  const done = { acts: 0, sections: 0, versions: 0, oldActs: 0, oldNew: 0, judgments: 0, citations: 0, approvedUntouched: 0 };
  const one = async (sql, p) => (await tx.query(sql, p)).rows[0];

  const actId = new Map(); const lockedActs = new Set();
  const upsertAct = async ({ code, title, year, inForceFrom, repealedOn, cmsRef }) => {
    let row = await one(`select id, review_status from public.law_acts where code = $1 and state is null`, [code]);
    if (!row) {
      row = await one(`insert into public.law_acts (code, title, year, in_force_from, repealed_on, cms_ref) values ($1, $2, $3, $4, $5, $6) returning id, review_status`, [code, title, year, inForceFrom || null, repealedOn || null, cmsRef || null]);
      done.acts += 1;
    } else if (row.review_status === 'approved') {
      lockedActs.add(row.id); done.approvedUntouched += 1;
    } else {
      await tx.query(`update public.law_acts set title = $2, year = $3, in_force_from = coalesce($4, in_force_from), repealed_on = coalesce($5, repealed_on), cms_ref = coalesce($6, cms_ref) where id = $1`, [row.id, title, year, inForceFrom || null, repealedOn || null, cmsRef || null]);
    }
    actId.set(code, row.id);
  };
  for (const a of plan.acts) await upsertAct(a);
  for (const a of plan.oldActs) { if (!actId.has(a.code)) { await upsertAct({ ...a, inForceFrom: null }); done.oldActs += 1; } }
  for (const a of plan.oldActs) { // IPC -> BNS: link the repealed act to its replacement
    const to = actId.get(a.replacedBy);
    if (to && !lockedActs.has(actId.get(a.code))) await tx.query('update public.law_acts set replaced_by_id = $2 where id = $1', [actId.get(a.code), to]);
  }

  const sectionId = new Map();
  for (const s of plan.sections) {
    const aid = actId.get(s.actCode);
    if (!aid || lockedActs.has(aid)) continue;
    let row = await one('select id from public.law_sections where act_id = $1 and number = $2', [aid, s.number]);
    if (!row) { row = await one(`insert into public.law_sections (act_id, number, heading, chapter, position, passage_id, cms_ref) values ($1, $2, $3, $4, $5, $6, $7) returning id`, [aid, s.number, s.heading, s.chapter, s.position, s.passageId, s.cmsRef]); done.sections += 1; }
    else await tx.query('update public.law_sections set heading = $2, chapter = $3, position = $4, cms_ref = $5 where id = $1', [row.id, s.heading, s.chapter, s.position, s.cmsRef]);
    sectionId.set(s.passageId, row.id);
  }
  for (const v of plan.versions) {
    const sid = sectionId.get(v.passageId);
    if (!sid) continue;
    if (await one('select 1 as x from public.law_section_versions where section_id = $1', [sid])) continue; // never rewrite existing statutory text
    const ver = await one(`insert into public.law_section_versions (section_id, version, text, valid_from) values ($1, 1, $2, $3) returning id`, [sid, v.text, v.validFrom]);
    await tx.query(`insert into public.law_section_parts (version_id, label, position, text, passage_id) values ($1, '', 0, $2, $3)`, [ver.id, v.text, v.passageId]);
    done.versions += 1;
  }

  for (const m of plan.oldNew) {
    const oa = actId.get(m.oldAct); const na = actId.get(m.newAct);
    if (!oa || !na) continue;
    const row = await one('select id, review_status from public.law_old_new_map where old_act_id = $1 and old_section = $2 and new_act_id = $3 and new_section = $4', [oa, m.oldSection, na, m.newSection]);
    if (!row) { await tx.query(`insert into public.law_old_new_map (old_act_id, old_section, new_act_id, new_section, relation, change_note, cms_ref) values ($1, $2, $3, $4, $5, $6, $7)`, [oa, m.oldSection, na, m.newSection, m.relation, m.note, m.cmsRef]); done.oldNew += 1; }
    else if (row.review_status === 'approved') done.approvedUntouched += 1;
    else await tx.query('update public.law_old_new_map set relation = $2, change_note = $3, cms_ref = $4 where id = $1', [row.id, m.relation, m.note, m.cmsRef]);
  }

  const judgmentId = new Map(); const lockedJudgments = new Set();
  for (const j of plan.judgments) {
    let row = await one('select id, review_status from public.law_judgments where passage_id = $1', [j.passageId]);
    if (!row) { row = await one(`insert into public.law_judgments (passage_id, case_name, court, decided_on, summary, cms_ref, source_name) values ($1, $2, $3, $4, $5, $6, 'Nyaya CMS') returning id, review_status`, [j.passageId, j.caseName, j.court, j.decidedOn, j.summary, j.cmsRef]); done.judgments += 1; }
    else if (row.review_status === 'approved') { lockedJudgments.add(row.id); done.approvedUntouched += 1; }
    else await tx.query('update public.law_judgments set case_name = $2, court = $3, decided_on = $4, summary = $5, cms_ref = $6 where id = $1', [row.id, j.caseName, j.court, j.decidedOn, j.summary, j.cmsRef]);
    judgmentId.set(j.passageId, row.id);
  }
  for (const c of plan.citations) {
    const jid = judgmentId.get(c.passageId);
    if (!jid || lockedJudgments.has(jid)) continue;
    const norm = c.citation.toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (await one('select 1 as x from public.law_judgment_citations where citation_norm = $1', [norm])) continue;
    await tx.query('insert into public.law_judgment_citations (judgment_id, kind, citation) values ($1, $2, $3)', [jid, c.kind, c.citation]);
    done.citations += 1;
  }
  return done;
}

/** Dry run (apply = false) reads only. With apply = true everything is written in one transaction. */
async function importFromCms(db, { apply = false } = {}) {
  const cms = await readCms(db);
  if (!cms.acts.length && !cms.oldNew.length && !cms.judgments.length) {
    return { status: 'no-source', message: 'cms_acts, cms_old_new and cms_judgments are all empty. Run "npm run backfill:cms" first (or seed the CMS content).' };
  }
  const plan = buildPlan(cms);
  const summary = { acts: plan.acts.length, sections: plan.sections.length, sectionsWithExactText: plan.versions.length, oldActs: plan.oldActs.length, oldNew: plan.oldNew.length, judgments: plan.judgments.length, citations: plan.citations.length };
  const report = { summary, skipped: plan.skipped, warnings: plan.warnings };
  if (!apply) return { status: 'dry-run', ...report };
  const done = await db.transaction((tx) => applyPlan(tx, plan));
  return { status: 'imported', ...report, done };
}

module.exports = { importFromCms, buildPlan, parseRef, citationKind, isoDate };
