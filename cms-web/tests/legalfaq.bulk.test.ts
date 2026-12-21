// Bulk upload of Legal FAQs in the CMS: file reading and checks (no server), then the real client against the real backend
// on an in-memory PostgreSQL (nothing real is touched). The 61 FAQs of the Flutter preview are the test data.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import * as XLSX from 'xlsx';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { check, MAX_ROWS, missingCategories, parseFaqFile, template, toRequest } from '../src/legalFaqBulk';

const require = createRequire(import.meta.url);
const BACKEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../backend');
const samples = require(path.join(BACKEND, 'src/data/seed/legal-faq-samples.json'));
const v = require(path.join(BACKEND, 'src/validators/legal-faq.validator.js'));

const xlsx = (rows: unknown[][], sheet = 'FAQs'): ArrayBuffer => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), sheet);
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
};
const json = (x: unknown) => new TextEncoder().encode(JSON.stringify(x)).buffer as ArrayBuffer;
const HEAD = ['Category', 'Question', 'Answer', 'Sort order'];

describe('reading a file', () => {
  it('Excel: reads rows with their sheet row numbers, trims, ignores blank rows, keeps bold and line breaks', () => {
    const p = parseFaqFile(xlsx([HEAD, ['  RTI Act ', ' What is the RTI Act? ', 'The **Right to Information Act**.\nSecond line.', 10], [], ['Cyber Law', 'What is hacking?', 'Plain answer', '']]), 'a.xlsx');
    expect(p.fileError).toBeUndefined();
    expect(p.problems).toEqual([]);
    expect(p.rows).toEqual([
      { row: 2, category: 'RTI Act', question: 'What is the RTI Act?', answer: 'The **Right to Information Act**.\nSecond line.', sortOrder: 10 },
      { row: 4, category: 'Cyber Law', question: 'What is hacking?', answer: 'Plain answer' },
    ]);
    expect(p.categories).toEqual(['RTI Act', 'Cyber Law']);
  });
  it('Excel: header names are matched ignoring case and spaces; the sort-order column is optional; the FAQs sheet is preferred', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['notes']]), 'How to fill');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['CATEGORY', ' question ', 'ANSWER'], ['A topic', 'A question?', 'An answer']]), 'faqs');
    const p = parseFaqFile(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer, 'x.xlsx');
    expect(p.rows).toHaveLength(1);
  });
  it('Excel: a missing column, an empty sheet, a wrong file type and a broken file are explained', () => {
    expect(parseFaqFile(xlsx([['Category', 'Question'], ['a', 'b']]), 'x.xlsx').fileError).toMatch(/Missing: Answer/);
    expect(parseFaqFile(xlsx([[]]), 'x.xlsx').fileError).toMatch(/empty/);
    expect(parseFaqFile(xlsx([HEAD]), 'x.xlsx').fileError).toMatch(/no FAQ rows/);
    expect(parseFaqFile(new ArrayBuffer(8), 'x.csv').fileError).toMatch(/\.xlsx or \.json/);
    expect(parseFaqFile(new TextEncoder().encode('not a workbook').buffer as ArrayBuffer, 'x.xlsx').fileError).toBeTruthy();
  });
  it('JSON: a list, or { faqs: [...] } like the sample file; a BOM is fine; bad JSON is explained', () => {
    const list = [{ category: 'A topic', question: 'A question?', answer: 'An **answer**', sortOrder: 5 }];
    expect(parseFaqFile(json(list), 'x.json').rows[0]).toMatchObject({ row: 1, category: 'A topic', sortOrder: 5 });
    expect(parseFaqFile(json({ faqs: list }), 'x.json').rows).toHaveLength(1);
    expect(parseFaqFile(new TextEncoder().encode('\uFEFF' + JSON.stringify(list)).buffer as ArrayBuffer, 'x.json').rows).toHaveLength(1);
    expect(parseFaqFile(json({ nope: 1 }), 'x.json').fileError).toMatch(/list of FAQs/);
    expect(parseFaqFile(new TextEncoder().encode('{bad').buffer as ArrayBuffer, 'x.json').fileError).toMatch(/not valid JSON/);
  });
  it('the template downloads as a readable workbook with the right columns and sheets, and its examples are valid until deleted', () => {
    const wb = XLSX.read(template(['RTI Act', 'Cyber Law']), { type: 'array' });
    expect(wb.SheetNames).toEqual(['FAQs', 'How to fill', 'Categories']);
    expect(XLSX.utils.sheet_to_json<string[]>(wb.Sheets.FAQs, { header: 1 })[0]).toEqual(HEAD);
    expect(parseFaqFile(template(), 'template.xlsx').rows).toHaveLength(2);
  });
});

