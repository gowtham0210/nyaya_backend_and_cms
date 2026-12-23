// Ask Senior admin in the CMS: the on/off switch with its spending cap, and the queue of answers learners reported. Pure TypeScript.
//
//   GET /admin/chat/service                   { enabled, dailyCapUsd, freeDailyQuestions, retentionDays, provider, today: { questions, costUsd } }
//   PUT /admin/chat/service                   any of enabled, dailyCapUsd, freeDailyQuestions, retentionDays
//   GET /admin/chat/reports?status=&limit=&offset=       meta { total, limit, offset }
//   POST /admin/chat/reports/:id/resolve      { status: 'fixed' | 'rejected', addToTestSet? }
import { call, Reply } from './api';

export type Service = { enabled: boolean; dailyCapUsd: number; freeDailyQuestions: number; retentionDays: number; provider: string; today: { questions: number; costUsd: number } };
export type ServicePatch = Partial<Pick<Service, 'enabled' | 'dailyCapUsd' | 'freeDailyQuestions' | 'retentionDays'>>;
export type ReportStatus = 'open' | 'fixed' | 'rejected';
export type Report = {
  id: string; reason: string; note: string | null; status: ReportStatus; addedToTestSet: boolean; createdAt: string; messageId: string;
  question: string | null; answer: string; intent: string | null; checker: unknown;
};
export type Failure = { ok: false; status: number; message: string };
export type Ok<T> = { ok: true; data: T; total?: number };
export type Result<T> = Ok<T> | Failure;

export const REASONS: Record<string, string> = {
  wrong_law: 'The law is wrong', outdated: 'Out of date', misread_source: 'Misread the source', fake_citation: 'Case or section does not exist', other: 'Something else',
};

export function explain(r: Reply): Failure {
  const base = { ok: false as const, status: r.status };
  const code = r.error?.code;
  if (r.status === 0) return { ...base, message: 'Cannot reach the Nyaya Kural server. Nothing was changed.' };
  if (r.status === 401) return { ...base, message: 'Your session has ended. Sign in again, then repeat this.' };
  if (r.status === 403) return { ...base, message: 'Only admins can manage Ask Senior.' };
  if (r.status === 404) return { ...base, message: 'That report no longer exists. Reload the list.' };
  if (r.status === 409 && code === 'NEEDS_CAP') return { ...base, message: 'Set a daily spending cap above zero before switching Ask Senior on. Nothing was changed.' };
  if (r.status === 400) return { ...base, message: r.error?.message || 'The server rejected these values. Nothing was changed.' };
  if (r.status >= 500) return { ...base, message: 'The server could not complete this. Reload to check, then try again.' };
  return { ...base, message: r.error?.message || `The server answered ${r.status}.` };
}
const done = <T>(r: Reply): Result<T> => (r.status >= 200 && r.status < 300 ? { ok: true, data: r.data as T, ...(r.meta ? { total: (r.meta as { total?: number }).total } : {}) } : explain(r));

export const getService = async () => done<Service>(await call('GET', '/admin/chat/service'));
export const updateService = async (patch: ServicePatch) => done<Service>(await call('PUT', '/admin/chat/service', patch));
export const listReports = async (status: ReportStatus | '', limit = 25, offset = 0) =>
  done<Report[]>(await call('GET', `/admin/chat/reports?limit=${limit}&offset=${offset}${status ? `&status=${status}` : ''}`));
export const resolveReport = async (id: string, status: 'fixed' | 'rejected', addToTestSet = false) =>
  done<{ id: string; status: ReportStatus; addedToTestSet: boolean }>(await call('POST', `/admin/chat/reports/${encodeURIComponent(id)}/resolve`, { status, ...(addToTestSet ? { addToTestSet: true } : {}) }));

/** Only the settings the admin actually changed, so saving one box never overwrites another. Null when nothing changed or a value is not a valid number. */
export function changes(cur: Service, form: { dailyCapUsd: string; freeDailyQuestions: string; retentionDays: string }): ServicePatch | null | 'invalid' {
  const out: ServicePatch = {};
  const num = (s: string) => (s.trim() === '' ? NaN : Number(s));
  const cap = num(form.dailyCapUsd), free = num(form.freeDailyQuestions), days = num(form.retentionDays);
  if (!(cap >= 0) || !Number.isInteger(free) || free < 0 || !Number.isInteger(days) || days < 1) return 'invalid';
  if (cap !== cur.dailyCapUsd) out.dailyCapUsd = cap;
  if (free !== cur.freeDailyQuestions) out.freeDailyQuestions = free;
  if (days !== cur.retentionDays) out.retentionDays = days;
  return Object.keys(out).length ? out : null;
}

/** The line shown above the switch: what is on, how much it has cost today, and what is wrong if it can't be on. */
export function status(s: Service): { tone: 'ok' | 'warn' | 'off'; text: string } {
  const spent = `${s.today.questions} question${s.today.questions === 1 ? '' : 's'} and $${s.today.costUsd.toFixed(2)} used today`;
  if (!s.enabled) return { tone: 'off', text: `Ask Senior is OFF. Learners see "not available yet". (${spent})` };
  if (s.provider === 'stub') return { tone: 'warn', text: `Ask Senior is ON but the server is using the test model (CHAT_PROVIDER is not "bedrock"), so answers are test output. (${spent})` };
  if (s.dailyCapUsd > 0 && s.today.costUsd >= s.dailyCapUsd) return { tone: 'warn', text: `Ask Senior is ON but today's cap of $${s.dailyCapUsd} is reached. Learners see "resting for today" until midnight IST. (${spent})` };
  return { tone: 'ok', text: `Ask Senior is ON. ${spent} of a $${s.dailyCapUsd} cap.` };
}
