// Bulk import of EXACT statute text from a spreadsheet (CSV) into the Ask Senior legal library (law_* tables, migration 013).
//
// The CMS importer (import-cms.js) only brings headings for most sections, because the CMS holds plain-language summaries. This importer
// is how the real wording gets in: a person copies the official text (India Code, the Gazette) into the CSV template, runs this, and an
// admin then compares each section with the source and approves it in the CMS.
//
// What it does NOT do, on purpose:
//   * It never approves anything. Every version it writes is a DRAFT. Only approved text is served to learners.
//   * It never changes approved text. If an approved version differs from the CSV, the row is reported ("needs a new version") and left alone.
//   * It never creates an act. The act (BNS, COI, ...) must already exist in the library; an unknown act code is an error.
//   * It does not guess. A row with a missing/invalid date, an unreadable section number, an empty or placeholder text is an error,
//     and with apply = true ANY error stops the whole import (nothing is written).
//
// CSV columns (see ../docs/law-text-template.csv): act_code, section_number, heading, text, in_force_from, source_url, chapter
//   required: act_code, section_number, text.  in_force_from defaults to the act's own in-force date.
//
// db = { query(sql, params), transaction(fn) } (same shape as src/config/database.js).

const REQUIRED = ['act_code', 'section_number', 'text'];
const KNOWN = new Set([...REQUIRED, 'heading', 'in_force_from', 'source_url', 'chapter']);
const PLACEHOLDER = /paste the exact text|^\s*todo\s*$|^\s*tbd\s*$|lorem ipsum/i;

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** Minimal RFC 4180 CSV reader: quoted fields, doubled quotes, commas and line breaks inside quotes, optional BOM. */
function parseCsv(input) {
  let s = String(input == null ? '' : input);
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  const rows = []; let row = []; let field = ''; let inQuotes = false; let i = 0; let sawAny = false;
  const endField = () => { row.push(field); field = ''; };
  const endRow = () => { endField(); if (!(row.length === 1 && row[0] === '')) rows.push(row); row = []; };
  while (i < s.length) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i += 2; continue; } inQuotes = false; i += 1; continue; }
      field += c; i += 1; continue;
    }
    if (c === '"' && field === '') { inQuotes = true; sawAny = true; i += 1; continue; }
    if (c === ',') { endField(); i += 1; sawAny = true; continue; }
    if (c === '\r') { if (s[i + 1] === '\n') i += 1; endRow(); i += 1; continue; }
    if (c === '\n') { endRow(); i += 1; continue; }
    field += c; i += 1; sawAny = true;
  }
  if (inQuotes) throw new Error('The CSV has an opening quote that is never closed. Check the cell that starts with a double quote.');
  if (sawAny && (field !== '' || row.length)) endRow();
  return rows;
}

/** "2024-07-01", "01-07-2024" or "01/07/2024" -> "2024-07-01"; anything else (or an impossible date) -> null. */
function parseDate(v) {
  const t = String(v || '').trim();
  let y; let m; let d;
  let x = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (x) [, y, m, d] = x;
  else if ((x = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t))) [, d, m, y] = x;
  else return null;
  const dt = new Date(Date.UTC(+y, +m - 1, +d));
  if (dt.getUTCFullYear() !== +y || dt.getUTCMonth() !== +m - 1 || dt.getUTCDate() !== +d) return null;
  return dt.toISOString().slice(0, 10);
}

/** Exact text, but with line endings made uniform and the ends trimmed (spreadsheets add stray blank lines). */
const cleanText = (t) => String(t || '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').trim();

