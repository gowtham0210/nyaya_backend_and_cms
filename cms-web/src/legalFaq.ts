// Legal FAQs in the CMS: the API client, error handling and the answer-text rules. Pure TypeScript (no React), so it can be tested on its own.
//
//   categories   GET    /admin/cms/legal-faq-categories            list (limit, offset, q, isActive)       meta { total, limit, offset }
//                POST   /admin/cms/legal-faq-categories            { name, slug, description?, sortOrder?, isActive? }
//                PATCH  /admin/cms/legal-faq-categories/:id        any of the fields above     + If-Match: <rowVersion>
//                DELETE /admin/cms/legal-faq-categories/:id        + If-Match                  409 HAS_FAQS while it has FAQs
//   FAQs         GET    /admin/cms/legal-faqs                      list (limit, offset, q, category_id, status)
//                POST   /admin/cms/legal-faqs                      { categoryId, question, answer, sortOrder? }   always a draft
//                PATCH  /admin/cms/legal-faqs/:id                  any of the fields above     + If-Match
//                POST   /admin/cms/legal-faqs/:id/publish          {} + If-Match   (and /unpublish)
//                DELETE /admin/cms/legal-faqs/:id                  + If-Match
// The backend is the only authority: it checks the admin role in the database, validates every field, keeps published_at and
// the audit trail. The rules below only give the editor an early, exact message; the server's answer always wins.
import { call, Reply } from './api';

// ───────────── types (as the backend returns them) ─────────────
export type Category = {
  id: string; name: string; slug: string; description: string; sortOrder: number; isActive: boolean; rowVersion: number;
  faqCount?: number; publishedCount?: number; createdAt?: string; updatedAt?: string;
};
export type Faq = {
  id: string; categoryId: string; categoryName: string; question: string; answer: string; sortOrder: number;
  status: 'draft' | 'published'; publishedAt: string | null; rowVersion: number; updatedAt?: string;
};
export type FieldError = { field: string; message: string };
export type Page = { total: number; limit: number; offset: number };
export type FailKind = 'validation' | 'duplicate' | 'conflict' | 'precondition' | 'not_found' | 'has_faqs' | 'unauthorized' | 'forbidden' | 'network' | 'server' | 'other';
export type Failure = { ok: false; kind: FailKind; status: number; message: string; fields: FieldError[]; current?: any; faqCount?: number };
export type Ok<T> = { ok: true; data: T; meta?: Page };
export type Result<T> = Ok<T> | Failure;

// ───────────── answer, question and category rules (the same as backend/src/validators/legal-faq.validator.js) ─────────────
export const LIMITS = { question: { min: 3, max: 300 }, answer: { min: 1, max: 10000 }, name: { min: 1, max: 100 }, description: { max: 500 }, slug: { max: 80 }, sortOrder: { max: 1000000 } };
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/; // tab and line breaks are allowed
const HTML_LIKE = /<[a-zA-Z/!?]/; // "<b>", "</p>", "<!--": a tag start. "a < b" stays allowed
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const boldMarks = (s: string) => (s.match(/\*\*/g) || []).length;

function plain(value: string, field: string, label: string, min: number, max: number): FieldError[] {
  const t = value.trim();
  const out: FieldError[] = [];
  if (t.length < min) out.push({ field, message: min <= 1 ? `${label} is required` : `${label} must be at least ${min} characters` });
  else if (t.length > max) out.push({ field, message: `${label} must be at most ${max} characters (now ${t.length})` });
  if (CONTROL.test(t)) out.push({ field, message: `${label} contains control characters` });
  if (HTML_LIKE.test(t)) out.push({ field, message: `${label} must not contain HTML` });
  return out;
}

