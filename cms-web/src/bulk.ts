import * as XLSX from 'xlsx';
import { Doc, SUBJECTS } from './api';

/** Excel templates, parsers and duplicate detection (2+ matching key fields = duplicate). */
export type BulkKind = 'questions' | 'flashcards' | 'tips' | 'oldNew' | 'laws' | 'judgments' | 'updates' | 'dailyQuizzes' | 'opponents' | 'league' | 'exam';

export const KIND_LABEL: Record<BulkKind, string> = {
  questions: 'Questions',
  flashcards: 'Flashcards',
  tips: 'Daily tips',
  oldNew: 'Old → New law',
  laws: 'Law sections',
  judgments: 'Judgments',
  updates: 'Updates',
  dailyQuizzes: 'Daily quizzes',
  opponents: 'Battle opponents',
  league: 'Weekly league',
  exam: 'Mock test',
};
const SLUG: Record<BulkKind, string> = { questions: 'questions', flashcards: 'flashcards', tips: 'daily-tips', oldNew: 'old-new-law', laws: 'law-sections', judgments: 'judgments', updates: 'updates', dailyQuizzes: 'daily-quizzes', opponents: 'battle-opponents', league: 'weekly-league', exam: 'mock-test' };
export const templateName = (k: BulkKind) => `${SLUG[k]}-template.xlsx`;
export const slug = (k: BulkKind) => SLUG[k];

export type Skipped = { row: number; item: string; reason: string };
export type Outcome = {
  items: any[];
  updated: number;
  skipped: Skipped[];
  errors: string[];
  exam?: any;
  examQuestions: any[];
};
export const canImport = (o: Outcome) => !!o.exam || o.items.length > 0;
export const addedCount = (o: Outcome) => (o.exam ? 1 : o.items.length) - o.updated;

const out = (p: Partial<Outcome> = {}): Outcome => ({ items: [], updated: 0, skipped: [], errors: [], examQuestions: [], ...p });
const fail = (m: string) => out({ errors: [m] });

// ───────────── helpers ─────────────
type Row = string[];
const s = (r: Row, i: number) => String(r[i] ?? '').trim();
const isBlank = (r: Row) => r.every((c) => String(c ?? '').trim() === '');
const list = (v: string) => v.split(',').map((e) => e.trim()).filter(Boolean);
const int = (v: string, d: number) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? Math.round(n) : d;
};
const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));
const norm = (v: string) => v.toLowerCase().replace(/\s+/g, ' ').replace(/^[\s.,;:!?]+|[\s.,;:!?]+$/g, '');
let seq = 0;
const newId = (p: string, row: number) => `${p}-${Date.now().toString(36)}${(seq++).toString(36)}-${row}`;

const book = (sheets: [string, string[][]][]) => {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of sheets) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
};
const subjectRef = (): [string, string[][]] => ['Subjects', [['Code', 'Id', 'Title'], ...SUBJECTS.map((x) => [x.code, x.id, x.title])]];
const DUP = 'Duplicates: a row is removed when 2 or more of its key fields match an existing item or an earlier row. You will see exactly which rows were removed and why.';
const howTo = (...l: string[]): [string, string[][]] => ['How to fill', [...l, DUP].map((x) => [x])];

const Q_H = ['Question ID', 'Subject', 'Topic', 'Question', 'Option A', 'Option B', 'Option C', 'Option D', 'Correct (A-D)', 'Explanation', 'Difficulty (1-3)', 'References', 'Memory trick'];

