import { ReactNode, useState } from 'react';
import { Doc, SUBJECTS } from '../api';
import { BulkButton } from '../BulkDialog';
import { BulkKind } from '../bulk';
import { newId, useCms } from '../store';
import { Btn, confirmDelete, Field, FormModal, PageHeader, Row, SearchList, useToast } from '../ui';

export type Cfg = {
  title: string;
  subtitle: (d: Doc) => string;
  docKey: string;
  itemName: string;
  addLabel: string;
  fields: Field[];
  blank: () => Record<string, any>;
  rowTitle: (i: any) => ReactNode;
  rowSub: (i: any) => ReactNode;
  badges?: (i: any, d: Doc) => ReactNode;
  text: (i: any) => string;
  bulk?: BulkKind;
  /** keep the array sorted by this numeric field, high to low, after saving */
  sortBy?: string;
  filters?: { label: string; test: (i: any) => boolean }[];
  validate?: (v: Record<string, any>, d: Doc) => string | null;
  extra?: (i: any, index: number) => ReactNode;
  headerExtra?: ReactNode;
};

const subjectOptions = SUBJECTS.map((s) => ({ value: s.id, label: `${s.code} · ${s.title}` }));

export function CrudScreen({ cfg }: { cfg: Cfg }) {
  const { doc, update } = useCms();
  const toast = useToast();
  const [edit, setEdit] = useState<{ index: number; value: Record<string, any> } | null>(null);
  const items: any[] = doc[cfg.docKey];

  const save = (v: Record<string, any>) => {
    const err = cfg.validate?.(v, doc);
    if (err) return toast(err);
    update((d) => {
      const arr: any[] = d[cfg.docKey];
      if (edit!.index >= 0) arr[edit!.index] = v;
      else arr.unshift(v);
      if (cfg.sortBy) arr.sort((a, b) => b[cfg.sortBy!] - a[cfg.sortBy!]);
    });
    setEdit(null);
  };

  return (
    <div>
      <PageHeader
        title={cfg.title}
        subtitle={cfg.subtitle(doc)}
        actions={
          <>
            {cfg.headerExtra}
            {cfg.bulk && <BulkButton kind={cfg.bulk} />}
            <Btn onClick={() => setEdit({ index: -1, value: cfg.blank() })}>{cfg.addLabel}</Btn>
          </>
        }
      />
      <SearchList
        items={items}
        text={cfg.text}
        filters={cfg.filters}
        render={(i, index) => (
          <Row
            key={i.id ?? index}
            badges={cfg.badges?.(i, doc)}
            title={cfg.rowTitle(i)}
            subtitle={cfg.rowSub(i)}
            extra={cfg.extra?.(i, index)}
            onEdit={() => setEdit({ index, value: structuredClone(i) })}
            onDelete={() => {
              if (confirmDelete(`this ${cfg.itemName}`)) update((d) => void d[cfg.docKey].splice(index, 1));
            }}
          />
        )}
      />
      {edit && <FormModal title={`${edit.index >= 0 ? 'Edit' : 'Add'} ${cfg.itemName}`} fields={cfg.fields} initial={edit.value} onSave={save} onClose={() => setEdit(null)} />}
    </div>
  );
}

const subj = (id: string) => SUBJECTS.find((s) => s.id === id)?.code ?? id;
const pill = (t: string) => <span className="pill">{t}</span>;
const clip = (s: string, n = 110) => (s && s.length > n ? s.slice(0, n) + '…' : s ?? '');

export const FEED_OPTIONS = [
  { value: 'highCourt', label: 'High Court' },
  { value: 'supremeCourt', label: 'Supreme Court' },
  { value: 'news', label: 'Legal news' },
  { value: 'article', label: 'Article' },
  { value: 'bill', label: 'Law & policy' },
];

