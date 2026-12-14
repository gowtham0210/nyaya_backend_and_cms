# Phase 2 – Backend Release Preparation and Authentication Audit

**Status (final hardening done): the release is committed locally as ONE commit, `feat: complete Nyaya Kural backend and CMS migration` (hash: `git log -1 --format=%H` on `feature/nyaya-kural-backend`; a document cannot contain the hash of the commit that contains it, so the hash is given in the hand-over report). Not pushed, not deployed.** The shared database was not contacted, `.env` and authentication settings were not changed, no migration was applied to the shared database. Shared-database migration still needs separate final approval and a scheduled maintenance window.

## Verdict: **committed locally. NO-GO for push/migration** until the blockers in section 7 are answered.

## Hardening added in this step
| Item | Result |
|---|---|
| Startup safeguard | `backend/src/db/schema-check.js` + `src/server.js`: before listening, the backend reads `schema_migrations` and the catalogs (select only). It **refuses to start (exit 1)** if 009 or 010 is not recorded, or if any of the 27 required tables, 6 constraints or 3 triggers is missing (half-migrated = "incomplete"), or if the database is configured but cannot be read (cannot verify = fail closed). Message lists migration/table/constraint names and the next step, never connection details or driver error text. Constraints that exist but are still `NOT VALID` do not block (reported in `/health.schema.notValidated`). Without a configured database nothing is checked (API answers 503 as before). `scripts/migrate.js` does not load this code, and its own guards were not touched, so migrations can always run. No override switch was added on purpose. |
| `/health` | version **0.2.0** (`package.json`, lock file); new `schema` object: `status` (`ok`, `outdated`, `incomplete`, `unknown`, `not_configured`), `required`, `latestApplied`, missing lists, `notValidated`. `status` becomes `degraded` when the schema is outdated or incomplete. The old build reports `0.1.0` and has no `schema` field. `docs/openapi.yaml` updated. |
| Docs cleanup | the personal DB login name was replaced by `<personal login role>` in the four named docs and, because it appeared there too, in `docs/BACKEND_API_INVENTORY.md`; all technical details kept. Scan of the whole release diff and all untracked files: no password, token, key, connection string or tunnel address; e-mails are `@example.com` test data. |
| Tests added | `backend/tests/phase2-release-safeguard.test.js` (12 tests): old schema, 009-only, half-migrated, no tracking table, unreadable DB (no leak of a planted password), timeout, `src/server.js` really exits 1 without listening and without leaking a planted password, migrated schema starts, `/health` for migrated / old / half-migrated / no database. |

## Exact migration-order rehearsal (real PostgreSQL 19.0, restore of the verified backup, shared database never contacted)
Private cluster on 127.0.0.1:55450, random passwords, database **named `nyaya_v3`** with effective role `nyaya_v3_dev` (login role `v3_rehearsal` that switches to it) so the **real, unmodified guards of `migrate.js` and `backfill-cms-content.js` accepted it** (nothing was bypassed or weakened). The real `.env` was never loaded (scripts ran from another working directory with explicit scratch variables; assertions on port, version and role before every SQL call). Backup SHA-256 re-checked before and after: unchanged.
1. `src/server.js` on an **unmigrated** restore: refused to start (exit 1, names 009/010 and all missing objects).
2. `migrate.js` dry run: pending 009, 010. `migrate.js --apply`: **applied 009, applied 010** (the runner applies every pending file in one run; the content move cannot sit between them).
3. `backfill-cms-content.js` dry run (0 errors, 0 duplicates, warning only: 27 questions use subject `clat`, seeded by 009) and `--apply`: `migrated`, version 11. `export:cms`: `ok: true`, 81 questions exported. `post-009-verify.sql`: all BLOCKER 0. `post-010-verify.sql`: all BLOCKER 0.
4. Six constraints validated (0 `NOT VALID`); 3 triggers present; 51 tables (24 + 27); per-table row fingerprints of all 23 original data tables **identical** before/after (only `schema_migrations` gained 2 rows); `check:integrity`: all checks passed.
5. `src/server.js` on the migrated database started; `/health` = ok, version 0.2.0, schema ok; `GET /api/v1/admin/cms/questions` → 401; Bruno (no admin, non-destructive) **338 requests: 234 passed, 104 skipped, 0 failed, 591/591 tests**.
6. **Rollback on a separate disposable copy** (restore of the backup, 009 → 010 → backfill → validate with the same files, export ok), then the rollback blocks extracted from the migration files: 010 rollback, export still ok, 009 rollback: 24 original tables + kept archive table, 0 triggers, `schema_migrations` back to 8 rows, **all original tables identical to the backup**.
**Conclusion: the order produced by `migrate.js` (009, 010, then backfill) is safe; no orchestration change was needed.** The scratch cluster, its data copy, exports and passwords were stopped and deleted; only processes I started were stopped.

