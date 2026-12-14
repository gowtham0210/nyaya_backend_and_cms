# Steps 5 and 6: CMS admin APIs and Supabase data migration, completion report

Date: 2026-12-11. Written from what was run and observed.

**Summary: Step 5 (CMS admin APIs) is complete and verified. Step 6 (Supabase data migration) is prepared but NOT started: no export has been provided, so nothing has been counted, dry-run or imported. The migration is not complete.**

## 1. Existing implementation inspected

Before changing anything I read the CMS service, routes and tests from the previous phase, the importer (`src/import/supabase-users.js`, `scripts/import-supabase-users.js`), its tests, and `SUPABASE_USER_IMPORT.md`. I also searched the repository, Downloads, Desktop and `_backups` for an export file: none exists.

## 2. Already implemented (not recreated)

* `GET /cms/content` (public), `PUT /admin/cms/content` (validation, versioning, history with editor snapshot, optimistic `baseVersion`, no-op detection, cache invalidation), `GET /admin/learners` (pagination, guests flag), `DELETE /admin/learners/:id` (blocks self and admins).
* Admin check from `auth_accounts.role` in PostgreSQL, never the token claim.
* The importer: analysis rules, skip reasons, one-transaction apply, idempotence, confirmations, manifest of imported ids, bcrypt compatibility with upgrade to Argon2id at login.

## 3. New changes

**Step 5, gaps found and fixed**

| Gap found | Change |
|---|---|
| Race on the very first publish: with real PostgreSQL two publishers could both try to insert (the in-memory test database hid it) | Publishing now takes a transaction-scoped advisory lock, so versions are always distinct. Tested with 4 simultaneous first publishes |
| No way to see history or go back | `GET /admin/cms/content/history`, `GET /admin/cms/content/history/:version`, `POST /admin/cms/content/restore` (restore creates a NEW version; history is never rewritten) |
| Learner list had no search, filter or sort; no detail; no status control | `q`, `status`, `sort` on the list; `GET /admin/learners/:id` with activity counts; `PATCH /admin/learners/:id/status` (deactivate ends every session at once) |
| No audit trail for learner actions | One structured log line per admin action (`cms.publish`, `cms.restore`, `learner.deactivate`, `learner.reactivate`, `learner.delete`) with ids only: no e-mail, name or content. Content history is permanent in `cms_content_history`. A durable audit **table** would need a migration, which I did not create or apply; see section 10 |
| Sensitive data and authorization were not swept | A test now calls every admin route as: no token, learner, guest, forged-admin token, and scans every admin response for hashes, tokens, passwords and security counters |

**Step 6, importer extended (same files, no duplicate tool)**

* Export validation before analysis (missing hash column, empty users, missing or empty admins, missing learners, missing columns, possible truncation at common row limits) and the file's SHA-256.
* UUID conflicts are now reported (`uuid_conflict`): an id that already exists for a different e-mail, or as a profile without a login, is never treated as "already imported".
* Migration manifest (`--plan-out`): source counts, expected destination counts before and after, skipped users with reasons, hash types and costs, planned ids. Ids and counts only. A test applies a plan and checks the destination equals the manifest's promise.
* **Learner progress is no longer silently discarded.** Client-written progress is recorded per user in a snapshot file (`--progress-out`). With the opt-in `--import-progress` the bounded values with a destination are copied to `user_stats`; `isPro` is never imported. Default is off because the numbers are client-reported (decision 3 in section 10).
* Password-hash compatibility summary (types and costs) in the report.

**New read-only tool:** `scripts/check-integrity.js` (`npm run check:integrity`), 16 checks over accounts, sessions, CMS content and history; its session is read-only and a test proves it issues only SELECT statements.

## 4. API endpoints (CMS)

| Method and path | Access |
|---|---|
| `GET /api/v1/cms/content` | public |
| `PUT /api/v1/admin/cms/content` | admin |
| `GET /api/v1/admin/cms/content/history` | admin |
| `GET /api/v1/admin/cms/content/history/:version` | admin |
| `POST /api/v1/admin/cms/content/restore` | admin |
| `GET /api/v1/admin/learners` | admin |
| `GET /api/v1/admin/learners/:id` | admin |
| `PATCH /api/v1/admin/learners/:id/status` | admin |
| `DELETE /api/v1/admin/learners/:id` | admin |

Requests, responses and errors: `NYAYA_KURAL_API_DOCUMENTATION.md`, "Module: CMS administration".

## 5. Authorization and security verification