export const validateQuestion = (v: string): FieldError[] => {
  const e = plain(v, 'question', 'The question', LIMITS.question.min, LIMITS.question.max);
  if (v.includes('**')) e.push({ field: 'question', message: 'The question is plain text (no ** markers)' });
  return e;
};
export const validateAnswer = (v: string): FieldError[] => {
  const e = plain(v, 'answer', 'The answer', LIMITS.answer.min, LIMITS.answer.max);
  if (boldMarks(v.trim()) % 2 !== 0) e.push({ field: 'answer', message: 'Every ** must have a matching closing ** (bold is written as **word**)' });
  return e;
};
export const validateSortOrder = (v: unknown): FieldError[] =>
  Number.isInteger(v) && (v as number) >= 0 && (v as number) <= LIMITS.sortOrder.max ? [] : [{ field: 'sortOrder', message: `Display order is a whole number from 0 to ${LIMITS.sortOrder.max}` }];
export const validateCategory = (c: { name: string; slug: string; description: string; sortOrder: number }): FieldError[] => {
  const e = plain(c.name, 'name', 'The name', LIMITS.name.min, LIMITS.name.max);
  const slug = c.slug.trim();
  if (!slug) e.push({ field: 'slug', message: 'The slug is required' });
  else if (slug.length > LIMITS.slug.max) e.push({ field: 'slug', message: `The slug must be at most ${LIMITS.slug.max} characters` });
  else if (!SLUG.test(slug)) e.push({ field: 'slug', message: 'Use lower-case letters, digits and single hyphens (for example "consumer-rights")' });
  e.push(...plain(c.description, 'description', 'The description', 0, LIMITS.description.max));
  e.push(...validateSortOrder(c.sortOrder));
  return e;
};
export const validateFaq = (f: { categoryId: string; question: string; answer: string; sortOrder: number }): FieldError[] => [
  ...(f.categoryId ? [] : [{ field: 'categoryId', message: 'Choose a category' }]),
  ...validateQuestion(f.question), ...validateAnswer(f.answer), ...validateSortOrder(f.sortOrder),
];

/** A suggested slug for a category name ("Consumer Rights!" -> "consumer-rights"). */
export const slugify = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, LIMITS.slug.max);

// ───────────── the answer text: bold only ─────────────
export type Segment = { text: string; bold: boolean };

/** Splits an answer at its ** markers. Everything else is shown as plain text (never as HTML). An unmatched trailing ** stays visible. */
export function answerSegments(answer: string): Segment[] {
  const parts = answer.split('**');
  const out: Segment[] = [];
  const closed = parts.length % 2 === 1; // an even number of markers closes every pair
  parts.forEach((p, i) => {
    const bold = i % 2 === 1;
    if (bold && !closed && i === parts.length - 1) out.push({ text: `**${p}`, bold: false });
    else if (p) out.push({ text: p, bold });
  });
  return out;
}

export type Edit = { text: string; start: number; end: number; changed: boolean; reason?: string };

/**
 * The Bold button. With nothing selected it inserts **bold** and selects the word; with a selection it wraps it in ** (spaces at the edges stay
 * outside); a selection that is already bold (or sits between ** markers) becomes plain again. The result always has matching pairs.
 */
export function toggleBold(text: string, start: number, end: number): Edit {
  const lo = Math.max(0, Math.min(start, end));
  const hi = Math.min(text.length, Math.max(start, end));
  const sel = text.slice(lo, hi);
  const same = (reason: string): Edit => ({ text, start: lo, end: hi, changed: false, reason });
  if (!sel.trim()) {
    const ins = `${text.slice(0, hi)}**bold**${text.slice(hi)}`; // after any selected spaces: they are kept
    return { text: ins, start: hi + 2, end: hi + 6, changed: true };
  }
  const lead = sel.length - sel.trimStart().length;
  const trail = sel.length - sel.trimEnd().length;
  const a = lo + lead;
  const b = hi - trail;
  const core = text.slice(a, b);
  // Already inside a pair: remove the markers that surround the selection.
  if (a >= 2 && text.slice(a - 2, a) === '**' && text.slice(b, b + 2) === '**' && boldMarks(core) === 0) {
    return { text: `${text.slice(0, a - 2)}${core}${text.slice(b + 2)}`, start: a - 2, end: b - 2, changed: true };
  }
  // The selection itself is **word**: unwrap it.
  if (core.length >= 4 && core.startsWith('**') && core.endsWith('**') && boldMarks(core) === 2) {
    const inner = core.slice(2, -2);
    return { text: `${text.slice(0, a)}${inner}${text.slice(b)}`, start: a, end: a + inner.length, changed: true };
  }
  if (boldMarks(core) % 2 !== 0) return same('The selection cuts through a bold word. Select the whole word, or none of it.');
  const plainCore = core.split('**').join(''); // make the whole selection one bold run
  const wrapped = `${text.slice(0, a)}**${plainCore}**${text.slice(b)}`;
  return { text: wrapped, start: a + 2, end: a + 2 + plainCore.length, changed: true };
}

