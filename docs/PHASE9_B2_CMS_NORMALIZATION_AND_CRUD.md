# Phase 9 / B2: CMS content normalization and individual CRUD APIs

Status: implemented and tested on the in-memory PostgreSQL (real migrations). **Not applied to the shared development database.** Tests: `backend/tests/phase9-b2-cms-crud.test.js` (22 tests); full suite 398/398 at the end of B2.

## 1. What changed

| Area | Before | After |
|---|---|---|
| Storage of CMS content | one JSONB document (`cms_content.data`, a full copy per version in `cms_content_history`) | one row per item in 15 `cms_*` tables (migration `009_cms_content_tables.sql`). `cms_content` and `cms_content_history` stay as the whole-document archive and history |
| Whole-document APIs (`GET/PUT /admin/cms/content`, history, restore, public `GET /cms/content`) | read/write the document row | **same routes, same request/response shapes**; the document is rebuilt from the tables on read, and a publish imports the document into the tables (and still writes the archive row and a history version) |
| Item APIs | none | 81 new admin operations under `/admin/cms/...` (section 4) |
| Body limit | 1 MB everywhere (validator allowed 5 MB) | 5 MB on `/api/v1/admin/cms/*`; 1 MB elsewhere |
| Delete protection | none (ids could dangle) | foreign keys `ON DELETE RESTRICT` from exams/judgments/daily quizzes to questions, plus `409 REFERENCED` / `409 HAS_LEARNER_HISTORY` checks |
| Audit | one structured log line | durable `cms_audit_log` rows (before/after) and the log line |

## 2. Schema (migration 009, additive)

Reference data (seed-managed, not CMS-editable): `content_goals` (6), `content_subjects` (6 built-in + **`clat`**, origin `added`), `content_passages` (7). Seeded from `builtin.json`; a test fails if they drift.

Content: `cms_questions`, `cms_flashcards`, `cms_tips`, `cms_old_new`, `cms_acts` + `cms_act_sections`, `cms_feed_items`, `cms_judgments` + `cms_judgment_questions`, `cms_exams` + `cms_exam_sections` + `cms_exam_section_questions`, `cms_daily_quizzes` + `cms_daily_quiz_questions`.
State and trail: `cms_content_state` (one row: content `version`, `present_keys`, `extra`), `cms_settings` (`featuredJudgmentId`), `cms_audit_log`.

Constraints: text primary keys (`cms_old_new` has a generated integer key), `position` for document order, `CHECK (answer < cardinality(options))`, `row_version >= 1`, `jsonb_typeof(extra)='object'`, question links with `ON DELETE RESTRICT`, parent links with `ON DELETE CASCADE`, indexes on every link `question_id`, on `position`, and on filter columns; RLS on, no policies.

### Decisions that differ from the Stage A proposal (validated against the code)

1. **Column names follow the document** (`answer`, `date`, `read_min`, `why_it_matters`), not the proposed `answer_index`/`display_date`. The React CMS, the Flutter app and the whole-document API all use the document names, so the item APIs use them too: one vocabulary, no mapping layer.
2. **Every table has an `extra jsonb`** for fields the model does not know or values of an unexpected type, and `cms_content_state` keeps unmanaged top-level keys (`opponents`, `league`). Reason: the existing validator deliberately allows unknown fields and keys; without `extra`, a round trip through the tables could silently drop data. A test publishes odd content (`null` passage, unknown fields, absent lists) and gets the identical document back.
3. **Soft, not hard, references for `subject_id` and `passage_id`.** The existing publish accepts unknown subjects (with a warning), so a foreign key would make previously accepted documents fail. They are validated on the item APIs (400 `UNKNOWN_REFERENCE`) and reported by the backfill script. `clat` is seeded, so the 27 existing CLAT questions are valid and nothing is lost.
4. **Link tables are keyed by `(parent, position)`**, not `(parent, question_id)`: the document may legally repeat a question in two sections. Question existence is still enforced by the foreign key.
5. **API item shape = document item shape.** Responses add `rowVersion`, `updatedAt`, `updatedBy`; these are ignored if sent back, so a GET result can be PUT unchanged.
6. **Delete returns 200 `{id, deleted, version}`** (the project envelope), not 204.
7. **Content version counter** (`cms_content_state.version`) is bumped by every change, whole-document or item. A stale whole-document save (`baseVersion`) is therefore refused after an item edit. **Every content change is one history version holding the complete document** (remediation of finding F-1, see `PHASE9_PRE_MIGRATION_REMEDIATION_REPORT.md`): a whole-document publish, a restore, and each single create, update, patch, delete, section change, featured-judgment change, or bulk request (one request = one version). In the same transaction as the change the complete assembled document is written to `cms_content_history` (`note` = what changed, e.g. `question update q-12`) and to the whole-document row `cms_content`, so history, restore and the current version behave the same for both kinds of change, and `cms_content` is always current. If the snapshot cannot be written the item change is rolled back with it. Cost: one document copy (about 94 KB for the bundled content, compressed by PostgreSQL) per change; history is append-only, so plan a retention policy if editors make thousands of edits.

