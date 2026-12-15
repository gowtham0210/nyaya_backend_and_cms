import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Doc, fetchDoc, pushDoc } from './api';

export type Sync = 'loading' | 'synced' | 'saving' | 'error' | 'conflict' | 'offline' | 'empty';

type Ctx = {
  doc: Doc;
  sync: Sync;
  error: string;
  /** Mutates a copy of the document, shows it at once, and saves the changed tables. */
  update: (fn: (d: Doc) => void) => void;
  reload: () => Promise<void>;
  /** Saves any pending edit now and resolves true when the server has everything (false = a save failed). */
  saveNow: () => Promise<boolean>;
};

const C = createContext<Ctx>(null as unknown as Ctx);
export const useCms = () => useContext(C);

const EMPTY: Doc = { questions: [], flashcards: [], tips: [], oldNew: [], acts: [], dailyQuizzes: [], judgments: [], feed: [], exams: [], opponents: [], league: [], featuredJudgmentId: '', user: null };

export function CmsProvider({ children }: { children: ReactNode }) {
  const [doc, setDoc] = useState<Doc>(EMPTY);
  const [sync, setSync] = useState<Sync>('loading');
  const [error, setError] = useState('');
  const latest = useRef(doc);
  const timer = useRef<number | undefined>(undefined);
  const busy = useRef(false);
  const dirty = useRef(false);
  const failed = useRef(false); // the last save was refused: the screen and the server differ

  const reload = useCallback(async () => {
    setSync('loading');
    const r = await fetchDoc();
    setError(r.error ?? '');
    if (!r.reachable) return setSync('offline');
    if (!r.data) return setSync('empty');
    latest.current = r.data;
    dirty.current = false;
    failed.current = false;
    setDoc(r.data);
    setSync('synced');
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const flush = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    while (dirty.current) {
      dirty.current = false;
      setSync('saving');
      const res = await pushDoc(latest.current);
      if (!res.ok) {
        failed.current = true;
        dirty.current = false; // do not retry by itself: a conflict needs a reload, anything else needs the user
        setError(res.message);
        setSync(res.conflict ? 'conflict' : 'error');
        busy.current = false;
        return;
      }
    }
    busy.current = false;
    failed.current = false;
    setError('');
    setSync('synced');
  }, []);

  const update = useCallback(
    (fn: (d: Doc) => void) => {
      const next = structuredClone(latest.current);
      fn(next);
      latest.current = next;
      setDoc(next);
      dirty.current = true;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, 500);
    },
    [flush],
  );

  const saveNow = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (dirty.current) await flush();
    while (busy.current) await new Promise((r) => setTimeout(r, 50));
    return !dirty.current && !failed.current;
  }, [flush]);

  return <C.Provider value={{ doc, sync, error, update, reload, saveNow }}>{children}</C.Provider>;
}

export const newId = (p: string) => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/** Insert at the front, or replace the item with the same id. */
export function upsert<T extends Record<string, any>>(list: T[], item: T, key: keyof T = 'id'): T[] {
  const i = list.findIndex((e) => e[key] === item[key]);
  if (i < 0) return [item, ...list];
  const c = [...list];
  c[i] = item;
  return c;
}
