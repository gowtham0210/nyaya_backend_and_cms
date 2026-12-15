// Excel upload for the bulk APIs. The same template columns, parsing and duplicate rules as the React CMS bulk upload (cms-web/src/bulk.ts),
// done on the server so the file can be sent straight to the API (multipart field "file"). The parsed rows go through the SAME bulk
// service as the JSON endpoints: same validation, same transaction, same atomic / partial modes, same result shape.
//
// An Excel file carries no rowVersion, so a row whose id already exists replaces the stored item as it is at that moment (inside the
// transaction). Duplicates (2 or more key fields equal to a stored item or an earlier row) are skipped and reported, as in the CMS.
const XLSX = require('xlsx');
const AppError = require('../utils/AppError');
const builtin = require('../data/seed/builtin.json');
const items = require('./cms-items.service');
const cms = require('./cms.service');

const KINDS = {
  questions: 'questions', flashcards: 'flashcards', tips: 'tips', 'old-new': 'oldNew', 'act-sections': 'laws', judgments: 'judgments',
  feed: 'updates', 'daily-quizzes': 'dailyQuizzes', opponents: 'opponents', league: 'league', exams: 'exam',
};
const MAX_FILE_BYTES = 5 * 1024 * 1024;

// ---------------------------------------------------------------- helpers
const s = (r, i) => String(r[i] ?? '').trim();
const isBlank = (r) => r.every((c) => String(c ?? '').trim() === '');
const list = (v) => v.split(',').map((e) => e.trim()).filter(Boolean);
const int = (v, d) => { const n = parseFloat(v); return Number.isFinite(n) ? Math.round(n) : d; };
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const norm = (v) => v.toLowerCase().replace(/\s+/g, ' ').replace(/^[\s.,;:!?]+|[\s.,;:!?]+$/g, '');
let seq = 0;
const newId = (p, row) => `${p}-${Date.now().toString(36)}${(seq++).toString(36)}-${row}`;
const rowsOf = (ws) => XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false });
const same = (a, b) => Object.keys(a).filter((k) => a[k] && b[k] === a[k]);
const findSubject = (v) => builtin.subjects.find((x) => x.id.toLowerCase() === v.trim().toLowerCase() || x.code.toLowerCase() === v.trim().toLowerCase());
const FEED_KINDS = [['highCourt', 'High Court'], ['supremeCourt', 'Supreme Court'], ['news', 'Legal news'], ['article', 'Article'], ['bill', 'Law & policy']];

const out = (p = {}) => ({ items: [], rows: [], updated: 0, skipped: [], errors: [], examQuestions: [], ...p });
const fail = (m) => out({ errors: [m] });

/** 2 or more matching key fields = duplicate; an existing id = update. */
function dedupe(parsed, existing, fields, title, idOf) {
  const ids = new Set(idOf ? existing.map(idOf) : []);
  let known = existing.map((e) => [fields(e), title(e), 'existing item', idOf ? idOf(e) : undefined]);
  const keep = [];
  const skipped = [];
  let updated = 0;
  for (const [row, item] of parsed) {
    const id = idOf ? idOf(item) : undefined;
    if (id !== undefined && ids.has(id)) {
      updated++;
      keep.push([row, item]);
      known = known.filter((k) => k[3] !== id);
      known.push([fields(item), title(item), `row ${row}`, id]);
      continue;
    }
    const f = fields(item);
    let reason = null;
    for (const k of known) {
      const m = same(f, k[0]);
      if (m.length >= 2) { reason = `Duplicate of ${k[2]} "${k[1]}": same ${m.join(', ')}`; break; }
    }
    if (reason) skipped.push({ row, item: title(item), reason });
    else { keep.push([row, item]); known.push([f, title(item), `row ${row}`, id]); }
  }
  return { keep, skipped, updated };
}

const qFields = (q) => ({ 'Question text': norm(q.stem), Options: norm(q.options.join('|')), Explanation: norm(q.explanation ?? '') });

