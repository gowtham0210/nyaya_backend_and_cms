# Bulk upload: backend + React CMS (verification report)

Branch `feature/nyaya-kural-backend`. Nothing committed or pushed. No migration. No shared-database write (all tests ran on in-memory PGlite; the CMS end-to-end test starts the real backend on an in-memory database).

## What changed

| File | Change |
|---|---|
| `backend/src/services/cms-items.service.js` | `bulk()` rewritten (same endpoints, same rules); new `bulkActSections()` and `bulkList()`; `inWrite` skips the version bump / history row when nothing was written |
| `backend/src/routes/cms-items.routes.js` | 3 new routes |
| `docs/openapi.yaml` | `BulkResult` schema; all 9 existing bulk entries updated; 3 new entries |
| `cms-web/src/api.ts` | `bulkPost`, `fetchRowVersions`, `contentVersion` |
| `cms-web/src/bulkImport.ts` (new) | builds each request, one-import-at-a-time lock, maps answers to results |
| `cms-web/src/BulkDialog.tsx` | calls the backend; busy state, double-submit guard, partial option, real result panel, reload after success |
| `cms-web/src/store.tsx`, `ui.tsx` | `saveNow()` (pending edits are saved before an import), `saveDisabled` on the modal button |
| tests | `backend/tests/phase10-bulk-upload.test.js` (12), `cms-web/tests/bulk.import.test.ts` (22), one end-to-end test added to `cms-web/tests/api.e2e.test.ts` |

`cms-web/src/bulk.ts` (templates, Excel parsing, duplicate detection) is unchanged, so the Excel templates and columns are the same.

## Category -> endpoint

| CMS upload | Endpoint (`POST /api/v1/admin/cms/...`) | Notes |
|---|---|---|
| Questions | `/questions/bulk` | existing |
| Flashcards | `/flashcards/bulk` | existing |
| Daily tips | `/tips/bulk` | existing |
| Old -> new law | `/old-new/bulk` | rows have no id; identical row = duplicate |
| Law sections (laws) | `/act-sections/bulk` | **new**; item `{actId, rowVersion, section}`; the act's rowVersion is the token |
| Judgments | `/judgments/bulk` | existing |
| Updates | `/feed/bulk` | existing |
| Daily quizzes | `/daily-quizzes/bulk` | existing |
| Battle opponents | `/opponents/bulk` | **new**; stored in the document, matched by name + city; `baseVersion` = content version |
| Weekly league | `/league/bulk` | **new**; same rules; kept sorted by xp |
| Mock exam | `/exams/bulk` with optional `questions: [...]` | the exam and its new questions are saved in ONE transaction |

Unsupported categories: none.

## Behaviour

* JSON only, 1 to 500 items per request (more -> 400; split the file). The Excel file is read in the browser.
* Atomic (default): any invalid / refused item -> nothing saved (400, 409 or 428 with details). Partial (`?partial=true`): valid items are saved, the rest reported.
* Response: `{success, mode, total, created, updated, skipped, failed, errors[], results[], version}`; `results[]` has one entry per submitted item with `status`, `reason`, `code`. `skipped` now means "nothing written and not an error" (identical to the stored item, or an existing duplicate); failures are counted in `failed` (before, `skipped` also counted failures).
* New items need no version; changing an existing item needs its `rowVersion` (428 missing, 409 stale). A concurrent second import with an old rowVersion gets 409 and cannot overwrite the first.
* Retry safety: an item identical to the stored one is skipped whatever rowVersion it carries, so repeating a request whose answer was lost writes nothing. No new content version when nothing was written.
* Every request that writes is one transaction, one content version, one history snapshot, one audit row. Whole-document `PUT /admin/cms/content`, single-item APIs, publish and Flutter contracts are untouched.
* Documented limitation: opponents/league have no per-row version; changing an existing entry needs `baseVersion` = the content version the CMS last read, so any other content change in between makes the import fail with 409 (reload, upload again). Adding new entries never needs it.

## CMS workflow

Download template -> fill -> choose file -> parse + existing duplicate check -> preview (new / updated / duplicates removed / invalid rows) -> Import -> pending edits saved -> current rowVersions read from the server -> backend bulk call -> the dialog shows the server's counts and every failed/skipped record with its reason -> content reloaded from the server. "Imported" is shown only after the backend answered 200; 400/401/403/409/428/5xx/network failures are shown as "Not imported". The Import button is disabled while a request is running and a lock prevents a second call.

## Test results (exact)

| Suite | Result |
|---|---|
| Backend `npm test` | **458 pass, 0 fail** (446 before + 12 new) |
| `phase10-bulk-upload.test.js` | 12/12: every item category, update/retry/skip, missing + stale rowVersion, concurrent import, invalid + duplicate ids, old-new duplicates, references, exam + questions rollback, act sections, opponents/league, authorization (401/403), 500 and 501 items, history/compat |
| CMS `npx vitest run` | **51 pass, 0 fail** (28 before + 22 unit + 1 end-to-end) |
| CMS `npx tsc --noEmit` | clean |

Not tested: the dialog in a real browser (no DOM test tooling in the project; the dialog logic that matters is in `bulkImport.ts`, which is tested), a run against the shared database, Bruno requests for the 3 new endpoints (not added).

## Known limitations

1. Dialog rendering and "content refresh after success" (`reload()`) are covered by code reading and type-check, not an automated UI test.
2. Large Excel files must be split at 500 rows per kind; the CMS currently sends one request (it reports the server's 400).
3. The opponents/league `baseVersion` rule above.
4. Cancel during a running import closes the dialog but the request still completes; the lock stops a second one.

## Verdict

**GO** for merge to the feature branch and a manual browser check on a non-production backend. For production: run the CMS bulk upload once against a staging copy first (the shared database was not written by this work).

## Addendum: Excel file upload to the API

`POST /api/v1/admin/cms/<resource>/bulk-file` (multipart, field `file`, `.xlsx`, 5 MB) for `questions, flashcards, tips, old-new, act-sections, judgments, feed, daily-quizzes, opponents, league, exams`; optional `?partial=true`. Files: `backend/src/services/bulk-excel.service.js` (JS port of the CMS parser and duplicate rule, same template columns), routes in `cms-items.routes.js`, new dependencies `multer` and `xlsx` (backend `package.json` / lock). Rows go through the same bulk service as the JSON endpoints.

* Atomic (default): a row that cannot be imported refuses the whole file (400 with Excel row numbers). Partial: good rows saved, others listed.
* Duplicates (2+ matching key fields) are skipped and listed; uploading the same file again writes nothing.
* A file has no rowVersion, so a row with an existing id replaces the stored item as it is inside the transaction (no 409/428 for file uploads). Use the JSON endpoints when you need the version check.
* Judgments: the CMS falls back to two hard-coded question ids when the column is empty; the API does not (empty list).
* Response = JSON bulk result + `row` on each record + `file {name, kind, duplicates, parseErrors}`.

**Bug found and fixed while adding this:** the JSON bulk endpoints rejected `null` fields (`passageId: null`, `section: null`, `memoryTrick: null`) that the CMS parser produces for questions, so a CMS question upload would have failed with 400. Bulk now treats `null` as "not set", and the CMS client also drops nulls before sending. The earlier CMS tests did not cover questions; they do now.

Tests: backend `npm test` **467 pass, 0 fail** (+8 file-upload tests in `phase10-bulk-file.test.js`, +1 null test); CMS `npx vitest run` **52 pass, 0 fail**, `tsc` clean. Not tested: real Excel files saved by Excel/LibreOffice (tests build the files with the same library), the shared database.
