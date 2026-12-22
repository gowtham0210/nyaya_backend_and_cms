// Legal FAQs in the CMS, without a server: the answer rules (checked against the REAL backend validator), the Bold helper, the preview,
// the error messages and the exact requests the client sends. fetch is replaced by a recorder, so nothing touches a network.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AnswerEditor, AnswerPreview } from '../src/AnswerEditor';
import { answerSegments, explain, slugify, toggleBold, validateAnswer, validateCategory, validateFaq, validateQuestion } from '../src/legalFaq';
import { reorder } from '../src/sections/LegalFaqs';

const require = createRequire(import.meta.url);
const BACKEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../backend');
const v = require(path.join(BACKEND, 'src/validators/legal-faq.validator.js'));
const UUID = '8b0c4f3e-9d57-4c1a-8e2b-1f6a5d3c7b90';

// ───────────── the editor's rules are the backend's rules ─────────────
describe('answer, question and category rules match the backend validator exactly', () => {
  const answers = [
    'Plain text', 'Two **important** words and **another**.', '**start** and end **x**', 'If a < b and b > c that is fine.', '5 < 7', 'a<5',
    '', '   ', 'Unbalanced **bold', '**', '***', '****', '<script>alert(1)</script>', 'Click <b>here</b>', '</p>', '<!-- x -->', '<?xml?>', '<img src=x onerror=1>',
    'bell\u0007char', 'null\u0000byte', 'tab\there is fine', 'line\nbreak\r\nis fine', 'x'.repeat(10000), 'x'.repeat(10001), `${'x'.repeat(9999)} `, 'ünïcödé **bold** हिन्दी',
    '**a****b**', 'a ** b ** c', '* single * star', '__underline__', '# heading', '[link](http://x.test)', '`code`',
  ];
  it('answer: the same verdict as the server for every case', () => {
    for (const a of answers) {
      const server = v.faqCreate.safeParse({ categoryId: UUID, question: 'A valid question?', answer: a }).success;
      expect({ answer: a.slice(0, 40), editor: validateAnswer(a).length === 0 }).toEqual({ answer: a.slice(0, 40), editor: server });
    }
  });
  it('question: the same verdict as the server (including no ** markers and no HTML)', () => {
    const qs = ['ab', 'abc', 'What is bail?', '  padded  ', 'x'.repeat(300), 'x'.repeat(301), 'Bold **in title**?', '<b>x</b> question', 'a < b question', 'bell\u0007 question', '', '   '];
    for (const q of qs) {
      const server = v.faqCreate.safeParse({ categoryId: UUID, question: q, answer: 'ok' }).success;
      expect({ q: q.slice(0, 30), editor: validateQuestion(q).length === 0 }).toEqual({ q: q.slice(0, 30), editor: server });
    }
  });
  it('category: the same verdict as the server for name, slug, description and display order', () => {
    const base = { name: 'Consumer rights', slug: 'consumer-rights', description: 'Buying and selling', sortOrder: 1 };
    const cases: any[] = [
      base, { ...base, name: '' }, { ...base, name: 'x'.repeat(100) }, { ...base, name: 'x'.repeat(101) }, { ...base, name: '<b>x</b>' },
      { ...base, slug: 'Bad Slug' }, { ...base, slug: 'a--b' }, { ...base, slug: '-a' }, { ...base, slug: 'a-' }, { ...base, slug: 'a1-b2' }, { ...base, slug: '' }, { ...base, slug: 'x'.repeat(80) }, { ...base, slug: 'x'.repeat(81) },
      { ...base, description: '' }, { ...base, description: 'x'.repeat(500) }, { ...base, description: 'x'.repeat(501) }, { ...base, description: 'a <script>' },
      { ...base, sortOrder: 0 }, { ...base, sortOrder: -1 }, { ...base, sortOrder: 1.5 }, { ...base, sortOrder: 1000000 }, { ...base, sortOrder: 1000001 }, { ...base, sortOrder: NaN },
    ];
    for (const c of cases) {
      const server = v.categoryCreate.safeParse({ name: c.name, slug: c.slug, description: c.description, sortOrder: c.sortOrder }).success;
      expect({ c: JSON.stringify(c).slice(0, 80), editor: validateCategory(c).length === 0 }).toEqual({ c: JSON.stringify(c).slice(0, 80), editor: server });
    }
  });
  it('a FAQ needs a category, a question and an answer', () => {
    expect(validateFaq({ categoryId: '', question: 'What is bail?', answer: 'x', sortOrder: 0 }).map((e) => e.field)).toEqual(['categoryId']);
    expect(validateFaq({ categoryId: UUID, question: 'What is bail?', answer: 'x **y**', sortOrder: 0 })).toEqual([]);
    expect(validateFaq({ categoryId: UUID, question: '', answer: '', sortOrder: -2 }).map((e) => e.field).sort()).toEqual(['answer', 'question', 'sortOrder']);
  });
  it('slugify suggests a valid slug', () => {
    for (const [name, slug] of [['Consumer Rights!', 'consumer-rights'], ['  Tenancy & Rent  ', 'tenancy-rent'], ['Café déjà vu', 'cafe-deja-vu'], ['2005 Act', '2005-act']]) expect(slugify(name)).toBe(slug);
    expect(validateCategory({ name: 'x', slug: slugify('Consumer Rights!'), description: '', sortOrder: 0 })).toEqual([]);
  });
});

