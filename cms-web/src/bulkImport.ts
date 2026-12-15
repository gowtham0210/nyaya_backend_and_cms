// Sends a parsed Excel import to the backend bulk API and reports what the backend actually did.
// Nothing here changes the in-memory document: the CMS reloads the content from the server after a successful import.
import { BulkFailure, BulkReply, BulkResult, bulkPost, contentVersion, fetchRowVersions } from './api';
import type { BulkKind, Outcome } from './bulk';

/** Backend resource (API path segment under /admin/cms) for each upload kind. */
export const BULK_PATH: Record<BulkKind, string> = {
  questions: 'questions',
  flashcards: 'flashcards',
  tips: 'tips',
  oldNew: 'old-new',
  laws: 'act-sections',
  judgments: 'judgments',
  updates: 'feed',
  dailyQuizzes: 'daily-quizzes',
  opponents: 'opponents',
  league: 'league',
  exam: 'exams',
};

/** Items that already exist on the server must carry the rowVersion we read; new items carry none. */
/** null means "not set" in the CMS document (passageId: null); the API takes the field out instead. */
const withoutNulls = (it: any) => (it && typeof it === 'object' && !Array.isArray(it) ? Object.fromEntries(Object.entries(it).filter(([, v]) => v !== null)) : it);
const withVersions = (items: any[], versions: Map<string, number>) => items.map((it) => (it && versions.has(it.id) ? { ...it, rowVersion: versions.get(it.id) } : it));

export type Prepared = { path: string; body: Record<string, any> } | { error: string };

/** Builds the request for an upload. Reads the current rowVersions from the server where existing items may change. */
export async function prepare(kind: BulkKind, o: Outcome): Promise<Prepared> {
  const path = BULK_PATH[kind];
  const versionsOf = async (resource: string) => {
    const v = await fetchRowVersions(resource);
    return v;
  };
  const unreadable = { error: 'Could not read the current items from the server. Nothing was imported. Check the connection and try again.' };
  switch (kind) {
    case 'exam': {
      if (!o.exam) return { error: 'Choose a file that has something to import' };
      return { path, body: { items: [o.exam], ...(o.examQuestions.length ? { questions: o.examQuestions.map(withoutNulls) } : {}) } };
    }
    case 'laws': {
      const acts = await versionsOf('acts');
      if (!acts) return unreadable;
      const missing = (o.items as { actId: string }[]).find((x) => !acts.has(x.actId));
      if (missing) return { error: `The act "${missing.actId}" does not exist on the server. Nothing was imported.` };
      return { path, body: { items: (o.items as { actId: string; section: any }[]).map((x) => ({ actId: x.actId, rowVersion: acts.get(x.actId), section: x.section })) } };
    }
    case 'opponents':
    case 'league': {
      const v = contentVersion();
      return { path, body: { items: o.items, ...(v ? { baseVersion: v } : {}) } };
    }
    case 'oldNew':
      return { path, body: { items: o.items } };
    default: {
      let items = o.items.map(withoutNulls);
      if (o.updated > 0) {
        const versions = await versionsOf(path);
        if (!versions) return unreadable;
        items = withVersions(items, versions);
      }
      return { path, body: { items } };
    }
  }
}

export type ImportReport =
  | { ok: true; result: BulkResult }
  | { ok: false; kind: BulkFailure | 'busy' | 'prepare'; message: string; errors: any[] };

let running = false;
export const importRunning = () => running;

/** One import at a time: a second call while one is in flight is refused (double click, second dialog). */
export async function runImport(kind: BulkKind, o: Outcome, { partial = false }: { partial?: boolean } = {}): Promise<ImportReport> {
  if (running) return { ok: false, kind: 'busy', message: 'An import is already running. Wait for it to finish.', errors: [] };
  running = true;
  try {
    const p = await prepare(kind, o);
    if ('error' in p) return { ok: false, kind: 'prepare', message: p.error, errors: [] };
    const r: BulkReply = await bulkPost(p.path, p.body, partial);
    return r;
  } finally {
    running = false;
  }
}

/** Short human line for one backend result. */
export function describe(r: BulkResult): string {
  const q = r.questions;
  const parts = [`${r.created} created`, `${r.updated} updated`, `${r.skipped} skipped`, `${r.failed} failed`];
  return `${parts.join(', ')}${q ? ` (+ ${q.created} new question${q.created === 1 ? '' : 's'} created, ${q.updated} updated)` : ''}`;
}
