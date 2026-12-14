# Phase 9: pre-migration remediation report

Date: 2026-12-14. Branch `feature/nyaya-kural-backend`. Nothing was committed or pushed. Migrations 009 and 010 were **not** applied to the shared database; the shared database and `.env` files were not touched; Flutter and the React CMS design were not changed. All tests ran on in-memory PostgreSQL (PGlite) or isolated in-memory servers with synthetic accounts.

## Recommendation

**GO – safe to prepare for shared database migration.**

"Prepare" means exactly this: the four code/procedure blockers of the review are fixed and tested, so the next step is the rehearsal on a restored copy of a backup (runbook in `DATABASE_MIGRATION_PLAN.md`). **Applying 009/010 to the shared database directly is still not approved by this report.** The one open blocker, B-1 (no dry run on real data shapes), cannot be closed without a PostgreSQL copy, which does not exist here; the pre-check SQL is designed to find exactly what such a dry run would find.

## 1. Migration 010: original values are preserved

Changed: `backend/migrations/010_learner_normalization.sql` (not yet applied anywhere real, so editing it is safe).

- New table `public.migration_archive_010 (table_name, user_id, column_name, original_value, new_value, reason, archived_at)`, unique per table/user/column/reason, RLS on.
- Before each of the three updates, the rows that differ are copied into it in the same statement order and the same transaction (the runner wraps each file in `begin/commit`):
  - `user_profiles.goal_id` (settings row newer) – reason text says so
  - `user_settings.goal_id` (profile is the source)
  - `user_profiles.email` (login e-mail is the source)
- Repeatable: `on conflict do nothing`; a second run adds no archive rows and changes nothing.
- Header now lists every modified column; the rollback block is a numbered, ordered procedure: drop triggers, restore from the archive (only where the value still equals the migrated value, so a later learner edit is kept), drop constraints, drop functions and the six new tables. **The archive table is never dropped.**
- Verified (`phase9-remediation.test.js`, populated legacy database): 4 originals archived (1 profile goal, 1 settings goal, 2 e-mails) with user ids and reasons; counts match the pre-check's `WILL_CHANGE` prediction; re-run adds none; the rollback statements, extracted from the migration file itself, restore every original; a learner's later goal edit survives; new tables and triggers are gone; the archive remains; 010 can be applied again.

## 2. Migration 009: safe rollback

- New `backend/src/content/export.js` and `backend/scripts/cms-document-export.js` (`npm run export:cms`):
  - default: read-only, repeatable-read check that the document assembled from the tables equals `cms_content.data` **and** the history row of the current version (`ok`);
  - `--out file.json`: writes the assembled document to a new file (never overwrites; refuses if the check failed unless `--allow-mismatch`);
  - `--restore-legacy` (needs `SEED_CONFIRM_HOST` and `SEED_CONFIRM_DATABASE`): one transaction that writes the assembled document into `cms_content`, adds the missing history row, verifies again, and rolls back everything if the verification fails.
- The rollback procedure in `PHASE9_B2_CMS_NORMALIZATION_AND_CRUD.md` section 6 states the order: stop writes, backup, check, file copy, repair if needed, check again, **only then** drop the tables, deploy the old build.
- Verified: the check passes after item edits; it detects a stale `cms_content`; a failed verification leaves the database untouched; the repair works and is repeatable (`already-current`); the drop statement (read from the migration file) removes the tables; `cms_content` still equals the document before the drop; 009 applies again afterwards.

## 3. F-1: item edits are history versions

Architecture found: `cms_content` (current document), `cms_content_history` (one full document per version, unique version, append-only), `cms_content_state.version` (counter). Whole-document publish wrote all three; item edits bumped only the counter. No API contract had to change, so I implemented it without stopping for design approval.

Change (`cms-items.service.js`, one place: `inWrite`): after the version bump, **in the same transaction**, the complete assembled document is written to `cms_content_history` (note = `entity action id`, editor e-mail copied) and to `cms_content`. Also: the first item edit on a document that exists only in `cms_content` first records that version in history (`on conflict do nothing`), and the backfill script does the same.

Behaviour:
| Operation | History |
|---|---|
| whole-document publish / restore | one version (unchanged) |
| item create, replace, patch, delete, act-section change, featured judgment | one version each |
| bulk | one version for the whole request |
| refused or conflicting write (400/404/409) | nothing: no version, no row |
| failure while writing the snapshot | the item change is rolled back too (tested with a failing trigger) |

