import { useRef, useState } from 'react';
import { describe, ImportReport, runImport } from './bulkImport';
import { Doc } from './api';
import { addedCount, BulkKind, canImport, KIND_LABEL, Outcome, parse, skippedReport, slug, template, templateName } from './bulk';
import { useCms } from './store';
import { Btn, download, Modal, useToast } from './ui';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function Box({ kind, title, heading, lines, children }: { kind: 'ok' | 'bad' | 'warn'; title: string; heading?: string; lines?: string[]; children?: React.ReactNode }) {
  return (
    <div className={`box ${kind}`}>
      <b>{title}</b>
      {heading && <div style={{ marginTop: 6, fontWeight: 600, fontSize: 13 }}>{heading}</div>}
      {!!lines?.length && (
        <ul>
          {lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
      {children}
    </div>
  );
}

function ReportBox({ report }: { report: ImportReport }) {
  if (!report.ok) {
    const lines = report.errors.slice(0, 15).map((e: any) => `${e.resource ? e.resource + ' ' : ''}${e.id !== undefined ? '"' + e.id + '" ' : ''}(item ${(e.index ?? 0) + 1}): ${(e.errors ?? []).map((x: any) => (x.field ? x.field + ' ' : '') + x.message).join('; ')}`);
    return <Box kind="bad" title="Not imported" heading={report.message} lines={[...lines, ...(report.errors.length > 15 ? [`…and ${report.errors.length - 15} more`] : [])]} />;
  }
  const r = report.result;
  const bad = [...r.results.filter((x) => x.status === 'failed'), ...(r.questions?.results.filter((x) => x.status === 'failed') ?? [])];
  const skipped = r.results.filter((x) => x.status === 'skipped');
  return (
    <>
      <Box kind={r.failed || r.questions?.failed ? 'warn' : 'ok'} title={`The server confirmed: ${describe(r)}`} />
      {!!bad.length && <Box kind="bad" title={`${bad.length} row${bad.length === 1 ? '' : 's'} refused by the server`} lines={bad.slice(0, 30).map((x) => `Item ${x.index + 1}${x.id ? ` "${x.id}"` : ''}: ${x.reason}`)} />}
      {!!skipped.length && <Box kind="warn" title={`${skipped.length} skipped by the server`} lines={skipped.slice(0, 30).map((x) => `Item ${x.index + 1}${x.id ? ` "${x.id}"` : ''}: ${x.reason}`)} />}
    </>
  );
}

const cut = (x: string) => (x.length > 70 ? x.slice(0, 70) + '…' : x);

export function BulkDialog({ kind, doc, onClose }: { kind: BulkKind; doc: Doc; onClose: () => void }) {
  const { reload, saveNow } = useCms();
  const toast = useToast();
  const [name, setName] = useState('');
  const [res, setRes] = useState<Outcome | null>(null);
  const [partial, setPartial] = useState(false);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<ImportReport | null>(null);
  const lock = useRef(false); // set synchronously, so a fast double click cannot send twice

  const pick = async (file?: File) => {
    if (!file || busy) return;
    setName(file.name);
    setReport(null);
    setRes(parse(kind, await file.arrayBuffer(), doc));
  };

  /** Sends the file to the backend. The screen only says "imported" after the backend confirmed it. */
  const doImport = async () => {
    if (lock.current) return;
    if (!res || !canImport(res)) return toast('Choose a file that has something to import');
    lock.current = true;
    setBusy(true);
    setReport(null);
    try {
      if (!(await saveNow())) {
        setReport({ ok: false, kind: 'prepare', message: 'Some earlier edits could not be saved, so the import was not started. Reload the content and try again.', errors: [] });
        return;
      }
      const r = await runImport(kind, res, { partial });
      setReport(r);
      if (r.ok) {
        if (r.result.created + r.result.updated > 0) await reload(); // show what the server now holds
        toast(`Imported: ${describe(r.result)}`);
      } else if (r.kind === 'conflict') await reload();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const done = !!report && report.ok;

  const good = !!res && canImport(res) && !res.errors.length;
  return (
    <Modal title={`Bulk upload · ${KIND_LABEL[kind]}`} onClose={onClose} onSave={done ? undefined : doImport} saveLabel={busy ? 'Importing…' : 'Import'} saveDisabled={busy || !res || !canImport(res)} wide>
      <div>
        <b>1. Download the Excel template</b>
        <p style={{ color: 'var(--muted)', margin: '4px 0 8px' }}>Has the exact columns, example rows and a how-to sheet. Delete the example rows before uploading.</p>
        <Btn kind="tint" onClick={() => download(template(kind, doc), templateName(kind), XLSX_MIME)}>
          Download template
        </Btn>
      </div>
      <div>
        <b>2. Fill it in and choose the file</b>
        <p style={{ color: 'var(--muted)', margin: '4px 0 8px' }}>Rows where 2 or more key fields match an existing item (or an earlier row) are removed as duplicates; everything else is imported. Only .xlsx files.</p>
        <label className="btn outline" style={{ display: 'inline-block', cursor: 'pointer' }}>
          {name || 'Choose .xlsx file'}
          <input type="file" accept=".xlsx" hidden disabled={busy} onChange={(e) => pick(e.target.files?.[0])} />
        </label>
      </div>
      {res && (
        <>
          <Box
            kind={good ? 'ok' : 'bad'}
            title={
              canImport(res)
                ? res.exam
                  ? `Ready: "${res.exam.title}" · ${res.exam.sections.length} sections · ${res.exam.sections.reduce((n: number, x: any) => n + x.questionIds.length, 0)} questions (${res.examQuestions.length} new added to the question bank)`
                  : `Ready to import: ${addedCount(res)} new${res.updated ? ` and ${res.updated} updated` : ''}`
                : 'Nothing to import from this file'
            }
            heading={res.errors.length ? `${res.errors.length} problem${res.errors.length === 1 ? '' : 's'} (these rows are not imported):` : undefined}
            lines={[...res.errors.slice(0, 12), ...(res.errors.length > 12 ? [`…and ${res.errors.length - 12} more`] : [])]}
          />
          {!!res.skipped.length && (
            <Box
              kind="warn"
              title={`${res.skipped.length} duplicate${res.skipped.length === 1 ? '' : 's'} removed`}
              heading="These rows matched on 2 or more fields, so they were left out:"
              lines={[...res.skipped.slice(0, 30).map((x) => `${x.row ? `Row ${x.row}: ` : ''}"${cut(x.item)}": ${x.reason}`), ...(res.skipped.length > 30 ? [`…and ${res.skipped.length - 30} more`] : [])]}
            >
              <div style={{ marginTop: 10 }}>
                <Btn small kind="outline" onClick={() => download(skippedReport(res.skipped), `${slug(kind)}-removed-duplicates.xlsx`, XLSX_MIME)}>
                  Download removed-rows report
                </Btn>
              </div>
            </Box>
          )}
          {!done && (
            <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="checkbox" checked={partial} disabled={busy} onChange={(e) => setPartial(e.target.checked)} />
              Partial import: save the rows the server accepts and list the ones it refuses (default: all or nothing)
            </label>
          )}
        </>
      )}
      {busy && <Box kind="warn" title="Importing… waiting for the server" />}
      {report && <ReportBox report={report} />}
    </Modal>
  );
}

export function BulkButton({ kind }: { kind: BulkKind }) {
  const { doc } = useCms();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Btn kind="tint" onClick={() => setOpen(true)}>
        Bulk upload
      </Btn>
      {open && <BulkDialog kind={kind} doc={doc} onClose={() => setOpen(false)} />}
    </>
  );
}
