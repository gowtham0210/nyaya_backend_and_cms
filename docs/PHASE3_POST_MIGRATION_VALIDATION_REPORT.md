# Phase 3 – Post-Migration Validation Report

Validated 2026-12-14 (about 18:05–18:25 local) against the migrated shared database `nyaya_v3` through the backend `d9c131d` (version 0.2.0) on `http://localhost:5000/api/v1`. No schema change, no migration, no deletion, no `.env`, permission, `AUTH_ALLOW_SUPABASE`, commit or push.

## Summary
| Area | Result |
|---|---|
| 1. Backend (health, schema, auth, content reads, integrity) | **PASS** (authenticated CMS item reads: **BLOCKED**, see 1.4) |
| 2. Bruno, non-destructive learner set | **PASS** 159/160, 1 skipped, 0 failed; admin/league/battle/destructive folders **NOT TESTED** (deliberate) |
| 3. React CMS in a browser | **BLOCKED** / **NOT TESTED** (no browser tool, no admin credentials); non-browser evidence PASS |
| 4. Flutter app against the backend | **NOT TESTED** (no interactive device run); `flutter test` **FAIL 138 pass / 8 fail** (layout overflow, unrelated to the backend); API equivalents **PASS** |
| 5. Compatibility / Supabase | **PASS**; remaining legacy dependencies listed |

## 1. Backend
1. **Health: PASS.** `status ok`, `version 0.2.0`, `database up`, `schema.status ok` (latest applied 010; nothing missing, nothing NOT VALID); uptime kept growing (no restarts).
2. **Authentication: PASS.** Earlier register → login → `/me` → refresh (rotation) → `/me` → logout → refresh refused (401) → old access token `SESSION_REVOKED`; Bruno folder 01 (39 requests: register, duplicate, weak password, wrong password with no e-mail enumeration, guest, upgrade, tampered/malformed tokens, rotation and reuse refusal, change password revokes old token, logout, logout-all) all passed. The automated Node suite (440/440, in-memory PostgreSQL) was run before the migration and not repeated.
3. **Learner-facing content: PASS.** `GET /cms/content` serves version 11 from the normalized tables; acts/sections, search, goals, subjects, chapters, lessons, flashcards, old-new map, tips, feed, judgments, rights packs, exams, quiz and exam attempts all answered correctly (Bruno 05, 06, 07, 11).
4. **CMS item GET operations: BLOCKED.** The admin routes require an admin token; I have no admin credentials and did not create or promote an account. Verified: unauthenticated `GET /admin/cms/questions` → 401 (new build). Item reads as admin were verified earlier only on isolated/rehearsal databases (Bruno folder 12, 338/338), not on the shared one.
5. **Database integrity: PASS.** `npm run check:integrity` all checks passed (before and after the Bruno run). Every original row of the 23 original data tables, compared line by line with the fresh pre-migration backup, is present and **unchanged**, with **one exception**: the administrator account's `last_login_at`/`updated_at` moved to 12:29:13 UTC, a sign-in that was **not** made by me (the Bruno admin login was skipped; it happened right after the backend started, so most likely your own admin login in the CMS). CMS tables unchanged (version 11, 1 audit row).