export function template(k: BulkKind, d: Doc): ArrayBuffer {
  const code = SUBJECTS[0].code;
  switch (k) {
    case 'questions':
      return book([
        ['Questions', [Q_H,
          ['', code, 'Theft', 'Which is essential for the offence of theft under BNS Sec. 303?', 'Dishonest intention', 'Use of force', 'Damage to property', 'A witness', 'A', 'Theft needs dishonest taking of movable property out of possession.', '1', 'BNS 303', 'T for Take'],
          ['', code, 'Murder', 'Second example row (delete both examples before uploading)', 'Option 1', 'Option 2', 'Option 3', 'Option 4', 'C', 'Why C is right.', '2', '', '']]],
        howTo('One row = one question. Keep the header row exactly as it is.', 'Question ID: leave blank to ADD. Fill an existing id to UPDATE that question.', 'Subject: the subject Code or Id (see "Subjects" sheet).', 'Option A and B are required; C and D are optional.', 'Correct (A-D): the letter of the right option.', 'Difficulty: 1 easy, 2 medium, 3 hard. References: comma separated.', 'Key fields for duplicate checking: Question, Options, Explanation.'),
        subjectRef(),
      ]);
    case 'flashcards':
      return book([
        ['Flashcards', [['Flashcard ID', 'Subject', 'Front (question)', 'Back (answer)', 'Reference'], ['', code, 'Murder vs culpable homicide: the key word?', 'Murder: injury is SUFFICIENT to cause death. Culpable homicide: only LIKELY.', 'BNS Sec. 100, 101']]],
        howTo('One row = one flashcard. ID blank = add, existing ID = update.', 'Subject: code or id (see "Subjects").', 'Key fields for duplicate checking: Front, Back, Reference.'),
        subjectRef(),
      ]);
    case 'tips':
      return book([
        ['Daily tips', [['Tip ID', 'Title', 'Text', 'Reference', 'Category', 'Date shown', 'Example'], ['', 'You can file a Zero FIR at any police station', 'A Zero FIR can be lodged at any station, regardless of where the offence happened.', 'BNSS Sec. 173', 'Police and FIR', 'Today', 'Your phone is snatched in another city: file a Zero FIR there.']]],
        howTo('One row = one tip. ID blank = add, existing ID = update.', 'Date shown is free text, e.g. Today, Yesterday, 3 days ago.', 'Key fields for duplicate checking: Title, Text, Reference.'),
      ]);
    case 'oldNew':
      return book([
        ['Old to New law', [['Old reference', 'New reference', 'Topic', 'What changed'], ['IPC 302', 'BNS 103', 'Murder', 'Murder is now Section 103; group-murder (mob lynching) is a separate offence.']]],
        howTo('One row = one mapping from the old law to the new law.', 'Key fields for duplicate checking: Old reference, New reference, Topic.'),
      ]);
    case 'laws':
      return book([
        ['Law sections', [['Act code (or id)', 'Section number', 'Title', 'Plain-language summary', 'Part / chapter', 'Full text', 'Old reference', 'Example', 'Keywords'], [d.acts[0]?.code ?? 'BNS', '999', 'Sample section title', 'What this section means in plain words.', 'Offences against the body', '', '', 'A short example.', 'sample, demo']]],
        howTo('One row = one section of an existing act. Add the act itself in the Laws library first.', 'Act code: the code or id from the "Acts" sheet.', 'Keywords: comma separated.', 'Key fields for duplicate checking (within the same act): Section number, Title, Summary.'),
        ['Acts', [['Code', 'Id', 'Title'], ...d.acts.map((a: any) => [a.code, a.id, a.title])]],
      ]);
    case 'judgments':
      return book([
        ['Judgments', [['Judgment ID', 'Case title', 'Court', 'Date', 'Bench', 'Citation', 'Outcome', 'One-line summary', 'Facts', 'Issue', 'Held', 'Why it matters', 'Read time (seconds)', 'Quiz question IDs'], ['', 'Shreya Singhal v. Union of India', 'Supreme Court of India', '24 Mar 2015', '2-judge bench', '(2015) 5 SCC 1', 'Section 66A struck down', 'The Court struck down Section 66A of the IT Act.', 'Arrests were made for online posts.', 'Does Section 66A violate Article 19(1)(a)?', 'Yes, it is vague and over-broad.', 'Leading case on online speech.', '60', 'coi-3, coi-11']]],
        howTo('One row = one judgment. ID blank = add, existing ID = update.', 'Quiz question IDs: comma separated ids of questions that already exist.', 'Key fields for duplicate checking: Case title, Citation, Summary.'),
      ]);
    case 'updates':
      return book([
        ['Updates', [['Update ID', 'Type (High Court / Supreme Court / Legal news / Article / Law & policy)', 'Headline', 'Summary', 'Full text (blank line between paragraphs)', 'Court', 'Date shown', 'Read time (min)', 'Source', 'Tags', 'Key takeaway'], ['', 'High Court', 'Bail order must record reasons', 'A High Court held that even a short bail order must record reasons.', 'Paragraph one.\n\nParagraph two.', 'Delhi High Court', '2 Dec 2026', '3', 'Delhi High Court order', 'bail, BNSS', 'Courts must record reasons.']]],
        howTo('One row = one update. ID blank = add, existing ID = update.', 'Court is only used for High Court / Supreme Court items.', 'Tags: comma separated.', 'Key fields for duplicate checking: Headline, Summary, Source.'),
      ]);
    case 'dailyQuizzes':
      return book([
        ['Daily quizzes', [['Quiz ID', 'Date (yyyy-mm-dd, blank = everyday default)', 'Title shown on Home', 'Label above questions', 'Question IDs', 'Minutes', 'XP'], ['', '2026-12-25', '5 questions on criminal law', 'Criminal law', 'bns-5, coi-2, bns-1', '4', '50']]],
        howTo('One row = one daily quiz. ID blank = add, existing ID = update.', 'Question IDs: comma separated ids of questions that exist.', 'Key fields for duplicate checking: Title, Date, Question IDs.'),
      ]);
    case 'opponents':
      return book([['Opponents', [['Name', 'City', 'XP', 'Won', 'Lost'], ['Rahul Verma', 'Pune', '2400', '30', '12']]], howTo('One row = one battle opponent.', 'Key fields for duplicate checking: Name, City, XP.')]);
    case 'league':
      return book([['Weekly league', [['Name', 'City', 'Weekly XP'], ['Ishita R.', 'Delhi', '2140']]], howTo('One row = one player on the weekly leaderboard.', 'Key fields for duplicate checking: Name, City, Weekly XP.')]);
    case 'exam':
      return book([
        ['Exam', [['Field', 'Value'], ['Title', 'CLAT Mini Mock 5'], ['Exam (CLAT / AIBE / Judiciary)', 'CLAT'], ['Subtitle', 'Exam pattern · 2 sections'], ['Duration (minutes)', '60'], ['Marks per correct answer', '1'], ['Negative marks per wrong answer', '0.25'], ['Free to attempt (Yes/No)', 'Yes'], ['Past paper (Yes/No)', 'No'], ['Students attempted (display only)', '0'], ['Instructions (one per line, in this cell)', 'Each question has one correct answer.\nWrong answers lose 0.25 marks.']]],
        ['Questions', [['Section', ...Q_H],
          ['Legal Reasoning', '', code, 'Theft', 'Which is essential for the offence of theft under BNS Sec. 303?', 'Dishonest intention', 'Use of force', 'Damage to property', 'A witness', 'A', 'Theft needs dishonest taking.', '1', 'BNS 303', ''],
          ['Legal Reasoning', 'bns-5', '', '', '', '', '', '', '', '', '', '', '', '']]],
        howTo('Sheet "Exam": edit the Value column only. One exam per file.', 'Sheet "Questions": one row = one question; Section groups questions in order of first appearance.', 'To reuse a question in the bank, fill only Section and Question ID (second example row).', 'To add a new question, leave Question ID blank and fill the rest; it is added to the question bank too.', 'A new question that duplicates one in the bank (2+ of Question, Options, Explanation) is not added twice: the existing question is reused and you are told.', 'The exam is removed as a duplicate if 2+ of Title, Subtitle, Duration match an existing mock test.', 'Delete the two example rows before uploading.'),
        subjectRef(),
      ]);
  }
}