// ───────────── bold ─────────────
describe('the Bold button', () => {
  const bold = (t: string, a: number, b: number) => toggleBold(t, a, b);
  it('wraps the selected word, leaving the spaces outside', () => {
    expect(bold('this is important text', 8, 17)).toMatchObject({ text: 'this is **important** text', changed: true });
    expect(bold('this is important text', 7, 18)).toMatchObject({ text: 'this is **important** text' });
    const r = bold('a word b', 2, 6);
    expect(r.text.slice(r.start, r.end)).toBe('word');
  });
  it('with nothing selected it inserts **bold** and selects the word', () => {
    const r = bold('ab', 1, 1);
    expect(r.text).toBe('a**bold**b');
    expect(r.text.slice(r.start, r.end)).toBe('bold');
    expect(bold('x', 1, 1).text).toBe('x**bold**');
    expect(bold('a b', 1, 2).text).toBe('a **bold**b'); // only a space selected: treated as a cursor, the space is kept
  });
  it('a second press makes it plain again (selection of the word, or of the whole **word**)', () => {
    expect(bold('this **important** text', 7, 16)).toMatchObject({ text: 'this important text', changed: true });
    expect(bold('this **important** text', 5, 18)).toMatchObject({ text: 'this important text' });
    const once = bold('one two three', 4, 7);
    const twice = bold(once.text, once.start, once.end);
    expect(twice.text).toBe('one two three');
  });
  it('never leaves unbalanced markers: a selection that cuts a bold word is refused', () => {
    const r = bold('a **big** day', 5, 10); // "ig** " cuts through the pair
    expect(r.changed).toBe(false);
    expect(r.reason).toMatch(/whole word/);
    expect(r.text).toBe('a **big** day');
  });
  it('makes a mixed selection one bold run', () => {
    expect(bold('x **a** and b y', 2, 13).text).toBe('x **a and b** y');
  });
  it('whatever you do, the result stays valid for the server', () => {
    let t = 'The right to information under the RTI Act 2005 is a statutory right.';
    for (const [a, b] of [[4, 9], [0, 3], [4, 9], [30, 40], [0, 0], [20, 20]]) t = toggleBold(t, a, b).text;
    expect(validateAnswer(t)).toEqual([]);
    expect(v.faqCreate.safeParse({ categoryId: UUID, question: 'A valid question?', answer: t }).success).toBe(true);
  });
});

// ───────────── preview ─────────────
describe('answer preview', () => {
  it('splits at ** markers and shows an unmatched marker as it is', () => {
    expect(answerSegments('a **b** c')).toEqual([{ text: 'a ', bold: false }, { text: 'b', bold: true }, { text: ' c', bold: false }]);
    expect(answerSegments('**all**')).toEqual([{ text: 'all', bold: true }]);
    expect(answerSegments('a **b')).toEqual([{ text: 'a ', bold: false }, { text: '**b', bold: false }]);
    expect(answerSegments('plain')).toEqual([{ text: 'plain', bold: false }]);
  });
  it('renders bold words in <strong> and escapes everything else: no HTML can get through', () => {
    const html = renderToStaticMarkup(createElement(AnswerPreview, { text: 'Pay **within 30 days** or <script>alert(1)</script> & <b>x</b>' }));
    expect(html).toContain('<strong>within 30 days</strong>');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>');
    expect(html).toContain('&lt;script&gt;');
    expect(renderToStaticMarkup(createElement(AnswerPreview, { text: '  ' }))).toContain('Nothing to preview');
  });
  it('the editor shows the count, the Bold button, the rules and the problems of the text', () => {
    const html = renderToStaticMarkup(createElement(AnswerEditor, { value: 'Bad **bold', onChange: () => {}, serverErrors: [{ field: 'answer', message: 'Server says no' }] }));
    expect(html).toContain('aria-label="Bold"');
    expect(html).toContain('10/10000');
    expect(html).toContain('matching closing **');
    expect(html).toContain('Server says no');
    expect(html).toContain('Only <b>**bold**</b> is supported');
    expect(renderToStaticMarkup(createElement(AnswerEditor, { value: 'Fine **text**', onChange: () => {} }))).not.toContain('role="alert"');
  });
});

