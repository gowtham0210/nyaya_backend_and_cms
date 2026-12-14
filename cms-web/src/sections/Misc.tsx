import { useEffect, useState } from 'react';
import { deleteUser, fetchUsers, Json } from '../api';
import { blankTemplate, BulkKind, KIND_LABEL, slug } from '../bulk';
import { useCms } from '../store';
import { Btn, confirmDelete, download, Modal, PageHeader, Row, SearchList, useToast } from '../ui';

export function Dashboard({ go }: { go: (id: string) => void }) {
  const { doc } = useCms();
  const cards: [string, string, number][] = [
    ['questions', 'Questions', doc.questions.length],
    ['flashcards', 'Flashcards', doc.flashcards.length],
    ['tips', 'Daily tips', doc.tips.length],
    ['oldnew', 'Old → New law', doc.oldNew.length],
    ['laws', 'Laws library (sections)', doc.acts.reduce((n: number, a: any) => n + a.sections.length, 0)],
    ['daily', 'Daily quizzes', doc.dailyQuizzes.length],
    ['judgments', 'Judgments', doc.judgments.length],
    ['updates', 'Updates', doc.feed.length],
    ['exams', 'Mock tests', doc.exams.length],
    ['opponents', 'Battle opponents', doc.opponents.length],
    ['league', 'Weekly league', doc.league.length],
  ];
  return (
    <div>
      <PageHeader title="Dashboard" subtitle="Everything here is saved on the Nyaya Kural server and read live by the app." />
      <div className="stats">
        {cards.map(([id, label, n]) => (
          <div key={id} className="card stat" onClick={() => go(id)}>
            <div className="v">{n}</div>
            <div style={{ color: 'var(--muted)', fontWeight: 600 }}>{label}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

const when = (v: any) => (v ? new Date(v).toLocaleString() : '—');

export function LearnersScreen() {
  const [users, setUsers] = useState<Json[] | null | undefined>(undefined);
  const [open, setOpen] = useState<Json | null>(null);
  const toast = useToast();
  const load = async () => setUsers(await fetchUsers());
  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, []);

  return (
    <div>
      <PageHeader
        title="Learners"
        subtitle="Everyone who has registered from the app, with their profile and progress. The list refreshes by itself."
        actions={<Btn kind="tint" onClick={load}>Refresh</Btn>}
      />
      {users === undefined && <p>Loading…</p>}
      {users === null && <div className="box bad">Could not load learners. Check that you are signed in as an admin.</div>}
      {users && (
        <SearchList
          items={users}
          hint="Search name, handle, city or email"
          text={(u) => `${u.name} ${u.handle} ${u.city} ${u.email} ${u.phone}`}
          render={(u) => (
            <Row
              key={u.id}
              title={u.name || '(no name)'}
              subtitle={`${u.handle ?? ''} · ${u.city ?? ''} · ${u.lifetimeXp ?? 0} XP · last seen ${when(u.lastSeen)}`}
              onClick={() => setOpen(u)}
              onEdit={() => setOpen(u)}
              onDelete={async () => {
                if (!confirmDelete(`${u.name}'s registration`)) return;
                if (await deleteUser(u.id)) {
                  toast('Learner removed');
                  load();
                } else toast('Could not remove the learner');
              }}
            />
          )}
        />
      )}
      {users && !users.length && <p style={{ color: 'var(--muted)' }}>No learners have registered yet.</p>}
      {open && (
        <Modal title={open.name || 'Learner'} onClose={() => setOpen(null)}>
          <table className="t">
            <tbody>
              {Object.entries(open).map(([k, v]) => (
                <tr key={k}>
                  <td>{k}</td>
                  <td>{typeof v === 'object' ? JSON.stringify(v) : k === 'registeredAt' || k === 'lastSeen' ? when(v) : String(v)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Modal>
      )}
    </div>
  );
}

export function DataScreen() {
  const { doc, reload, sync } = useCms();
  const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  return (
    <div>
      <PageHeader title="Data & export" subtitle="Content is stored on the Nyaya Kural server; every edit is saved there automatically." />
      <div className="card" style={{ marginBottom: 14 }}>
        <b>Export content</b>
        <p style={{ color: 'var(--muted)' }}>Download everything as one JSON file.</p>
        <Btn onClick={() => download(JSON.stringify(doc, null, 2), 'nyaya-kural-content.json', 'application/json')}>Download JSON</Btn>
      </div>
      <div className="card" style={{ marginBottom: 14 }}>
        <b>Reload from the server</b>
        <p style={{ color: 'var(--muted)' }}>Discards nothing that is saved; fetches the latest content (status: {sync}).</p>
        <Btn kind="tint" onClick={reload}>Reload</Btn>
      </div>
      <div className="card">
        <b>Blank Excel templates</b>
        <p style={{ color: 'var(--muted)' }}>Header row only, ready to fill in for bulk upload.</p>
        <div className="actions">
          {(Object.keys(KIND_LABEL) as BulkKind[]).map((k) => (
            <Btn key={k} small kind="outline" onClick={() => download(blankTemplate(k, doc), `${slug(k)}-blank.xlsx`, XLSX_MIME)}>
              {KIND_LABEL[k]}
            </Btn>
          ))}
        </div>
      </div>
    </div>
  );
}