/** A blank version of the template: header row only. */
export function blankTemplate(k: BulkKind, d: Doc): ArrayBuffer {
  const wb = XLSX.read(template(k, d), { type: 'array' });
  const keep = k === 'exam' ? ['Questions'] : [wb.SheetNames[0]];
  for (const n of keep) {
    const rows = XLSX.utils.sheet_to_json<string[]>(wb.Sheets[n], { header: 1, defval: '' });
    wb.Sheets[n] = XLSX.utils.aoa_to_sheet(rows.slice(0, 1));
  }
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
}

export function skippedReport(sk: Skipped[]): ArrayBuffer {
  return book([['Removed duplicates', [['Row in your file', 'Item', 'Reason'], ...sk.map((e) => [e.row ? String(e.row) : '-', e.item, e.reason])]]]);
}

// ───────────── duplicate detection ─────────────
type Fields = Record<string, string>;
const same = (a: Fields, b: Fields) => Object.keys(a).filter((k) => a[k] && b[k] === a[k]);

function dedupe<T>(parsed: [number, T][], existing: T[], fields: (t: T) => Fields, title: (t: T) => string, idOf?: (t: T) => string) {
  const ids = new Set(idOf ? existing.map(idOf) : []);
  let known: [Fields, string, string, string | undefined][] = existing.map((e) => [fields(e), title(e), 'existing item', idOf?.(e)]);
  const keep: [number, T][] = [];
  const skipped: Skipped[] = [];
  let updated = 0;
  for (const [row, item] of parsed) {
    const id = idOf?.(item);
    if (id !== undefined && ids.has(id)) {
      updated++;
      keep.push([row, item]);
      known = known.filter((k) => k[3] !== id);
      known.push([fields(item), title(item), `row ${row}`, id]);
      continue;
    }
    const f = fields(item);
    let reason: string | null = null;
    for (const k of known) {
      const m = same(f, k[0]);
      if (m.length >= 2) {
        reason = `Duplicate of ${k[2]} "${k[1]}": same ${m.join(', ')}`;
        break;
      }
    }
    if (reason) skipped.push({ row, item: title(item), reason });
    else {
      keep.push([row, item]);
      known.push([f, title(item), `row ${row}`, id]);
    }
  }
  return { keep, skipped, updated };
}

