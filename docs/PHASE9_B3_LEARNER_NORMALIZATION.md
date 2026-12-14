# Phase 9 / B3: learner database normalization

Status: implemented (migration `010_learner_normalization.sql` + application dual writes) and tested on the in-memory PostgreSQL. **Not applied to the shared development database.** Tests: `backend/tests/phase9-b3-learner.test.js` (11 tests); full suite 409/409 at the end of B3.

## 1. Approach: expand, backfill, dual write, enforce, (contract later)

The instruction was to preserve every learner's data, keep sessions valid, and not remove legacy columns until verified. So this stage **adds** structure and makes the database enforce consistency; it removes nothing.

| Finding (audit) | Added | How the old column stays consistent | Removed? |
|---|---|---|---|
| `battle_answers.question_id` depends only on `(battle_id, round)` (2NF) | `battle_questions (battle_id, round, question_id)`, backfilled from `battles.question_ids` | composite FK `battle_answers (battle_id, round, question_id) -> battle_questions` (NOT VALID): an answer can no longer carry another round's question | no |
| `quiz_sessions.question_ids` ordered list in one column (1NF) | `quiz_session_questions (session_id, position, question_id)` | FK `quiz_session_answers (session_id, question_id) -> quiz_session_questions` (NOT VALID): the database refuses an answer to a question that was not served | no |
| `exam_attempts.sections` nested jsonb (1NF) | `exam_attempt_sections`, `exam_attempt_questions` (a repeated question is kept once, at its first place) | FK `exam_attempt_answers (attempt_id, question_id) -> exam_attempt_questions` (NOT VALID). The jsonb stays as the deliberate historical snapshot | no |
| `league_season_results.participants` depends on `(season_id, tier_index)` (3NF) | `league_season_tiers (season_id, tier_index, participants)` | composite FK `(season_id, tier_index, participants)` (NOT VALID): a result cannot disagree with its tier | no |
| `auth_refresh_tokens` repeats user/device per family (3NF) | `auth_sessions` with `id = family_id` | FK `auth_refresh_tokens.family_id -> auth_sessions.id` (NOT VALID, cascade). Tokens, `sid` claims and `sessionActive` are unchanged, so **nobody is signed out** | no |
| `user_settings.goal_id` duplicates `user_profiles.goal_id` | trigger pair | the profile is the source: a trigger copies profile changes into settings and another forces any write to the settings copy to equal the profile | no |
| `user_profiles.email` duplicates `auth_accounts.email` | trigger `auth_accounts_email_mirror` | the profile e-mail follows the login e-mail (deleted profiles untouched) | no |
| `status` and `deleted_at` rule implicit | `CHECK ((status = 'deleted') = (deleted_at is not null))` (NOT VALID) | every write is checked | no |

`NOT VALID` means: enforced for every new or changed row immediately; existing rows are checked only when you run `ALTER TABLE ... VALIDATE CONSTRAINT ...` (section 4 gives the queries that find offending rows first). The migration test proves that on a database with realistic existing data all six constraints validate after the backfill, and that a stray row (an answer to a never-served question) is caught by `VALIDATE` while a new such row is refused at once.

## 2. Application changes (dual write, same transaction as the old column)

| File | Change |
|---|---|
| `repositories/battle.repository.js` | `createBattle` also inserts `battle_questions` |
| `repositories/quiz.repository.js` | `createSession` creates the session and its `quiz_session_questions` rows in one statement |
| `repositories/exam.repository.js` | `createAttempt` also inserts `exam_attempt_sections` / `exam_attempt_questions` |
| `repositories/league.repository.js`, `services/league.service.js` | `closeSeason` writes `league_season_tiers` before the results |
| `repositories/auth.repository.js` | `insertRefresh` creates the session row with the family's first token; `markRotated` sets `last_used_at`; `revokeFamily` and `revokeAllForUser` also revoke the session row with the same reason; the token clean-up also removes sessions that have no tokens left |
| `repositories/users.repository.js` | `updateSettings` writes the goal to the profile first (in a transaction), so the settings API and the profile API can no longer disagree |

Reads are unchanged: every learner-facing endpoint reads the same columns as before, so response shapes are identical. (The CMS item delete check additionally looks at the new "served" tables.)

