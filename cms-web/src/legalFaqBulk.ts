// Bulk upload of Legal FAQs: the Excel template, reading .xlsx / .json files, and the checks that need no server.
// The backend (POST /admin/cms/legal-faqs/bulk) is still the only authority: it re-checks every row, and it always creates DRAFTS.
import * as XLSX from 'xlsx';
import { LIMITS, validateAnswer, validateQuestion, validateSortOrder } from './legalFaq';

export type BulkRow = { row: number; category: string; question: string; answer: string; sortOrder?: number };
export type RowProblem = { row: number; message: string };
export type Parsed = {
  rows: BulkRow[];              // rows that passed every local check and may be sent
  problems: RowProblem[];       // rows that did not (they are not sent)
  duplicates: { row: number; question: string; reason: string }[]; // repeated inside the file (the first one is kept)
  categories: string[];         // distinct category names of the rows that may be sent, in file order
  fileError?: string;           // the file cannot be used at all
};

export const MAX_ROWS = 500;
export const COLUMNS = ['Category', 'Question', 'Answer', 'Sort order'] as const;
export const TEMPLATE_NAME = 'legal-faqs-template.xlsx';
const norm = (s: string) => s.trim().toLowerCase();

// ───────────── template ─────────────
export function template(existingCategories: string[] = []): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  const faqs = XLSX.utils.aoa_to_sheet([
    [...COLUMNS],
    ['RTI Act', 'Example: What is the RTI Act 2005? (delete this row)', 'The **Right to Information Act, 2005** lets citizens ask **public authorities** for information.', 10],
    ['RTI Act', 'Example: Who can file an RTI application? (delete this row)', 'Any **citizen of India**. The applicant does **not have to give a reason**.', 20],
  ]);
  faqs['!cols'] = [{ wch: 24 }, { wch: 60 }, { wch: 90 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, faqs, 'FAQs');
  const how = [
    'How to fill the FAQs sheet (one FAQ per row). Delete the two example rows first.',
    'Category: the category name. It must match an existing category (upper/lower case does not matter), or tick "Create categories that do not exist yet" when you upload.',
    `Question: ${LIMITS.question.min} to ${LIMITS.question.max} characters, plain text. No ** markers and no HTML.`,
    `Answer: 1 to ${LIMITS.answer.max} characters. Plain text. Write **bold** around words to make them bold. Nothing else is supported: no HTML, no other formatting. Every ** needs a matching closing **.`,
    'Sort order (optional): a whole number. Leave it empty to put the FAQ after the others in its category, in file order.',
    `At most ${MAX_ROWS} FAQs per file.`,
    'Every FAQ is created as a DRAFT. Nothing becomes visible to learners until you publish it.',
    'A question that already exists in the category (same words, ignoring capitals and spaces at the ends) is skipped, never overwritten. Uploading the same file twice is safe.',
  ].map((x) => [x]);
  const help = XLSX.utils.aoa_to_sheet(how);
  help['!cols'] = [{ wch: 150 }];
  XLSX.utils.book_append_sheet(wb, help, 'How to fill');
  if (existingCategories.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Existing categories'], ...existingCategories.map((c) => [c])]), 'Categories');
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
}

// ───────────── reading a file ─────────────
type Raw = { row: number; category: unknown; question: unknown; answer: unknown; sortOrder: unknown };
const text = (v: unknown) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v));

function fromExcel(buf: ArrayBuffer): { raws: Raw[] } | { fileError: string } {
  let wb: XLSX.WorkBook;
  try { wb = XLSX.read(buf, { type: 'array' }); } catch { return { fileError: 'This is not a readable .xlsx file.' }; }
  const name = wb.SheetNames.find((n) => norm(n) === 'faqs') ?? wb.SheetNames[0];
  const ws = name ? wb.Sheets[name] : undefined;
  if (!ws) return { fileError: 'The workbook has no sheets.' };
  const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: '', blankrows: true });
  const headerAt = grid.findIndex((r) => r.some((c) => text(c).trim() !== ''));
  if (headerAt < 0) return { fileError: 'The sheet is empty.' };
  const head = grid[headerAt].map((c) => norm(text(c)).replace(/[\s_-]+/g, ' '));
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const [ci, qi, ai, si] = [col('category', 'category name'), col('question'), col('answer'), col('sort order', 'sortorder', 'order', 'display order')];
  const missing = [['Category', ci], ['Question', qi], ['Answer', ai]].filter(([, i]) => i === -1).map(([n]) => n);
  if (missing.length) return { fileError: `The header row must have the columns ${COLUMNS.join(', ')}. Missing: ${missing.join(', ')}. Use the template.` };
  const raws: Raw[] = [];
  grid.slice(headerAt + 1).forEach((r, i) => {
    if (r.every((c) => text(c).trim() === '')) return;
    raws.push({ row: headerAt + i + 2, category: r[ci], question: r[qi], answer: r[ai], sortOrder: si === -1 ? '' : r[si] });
  });
  return { raws };
}