// ───────────── parsing ─────────────
const findSubject = (v: string) => SUBJECTS.find((x) => x.id.toLowerCase() === v.trim().toLowerCase() || x.code.toLowerCase() === v.trim().toLowerCase());
const qFields = (q: any): Fields => ({ 'Question text': norm(q.stem), Options: norm(q.options.join('|')), Explanation: norm(q.explanation ?? '') });

function parseQuestion(r: Row, o: number, line: number, errors: string[]): any | null {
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
  if (problems.length) {
    errors.push(`Row ${line}: ${problems.join('; ')}`);
    return null;
  }
  let n = opts.length;
  while (n > 2 && !opts[n - 1]) n--;
  const options = opts.slice(0, n);
  if (options.some((e) => !e)) {
    errors.push(`Row ${line}: an option in the middle is empty`);
    return null;
  }
  return { id: s(r, o) || newId('q', line), subjectId: subj!.id, topic: s(r, o + 2), stem, options, answer, explanation: s(r, o + 9), refs: list(s(r, o + 11)), passageId: null, section: null, difficulty: clamp(int(s(r, o + 10), 1), 1, 3), chosenPct: 0, memoryTrick: s(r, o + 12) || null };
}

const FEED_KINDS: [string, string][] = [['highCourt', 'High Court'], ['supremeCourt', 'Supreme Court'], ['news', 'Legal news'], ['article', 'Article'], ['bill', 'Law & policy']];
const rowsOf = (ws: XLSX.WorkSheet): Row[] => XLSX.utils.sheet_to_json<Row>(ws, { header: 1, defval: '', raw: false });

