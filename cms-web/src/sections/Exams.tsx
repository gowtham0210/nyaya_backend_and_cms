import { useState } from 'react';
import { BulkButton } from '../BulkDialog';
import { newId, useCms } from '../store';
import { Btn, confirmDelete, FieldInput, Modal, PageHeader, Row, SearchList, useToast } from '../ui';
import { blankQuestion, QuestionEditor } from './Questions';

const KINDS = [
  { value: 'clat', label: 'CLAT' },
  { value: 'aibe', label: 'AIBE' },
  { value: 'judiciary', label: 'Judiciary' },
];

function Picker({ questions, onDone, onClose }: { questions: any[]; onDone: (ids: string[]) => void; onClose: () => void }) {
  const [sel, setSel] = useState<string[]>([]);
  return (
    <Modal title="Add questions from the bank" onClose={onClose} onSave={() => onDone(sel)} saveLabel={`Add ${sel.length}`} wide>
      <SearchList
        items={questions}
        limit={60}
        hint="Search questions"
        text={(q) => `${q.stem} ${q.topic} ${q.id}`}
        render={(q) => (
          <label key={q.id} className="chk" style={{ padding: '6px 0', alignItems: 'flex-start' }}>
            <input type="checkbox" checked={sel.includes(q.id)} onChange={(e) => setSel((s) => (e.target.checked ? [...s, q.id] : s.filter((x) => x !== q.id)))} />
            <span>
              <span className="pill">{q.id}</span> {q.stem}
            </span>
          </label>
        )}
      />
    </Modal>
  );
}

function ExamEditor({ initial, onSave, onClose }: { initial: any; onSave: (e: any, newQuestions: any[]) => void; onClose: () => void }) {
  const { doc } = useCms();
  const toast = useToast();
  const [e, setE] = useState<any>(initial);
  const [picker, setPicker] = useState<number | null>(null);
  const [writing, setWriting] = useState<number | null>(null);
  const [created, setCreated] = useState<any[]>([]);
  const set = (k: string, v: any) => setE((p: any) => ({ ...p, [k]: v }));
  const bank = [...created, ...doc.questions];
  const stem = (id: string) => bank.find((q) => q.id === id)?.stem ?? `(missing question ${id})`;
  const setSection = (i: number, patch: any) => set('sections', e.sections.map((s: any, j: number) => (j === i ? { ...s, ...patch } : s)));

  const save = () => {
    if (!e.title.trim()) return toast('Title is required');
    if (!e.sections.length || e.sections.some((s: any) => !s.questionIds.length)) return toast('Every section needs at least one question');
    onSave(e, created);
  };

  return (
    <Modal title={initial.title ? 'Edit mock test' : 'Add mock test'} onClose={onClose} onSave={save} wide>
      <div className="grid2">
        <FieldInput f={{ key: 'title', label: 'Title', required: true }} value={e.title} onChange={(v) => set('title', v)} />
        <FieldInput f={{ key: 'kind', label: 'Exam', type: 'select', half: true, options: KINDS }} value={e.kind} onChange={(v) => set('kind', v)} />
        <FieldInput f={{ key: 'subtitle', label: 'Subtitle', half: true }} value={e.subtitle} onChange={(v) => set('subtitle', v)} />
        <FieldInput f={{ key: 'durationMin', label: 'Duration (minutes)', type: 'number', half: true }} value={e.durationMin} onChange={(v) => set('durationMin', v)} />
        <FieldInput f={{ key: 'participants', label: 'Students attempted (display only)', type: 'number', half: true }} value={e.participants} onChange={(v) => set('participants', v)} />
        <FieldInput f={{ key: 'correctMarks', label: 'Marks per correct answer', type: 'number', half: true }} value={e.correctMarks} onChange={(v) => set('correctMarks', v)} />
        <FieldInput f={{ key: 'negativeMarks', label: 'Negative marks per wrong answer', type: 'number', half: true }} value={e.negativeMarks} onChange={(v) => set('negativeMarks', v)} />
        <FieldInput f={{ key: 'freeToAttempt', label: 'Free to attempt', type: 'bool' }} value={e.freeToAttempt} onChange={(v) => set('freeToAttempt', v)} />
        <FieldInput f={{ key: 'pastPaper', label: 'Past paper', type: 'bool' }} value={e.pastPaper} onChange={(v) => set('pastPaper', v)} />
        <FieldInput f={{ key: 'instructions', label: 'Instructions (one per line)', type: 'lines' }} value={e.instructions} onChange={(v) => set('instructions', v)} />
      </div>
      <b>Sections and questions</b>
      {e.sections.map((s: any, i: number) => (
        <div className="card" key={i}>
          <div className="opt">
            <input type="text" value={s.name} placeholder="Section name" onChange={(x) => setSection(i, { name: x.target.value })} />
            <Btn small kind="outline" onClick={() => set('sections', e.sections.filter((_: any, j: number) => j !== i))}>Remove section</Btn>
          </div>
          <ol style={{ paddingLeft: 20 }}>
            {s.questionIds.map((id: string) => (
              <li key={id} style={{ marginBottom: 6 }}>
                {stem(id)} <a href="#" onClick={(ev) => (ev.preventDefault(), setSection(i, { questionIds: s.questionIds.filter((x: string) => x !== id) }))}>remove</a>
              </li>
            ))}
          </ol>
          <div className="actions">
            <Btn small kind="tint" onClick={() => setPicker(i)}>Add from bank</Btn>
            <Btn small kind="tint" onClick={() => setWriting(i)}>Write new question</Btn>
          </div>
        </div>
      ))}
      <Btn kind="outline" onClick={() => set('sections', [...e.sections, { name: `Section ${e.sections.length + 1}`, questionIds: [] }])}>Add section</Btn>
      {picker !== null && (
        <Picker questions={bank} onClose={() => setPicker(null)} onDone={(ids) => (setSection(picker, { questionIds: [...new Set([...e.sections[picker].questionIds, ...ids])] }), setPicker(null))} />
      )}
      {writing !== null && (
        <QuestionEditor
          initial={blankQuestion()}
          onClose={() => setWriting(null)}
          onSave={(q) => {
            setCreated((c) => [q, ...c]);
            setSection(writing, { questionIds: [...e.sections[writing].questionIds, q.id] });
            setWriting(null);
          }}
        />
      )}
    </Modal>
  );
}

