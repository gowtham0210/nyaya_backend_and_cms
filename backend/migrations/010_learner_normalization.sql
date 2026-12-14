-- Phase 9 / B3: learner-side normalization. EXPAND ONLY: new tables, backfills, triggers and NOT VALID constraints. Nothing is dropped.
--
-- DATA THIS MIGRATION CHANGES IN EXISTING ROWS (everything else is only added). Each change is recorded BEFORE it is made in
-- public.migration_archive_010 (table, user id, column, original value, new value, reason), in the same transaction, so it can be undone:
--   user_profiles.goal_id   set to user_settings.goal_id            when both differ and the settings row was updated later than the profile
--   user_settings.goal_id   set to user_profiles.goal_id            when both still differ (the profile is the source)
--   user_profiles.email     set to auth_accounts.email              when the account has an e-mail, the profile is not deleted and the two differ
-- No other existing value is modified. The archive table is never dropped by the rollback and is kept until you decide to remove it.
-- Run the read-only checks in backend/verification/pre-010-verify.sql FIRST; they list how many rows will be archived and every row that
-- would break a new constraint.
-- Requires 003, 005, 006, 007. Every step is repeatable (if not exists / on conflict do nothing / drop trigger if exists).
--
-- What it fixes (docs/DATABASE_NORMALIZATION_AUDIT.md):
--   battle_answers.question_id        2NF: depends on (battle_id, round) only      -> battle_questions + composite FK
--   quiz_sessions.question_ids        1NF: ordered list in one column              -> quiz_session_questions + FK from answers
--   exam_attempts.sections            1NF: nested list in jsonb                    -> exam_attempt_sections / exam_attempt_questions + FK from answers
--   league_season_results.participants 3NF: depends on (season_id, tier_index)      -> league_season_tiers + composite FK
--   auth_refresh_tokens (family)      3NF: user/device repeat per token            -> auth_sessions + FK from tokens
--   user_settings.goal_id             duplicate of user_profiles.goal_id           -> profile is the source; trigger keeps settings equal
--   user_profiles.email               duplicate of auth_accounts.email             -> trigger mirrors account e-mail changes into the profile
--   status / deleted_at               implicit rule                                -> CHECK (NOT VALID)
-- The old columns stay (the application still writes them in the same transaction as the new rows). They are removed only in a later,
-- separately approved "contract" step after the verification queries in docs/PHASE9_B3_LEARNER_NORMALIZATION.md return zero rows.
--
-- NOT VALID constraints are enforced for every new or changed row at once; existing rows are checked by
--   ALTER TABLE ... VALIDATE CONSTRAINT <name>;   (the verification queries in the doc find offending rows first)
-- Rollback (manual): see the end of this file.

-- ---------------------------------------------------------------- battles
create table if not exists public.battle_questions (
  battle_id   uuid not null references public.battles (id) on delete cascade,
  round       smallint not null check (round >= 1),
  question_id text not null check (char_length(question_id) between 1 and 200),
  primary key (battle_id, round),
  unique (battle_id, round, question_id)
);
insert into public.battle_questions (battle_id, round, question_id)
select b.id, e.ord::smallint, e.q from public.battles b
  cross join lateral jsonb_array_elements_text(b.question_ids) with ordinality as e(q, ord)
 where jsonb_typeof(b.question_ids) = 'array'
on conflict do nothing;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'battle_answers_question_fk') then
    alter table public.battle_answers add constraint battle_answers_question_fk
      foreign key (battle_id, round, question_id) references public.battle_questions (battle_id, round, question_id) not valid;
  end if;
end $$;

-- ---------------------------------------------------------------- quiz sessions
create table if not exists public.quiz_session_questions (
  session_id  uuid not null references public.quiz_sessions (id) on delete cascade,
  position    smallint not null check (position >= 1),
  question_id text not null check (char_length(question_id) between 1 and 200),
  primary key (session_id, position),
  unique (session_id, question_id)
);
insert into public.quiz_session_questions (session_id, position, question_id)
select distinct on (s.id, e.q) s.id, e.ord::smallint, e.q from public.quiz_sessions s
  cross join lateral jsonb_array_elements_text(s.question_ids) with ordinality as e(q, ord)
 where jsonb_typeof(s.question_ids) = 'array'
 order by s.id, e.q, e.ord
