# Phase 2 – Shared Database Migration Report

**Status: NOT APPLIED – waiting for final approval and two confirmations.** Only read-only queries were run on the shared database (read-only transaction, rolled back). Migrations 009 and 010 have **not** been applied; nothing was granted, changed or deleted.

## Step 1 – Safety gates (checked 2026-12-14)
| # | Gate | Result |
|---|---|---|
| 1 | Original backup exists, SHA-256 matches `1c93972d84631c95bf333155dad3d0e85a0fdf7f69ba3610d5e5b40d3564c162` | PASS (re-computed, identical) |
| 2 | Server is PostgreSQL 17.11 | PASS |
| 3 | Database is exactly `nyaya_v3` | PASS |
| 4 | Effective role `nyaya_v3_dev` (login role `<personal login role>`, member of it) | PASS; not superuser, no BYPASSRLS, no CREATEROLE |
| 5 | `CONNECT` on database, `USAGE` and **`CREATE` on schema `public`** | PASS (`CREATE` = true: `nyaya_v3_dev` owns the database; schema owner `pg_database_owner`). This resolves the Phase 2 rehearsal blocker. |
| 6 | RLS | 23 of 24 tables have RLS enabled (all except `schema_migrations`), none `FORCE`d, **0 policies**; all 24 tables owned by `nyaya_v3_dev`, so the owner is not blocked. Unchanged by the migrations, which follow the same pattern. |
| 7 | Application role access | The only role seen is `nyaya_v3_dev` (owner), which has all rights on the tables; there are no sequences in `public`. A separate non-owner application role is **not evidenced**; if the deployed app uses one it would see 0 rows (RLS, no policies) – to be confirmed. |
| 8 | Migration state | `schema_migrations` holds 001–008 only; none of the new tables exist. Clean pre-state. |
| 9 | Connectivity, activity | Tunnel up; 1 connection (mine), no transactions older than 1 minute. **Approved maintenance window: not confirmed** |
| 10 | Deployed backend compatible with post-migration schema | **Not confirmed** (see below) |

Live row counts match the backup (auth_accounts 4, user_profiles 4, auth_refresh_tokens 18, cms_content_history 11), so no data has changed since the backup. Disk/time needed is tiny (database is about 10 MB).

## Why I stopped
1. **No explicit final approval and no maintenance window.** The instruction requires explicit final migration approval from the authorized owner and an approved window; I have neither, and the migrations cannot be undone cheaply on shared data.
2. **Backend compatibility is the real risk.** The backend that supports 009 and 010 is the uncommitted work in this working tree on branch `feature/nyaya-kural-backend`; nothing built from it is deployed. The rehearsal showed the **old backend fails on a post-010 database** (152 of 182 requests, login included) and the new one needs both migrations. Anyone currently using the shared database with an older backend (teammates' servers, the Flutter app's backend, the React CMS backend) will break the moment 010 is applied, and the data would be fine but the apps unusable until the new backend is running on it. I need you to confirm: which backend instances use `nyaya_v3`, and that they will be switched to the new build in the same window.

## Plan once approved (nothing run yet)
1. Fresh backup immediately before (same procedure as Phase 1), verify with `pg_restore --list`, row counts and SHA-256; keep the original dump untouched.
2. Pre-checks with `pre-009-verify.sql`; `migrate.js` dry run.
3. Apply 009 and 010 in one window, each in its own transaction, with the repo runner (`MIGRATE_CONFIRM_HOST` / `MIGRATE_CONFIRM_DATABASE`; its guard matches `nyaya_v3` / `nyaya_v3_dev`) : 009, backfill (`backfill:cms`), `post-009-verify.sql`, `export:cms`; then 010, validate the six constraints, `post-010-verify.sql`, `check:integrity`.
4. Before/after row counts and per-table fingerprints; start the new backend and smoke test; then open traffic.
5. On any failure: stop, report the exact state, no blind rerun or rollback. Rollback statements are in the migration files and `DATABASE_MIGRATION_PLAN.md`.
Estimated duration: a few minutes.

## Needed from you to proceed
- Written final approval to apply 009 and 010 to the shared `nyaya_v3` database now (or at a stated time).
- Confirmation of the maintenance window and that the new backend build will replace every backend using this database in that window (and who is using it now).
- Whether the deployed app connects as `nyaya_v3_dev` (owner) – if it uses another role, it must have `BYPASSRLS` or policies first (not granted by me).
