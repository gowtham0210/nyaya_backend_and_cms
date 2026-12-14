# Step 4: authentication migration, completion report

Date: 2026-12-11. Written from what was actually run and observed. Items that could not be done are marked **PENDING** with exactly what is needed. **`AUTH_ALLOW_SUPABASE` has not been changed (it is `true` by default; the key is not in `.env`).**

## 1. Final architecture

PostgreSQL `nyaya_v3` (data, accounts, sessions, CMS content) <- Node.js + Express (`backend/`): Argon2id passwords (bcrypt verified for imported users and upgraded at next login), HS256 access JWT (15 min), opaque rotating refresh tokens (30 days, SHA-256 stored, reuse detection), SMTP password reset <- Flutter app and Flutter CMS (`lib/`) through `/api/v1`. Details: [AUTHENTICATION_BACKEND.md](AUTHENTICATION_BACKEND.md). Endpoint reference: [NYAYA_KURAL_API_DOCUMENTATION.md](NYAYA_KURAL_API_DOCUMENTATION.md).

## 2. Backend implementation and deployment

| Item | Status |
|---|---|
| Migrations 001 to 008 | Applied earlier; nothing applied in this phase |
| Auth, CMS admin, import, SMTP, bcrypt code | Implemented and **deployed to the running development backend** (restarted with `npm start`; PID replaced; `.env` not changed) |
| Health | `database: up` after restart |
| Public content endpoints | `/laws`, `/exams/kinds`, `/goals`, `/subjects`, `/cms/content` all 200; published content is PostgreSQL version 1 |
| Admin endpoints | Without a token: 401. Live, with disposable accounts: learner 403 on list and publish; promoted account reads the learner list (200); invalid document rejected 400; re-publishing the identical document answered `changed: false` and left `cms_content` at version 1 with 1 history row (live content was not altered) |
| bcrypt and Argon2id | Live: an account with a bcrypt hash logged in with its password, wrong password was refused, and the hash became Argon2id silently; Argon2id login worked afterwards |
| SMTP optional | Live: `POST /auth/forgot-password` answers 503 `EMAIL_NOT_CONFIGURED`, creates no reset row, sends nothing |

All live checks used disposable `nk-smoketest-*` accounts. Row counts of every user and auth table were 0 before and 0 after (`cms_content` 1 and `cms_content_history` 1, unchanged).

## 3. Supabase user audit and import: **PENDING (blocked on the project owner)**

* No export has been provided. The available access (publishable key) cannot read `auth.users`, `admins` or `learners`. **The number of real users, admins and learners is unknown**; it is not assumed to be zero.
* Ready: `scripts/import-supabase-users.js` (offline analysis, read-only dry run, guarded `--apply` with backup confirmation and rollback manifest) and `docs/SUPABASE_USER_IMPORT.md` with the exact read-only export query. Tested only on synthetic data (9 tests).
* Needed from the owner: run the export query in the Supabase SQL editor, save the JSON outside the repository, hand it over by a secure channel. Then: offline analysis, backup of `nyaya_v3`, dry run, your approval, apply, verification. Nothing was imported and no real user exists in the new database.

## 4. Email configuration: **PENDING (blocked on a provider and credentials)**

* SMTP through nodemailer is implemented and tested with a mocked transport (link, 30-minute expiry, single use, invalid token, provider failure, unknown address, HTML escaping). No real e-mail was sent.
* Recommendation: any provider with SMTP. Amazon SES, Resend, SendGrid, Mailgun and Brevo all work; pick the one your account already has. Cost and deliverability, not code, decide.
* Needed: provider account, a **verified sender domain** (SPF and DKIM records), `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`, `APP_BASE_URL` (the page that serves `/reset-password`). Put them in `backend/.env` yourself, or send them to me by a channel you trust and approve the write. Then one test mail to an address you own, with your approval.
* Until then password reset is honestly unavailable (503, shown to the user as "Password reset by email is not available yet").

## 5. Flutter integration (target: `D:\DWS\nyaya_backend_and_cms\lib`)

Done and verified by tests: register, sign-in, session restore after restart, secure refresh-token storage (platform secure storage; access token only in memory), rotation, shared refresh, expired-token retry, offline tolerance, sign-out with server revocation, account deletion (server first), password-reset screens, profile pull after sign-in. **Also verified with the real Dart client against the running backend** (register, `/me`, profile update, restart-restore, refresh after the clock jumped past expiry, admin refusal, public content, wrong password, sign-out, re-login, deletion): passed; the disposable account was removed.

The standalone copy `D:\DWS\nyaya-kural` was **not touched**. It is an older snapshot (7 Dec) without CMS or network code; please confirm whether it is also a deployment target before it is ported.

## 6. CMS integration

Sign-in through `/auth/login`; admin status decided by the backend (a learner is refused and signed out); content read and publish, learner list and removal through the admin APIs; the CMS returns to the login screen if its session ends. Verified by 4 widget tests, 27 client tests, the real-client run above (admin APIs refuse a learner) and the live admin checks in section 2. **Not verified live:** a full CMS publish of changed content and learner removal with an admin, because that would alter live content or data; both are covered by backend integration tests (`cms-admin`, `client-contract`).

## 7. Verification of API areas

