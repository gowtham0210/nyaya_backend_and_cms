-- PROPOSED, NOT APPLIED. Needs team approval before running against any database.
-- Backend-managed authentication (replaces Supabase Auth). Additive: creates three new tables, changes nothing existing.
--
-- Design:
--   * user_profiles(user_id) stays the identity key used by every other table. An auth account is the login
--     credentials for one profile, so existing user IDs (including any carried over from Supabase) are preserved.
--   * No extension is needed: gen_random_uuid() is built in, and email uniqueness uses a lower-case CHECK plus a
--     plain UNIQUE index instead of citext.
--   * Only HASHES are stored: password_hash (bcrypt or Argon2 encoded string, format-checked) and token_hash
--     (SHA-256 hex of the random token).
--     The raw refresh and reset tokens exist only in the response sent to the client / the e-mail link.
--   * Timestamps are maintained by the application (same convention as migrations 001-006; no triggers).
--   * Row Level Security is enabled with NO policies (deny by default), like every other table here. The backend
--     connects as the table owner, which is not subject to it.

-- One login per profile. Deleting the profile row removes its login and (by cascade) all of its tokens.
create table if not exists public.auth_accounts (
  user_id             uuid primary key references public.user_profiles (user_id) on delete cascade,
  email               text,
  password_hash       text,
  role                text not null default 'learner' check (role in ('learner', 'admin')),
  is_anonymous        boolean not null default false,
  email_verified_at   timestamptz,
  failed_attempts     integer not null default 0 check (failed_attempts >= 0),
  locked_until        timestamptz,
  last_login_at       timestamptz,
  password_changed_at timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  -- Email is stored trimmed and lower-case, so a plain UNIQUE index is already case-insensitive.
  -- ASCII only; no whitespace of any kind (the character class below contains none); exactly one '@'; a non-empty
  -- local part (at most 64 characters, no leading, trailing or doubled dot) and a domain of dot-separated labels
  -- (letters, digits and inner hyphens, at least two labels); at most 254 characters in total.
  constraint auth_accounts_email_valid check (
    email is null or (
      char_length(email) <= 254
      and email = lower(btrim(email))
      and email ~ '^[a-z0-9!#$%&''*+/=?^_{|}~.-]+@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
      and char_length(split_part(email, '@', 1)) <= 64
      and email !~ '^\.' and email !~ '\.\.' and email !~ '\.@'
    )
  ),
  -- Only the encoded output of bcrypt ($2a/$2b/$2x/$2y$<cost 04-31>$<53 chars>) or Argon2 in PHC string format
  -- ($argon2id/$argon2i/$argon2d$[v=..$]m=..,t=..,p=..$<salt>$<hash>) is accepted, so a plaintext password,
  -- a bare digest (md5/sha) or a malformed string cannot be stored. Other algorithms need a new migration.
  constraint auth_accounts_password_hash_format check (
    password_hash is null or (
      char_length(password_hash) <= 255
      and (
        password_hash ~ '^\$2[abxy]\$(0[4-9]|[12][0-9]|3[01])\$[./A-Za-z0-9]{53}$'
        or password_hash ~ '^\$argon2(id|i|d)\$(v=[0-9]+\$)?m=[0-9]+,t=[0-9]+,p=[0-9]+\$[A-Za-z0-9+/]{11,}\$[A-Za-z0-9+/]{16,}$'
      )
    )
  ),
  -- A guest account has no credentials. A real account must have both an email and a password hash.
  constraint auth_accounts_anonymous_has_no_credentials check (not is_anonymous or (email is null and password_hash is null)),
  constraint auth_accounts_real_has_credentials check (is_anonymous or (email is not null and password_hash is not null)),
  -- Admins must be real, identifiable accounts.
  constraint auth_accounts_admin_not_anonymous check (role <> 'admin' or not is_anonymous)
);
create unique index if not exists auth_accounts_email_key on public.auth_accounts (email) where email is not null;
create index if not exists auth_accounts_role_idx on public.auth_accounts (role) where role <> 'learner';

-- Refresh tokens: rotated on every use. All tokens that descend from one login share a family_id, so a replayed
-- (already used) token can revoke the whole family. Only the SHA-256 hash is stored.
create table if not exists public.auth_refresh_tokens (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.auth_accounts (user_id) on delete cascade,
  token_hash     text not null,
  family_id      uuid not null,
  replaced_by    uuid references public.auth_refresh_tokens (id) on delete set null,
  device         text check (device is null or char_length(device) <= 200),
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null,
  last_used_at   timestamptz,
  revoked_at     timestamptz,
  revoked_reason text check (revoked_reason is null or revoked_reason in ('rotated', 'logout', 'logout_all', 'reuse_detected', 'password_changed', 'deactivated', 'deleted', 'admin')),
  constraint auth_refresh_tokens_hash_format check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint auth_refresh_tokens_expiry_after_creation check (expires_at > created_at),
  constraint auth_refresh_tokens_reason_needs_revocation check (revoked_reason is null or revoked_at is not null)
);
create unique index if not exists auth_refresh_tokens_hash_key on public.auth_refresh_tokens (token_hash);
create index if not exists auth_refresh_tokens_user_idx on public.auth_refresh_tokens (user_id);
create index if not exists auth_refresh_tokens_family_idx on public.auth_refresh_tokens (family_id);
create index if not exists auth_refresh_tokens_active_idx on public.auth_refresh_tokens (user_id, expires_at) where revoked_at is null;
create index if not exists auth_refresh_tokens_expiry_idx on public.auth_refresh_tokens (expires_at); -- clean-up of expired rows

-- Password reset tokens: single use (used_at is set when redeemed; the redeeming UPDATE must test used_at is null),
-- short lived, hash only.
create table if not exists public.auth_password_resets (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.auth_accounts (user_id) on delete cascade,
  token_hash  text not null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz,
  constraint auth_password_resets_hash_format check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint auth_password_resets_expiry_after_creation check (expires_at > created_at)
);
create unique index if not exists auth_password_resets_hash_key on public.auth_password_resets (token_hash);
create index if not exists auth_password_resets_user_idx on public.auth_password_resets (user_id, created_at desc);
create index if not exists auth_password_resets_expiry_idx on public.auth_password_resets (expires_at); -- clean-up

alter table public.auth_accounts enable row level security;
alter table public.auth_refresh_tokens enable row level security;
alter table public.auth_password_resets enable row level security;