export function ExamsScreen() {
  const { doc, update } = useCms();
  const [edit, setEdit] = useState<{ index: number; v: any } | null>(null);
  const exams: any[] = doc.exams;
  const label = (k: string) => KINDS.find((x) => x.value === k)?.label ?? k;
  const count = (e: any) => e.sections.reduce((n: number, s: any) => n + s.questionIds.length, 0);

  return (
    <div>
      <PageHeader
        title="Mock tests"
        subtitle="Full-length CLAT, AIBE and Judiciary papers: sections, questions, timing and marking."
        actions={
          <>
            <BulkButton kind="exam" />
            <Btn onClick={() => setEdit({ index: -1, v: { id: newId('exam'), kind: 'clat', title: '', subtitle: '', durationMin: 60, sections: [{ name: 'Section 1', questionIds: [] }], instructions: [], correctMarks: 1, negativeMarks: 0.25, freeToAttempt: true, pastPaper: false, participants: 0 } })}>Add mock test</Btn>
          </>
        }
      />
      <SearchList
        items={exams}
        hint="Search mock tests"
        text={(e) => `${e.title} ${e.subtitle}`}
        filters={KINDS.map((k) => ({ label: k.label, test: (e: any) => e.kind === k.value }))}
        render={(e, index) => (
          <Row
            key={e.id}
            badges={
              <>
                <span className="pill">{label(e.kind)}</span>
                {e.pastPaper && <span className="pill">Past paper</span>}
              </>
            }
            title={e.title}
            subtitle={`${e.sections.length} sections · ${count(e)} questions · ${e.durationMin} min`}
            onEdit={() => setEdit({ index, v: structuredClone(e) })}
            onDelete={() => {
              if (confirmDelete(`"${e.title}"`)) update((d) => void d.exams.splice(index, 1));
            }}
          />
        )}
      />
      {edit && (
        <ExamEditor
          initial={edit.v}
          onClose={() => setEdit(null)}
          onSave={(ex, qs) => {
            update((d) => {
              for (const q of qs) d.questions.unshift(q);
              if (edit.index >= 0) d.exams[edit.index] = ex;
              else d.exams.unshift(ex);
            });
            setEdit(null);
          }}
        />
      )}
    </div>
  );
}
