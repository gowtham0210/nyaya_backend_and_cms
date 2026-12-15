import { createContext, ReactNode, useContext, useEffect, useState } from 'react';

// ───────────── toast ─────────────
const ToastCtx = createContext<(m: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastHost({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState('');
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(''), 3200);
    return () => clearTimeout(t);
  }, [msg]);
  return (
    <ToastCtx.Provider value={setMsg}>
      {children}
      {msg && <div className="toast">{msg}</div>}
    </ToastCtx.Provider>
  );
}

// ───────────── basics ─────────────
export function Btn({ kind, small, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'tint' | 'outline' | 'danger'; small?: boolean }) {
  return <button {...p} className={`btn ${kind ?? ''} ${small ? 'small' : ''} ${p.className ?? ''}`} />;
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="head">
      <div className="grow">
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      <div className="actions">{actions}</div>
    </div>
  );
}

export function Modal({ title, onClose, onSave, saveLabel = 'Save', saveDisabled, children, wide }: { title: string; onClose: () => void; onSave?: () => void; saveLabel?: string; saveDisabled?: boolean; children: ReactNode; wide?: boolean }) {
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={wide ? { maxWidth: 860 } : undefined}>
        <h2>{title}</h2>
        <div className="mb">{children}</div>
        <div className="mf">
          <Btn kind="outline" onClick={onClose}>
            {onSave ? 'Cancel' : 'Close'}
          </Btn>
          {onSave && <Btn onClick={onSave} disabled={saveDisabled}>{saveLabel}</Btn>}
        </div>
      </div>
    </div>
  );
}

export function confirmDelete(what: string): boolean {
  return window.confirm(`Delete ${what}? This cannot be undone.`);
}

export function Row({ title, subtitle, badges, onEdit, onDelete, onClick, extra }: { title: ReactNode; subtitle?: ReactNode; badges?: ReactNode; onEdit?: () => void; onDelete?: () => void; onClick?: () => void; extra?: ReactNode }) {
  return (
    <div className="row" style={onClick ? { cursor: 'pointer' } : undefined} onClick={onClick}>
      <div className="body">
        {badges && <div style={{ marginBottom: 4 }}>{badges}</div>}
        <div className="t">{title}</div>
        {subtitle && <div className="s">{subtitle}</div>}
      </div>
      <div className="actions" onClick={(e) => e.stopPropagation()}>
        {extra}
        {onEdit && (
          <Btn small kind="tint" onClick={onEdit}>
            Edit
          </Btn>
        )}
        {onDelete && (
          <Btn small kind="outline" onClick={onDelete}>
            Delete
          </Btn>
        )}
      </div>
    </div>
  );
}

/** Search box + optional filter pills over a list; renders at most [limit] rows. */
export function SearchList<T>({ items, text, filters, render, limit = 100, hint = 'Search' }: { items: T[]; text: (i: T) => string; filters?: { label: string; test: (i: T) => boolean }[]; render: (i: T, index: number) => ReactNode; limit?: number; hint?: string }) {
  const [q, setQ] = useState('');
  const [f, setF] = useState(-1);
  const needle = q.trim().toLowerCase();
  const shown = items.filter((i) => (f < 0 || filters![f].test(i)) && (!needle || text(i).toLowerCase().includes(needle)));
  return (
    <div>
      <input className="search" placeholder={hint} value={q} onChange={(e) => setQ(e.target.value)} />
      {filters && (
        <div className="filters">
          <button className={f < 0 ? 'on' : ''} onClick={() => setF(-1)}>
            All
          </button>
          {filters.map((x, i) => (
            <button key={x.label} className={f === i ? 'on' : ''} onClick={() => setF(i)}>
              {x.label}
            </button>
          ))}
        </div>
      )}
      {shown.slice(0, limit).map((i) => render(i, items.indexOf(i)))}
      {shown.length > limit && <p style={{ color: 'var(--muted)' }}>Showing {limit} of {shown.length}. Refine the search to see more.</p>}
      {shown.length === 0 && <p style={{ color: 'var(--muted)' }}>Nothing found.</p>}
    </div>
  );
}

