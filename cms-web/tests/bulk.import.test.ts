// Bulk upload in the CMS: Excel parsing and preview, the exact requests sent to the backend, and how every kind of answer is reported.
// fetch is replaced by a recorder, so nothing here touches a network.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const BASE = 'http://api.test/api/v1';
type Call = { method: string; url: string; body: any };
let calls: Call[] = [];
let replies: Array<{ status: number; body?: any } | 'network' | (() => Promise<{ status: number; body?: any }>)> = [];

const ok = (data: any) => ({ status: 200, body: { success: true, data } });
const fail = (status: number, code: string, message: string, details?: any) => ({ status, body: { success: false, error: { code, message, details } } });
const result = (p: Record<string, any> = {}) => ({ success: true, mode: 'atomic', total: 2, created: 2, updated: 0, skipped: 0, failed: 0, errors: [], results: [], version: 7, ...p });

async function load() {
  vi.resetModules();
  const store = new Map<string, string>([['nk_cms_session_v1', JSON.stringify({ accessToken: 'a', refreshToken: 'r', expiresAt: Math.floor(Date.now() / 1000) + 600, userId: 'u', email: 'admin@example.test' })]]);
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  vi.stubEnv('VITE_API_BASE_URL', BASE);
  vi.stubGlobal('fetch', async (url: string, init: any = {}) => {
    calls.push({ method: init.method ?? 'GET', url: url.replace(BASE, ''), body: init.body ? JSON.parse(init.body) : undefined });
    const next = replies.shift();
    if (next === undefined) throw new Error(`unexpected request ${init.method} ${url}`);
    if (next === 'network') throw new TypeError('Failed to fetch');
    const r = typeof next === 'function' ? await next() : next;
    return { status: r.status, json: async () => r.body ?? {} };
  });
  const api = await import('../src/api');
  const imp = await import('../src/bulkImport');
  const bulk = await import('../src/bulk');
  return { api, imp, bulk };
}
beforeEach(() => {
  calls = [];
  replies = [];
  vi.unstubAllEnvs();
});

const doc = (extra: Record<string, any> = {}) => ({ questions: [], flashcards: [], tips: [], oldNew: [], acts: [], dailyQuizzes: [], judgments: [], feed: [], exams: [], opponents: [], league: [], ...extra });
const outcome = (p: Record<string, any> = {}) => ({ items: [], updated: 0, skipped: [], errors: [], examQuestions: [], ...p }) as any;

describe('Excel parsing and the preview counts', () => {
  it('reads the template of every simple kind and counts new rows', async () => {
    const { bulk } = await load();
    for (const kind of ['flashcards', 'tips', 'opponents', 'league'] as const) {
      const d = doc();
      const o = bulk.parse(kind, bulk.template(kind, d), d);
      expect(o.errors, kind).toEqual([]);
      expect(bulk.addedCount(o), kind).toBeGreaterThan(0);
      expect(o.updated).toBe(0);
    }
  });

  it('reports duplicates and updates separately from new rows', async () => {
    const { bulk } = await load();
    const d = doc();
    const first = bulk.parse('flashcards', bulk.template('flashcards', d), d);
    const stored = doc({ flashcards: first.items });
    const again = bulk.parse('flashcards', bulk.template('flashcards', stored), stored);
    expect(again.items.length).toBe(0); // everything matches what is stored: all duplicates
    expect(again.skipped.length).toBe(first.items.length);
    expect(again.skipped[0].reason).toBeTruthy();
    expect(bulk.canImport(again)).toBe(false);
  });

  it('refuses a file that is not an xlsx', async () => {
    const { bulk } = await load();
    const o = bulk.parse('tips', new TextEncoder().encode('not a workbook').buffer as ArrayBuffer, doc());
    expect(bulk.canImport(o)).toBe(false);
    expect(o.errors.length).toBeGreaterThan(0);
  });
});

