# Phase 9 – Deployment-Readiness Remediation

Status: code and tests done, **nothing applied to the shared database**. Not committed. `.env` files, Flutter app and shared DB untouched.

Based on `PHASE9_REAL_DATABASE_MIGRATION_REHEARSAL.md`. Verdict for the shared DB is unchanged until the blockers in section 8 are cleared.

## 1. `PATCH /me` e-mail policy

| Request | Result |
|---|---|
| `email` equals the signed-in account e-mail (trim + case-insensitive) | `200`; e-mail ignored, other fields applied |
| `email` differs | `409 EMAIL_CHANGE_REQUIRES_VERIFICATION`; **nothing** applied |
| Guest / account with no e-mail | unchanged (may set e-mail, format-validated) |

`auth_accounts.email` is never written by this endpoint, so profile and login e-mail can no longer drift. A verified e-mail-change flow (token mailed to the new address) is **not built**; it needs your decision.
Code: `backend/src/services/profile.service.js` (`updateMe`).

## 2. Mandatory CMS version protection

For the normalized item API (`/admin/cms/<resource>/…`):

- `PUT` / `PATCH` / `DELETE` of an existing item, and act-section routes (checked against the parent act): version is **required** via `If-Match: <rowVersion>` or `rowVersion` in the body.
- Missing → `428 PRECONDITION_REQUIRED`. Stale → `409 VERSION_CONFLICT` (`details.currentRowVersion`, `details.current`). Refusals write no history row. Check order: 404, 400, 428, 409.
- Bulk: creating a **new** id needs no version; an **existing** id needs `rowVersion`. Default is all-or-nothing (whole request refused, `details.index/id`); with `?partial=true` each failing item gets `{index,id,code,errors:[{field:'rowVersion',…}]}` and others proceed.
- Unchanged, deliberately: whole-document `PUT /admin/cms/content` (`baseVersion` stays optional – the React CMS depends on it) and `PUT /admin/cms/settings/featured-judgment` (singleton setting, **no** version protection – documented gap).

**Contract change:** clients that previously sent item writes without a version now get 428. The React CMS does not call these endpoints (verified), so it is unaffected. `docs/openapi.yaml` updated (31 `If-Match` params now `required: true`, `428` added, bulk wording).

## 3. Cache across backend instances

Problem (rehearsal): a second instance served stale learner content for up to 60 s.
Fix without new infrastructure: on every cache use the repository compares the cached content version with the DB (`cms_content_state.version`, falling back to legacy `cms_content.version`) using one one-row query, shared between concurrent requests. A mismatch reloads immediately. `cacheSeconds` remains the maximum age and the fallback if the check fails (e.g. pre-009 DB), so behaviour degrades to the old one, never to an outage.
Cost: one tiny indexed query per cached read. No LISTEN/NOTIFY, broker or Redis was needed, so no stop-and-propose was required. If that extra query becomes a concern, the alternative is Postgres `LISTEN/NOTIFY` (needs a dedicated non-pooled connection per instance) – not built.
Code: `backend/src/repositories/postgres-content.repository.js`.

## 4. Database privileges for migrations 009 and 010

Documentation only. **Nothing was granted or queried on the shared DB.** The migration owner and the application role must be treated as **different roles until verified**.

Known facts (rehearsal): RLS is enabled with no policies on the tables, so a non-owner role sees **0 rows** even with full DML grants unless it has `BYPASSRLS` (or policies are added). The app must connect as the table owner, or as a `BYPASSRLS` role. Also, `backend/scripts/migrate.js` guards `EXPECTED_DATABASE='nyaya_v3'` and `EXPECTED_USER='nyaya_v3_dev'` whereas `.env` shows a different role over the SSH tunnel (port 5434) – **confirm which role really migrates/serves** (changing the guard is a code change needing your approval).

### 4.1 Migration role (runs 009 + 010)
- `CREATE` on schema `public`; `CONNECT` on the database.
- Must **own** (or be a member of the owner role of) every existing table it alters in 010: `user_profiles`, `user_settings`, `battle_*`, `quiz_*`, `exam_attempt*`, `league_*`, `auth_*` as touched by the scripts (ADD CONSTRAINT, CREATE TRIGGER, ENABLE RLS need ownership).
- `SELECT`/`UPDATE` on `user_profiles`, `user_settings`, `auth_accounts`; `SELECT` on `cms_content`, `cms_content_history`; `REFERENCES` on referenced tables.
- Needs the ability to create tables, triggers, functions, indexes. Not superuser.

### 4.2 Application role (runtime), per new table
Identity-column inserts need no separate sequence grant. `FOR UPDATE` requires `UPDATE`. FK cascades run as table owner. 010 triggers run with invoker rights, so the app role also needs `UPDATE` on `user_profiles`/`user_settings`.

| Table | Privileges |
|---|---|
| content_subjects, content_passages, content_goals | SELECT (goals: SELECT; seeded by migration) |
| cms_content_state | SELECT, INSERT, UPDATE |
| cms_settings | SELECT, INSERT, UPDATE, DELETE |
| cms_questions, cms_flashcards, cms_tips, cms_old_new, cms_acts, cms_feed_items, cms_judgments, cms_exams, cms_daily_quizzes | SELECT, INSERT, UPDATE, DELETE (generic SQL in `cms-store.js`) |
| cms_act_sections, cms_exam_sections, cms_judgment_questions, cms_exam_section_questions, cms_daily_quiz_questions | SELECT, INSERT, DELETE (add UPDATE if you want to be safe against generic updates) |
| cms_audit_log | SELECT, INSERT (no UPDATE/DELETE – keeps audit append-only) |
| cms_content | SELECT, INSERT, UPDATE |
| cms_content_history | SELECT, INSERT (append-only) |
| battle_questions, quiz_session_questions, exam_attempt_questions | SELECT, INSERT |
| exam_attempt_sections, league_season_tiers | INSERT (+SELECT recommended) |
| auth_sessions | SELECT, INSERT, UPDATE, DELETE |
| migration_archive_010 | none (migration role only) |

