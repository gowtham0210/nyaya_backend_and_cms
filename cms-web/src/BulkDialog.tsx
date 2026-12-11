import { useState } from 'react';
import { Doc } from './api';
import { addedCount, apply, BulkKind, canImport, KIND_LABEL, Outcome, parse, skippedReport, slug, template, templateName } from './bulk';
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

const cut = (x: string) => (x.length > 70 ? x.slice(0, 70) + '…' : x);

export function BulkDialog({ kind, doc, onClose }: { kind: BulkKind; doc: Doc; onClose: () => void }) {
  const { update } = useCms();
  const toast = useToast();
  const [name, setName] = useState('');
  const [res, setRes] = useState<Outcome | null>(null);

  const pick = async (file?: File) => {
    if (!file) return;
    setName(file.name);
    setRes(parse(kind, await file.arrayBuffer(), doc));
  };

  const doImport = () => {
    if (!res || !canImport(res)) return toast('Choose a file that has something to import');
    update((d) => apply(kind, res, d));
    const n = res.exam ? 1 : res.items.length;
    toast(`${n} imported${res.skipped.length ? `, ${res.skipped.length} duplicate${res.skipped.length === 1 ? '' : 's'} removed` : ''}`);
    onClose();
  };

  const good = !!res && canImport(res) && !res.errors.length;
  return (
    <Modal title={`Bulk upload · ${KIND_LABEL[kind]}`} onClose={onClose} onSave={doImport} saveLabel="Import" wide>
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
          <input type="file" accept=".xlsx" hidden onChange={(e) => pick(e.target.files?.[0])} />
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
        </>
      )}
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