on conflict do nothing;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'quiz_session_answers_question_fk') then
    alter table public.quiz_session_answers add constraint quiz_session_answers_question_fk
      foreign key (session_id, question_id) references public.quiz_session_questions (session_id, question_id) not valid;
  end if;
end $$;

-- ---------------------------------------------------------------- exam attempts (snapshot of the structure, as rows)
create table if not exists public.exam_attempt_sections (
  attempt_id uuid not null references public.exam_attempts (id) on delete cascade,
  position   smallint not null check (position >= 0),
  name       text not null default '',
  primary key (attempt_id, position)
);
create table if not exists public.exam_attempt_questions (
  attempt_id       uuid not null references public.exam_attempts (id) on delete cascade,
  question_id      text not null check (char_length(question_id) between 1 and 200),
  section_position smallint not null check (section_position >= 0),
  position         smallint not null check (position >= 0),
  primary key (attempt_id, question_id),
  unique (attempt_id, section_position, position),
  foreign key (attempt_id, section_position) references public.exam_attempt_sections (attempt_id, position) on delete cascade
);
insert into public.exam_attempt_sections (attempt_id, position, name)
select a.id, (s.ord - 1)::smallint, coalesce(s.sec ->> 'name', '') from public.exam_attempts a
  cross join lateral jsonb_array_elements(a.sections) with ordinality as s(sec, ord)
 where jsonb_typeof(a.sections) = 'array'
on conflict do nothing;
-- a question that appears in two sections of one attempt is kept once, at its first place (answers are keyed by question)
insert into public.exam_attempt_questions (attempt_id, question_id, section_position, position)
select distinct on (a.id, q.qid) a.id, q.qid, (s.ord - 1)::smallint, (q.qord - 1)::smallint from public.exam_attempts a
  cross join lateral jsonb_array_elements(a.sections) with ordinality as s(sec, ord)
  cross join lateral jsonb_array_elements_text(case when jsonb_typeof(s.sec -> 'questionIds') = 'array' then s.sec -> 'questionIds' else '[]'::jsonb end) with ordinality as q(qid, qord)
 where jsonb_typeof(a.sections) = 'array'
 order by a.id, q.qid, s.ord, q.qord
on conflict do nothing;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'exam_attempt_answers_question_fk') then
    alter table public.exam_attempt_answers add constraint exam_attempt_answers_question_fk
      foreign key (attempt_id, question_id) references public.exam_attempt_questions (attempt_id, question_id) not valid;
  end if;
end $$;

-- ---------------------------------------------------------------- league seasons
create table if not exists public.league_season_tiers (
  season_id    uuid not null references public.league_seasons (id) on delete cascade,
  tier_index   smallint not null check (tier_index between 0 and 5),
  participants integer not null check (participants >= 1),
  primary key (season_id, tier_index),
  unique (season_id, tier_index, participants)
);
insert into public.league_season_tiers (season_id, tier_index, participants)
select season_id, tier_index, max(participants) from public.league_season_results group by season_id, tier_index
on conflict do nothing;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'league_season_results_tier_fk') then
    alter table public.league_season_results add constraint league_season_results_tier_fk
      foreign key (season_id, tier_index, participants) references public.league_season_tiers (season_id, tier_index, participants) not valid;
  end if;
end $$;

