-- PROPOSED, NOT APPLIED. Leagues (weekly seasons) and one-on-one battles.
-- League points are NOT stored separately: they are the XP in reward_transactions (the Phase 3 ledger) within the season,
-- so ranking can only come from server-recorded rewards. Battle XP/coins also go through that same ledger.

-- ---------------------------------------------------------------- leagues
-- Tier names/order live in code (Flutter LeagueTier: tribunal, district, sessions, high, supreme, bench = 0..5).
create table if not exists public.league_memberships (
  user_id    uuid primary key references public.user_profiles (user_id) on delete cascade,
  tier_index smallint not null default 0 check (tier_index between 0 and 5),
  joined_at  timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists league_memberships_tier_idx on public.league_memberships (tier_index);

create table if not exists public.league_seasons (
  id           uuid primary key default gen_random_uuid(),
  starts_at    timestamptz not null,
  ends_at      timestamptz not null,
  status       text not null default 'open' check (status in ('open', 'closed')),
  processed_at timestamptz,
  created_at   timestamptz not null default now(),
  unique (starts_at),
  check (ends_at > starts_at)
);

-- One row per ranked participant per closed season: the permanent league history.
create table if not exists public.league_season_results (
  season_id      uuid not null references public.league_seasons (id) on delete cascade,
  user_id        uuid not null references public.user_profiles (user_id) on delete cascade,
  tier_index     smallint not null check (tier_index between 0 and 5),   -- tier during the season
  points         integer not null check (points >= 0),                   -- season XP from the ledger
  final_rank     integer not null check (final_rank >= 1),               -- rank within the tier
  participants   integer not null check (participants >= 1),             -- ranked users in that tier
  zone           text not null check (zone in ('promotion', 'demotion', 'safe')),
  applied        boolean not null default false,                         -- false when promotion/demotion is switched off
  new_tier_index smallint not null check (new_tier_index between 0 and 5),
  primary key (season_id, user_id)
);
create index if not exists league_season_results_user_idx on public.league_season_results (user_id);

-- ---------------------------------------------------------------- battles
create table if not exists public.battles (
  id           uuid primary key default gen_random_uuid(),
  topic        text not null,
  visibility   text not null default 'public' check (visibility in ('public', 'private')),
  invite_code  text unique,
  status       text not null default 'open' check (status in ('open', 'active', 'completed', 'expired', 'cancelled')),
  creator_id   uuid not null references public.user_profiles (user_id) on delete cascade,
  opponent_id  uuid references public.user_profiles (user_id) on delete cascade,
  question_ids jsonb not null,
  rounds       smallint not null check (rounds > 0),
  round_seconds smallint not null check (round_seconds > 0),
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,                 -- how long an open battle waits for an opponent
  started_at   timestamptz,
  completed_at timestamptz,
  winner_id    uuid references public.user_profiles (user_id) on delete set null,
  outcome      text check (outcome in ('win', 'draw')),
  check (opponent_id is null or opponent_id <> creator_id),
  check (status not in ('active', 'completed') or opponent_id is not null)   -- a running or finished battle has two players
);
create index if not exists battles_open_idx on public.battles (status, visibility, created_at desc);
create index if not exists battles_creator_idx on public.battles (creator_id, created_at desc);
create index if not exists battles_opponent_idx on public.battles (opponent_id, created_at desc);

-- Per-player state. (battle_id, user_id) is unique: nobody can join twice.
create table if not exists public.battle_players (
  battle_id        uuid not null references public.battles (id) on delete cascade,
  user_id          uuid not null references public.user_profiles (user_id) on delete cascade,
  current_round    smallint not null default 1 check (current_round >= 1),
  round_started_at timestamptz,
  score            integer not null default 0 check (score >= 0),
  correct          integer not null default 0 check (correct >= 0),
  finished_at      timestamptz,
  primary key (battle_id, user_id)
);
create index if not exists battle_players_user_idx on public.battle_players (user_id);

create table if not exists public.battle_answers (
  battle_id    uuid not null,
  user_id      uuid not null,
  round        smallint not null check (round >= 1),
  question_id  text not null,
  chosen_index smallint check (chosen_index >= 0),   -- null = the round timed out without an answer
  is_correct   boolean not null,
  points       integer not null default 0 check (points >= 0),
  answered_at  timestamptz not null default now(),
  primary key (battle_id, user_id, round),            -- one answer per player per round: no duplicate submissions
  foreign key (battle_id, user_id) references public.battle_players (battle_id, user_id) on delete cascade
);

alter table public.league_memberships enable row level security;
alter table public.league_seasons enable row level security;
alter table public.league_season_results enable row level security;
alter table public.battles enable row level security;
alter table public.battle_players enable row level security;
alter table public.battle_answers enable row level security;
