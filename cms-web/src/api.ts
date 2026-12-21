// Client for the Nyaya Kural Express backend. The CMS never talks to a database or an identity provider directly:
// sign-in, the admin check, validation and saving are all done by the backend.
//
//   sign in / session   POST /auth/login · /auth/refresh · /auth/logout
//   admin check         GET  /me/account                    (roles come from the database)
//   content             GET  /admin/cms/content             (whole document, with answers)
//                       PUT  /admin/cms/content             ({data, baseVersion}: optimistic version check)
//   bulk upload         POST /admin/cms/<resource>/bulk (JSON; the Excel file is read in the browser)
//   learners            GET  /admin/learners · DELETE /admin/learners/:id
export const API_BASE = ((import.meta.env.VITE_API_BASE_URL as string | undefined) || 'http://localhost:5000/api/v1').replace(/\/+$/, '');
const SESSION_KEY = 'nk_cms_session_v1';

export type Json = Record<string, any>;
export type Doc = Record<string, any>;

type Session = { accessToken: string; refreshToken: string; expiresAt: number; userId: string; email: string };
export type ApiError = { code?: string; message?: string; details?: any };
export type Reply = { status: number; data: any; error?: ApiError; meta?: any };

const read = (): Session | null => {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
  } catch {
    return null;
  }
};
let session: Session | null = read();
let onEnd: (() => void) | null = null;

