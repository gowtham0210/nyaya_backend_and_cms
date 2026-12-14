# Database migration and backward-compatibility plan (Phase 9, Stage A: plan only)

No step below has been executed. Nothing is applied without your approval, and no real record is deleted at any step before the final, separately approved contract steps. Target schema: [PROPOSED_DATABASE_SCHEMA.md](PROPOSED_DATABASE_SCHEMA.md). API: [CMS_CRUD_API_DESIGN.md](CMS_CRUD_API_DESIGN.md).

## 1. Strategy: expand, migrate, switch, contract

1. **Expand:** add new tables/columns only (migrations 009+). Old structures untouched; application still reads/writes old structures.
2. **Backfill:** copy data into the new structures with idempotent, re-runnable scripts that write a report.
3. **Verify (shadow):** new structures are compared with the old ones automatically (deep equality) while the old path stays authoritative.
4. **Switch:** reads move to the new structures behind a flag; writes dual-write where learner data is involved.
5. **Contract:** only after a stable period and explicit approval, remove old columns/arrays.

Each migration is a numbered file in `backend/migrations` run by the existing migration runner, is idempotent where possible (`if not exists`), and has a documented down-script or "restore from backup" note. The shared dev DB is touched only with your approval and only after a backup/row-count snapshot.

## 2. Pre-flight (before the first migration)
1. Backup (`pg_dump` of the target database) and store row counts per table (`select count(*)` on the 23 tables).
2. Run the read-only verification SQL from the audit (section 8) and keep the output: duplicate-fact mismatches (`goal_id`, e-mail), orphan content ids in learner tables, `deleted_at` vs `status` rows, `battle_answers.question_id` vs `battles.question_ids[round]`.
3. Confirm `cms_content` current version and size; export the document to a file as the reference for equality checks.
4. Decide the open items in the schema document (section 6), in particular the 27 `clat` questions.

## 3. Phased plan

### Phase M1 - Content tables (highest value, lowest learner risk)
- **009_content_reference.sql:** `content_goals`, `content_subjects`, `content_passages`; seeded by a script from `builtin.json` (not from user data).
- **010_cms_content_tables.sql:** all `cms_*` tables, `cms_settings`, `cms_audit_log` (additive; empty).
- **Backfill script** `backend/scripts/backfill-cms-content.js` (new, Stage B): reads the live `cms_content.data`, validates each entity with the same validators the API uses, inserts in dependency order (questions, flashcards, tips, old_new, acts and sections, feed, judgments and links, exams/sections/links, daily quizzes and links, settings). Idempotent (`on conflict (id) do update`). Produces a report:
  - counts per entity (expected from the seed: 81 questions, 12 flashcards, 6 tips, 20 oldNew, 7 acts / 72 sections, 12 feed, 6 judgments, 6 exams / 109 refs, 1 daily quiz);
  - **orphan references** (question id in an exam/judgment/daily quiz that does not exist), currently expected 0;
  - **duplicate ids** within a collection (rejected, reported, not silently merged);
  - **duplicate content** detection (same `stem` + `options`, same `front`/`back`) reported for human review, not merged;
  - **defects**: the 27 `subjectId = "clat"` questions (decision needed: map, add subject, or null);
  - fields with lengths over the new limits.
  A non-empty "errors" section blocks the switch; warnings do not.
- **Shadow verification:** a function assembles the document from the tables and a test/script deep-compares it with `cms_content.data` (ignoring key order). Must be identical (excluding the intentionally dropped unused `opponents`/`league` arrays, which stay in the archive).
- **Switch reads** behind `CONTENT_SOURCE=tables|document` (default `document`); snapshot loader reads tables when set; public output must be byte-identical in shape (tests exist: `react-cms-contract.test.js`, content tests).
- **Enable per-item CRUD** and make `PUT /admin/cms/content` an import (writes tables, then writes a history document version). From here tables are authoritative; the legacy document is regenerated on each publish so rollback is possible.
- **Rollback:** set `CONTENT_SOURCE=document` (the document is still current because each write regenerates it) - no data loss, no schema change needed. Tables can stay.

### Phase M2 - Learner-table fixes (each independent, each with backfill + dual write)
Order by risk, lowest first:

| Step | Change | Backfill | Dual write | Contract (later, approved) |
|---|---|---|---|---|
| L1 | `league_season_tiers` | `insert ... select season_id, tier_index, max(participants) ... group by`; verify `count(distinct participants) = 1` per group (else report) | `closeSeason` writes tiers | drop `league_season_results.participants` |
| L2 | `battle_questions` | unnest `battles.question_ids` with ordinality | battle creation writes both | drop `battle_answers.question_id` after check that it equals `battle_questions.question_id` for every row; drop `battles.question_ids` |
| L3 | `quiz_session_questions` | unnest `quiz_sessions.question_ids` | session creation writes both | add composite FK from answers (validate with `not valid` then `validate constraint`); drop array |
| L4 | `exam_attempt_sections/questions` | expand `exam_attempts.sections` | attempt creation writes both | add FK from answers; drop `sections` |
| L5 | `auth_sessions` | one row per distinct `family_id` from `auth_refresh_tokens` (`id = family_id`, user, device, `revoked_at` if all tokens revoked) | login/refresh/logout write both; `sessionActive` reads sessions | add FK on tokens; drop `user_id`/`device` from tokens. **Access tokens already issued stay valid** because `sid = family_id = auth_sessions.id` |
| L6 | single `goal_id` | verify equality of the two columns first; report mismatches; choose the profile value | settings API reads profile goal | drop `user_settings.goal_id`; add FK to `content_goals` |
| L7 | lifecycle check | find rows violating `(status='deleted') = (deleted_at is not null)` | none | add check `not valid`, fix rows, `validate` |

Indexes in Phase M2/M3 are created `concurrently`; constraints are added `not valid` then validated so tables are not locked for long.

### Phase M3 - Performance changes (optional, independent)
Query rewrites R1/R3/R4 (no schema). Index I1 only after reading production statistics, created `concurrently`, with a drop script.

## 4. Data-loss safeguards
- Every contract step happens only after: backfill report clean, shadow check green for the agreed period, fresh backup, your written approval.
- Old columns are renamed before being dropped (for example `question_ids` to `question_ids_deprecated`) for one release, so a mistake is reversible by renaming back.
- Backfills never delete; they `insert ... on conflict do update`.
- `cms_content` and `cms_content_history` are never dropped in this plan; they become archives.
- Learner rows are never rewritten except to copy values into new link tables; `user_id` ownership is unchanged, so isolation of progress, streaks, rewards, leagues and mock-test history is preserved. Tests assert that user A cannot read or change user B's rows after each step.

## 5. Compatibility matrix

| Consumer | During M1 | After M1 | During/after M2 |
|---|---|---|---|
| Flutter learner app | no change | no change (same endpoints, same shapes, no answers exposed) | no change; sessions, tokens and ids unchanged |
| React CMS | no change | keeps working with whole-document routes; can adopt per-item routes screen by screen | no change |
| Old Flutter CMS (`lib/cms/`) | untouched | untouched | untouched |
| Bruno collection / OpenAPI | existing 109 operations still valid | new operations added to `openapi.yaml` and Bruno | unchanged |
| Legacy Supabase-origin users | unchanged (`AUTH_ALLOW_SUPABASE` not touched) | unchanged | `user_profiles.email` kept until they are resolved |

## 6. Deployment sequence
1. Backup and counts. 2. Apply 009-010 on a copy/staging database first, run the backfill, review the report. 3. Deploy backend code that can read both sources (flag off). 4. Apply to the target database, backfill, shadow-compare. 5. Flip `CONTENT_SOURCE=tables` in one instance, watch, then all. 6. Enable per-item CRUD in the React CMS. 7. Learner steps L1-L7 one per release. 8. After a stable period and approval: contract steps and archive the document tables as read-only.

## 7. Risk register

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Backfill drops or alters content (field mapping error) | medium | high | deep-equality shadow test, counts report, document kept |
| 27 `clat` questions fail the subject FK | certain (known) | medium | decision before enabling the FK; interim nullable `subject_id` |
| Duplicate/ambiguous ids in content | low (none found in seed) | medium | duplicate report blocks the switch |
| Multi-instance stale snapshot after item edits | medium | low (60 s) | documented; optional version check |
| Dual-write bugs leave old and new learner structures inconsistent | medium | high | reconciliation SQL after each step; contract only after clean diff |
| Long locks from `add constraint`/`create index` | medium | medium | `not valid` + `validate`, `create index concurrently` |
| `delete` of a referenced question surprises the CMS user | medium | low | `409 REFERENCED` with usage list |
| Session migration signs users out | low | high | `auth_sessions.id = family_id`, tested with pre-migration access and refresh tokens |
| Shared dev DB connection limit (10) hit by backfill | medium | low | single connection, batches, run off-hours |
| Removing `user_profiles.email` loses legacy users' contact | high if done early | high | explicitly deferred |

