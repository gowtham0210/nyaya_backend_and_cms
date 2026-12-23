// Legal library review in the CMS, without a server: the exact requests the client sends, the error messages, and what blocks or flags a row.
// fetch is replaced by a recorder, so nothing touches a network.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { approvable, blockers, explain, notes, targetOf } from '../src/legalLibrary';

const BASE = 'http://localhost:5000/api/v1';
let calls: { method: string; url: string; body: any }[] = [];
let replies: { status: number; body: any }[] = [];

async function load() {
  vi.resetModules();
  const store = new Map<string, string>([['nk_cms_session_v1', JSON.stringify({ accessToken: 'a', refreshToken: 'r', expiresAt: Math.floor(Date.now() / 1000) + 600, userId: 'u', email: 'a@b.c' })]]);
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, x: string) => void store.set(k, x), removeItem: (k: string) => void store.delete(k) });
  vi.stubGlobal('fetch', async (url: string, init: any = {}) => {
    calls.push({ method: init.method, url, body: init.body ? JSON.parse(init.body) : undefined });
    const r = replies.shift() ?? { status: 200, body: { success: true, data: [] } };
    return { status: r.status, json: async () => r.body };
  });
  return import('../src/legalLibrary');
}
beforeEach(() => { calls = []; replies = []; });

const judgment = (o: any = {}) => ({ id: 'j1', rowVersion: 3, reviewStatus: 'draft', reviewedAt: null, passageId: 'jud-a', caseName: 'A v. B', court: 'SC', decidedOn: null, status: 'good_law', citations: ['(2017) 10 SCC 1'], paragraphCount: 0, ...o });
const act = (o: any = {}) => ({ id: 'a1', rowRef: 1, rowVersion: 1, reviewStatus: 'draft', reviewedAt: null, code: 'BNS', title: 'BNS', year: 2023, jurisdiction: 'central', state: null, sectionCount: 5, versionCount: 0, approvedVersionCount: 0, replacedByCode: null, ...o });
const version = (o: any = {}) => ({ id: 'v1', reviewStatus: 'draft', reviewedAt: null, actCode: 'BNS', actReviewStatus: 'draft', number: '103', heading: 'Murder', version: 1, status: 'in_force', validFrom: '2024-07-01', validTo: null, textExcerpt: 'x', textLength: 1, ...o });

describe('requests', () => {
  it('summary and list: paths, filters as query parameters, blank search ignored', async () => {
    const api = await load();
    replies.push({ status: 200, body: { success: true, data: { acts: { draft: 1, approved: 0 } } } });
    expect(await api.getSummary()).toMatchObject({ ok: true });
    expect(calls[0]).toMatchObject({ method: 'GET', url: `${BASE}/admin/cms/legal-library/summary` });
    replies.push({ status: 200, body: { success: true, data: [], meta: { total: 0, limit: 50, offset: 0 } } });
    await api.listRows('old-new', { status: 'draft', q: '  IPC 302 ', offset: 50 });
    expect(calls[1].url).toBe(`${BASE}/admin/cms/legal-library/old-new?limit=50&status=draft&q=IPC%20302&offset=50`);
    replies.push({ status: 200, body: { success: true, data: [], meta: { total: 0, limit: 50, offset: 0 } } });
    await api.listRows('section-versions', { q: '   ' });
    expect(calls[2].url).toBe(`${BASE}/admin/cms/legal-library/section-versions?limit=50`);
  });

  it('review: sends the rowVersion that was seen, and only the id for rows that have none', async () => {
    const api = await load();
    replies.push({ status: 200, body: { success: true, data: [] } });
    await api.reviewRows('judgments', 'approve', [judgment() as any]);
    expect(calls[0]).toMatchObject({ method: 'POST', url: `${BASE}/admin/cms/legal-library/judgments/review`, body: { action: 'approve', items: [{ id: 'j1', rowVersion: 3 }] } });
    replies.push({ status: 200, body: { success: true, data: [] } });
    await api.reviewRows('section-versions', 'unapprove', [version() as any]);
    expect(calls[1].body).toEqual({ action: 'unapprove', items: [{ id: 'v1' }] });
  });
});

describe('errors', () => {
  const reply = (status: number, code?: string, message = '') => ({ status, data: null, error: { code, message } });
  it('each failure says what happened and that nothing was changed', () => {
    expect(explain(reply(0))).toMatchObject({ kind: 'network' });
    expect(explain(reply(401)).kind).toBe('unauthorized');
    expect(explain(reply(403)).kind).toBe('forbidden');
    expect(explain(reply(404)).message).toMatch(/Nothing was changed/);
    expect(explain(reply(428)).kind).toBe('precondition');
    expect(explain(reply(409, 'VERSION_CONFLICT'))).toMatchObject({ kind: 'conflict', message: expect.stringMatching(/Reload the list/) });
    expect(explain(reply(409, 'NEEDS_CITATION', '"A v. B" has no citation.')).message).toMatch(/has no citation.*Nothing was changed/);
    expect(explain(reply(500)).kind).toBe('server');
  });
});

describe('what blocks or flags a row', () => {
  it('a judgment without a citation cannot be approved; others can', () => {
    expect(blockers('judgments', judgment({ citations: [] }) as any)).toHaveLength(1);
    expect(blockers('judgments', judgment() as any)).toHaveLength(0);
    expect(blockers('acts', act() as any)).toHaveLength(0);
  });
  it('approvable keeps only drafts without blockers', () => {
    const rows = [judgment(), judgment({ id: 'j2', citations: [] }), judgment({ id: 'j3', reviewStatus: 'approved' })] as any[];
    expect(approvable('judgments', rows).map((r) => r.id)).toEqual(['j1']);
  });
  it('notes warn without blocking', () => {
    expect(notes('section-versions', version() as any).join()).toMatch(/BNS is not approved/);
    expect(notes('section-versions', version({ actReviewStatus: 'approved' }) as any)).toEqual([]);
    expect(notes('acts', act() as any).join()).toMatch(/cannot quote/);
    expect(notes('acts', act({ versionCount: 3, approvedVersionCount: 1 }) as any).join()).toMatch(/2 of 3/);
    expect(notes('judgments', judgment() as any).join()).toMatch(/No paragraphs/);
  });
  it('targetOf: rows with a rowVersion send it, section versions do not', () => {
    expect(targetOf(judgment() as any)).toEqual({ id: 'j1', rowVersion: 3 });
    expect(targetOf(version() as any)).toEqual({ id: 'v1' });
  });
});