/** Raw request. Never throws: a network failure is status 0. */
async function send(method: string, path: string, body?: unknown, bearer?: string, extra?: Record<string, string>): Promise<Reply> {
  try {
    const r = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        ...(extra ?? {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, data: j?.data, error: j?.error, ...(j?.meta !== undefined ? { meta: j.meta } : {}) };
  } catch {
    return { status: 0, data: null, error: { code: 'NETWORK', message: 'Cannot reach the Nyaya Kural server.' } };
  }
}

function keep(d: Json) {
  session = {
    accessToken: d.accessToken,
    refreshToken: d.refreshToken,
    expiresAt: Math.floor(Date.now() / 1000) + (d.expiresIn ?? 900),
    userId: d.user?.id ?? session?.userId ?? '',
    email: d.user?.email ?? session?.email ?? '',
  };
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

function end() {
  const had = !!session;
  session = null;
  localStorage.removeItem(SESSION_KEY);
  if (had) onEnd?.();
}

let refreshing: Promise<boolean> | null = null;
/** Exchanges the refresh token for a new pair. Tokens rotate, so only one exchange may run at a time. */
function refresh(): Promise<boolean> {
  if (!session) return Promise.resolve(false);
  refreshing ??= (async () => {
    const r = await send('POST', '/auth/refresh', { refreshToken: session!.refreshToken });
    if (r.status === 200 && r.data?.accessToken) {
      keep(r.data);
      return true;
    }
    if (r.status !== 0 && r.status < 500) end(); // the server said no: the session is over (a network blip is not)
    return false;
  })().finally(() => (refreshing = null));
  return refreshing;
}

/** Authenticated call. Renews the access token shortly before it expires, and once more after a 401. */
/** [extra] adds request headers (for example If-Match). Exported for the item screens (Legal FAQs). */
export async function call(method: string, path: string, body?: unknown, extra?: Record<string, string>): Promise<Reply> {
  if (!session) return { status: 401, data: null, error: { code: 'UNAUTHORIZED', message: 'Sign in first.' } };
  if (session.expiresAt - 30 < Date.now() / 1000) await refresh();
  if (!session) return { status: 401, data: null, error: { code: 'UNAUTHORIZED', message: 'Your session has ended. Sign in again.' } };
  let r = await send(method, path, body, session.accessToken, extra);
  if (r.status === 401 && (await refresh()) && session) r = await send(method, path, body, session.accessToken, extra);
  return r;
}

export const auth = {
  get signedIn() {
    return !!session;
  },
  get email() {
    return session?.email ?? '';
  },
  get userId() {
    return session?.userId ?? '';
  },
  /** Called once when the server ends the session (refresh token rejected), so the UI can show the login page. */
  set onSessionEnd(fn: (() => void) | null) {
    onEnd = fn;
  },
  /** Returns an error message, or null on success. */
  async signIn(email: string, password: string): Promise<string | null> {
    const r = await send('POST', '/auth/login', { email: email.trim(), password });
    if (r.status === 0) return r.error?.message ?? 'Cannot reach the server.';
    if (r.status === 429) return 'Too many sign-in attempts. Wait a few minutes and try again.';
    if (r.status !== 200 || !r.data?.accessToken) return r.error?.message || 'Sign-in failed';
    keep(r.data);
    return null;
  },
  async signOut() {
    const t = session?.refreshToken;
    session = null;
    localStorage.removeItem(SESSION_KEY);
    if (t) await send('POST', '/auth/logout', { refreshToken: t });
  },
};

/** The backend decides: the account must have the admin role in the database. */
export async function isAdmin(): Promise<boolean> {
  const r = await call('GET', '/me/account');
  return r.status === 200 && Array.isArray(r.data?.roles) && r.data.roles.includes('admin');
}

// ───────────── content ─────────────

/** Version of the document we last read or wrote. Sent back so a stale editor cannot overwrite newer content. */
let version: number | undefined;

export type FetchResult = { reachable: boolean; data: Doc | null; error?: string };

/** reachable=false when the server can't be read; data=null when nothing has been published yet. */
export async function fetchDoc(): Promise<FetchResult> {
  const r = await call('GET', '/admin/cms/content');
  if (r.status !== 200) return { reachable: false, data: null, error: r.error?.message || `Could not load content (${r.status})` };
  version = r.data?.version > 0 ? r.data.version : undefined;
  return { reachable: true, data: r.data?.data ?? null };
}

export type PushResult = { ok: true } | { ok: false; message: string; conflict?: boolean };

/** Admin only. Publishes the whole document. */
export async function pushDoc(doc: Doc): Promise<PushResult> {
  const r = await call('PUT', '/admin/cms/content', { data: doc, ...(version ? { baseVersion: version } : {}) });
  if (r.status === 200) {
    if (typeof r.data?.version === 'number') version = r.data.version;
    return { ok: true };
  }
  const code = r.error?.code;
  if (code === 'VERSION_CONFLICT') return { ok: false, conflict: true, message: 'Someone else published a newer version. Reload to get it; your unsaved change was not applied.' };
  if (code === 'INVALID_CONTENT') {
    const first = (r.error?.details?.errors ?? [])[0];
    return { ok: false, message: `The content is not valid${first ? `: ${typeof first === 'string' ? first : JSON.stringify(first)}` : ''}` };
  }
  if (r.status === 403) return { ok: false, message: 'This account is not allowed to publish content.' };
  if (r.status === 401) return { ok: false, message: 'Your session has ended. Sign in again.' };
  if (r.status === 413) return { ok: false, message: 'The content is too large for the server to accept.' };
  return { ok: false, message: r.error?.message || `Save failed (${r.status})` };
}

// ───────────── bulk upload ─────────────

export type BulkRecord = { index: number; id?: string; status: 'created' | 'updated' | 'skipped' | 'failed'; reason?: string; code?: string; errors?: { field?: string; message: string }[] };
export type BulkResult = {
  success: boolean;
  mode: 'atomic' | 'partial';
  total: number;
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  errors: any[];
  results: BulkRecord[];
  version: number;
  questions?: { total: number; created: number; updated: number; skipped: number; failed: number; errors: any[]; results: BulkRecord[] };
};
export type BulkFailure = 'validation' | 'unauthorized' | 'forbidden' | 'conflict' | 'precondition' | 'server' | 'network' | 'other';
export type BulkReply = { ok: true; result: BulkResult } | { ok: false; kind: BulkFailure; status: number; message: string; errors: any[] };

/** The content version we last saw (needed by the document-level lists: opponents and league). */
export const contentVersion = () => version;

/** POST /admin/cms/<path>/bulk. Never throws; the caller shows exactly what the server answered. */
export async function bulkPost(path: string, body: Json, partial: boolean): Promise<BulkReply> {
  const r = await call('POST', `/admin/cms/${path}/bulk${partial ? '?partial=true' : ''}`, body);
  if (r.status === 200 && r.data && typeof r.data.created === 'number') {
    if (typeof r.data.version === 'number' && r.data.version > 0) version = r.data.version;
    return { ok: true, result: r.data as BulkResult };
  }
  const errors: any[] = r.error?.details?.errors ?? [];
  const m = r.error?.message || `The server answered ${r.status}`;
  const fail = (kind: BulkFailure, message: string): BulkReply => ({ ok: false, kind, status: r.status, message, errors });
  if (r.status === 0) return fail('network', 'Cannot reach the Nyaya Kural server. Nothing was imported. Check the connection and try again.');
  if (r.status === 401) return fail('unauthorized', 'Your session has ended. Sign in again, then repeat the import. Nothing was imported.');
  if (r.status === 403) return fail('forbidden', 'This account is not allowed to import content. Nothing was imported.');
  if (r.status === 409) return fail('conflict', `${m} Someone changed this content after you opened it. Nothing was imported; the content was reloaded, upload the file again.`);
  if (r.status === 428) return fail('precondition', `${m} Nothing was imported.`);
  if (r.status === 400) return fail('validation', `${m}`);
  if (r.status >= 500) return fail('server', 'The server could not complete the import. Nothing was confirmed as saved; reload the content to check, then try again.');
  return fail('other', m);
}

/** id -> rowVersion of every item of one resource, read from the server (the source of truth for what already exists). null = could not be read. */
export async function fetchRowVersions(resource: string): Promise<Map<string, number> | null> {
  const out = new Map<string, number>();
  for (let offset = 0; ; offset += 200) {
    const r = await call('GET', `/admin/cms/${resource}?limit=200&offset=${offset}`);
    if (r.status !== 200 || !Array.isArray(r.data)) return null;
    for (const it of r.data) if (typeof it?.id === 'string' && Number.isInteger(it.rowVersion)) out.set(it.id, it.rowVersion);
    if (r.data.length < 200) return out;
  }
}

// ───────────── learners ─────────────

export async function fetchUsers(): Promise<Json[] | null> {
  const r = await call('GET', '/admin/learners?limit=500');
  return r.status === 200 && Array.isArray(r.data) ? (r.data as Json[]) : null;
}

export async function deleteUser(id: string): Promise<boolean> {
  return (await call('DELETE', `/admin/learners/${encodeURIComponent(id)}`)).status === 200;
}

export const SUBJECTS = [
  { id: 'coi', code: 'COI', title: 'Constitution of India' },
  { id: 'bns', code: 'BNS', title: 'Bharatiya Nyaya Sanhita' },
  { id: 'bnss', code: 'BNSS', title: 'Bharatiya Nagarik Suraksha Sanhita' },
  { id: 'bsa', code: 'BSA', title: 'Bharatiya Sakshya Adhiniyam' },
  { id: 'ica', code: 'ICA', title: 'Contract Act, 1872' },
  { id: 'torts', code: 'TRT', title: 'Law of Torts' },
];