-- ---------------------------------------------------------------- login sessions
-- id = the refresh-token family id, so every issued refresh token and every access token (claim `sid`) stays valid.
create table if not exists public.auth_sessions (
  id             uuid primary key,
  user_id        uuid not null references public.auth_accounts (user_id) on delete cascade,
  device         text check (device is null or char_length(device) <= 200),
  created_at     timestamptz not null default now(),
  last_used_at   timestamptz,
  revoked_at     timestamptz,
  revoked_reason text check (revoked_reason is null or revoked_reason in ('logout', 'logout_all', 'reuse_detected', 'password_changed', 'deactivated', 'deleted', 'admin')),
  constraint auth_sessions_reason_needs_revocation check (revoked_reason is null or revoked_at is not null)
);
create index if not exists auth_sessions_user_idx on public.auth_sessions (user_id) where revoked_at is null;
insert into public.auth_sessions (id, user_id, device, created_at, last_used_at, revoked_at, revoked_reason)
select t.family_id, (array_agg(t.user_id order by t.created_at))[1], (array_agg(t.device order by t.created_at))[1], min(t.created_at), max(t.last_used_at),
       case when bool_and(t.revoked_at is not null) then max(t.revoked_at) end,
       case when bool_and(t.revoked_at is not null) then nullif((array_agg(t.revoked_reason order by t.revoked_at desc))[1], 'rotated') end
  from public.auth_refresh_tokens t group by t.family_id
on conflict (id) do nothing;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'auth_refresh_tokens_session_fk') then
    alter table public.auth_refresh_tokens add constraint auth_refresh_tokens_session_fk
      foreign key (family_id) references public.auth_sessions (id) on delete cascade not valid;
  end if;
end $$;

-- ---------------------------------------------------------------- duplicated facts
-- Original values are saved first. One row per (table, user, column, reason); re-running never overwrites an archived original.
create table if not exists public.migration_archive_010 (
  id             bigint generated always as identity primary key,
  table_name     text not null check (table_name in ('user_profiles', 'user_settings')),
  user_id        uuid not null,
  column_name    text not null check (column_name in ('goal_id', 'email')),
  original_value text,
  new_value      text,
  reason         text not null,
  archived_at    timestamptz not null default now(),
  unique (table_name, user_id, column_name, reason)
);
alter table public.migration_archive_010 enable row level security;

-- Goal: user_profiles.goal_id is the source. Rows that differ today are resolved in favour of the row that was changed last
-- (ties: the profile).
insert into public.migration_archive_010 (table_name, user_id, column_name, original_value, new_value, reason)
select 'user_profiles', p.user_id, 'goal_id', p.goal_id, s.goal_id, 'goal differed from user_settings and the settings row was updated later than the profile'
  from public.user_profiles p join public.user_settings s on s.user_id = p.user_id
 where s.goal_id is distinct from p.goal_id and s.updated_at > p.updated_at
on conflict do nothing;
update public.user_profiles p set goal_id = s.goal_id
  from public.user_settings s where s.user_id = p.user_id and s.goal_id is distinct from p.goal_id and s.updated_at > p.updated_at;
insert into public.migration_archive_010 (table_name, user_id, column_name, original_value, new_value, reason)
select 'user_settings', s.user_id, 'goal_id', s.goal_id, p.goal_id, 'goal differed from user_profiles (the profile is the source)'
  from public.user_settings s join public.user_profiles p on p.user_id = s.user_id
 where s.goal_id is distinct from p.goal_id
on conflict do nothing;
update public.user_settings s set goal_id = p.goal_id
  from public.user_profiles p where p.user_id = s.user_id and s.goal_id is distinct from p.goal_id;

create or replace function public.sync_profile_goal_to_settings() returns trigger language plpgsql as $$
begin
  update public.user_settings set goal_id = new.goal_id where user_id = new.user_id and goal_id is distinct from new.goal_id;
  return new;
end $$;
drop trigger if exists user_profiles_goal_sync on public.user_profiles;
create trigger user_profiles_goal_sync after insert or update of goal_id on public.user_profiles
  for each row execute function public.sync_profile_goal_to_settings();

create or replace function public.force_settings_goal_from_profile() returns trigger language plpgsql as $$
begin
  new.goal_id := coalesce((select p.goal_id from public.user_profiles p where p.user_id = new.user_id), new.goal_id);
  return new;
end $$;
drop trigger if exists user_settings_goal_force on public.user_settings;
create trigger user_settings_goal_force before insert or update of goal_id on public.user_settings
  for each row execute function public.force_settings_goal_from_profile();

-- E-mail: the login (auth_accounts) is the source for accounts that have one; the profile copy follows it.
insert into public.migration_archive_010 (table_name, user_id, column_name, original_value, new_value, reason)
select 'user_profiles', p.user_id, 'email', p.email, a.email, 'profile e-mail differed from the login e-mail (auth_accounts is the source)'
  from public.user_profiles p join public.auth_accounts a on a.user_id = p.user_id
 where a.email is not null and p.status <> 'deleted' and p.email is distinct from a.email
