# Step 1: Supabase to PostgreSQL Migration Requirements

Date: 2026-12-11. Audit and planning only. No source, SQL migration, database object or data was changed, the live database was not contacted, no key or secret was read or printed, and Flutter and CMS files were not modified.

Builds on: [SUPABASE_TO_POSTGRES_MIGRATION_PLAN.md](SUPABASE_TO_POSTGRES_MIGRATION_PLAN.md) and [SUPABASE_DATA_MIGRATION_AUDIT.md](SUPABASE_DATA_MIGRATION_AUDIT.md).

Legend: **[V]** verified in code or by a read-only check in this repository, **[A]** assumption or inference, **[X]** inaccessible, needs the Supabase owner.

---

## 1. Corrections to the earlier audit

Re-checking the audit against the code found three things to correct or sharpen:

| # | Earlier statement | Finding | Source |
|---|---|---|---|
| 1 | "Quiz, rewards, streaks... are not stored in Supabase at all." | **Partly wrong.** The app uploads an aggregate progress snapshot into `learners.data`: `lifetimeXp`, `weeklyXp`, `streak`, `coins`, `accuracy`, `questionsAnswered`, `battlesWon`, `battlesLost`, plus profile fields. Per-session history (quiz sessions, answers, saved/read items, exam attempts) is still **not** in Supabase | [V] `lib/data/remote/learner_sync.dart` |
| 2 | "The Flutter app and the CMS both depend on Supabase." | **Only the copy of `lib/` inside this repository does.** The standalone app at `D:\DWS\nyaya-kural` has **no** Supabase references and no `lib/cms` folder. Its `lib/` also differs from this repo's (for example `nav.dart`, coin widgets). So the Supabase dependency is in the CMS and the app copy living in this repo | [V] grep and directory comparison, read-only |
| 3 | `learners.data` keys "unknown" | **Known from the client code** (list above). The live JSON may still contain other keys | [V] code, [X] live rows |

Everything else in the audit was re-confirmed (section 2 to 3).

## 2. Current architecture

```
THIS REPO  lib/ (app copy + CMS)  --Supabase Auth REST--------------------> Supabase Auth   (anon sign-up, password sign-in, refresh)
           lib/cms/               --PostgREST: cms_content, admins, learners-> Supabase tables [X]
           lib/.../learner_sync   --PostgREST: learners (profile + progress snapshot)

D:\DWS\nyaya-kural  (standalone app)  no Supabase code. No backend client in this audit. [V]

Express backend (backend/)  --pg (DB_* via tunnel)--> nyaya_v3   18 app tables + schema_migrations, all empty  [V]
                            --verifies JWTs (Supabase HS256 secret or JWKS)  <- Supabase Auth tokens
                            --reads content: CONTENT_SOURCE = mock | supabase (default mock; .env says supabase)
```

- Backend phases 1 to 5 are implemented on PostgreSQL and tested (149 tests, in-memory PostgreSQL). [V]
- `nyaya_v3`: migrations 001 to 006 applied by `nyaya_v3_dev`; RLS on, no policies; migration 004 was a no-op. [V]

## 3. Verified Supabase dependencies

### 3.1 Backend source [V]

| File | Dependency |
|---|---|
| `backend/src/middleware/auth.js` | Verifies Supabase-issued JWTs (`aud=authenticated`, `role=authenticated`, `sub`, `email`, `is_anonymous`). Never issues tokens |
| `backend/src/config/env.js` | `SUPABASE_URL`, `SUPABASE_KEY`, `SUPABASE_JWT_SECRET`; `CONTENT_SOURCE` values `mock`/`supabase`; JWKS URL derived from the project URL |
| `backend/src/repositories/supabase-content.repository.js` and `repositories/index.js` | Reads `cms_content` (id=1) over Supabase REST with the anon key |
| `backend/src/repositories/users.repository.js` | `isAdmin()` reads Supabase's `public.admins`; `ensureUser()` lazily creates a profile for any valid Supabase `sub` |
| `battle.service.js`, `profile.service.js` | Use `req.user.isAnonymous` from the token |
| Tests (`auth`, `supabase-repository`, `no-database`, `battles`, `leagues`, `migrations`, helpers) | Assume Supabase-style tokens and a stand-in `admins` table |
| `.env.example`, route comments, `docs/*` | Supabase wording |

