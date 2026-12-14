# Phase 2 – Backend Deployment Compatibility Audit

Read-only audit of the repository, this machine's running processes and the documentation. **The shared database was not contacted** (no query, no health call to the running backend), nothing was applied, deployed, committed or changed, `.env` was read only for variable names and non-secret values (secrets masked, never printed).

## Recommendation: **NO-GO for migration approval today; GO for deployment preparation**
The new backend is compatible with 009+010 (and only with them), but the audit found that the cut-over cannot be made safe by deployment tooling because none exists: every backend is a developer-run process. Prepare (items in section 8), then request approval. Details below.

## 1. Deployment configurations and hosting targets found
| Item | Finding |
|---|---|
| Dockerfile, compose, CI/CD (`.github`), Procfile, PM2/systemd files, cloud/hosting config (Render, Railway, Vercel, Netlify, Fly, etc.) | **None in the repository** |
| Documentation of hosting/production | **None.** Docs mention "production" only as a future task (e.g. check integrity "on a copy of production data") |
| Backend start commands | `npm start` (`node src/server.js`) and `npm run dev` (`node --watch src/server.js`); port from `PORT`, default 5000; binds all interfaces |
| Remote | `origin` = GitHub repo `gowtham0210/nyaya_backend_and_cms`; branches `main` and `feature/nyaya-kural-backend` (remote branch is at the old commit; my work is uncommitted) |
| Hosting access | **Unavailable / not documented.** I cannot say any hosted backend exists. |

## 2. What could connect to `nyaya_v3`
The only database path in the repo is a **developer SSH tunnel**: `DB_HOST=127.0.0.1`, `DB_PORT=5434`, database `nyaya_v3`, `DB_SSL=false`; this machine's tunnel forwards 127.0.0.1:5434 to the shared server's PostgreSQL on a private address through an SSH jump host (key-based user for tunnelling). Anyone with the tunnel key and a DB login can connect. Possible clients:

| # | Client | Evidence | Status |
|---|---|---|---|
| A | **Backend dev server on this machine** (`npm run dev` → `node --watch src/server.js`, started 14:56, restarted 17:30 on file change, port 5000) | running process list | **Live right now, running the working-tree (new) code against the not-yet-migrated database.** `--watch` restarts it on every edit. |
| B | Other developers' backends (any checkout of `main`, `feature/nyaya-kural-backend` or older) | shared tunnel, shared remote repo, `.env.example` says "shared dev role allows 10 connections" | **Unknown**; cannot be seen without querying `pg_stat_activity` (read-only query, not run per your rule) |
| C | Scripts run by any developer: `migrate`, `seed:content`, `backfill:cms`, `export:cms`, `import:supabase-users`, `check:integrity` | `package.json` | on demand |
| D | pgAdmin4 (running here) and any other SQL client | process list | manual |
| E | Flutter app and React CMS | They do **not** talk to the DB; they call the backend (`API_BASE_URL` / `VITE_API_BASE_URL`, default `http://localhost:5000/api/v1`). React CMS dev server runs here on 8100. | Depend on whichever backend answers on that URL |
| F | Legacy Supabase project (`CONTENT_SOURCE=supabase`, `SUPABASE_*`) | `.env.example` | Separate system, **not** `nyaya_v3`; not affected by the migration |

## 3. Expected database role per backend
- This machine: login `<personal login role>`, which switches to **`nyaya_v3_dev`** (verified in Phase 1/2 gates). `nyaya_v3_dev` owns the database and all tables, so it passes RLS (no policies exist).
- Other developers: **not documented**. The per-person login naming (`v3_<name>`) and the `migrate.js` guard suggest every developer's session also lands on `nyaya_v3_dev`, but this is an inference. Any client that connects as a role that is neither the owner nor `BYPASSRLS` would already see 0 rows today.
- Required for the migration: `nyaya_v3_dev` (checked: `CREATE` on `public`, owner). The application needs no extra grants if it keeps using that role.

## 4. Does the working-tree backend support 009 and 010?
**Yes, and only both together.**
- Evidence: 428/428 backend tests on in-memory PostgreSQL with migrations 001–010; Bruno 338/338 requests on a migrated database; real-data rehearsal on PostgreSQL 19 from the production backup (Phase 2 rehearsal: 009+010 applied, `check:integrity` all pass, Bruno 234/234 non-destructive on the new server); React CMS 28/28.
- It **requires** the new schema: sign-in/refresh use `auth_sessions` (010), learner flows use the new `*_questions`/`*_tiers` tables, CMS item APIs use the 009 tables. On a database without them (001–008, the current shared state) these paths fail. The 009-only state was already shown to fail sign-in (500). So: **the new build must not run before the migration, and not after only 009**.
- The **committed** code (HEAD `01c4ba7`, on both remote branches) is the old backend. It does not know the new tables and fails on a post-010 database (152 of 182 Bruno requests failed in the first rehearsal; sign-in fails because refresh tokens need a session row).
- Therefore there is **no overlap window**: old build works only before, new build only after. A rolling or zero-downtime deployment is not possible with this change.

