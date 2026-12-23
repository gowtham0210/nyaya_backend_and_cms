-- Ask Senior legal library: acts by section, judgments by paragraph, a citation registry and the checked old-to-new law table.
-- ADDITIVE ONLY: no existing table, column, row, grant or policy is changed. Requires 007 (auth_accounts).
--
-- Why separate from cms_acts / cms_judgments: those hold the learner-facing CMS document (free text, positions, "extra" JSON).
-- Senior needs structured, versioned, citable records. Rows can be imported from the CMS tables (cms_ref columns keep the link),
-- but nothing here depends on them.
--
-- Rules the schema enforces (see docs/ASK_SENIOR_CHATBOT_PLAN.md, section 4):
--   * Acts are split by section, never by length. A section has VERSIONS with valid_from / valid_to, so "the version in force on
--     a date" is one query. Amended and repealed text is kept (status), never deleted.
--   * Each version has PARTS (sub-sections), so an answer can pinpoint "Section 103(1)" and a quotation can be checked against one part.
--   * A judgment is ONE record with MANY citations (neutral, SCR, SCC, AIR). Every citation is stored normalised and is unique, so
--     check_citation can answer "exists?" for any printed form. Overruled judgments stay and link to the judgment that overruled them.
--   * Judgment paragraphs carry a role. Only 'reasoning' and 'decision' may be presented as what the court held (enforced in the tools).
--   * Nothing is served to learners until review_status = 'approved' (admin approval in the CMS).
--   * passage_id is the stable ID the model tags answers with, for example bns-103, bns-103-1, jud-2024-insc-123-p45.
-- Rollback: see the end of this file.

-- ------------------------------------------------------------------------------------------------ acts
create table if not exists public.law_acts (
  id             uuid primary key default gen_random_uuid(),
  code           text not null check (code ~ '^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$' and char_length(code) <= 30),   -- BNS, BNSS, BSA, IPC, CrPC, COI
  title          text not null check (char_length(btrim(title)) between 1 and 300),
  year           integer check (year between 1800 and 2100),
  jurisdiction   text not null default 'central' check (jurisdiction in ('central', 'state')),
  state          text check (state is null or char_length(btrim(state)) between 1 and 80),
  in_force_from  date,
  repealed_on    date,
  replaced_by_id uuid references public.law_acts (id) on delete set null,   -- IPC -> BNS
  source_name    text,                                                      -- e.g. India Code
  source_url     text check (source_url is null or source_url ~ '^https?://'),
  cms_ref        text,                                                      -- cms_acts.id this row was imported from
  review_status  text not null default 'draft' check (review_status in ('draft', 'approved')),
  reviewed_by    uuid references public.auth_accounts (user_id) on delete set null,
  reviewed_at    timestamptz,
  row_version    integer not null default 1 check (row_version >= 1),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint law_acts_state_required check ((jurisdiction = 'state') = (state is not null)),
  constraint law_acts_repeal_after_force check (repealed_on is null or in_force_from is null or repealed_on >= in_force_from),
  constraint law_acts_approved_has_reviewer check (review_status <> 'approved' or reviewed_at is not null)
);

-- One act per code per state (central acts have no state). coalesce instead of NULLS NOT DISTINCT keeps this valid before PostgreSQL 15.
create unique index if not exists law_acts_code_state_key on public.law_acts (code, coalesce(state, ''));

-- ------------------------------------------------------------------------------------------------ sections
create table if not exists public.law_sections (
  id          uuid primary key default gen_random_uuid(),
  act_id      uuid not null references public.law_acts (id) on delete restrict,
  number      text not null check (char_length(btrim(number)) between 1 and 20),    -- '103', '12A'; articles use the same column
  heading     text not null default '' check (char_length(heading) <= 500),
  chapter     text check (chapter is null or char_length(chapter) <= 300),
  position    integer not null default 0 check (position >= 0),
  passage_id  text not null check (passage_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(passage_id) <= 80),
  cms_ref     text,                                                                 -- cms_act_sections.id this row was imported from
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint law_sections_act_number_key unique (act_id, number),
  constraint law_sections_passage_key unique (passage_id)
);
create index if not exists law_sections_act_pos_idx on public.law_sections (act_id, position);

create table if not exists public.law_section_versions (
  id             uuid primary key default gen_random_uuid(),
  section_id     uuid not null references public.law_sections (id) on delete restrict,
  version        integer not null check (version >= 1),
  text           text not null check (char_length(btrim(text)) >= 1),               -- the exact text, quoted word for word
  valid_from     date not null,
  valid_to       date,                                                              -- null = still in force
  status         text not null default 'in_force' check (status in ('in_force', 'amended', 'repealed')),
  amendment_note text check (amendment_note is null or char_length(amendment_note) <= 2000),
  review_status  text not null default 'draft' check (review_status in ('draft', 'approved')),
  reviewed_by    uuid references public.auth_accounts (user_id) on delete set null,
  reviewed_at    timestamptz,
  search         tsvector generated always as (to_tsvector('english', text)) stored,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint law_section_versions_key unique (section_id, version),
  constraint law_section_versions_range check (valid_to is null or valid_to >= valid_from),
  constraint law_section_versions_approved_has_reviewer check (review_status <> 'approved' or reviewed_at is not null)
);
-- Only one open-ended (current) version per section.
create unique index if not exists law_section_versions_one_current_key on public.law_section_versions (section_id) where valid_to is null;
create index if not exists law_section_versions_search_idx on public.law_section_versions using gin (search);
create index if not exists law_section_versions_dates_idx on public.law_section_versions (section_id, valid_from, valid_to);