## Test results
| Suite | Result |
|---|---|
| Targeted: safeguard, health, no-database | 20/20 |
| **Full backend suite, once, after all changes** (`npm test`) | **440/440 passed** (428 before + 12 new), includes migrations, CMS backfill/export, learner integrity, authentication, rollback/remediation and OpenAPI route tests |
| Bruno on the migrated real-data copy (non-destructive, no admin) | 234 passed, 104 skipped, 0 failed, 591/591 |
| Earlier, unchanged: Bruno full 338/338 (isolated), React CMS 28/28 + `tsc` | not re-run (no CMS/Flutter change) |

---

## Release audit (as prepared before hardening)

## 1. Git and release audit
- Branch `feature/nyaya-kural-backend`; local `HEAD` = `01c4ba7` (your commit, **1 commit ahead of `origin/feature/nyaya-kural-backend`**, i.e. not pushed; a push would publish it too).
- Working tree: **32 modified + 107 untracked = 139 files** (about 1.3 MB). No file is staged. The `.env` is ignored by Git (`backend/.gitignore`), so it cannot be committed by accident.
- Everything belongs to the completed backend work; **no temporary, scratch, dump or log file is in the tree**. Scratch clusters, exports, passwords and logs lived only in the session scratch folder and were deleted. Flutter (`lib/`, etc.) and `cms-web/` have **no changes**.
- Secret scan of all 139 files (connection strings with passwords, JWTs, keys, private-key headers, tunnel addresses, key file names): **none**; e-mail addresses are only `@example.com` test data. The personal DB login name that appeared in four docs (and one older inventory doc) was redacted in the hardening step.
- Line endings: Git warns that LF will become CRLF on 13 files; harmless (existing `.gitattributes`-less Windows setup).

### Release content (what must be in the commit)
| Group | Files |
|---|---|
| Migrations (+ rollback blocks inside the files) | `backend/migrations/009_cms_content_tables.sql`, `010_learner_normalization.sql` |
| Verification SQL | `backend/verification/pre-009-verify.sql`, `post-009-verify.sql`, `pre-010-verify.sql`, `post-010-verify.sql` |
| Scripts | `backend/scripts/backfill-cms-content.js`, `cms-document-export.js`; `backend/package.json` (`backfill:cms`, `export:cms`) |
| Backend code (new) | `backend/src/content/{backfill,cms-store,export}.js`, `src/routes/cms-items.routes.js`, `src/services/cms-items.service.js` |
| Backend code (changed) | `src/app.js`, `src/routes/index.js`, `src/middleware/auth.js`, repositories (`auth`, `battle`, `exam`, `league`, `library`, `postgres-content`, `quiz`, `users`), services (`cms`, `exam`, `league`, `profile`) |
| Tests (new) | `tests/phase9-b1-optimization`, `phase9-b2-cms-crud`, `phase9-b3-learner`, `phase9-remediation`, `phase9-deployment-readiness` `.test.js` |
| Tests (updated) | `auth-cms-migrations`, `client-contract`, `cms-admin`, `cms-admin-extended`, `integrity`, `openapi-routes`, `phase7-safety`, `postgres-content`, `quiz-answer-security`, `react-cms-contract`, `helpers/db.js` |
| API contract | `docs/openapi.yaml` (central document; route test passes) |
| Bruno | `backend/bruno/12-cms-content-items/` (75 files), `02-learner-profile/30-…`, `31-…`; `docs/BRUNO_API_TESTING_GUIDE.md`, `BRUNO_API_TEST_RESULTS.md` |
| Docs | `DATABASE_MIGRATION_PLAN.md`, `DATABASE_ER_DIAGRAM.md`, `PHASE9_*` (B1–B4, safety review, remediation, rehearsal, readiness), `PHASE1_APPROVED_DATABASE_BACKUP_REPORT.md`, `PHASE2_*` (rehearsal, shared-migration report, deployment compatibility, this file) |
Rollback instructions: the commented ROLLBACK blocks at the end of each migration plus `DATABASE_MIGRATION_PLAN.md` and section 7 below. All present.