### 3.2 Supabase-side objects (from `supabase/schema.sql`, the teammate's file) [V as definitions]

| Object | Columns / purpose | Live state |
|---|---|---|
| `auth.users` (Supabase built-in) | id uuid, email, encrypted_password, is_anonymous, timestamps, metadata | [X] not readable |
| `public.admins` | `user_id uuid PK -> auth.users` | Exists (anon read denied) [V]; rows [X] |
| `public.learners` | `id uuid PK -> auth.users`, `data jsonb`, `registered_at`, `last_seen` | Exists (anon read denied) [V]; rows [X] |
| `public.cms_content` | `id int = 1`, `data jsonb`, `updated_at` | **Not found in the live project** [V]. Public read policy, admin-only write (per SQL) |
| `public.is_admin()`, RLS policies, grants to `anon`/`authenticated` | Supabase-only access control | Not needed on plain PostgreSQL |

### 3.3 CMS and app code in this repo (not modified) [V]

| File | Dependency |
|---|---|
| `lib/data/remote/supabase_auth.dart`, `supabase_config.dart` | Supabase Auth REST client: password sign-in (CMS), anonymous sign-up (app), refresh, logout; project URL and publishable key defaults in source |
| `lib/data/remote/cms_remote.dart` | CMS reads and writes `cms_content`, `admins`, `learners` directly via PostgREST |
| `lib/data/remote/learner_sync.dart` | App registers and syncs a learner row |
| `lib/cms/cms_login.dart`, `lib/main.dart`, `lib/main_cms.dart` | Wiring |
| `tool/cms_server.dart` | Dev-only local file server, no auth |

## 4. Data inventory and limitations

| Data | Where | Count | Status |
|---|---|---|---|
| Auth accounts | Supabase `auth.users` | unknown | [X] |
| Admins | Supabase `admins` | unknown | [X] |
| Learners | Supabase `learners` | unknown | [X] |
| Published CMS document | Supabase `cms_content` | **table not found** | [V] missing |
| CMS content (seed) | `backend/src/data/seed/cms-content.json` | questions 81, exams 6, judgments 6, acts 7, flashcards 12, feed 12, tips 6, oldNew 20, dailyQuizzes 1, opponents 4, league 30 | [V] local file, generated from Flutter mock data, not a live CMS export |
| Built-in content | `backend/src/data/seed/builtin.json` | goals 6, subjects 6, chapters 6, rightsPacks 3, caseStories 5, passages 7, achievements 9, maxims 4 | [V] |
| Local dev CMS files | `tool/cms_content.json`, `tool/cms_users.json` | absent | [V] |
| `nyaya_v3` application data | PostgreSQL | 18 tables, 0 rows | [V] |

**Limitations:** no service-role key, no direct Supabase database access and no export. The JWT secret in `.env` was deliberately not used. Anonymous sign-ins are disabled in the project [V], and the mobile app that actually ships may not use Supabase at all (section 1, item 2).

## 5. Data to preserve vs data that can be recreated

| Data | Verdict | Reason |
|---|---|---|
| **Admin accounts** (who can edit the CMS) | **Preserve**, or recreate by hand | Few people; can be recreated with a create-admin script if their emails are known |
| **Real learner accounts and passwords** | **Preserve only if real users exist** [X] | Cannot be recreated; users would need to re-register or reset passwords |
| **`learners` progress snapshot** (xp, coins, streak, questions answered) | **Preserve if real users exist** [X] | Aggregates only; per-session history never reached Supabase |
| **CMS-published content** | **Preserve only if the live project actually holds edited content** [X]. The table is missing, so probably nothing to preserve | Otherwise recreate from seed |
| Seed CMS content (81 questions, 6 exams and so on) | **Recreate from local seed** | Files exist in git-ignored-safe form in the repo |
| Built-in content | **Recreate** (stays a file) | |
| Quiz/exam/saved/read/league/battle history | Nothing exists in Supabase | New data only |
| `raw_user_meta_data`, `platform`, `weeklyXp`, `battlesWon/Lost` | Optional, probably drop | No destination, derivable or low value |

## 6. PostgreSQL destination schema requirements

