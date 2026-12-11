// Supabase REST client: auth + content tables. Port of the Flutter CmsRemote / SbAuth.
export const SB_URL = (import.meta.env.VITE_SUPABASE_URL as string) || 'https://xfbsamrnyhmfyiixjghm.supabase.co';
export const SB_KEY = (import.meta.env.VITE_SUPABASE_KEY as string) || 'sb_publishable_xy5ZbazZc6ZkSSCwk1vGVA_iMGejd_8';
const REST = `${SB_URL}/rest/v1`;
const SESSION_KEY = 'sb_session_v1';

export type Json = Record<string, any>;
export type Doc = Record<string, any>;

type Session = { access_token: string; refresh_token: string; expires_at: number; user_id: string; email: string };

let session: Session | null = (() => {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
  } catch {
    return null;
  }
})();

export const auth = {
  get signedIn() {
    return !!session;
  },
  get email() {
    return session?.email ?? '';
  },
  get userId() {
    return session?.user_id ?? '';
  },
  async signIn(email: string, password: string): Promise<string | null> {
    try {
      const r = await fetch(`${SB_URL}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: { apikey: SB_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const j = await r.json();
      if (!r.ok) return j.msg || j.error_description || 'Sign-in failed';
      store(j);
      return null;
    } catch {
      return 'Cannot reach Supabase. Check your connection.';
    }
  },
  async signOut() {
    const t = session?.access_token;
    session = null;
    localStorage.removeItem(SESSION_KEY);
    if (t) fetch(`${SB_URL}/auth/v1/logout`, { method: 'POST', headers: { apikey: SB_KEY, Authorization: `Bearer ${t}` } }).catch(() => {});
  },
};

function store(r: any) {
  session = {
    access_token: r.access_token,
    refresh_token: r.refresh_token,
    expires_at: r.expires_at ?? Math.floor(Date.now() / 1000) + (r.expires_in ?? 3600),
    user_id: r.user?.id,
    email: r.user?.email,
  };
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

async function token(): Promise<string> {
  if (!session) return SB_KEY;
  if (session.expires_at - 60 < Date.now() / 1000) {
    try {
      const r = await fetch(`${SB_URL}/auth/v1/token?grant_type=refresh_token`, {
        method: 'POST',
        headers: { apikey: SB_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: session.refresh_token }),
      });
      if (r.ok) store(await r.json());
    } catch {
      /* keep old token */
    }
  }
  return session?.access_token ?? SB_KEY;
}

async function headers(json = true): Promise<Record<string, string>> {
  return { apikey: SB_KEY, Authorization: `Bearer ${await token()}`, ...(json ? { 'Content-Type': 'application/json' } : {}) };
}

// ───────────── content tables ─────────────

type Tbl = { table: string; key: string; id?: string };
const TABLES: Tbl[] = [
  { table: 'questions', key: 'questions', id: 'id' },
  { table: 'flashcards', key: 'flashcards', id: 'id' },
  { table: 'tips', key: 'tips', id: 'id' },
  { table: 'old_new_law', key: 'oldNew' },
  { table: 'acts', key: 'acts', id: 'id' },
  { table: 'daily_quizzes', key: 'dailyQuizzes', id: 'id' },
  { table: 'judgments', key: 'judgments', id: 'id' },
  { table: 'feed_items', key: 'feed', id: 'id' },
  { table: 'exams', key: 'exams', id: 'id' },
  { table: 'opponents', key: 'opponents' },
  { table: 'league_players', key: 'league' },
];

const snake = (k: string) => k.replace(/[A-Z]/g, (m) => '_' + m.toLowerCase());
const camel = (k: string) => k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
const toRow = (m: Json) => Object.fromEntries(Object.entries(m).map(([k, v]) => [snake(k), v]));
const fromRow = (r: Json) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'sort_order').map(([k, v]) => [camel(k), v]));

async function all(table: string, select = '*', order?: string): Promise<Json[]> {
  const h = await headers(false);
  const out: Json[] = [];
  for (let off = 0; ; off += 1000) {
    const r = await fetch(`${REST}/${table}?select=${select}${order ? `&order=${order}` : ''}&limit=1000&offset=${off}`, { headers: h });
    if (!r.ok) throw new Error(`${table} ${r.status}`);
    const page = (await r.json()) as Json[];
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

const snap: Record<string, string> = {};
const snapshot = (doc: Doc): Record<string, string> => ({
  ...Object.fromEntries(TABLES.map((t) => [t.table, JSON.stringify(doc[t.key] ?? [])])),
  settings: JSON.stringify([doc.featuredJudgmentId, doc.user]),
});

/** reachable=false when Supabase can't be read; data=null when nothing has been saved yet. */
export async function fetchDoc(): Promise<{ reachable: boolean; data: Doc | null }> {
  try {
    const settings: Json = Object.fromEntries((await all('app_settings')).map((r) => [r.key, r.value]));
    if (settings.initialised !== true) return { reachable: true, data: null };
    const rows = await Promise.all(TABLES.map((t) => all(t.table, '*', 'sort_order')));
    const sections = await all('law_sections', '*', 'sort_order');
    const doc: Doc = {};
    TABLES.forEach((t, i) => (doc[t.key] = rows[i].map(fromRow)));
    for (const a of doc.acts) {
      a.sections = sections.filter((s) => s.act_id === a.id).map((s) => {
        const o = fromRow(s);
        delete o.actId;
        return o;
      });
    }
    doc.featuredJudgmentId = settings.featured_judgment_id ?? '';
    doc.user = settings.starter_profile ?? null;
    Object.keys(snap).forEach((k) => delete snap[k]);
    Object.assign(snap, snapshot(doc), { initialised: 'true' });
    return { reachable: true, data: doc };
  } catch {
    return { reachable: false, data: null };
  }
}

async function upsert(table: string, rows: Json[], conflict: string) {
  const h = { ...(await headers()), Prefer: 'resolution=merge-duplicates,return=minimal' };
  for (let i = 0; i < rows.length; i += 200) {
    const r = await fetch(`${REST}/${table}?on_conflict=${conflict}`, { method: 'POST', headers: h, body: JSON.stringify(rows.slice(i, i + 200)) });
    if (!r.ok) throw new Error(`${table} ${r.status} ${await r.text()}`);
  }
}

async function del(table: string, filter: string) {
  const r = await fetch(`${REST}/${table}?${filter}`, { method: 'DELETE', headers: await headers(false) });
  if (!r.ok) throw new Error(`delete ${table} ${r.status}`);
}

const inList = (ids: string[]) => ids.map((e) => `"${e.replace(/"/g, '')}"`).join(',');

/** Admin only. Sends only the tables that changed since the last read/write. Returns an error message or null. */
export async function pushDoc(doc: Doc): Promise<string | null> {
  try {
    const now = snapshot(doc);
    for (const t of TABLES) {
      if (snap[t.table] === now[t.table]) continue;
      const items: Json[] = doc[t.key] ?? [];
      const rows: Json[] = [];
      const sectionRows: Json[] = [];
      items.forEach((it, i) => {
        const m = { ...it };
        if (t.table === 'acts') {
          const secs: Json[] = m.sections ?? [];
          delete m.sections;
          secs.forEach((s, j) => sectionRows.push({ ...toRow(s), act_id: it.id, sort_order: j }));
        }
        rows.push({ ...toRow(m), sort_order: i });
      });
      if (rows.length) await upsert(t.table, rows, t.id ?? 'sort_order');
      if (t.id) {
        const existing = (await all(t.table, t.id)).map((r) => r[t.id!] as string);
        const keep = new Set(rows.map((r) => r[t.id!] as string));
        const stale = existing.filter((e) => !keep.has(e));
        for (let i = 0; i < stale.length; i += 50) await del(t.table, `${t.id}=in.(${inList(stale.slice(i, i + 50))})`);
      } else {
        await del(t.table, `sort_order=gte.${rows.length}`);
      }
      if (t.table === 'acts') {
        if (sectionRows.length) await upsert('law_sections', sectionRows, 'act_id,id');
        const existing = await all('law_sections', 'act_id,id');
        const keep = new Set(sectionRows.map((r) => `${r.act_id}|${r.id}`));
        for (const r of existing.filter((r) => !keep.has(`${r.act_id}|${r.id}`))) {
          await del('law_sections', `act_id=eq.${encodeURIComponent(r.act_id)}&id=eq.${encodeURIComponent(r.id)}`);
        }
      }
      snap[t.table] = now[t.table];
    }
    if (snap.settings !== now.settings || !snap.initialised) {
      await upsert(
        'app_settings',
        [
          { key: 'featured_judgment_id', value: doc.featuredJudgmentId },
          { key: 'starter_profile', value: doc.user },
          { key: 'initialised', value: true },
        ],
        'key',
      );
      snap.settings = now.settings;
      snap.initialised = 'true';
    }
    return null;
  } catch (e) {
    return String(e);
  }
}

export async function isAdmin(): Promise<boolean> {
  try {
    const r = await fetch(`${REST}/admins?select=user_id&user_id=eq.${auth.userId}`, { headers: await headers(false) });
    return r.ok && ((await r.json()) as unknown[]).length > 0;
  } catch {
    return false;
  }
}

export async function fetchUsers(): Promise<Json[] | null> {
  try {
    const r = await fetch(`${REST}/learners?select=*&order=last_seen.desc`, { headers: await headers(false) });
    if (!r.ok) return null;
    return ((await r.json()) as Json[]).map((row) => ({ ...(row.data ?? {}), id: row.id, registeredAt: row.registered_at, lastSeen: row.last_seen }));
  } catch {
    return null;
  }
}

export async function deleteUser(id: string): Promise<boolean> {
  try {
    const r = await fetch(`${REST}/learners?id=eq.${id}`, { method: 'DELETE', headers: await headers(false) });
    return r.ok;
  } catch {
    return false;
  }
}

export const SUBJECTS = [
  { id: 'coi', code: 'COI', title: 'Constitution of India' },
  { id: 'bns', code: 'BNS', title: 'Bharatiya Nyaya Sanhita' },
  { id: 'bnss', code: 'BNSS', title: 'Bharatiya Nagarik Suraksha Sanhita' },
  { id: 'bsa', code: 'BSA', title: 'Bharatiya Sakshya Adhiniyam' },
  { id: 'ica', code: 'ICA', title: 'Contract Act, 1872' },
  { id: 'torts', code: 'TRT', title: 'Law of Torts' },
];