export const flashcards: Cfg = {
  title: 'Flashcards',
  subtitle: (d) => `${d.flashcards.length} cards for quick revision.`,
  docKey: 'flashcards',
  itemName: 'flashcard',
  addLabel: 'Add flashcard',
  bulk: 'flashcards',
  fields: [
    { key: 'subjectId', label: 'Subject', type: 'select', options: subjectOptions },
    { key: 'front', label: 'Front (question)', type: 'area', required: true },
    { key: 'back', label: 'Back (answer)', type: 'area', required: true },
    { key: 'ref', label: 'Reference' },
  ],
  blank: () => ({ id: newId('fc'), subjectId: SUBJECTS[0].id, front: '', back: '', ref: '' }),
  rowTitle: (f) => f.front,
  rowSub: (f) => clip(f.back),
  badges: (f) => pill(subj(f.subjectId)),
  text: (f) => `${f.front} ${f.back} ${f.ref}`,
  filters: SUBJECTS.map((s) => ({ label: s.code, test: (f: any) => f.subjectId === s.id })),
};

export const tips: Cfg = {
  title: 'Daily legal tips',
  subtitle: (d) => `${d.tips.length} "Know your rights" tips shown on Home.`,
  docKey: 'tips',
  itemName: 'tip',
  addLabel: 'Add tip',
  bulk: 'tips',
  fields: [
    { key: 'title', label: 'Title', required: true },
    { key: 'body', label: 'Text', type: 'area', required: true },
    { key: 'ref', label: 'Reference', half: true },
    { key: 'category', label: 'Category', half: true },
    { key: 'date', label: 'Date shown (e.g. Today)', half: true },
    { key: 'example', label: 'Example', type: 'area' },
  ],
  blank: () => ({ id: newId('tip'), title: '', body: '', ref: '', category: '', date: 'Today', example: '' }),
  rowTitle: (t) => t.title,
  rowSub: (t) => clip(t.body),
  badges: (t) => (t.category ? pill(t.category) : null),
  text: (t) => `${t.title} ${t.body} ${t.ref} ${t.category}`,
};

export const oldNew: Cfg = {
  title: 'Old → New law',
  subtitle: (d) => `${d.oldNew.length} IPC → BNS section mappings behind the "Old → New law" drill.`,
  docKey: 'oldNew',
  itemName: 'mapping',
  addLabel: 'Add mapping',
  bulk: 'oldNew',
  fields: [
    { key: 'oldRef', label: 'Old reference (e.g. IPC 302)', half: true, required: true },
    { key: 'newRef', label: 'New reference (e.g. BNS 103)', half: true, required: true },
    { key: 'topic', label: 'Topic' },
    { key: 'change', label: 'What changed', type: 'area' },
  ],
  blank: () => ({ oldRef: '', newRef: '', topic: '', change: '' }),
  rowTitle: (o) => `${o.oldRef} → ${o.newRef}`,
  rowSub: (o) => `${o.topic} · ${clip(o.change, 90)}`,
  text: (o) => `${o.oldRef} ${o.newRef} ${o.topic} ${o.change}`,
};

export const dailyQuizzes: Cfg = {
  title: 'Daily quiz',
  subtitle: () => 'Powers the "Today\'s daily quiz" card on Home. Schedule one per date; the everyday default (no date) fills the other days.',
  docKey: 'dailyQuizzes',
  itemName: 'daily quiz',
  addLabel: 'Schedule quiz',
  bulk: 'dailyQuizzes',
  fields: [
    { key: 'date', label: 'Date (yyyy-mm-dd, blank = everyday default)', half: true },
    { key: 'title', label: 'Title shown on Home', half: true, required: true },
    { key: 'chip', label: 'Label above the questions' },
    { key: 'questionIds', label: 'Question IDs (comma separated)', type: 'list', required: true },
    { key: 'minutes', label: 'Minutes', type: 'number', half: true },
    { key: 'xp', label: 'XP', type: 'number', half: true },
  ],
  blank: () => ({ id: newId('dq'), date: '', title: '', chip: '', questionIds: [], minutes: 4, xp: 50 }),
  validate: (v, d) => {
    if (v.date && !/^\d{4}-\d{2}-\d{2}$/.test(v.date)) return 'Date must look like 2026-12-25';
    const have = new Set(d.questions.map((q: any) => q.id));
    const missing = (v.questionIds as string[]).filter((i) => !have.has(i));
    return missing.length ? `Unknown question id: ${missing.join(', ')}` : null;
  },
  rowTitle: (q) => q.title,
  rowSub: (q) => `${q.questionIds.length} questions · ${q.minutes} min · ${q.xp} XP`,
  badges: (q) => pill(q.date || 'Everyday default'),
  text: (q) => `${q.title} ${q.date} ${q.chip}`,
};

