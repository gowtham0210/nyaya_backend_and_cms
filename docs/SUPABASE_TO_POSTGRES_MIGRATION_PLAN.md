# Nyaya Kural: Supabase to Standalone PostgreSQL Migration Plan

Status: **AUDIT AND PLAN ONLY. Nothing has been changed.** No source, migration, CMS, Flutter or database change was made, and the shared database was not contacted. Implementation waits for approval.

Date of audit: 2026-12-11. Branch: `feature/nyaya-kural-backend`.

Classification used below: **[DONE]** already implemented, **[MODIFY]** needs modification, **[BUILD]** needs implementation, **[CONFIRM]** requires team confirmation.

---

## 1. Current architecture

```
Flutter app ──(Supabase Auth REST: anonymous sign-in, refresh)──► Supabase Auth
Flutter app ──(REST /api/v1/*, Bearer = Supabase JWT)──────────► Express backend ──pg──► PostgreSQL (user tables)
Flutter CMS (lib/cms, lib/main_cms.dart)
      ├─ signs in with Supabase Auth (email + password)
      ├─ reads/writes  cms_content, admins, learners  directly through Supabase PostgREST (RLS decides access)
Express backend ──fetch──► Supabase PostgREST  cms_content?id=eq.1   (when CONTENT_SOURCE=supabase)
Express backend ──────────► src/data/seed/*.json                      (when CONTENT_SOURCE=mock, the default)
```

Key facts:

- Backend: Node 18+, Express 5, `pg`, `zod`, `jose` (JWT verify only), `helmet`, `cors`. Layers: routes → controllers → services → repositories. Tests use `node --test` with PGlite (in-process PostgreSQL), so real migration SQL is exercised.
- Two repos of code share this folder: the **backend** (`backend/`, ours) and the **Flutter app plus CMS** (`lib/`, `lib/cms/`, `lib/main_cms.dart`, `tool/`, `supabase/schema.sql`, the teammate's). The CMS is a Flutter web build in the same Flutter project, not a separate frontend.
- The backend **only verifies** Supabase tokens. It never issues, stores or refreshes any. Learners are anonymous Supabase sessions by default (`is_anonymous` claim).
- Public content is one JSON document (`cms_content`, row `id = 1`) laid over `builtin.json` (goals, subjects, chapters, rights packs, case stories, maxims, passages, achievements) by `content.snapshot.js`. The CMS-edited parts are: questions, flashcards, tips, oldNew, acts, feed, judgments, featuredJudgmentId, exams, dailyQuizzes.

## 2. Complete list of Supabase dependencies

### 2.1 Backend (ours)

| # | Where | Dependency | Class |
|---|---|---|---|
| 1 | [backend/src/middleware/auth.js](../backend/src/middleware/auth.js) | Verifies Supabase JWTs (HS256 secret or JWKS), requires `aud=authenticated` and `role=authenticated`, reads `sub`, `email`, `is_anonymous` | [MODIFY] |
| 2 | [backend/src/config/env.js](../backend/src/config/env.js) | `SUPABASE_URL`, `SUPABASE_KEY`, `SUPABASE_JWT_SECRET`, `auth.audience='authenticated'`, JWKS URL derived from `SUPABASE_URL`, `content.source` values `mock \| supabase` | [MODIFY] |
| 3 | [backend/src/repositories/supabase-content.repository.js](../backend/src/repositories/supabase-content.repository.js) | Reads `cms_content` through Supabase REST with `apikey` header | [MODIFY] replaced by a PostgreSQL repository (kept until cut-over) |
| 4 | [backend/src/repositories/index.js](../backend/src/repositories/index.js) | Chooses the Supabase repository when `CONTENT_SOURCE=supabase` | [MODIFY] |
| 5 | [backend/src/repositories/users.repository.js](../backend/src/repositories/users.repository.js) | `isAdmin()` queries the CMS's `public.admins`; `ensureUser()` lazily creates a profile for any valid Supabase `sub` | [MODIFY] |
| 6 | [backend/src/services/battle.service.js](../backend/src/services/battle.service.js), [profile.service.js](../backend/src/services/profile.service.js) | Use `req.user.isAnonymous` (from the Supabase `is_anonymous` claim) | [MODIFY] |
| 7 | [backend/migrations/001..006](../backend/migrations) | Header comments refer to Supabase. `ENABLE ROW LEVEL SECURITY` with no policy on every table (was to block Supabase's public API). **Harmless on plain PostgreSQL** because the backend's owner role bypasses RLS, but misleading | [CONFIRM] keep as is |
| 8 | [backend/migrations/004_link_profiles_to_auth_users.sql](../backend/migrations/004_link_profiles_to_auth_users.sql) | Adds FK to `auth.users` only if that schema exists. On `nyaya_v3` it silently does nothing | [DONE] safe no-op |
| 9 | [backend/tests/](../backend/tests) | `auth.test.js`, `supabase-repository.test.js`, `no-database.test.js`, `helpers/db.js` (creates stand-in `admins`), `battles.test.js`, `leagues.test.js`, `migrations.test.js` assume Supabase tokens, `admins`, anonymous users | [MODIFY] |
| 10 | [backend/.env.example](../backend/.env.example) | Supabase variables and comments | [MODIFY] |
| 11 | [backend/src/routes/index.js](../backend/src/routes/index.js), [me.routes.js](../backend/src/routes/me.routes.js) | Comments only ("Supabase access token required"). Also notes the CMS/admin API is unimplemented | [MODIFY] comments |
| 12 | `backend/node_modules`, `package.json` | **No Supabase SDK.** Only `jose`, which stays useful for signing and verifying our own JWTs | [DONE] |

### 2.2 Outside the backend (teammate's / Flutter, NOT touched, listed for coordination)

| Where | Dependency |
|---|---|
| [supabase/schema.sql](../supabase/schema.sql) | Defines `admins` (FK to `auth.users`), `cms_content`, `learners` (FK to `auth.users`), `is_admin()` using `auth.uid()`, grants to `anon`/`authenticated`, RLS policies |
| [lib/data/remote/supabase_auth.dart](../lib/data/remote/supabase_auth.dart), `supabase_config.dart` | Supabase Auth REST client: password sign-in (CMS), anonymous sign-up (app), refresh, logout |
| [lib/data/remote/cms_remote.dart](../lib/data/remote/cms_remote.dart) | CMS reads/writes `cms_content`, `admins`, `learners` directly via PostgREST |
| [lib/data/remote/learner_sync.dart](../lib/data/remote/learner_sync.dart), `lib/cms/cms_login.dart`, `lib/main.dart`, `lib/main_cms.dart` | App and CMS wiring to the above |
| [tool/cms_server.dart](../tool/cms_server.dart) | Dev-only local file server (`/content`, `/users`), no auth |
| `docs/` | Supabase mentioned in `NYAYA_KURAL_API_DOCUMENTATION.md` (441 times: auth section, every endpoint's auth note), `openapi.yaml` (64: `bearerAuth` description), `DATABASE_SCHEMA.md`, `API_ENDPOINTS.md`, `API_DOCUMENTATION.md` |

### 2.3 Supabase-specific database features in use

| Feature | Where | Verdict |
|---|---|---|
| `auth.users`, `auth.uid()` | `supabase/schema.sql` only (teammate's file). Backend SQL never references them | Needs replacement table + functions in PostgreSQL |
| `anon` / `authenticated` roles, `GRANT`s, RLS policies | `supabase/schema.sql` | Not needed on plain PostgreSQL; access control moves into the backend |
| PostgREST (`/rest/v1/...`) | `supabase-content.repository.js`, `cms_remote.dart` | Replaced by Express endpoints |
| Supabase Auth REST (`/auth/v1/...`) | Flutter app and CMS | Replaced by Express auth endpoints |

## 3. Existing PostgreSQL implementation

- [DONE] Connection pool and query adapter in [config/database.js](../backend/src/config/database.js): lazy `pg.Pool`, `query()`, `transaction()`, `setAdapter()` for tests, `checkConnection()` for `/health`, 3 s connect timeout.
- [DONE] Parameterised SQL everywhere (`$1`), transactions with row locks for quiz, exam and battle flows.
- [DONE] Migration runner [scripts/migrate.js](../backend/scripts/migrate.js): dry-run by default, `--apply` plus `MIGRATE_CONFIRM_HOST` guard, records into `public.schema_migrations`.
- **[MODIFY]** Connection settings read **`DATABASE_URL`, `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`, `PGSSL`**. The `DB_*` names you now use are **not read**, so today the backend would report "not configured". `scripts/migrate.js` reads `DATABASE_URL` / `PGHOST` the same way and also needs the aliases.
- [DONE] `.env` is git-ignored (`backend/.gitignore` line 2) and is not tracked.

## 4. Existing tables and migration status

Status of `nyaya_v3`: **unknown. I have not connected.** Whether migrations 001 to 006 are applied there is unverified.

| Migration | Tables | Notes |
|---|---|---|
| 001 | `user_profiles` (PK `user_id uuid`), `user_settings` | `user_id` was "the Supabase Auth user id". No users table, no password column |
| 002 | `saved_items`, `read_items` | |
| 003 | `quiz_sessions`, `quiz_session_answers`, `user_stats`, `streak_days`, `reward_transactions`, `user_achievements` | Server-held answer keys; never exposed |
| 004 | (none) | Conditional FK to `auth.users`, no-op without it |
| 005 | `exam_attempts`, `exam_attempt_answers` | |
| 006 | `league_memberships`, `league_seasons`, `league_season_results`, `battles`, `battle_players`, `battle_answers` | |

Not created by any backend migration (only in the teammate's `supabase/schema.sql`): `admins`, `cms_content`, `learners`. So `isAdmin()` currently returns false on a database without `admins` (it catches error `42P01`).

Content is **not** in tables. It lives in one JSON document plus `builtin.json`.

## 5. Authentication migration plan

### 5.1 Principle: keep `user_profiles.user_id` as the identity key

Every existing table references `user_profiles(user_id)`. Do **not** change that. Add credentials beside it so all Phase 1 to 5 APIs keep working unchanged.

### 5.2 New tables [BUILD]

```
auth_accounts        user_id uuid PK → user_profiles(user_id) ON DELETE CASCADE
                     email citext UNIQUE NULL, password_hash text NULL (bcrypt or Argon2id),
                     role text NOT NULL DEFAULT 'learner' CHECK (role IN ('learner','admin')),
                     is_anonymous boolean NOT NULL DEFAULT false,
                     email_verified_at, failed_attempts int, locked_until, last_login_at, created_at, updated_at
auth_refresh_tokens  id uuid PK, user_id → auth_accounts, token_hash text UNIQUE (SHA-256, never raw),
                     family_id uuid, device text, created_at, expires_at, revoked_at, replaced_by uuid
auth_password_resets id uuid PK, user_id, token_hash UNIQUE, expires_at, used_at, created_at
```

`admins` is **not** recreated: admin = `auth_accounts.role = 'admin'`. This avoids a duplicate users or admins table. Whether `learners` (the CMS's learner list) is also a duplicate of `user_profiles` is Section 7 and Section 14.

### 5.3 Endpoints [BUILD] under `/api/v1/auth`

`POST /register`, `POST /login`, `POST /refresh`, `POST /logout`, `POST /logout-all`, `POST /forgot-password`, `POST /reset-password`, `POST /guest` (anonymous account, replaces Supabase anonymous sign-in), `POST /upgrade` (guest to email account, keeps the same `user_id` and therefore all progress), `POST /admin/login` (or reuse `/login` with role claim).

Existing `/me/deactivate`, `/me/reactivate`, `DELETE /me`: already implemented [DONE], they only depend on `user_id`. Add: deleting an account also revokes all its refresh tokens and removes the `auth_accounts` row.

### 5.4 Tokens

- Access JWT: HS256 (or EdDSA/RS256 if separate services later), 15 min, claims `sub`, `role`, `is_anonymous`, `iat`, `exp`, `iss`, `aud`. Signed with a new `JWT_SECRET` env var, never a Supabase secret.
- Refresh token: random 256-bit, stored hashed, rotation on every use with reuse detection (reuse revokes the whole `family_id`).
- Passwords: **Argon2id** preferred (`argon2` npm), bcrypt acceptable (`bcryptjs` avoids native build issues on Windows). **[CONFIRM]**
- Reset: single-use, 30-minute token, hashed in DB. **Email delivery needs an SMTP or transactional provider.** **[CONFIRM]**
- Login throttling: per-email and per-IP rate limit plus lock-out; no user-enumeration in error messages. Generic response on forgot-password.

### 5.5 Middleware change [MODIFY]

`requireUser` keeps its shape (`req.user = { id, isAnonymous, status, isPro }`), so **no controller or service changes**. Only token verification (our secret and claims) and `isAdmin` (reads `auth_accounts.role`) change. During the transition it can accept **both** token types behind a flag, so the existing app keeps working until the Flutter client moves.

### 5.6 Existing user data

Existing `user_profiles.user_id` values come from Supabase `auth.users`. Whether any real users exist in `nyaya_v3` is unknown. If none (development only), no data migration is needed. If real users exist, they can keep `user_id` and set a password through the reset flow, or be imported (Supabase bcrypt hashes can be exported and verified by bcrypt). **[CONFIRM]**

## 6. Content repository migration plan

### 6.1 Phase A: smallest, safest [BUILD]

Add `CONTENT_SOURCE=postgres` and `postgres-content.repository.js` implementing the same `{ name, getSnapshot() }` contract and the same 60 s cache. Table:

```
cms_content   id int PK DEFAULT 1 CHECK (id = 1), data jsonb NOT NULL, version int NOT NULL DEFAULT 1,
              updated_by uuid → user_profiles, updated_at timestamptz
cms_content_history  id bigserial, data jsonb, version int, updated_by, created_at   (rollback / audit)
```

This is the **same shape the CMS already writes**, so `buildSnapshot()`, every Phase 1 content API, quiz, exam and arena logic, and the CMS document format stay **unchanged**. `builtin.json` keeps supplying the non-CMS lists.

### 6.2 Phase B: optional normalisation [CONFIRM]

Splitting the JSON into relational tables (laws, sections, judgments, questions, exams...) gives per-record editing, referential integrity and validation, but it is a large redesign and the request says not to redesign unnecessarily. **Recommendation: do not do Phase B now.** Revisit after the app is live on Phase A.

### 6.3 Seeding

One-off script (run only after approval) loads `src/data/seed/cms-content.json` into `cms_content` so a fresh `nyaya_v3` is not empty, or imports the document currently in Supabase if the teammate exports it.

## 7. CMS integration plan

Target: **CMS → Express admin APIs → PostgreSQL**, no database credentials in the CMS.

### 7.1 Admin endpoints [BUILD] (all `requireUser` + `requireRole('admin')`)

| Endpoint | Replaces (today) |
|---|---|
| `GET /api/v1/admin/content` | CMS GET `cms_content?id=eq.1` |
| `PUT /api/v1/admin/content` | CMS POST `cms_content?on_conflict=id` |
| `GET /api/v1/admin/content/history` | none (new, rollback) |
| `GET /api/v1/admin/learners` | CMS GET `learners` |
| `DELETE /api/v1/admin/learners/:id` | CMS DELETE `learners` |
| `GET /api/v1/admin/me` | CMS GET `admins?user_id=eq.<id>` |

- `PUT` validates the whole document with `zod` (the same shapes the read APIs and quiz/exam logic depend on, e.g. every question has options and a correct index) and rejects invalid content with 422 instead of publishing it. Optimistic concurrency via `version` / `If-Match` so two editors cannot silently overwrite each other.
- `learners`: **no new table.** Learner list is served from `user_profiles` + `user_stats` + `auth_accounts.last_login_at`. The CMS's `learners.data` JSON is not recreated. **[CONFIRM]** the CMS needs nothing in it beyond that.
- First admin: seeded by a CLI script (`npm run create-admin -- <email>`), never by an open endpoint.

### 7.2 What changes in the CMS

The CMS files are the teammate's and **will not be touched without explicit approval**. Required changes on their side (for you to share): replace `SbAuth` + `CmsRemote` HTTP calls with calls to the endpoints above, and remove `SupabaseConfig`. Interim option: leave the CMS on Supabase while the backend reads Postgres only after the cut-over step (Section 13).

## 8. Environment variable changes

| Variable | Change |
|---|---|
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_SSL` | **Add** support. Precedence: `DATABASE_URL` > `DB_*` > `PG*`, so existing setups keep working. Also in `scripts/migrate.js` |
| `DB_POOL_MAX` | Optional alias for `PGPOOL_MAX` |
| `JWT_SECRET`, `JWT_ISSUER`, `JWT_ACCESS_TTL` (15m), `JWT_REFRESH_TTL` (30d) | **Add** |
| `PASSWORD_HASH` (argon2/bcrypt) and cost parameters | **Add** |
| `SMTP_*` or provider key, `APP_BASE_URL` | **Add** (password reset) |
| `ADMIN_BOOTSTRAP_EMAIL` | Optional, used by the create-admin script |
| `CONTENT_SOURCE=postgres` | **Add** value; becomes default after cut-over |
| `SUPABASE_URL`, `SUPABASE_KEY`, `SUPABASE_JWT_SECRET` | **Remove** at the final step only |

`DB_SSL`: through the SSH tunnel to `127.0.0.1:5434`, `false` is normal. Never log the pool config or connection string.

## 9. Required new tables and migrations

Numbered to follow `006`, **all additive**, none altering existing tables:

| File | Contents |
|---|---|
| `007_auth_accounts.sql` | `citext` extension (needs a privileged role: **[CONFIRM]** or use `lower(email)` unique index instead), `auth_accounts`, `auth_refresh_tokens`, `auth_password_resets`, indexes |
| `008_cms_content.sql` | `cms_content`, `cms_content_history` |
| `009_backfill_accounts.sql` (only if real users exist) | Create `auth_accounts` rows for existing profiles |

No changes to the 12 existing user-data tables. No `admins` or `learners` tables.

## 10. Existing APIs that need changes

| API group | Change |
|---|---|
| `/laws`, `/search`, learning, discover, `/achievements` (Phase 1, public) | **None.** Only the content repository underneath changes |
| `/me/*`, quiz, rewards, streak, achievements (Phases 2 and 3) | **None** at API level. Only the token verifier changes |
| Exams (Phase 4) | **None** |
| Leagues, battles (Phase 5) | **None**, provided `is_anonymous` is kept in the token. Today guests cannot battle unless `ARENA_ALLOW_ANONYMOUS=true`; that rule is preserved |
| `/health` | Unchanged (already reports database state) |
| New `/auth/*`, `/admin/*` | **[BUILD]** |
| OpenAPI and docs | Update auth sections after implementation |

## 11. Security considerations

- Hash passwords with Argon2id/bcrypt; never store or log raw passwords, tokens or reset links. Refresh and reset tokens stored hashed only.
- Refresh rotation with reuse detection; revoke all on password change, logout-all, deactivation and deletion.
- Rate-limit `/auth/*` (new dependency `express-rate-limit`), account lock-out, constant-time comparison, uniform error messages.
- `JWT_SECRET`: at least 32 random bytes, different per environment, never in git or in Flutter.
- Admin endpoints: admin role re-checked in the database on every call (not only from the token) so revocation is immediate. Separate audit trail via `cms_content_history.updated_by`.
- Quiz and exam answer keys remain server-side only (existing rule, keep).
- CORS: restrict `CORS_ORIGINS` to the CMS origin(s) in production.
- The database is reached through an SSH tunnel; no database port is exposed. The backend must not run as the DB owner in production (least-privilege role), **[CONFIRM]** with Gowtham.
- Removing RLS-without-policy is not required; with a plain role it is inert. Leaving it on as defence-in-depth is fine but a non-owner role would then see **no rows**, so the production role must be the table owner or a policy must be added. **[CONFIRM]**
- Supabase leftovers: rotate or discard the Supabase keys after cut-over; the pasted `.env` contains them and must remain untracked.

## 12. Testing and verification strategy

1. Keep all existing tests green at every step (PGlite-based, runs without the shared DB).
2. New tests: password hashing, register/login/refresh rotation/reuse detection/logout/reset, lock-out, guest-to-account upgrade preserving progress, role enforcement, admin content validation and versioning, postgres content repository vs the mock snapshot (golden comparison with `cms-content.json`).
3. Dual-token mode test: Supabase-style token still accepted while the flag is on; rejected when off.
4. Contract check: run the existing API suites against the new content source and compare responses to the mock source.
5. Real database: only after connectivity is verified (tunnel up, key added, `pg_isready` / `SELECT 1`), run `node scripts/migrate.js` dry-run first, review pending list, then `--apply` with `MIGRATE_CONFIRM_HOST`. Back up or use a throwaway schema first. Needs your explicit go-ahead each time.

## 13. Step-by-step implementation order (safest first)

0. **Prerequisites:** Gowtham adds your SSH key; tunnel up; confirm `nyaya_v3` may receive these migrations and which DB role the backend uses.
1. **`DB_*` env aliases** in `env.js` and `migrate.js`; unit test; no behaviour change. **[MODIFY]**
2. **Verify connectivity** (`SELECT 1`), then migrate **dry-run** only; read what is pending. No writes.
3. **Apply migrations 001 to 006** to `nyaya_v3` if not present (approval required).
4. **Migration 008 + PostgreSQL content repository** (`CONTENT_SOURCE=postgres`), seeded from `cms-content.json`. Phase 1 to 5 read APIs now run with **zero Supabase calls**. Roll back = set `CONTENT_SOURCE=mock`.
5. **Migration 007 + auth module** (`/auth/*`, tokens, hashing, throttling) added **alongside** the Supabase verifier (dual mode). Nothing existing breaks.
6. **Admin APIs** (`/admin/*`), admin bootstrap script, content validation and history.
7. **Agree and ship client changes** with the teammate: app uses `/auth/guest` + `/auth/refresh`; CMS uses `/auth/login` + `/admin/*`. (Flutter and CMS files; separate approved task.)
8. **Cut-over:** turn off Supabase verification, set `CONTENT_SOURCE=postgres` as default, migrate data if real users exist.
9. **Clean-up (separate approval):** remove `supabase-content.repository.js`, Supabase env vars, Supabase tests, update `openapi.yaml` and all docs, retire `supabase/schema.sql` and Flutter Supabase files.

Steps 1 to 6 are backend-only and reversible. Step 7 is the only one that touches the other team's code. Step 8 is the only point of no return, so do it last.

## 14. Risks and unresolved decisions

| # | Item | Class |
|---|---|---|
| 1 | **Flutter and CMS depend on Supabase directly** (Auth REST and PostgREST). Backend-only migration cannot remove Supabase from the product until the teammate's client code changes. The "do not touch Flutter or CMS" rule means step 7 needs approval and coordination | [CONFIRM] |
| 2 | Are there real learners in Supabase to carry over, or is it development data only? | [CONFIRM] |
| 3 | Argon2id vs bcrypt | [CONFIRM] |
| 4 | Password reset needs an email provider; none exists. Until then, forgot-password cannot work | [CONFIRM] |
| 5 | Should anonymous guest accounts remain the default (current app behaviour) or require sign-up? Affects battles (`ARENA_ALLOW_ANONYMOUS`) | [CONFIRM] |
| 6 | Learner list for the CMS: derive from `user_profiles`/`user_stats`, or keep a `learners.data` JSON? | [CONFIRM] |
| 7 | Content stays one JSON document (recommended) or becomes relational | [CONFIRM] |
| 8 | DB privileges: can the backend role create tables, `citext`, run migrations on `nyaya_v3`? Which role in production? RLS-without-policy interaction (Section 11) | [CONFIRM] with Gowtham |
| 9 | `172.16.3.2` can change if the DB container is recreated; the tunnel target may need updating | Operational |
| 10 | The `.env` currently contains Supabase values; keep it untracked, rotate afterwards | Operational |
| 11 | Reusing the existing `nyaya-staging` SSH key for this server | Operational, user's choice |
| 12 | Existing claim `role = 'authenticated'` is checked today; our tokens use `learner`/`admin`, so verifier must change together with the issuer | [MODIFY], covered in step 5 |

## 15. Safest order in one paragraph

First make the backend understand `DB_*` and prove the tunnel works, with read-only checks. Then move **content** off Supabase (additive table plus a new content source, easy to roll back). Then add **backend-owned auth next to** Supabase auth, then the **admin APIs**, all without removing anything. Only when the app and CMS are ready to call these endpoints do you flip to the new auth and finally delete the Supabase code. This keeps Phases 1 to 5 working at every step.

**Waiting for your approval before implementing anything.**
