# Bruno API testing guide

An independent test collection for the Nyaya Kural Express backend. It needs neither the React CMS nor the Flutter app. It lives in [`backend/bruno/`](../backend/bruno/) and covers all 109 registered operations (see [BACKEND_API_INVENTORY.md](BACKEND_API_INVENTORY.md) and [openapi.yaml](openapi.yaml)) plus negative checks. Results of the last run: [BRUNO_API_TEST_RESULTS.md](BRUNO_API_TEST_RESULTS.md).

## 1. Open the collection

**Bruno desktop:** Collection → Open Collection → choose the folder `backend/bruno`. Pick the **Local** environment (top right).

**Bruno CLI:** `npm install -g @usebruno/cli`, then run from `backend/bruno`.

Folders run in this order (each depends on the earlier ones, so run the whole collection rather than single folders when you can):

| Folder | Content |
|---|---|
| 01 Authentication | register, login, guest, refresh, logout, logout-all, change/forgot/reset password, upgrade, token failures |
| 02 Learner Profile | profile, settings, library, deactivate / reactivate / delete (throw-away account C) |
| 03 CMS Content | public and admin content, publish, history, restore |
| 04 CMS Admin | learner administration (throw-away account D) |
| 05 Daily Tips, 06 Legal Updates | public tips, feed, judgments, case stories, maxims, rights packs |
| 07 Mock Tests and Questions | exams, attempts, quiz sessions |
| 08 Streaks and Rewards | streak, rewards, achievements |
| 09 Leagues and Leaderboards | leaderboards, seasons, tiers, admin season trigger |
| 10 Battles | two-player battles |
| 11 Other Backend APIs | health, laws, search, goals, subjects, chapters, lessons, flashcards, old-new |

## 2. Environment (`environments/Local.bru`)

| Variable | Meaning | Default |
|---|---|---|
| `baseUrl` | API root | `http://localhost:5000/api/v1` |
| `accessToken`, `refreshToken` | set by the Register / Login / Refresh requests (runtime only, never saved) | empty |
| `adminEmail` | admin account for the 03/04 admin requests | empty |
| `adminPassword` | secret variable for the admin account | empty |
| `allowDestructive` | `true` enables the requests that really change shared-looking data (a changed CMS publish + restore, season close) | `false` |

Nothing secret is stored in the collection. Learner accounts are created per run with random e-mails (`bru-<runId>-a@example.test`) and random passwords generated in a script. Without `adminEmail`/`adminPassword` the 34 admin-dependent requests are **skipped**, not failed.

Set secrets in the Bruno UI (environment → `adminPassword` is a secret variable) or on the CLI with `--env-var`.

## 3. Start the backend independently

**Safest: an isolated in-memory backend (recommended).** No database, no secrets, nothing is saved. Rate limits are lifted so you can re-run freely.

```
cd backend
node scripts/isolated-dev-server.js 5057
```

It prints the API URL and a random admin e-mail and password once. Use them as `adminEmail` / `adminPassword`. Stop it with Ctrl+C.

**Your own local PostgreSQL:** configure `backend/.env` yourself (`DB_*` or `DATABASE_URL`, `JWT_SECRET`), run `npm run migrate` against the **local** database only, then `npm start` (port 5000). Create an admin with `UPDATE auth_accounts SET role='admin' WHERE email=...` on that local database. The shared development database should not be used for a full run: it holds real data and the auth endpoints are rate limited (register 10 per hour and login 20 per 15 minutes per IP, so a full run uses most of the budget).

## 4. Run requests

**One request:** open it in Bruno and press Send. Each request has an Assert tab (status) and a Tests tab (envelope, error code, required fields). The Docs tab says what it covers.

**Whole collection (CLI):**

