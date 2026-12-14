-- PROPOSED, NOT APPLIED. Needs team approval before running against any database.
-- user_id is the Supabase Auth user id (auth.users.id). No separate users table is created.
-- Row Level Security is enabled with NO policies: Supabase's public (anon/authenticated) API
-- cannot read or write these tables; only the backend's direct Postgres connection can.

create table if not exists public.user_profiles (
  user_id     uuid primary key,
  name        text not null default '',
  handle      text not null default '',
  city        text not null default '',
  college     text not null default '',
  bio         text not null default '' check (char_length(bio) <= 80),
  goal_id     text not null default 'clat',
  email       text not null default '',
  phone       text not null default '',
  avatar_url  text,
  is_pro      boolean not null default false,
  status      text not null default 'active' check (status in ('active', 'deactivated', 'deleted')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

create table if not exists public.user_settings (
  user_id           uuid primary key references public.user_profiles (user_id) on delete cascade,
  theme_mode        smallint not null default 0 check (theme_mode between 0 and 2),
  lang              text not null default 'en' check (lang in ('en', 'hi')),
  sound             boolean not null default true,
  haptics           boolean not null default true,
  streak_reminder   boolean not null default true,
  league_updates    boolean not null default true,
  judgment_of_day   boolean not null default true,
  friend_challenges boolean not null default false,
  exam_alerts       boolean not null default true,
  reminder_hour     smallint not null default 20 check (reminder_hour between 0 and 23),
  reminder_minute   smallint not null default 0 check (reminder_minute between 0 and 59),
  daily_goal_min    smallint not null default 10 check (daily_goal_min between 1 and 240),
  exam_days         smallint not null default 52 check (exam_days between 0 and 365),
  explanation       text not null default 'exam' check (explanation in ('exam', 'simple')),
  goal_id           text not null default 'clat',
  hindi_rights      boolean not null default false,
  updated_at        timestamptz not null default now()
);

alter table public.user_profiles enable row level security;
alter table public.user_settings enable row level security;