export function parse(kind: BulkKind, bytes: ArrayBuffer, d: Doc): Outcome {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(bytes, { type: 'array' });
  } catch {
    return fail('This is not a valid .xlsx file.');
  }
  if (!wb.SheetNames.length) return fail('The file has no sheets.');
  if (kind === 'exam') return parseExam(wb, d);
  const all = rowsOf(wb.Sheets[wb.SheetNames[0]]);
  const rows: [number, Row][] = all.map((r, i) => [i + 1, r] as [number, Row]).slice(1).filter(([, r]) => !isBlank(r));
  if (!rows.length) return fail('No data rows found under the header row.');
  const errors: string[] = [];
  const qIds = new Set<string>(d.questions.map((q: any) => q.id));
  const idsOk = (ids: string[], row: number, what: string) => {
    const missing = ids.filter((i) => !qIds.has(i));
    if (!missing.length) return true;
    errors.push(`Row ${row}: ${what} not found in the question bank: ${missing.join(', ')}`);
    return false;
  };
  const done = <T,>(p: [number, T][], existing: T[], f: (t: T) => Fields, t: (t: T) => string, id?: (t: T) => string) => {
    const r = dedupe(p, existing, f, t, id);
    return out({ items: r.keep.map((k) => k[1]), updated: r.updated, skipped: r.skipped, errors });
  };

  switch (kind) {
    case 'questions': {
      const p: [number, any][] = [];
      for (const [row, r] of rows) {
        const q = parseQuestion(r, 0, row, errors);
        if (q) p.push([row, q]);
      }
      return done(p, d.questions, qFields, (q) => q.stem, (q) => q.id);
    }
    case 'flashcards': {
      const p: [number, any][] = [];
      for (const [row, r] of rows) {
        const sub = findSubject(s(r, 1));
        if (!sub) errors.push(`Row ${row}: unknown subject "${s(r, 1)}"`);
        else if (!s(r, 2) || !s(r, 3)) errors.push(`Row ${row}: Front and Back are required`);
        else p.push([row, { id: s(r, 0) || newId('fc', row), front: s(r, 2), back: s(r, 3), subjectId: sub.id, ref: s(r, 4) }]);
      }
      return done(p, d.flashcards, (f) => ({ Front: norm(f.front), Back: norm(f.back), Reference: norm(f.ref ?? '') }), (f) => f.front, (f) => f.id);
    }
    case 'tips': {
      const p: [number, any][] = [];
      for (const [row, r] of rows) {
        if (!s(r, 1) || !s(r, 2)) errors.push(`Row ${row}: Title and Text are required`);
        else p.push([row, { id: s(r, 0) || newId('tip', row), title: s(r, 1), body: s(r, 2), ref: s(r, 3), category: s(r, 4), date: s(r, 5) || 'Today', example: s(r, 6) }]);
      }
      return done(p, d.tips, (t) => ({ Title: norm(t.title), Text: norm(t.body ?? ''), Reference: norm(t.ref ?? '') }), (t) => t.title, (t) => t.id);
    }
    case 'oldNew': {
      const p: [number, any][] = [];
      for (const [row, r] of rows) {
        if (!s(r, 0) || !s(r, 1)) errors.push(`Row ${row}: Old reference and New reference are required`);
        else p.push([row, { oldRef: s(r, 0), newRef: s(r, 1), topic: s(r, 2), change: s(r, 3) }]);
      }
      return done(p, d.oldNew, (o) => ({ 'Old reference': norm(o.oldRef), 'New reference': norm(o.newRef), Topic: norm(o.topic ?? '') }), (o) => `${o.oldRef} → ${o.newRef}`);
    }
    case 'laws': {
      type SI = { actId: string; section: any };
      const p: [number, SI][] = [];
      const existing: SI[] = d.acts.flatMap((a: any) => a.sections.map((x: any) => ({ actId: a.id, section: x })));
      for (const [row, r] of rows) {
        const k = s(r, 0).toLowerCase();
        const act = d.acts.find((a: any) => a.id.toLowerCase() === k || a.code.toLowerCase() === k);
        if (!act) errors.push(`Row ${row}: unknown act "${s(r, 0)}"`);
        else if (!s(r, 1) || !s(r, 2)) errors.push(`Row ${row}: Section number and Title are required`);
        else p.push([row, { actId: act.id, section: { id: `${act.id}-${s(r, 1)}`, number: s(r, 1), title: s(r, 2), plain: s(r, 3), part: s(r, 4), text: s(r, 5), oldRef: s(r, 6), example: s(r, 7), keywords: list(s(r, 8)) } }]);
      }
      const lf = (x: SI): Fields => ({ 'Section number': `${x.actId}|${norm(x.section.number)}`, Title: `${x.actId}|${norm(x.section.title)}`, Summary: norm(x.section.plain ?? '') ? `${x.actId}|${norm(x.section.plain)}` : '' });
      return done(p, existing, lf, (x) => `${x.section.number} ${x.section.title}`);
    }
    case 'judgments': {
      const p: [number, any][] = [];
      for (const [row, r] of rows) {
        const ids = list(s(r, 13));
        if (!s(r, 1) || !s(r, 7)) errors.push(`Row ${row}: Case title and One-line summary are required`);
        else if (idsOk(ids, row, 'quiz question ids'))
          p.push([row, { id: s(r, 0) || newId('jud', row), title: s(r, 1), court: s(r, 2), date: s(r, 3), bench: s(r, 4), citation: s(r, 5), outcome: s(r, 6), summary: s(r, 7), facts: s(r, 8), issue: s(r, 9), held: s(r, 10), whyItMatters: s(r, 11), readSeconds: clamp(int(s(r, 12), 60), 10, 3600), questionIds: ids.length ? ids : ['coi-3', 'coi-11'] }]);
      }
      return done(p, d.judgments, (j) => ({ 'Case title': norm(j.title), Citation: norm(j.citation ?? ''), Summary: norm(j.summary ?? '') }), (j) => j.title, (j) => j.id);
    }
    case 'updates': {
      const p: [number, any][] = [];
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
    }
    case 'dailyQuizzes': {
      const p: [number, any][] = [];
      for (const [row, r] of rows) {
        const ids = list(s(r, 4));
        const date = s(r, 1);
        if (!s(r, 2) || !ids.length) errors.push(`Row ${row}: Title and Question IDs are required`);
        else if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) errors.push(`Row ${row}: Date must look like 2026-12-25`);
        else if (idsOk(ids, row, 'question ids')) p.push([row, { id: s(r, 0) || newId('dq', row), date, title: s(r, 2), chip: s(r, 3), questionIds: ids, minutes: clamp(int(s(r, 5), 4), 1, 120), xp: clamp(int(s(r, 6), 50), 0, 1000) }]);
      }
      return done(p, d.dailyQuizzes, (q) => ({ Title: norm(q.title), Date: q.date ?? '', 'Question IDs': (q.questionIds ?? []).join('|') }), (q) => q.title, (q) => q.id);
    }
    case 'opponents': {
      const p: [number, any][] = [];
      for (const [row, r] of rows) {
        if (!s(r, 0)) errors.push(`Row ${row}: Name is required`);
        else p.push([row, { name: s(r, 0), city: s(r, 1), xp: int(s(r, 2), 0), won: int(s(r, 3), 0), lost: int(s(r, 4), 0) }]);
      }
      return done(p, d.opponents, (o) => ({ Name: norm(o.name), City: norm(o.city ?? ''), XP: String(o.xp) }), (o) => o.name);
    }
    case 'league': {
      const p: [number, any][] = [];
      for (const [row, r] of rows) {
        if (!s(r, 0)) errors.push(`Row ${row}: Name is required`);
        else p.push([row, { name: s(r, 0), city: s(r, 1), xp: int(s(r, 2), 0) }]);
      }
      return done(p, d.league, (e) => ({ Name: norm(e.name), City: norm(e.city ?? ''), 'Weekly XP': String(e.xp) }), (e) => e.name);
    }
  }
  return fail('unreachable');
}

