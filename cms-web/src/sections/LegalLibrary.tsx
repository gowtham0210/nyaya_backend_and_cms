import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import {
  ActRow, approvable, blockers, getSummary, JudgmentRow, Kind, KINDS, listRows, notes, OldNewRow, reviewRows, Row, SectionVersionRow, Status, Summary,
} from '../legalLibrary';
import { Btn, PageHeader, useToast } from '../ui';

const PAGE = 50;
const dateOf = (s: string | null) => (s ? s.slice(0, 10) : '');

function StatusDot({ s }: { s: Status }) {
  return (
    <span className="pill" style={s === 'approved' ? { background: '#2bc48a22', color: '#1a8f63' } : { background: '#ffc83d33', color: '#8a6200' }}>
      {s === 'approved' ? 'Approved' : 'Needs review'}
    </span>
  );
}

/** What a row looks like for its kind: [badge line, title, detail line, optional long text]. */
function describe(kind: Kind, r: Row): { title: ReactNode; detail: ReactNode; text?: string } {
  if (kind === 'acts') {
    const a = r as ActRow;
    return {
      title: `${a.code} · ${a.title}`,
      detail: `${a.year ?? 'year unknown'}${a.state ? ` · ${a.state}` : ''} · ${a.sectionCount} section${a.sectionCount === 1 ? '' : 's'} · ${a.approvedVersionCount}/${a.versionCount} section text${a.versionCount === 1 ? '' : 's'} approved${a.replacedByCode ? ` · replaced by ${a.replacedByCode}` : ''}`,
    };
  }
  if (kind === 'section-versions') {
    const v = r as SectionVersionRow;
    return { title: `${v.actCode} Section ${v.number}${v.heading ? ` · ${v.heading}` : ''}`, detail: `Version ${v.version} · ${v.status.replace('_', ' ')} · valid from ${dateOf(v.validFrom)}${v.validTo ? ` to ${dateOf(v.validTo)}` : ''} · ${v.textLength} characters`, text: v.textExcerpt + (v.textLength > v.textExcerpt.length ? '…' : '') };
  }
  if (kind === 'old-new') {
    const o = r as OldNewRow;
    return { title: `${o.oldAct} ${o.oldSection}  →  ${o.newAct ? `${o.newAct} ${o.newSection}` : 'omitted'}`, detail: `${o.relation}${o.changeNote ? ` · ${o.changeNote}` : ''}` };
  }
  const j = r as JudgmentRow;
  return { title: j.caseName, detail: `${j.court}${j.decidedOn ? ` · ${dateOf(j.decidedOn)}` : ''} · ${j.citations.length ? j.citations.join('  |  ') : 'no citation'} · ${j.paragraphCount} paragraph${j.paragraphCount === 1 ? '' : 's'}${j.status !== 'good_law' ? ` · ${j.status.replace('_', ' ')}` : ''}` };
}

