# Nyaya Kural: Phase 1 security audit (reverse engineering and API)

Date: 2026-12-15. Branch `feature/nyaya-kural-backend`. Authorized, read-only, static audit. Nothing was modified, executed against any service, written to a database, committed or pushed. No secret value appears in this report (names and locations only).

**Evidence labels.** "Verified (code)" = I read the code or configuration that does this. No finding below was exploited or dynamically tested, so none is "Verified (exploited)". Anything that needs a running test is listed as a recommended controlled test.

## 1. Executive summary

* No CRITICAL or HIGH finding was identified by static review.
* No secret, key, password, token or connection string with a real value was found in tracked files or in the Flutter sources. The Flutter app carries only the public API address.
* The important server-side controls are in the right place: quiz and exam answers are graded by the server and shown only after answering, the public content document has the answers removed, admin rights are read from the database (not from a token claim), passwords use Argon2id, refresh tokens rotate with reuse detection, and SQL is parameterized.
* 3 MEDIUM, 6 LOW and 5 INFORMATIONAL items. The most relevant: the Android release build is signed with the debug key, the legacy Supabase token path is accepted by default, and only the `/auth/*` routes are rate limited.
* No release APK was available, so what an attacker sees inside a built APK was inferred from source and build configuration, not by unpacking one.

## 2. Flutter APK security findings

| Area | Result | Evidence |
|---|---|---|
| Hard-coded secrets / keys / DB credentials | None found | grep of `lib/`, `android/`, `ios/`, `pubspec.yaml` for key/JWT/private-key/DSN patterns; only `API_BASE_URL` (public) is read, `lib/data/remote/api_config.dart:6` |
| Token storage | Good | refresh token in `flutter_secure_storage` (`lib/data/remote/token_store.dart`), access token memory only (`backend_auth.dart` `_Session.accessToken`, "never written to disk") |
| SharedPreferences | Public content cache and an owner id only (`cms_content_source.dart`, `_kOwner`). No tokens or passwords | see F10 |
| Local databases | None used (no sqlite/hive/isar/drift in `pubspec.yaml`) | |
| Debug logs | One `debugPrint`, guarded by `kDebugMode` (`lib/core/audio/sfx.dart:54`) | no other `print` in `lib/` outside the CMS screens |
| TLS / certificate handling | No custom `badCertificateCallback`, `HttpOverrides` or `SecurityContext`; default validation. No certificate pinning | no `networkSecurityConfig`; iOS has no ATS exception |
| Release build configuration | Weak | F1, F5, F6 |
| Business logic on the client | Scoring and answer checking are server-side (`quiz_server.dart` comments, `backend/src/services/exam.service.js:273`) | F4 is the exception (built-in demo bank) |
| API responses exposing unnecessary data | Public content has answers removed (`cms.service.js` `stripAnswers`); admin copy keeps them | tests exist (`backend/tests/*` for answer stripping) |

## 3. Reverse-engineering exposure (what an attacker learns from the APK)

Inferred from source; no APK was unpacked.

* **Endpoints and request shapes:** every path and body used by the app is readable from the Dart snapshot or from traffic. This is normal for a public API and is acceptable only because authorization is server-side (see section 4).
* **Embedded configuration:** the API base URL only (public). A release built without `--dart-define=API_BASE_URL` falls back to `http://localhost:5000/api/v1` (F6).
* **Built-in content:** the bundled demo question bank contains the correct answers and explanations (`lib/data/mock/mock_questions.dart`, field `answer`), so those answers are extractable (F4).
* **Dart snapshot and symbols:** no `--obfuscate` / `--split-debug-info` anywhere in the repo's build files or docs, and no R8/ProGuard rules file (F5). Obfuscation would only slow analysis; it is not a security control.
* **Cached user information on the device:** the content cache and an owner id in SharedPreferences. No credentials.
* **Admin UI in the same codebase:** `lib/main_cms.dart` and `lib/cms/*` are a separate entry point. `lib/main.dart` and `lib/app/router.dart` do not import `cms/`, so a normal build should not ship it. Not verified against a built APK.