describe('checks before anything is sent', () => {
  const ok = (over: Record<string, unknown> = {}) => ({ row: 2, category: 'A topic', question: 'A valid question?', answer: 'A valid **answer**.', sortOrder: '', ...over });
  it('names every problem with its row, and does not send those rows', () => {
    const p = check([ok(), ok({ row: 3, answer: 'Click <b>here</b>' }), ok({ row: 4, answer: 'Unbalanced **bold' }), ok({ row: 5, question: 'ab' }), ok({ row: 6, category: '' }), ok({ row: 7, answer: '  ' }),
      ok({ row: 8, sortOrder: 'abc' }), ok({ row: 9, sortOrder: '1.5' }), ok({ row: 10, question: 'Bold **in title**?' }), ok({ row: 11, category: 'x'.repeat(101) }), ok({ row: 12, answer: 'x'.repeat(10001) })]);
    expect(p.rows.map((r) => r.row)).toEqual([2]);
    expect(p.problems.map((x) => x.row)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(p.problems[0].message).toMatch(/HTML/);
    expect(p.problems[1].message).toMatch(/matching closing/);
  });
  it('a repeated question in the same category is left out (first kept); the same question in another category is fine', () => {
    const p = check([ok({ row: 2 }), ok({ row: 3, question: ' a VALID question? ' }), ok({ row: 4, category: 'Other topic' })]);
    expect(p.rows.map((r) => r.row)).toEqual([2, 4]);
    expect(p.duplicates).toHaveLength(1); expect(p.duplicates[0].row).toBe(3);
  });
  it('more than the limit is refused as a whole', () => {
    const p = check(Array.from({ length: MAX_ROWS + 1 }, (_, i) => ok({ row: i + 2, question: `Question number ${i}?` })));
    expect(p.fileError).toMatch(/limit is 500/);
  });
  it('rows the local check accepts are accepted by the real backend validator, and the other way round', () => {
    const cases = ['Plain', 'a **b** c', 'Unbalanced **x', '<i>x</i>', 'a < b', '', 'x'.repeat(10000), 'x'.repeat(10001), 'bell\u0007'];
    for (const answer of cases) {
      const local = check([ok({ answer })]).rows.length === 1;
      const server = v.bulkItem.safeParse({ category: 'A topic', question: 'A valid question?', answer }).success;
      expect({ answer: answer.slice(0, 15), local }).toEqual({ answer: answer.slice(0, 15), local: server });
    }
  });
  it('missing categories are found ignoring capitals; the request never carries a status', () => {
    const p = check([ok(), ok({ row: 3, category: 'rti act', question: 'Another valid one?' })]);
    expect(missingCategories(p, ['RTI Act'])).toEqual(['A topic']);
    expect(missingCategories(p, ['A TOPIC', 'rti ACT'])).toEqual([]);
    const body = toRequest(p.rows, true);
    expect(body.createMissingCategories).toBe(true);
    expect(JSON.stringify(body)).not.toMatch(/status|publish/i);
    expect(toRequest(p.rows, false)).not.toHaveProperty('createMissingCategories');
  });
});

// ───────────── real client ↔ real backend ─────────────
let pg: any; let server: any; let base = '';
const PASSWORD = 'CorrectHorse-battery9';
const q = async (sql: string, p: any[] = []) => (await pg.query(sql, p)).rows;
async function browser() {
  vi.resetModules();
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, x: string) => void storage.set(k, x), removeItem: (k: string) => void storage.delete(k) });
  vi.stubEnv('VITE_API_BASE_URL', base);
  return { api: await import('../src/api'), lib: await import('../src/legalFaq'), bulk: await import('../src/legalFaqBulk') };
}
async function account(role?: 'admin') {
  const email = `bulk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.test`;
  const r = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD, name: 'Bulk E2E' }) });
  const body: any = await r.json();
  if (role) await pg.query(`update public.auth_accounts set role = $1 where user_id = $2`, [role, body.data.user.id]);
  return email;
}
async function signedIn(role?: 'admin') { const b = await browser(); expect(await b.api.auth.signIn(await account(role), PASSWORD)).toBeNull(); return b; }

