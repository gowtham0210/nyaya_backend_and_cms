// End to end: the real CMS client code (src/legalFaq.ts over src/api.ts) talks real HTTP to the real Express backend.
// The database is an in-memory PostgreSQL (PGlite) made for this run only: no shared or production data is touched.
// What is "saved" is verified by querying the database directly, and what learners see by calling the public endpoints.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const BACKEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../backend');
let pg: any; let server: any; let base = '';
const PASSWORD = 'CorrectHorse-battery9';
type Lib = typeof import('../src/legalFaq');
type Api = typeof import('../src/api');

async function browser(): Promise<{ api: Api; lib: Lib }> {
  vi.resetModules();
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k) });
  vi.stubEnv('VITE_API_BASE_URL', base);
  return { api: await import('../src/api'), lib: await import('../src/legalFaq') };
}
const q = async (sql: string, p: any[] = []) => (await pg.query(sql, p)).rows;
const pub = async (p: string) => { const r = await fetch(`${base}${p}`); return { status: r.status, body: (await r.json()) as any }; };
let n = 0;
async function account(role?: 'admin') {
  const email = `faq-e2e-${Date.now()}-${n++}@example.test`;
  const r = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD, name: 'FAQ E2E' }) });
  const body: any = await r.json();
  expect(r.status).toBe(201);
  if (role) await pg.query(`update public.auth_accounts set role = $1 where user_id = $2`, [role, body.data.user.id]);
  return { email, id: body.data.user.id as string };
}
async function signedIn(email: string) { const b = await browser(); expect(await b.api.auth.signIn(email, PASSWORD)).toBeNull(); return b; }
function must<T>(r: { ok: boolean } & any): T { if (!r.ok) throw new Error(`unexpected failure: ${r.kind} ${r.message}`); return r.data as T; }

beforeAll(async () => {
  require(path.join(BACKEND, 'tests/setup-env.js'));
  const { setupDatabase } = require(path.join(BACKEND, 'tests/helpers/db'));
  const helpers = require(path.join(BACKEND, 'tests/helpers/backend-auth'));
  pg = await setupDatabase();
  helpers.resetState();
  const app = require(path.join(BACKEND, 'src/app'));
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
});
afterAll(async () => { await new Promise((r) => server?.close(r)); await pg?.close(); });