* Every admin route: no token 401; learner, guest and a validly signed token that merely claims `role: admin` all get 403; nothing is written. Deactivating an admin or revoking the role in the database cuts access immediately although the token is still valid.
* Responses: no password, hash, refresh token or security field anywhere (automated scan of all admin responses and learner data). Learner search is parameterised; `%` and `_` are literal; SQL-looking text is inert.
* Learners cannot target admins, and an admin cannot remove or deactivate themselves through these routes.
* Verified live (development backend restarted with the new code, disposable accounts only): learner refused on four admin routes; history readable (1 entry, current); restore of the live version a no-op; search, detail, deactivate (session revoked), reactivate and removal worked; no hash or token in the responses; **live content stayed version 1**; all disposable rows removed, every user and auth table back to 0 rows.

## 6. Database changes

**None.** No migration was created or applied, no schema change, and no real record was inserted, changed or deleted. The only live writes were disposable test accounts, removed afterwards. `backend/.env` is unchanged (`AUTH_ALLOW_SUPABASE` still unset, i.e. `true`).

## 7. Supabase source-data inventory and limitations

**Unknown.** The only access is the publishable key, which cannot read `auth.users`, `admins` or `learners`; `public.cms_content` was not found there. The number of users, admins and learners is **not known and is not assumed to be zero**. The destination holds 0 learners and 0 accounts (verified read-only). I did not attempt to bypass any Supabase restriction, and no synthetic data was put in the real database.

## 8. Import status: **NOT STARTED (awaiting the owner's export)**

Not dry-run, not imported. Everything needed to proceed is ready (section 11).

## 9. Test results

* Backend `npm test`: **331 passed, 0 failed** (up from 310). New or extended: CMS admin and extended CMS admin (22), importer (18, including export validation, conflicts, progress, manifest and the command line), integrity (3).
* Database integrity on the live database (read-only): all checks pass (CMS version 1 equals history, no orphans, no duplicate e-mails, migrations 001 to 008 recorded).
* Flutter: not touched in these steps; the earlier 113 tests and a clean `flutter analyze lib test` still apply.

## 10. Remaining blockers and decisions

1. **Supabase export** from the project owner (query in `SUPABASE_USER_IMPORT.md`). Blocks everything in Step 6.
2. **Backup tool:** `pg_dump` is not installed on this machine. Install the PostgreSQL client tools, or ask Gowtham to take the dump on the server. The importer refuses to apply without `IMPORT_CONFIRM_BACKUP=yes`.
3. **Progress decision:** keep client-reported progress as a snapshot only (default), or copy it with `--import-progress`. Imported totals have no reward-ledger entries.
4. **Audit table:** keep the log-line audit, or approve a small migration for a queryable `admin_audit_log` table.
5. **Admins:** the export's `admins` list decides who becomes an admin; otherwise promote one by SQL. None exists yet.
6. The earlier open decisions (SMTP provider, Google and OTP, guest accounts, quiz scoring and answer exposure, mobile reset links) are unchanged; see `STEP_4_AUTHENTICATION_MIGRATION_COMPLETION.md`.
7. The Flutter CMS does not yet have screens for history, restore or learner status; the API is ready for them.

## 11. Exact next actions for Steps 7 and 8

1. Owner runs the export query and delivers the JSON securely (stored outside the repository).
2. `node scripts/import-supabase-users.js --file <export> --offline --plan-out <plan> --progress-out <progress> --report <skipped>`; review warnings, skipped reasons, duplicates, orphan admins and the manifest with you.
3. Take and verify the backup (`pg_dump`, `pg_restore --list`); run `npm run check:integrity`.
4. Dry run against the database (`--plan-out` again; shows existing conflicts and the before and after counts).
5. **Your explicit approval**, including the `--import-progress` decision.
6. Apply with `IMPORT_CONFIRM_HOST`, `IMPORT_CONFIRM_DATABASE`, `IMPORT_CONFIRM_BACKUP=yes` and `--manifest`.
7. Verify: destination counts equal the manifest's `after`, `npm run check:integrity` passes, one imported test user signs in (with that user's consent), admins can open the CMS.
8. Then SMTP configuration, release of the app and CMS builds, and the final `AUTH_ALLOW_SUPABASE=false` decision, as listed in the Step 4 report. Rollback for the import is in `SUPABASE_USER_IMPORT.md`.

## Files created or changed in these steps

New: `backend/src/utils/audit.js`, `backend/src/db/integrity.js`, `backend/scripts/check-integrity.js`, `backend/tests/cms-admin-extended.test.js`, `backend/tests/integrity.test.js`, this report. Changed: `backend/src/services/cms.service.js`, `controllers/cms.controller.js`, `routes/cms.routes.js`, `validators/cms.validator.js`, `backend/src/import/supabase-users.js`, `backend/scripts/import-supabase-users.js`, `backend/tests/supabase-import.test.js`, `backend/package.json` (one script), `docs/NYAYA_KURAL_API_DOCUMENTATION.md`, `docs/SUPABASE_USER_IMPORT.md`. Not changed: `.env`, migrations, `D:\DWS\nyaya-kural`, Flutter code, any Supabase data. No Git operation was run.