## 5. Old backends/processes that could stay active
1. Process A above (new code, but on the unmigrated DB) – currently failing on the paths above; it will start working only after migration.
2. Any developer's backend started from `main`/the pushed feature branch/older work (old build) – would break after 010.
3. `node --watch` or long-running dev servers that keep an old in-memory copy.
4. Connection poolers hold sessions open: old processes keep connecting until stopped.
5. Cron-like jobs: the refresh-token cleanup job runs inside each backend every 6 h (old and new variants both delete from `auth_refresh_tokens`).
6. Scripts (C) and SQL clients (D).
7. Mobile/web clients with cached access tokens: tokens (HS256 with `sid`) from the old backend remain valid for ≤15 minutes, then refresh through the new backend; sessions are back-filled by 010 so existing refresh tokens keep working (verified in the rehearsal).

## 6. Deployment sequence that keeps old backends away from the migrated schema
No gating tool exists in the repo, so this is a procedure plus checks. Steps marked **(approval)** change shared state.
1. **Freeze and announce** (owner): all developers stop their backends and scripts for the window; nobody pulls or starts anything old afterwards.
2. **Make one build:** the team decides on one commit that contains the new backend (today it is uncommitted; committing/pushing is your decision, not done). Everyone must run exactly that commit.
3. **Stop local process A** (and ask others to stop theirs). Stop by PID only.
4. **Read-only check of remaining sessions** (before migrating): `select pid, usename, application_name, client_addr, state, xact_start from pg_stat_activity where datname='nyaya_v3' and pid <> pg_backend_pid();` Expected: only the migrating session. If another session remains, STOP and identify it.
5. *(optional, approval)* Hard fence for the window: temporarily limit other logins (`ALTER ROLE … CONNECTION LIMIT 0` for individual developer logins, or `REVOKE CONNECT`) and restore afterwards. This changes roles/privileges, so it needs explicit authorization; not done. Without it the guard is organisational only.
6. **Fresh backup** immediately before (same procedure as Phase 1: `pg_dump -Fc`, `pg_restore --list`, row counts, SHA-256; original dump untouched).
7. **Apply 009 → `backfill:cms` → verify → `export:cms` → 010 → validate the six constraints → verify → `check:integrity`** (each migration in its own transaction, `migrate.js` guard and confirmation variables). The migrations take brief table locks; with no other sessions there is nothing to block.
8. **Start the new backend only after step 7 verification** from the agreed commit, with the environment in section 7; keep traffic closed until the smoke test passes (Bruno non-destructive set, `check:integrity`).
9. **Open traffic**; developers pull the agreed commit and restart.

