import { useEffect, useState } from 'react';
import { auth, isAdmin } from './api';
import { CmsProvider, useCms } from './store';
import { Btn, ToastHost } from './ui';
import { CrudScreen, dailyQuizzes, flashcards, league, oldNew, opponents, tips, updates } from './sections/Crud';
import { ExamsScreen } from './sections/Exams';
import { JudgmentsScreen } from './sections/Judgments';
import { LegalFaqCategoriesScreen, LegalFaqsScreen } from './sections/LegalFaqs';
import { LawsScreen } from './sections/Laws';
import { LegalLibraryScreen } from './sections/LegalLibrary';
import { AskSeniorScreen } from './sections/AskSenior';
import { Dashboard, DataScreen, LearnersScreen } from './sections/Misc';
import { QuestionsScreen } from './sections/Questions';

function Login({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    setErr('');
    const e = await auth.signIn(email, pw);
    if (e) {
      setErr(e);
      setBusy(false);
    } else if (!(await isAdmin())) {
      await auth.signOut();
      setErr('This account is not an admin of the CMS.');
      setBusy(false);
    } else onDone();
  };
  return (
    <div className="login">
      <form className="card" onSubmit={(e) => (e.preventDefault(), go())}>
        <h1 style={{ margin: 0, color: 'var(--primary)' }}>Nyaya Kural CMS</h1>
        <p style={{ margin: 0, color: 'var(--muted)' }}>Sign in with your admin account.</p>
        <label className="f">
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        </label>
        <label className="f">
          Password
          <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} />
        </label>
        {err && <div className="err">{err}</div>}
        <Btn disabled={busy || !email || !pw}>{busy ? 'Signing in…' : 'Sign in'}</Btn>
      </form>
    </div>
  );
}

const SYNC_TEXT: Record<string, string> = { loading: 'Connecting…', synced: '● Saved to the server', saving: 'Saving…', error: '⚠ Save failed', conflict: '⚠ Newer version on the server', offline: '⚠ Cannot reach the server', empty: '⚠ Nothing saved yet' };

function Shell({ onSignOut }: { onSignOut: () => void }) {
  const { doc, sync, error, reload } = useCms();
  const [page, setPage] = useState('dashboard');
  const [dark, setDark] = useState(() => localStorage.getItem('cms_dark') === '1');
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    localStorage.setItem('cms_dark', dark ? '1' : '0');
  }, [dark]);

  const nav: [string, string, number?][] = [
    ['dashboard', 'Dashboard'],
    ['questions', 'Questions', doc.questions.length],
    ['flashcards', 'Flashcards', doc.flashcards.length],
    ['tips', 'Daily tips', doc.tips.length],
    ['oldnew', 'Old → New law', doc.oldNew.length],
    ['laws', 'Laws library', doc.acts.length],
    ['daily', 'Daily quiz', doc.dailyQuizzes.length],
    ['judgments', 'Judgments', doc.judgments.length],
    ['updates', 'Updates', doc.feed.length],
    ['exams', 'Mock tests', doc.exams.length],
    ['opponents', 'Battle opponents', doc.opponents.length],
    ['league', 'Weekly league', doc.league.length],
    ['legalfaqs', 'Legal FAQs'],
    ['legalfaqcats', 'FAQ categories'],
    ['legallibrary', 'Legal library review'],
    ['asksenior', 'Ask Senior'],
    ['learners', 'Learners'],
    ['data', 'Data & export'],
  ];

  const body = () => {
    switch (page) {
      case 'questions': return <QuestionsScreen />;
      case 'flashcards': return <CrudScreen cfg={flashcards} />;
      case 'tips': return <CrudScreen cfg={tips} />;
      case 'oldnew': return <CrudScreen cfg={oldNew} />;
      case 'laws': return <LawsScreen />;
      case 'daily': return <CrudScreen cfg={dailyQuizzes} />;
      case 'judgments': return <JudgmentsScreen />;
      case 'updates': return <CrudScreen cfg={updates} />;
      case 'exams': return <ExamsScreen />;
      case 'opponents': return <CrudScreen cfg={opponents} />;
      case 'league': return <CrudScreen cfg={league} />;
      case 'legalfaqs': return <LegalFaqsScreen />;
      case 'legalfaqcats': return <LegalFaqCategoriesScreen />;
      case 'legallibrary': return <LegalLibraryScreen />;
      case 'asksenior': return <AskSeniorScreen />;
      case 'learners': return <LearnersScreen />;
      case 'data': return <DataScreen />;
      default: return <Dashboard go={setPage} />;
    }
  };

  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">Nyaya Kural CMS</div>
        {nav.map(([id, label, n]) => (
          <button key={id} className={`nav ${page === id ? 'on' : ''}`} onClick={() => setPage(id)}>
            {label}
            {n !== undefined && <span className="n">{n}</span>}
          </button>
        ))}
        <div style={{ flex: 1 }} />
        <div className="sync" title={error}>{SYNC_TEXT[sync]}</div>
        <button className="nav" onClick={() => setDark(!dark)}>{dark ? 'Light theme' : 'Dark theme'}</button>
        <button className="nav" onClick={onSignOut}>Sign out ({auth.email})</button>
      </aside>
      <main className="main">
        {sync === 'empty' || sync === 'offline' ? (
          <div className="box bad">
            {sync === 'empty'
              ? 'No content has been published on the server yet. Ask the backend admin to run the content seed (npm run seed:content), then reload here.'
              : error || 'Could not reach the Nyaya Kural server. Check that the backend is running and that this address is allowed by its CORS settings.'}
            <div style={{ marginTop: 10 }}><Btn small onClick={reload}>Try again</Btn></div>
          </div>
        ) : (
          <>
            {(sync === 'conflict' || sync === 'error') && (
              <div className="box bad" style={{ marginBottom: 14 }}>
                {error}
                {sync === 'conflict' && <div style={{ marginTop: 10 }}><Btn small onClick={reload}>Reload latest content</Btn></div>}
              </div>
            )}
            {body()}
          </>
        )}
      </main>
    </div>
  );
}

export default function App() {
  const [signedIn, setSignedIn] = useState(auth.signedIn);
  useEffect(() => {
    auth.onSessionEnd = () => setSignedIn(false); // the server rejected the refresh token
    return () => {
      auth.onSessionEnd = null;
    };
  }, []);
  if (!signedIn) return <Login onDone={() => setSignedIn(true)} />;
  return (
    <ToastHost>
      <CmsProvider>
        <Shell onSignOut={async () => (await auth.signOut(), setSignedIn(false))} />
      </CmsProvider>
    </ToastHost>
  );
}