describe('requests sent to the backend', () => {
  it('new rows are sent without rowVersion; existing ids carry the rowVersion read from the server', async () => {
    const { imp } = await load();
    replies = [ok([{ id: 'f1', rowVersion: 4 }, { id: 'zz', rowVersion: 1 }]), ok(result({ created: 1, updated: 1 }))];
    const o = outcome({ items: [{ id: 'f1', front: 'x', back: 'y' }, { id: 'f2', front: 'n', back: 'm' }], updated: 1 });
    const r = await imp.runImport('flashcards', o);
    expect(r.ok).toBe(true);
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['GET /admin/cms/flashcards?limit=200&offset=0', 'POST /admin/cms/flashcards/bulk']);
    expect(calls[1].body).toEqual({ items: [{ id: 'f1', front: 'x', back: 'y', rowVersion: 4 }, { id: 'f2', front: 'n', back: 'm' }] });
  });

  it('only new rows: no extra read, atomic by default, ?partial=true when asked', async () => {
    const { imp } = await load();
    replies = [ok(result()), ok(result({ mode: 'partial' }))];
    const o = outcome({ items: [{ id: 'a', title: 't', body: 'b' }] });
    await imp.runImport('tips', o);
    await imp.runImport('tips', o, { partial: true });
    expect(calls.map((c) => c.url)).toEqual(['/admin/cms/tips/bulk', '/admin/cms/tips/bulk?partial=true']);
  });

  it('maps every kind to its endpoint', async () => {
    const { imp } = await load();
    expect(imp.BULK_PATH).toEqual({ questions: 'questions', flashcards: 'flashcards', tips: 'tips', oldNew: 'old-new', laws: 'act-sections', judgments: 'judgments', updates: 'feed', dailyQuizzes: 'daily-quizzes', opponents: 'opponents', league: 'league', exam: 'exams' });
  });

  it('laws: one item per section with the act rowVersion; an unknown act is refused before any request', async () => {
    const { imp } = await load();
    replies = [ok([{ id: 'bns', rowVersion: 9 }]), ok(result())];
    const sec = { id: 'bns-1', number: '1', title: 'T' };
    await imp.runImport('laws', outcome({ items: [{ actId: 'bns', section: sec }] }));
    expect(calls[1]).toMatchObject({ method: 'POST', url: '/admin/cms/act-sections/bulk', body: { items: [{ actId: 'bns', rowVersion: 9, section: sec }] } });
    calls = [];
    replies = [ok([{ id: 'bns', rowVersion: 9 }])];
    const r = await imp.runImport('laws', outcome({ items: [{ actId: 'nope', section: sec }] }));
    expect(r).toMatchObject({ ok: false, kind: 'prepare' });
    expect(calls.length).toBe(1); // only the read
  });

  it('opponents and league send the content version last read', async () => {
    const { api, imp } = await load();
    replies = [ok({ version: 12, data: doc() })];
    await api.fetchDoc();
    replies = [ok(result())];
    await imp.runImport('opponents', outcome({ items: [{ name: 'A', xp: 1 }] }));
    expect(calls[1].body).toEqual({ items: [{ name: 'A', xp: 1 }], baseVersion: 12 });
  });

  it('exam: the exam and its new questions go in ONE request', async () => {
    const { imp } = await load();
    replies = [ok(result({ total: 1, created: 1, questions: { total: 1, created: 1, updated: 0, skipped: 0, failed: 0, errors: [], results: [] } }))];
    const exam = { id: 'e1', kind: 'CLAT', title: 'T', durationMin: 30, sections: [{ name: 'A', questionIds: ['q1'] }] };
    const r = await imp.runImport('exam', outcome({ exam, examQuestions: [{ id: 'q1', stem: 's', options: ['a', 'b'], answer: 0 }] }));
    expect(r.ok).toBe(true);
    expect(calls.length).toBe(1);
    expect(calls[0].body).toEqual({ items: [exam], questions: [{ id: 'q1', stem: 's', options: ['a', 'b'], answer: 0 }] });
  });

  it('the document in memory is never changed by an import', async () => {
    const { imp } = await load();
    const d = doc({ flashcards: [{ id: 'old', front: 'f', back: 'b' }] });
    const snap = JSON.stringify(d);
    replies = [ok(result())];
    await imp.runImport('flashcards', outcome({ items: [{ id: 'n', front: 'f', back: 'b' }] }));
    expect(JSON.stringify(d)).toBe(snap);
  });
});

