-- Quiz lifelines (50-50 and audience Poll). ADDITIVE ONLY: no existing table, column, row, grant or policy is changed.
-- Requires 003 (quiz_sessions) and 010 (quiz_session_answers question FK).
--
--   * quiz_session_lifelines holds one row per (session, question, lifeline): the stored result makes a retry return the SAME
--     answer, and counting rows per (session, lifeline) enforces the per-session limit (the application checks it under a lock).
--   * 50-50 stores the two wrong options it hid (hidden_indexes). The server then refuses an answer for a hidden option.
--   * Poll stores the percentages it showed. They are computed from real answers (quiz_session_answers), never authored.
--   * The index lets the poll count real votes for one question without scanning every answer.
-- Rollback: see the end of this file.

create table if not exists public.quiz_session_lifelines (
  session_id     uuid not null references public.quiz_sessions (id) on delete cascade,
  question_id    text not null,
  kind           text not null check (kind in ('fifty_fifty', 'poll')),
  hidden_indexes smallint[] check (hidden_indexes is null or cardinality(hidden_indexes) = 2),
  percentages    smallint[],
  sample_size    integer check (sample_size is null or sample_size >= 0),
  used_at        timestamptz not null default now(),
  primary key (session_id, question_id, kind),
  check ((kind = 'fifty_fifty' and hidden_indexes is not null and percentages is null)
      or (kind = 'poll' and percentages is not null and hidden_indexes is null))
);
create index if not exists quiz_session_lifelines_session_kind_idx on public.quiz_session_lifelines (session_id, kind);
create index if not exists quiz_session_answers_question_idx on public.quiz_session_answers (question_id, chosen_index);

alter table public.quiz_session_lifelines enable row level security;

-- Rollback (nothing else depends on these objects):
--   drop table if exists public.quiz_session_lifelines;
--   drop index if exists public.quiz_session_answers_question_idx;
--   delete from public.schema_migrations where name = '012_quiz_lifelines.sql';
