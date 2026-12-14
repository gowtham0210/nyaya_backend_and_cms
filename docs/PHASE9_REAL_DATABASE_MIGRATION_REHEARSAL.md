# Phase 9: PostgreSQL migration rehearsal

Date: 2026-12-14. Branch `feature/nyaya-kural-backend`. Nothing was committed or pushed. The shared database was not contacted (its SSH tunnel was not even running), no `.env` was changed or read for credentials, no password or connection string appears here.

## Read this first: what this rehearsal is and is not

- **It is** a full rehearsal of migrations 009 and 010 on a **real PostgreSQL server (version 19.0)**: backup with `pg_dump`, restore with `pg_restore` into a separate database, the real migration runner, the real verification SQL, the real backend and the whole Bruno collection, and rollback on disposable copies.
- **It is not** the real-data rehearsal you asked for. **No approved backup of the real database exists on this machine**, and I did not create one (that needs the tunnel to the shared database and your approval to copy learner data to this computer). The data in the "restored copy" is **synthetic**:
  - the schema and content were produced by running the **previous release** (commit `01c4ba7`, migrations 001-008) on a fresh server and driving it with its own Bruno collection (262 requests) and its own CMS publish;
  - volume and drift were added with SQL (about 1,500 learners, 3,900 quiz sessions, 300 battles, 300 exam attempts, 3 league seasons), including deliberately differing goals and e-mails.
  I therefore do **not** claim the real-data rehearsal is complete. It proves the SQL, the procedures and the application on a real engine; it cannot prove the real data is clean.

## 1. Environment

| Item | Finding |
|---|---|
| Client tools | `psql`, `pg_dump`, `pg_restore`, `initdb`, `pg_ctl` 19.0 exist in `C:\Program Files\PostgreSQL\19\bin` (not on PATH) |
| Local PostgreSQL service | `postgresql-x64-19` is running on port 5432. It needs a password I do not have; I did not guess or use it, and did not touch it |
| Docker | installed, engine not running; WSL distributions stopped. Not used |
| What I used | two private PostgreSQL 19.0 clusters created with `initdb` in the session scratch folder, on ports 55432 (source) and 55433 (rehearsal), `127.0.0.1` only, random generated password, stopped and **deleted** at the end |
| Shared database | not used. It is reached through a tunnel on port 5434; that port was not listening |
| Application copies | a `git archive` of HEAD (old release) and a copy of the current working tree **without `.env`**, so neither could reach any configured database |
| Missing for a real-data rehearsal | (1) an approved backup (or approval to `pg_dump` the shared database through the tunnel, read-only); (2) either the password of the local PostgreSQL service or permission to keep using my private clusters; (3) the server version of the shared database, to confirm it is comparable to 19.0 (`select version()`, read-only) |

## 2. Backup and restore

