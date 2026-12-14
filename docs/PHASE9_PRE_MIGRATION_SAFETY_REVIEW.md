# Phase 9: pre-migration safety review

Date: 2026-12-14. Branch `feature/nyaya-kural-backend` (HEAD `01c4ba7`). Review only: no application code, migration file, `.env` or database was changed. Migrations 009 and 010 were **not** applied to the shared database. Nothing was committed or pushed. The only file written in this review is this document.

## Status after remediation (added; the review below is kept as written)

The corrective work you approved is done and described in [PHASE9_PRE_MIGRATION_REMEDIATION_REPORT.md](PHASE9_PRE_MIGRATION_REMEDIATION_REPORT.md).

| Finding | Status |
|---|---|
| B-1 no dry run on a database copy | **Still open.** No PostgreSQL copy is available here. The runbook now makes the rehearsal on a restored backup step 1-2. Everything possible in memory was done. |
| B-2 010 rewrites rows, rollback note wrong | **Fixed.** Originals go to `migration_archive_010` before each change; header and rollback text corrected; rollback restores them and keeps later learner edits (tested). |
| B-3 009 rollback loses item edits | **Fixed.** Item edits now also update `cms_content` and history in the same transaction; `npm run export:cms` verifies/exports/repairs before the tables are dropped (tested). |
| B-4 NOT VALID constraints block updates of bad rows | **Fixed as a procedure.** `backend/verification/pre-010-verify.sql` runs on the database before 010 and lists every offending row (tested on clean and deliberately bad data). |
| F-1 history gap | **Fixed.** Every change is a complete history version (tested; Bruno's two failing non-destructive requests now pass). |

Statements below that say item edits are not in history, that the legacy row can be stale after item edits, or that 010's old columns are "never touched" describe the state **before** remediation.

## Recommendation

**NO-GO – issues must be resolved first.**

The code and tests are in good shape, but four things block a shared-database migration today. None of them needs a redesign.

| # | Blocker | Why it blocks |
|---|---|---|
| B-1 | **No dry run on a database copy was possible** (no PostgreSQL available locally, Docker daemon not running, no `psql`/`pg_dump`, and I did not copy data out of the shared database). | Migrations 009/010 have only run on in-memory PGlite with synthetic data. Real data shapes (odd goal/email rows, deleted profiles, long-lived sessions, hand-edited CMS content) are untested. |
| B-2 | **Migration 010 rewrites existing rows, and its rollback note says it does not.** The goal and e-mail backfills `UPDATE user_profiles` / `user_settings`; the header and rollback block state "the old columns were never touched". | After 010, the previous values of those rows cannot be restored. This is a data-loss path for rows where profile and settings (or profile and account) disagree. |
| B-3 | **Rolling back 009 loses every per-item CMS edit.** Item edits write only the new tables and the audit log; `cms_content` (the legacy archive) is updated only by whole-document publishes. | Dropping the tables per the rollback block returns the CMS to the last whole-document publish. The rollback text does not say so. |
| B-4 | **The NOT VALID constraints are enforced on existing rows when those rows are updated**, so any legacy row that violates one makes ordinary writes for that row fail until it is fixed. | Most visible case: `user_profiles_deleted_consistent`. A profile with `status='deleted'` and no `deleted_at` (or the reverse) cannot be updated (for example by a login touch or profile edit) after 010. The verification SQL must return zero rows **before** 010 is applied, not only before VALIDATE. |

Smaller issues (history gap after item edits, cache staleness, test sensitivity to machine load) are in section 12. Fixes for B-2, B-3 and B-4 are documentation and procedure changes plus, for B-2, a pre-migration backup of the differing rows; they need your approval because they touch migration or doc text.

## 1. Git and project verification

- Branch: `feature/nyaya-kural-backend`. Not main. HEAD `01c4ba7` (your commit); nothing newer.
- Working tree: 31 modified files (all existing files, none deleted), 15 untracked paths. All are Phase 9 Stage B work: backend source/tests/migrations/scripts, `docs/openapi.yaml`, `docs/*`, `backend/bruno/12-cms-content-items/`.
- Migrations present: `009_cms_content_tables.sql` (241 lines) and `010_learner_normalization.sql` (207 lines), untracked.
- Unrelated or accidental changes: none found. Two things worth knowing: git warns that LF will become CRLF in 13 files (line-ending normalisation only, no content change); `D:\DWS\nyaya-kural` already had uncommitted changes of yours before this review (not touched; see section 5).
- Secrets: no `.env`, key or token files among changed/untracked files. Pattern scan of the diff and the new files (connection strings with passwords, JWT-shaped strings, private keys, `password=`/`secret=` values) found nothing. `backend/bruno/environments/Local.bru` has empty `accessToken`, `refreshToken` and no password value. The temporary logs that held the isolated server's generated admin password were deleted.

## 2. Backend verification

- Full suite: **409 / 409 passed** (three clean full runs in this review; two other runs failed under machine load, see below).
- Two further full runs while the machine was busy (a Flutter analyze and test were running at the same time) failed 3 and 4 **test files** (`cms-admin`, `cms-admin-extended`, `exams`, `auth-flow`, `client-contract`; files that timed out at 19–25 s, 363 and 352 tests reported). They passed when rerun on a quiet machine. This means the suite is load-sensitive: it needs a free CPU. Not a product defect, but do not run it concurrently with heavy jobs and do not read a single red run on a busy CI box as a regression.
- **Intermittent battle test** (`invalid, repeated and out-of-turn answers are refused`): it did not fail in any of the five full runs here. Cause (from reading the test and the config, not reproduced): a battle round has a real 15-second timer (`roundSeconds: 15`); the test makes about ten sequential requests inside round 1, and under heavy CPU load that can pass 15 s and turn the answer into a recorded timeout. It is timing, not logic. A fix (use the test clock or a longer round) was not made because code changes are out of scope.
- Authentication: covered by `auth-flow` (33 tests), `auth-reset-compat`, `auth-crypto`, `auth-cms-migrations`, `phase7-safety`, `integrity` and by Bruno folder 01. This includes refresh rotation, reuse detection (10-second grace window), logout, logout-all, password change revoking sessions, deactivated and deleted accounts, and `SESSION_REVOKED` after revocation. All pass.
- Isolation: `quiz`, `exams`, `me`, `battles`, `phase9-b3-learner` assert that another user gets 404/403 on sessions, attempts, battles and library items. All pass. Bruno folders 02, 07, 08, 10 repeat this with two synthetic learners.
- Response contracts: `client-contract.test.js`, `quiz-answer-security.test.js`, `react-cms-contract.test.js`, `openapi-routes.test.js` pass.
- OpenAPI: `openapi-routes.test.js` checks both directions (every registered route is documented and every documented operation is routed) and passes with **190 operations**. The 81 generated CMS item routes are read from the live router.

## 3. Bruno (entire collection)

Target: a fresh in-memory isolated server (random port, in-memory PostgreSQL, synthetic `example.test` accounts, generated admin). The shared database was not used. The server was stopped afterwards and its log deleted.

**Full run (admin + `allowDestructive=true`): 328 / 328 requests passed, 790 / 790 tests, 328 / 328 assertions, 0 skipped.**

| Folder | Requests | Skipped | Tests |
|---|---|---|---|
| 01-authentication | 38 | 0 | 91/91 |
| 02-learner-profile | 29 | 0 | 70/70 |
| 03-cms-content | 19 | 0 | 55/55 |
| 04-cms-admin | 23 | 0 | 54/54 |
| 05-daily-tips | 3 | 0 | 9/9 |
| 06-legal-updates | 13 | 0 | 36/36 |
| 07-mock-tests-and-questions | 46 | 0 | 136/136 |
| 08-streaks-and-rewards | 7 | 0 | 21/21 |
| 09-leagues-and-leaderboards | 18 | 0 | 48/48 |
| 10-battles | 44 | 0 | 95/95 |
| 11-other-backend-apis | 22 | 0 | 56/56 |
| 12-cms-content-items (new) | 66 | 0 | 119/119 |

The new folder covers admin and learner authorisation (401/403), the full create/read/update/delete cycle per resource, `If-Match` and stale-write conflicts (409), pagination, filter and search, delete protection (`REFERENCED`, force-detach limits), bulk, the featured judgment, and the audit trail. Ownership checks (user A cannot see user B's sessions, attempts, battles) are in folders 07 and 10. All destructive requests ran only against the isolated server and clean up after themselves.

**Variants (same collection, same server):**

| Variant | Requests passed | Skipped | Failed |
|---|---|---|---|
| No admin credentials | 232 | 96 | 0 |
| Admin, no `allowDestructive` | 272 | 54 | 2 (6 tests) |

Skipped requests are skipped by design: admin requests without admin credentials (folders 03: 15, 04: 17, 09: 1, 01: 1, 12: 62) and gated destructive requests without the flag (folder 12: 51, 03: 2, 09: 1).

**The 2 failures in the non-destructive variant are real behaviour, not a collection bug:** `03-cms-content` "one historical version" and "restore current version" return 404. They look up history for the current content version. After the full run had made item-level edits, the current version had no history row, because only whole-document publishes write `cms_content_history`. See finding F-1.

Two earlier runs of the full collection (in this review) failed mass-wise; both were caused by the machine, not the API: the host was so busy that password hashing took 9–22 s per call, one run took 42 minutes, and the 15-minute access token (`TOKEN_EXPIRED`) and the 10-second refresh-reuse window were exceeded. The run above completed in 105 s on a quiet machine. A collection run needs a quiet machine and under 15 minutes.

## 4. React CMS

- `cms-web`: vitest **28 / 28** (18 contract tests, 10 end-to-end tests using the real client against the real backend on PGlite). `tsc --noEmit` passes with no errors.
- Whole-document workflows verified by those tests: sign-in, admin check, wrong password and learner refused, load, first publish, edit and reload, stale `baseVersion` gives a conflict and newer content stays, learner list and delete. Backend `react-cms-contract.test.js` (5) passes. Bruno folders 03 and 04 pass.
- The React CMS **does not call any of the new item APIs** (no reference in `cms-web/src`). They were tested by Bruno and by the backend suite only. Existing screens keep using `GET/PUT /admin/cms/content`, which now reads and writes through the new tables.
- Not tested: any screen in a real browser. Still needed by hand: sign-in, each content tab (questions, flashcards, tips, acts, feed, judgments, exams, daily quizzes, old/new), Excel bulk upload, publish with a conflict, history list and restore (watch for F-1), learner list and deactivate. Use `docs/REACT_CMS_BROWSER_TEST_CHECKLIST.md` against an isolated server first.

## 5. Flutter (`D:\DWS\nyaya-kural`, no source file changed)

- `flutter analyze`: **No issues found.**
- `flutter test`: **154 / 154 passed.**
- Note: that project already has uncommitted changes of yours (for example `lib/app/router.dart`, `lib/data/models/*`). They were present before this review and were not touched. The analysis and tests ran on that working copy as it is.
- Contract compatibility: no learner endpoint, field or error code changed in B1–B3 (the contract tests in the backend suite pass). I read the Flutter client: `PATCH /me` sends `name, handle, city, college, bio, goalId, phone` and never `email`; it uses `PATCH /me/settings`, `/auth/*`, `DELETE /me {confirm}` as before. This is a static check plus the backend contract tests. **The app was not run against a backend in this review**, so end-to-end behaviour on a device or emulator is not verified.
- No local database with 009/010 was assumed or used.

## 6. Migration 009 review (CMS tables)

Read in full (`009_cms_content_tables.sql`, `src/content/cms-store.js`, `backfill.js`, `cms-items.service.js`, `cms.service.js`).

- **All resources accounted for:** questions, flashcards, tips, old-new, acts and sections, feed, judgments (+questions), exams (+sections, +section questions), daily quizzes (+questions), featured judgment (`cms_settings`), and top-level keys that are not managed (`opponents`, `league`, anything else) are kept in `cms_content_state.extra`/`present_keys`. Goals, subjects and passages are seeded from `builtin.json`. Tests assert that the bundled document survives import and re-assembly byte-for-byte (canonical form), including unknown fields and absent lists.
- **CLAT:** `clat` is seeded as a subject (origin `added`). Subjects are soft references (no FK), so a question with an unknown subject is imported and reported as a warning, not dropped. The import test uses the bundled data with its CLAT questions. I did not count the CLAT questions of the real database (not available).
- **Foreign keys:** link tables to questions are `ON DELETE RESTRICT`; children cascade from their parent; check constraints on ids, positions, answer index inside options. Correct as designed.
- **No silent skipping:** the import validates with the same document validator as the whole-document API; an invalid legacy document aborts the move with `INVALID_CONTENT` and writes nothing; after the import the result is compared with the legacy document and the transaction is rolled back on any difference. The dry-run script reports errors, warnings, unknown subjects/passages and possible duplicates without writing.
  - Operational consequence: if the real legacy document is invalid under today's validator, the **first admin write will fail** until it is fixed. Run the dry-run report first (step 6 in section 11).
- **Repeatable:** applying 009 and then 010 twice on a fresh database (checked in this review) succeeded and changed no row counts; the import is idempotent (unchanged document writes nothing, tested).
- **Rollback accuracy (see B-3):** the rollback block drops the new tables and is syntactically correct. It is **incomplete as a procedure**: item-level edits made after the move exist only in the new tables and `cms_audit_log`. Before dropping, export the assembled document (`GET /admin/cms/content`) and write it back into `cms_content`, or accept losing those edits.
- **Whole-document API compatibility:** preserved and tested (contract tests, e2e, Bruno 03/04). The response shape is unchanged.
- **Dual read / dual write:**
  - Before the first admin write after migration the legacy row is served unchanged. After it, tables are authoritative.
  - A whole-document publish writes tables **and** the legacy archive row and history; item edits write tables and `cms_audit_log` only. So the legacy row is a stale copy after item edits (B-3, F-1).
- **Cache and stale content:** the assembled document is cached per process for 60 seconds. Writes invalidate only the process that handled them. With one backend process this is fine; with several, other instances can serve the old content for up to 60 s, and an editor on another instance may get a conflict. Row-level `rowVersion` and `baseVersion` protect writes; reads can lag.
- **Concurrency:** writes take one advisory lock (`nyaya.cms_content`), so they are serialised per database; tested.
- **RLS:** all new tables have row level security on and no policies, like the existing tables. The backend connects as a role that owns them; check on the shared database that `<personal login role>` can create the tables and that the application role used at run time can read and write them (a privilege check I could not do here).

## 7. Migration 010 review (learner normalization)

Read in full, plus the dual-write code paths.

- **Battle questions:** `battle_questions(battle_id, round, question_id)` backfilled from `battles.question_ids` with ordinality (order preserved, `ON CONFLICT DO NOTHING`); composite FK from `battle_answers` (NOT VALID). Order and ownership preserved. Dual-written when a battle is created.
- **Quiz sessions:** `quiz_session_questions` with `distinct on (session, question)`, so a question repeated in a session is kept at its first position. Positions therefore can have gaps in that rare case; the old column is unchanged and still authoritative.
- **Exam attempts:** sections and questions are rebuilt from the `sections` JSONB; a question present in two sections of one attempt is kept once at its first place (answers are keyed per question), so section counts derived from the new tables can differ from the old JSONB for such attempts. Old data untouched.
- **League tiers:** `league_season_tiers` from `max(participants)` per season and tier. If one tier had two different `participants` values in historic results, the composite FK will fail at VALIDATE for the rows with the smaller value; the verification SQL finds them.
- **Authentication sessions:** `auth_sessions.id = family_id`, so every refresh token and every access token (`sid`) stays valid. Revocation state is derived: a session is revoked only if all its tokens are revoked, with the latest non-`rotated` reason. All source constraints (device length ≤ 200, allowed reasons, reason needs revocation) match the new table, so the backfill cannot fail on constraint violations (checked against 007).
- **Duplicate goal and e-mail triggers:** profile is the source for goal, the account for e-mail. The triggers are sound, do not recurse, and skip deleted profiles for e-mail. Behaviour change: after 010 `user_settings.goal_id` always equals the profile's, and the profile e-mail follows `auth_accounts.email`.
- **The six new constraints:** five NOT VALID foreign keys (`battle_answers_question_fk`, `quiz_session_answers_question_fk`, `exam_attempt_answers_question_fk`, `league_season_results_tier_fk`, `auth_refresh_tokens_session_fk`) and one NOT VALID check (`user_profiles_deleted_consistent`). All validate on the test data (tested). On real data they are unproven (B-1, B-4).
- **Data preservation:** no table or column is dropped and no row is deleted. **But rows are changed** (B-2): `user_profiles.goal_id` (where settings were updated later), `user_settings.goal_id` (where it differs), `user_profiles.email` (where it differs from the account e-mail). The previous values are lost unless saved first. The migration header and the rollback note ("the old columns were never touched, so no data has to be restored") are wrong for these three columns.
- **Historical consistency:** because the old columns are still written in the same transaction as the new rows, old and new agree for new activity. Rows created before 010 are covered by the backfill. Battles in progress at migration time are backfilled from their question list. No old column was dropped.
- **Old columns:** unchanged, as required.

## 8. Data preservation findings

| Item | Finding |
|---|---|
| Learner rows deleted by 009/010 | None; counts are unchanged in tests. |
| Learner rows modified by 010 | Goal and e-mail backfills (B-2). Needs pre-migration backup of the rows that differ. |
| CMS content lost by 009 | None in tests (canonical equality); unknown on real data until the dry run. |
| CMS content lost on rollback of 009 | Item-level edits since the move (B-3). |
| Tokens and sessions | Unchanged and still valid (session id = family id). |
| Legacy tables | `cms_content`, `cms_content_history` untouched by 009 itself. |

## 9. Database dry run

**Blocked.** No separate copy of the database is available: PostgreSQL is not installed locally, `psql` and `pg_dump` are not available, and the Docker engine is not running. I did not use the shared database for a dry run, did not create a database there, and did not pull production rows to this machine.

What was done instead (all in memory, synthetic data):
- 001–010 applied to an empty database; 009 and 010 applied twice more on top: no error, no row-count change.
- Migration 010 applied to a database populated in the old shape (backfills, validation of all six constraints, repeat, old columns kept) by `phase9-b3-learner.test.js`.
- The CMS import and the backfill script logic on the bundled content (`phase9-b2-cms-crud.test.js`).

This is evidence about the SQL, not about the real data. Rollback was exercised only in the test database (`auth-cms-migrations.test.js` rollback test drops the new tables); it was not run on anything that matters.

## 10. Decision on `PATCH /me` and e-mail

Recommendation (not implemented):

1. **Never change the sign-in e-mail through the profile endpoint.** For a learner with a login account, `PATCH /me` must not write `email`. The account e-mail is a credential: changing it must prove ownership of the new address.
2. **Behaviour for `email` in `PATCH /me` when the learner has an account:**
   - If it equals the current account e-mail (case-insensitive): accept and ignore it (no-op, 200).
   - If it differs: **reject with `409 EMAIL_CHANGE_REQUIRES_VERIFICATION`** (with a message pointing to the verified flow), and apply nothing from that request, so the client learns the change did not happen. Do not return 200 with the old value (silent ignore).
3. **Add a separate verified flow later:** `POST /auth/email-change` (authenticated, current password required) sends a one-time link to the **new** address; `POST /auth/email-change/confirm` with the token switches `auth_accounts.email`, revokes all other sessions, and sends a notice to the old address. The 010 trigger then mirrors the new e-mail into the profile.
4. **Guests and legacy learners without an account** keep today's behaviour (profile e-mail is plain profile data); upgrading to an account sets the account e-mail.
5. **Flutter impact:** none today, because the app never sends `email` in `PATCH /me`. The profile screen shows an e-mail field; it should be read-only for signed-in accounts when the change flow exists.

## 11. Rollback readiness and exact steps for the shared-database migration

Rollback state: SQL for each migration is in the migration file, written for manual use. 010 is reversible only if the changed rows were saved first (B-2). 009 is reversible without losing item edits only if the document is exported first (B-3). The contract step (dropping old columns) does not exist yet and must not be run.

Prerequisites (all required):
1. Your approval, in writing, naming the target database and window.
2. A full backup (`pg_dump` custom format, restore-tested on a scratch server, not the shared one).
3. A **separate copy** of that database restored on an isolated PostgreSQL, for the dry run (this review could not do that).
4. Fix B-2, B-3, B-4 text/procedure (with your approval), and decide F-1.

Steps:
1. Announce a maintenance window; stop writes from the Flutter app and the CMS (or stop the backend) so the data does not change mid-migration.
2. Take the backup; record `count(*)` of every public table.
3. **On the copy:** run 009; run `npm run backfill:cms` (dry run) and read the report (errors, warnings, unknown subjects/passages, duplicates, CLAT question count); run with `--apply` on the copy; compare.
4. **On the copy:** run the verification SQL from `PHASE9_B3_LEARNER_NORMALIZATION.md` **before** 010: profiles with `status='deleted'` XOR `deleted_at`, profile vs settings goal differences, profile vs account e-mail differences, answers whose question is not in the served list, league tiers with unequal `participants`, tokens without a family. Fix or consciously accept each non-empty result.
5. **On the copy:** save the differing goal/e-mail rows (`create table ... as select`) in a separate schema or export file, then run 010; run the verification SQL again; `VALIDATE CONSTRAINT` each of the six; record counts; compare with step 2 (only the new tables may differ).
6. **On the copy:** start the backend against it with a synthetic admin; run the full Bruno collection and the backend smoke checks; test a CMS edit, a battle, a quiz, an exam, login/refresh/logout.
7. Rehearse the rollback on the copy (export the document, drop tables, restore from the saved rows).
8. Only then, on the shared database, using the backup from step 2 as the safety net: run 009, the backfill with `--apply` (needs the confirmation variables), 010 (after the pre-010 verification SQL is clean), the verification SQL, then `VALIDATE CONSTRAINT`s.
9. Start the new backend build; run Bruno without destructive requests plus a manual React CMS and Flutter pass.
10. Keep dual writes and the old columns. Plan the contract step as a separate approval after a stable period.

## 12. Remaining risks and findings

| ID | Risk | Severity |
|---|---|---|
| B-1 | No real-data dry run | Blocker |
| B-2 | 010 modifies rows; rollback note is wrong | Blocker |
| B-3 | 009 rollback loses item edits | Blocker |
| B-4 | NOT VALID constraints block updates of already-inconsistent rows | Blocker |
| F-1 | **History gap:** item edits bump the content version but write no `cms_content_history` row, so `GET /admin/cms/content/history/{currentVersion}` and "restore current version" return 404 after an item edit (observed in Bruno). The React CMS history view may show a hole. | Medium; decide: write a history snapshot per item edit, or document |
| F-2 | Per-process 60 s content cache; stale reads on multi-instance deployments | Medium (only if >1 instance) |
| F-3 | `If-Match`/`rowVersion` optional; a client that omits it can overwrite | Low–medium |
| F-4 | Suite and Bruno collection are timing-sensitive (15 s battle round, 10 s refresh reuse window, 15 min access token): they fail on a busy machine | Low (test hygiene) |
| F-5 | Application role privileges on the new tables not checked on the shared database | Medium until checked |
| F-6 | Flutter app not run against the backend; React CMS not run in a browser | Medium |
| F-7 | Production performance unmeasured; no index added; the leaderboard/XP-window index decision waits for `pg_stat` data | Low |
| F-8 | 13 files will change line endings when git touches them (LF→CRLF warning) | Low |

## 13. Manual testing still required

- React CMS in a browser (list in section 4), including history/restore after an item edit (F-1).
- Flutter app on an emulator or device against an isolated backend: sign-in, register, guest upgrade, quiz, mock exam, battle, league, library, profile edit, logout.
- A two-instance run to observe cache lag (only if you deploy more than one process).
- Migration rehearsal on a restored copy (section 11, steps 3–7).

## 14. What was run in this review

Backend `npm test` ×5 (3 clean, 2 under load as described); the migration rerun check; Bruno full run and two variants against isolated servers; `cms-web` vitest and `tsc`; `flutter analyze` and `flutter test`; static review of 009, 010, the CMS store/service, the backfill and the Flutter client. Not run: any dry run on a database copy, browser tests, the Flutter app against a backend, anything on the shared database.

---

**NO-GO – issues must be resolved first.** I have stopped here and am waiting for your approval before changing anything.