function parseExam(wb: XLSX.WorkBook, d: Doc): Outcome {
  const errors: string[] = [];
  const pick = (n: string) => wb.SheetNames.find((x) => x.toLowerCase() === n);
  const en = pick('exam');
  const qn = pick('questions');
  if (!en || !qn) return fail('The file needs an "Exam" sheet and a "Questions" sheet. Download the template.');
  const f: Record<string, string> = {};
  for (const r of rowsOf(wb.Sheets[en]).slice(1)) {
    const k = s(r, 0).toLowerCase();
    if (k) f[k] = s(r, 1);
  }
  const g = (prefix: string) => Object.entries(f).find(([k]) => k.startsWith(prefix))?.[1] ?? '';
  const yes = (v: string, def: boolean) => (v ? ['yes', 'y', 'true', '1'].includes(v.toLowerCase()) : def);
  const title = g('title');
  if (!title) errors.push('Exam sheet: Title is required.');
  const kt = g('exam').toLowerCase();
  const kind = ['clat', 'aibe', 'judiciary'].find((k) => k === kt);
  if (!kind) errors.push('Exam sheet: Exam must be CLAT, AIBE or Judiciary.');

  const skipped: Skipped[] = [];
  const byId = new Set<string>(d.questions.map((q: any) => q.id));
  const sections = new Map<string, string[]>();
  const add = (sec: string, id: string) => sections.set(sec, [...(sections.get(sec) ?? []), id]);
  const created: any[] = [];
  const createdF: [Fields, string, string][] = [];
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
    let reuse: string | null = null;
    let why = '';
    for (const e of d.questions) {
      const m = same(qf, qFields(e));
      if (m.length >= 2) {
        reuse = e.id;
        why = `Duplicate of existing question "${e.stem}": same ${m.join(', ')}. The existing question is used in this exam instead.`;
        break;
      }
    }
    if (!reuse)
      for (const c of createdF) {
        const m = same(qf, c[0]);
        if (m.length >= 2) {
          reuse = c[2];
          why = `Duplicate of an earlier row in this file "${c[1]}": same ${m.join(', ')}. That question is used instead.`;
          break;
        }
      }
    if (reuse) {
      skipped.push({ row, item: q.stem, reason: why });
      add(sec, reuse);
    } else {
      created.push(q);
      createdF.push([qf, q.stem, q.id]);
      add(sec, q.id);
    }
  });
  if (!sections.size && !errors.length) errors.push('No questions found in the Questions sheet.');
  if (errors.length) return out({ errors, skipped });

  const exam = {
    id: `exam-${Date.now()}${Math.floor(Math.random() * 1000)}`,
    kind,
    title,
    subtitle: g('subtitle'),
    durationMin: clamp(int(g('duration'), 60), 1, 600),
    sections: [...sections.entries()].map(([name, questionIds]) => ({ name, questionIds })),
    instructions: g('instructions').split('\n').map((x) => x.trim()).filter(Boolean),
    correctMarks: parseFloat(g('marks per correct')) || 1,
    negativeMarks: parseFloat(g('negative')) || 0,
    freeToAttempt: yes(g('free'), true),
    pastPaper: yes(g('past'), false),
    participants: int(g('students'), 0),
  };
  const ef = { Title: norm(exam.title), Subtitle: norm(exam.subtitle), Duration: String(exam.durationMin) };
  for (const e of d.exams) {
    const m = same(ef, { Title: norm(e.title), Subtitle: norm(e.subtitle ?? ''), Duration: String(e.durationMin) });
    if (m.length >= 2) return out({ skipped: [...skipped, { row: 0, item: exam.title, reason: `Duplicate of existing mock test "${e.title}": same ${m.join(', ')}. Nothing was imported.` }] });
  }
  return out({ exam, examQuestions: created, skipped });
}