### 6.1 Already exists (`nyaya_v3`) [V]
`user_profiles`, `user_settings`, `user_stats`, `streak_days`, `reward_transactions`, `user_achievements`, quiz, exam, league and battle tables, `saved_items`, `read_items`, `schema_migrations`.

### 6.2 Needs creating (new migrations, none yet written)

**Migration 007, authentication**
```
auth_accounts        user_id uuid PK -> user_profiles ON DELETE CASCADE
                     email text NULL (+ UNIQUE index on lower(email), avoids needing the citext extension)
                     password_hash text NULL, role text ('learner','admin') default 'learner',
                     is_anonymous boolean, email_verified_at, failed_attempts int, locked_until,
                     last_login_at, created_at, updated_at
auth_refresh_tokens  id uuid PK, user_id -> auth_accounts, token_hash UNIQUE, family_id uuid, device,
                     created_at, expires_at, revoked_at, replaced_by
auth_password_resets id uuid PK, user_id, token_hash UNIQUE, expires_at, used_at, created_at
```

**Migration 008, CMS content**
```
cms_content          id int PK DEFAULT 1 CHECK (id = 1), data jsonb NOT NULL, version int NOT NULL DEFAULT 1,
                     updated_by uuid -> user_profiles, updated_at
cms_content_history  id bigserial PK, version int, data jsonb, updated_by uuid, created_at
```

**Not created:** `admins` (admin is `auth_accounts.role`), `learners` (served from `user_profiles` + `user_stats` + `auth_accounts.last_login_at`).

Notes: `nyaya_v3_dev` can create tables in `public` [V]. Extensions such as `citext` were avoided because creating them normally needs elevated rights [A].

## 7. Data mapping (where possible)

### 7.1 `auth.users` and `admins` to `user_profiles` + `auth_accounts`
| Source | Destination | Notes |
|---|---|---|
| `id` | `user_profiles.user_id`, `auth_accounts.user_id` | Both uuid. **IDs preserved** [V types] |
| `email` | `user_profiles.email`, `auth_accounts.email` | Lower-case; check duplicates first |
| `encrypted_password` (bcrypt) | `auth_accounts.password_hash` | Compatible with a bcrypt library [A]; never print or log |
| `is_anonymous` | `auth_accounts.is_anonymous` | Decide whether to import anonymous users at all |
| `created_at` | `user_profiles.created_at` | |
| `last_sign_in_at` | `auth_accounts.last_login_at` | |
| `admins.user_id` exists | `auth_accounts.role = 'admin'` | |
| `raw_user_meta_data` | none | Drop after review |

### 7.2 `learners` to `user_profiles` / `user_settings` / `user_stats` (keys from `learner_sync.dart`) [V keys]
| `learners.data` key | Destination | Note |
|---|---|---|
| `name`, `handle`, `city`, `college`, `phone`, `email` | `user_profiles.*` | Text, default `''` |
| `bio` | `user_profiles.bio` | **Must be truncated to 80 chars** (table CHECK) |
| `goalId` | `user_profiles.goal_id` and `user_settings.goal_id` | |
| `isPro` | `user_profiles.is_pro` | |
| `lifetimeXp` | `user_stats.xp_total` | |
| `coins` | `user_stats.coins_total` | |
| `streak` | `user_stats.current_streak` (and `longest_streak` at least equal) | |
| `questionsAnswered` | `user_stats.questions_answered` | |
| `accuracy` | `user_stats.correct_answers` ~ round(accuracy x questionsAnswered) | **Lossy**; flag as approximate |
| `weeklyXp`, `battlesWon`, `battlesLost` | **none** | Weekly XP and battle results are computed from new tables; imported counters would conflict |
| `platform` | **none** | |
| `registered_at` | `user_profiles.created_at` | Rule needed if it differs from `auth.users.created_at` |
| `last_seen` | `auth_accounts.last_login_at` | |

Imported progress must not create `reward_transactions`; otherwise rewards are double-counted. Whether to set `rewards` only through `user_stats` is a decision (section 8).

### 7.3 `cms_content.data` to `cms_content.data`
Copy the JSON verbatim; the backend validator and `buildSnapshot` already define its shape. IDs are text slugs (`bns-12`, `clat-1`, `puttaswamy`) and must not be changed, because user tables reference them as text. Seed arrays `opponents` and `league` are ignored by the backend.

## 8. Unresolved decisions

