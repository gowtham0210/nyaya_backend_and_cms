-- PROPOSED, NOT APPLIED. Mock exam attempts (CLAT, AIBE, judiciary) with server-side evaluation.
-- Exam definitions stay in the CMS document (cms_content.exams); only user attempts are stored here.
-- The exam's rules (duration, marks, negative marking) and structure are SNAPSHOTTED when an attempt starts,
-- so editing an exam in the CMS never changes an attempt that is already running or finished.
create table if not exists public.exam_attempts (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.user_profiles (user_id) on delete cascade,
  exam_id          text not null,
  exam_kind        text not null,                         -- clat | aibe | judiciary (from the exam record)
  title            text not null,
  status           text not null default 'in_progress' check (status in ('in_progress', 'submitted')),
  sections         jsonb not null,                        -- [{ name, questionIds: [] }] as at start
  total_questions  integer not null check (total_questions > 0),
  duration_min     integer not null check (duration_min > 0),
  correct_marks    numeric(8, 3) not null check (correct_marks > 0),
  negative_marks   numeric(8, 3) not null check (negative_marks >= 0),
  started_at       timestamptz not null default now(),
  expires_at       timestamptz not null,
  submitted_at     timestamptz,
  timed_out        boolean,                               -- true when finalized because time ran out
  correct          integer check (correct >= 0),
  wrong            integer check (wrong >= 0),
  skipped          integer check (skipped >= 0),
  score            numeric(10, 3),                        -- may be negative when negative marking applies
  max_score        numeric(10, 3),
  time_taken_seconds integer check (time_taken_seconds >= 0),
  section_scores   jsonb,
  check (expires_at > started_at)
);
create index if not exists exam_attempts_user_started_idx on public.exam_attempts (user_id, started_at desc);
create index if not exists exam_attempts_user_exam_idx on public.exam_attempts (user_id, exam_id, submitted_at);
-- One running attempt per exam per user: starting again resumes instead of creating duplicates.
create unique index if not exists exam_attempts_one_running_idx on public.exam_attempts (user_id, exam_id) where status = 'in_progress';

create table if not exists public.exam_attempt_answers (
  attempt_id        uuid not null references public.exam_attempts (id) on delete cascade,
  question_id       text not null,
  chosen_index      smallint check (chosen_index >= 0),    -- null = no answer (cleared, or only marked for review)
  marked_for_review boolean not null default false,
  is_correct        boolean,                               -- filled in only when the attempt is submitted
  updated_at        timestamptz not null default now(),
  primary key (attempt_id, question_id)
);

alter table public.exam_attempts enable row level security;
alter table public.exam_attempt_answers enable row level security;
