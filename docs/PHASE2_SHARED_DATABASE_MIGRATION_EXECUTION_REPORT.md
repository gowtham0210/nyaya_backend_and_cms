# Phase 2 – Shared Database Migration Execution Report

**Result: PASS.** Migrations 009 and 010 were applied to the shared database `nyaya_v3` on 2026-12-14 (about 17:56–18:00 local, 12:26–12:30 UTC), all integrity checks passed and the new backend (release `d9c131d`, version 0.2.0) is running. Executed on your direct instruction ("Execute the pending database migrations", with the earlier approval-gate wording removed); no separate maintenance-window time was stated, and the checks below stood in for the freeze.

## 1. Identity and activity (read-only, before any write)
- Database `nyaya_v3`, server PostgreSQL **17.11**, effective role `nyaya_v3_dev` (login: personal role), `CONNECT`, schema `USAGE` and `CREATE` all true. Migration state exactly **001–008**.
- Activity: `pg_stat_database.numbackends` for `nyaya_v3` = **1 (my own session)** (earlier pgAdmin session of this machine had disconnected); no locks held by other sessions; no other database had sessions. The 5 server sessions that were "unidentified" earlier are server-level processes with no database and no user (pids 26–31, one under the superuser name); they cannot be inspected without `pg_read_all_stats`, were not touched, and none is a session on `nyaya_v3`. The second developer's login had 0 sessions. Limitation: other logins' details are hidden by PostgreSQL permissions, so this is evidence from the server counters, not from a list of people. No session was terminated, no privilege changed.
- A `node --watch` backend of this machine (idle, not listening) and the pgAdmin connection were present earlier; neither held a database session at migration time.

## 2. Backups
| Backup | File | Size | SHA-256 |
|---|---|---|---|
| Original (kept, unchanged, re-verified) | `D:\db-backups\nyaya_v3\nyaya_v3_20261214_172231.dump` | 382,646 | `1c93972d84631c95bf333155dad3d0e85a0fdf7f69ba3610d5e5b40d3564c162` |
| **Fresh pre-migration** | `D:\db-backups\nyaya_v3\nyaya_v3_pre_migration_20261214_175616.dump` (+ `.sha256`) | 382,644 | `bea5ab7d5d1760a17368da182af1d3f8d9d304dd2afd01f1cb757426a8511b95` |
Fresh backup verification: `pg_restore --list` exit 0, 24 table-data entries, dumped from 17.11; data rows inside the dump per table **identical** to the live counts (68 rows). Pre-checks `pre-009-verify.sql` and `pre-010-verify.sql`: every BLOCKER and WILL_CHANGE row 0.

## 3. Migrations
- `npm run migrate` dry run listed 009 and 010 pending; `MIGRATE_CONFIRM_HOST=127.0.0.1 MIGRATE_CONFIRM_DATABASE=nyaya_v3 npm run migrate -- --apply` (repository runner, guards intact): **applied 009, applied 010** (each in its own transaction).
- **CMS content move:** `backfill:cms` dry run: 0 errors, 0 duplicates, 0 unknown subjects/passages, one warning (27 questions use subject `clat`, seeded by 009). `--apply`: `migrated`, version 11: 81 questions, 13 flashcards, 6 tips, 20 old/new pairs, 7 acts, 12 feed items, 6 judgments, 6 exams, 1 daily quiz.
- **`npm run export:cms`: `ok: true`** (tables = legacy document = latest history row, version 11). Legacy `cms_content` and `cms_content_history` untouched (11 history rows kept).
- `post-009-verify.sql`: all BLOCKER 0. `post-010-verify.sql`: all 11 BLOCKER 0; archive tables empty (no profile goal/e-mail needed changing).
- **Six constraints validated** one by one (0 NOT VALID): `user_profiles_deleted_consistent`, `battle_answers_question_fk`, `quiz_session_answers_question_fk`, `exam_attempt_answers_question_fk`, `league_season_results_tier_fk`, `auth_refresh_tokens_session_fk`. **Three triggers present:** `auth_accounts_email_mirror`, `user_profiles_goal_sync`, `user_settings_goal_force`. 51 public tables (24 + **27 new**, including `auth_sessions` and `migration_archive_010`). `schema_migrations`: 001–010.
- `npm run check:integrity`: **All checks passed** (also after the login test).

