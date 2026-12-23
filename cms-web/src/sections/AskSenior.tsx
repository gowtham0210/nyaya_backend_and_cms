import { useCallback, useEffect, useState } from 'react';
import { changes, getService, listReports, REASONS, Report, ReportStatus, resolveReport, Service, status, updateService } from '../askSenior';
import { Btn, PageHeader, useToast } from '../ui';

const PAGE = 25;

function Settings() {
  const toast = useToast();
  const [s, setS] = useState<Service | null>(null);
  const [form, setForm] = useState({ dailyCapUsd: '', freeDailyQuestions: '', retentionDays: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await getService();
    if (!r.ok) { setError(r.message); return; }
    setError('');
    setS(r.data);
    setForm({ dailyCapUsd: String(r.data.dailyCapUsd), freeDailyQuestions: String(r.data.freeDailyQuestions), retentionDays: String(r.data.retentionDays) });
  }, []);
  useEffect(() => { load(); }, [load]);

  const apply = async (patch: Parameters<typeof updateService>[0], ok: string) => {
    setBusy(true);
    const r = await updateService(patch);
    setBusy(false);
    if (!r.ok) { setError(r.message); return; }
    setError('');
    toast(ok);
    await load();
  };

  const flip = () => {
    if (!s) return;
    const msg = s.enabled ? 'Switch Ask Senior OFF? Learners will see "not available yet" straight away.' : 'Switch Ask Senior ON? Learners can then ask questions, and each question costs money (up to the daily cap).';
    if (window.confirm(msg)) apply({ enabled: !s.enabled }, s.enabled ? 'Ask Senior is off' : 'Ask Senior is on');
  };
  const save = () => {
    if (!s) return;
    const c = changes(s, form);
    if (c === 'invalid') { setError('Enter a cap of 0 or more, whole numbers for questions, and at least 1 day of history.'); return; }
    if (!c) { toast('Nothing changed'); return; }
    apply(c, 'Settings saved');
  };

  const st = s ? status(s) : null;
  const field = (label: string, key: keyof typeof form, help: string) => (
    <label className="f" style={{ marginBottom: 10 }}>
      <span>{label}</span>
      <input inputMode="decimal" value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
      <small style={{ color: 'var(--muted)' }}>{help}</small>
    </label>
  );
  return (
    <div style={{ marginBottom: 26 }}>
      {error && <div className="box bad" role="alert" style={{ marginBottom: 12 }}>{error}</div>}
      {!s && !error && <p style={{ color: 'var(--muted)' }}>Loading…</p>}
      {s && st && (
        <>
          <div className={`box ${st.tone === 'ok' ? 'ok' : st.tone === 'warn' ? 'bad' : ''}`} style={{ marginBottom: 12 }}>{st.text}</div>
          <Btn kind={s.enabled ? 'danger' : undefined} disabled={busy} onClick={flip}>{s.enabled ? 'Switch OFF' : 'Switch ON'}</Btn>
          <div style={{ maxWidth: 420, marginTop: 18 }}>
            {field('Daily spending cap (USD)', 'dailyCapUsd', 'When today\'s cost reaches this, Ask Senior stops until midnight IST. Required above 0 to switch on with a real model.')}
            {field('Free questions per learner per day', 'freeDailyQuestions', 'Pro learners are unlimited.')}
            {field('Keep conversations for (days)', 'retentionDays', 'Older conversations are deleted automatically.')}
            <Btn disabled={busy} onClick={save}>Save settings</Btn>
          </div>
        </>
      )}
    </div>
  );
}

function Reports() {
  const toast = useToast();
  const [filter, setFilter] = useState<ReportStatus | ''>('open');
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<Report[] | undefined>(undefined);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await listReports(filter, PAGE, offset);
    if (!r.ok) { setError(r.message); setRows((x) => x ?? []); return; }
    setError('');
    setRows(r.data);
    setTotal(r.total ?? r.data.length);
  }, [filter, offset]);
  useEffect(() => { load(); }, [load]);

  const resolve = async (r: Report, to: 'fixed' | 'rejected', addToTestSet: boolean) => {
    if (busy) return;
    setBusy(true);
    const out = await resolveReport(r.id, to, addToTestSet);
    setBusy(false);
    if (!out.ok) { setError(out.message); return; }
    toast(to === 'fixed' ? 'Marked as fixed' : 'Report rejected');
    await load();
  };

  return (
    <>
      <h2 style={{ marginTop: 0 }}>Reported answers</h2>
      <div className="filters" style={{ marginBottom: 12 }}>
        {(['open', 'fixed', 'rejected', ''] as const).map((f) => (
          <button key={f || 'all'} className={`pill ${filter === f ? 'on' : ''}`} style={{ border: 0, cursor: 'pointer' }} onClick={() => { setFilter(f); setOffset(0); setRows(undefined); }}>
            {f === '' ? 'All' : f[0].toUpperCase() + f.slice(1)}
          </button>
        ))}
      </div>
      {error && <div className="box bad" role="alert" style={{ marginBottom: 12 }}>{error}<div style={{ marginTop: 10 }}><Btn small onClick={load}>Reload</Btn></div></div>}
      {rows === undefined && !error && <p style={{ color: 'var(--muted)' }}>Loading…</p>}
      {rows && !rows.length && !error && <div className="box ok">{filter === 'open' ? 'No open reports.' : 'No reports here.'}</div>}
      {rows?.map((r) => (
        <div className="row" key={r.id} style={{ alignItems: 'flex-start' }}>
          <div className="body">
            <div style={{ marginBottom: 4 }}>
              <span className="pill">{REASONS[r.reason] ?? r.reason}</span>
              <span style={{ color: 'var(--muted)', fontSize: 12 }}>{r.createdAt.slice(0, 10)} · {r.status}{r.addedToTestSet ? ' · added to test set' : ''}</span>
            </div>
            {r.question && <div className="t" style={{ whiteSpace: 'normal' }}>Q: {r.question}</div>}
            <blockquote style={{ margin: '8px 0', padding: '8px 12px', borderLeft: '3px solid var(--border)', whiteSpace: 'pre-wrap' }}>{r.answer}</blockquote>
            {r.note && <div className="s" style={{ whiteSpace: 'normal' }}>Learner's note: {r.note}</div>}
          </div>
          {r.status === 'open' && (
            <div className="actions" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <Btn small kind="tint" disabled={busy} onClick={() => resolve(r, 'fixed', false)}>Fixed</Btn>
              <Btn small kind="tint" disabled={busy} title="Marks it fixed and keeps the question for the golden test set" onClick={() => resolve(r, 'fixed', true)}>Fixed + add to test set</Btn>
              <Btn small kind="outline" disabled={busy} onClick={() => resolve(r, 'rejected', false)}>Reject (answer was right)</Btn>
            </div>
          )}
        </div>
      ))}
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

export function AskSeniorScreen() {
  return (
    <>
      <PageHeader title="Ask Senior" subtitle="Switch the chatbot on or off, set what it may spend, and review the answers learners reported." />
      <Settings />
      <Reports />
    </>
  );
}