## 2. Bruno (existing collection, `Local` environment, no admin, `allowDestructive=false`)
- **Run:** folders `01-authentication`, `02-learner-profile`, `05-daily-tips`, `06-legal-updates`, `07-mock-tests-and-questions`, `08-streaks-and-rewards`, `11-other-backend-apis`: **160 requests: 159 passed, 1 skipped, 0 failed** (includes pagination, invalid limits/filters, 400/401/404 validation cases, the new `PATCH /me` e-mail cases and server-side answer hiding for quiz/exam questions).
- **Skipped (reported separately):** `01/38 admin login` (needs `adminEmail`/`adminPassword`).
- **Not run on purpose:** `03-cms-content`, `04-cms-admin`, `12-cms-content-items` (admin; folder 12 mostly changes content), `09-leagues-and-leaderboards` and `10-battles` (they would put test learners into the real league season and battles). Status **NOT TESTED**, covered earlier on isolated databases (338/338, 811/811).
- **Side effects on the shared database (additive, my own test data only):** `auth_accounts` 5 → 9 in total (the 4 original accounts untouched, plus my earlier login-check account and the Bruno test learners/guest; Bruno's throw-away account C was deactivated, reactivated and deleted through the API as the collection does), 1 extra quiz session and 1 exam attempt with their answers, sessions/refresh tokens for those users. No real learner's data was touched. These test accounts are still there (`@example.test` / `@example.invalid`); I did not delete them. Tell me if you want them removed.

## 3. React CMS (browser): BLOCKED / NOT TESTED
- Login, content display, question/flashcard display and version-conflict handling need a real browser session with admin credentials. I have neither a browser-automation tool in this session nor admin credentials. Nothing was published, edited or deleted.
- Evidence that is not a browser test: dev server answers `200` on `http://localhost:8100`; CORS preflight for `PUT /admin/cms/content` from that origin answers `204` with the right allow-origin; React CMS unit tests **28/28** and `tsc --noEmit` clean; an admin sign-in did succeed on the new backend at 12:29 UTC (see 1.5).
- Note for your own check: the CMS saves the whole document with `baseVersion` (current version **11**); a stale `baseVersion` returns 409 (tested automatically). The per-item APIs that now require `If-Match` are not used by the React CMS.

## 4. Flutter app
- **Device run against the backend: NOT TESTED.** Needs interactive use (login, flashcards, tips, mock exam, progress); there are no integration tests in the repo. Devices available: Windows desktop, Chrome, Edge.
- **`flutter test` (repository root, no backend contact): 138 passed, 8 failed.** All 8 failures are `RenderFlex overflowed by 136/149 pixels` layout exceptions in widget tests (`auth_screens`, `arena_server`, `back_navigation` ×4, `coin_reward`, `router_smoke /home`). They do not touch the backend. `lib/` and `test/` have no uncommitted changes and were not touched by me; I did **not** check whether they failed before this migration (they were not caused by it, since the tests use fakes). To be fixed or confirmed separately; no Flutter code was changed.
- **API equivalents of what the app calls: PASS** (flashcards, daily tips, mock exam start/answer/submit/result, quiz session, streak, rewards, achievements, profile and settings: Bruno 02, 05, 07, 08, 11).

## 5. Compatibility and Supabase dependencies
- All backend APIs exercised work with the migrated schema; the startup safeguard and `/health` report the schema as complete.
- **Remaining Supabase dependencies (unchanged, `AUTH_ALLOW_SUPABASE` not touched, effective value true):** (a) `backend/src/middleware/auth.js` accepts Supabase-signed tokens and creates a profile for an unknown Supabase user id; (b) `public.admins` legacy table is consulted for admin status if it exists (it does not in this database; handled); (c) `supabase-content.repository.js` and `CONTENT_SOURCE=supabase`; (d) `scripts/import-supabase-users.js`; (e) `SUPABASE_URL`, `SUPABASE_KEY`, `SUPABASE_JWT_SECRET` present in the local `.env`; (f) `supabase/schema.sql` in the repository. **No client depends on it:** the Flutter app signs in with `/auth/*` only (it just deletes an old stored Supabase session) and the React CMS signs in with `/auth/login`; no learner profile exists without a backend login.

## 6. Open items
1. Admin-only checks on the shared database (CMS item reads, React CMS in a browser): need an admin credential and someone at a browser, or your instruction to create a dedicated test admin.
2. Flutter on-device run and the 8 failing widget tests.
3. Leagues and battles on the shared database (not run to avoid polluting real seasons).
4. Decide whether to remove the test accounts and quiz/exam rows created by this validation.
5. Still pending from earlier phases: `AUTH_ALLOW_SUPABASE=false` decision, RLS/BYPASSRLS decision for a non-owner application role, verified e-mail-change flow, history-retention decision, pushing the release commit, coordination with the second developer login.