/** Applies a parsed import to the document. */
export function apply(kind: BulkKind, o: Outcome, d: Doc) {
  const merge = (key: string, id = 'id') => {
    for (const it of o.items) {
      const i = d[key].findIndex((e: any) => e[id] === it[id]);
      if (i < 0) d[key].unshift(it);
      else d[key][i] = it;
    }
  };
  switch (kind) {
    case 'questions': return merge('questions');
    case 'flashcards': return merge('flashcards');
    case 'tips': return merge('tips');
    case 'oldNew': d.oldNew = [...o.items, ...d.oldNew]; return;
    case 'laws':
      for (const { actId, section } of o.items as { actId: string; section: any }[]) {
        const a = d.acts.find((x: any) => x.id === actId);
        const i = a.sections.findIndex((x: any) => x.id === section.id);
        if (i < 0) a.sections.unshift(section);
        else a.sections[i] = section;
      }
      return;
    case 'judgments': return merge('judgments');
    case 'updates': return merge('feed');
    case 'dailyQuizzes': return merge('dailyQuizzes');
    case 'opponents': d.opponents = [...o.items, ...d.opponents]; return;
    case 'league': d.league = [...d.league, ...o.items].sort((a: any, b: any) => b.xp - a.xp); return;
    case 'exam':
      if (o.exam) {
        for (const q of o.examQuestions) d.questions.unshift(q);
        d.exams.unshift(o.exam);
      }
  }
}
