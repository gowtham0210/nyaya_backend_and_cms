-- Nyaya Kural: Supabase schema + security rules (one table per content type).
-- Run in the Supabase dashboard: SQL Editor -> New query -> paste -> Run.
-- Safe to run again.

-- 1. Accounts -----------------------------------------------------------------

-- Everyone who may edit content in the CMS.
create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);

-- One row per app install / learner.
create table if not exists public.learners (
  id            uuid primary key references auth.users (id) on delete cascade,
  data          jsonb not null default '{}'::jsonb,
  registered_at timestamptz not null default now(),
  last_seen     timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

-- 2. Content tables -------------------------------------------------------------

create table if not exists public.questions (
  id text primary key, subject_id text, topic text, stem text not null,
  options jsonb not null default '[]', answer int not null default 0, explanation text,
  refs jsonb not null default '[]', passage_id text, section text,
  difficulty int default 1, chosen_pct int default 0, memory_trick text,
  sort_order int not null default 0
);

create table if not exists public.flashcards (
  id text primary key, front text not null, back text, subject_id text, ref text,
  sort_order int not null default 0
);

create table if not exists public.tips (
  id text primary key, title text not null, body text, ref text, category text,
  date text, example text, sort_order int not null default 0
);

create table if not exists public.old_new_law (
  sort_order int primary key, old_ref text, new_ref text, topic text, change text
);

create table if not exists public.acts (
  id text primary key, code text, title text not null, subtitle text, year int,
  replaces text, kind text, sort_order int not null default 0
);

create table if not exists public.law_sections (
  act_id text not null references public.acts (id) on delete cascade,
  id text not null, number text, title text, plain text, part text, "text" text,
  old_ref text, example text, keywords jsonb not null default '[]',
  sort_order int not null default 0,
  primary key (act_id, id)
);

create table if not exists public.daily_quizzes (
  id text primary key, date text, title text, chip text,
  question_ids jsonb not null default '[]', minutes int, xp int,
  sort_order int not null default 0
);

create table if not exists public.judgments (
  id text primary key, title text not null, court text, date text, bench text,
  citation text, summary text, facts text, issue text, held text,
  why_it_matters text, outcome text, read_seconds int,
  question_ids jsonb not null default '[]', sort_order int not null default 0
);

create table if not exists public.feed_items (
  id text primary key, kind text, title text not null, summary text,
  body jsonb not null default '[]', date text, read_min int, source text,
  court text, tags jsonb not null default '[]', takeaway text,
  sort_order int not null default 0
);

create table if not exists public.exams (
  id text primary key, kind text, title text not null, subtitle text,
  duration_min int, sections jsonb not null default '[]',
  instructions jsonb not null default '[]', correct_marks numeric,
  negative_marks numeric, free_to_attempt boolean, past_paper boolean,
  participants int, sort_order int not null default 0
);

create table if not exists public.opponents (
  sort_order int primary key, name text not null, city text, xp int, won int, lost int
);

create table if not exists public.league_players (
  sort_order int primary key, name text not null, city text, xp int
);

-- Single values: starter profile, featured judgment, "initialised" marker.
create table if not exists public.app_settings (
  key text primary key, value jsonb
);

-- The old single-document table is replaced by the tables above.
drop table if exists public.cms_content;

-- 3. Privileges and Row Level Security ------------------------------------------------

grant usage on schema public to anon, authenticated;

alter table public.admins   enable row level security;
alter table public.learners enable row level security;

drop policy if exists "admins read self" on public.admins;
create policy "admins read self" on public.admins
  for select to authenticated using (user_id = auth.uid());
grant select on public.admins to authenticated;

-- learners: a learner creates/updates only their own row; admins list/delete.
drop policy if exists "learner insert own" on public.learners;
create policy "learner insert own" on public.learners
  for insert to authenticated with check (id = auth.uid());
drop policy if exists "learner update own" on public.learners;
create policy "learner update own" on public.learners
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
drop policy if exists "learner admin read" on public.learners;
create policy "learner admin read" on public.learners
  for select to authenticated using (public.is_admin());
drop policy if exists "learner admin delete" on public.learners;
create policy "learner admin delete" on public.learners
  for delete to authenticated using (public.is_admin());
grant select, insert, update, delete on public.learners to authenticated;

-- content tables: the app (anyone) reads; only admins write.
do $$
declare t text;
begin
  foreach t in array array[
    'questions','flashcards','tips','old_new_law','acts','law_sections','daily_quizzes',
    'judgments','feed_items','exams','opponents','league_players','app_settings'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "public read" on public.%I', t);
    execute format('create policy "public read" on public.%I for select to anon, authenticated using (true)', t);
    execute format('drop policy if exists "admin write" on public.%I', t);
    execute format('create policy "admin write" on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t);
    execute format('grant select on public.%I to anon, authenticated', t);
    execute format('grant insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- 4. Make yourself an admin ---------------------------------------------------------
-- Authentication -> Users -> Add user (tick "Auto Confirm User"), then:
--
--   insert into public.admins (user_id)
--   select id from auth.users where email = 'you@example.com'
--   on conflict do nothing;