function parseQuestion(r, o, line, errors) {
  const subj = findSubject(s(r, o + 1));
  const stem = s(r, o + 3);
  const opts = [4, 5, 6, 7].map((i) => s(r, o + i));
  const letter = s(r, o + 8).toUpperCase();
  const answer = letter ? 'ABCD'.indexOf(letter[0]) : -1;
  const problems = [
    ...(subj ? [] : [`unknown subject "${s(r, o + 1)}"`]),
    ...(stem ? [] : ['question text is empty']),
    ...(opts[0] && opts[1] ? [] : ['Option A and B are required']),
    ...(answer < 0 ? ['Correct must be A, B, C or D'] : opts[answer] ? [] : ['Correct points to an empty option']),
  ];
  if (problems.length) { errors.push(`Row ${line}: ${problems.join('; ')}`); return null; }
  let n = opts.length;
  while (n > 2 && !opts[n - 1]) n--;
  const options = opts.slice(0, n);
  if (options.some((e) => !e)) { errors.push(`Row ${line}: an option in the middle is empty`); return null; }
  return { id: s(r, o) || newId('q', line), subjectId: subj.id, topic: s(r, o + 2), stem, options, answer, explanation: s(r, o + 9), refs: list(s(r, o + 11)), passageId: null, section: null, difficulty: clamp(int(s(r, o + 10), 1), 1, 3), chosenPct: 0, memoryTrick: s(r, o + 12) || null };
}