on conflict do nothing;
update public.user_profiles p set email = a.email
  from public.auth_accounts a where a.user_id = p.user_id and a.email is not null and p.status <> 'deleted' and p.email is distinct from a.email;
create or replace function public.mirror_account_email_to_profile() returns trigger language plpgsql as $$
begin
  if new.email is not null then
    update public.user_profiles set email = new.email where user_id = new.user_id and status <> 'deleted' and email is distinct from new.email;
  end if;
  return new;
end $$;
drop trigger if exists auth_accounts_email_mirror on public.auth_accounts;
create trigger auth_accounts_email_mirror after insert or update of email on public.auth_accounts
  for each row execute function public.mirror_account_email_to_profile();

-- Lifecycle: a profile is 'deleted' exactly when it has a deletion time.
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'user_profiles_deleted_consistent') then
    alter table public.user_profiles add constraint user_profiles_deleted_consistent check ((status = 'deleted') = (deleted_at is not null)) not valid;
  end if;
end $$;

alter table public.battle_questions enable row level security;
alter table public.quiz_session_questions enable row level security;
alter table public.exam_attempt_sections enable row level security;
alter table public.exam_attempt_questions enable row level security;
alter table public.league_season_tiers enable row level security;
alter table public.auth_sessions enable row level security;

-- ---------------------------------------------------------------- ROLLBACK (manual, in this order; see docs/PHASE9_B3_LEARNER_NORMALIZATION.md)
--  The archive table is NOT dropped. Everything below is one transaction. Nothing in the new tables is needed to restore the old data:
--  the old columns were never dropped, and the three modified columns are restored from the archive.
--  1. drop the triggers first, otherwise restoring a profile goal would be copied into settings again:
--       drop trigger if exists user_profiles_goal_sync on public.user_profiles; drop trigger if exists user_settings_goal_force on public.user_settings;
--       drop trigger if exists auth_accounts_email_mirror on public.auth_accounts;
--  2. restore the original values (only rows archived by this migration; later user edits of other rows are untouched):
--       update public.user_profiles p set goal_id = a.original_value from public.migration_archive_010 a
--        where a.table_name = 'user_profiles' and a.column_name = 'goal_id' and a.user_id = p.user_id and p.goal_id = a.new_value;
--       update public.user_settings s set goal_id = a.original_value from public.migration_archive_010 a
--        where a.table_name = 'user_settings' and a.column_name = 'goal_id' and a.user_id = s.user_id and s.goal_id = a.new_value;
--       update public.user_profiles p set email = a.original_value from public.migration_archive_010 a
--        where a.table_name = 'user_profiles' and a.column_name = 'email' and a.user_id = p.user_id and p.email = a.new_value;
--     (the "= new_value" condition keeps a value the learner changed after the migration)
--  3. drop the constraints:
--       alter table public.battle_answers drop constraint if exists battle_answers_question_fk;
--       alter table public.quiz_session_answers drop constraint if exists quiz_session_answers_question_fk;
--       alter table public.exam_attempt_answers drop constraint if exists exam_attempt_answers_question_fk;
--       alter table public.league_season_results drop constraint if exists league_season_results_tier_fk;
--       alter table public.auth_refresh_tokens drop constraint if exists auth_refresh_tokens_session_fk;
--       alter table public.user_profiles drop constraint if exists user_profiles_deleted_consistent;
--  4. drop the functions and the new tables (never migration_archive_010):
--       drop function if exists public.sync_profile_goal_to_settings(), public.force_settings_goal_from_profile(), public.mirror_account_email_to_profile();
--       drop table if exists public.auth_sessions, public.league_season_tiers, public.exam_attempt_questions, public.exam_attempt_sections,
--         public.quiz_session_questions, public.battle_questions;
--  Note: sessions created or revoked after the migration exist only in auth_sessions as well as in auth_refresh_tokens (dual write), so dropping
--  auth_sessions loses nothing that the old columns do not also hold.