Behaviour changes, listed so nothing is a surprise:
1. `PATCH /me/settings {goalId}` now also changes the goal shown by `GET /me` (before, the two could differ). `PATCH /me {goalId}` also changes `GET /me/settings`.
2. Changing an account's login e-mail also changes the profile e-mail copy.
3. `PATCH /me {email}` for an account-backed learner still stores the value in the profile and the integrity check `profile e-mail matches the login e-mail` still flags the difference. **Not changed on purpose** (it would silently ignore a learner's request); decision for you: should the profile e-mail of account-backed learners be read-only? Until then the check is the safety net.

## 3. Isolation, sessions and history
- Every new table is keyed through the existing owner chain (`quiz_sessions.user_id`, `exam_attempts.user_id`, `battle_players`, `auth_sessions.user_id`); lookups still go by `(id, user)`. Tests re-check that another learner gets 404 for a session or attempt.
- Existing refresh and access tokens remain valid (`auth_sessions.id` equals the family id they already carry); test: login, refresh in the same session, logout one device while the other keeps working, logout-all, reuse detection (`reuse_detected` recorded), account deletion cascades.
- Rewards, streaks and XP are untouched: a test completes a quiz and checks 75 XP / 10 coins land once in the ledger and `user_stats`.
- Battles: scores, answers and round order unchanged (existing 29 battle tests pass; the new test checks the rows equal `battles.question_ids` in order).

## 4. Verification SQL (read-only; files in `backend/verification/`)

| When | File | What it does |
|---|---|---|
| **Before 010** (database at 001-009, no 010 object is referenced) | `pre-010-verify.sql` | `BLOCKER` rows must all be 0: every row that would break a new constraint or the backfill (deleted flag vs `deleted_at`, answers to questions that were not served, tiers with two participant counts, token families shared by two users, ids empty or over 200 characters, non-array question lists). `WILL_CHANGE` rows say how many goal/e-mail values 010 will change and archive. `INFO` rows list special cases and row counts to compare later. |
| After 010, before VALIDATE | `post-010-verify.sql` | the same conditions on the new tables (what `VALIDATE CONSTRAINT` will test), copies agree, archive counts equal the `WILL_CHANGE` numbers. |

Run: `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/verification/pre-010-verify.sql` (one result table: `n, severity, check_name, violations`). The file is a single `SELECT`; it cannot write. It is exercised by `phase9-remediation.test.js` on a database at migration 009 with clean data (all blockers 0) and with deliberately bad data (each blocker detected).

**Why the pre-check matters:** a `NOT VALID` constraint is not checked against old rows when it is created, but it is checked every time such a row is written. A profile with `status='deleted'` and no `deleted_at` would therefore start failing ordinary updates (profile edit, login bookkeeping) right after 010, and a backfill that hits an over-long question id fails the whole migration. Fix the rows (or consciously decide) before applying.

Then, one at a time, after `post-010-verify.sql` is clean: `ALTER TABLE battle_answers VALIDATE CONSTRAINT battle_answers_question_fk;` and the same for `quiz_session_answers_question_fk`, `exam_attempt_answers_question_fk`, `league_season_results_tier_fk`, `auth_refresh_tokens_session_fk`, `user_profiles_deleted_consistent`. `VALIDATE CONSTRAINT` scans the table without blocking normal reads and writes and fails if any row is offending.

## 5. Original values and rollback

**What 010 changes in existing rows** (and nothing else): `user_profiles.goal_id`, `user_settings.goal_id`, `user_profiles.email`. Before each change the original value is copied to `public.migration_archive_010` in the same transaction (`table_name, user_id, column_name, original_value, new_value, reason, archived_at`; unique per table/user/column/reason so a re-run never overwrites an original). The migration is transactional (the runner wraps each file in `begin/commit`) and repeatable.

**Backup and restore (database level):** `pg_dump -Fc -f nyaya-before-010.dump` before; restore into a scratch database with `pg_restore --create -d postgres` and run the checks there first. Dump/restore is the only way back from a failed run that was applied outside a transaction, and the way back from an applied 010 *and* later learner activity if you want the whole database as it was.

**Rollback of 010 (keeps later learner activity):** the statements are the commented block at the end of the migration, in this order, in one transaction:
1. drop the three triggers first (otherwise restoring a profile goal is copied back into settings);
2. restore the three columns from the archive, only where the current value still equals the migrated value (`... and p.goal_id = a.new_value`), so a goal or e-mail the learner changed after the migration is **not** overwritten;
3. drop the six constraints;
4. drop the functions and the six new tables. **`migration_archive_010` is never dropped.** `auth_sessions` rows are also present as `auth_refresh_tokens` rows (dual write), so dropping it loses nothing.

Tested in `phase9-remediation.test.js` on a populated database: 4 originals archived (1 profile goal, 1 settings goal, 2 e-mails), a second run adds none, the rollback statements (read from the migration file) restore every original, a later learner edit survives, the new tables and triggers are gone, the archive remains, and 010 can be applied again.

## 6. Contract step (NOT done; needs your approval after verification on real data)
Candidate removals once section 4 is clean and the application no longer writes the old columns: `battle_answers.question_id` (derive from `battle_questions`), `battles.question_ids`, `quiz_sessions.question_ids`, `exam_attempts.sections` (keep the snapshot columns `exam_kind`, `title`, `duration_min`, marks), `league_season_results.participants`, `auth_refresh_tokens.user_id` and `device`, `user_settings.goal_id`. Each is a separate, reversible-by-rename step (rename to `*_deprecated`, release, then drop). Reads and writes would be switched to the new tables first. The CMS item delete protection (`cms-items.service.js`) already reads the new tables for "served" questions and still reads `battle_answers.question_id` for answers; it must be updated together with that column.

## 7. Known limitations
- Dual write means two representations until the contract step (consistency is enforced by the constraints above, not by convention).
- The migration and its backfill were exercised on the in-memory engine with synthetic legacy rows, not on a copy of real data (none was available; the shared database was not used).
- `user_profiles.email` remains because legacy Supabase learners without an `auth_accounts` row exist; it cannot be removed before they are resolved.
- One existing timing-sensitive battle test failed once in a full run and passed in the next two runs and in isolation (see the B4 report).
