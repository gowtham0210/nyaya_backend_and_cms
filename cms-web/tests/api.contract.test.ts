// Request contract of src/api.ts: the exact method, path, headers and body of every call, and how each reply is
// handled. fetch is replaced by a recorder, so nothing here touches a network.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const BASE = 'http://api.test/api/v1';
type Call = { method: string; url: string; headers: Record<string, string>; body: any };
let calls: Call[] = [];
let replies: Array<{ status: number; body?: any } | 'network'> = [];
let store: Map<string, string>;

function stubFetch() {
  vi.stubGlobal('fetch', async (url: string, init: any = {}) => {
    calls.push({ method: init.method ?? 'GET', url, headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined });
    const next = replies.shift();
    if (next === undefined) throw new Error(`unexpected request ${init.method} ${url}`);
    if (next === 'network') throw new TypeError('Failed to fetch');
    return { status: next.status, json: async () => next.body ?? {} };
  });
}
const ok = (data: any) => ({ status: 200, body: { success: true, data } });
const fail = (status: number, code: string, message: string, details?: any) => ({ status, body: { success: false, error: { code, message, details } } });
const tokens = (n: number, extra: any = {}) => ({ accessToken: `access-${n}`, refreshToken: `refresh-${n}`, expiresIn: 900, user: { id: 'u1', email: 'admin@example.test' }, ...extra });

async function load(session?: any) {
  vi.resetModules();
  store = new Map(session ? [['nk_cms_session_v1', JSON.stringify(session)]] : []);
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  vi.stubEnv('VITE_API_BASE_URL', BASE);
  stubFetch();
  return import('../src/api');
}
const live = (n = 1, expiresAt = Math.floor(Date.now() / 1000) + 600) => ({ accessToken: `access-${n}`, refreshToken: `refresh-${n}`, expiresAt, userId: 'u1', email: 'admin@example.test' });

beforeEach(() => {
  calls = [];
  replies = [];
  vi.unstubAllEnvs();
});