export const updates: Cfg = {
  title: 'Updates',
  subtitle: () => 'High Court and Supreme Court updates, legal news, articles and law & policy. Items with a court appear in "Latest High Court updates" on Home.',
  docKey: 'feed',
  itemName: 'update',
  addLabel: 'Add update',
  bulk: 'updates',
  fields: [
    { key: 'kind', label: 'Type', type: 'select', options: FEED_OPTIONS, half: true },
    { key: 'court', label: 'Court (for court updates)', half: true },
    { key: 'title', label: 'Headline', required: true },
    { key: 'summary', label: 'Summary', type: 'area', required: true },
    { key: 'body', label: 'Full text (blank line between paragraphs)', type: 'paras' },
    { key: 'date', label: 'Date shown', half: true },
    { key: 'readMin', label: 'Read time (min)', type: 'number', half: true },
    { key: 'source', label: 'Source', half: true },
    { key: 'tags', label: 'Tags (comma separated)', type: 'list', half: true },
    { key: 'takeaway', label: 'Key takeaway', type: 'area' },
  ],
  blank: () => ({ id: newId('feed'), kind: 'highCourt', title: '', summary: '', body: [], date: '', readMin: 3, source: '', court: '', tags: [], takeaway: '' }),
  rowTitle: (f) => f.title,
  rowSub: (f) => `${f.court ? f.court + ' · ' : ''}${f.date} · ${clip(f.summary, 80)}`,
  badges: (f) => pill(FEED_OPTIONS.find((o) => o.value === f.kind)?.label ?? f.kind),
  text: (f) => `${f.title} ${f.summary} ${f.court} ${(f.tags ?? []).join(' ')}`,
  filters: FEED_OPTIONS.map((o) => ({ label: o.label, test: (f: any) => f.kind === o.value })),
};

export const opponents: Cfg = {
  title: 'Battle opponents',
  subtitle: () => 'Rivals shown in the Arena "1v1 battle". Matchmaking picks one at random, so keep at least one.',
  docKey: 'opponents',
  itemName: 'opponent',
  addLabel: 'Add opponent',
  bulk: 'opponents',
  fields: [
    { key: 'name', label: 'Name', required: true, half: true },
    { key: 'city', label: 'City', half: true },
    { key: 'xp', label: 'XP', type: 'number', half: true },
    { key: 'won', label: 'Won', type: 'number', half: true },
    { key: 'lost', label: 'Lost', type: 'number', half: true },
  ],
  blank: () => ({ name: '', city: '', xp: 0, won: 0, lost: 0 }),
  rowTitle: (o) => o.name,
  rowSub: (o) => `${o.city} · ${o.xp} XP · ${o.won}W ${o.lost}L`,
  text: (o) => `${o.name} ${o.city}`,
};

export const league: Cfg = {
  title: 'Weekly league',
  subtitle: () => 'Other learners on the Arena leaderboard. The learner is slotted in by their own XP, so they are not listed here.',
  docKey: 'league',
  itemName: 'player',
  addLabel: 'Add player',
  bulk: 'league',
  sortBy: 'xp',
  fields: [
    { key: 'name', label: 'Name', required: true, half: true },
    { key: 'city', label: 'City', half: true },
    { key: 'xp', label: 'Weekly XP', type: 'number', half: true },
  ],
  blank: () => ({ name: '', city: '', xp: 0 }),
  rowTitle: (e) => e.name,
  rowSub: (e) => `${e.city} · ${e.xp} XP`,
  text: (e) => `${e.name} ${e.city}`,
};
