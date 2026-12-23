-- Ask Senior meaning search: pgvector and one embedding per section version and per judgment paragraph.
-- ADDITIVE ONLY. Requires 013 (legal library).
--
-- PREREQUISITE: the PostgreSQL server must have the pgvector extension installed (the current database image does not).
-- Use an image that ships it (for example pgvector/pgvector:pg16) or install the package, then `create extension vector` needs
-- the privilege to create extensions. Without it this migration FAILS ON PURPOSE, so a missing extension is never silently
-- skipped. Migrations 013 and 014 do not need pgvector, so they can be applied first.
--
--   * vector(1024) matches the embeddings model's output (scripts/bedrock-check.js, check "embed"). A different model with another
--     size needs a new migration and a full re-embed; `model` records which model made each vector so mixed vectors are never compared.
--   * HNSW with cosine distance: no training step, good recall for this size, and inserts do not need a rebuild.
--   * Vectors are derived data: they can always be rebuilt from the text, so they are not backed up separately.
-- Rollback: see the end of this file.

create extension if not exists vector;

create table if not exists public.law_section_embeddings (
  version_id  uuid primary key references public.law_section_versions (id) on delete cascade,
  model       text not null check (char_length(model) <= 200),
  embedding   vector(1024) not null,
  created_at  timestamptz not null default now()
);
create index if not exists law_section_embeddings_hnsw_idx on public.law_section_embeddings using hnsw (embedding vector_cosine_ops);

create table if not exists public.law_paragraph_embeddings (
  paragraph_id uuid primary key references public.law_judgment_paragraphs (id) on delete cascade,
  model        text not null check (char_length(model) <= 200),
  embedding    vector(1024) not null,
  created_at   timestamptz not null default now()
);
create index if not exists law_paragraph_embeddings_hnsw_idx on public.law_paragraph_embeddings using hnsw (embedding vector_cosine_ops);

alter table public.law_section_embeddings enable row level security;
alter table public.law_paragraph_embeddings enable row level security;

-- ---------------------------------------------------------------- ROLLBACK (manual; vectors can be rebuilt from the text)
--   begin;
--   drop table if exists public.law_paragraph_embeddings;
--   drop table if exists public.law_section_embeddings;
--   -- drop extension vector;   -- only if nothing else uses it
--   delete from public.schema_migrations where name = '015_legal_embeddings_pgvector.sql';
--   commit;