function fromJson(buf: ArrayBuffer): { raws: Raw[] } | { fileError: string } {
  let data: unknown;
  try { data = JSON.parse(new TextDecoder('utf-8').decode(buf).replace(/^\uFEFF/, '')); } catch { return { fileError: 'This is not valid JSON.' }; }
  // either a list of FAQs, or { faqs: [...] } (the same shape as the sample file)
  const list = Array.isArray(data) ? data : data && typeof data === 'object' && Array.isArray((data as any).faqs) ? (data as any).faqs : null;
  if (!list) return { fileError: 'The JSON must be a list of FAQs, or an object with a "faqs" list. Each FAQ needs category, question and answer.' };
  return { raws: list.map((x: any, i: number) => ({ row: i + 1, category: x?.category, question: x?.question, answer: x?.answer, sortOrder: x?.sortOrder ?? '' })) };
}

/** Reads and checks a file. The row number is the Excel row, or the position in the JSON list (from 1). */
export function parseFaqFile(buf: ArrayBuffer, fileName: string): Parsed {
  const empty = (fileError: string): Parsed => ({ rows: [], problems: [], duplicates: [], categories: [], fileError });
  const lower = fileName.toLowerCase();
  const read = lower.endsWith('.xlsx') ? fromExcel(buf) : lower.endsWith('.json') ? fromJson(buf) : { fileError: 'Choose an .xlsx or .json file.' };
  if ('fileError' in read) return empty(read.fileError);
  return check(read.raws);
}

/** The local checks. They mirror the backend rules, so most mistakes are found before anything is sent. */
export function check(raws: Raw[]): Parsed {
  if (!raws.length) return { rows: [], problems: [], duplicates: [], categories: [], fileError: 'The file has no FAQ rows.' };
  if (raws.length > MAX_ROWS) return { rows: [], problems: [], duplicates: [], categories: [], fileError: `The file has ${raws.length} rows. The limit is ${MAX_ROWS} per upload; split it.` };
  const rows: BulkRow[] = []; const problems: RowProblem[] = []; const duplicates: Parsed['duplicates'] = [];
  const seen = new Set<string>();
  for (const r of raws) {
    const errs: string[] = [];
    const category = text(r.category).trim();
    const question = text(r.question).trim();
    const answer = text(r.answer).trim();
    if (!category) errs.push('Category is empty');
    else if (category.length > LIMITS.name.max) errs.push(`Category is longer than ${LIMITS.name.max} characters`);
    errs.push(...validateQuestion(question).map((e) => e.message), ...validateAnswer(answer).map((e) => e.message));
    let sortOrder: number | undefined;
    const so = text(r.sortOrder).trim();
    if (so !== '') {
      const n = Number(so);
      if (!Number.isInteger(n) || validateSortOrder(n).length) errs.push(`Sort order must be a whole number from 0 to ${LIMITS.sortOrder.max}`);
      else sortOrder = n;
    }
    if (errs.length) { problems.push({ row: r.row, message: errs.join('; ') }); continue; }
    const key = `${norm(category)}|${norm(question)}`;
    if (seen.has(key)) { duplicates.push({ row: r.row, question, reason: 'The same question appears earlier in this file for this category' }); continue; }
    seen.add(key);
    rows.push({ row: r.row, category, question, answer, ...(sortOrder !== undefined ? { sortOrder } : {}) });
  }
  const names = new Map<string, string>();
  for (const r of rows) if (!names.has(norm(r.category))) names.set(norm(r.category), r.category);
  return { rows, problems, duplicates, categories: [...names.values()] };
}

/** Categories named in the file that do not exist yet (matching ignores capitals). */
export const missingCategories = (p: Parsed, existing: string[]) => {
  const have = new Set(existing.map(norm));
  return p.categories.filter((c) => !have.has(norm(c)));
};

/** The body for POST /admin/cms/legal-faqs/bulk. No status field: the server always creates drafts. */
export const toRequest = (rows: BulkRow[], createMissingCategories: boolean) => ({
  items: rows.map((r) => ({ category: r.category, question: r.question, answer: r.answer, ...(r.sortOrder !== undefined ? { sortOrder: r.sortOrder } : {}) })),
  ...(createMissingCategories ? { createMissingCategories: true } : {}),
});