## 4. API communication findings

* **Authentication:** backend-issued HS256 access token (15 min by default), opaque refresh token (30 days), rotation on every refresh, reuse detection, session revocation on logout, password change and deactivation (`middleware/auth.js`, `auth/tokens.js`). Verified (code).
* **Authorization:** role is read from `auth_accounts.role` (or the legacy `admins` table), never from the token (`middleware/auth.js` `requireRole`, `users.repository.js` `isAdmin`). Quiz sessions are looked up by `id AND user_id` (`quiz.repository.js:27`), so changing an id in a request does not give another user's session. Object-level checks for exams, battles, library and leagues were not individually reviewed (see limitations).
* **Rate limiting:** F3.
* **Error leakage:** F8.
* **Sensitive response fields:** the learner content API has no answers; `GET /exams/:id` and the exam session serve no answers while the exam runs (`exam.service.js:178`). Answers come back only from the submit step.

## 5. Backend security findings

* Password hashing: Argon2id (Node `crypto.argon2`), constant-time compare; imported bcrypt hashes are upgraded on login (`auth/password.js`). Good.
* Token secret: `JWT_SECRET` must be at least 32 characters or auth answers 503 (`auth/tokens.js:12-13`). The check runs when a token is signed or verified, not at start-up (not verified whether start-up also refuses).
* Input validation: zod validators on routes; bulk and item APIs have their own shape checks.
* SQL: values are bound parameters. Where SQL text is built with `${...}` the interpolated parts are table/column names from code constants, or `limit`/`offset` that come from zod-validated integers (static review of `grep` hits in `repositories/*`; not fuzzed).
* Helmet and a CORS allow-list are enabled (`app.js`). Requests without an `Origin` header (non-browser) are allowed, as intended.
* Public routes (no token): content (`/laws`, `/subjects`, `/chapters`, `/lessons`, `/flashcards`, `/old-new`, `/tips`, `/feed`, `/judgments`, `/exams`, `/search`, `/achievements`, `/cms/content`), `/health`, and the `/auth/*` entry points. Everything under `/me`, quiz, arena and `/admin/*` requires a token; `/admin/*` additionally requires the admin role.

## 6. Findings

| # | Severity | Finding | Where | Verified |
|---|---|---|---|---|
| F1 | MEDIUM | Android release build is signed with the debug key | `android/app/build.gradle.kts:36` | Verified (code) |
| F2 | MEDIUM | Legacy Supabase tokens accepted by default (`AUTH_ALLOW_SUPABASE` is on unless set to `false`) and they auto-create a profile | `config/env.js:29`, `middleware/auth.js`, `users.repository.js` `ensureUser` | Verified (code); exploitability depends on the Supabase verification setting, not tested |
| F3 | MEDIUM | Rate limiting only on `/auth/*`, in memory, per process | `routes/auth.routes.js`, `auth/rate-limit.js`; no `rateLimit(` anywhere else | Verified (code) |
| F4 | LOW | Demo question bank with correct answers is bundled in the app | `lib/data/mock/mock_questions.dart` | Verified (code); extraction from an APK not performed |
| F5 | LOW | No obfuscation or symbol stripping configured for release | repo build files | Verified (absence in config) |
| F6 | LOW | Default API URL is `http://localhost:5000`; release manifest has no INTERNET permission (only debug/profile manifests) | `api_config.dart:6`, `android/app/src/main/AndroidManifest.xml` | Verified (code); a release build was not made |
| F7 | LOW | CMS web stores access and refresh tokens in `localStorage` | `cms-web/src/api.ts:22,57` | Verified (code) |
| F8 | LOW | 5xx responses include the internal error message unless `NODE_ENV=production`; `.env.example` and the default are `development` | `middleware/errorHandler.js`, `config/env.js:8`, `.env.example:2` | Verified (code) |
| F9 | LOW | Public `/health` discloses version, uptime, DB state, migration and table names | `services/health.service.js` | Verified (code) |
| F10 | INFO | Android `allowBackup` not set (defaults to true): app data may be included in device backups. The data there is a content cache and an owner id | `AndroidManifest.xml` | Verified (code) |
| F11 | INFO | On Flutter web the "secure" storage is WebCrypto over `localStorage` | `token_store.dart` comment | Verified (code) |
| F12 | INFO | `/auth/guest` creates anonymous accounts (30/hour/IP, in memory); can be used to create many accounts | `auth.routes.js:13` | Verified (code) |
| F13 | INFO | New Excel upload (`/admin/cms/*/bulk-file`) parses an uploaded workbook in memory (5 MB limit, admin only, `xlsx` 0.20.3) | `routes/cms-items.routes.js`, `services/bulk-excel.service.js` | Verified (code); a malformed-workbook test was not run |
| F14 | INFO | Password policy is length only (8 to 128) | `config/env.js:43` | Verified (code) |

