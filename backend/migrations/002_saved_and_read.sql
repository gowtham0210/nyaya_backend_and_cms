-- PROPOSED, NOT APPLIED. Bookmarks and read state (Flutter LibraryState: keys q:, law:, feed:, judg:, tip:).
create table if not exists public.saved_items (
  user_id    uuid not null references public.user_profiles (user_id) on delete cascade,
  item_type  text not null check (item_type in ('question', 'law', 'feed', 'judgment', 'tip')),
  item_id    text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, item_type, item_id)
);
create index if not exists saved_items_user_type_idx on public.saved_items (user_id, item_type, created_at desc);

create table if not exists public.read_items (
  user_id    uuid not null references public.user_profiles (user_id) on delete cascade,
  item_type  text not null check (item_type in ('question', 'law', 'feed', 'judgment', 'tip')),
  item_id    text not null,
  read_at    timestamptz not null default now(),
  primary key (user_id, item_type, item_id)
);
create index if not exists read_items_user_type_idx on public.read_items (user_id, item_type, read_at desc);

alter table public.saved_items enable row level security;
alter table public.read_items enable row level security;