1. Source database `nyaya_v3` on cluster A: migrations 001-008 applied by the old release's runner; content published; old Bruno collection run (first run: 179/262 passed because the content had not been published yet; after publishing: **262/262, 671/671 tests** on PostgreSQL 19); synthetic volume and drift added; old server stopped.
2. Backup: `pg_dump -Fc` (861,781 bytes).
3. Restore: new cluster B, empty database `nyaya_v3`, `pg_restore --no-owner --exit-on-error`: exit 0.
4. Verification of the restore: 24 tables on both sides; **row counts identical**, and a per-table content checksum (MD5 of every row's text form) **identical for all 24 tables**.

Baseline row counts (restored copy): auth_accounts 1,011; auth_refresh_tokens 1,526; battle_answers 1,510; battle_players 603; battles 302; cms_content 1; cms_content_history 3; exam_attempt_answers 452; exam_attempts 301; league_season_results 600; league_seasons 4; quiz_session_answers 12,991; quiz_sessions 3,901; user_profiles 1,515; user_settings 1,511; user_stats 15; others fewer than 15 rows.

## 3. Rehearsal on the restored copy

| Step | Result |
|---|---|
| 1. `pre-009-verify.sql` | all 6 `BLOCKER` rows 0. Document version 3, 81 questions (27 CLAT), 12 flashcards, 6 tips, 12 feed items, 6 judgments, 6 exams, 1 daily quiz, 7 acts, 20 old/new pairs |
| 1. `pre-010-verify.sql` | all 9 `BLOCKER` rows 0. `WILL_CHANGE`: 80 profile goals, 60 settings goals, 1,000 profile e-mails (these numbers come from the synthetic drift I injected). `INFO`: 300 exam attempts with a question in two sections |
| 2. Baseline | counts and checksums saved (section 2) |
| 3. Apply 009 with the real runner (dry run first, then `--apply` with host/database confirmations) | applied in 1.2 s. The 24 original tables are checksum-identical afterwards. `cms_*`/`content_*` tables created |
| 4. Content move: `backfill-cms-content` dry run, then `--apply` | dry run: no errors, no unknown subjects or passages, no duplicates. Apply: `migrated`, version 3, verified equal to the legacy document inside the transaction. `post-009-verify.sql`: all 15 `BLOCKER` rows 0 (including CLAT: 27 = 27). `npm run export:cms`: `legacyEqualsTables`, `historyEqualsTables`, `ok: true` |
| 5. Item-level CMS CRUD and history | run through the real backend after 010 (see finding R-1 for why not between 009 and 010): Bruno folder 12 (66 requests) and the history requests all pass; history after the whole collection: 34 rows, each the complete document |
| 6. Apply 010 with the runner | applied in 0.95 s. Only `user_profiles` and `user_settings` changed content (checksums); all 22 other original tables identical |
| 7. Archive and learner data | `migration_archive_010`: **1,140 rows = 80 + 60 + 1,000**, exactly the predicted numbers. New tables: battle_questions 1,510 (= 302 x 5), quiz_session_questions 39,005, exam_attempt_sections 605, exam_attempt_questions 1,525, league_season_tiers 6, auth_sessions 1,024. No learner row added or removed in any original table |
| 8. `post-010-verify.sql` | all 11 `BLOCKER` rows 0. The six `VALIDATE CONSTRAINT` statements all succeeded (0 constraints left NOT VALID) |
| 9. Workflows on the migrated copy | new backend on the copy; full Bruno collection: **330/330 requests, 795/795 tests**; admin without destructive flag: 276 passed, 54 skipped, 0 failed; no admin: 232 passed, 98 skipped, 0 failed. `post-009` and `post-010` verification re-run after all that activity: all `BLOCKER` rows still 0; archive still 1,140 rows; `export:cms` `ok: true`. `check-integrity`: one FAIL, "every live profile has a stats row (1,480 without)": my synthetic profiles have no stats rows; the same FAIL exists on the source with the old code, so it is not caused by migration. (The source also showed "profile e-mail matches the login e-mail: 1,000 differ"; that check passes after 010.) |
| 10. Rollback and recovery | see section 4 |

Timings (6 cores, tiny data): 009 1.2 s, 010 0.95 s. They say nothing about the real database's size; both files run in one transaction each and take table locks (adding constraints and triggers) until they commit, so use a quiet window.

## 4. Rollback and recovery (disposable copies, never the rehearsal database)

- **Full rollback of 010 and 009 on a disposable restore of the backup** (009 and 010 applied with `psql`, content moved, export check `ok`, then the rollback statements extracted from the two migration files and executed): the 24 original tables are **byte-identical to the backup** (per-table checksums), the archive table is kept, and no new table remains. That proves the three modified columns come back exactly.
- **Application rollback order (important):** the old release running on a database where 010 is applied and validated: **152 of 182 requests fail** (login fails because refresh tokens now require a session row; answers need served-question rows). After the documented DB rollback the same old release passes **181/182 (1 skipped), 460/460 tests**. So rolling the application back always means rolling back 010 first.

## 5. Additional safety checks

- **Privileges.** All 51 public tables are owned by the migration role; the 27 tables of 009/010 have RLS on, owned by the same role. Row level security has no policies, exactly as for the older tables, so it only works for the **table owner**: a different role with full DML grants saw 0 rows and could not insert (also on the old `user_profiles`). The application therefore has to connect as the role that ran the migrations. On the shared database check, read-only: `select relname, relowner::regrole, relrowsecurity from pg_class where relnamespace='public'::regnamespace and relkind='r';` and `select current_user;` for the role in the backend's configuration. I could not run this there.
- **60-second cache.** Measured with two backend instances on one database: the public document endpoint is always fresh; the learner-facing snapshot endpoints (e.g. flashcards, questions used by quizzes) on a second instance did not show a new item right after the edit and showed it after 60 seconds. Single instance: immediate. Acceptable with one instance; with several, set `CONTENT_CACHE_SECONDS` low, or invalidate through a shared signal (code change, not done).
- **Optional `If-Match`.** Measured: a second editor without `If-Match` silently overwrote the first (rowVersion 2 to 3, HTTP success); with a stale `If-Match` the same write got 409. Everything works when the editor sends the version; nothing forces it. Making it mandatory for item `PUT/PATCH/DELETE` would be an API contract change; not done. The React CMS does not use the item APIs yet, so no current client is affected.
- **`PATCH /me` e-mail (decision still pending).** Measured on the migrated copy: for a learner with a login account, `PATCH /me {"email":"other"}` returns 200 and the profile e-mail now differs from the login e-mail, which re-creates exactly the drift that 010 repairs (and `post-010-verify` check 8 reports it). Flutter never sends `email` in `PATCH /me`, so the app is not affected. Recommended policy, not implemented: ignore an e-mail equal to the account's; reject a different one with `409 EMAIL_CHANGE_REQUIRES_VERIFICATION`; add a verified e-mail-change flow (link to the new address, current password, other sessions revoked) later.
- **History growth.** Measured: current document 98,834 bytes of JSON text; stored history rows average **45,580 bytes** (compressed); 34 rows = 1.7 MB including indexes. Estimate (synthetic, ±30 %): 100 changes = 4.6 MB; 50 changes a day = 2.3 MB a day, about 0.8 GB a year; 200 a day = about 3.3 GB a year; plus WAL and backups. A bulk request is one version. Proposed retention policy (not implemented, needs a job and your approval): keep every version of the last 90 days; older than that keep the last version of each day; never delete versions that are a whole-document publish or restore (their notes say so) or the current one; run weekly, in batches, after a backup; and cap documents at the existing 5 MB validator limit.

## 6. Findings and required code or procedure changes (not applied)

| ID | Finding | Required action |
|---|---|---|
| R-1 | **The new build cannot run on a database that has only 009**: login returns 500 (`auth_sessions` missing). The public document endpoint still works. | Apply 009 and 010 together, **before** the new build starts; never deploy the new build between them. Already how the runbook reads; state it explicitly |
| R-2 | The old build cannot run on a database with 010 (section 4) | Application rollback = rollback of 010 first |
| R-3 | `PATCH /me` e-mail drift | Decision on the policy above |
| R-4 | Cache lag on multiple instances | Decide: single instance, shorter TTL, or a shared invalidation |
| R-5 | History growth | Approve a retention policy |
| R-6 | `check-integrity` reports profiles without stats rows on synthetic data | None for the migration; check the real database |

I made no code change in this stage.

## 7. Remaining risks and blockers

1. **Blocker: no real-data rehearsal.** Real profiles, deleted accounts, long-lived sessions, hand-edited CMS content and the real size are untested. The pre-check SQL will find the dangerous rows but only when run against the real data.
2. Server version of the shared database unverified against the rehearsal engine (19.0). The migrations use ordinary SQL (jsonb functions, `generated always as identity`, `NOT VALID` constraints, triggers) available in current PostgreSQL releases, but this was only run on 19.0 and, earlier, on an in-memory engine.
3. Lock time of 009/010 on the real database unknown (one transaction each).
4. Privileges on the shared database not checked (section 5).
5. Items R-3 to R-5 open.
6. React CMS in a browser and the Flutter app against a backend not run in this stage.

## 8. Steps to close the blocker

1. You approve a read-only `pg_dump -Fc` of the shared database through the tunnel (or provide a backup file), and say where it may be stored on this machine.
2. I restore it into a private cluster, run exactly the procedure of section 3 and 4 (the scripts were temporary and have been deleted; the commands are in `DATABASE_MIGRATION_PLAN.md`), and report with real numbers.
3. Only after that, ask for approval to migrate the shared database.

## Recommendation

**NO-GO for migrating the shared database now.**

The engine-level rehearsal on PostgreSQL 19.0 succeeded in every step (migrations, content move, verification SQL, constraint validation, application workflows, rollback to a byte-identical state), and it did not reveal a defect in the migrations. But the real-data rehearsal was **not performed**: there is no approved backup, and the data used here was generated. The shared database must not be migrated until section 8 is done and its results are clean. This is a "not yet", not a "something is wrong".

I have stopped here and am waiting for your approval.