### Finding details

**F1 (MEDIUM). Debug-signed release.** `release { signingConfig = signingConfigs.getByName("debug") }`. The debug keystore is the SDK's well-known one, so anyone can sign a modified APK with the same identity; it also cannot be published to Play. Risk: tampered re-packaged app, no remote exploit. Fix: a private release keystore via `key.properties` (already git-ignored), and Play App Signing. Not exploited.

**F2 (MEDIUM). Supabase tokens.** The middleware accepts a token whose issuer is not the backend's when `AUTH_ALLOW_SUPABASE !== 'false'`, verifies it against the Supabase JWT secret or JWKS, then creates a profile for the `sub`. If those settings are present, whoever holds a valid Supabase-issued token (or the Supabase JWT secret) can act as that user id; admin rights still come from the database, so privilege escalation needs a matching admin row. At risk: user identity, not admin. Fix: set `AUTH_ALLOW_SUPABASE=false` once migration is complete and remove the Supabase JWT secret from the server. Not tested.

**F3 (MEDIUM). Rate limiting.** Content, quiz, exam, arena, library and all `/admin` routes have no per-client limit; the limiter that exists is per process memory (resets on restart, not shared across instances). Risk: scraping of public content, brute-force of authenticated actions, resource exhaustion (including the 5 MB Excel upload and 5 MB content document). Login has a per-email key as well as per-IP. Fix: a gateway/proxy limit plus a global limiter and tighter limits for `/admin/*`. Recommended controlled test: a small burst against a local instance (not production).

**F4 (LOW). Bundled answers.** Built-in demo questions carry `answer` and `explanation` in source, so they are compiled into the app. Only the demo set is exposed, but ids such as `coi-1` also exist in the server seed, so those particular answers are public. Fix: remove answers from the bundled bank (grade through the server as the app already does), or ship only questions that are fine to disclose.

**F5/F6.** Fix: build releases with `--obfuscate --split-debug-info=<dir>` (store the symbols privately), enable R8 shrinking, always pass `--dart-define=API_BASE_URL=https://...`, add `<uses-permission android:name="android.permission.INTERNET"/>` to the main manifest, and consider setting `android:allowBackup="false"` and a network security config that forbids cleartext.

**F7.** An XSS bug in the CMS would let a script read the admin refresh token (30 days). Fix: strict CSP, no inline scripts, shorter admin refresh lifetime, or an httpOnly cookie.

**F8.** If `NODE_ENV` is not set in production, 5xx responses can reveal internal messages. Fix: refuse to start in a non-development deployment without `NODE_ENV=production`, or always send a generic 5xx message.

## 7. Exposed-secret inventory (names and locations only; no values)

