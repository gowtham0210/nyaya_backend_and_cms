-- PROPOSED, NOT APPLIED. Needs team approval before running against any database.
-- CMS content in PostgreSQL (replaces Supabase public.cms_content). Additive: two new tables.
-- Requires migration 007 (updated_by points at auth_accounts).
--
-- Design:
--   * One JSONB document (id is always 1), the same shape the CMS already publishes and that
--     backend/src/repositories/content.snapshot.js reads: questions, exams, judgments, acts, feed, and so on.
--     Content IDs inside the document are text slugs (bns-12, clat-1, puttaswamy) and must stay unchanged.
--   * `version` increases by one on every change (the application does the increment) and lets the admin API
--     detect two editors overwriting each other. Every published version is copied into cms_content_history.
--   * updated_by links to the account that made the change. It is set to NULL (not deleted) if that account is
--     removed, so the audit trail survives. cms_content_history also keeps updated_by_email, a copy of the editor's
--     email at publish time, so WHO made a change stays known even after the account is gone.
--     That the editor is an admin is checked by the backend, not here.
--   * No separate admins or learners tables: admin is auth_accounts.role = 'admin'.
--   * Row Level Security on, no policies (deny by default).

create table if not exists public.cms_content (
  id          integer primary key default 1 check (id = 1),
  data        jsonb not null check (jsonb_typeof(data) = 'object'),
  version     integer not null default 1 check (version >= 1),
  updated_by  uuid references public.auth_accounts (user_id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Append-only record of every published version (the application never updates or deletes these rows).
create table if not exists public.cms_content_history (
  id          bigint generated always as identity primary key,
  version     integer not null check (version >= 1),
  data        jsonb not null check (jsonb_typeof(data) = 'object'),
  updated_by  uuid references public.auth_accounts (user_id) on delete set null,
  -- The editor's email AT THE TIME of publishing. Copied, not referenced, so it survives if the account is later
  -- deleted (updated_by is then cleared by the foreign key, this stays). Required whenever updated_by is set.
  updated_by_email text check (updated_by_email is null or (char_length(updated_by_email) between 3 and 254 and updated_by_email !~ '\s')),
  note        text check (note is null or char_length(note) <= 500),
  created_at  timestamptz not null default now(),
  constraint cms_content_history_version_key unique (version),
  constraint cms_content_history_editor_snapshot check (updated_by is null or updated_by_email is not null)
);
create index if not exists cms_content_history_created_idx on public.cms_content_history (created_at desc);
create index if not exists cms_content_history_editor_idx on public.cms_content_history (updated_by) where updated_by is not null;

alter table public.cms_content enable row level security;
alter table public.cms_content_history enable row level security;
