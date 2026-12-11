import { newId } from '../store';
import { Btn, Field } from '../ui';
import { Cfg, CrudScreen } from './Crud';
import { useCms } from '../store';

const fields: Field[] = [
  { key: 'title', label: 'Case title', required: true },
  { key: 'court', label: 'Court', half: true },
  { key: 'date', label: 'Date', half: true },
  { key: 'bench', label: 'Bench', half: true },
  { key: 'citation', label: 'Citation', half: true },
  { key: 'outcome', label: 'Outcome' },
  { key: 'summary', label: 'One-line summary', type: 'area', required: true },
  { key: 'facts', label: 'Facts', type: 'area' },
  { key: 'issue', label: 'Issue', type: 'area' },
  { key: 'held', label: 'Held', type: 'area' },
  { key: 'whyItMatters', label: 'Why it matters', type: 'area' },
  { key: 'readSeconds', label: 'Read time (seconds)', type: 'number', half: true },
  { key: 'questionIds', label: 'Quiz question IDs (comma separated)', type: 'list', half: true },
];

export function JudgmentsScreen() {
  const { doc, update } = useCms();
  const cfg: Cfg = {
    title: 'Judgments',
    subtitle: () => 'Landmark cases in Discover. The starred one is the "Judgment of the day" card.',
    docKey: 'judgments',
    itemName: 'judgment',
    addLabel: 'Add judgment',
    bulk: 'judgments',
    fields,
    blank: () => ({ id: newId('jud'), title: '', court: '', date: '', bench: '', citation: '', outcome: '', summary: '', facts: '', issue: '', held: '', whyItMatters: '', readSeconds: 60, questionIds: ['coi-3', 'coi-11'] }),
    validate: (v, d) => {
      const have = new Set(d.questions.map((q: any) => q.id));
      const missing = (v.questionIds as string[]).filter((i) => !have.has(i));
      return missing.length ? `Unknown question id: ${missing.join(', ')}` : null;
    },
    rowTitle: (j) => j.title,
    rowSub: (j) => `${j.court} · ${j.date} · ${j.outcome}`,
    badges: (j) => (j.id === doc.featuredJudgmentId ? <span className="pill on">★ Judgment of the day</span> : null),
    text: (j) => `${j.title} ${j.court} ${j.citation} ${j.summary}`,
    extra: (j) => (
      <Btn small kind="tint" onClick={() => update((d) => void (d.featuredJudgmentId = j.id))}>
        {j.id === doc.featuredJudgmentId ? '★ Featured' : '☆ Feature'}
      </Btn>
    ),
  };
  return <CrudScreen cfg={cfg} />;
}
