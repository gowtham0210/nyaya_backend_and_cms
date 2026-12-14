-- Phase 9 / B2: CMS content in normalized tables (additive; cms_content and cms_content_history stay as legacy archives).
-- Requires 007 (auth_accounts) and 008 (cms_content).
--
-- Design rules (see docs/PHASE9_B2_CMS_NORMALIZATION_AND_CRUD.md):
--   * Every entity of the CMS document gets a table. Column names follow the document fields (snake_case) so the document can be rebuilt
--     exactly: answer (not answer_index), date (not display_date).
--   * Modeled fields are typed columns, NULL = "absent from the document". Anything the model does not know, or a value of an unexpected type,
--     is kept in `extra` (jsonb) so importing and re-assembling a document never loses data.
--   * List order is a `position` column. Question references of exams, judgments and daily quizzes are link tables with a real foreign key
--     to cms_questions ON DELETE RESTRICT: a question that is still used cannot be deleted.
--   * `row_version` is bumped on every change of a row (optimistic concurrency for the item APIs).
--   * Reference data (subjects, goals, passages) is seed-managed, not CMS-editable. "clat" is added as a subject because 27 existing questions use it.
--   * Row Level Security on, no policies (same as every other table here).
-- Rollback: drop the tables created here in reverse order (see the end of this file). The legacy document tables are untouched.

-- ---------------------------------------------------------------- reference data (seed-managed)
create table if not exists public.content_goals (
  id text primary key, code text not null, title text not null, subtitle text not null default ''
);
create table if not exists public.content_subjects (
  id text primary key, code text not null, title text not null, subtitle text not null default '',
  origin text not null default 'builtin' check (origin in ('builtin', 'added'))
);
create table if not exists public.content_passages (
  id text primary key, title text not null default '', section text not null default '', body text not null default '', source text not null default ''
);

-- ---------------------------------------------------------------- state of the normalized content
create table if not exists public.cms_content_state (
  id           integer primary key default 1 check (id = 1),
  version      integer not null default 1 check (version >= 1),         -- bumped by every content change (whole-document publish and item edits)
  present_keys text[] not null default '{}',                             -- top-level keys the document had (so an absent list stays absent)
  extra        jsonb not null default '{}' check (jsonb_typeof(extra) = 'object'), -- top-level keys the model does not manage (opponents, league, ...)
  updated_by   uuid references public.auth_accounts (user_id) on delete set null,
  updated_at   timestamptz not null default now()
);