// ───────────── generic form ─────────────
export type Field = {
  key: string;
  label: string;
  type?: 'text' | 'area' | 'number' | 'select' | 'bool' | 'list' | 'paras' | 'lines';
  options?: { value: string; label: string }[];
  required?: boolean;
  half?: boolean;
  hint?: string;
};

const toText = (v: any, f: Field): string => {
  if (v == null) return '';
  if (f.type === 'list') return (v as string[]).join(', ');
  if (f.type === 'lines') return (v as string[]).join('\n');
  if (f.type === 'paras') return (v as string[]).join('\n\n');
  return String(v);
};

function fromText(t: string, f: Field): any {
  if (f.type === 'number') return t.trim() === '' ? 0 : Number(t);
  if (f.type === 'list') return t.split(',').map((s) => s.trim()).filter(Boolean);
  if (f.type === 'lines') return t.split('\n').map((s) => s.trim()).filter(Boolean);
  if (f.type === 'paras') return t.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);
  return t.trim();
}

export function FieldInput({ f, value, onChange }: { f: Field; value: any; onChange: (v: any) => void }) {
  if (f.type === 'bool') {
    return (
      <label className="chk">
        <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} /> {f.label}
      </label>
    );
  }
  return (
    <label className="f" style={f.half ? undefined : { gridColumn: '1 / -1' }}>
      {f.label}
      {f.required ? ' *' : ''}
      {f.type === 'select' ? (
        <select value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
          {f.options!.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : f.type === 'area' || f.type === 'paras' || f.type === 'lines' ? (
        <RawText f={f} value={value} onChange={onChange} />
      ) : f.type === 'list' ? (
        <RawText f={f} value={value} onChange={onChange} single />
      ) : (
        <input type={f.type === 'number' ? 'number' : 'text'} {...(f.type === 'number' ? { value: value ?? 0, onChange: (e) => onChange(fromText(e.target.value, f)) } : { value: value ?? '', onChange: (e) => onChange(e.target.value) })} />
      )}
      {f.hint && <span style={{ fontWeight: 400 }}>{f.hint}</span>}
    </label>
  );
}

function RawText({ f, value, onChange, single }: { f: Field; value: any; onChange: (v: any) => void; single?: boolean }) {
  const structured = f.type === 'list' || f.type === 'paras' || f.type === 'lines';
  const [raw, setRaw] = useState(toText(value, f));
  const set = (t: string) => {
    setRaw(t);
    onChange(structured ? fromText(t, f) : t);
  };
  return single ? <input value={raw} onChange={(e) => set(e.target.value)} /> : <textarea value={raw} onChange={(e) => set(e.target.value)} />;
}

export function FormModal({ title, fields, initial, onSave, onClose, extra }: { title: string; fields: Field[]; initial: Record<string, any>; onSave: (v: Record<string, any>) => void; onClose: () => void; extra?: ReactNode }) {
  const [v, setV] = useState<Record<string, any>>(initial);
  const toast = useToast();
  const save = () => {
    const missing = fields.filter((f) => f.required && (v[f.key] == null || String(v[f.key]).trim() === '' || (Array.isArray(v[f.key]) && !v[f.key].length)));
    if (missing.length) return toast(`${missing[0].label} is required`);
    onSave(v);
  };
  return (
    <Modal title={title} onClose={onClose} onSave={save}>
      <div className="grid2">
        {fields.map((f) => (
          <FieldInput key={f.key} f={f} value={v[f.key]} onChange={(x) => setV((p) => ({ ...p, [f.key]: x }))} />
        ))}
      </div>
      {extra}
    </Modal>
  );
}

export function download(bytes: ArrayBuffer | Uint8Array | string, name: string, mime = 'application/octet-stream') {
  const blob = new Blob([bytes as BlobPart], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
