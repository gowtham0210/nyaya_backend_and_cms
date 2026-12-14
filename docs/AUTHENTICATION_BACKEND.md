# Backend-owned authentication (PostgreSQL)

Status (2026-12-11): implemented and tested end to end. **Live since step 2:** the backend issues its own tokens (`JWT_SECRET` set, smoke-tested). **Not done:** user import, a real e-mail provider, client release, and switching Supabase verification off (`AUTH_ALLOW_SUPABASE` is still `true`, which is the default).

Base path `/api/v1/auth`; endpoint-by-endpoint reference: [NYAYA_KURAL_API_DOCUMENTATION.md](NYAYA_KURAL_API_DOCUMENTATION.md) ("Module: Authentication" and "Module: CMS administration"). User import: [SUPABASE_USER_IMPORT.md](SUPABASE_USER_IMPORT.md). Tables: migrations 007 and 008 (no new migration was needed).

## Architecture

* **Passwords:** Argon2id (Node built-in; m=19456 KiB, t=2, p=1). bcrypt hashes imported from Supabase verify (cost 4 to 14) and are replaced by Argon2id at the next successful login. New hashes are never bcrypt.
* **Access token:** HS256 JWT, 15 minutes; claims `sub, role, is_anonymous, sid, jti, iss, aud, iat, exp`. The role in the token is never trusted: admin checks read `auth_accounts.role`. A token whose profile no longer exists is refused and never recreates it.
* **Refresh token:** 32 random bytes; only the SHA-256 is stored. Each use rotates it inside a transaction (`FOR UPDATE`). A retired token shown again within 10 s is a client retry (`REFRESH_TOKEN_ROTATED`, session kept); after that it means theft and the whole session family is revoked.
* **Lockout and limits:** 5 failures lock the account 15 minutes (atomic in SQL; an expired lock restarts the count). Public routes are rate limited per IP (login and forgot-password also per e-mail), in memory per process.
* **Reset:** random token, hash stored, 30 minutes, single use (atomic redeem), a newer request supersedes the older, success revokes every session and clears a lockout. Requests answer the same for known and unknown addresses.
* **Coexistence:** the middleware verifies backend tokens locally and sends any other token to the legacy Supabase verifier while `AUTH_ALLOW_SUPABASE` is true. Content endpoints need no authentication.
* **CMS:** the CMS reaches PostgreSQL only through `GET /cms/content` (public), `PUT /admin/cms/content`, `GET /admin/learners`, `DELETE /admin/learners/:id` (admin). Publishing is validated, versioned in `cms_content_history` with the editor's e-mail, and makes the public content APIs show the change immediately.

## Part B: e-mail provider (password reset)

`MAIL_TRANSPORT=smtp` sends through **nodemailer** over SMTP, so any provider that offers SMTP works (Amazon SES, SendGrid, Resend, Mailgun, Brevo, a company mail server). SMTP was chosen because it needs no vendor SDK and no vendor decision in code. In production the connection must use TLS (implicit on 465, or STARTTLS on 587): a login or reset link is never sent in clear text.

| Variable | Meaning |
|---|---|
| `MAIL_TRANSPORT` | `smtp` (real), `none` (default: reset answers 503 `EMAIL_NOT_CONFIGURED`), `console` (development only; prints the link; refused in production) |
| `SMTP_HOST`, `SMTP_PORT` (587), `SMTP_SECURE` (`true` for port 465) | provider connection |
| `SMTP_USER`, `SMTP_PASSWORD` | provider login. Set only in the server's `.env`; never committed, never logged |
| `MAIL_FROM` | sender, for example `Nyaya Kural <no-reply@yourdomain>`. The domain must be verified with the provider (SPF, DKIM) or messages land in spam |
| `APP_BASE_URL` | where the reset page lives. The link is `APP_BASE_URL/reset-password?token=...` |

Tested with a mocked transport only (token expiry, single use, invalid token, provider failure, unknown address, HTML escaping). **No real e-mail has been sent and none will be without approval and configuration.**

## Part C: Flutter and CMS

Integration target: **`D:\DWS\nyaya_backend_and_cms\lib`**. It is a strict superset of, and newer than (10 Dec against 7 Dec), the standalone copy `D:\DWS\nyaya-kural`, which has no CMS and no network code. The standalone copy was **not modified**; the same changes can be ported (the new files plus the edits listed below) if it becomes the release line.

New: `lib/data/remote/api_config.dart` (`--dart-define=API_BASE_URL`, default `http://localhost:5000/api/v1`; Android emulator: `http://10.0.2.2:5000/api/v1`), `token_store.dart` (secure storage), `backend_auth.dart` (session, refresh, sign-in, register, guest, upgrade, reset, delete). Rewritten: `cms_remote.dart`. Removed: `supabase_auth.dart`, `supabase_config.dart` (no references remain; the publishable key is gone from the app). Edited: `main.dart`, `main_cms.dart`, `cms/cms_login.dart`, `cms/cms_more_screens.dart` (one message), `features/auth/auth_screens.dart`, `features/profile/profile_screens.dart`, `app/router.dart`, `pubspec.yaml` (adds `flutter_secure_storage`).