## 8. Recommended implementation order (summary)
1. Query rewrites R1, R3, R4, R5 (no schema, quick, measurable).
2. M1 content tables + per-item CRUD (largest operational benefit, removes document-level conflicts and dangling references).
3. L1, L2, L3 (self-contained learner fixes), then L5 (sessions), L4, L6, L7.
4. Index I1 after reading production statistics.
5. Contract steps and weekly-points aggregate only if still justified.

## Implementation status (end of Phase 9 Stage B)

| Step | Status |
|---|---|
| 009 expand content tables + seed reference data | Written and tested on a clean in-memory PostgreSQL (PGlite). **Not applied to the shared database.** |
| Backfill of `cms_content` into tables | Implemented two ways: lazily inside the first admin write, and by `npm run backfill:cms` (dry-run by default, `--apply` needs the confirmation variables). Verified equal to the legacy document in tests. Not run against real data. |
| 010 expand learner tables, triggers, NOT VALID constraints | Written and tested on a populated legacy-shaped database (counts unchanged, backfills correct, repeatable, all six constraints validate). **Not applied to the shared database.** |
| Switch | Content reads come from tables once imported. Learner reads still use the old columns; learner writes are dual-written. |
| Contract (drop old columns/arrays) | **Not done.** Needs a stable period, verification SQL on real data, a backup and explicit approval. |

Required before applying 009/010 to a shared or production database: backup, dry-run on a copy of that database, run the verification SQL, approval. Rollback for each migration is the commented block at the end of the migration file and is described in the B2 and B3 documents.

Deviations from the Stage A design that were implemented are listed in [PHASE9_B2_CMS_NORMALIZATION_AND_CRUD.md](PHASE9_B2_CMS_NORMALIZATION_AND_CRUD.md) (document field names, `extra` columns, soft references, `DELETE` returns 200 with a body, `If-Match` optional).

## Migration runbook (after the pre-migration remediation)

Everything below is for a COPY first, then for the shared database only after your written approval. Nothing in this section has been run against the shared database.

### Order

**Order actually used by the runner (rehearsed 2026-12-14 on a restore of the real backup):** `npm run migrate -- --apply` applies 009 and then 010 in one run (each in its own transaction); the content move `npm run backfill:cms -- --apply` follows after both. 010 does not read the CMS tables, so this order is safe: post-009 and post-010 checks all 0, export `ok`, six constraints validated, original tables unchanged, rollback returns them identical. **Startup safeguard:** release 0.2.0 (`src/db/schema-check.js`) refuses to start unless 009 and 010 are recorded and their tables, constraints and triggers exist, and `/health` reports `schema.status`; `scripts/migrate.js` does not use it, so migrations can always run.
1. **Backup:** `pg_dump -Fc -f nyaya-<date>.dump`; restore it into a scratch database and run step 2 there (the copy). Record `count(*)` of every table.
2. **Pre-checks (read-only):** `backend/verification/pre-009-verify.sql` and `pre-010-verify.sql`. Every `BLOCKER` must be 0. Compare `WILL_CHANGE` numbers with what you expect.
3. **Migration 009:** `MIGRATE_CONFIRM_HOST=<host> MIGRATE_CONFIRM_DATABASE=<database> npm run migrate -- --apply` (dry run without `--apply`) runs pending files in order, each in its own transaction. Then `npm run backfill:cms` (dry run), read the report, then `--apply` with the confirmation variables (or let the first admin write do it). Then `post-009-verify.sql` (all `BLOCKER` 0) and `npm run export:cms` (`ok: true`).
4. **Migration 010** only after step 2 was clean. Then `post-010-verify.sql`; the archive counts must equal the `WILL_CHANGE` numbers of step 2.
5. **VALIDATE** the six constraints one by one.
6. **Application:** deploy the new build; smoke test; Bruno (non-destructive) against the copy; React CMS and Flutter manual checks.
7. Keep old columns and dual writes; the contract step needs a separate approval.

### Rollback (reverse order, each step independent)
| Step | How | Data protection |
|---|---|---|
| 010 | rollback block at the end of the migration (triggers, restore from `migration_archive_010`, constraints, functions/tables) | originals restored; later learner edits kept; archive kept |
| 009 | `npm run export:cms` until `ok: true`, optional `--out` file, `--restore-legacy` if needed, then the `DROP TABLE` statement | `cms_content` and `cms_content_history` hold the complete document and all versions |
| Whole database | restore the dump from step 1 | everything as at the backup; activity since is lost |

### Data integrity checks
`post-009-verify.sql`, `post-010-verify.sql`, `npm run check:integrity` (existing), the backfill report, `export:cms`. Row counts of every pre-existing table must be unchanged by 009 and 010 (they only add rows to new tables and modify the three columns listed in the 010 header).