describe('bulk upload: the CMS client against the real backend', () => {
  beforeAll(async () => {
    require(path.join(BACKEND, 'tests/setup-env.js'));
    pg = await require(path.join(BACKEND, 'tests/helpers/db')).setupDatabase();
    require(path.join(BACKEND, 'tests/helpers/backend-auth')).resetState();
    server = require(path.join(BACKEND, 'src/app')).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });
  afterAll(async () => { await new Promise((r) => server?.close(r)); await pg?.close(); });

  it('a learner cannot bulk upload (403) and nothing is created', async () => {
    const { lib } = await signedIn();
    const r = await lib.bulkCreateFaqs({ items: [{ category: 'X topic', question: 'A question?', answer: 'x' }], createMissingCategories: true }, false);
    expect(r).toMatchObject({ ok: false, kind: 'forbidden', status: 403 });
    expect((await q('select count(*)::int n from public.legal_faq_categories'))[0].n).toBe(0);
  });

  it('JSON file of the 61 existing FAQs: all arrive as drafts with their exact wording, bold and order; 10 categories are created', async () => {
    const { lib, bulk } = await signedIn('admin');
    const parsed = bulk.parseFaqFile(json({ faqs: samples.faqs }), 'faqs.json');
    expect({ rows: parsed.rows.length, problems: parsed.problems.length, dup: parsed.duplicates.length, cats: parsed.categories.length }).toEqual({ rows: 61, problems: 0, dup: 0, cats: 10 });
    expect(bulk.missingCategories(parsed, [])).toHaveLength(10);

    const refused = await lib.bulkCreateFaqs(bulk.toRequest(parsed.rows, false), false); // categories do not exist and were not allowed
    expect(refused).toMatchObject({ ok: false, kind: 'validation', status: 400 });
    expect((refused as any).rowErrors).toHaveLength(50); // the server lists the first 50 and says how many in all
    expect((refused as any).rowErrorCount).toBe(61);
    expect((await q('select count(*)::int n from public.legal_faqs'))[0].n).toBe(0);

    const r = await lib.bulkCreateFaqs(bulk.toRequest(parsed.rows, true), false);
    expect(r.ok).toBe(true);
    const d: any = (r as any).data;
    expect({ created: d.created, skipped: d.skipped, failed: d.failed, cats: d.categoriesCreated, mode: d.mode }).toEqual({ created: 61, skipped: 0, failed: 0, cats: 10, mode: 'atomic' });

    const saved = await q(`select f.question, f.answer, f.status, f.published_at, f.sort_order, c.name from public.legal_faqs f join public.legal_faq_categories c on c.id = f.category_id`);
    expect(saved).toHaveLength(61);
    expect(saved.every((x: any) => x.status === 'draft' && x.published_at === null)).toBe(true);
    for (const f of samples.faqs) {
      const row = saved.find((x: any) => x.question === f.question && x.name === f.category);
      expect(row, f.question).toBeTruthy();
      expect(row.answer).toBe(f.answer);
      expect(row.sort_order).toBe(f.sortOrder);
    }
    const cats = await q('select name, sort_order from public.legal_faq_categories order by sort_order');
    expect(cats.map((c: any) => c.name)).toEqual(samples.categories.map((c: any) => c.name));
    const faqs = await lib.listFaqs({ status: 'draft', limit: 50 });
    expect(faqs).toMatchObject({ ok: true, meta: { total: 61 } });
    const pub: any = await (await fetch(`${base}/legal-faqs`)).json();
    expect(pub.data).toHaveLength(0); // drafts are invisible to learners
  });

  it('uploading the same file again changes nothing (everything is skipped); an edited FAQ is not overwritten', async () => {
    const { lib, bulk } = await signedIn('admin');
    const first: any = (await lib.listFaqs({ q: 'What is an FIR?' }) as any).data[0];
    await lib.updateFaq(first, { answer: 'Edited by an admin' });
    const parsed = bulk.parseFaqFile(json(samples.faqs), 'faqs.json');
    const r: any = await lib.bulkCreateFaqs(bulk.toRequest(parsed.rows, true), false);
    expect(r.ok).toBe(true);
    expect({ created: r.data.created, skipped: r.data.skipped, cats: r.data.categoriesCreated }).toEqual({ created: 0, skipped: 61, cats: 0 });
    expect((await q(`select answer from public.legal_faqs where question = 'What is an FIR?'`))[0].answer).toBe('Edited by an admin');
    expect((await q('select count(*)::int n from public.legal_faqs'))[0].n).toBe(61);
  });

  it('an Excel file works the same way, partial mode reports the refused rows, and atomic mode saves nothing when one row is refused', async () => {
    const { lib, bulk } = await signedIn('admin');
    const rows = [HEAD, ['Brand new topic', 'First excel question?', 'Has **bold** text', 10], ['Brand new topic', 'Second excel question?', 'Plain', 20], ['Cyber Law', 'A new cyber question?', 'x', '']];
    const parsed = bulk.parseFaqFile(xlsx(rows), 'faqs.xlsx');
    expect(parsed.rows).toHaveLength(3);
    expect(bulk.missingCategories(parsed, ['Cyber Law'])).toEqual(['Brand new topic']);
    // the category is not allowed to be created: refused, nothing saved
    const noCat: any = await lib.bulkCreateFaqs(bulk.toRequest(parsed.rows, false), false);
    expect(noCat).toMatchObject({ ok: false, kind: 'validation' });
    expect((await q(`select count(*)::int n from public.legal_faqs where question like '%excel question%'`))[0].n).toBe(0);
    // partial: the Cyber Law row is saved, the two unknown-category rows are reported
    const part: any = await lib.bulkCreateFaqs(bulk.toRequest(parsed.rows, false), true);
    expect(part.ok).toBe(true);
    expect({ created: part.data.created, failed: part.data.failed, success: part.data.success, mode: part.data.mode }).toEqual({ created: 1, failed: 2, success: false, mode: 'partial' });
    expect(part.data.results.map((x: any) => x.status)).toEqual(['failed', 'failed', 'created']);
    expect(part.data.results[0].code).toBe('UNKNOWN_CATEGORY');
    // now with the category allowed
    const all: any = await lib.bulkCreateFaqs(bulk.toRequest(parsed.rows, true), false);
    expect({ created: all.data.created, skipped: all.data.skipped, cats: all.data.categoriesCreated }).toEqual({ created: 2, skipped: 1, cats: 1 });
    expect((await q(`select status, answer, sort_order from public.legal_faqs where question = 'First excel question?'`))[0]).toEqual({ status: 'draft', answer: 'Has **bold** text', sort_order: 10 });
  });

  it('a row the local check would catch is also refused by the server (the browser is not trusted)', async () => {
    const { lib } = await signedIn('admin');
    const r: any = await lib.bulkCreateFaqs({ items: [{ category: 'Cyber Law', question: 'Sneaky html?', answer: '<script>alert(1)</script>' }] }, false);
    expect(r).toMatchObject({ ok: false, kind: 'validation', status: 400 });
    expect(r.rowErrors[0]).toMatchObject({ index: 0 });
    expect((await q(`select count(*)::int n from public.legal_faqs where question = 'Sneaky html?'`))[0].n).toBe(0);
    const pub: any = await lib.bulkCreateFaqs({ items: [{ category: 'Cyber Law', question: 'Publish me now?', answer: 'x', status: 'published' }] }, false);
    expect(pub).toMatchObject({ ok: false, kind: 'validation' });
  });

  it('signed out: 401, nothing created; and audit rows exist for every created FAQ', async () => {
    const out = await browser();
    expect(await out.lib.bulkCreateFaqs({ items: [{ category: 'X', question: 'Anon question?', answer: 'x' }] }, false)).toMatchObject({ ok: false, kind: 'unauthorized' });
    expect((await q(`select count(*)::int n from public.cms_audit_log where entity = 'legal_faq' and action = 'create'`))[0].n).toBe(61 + 3);
  });
});