* **Storage:** the refresh token is in platform secure storage; the access token only in memory. On start-up the saved session is restored and the first request refreshes the access token. The old `sb_session_v1` Supabase session is deleted from preferences.
* **Refresh:** one shared refresh for simultaneous callers (the server rotates tokens); an invalid, reused or expired refresh signs out; a network error or 5xx never does; a request that meets `TOKEN_EXPIRED` refreshes once and retries.
* **Screens (layout unchanged):** sign-in (email), create account (email; a guest account created earlier is upgraded so nothing is lost; password minimum is now 8, the backend policy), forgot password, reset password (opened from the e-mail link), sign-out (also revokes on the server), delete account (deletes on the server first, keeps everything if that fails). After sign-in the local profile is filled from the account.
* **CMS:** sign-in uses `/auth/login`; whether the account is an admin is decided by the backend (a learner is refused by `GET /admin/learners` and signed out). Publish, fetch and the learner list go through the admin APIs; the CMS returns to the login screen if its session ends.
* **Learner registry:** the app sends only the learner's own profile (`PATCH /me`). It creates a guest account on first use, replacing the former anonymous Supabase sign-in.

**Known gaps (not hidden):**
1. Phone-number sign-in/OTP and "Continue with Google" are untouched placeholders: the backend has no provider for them. Mobile numbers are refused at sign-in with an explanation.
2. The CMS learner list now shows **server-owned** progress. The app still keeps quiz, XP and streak state on the device and does not call the server quiz APIs, so those columns stay at zero until it does. The former client-uploaded numbers are intentionally gone.
3. Reset links open in a browser. Opening them inside the mobile app needs platform deep-link configuration (Android intent filter, iOS associated domains), which is outside this change.
4. `GET /cms/content` is public and includes quiz answers (the app scores locally). See the API document, section 5.
5. Web builds need the web origin in `CORS_ORIGINS`.
6. Every install that saves a profile creates one guest account (limit 30 per hour per IP; many users behind one NAT can hit it).

## Tests

* Backend `npm test`: **304 pass** (auth crypto/flow/reset/rate limits, SMTP mailer and bcrypt, CMS admin, user import, client contract), on in-memory PostgreSQL with the real migrations. No live system is touched.
* Flutter `flutter test`: auth client lifecycle (27), sign-in/sign-up/forgot/reset screens (9), CMS login (4), plus the existing suite; `flutter analyze lib test` is clean.

## Remaining blockers and owner actions

| # | Item | Owner |
|---|---|---|
| 1 | Supabase export (see SUPABASE_USER_IMPORT.md); until then the number of real users is unknown | Supabase project owner |
| 2 | Choose an SMTP provider, verify the sender domain, supply `SMTP_*`, `MAIL_FROM`, `APP_BASE_URL` | You / provider account owner |
| 3 | Decide: phone OTP and Google sign-in (provider needed) or remove those buttons | Product |
| 4 | Decide whether the app moves quiz play to the server APIs (needed for real progress in the CMS list, and for hiding answers) | Product / Flutter developer |
| 5 | Set `API_BASE_URL` for release builds; add web origins to `CORS_ORIGINS`; deep-link configuration for reset links on mobile | Release owner |
| 6 | Promote at least one admin (`update auth_accounts set role='admin' where email=...`) or import the Supabase admins | DB owner |
| 7 | Per-process rate limiter: put a proxy-level limiter in front if more than one instance runs | Ops |

## Final cutover (each step needs your approval; nothing below has been run)

1. Receive the Supabase export. Run the import offline analysis; review skipped users and duplicates.
2. Back up `nyaya_v3`. Dry-run the import. Apply with a manifest. Verify counts and one test sign-in.
3. Configure SMTP in `backend/.env`, restart, and send one reset e-mail to an address you control.
4. Set `CORS_ORIGINS`, release the app and CMS built with `API_BASE_URL` pointing at the backend.
5. Verify on the release: register, sign in, refresh after 15 minutes, sign out, password reset by e-mail, CMS admin sign-in and publish, learner list, content endpoints still served from PostgreSQL.
6. Watch for Supabase-token traffic to stop (it appears as legacy-verifier requests). Then set `AUTH_ALLOW_SUPABASE=false` in `.env` and restart. Effect: every old Supabase token gets `401 INVALID_TOKEN`, so any app build that still signs in with Supabase stops working; all backend sessions continue.
7. Only then decide about retiring the Supabase project. It is never deleted or dropped by this work.

## Rollback

* Step 6: remove `AUTH_ALLOW_SUPABASE=false` (or set `true`) and restart: Supabase tokens are accepted again at once. Backend sessions are unaffected.
* Whole auth: revoke every backend session with `update auth_refresh_tokens set revoked_at = now(), revoked_reason = 'admin' where revoked_at is null;`.
* Import: delete the manifest's ids (see SUPABASE_USER_IMPORT.md).
* Content: unchanged by auth. `CONTENT_SOURCE=mock` still falls back to the bundled seed; CMS history in `cms_content_history` allows restoring an earlier version by publishing it again.
* Clients: the previous app build keeps working only while `AUTH_ALLOW_SUPABASE` is true.