| Name | Location | Status |
|---|---|---|
| `DB_PASSWORD`, `DB_USER`, `DB_HOST`, `DB_NAME`, `DATABASE_URL` | `backend/.env` (local, ignored by git); names listed in `backend/.env.example` | no value in tracked files |
| `JWT_SECRET` | `backend/.env`; name in `.env.example` | no value in tracked files |
| `SUPABASE_JWT_SECRET`, `SUPABASE_KEY`, `SUPABASE_URL` | `backend/.env`; names in `.env.example` | no value in tracked files; see F2 |
| `SMTP_*` credentials | read in `backend/src/config/env.js` | no value in tracked files |
| Placeholder connection strings with fake credentials | `backend/.env.example` (comment), `backend/tests/db-env.test.js` | test fixtures, not real |
| `API_BASE_URL` | Flutter `--dart-define` | public by design |
| `VITE_API_BASE_URL` | `cms-web` build variable | public by design |
| Android keystore / `key.properties` | none present; ignored by `.gitignore` (`*.jks`, `*.keystore`, `key.properties`) | the release uses the debug key (F1) |
| Browser storage key `nk_cms_session_v1` | CMS web `localStorage` | holds tokens at runtime (F7) |

Scope of the secret search: files tracked by git at this commit (patterns for JWT-like strings, private-key headers, service-role markers and URLs with embedded passwords). Git history was not searched.

## 8. Severity table

| Severity | Count | IDs |
|---|---|---|
| CRITICAL | 0 | |
| HIGH | 0 | |
| MEDIUM | 3 | F1, F2, F3 |
| LOW | 6 | F4, F5, F6, F7, F8, F9 |
| INFORMATIONAL | 5 | F10, F11, F12, F13, F14 |

## 9. Recommendations (in order)

1. Create a private release keystore and sign releases with it (F1).
2. Decide the Supabase cut-over; set `AUTH_ALLOW_SUPABASE=false` and remove the Supabase verification secret from the server when done (F2).
3. Add a shared or proxy-level rate limit covering every route, with stricter limits on `/admin/*` and uploads (F3).
4. Remove answers from the bundled demo questions (F4).
5. Release build hardening: obfuscation, symbols stored privately, INTERNET permission, required `API_BASE_URL`, backups off, cleartext forbidden (F5, F6, F10).
6. Production start-up checks: `NODE_ENV=production`, `JWT_SECRET` length at boot (F8).
7. CMS web: CSP and a shorter admin session (F7). Trim `/health` for public callers (F9).

## 10. Tests performed and not performed

**Performed (static / read-only):** source and configuration review of `lib/`, `android/`, `ios/`, `pubspec.yaml`, `backend/src` (app, middleware, auth, config, routes, health, error handling, repositories SQL patterns), `cms-web/src/api.ts`; pattern search for secrets in tracked files; check that `.env` is untracked and ignored; check for APK files in the repository (none found).

**Not performed:** unpacking or decompiling an APK/IPA; traffic interception; any request to a running service; brute-force, rate-limit or fuzz tests; SQL-injection probing; token tampering; JWT algorithm/claim tests; Supabase-token acceptance test; object-level authorization tests across users; upload tests with malformed or oversized workbooks; git-history secret scan.

**Recommended controlled tests (local isolated backend only):** (a) forged/tampered/expired/`alg=none` tokens against `/me` and `/admin`; (b) user A requesting user B's quiz session, exam attempt, battle and library ids; (c) a request burst per route group to confirm F3; (d) a foreign-issuer token with `AUTH_ALLOW_SUPABASE` on and off (F2); (e) malformed and zip-bomb `.xlsx` against the bulk-file endpoint (F13); (f) unpack a release APK built the planned way and search it for strings, URLs and answer data (F4, F5).

## 11. Limitations

* No APK or IPA was available; section 3 is inferred from source.
* Object-level authorization was verified for quiz sessions only; exams, arena, league, library and learner-management controllers were not read line by line.
* The Flutter source in this repository was audited; the separate project `D:\DWS\nyaya-kural` was not touched.
* The audit reads the working tree (including the uncommitted bulk-upload code); git history, deployed infrastructure, reverse proxy, TLS configuration and the real `.env` values were out of scope.

## 12. Overall assessment

**GO** for proceeding to controlled security testing, limited to a local isolated backend and a locally built release APK (never production or the shared database). No CRITICAL or HIGH issue was found statically; fix F1 to F3 before any public release.
