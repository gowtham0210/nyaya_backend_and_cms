// Legal library review in the CMS: the API client and the small rules the screen needs. Pure TypeScript (no React), so it can be tested on its own.
//
//   GET  /admin/cms/legal-library/summary                      counts per kind: { draft, approved }
//   GET  /admin/cms/legal-library/:kind                        list (status, q, limit, offset)       meta { total, limit, offset }
//   POST /admin/cms/legal-library/:kind/review                 { action: 'approve'|'unapprove', items: [{ id, rowVersion? }] }   all-or-nothing
// kind = acts | section-versions | old-new | judgments. Only APPROVED rows are served to Ask Senior. The backend checks the admin role,
// the row versions and the "a judgment needs a citation" rule; the checks below only explain things early and word the errors.
import { call, Reply } from './api';

export type Kind = 'acts' | 'section-versions' | 'old-new' | 'judgments';
export const KINDS: { kind: Kind; label: string; help: string }[] = [
  { kind: 'acts', label: 'Acts', help: 'The laws themselves: BNS, BNSS, BSA, IPC and so on.' },
  { kind: 'section-versions', label: 'Section text', help: 'The exact statute wording Senior quotes word for word. Check it against the official text (India Code) before approving.' },
  { kind: 'old-new', label: 'Old → New law', help: 'The IPC / CrPC / Evidence Act to BNS / BNSS / BSA table. Senior must name both sections, so check every pair.' },
  { kind: 'judgments', label: 'Judgments', help: 'Case records and their citations. Senior may only cite a case that is approved here.' },
];

export type Status = 'draft' | 'approved';
type Base = { id: string; reviewStatus: Status; reviewedAt: string | null };
export type ActRow = Base & { code: string; title: string; year: number | null; jurisdiction: string; state: string | null; rowVersion: number; sectionCount: number; versionCount: number; approvedVersionCount: number; replacedByCode: string | null };
export type SectionVersionRow = Base & { actCode: string; actReviewStatus: Status; number: string; heading: string; version: number; status: string; validFrom: string; validTo: string | null; textExcerpt: string; textLength: number };
export type OldNewRow = Base & { rowVersion: number; oldAct: string; oldSection: string; newAct: string | null; newSection: string | null; relation: string; changeNote: string };
export type JudgmentRow = Base & { rowVersion: number; passageId: string; caseName: string; court: string; decidedOn: string | null; status: string; citations: string[]; paragraphCount: number };
export type Row = ActRow | SectionVersionRow | OldNewRow | JudgmentRow;
export type Summary = Record<Kind, { draft: number; approved: number }>;

export type Page = { total: number; limit: number; offset: number };
export type FailKind = 'conflict' | 'needs_citation' | 'precondition' | 'not_found' | 'validation' | 'unauthorized' | 'forbidden' | 'network' | 'server' | 'other';
export type Failure = { ok: false; kind: FailKind; status: number; message: string };
export type Ok<T> = { ok: true; data: T; meta?: Page };
export type Result<T> = Ok<T> | Failure;

/** Turns a backend reply into one clear message for the screen. */
export function explain(r: Reply): Failure {
  const code = r.error?.code;
  const server = r.error?.message || '';
  const base = { ok: false as const, status: r.status };
  if (r.status === 0) return { ...base, kind: 'network', message: 'Cannot reach the Nyaya Kural server. Nothing was changed. Check the connection and try again.' };
  if (r.status === 401) return { ...base, kind: 'unauthorized', message: 'Your session has ended. Sign in again, then repeat this action.' };
  if (r.status === 403) return { ...base, kind: 'forbidden', message: 'This account is not allowed to review the legal library. Only admins can.' };
  if (r.status === 404) return { ...base, kind: 'not_found', message: 'One of these rows no longer exists. Nothing was changed. Reload the list.' };
  if (r.status === 428) return { ...base, kind: 'precondition', message: 'The server needs the version you last saw. Nothing was changed. Reload the list and try again.' };
  if (r.status === 400) return { ...base, kind: 'validation', message: server || 'The server rejected the request.' };
  if (r.status === 409 && code === 'VERSION_CONFLICT') return { ...base, kind: 'conflict', message: 'Someone else changed one of these rows after you loaded the list. Nothing was changed. Reload the list, check it, then try again.' };
  if (r.status === 409 && code === 'NEEDS_CITATION') return { ...base, kind: 'needs_citation', message: `${server || 'A judgment has no citation.'} Nothing was changed.` };
  if (r.status >= 500) return { ...base, kind: 'server', message: 'The server could not complete this. Nothing was confirmed as changed. Reload to check, then try again.' };
  return { ...base, kind: 'other', message: server || `The server answered ${r.status}.` };
}

const done = <T>(r: Reply): Result<T> => (r.status >= 200 && r.status < 300 ? { ok: true, data: r.data as T, ...(r.meta ? { meta: r.meta as Page } : {}) } : explain(r));
const qs = (o: Record<string, string | number | undefined>) => {
  const p = Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
  return p.length ? `?${p.join('&')}` : '';
};

const BASE = '/admin/cms/legal-library';
export const getSummary = async () => done<Summary>(await call('GET', `${BASE}/summary`));
export type ListQuery = { status?: Status; q?: string; limit?: number; offset?: number };
export const listRows = async (kind: Kind, f: ListQuery) => done<Row[]>(await call('GET', `${BASE}/${kind}${qs({ limit: 50, ...f, q: f.q?.trim() || undefined })}`));

export type Target = { id: string; rowVersion?: number };
/** Approve or un-approve rows. All-or-nothing on the server. Rows that have a rowVersion send the one the reviewer saw. */
export const reviewRows = async (kind: Kind, action: 'approve' | 'unapprove', rows: Row[]) =>
  done<Row[]>(await call('POST', `${BASE}/${kind}/review`, { action, items: rows.map(targetOf) }));
export const targetOf = (r: Row): Target => ('rowVersion' in r ? { id: r.id, rowVersion: r.rowVersion } : { id: r.id });

// ───────────── what the reviewer should look at ─────────────
/** Reasons a row cannot be approved yet (shown next to the row, and the Approve button is disabled). */
export function blockers(kind: Kind, r: Row): string[] {
  if (kind === 'judgments' && (r as JudgmentRow).citations.length === 0) return ['No citation: add one before approving, or nobody can verify a reference to this case.'];
  return [];
}
/** Things worth a second look that do NOT block approval. */
export function notes(kind: Kind, r: Row): string[] {
  const out: string[] = [];
  if (kind === 'section-versions') {
    const v = r as SectionVersionRow;
    if (v.actReviewStatus !== 'approved') out.push(`The act ${v.actCode} is not approved yet, so this text stays hidden until it is.`);
  }
  if (kind === 'acts') {
    const a = r as ActRow;
    if (a.sectionCount > 0 && a.versionCount === 0) out.push('None of its sections has the exact statute text yet, so Senior cannot quote it.');
    else if (a.versionCount > a.approvedVersionCount) out.push(`${a.versionCount - a.approvedVersionCount} of ${a.versionCount} section text(s) still need approval.`);
  }
  if (kind === 'old-new') {
    const o = r as OldNewRow;
    if (!o.newAct) out.push('This section was omitted in the new law.');
  }
  if (kind === 'judgments' && (r as JudgmentRow).paragraphCount === 0) out.push('No paragraphs yet: Senior can name this case but cannot quote or pinpoint it.');
  return out;
}
export const approvable = (kind: Kind, rows: Row[]) => rows.filter((r) => r.reviewStatus === 'draft' && blockers(kind, r).length === 0);
