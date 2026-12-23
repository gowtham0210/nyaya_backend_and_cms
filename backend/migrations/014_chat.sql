-- Ask Senior chat: conversations, messages, traces, per-learner and service-wide usage, and wrong-answer reports.
-- ADDITIVE ONLY: no existing table, column, row, grant or policy is changed. Requires 007 (auth_accounts / user_profiles).
--
--   * Chat belongs to the learner: deleting the learner (user_profiles) deletes their conversations, messages and reports
--     (India DPDP Act: delete on request). Conversations are also deleted after the retention period by a job (proposal: 90 days).
--   * A trace is the full record of one answer (every tool call, tokens, cost, latency). It holds no learner text beyond what the
--     message already holds, and goes with the message.
--   * Money is stored as integer micro-US-dollars (1 USD = 1,000,000) so sums are exact.
--   * chat_usage_daily drives the free daily limit (Pro is unlimited). chat_service_state is the service-wide daily spending cap
--     and the off switch; chat_service_usage_daily is what has been spent that day.
--   * chat_reports feed the CMS queue; added_to_test_set marks reports that became a golden test question.
-- Rollback: see the end of this file.

create table if not exists public.chat_conversations (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.user_profiles (user_id) on delete cascade,
  title       text not null default '' check (char_length(title) <= 200),
  language    text not null default 'en' check (language in ('en', 'hi')),
  entry       jsonb not null default '{}' check (jsonb_typeof(entry) = 'object'),   -- where the learner asked from: { type: 'quiz'|'section'|'judgment'|'news', id }
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists chat_conversations_user_idx on public.chat_conversations (user_id, updated_at desc);
create index if not exists chat_conversations_retention_idx on public.chat_conversations (updated_at);

create table if not exists public.chat_messages (
  id               uuid primary key default gen_random_uuid(),
  conversation_id  uuid not null references public.chat_conversations (id) on delete cascade,
  role             text not null check (role in ('user', 'assistant')),
  content          text not null check (char_length(content) <= 20000),
  intent           text check (intent is null or char_length(intent) <= 40),
  status           text not null default 'complete' check (status in ('complete', 'partial', 'refused', 'not_found', 'error')),
  sources          jsonb not null default '[]' check (jsonb_typeof(sources) = 'array'),   -- [{ passage_id, kind, label }] the app turns into chips
  checker_report   jsonb check (checker_report is null or jsonb_typeof(checker_report) = 'object'),
  content_version  text check (content_version is null or char_length(content_version) <= 60),   -- which library version the answer used
  skill_version    text check (skill_version is null or char_length(skill_version) <= 40),
  created_at       timestamptz not null default now(),
  constraint chat_messages_assistant_fields check (role = 'assistant' or (intent is null and checker_report is null))
);
create index if not exists chat_messages_conversation_idx on public.chat_messages (conversation_id, created_at, id);

create table if not exists public.chat_traces (
  id              uuid primary key default gen_random_uuid(),
  message_id      uuid not null references public.chat_messages (id) on delete cascade,
  model           text not null check (char_length(model) <= 200),
  steps           jsonb not null default '[]' check (jsonb_typeof(steps) = 'array'),   -- intent, parts, each tool call + result ids, checker rounds
  input_tokens    integer not null default 0 check (input_tokens >= 0),
  output_tokens   integer not null default 0 check (output_tokens >= 0),
  cost_micro_usd  bigint not null default 0 check (cost_micro_usd >= 0),
  latency_ms      integer check (latency_ms is null or latency_ms >= 0),
  retried         boolean not null default false,
  created_at      timestamptz not null default now(),
  constraint chat_traces_message_key unique (message_id)
);
create index if not exists chat_traces_created_idx on public.chat_traces (created_at);

create table if not exists public.chat_usage_daily (
  user_id         uuid not null references public.user_profiles (user_id) on delete cascade,
  day             date not null,
  questions       integer not null default 0 check (questions >= 0),
  cost_micro_usd  bigint not null default 0 check (cost_micro_usd >= 0),
  primary key (user_id, day)
);

create table if not exists public.chat_service_usage_daily (
  day             date primary key,
  questions       integer not null default 0 check (questions >= 0),
  cost_micro_usd  bigint not null default 0 check (cost_micro_usd >= 0)
);

-- A single row: the off switch and the service-wide daily cap. Edited by an admin; read by the gateway.
create table if not exists public.chat_service_state (
  id                       boolean primary key default true check (id),
  enabled                  boolean not null default false,                       -- off until an admin switches it on
  daily_cap_micro_usd      bigint not null default 0 check (daily_cap_micro_usd >= 0),
  free_daily_questions     integer not null default 5 check (free_daily_questions >= 0),   -- proposal: 5; Pro is unlimited
  retention_days           integer not null default 90 check (retention_days between 1 and 3650),
  updated_by               uuid references public.auth_accounts (user_id) on delete set null,
  updated_at               timestamptz not null default now()
);
insert into public.chat_service_state (id) values (true) on conflict do nothing;

create table if not exists public.chat_reports (
  id                uuid primary key default gen_random_uuid(),
  message_id        uuid not null references public.chat_messages (id) on delete cascade,
  user_id           uuid not null references public.user_profiles (user_id) on delete cascade,
  reason            text not null check (reason in ('wrong_law', 'outdated', 'misread_source', 'fake_citation', 'other')),
  note              text not null default '' check (char_length(note) <= 1000),
  status            text not null default 'open' check (status in ('open', 'fixed', 'rejected')),
  added_to_test_set boolean not null default false,
  resolved_by       uuid references public.auth_accounts (user_id) on delete set null,
  resolved_at       timestamptz,
  created_at        timestamptz not null default now(),
  constraint chat_reports_one_per_user_message unique (message_id, user_id),
  constraint chat_reports_resolved_fields check ((status = 'open') = (resolved_at is null))
);
create index if not exists chat_reports_queue_idx on public.chat_reports (status, created_at);

create or replace function public.chat_conversations_touch_from_message() returns trigger language plpgsql as $$
begin
  update public.chat_conversations set updated_at = now() where id = new.conversation_id;
  return new;
end $$;
drop trigger if exists chat_messages_touch_conversation on public.chat_messages;
create trigger chat_messages_touch_conversation after insert on public.chat_messages
  for each row execute function public.chat_conversations_touch_from_message();

alter table public.chat_conversations enable row level security;
alter table public.chat_messages enable row level security;
alter table public.chat_traces enable row level security;
alter table public.chat_usage_daily enable row level security;
alter table public.chat_service_usage_daily enable row level security;
alter table public.chat_service_state enable row level security;
alter table public.chat_reports enable row level security;

-- ---------------------------------------------------------------- ROLLBACK (manual; removes all chat data, so take a backup first)
--   begin;
--   drop table if exists public.chat_reports;
--   drop table if exists public.chat_traces;
--   drop table if exists public.chat_messages;
--   drop table if exists public.chat_conversations;
--   drop table if exists public.chat_usage_daily;
--   drop table if exists public.chat_service_usage_daily;
--   drop table if exists public.chat_service_state;
--   drop function if exists public.chat_conversations_touch_from_message();
--   delete from public.schema_migrations where name = '014_chat.sql';
--   commit;