/** Pure: CSV text -> { rows, errors } where every row is validated but nothing is looked up in the database yet. */
function readRows(csvText) {
  const errors = [];
  const table = parseCsv(csvText);
  if (!table.length) return { rows: [], errors: ['The file is empty.'] };
  const header = table[0].map((h) => String(h).trim().toLowerCase());
  for (const need of REQUIRED) if (!header.includes(need)) errors.push(`Missing column "${need}". Use the template: ${[...KNOWN].join(', ')}.`);
  const unknown = header.filter((h) => h && !KNOWN.has(h));
  const warnings = unknown.length ? [`Ignored unknown column(s): ${unknown.join(', ')}`] : [];
  if (errors.length) return { rows: [], errors, warnings };
  const col = (r, name) => { const k = header.indexOf(name); return k === -1 ? '' : String(r[k] == null ? '' : r[k]); };

  const rows = []; const seen = new Set();
  table.slice(1).forEach((r, idx) => {
    const line = idx + 2; // spreadsheet row number (the header is row 1)
    if (r.every((c) => String(c).trim() === '')) return; // blank row
    const actCode = col(r, 'act_code').trim();
    const number = col(r, 'section_number').trim();
    const text = cleanText(col(r, 'text'));
    const where = `row ${line} (${actCode || '?'} ${number || '?'})`;
    const bad = (msg) => errors.push(`${where}: ${msg}`);
    if (!/^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$/.test(actCode)) return bad(`act_code "${actCode}" is not a valid act code (e.g. BNS, COI).`);
    if (!number || number.length > 20 || !slug(number)) return bad(`section_number "${number}" is empty, too long (max 20) or unreadable.`);
    if (!text) return bad('the text is empty. Paste the exact statute text, or delete the row.');
    if (PLACEHOLDER.test(text)) return bad('the text is still a placeholder. Paste the exact statute text from the official source.');
    if (text.length > 30000) return bad('the text is longer than 30,000 characters. Split it or check that the wrong cell was not pasted.');
    const rawDate = col(r, 'in_force_from').trim();
    const inForceFrom = rawDate ? parseDate(rawDate) : null;
    if (rawDate && !inForceFrom) return bad(`in_force_from "${rawDate}" is not a real date. Use 2024-07-01 or 01-07-2024.`);
    const key = `${actCode.toUpperCase()}|${number.toUpperCase()}`;
    if (seen.has(key)) return bad('this act and section appear more than once in the file.');
    seen.add(key);
    rows.push({ line, actCode, number, heading: col(r, 'heading').trim().slice(0, 500), chapter: col(r, 'chapter').trim().slice(0, 300) || null, text, inForceFrom, sourceUrl: col(r, 'source_url').trim() });
  });
  if (!rows.length && !errors.length) errors.push('The file has a header but no section rows.');
  return { rows, errors, warnings };
}

/** Looks each row up in the library and decides what would happen. Read-only. */
async function buildPlan(db, csvText) {
  const { rows, errors, warnings = [] } = readRows(csvText);
  const plan = { rows: rows.length, createSections: [], createVersions: [], updateDrafts: [], unchanged: [], approvedDiffers: [], noSource: [], errors: [...errors], warnings: [...warnings], items: [] };
  if (!rows.length) return plan;

  const acts = new Map((await db.query('select id, code, in_force_from from public.law_acts where state is null')).rows.map((a) => [a.code.toUpperCase(), a]));
  const nextPos = new Map(); const claimed = new Set();
  for (const r of rows) {
    const act = acts.get(r.actCode.toUpperCase());
    const where = `row ${r.line} (${r.actCode} ${r.number})`;
    if (!act) { plan.errors.push(`${where}: no act with code "${r.actCode}" in the library. Known acts: ${[...acts.values()].map((a) => a.code).join(', ') || 'none'}.`); continue; }
    const validFrom = r.inForceFrom || (act.in_force_from ? new Date(act.in_force_from).toISOString().slice(0, 10) : null);
    if (!validFrom) { plan.errors.push(`${where}: no in_force_from in the file and the act has no in-force date. Add the date to the row.`); continue; }
    if (!r.sourceUrl) plan.noSource.push(`${r.actCode} ${r.number}`);
    const passageId = `${slug(r.actCode)}-${slug(r.number)}`;

    const sec = (await db.query('select id, heading, passage_id from public.law_sections where act_id = $1 and number = $2', [act.id, r.number])).rows[0];
    const item = { ...r, actId: act.id, validFrom, passageId, sectionId: sec ? sec.id : null, action: null, versionId: null };
    if (!sec) {
      if (claimed.has(passageId) || (await db.query('select 1 from public.law_sections where passage_id = $1', [passageId])).rows.length) { plan.errors.push(`${where}: passage id ${passageId} is already used by another section.`); continue; }
      claimed.add(passageId);
      if (!nextPos.has(act.id)) nextPos.set(act.id, +(await db.query('select coalesce(max(position), -1) + 1 as p from public.law_sections where act_id = $1', [act.id])).rows[0].p);
      item.position = nextPos.get(act.id); nextPos.set(act.id, item.position + 1);
      item.action = 'create'; plan.createSections.push(`${r.actCode} ${r.number}`); plan.createVersions.push(`${r.actCode} ${r.number}`);
    } else {
      item.passageId = sec.passage_id;
      const cur = (await db.query('select id, text, review_status, valid_from from public.law_section_versions where section_id = $1 order by (valid_to is null) desc, version desc limit 1', [sec.id])).rows[0];
      if (!cur) { item.action = 'add-version'; plan.createVersions.push(`${r.actCode} ${r.number}`); }
      else if (cleanText(cur.text) === r.text) { item.action = 'unchanged'; plan.unchanged.push(`${r.actCode} ${r.number}`); }
      else if (cur.review_status === 'approved') { item.action = 'approved-differs'; plan.approvedDiffers.push(`${r.actCode} ${r.number}`); }
      else { item.action = 'update-draft'; item.versionId = cur.id; plan.updateDrafts.push(`${r.actCode} ${r.number}`); }
    }
    plan.items.push(item);
  }
  return plan;
}