| Area | Evidence |
|---|---|
| Registration, login, refresh, logout, deletion | Live (script and real Dart client) + 33 flow tests |
| Profile and settings, saved/read items, quizzes, exams, streak, rewards, achievements, leaderboard with **backend tokens** | `tests/backend-token-apis.test.js` (6 new tests); the earlier suites cover the same routes with Supabase-style tokens |
| Admin authorization | Live + tests (learner 403, forged admin claim 403, role read from the database) |
| Invalid, expired, tampered tokens | Tests on every protected route kind; live: forged Supabase-style token refused |
| Network failure | Client tests: sign-in, refresh, sign-out, guest creation; network errors never sign the user out |
| Password reset | Tests with a mocked SMTP transport; live: honest 503 without a provider |

A repeatable check for a running backend is `node scripts/verify-auth-cutover.js` (disposable account, removes itself, prints no secret).

## 8. Test results

* Backend `npm test`: **310 passed, 0 failed**.
* Flutter `flutter test`: **113 passed**. `flutter analyze lib test`: **no issues**.

## 9. Product decisions still needed (nothing was removed or invented)

1. **Google sign-in and phone OTP:** no provider exists. The buttons remain as before (they only mark the app signed in locally, without an account). Mobile numbers are refused at sign-in with an explanation. Decide: add a provider, or remove the buttons.
2. **Guest accounts:** every install that saves its profile creates one guest account (30 per hour per IP). Decide whether to keep guests, create them only after sign-up, or drop the learner registry.
3. **Quiz scoring and answer exposure:** the app scores locally, so `GET /cms/content` is public and includes correct answers (same as the Supabase table had). Server-scored `/quiz-sessions` and `/exam-attempts` hide answers but the app does not use them yet.
4. **Mobile reset links:** links open in a browser; opening inside the app needs Android intent filters and iOS associated domains for the `APP_BASE_URL` domain.
5. **Learner progress sync:** XP, streak and coins stay on the device; the CMS learner list shows server-owned values, which stay at zero until the app uses the server APIs. The old client-uploaded numbers are gone on purpose.

## 10. Supabase dependency inventory

| Where | What | Needed after cutover? |
|---|---|---|
| `lib/` (app and CMS) | **None.** Client, config and the embedded publishable key were removed | No |
| `backend/src/middleware/auth.js` | Legacy Supabase token verification, active while `AUTH_ALLOW_SUPABASE` is not `false` | Off at cutover; code can be deleted later |
| `backend/src/repositories/users.repository.js` | Legacy `public.admins` table check (a missing table counts as no admin) | No |
| `backend/src/repositories/supabase-content.repository.js`, `CONTENT_SOURCE=supabase` | Old content source; not selected (`CONTENT_SOURCE=postgres`) | No |
| `backend/.env`: `SUPABASE_URL`, `SUPABASE_KEY`, `SUPABASE_JWT_SECRET` | Used only by the legacy paths above | Can be removed after cutover |
| `backend/migrations/004` | Foreign key to `auth.users`; a no-op on this database | No |
| `supabase/schema.sql`, docs, tests | Historical files and tests of the legacy path | No |
| `tool/cms_server.dart` | Old local CMS dev server; unrelated to Supabase | No |
| Supabase project and data | Still exists and untouched | Keep until you decide |

## 11. Final cutover status: **NOT PERFORMED. Not yet eligible.**

Checklist (what must be true before setting the flag):

| Requirement | Status |
|---|---|
| User export obtained, migration accounted for | **NOT DONE** (blocked: owner export) |
| Admin accounts verified | **NOT DONE** (no admin exists in `nyaya_v3` yet; import or promote one) |
| SMTP tested, or reset limitation accepted | **NOT DONE** (you must either configure SMTP or accept in writing that password reset is unavailable) |
| App and CMS use backend authentication | Done in code and tests; **not released to users** |
| No required path depends on Supabase Auth | Done in `lib/`; backend keeps the legacy path only until the flag is off |
| PostgreSQL content active | Yes (`CONTENT_SOURCE=postgres`, version 1) |
| Protected endpoints work with backend tokens | Yes (live and tests) |
| All tests pass | Yes (310 and 113) |
| Rollback ready | Yes (section 12) |

**Prepared change (do not apply until you approve):** add the line `AUTH_ALLOW_SUPABASE=false` to `backend/.env`, restart the backend, then run:

```text
set SB_TEST_TOKEN=<a throwaway Supabase access token>      (optional, proves the rejection)
node scripts/verify-auth-cutover.js --expect-supabase off --supabase-token-env SB_TEST_TOKEN
```

Effect: every Supabase token gets `401 INVALID_TOKEN`; any app build still signing in with Supabase stops working; backend sessions continue. Send me "approved: set AUTH_ALLOW_SUPABASE=false" when the checklist is satisfied. **Recommended:** release the app and CMS builds first and wait until no one uses the old builds.

## 12. Rollback

1. Remove the `AUTH_ALLOW_SUPABASE=false` line (or set `true`) and restart the backend. Supabase tokens are accepted again at once; verify with `--expect-supabase on` and a throwaway token.
2. All backend sessions can be revoked with `update auth_refresh_tokens set revoked_at = now(), revoked_reason = 'admin' where revoked_at is null;`.
3. An import can be reversed with the manifest (see SUPABASE_USER_IMPORT.md).
4. Content: `CONTENT_SOURCE=mock` falls back to the bundled seed; earlier CMS versions are in `cms_content_history`.
5. Supabase data and project are never deleted or modified by any of this work.

## Files changed in this phase
`backend/tests/backend-token-apis.test.js` (new), `backend/scripts/verify-auth-cutover.js` (new), `backend/src/routes/me.routes.js` (one comment), this document (new). Earlier phases' files are listed in AUTHENTICATION_BACKEND.md. `backend/.env`, the database schema and all real data were not changed; no Git operation was run.
