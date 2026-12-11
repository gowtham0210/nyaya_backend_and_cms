import { useState } from 'react';
import { SUBJECTS } from '../api';
import { BulkButton } from '../BulkDialog';
import { newId, useCms } from '../store';
import { Btn, confirmDelete, FieldInput, Modal, PageHeader, Row, SearchList, useToast } from '../ui';

export const blankQuestion = () => ({ id: newId('q'), subjectId: SUBJECTS[0].id, topic: '', stem: '', options: ['', '', '', ''], answer: 0, explanation: '', refs: [] as string[], passageId: null, section: null, difficulty: 1, chosenPct: 0, memoryTrick: null as string | null });

export function QuestionEditor({ initial, onSave, onClose }: { initial: any; onSave: (q: any) => void; onClose: () => void }) {
  const [q, setQ] = useState<any>({ ...initial, options: [...initial.options, '', '', '', ''].slice(0, Math.max(4, initial.options.length)) });
  const toast = useToast();
  const set = (k: string, v: any) => setQ((p: any) => ({ ...p, [k]: v }));
  const setOpt = (i: number, v: string) => set('options', q.options.map((o: string, j: number) => (j === i ? v : o)));

  const save = () => {
    let opts: string[] = q.options.map((o: string) => o.trim());
    while (opts.length > 2 && !opts[opts.length - 1]) opts.pop();
    if (!q.stem.trim()) return toast('Write the question first');
    if (opts.length < 2 || opts.some((o) => !o)) return toast('Fill in at least options A and B (no gaps)');
    if (!opts[q.answer]) return toast('Mark the correct option');
    onSave({ ...q, stem: q.stem.trim(), options: opts, explanation: q.explanation.trim(), memoryTrick: q.memoryTrick?.trim() || null });
  };

  return (
    <Modal title={initial.stem ? 'Edit question' : 'Add question'} onClose={onClose} onSave={save} wide>
      <div className="grid2">
        <FieldInput f={{ key: 'subjectId', label: 'Subject', type: 'select', half: true, options: SUBJECTS.map((s) => ({ value: s.id, label: `${s.code} · ${s.title}` })) }} value={q.subjectId} onChange={(v) => set('subjectId', v)} />
        <FieldInput f={{ key: 'topic', label: 'Topic', half: true }} value={q.topic} onChange={(v) => set('topic', v)} />
      </div>
      <FieldInput f={{ key: 'stem', label: 'Question', type: 'area', required: true }} value={q.stem} onChange={(v) => set('stem', v)} />
      <div>
        <b style={{ fontSize: 13, color: 'var(--muted)' }}>Answer options (select the correct one)</b>
        {q.options.map((o: string, i: number) => (
          <div className="opt" key={i} style={{ marginTop: 8 }}>
            <input type="radio" name="correct" checked={q.answer === i} onChange={() => set('answer', i)} />
            <b>{'ABCD'[i]}</b>
            <input type="text" value={o} placeholder={`Option ${'ABCD'[i]}${i > 1 ? ' (optional)' : ''}`} onChange={(e) => setOpt(i, e.target.value)} />
          </div>
        ))}
      </div>
      <FieldInput f={{ key: 'explanation', label: 'Explanation (why the answer is right)', type: 'area' }} value={q.explanation} onChange={(v) => set('explanation', v)} />
      <div className="grid2">
        <FieldInput f={{ key: 'refs', label: 'References (comma separated)', type: 'list', half: true }} value={q.refs} onChange={(v) => set('refs', v)} />
        <FieldInput f={{ key: 'difficulty', label: 'Difficulty (1 easy – 3 hard)', type: 'number', half: true }} value={q.difficulty} onChange={(v) => set('difficulty', Math.min(3, Math.max(1, v || 1)))} />
      </div>
      <FieldInput f={{ key: 'memoryTrick', label: 'Memory trick (optional)' }} value={q.memoryTrick ?? ''} onChange={(v) => set('memoryTrick', v)} />
    </Modal>
  );
}

export function QuestionsScreen() {
  const { doc, update } = useCms();
  const [edit, setEdit] = useState<{ index: number; q: any } | null>(null);
  const qs: any[] = doc.questions;
  const code = (id: string) => SUBJECTS.find((s) => s.id === id)?.code ?? id;

  const save = (q: any) => {
    update((d) => {
      if (edit!.index >= 0) d.questions[edit!.index] = q;
      else d.questions.unshift(q);
    });
    setEdit(null);
  };

  return (
    <div>
      <PageHeader
        title="Question bank"
        subtitle={`${qs.length} questions used by practice, lessons, battles and mock exams.`}
        actions={
          <>
            <BulkButton kind="questions" />
            <Btn onClick={() => setEdit({ index: -1, q: blankQuestion() })}>Add question</Btn>
          </>
        }
      />
      <SearchList
        items={qs}
        hint="Search question, topic or reference"
        text={(q) => `${q.stem} ${q.topic} ${(q.refs ?? []).join(' ')} ${q.id}`}
        filters={SUBJECTS.map((s) => ({ label: s.code, test: (q: any) => q.subjectId === s.id }))}
        render={(q, index) => (
          <Row
            key={q.id}
            badges={
              <>
                <span className="pill">{code(q.subjectId)}</span>
                <span className="pill">{q.id}</span>
              </>
            }
            title={q.stem}
            subtitle={`Answer ${'ABCD'[q.answer]}: ${q.options[q.answer]}`}
            onEdit={() => setEdit({ index, q: structuredClone(q) })}
            onDelete={() => {
              if (confirmDelete('this question')) update((d) => void d.questions.splice(index, 1));
            }}
          />
        )}
      />
      {edit && <QuestionEditor initial={edit.q} onSave={save} onClose={() => setEdit(null)} />}
    </div>
  );
}