## 4. Before / after
| | Before | After migration |
|---|---|---|
| Public tables | 24 | 51 |
| Rows, all pre-existing tables | 68 | **unchanged per table** (content fingerprints of 23 data tables identical; only `schema_migrations` 8 → 10) |
| New-table rows | – | auth_sessions 13, cms_questions 81, cms_flashcards 13, cms_tips 6, cms_old_new 20, cms_acts 7, cms_act_sections 72, cms_feed_items 12, cms_judgments 6, cms_judgment_questions 12, cms_exams 6, cms_exam_sections 19, cms_exam_section_questions 109, cms_daily_quizzes 1, cms_daily_quiz_questions 5, cms_content_state 1, cms_audit_log 1, content_goals 6, content_subjects 7, content_passages 7, quiz_session_questions 5; empty by design: battle_questions, exam_attempt_*, league_season_tiers, cms_settings, migration_archive_010 |
| Total rows | 68 | 479 |
No learner record was changed or lost; no legacy table or column was dropped.

## 5. New backend
- Started with `npm start` from `backend/` at commit `d9c131d` (version 0.2.0), database configuration from the existing `.env` (not changed), effective role `nyaya_v3_dev`. Startup safeguard passed; log: only "listening on port 5000" (no errors, no credentials).
- `GET /api/v1/health`: `status ok`, **version 0.2.0**, `database up`, **`schema.status ok`**, latest applied `010_learner_normalization.sql`, nothing missing, nothing NOT VALID. `GET /api/v1/cms/content` serves version 11 from the normalized tables; unauthenticated `GET /api/v1/admin/cms/questions` → 401 (new build).
- **Authentication** (one test learner `migration-check-…@example.invalid`, random password, created through the API): register 201, login 200, `/me` 200, refresh rotates the token 200, `/me` with the new access token 200, logout 200, refresh after logout 401, old access token → 401 `SESSION_REVOKED`. This added 1 test account and its session/token rows (auth_accounts 5, auth_refresh_tokens 23, auth_sessions 17); it is **left in place** for you to keep or remove (I did not delete anything).
- **Token cleanup:** the job's first run (60 s after start) completed with no warning in the log; no expired token needed removal. Direct read of `public.auth_sessions` by the application role works (13 backfilled rows, then 17 including the test session).
- Old backends: none was started; the old watcher process of this machine is idle and not serving; another process (`npm start`, port 5000) now serves the new build.

## 6. Warnings / remaining items
1. I cannot see other logins' sessions (no `pg_read_all_stats`); coordination with the other developer (`v3_gowtham` login exists) is still needed: **anyone running an older backend against `nyaya_v3` now gets errors; they must pull `d9c131d`.**
2. `AUTH_ALLOW_SUPABASE` is unchanged (effective true); RLS/permissions unchanged (no GRANT, no ALTER ROLE).
3. The backend listens on all interfaces (port 5000) as before.
4. Nothing was committed or pushed. This report is the only uncommitted change.
5. Not done in this phase: Bruno/browser/Flutter testing against the shared database (Phase 3), history retention, verified e-mail-change flow.
6. Rollback if ever needed: `docs/PHASE2_BACKEND_RELEASE_PREPARATION.md` section 6 (10 then 9 rollback blocks, `export:cms`), fresh backup above preserved.

---
## Earlier history of this report (before execution)

**Status: BLOCKED at the approval gate. Migrations 009 and 010 were NOT applied. The shared database was not contacted and nothing was written to it.**

The instruction states that the prompt itself is not migration approval, and none of the required confirmations was supplied, so I stopped before any write operation (including the fresh backup, which is part of the maintenance window).