create table if not exists public.cms_settings (
  key text primary key, value text not null default '', updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- content entities
create table if not exists public.cms_questions (
  id text primary key check (char_length(id) between 1 and 200),
  position integer not null check (position >= 0),
  subject_id text, topic text, stem text, options text[], answer integer, explanation text, refs text[],
  passage_id text, section text, difficulty integer, chosen_pct integer, memory_trick text,
  extra jsonb not null default '{}' check (jsonb_typeof(extra) = 'object'),
  row_version integer not null default 1 check (row_version >= 1),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.auth_accounts (user_id) on delete set null,
  constraint cms_questions_answer_in_options check (answer is null or options is null or (answer >= 0 and answer < cardinality(options)))
);
create index if not exists cms_questions_position_idx on public.cms_questions (position);
create index if not exists cms_questions_subject_idx on public.cms_questions (subject_id) where subject_id is not null;
create index if not exists cms_questions_passage_idx on public.cms_questions (passage_id) where passage_id is not null;

create table if not exists public.cms_flashcards (
  id text primary key check (char_length(id) between 1 and 200), position integer not null check (position >= 0),
  front text, back text, subject_id text, ref text,
  extra jsonb not null default '{}' check (jsonb_typeof(extra) = 'object'), row_version integer not null default 1 check (row_version >= 1),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.auth_accounts (user_id) on delete set null
);
create index if not exists cms_flashcards_position_idx on public.cms_flashcards (position);

create table if not exists public.cms_tips (
  id text primary key check (char_length(id) between 1 and 200), position integer not null check (position >= 0),
  title text, body text, ref text, category text, date text, example text,
  extra jsonb not null default '{}' check (jsonb_typeof(extra) = 'object'), row_version integer not null default 1 check (row_version >= 1),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.auth_accounts (user_id) on delete set null
);
create index if not exists cms_tips_position_idx on public.cms_tips (position);

-- old-vs-new law pairs have no id in the document: they get a generated key and are ordered by position
create table if not exists public.cms_old_new (
  id integer generated always as identity primary key, position integer not null check (position >= 0),
  old_ref text, new_ref text, topic text, change text,
  extra jsonb not null default '{}' check (jsonb_typeof(extra) = 'object'), row_version integer not null default 1 check (row_version >= 1),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.auth_accounts (user_id) on delete set null
);
create index if not exists cms_old_new_position_idx on public.cms_old_new (position);

create table if not exists public.cms_acts (
  id text primary key check (char_length(id) between 1 and 200), position integer not null check (position >= 0),
  code text, title text, subtitle text, year integer, replaces text, kind text,
  has_sections boolean not null default true,
  extra jsonb not null default '{}' check (jsonb_typeof(extra) = 'object'), row_version integer not null default 1 check (row_version >= 1),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.auth_accounts (user_id) on delete set null
);
create index if not exists cms_acts_position_idx on public.cms_acts (position);

create table if not exists public.cms_act_sections (
  act_id text not null references public.cms_acts (id) on delete cascade,
  id text not null check (char_length(id) between 1 and 200),
  position integer not null check (position >= 0),
  number text, title text, plain text, part text, text text, old_ref text, example text, keywords text[],
  extra jsonb not null default '{}' check (jsonb_typeof(extra) = 'object'),
  primary key (act_id, id)
);
create index if not exists cms_act_sections_order_idx on public.cms_act_sections (act_id, position);

create table if not exists public.cms_feed_items (
  id text primary key check (char_length(id) between 1 and 200), position integer not null check (position >= 0),
  kind text, title text, summary text, body text[], date text, read_min integer, source text, court text, tags text[], takeaway text,
  extra jsonb not null default '{}' check (jsonb_typeof(extra) = 'object'), row_version integer not null default 1 check (row_version >= 1),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.auth_accounts (user_id) on delete set null
);
create index if not exists cms_feed_position_idx on public.cms_feed_items (position);
create index if not exists cms_feed_kind_idx on public.cms_feed_items (kind) where kind is not null;

create table if not exists public.cms_judgments (
  id text primary key check (char_length(id) between 1 and 200), position integer not null check (position >= 0),
  title text, court text, date text, bench text, citation text, summary text, facts text, issue text, held text,
  why_it_matters text, outcome text, read_seconds integer, has_question_ids boolean not null default true,
  extra jsonb not null default '{}' check (jsonb_typeof(extra) = 'object'), row_version integer not null default 1 check (row_version >= 1),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.auth_accounts (user_id) on delete set null
);
create index if not exists cms_judgments_position_idx on public.cms_judgments (position);
create table if not exists public.cms_judgment_questions (
  judgment_id text not null references public.cms_judgments (id) on delete cascade,
  position integer not null check (position >= 0),
  question_id text not null references public.cms_questions (id) on delete restrict,
  primary key (judgment_id, position)
);
create index if not exists cms_judgment_questions_question_idx on public.cms_judgment_questions (question_id);

create table if not exists public.cms_exams (
  id text primary key check (char_length(id) between 1 and 200), position integer not null check (position >= 0),
  kind text, title text, subtitle text, duration_min integer, instructions text[],
  correct_marks double precision, negative_marks double precision, free_to_attempt boolean, past_paper boolean, participants integer,
  has_sections boolean not null default true,
  extra jsonb not null default '{}' check (jsonb_typeof(extra) = 'object'), row_version integer not null default 1 check (row_version >= 1),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.auth_accounts (user_id) on delete set null
);
create index if not exists cms_exams_position_idx on public.cms_exams (position);
create index if not exists cms_exams_kind_idx on public.cms_exams (kind) where kind is not null;
create table if not exists public.cms_exam_sections (
  exam_id text not null references public.cms_exams (id) on delete cascade,
  position integer not null check (position >= 0),
  name text, has_question_ids boolean not null default true,
  extra jsonb not null default '{}' check (jsonb_typeof(extra) = 'object'),
  primary key (exam_id, position)
);
create table if not exists public.cms_exam_section_questions (
  exam_id text not null, section_position integer not null, position integer not null check (position >= 0),
  question_id text not null references public.cms_questions (id) on delete restrict,
  primary key (exam_id, section_position, position),
  foreign key (exam_id, section_position) references public.cms_exam_sections (exam_id, position) on delete cascade
);
create index if not exists cms_exam_section_questions_question_idx on public.cms_exam_section_questions (question_id);

create table if not exists public.cms_daily_quizzes (
  id text primary key check (char_length(id) between 1 and 200), position integer not null check (position >= 0),
  date text, title text, chip text, minutes integer, xp integer, has_question_ids boolean not null default true,
  extra jsonb not null default '{}' check (jsonb_typeof(extra) = 'object'), row_version integer not null default 1 check (row_version >= 1),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.auth_accounts (user_id) on delete set null
);
create index if not exists cms_daily_quizzes_position_idx on public.cms_daily_quizzes (position);
create table if not exists public.cms_daily_quiz_questions (
  quiz_id text not null references public.cms_daily_quizzes (id) on delete cascade,
  position integer not null check (position >= 0),
  question_id text not null references public.cms_questions (id) on delete restrict,
  primary key (quiz_id, position)
);
create index if not exists cms_daily_quiz_questions_question_idx on public.cms_daily_quiz_questions (question_id);

-- ---------------------------------------------------------------- audit trail of item-level changes
create table if not exists public.cms_audit_log (
  id bigint generated always as identity primary key,
  entity text not null check (char_length(entity) between 1 and 60),
  entity_id text not null check (char_length(entity_id) between 1 and 200),
  action text not null check (action in ('create', 'update', 'delete', 'import', 'setting')),
  actor_id uuid references public.auth_accounts (user_id) on delete set null,
  actor_email text,                       -- copied at the time of the change (survives account deletion), like cms_content_history
  content_version integer,
  before jsonb, after jsonb,
  changed_at timestamptz not null default now()
);
create index if not exists cms_audit_entity_idx on public.cms_audit_log (entity, entity_id, changed_at desc);
create index if not exists cms_audit_time_idx on public.cms_audit_log (changed_at desc);

alter table public.content_goals enable row level security;
alter table public.content_subjects enable row level security;
alter table public.content_passages enable row level security;
alter table public.cms_content_state enable row level security;
alter table public.cms_settings enable row level security;
alter table public.cms_questions enable row level security;
alter table public.cms_flashcards enable row level security;
alter table public.cms_tips enable row level security;
alter table public.cms_old_new enable row level security;
alter table public.cms_acts enable row level security;
alter table public.cms_act_sections enable row level security;
alter table public.cms_feed_items enable row level security;
alter table public.cms_judgments enable row level security;
alter table public.cms_judgment_questions enable row level security;
alter table public.cms_exams enable row level security;
alter table public.cms_exam_sections enable row level security;
alter table public.cms_exam_section_questions enable row level security;
alter table public.cms_daily_quizzes enable row level security;
alter table public.cms_daily_quiz_questions enable row level security;
alter table public.cms_audit_log enable row level security;

-- ---------------------------------------------------------------- seed data (generated from backend/src/data/seed/builtin.json; "clat" subject added)
insert into public.content_goals (id, code, title, subtitle) values ('clat', 'CLAT', 'CLAT / AILET', 'Law school entrance') on conflict (id) do nothing;
insert into public.content_goals (id, code, title, subtitle) values ('llb', 'LLB', 'LLB semesters', '3-year or 5-year course') on conflict (id) do nothing;
insert into public.content_goals (id, code, title, subtitle) values ('aibe', 'AIBE', 'AIBE', 'Bar exam to practise') on conflict (id) do nothing;
insert into public.content_goals (id, code, title, subtitle) values ('jud', 'JUD', 'Judiciary exams', 'PCS-J, HJS, APO') on conflict (id) do nothing;
insert into public.content_goals (id, code, title, subtitle) values ('cs', 'CS', 'CS / CA law papers', 'Company law, contracts') on conflict (id) do nothing;
insert into public.content_goals (id, code, title, subtitle) values ('me', 'ME', 'Just curious', 'Know my rights') on conflict (id) do nothing;
insert into public.content_subjects (id, code, title, subtitle, origin) values ('coi', 'COI', 'Constitution of India', 'Fundamental Rights, Directive Principles, remedies', 'builtin') on conflict (id) do nothing;
insert into public.content_subjects (id, code, title, subtitle, origin) values ('bns', 'BNS', 'Bharatiya Nyaya Sanhita', 'Replaced the IPC from 1 July 2024', 'builtin') on conflict (id) do nothing;
insert into public.content_subjects (id, code, title, subtitle, origin) values ('bnss', 'BNSS', 'Bharatiya Nagarik Suraksha Sanhita', 'Criminal procedure; replaced the CrPC', 'builtin') on conflict (id) do nothing;
insert into public.content_subjects (id, code, title, subtitle, origin) values ('bsa', 'BSA', 'Bharatiya Sakshya Adhiniyam', 'Law of evidence; replaced the Evidence Act', 'builtin') on conflict (id) do nothing;
insert into public.content_subjects (id, code, title, subtitle, origin) values ('ica', 'ICA', 'Contract Act, 1872', 'Formation, performance, breach', 'builtin') on conflict (id) do nothing;
insert into public.content_subjects (id, code, title, subtitle, origin) values ('torts', 'TRT', 'Law of Torts', 'Negligence, nuisance, defamation', 'builtin') on conflict (id) do nothing;
insert into public.content_subjects (id, code, title, subtitle, origin) values ('clat', 'CLAT', 'CLAT / AILET', 'Law school entrance (existing CLAT questions)', 'added') on conflict (id) do nothing;
insert into public.content_passages (id, title, section, body, source) values ('p-eng-1', 'Reading: Open courts', 'English Language', 'The principle of open justice requires that courts conduct their business in public. It is not a mere formality. Public scrutiny of hearings acts as a check on the exercise of judicial power, and it helps people to understand why a decision was made. When a judgment is delivered in a closed room, the losing party may suspect bias even if none exists.

Yet openness has limits. Courts may sit in camera to protect the identity of a child, to safeguard national security, or to shield a victim of sexual violence from further trauma. These exceptions are narrow, and a court that invokes them must give reasons. In recent years live streaming of hearings has widened access, but it has also raised concerns: a casual remark by a judge, taken out of context, can travel across the country in minutes.', 'Practice passage (original)') on conflict (id) do nothing;
insert into public.content_passages (id, title, section, body, source) values ('p-eng-2', 'Reading: Legal aid', 'English Language', 'Legal aid is often described as charity, but a better description is that it is a condition of justice. A person who cannot afford a lawyer cannot meaningfully claim rights that exist only on paper. The Constitution directs the State to ensure that the legal system promotes justice on the basis of equal opportunity, and to provide free legal aid so that no citizen is denied justice because of economic or other disabilities.

In practice, the quality of aid depends on the lawyer. Panel lawyers are paid modest fees and may handle dozens of matters at once. Reformers argue that legal aid should be organised as a public defender service, with salaried lawyers who build experience and are accountable for outcomes.', 'Practice passage (original)') on conflict (id) do nothing;
insert into public.content_passages (id, title, section, body, source) values ('p-ca-1', 'Current affairs: New criminal laws', 'Current Affairs & GK', 'Three new criminal laws came into force on 1 July 2024: the Bharatiya Nyaya Sanhita, the Bharatiya Nagarik Suraksha Sanhita and the Bharatiya Sakshya Adhiniyam. They replace the Indian Penal Code, 1860, the Code of Criminal Procedure, 1973 and the Indian Evidence Act, 1872. Among the changes are the recognition of community service as a punishment, a new offence of organised crime, mandatory forensic visits to crime scenes for serious offences, and electronic filing of FIRs and summons.', 'Practice passage (original)') on conflict (id) do nothing;
insert into public.content_passages (id, title, section, body, source) values ('p-leg-1', 'Legal reasoning: Offer and acceptance', 'Legal Reasoning', 'Principle: A contract is formed when a proposal is accepted. A proposal is made when one person signifies to another his willingness to do or abstain from doing something, with a view to obtaining the other''s assent. An acceptance must be absolute and unqualified. A person who adds new terms in reply is making a counter-offer, which rejects the original offer.', 'Practice passage (original)') on conflict (id) do nothing;
insert into public.content_passages (id, title, section, body, source) values ('p-leg-2', 'Legal reasoning: Negligence', 'Legal Reasoning', 'Principle: A person is liable in negligence if (a) he owes a duty of care to another, (b) he breaches that duty by failing to take reasonable care, and (c) the other suffers damage that is caused by the breach and is not too remote. A duty of care is owed to those who are reasonably foreseeable as likely to be affected by one''s act.', 'Practice passage (original)') on conflict (id) do nothing;
insert into public.content_passages (id, title, section, body, source) values ('p-leg-3', 'Legal reasoning: Defamation', 'Legal Reasoning', 'Principle: Defamation is the publication of a false statement that lowers a person''s reputation in the estimation of right-thinking members of society. Truth published for the public good is a defence. Publication means communication to at least one person other than the person defamed.', 'Practice passage (original)') on conflict (id) do nothing;
insert into public.content_passages (id, title, section, body, source) values ('p-log-1', 'Logical reasoning: Arrangement', 'Logical Reasoning', 'Five advocates, Asha, Bilal, Charu, Dev and Esha, argue five different matters on five consecutive days, Monday to Friday, each on one day. Asha argues before Charu. Dev argues on Wednesday. Bilal argues the day after Esha. Charu does not argue on Friday.', 'Practice passage (original)') on conflict (id) do nothing;

-- ---------------------------------------------------------------- ROLLBACK (manual; only when nothing depends on the new tables)
--   drop table if exists public.cms_audit_log, public.cms_daily_quiz_questions, public.cms_daily_quizzes, public.cms_exam_section_questions,
--     public.cms_exam_sections, public.cms_exams, public.cms_judgment_questions, public.cms_judgments, public.cms_feed_items, public.cms_act_sections,
--     public.cms_acts, public.cms_old_new, public.cms_tips, public.cms_flashcards, public.cms_questions, public.cms_settings, public.cms_content_state,
--     public.content_passages, public.content_subjects, public.content_goals;