## 7. Required environment configuration (names only; values never shown)
| Variable | Needed | Note |
|---|---|---|
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_SSL` (or `DATABASE_URL`) | yes | the effective role must be the owner role or have `BYPASSRLS` |
| `DB_POOL_MAX` | recommended | default 5; the shared role has a 10-connection limit — with several developers use 2–3 |
| `JWT_SECRET` | **yes** | ≥32 random characters, distinct per environment; without it sign-in answers 503. Present in this machine's `.env` (value not read). **Every instance sharing the DB must use the same value**, otherwise tokens from one instance fail on another |
| `JWT_ISSUER`, `JWT_AUDIENCE`, `JWT_ACCESS_TTL_SECONDS`, `JWT_REFRESH_TTL_DAYS` | optional | defaults; must be identical across instances |
| `CONTENT_SOURCE=postgres`, `CONTENT_CACHE_SECONDS` | yes for CMS content | default source is `mock`; set on this machine |
| `AUTH_ALLOW_SUPABASE` | decision | default **true** (legacy Supabase tokens accepted; this machine's `.env` doesn't set it); `SUPABASE_URL`, `SUPABASE_KEY`, `SUPABASE_JWT_SECRET` only for that legacy path. Not changed by me |
| `PORT`, `NODE_ENV`, `CORS_ORIGINS`, `TRUST_PROXY` | as needed | CORS currently lists local dev origins only |
| `MAIL_TRANSPORT`, `MAIL_FROM`, `SMTP_*` | for password reset | default `none` → reset answers 503 |
| Rate-limit, lockout, reward, streak, exam/league variables | optional | defaults apply |
| Migration runner | `MIGRATE_CONFIRM_HOST`, `MIGRATE_CONFIRM_DATABASE` | must equal host and DB name; guard also checks `nyaya_v3` / `nyaya_v3_dev` |
| Backfill/export restore | `SEED_CONFIRM_HOST`, `SEED_CONFIRM_DATABASE` | same idea |
Flutter: `API_BASE_URL` (`--dart-define`); React CMS: `VITE_API_BASE_URL`.

## 8. How to verify every backend runs the compatible build
Current limits: `/health` reports `version 0.1.0` for old and new alike, so it **cannot** distinguish builds, and calling it would also touch the database (not done now).
Practical checks, none needing a code change:
1. **Process level (each machine):** `Get-CimInstance Win32_Process` for `node.exe` – command line, working directory and start time; `git rev-parse HEAD` and `git status` in that folder must equal the agreed commit with a clean tree.
2. **Route probe (after migration, unauthenticated):** `GET /api/v1/admin/cms/questions` → new build answers **401**, the old build **404** (the route does not exist in `01c4ba7`; verified by reading the old routes file).
3. **Database level (read-only):** `pg_stat_activity` grouped by `usename`/`client_addr`/`application_name`: the number of sessions must equal the known instances; any unknown address is an unaccounted backend. `schema_migrations` must list 001–010.
4. **Behaviour probe:** sign in with a test account, refresh the token; the old build fails right after migration.
Recommended small changes **(not made, need approval):** include the git commit and the highest applied migration in `/health`; set `application_name` on the connection pool; refuse to start (or answer 503) if `schema_migrations` lacks 010. These would make steps 2–3 automatic and prevent an old or new build from running against the wrong schema.

## 9. Rollback and recovery (not executed)
Only if verification fails or the app is unusable; each step needs your decision; never rerun migrations blindly.
1. **Stop all backends** (same freeze as above).
2. **Capture state:** note which step failed and take `pg_dump` of the failed state if data was written since.
3. **Failure inside a migration:** each runs in one transaction and rolls back by itself – then the database is in the previous state; fix and re-approve.
4. **After 010 committed, need old app:** run the rollback block of 010 (drops triggers, restores archived goals/e-mails, drops constraints, functions and new tables; archive table kept), then run old build. Tested on a disposable copy: original tables came back byte-identical.
5. **After 009 too:** `npm run export:cms` until `ok: true` (CMS document and history complete in `cms_content`/`cms_content_history`), then the 009 `DROP TABLE` block; remove the tracking rows from `schema_migrations`. Tested on a disposable copy.
6. **Data written after migration** (new learners, sign-ins, CMS edits in new tables): rolling back loses the new-table-only data; the rollback keeps old columns and later learner edits; CMS edits made after the move are preserved by `export:cms`/`--restore-legacy`. Decide before dropping anything.
7. **Full restore** (worst case): restore into a *new* database from the verified dump `D:\db-backups\nyaya_v3\nyaya_v3_20261214_172231.dump` (SHA-256 `1c93972d84631c95bf333155dad3d0e85a0fdf7f69ba3610d5e5b40d3564c162`) or the fresh pre-migration dump, verify, then repoint; never restore over the live database without explicit approval.
8. Start the old build only after rollback is verified (`check:integrity`, row counts equal the pre-migration counts).

## 10. Gaps and blockers
- B1. No hosting/deployment documentation or access: whether any hosted backend exists is **unknown**. I did not assume one.
- B2. Other developers' backends and their roles cannot be identified without a read-only `pg_stat_activity` query (needs your permission to connect) or asking the team.
- B3. The new backend is uncommitted; there is no agreed commit to deploy and verify against. The pushed branches contain the old backend.
- B4. A new-code backend is currently running against the unmigrated database on this machine (process A); expected to fail some endpoints until migration. It also listens on all interfaces; bind to localhost during the window.
- B5. No automatic protection (build id in `/health`, schema check at startup) – recommended, needs approval.
- B6. `AUTH_ALLOW_SUPABASE` default true; decision outstanding.
- B7. Maintenance window and final written migration approval still missing.

## 11. GO / NO-GO
- **GO for deployment preparation:** agree one commit; announce the freeze; stop process A; list other backends/people; approve the three small safeguards in section 8 (optional but advised); provide a time window.
- **NO-GO for applying 009/010 until** B1–B3 and B7 are answered (who runs which backend, which commit, when).