describe('Legal FAQs: the CMS client against the real backend', () => {
  let admin: { email: string; id: string };
  let learner: { email: string; id: string };

  it('uses an isolated in-memory database', async () => {
    expect(base).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/v1$/);
    expect((await q('select count(*)::int n from public.legal_faqs'))[0].n).toBe(0);
  });

  it('admin and learner sign-in; a learner is refused by every Legal FAQ admin call (403), a signed-out browser by 401', async () => {
    admin = await account('admin'); learner = await account();
    const l = await signedIn(learner.email);
    expect(await l.lib.listCategories()).toMatchObject({ ok: false, kind: 'forbidden', status: 403 });
    expect(await l.lib.listFaqs({})).toMatchObject({ ok: false, kind: 'forbidden' });
    expect(await l.lib.createCategory({ name: 'X', slug: 'x', description: '', sortOrder: 0, isActive: true })).toMatchObject({ ok: false, kind: 'forbidden' });
    expect((await q('select count(*)::int n from public.legal_faq_categories'))[0].n).toBe(0);
    const out = await browser();
    expect(await out.lib.listFaqs({})).toMatchObject({ ok: false, kind: 'unauthorized' });
  });

  it('category: create, edit, deactivate/activate, reorder, duplicate rejected, all persisted', async () => {
    const { lib } = await signedIn(admin.email);
    let c = must<any>(await lib.createCategory({ name: 'Consumer rights', slug: 'consumer-rights', description: 'Buying and selling', sortOrder: 10, isActive: true }));
    expect(c).toMatchObject({ name: 'Consumer rights', slug: 'consumer-rights', isActive: true, rowVersion: 1 });
    expect((await q('select name, slug, is_active from public.legal_faq_categories where id=$1', [c.id]))[0]).toEqual({ name: 'Consumer rights', slug: 'consumer-rights', is_active: true });

    c = must<any>(await lib.updateCategory(c, { name: 'Consumer law', description: 'Updated' }));
    expect(c).toMatchObject({ name: 'Consumer law', rowVersion: 2 });
    c = must<any>(await lib.updateCategory(c, { isActive: false }));
    expect(c.isActive).toBe(false);
    expect((await q('select is_active, row_version from public.legal_faq_categories where id=$1', [c.id]))[0]).toMatchObject({ is_active: false, row_version: 3 });
    c = must<any>(await lib.updateCategory(c, { isActive: true, sortOrder: 30 }));
    expect(c).toMatchObject({ isActive: true, sortOrder: 30 });

    const dup = await lib.createCategory({ name: 'Other', slug: 'consumer-rights', description: '', sortOrder: 0, isActive: true });
    expect(dup).toMatchObject({ ok: false, kind: 'duplicate', fields: [{ field: 'slug' }] });
    const dupName = await lib.createCategory({ name: 'consumer LAW', slug: 'other-slug', description: '', sortOrder: 0, isActive: true });
    expect(dupName).toMatchObject({ ok: false, kind: 'duplicate', fields: [{ field: 'name' }] });
    const bad = await lib.createCategory({ name: '', slug: 'Bad Slug', description: '', sortOrder: -1, isActive: true });
    expect(bad).toMatchObject({ ok: false, kind: 'validation' });
    expect((bad as any).fields.length).toBeGreaterThan(0);

    const b = must<any>(await lib.createCategory({ name: 'Tenancy', slug: 'tenancy', description: '', sortOrder: 20, isActive: true }));
    const list = must<any[]>(await lib.listCategories());
    expect(list.map((x) => x.slug)).toEqual(['tenancy', 'consumer-rights']);
    expect(b.id).not.toBe(c.id);
  });

  it('FAQ lifecycle: draft → edit → publish → learner sees it → unpublish → learner no longer sees it; bold round-trips', async () => {
    const { lib } = await signedIn(admin.email);
    const cat = must<any[]>(await lib.listCategories()).find((x) => x.slug === 'consumer-rights')!;
    let f = must<any>(await lib.createFaq({ categoryId: cat.id, question: 'What is a refund?', answer: 'You get **money back** within **30 days**.', sortOrder: 10 }));
    expect(f).toMatchObject({ status: 'draft', publishedAt: null, rowVersion: 1, answer: 'You get **money back** within **30 days**.' });
    expect((await q('select status, answer from public.legal_faqs where id=$1', [f.id]))[0]).toEqual({ status: 'draft', answer: 'You get **money back** within **30 days**.' });
    expect((await pub('/legal-faqs')).body.data).toHaveLength(0);
    expect((await pub(`/legal-faqs/${f.id}`)).status).toBe(404);

    f = must<any>(await lib.updateFaq(f, { question: 'What is a refund?!', answer: 'Plain again.' }));
    expect(f).toMatchObject({ question: 'What is a refund?!', answer: 'Plain again.', rowVersion: 2 });

    f = must<any>(await lib.publishFaq(f));
    expect(f.status).toBe('published'); expect(f.publishedAt).toBeTruthy();
    const firstPublished = f.publishedAt;
    const visible = (await pub('/legal-faqs')).body;
    expect(visible.data.map((x: any) => x.id)).toEqual([f.id]);
    expect(visible.data[0].answer).toBe('Plain again.');
    const cats = (await pub('/legal-faqs/categories')).body.data;
    expect(cats.find((x: any) => x.slug === 'consumer-rights').faqCount).toBe(1);

    // a category list in the CMS shows the published count
    expect(must<any[]>(await lib.listCategories()).find((x) => x.id === cat.id)).toMatchObject({ faqCount: 1, publishedCount: 1 });

    f = must<any>(await lib.unpublishFaq(f));
    expect(f.status).toBe('draft');
    expect((await pub('/legal-faqs')).body.data).toHaveLength(0);
    f = must<any>(await lib.publishFaq(f));
    expect(f.status).toBe('published');
    expect(new Date(f.publishedAt).getTime()).toBeGreaterThanOrEqual(new Date(firstPublished).getTime());

    // filters and search used by the screen
    const drafts = must<any[]>(await lib.listFaqs({ status: 'draft' }));
    expect(drafts).toHaveLength(0);
    const pubd = await lib.listFaqs({ status: 'published', category_id: cat.id, q: 'refund' });
    expect(pubd).toMatchObject({ ok: true, meta: { total: 1 } });
    const none = await lib.listFaqs({ q: 'zzzz-nothing' });
    expect(none).toMatchObject({ ok: true, meta: { total: 0 } });

    // inactive category: learners lose its FAQs, the CMS still lists them
    must(await lib.updateCategory(cat, { isActive: false }));
    expect((await pub('/legal-faqs')).body.data).toHaveLength(0);
    expect(must<any[]>((await lib.listFaqs({})) as any)).toHaveLength(1);
  });

  it('invalid answers are rejected by the server even if the editor were bypassed; nothing is saved', async () => {
    const { lib } = await signedIn(admin.email);
    const cat = must<any[]>(await lib.listCategories())[0];
    const before = (await q('select count(*)::int n from public.legal_faqs'))[0].n;
    for (const answer of ['<script>alert(1)</script>', 'Unbalanced **bold', '', '   ', 'x'.repeat(10001), 'bell\u0007']) {
      const r = await lib.createFaq({ categoryId: cat.id, question: 'Valid question here?', answer, sortOrder: 0 });
      expect(r, answer.slice(0, 20)).toMatchObject({ ok: false, kind: 'validation', status: 400 });
      expect((r as any).fields.some((e: any) => e.field === 'answer')).toBe(true);
    }
    expect((await q('select count(*)::int n from public.legal_faqs'))[0].n).toBe(before);
  });

  it('duplicate question is refused (case-insensitive, ends trimmed) and points at the question field', async () => {
    const { lib } = await signedIn(admin.email);
    const cat = must<any[]>(await lib.listCategories()).find((x) => x.slug === 'consumer-rights')!;
    const r = await lib.createFaq({ categoryId: cat.id, question: '  WHAT is a refund?!  ', answer: 'x', sortOrder: 0 });
    expect(r).toMatchObject({ ok: false, kind: 'duplicate', fields: [{ field: 'question' }] });
  });

  it('two browsers: the second save gets a conflict, nothing is overwritten, and the reply carries the latest row', async () => {
    const a = await signedIn(admin.email);
    const b = await signedIn(admin.email);
    const cat = must<any[]>(await a.lib.listCategories())[0];
    const created = must<any>(await a.lib.createFaq({ categoryId: cat.id, question: 'Concurrent edit question?', answer: 'v1', sortOrder: 50 }));
    const seenByB = must<any[]>(await b.lib.listFaqs({ q: 'Concurrent' }))[0];
    must(await a.lib.updateFaq(created, { answer: 'edited by A' }));
    const lost = await b.lib.updateFaq(seenByB, { answer: 'edited by B' });
    expect(lost).toMatchObject({ ok: false, kind: 'conflict', status: 409, current: { answer: 'edited by A', rowVersion: 2 } });
    expect((await q('select answer from public.legal_faqs where id=$1', [created.id]))[0].answer).toBe('edited by A');
    // B reloads the latest and saves again
    const retry = must<any>(await b.lib.updateFaq((lost as any).current, { answer: 'edited by B after reload' }));
    expect(retry.rowVersion).toBe(3);
    // stale publish and stale delete are refused too
    expect(await a.lib.publishFaq(created)).toMatchObject({ ok: false, kind: 'conflict' });
    expect(await a.lib.deleteFaq(created)).toMatchObject({ ok: false, kind: 'conflict' });
    // same for a category
    const staleCat = { ...cat };
    must(await a.lib.updateCategory(cat, { description: 'fresh' }));
    expect(await b.lib.updateCategory(staleCat, { description: 'stale' })).toMatchObject({ ok: false, kind: 'conflict' });
  });

  it('delete rules: a category with FAQs cannot be deleted (HAS_FAQS), an empty one and a FAQ can', async () => {
    const { lib } = await signedIn(admin.email);
    const cat = must<any[]>(await lib.listCategories()).find((x) => x.slug === 'consumer-rights')!;
    const r = await lib.deleteCategory(cat);
    expect(r).toMatchObject({ ok: false, kind: 'has_faqs', status: 409 });
    expect((r as any).message).toMatch(/still has \d+ FAQs?/);
    expect((await q('select count(*)::int n from public.legal_faq_categories where id=$1', [cat.id]))[0].n).toBe(1);

    const empty = must<any>(await lib.createCategory({ name: 'Temporary', slug: 'temporary', description: '', sortOrder: 99, isActive: true }));
    expect(await lib.deleteCategory(empty)).toMatchObject({ ok: true });
    expect((await q('select count(*)::int n from public.legal_faq_categories where id=$1', [empty.id]))[0].n).toBe(0);
    expect(await lib.deleteCategory(empty)).toMatchObject({ ok: false, kind: 'not_found', status: 404 });

    const faqs = must<any[]>((await lib.listFaqs({})) as any);
    for (const f of faqs) expect(await lib.deleteFaq(f)).toMatchObject({ ok: true });
    expect((await q('select count(*)::int n from public.legal_faqs'))[0].n).toBe(0);
    const fresh = must<any[]>(await lib.listCategories()).find((x) => x.id === cat.id)!;
    expect(await lib.deleteCategory(fresh)).toMatchObject({ ok: true });
  });

  it('the changes are in the audit log with the admin as the actor', async () => {
    const rows = await q(`select entity, action, actor_id from public.cms_audit_log where entity in ('legal_faq','legal_faq_category')`);
    expect(rows.length).toBeGreaterThan(10);
    expect(new Set(rows.map((r: any) => r.actor_id))).toEqual(new Set([admin.id]));
    expect(new Set(rows.map((r: any) => r.action))).toEqual(new Set(['create', 'update', 'delete']));
  });
});
