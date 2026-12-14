# Phase 9 / B1: query optimization results

Scope: application-level query changes only. **No schema change, no index, no migration.** API responses are unchanged. All changes are covered by `backend/tests/phase9-b1-optimization.test.js` (7 tests); the full suite is 376/376 (369 baseline + 7).

## Changes (validated against the code, not taken blindly from Stage A)

| # | Change | Files | Before | After |
|---|---|---|---|---|
| 1 | **Authentication: profile and session in one query.** `findProfileWithSession(userId, sid)` returns the profile plus `exists(...)` for the unrevoked, unexpired refresh token of the session. Revocation semantics are unchanged: status checks (deleted/deactivated) still come first, then a non-UUID `sid` is `INVALID_TOKEN`, then an inactive session is `SESSION_REVOKED`. | `middleware/auth.js`, `repositories/users.repository.js` | 2 queries per authenticated request (+1 for admin routes) | 1 query (+1 for admin routes) |
| 2 | **Leaderboard: one ranking pass.** Total, page and "me" come from one statement where the ranked CTE is referenced three times (PostgreSQL materializes it once). Total is still returned past the last page. | `repositories/league.repository.js` | 3 statements, ranking computed 3 times | 1 statement, ranking computed once |
| 3 | **Season close: set-based.** Standings for all 6 tiers come from one pass (`rank() over (partition by tier_index ...)`, participants = `count(*) over (partition by tier_index)`); results are inserted with one `INSERT ... SELECT FROM unnest(...)` and tier moves with one `UPDATE ... FROM unnest(...)`. Standings are still read before anyone moves. Still one transaction under the season row lock; closing twice is a no-op. | `repositories/league.repository.js`, `services/league.service.js` | 6 ranking passes + 2 statements per participant | 1 ranking pass + 2 statements total |
| 4 | **Library bulk add** (`/me/read/bulk`, bulk save): single `INSERT ... SELECT FROM unnest(...) ON CONFLICT DO NOTHING`; duplicates in the batch and already-stored items are ignored as before. | `repositories/library.repository.js` | up to 100 statements in a transaction | 1 statement |
| 5 | **Admin learner detail:** the four activity counts in one statement. | `services/cms.service.js` | 4 sequential queries | 1 query |
| 6 | **Exam lists do not read the `sections` snapshot.** History list and the comparison query select a slim column list; analytics (`/me/exam-stats`) additionally selects only `section_scores`. Attempt detail routes still read the full row. | `repositories/exam.repository.js`, `services/exam.service.js` | jsonb snapshot read for every row of every list | not read |

## Reviewed and deliberately not changed
- `getSettings select *`: the table is narrow and fixed; no measurable effect.
- `quiz insertAnswer` `max()+1`: concurrency-safe by the per-session key; harmless at current volume.
- `maintain()` on league reads: cheap when seasons exist; moving it to the job runner changes behaviour (a missed week would not be recorded until the job runs).
- Battle repeated reads: each repeat sits inside different state transitions; merging risks stale reads. No test-backed change made.
- Admin learner search (`ILIKE '%q%'`): needs trigram indexes (schema change), deferred to the index review in B4.
- `express.json` 1 MB vs validator 5 MB: addressed in B2 (content import route).

## Evidence
- Statement counts are asserted by tests (`captureSql`): auth profile+session = 1 statement and no separate session query; leaderboard ranking CTE evaluated once per request, with identical page, total and "me" and correct page-past-end total; season close = 1 ranking pass, 1 result insert, at most 1 tier update, identical zones/ranks/promotion, idempotent re-close; bulk add = 1 insert, idempotent, other users untouched; learner detail = 1 count statement; list queries contain no `sections` column.
- Revocation regression: `phase7-safety` tests (logout, logout-all, password change, deactivation) still pass unchanged.
- **Timing:** no new timing numbers are claimed. The Stage A synthetic benchmark (throw-away in-memory engine) predicted the leaderboard cost to fall by roughly the ratio of statements; that is structural, not a production measurement. A before/after run on production-like data is part of B4 only if a representative copy is available.

## Rollback
Pure code change. Revert the listed files (or `git checkout` them) to restore the previous behaviour; no data or schema is affected.