```
cd backend/bruno
# public + learner requests only
bru run --env Local --env-var baseUrl=http://127.0.0.1:5057/api/v1

# with the admin requests (read-only and no-op CMS checks)
bru run --env Local --env-var baseUrl=http://127.0.0.1:5057/api/v1 \
  --env-var adminEmail=<admin e-mail> --env-var adminPassword=<admin password>

# everything, including the gated changes (isolated or local database only)
bru run --env Local --env-var baseUrl=... --env-var adminEmail=... --env-var adminPassword=... --env-var allowDestructive=true
```

`-r` runs sub-folders; add `--reporter-json out.json` for a machine-readable report.

## 5. Authentication and tokens

1. **Register learner A** creates an account and stores `accessToken` and `refreshToken` in the environment (runtime variables).
2. Requests marked "user" send `Authorization: Bearer {{accessToken}}`. Admin requests use `{{adminToken}}` set by **Admin login**; the second learner, guest and throw-away accounts use `{{tokenB}}`, `{{guestToken}}`, `{{tokenC}}`, `{{tokenD}}`.
3. Access tokens live 15 minutes. **Refresh token** rotates the pair and updates both variables. If a long manual session returns `401 TOKEN_EXPIRED`, send Refresh or Login learner A again.
4. Logout, logout-all, a password change and account deactivation end the session at once: the old access token then returns `401 SESSION_REVOKED`. The Authentication folder checks this.
5. The collection ends the Authentication folder with a fresh login so later folders always have a valid session.

## 6. Safety rules built into the collection

- Accounts are created per run and use `example.test` addresses. Deactivate / reactivate / delete / admin removal only target accounts the run created (C and D).
- CMS checks publish the unchanged document (`changed:false`), so no content version is created. A real publish and a restore exist but run only with `allowDestructive=true`.
- `POST /admin/league/seasons/close-due` runs only with `allowDestructive=true`.
- Quiz answers are never exposed before answering; tests assert the question payloads contain no `answer`, `correctIndex` or `explanation`.

## 7. Keeping it current

The `.bru` files are plain text; edit them by hand. When a route is added or changed, `backend/tests/openapi-routes.test.js` fails until `openapi.yaml` is updated; then add or adjust the matching `.bru` request (it should send the documented request and assert the documented status).

## 8. Not covered

- **Expired access token (`TOKEN_EXPIRED`)**: needs a token signed with the server's secret; the collection cannot create one without that secret. Covered by the automated Node tests instead.
- **Real e-mail delivery** (forgot-password happy path, reset with a real token): needs SMTP. The collection accepts `503 EMAIL_NOT_CONFIGURED` or `202`.
- **Time-dependent paths** (season close with finished seasons, battle timeouts, exam timeouts): covered by the Node tests with a controllable clock, not by Bruno.

## 9. Folder 12: individual CMS content APIs (Phase 9, B2)

`12-cms-content-items` has 66 requests for the per-item admin APIs (`/admin/cms/questions`, `flashcards`, `tips`, `old-new`, `acts` and sections, `feed`, `judgments`, `exams`, `daily-quizzes`, `settings/featured-judgment`, `audit`).

- Four requests check authorisation (no token, learner token) and are always run.
- Read-only requests (list, filter, search, pagination, 404) run with an admin token.
- Requests marked **(D)** create, change or delete content. They run only with `allowDestructive=true`, only on an isolated or local database, use ids `bru-<runId>-...` and remove everything again in the cleanup requests at the end. They cover create, replace, patch, `If-Match` and stale `If-Match` (409), validation errors, usage lookup, delete protection (`409 REFERENCED`, `?force=detach`), bulk, featured judgment, the whole-document API still returning the new items, the public document never carrying answer fields, and the audit trail.
- Run it alone: `bru run 12-cms-content-items --env Local --env-var adminEmail=... --env-var adminPassword=... --env-var allowDestructive=true` (the folder needs the admin token set by `01-authentication`, so run `01-authentication` first, or run the whole collection).
- `environments/Local.bru` still contains no credentials or tokens.