## 3. Compatibility and migration of existing data

- **No flag day.** Until the first publish or item write, the legacy document row is served exactly as before. The first admin write (publish, item create/update/delete, bulk) inside its own transaction imports the legacy document into the tables, verified by the same code path as publish. `node scripts/backfill-cms-content.js` does the same on demand: dry run by default (read-only session, report of counts, errors, warnings, unknown subjects/passages, possible duplicates, SHA-256), `--apply` only with host and database confirmations, in one transaction that rebuilds the document and compares it with the legacy one before committing. `npm run backfill:cms`.
- **Whole-document semantics preserved:** items absent from a published document are removed (as before); an unchanged document changes nothing; only rows that differ are written (their `rowVersion` rises), proven by a test.
- **Public/learner output unchanged:** the public document still strips `answer`, `explanation`, `refs`, `memoryTrick`, `chosenPct`; the content snapshot used by quiz/exam/laws services is built from the same assembled document (test: an item created through the item API is visible in the snapshot and public document).
- **Consistent reads:** the document is assembled inside a repeatable-read transaction, so it is never half old, half new.
- **Multi-instance:** unchanged limitation. `invalidate()` clears the cache of the instance that handled the write; other instances refresh within the cache TTL (default 60 s).
- Learner tables still hold plain-text content ids with no foreign keys (unchanged; see B3 for what is changed on the learner side).

## 4. Endpoints (all admin only: `requireUser` + `requireRole('admin')`)

Per resource `R` in `questions`, `flashcards`, `tips`, `old-new`, `acts`, `feed`, `judgments`, `exams`, `daily-quizzes`:

| Method and path | Purpose |
|---|---|
| `GET /admin/cms/R` | list: `limit` (1-200, default 50), `offset`, `q` (search), `sort` (`position`, `id`, `updatedAt`), `order`, resource filters (`subjectId`, `passageId`, `section` for questions; `subjectId` flashcards; `category` tips; `kind`, `court` feed; `court` judgments; `kind` exams/acts; `date` daily quizzes). `meta: {total, limit, offset}`. Acts and exams list without their sections |
| `GET /admin/cms/R/:id` | one item (with answers) and `ETag` |
| `POST /admin/cms/R` | create (201, `Location`, `ETag`) |
| `PUT /admin/cms/R/:id` | full replace |
| `PATCH /admin/cms/R/:id` | partial update; `null` removes an optional field |
| `DELETE /admin/cms/R/:id` | delete; `?force=detach` (questions only) |
| `POST /admin/cms/R/bulk` | upsert 1-500 items in one transaction; `?partial=true` applies valid items and reports the rest |
| `GET /admin/cms/R/:id/usage` | what uses the item and what blocks deleting it |