// ───────────── ordering ─────────────
describe('display order', () => {
  it('moves an item by renumbering in steps of 10, even when every order is 0, and only changes what must change', () => {
    const items = [{ id: 'a', sortOrder: 0 }, { id: 'b', sortOrder: 0 }, { id: 'c', sortOrder: 0 }];
    expect(reorder(items, 2, -1)).toEqual([{ id: 'a', sortOrder: 10 }, { id: 'c', sortOrder: 20 }, { id: 'b', sortOrder: 30 }]);
    const tidy = [{ id: 'a', sortOrder: 10 }, { id: 'b', sortOrder: 20 }, { id: 'c', sortOrder: 30 }];
    expect(reorder(tidy, 0, 1)).toEqual([{ id: 'b', sortOrder: 10 }, { id: 'a', sortOrder: 20 }]);
    expect(reorder(tidy, 0, -1)).toEqual([]);
    expect(reorder(tidy, 2, 1)).toEqual([]);
  });
});

// ───────────── error messages ─────────────
describe('every backend failure becomes a clear message', () => {
  const r = (status: number, code?: string, details?: any, message = 'server text') => ({ status, data: null, error: { code, message, details } });
  it('400 keeps the field messages so the form can highlight them', () => {
    const f = explain(r(400, 'VALIDATION_ERROR', [{ field: 'answer', message: 'The answer must not contain HTML' }]), 'FAQ');
    expect(f).toMatchObject({ ok: false, kind: 'validation', status: 400, fields: [{ field: 'answer', message: 'The answer must not contain HTML' }] });
    expect(f.message).toMatch(/fix the highlighted/i);
    expect(explain(r(400, 'INVALID_JSON'), 'FAQ').message).toBe('server text');
  });
  it('409 duplicates point at the field', () => {
    expect(explain(r(409, 'DUPLICATE_QUESTION'), 'FAQ')).toMatchObject({ kind: 'duplicate', fields: [{ field: 'question', message: expect.stringMatching(/already exists/) }] });
    expect(explain(r(409, 'DUPLICATE_SLUG'), 'category').fields[0].field).toBe('slug');
    expect(explain(r(409, 'DUPLICATE_NAME'), 'category').fields[0].field).toBe('name');
  });
  it('409 version conflict says someone else changed it, nothing was saved, and carries the current row', () => {
    const f = explain(r(409, 'VERSION_CONFLICT', { currentRowVersion: 4, current: { id: 'x', rowVersion: 4 } }), 'FAQ');
    expect(f.kind).toBe('conflict'); expect(f.message).toMatch(/Someone else changed this FAQ/); expect(f.message).toMatch(/Nothing was saved/); expect(f.current).toEqual({ id: 'x', rowVersion: 4 });
  });
  it('409 HAS_FAQS tells how many FAQs are left and what to do', () => {
    expect(explain(r(409, 'HAS_FAQS', { faqCount: 3 }), 'category').message).toMatch(/still has 3 FAQs.*inactive/);
    expect(explain(r(409, 'HAS_FAQS', { faqCount: 1 }), 'category').message).toMatch(/still has 1 FAQ\./);
  });
  it('401, 403, 404, 428, 5xx and a lost connection', () => {
    expect(explain(r(401), 'FAQ')).toMatchObject({ kind: 'unauthorized', message: expect.stringMatching(/Sign in again/) });
    expect(explain(r(403), 'FAQ')).toMatchObject({ kind: 'forbidden', message: expect.stringMatching(/Only admins/) });
    expect(explain(r(404), 'FAQ')).toMatchObject({ kind: 'not_found', message: expect.stringMatching(/no longer exists/) });
    expect(explain(r(428), 'FAQ').kind).toBe('precondition');
    expect(explain(r(500), 'FAQ')).toMatchObject({ kind: 'server', message: expect.stringMatching(/Nothing was confirmed as saved/) });
    expect(explain(r(503), 'FAQ').kind).toBe('server');
    expect(explain({ status: 0, data: null, error: { code: 'NETWORK', message: 'x' } }, 'FAQ')).toMatchObject({ kind: 'network', message: expect.stringMatching(/Nothing was saved/) });
  });
});

