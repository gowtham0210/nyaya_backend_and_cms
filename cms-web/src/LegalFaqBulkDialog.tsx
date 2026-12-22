import { useRef, useState } from 'react';
import { BulkFaqResult, bulkCreateFaqs, BulkFailure } from './legalFaq';
import { MAX_ROWS, missingCategories, Parsed, parseFaqFile, TEMPLATE_NAME, template, toRequest } from './legalFaqBulk';
import { Btn, download, Modal, useToast } from './ui';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const cut = (s: string, n = 70) => (s.length > n ? `${s.slice(0, n)}…` : s);

function Box({ kind, title, heading, lines }: { kind: 'ok' | 'bad' | 'warn'; title: string; heading?: string; lines?: string[] }) {
  return (
    <div className={`box ${kind}`} role={kind === 'bad' ? 'alert' : 'status'}>
      <b>{title}</b>
      {heading && <div style={{ marginTop: 6, fontWeight: 600, fontSize: 13 }}>{heading}</div>}
      {!!lines?.length && <ul>{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>}
    </div>
  );
}

type Outcome = { ok: true; result: BulkFaqResult } | { ok: false; failure: BulkFailure };

/** Bulk upload of Legal FAQs. Everything is created as a draft; the screen says "imported" only after the server confirmed it. */
export function LegalFaqBulkDialog({ categories, onClose, onImported }: { categories: string[]; onClose: () => void; onImported: () => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [createMissing, setCreateMissing] = useState(false);
  const [partial, setPartial] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const lock = useRef(false); // set synchronously, so a fast double click cannot send twice

  const pick = async (file?: File) => {
    if (!file || busy) return;
    setName(file.name); setOutcome(null);
    setParsed(parseFaqFile(await file.arrayBuffer(), file.name));
  };

  const missing = parsed ? missingCategories(parsed, categories) : [];
  const ready = !!parsed && !parsed.fileError && parsed.rows.length > 0;
  const blocked = ready && missing.length > 0 && !createMissing; // the server would refuse these rows
  const done = !!outcome && outcome.ok;

  const doImport = async () => {
    if (lock.current || !parsed || !ready) return;
    lock.current = true; setBusy(true); setOutcome(null);
    try {
      const r = await bulkCreateFaqs(toRequest(parsed.rows, createMissing), partial);
      if (r.ok) {
        const d = r.data as BulkFaqResult;
        setOutcome({ ok: true, result: d });
        if (d.created > 0 || d.categoriesCreated > 0) onImported();
        toast(`Imported as drafts: ${d.created} created, ${d.skipped} skipped, ${d.failed} failed`);
      } else setOutcome({ ok: false, failure: r as BulkFailure });
    } finally { lock.current = false; setBusy(false); }
  };

  const label = (index: number) => { const row = parsed?.rows[index]; return row ? `Row ${row.row} "${cut(row.question, 50)}"` : `Item ${index + 1}`; };

  return (
    <Modal title="Bulk upload · Legal FAQs" onClose={onClose} onSave={done ? undefined : doImport} saveLabel={busy ? 'Importing…' : 'Import as drafts'} saveDisabled={busy || !ready || blocked} wide>
      <div>
        <b>1. Download the Excel template</b>
        <p style={{ color: 'var(--muted)', margin: '4px 0 8px' }}>Columns: Category, Question, Answer, Sort order (optional). Write **bold** around words in the answer. Delete the two example rows before uploading.</p>
        <Btn kind="tint" onClick={() => download(template(categories), TEMPLATE_NAME, XLSX_MIME)}>Download template</Btn>
      </div>
      <div>
        <b>2. Fill it in and choose the file</b>
        <p style={{ color: 'var(--muted)', margin: '4px 0 8px' }}>.xlsx or .json, up to {MAX_ROWS} FAQs. Every FAQ is created as a <b>draft</b>: nothing is visible to learners until you publish it. Questions that already exist in a category are skipped, never overwritten.</p>
        <label className="btn outline" style={{ display: 'inline-block', cursor: 'pointer' }}>
          {name || 'Choose .xlsx or .json file'}
          <input type="file" accept=".xlsx,.json" hidden disabled={busy} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
      </div>

      {parsed?.fileError && <Box kind="bad" title="This file cannot be used" heading={parsed.fileError} />}
      {parsed && !parsed.fileError && (
        <>
          <Box
            kind={ready && !parsed.problems.length ? 'ok' : ready ? 'warn' : 'bad'}
            title={ready ? `Ready to import: ${parsed.rows.length} FAQ${parsed.rows.length === 1 ? '' : 's'} in ${parsed.categories.length} categor${parsed.categories.length === 1 ? 'y' : 'ies'}, as drafts` : 'Nothing to import from this file'}
            heading={parsed.problems.length ? `${parsed.problems.length} row${parsed.problems.length === 1 ? ' has a problem and is' : 's have problems and are'} not imported:` : undefined}
            lines={[...parsed.problems.slice(0, 15).map((p) => `Row ${p.row}: ${p.message}`), ...(parsed.problems.length > 15 ? [`…and ${parsed.problems.length - 15} more`] : [])]}
          />
          {!!parsed.duplicates.length && (
            <Box kind="warn" title={`${parsed.duplicates.length} repeated question${parsed.duplicates.length === 1 ? '' : 's'} in the file left out`}
              lines={parsed.duplicates.slice(0, 15).map((d) => `Row ${d.row} "${cut(d.question)}": ${d.reason}`)} />
          )}
          {ready && !!missing.length && (
            <Box kind={createMissing ? 'warn' : 'bad'} title={createMissing ? `${missing.length} new categor${missing.length === 1 ? 'y' : 'ies'} will be created` : `${missing.length} categor${missing.length === 1 ? 'y does' : 'ies do'} not exist yet`}
              heading={createMissing ? undefined : 'Tick "Create categories that do not exist yet" below, or create them first in FAQ categories:'} lines={missing.slice(0, 20)} />
          )}
          {ready && !done && (
            <>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input type="checkbox" checked={createMissing} disabled={busy} onChange={(e) => setCreateMissing(e.target.checked)} />
                Create categories that do not exist yet (active, in file order)
              </label>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input type="checkbox" checked={partial} disabled={busy} onChange={(e) => setPartial(e.target.checked)} />
                Partial import: save the rows the server accepts and list the ones it refuses (default: all or nothing)
              </label>
            </>
          )}
        </>
      )}

      {busy && <Box kind="warn" title="Importing… waiting for the server" />}
      {outcome?.ok && (
        <>
          <Box kind={outcome.result.failed ? 'warn' : 'ok'} title={`The server confirmed: ${outcome.result.created} created as drafts, ${outcome.result.skipped} skipped, ${outcome.result.failed} failed${outcome.result.categoriesCreated ? `, ${outcome.result.categoriesCreated} categories created` : ''}`} />
          {outcome.result.results.some((x) => x.status === 'failed') && (
            <Box kind="bad" title="Rows refused by the server" lines={outcome.result.results.filter((x) => x.status === 'failed').slice(0, 30).map((x) => `${label(x.index)}: ${x.reason}`)} />
          )}
          {outcome.result.results.some((x) => x.status === 'skipped') && (
            <Box kind="warn" title="Skipped (already in the category)" lines={outcome.result.results.filter((x) => x.status === 'skipped').slice(0, 30).map((x) => `${label(x.index)}: ${x.reason}`)} />
          )}
        </>
      )}
      {outcome && !outcome.ok && (
        <Box kind="bad" title="Not imported" heading={outcome.failure.message}
          lines={[...outcome.failure.rowErrors.slice(0, 20).map((e) => `${label(e.index)}: ${e.errors.map((x) => (x.field ? `${x.field} ` : '') + x.message).join('; ')}`), ...(outcome.failure.rowErrorCount > 20 ? [`…and ${outcome.failure.rowErrorCount - 20} more`] : [])]} />
      )}
    </Modal>
  );
}