## 2. `AUTH_ALLOW_SUPABASE` audit
**Where it is read:** exactly one place, `backend/src/config/env.js:29` – `allowSupabase = (AUTH_ALLOW_SUPABASE !== 'false')`, so it is **true unless set to the string `false`**. It is used in exactly one branch, `backend/src/middleware/auth.js` (`requireUser`), and set explicitly in tests and in `scripts/isolated-dev-server.js`. `backend/.env.example` shows it commented as `true`. This machine's `.env` does not set it (so effective value = true).

**What it controls:** in `requireUser`, a bearer token is checked first with `isOwnToken` (backend-issued HS256 token). Own tokens are verified locally, never affected by the flag. Any other token is, when the flag is true, verified as a **Supabase** token (`SUPABASE_JWT_SECRET` HS256 or `SUPABASE_URL` JWKS) and then `users.ensureUser` **creates a profile row for an unknown Supabase user id**; when false, such a token gets `401 INVALID_TOKEN`. `requireUser` guards all learner routes (`/me`, quiz, exams, leagues, battles, library, saved/read, rewards) and, through `requireRole('admin')`, the CMS admin routes. Admin status comes from `auth_accounts.role`, plus (legacy) the `public.admins` table, which only exists in the old Supabase schema (`42P01` is handled).

**Does the new backend still need Supabase auth?** **No.** Evidence: the Flutter app's `BackendAuth` talks to `/auth/*` ("Replaces the former Supabase client"; it only deletes a stored old Supabase session); the React CMS signs in through `POST /auth/login` and `/auth/refresh`; 009/010 and all new code use `auth_accounts`/`auth_sessions`; the real-data rehearsal found **0 profiles without a backend login** (no un-imported legacy Supabase learner). Supabase code remains only for the legacy token path, `supabase-content.repository.js` (`CONTENT_SOURCE=supabase`) and the user-import script.

| | `true` (current effective) | `false` |
|---|---|---|
| Backend tokens | work | work |
| Supabase-signed tokens | accepted if `SUPABASE_JWT_SECRET`/`SUPABASE_URL` configured (this `.env` has them); an unknown user id gets a **new profile**; with 010, such a user has no `auth_accounts` row, so no backend session/e-mail | `401 INVALID_TOKEN` |
| Old app builds that still sign in with Supabase | keep working | stop working |
| Attack surface | anyone holding a valid Supabase project token (or its JWT secret) can create learner profiles in `nyaya_v3` | none |
| Interaction with 009/010 | none required; legacy users have no `auth_sessions`, so only profile data is touched | none |

**Recommendation (based on code use):** the correct end state is **`false`**, because nothing in this release needs it and it keeps an unrelated identity provider able to create learner rows. But do **not** change it as part of the migration: keep today's value during the migration window so a failure cannot be blamed on two simultaneous changes, then set `AUTH_ALLOW_SUPABASE=false` as its own approved step after the smoke test, with the documented rollback (remove the line, restart). Prerequisite check before flipping: confirm no distributed app build still signs in with Supabase. Not changed here.


## 3. Release validation (auth, startup and health findings before hardening are superseded by the sections above)
The safeguard and the build-distinguishing `/health` that were proposed here are now implemented (see "Hardening added in this step").

