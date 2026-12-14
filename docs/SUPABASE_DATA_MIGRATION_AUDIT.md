# Supabase Data Migration Audit

Date: 2026-12-11. Read-only audit. No data was inserted, updated, deleted or transferred, no object was created or altered, and no source, Flutter or CMS file was changed. No credentials appear in this document.

Companion to [SUPABASE_TO_POSTGRES_MIGRATION_PLAN.md](SUPABASE_TO_POSTGRES_MIGRATION_PLAN.md).

## 1. Access available for this audit (important limitation)

| Access | Available? | Effect |
|---|---|---|
| Supabase publishable (anon-level) key | Yes (the backend's configured read key) | Only what the public Row Level Security rules allow |
| Supabase service-role / secret key | **No** | Cannot read `auth.users`, `admins`, `learners` |
| Supabase direct Postgres connection | **No** | Cannot count rows or list schemas |
| Supabase JWT secret | Present in `.env` | **Deliberately not used.** It could mint tokens for any user, which would bypass the access rules and is beyond what was authorised for a read-only audit |
| Local `nyaya_v3` (read-only) | Yes | Confirmed: 18 empty application tables plus `schema_migrations` |

**Consequence:** row counts for `auth.users`, `admins` and `learners` could NOT be obtained. Everything marked "unverified" below needs either an export from the Supabase owner or a read-only credential (see section 9).

## 2. What was observed in Supabase (anon key, read-only requests)

| Object | Result | Meaning |
|---|---|---|
| `public.learners` | `42501 permission denied for table learners` | **Table exists.** Anon has no rights, as designed. Rows not countable |
| `public.admins` | `42501 permission denied for table admins` | **Table exists.** Rows not countable |
| `public.cms_content` | `PGRST205 table not found in the schema cache` | **Table does not appear to exist**, or was never created in this project. This conflicts with `supabase/schema.sql`, and it explains why the backend's earlier `CONTENT_SOURCE=supabase` test run returned HTTP 404 |
| Other guesses (`cms_users`, `content`, `user_profiles`) | Not found | No evidence of other application tables |
| Auth settings (public endpoint) | Email sign-up enabled, email auto-confirm off, **anonymous sign-ins disabled** | The app's default "anonymous learner" sign-in cannot currently succeed against this project |
| Table list via PostgREST root | 401 | Full table inventory unobtainable with this key |

Reading these results together: the live Supabase project probably holds **little or no learner data**. Anonymous sign-ins are off, `cms_content` is missing, and the app keeps quiz, streak and reward state on the device. This is an inference, not a verified fact.

## 3. Data inventory

### 3.1 Supabase-side data (unverified counts)

| Source | Columns | Expected content | Count |
|---|---|---|---|
| `auth.users` | id (uuid), email, encrypted_password (bcrypt), is_anonymous, created_at, last_sign_in_at, raw_user_meta_data | CMS admin logins, any email users, any (now blocked) anonymous learners | **Unverified** |
| `public.admins` | user_id (uuid, FK to auth.users) | CMS editors | **Unverified** |
| `public.learners` | id (uuid, FK to auth.users), data (jsonb), registered_at, last_seen | One row per app install that synced | **Unverified** |
| `public.cms_content` | id (=1), data (jsonb), updated_at | The published CMS document | **Table not found** |

### 3.2 Local content files (the content that actually exists today)

| File | Contents |
|---|---|
| `backend/src/data/seed/cms-content.json` (127 KB) | questions 81, flashcards 12, tips 6, oldNew 20, acts 7, feed 12, exams 6, judgments 6, dailyQuizzes 1, opponents 4, league 30, featuredJudgmentId |
| `backend/src/data/seed/builtin.json` (32 KB) | goals 6, subjects 6, chapters 6, rightsPacks 3, caseStories 5, passages 7, achievements 9, maxims 4 |
| `tool/cms_content.json`, `tool/cms_users.json` | **Not present** (git-ignored dev files of the local CMS server) |

The seed was generated from the Flutter mock data, not exported from a live CMS. **There is no evidence of real CMS-authored content in Supabase.**

### 3.3 `nyaya_v3` today
18 application tables plus `schema_migrations`, all empty, owned by `nyaya_v3_dev`. No auth or content tables yet.

## 4. Identifiers and relationships

| Item | Finding |
|---|---|
| User ID type | Supabase `auth.users.id` is `uuid`. `nyaya_v3.user_profiles.user_id` is also `uuid` and every application table references it |
| Foreign keys in Supabase | `admins.user_id` and `learners.id` both reference `auth.users(id)` with `ON DELETE CASCADE`. `cms_content` has none |
| Foreign keys in `nyaya_v3` | All 17 other tables hang off `user_profiles(user_id)`. Migration 004 (FK to `auth.users`) was a no-op, so nothing ties them to Supabase |
| Content ID shapes (seed) | Text slugs, not UUIDs: `bns-12`, `coi-4`, `clat-1`, `puttaswamy`, `dq-default`, `f3`. These are stored inside the JSON document and referenced from user tables (saved/read items, quiz answers, exam attempts) as text, so they must be kept verbatim |

## 5. Mapping to `nyaya_v3`

| Supabase source | Destination | Status |
|---|---|---|
| `auth.users.id` | `user_profiles.user_id` | Table exists. **IDs can be preserved** (same type) |
| `auth.users.email` | `user_profiles.email` and (future) `auth_accounts.email` | Profile column exists. `auth_accounts` **does not exist yet** |
| `auth.users.encrypted_password` | (future) `auth_accounts.password_hash` | **No destination yet**. Supabase hashes are bcrypt, so they can be verified by a bcrypt library and users would not need to reset passwords |
| `auth.users.is_anonymous` | (future) `auth_accounts.is_anonymous` | No destination yet |
| `auth.users.created_at` | `user_profiles.created_at` | Exists |
| `auth.users.last_sign_in_at` | (future) `auth_accounts.last_login_at` | No destination yet |
| `auth.users.raw_user_meta_data` | none | **No destination.** Content unknown; likely safe to drop after review |
| `admins.user_id` | (future) `auth_accounts.role = 'admin'` | No destination yet. No `admins` table by design |
| `learners.id` | `user_profiles.user_id` | Exists |
| `learners.registered_at` | `user_profiles.created_at` | Exists. Needs a rule when it differs from `auth.users.created_at` |
| `learners.last_seen` | (future) `auth_accounts.last_login_at` | No destination yet |
| `learners.data` (jsonb) | `user_profiles` columns (name, handle, city, college, bio, goal_id, phone) and `user_settings` | **Needs transformation.** Key names are unknown until a sample is seen. Unmapped keys have no destination |
| `cms_content.data` | (future) `cms_content.data` | No destination yet. **Source table not found** |
| `builtin.json` content | stays in the file | No migration needed |
| seed `opponents`, `league` arrays | none | **No destination.** The backend ignores them. Leagues and battles are database-driven |

**Not stored in Supabase at all:** quiz sessions, rewards, streaks, saved and read items, exam attempts, league and battle data. The Flutter app keeps these on the device, and the backend tables for them are new. There is nothing to migrate for them from Supabase, and no server copy exists to restore. Device-held progress only reaches the new backend if the app is changed to upload it, which is a client decision.

## 6. Data that needs transformation or a decision

| # | Item | Why |
|---|---|---|
| 1 | `learners.data` to profile and settings columns | Free-form JSON; needs a field map after sampling |
| 2 | Anonymous users | No email or password. Migrate only if they have meaningful data; otherwise drop |
| 3 | Duplicate identity data | Email lives in `auth.users` and maybe inside `learners.data` |
| 4 | `cms_content` document | If real content exists it must be exported and checked against the schema the backend validates (`buildSnapshot`); IDs must stay text slugs |
| 5 | Email casing and uniqueness | A unique, case-insensitive email index needs normalised emails first. Duplicates differing only by case would block it |
| 6 | Admin accounts | Must keep their `user_id` so audit trails, if any, still match |

## 7. Can user IDs be preserved?

**Yes.** Both sides use `uuid`, no Supabase-specific ID format is involved, and no destination table has a foreign key to `auth.users`. Preserving IDs also preserves every future reference (saved items, attempts) without remapping. The only caveat is anonymous users, whose IDs are device-bound and meaningful only if the same install keeps its session.

## 8. Migration plan (ordered, with validation and rollback)

Nothing below has been started.

0. **Get read access or an export** (section 9). Without it, steps 1 to 8 cannot be sized.
1. **Profile the source.** Row counts for `auth.users` (split anonymous, email and admin), `admins`, `learners`. Sample the `learners.data` keys. Check email duplicates. Check whether `cms_content` exists in the real project (it may be in a different project or schema).
2. **Decide scope.** Real users or test data? Keep anonymous users? Keep `raw_user_meta_data`?
3. **Create the destination structure.** Migration 007 (`auth_accounts`, `auth_refresh_tokens`, `auth_password_resets`) and 008 (`cms_content`, `cms_content_history`). Requires approval, additive only.
4. **Dry-run import into a scratch schema or throwaway copy**, not `nyaya_v3`, using a script that reads an export and prints counts and rejects. Validate: row counts match, all UUIDs valid, emails unique after normalisation, every admin has an account, no orphans.
5. **Import accounts.** In one transaction: `user_profiles` first, then `auth_accounts`, then `learners.data` mapped into profile and settings. Use `ON CONFLICT DO NOTHING` so a re-run is safe.
6. **Import content.** Seed `cms_content` from the real CMS export, or from `cms-content.json` if no real content exists. Run the content validator.
7. **Validate on `nyaya_v3`:** counts equal source counts, spot-check 5 users end to end (login with the migrated password, `/me` works), and check all 18 tables still have their foreign keys intact.
8. **Cut over** the backend (new auth and `CONTENT_SOURCE=postgres`) behind the dual-token switch, then the client changes (teammate), then retire Supabase.

**Rollback**
- Steps 3 to 7 are inside `nyaya_v3` only and additive: roll back with a single transaction per step, or a `DELETE` of imported rows by import batch id (add `imported_batch` marker, or use a dedicated scratch import first). Take a `pg_dump` of `nyaya_v3` before step 5. Do not drop Supabase until the new system has run for an agreed period.
- Supabase stays untouched and authoritative until step 8, so reverting the backend to Supabase auth is a config switch.
- Passwords: never log or print hashes. Import hashes only inside the transaction and keep the export file out of git, encrypted at rest, and deleted afterwards.

## 9. What is needed to continue (decision for the owners)

Any one of these would let the audit finish with real counts:

1. **A dashboard export from whoever owns the Supabase project:** `auth.users` (id, email, is_anonymous, created_at, last_sign_in_at, role flags; hashes only if migrating passwords), `admins`, `learners`, and `cms_content` if it exists. A CSV or SQL dump is enough.
2. **A temporary read-only database role** for the Supabase Postgres, created by the owner, and revoked after the audit.
3. **Confirmation that no real users exist**, in which case the migration shrinks to creating admin accounts and seeding content.

Do not share the service-role key in chat. An export or a read-only role is safer.

## 10. Summary

| Question | Answer |
|---|---|
| Can Supabase data be counted? | **Not with current access.** `learners` and `admins` exist but need authenticated rights. `cms_content` was not found |
| Is there real CMS content in Supabase? | No evidence. Local seed content exists (81 questions, 6 exams, 6 judgments and more) |
| Is there server-side user progress to migrate? | No. Progress tables are new in `nyaya_v3` and the app holds progress locally |
| Can user IDs be preserved? | Yes, both are `uuid` |
| Data with no destination | `auth.users.raw_user_meta_data`, seed `opponents` and `league`, and (until new migrations) password hashes, roles, login timestamps |
| Blocking items | Read access or an export, and a decision on anonymous users |
