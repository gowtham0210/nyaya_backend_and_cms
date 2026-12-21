import { useCallback, useEffect, useRef, useState } from 'react';
import { AnswerEditor } from '../AnswerEditor';
import { LegalFaqBulkDialog } from '../LegalFaqBulkDialog';
import {
  Category, createCategory, createFaq, deleteCategory, deleteFaq, Faq, FieldError, Failure, LIMITS, listCategories, listFaqs, publishFaq, slugify,
  unpublishFaq, updateCategory, updateFaq, validateCategory, validateFaq, validateQuestion,
} from '../legalFaq';
import { Btn, confirmDelete, Modal, PageHeader, Row, useToast } from '../ui';

// ───────────── small shared pieces ─────────────
const msgOf = (fields: FieldError[], name: string) => fields.filter((f) => f.field === name).map((f) => f.message);
const asNumber = (s: string) => (s.trim() === '' ? NaN : Number(s));

function Msgs({ list }: { list: string[] }) {
  return <>{list.map((m) => <span key={m} className="err" role="alert">{m}</span>)}</>;
}

/** A failed save, shown in the form: the message, and for a version conflict a button that loads the other admin's version. */
function FailBox({ fail, onLatest }: { fail: Failure | null; onLatest?: () => void }) {
  if (!fail) return null;
  return (
    <div className="box bad" role="alert">
      {fail.message}
      {fail.kind === 'conflict' && onLatest && <div style={{ marginTop: 10 }}><Btn small kind="tint" onClick={onLatest}>Load the latest version</Btn></div>}
    </div>
  );
}

function Loading({ what }: { what: string }) {
  return <p style={{ color: 'var(--muted)' }}>Loading {what}…</p>;
}
function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="box bad" role="alert">
      {message}
      <div style={{ marginTop: 10 }}><Btn small onClick={onRetry}>Try again</Btn></div>
    </div>
  );
}