Also: `GET/POST /admin/cms/acts/:id/sections`, `GET/PUT/PATCH/DELETE /admin/cms/acts/:id/sections/:sectionId` (a section edit is an edit of the act and uses the act's `rowVersion`); `GET/PUT /admin/cms/settings/featured-judgment`; `GET /admin/cms/audit` (`entity`, `entityId`, `limit`, `offset`).

Concurrency: send `If-Match: <rowVersion>` (or `rowVersion` in the body). Mismatch gives `409 VERSION_CONFLICT` with `details.currentRowVersion` and `details.current`. Without it the write is last-write-wins (documented; the header is optional so simple clients keep working).

Errors: `400 VALIDATION_ERROR` (`details[]` field/message), `400 UNKNOWN_REFERENCE`, `404 NOT_FOUND`, `409 ALREADY_EXISTS`, `409 VERSION_CONFLICT`, `409 REFERENCED` (`details.usedBy[]`), `409 HAS_LEARNER_HISTORY`, `413 PAYLOAD_TOO_LARGE`.

Delete rules: a question used by an exam is never deletable (and `force=detach` refuses exams); a question used only by judgments/daily quizzes needs `force=detach`; **learner history always blocks**: a question that has quiz, exam or battle answers, or saved/read entries; tips/feed/judgments/acts with saved/read entries; an exam with attempts; the featured judgment.
Not covered by a delete block (documented limitation): whole-document publishes can still remove items (existing behaviour, unchanged) and daily quizzes have no learner-side reference column to check.

All documented in `docs/openapi.yaml` (now 190 operations; `openapi-routes.test.js` keeps routes and spec in step, reading the generated routes from the live router).

## 5. Verification (what was actually run)
- 22 B2 tests: seed and `clat`, constraints, lossless round trip of the 93,646-byte seed and of odd content, stale baseVersion after item edits, lazy move of a legacy-only document, public output without answers, authorization (401/403 for every resource), CRUD per resource, validation, optimistic concurrency, parallel edits, delete protection (content and learner history), bulk, featured judgment, audit, 5 MB limit (6000 tips) vs 1 MB elsewhere (413), history/restore, no-op imports leave `row_version` unchanged, backfill script logic.
- Existing suite adjusted only for isolation (a shared `CMS_RESET_SQL` clears the new tables between tests; mocks of the injected db gained `transaction`; the rollback test also drops the new tables first). No assertion about behaviour was weakened.

## 6. Rollback (safe order of operations)

Rule: **never drop the content tables before the export check says `ok: true`.** Since remediation F-1 every content change also updates `cms_content` and `cms_content_history`, so on a database that only ever ran the fixed code the check passes at once. It is still required, because it also covers a database that ran the earlier code (item edits then existed only in the tables).

1. Stop CMS writes (stop the backend or tell editors). Take a backup (`pg_dump -Fc`).
2. Read-only check: `npm run export:cms` (script `scripts/cms-document-export.js`). It rebuilds the document from the tables in one repeatable-read snapshot and compares it, key by key, with `cms_content.data` and with the history row of the current version. Output: `legacyEqualsTables`, `historyEqualsTables`, `ok`. Exit code 2 if they differ.
3. Keep a file copy: `npm run export:cms -- --out cms-export-<date>.json` (refuses to overwrite a file, refuses to write if step 2 failed unless `--allow-mismatch`).
4. If `ok` is false: `SEED_CONFIRM_HOST=<host> SEED_CONFIRM_DATABASE=<database> npm run export:cms -- --restore-legacy`. One transaction: writes the assembled document into `cms_content`, adds the history row of that version if missing, verifies again, and rolls back everything if the verification fails. Repeatable (`already-current`). Run step 2 again and read `ok: true`.
5. Only now run the `DROP TABLE` statement from the end of `009_cms_content_tables.sql`. It touches no other table. `cms_content` and `cms_content_history` hold the complete current document and every version.
6. Deploy the previous application build. Its `GET/PUT /admin/cms/content`, history and restore work on `cms_content` as before. (The new item APIs disappear with the new code.)
7. To go forward again, apply 009 again (repeatable); the first admin write moves `cms_content` back into the tables.

Tested in `phase9-remediation.test.js`: item edits, then a stale legacy row is detected, a failed verification writes nothing, the repair works, the documented drop statement (read from the migration file) removes the tables, the document in `cms_content` still equals the one before, and 009 can be applied again.

## 7. Known limitations
- History grows by one full document per change (see section 2, point 7). Restoring an old version replaces the whole content with that version (that is what restore means); the state before the restore stays in history and can be restored again.
- `If-Match` is optional.
- Subject/passage references are validated on item APIs only, not by foreign keys (see decision 3).
- The migration was run on the in-memory engine only; it still needs a dry run on a copy of the development database, then approval to apply.

## Addendum – deployment-readiness changes

- Item `PUT`/`PATCH`/`DELETE` now **require** a version (`If-Match` or body `rowVersion`): `428` if missing, `409` if stale. This supersedes the earlier "optional / last-write-wins" statements above. Bulk upserts need `rowVersion` for existing ids.
- The multi-instance cache note above is superseded: the content cache now checks the DB content version on every use, so other instances see writes immediately. See `PHASE9_DEPLOYMENT_READINESS_REMEDIATION.md`.