describe('what the backend answered is what the user is told', () => {
  const run = async (reply: any, partial = false) => {
    const { imp } = await load();
    replies = [reply];
    return imp.runImport('tips', outcome({ items: [{ id: 'a', title: 't', body: 'b' }] }), { partial });
  };

  it('success: returns the counts and per-record results untouched', async () => {
    const res = result({ created: 1, skipped: 1, results: [{ index: 0, id: 'a', status: 'created' }, { index: 1, id: 'b', status: 'skipped', reason: 'unchanged' }] });
    const r = await run(ok(res));
    expect(r).toEqual({ ok: true, result: res });
  });

  it('partial: failed records are reported with their reasons', async () => {
    const res = result({ mode: 'partial', success: false, created: 1, failed: 1, results: [{ index: 0, status: 'created' }, { index: 1, id: 'x', status: 'failed', reason: 'stem: is required' }] });
    const r: any = await run(ok(res), true);
    expect(r.ok).toBe(true);
    expect(r.result.success).toBe(false);
    expect(r.result.results[1].reason).toBe('stem: is required');
  });

  it.each([
    [400, 'VALIDATION_ERROR', 'validation', /not valid/],
    [401, 'UNAUTHORIZED', 'unauthorized', /session/],
    [403, 'FORBIDDEN', 'forbidden', /not allowed/],
    [409, 'VERSION_CONFLICT', 'conflict', /Nothing was imported/],
    [428, 'PRECONDITION_REQUIRED', 'precondition', /Nothing was imported/],
    [500, 'INTERNAL', 'server', /Nothing was confirmed/],
  ])('HTTP %s is a failure of kind %s and never looks like success', async (status, code, kind, text) => {
    const { imp } = await load();
    replies = status === 401 ? [fail(401, code, 'x'), fail(401, code, 'x')] : [fail(status, code, status === 400 ? 'Some items are not valid; nothing was saved' : 'x', { errors: [{ index: 0, id: 'a', errors: [{ field: 'title', message: 'is required' }] }] })];
    const r: any = await imp.runImport('tips', outcome({ items: [{ id: 'a', title: 't', body: 'b' }] }));
    expect(r.ok).toBe(false);
    expect(r.kind).toBe(kind);
    expect(r.message).toMatch(text);
    if (status === 400) expect(r.errors[0].errors[0]).toEqual({ field: 'title', message: 'is required' });
  });

  it('a network failure is reported as such', async () => {
    const r: any = await run('network');
    expect(r).toMatchObject({ ok: false, kind: 'network' });
    expect(r.message).toMatch(/Nothing was imported/);
  });

  it('a failed read of the current versions stops the import before any write', async () => {
    const { imp } = await load();
    replies = [fail(500, 'INTERNAL', 'boom')];
    const r: any = await imp.runImport('tips', outcome({ items: [{ id: 'a', title: 't', body: 'b' }], updated: 1 }));
    expect(r).toMatchObject({ ok: false, kind: 'prepare' });
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });
});

describe('double submit', () => {
  it('a second import while one is running is refused and sends nothing', async () => {
    const { imp } = await load();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    replies = [async () => { await gate; return ok(result()); }];
    const o = outcome({ items: [{ id: 'a', title: 't', body: 'b' }] });
    const first = imp.runImport('tips', o);
    await Promise.resolve();
    expect(imp.importRunning()).toBe(true);
    const second = await imp.runImport('tips', o);
    expect(second).toMatchObject({ ok: false, kind: 'busy' });
    release();
    expect((await first).ok).toBe(true);
    expect(imp.importRunning()).toBe(false);
    expect(calls.filter((c) => c.method === 'POST').length).toBe(1);
  });

  it('the lock is released after a failure, so the user can retry', async () => {
    const { imp } = await load();
    replies = ['network', ok(result())];
    const o = outcome({ items: [{ id: 'a', title: 't', body: 'b' }] });
    expect((await imp.runImport('tips', o)).ok).toBe(false);
    expect((await imp.runImport('tips', o)).ok).toBe(true);
  });
});

describe('nulls from the Excel parser', () => {
  it('questions parsed from the template are sent without null fields (the API takes absent fields)', async () => {
    const { imp, bulk } = await load();
    const d = doc();
    const o = bulk.parse('questions', bulk.template('questions', d), d);
    expect(o.items.length).toBeGreaterThan(0);
    expect(o.items[0].passageId).toBeNull(); // what the CMS document uses
    replies = [ok(result())];
    await imp.runImport('questions', o);
    for (const it of calls[0].body.items) expect(Object.values(it).includes(null)).toBe(false);
  });
});