const plainExcerpt = (s: string, n = 110) => {
  const t = s.split('**').join('').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/** New display order values after moving item [i] by [dir]: spaced 10 apart, so ties and gaps cannot confuse the order. */
export function reorder<T extends { id: string; sortOrder: number }>(items: T[], i: number, dir: -1 | 1): { id: string; sortOrder: number }[] {
  const j = i + dir;
  if (j < 0 || j >= items.length) return [];
  const next = [...items];
  [next[i], next[j]] = [next[j], next[i]];
  return next.map((it, idx) => ({ id: it.id, sortOrder: (idx + 1) * 10 })).filter((x) => items.find((o) => o.id === x.id)!.sortOrder !== x.sortOrder);
}

// ───────────── categories ─────────────
type CatForm = { name: string; slug: string; description: string; sortOrder: string; isActive: boolean };
const catForm = (c?: Category): CatForm => ({ name: c?.name ?? '', slug: c?.slug ?? '', description: c?.description ?? '', sortOrder: String(c?.sortOrder ?? 0), isActive: c?.isActive ?? true });

function CategoryModal({ category, onClose, onSaved }: { category: Category | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [base, setBase] = useState<Category | null>(category); // the version the form was opened on (replaced by "load the latest")
  const [f, setF] = useState<CatForm>(catForm(category ?? undefined));
  const [slugTouched, setSlugTouched] = useState(!!category);
  const [fail, setFail] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const input = { name: f.name, slug: f.slug, description: f.description, sortOrder: asNumber(f.sortOrder) };
  const local = tried ? validateCategory(input) : [];
  const fields = [...local, ...(fail?.fields ?? [])];
  const set = (p: Partial<CatForm>) => { setF((x) => ({ ...x, ...p })); setFail(null); };

  const save = async () => {
    setTried(true);
    if (validateCategory(input).length) return;
    setBusy(true);
    const body = { name: f.name.trim(), slug: f.slug.trim(), description: f.description.trim(), sortOrder: input.sortOrder, isActive: f.isActive };
    let r;
    if (!base) r = await createCategory(body);
    else {
      const change = Object.fromEntries(Object.entries(body).filter(([k, v]) => (base as any)[k] !== v));
      if (!Object.keys(change).length) { setBusy(false); return onClose(); }
      r = await updateCategory(base, change);
    }
    setBusy(false);
    if (!r.ok) return setFail(r);
    toast(base ? 'Category saved' : 'Category created');
    onSaved();
    onClose();
  };
  const latest = () => {
    const cur = fail?.current as Category | undefined;
    if (!cur) return;
    setBase(cur);
    setF(catForm(cur));
    setFail(null);
  };

  return (
    <Modal title={base ? 'Edit category' : 'New category'} onClose={onClose} onSave={save} saveLabel={busy ? 'Saving…' : 'Save'} saveDisabled={busy}>
      <label className="f">Name *
        <input value={f.name} maxLength={LIMITS.name.max + 20} onChange={(e) => set({ name: e.target.value, ...(slugTouched ? {} : { slug: slugify(e.target.value) }) })} autoFocus />
        <Msgs list={msgOf(fields, 'name')} />
      </label>
      <label className="f">Slug * <span style={{ fontWeight: 400 }}>(lower-case letters, digits and hyphens; used in links)</span>
        <input value={f.slug} onChange={(e) => { setSlugTouched(true); set({ slug: e.target.value }); }} />
        <Msgs list={msgOf(fields, 'slug')} />
      </label>
      <label className="f">Description
        <textarea value={f.description} onChange={(e) => set({ description: e.target.value })} />
        <Msgs list={msgOf(fields, 'description')} />
      </label>
      <div className="grid2">
        <label className="f">Display order <span style={{ fontWeight: 400 }}>(smaller shows first)</span>
          <input type="number" min={0} step={1} value={f.sortOrder} onChange={(e) => set({ sortOrder: e.target.value })} />
          <Msgs list={msgOf(fields, 'sortOrder')} />
        </label>
        <label className="chk" style={{ alignSelf: 'end', paddingBottom: 10 }}>
          <input type="checkbox" checked={f.isActive} onChange={(e) => set({ isActive: e.target.checked })} /> Active (visible to learners)
        </label>
      </div>
      {!f.isActive && <div className="box warn">An inactive category and all its FAQs are hidden from learners.</div>}
      <FailBox fail={fail} onLatest={latest} />
    </Modal>
  );
}

export function LegalFaqCategoriesScreen() {
  const toast = useToast();
  const [cats, setCats] = useState<Category[] | undefined>(undefined);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Category | 'new' | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError('');
    const r = await listCategories();
    if (!r.ok) { setError(r.message); setCats((c) => c ?? []); return; }
    setCats(r.data);
  }, []);
  useEffect(() => { load(); }, [load]);

  const fail = (r: Failure) => { toast(r.message); if (r.kind === 'conflict' || r.kind === 'not_found') load(); };

  const toggle = async (c: Category) => {
    if (c.isActive && !window.confirm(`Make "${c.name}" inactive? Learners will no longer see this category or its ${c.publishedCount ?? 0} published FAQ${c.publishedCount === 1 ? '' : 's'}.`)) return;
    setBusy(true);
    const r = await updateCategory(c, { isActive: !c.isActive });
    setBusy(false);
    if (!r.ok) return fail(r);
    setCats((l) => l?.map((x) => (x.id === c.id ? { ...x, ...r.data, faqCount: x.faqCount, publishedCount: x.publishedCount } : x)));
    toast(r.data.isActive ? 'Category is active' : 'Category is hidden from learners');
  };
  const remove = async (c: Category) => {
    if (!confirmDelete(`the category "${c.name}"`)) return;
    setBusy(true);
    const r = await deleteCategory(c);
    setBusy(false);
    if (!r.ok) return fail(r);
    setCats((l) => l?.filter((x) => x.id !== c.id));
    toast('Category deleted');
  };
  const move = async (i: number, dir: -1 | 1) => {
    if (!cats) return;
    const changes = reorder(cats, i, dir);
    setBusy(true);
    for (const ch of changes) {
      const c = cats.find((x) => x.id === ch.id)!;
      const r = await updateCategory(c, { sortOrder: ch.sortOrder });
      if (!r.ok) { setBusy(false); fail(r); return load(); }
    }
    setBusy(false);
    await load();
  };

  return (
    <div>
      <PageHeader
        title="Legal FAQ categories"
        subtitle="Groups of Legal FAQs. An inactive category, with all its FAQs, is hidden from the app."
        actions={<><Btn kind="tint" onClick={load} disabled={busy}>Refresh</Btn><Btn onClick={() => setEditing('new')}>New category</Btn></>}
      />
      {cats === undefined && <Loading what="categories" />}
      {error && <LoadError message={error} onRetry={load} />}
      {cats && !error && cats.length === 0 && <p style={{ color: 'var(--muted)' }}>No categories yet. Create the first one.</p>}
      {cats?.map((c, i) => (
        <Row
          key={c.id}
          title={c.name}
          badges={<><span className={`pill ${c.isActive ? 'on' : ''}`}>{c.isActive ? 'Active' : 'Inactive'}</span><span className="pill">Order {c.sortOrder}</span></>}
          subtitle={`${c.slug} · ${c.publishedCount ?? 0} published of ${c.faqCount ?? 0} FAQ${c.faqCount === 1 ? '' : 's'}${c.description ? ` · ${c.description}` : ''}`}
          extra={
            <>
              <Btn small kind="outline" disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label={`Move ${c.name} up`} title="Move up">↑</Btn>
              <Btn small kind="outline" disabled={busy || i === cats.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${c.name} down`} title="Move down">↓</Btn>
              <Btn small kind="outline" disabled={busy} onClick={() => toggle(c)}>{c.isActive ? 'Deactivate' : 'Activate'}</Btn>
            </>
          }
          onEdit={() => setEditing(c)}
          onDelete={() => remove(c)}
        />
      ))}
      {editing && <CategoryModal category={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={load} />}
    </div>
  );
}

// ───────────── FAQs ─────────────
type FaqForm = { categoryId: string; question: string; answer: string; sortOrder: string };

function FaqModal({ faq, cats, defaultCategory, onClose, onSaved }: { faq: Faq | null; cats: Category[]; defaultCategory: string; onClose: () => void; onSaved: (created: boolean) => void }) {
  const toast = useToast();
  const open = (x: Faq | null): FaqForm => ({ categoryId: x?.categoryId ?? defaultCategory, question: x?.question ?? '', answer: x?.answer ?? '', sortOrder: String(x?.sortOrder ?? 0) });
  const [base, setBase] = useState<Faq | null>(faq);
  const [f, setF] = useState<FaqForm>(open(faq));
  const [fail, setFail] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const input = { categoryId: f.categoryId, question: f.question, answer: f.answer, sortOrder: asNumber(f.sortOrder) };
  const local = tried ? validateFaq(input) : [];
  const fields = [...local, ...(fail?.fields ?? [])];
  const set = (p: Partial<FaqForm>) => { setF((x) => ({ ...x, ...p })); setFail(null); };

  const save = async () => {
    setTried(true);
    if (validateFaq(input).length) return;
    setBusy(true);
    const body = { categoryId: f.categoryId, question: f.question.trim(), answer: f.answer.trim(), sortOrder: input.sortOrder };
    let r;
    if (!base) r = await createFaq(body);
    else {
      const change = Object.fromEntries(Object.entries(body).filter(([k, v]) => (base as any)[k] !== v));
      if (!Object.keys(change).length) { setBusy(false); return onClose(); }
      r = await updateFaq(base, change);
    }
    setBusy(false);
    if (!r.ok) return setFail(r);
    toast(base ? (base.status === 'published' ? 'Saved. Learners see the change now.' : 'FAQ saved') : 'Saved as a draft. Publish it when it is ready.');
    onSaved(!base);
    onClose();
  };
  const latest = () => {
    const cur = fail?.current as Faq | undefined;
    if (!cur) return;
    setBase({ ...cur, categoryName: base?.categoryName ?? '' });
    setF(open(cur as Faq));
    setFail(null);
  };
  const questionNow = validateQuestion(f.question).length === 0;

  return (
    <Modal title={base ? 'Edit FAQ' : 'New FAQ'} onClose={onClose} onSave={save} saveLabel={busy ? 'Saving…' : base ? 'Save' : 'Save as draft'} saveDisabled={busy} wide>
      {base?.status === 'published' && <div className="box warn">This FAQ is published: learners see your changes as soon as you save.</div>}
      <div className="grid2">
        <label className="f">Category *
          <select value={f.categoryId} onChange={(e) => set({ categoryId: e.target.value })}>
            <option value="">Choose a category…</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.name}{c.isActive ? '' : ' (inactive)'}</option>)}
          </select>
          <Msgs list={msgOf(fields, 'categoryId')} />
        </label>
        <label className="f">Display order <span style={{ fontWeight: 400 }}>(smaller shows first)</span>
          <input type="number" min={0} step={1} value={f.sortOrder} onChange={(e) => set({ sortOrder: e.target.value })} />
          <Msgs list={msgOf(fields, 'sortOrder')} />
        </label>
      </div>
      <label className="f">Question * <span style={{ fontWeight: 400 }}>({f.question.trim().length}/{LIMITS.question.max}; plain text)</span>
        <input value={f.question} onChange={(e) => set({ question: e.target.value })} autoFocus aria-invalid={!!f.question && !questionNow} />
        <Msgs list={[...(f.question ? validateQuestion(f.question).map((e) => e.message) : []), ...msgOf(fail?.fields ?? [], 'question')].filter((m, i, a) => a.indexOf(m) === i)} />
      </label>
      <div className="f" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span>Answer *</span>
        <AnswerEditor value={f.answer} onChange={(v) => set({ answer: v })} serverErrors={fail?.fields.filter((x) => x.field === 'answer')} />
      </div>
      <FailBox fail={fail} onLatest={latest} />
    </Modal>
  );
}

const PAGE = 50;

export function LegalFaqsScreen() {
  const toast = useToast();
  const [cats, setCats] = useState<Category[]>([]);
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState<'' | 'draft' | 'published'>('');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const [list, setList] = useState<{ items: Faq[]; total: number } | undefined>(undefined);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Faq | 'new' | null>(null);
  const [bulk, setBulk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);

  useEffect(() => { // the categories feed the filter and the form
    listCategories().then((r) => r.ok && setCats(r.data));
  }, [tick]);
  useEffect(() => { // search waits for a pause in typing
    const t = setTimeout(() => { setQ(search.trim()); setOffset(0); }, 300);
    return () => clearTimeout(t);
  }, [search]);
  useEffect(() => {
    const mine = ++seq.current; // an older, slower answer must not overwrite a newer one
    setError('');
    setList((l) => (l ? { ...l } : undefined));
    listFaqs({ q, category_id: category || undefined, status: status || undefined, limit: PAGE, offset }).then((r) => {
      if (mine !== seq.current) return;
      if (!r.ok) { setError(r.message); setList((l) => l ?? { items: [], total: 0 }); return; }
      setList({ items: r.data, total: r.meta?.total ?? r.data.length });
    });
  }, [q, category, status, offset, tick]);
  const reload = () => setTick((n) => n + 1);

  const fail = (r: Failure) => { toast(r.message); if (r.kind === 'conflict' || r.kind === 'not_found') reload(); };
  const replace = (f: Faq) => setList((l) => l && { ...l, items: l.items.map((x) => (x.id === f.id ? { ...x, ...f, categoryName: f.categoryName || x.categoryName } : x)) });

  const flip = async (f: Faq) => {
    setBusy(true);
    const r = await (f.status === 'published' ? unpublishFaq(f) : publishFaq(f));
    setBusy(false);
    if (!r.ok) return fail(r);
    replace(r.data);
    toast(r.data.status === 'published' ? 'Published: learners can see it now' : 'Unpublished: hidden from learners');
    setTick((n) => n + 1);
  };
  const remove = async (f: Faq) => {
    if (!confirmDelete('this FAQ')) return;
    setBusy(true);
    const r = await deleteFaq(f);
    setBusy(false);
    if (!r.ok) return fail(r);
    toast('FAQ deleted');
    reload();
  };
  const canReorder = !!category && !status && !q && !!list && list.total <= PAGE;
  const move = async (i: number, dir: -1 | 1) => {
    if (!list) return;
    setBusy(true);
    for (const ch of reorder(list.items, i, dir)) {
      const f = list.items.find((x) => x.id === ch.id)!;
      const r = await updateFaq(f, { sortOrder: ch.sortOrder });
      if (!r.ok) { setBusy(false); fail(r); return reload(); }
    }
    setBusy(false);
    reload();
  };

  const pill = (s: Faq['status']) => <span className={`pill ${s === 'published' ? 'on' : ''}`}>{s === 'published' ? 'Published' : 'Draft'}</span>;
  const from = list && list.total ? offset + 1 : 0;
  const to = list ? Math.min(offset + PAGE, list.total) : 0;

  return (
    <div>
      <PageHeader
        title="Legal FAQs"
        subtitle="Questions and answers for the app. A new FAQ is a draft until you publish it; only published FAQs in active categories are visible to learners."
        actions={<><Btn kind="tint" onClick={reload} disabled={busy}>Refresh</Btn><Btn kind="tint" onClick={() => setBulk(true)} disabled={busy}>Bulk upload</Btn><Btn onClick={() => setEditing('new')} disabled={!cats.length} title={cats.length ? '' : 'Create a category first'}>New FAQ</Btn></>}
      />
      <input className="search" placeholder="Search questions" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search questions" />
      <div className="filters">
        <select value={category} onChange={(e) => { setCategory(e.target.value); setOffset(0); }} aria-label="Category">
          <option value="">All categories</option>
          {cats.map((c) => <option key={c.id} value={c.id}>{c.name}{c.isActive ? '' : ' (inactive)'}</option>)}
        </select>
        {([['', 'All'], ['draft', 'Drafts'], ['published', 'Published']] as const).map(([v, label]) => (
          <button key={v} className={status === v ? 'on' : ''} onClick={() => { setStatus(v); setOffset(0); }}>{label}</button>
        ))}
      </div>
      {!cats.length && list && !error && <div className="box warn" style={{ marginBottom: 12 }}>There are no categories yet. Create a category first (Legal FAQ categories), then add FAQs to it.</div>}
      {list === undefined && <Loading what="FAQs" />}
      {error && <LoadError message={error} onRetry={reload} />}
      {list && !error && list.items.length === 0 && <p style={{ color: 'var(--muted)' }}>{q || category || status ? 'No FAQ matches these filters.' : 'No FAQs yet.'}</p>}
      {list?.items.map((f, i) => (
        <Row
          key={f.id}
          title={f.question}
          badges={pill(f.status)}
          subtitle={`${f.categoryName} · order ${f.sortOrder} · ${plainExcerpt(f.answer)}`}
          extra={
            <>
              {canReorder && (
                <>
                  <Btn small kind="outline" disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label="Move up" title="Move up">↑</Btn>
                  <Btn small kind="outline" disabled={busy || i === list.items.length - 1} onClick={() => move(i, 1)} aria-label="Move down" title="Move down">↓</Btn>
                </>
              )}
              <Btn small kind="outline" disabled={busy} onClick={() => flip(f)}>{f.status === 'published' ? 'Unpublish' : 'Publish'}</Btn>
            </>
          }
          onEdit={() => setEditing(f)}
          onDelete={() => remove(f)}
        />
      ))}
      {list && list.total > PAGE && (
        <div className="actions" style={{ alignItems: 'center', marginTop: 8 }}>
          <Btn small kind="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Previous</Btn>
          <span style={{ color: 'var(--muted)' }}>{from}–{to} of {list.total}</span>
          <Btn small kind="outline" disabled={offset + PAGE >= list.total} onClick={() => setOffset(offset + PAGE)}>Next</Btn>
        </div>
      )}
      {list && !canReorder && list.items.length > 1 && <p style={{ color: 'var(--muted)', fontSize: 13 }}>To change the order, choose one category and clear the search and status filter.</p>}
      {bulk && <LegalFaqBulkDialog categories={cats.map((c) => c.name)} onClose={() => setBulk(false)} onImported={reload} />}
      {editing && (
        <FaqModal faq={editing === 'new' ? null : editing} cats={cats} defaultCategory={category} onClose={() => setEditing(null)} onSaved={() => reload()} />
      )}
    </div>
  );
}
