import { useRef, useState } from 'react';
import { answerSegments, FieldError, LIMITS, toggleBold, validateAnswer } from './legalFaq';

/** The answer as learners see it: **bold** words in bold, everything else as plain text. Text is rendered as React text (never as HTML). */
export function AnswerPreview({ text }: { text: string }) {
  const segs = answerSegments(text);
  if (!text.trim()) return <div className="preview empty">Nothing to preview yet.</div>;
  return (
    <div className="preview" data-testid="answer-preview">
      {segs.map((s, i) => (s.bold ? <strong key={i}>{s.text}</strong> : <span key={i}>{s.text}</span>))}
    </div>
  );
}

/**
 * Plain text box + a Bold button (also Ctrl/Cmd+B) + a live preview. Bold is the only formatting; the rules shown here are the backend's
 * own (src/legalFaq.ts), and [serverErrors] adds whatever the server said about this field.
 */
export function AnswerEditor({ value, onChange, serverErrors = [], disabled }: { value: string; onChange: (v: string) => void; serverErrors?: FieldError[]; disabled?: boolean }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const local = validateAnswer(value);
  const shown = [...local.map((e) => e.message), ...serverErrors.map((e) => e.message).filter((m) => !local.some((l) => l.message === m))];
  const [note, setNote] = useState('');

  const bold = () => {
    const el = box.current;
    if (!el || disabled) return;
    const r = toggleBold(value, el.selectionStart, el.selectionEnd);
    setNote(r.reason ?? '');
    if (!r.changed) return;
    onChange(r.text);
    requestAnimationFrame(() => { // put the selection back on the formatted word
      el.focus();
      el.setSelectionRange(r.start, r.end);
    });
  };

  return (
    <div className="answer-editor">
      <div className="ae-bar">
        <button type="button" className="btn small tint" onClick={bold} disabled={disabled} title="Bold (Ctrl+B): select a word first" aria-label="Bold"><b>B</b> Bold</button>
        <span className="ae-hint">Only <b>**bold**</b> is supported. HTML is not allowed.</span>
        <span className="ae-count">{value.trim().length}/{LIMITS.answer.max}</span>
      </div>
      <textarea
        ref={box}
        value={value}
        disabled={disabled}
        rows={8}
        aria-label="Answer"
        aria-invalid={shown.length > 0}
        placeholder="Write the answer. Select an important word and press Bold."
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
            e.preventDefault();
            bold();
          }
        }}
      />
      {note && <div className="err" role="status">{note}</div>}
      {shown.map((m) => <div key={m} className="err" role="alert">{m}</div>)}
      <div className="ae-label">Preview (what learners see)</div>
      <AnswerPreview text={value} />
    </div>
  );
}