Version numbers stay consecutive; the current version is always retrievable; `isCurrent` is true for exactly one row; restore stays "publish an old document as a new version" (nothing unrelated is lost: the state before the restore remains a version and can be restored again; tested restoring to an old version and forward again, and to the original bundled document). Existing whole-document `GET/PUT`, history list/get and restore routes and shapes are unchanged (one OpenAPI description sentence updated). Cost: one document copy per change (about 94 KB for the bundled content before compression); history is append-only, so consider a retention policy.

## 4. Verification SQL and documentation

New read-only files in `backend/verification/` (each is a single `SELECT` returning `n, severity, check_name, violations`):

- `pre-009-verify.sql` (database at 001-008): ids, duplicates, answers outside options, references to missing questions, counts including CLAT.
- `pre-010-verify.sql` (database at **001-009; uses no table created by 010**): `BLOCKER` rows for everything that would break a new constraint or the backfill; `WILL_CHANGE` rows (what will be archived); `INFO` rows; row counts.
- `post-009-verify.sql`, `post-010-verify.sql`: counts and relations after the migrations; archive counts.

They are run in tests on a database at the right migration level, clean (all blockers 0) and with deliberately bad data (each blocker found; e.g. the deleted-flag row and, after applying 010, the real failure of an ordinary `UPDATE` on that row).

Documents updated: `DATABASE_MIGRATION_PLAN.md` (new runbook: order, backup, restore, rollback table, integrity checks), `PHASE9_B2_CMS_NORMALIZATION_AND_CRUD.md` (history behaviour, rollback), `PHASE9_B3_LEARNER_NORMALIZATION.md` (verification table, original-value preservation, backup/restore, rollback), `PHASE9_PRE_MIGRATION_SAFETY_REVIEW.md` (status table; original text kept), `openapi.yaml` (history description).

## 5. Tests

| Check | Result |
|---|---|
| Backend suite | **420 / 420** (409 before; +11 in `phase9-remediation.test.js`; one B2 assertion updated: the backfill now records the moved version in history once) |
| Migration idempotency | 009 and 010 each applied twice more on the full schema: no error, no row-count change (earlier check); 010 re-run on a populated database adds no archive rows |
| Rollback procedures | 009: export check, repair, drop, re-apply; 010: archive restore, drop, re-apply; both on isolated in-memory databases, using statements extracted from the migration files |
| OpenAPI route test | passes (190 operations) |
| `cms-web` vitest (whole-document workflows through the real backend) | 28 / 28 |
| Bruno, isolated server, admin + destructive | **330 / 330 requests, 795 / 795 tests**, 0 skipped (two new history requests) |
| Bruno, admin without destructive flag | 276 passed, 54 skipped, **0 failed** (the 2 failures of the review are gone) |
| Bruno, no admin | 232 passed, 98 skipped, 0 failed |

Skipped by design: admin requests when there are no admin credentials; gated destructive requests (folder 12: 51, folder 03: 2, folder 09: 1) when the flag is off.

**Could not be executed:** any migration or rollback on real PostgreSQL or on a copy of real data (none available); React CMS in a browser; the Flutter app against a backend (Flutter was not changed, so `flutter analyze`/`test` from the review were not repeated). The verification SQL was run on PGlite, not on a server PostgreSQL.

## 6. Files

Created: `backend/src/content/export.js`, `backend/scripts/cms-document-export.js`, `backend/verification/{pre-009,post-009,pre-010,post-010}-verify.sql`, `backend/tests/phase9-remediation.test.js`, Bruno requests 67 and 68 in `backend/bruno/12-cms-content-items/`, this report.
Modified: `migrations/010_learner_normalization.sql`, `src/services/cms-items.service.js`, `src/content/backfill.js`, `package.json` (script `export:cms`), `tests/phase9-b2-cms-crud.test.js` (one assertion), `docs/openapi.yaml` (one sentence), and the four documents above.
No file deleted. No data, migration 009 text, `.env`, Flutter or React CMS file changed.

## 7. Remaining risks

1. **B-1:** no rehearsal on real data yet. Required next.
2. History growth (one document copy per change); retention policy undecided.
3. The 60-second per-process content cache can show stale content on multi-instance deployments.
4. `If-Match` is optional.
5. Application role privileges on the new tables unchecked on the shared database.
6. React CMS browser pass and Flutter end-to-end pass still manual.
7. `PATCH /me` email policy (recommendation in the review) not implemented, awaiting your decision.
8. Contract step (dropping old columns) not done; dual writes remain.
9. Test suite and Bruno are timing-sensitive on a heavily loaded machine (known; they pass on a quiet one).

## 8. Next steps (need your approval)

Restore a backup into an isolated PostgreSQL, run the runbook in `DATABASE_MIGRATION_PLAN.md` there, report the results; only then decide on the shared database.

**GO – safe to prepare for shared database migration** (rehearsal on a restored copy first; not approved for direct application).