export function LegalLibraryScreen() {
  const toast = useToast();
  const [kind, setKind] = useState<Kind>('old-new');
  const [status, setStatus] = useState<Status | ''>('draft');
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<Row[] | undefined>(undefined);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const seq = useRef(0); // the newest request wins; an older answer arriving late is dropped

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setError('');
    const [s, r] = await Promise.all([getSummary(), listRows(kind, { status: status || undefined, q, limit: PAGE, offset })]);
    if (mine !== seq.current) return;
    if (s.ok) setSummary(s.data);
    if (!r.ok) { setError(r.message); setRows((x) => x ?? []); return; }
    setRows(r.data);
    setTotal(r.meta?.total ?? r.data.length);
    setSelected(new Set());
  }, [kind, status, q, offset]);
  useEffect(() => { const t = setTimeout(load, q ? 250 : 0); return () => clearTimeout(t); }, [load, q]);

  const change = (f: () => void) => { f(); setOffset(0); setRows(undefined); };
  const help = KINDS.find((k) => k.kind === kind)!.help;

  const run = async (action: 'approve' | 'unapprove', targets: Row[]) => {
    if (!targets.length || busy) return;
    if (action === 'approve' && !window.confirm(`Approve ${targets.length} ${targets.length === 1 ? 'row' : 'rows'}? They will be served to Ask Senior as correct. ${kind === 'section-versions' ? 'Have you checked the text against the official source?' : ''}`.trim())) return;
    if (action === 'unapprove' && !window.confirm(`Take ${targets.length} ${targets.length === 1 ? 'row' : 'rows'} back to "needs review"? Senior stops using ${targets.length === 1 ? 'it' : 'them'} at once.`)) return;
    setBusy(true);
    const r = await reviewRows(kind, action, targets);
    setBusy(false);
    if (!r.ok) { setError(r.message); return; }
    toast(`${r.data.length} ${r.data.length === 1 ? 'row' : 'rows'} ${action === 'approve' ? 'approved' : 'sent back for review'}`);
    await load();
  };

  const drafts = (rows ?? []).filter((r) => r.reviewStatus === 'draft');
  const ready = approvable(kind, rows ?? []);
  const picked = (rows ?? []).filter((r) => selected.has(r.id));
  const pickedReady = approvable(kind, picked);
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  return (
    <>
      <PageHeader title="Legal library review" subtitle="Imported law content starts as a draft. Ask Senior only uses what you approve here, so check each row against the official source." />
      <div style={{ marginBottom: 14 }}>
        {KINDS.map((k) => (
          <button key={k.kind} className={`pill ${kind === k.kind ? 'on' : ''}`} style={{ border: 0, cursor: 'pointer' }} onClick={() => change(() => setKind(k.kind))}>
            {k.label}{summary ? ` · ${summary[k.kind].draft} to review` : ''}
          </button>
        ))}
      </div>
      <p style={{ color: 'var(--muted)', maxWidth: 760, marginTop: 0 }}>{help}</p>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
        <input style={{ flex: 1, minWidth: 220 }} placeholder="Search" value={q} onChange={(e) => change(() => setQ(e.target.value))} aria-label="Search" />
        <select value={status} onChange={(e) => change(() => setStatus(e.target.value as Status | ''))} aria-label="Status">
          <option value="draft">Needs review</option>
          <option value="approved">Approved</option>
          <option value="">All</option>
        </select>
        <Btn small kind="tint" disabled={busy || !pickedReady.length} onClick={() => run('approve', pickedReady)}>Approve selected ({pickedReady.length})</Btn>
        <Btn small kind="outline" disabled={busy || !ready.length || ready.length !== drafts.length} title={ready.length !== drafts.length ? 'Some rows on this page cannot be approved yet' : undefined} onClick={() => run('approve', ready)}>Approve all on this page ({ready.length})</Btn>
      </div>

      {error && <div className="box bad" role="alert" style={{ marginBottom: 14 }}>{error}<div style={{ marginTop: 10 }}><Btn small onClick={load}>Reload the list</Btn></div></div>}
      {rows === undefined && !error && <p style={{ color: 'var(--muted)' }}>Loading…</p>}
      {rows && !rows.length && !error && <div className="box ok">{status === 'draft' && !q ? 'Nothing waiting for review in this list. 🎉' : 'No rows match.'}</div>}

      {rows?.map((r) => {
        const d = describe(kind, r);
        const block = blockers(kind, r);
        const note = notes(kind, r);
        return (
          <div className="row" key={r.id} style={{ alignItems: 'flex-start' }}>
            <input type="checkbox" aria-label="Select" checked={selected.has(r.id)} onChange={() => toggle(r.id)} style={{ marginTop: 6 }} />
            <div className="body">
              <div style={{ marginBottom: 4 }}><StatusDot s={r.reviewStatus} />{r.reviewedAt && <span style={{ color: 'var(--muted)', fontSize: 12 }}>reviewed {dateOf(r.reviewedAt)}</span>}</div>
              <div className="t" style={{ whiteSpace: 'normal' }}>{d.title}</div>
              <div className="s" style={{ whiteSpace: 'normal' }}>{d.detail}</div>
              {d.text && <blockquote style={{ margin: '8px 0 0', padding: '8px 12px', borderLeft: '3px solid var(--border)', fontFamily: 'Georgia, serif', whiteSpace: 'pre-wrap' }}>{d.text}</blockquote>}
              {block.map((b) => <div key={b} className="err" role="alert">{b}</div>)}
              {note.map((n) => <div key={n} className="s" style={{ whiteSpace: 'normal', color: '#8a6200' }}>⚠ {n}</div>)}
            </div>
            <div className="actions">
              {r.reviewStatus === 'draft'
                ? <Btn small kind="tint" disabled={busy || block.length > 0} onClick={() => run('approve', [r])}>Approve</Btn>
                : <Btn small kind="outline" disabled={busy} onClick={() => run('unapprove', [r])}>Un-approve</Btn>}
            </div>
          </div>
        );
      })}

      {rows && total > PAGE && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 10 }}>
          <Btn small kind="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Previous</Btn>
          <span style={{ color: 'var(--muted)' }}>{offset + 1}–{Math.min(offset + PAGE, total)} of {total}</span>
          <Btn small kind="outline" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>Next</Btn>
        </div>
      )}
    </>
  );
}