// ---------------------------------------------------------------- parsing (d = the content document as it is now)
function parse(kind, wb, d) {
  if (!wb.SheetNames.length) return fail('The file has no sheets.');
  if (kind === 'exam') return parseExam(wb, d);
  const all = rowsOf(wb.Sheets[wb.SheetNames[0]]);
  const rows = all.map((r, i) => [i + 1, r]).slice(1).filter(([, r]) => !isBlank(r));
  if (!rows.length) return fail('No data rows found under the header row.');
  const errors = [];
  const qIds = new Set(d.questions.map((q) => q.id));
  const idsOk = (ids, row, what) => {
    const missing = ids.filter((i) => !qIds.has(i));
    if (!missing.length) return true;
    errors.push(`Row ${row}: ${what} not found in the question bank: ${missing.join(', ')}`);
    return false;
  };
  const done = (p, existing, f, t, id) => {
    const r = dedupe(p, existing, f, t, id);
    return out({ items: r.keep.map((k) => k[1]), rows: r.keep.map((k) => k[0]), updated: r.updated, skipped: r.skipped, errors });
  };
  const p = [];
  switch (kind) {
    case 'questions':
      for (const [row, r] of rows) { const q = parseQuestion(r, 0, row, errors); if (q) p.push([row, q]); }
      return done(p, d.questions, qFields, (q) => q.stem, (q) => q.id);
    case 'flashcards':
      for (const [row, r] of rows) {
        const sub = findSubject(s(r, 1));
        if (!sub) errors.push(`Row ${row}: unknown subject "${s(r, 1)}"`);
        else if (!s(r, 2) || !s(r, 3)) errors.push(`Row ${row}: Front and Back are required`);
        else p.push([row, { id: s(r, 0) || newId('fc', row), front: s(r, 2), back: s(r, 3), subjectId: sub.id, ref: s(r, 4) }]);
      }
      return done(p, d.flashcards, (f) => ({ Front: norm(f.front), Back: norm(f.back), Reference: norm(f.ref ?? '') }), (f) => f.front, (f) => f.id);
    case 'tips':
      for (const [row, r] of rows) {
        if (!s(r, 1) || !s(r, 2)) errors.push(`Row ${row}: Title and Text are required`);
        else p.push([row, { id: s(r, 0) || newId('tip', row), title: s(r, 1), body: s(r, 2), ref: s(r, 3), category: s(r, 4), date: s(r, 5) || 'Today', example: s(r, 6) }]);
      }
      return done(p, d.tips, (t) => ({ Title: norm(t.title), Text: norm(t.body ?? ''), Reference: norm(t.ref ?? '') }), (t) => t.title, (t) => t.id);
    case 'oldNew':
      for (const [row, r] of rows) {
        if (!s(r, 0) || !s(r, 1)) errors.push(`Row ${row}: Old reference and New reference are required`);
        else p.push([row, { oldRef: s(r, 0), newRef: s(r, 1), topic: s(r, 2), change: s(r, 3) }]);
      }
      return done(p, d.oldNew, (o) => ({ 'Old reference': norm(o.oldRef), 'New reference': norm(o.newRef), Topic: norm(o.topic ?? '') }), (o) => `${o.oldRef} → ${o.newRef}`);
    case 'laws': {
      const existing = d.acts.flatMap((a) => (a.sections || []).map((x) => ({ actId: a.id, section: x })));
      for (const [row, r] of rows) {
        const k = s(r, 0).toLowerCase();
        const act = d.acts.find((a) => a.id.toLowerCase() === k || String(a.code).toLowerCase() === k);
        if (!act) errors.push(`Row ${row}: unknown act "${s(r, 0)}"`);
        else if (!s(r, 1) || !s(r, 2)) errors.push(`Row ${row}: Section number and Title are required`);
        else p.push([row, { actId: act.id, section: { id: `${act.id}-${s(r, 1)}`, number: s(r, 1), title: s(r, 2), plain: s(r, 3), part: s(r, 4), text: s(r, 5), oldRef: s(r, 6), example: s(r, 7), keywords: list(s(r, 8)) } }]);
      }
      const lf = (x) => ({ 'Section number': `${x.actId}|${norm(x.section.number ?? '')}`, Title: `${x.actId}|${norm(x.section.title ?? '')}`, Summary: norm(x.section.plain ?? '') ? `${x.actId}|${norm(x.section.plain)}` : '' });
      return done(p, existing, lf, (x) => `${x.section.number} ${x.section.title}`);
    }
    case 'judgments':
      for (const [row, r] of rows) {
        const ids = list(s(r, 13));
        if (!s(r, 1) || !s(r, 7)) errors.push(`Row ${row}: Case title and One-line summary are required`);
        else if (idsOk(ids, row, 'quiz question ids')) {
          p.push([row, { id: s(r, 0) || newId('jud', row), title: s(r, 1), court: s(r, 2), date: s(r, 3), bench: s(r, 4), citation: s(r, 5), outcome: s(r, 6), summary: s(r, 7), facts: s(r, 8), issue: s(r, 9), held: s(r, 10), whyItMatters: s(r, 11), readSeconds: clamp(int(s(r, 12), 60), 10, 3600), questionIds: ids }]);
        }
      }
      return done(p, d.judgments, (j) => ({ 'Case title': norm(j.title), Citation: norm(j.citation ?? ''), Summary: norm(j.summary ?? '') }), (j) => j.title, (j) => j.id);
    case 'updates':
      for (const [row, r] of rows) {
        const t = s(r, 1).toLowerCase().replace(/ /g, '');
        const fk = FEED_KINDS.find(([n, l]) => l.toLowerCase().replace(/ /g, '') === t || n.toLowerCase() === t);
        if (!fk) errors.push(`Row ${row}: Type must be High Court, Supreme Court, Legal news, Article or Law & policy`);
        else if (!s(r, 2) || !s(r, 3)) errors.push(`Row ${row}: Headline and Summary are required`);
        else {
          const court = fk[0] === 'highCourt' || fk[0] === 'supremeCourt' ? s(r, 5) : '';
          p.push([row, { id: s(r, 0) || newId('feed', row), kind: fk[0], title: s(r, 2), summary: s(r, 3), body: s(r, 4).split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean), date: s(r, 6), readMin: clamp(int(s(r, 7), 3), 1, 60), source: s(r, 8), court, tags: list(s(r, 9)), takeaway: s(r, 10) }]);
        }
      }
      return done(p, d.feed, (f) => ({ Headline: norm(f.title), Summary: norm(f.summary ?? ''), Source: norm(f.source ?? '') }), (f) => f.title, (f) => f.id);
    case 'dailyQuizzes':
      for (const [row, r] of rows) {
        const ids = list(s(r, 4));
        const date = s(r, 1);
        if (!s(r, 2) || !ids.length) errors.push(`Row ${row}: Title and Question IDs are required`);
        else if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) errors.push(`Row ${row}: Date must look like 2026-12-25`);
        else if (idsOk(ids, row, 'question ids')) p.push([row, { id: s(r, 0) || newId('dq', row), date, title: s(r, 2), chip: s(r, 3), questionIds: ids, minutes: clamp(int(s(r, 5), 4), 1, 120), xp: clamp(int(s(r, 6), 50), 0, 1000) }]);
      }
      return done(p, d.dailyQuizzes, (q) => ({ Title: norm(q.title), Date: q.date ?? '', 'Question IDs': (q.questionIds ?? []).join('|') }), (q) => q.title, (q) => q.id);
    case 'opponents':
      for (const [row, r] of rows) {
        if (!s(r, 0)) errors.push(`Row ${row}: Name is required`);
        else p.push([row, { name: s(r, 0), city: s(r, 1), xp: int(s(r, 2), 0), won: int(s(r, 3), 0), lost: int(s(r, 4), 0) }]);
      }
      return done(p, d.opponents, (o) => ({ Name: norm(o.name), City: norm(o.city ?? ''), XP: String(o.xp) }), (o) => o.name);
    case 'league':
      for (const [row, r] of rows) {
        if (!s(r, 0)) errors.push(`Row ${row}: Name is required`);
        else p.push([row, { name: s(r, 0), city: s(r, 1), xp: int(s(r, 2), 0) }]);
      }
      return done(p, d.league, (e) => ({ Name: norm(e.name), City: norm(e.city ?? ''), 'Weekly XP': String(e.xp) }), (e) => e.name);
    default:
      return fail('unsupported kind');
  }
}