For **Gowtham sir or the Supabase project owner**:

| # | Decision / information needed | Blocks |
|---|---|---|
| 1 | **Do real users exist in Supabase?** If yes, provide an export of `auth.users` (id, email, is_anonymous, timestamps), `admins`, `learners`. Passwords only if you want to keep logins | Step 6 and the scope of Step 4 |
| 2 | **Does the live project hold edited CMS content?** The table is not found. If the CMS saves somewhere else, where? | Step 3 seed vs import |
| 3 | **Which Flutter app is the product:** `D:\DWS\nyaya-kural` (no Supabase) or the copy in this repo? | Step 6 client integration |
| 4 | Keep anonymous guest accounts as the default? (Supabase anonymous sign-ins are currently off.) Battles require non-anonymous unless `ARENA_ALLOW_ANONYMOUS` | Step 4 |
| 5 | Password hash: bcrypt (compatible with imports) or Argon2id | Step 4 |
| 6 | Email provider for password reset and verification (none exists) | Step 4 |
| 7 | Backend production database role: owner role or least privilege (RLS is on with no policies, so non-owners see no rows) | Step 2 and deploy |
| 8 | Whether to import the `learners` progress snapshot into `user_stats` | Step 6 |
| 9 | Who migrates the CMS and app screens to the new endpoints, and when (their files are not touched without approval) | Step 6 |
| 10 | Initial admin: which email(s) | Step 5 |

## 9. Recommended implementation sequence (Steps 2 to 6)

Each step needs its own approval; all but Step 6 stay in the backend and are reversible.

| Step | Work | Touches | Rollback |
|---|---|---|---|
| **2** | Write migrations **007 (auth tables)** and **008 (cms_content + history)**, test them in-memory, then dry-run and apply to `nyaya_v3` with the existing safeguards | `backend/migrations`, tests | Tables are additive and empty; `drop table` of the new ones only |
| **3** | **PostgreSQL content repository** (`CONTENT_SOURCE=postgres`) + seed loader script that writes `cms-content.json` into `cms_content` (or the live export if decision 2 says it exists). Phase 1 to 5 read APIs then run with **no Supabase call** | `backend/src/repositories`, `env.js`, scripts | Set `CONTENT_SOURCE=mock` |
| **4** | **Backend authentication** next to Supabase verification (dual mode): register, login, refresh with rotation, logout, forgot/reset, guest, deactivate/delete revoke tokens; rate limiting; `JWT_SECRET` | `backend/src/auth`, middleware, routes, tests | Disable the new routes; Supabase tokens keep working |
| **5** | **Admin APIs** (`/api/v1/admin/content`, history, learners, me), content validation, versioning, `create-admin` script | `backend/src/admin`, routes | Remove the routes; content still served by Step 3 |
| **6** | **Data import (only if decisions 1/2/8 say there is data)** into a scratch copy first, validated counts and spot checks, then `nyaya_v3`; plus the client integration contract for the CMS and app (done by the teammate) and a cut-over checklist; retire Supabase only after an agreed run-in period | import script, docs; client work by the teammate | `pg_dump` before import; delete by import batch; Supabase stays untouched until cut-over |

Rationale: content comes before auth because it has no users, no secrets and is trivially reversible; auth comes before admin because admin endpoints depend on roles; import comes last because it depends on the schema from Step 2, the auth format from Step 4 and the answers to decisions 1 to 3.

## 10. Step 1 completion checklist

- [x] Re-checked the earlier audit against backend source and the CMS/app code in this repo
- [x] Corrected three statements (progress snapshot exists, only this repo's `lib/` uses Supabase, `learners.data` keys known)
- [x] Listed verified dependencies in backend, Supabase objects, CMS and app code
- [x] Separated verified facts [V], assumptions [A] and inaccessible information [X]
- [x] Classified data as preserve vs recreate from seed
- [x] Defined destination schema (migrations 007 and 008; no `admins` or `learners` tables)
- [x] Mapped Supabase fields to PostgreSQL columns, with lossy and unmapped items flagged
- [x] Listed 10 unresolved decisions with owners and what each blocks
- [x] Recommended Steps 2 to 6 with rollback
- [ ] **Open: decisions 1 to 3 need Gowtham sir or the Supabase owner before Step 6; none block Steps 2 to 5**