async function applyPlan(tx, plan) {
  const done = { sections: 0, versions: 0, draftsUpdated: 0 };
  const one = async (sql, p) => (await tx.query(sql, p)).rows[0];
  for (const it of plan.items) {
    if (it.action === 'unchanged' || it.action === 'approved-differs') continue;
    let sectionId = it.sectionId;
    if (it.action === 'create') {
      const s = await one('insert into public.law_sections (act_id, number, heading, chapter, position, passage_id) values ($1, $2, $3, $4, $5, $6) returning id', [it.actId, it.number, it.heading, it.chapter, it.position, it.passageId]);
      sectionId = s.id; done.sections += 1;
    } else if (it.heading || it.chapter) {
      await tx.query('update public.law_sections set heading = case when $2 <> \'\' then $2 else heading end, chapter = coalesce($3, chapter), updated_at = now() where id = $1', [sectionId, it.heading, it.chapter]);
    }
    if (it.action === 'update-draft') {
      await tx.query('update public.law_section_versions set text = $2, valid_from = $3, updated_at = now() where id = $1 and review_status = \'draft\'', [it.versionId, it.text, it.validFrom]);
      await tx.query('update public.law_section_parts set text = $2 where version_id = $1 and label = \'\'', [it.versionId, it.text]);
      done.draftsUpdated += 1;
    } else { // create or add-version
      const ver = await one('insert into public.law_section_versions (section_id, version, text, valid_from) values ($1, coalesce((select max(version) from public.law_section_versions where section_id = $1), 0) + 1, $2, $3) returning id', [sectionId, it.text, it.validFrom]);
      await tx.query('insert into public.law_section_parts (version_id, label, position, text, passage_id) values ($1, \'\', 0, $2, $3)', [ver.id, it.text, it.passageId]);
      done.versions += 1;
    }
  }
  return done;
}

/** Dry run (apply = false) reads only. With apply = true everything is written in ONE transaction, and only if the file has no errors. */
async function importLawText(db, csvText, { apply = false } = {}) {
  const plan = await buildPlan(db, csvText);
  const summary = {
    rows: plan.rows, createSections: plan.createSections.length, createVersions: plan.createVersions.length, updateDrafts: plan.updateDrafts.length,
    unchanged: plan.unchanged.length, approvedDiffers: plan.approvedDiffers, noSource: plan.noSource, errors: plan.errors, warnings: plan.warnings,
  };
  if (plan.errors.length) return { status: apply ? 'refused' : 'dry-run-errors', summary };
  if (!apply) return { status: 'dry-run', summary };
  const done = await db.transaction((tx) => applyPlan(tx, plan));
  return { status: 'applied', summary, done };
}

module.exports = { parseCsv, parseDate, cleanText, readRows, buildPlan, importLawText };
