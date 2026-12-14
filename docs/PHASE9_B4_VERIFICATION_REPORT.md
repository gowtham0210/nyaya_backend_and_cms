# Phase 9, Stage B4: verification report

Date: 2026-12-14. Branch `feature/nyaya-kural-backend`. Nothing was committed or pushed. `.env` was not touched. The shared development database was not used; every run below used in-memory PostgreSQL (PGlite) or the isolated in-memory dev server.

"Verified" below means "a test run in this stage showed it". Anything not run is listed in section 10.

## 1. Backend test suite

| Point in time | Result |
|---|---|
| Baseline at start of Stage B | 369 / 369 |
| After B1 | 376 / 376 (7 new) |
| After B2 | 398 / 398 (22 new CRUD tests, backfill test) |
| After B3 (final run in B4) | **409 / 409, 0 failed, 0 skipped** |

New test files: `phase9-b1-optimization.test.js` (7), `phase9-b2-cms-crud.test.js` (22), `phase9-b3-learner.test.js` (11). Existing tests were adjusted only where they inserted raw rows that the new constraints now require (served-question and session rows), or where they needed the new content tables reset (`CMS_RESET_SQL`).

Known flake: `battle ... invalid, repeated and out-of-turn answers are refused` failed once in one full run and passed in isolation and in every later full run (including the final one). It is timing-sensitive and was not changed by this stage; the cause was not established.

## 2. Migrations on a clean database

`auth-cms-migrations.test.js` applies 001-010 from empty and runs the rollback block. `phase9-b3-learner.test.js` applies 010 to a database populated in the old shape: row counts unchanged, backfills correct, all six NOT VALID constraints validate, re-running 010 changes nothing, old columns still present. Verified on PGlite only.

A copy of real data was not available, so migration on representative production data is **not verified**.

## 3. Data integrity

Verified by tests: no learner row is deleted or rewritten by 010 (counts compared); the CMS import is lossless (`canon` equality between legacy document and reassembled tables, including unmodeled fields in `extra` and unmanaged top-level keys); delete protection returns `409 REFERENCED` / `409 HAS_LEARNER_HISTORY` and leaves the data; duplicate goal and email are synchronised by triggers; session ids equal the former refresh-token family ids, so existing access tokens (`sid`) stay valid.

Not verified: foreign-key validation on real data (needs the verification SQL in the B3 document run on a copy).

## 4. Authentication, isolation, learner features

Existing suites that passed unchanged in the final run: auth (register, login, refresh rotation, reuse detection, logout, revoke-all, SESSION_REVOKED), user isolation, streaks/XP/rewards, quizzes, exams, battles, leagues, library. B1's auth change keeps the revocation order (status, then invalid sid, then revoked) and a test asserts the reduced statement count.

## 5. Compatibility

- **Flutter learner API:** the existing contract tests (`client-contract.test.js`, `quiz-answer-security.test.js`, `integrity.test.js`, `openapi-routes.test.js`) pass. Response formats and endpoints are unchanged; `D:\DWS\nyaya-kural` was not opened or changed. The app itself was not run against the backend in this stage.
- **React CMS:** `cms-web` vitest, 28 / 28 (`api.contract.test.ts` 18, `api.e2e.test.ts` 10, the latter runs the real client against the real backend on PGlite). Backend `react-cms-contract.test.js` passes. The whole-document `GET/PUT /admin/cms/content`, restore and history APIs work. The CMS screens were not driven in a browser in this stage (`REACT_CMS_BROWSER_TEST_CHECKLIST.md` was not re-executed).
- **OpenAPI:** `docs/openapi.yaml` now has 190 operations; the route test fails if code and document differ and passes.

## 6. Bruno (independent test of the new CRUD APIs)

Isolated server on port 5058 (stopped afterwards, password-bearing log deleted). Details in [BRUNO_API_TEST_RESULTS.md](BRUNO_API_TEST_RESULTS.md).

- Full collection, 328 requests: 325 passed, 3 failed. All 3 were defects in the new Bruno test scripts (`{{runId}}` used inside JavaScript; one PUT body that still sent a field the test asserted was omitted). The API responses were correct, which was checked in the response bodies.
- After fixing the scripts: `01-authentication` + `12-cms-content-items` re-run, 104 / 104 requests, 210 / 210 tests.
- The other folders were not re-run after the fix, and the no-admin and non-destructive variants were not repeated.
- `environments/Local.bru` holds no credentials or tokens.

## 7. CMS CRUD behaviour (tested)

Create, read, list, replace, patch, delete for every resource; pagination, filter, search; validation errors; optimistic concurrency by body `rowVersion` and by `If-Match` (stale gives 409); referenced-record protection and `?force=detach` limits; bulk operations (atomic); act sections; featured judgment; audit log; lazy import on first write; admin-only access (401/403 for anonymous and learners); public document never contains answer fields.

## 8. Performance

No timing claim is made. The evidence is structural and was asserted by tests (statement counts), as listed in [PHASE9_B1_QUERY_OPTIMIZATION_RESULTS.md](PHASE9_B1_QUERY_OPTIMIZATION_RESULTS.md): leaderboard in one statement with one ranking pass; authenticated request needs one profile query instead of two; season close is set-based (a fixed number of statements instead of one per participant); library `addMany` is one insert; `getLearner` one count query; the exam list no longer reads the `sections` JSONB. A synthetic benchmark on PGlite is not a measure of production behaviour and is not used here.

Index review: no index was added. The suggested index for the reward XP window and the leaderboard remains a recommendation until `pg_stat_user_indexes` and `pg_stat_statements` from the real database are available.

## 9. Files, tables, endpoints

See the B1, B2 and B3 documents for the complete lists. In short: new migrations `009_cms_content_tables.sql` and `010_learner_normalization.sql`; new code in `src/content/`, `src/services/cms-items.service.js`, `src/routes/cms-items.routes.js`; modified repositories/services for B1 and the B3 dual-writes; 81 new admin operations; whole-document and learner endpoints unchanged. No file was deleted.

## 10. Known limitations and pending decisions

1. Migrations 009 and 010 are **not applied** to the shared database. They need a backup, a dry run on a copy, the verification SQL and your approval.
2. B3 is expand-only and dual-writes. Dropping old columns (contract) is not done and needs approval.
3. NOT VALID constraints must be validated after the verification SQL is clean.
4. The 60-second content cache is per process; with several instances an edit can be stale for up to a minute elsewhere.
5. `If-Match` / `rowVersion` is optional, so a client that omits it can overwrite.
6. Per-item edits are recorded in `cms_audit_log`, not as new content-history versions; only whole-document publishes create history versions.
7. `PATCH /me` with an email for an account-backed learner is unchanged; whether it should be rejected or synced to the account is your decision.
8. One unexplained timing flake in a battle test (section 1).
9. Production performance is unmeasured (section 8).
10. Browser run of the React CMS and a run of the Flutter app against this backend were not done.
