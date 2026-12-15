// End to end: the real src/api.ts talks real HTTP to the real Express app. The database is an in-memory PostgreSQL
// (PGlite) created for this run only, so no shared or production data is touched. Every "persisted" claim is checked by
// querying the database directly, not by trusting the API reply.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const BACKEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../backend');

let pg: any;
let server: any;
let base = '';
let seed: any;
let helpers: any;
const PASSWORD = 'CorrectHorse-battery9';

type Api = typeof import('../src/api');
const stores: Array<Map<string, string>> = [];

/** A fresh browser: its own localStorage and its own copy of the api module. */
async function browser(session?: string): Promise<{ api: Api; storage: Map<string, string> }> {
  vi.resetModules();
  const storage = new Map<string, string>(session ? [['nk_cms_session_v1', session]] : []);
  stores.push(storage);
  vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k) });
  vi.stubEnv('VITE_API_BASE_URL', base);
  return { api: await import('../src/api'), storage };
}

const q = async (sql: string, p: any[] = []) => (await pg.query(sql, p)).rows;
const http = async (method: string, p: string, body?: unknown, token?: string) => {
  const r = await fetch(`${base}${p}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: (await r.json()) as any };
};
let n = 0;
const email = () => `e2e-${Date.now()}-${n++}@example.test`;
async function register(name: string, role?: 'admin') {
  const e = email();
  const r = await http('POST', '/auth/register', { email: e, password: PASSWORD, name });
  expect(r.status).toBe(201);
  if (role) await pg.query(`update public.auth_accounts set role = $1 where user_id = $2`, [role, r.body.data.user.id]);
  return { email: e, id: r.body.data.user.id as string };
}

beforeAll(async () => {
  require(path.join(BACKEND, 'tests/setup-env.js')); // blanks every real database and secret variable first
  const { setupDatabase } = require(path.join(BACKEND, 'tests/helpers/db'));
  helpers = require(path.join(BACKEND, 'tests/helpers/backend-auth'));
  pg = await setupDatabase();
  helpers.resetState();
  const app = require(path.join(BACKEND, 'src/app'));
  seed = require(path.join(BACKEND, 'src/data/seed/cms-content.json'));
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  await pg.query('delete from public.cms_content_history');
  await pg.query('delete from public.cms_content');
});

afterAll(async () => {
  await new Promise((r) => server?.close(r));
  await pg?.close();
});

describe('React CMS client against the real backend', () => {
  let admin: { email: string; id: string };
  let learner: { email: string; id: string };

  it('uses an isolated in-memory database', async () => {
    expect(base).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/v1$/);
    expect((await q('select count(*)::int n from public.cms_content'))[0].n).toBe(0);
  });

  it('admin sign-in works, the admin check passes, and the wrong password or a learner is refused', async () => {
    admin = await register('E2E Admin', 'admin');
    learner = await register('E2E Learner');
    const { api } = await browser();
    expect(await api.auth.signIn(admin.email, 'wrong-password-1')).toMatch(/./);
    expect(api.auth.signedIn).toBe(false);
    expect(await api.auth.signIn(admin.email, PASSWORD)).toBeNull();
    expect(api.auth.signedIn).toBe(true);
    expect(api.auth.email).toBe(admin.email);
    expect(await api.isAdmin()).toBe(true);

    const other = await browser();
    expect(await other.api.auth.signIn(learner.email, PASSWORD)).toBeNull();
    expect(await other.api.isAdmin()).toBe(false);
  });

  it('before anything is published the client sees "empty", not an error', async () => {
    const { api } = await browser();
    await api.auth.signIn(admin.email, PASSWORD);
    expect(await api.fetchDoc()).toEqual({ reachable: true, data: null });
  });

  it('first publish, edit, and reload: every change is in PostgreSQL and comes back through the API', async () => {
    const { api } = await browser();
    await api.auth.signIn(admin.email, PASSWORD);
    await api.fetchDoc();

    // 1. first publish of the built-in document
    expect(await api.pushDoc(seed)).toEqual({ ok: true });
    let rows = await q('select version, data, updated_by from public.cms_content');
    expect(rows[0].version).toBe(1);
    expect(rows[0].updated_by).toBe(admin.id);
    expect(rows[0].data.questions).toHaveLength(seed.questions.length);

    // 2. a real editing session: change a question, add a flashcard, a daily tip, an act with a law section
    const doc = structuredClone((await api.fetchDoc()).data!);
    const original = doc.questions[0].stem;
    doc.questions[0].stem = `${original} [edited]`;
    doc.flashcards.unshift({ id: 'fc-e2e', front: 'Front?', back: 'Back.', subjectId: 'coi', ref: 'Art. 21' });
    doc.tips.unshift({ id: 'tip-e2e', title: 'Tip', body: 'Read the section twice', ref: '', category: 'study', date: '', example: '' });
    doc.acts.unshift({ id: 'act-e2e', code: 'TST', title: 'Test Act', subtitle: '', year: 2026, replaces: '', kind: 'act', sections: [{ id: 'sec-1', number: '1', title: 'Short title', plain: 'Plain words', part: '', text: 'Legal text', oldRef: '', example: '', keywords: ['title'] }] });
    expect(await api.pushDoc(doc)).toEqual({ ok: true });

    // 3. the database itself holds the change (not just the API reply)
    rows = await q('select version, data from public.cms_content');
    expect(rows[0].version).toBe(2);
    expect(rows[0].data.questions[0].stem).toBe(`${original} [edited]`);
    expect(rows[0].data.flashcards[0].id).toBe('fc-e2e');
    expect(rows[0].data.tips[0].id).toBe('tip-e2e');
    expect(rows[0].data.acts[0].sections[0].id).toBe('sec-1');
    const hist = await q('select version, updated_by_email from public.cms_content_history order by version');
    expect(hist.map((h: any) => h.version)).toEqual([1, 2]);
    expect(hist[1].updated_by_email).toBe(admin.email);

    // 4. a brand-new browser (new session, new module) reads the saved content again
    const fresh = await browser();
    await fresh.api.auth.signIn(admin.email, PASSWORD);
    const again = (await fresh.api.fetchDoc()).data!;
    expect(again.questions[0].stem).toBe(`${original} [edited]`);
    expect(again.flashcards[0].id).toBe('fc-e2e');
    expect(again.acts[0].sections[0].title).toBe('Short title');
    expect(again.questions[0].answer).toBeDefined(); // the admin copy keeps the answers

    // 5. the Flutter learner API serves the same content, without answers
    const pub = await http('GET', '/cms/content');
    expect(pub.status).toBe(200);
    expect(pub.body.data.version).toBe(2);
    expect(pub.body.data.data.questions[0].stem).toBe(`${original} [edited]`);
    expect(pub.body.data.data.questions[0].answer).toBeUndefined();
    expect(pub.body.data.data.flashcards[0].id).toBe('fc-e2e');
  });

  it('a stale editor is refused with a conflict and the newer content stays', async () => {
    const a = await browser();
    const b = await browser();
    await a.api.auth.signIn(admin.email, PASSWORD);
    await b.api.auth.signIn(admin.email, PASSWORD);
    const docA = (await a.api.fetchDoc()).data!;
    const docB = structuredClone((await b.api.fetchDoc()).data!);
    docA.tips[0].title = 'Changed by A';
    expect(await a.api.pushDoc(docA)).toEqual({ ok: true });
    docB.tips[0].title = 'Changed by B';
    const res = await b.api.pushDoc(docB);
    expect(res).toMatchObject({ ok: false, conflict: true });
    expect((await q('select data from public.cms_content'))[0].data.tips[0].title).toBe('Changed by A');
    // after reloading, B can save
    const fresh = structuredClone((await b.api.fetchDoc()).data!);
    fresh.tips[0].title = 'Changed by B';
    expect(await b.api.pushDoc(fresh)).toEqual({ ok: true });
    expect((await q('select data from public.cms_content'))[0].data.tips[0].title).toBe('Changed by B');
  });

  it('an invalid document is refused with a readable reason and nothing is written', async () => {
    const { api } = await browser();
    await api.auth.signIn(admin.email, PASSWORD);
    const doc = structuredClone((await api.fetchDoc()).data!);
    const before = (await q('select version from public.cms_content'))[0].version;
    doc.questions.push({ ...doc.questions[0] }); // duplicate id
    const res = await api.pushDoc(doc);
    expect(res).toMatchObject({ ok: false });
    expect((res as any).message).toMatch(/not valid/);
    expect((await q('select version from public.cms_content'))[0].version).toBe(before);
  });

  it('a learner account cannot publish or list learners', async () => {
    const { api } = await browser();
    await api.auth.signIn(learner.email, PASSWORD);
    const res = await api.pushDoc(seed);
    expect(res).toMatchObject({ ok: false });
    expect((res as any).message).toMatch(/not allowed/);
    expect(await api.fetchUsers()).toBeNull();
  });

  it('learner management: list, then delete', async () => {
    const { api } = await browser();
    await api.auth.signIn(admin.email, PASSWORD);
    const list = (await api.fetchUsers())!;
    const mine = list.find((u) => u.id === learner.id)!;
    expect(mine.name).toBe('E2E Learner');
    for (const k of ['handle', 'city', 'lifetimeXp', 'lastSeen', 'registeredAt']) expect(k in mine).toBe(true);
    expect(list.some((u) => u.id === admin.id)).toBe(false);
    expect(await api.deleteUser(learner.id)).toBe(true);
    expect((await api.fetchUsers())!.some((u) => u.id === learner.id)).toBe(false);
    expect((await q('select status from public.user_profiles where user_id = $1', [learner.id]))[0]?.status ?? 'removed').not.toBe('active');
  });

  it('session handling: an expired access token is refreshed (token rotates); a rejected refresh token ends the session; sign-out revokes', async () => {
    const first = await browser();
    await first.api.auth.signIn(admin.email, PASSWORD);
    const s1 = JSON.parse(first.storage.get('nk_cms_session_v1')!);

    // same session in a new tab, but its access token has expired
    const tab = await browser(JSON.stringify({ ...s1, expiresAt: 0 }));
    expect(await tab.api.isAdmin()).toBe(true);
    const s2 = JSON.parse(tab.storage.get('nk_cms_session_v1')!);
    expect(s2.refreshToken).not.toBe(s1.refreshToken);
    expect(s2.accessToken).not.toBe(s1.accessToken);

    // the spent refresh token is now refused: that session ends and the UI is told
    const stale = await browser(JSON.stringify({ ...s1, expiresAt: 0 }));
    const ended = vi.fn();
    stale.api.auth.onSessionEnd = ended;
    expect(await stale.api.fetchUsers()).toBeNull();
    expect(ended).toHaveBeenCalledTimes(1);
    expect(stale.api.auth.signedIn).toBe(false);
    expect(stale.storage.has('nk_cms_session_v1')).toBe(false);

    // sign out revokes the refresh token on the server
    await tab.api.auth.signOut();
    expect(tab.api.auth.signedIn).toBe(false);
    const reuse = await http('POST', '/auth/refresh', { refreshToken: s2.refreshToken });
    expect(reuse.status).toBe(401);
  });

  it('bulk upload end to end: Excel template -> parse -> backend bulk API -> PostgreSQL -> the real result, retry-safe', async () => {
    const { api } = await browser();
    await api.auth.signIn(admin.email, PASSWORD);
    const imp = await import('../src/bulkImport');
    const bulk = await import('../src/bulk');
    let doc = (await api.fetchDoc()).data!;

    // flashcards: the downloadable template, filled with its own example rows
    const empty = { ...doc, flashcards: [] }; // the template example rows are new to an empty list
    const parsed = bulk.parse('flashcards', bulk.template('flashcards', empty), empty);
    expect(parsed.errors).toEqual([]);
    const n = parsed.items.length;
    expect(n).toBeGreaterThan(0);
    const before = Number((await q('select count(*)::int as n from public.cms_flashcards'))[0].n);
    const r = await imp.runImport('flashcards', parsed);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect([r.result.success, r.result.created, r.result.failed]).toEqual([true, n, 0]);
    expect(r.result.results).toHaveLength(n);
    expect(Number((await q('select count(*)::int as n from public.cms_flashcards'))[0].n)).toBe(before + n);
    // the content the CMS reloads is what the server holds
    doc = (await api.fetchDoc()).data!;
    for (const it of parsed.items) expect(doc.flashcards.some((f: any) => f.id === it.id)).toBe(true);

    // sending the same file again is safe: everything is reported as skipped, nothing is written
    const hist = Number((await q('select count(*)::int as n from public.cms_content_history'))[0].n);
    const again = await imp.runImport('flashcards', parsed);
    expect(again.ok && [again.result.created, again.result.updated, again.result.skipped]).toEqual([0, 0, n]);
    expect(Number((await q('select count(*)::int as n from public.cms_content_history'))[0].n)).toBe(hist);

    // laws (act sections): needs the act's rowVersion, which the client reads itself
    const act = doc.acts[0];
    const sec = { id: `${act.id}-bulk-1`, number: 'B1', title: 'Bulk section', plain: 'p', part: '', text: 't', oldRef: '', example: '', keywords: [] };
    const laws = await imp.runImport('laws', { items: [{ actId: act.id, section: sec }], updated: 0, skipped: [], errors: [], examQuestions: [] } as any);
    expect(laws.ok && [laws.result.created, laws.result.failed]).toEqual([1, 0]);
    doc = (await api.fetchDoc()).data!;
    expect(doc.acts.find((a: any) => a.id === act.id).sections.some((x: any) => x.id === sec.id)).toBe(true);

    // opponents live in the document: the content version read by fetchDoc is the concurrency token
    const opp = await imp.runImport('opponents', { items: [{ name: 'Bulk Rival', city: 'Pune', xp: 10, won: 1, lost: 0 }], updated: 0, skipped: [], errors: [], examQuestions: [] } as any);
    expect(opp.ok && opp.result.created).toBe(1);
    doc = (await api.fetchDoc()).data!;
    expect(doc.opponents[0].name).toBe('Bulk Rival');

    // a refused request is shown as refused: bad data in atomic mode saves nothing
    const bad = await imp.runImport('flashcards', { items: [{ id: 'bad-1', front: 5, back: 'x' }], updated: 0, skipped: [], errors: [], examQuestions: [] } as any);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect([bad.kind, bad.errors.length]).toEqual(['validation', 1]);
    expect(await q(`select 1 from public.cms_flashcards where id = 'bad-1'`)).toHaveLength(0);
  });

  it('an unreachable server is reported, not thrown', async () => {
    const { api } = await browser();
    await api.auth.signIn(admin.email, PASSWORD);
    const real = server.address() as AddressInfo;
    vi.stubEnv('VITE_API_BASE_URL', `http://127.0.0.1:${real.port + 1}/api/v1`);
    vi.resetModules();
    const dead = await import('../src/api');
    expect(await dead.auth.signIn(admin.email, PASSWORD)).toMatch(/Cannot reach/);
  });
});