// ───────────── errors ─────────────
/** Turns a backend reply into one clear failure: a message for the screen, and field messages for the form. */
export function explain(r: Reply, subject: string): Failure {
  const code = r.error?.code;
  const server = r.error?.message || '';
  const fields: FieldError[] = Array.isArray(r.error?.details) ? r.error.details.filter((d: any) => d && typeof d.message === 'string').map((d: any) => ({ field: String(d.field || ''), message: d.message })) : [];
  const base = { ok: false as const, status: r.status, fields };
  if (r.status === 0) return { ...base, kind: 'network', message: 'Cannot reach the Nyaya Kural server. Nothing was saved. Check the connection and try again.' };
  if (r.status === 401) return { ...base, kind: 'unauthorized', message: 'Your session has ended. Sign in again, then repeat this action.' };
  if (r.status === 403) return { ...base, kind: 'forbidden', message: `This account is not allowed to change ${subject}. Only admins can.` };
  if (r.status === 404) return { ...base, kind: 'not_found', message: `This ${subject} no longer exists. It may have been deleted by another admin. Reload the list.` };
  if (r.status === 428) return { ...base, kind: 'precondition', message: 'The server needs the version you last saw. Reload the list and try again.' };
  if (r.status === 400) {
    return { ...base, kind: 'validation', message: fields.length ? 'Please fix the highlighted fields.' : server || 'The server rejected the request.' };
  }
  if (r.status === 409) {
    if (code === 'VERSION_CONFLICT') {
      return { ...base, kind: 'conflict', current: r.error?.details?.current, message: `Someone else changed this ${subject} after you opened it. Nothing was saved. Load the latest version, then make your change again.` };
    }
    if (code === 'HAS_FAQS') {
      const n = r.error?.details?.faqCount;
      return { ...base, kind: 'has_faqs', faqCount: n, message: `This category still has ${typeof n === 'number' ? n : 'some'} FAQ${n === 1 ? '' : 's'}. Delete or move them first, or make the category inactive instead.` };
    }
    const dup: Record<string, [string, string]> = {
      DUPLICATE_QUESTION: ['question', 'This question already exists in the category.'],
      DUPLICATE_SLUG: ['slug', 'Another category already uses this slug.'],
      DUPLICATE_NAME: ['name', 'Another category already has this name.'],
    };
    if (code && dup[code]) return { ...base, kind: 'duplicate', fields: [{ field: dup[code][0], message: dup[code][1] }], message: dup[code][1] };
    return { ...base, kind: 'other', message: server || 'The change conflicts with the current data.' };
  }
  if (r.status >= 500) return { ...base, kind: 'server', message: 'The server could not complete this. Nothing was confirmed as saved. Reload to check, then try again.' };
  return { ...base, kind: 'other', message: server || `The server answered ${r.status}.` };
}

const done = <T>(r: Reply, subject: string): Result<T> =>
  r.status >= 200 && r.status < 300 ? { ok: true, data: r.data as T, ...(r.meta ? { meta: r.meta as Page } : {}) } : explain(r, subject);
const ifMatch = (rowVersion: number) => ({ 'If-Match': String(rowVersion) });
const qs = (o: Record<string, string | number | undefined>) => {
  const p = Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
  return p.length ? `?${p.join('&')}` : '';
};

// ───────────── categories ─────────────
const CAT = '/admin/cms/legal-faq-categories';
export type CategoryInput = { name: string; slug: string; description: string; sortOrder: number; isActive: boolean };

