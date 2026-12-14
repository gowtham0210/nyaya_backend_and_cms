# Phase 2 – Real-Data Migration Rehearsal

**Result: PASS.** The real backup restored; migrations 009 and 010 applied cleanly to a restored copy of it; all integrity checks passed; rollback on a second disposable copy returned the original tables byte-identical. The shared database was not contacted in this phase. Phase 3 can begin, subject to the outstanding items in section 9.

## 1. Backup verification
| Check | Result |
|---|---|
| File `D:\db-backups\nyaya_v3\nyaya_v3_20261214_172231.dump` (382,646 bytes) | exists |
| SHA-256 recomputed (before restore and again after the rehearsal) | `1c93972d84631c95bf333155dad3d0e85a0fdf7f69ba3610d5e5b40d3564c162` = recorded value, **unchanged** |
| `pg_restore --list` | exit 0, 24 TABLE DATA entries |

## 2. Isolated environment
- Private PostgreSQL **19.0** cluster created with `initdb` in the session scratch folder, port 55440, `listen_addresses=127.0.0.1`, random generated passwords (production passwords never used or copied). The source server was 17.11; a 19.0 target is newer, so engine behaviour on 17 is not proven by this run (see 9).
- Roles recreated from Phase 1 evidence: `nyaya_v3_dev` (owner of all objects, NOLOGIN, not superuser, no BYPASSRLS, no CREATEROLE) and a login role `v3_rehearsal` that is a member of it and has `SET ROLE nyaya_v3_dev` as its default, mirroring the shared setup (login role differs from effective role). Databases `nyaya_v3_phase2_test` (rehearsal) and `nyaya_v3_phase2_rb` (disposable rollback copy), both owned by `nyaya_v3_dev`.
- Restored with `pg_restore --exit-on-error` as the scratch superuser; no errors.
- **Target assertions** before every SQL/migration call (wrapper script): database name, `127.0.0.1`, port 55440, `current_user = nyaya_v3_dev`, `session_user = v3_rehearsal`; any difference aborts. The repo's `migrate.js` was also pointed at the scratch DB and **refused** to apply because the name is not `nyaya_v3` (confirms the guard works). The shared tunnel (5434) was never used; the real `.env` was never loaded (all node scripts ran from a different working directory with explicit scratch variables).

## 3. Restore check (before)
24 tables, **68 rows**, identical per table to the Phase 1 live counts: auth_accounts 4, auth_refresh_tokens 18, cms_content 1 (version 11), cms_content_history 11, league_seasons 1, quiz_session_answers 5, quiz_sessions 1, schema_migrations 8, streak_days 1, user_achievements 6, user_profiles 4, user_settings 4, user_stats 4; the rest 0. RLS-enabled tables were readable by the owner role (not hidden).
A per-table MD5 fingerprint of every row was taken for all 24 tables.

## 4. Permissions check (Task 3)
Operations in 009: 20 `CREATE TABLE`, 19 `CREATE INDEX`, seed `INSERT`s (7 subjects, 7 passages, 6 goals), `ENABLE ROW LEVEL SECURITY` on 20 tables, FKs to `auth_accounts(user_id)`, identity columns. 010: 7 `CREATE TABLE`, 1 index, 3 functions, 3 triggers, 6 constraints (`NOT VALID`), RLS on 6 tables, backfill `INSERT`s, `UPDATE` of `user_profiles`/`user_settings` (archived first). No extensions, no superuser-only statements, no sequences created by hand.
Needed by the migration role: `CREATE` on schema `public`; ownership of the existing tables it alters (ADD CONSTRAINT, CREATE TRIGGER); `REFERENCES` on referenced tables. In the scratch run all of these were satisfied because `nyaya_v3_dev` owns the database and every table (the `public` schema is owned by `pg_database_owner` as in PostgreSQL 15+, so the DB owner holds `CREATE`). Runtime privileges are listed in `PHASE9_DEPLOYMENT_READINESS_REMEDIATION.md` §4.
**Shared database: `CREATE` on schema `public` for `nyaya_v3_dev` is still unknown. This is an outstanding blocker.** Phase 1 showed `nyaya_v3_dev` owns all 24 tables; if it is also the database owner, `CREATE` exists. Check (read-only, not run): `select has_schema_privilege('nyaya_v3_dev','public','CREATE'), pg_get_userbyid(datdba) from pg_database where datname='nyaya_v3';`. Nothing was granted.

