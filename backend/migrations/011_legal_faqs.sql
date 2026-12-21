-- Legal FAQs: categories and FAQs for the learner app and the CMS.
-- ADDITIVE ONLY: no existing table, column, row, grant or policy is changed. Requires 007 (auth_accounts).
--
-- Design:
--   * answer is plain text holding a restricted Markdown subset: **bold** is the only markup. No HTML is stored or rendered.
--   * Learner reads use ONLY public.legal_faqs_published (published FAQ under an ACTIVE category). The view is the single
--     read path; authorization is NOT delegated to it: the API only exposes it read-only, and every write needs an admin
--     (role read from the database). security_barrier is defence in depth only.
--   * published_at is maintained by a trigger: set when a FAQ becomes published (also on republish after a draft), cleared when it
--     goes back to draft. Editing an already published FAQ keeps its published_at.
--   * Category delete is RESTRICT: a category with FAQs cannot be removed; deactivate it (is_active = false) to hide its FAQs.
--   * row_version is bumped by the application on every change (same convention as the cms_* tables); updated_at is also kept by trigger.
--   * Same question twice in one category is refused (case-insensitive, whitespace-trimmed).
-- Rollback: see the end of this file.

create table if not exists public.legal_faq_categories (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(btrim(name)) between 1 and 100),
  slug        text not null check (char_length(slug) between 1 and 80 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  description text not null default '' check (char_length(description) <= 500),
  sort_order  integer not null default 0 check (sort_order >= 0),
  is_active   boolean not null default true,
  row_version integer not null default 1 check (row_version >= 1),
  created_by  uuid references public.auth_accounts (user_id) on delete set null,
  updated_by  uuid references public.auth_accounts (user_id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint legal_faq_categories_slug_key unique (slug)
);
create unique index if not exists legal_faq_categories_name_key on public.legal_faq_categories (lower(btrim(name)));
create index if not exists legal_faq_categories_active_order_idx on public.legal_faq_categories (sort_order, name) where is_active;

create table if not exists public.legal_faqs (
  id           uuid primary key default gen_random_uuid(),
  category_id  uuid not null references public.legal_faq_categories (id) on delete restrict,
  question     text not null check (char_length(btrim(question)) between 3 and 300),
  answer       text not null check (char_length(btrim(answer)) between 1 and 10000),   -- Markdown subset: **bold** only
  sort_order   integer not null default 0 check (sort_order >= 0),
  status       text not null default 'draft' check (status in ('draft', 'published')),
  published_at timestamptz,
  row_version  integer not null default 1 check (row_version >= 1),
  created_by   uuid references public.auth_accounts (user_id) on delete set null,
  updated_by   uuid references public.auth_accounts (user_id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint legal_faqs_status_published_at check ((status = 'published') = (published_at is not null))
);
create unique index if not exists legal_faqs_category_question_key on public.legal_faqs (category_id, lower(btrim(question)));
create index if not exists legal_faqs_published_cat_order_idx on public.legal_faqs (category_id, sort_order, id) where status = 'published';
create index if not exists legal_faqs_admin_idx on public.legal_faqs (category_id, status, sort_order);

-- Keeps updated_at and published_at correct no matter which client writes (API, SQL console, import).
create or replace function public.legal_faqs_maintain_dates() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  if new.status = 'published' then
    if tg_op = 'INSERT' or old.status is distinct from 'published' then
      new.published_at := now();            -- published, or republished after being a draft
    else
      new.published_at := old.published_at; -- edit of a published FAQ: the first publication time stays
    end if;
  else
    new.published_at := null;               -- draft
  end if;
  return new;
end $$;
drop trigger if exists legal_faqs_maintain_dates on public.legal_faqs;
create trigger legal_faqs_maintain_dates before insert or update on public.legal_faqs
  for each row execute function public.legal_faqs_maintain_dates();

create or replace function public.legal_faq_categories_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists legal_faq_categories_touch on public.legal_faq_categories;
create trigger legal_faq_categories_touch before update on public.legal_faq_categories
  for each row execute function public.legal_faq_categories_touch();

-- The only read path for learners: published FAQ under an active category. The answer is included (it is the content),
-- the internal columns (status, row_version, created_by, updated_by) are not.
create or replace view public.legal_faqs_published with (security_barrier = true) as
  select f.id, f.category_id, c.name as category_name, c.slug as category_slug,
         f.question, f.answer, f.sort_order, f.published_at, f.updated_at
  from public.legal_faqs f
  join public.legal_faq_categories c on c.id = f.category_id
  where f.status = 'published' and c.is_active;

alter table public.legal_faq_categories enable row level security;
alter table public.legal_faqs enable row level security;

-- ---------------------------------------------------------------- ROLLBACK (manual; removes the FAQ data, so take a backup first)
--   begin;
--   drop view     if exists public.legal_faqs_published;
--   drop table    if exists public.legal_faqs;              -- drops its trigger and indexes
--   drop table    if exists public.legal_faq_categories;    -- drops its trigger and indexes
--   drop function if exists public.legal_faqs_maintain_dates();
--   drop function if exists public.legal_faq_categories_touch();
--   delete from public.schema_migrations where name = '011_legal_faqs.sql';
--   commit;