// ───────────── the requests the client sends ─────────────
const BASE = 'http://api.test/api/v1';
type Call = { method: string; url: string; headers: Record<string, string>; body: any };
let calls: Call[] = [];
let replies: Array<{ status: number; body?: any } | 'network'> = [];

async function load() {
  vi.resetModules();
  const store = new Map([['nk_cms_session_v1', JSON.stringify({ accessToken: 'access-1', refreshToken: 'refresh-1', expiresAt: Math.floor(Date.now() / 1000) + 600, userId: 'u1', email: 'admin@example.test' })]]);
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, x: string) => void store.set(k, x), removeItem: (k: string) => void store.delete(k) });
  vi.stubEnv('VITE_API_BASE_URL', BASE);
  vi.stubGlobal('fetch', async (url: string, init: any = {}) => {
    calls.push({ method: init.method ?? 'GET', url, headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined });
    const next = replies.shift();
    if (next === undefined) throw new Error(`unexpected request ${init.method} ${url}`);
    if (next === 'network') throw new TypeError('Failed to fetch');
    return { status: next.status, json: async () => next.body ?? {} };
  });
  return import('../src/legalFaq');
}
const ok = (data: any, meta?: any) => ({ status: 200, body: { success: true, data, ...(meta ? { meta } : {}) } });
const cat = (extra: any = {}) => ({ id: 'c1', name: 'Consumer', slug: 'consumer', description: '', sortOrder: 1, isActive: true, rowVersion: 3, ...extra });
const faq = (extra: any = {}) => ({ id: 'f1', categoryId: 'c1', categoryName: 'Consumer', question: 'What is bail?', answer: 'x', sortOrder: 0, status: 'draft', publishedAt: null, rowVersion: 5, ...extra });

beforeEach(() => { calls = []; replies = []; vi.unstubAllEnvs(); });

