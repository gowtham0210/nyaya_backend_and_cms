-- Profile pictures. ADDITIVE ONLY: one new table; no existing table, column, row, grant or policy is changed.
-- Requires 001 (user_profiles).
--
--   * user_avatars holds one picture per learner (JPEG, PNG or WebP, at most 2 MB, checked by the application against the file's real
--     bytes). The bytes live in PostgreSQL so no object-storage service or credential is needed. user_profiles.avatar_url then holds the
--     picture's address, "/api/v1/avatars/<user id>?v=<version>", which every leaderboard / battle response already returns.
--   * Deleting the profile row removes the picture (on delete cascade); the application also removes it when an account is deleted.
-- Numbered 015 on purpose: 014 is reserved for another change in flight, so this one never clashes with it.
-- Rollback: see the end of this file.

-- user_id is the primary key: that is what allows only ONE active picture per learner and gives the lookup its index.
-- id is the picture record's own identifier, and created_at is when the learner first uploaded one (a replacement only
-- changes data, content_type, byte_size and updated_at).
create table if not exists public.user_avatars (
  user_id      uuid primary key references public.user_profiles (user_id) on delete cascade,
  id           uuid        not null default gen_random_uuid() unique,
  content_type text        not null check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  data         bytea       not null,
  byte_size    integer     not null check (byte_size > 0 and byte_size <= 2097152),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint user_avatars_size_matches_data check (byte_size = octet_length(data))
);

alter table public.user_avatars enable row level security;

-- Rollback (nothing else depends on this table; learners' avatar_url values pointing at it would then need clearing):
--   update public.user_profiles set avatar_url = null where avatar_url like '/api/v1/avatars/%';
--   drop table if exists public.user_avatars;
--   delete from public.schema_migrations where name = '015_user_avatars.sql';