## 5. Migration 009 (applied with `psql --single-transaction`, then tracking row)
- `pre-009-verify.sql`: all 6 BLOCKER rows 0.
- `backfill` dry run: `would-migrate`, legacy version 11, 0 errors, 0 duplicates, 0 unknown subjects/passages; one warning: 27 questions use subject `clat`, which is not a built-in subject (it is seeded by 009 and the check passes).
- Backfill apply (one transaction): `migrated`, version 11; created 81 questions, 13 flashcards, 6 tips, 20 old/new pairs, 7 acts, 12 feed items, 6 judgments, 6 exams, 1 daily quiz. Link/section rows: 72 act sections, 19 exam sections, 109 exam-section links, 12 judgment links, 5 daily-quiz links; audit log 1; state row 1.
- `post-009-verify.sql`: all BLOCKER rows 0; document counts equal table counts; legacy document equals the document rebuilt from the tables; history row exists for the current version and equals the tables.
- **CMS export verification:** `export:cms` CLI → `ok: true`, version 11 = legacy version; exported file of 81 questions written (scratch only).

## 6. Migration 010
- `pre-010-verify.sql`: all 9 BLOCKER rows 0; WILL_CHANGE rows all 0 (no profile goal/e-mail changes were needed on this data, so the archive table stayed empty).
- Applied in one transaction. Backfilled: `auth_sessions` 13 (from 18 refresh tokens in 13 families, every family single-user), `quiz_session_questions` 5; battle/exam/league tables empty because the source has no such rows.
- All **six constraints validated** (`user_profiles_deleted_consistent`, `battle_answers_question_fk`, `quiz_session_answers_question_fk`, `exam_attempt_answers_question_fk`, `league_season_results_tier_fk`, `auth_refresh_tokens_session_fk`); 0 `NOT VALID` remain.
- Triggers present and enabled: `auth_accounts_email_mirror`, `user_profiles_goal_sync`, `user_settings_goal_force`. 58 foreign keys in total.
- `post-010-verify.sql`: all 11 BLOCKER rows 0.
- Public tables 24 → 51; RLS enabled on 50 (all except `schema_migrations`, as before); owner of all 51 is `nyaya_v3_dev`.

## 7. Before/after integrity
- Per-table row fingerprints of all 23 pre-existing data tables: **identical** before and after 009+010 (only `schema_migrations` gained the two tracking rows). No learner row changed, none lost.
- `check:integrity` on the migrated copy: **all checks passed**; applied migrations 001–010.
- Observation (pre-existing, not caused by migration): one profile has an e-mail while its login account has none; the 010 mirror trigger and verification treat this as "no login e-mail to mirror", so the profile e-mail was kept.

## 8. Rollback on a disposable copy
On `nyaya_v3_phase2_rb`: 009 + backfill + 010 + validation applied, export verify `ok`, post-010 checks clean. Then the **rollback statements were extracted automatically from the comment blocks of the two migration files** and run (010 first, then 009; one transaction each, plus removal of the tracking rows):
- 010 rollback exit 0; export verify still `ok` (legacy document intact); 009 rollback exit 0.
- Result: 24 original tables + `migration_archive_010` (kept by design; empty here) = 25 tables; 0 triggers, 0 of the six constraints; `schema_migrations` back to 8 rows (last = 008); **row fingerprints of all original tables identical to the pre-migration state**.
- Not exercised: rollback after post-migration learner edits (no `WILL_CHANGE` data existed); covered by automated tests only.

## 9. Test results
| Check | Result |
|---|---|
| Migration/CMS/learner/rollback/integrity test files (b1, b2, b3, remediation, deployment-readiness, postgres-content, auth-cms-migrations, integrity) | **123/123** passed |
| New backend (real server, `CONTENT_SOURCE=postgres`) on the migrated copy, Bruno without admin, non-destructive | 338 requests: 234 passed, 104 skipped (admin/destructive gated), **0 failed; 591/591 tests**, server stopped afterwards |
| Not re-run (unchanged since the previous full run, no code changed this phase) | full backend suite 428/428, full Bruno 338/338, React CMS 28/28 |

## 10. Outstanding blockers and cautions
1. **Shared DB: `CREATE` on `public` for `nyaya_v3_dev` unverified** (query above); no grants made.
2. Rehearsed on PostgreSQL **19.0** from a **17.11** source. SQL used is standard, but the final dress rehearsal on a **17.x** scratch server is recommended (a PostgreSQL 17 install/container was not available locally).
3. Data is tiny (68 rows); timing/lock behaviour on the shared server is not measured. Take a fresh backup immediately before the real run if data changes.
4. Real learner edge cases (profile goal ≠ settings goal, changed e-mails, battles, exams) were absent, so those paths were exercised only by automated tests.
5. Deploy 009 and 010 together; the old app cannot run on a post-010 DB (rollback = DB rollback).
6. Still open from the readiness report: RLS/BYPASSRLS decision for a separate app role, verified e-mail-change flow, retention approval, browser/Flutter checks.

## 11. Safety confirmation
Shared database and tunnel not used; `.env` untouched and never loaded; backup unchanged (checksum re-verified); no Flutter/React CMS/application-code changes; nothing committed. The scratch cluster (which contained a copy of real data), its passwords and the exported file were **stopped and deleted** after the rehearsal. Only processes I started (scratch PostgreSQL on 55440, backend on 5091) were stopped.