describe('sign in, refresh and sign out', () => {
  it('POST /auth/login with the trimmed e-mail and no Authorization header; the session is kept', async () => {
    const api = await load();
    replies.push(ok(tokens(1)));
    expect(await api.auth.signIn('  admin@example.test ', 'pw-123456')).toBeNull();
    expect(calls[0]).toMatchObject({ method: 'POST', url: `${BASE}/auth/login`, body: { email: 'admin@example.test', password: 'pw-123456' } });
    expect(calls[0].headers.Authorization).toBeUndefined();
    expect(api.auth.signedIn).toBe(true);
    expect(api.auth.email).toBe('admin@example.test');
    expect(JSON.parse(store.get('nk_cms_session_v1')!).refreshToken).toBe('refresh-1');
  });

  it('shows the server message for a wrong password, a clear one for rate limiting and for an unreachable server', async () => {
    const api = await load();
    replies.push(fail(401, 'INVALID_CREDENTIALS', 'Incorrect e-mail or password'));
    expect(await api.auth.signIn('a@b.test', 'x')).toBe('Incorrect e-mail or password');
    replies.push(fail(429, 'RATE_LIMITED', 'slow down'));
    expect(await api.auth.signIn('a@b.test', 'x')).toMatch(/Too many sign-in attempts/);
    replies.push('network');
    expect(await api.auth.signIn('a@b.test', 'x')).toMatch(/Cannot reach/);
    expect(api.auth.signedIn).toBe(false);
  });

  it('signOut POSTs the refresh token to /auth/logout and clears the stored session', async () => {
    const api = await load(live());
    replies.push(ok({}));
    await api.auth.signOut();
    expect(calls[0]).toMatchObject({ method: 'POST', url: `${BASE}/auth/logout`, body: { refreshToken: 'refresh-1' } });
    expect(api.auth.signedIn).toBe(false);
    expect(store.has('nk_cms_session_v1')).toBe(false);
  });

  it('an expired access token is renewed first (POST /auth/refresh) and the request then uses the new token', async () => {
    const api = await load(live(1, 0));
    replies.push(ok(tokens(2)), ok([]));
    expect(await api.fetchUsers()).toEqual([]);
    expect(calls[0]).toMatchObject({ method: 'POST', url: `${BASE}/auth/refresh`, body: { refreshToken: 'refresh-1' } });
    expect(calls[1].headers.Authorization).toBe('Bearer access-2');
    expect(JSON.parse(store.get('nk_cms_session_v1')!).refreshToken).toBe('refresh-2');
  });

  it('a 401 triggers one refresh and one retry', async () => {
    const api = await load(live());
    replies.push(fail(401, 'UNAUTHORIZED', 'expired'), ok(tokens(2)), ok([{ id: 'l1' }]));
    expect(await api.fetchUsers()).toEqual([{ id: 'l1' }]);
    expect(calls.map((c) => `${c.method} ${c.url.replace(BASE, '')}`)).toEqual(['GET /admin/learners?limit=500', 'POST /auth/refresh', 'GET /admin/learners?limit=500']);
    expect(calls[2].headers.Authorization).toBe('Bearer access-2');
  });

  it('when the server rejects the refresh token the session ends and the UI is told once', async () => {
    const api = await load(live(1, 0));
    const ended = vi.fn();
    api.auth.onSessionEnd = ended;
    replies.push(fail(401, 'INVALID_REFRESH_TOKEN', 'invalid'));
    expect(await api.fetchUsers()).toBeNull();
    expect(ended).toHaveBeenCalledTimes(1);
    expect(api.auth.signedIn).toBe(false);
    expect(store.has('nk_cms_session_v1')).toBe(false);
  });

  it('a network failure while refreshing keeps the session (the user is not signed out by a blip)', async () => {
    const api = await load(live(1, 0));
    replies.push('network', fail(401, 'UNAUTHORIZED', 'expired'));
    expect(await api.fetchUsers()).toBeNull();
    expect(api.auth.signedIn).toBe(true);
  });

  it('with no session nothing is sent', async () => {
    const api = await load();
    expect(await api.fetchUsers()).toBeNull();
    expect(await api.isAdmin()).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe('admin check', () => {
  it('GET /me/account with the bearer token; true only when the roles include admin', async () => {
    const api = await load(live());
    replies.push(ok({ roles: ['learner', 'admin'] }), ok({ roles: ['learner'] }), fail(403, 'FORBIDDEN', 'no'));
    expect(await api.isAdmin()).toBe(true);
    expect(calls[0]).toMatchObject({ method: 'GET', url: `${BASE}/me/account` });
    expect(calls[0].headers.Authorization).toBe('Bearer access-1');
    expect(await api.isAdmin()).toBe(false);
    expect(await api.isAdmin()).toBe(false);
  });
});

describe('content', () => {
  const doc = { questions: [{ id: 'q1' }], tips: [] };

  it('GET /admin/cms/content returns the document; version 0 / data null means "nothing published yet"', async () => {
    const api = await load(live());
    replies.push(ok({ version: 3, data: doc }), ok({ version: 0, data: null }));
    expect(await api.fetchDoc()).toEqual({ reachable: true, data: doc });
    expect(calls[0]).toMatchObject({ method: 'GET', url: `${BASE}/admin/cms/content` });
    expect(await api.fetchDoc()).toEqual({ reachable: true, data: null });
  });

  it('reports an unreachable or failing server with a reason', async () => {
    const api = await load(live());
    replies.push('network', fail(500, 'INTERNAL', 'Database is down'));
    expect((await api.fetchDoc()).reachable).toBe(false);
    const r = await api.fetchDoc();
    expect(r).toMatchObject({ reachable: false, data: null, error: 'Database is down' });
  });

  it('PUT /admin/cms/content sends {data, baseVersion} and follows the version the server returns', async () => {
    const api = await load(live());
    replies.push(ok({ version: 3, data: doc }), ok({ version: 4, changed: true }), ok({ version: 5, changed: true }));
    await api.fetchDoc();
    expect(await api.pushDoc(doc)).toEqual({ ok: true });
    expect(calls[1]).toMatchObject({ method: 'PUT', url: `${BASE}/admin/cms/content`, body: { data: doc, baseVersion: 3 } });
    expect(calls[1].headers['Content-Type']).toBe('application/json');
    expect(calls[1].headers.Authorization).toBe('Bearer access-1');
    await api.pushDoc(doc);
    expect(calls[2].body.baseVersion).toBe(4);
  });

  it('the very first publish (nothing on the server) sends no baseVersion', async () => {
    const api = await load(live());
    replies.push(ok({ version: 0, data: null }), ok({ version: 1, changed: true }));
    await api.fetchDoc();
    await api.pushDoc(doc);
    expect('baseVersion' in calls[1].body).toBe(false);
  });

  it('409 VERSION_CONFLICT is reported as a conflict, not as a generic failure', async () => {
    const api = await load(live());
    replies.push(fail(409, 'VERSION_CONFLICT', 'newer', { currentVersion: 9 }));
    const r = await api.pushDoc(doc);
    expect(r).toMatchObject({ ok: false, conflict: true });
    expect((r as any).message).toMatch(/Reload/);
  });

  it('400 INVALID_CONTENT shows the first validation error', async () => {
    const api = await load(live());
    replies.push(fail(400, 'INVALID_CONTENT', 'bad', { errors: ['questions[0].id must be a unique string'] }));
    const r = await api.pushDoc(doc);
    expect(r).toMatchObject({ ok: false });
    expect((r as any).conflict).toBeUndefined();
    expect((r as any).message).toBe('The content is not valid: questions[0].id must be a unique string');
  });

  it('403, 413, 500 and an unreachable server each give their own message', async () => {
    const api = await load(live());
    replies.push(fail(403, 'FORBIDDEN', 'x'), fail(413, 'PAYLOAD_TOO_LARGE', 'x'), fail(500, 'INTERNAL', 'Boom'), 'network');
    expect((await api.pushDoc(doc) as any).message).toMatch(/not allowed to publish/);
    expect((await api.pushDoc(doc) as any).message).toMatch(/too large/);
    expect((await api.pushDoc(doc) as any).message).toBe('Boom');
    expect((await api.pushDoc(doc) as any).message).toMatch(/Cannot reach/);
  });
});

describe('learners', () => {
  it('GET /admin/learners?limit=500 and DELETE /admin/learners/:id (id is URL-encoded)', async () => {
    const api = await load(live());
    replies.push(ok([{ id: 'a' }]), ok({}), fail(404, 'NOT_FOUND', 'x'));
    expect(await api.fetchUsers()).toEqual([{ id: 'a' }]);
    expect(await api.deleteUser('a/b c')).toBe(true);
    expect(calls[1]).toMatchObject({ method: 'DELETE', url: `${BASE}/admin/learners/a%2Fb%20c` });
    expect(await api.deleteUser('x')).toBe(false);
  });
});

describe('only the Express backend is used', () => {
  it('every request of a full session goes to the configured API base and nothing else', async () => {
    const api = await load();
    replies.push(ok(tokens(1)), ok({ roles: ['admin'] }), ok({ version: 1, data: {} }), ok({ version: 2 }), ok([]), ok({}));
    await api.auth.signIn('a@b.test', 'pw');
    await api.isAdmin();
    await api.fetchDoc();
    await api.pushDoc({});
    await api.fetchUsers();
    await api.auth.signOut();
    expect(calls.length).toBe(6);
    for (const c of calls) expect(c.url.startsWith(`${BASE}/`)).toBe(true);
  });
});
