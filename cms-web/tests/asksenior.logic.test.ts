// Ask Senior admin in the CMS, without a server: the requests sent, the messages shown, and what a settings save may change.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { changes, explain, status, Service } from '../src/askSenior';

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
  return import('../src/askSenior');
}
beforeEach(() => { calls = []; replies = []; });

const svc = (o: Partial<Service> = {}): Service => ({ enabled: true, dailyCapUsd: 5, freeDailyQuestions: 5, retentionDays: 30, provider: 'bedrock', today: { questions: 3, costUsd: 0.5 }, ...o });

describe('requests', () => {
  it('reads and updates the service, sending only the given settings', async () => {
    const api = await load();
    replies.push({ status: 200, body: { success: true, data: svc() } }, { status: 200, body: { success: true, data: svc({ enabled: false }) } });
    expect((await api.getService()).ok).toBe(true);
    await api.updateService({ enabled: false });
    expect(calls[0]).toMatchObject({ method: 'GET', url: expect.stringContaining('/admin/chat/service') });
    expect(calls[1]).toMatchObject({ method: 'PUT', body: { enabled: false } });
  });
  it('lists reports with a status filter and the page window; "all" sends no status', async () => {
    const api = await load();
    replies.push({ status: 200, body: { success: true, data: [], meta: { total: 40, limit: 25, offset: 25 } } });
    const r = await api.listReports('open', 25, 25);
    expect(calls[0].url).toContain('/admin/chat/reports?limit=25&offset=25&status=open');
    expect(r.ok && r.total).toBe(40);
    await api.listReports('');
    expect(calls[1].url).not.toContain('status=');
  });
  it('resolves a report; the test-set flag is only sent when asked for', async () => {
    const api = await load();
    await api.resolveReport('r/1', 'fixed', true);
    await api.resolveReport('r2', 'rejected');
    expect(calls[0]).toMatchObject({ method: 'POST', url: expect.stringContaining('/admin/chat/reports/r%2F1/resolve'), body: { status: 'fixed', addToTestSet: true } });
    expect(calls[1].body).toEqual({ status: 'rejected' });
  });
});

describe('messages', () => {
  it('words each failure for an admin, never the raw server text for known cases', () => {
    expect(explain({ status: 0 } as any).message).toContain('Cannot reach');
    expect(explain({ status: 403 } as any).message).toContain('Only admins');
    expect(explain({ status: 404 } as any).message).toContain('no longer exists');
    expect(explain({ status: 409, error: { code: 'NEEDS_CAP', message: 'raw' } } as any).message).toContain('spending cap');
    expect(explain({ status: 503 } as any).message).toContain('could not complete');
  });
  it('the status line says what is true: off, test model, cap reached, or healthy', () => {
    expect(status(svc({ enabled: false })).tone).toBe('off');
    expect(status(svc({ provider: 'stub' })).tone).toBe('warn');
    expect(status(svc({ today: { questions: 9, costUsd: 5 } })).text).toContain('cap of $5 is reached');
    expect(status(svc()).tone).toBe('ok');
  });
});

describe('what a save may change', () => {
  const f = (o: any = {}) => ({ dailyCapUsd: '5', freeDailyQuestions: '5', retentionDays: '30', ...o });
  it('only the boxes that changed are sent', () => {
    expect(changes(svc(), f({ dailyCapUsd: '8' }))).toEqual({ dailyCapUsd: 8 });
    expect(changes(svc(), f({ freeDailyQuestions: '3', retentionDays: '60' }))).toEqual({ freeDailyQuestions: 3, retentionDays: 60 });
  });
  it('nothing changed gives null; a blank, negative, fractional or zero-day value is refused before sending', () => {
    expect(changes(svc(), f())).toBeNull();
    for (const bad of [{ dailyCapUsd: '' }, { dailyCapUsd: '-1' }, { dailyCapUsd: 'abc' }, { freeDailyQuestions: '2.5' }, { retentionDays: '0' }]) expect(changes(svc(), f(bad))).toBe('invalid');
  });
});