-- Sub-sections: the smallest quotable piece. A section with no sub-sections has one part with an empty label.
create table if not exists public.law_section_parts (
  id          uuid primary key default gen_random_uuid(),
  version_id  uuid not null references public.law_section_versions (id) on delete cascade,
  label       text not null default '' check (char_length(label) <= 20),             -- '', '(1)', '(2)(a)'
  position    integer not null default 0 check (position >= 0),
  text        text not null check (char_length(btrim(text)) >= 1),
  passage_id  text not null check (passage_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(passage_id) <= 100),   -- bns-103-1
  search      tsvector generated always as (to_tsvector('english', text)) stored,
  constraint law_section_parts_label_key unique (version_id, label),
  constraint law_section_parts_passage_key unique (version_id, passage_id)
);
create index if not exists law_section_parts_search_idx on public.law_section_parts using gin (search);

-- ------------------------------------------------------------------------------------------------ old to new law
-- Checked by an admin. Required whenever an old law (IPC / CrPC / Evidence Act) is mentioned.
create table if not exists public.law_old_new_map (
  id             uuid primary key default gen_random_uuid(),
  old_act_id     uuid not null references public.law_acts (id) on delete restrict,
  old_section    text not null check (char_length(btrim(old_section)) between 1 and 20),
  new_act_id     uuid references public.law_acts (id) on delete restrict,
  new_section    text check (new_section is null or char_length(btrim(new_section)) between 1 and 20),
  relation       text not null default 'same' check (relation in ('same', 'changed', 'merged', 'split', 'omitted', 'new')),
  change_note    text not null default '' check (char_length(change_note) <= 2000),   -- what changed, e.g. new punishment
  cms_ref        integer,                                                             -- cms_old_new.id this row was imported from
  review_status  text not null default 'draft' check (review_status in ('draft', 'approved')),
  reviewed_by    uuid references public.auth_accounts (user_id) on delete set null,
  reviewed_at    timestamptz,
  row_version    integer not null default 1 check (row_version >= 1),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint law_old_new_omitted_has_no_target check ((relation = 'omitted') = (new_section is null)),
  constraint law_old_new_target_pair check ((new_act_id is null) = (new_section is null)),
  constraint law_old_new_approved_has_reviewer check (review_status <> 'approved' or reviewed_at is not null)
);
create unique index if not exists law_old_new_pair_key on public.law_old_new_map (old_act_id, old_section, coalesce(new_act_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(new_section, ''));
create index if not exists law_old_new_new_idx on public.law_old_new_map (new_act_id, new_section);

-- ------------------------------------------------------------------------------------------------ judgments
create table if not exists public.law_judgments (
  id             uuid primary key default gen_random_uuid(),
  passage_id     text not null check (passage_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(passage_id) <= 80),   -- jud-2024-insc-123
  case_name      text not null check (char_length(btrim(case_name)) between 1 and 500),
  court          text not null check (char_length(btrim(court)) between 1 and 200),
  bench          text[] not null default '{}',
  decided_on     date,
  summary        text not null default '' check (char_length(summary) <= 5000),      -- short summary of the whole case, attached to every paragraph
  status         text not null default 'good_law' check (status in ('good_law', 'overruled', 'partly_overruled', 'doubted')),
  source_name    text,                                                               -- court website, Indian Kanoon, ...
  source_url     text check (source_url is null or source_url ~ '^https?://'),
  cms_ref        text,                                                               -- cms_judgments.id this row was imported from
  review_status  text not null default 'draft' check (review_status in ('draft', 'approved')),
  reviewed_by    uuid references public.auth_accounts (user_id) on delete set null,
  reviewed_at    timestamptz,
  row_version    integer not null default 1 check (row_version >= 1),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint law_judgments_passage_key unique (passage_id),
  constraint law_judgments_approved_has_reviewer check (review_status <> 'approved' or reviewed_at is not null)
);
create index if not exists law_judgments_court_date_idx on public.law_judgments (court, decided_on desc);

-- Citation registry: every printed form of a citation, one row each. citation_norm is the lookup key.
create table if not exists public.law_judgment_citations (
  id            uuid primary key default gen_random_uuid(),
  judgment_id   uuid not null references public.law_judgments (id) on delete cascade,
  kind          text not null check (kind in ('neutral', 'scr', 'scc', 'air', 'other')),
  citation      text not null check (char_length(btrim(citation)) between 3 and 120),          -- as printed: '2024 INSC 123', '(2018) 10 SCC 1'
  citation_norm text generated always as (lower(regexp_replace(citation, '[^A-Za-z0-9]+', '', 'g'))) stored,
  is_official   boolean not null default false,                                                -- the one shown first (the neutral citation when it exists)
  constraint law_judgment_citations_norm_key unique (citation_norm)
);
create index if not exists law_judgment_citations_judgment_idx on public.law_judgment_citations (judgment_id);
create unique index if not exists law_judgment_citations_one_official_key on public.law_judgment_citations (judgment_id) where is_official;

-- Overruled / followed / distinguished links between judgments.
create table if not exists public.law_judgment_links (
  judgment_id uuid not null references public.law_judgments (id) on delete cascade,
  other_id    uuid not null references public.law_judgments (id) on delete cascade,
  relation    text not null check (relation in ('overruled_by', 'partly_overruled_by', 'doubted_by', 'followed_by', 'distinguished_by')),
  note        text check (note is null or char_length(note) <= 1000),
  primary key (judgment_id, other_id, relation),
  constraint law_judgment_links_not_self check (judgment_id <> other_id)
);
create index if not exists law_judgment_links_other_idx on public.law_judgment_links (other_id);

create table if not exists public.law_judgment_paragraphs (
  id          uuid primary key default gen_random_uuid(),
  judgment_id uuid not null references public.law_judgments (id) on delete cascade,
  para_no     integer not null check (para_no >= 0),
  role        text not null default 'other' check (role in ('facts', 'argument', 'reasoning', 'decision', 'other')),
  role_source text not null default 'model' check (role_source in ('model', 'admin')),     -- an admin label overrides the batch job's
  text        text not null check (char_length(btrim(text)) >= 1),
  passage_id  text not null check (passage_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(passage_id) <= 100),   -- jud-2024-insc-123-p45
  search      tsvector generated always as (to_tsvector('english', text)) stored,
  constraint law_judgment_paragraphs_key unique (judgment_id, para_no),
  constraint law_judgment_paragraphs_passage_key unique (passage_id)
);
create index if not exists law_judgment_paragraphs_search_idx on public.law_judgment_paragraphs using gin (search);
create index if not exists law_judgment_paragraphs_role_idx on public.law_judgment_paragraphs (judgment_id, role);

-- ------------------------------------------------------------------------------------------------ views
-- The ONLY read paths for the chat tools: approved content only. Authorization is not delegated to the view; the API never
-- exposes it directly. security_barrier is defence in depth.
create or replace view public.law_sections_current with (security_barrier = true) as
  select s.id as section_id, s.passage_id, a.code as act_code, a.title as act_title, a.jurisdiction, a.state, s.number, s.heading, s.chapter,
         v.id as version_id, v.version, v.text, v.valid_from, v.valid_to, v.status, v.amendment_note
  from public.law_sections s
  join public.law_acts a on a.id = s.act_id and a.review_status = 'approved'
  join public.law_section_versions v on v.section_id = s.id and v.review_status = 'approved' and v.valid_to is null;

create or replace view public.law_judgments_approved with (security_barrier = true) as
  select j.id, j.passage_id, j.case_name, j.court, j.bench, j.decided_on, j.summary, j.status,
         (select c.citation from public.law_judgment_citations c where c.judgment_id = j.id and c.is_official) as official_citation
  from public.law_judgments j
  where j.review_status = 'approved';

-- ------------------------------------------------------------------------------------------------ updated_at
create or replace function public.law_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
do $$
declare t text;
begin
  foreach t in array array['law_acts', 'law_sections', 'law_section_versions', 'law_old_new_map', 'law_judgments'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_touch', t);
    execute format('create trigger %I before update on public.%I for each row execute function public.law_touch()', t || '_touch', t);
  end loop;
end $$;

-- ------------------------------------------------------------------------------------------------ row level security (deny by default, like every other table)
alter table public.law_acts enable row level security;
alter table public.law_sections enable row level security;
alter table public.law_section_versions enable row level security;
alter table public.law_section_parts enable row level security;
alter table public.law_old_new_map enable row level security;
alter table public.law_judgments enable row level security;
alter table public.law_judgment_citations enable row level security;
alter table public.law_judgment_links enable row level security;
alter table public.law_judgment_paragraphs enable row level security;

-- ---------------------------------------------------------------- ROLLBACK (manual; removes the legal library, so take a backup first)
--   begin;
--   drop view  if exists public.law_judgments_approved;
--   drop view  if exists public.law_sections_current;
--   drop table if exists public.law_judgment_paragraphs;
--   drop table if exists public.law_judgment_links;
--   drop table if exists public.law_judgment_citations;
--   drop table if exists public.law_judgments;
--   drop table if exists public.law_old_new_map;
--   drop table if exists public.law_section_parts;
--   drop table if exists public.law_section_versions;
--   drop table if exists public.law_sections;
--   drop table if exists public.law_acts;
--   drop function if exists public.law_touch();
--   delete from public.schema_migrations where name = '013_legal_library.sql';
--   commit;