### 4.3 Example SQL (NOT executed; adapt names after verification)
```sql
-- run by the owner / DBA, after the migration role has created the tables
GRANT USAGE ON SCHEMA public TO <app_role>;
GRANT SELECT ON content_subjects, content_passages, content_goals TO <app_role>;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  cms_content_state, cms_settings, cms_questions, cms_flashcards, cms_tips, cms_old_new,
  cms_acts, cms_feed_items, cms_judgments, cms_exams, cms_daily_quizzes,
  cms_act_sections, cms_exam_sections, cms_judgment_questions,
  cms_exam_section_questions, cms_daily_quiz_questions, auth_sessions TO <app_role>;
GRANT SELECT, INSERT, UPDATE ON cms_content TO <app_role>;
GRANT SELECT, INSERT ON cms_content_history, cms_audit_log,
  battle_questions, quiz_session_questions, exam_attempt_questions,
  exam_attempt_sections, league_season_tiers TO <app_role>;
-- RLS: choose ONE (decision needed)
ALTER ROLE <app_role> BYPASSRLS;           -- simplest, matches current "no policies" design
-- or create explicit policies per table for <app_role>
```

### 4.4 Read-only checks to run on the shared DB (after approval; not run)
```sql
select current_user, session_user;
select rolname, rolsuper, rolbypassrls, rolcreatedb from pg_roles where rolname in (current_user);
select c.relname, pg_get_userbyid(c.relowner) owner, c.relrowsecurity
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind='r' order by 1;
select has_schema_privilege(current_user,'public','CREATE');
select grantee, table_name, privilege_type from information_schema.role_table_grants
 where table_schema='public' and grantee=current_user order by 2,3;
```

## 5. History retention proposal (not implemented, nothing deleted)

Measured in the rehearsal: a history row ≈ **45.6 KB** on average (full document ≈ 98.8 KB JSON; TOAST compression helps). Every item write and every bulk request = one version.

| Changes/day | Growth/day | Growth/year |
|---|---|---|
| 10 | ~0.5 MB | ~0.17 GB |
| 50 | ~2.3 MB | ~0.8 GB |
| 200 | ~9 MB | ~3.3 GB |

Add WAL and backup multiples on top. Growth scales with document size, so it rises as content grows.

Proposed policy (needs your decision on every number):
1. Keep **all** versions for 90 days.
2. Older than 90 days: keep the last version of each day; thin the rest.
3. Never delete: the current version, whole-document publishes/restores (they carry notes), any version that is a restore target, or the first version after a migration.
4. **`cms_audit_log` is never pruned** without an explicit retention decision (separate, much smaller table).
5. Run as a weekly job, only after a verified backup, first as a **dry-run report** (rows and bytes it would remove), then a separate approval to execute, in batches inside transactions.
6. Longer-term option: delta/diff storage per item instead of full snapshots (large saving, larger change – not proposed now).
7. Add monitoring: alert when `cms_content_history` exceeds an agreed size.

No code or SQL for deletion exists; existing history is untouched.

## 6. Files

Changed code: `backend/src/services/profile.service.js`, `backend/src/services/cms-items.service.js`, `backend/src/repositories/postgres-content.repository.js`.
Tests: new `backend/tests/phase9-deployment-readiness.test.js` (8 tests); updated `phase9-b2-cms-crud.test.js`, `phase9-remediation.test.js` (send versions).
Bruno: `backend/bruno/02-learner-profile/30-…`, `31-…` (new); `backend/bruno/12-cms-content-items/` – version pre-request snippet on 18 gated requests, request 44 updated, new 69–74.
Docs: `docs/openapi.yaml`, this file, `PHASE9_B2_CMS_NORMALIZATION_AND_CRUD.md` (addendum).
Earlier-in-phase uncommitted files remain as they were.

## 7. Test results

| Suite | Result |
|---|---|
| Backend `npm test` | **428/428** passed |
| Bruno (isolated in-memory server, admin, destructive on) | **338/338 requests, 811/811 tests** |
| Bruno admin, no destructive | 278 passed, 60 skipped, 0 failed |
| Bruno no admin | 234 passed, 104 skipped, 0 failed |
| React CMS `vitest` | **28/28**; `tsc --noEmit` clean |

Not run: Flutter tests (untouched), browser tests, anything against real PostgreSQL in this task.

## 8. Remaining blockers

1. No approved real backup and no rehearsal on real data – **shared DB still NO-GO**.
2. Role/ownership/RLS of the shared DB unverified; `migrate.js` expected user/database guard differs from `.env` – needs confirmation.
3. RLS decision (BYPASSRLS vs policies) for the app role.
4. Verified e-mail-change flow not built (clients get 409 for changes).
5. `featured-judgment` setting has no version protection.
6. Retention policy numbers need approval; no pruning implemented.
7. React CMS browser check and Flutter on-device check outstanding; clients of item APIs must send versions (428).
8. Deploy 009 + 010 together (new build fails on 009 alone); app rollback means DB rollback of 010.