describe('requests: method, path, If-Match and body', () => {
  it('categories: list (paged), create, patch with If-Match, delete with If-Match', async () => {
    const api = await load();
    replies.push(ok([cat()], { total: 1, limit: 200, offset: 0 }));
    const list = await api.listCategories();
    expect(list).toMatchObject({ ok: true, data: [{ id: 'c1' }] });
    expect(calls[0]).toMatchObject({ method: 'GET', url: `${BASE}/admin/cms/legal-faq-categories?limit=200&offset=0` });
    expect(calls[0].headers.Authorization).toBe('Bearer access-1');

    replies.push({ status: 201, body: { success: true, data: cat({ id: 'c2' }) } });
    expect(await api.createCategory({ name: 'Tenancy', slug: 'tenancy', description: '', sortOrder: 2, isActive: true })).toMatchObject({ ok: true });
    expect(calls[1]).toMatchObject({ method: 'POST', url: `${BASE}/admin/cms/legal-faq-categories`, body: { name: 'Tenancy', slug: 'tenancy', isActive: true } });
    expect(calls[1].headers['If-Match']).toBeUndefined();

    replies.push(ok(cat({ isActive: false, rowVersion: 4 })));
    const patched = await api.updateCategory(cat() as any, { isActive: false });
    expect(patched).toMatchObject({ ok: true, data: { rowVersion: 4 } });
    expect(calls[2]).toMatchObject({ method: 'PATCH', url: `${BASE}/admin/cms/legal-faq-categories/c1`, body: { isActive: false } });
    expect(calls[2].headers['If-Match']).toBe('3');

    replies.push(ok({ deleted: true, id: 'c1' }));
    await api.deleteCategory(cat() as any);
    expect(calls[3]).toMatchObject({ method: 'DELETE', url: `${BASE}/admin/cms/legal-faq-categories/c1`, body: undefined });
    expect(calls[3].headers['If-Match']).toBe('3');
  });

  it('FAQs: filters become query parameters; create sends the fields; patch, publish, unpublish and delete carry If-Match', async () => {
    const api = await load();
    replies.push(ok([faq()], { total: 61, limit: 50, offset: 50 }));
    const list = await api.listFaqs({ q: ' 2005 ', category_id: 'c1', status: 'draft', offset: 50 });
    expect(list).toMatchObject({ ok: true, meta: { total: 61, limit: 50, offset: 50 } });
    expect(calls[0].url).toBe(`${BASE}/admin/cms/legal-faqs?limit=50&q=2005&category_id=c1&status=draft&offset=50`);
    replies.push(ok([], { total: 0, limit: 50, offset: 0 }));
    await api.listFaqs({ q: '   ' });
    expect(calls[1].url).toBe(`${BASE}/admin/cms/legal-faqs?limit=50`);
    replies.push(ok([], { total: 0, limit: 50, offset: 0 }));
    await api.listFaqs({ q: '100% & more?' });
    expect(calls[2].url).toContain('q=100%25%20%26%20more%3F');

    replies.push({ status: 201, body: { success: true, data: faq() } });
    await api.createFaq({ categoryId: 'c1', question: 'What is bail?', answer: 'It is **release**.', sortOrder: 4 });
    expect(calls[3]).toMatchObject({ method: 'POST', url: `${BASE}/admin/cms/legal-faqs`, body: { categoryId: 'c1', question: 'What is bail?', answer: 'It is **release**.', sortOrder: 4 } });
    expect(calls[3].body).not.toHaveProperty('status');

    replies.push(ok(faq({ rowVersion: 6 })));
    await api.updateFaq(faq() as any, { answer: 'new **text**' });
    expect(calls[4]).toMatchObject({ method: 'PATCH', url: `${BASE}/admin/cms/legal-faqs/f1`, body: { answer: 'new **text**' } });
    expect(calls[4].headers['If-Match']).toBe('5');

    replies.push(ok(faq({ status: 'published', rowVersion: 6 })));
    await api.publishFaq(faq() as any);
    expect(calls[5]).toMatchObject({ method: 'POST', url: `${BASE}/admin/cms/legal-faqs/f1/publish`, body: {} });
    expect(calls[5].headers['If-Match']).toBe('5');
    replies.push(ok(faq({ rowVersion: 7 })));
    await api.unpublishFaq(faq({ status: 'published', rowVersion: 6 }) as any);
    expect(calls[6]).toMatchObject({ method: 'POST', url: `${BASE}/admin/cms/legal-faqs/f1/unpublish` });
    expect(calls[6].headers['If-Match']).toBe('6');
    replies.push(ok({ deleted: true, id: 'f1' }));
    await api.deleteFaq(faq() as any);
    expect(calls[7]).toMatchObject({ method: 'DELETE', url: `${BASE}/admin/cms/legal-faqs/f1` });
    expect(calls[7].headers['If-Match']).toBe('5');
  });

  it('a failed call comes back as a Failure, never as an exception; the session is not touched by a 403', async () => {
    const api = await load();
    replies.push({ status: 403, body: { success: false, error: { code: 'FORBIDDEN', message: 'no' } } });
    expect(await api.listFaqs({})).toMatchObject({ ok: false, kind: 'forbidden' });
    replies.push('network');
    expect(await api.createFaq({ categoryId: 'c1', question: 'What is bail?', answer: 'x', sortOrder: 0 })).toMatchObject({ ok: false, kind: 'network' });
    replies.push({ status: 409, body: { success: false, error: { code: 'VERSION_CONFLICT', message: 'x', details: { currentRowVersion: 9, current: faq({ rowVersion: 9 }) } } } });
    const c = await api.updateFaq(faq() as any, { answer: 'y' });
    expect(c).toMatchObject({ ok: false, kind: 'conflict', current: { rowVersion: 9 } });
    replies.push({ status: 500, body: { success: false, error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } } });
    expect(await api.deleteFaq(faq() as any)).toMatchObject({ ok: false, kind: 'server' });
  });

  it('without a session nothing is sent', async () => {
    vi.resetModules();
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    vi.stubEnv('VITE_API_BASE_URL', BASE);
    vi.stubGlobal('fetch', async () => { throw new Error('no request expected'); });
    const api = await import('../src/legalFaq');
    expect(await api.listFaqs({})).toMatchObject({ ok: false, kind: 'unauthorized' });
  });
});
