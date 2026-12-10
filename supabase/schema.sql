-- Nyaya Kural: Supabase schema + security rules.
-- Run once in the Supabase dashboard: SQL Editor -> New query -> paste -> Run.

-- 1. Tables ------------------------------------------------------------------

-- Everyone who may edit content in the CMS.
create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);

-- All CMS content (questions, exams, updates, ...) as one JSON document.
create table if not exists public.cms_content (
  id         int primary key default 1 check (id = 1),
  data       jsonb not null,
  updated_at timestamptz not null default now()
);

-- One row per app install / learner.
create table if not exists public.learners (
  id            uuid primary key references auth.users (id) on delete cascade,
  data          jsonb not null default '{}'::jsonb,
  registered_at timestamptz not null default now(),
  last_seen     timestamptz not null default now()
);

-- 2. Helper ------------------------------------------------------------------

create or replace function public.is_admin()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

-- 2b. Table privileges -----------------------------------------------------------
-- New Supabase projects do not grant API access automatically. These give the
-- API roles the right to *try*; the RLS policies below decide what is allowed.

grant usage on schema public to anon, authenticated;
grant select on public.cms_content to anon, authenticated;
grant insert, update on public.cms_content to authenticated;
grant select, insert, update, delete on public.learners to authenticated;
grant select on public.admins to authenticated;

-- 3. Row Level Security ---------------------------------------------------------

alter table public.admins      enable row level security;
alter table public.cms_content enable row level security;
alter table public.learners    enable row level security;

-- admins: you can only see your own row; nobody edits it from the API.
drop policy if exists "admins read self" on public.admins;
create policy "admins read self" on public.admins
  for select to authenticated using (user_id = auth.uid());

-- content: the app (anyone) reads it; only admins write it.
drop policy if exists "content public read" on public.cms_content;
create policy "content public read" on public.cms_content
  for select to anon, authenticated using (true);

drop policy if exists "content admin insert" on public.cms_content;
create policy "content admin insert" on public.cms_content
  for insert to authenticated with check (public.is_admin());

drop policy if exists "content admin update" on public.cms_content;
create policy "content admin update" on public.cms_content
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- learners: a learner can create/update only their own row;
-- only admins can list or delete learners.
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

-- 4. Make yourself an admin ---------------------------------------------------------
-- First create your login: Authentication -> Users -> Add user -> Create new user
-- (tick "Auto Confirm User"). Then run this with YOUR email:
--
--   insert into public.admins (user_id)
--   select id from auth.users where email = 'you@example.com'
--   on conflict do nothing;