function parseExam(wb, d) {
  const errors = [];
  const pick = (n) => wb.SheetNames.find((x) => x.toLowerCase() === n);
  const en = pick('exam');
  const qn = pick('questions');
  if (!en || !qn) return fail('The file needs an "Exam" sheet and a "Questions" sheet. Download the template.');
  const f = {};
  for (const r of rowsOf(wb.Sheets[en]).slice(1)) { const k = s(r, 0).toLowerCase(); if (k) f[k] = s(r, 1); }
  const g = (prefix) => (Object.entries(f).find(([k]) => k.startsWith(prefix)) || [])[1] ?? '';
  const yes = (v, def) => (v ? ['yes', 'y', 'true', '1'].includes(v.toLowerCase()) : def);
  const title = g('title');
  if (!title) errors.push('Exam sheet: Title is required.');
  const kt = g('exam').toLowerCase();
  const kind = ['clat', 'aibe', 'judiciary'].find((k) => k === kt);
  if (!kind) errors.push('Exam sheet: Exam must be CLAT, AIBE or Judiciary.');
  const skipped = [];
  const byId = new Set(d.questions.map((q) => q.id));
  const sections = new Map();
  const add = (sec, id) => sections.set(sec, [...(sections.get(sec) || []), id]);
  const created = [];
  const createdF = [];
  rowsOf(wb.Sheets[qn]).forEach((r, i) => {
    if (i === 0 || isBlank(r)) return;
    const row = i + 1;
    const sec = s(r, 0) || 'Section 1';
    const id = s(r, 1);
    if (!s(r, 4)) {
      if (!id) errors.push(`Row ${row}: needs a Question ID or a full question`);
      else if (!byId.has(id) && !created.some((q) => q.id === id)) errors.push(`Row ${row}: question "${id}" is not in the question bank`);
      else add(sec, id);
      return;
    }
    const q = parseQuestion(r, 1, row, errors);
    if (!q) return;
    const qf = qFields(q);
    let reuse = null;
    let why = '';
    for (const e of d.questions) {
      const m = same(qf, qFields(e));
      if (m.length >= 2) { reuse = e.id; why = `Duplicate of existing question "${e.stem}": same ${m.join(', ')}. The existing question is used in this exam instead.`; break; }
    }
    if (!reuse) {
      for (const c of createdF) {
        const m = same(qf, c[0]);
        if (m.length >= 2) { reuse = c[2]; why = `Duplicate of an earlier row in this file "${c[1]}": same ${m.join(', ')}. That question is used instead.`; break; }
      }
    }
    if (reuse) { skipped.push({ row, item: q.stem, reason: why }); add(sec, reuse); } else { created.push(q); createdF.push([qf, q.stem, q.id]); add(sec, q.id); }
  });
  if (!sections.size && !errors.length) errors.push('No questions found in the Questions sheet.');
  if (errors.length) return out({ errors, skipped });
  const exam = {
    id: `exam-${Date.now()}${Math.floor(Math.random() * 1000)}`, kind, title, subtitle: g('subtitle'), durationMin: clamp(int(g('duration'), 60), 1, 600),
    sections: [...sections.entries()].map(([name, questionIds]) => ({ name, questionIds })),
    instructions: g('instructions').split('\n').map((x) => x.trim()).filter(Boolean),
    correctMarks: parseFloat(g('marks per correct')) || 1, negativeMarks: parseFloat(g('negative')) || 0,
    freeToAttempt: yes(g('free'), true), pastPaper: yes(g('past'), false), participants: int(g('students'), 0),
  };
  const ef = { Title: norm(exam.title), Subtitle: norm(exam.subtitle), Duration: String(exam.durationMin) };
  for (const e of d.exams) {
    const m = same(ef, { Title: norm(e.title), Subtitle: norm(e.subtitle ?? ''), Duration: String(e.durationMin) });
    if (m.length >= 2) return out({ skipped: [...skipped, { row: 0, item: exam.title, reason: `Duplicate of existing mock test "${e.title}": same ${m.join(', ')}. Nothing was imported.` }] });
  }
  return out({ items: [exam], rows: [0], exam, examQuestions: created, skipped });
}