/** Every category (the server pages at 200). */
export async function listCategories(): Promise<Result<Category[]>> {
  const all: Category[] = [];
  for (let offset = 0; ; offset += 200) {
    const r = await call('GET', `${CAT}${qs({ limit: 200, offset })}`);
    const page = done<Category[]>(r, 'categories');
    if (!page.ok) return page;
    all.push(...page.data);
    if (page.data.length < 200 || all.length >= (page.meta?.total ?? 0)) return { ok: true, data: all };
  }
}
export const createCategory = async (c: CategoryInput) => done<Category>(await call('POST', CAT, c), 'category');
/** Sends only what changed. */
export const updateCategory = async (c: Category, change: Partial<CategoryInput>) => done<Category>(await call('PATCH', `${CAT}/${c.id}`, change, ifMatch(c.rowVersion)), 'category');
export const deleteCategory = async (c: Category) => done<{ deleted: boolean; id: string }>(await call('DELETE', `${CAT}/${c.id}`, undefined, ifMatch(c.rowVersion)), 'category');

// ───────────── FAQs ─────────────
const FAQ = '/admin/cms/legal-faqs';
export type FaqInput = { categoryId: string; question: string; answer: string; sortOrder: number };
export type FaqQuery = { q?: string; category_id?: string; status?: 'draft' | 'published'; limit?: number; offset?: number };

export const listFaqs = async (f: FaqQuery) => done<Faq[]>(await call('GET', `${FAQ}${qs({ limit: 50, ...f, q: f.q?.trim() || undefined })}`), 'FAQs');
export const createFaq = async (f: FaqInput) => done<Faq>(await call('POST', FAQ, f), 'FAQ');
export const updateFaq = async (f: Faq, change: Partial<FaqInput>) => done<Faq>(await call('PATCH', `${FAQ}/${f.id}`, change, ifMatch(f.rowVersion)), 'FAQ');
export const publishFaq = async (f: Faq) => done<Faq>(await call('POST', `${FAQ}/${f.id}/publish`, {}, ifMatch(f.rowVersion)), 'FAQ');
export const unpublishFaq = async (f: Faq) => done<Faq>(await call('POST', `${FAQ}/${f.id}/unpublish`, {}, ifMatch(f.rowVersion)), 'FAQ');
export const deleteFaq = async (f: Faq) => done<{ deleted: boolean; id: string }>(await call('DELETE', `${FAQ}/${f.id}`, undefined, ifMatch(f.rowVersion)), 'FAQ');

// ───────────── bulk upload ─────────────
export type BulkRecord = { index: number; id?: string; status: 'created' | 'skipped' | 'failed'; reason?: string; code?: string };
export type BulkFaqResult = {
  success: boolean; mode: 'atomic' | 'partial'; total: number; created: number; updated: number; skipped: number; failed: number;
  categoriesCreated: number; errors: { index: number; errors: FieldError[]; code?: string }[]; results: BulkRecord[];
};
export type BulkFailure = Failure & { rowErrors: { index: number; errors: FieldError[]; code?: string }[]; rowErrorCount: number };

/** POST /admin/cms/legal-faqs/bulk (always creates drafts). In atomic mode a refusal comes back as a failure listing the rows (rowErrors) and nothing was saved. */
export async function bulkCreateFaqs(body: { items: unknown[]; createMissingCategories?: boolean }, partial: boolean): Promise<Result<BulkFaqResult> | BulkFailure> {
  const r = await call('POST', `${FAQ}/bulk${partial ? '?partial=true' : ''}`, body);
  if (r.status === 200 && r.data && typeof r.data.created === 'number') return { ok: true, data: r.data as BulkFaqResult };
  const f = explain(r, 'FAQs');
  const rowErrors = Array.isArray(r.error?.details?.errors) ? r.error.details.errors : [];
  const message = f.kind === 'validation' && rowErrors.length ? `${r.error?.message || 'Some rows are not valid; nothing was saved'}.` : f.message;
  const rowErrorCount = typeof r.error?.details?.errorCount === 'number' ? r.error.details.errorCount : rowErrors.length;
  return { ...f, message, rowErrors, rowErrorCount };
}