## Gate status
| # | Gate | Status |
|---|---|---|
| 1 | Explicit written approval from the authorized database owner | **MISSING** |
| 2 | Approved maintenance window (date, time, duration) | **MISSING** |
| 3 | All developers, hosted services and backend instances using `nyaya_v3` identified | **MISSING** (no hosting information in the repo; other developers unknown) |
| 4 | All old backend instances stopped | **Not confirmable.** On this machine port 5000 is not listening (the dev backend stopped itself when the new release refused the unmigrated schema). Other machines unknown. |
| 5 | Release `d9c131d` ready for deployment | Ready locally: version 0.2.0, 440/440 tests, rehearsal passed, working tree clean, not pushed. Where it will run (which machine/process) is not decided. |
| 6 | Application database role and RLS compatibility | Checked earlier: effective role `nyaya_v3_dev` owns all tables (RLS has no policies, owner not blocked). **Which role the deployed application uses is unconfirmed**; any other role would see 0 rows. |
| 7 | No other application will connect during the migration | **MISSING** (needs a freeze agreed with the team) |

## Verified locally (no database contact)
- Original backup `D:\db-backups\nyaya_v3\nyaya_v3_20261214_172231.dump`: SHA-256 recomputed = `1c93972d84631c95bf333155dad3d0e85a0fdf7f69ba3610d5e5b40d3564c162` (unchanged).
- Release commit `d9c131d` (`feat: complete Nyaya Kural backend and CMS migration`), working tree clean.

## Not done (waiting on the gates)
Fresh backup; stopping/confirming backends; migrations 009 and 010; CMS backfill and export; post-migration verification; backend start; health and token-cleanup checks.

## What is needed to proceed
1. Written approval from the database owner, naming the database (`nyaya_v3`), migrations 009 and 010, and the maintenance window.
2. A list of everyone and everything that connects to `nyaya_v3`, and their confirmation that those processes are stopped for the window (or your permission for a read-only `pg_stat_activity` check to see the connected sessions; I will not terminate any session).
3. The role the deployed application connects as (expected `nyaya_v3_dev`) and which process will run release `d9c131d`.
4. Confirmation that the tunnel will be up and that I may run the sequence in `PHASE2_BACKEND_RELEASE_PREPARATION.md` (section 5) without pushing.

Once these are given, I start with the fresh backup and stop on the first failed check.

---
## Update – second request (read-only inspection done, still BLOCKED)
The second prompt again did not contain the owner's written authorization, a maintenance date/time, the list of developers/services, or confirmation of the freeze, so **no write was made**: no fresh backup file, no migration. As requested in section 2, one **read-only** inspection was run (read-only transaction, rolled back, application name `readonly-session-inspection`):
- Tunnel: active (port 5434 listening). Server PostgreSQL 17.11, database `nyaya_v3`, effective role `nyaya_v3_dev` (connection limit unlimited); the login role has a limit of 15 connections. `schema_migrations` still holds 8 rows (001–008): 009 and 010 are not applied.
- Sessions on `nyaya_v3` visible to this login: **1 (the inspection itself)**; no other session of this login, no open transactions.
- Server-wide, PostgreSQL reports **6 sessions in total** (max 100), but this login lacks `pg_read_all_stats`, so the owner, database, client address and application name of the other 5 are **not visible**. They may be system processes, other databases, or other developers' sessions on `nyaya_v3` under other logins. **I cannot tell, so they count as unknown connections.** No session was terminated.
- Port 5000 on this machine: not listening.

**Stop reason:** gates 1, 2, 3 and 7 are missing, and unknown connections cannot be ruled out.

**To unblock:** (a) the owner's written approval with date/time window; (b) the names of every person/service that uses `nyaya_v3` and their confirmation that they are disconnected for the window; (c) either an administrator runs `select datname, usename, application_name, client_addr, state from pg_stat_activity` and shares the result, or grants `pg_read_all_stats` (I will not grant it myself); (d) confirmation that release `d9c131d` runs as `nyaya_v3_dev` on this machine. After that I take the fresh backup first and stop at the first failed check.