// ---------------------------------------------------------------- import
const EMPTY_DOC = { questions: [], flashcards: [], tips: [], oldNew: [], acts: [], dailyQuizzes: [], judgments: [], feed: [], exams: [], opponents: [], league: [] };
const rowOfMessage = (m) => { const x = /^Row (\d+): (.*)$/.exec(m); return x ? { row: Number(x[1]), message: x[2] } : { message: m }; };

async function importFile(admin, resource, file, { partial = false } = {}) {
  const kind = KINDS[resource];
  if (!kind) throw new AppError(`Excel upload is not available for "${resource}"`, 404, 'NOT_FOUND');
  if (!file || !file.buffer || !file.buffer.length) throw new AppError('Send the Excel file in the multipart field "file".', 400, 'VALIDATION_ERROR', [{ field: 'file', message: 'is required' }]);
  let wb;
  try { wb = XLSX.read(file.buffer, { type: 'buffer' }); } catch { throw new AppError('This is not a valid .xlsx file.', 400, 'INVALID_FILE'); }
  const current = (await cms.getPublished()).data || {};
  const d = { ...EMPTY_DOC, ...Object.fromEntries(Object.entries(current).filter(([k]) => k in EMPTY_DOC && Array.isArray(current[k]))) };
  const o = parse(kind, wb, d);
  const parseErrors = o.errors.map(rowOfMessage);
  const duplicates = o.skipped;
  const meta = { name: file.originalname || null, kind, duplicates, parseErrors };
  if (parseErrors.length && !partial) {
    throw new AppError('The file has rows that cannot be imported; nothing was saved', 400, 'VALIDATION_ERROR', { errors: parseErrors.slice(0, 50).map((e) => ({ row: e.row, errors: [{ message: e.message }] })), errorCount: parseErrors.length, duplicates });
  }
  let r;
  if (!o.items.length) {
    r = { success: true, mode: partial ? 'partial' : 'atomic', total: 0, created: 0, updated: 0, skipped: 0, failed: 0, errors: [], results: [], version: (await cms.getPublished()).version };
  } else {
    const opts = { partial, trust: true };
    if (kind === 'laws') r = await items.bulkActSections(admin, { items: o.items }, opts);
    else if (kind === 'opponents' || kind === 'league') r = await items.bulkList(admin, kind, { items: o.items }, opts);
    else if (kind === 'exam') r = await items.bulk(admin, 'exams', { items: o.items, ...(o.examQuestions.length ? { questions: o.examQuestions } : {}) }, opts);
    else r = await items.bulk(admin, resource, { items: o.items }, opts);
  }
  // tie every record to its row in the Excel file, and add the rows that were left out before the API saw them
  r.results = r.results.map((x) => ({ ...x, row: o.rows[x.index] }));
  r.errors = r.errors.map((x) => ({ ...x, row: o.rows[x.index] }));
  r.total += duplicates.length + parseErrors.length;
  r.skipped += duplicates.length;
  r.failed += parseErrors.length;
  for (const x of duplicates) r.results.push({ index: -1, row: x.row, id: x.item, status: 'skipped', reason: x.reason });
  for (const e of parseErrors) { r.errors.push({ row: e.row, errors: [{ message: e.message }] }); r.results.push({ index: -1, row: e.row, status: 'failed', reason: e.message }); }
  r.success = r.failed === 0;
  return { ...r, file: meta };
}

module.exports = { importFile, parse, KINDS, MAX_FILE_BYTES };