## 4. Release commit
Message used: `feat: complete Nyaya Kural backend and CMS migration` (with the `Co-Authored-By` trailer). One commit; not pushed. Staged: `backend/` and `docs/` only (the 139 audited files plus the hardening files listed above); no `.env`, dump, log or scratch file.

## 5. Exact commands (none run against the shared database)
**Deploy the build:** `cd backend; npm ci; npm test; npm start`. Start only after the migration: the new build refuses an unmigrated database by itself.
**Migration (only with written approval, maintenance window and freeze; tunnel up; from `backend/`):**
```
# 0. all other backends/scripts stopped; read-only session check (pg_stat_activity) shows only the migrating session
# 1. fresh verified backup (same method as Phase 1) -> record SHA-256
# 2. read-only pre-checks
psql <connection> -f verification/pre-009-verify.sql      # every BLOCKER 0
psql <connection> -f verification/pre-010-verify.sql
# 3. dry run, then apply (confirmation variables must equal host and database)
npm run migrate
$env:MIGRATE_CONFIRM_HOST='<host>'; $env:MIGRATE_CONFIRM_DATABASE='nyaya_v3'; npm run migrate -- --apply     # 009 then 010
# 4. CMS content move
npm run backfill:cms                                         # dry run, read the report
$env:SEED_CONFIRM_HOST='<host>'; $env:SEED_CONFIRM_DATABASE='nyaya_v3'; npm run backfill:cms -- --apply
npm run export:cms                                           # ok: true
psql <connection> -f verification/post-009-verify.sql ; psql <connection> -f verification/post-010-verify.sql   # BLOCKER rows 0
# 5. validate the six constraints one by one (names in section "Exact migration-order rehearsal")
psql <connection> -c "alter table <table> validate constraint <name>"
npm run check:integrity
# 6. start the new backend (npm start), GET /api/v1/health -> version 0.2.0, schema.status ok; probe /api/v1/admin/cms/questions -> 401; Bruno non-destructive
```
Note: `scripts/migrate.js` only accepts database `nyaya_v3` and effective role `nyaya_v3_dev`.

## 6. Stop / recovery procedure (not executed)
1. On any failed check stop at that step; never rerun or roll back blindly; record the exact error and state (`schema_migrations`, table list).
2. Keep all backends stopped. A migration that fails mid-way rolled itself back (own transaction).
3. If 009/010 committed and the old build is required: 010 rollback block, `npm run export:cms` until `ok: true`, 009 rollback block, delete the two tracking rows, `check:integrity`, compare row counts (rehearsed on a disposable copy: identical).
4. Worst case: restore the verified backup (`D:\db-backups\nyaya_v3\nyaya_v3_20261214_172231.dump`, SHA-256 `1c93972d84631c95bf333155dad3d0e85a0fdf7f69ba3610d5e5b40d3564c162`) or the fresh pre-migration dump into a **new** database, verify, then repoint; never over the live database without approval.
5. If a sign-in problem appears after flipping `AUTH_ALLOW_SUPABASE`, remove the line and restart.

## 7. Remaining blockers (all outside the code)
1. No explicit migration approval or maintenance window.
2. Other backends/developers using `nyaya_v3` are unidentified; no hosting information. **Teammates who pull this commit run a build that only works on a migrated database (it now refuses to start otherwise)**: tell them before pushing.
3. A new-code backend started before this change is still running on this machine (port 5000, `node --watch`); with this commit the watcher will restart it and, on the unmigrated shared database, **it will now refuse to start** (intended). Stop/restart it deliberately.
4. `AUTH_ALLOW_SUPABASE` remains at its current effective value `true`; setting it `false` is a separate approved step after the release.
5. Local `HEAD` before this commit (`01c4ba7`) was already one commit ahead of the remote branch; a push publishes both.
6. Still open from earlier phases: RLS/`BYPASSRLS` decision for any non-owner application role, verified e-mail-change flow, history-retention decision, React CMS browser and Flutter on-device checks.

## 8. Exact next action
Decide on the maintenance window and the final written approval; identify the other backends using `nyaya_v3`; then (still without pushing unless you say so) I run the freeze checks and the migration exactly as in section 5.
