-- PROPOSED, NOT APPLIED. Quiz sessions, server-side scoring, reward ledger, streaks, achievements.
create table if not exists public.quiz_sessions (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.user_profiles (user_id) on delete cascade,
  kind               text not null check (kind in ('daily', 'lesson', 'subject', 'judgment')),
  ref_id             text,                       -- lesson id / subject id / judgment id / daily quiz id
  question_ids       jsonb not null,             -- ordered ids of the questions served for this session
  status             text not null default 'active' check (status in ('active', 'completed', 'expired', 'abandoned')),
  started_at         timestamptz not null default now(),
  expires_at         timestamptz not null,
  completed_at       timestamptz,
  total              integer not null check (total > 0),
  correct            integer check (correct >= 0),
  score              integer check (score >= 0),
  time_taken_seconds integer check (time_taken_seconds >= 0),
  local_day          date                        -- calendar day (application timezone) of completion
);
create index if not exists quiz_sessions_user_started_idx on public.quiz_sessions (user_id, started_at desc);
create index if not exists quiz_sessions_user_status_idx on public.quiz_sessions (user_id, status);

create table if not exists public.quiz_session_answers (
  session_id   uuid not null references public.quiz_sessions (id) on delete cascade,
  question_id  text not null,
  seq          integer not null,                 -- order answered (used for combo calculation)
  chosen_index smallint not null check (chosen_index >= 0),
  is_correct   boolean not null,
  answered_at  timestamptz not null default now(),
  primary key (session_id, question_id)          -- one answer per question: no duplicate submissions
);

create table if not exists public.user_stats (
  user_id            uuid primary key references public.user_profiles (user_id) on delete cascade,
  xp_total           integer not null default 0 check (xp_total >= 0),
  coins_total        integer not null default 0 check (coins_total >= 0),
  questions_answered integer not null default 0,
  correct_answers    integer not null default 0,
  sessions_completed integer not null default 0,
  current_streak     integer not null default 0,
  longest_streak     integer not null default 0,
  last_activity_date date,
  updated_at         timestamptz not null default now()
);

create table if not exists public.streak_days (
  user_id    uuid not null references public.user_profiles (user_id) on delete cascade,
  day        date not null,
  session_id uuid references public.quiz_sessions (id) on delete set null,
  primary key (user_id, day)                     -- a day can only count once
);

-- Append-only ledger. The unique key makes every reward idempotent (no repeated claims).
create table if not exists public.reward_transactions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.user_profiles (user_id) on delete cascade,
  kind        text not null check (kind in ('xp', 'coins')),
  amount      integer not null check (amount <> 0),
  reason      text not null,
  source_type text not null,
  source_id   text not null,
  created_at  timestamptz not null default now(),
  unique (user_id, kind, reason, source_type, source_id)
);
create index if not exists reward_transactions_user_idx on public.reward_transactions (user_id, created_at desc);

create table if not exists public.user_achievements (
  user_id        uuid not null references public.user_profiles (user_id) on delete cascade,
  achievement_id text not null,                  -- id from the achievement catalogue (a1..a9)
  progress       integer not null default 0,
  unlocked_at    timestamptz,
  updated_at     timestamptz not null default now(),
  primary key (user_id, achievement_id)
);

alter table public.quiz_sessions enable row level security;
alter table public.quiz_session_answers enable row level security;
alter table public.user_stats enable row level security;
alter table public.streak_days enable row level security;
alter table public.reward_transactions enable row level security;
alter table public.user_achievements enable row level security;
