# Database query optimization report (Phase 9, Stage A)

Read-only analysis. **No index, migration or code was changed.** "Confirmed" = observed in source or in measurements; "Recommendation" = proposal for Stage B.

## 1. How this was measured, and the limits

- The shared development database was **not** queried (the SSH tunnel was down, and the standing rule forbids full-collection or heavy test traffic against it).
- Instead, all 8 migrations were run in a throw-away in-memory PostgreSQL (PGlite) outside the repository, filled with **synthetic** data: 20,000 learners, 600,000 reward rows, 160,000 quiz sessions, 300,000 quiz answers, 60,000 exam attempts, 120,000 saved items, 200,000 read items, 10,400 battles, 80,000 refresh tokens, 200,000 streak days. `EXPLAIN (ANALYZE)` was run on about 26 SELECT statements copied from the repositories. Nothing modifying was explained or executed (the cleanup DELETE was `EXPLAIN` only).
- **Caveat:** PGlite is single-threaded WebAssembly. Absolute milliseconds are slower than native PostgreSQL and must not be read as production numbers. **Relative** comparisons (plan shape, before/after on the same engine) are valid. Production index usage is unknown until `pg_stat_user_indexes` / `pg_stat_statements` are read on the real server (verification SQL is in the audit, section 8).
- Candidate indexes were created **only in the throw-away benchmark database**.
- The `pg_trgm` extension is not available in PGlite, so trigram search indexes were not measured.

## 2. Results: what is fast, what is not

### 2.1 Confirmed: per-user queries are indexed and fast (no action needed)

Rewards history, quiz sessions and answers, exam attempts and analytics, battles for a user and stats, saved/read library, league history, auth lookups (by email, by refresh-token hash, by user): **0.07-0.3 ms each (up to about 1.5 ms)**, all through the existing indexes and primary keys. `Battles: listOpen` about 5 ms. No missing index was found for any user-scoped query. The cleanup DELETE plan uses `auth_refresh_tokens_expiry_idx`.

### 2.2 Confirmed: queries that scale with total table size

| Query (code) | Scale driver | Run A: skewed (29% of ledger rows inside the weekly window) | Run B: uniform (7-day window about 6% of 600k rows) |
|---|---|---|---|
| Weekly leaderboard count | ledger rows in window | about 518 ms | 119-162 ms |
| Weekly leaderboard page | same | about 691 ms | 151-166 ms |
| My leaderboard position | same | about 602 ms | 103-165 ms |
| Monthly leaderboard page | ledger rows in window | about 1255 ms | 212-245 ms |
| Global leaderboard page | `user_stats` rows | about 272 ms | n/a |
| Season-close tier standings | ledger rows in window | about 671 ms | n/a |
| Admin learners list (no search / search) | `user_profiles` rows | about 407 / 221 ms | n/a |
| `League: tierCounts` | active profiles | about 107 ms | 24-31 ms |

These are the only query families whose cost grows with total data volume. Each leaderboard request currently runs the ranked statement **three times** (count, page, "me"), each time aggregating the ledger and ranking all rows.

## 3. Index recommendations

| # | Recommendation | Evidence | Benefit | Cost / risk |
|---|---|---|---|---|
| I1 | `create index reward_xp_window_idx on reward_transactions (created_at) include (user_id, amount) where kind = 'xp'` | Run B, after `vacuum analyze`: weekly count 119-162 to 46-58 ms; weekly page 151-166 to 80-123 ms; my position 103-165 to 42-72 ms (about 2-3x) with an Index Only Scan | Faster weekly leaderboard, season rollups | Write amplification on every xp ledger insert (small); about 1 index of ledger size on disk; must be created `concurrently` in production |
| I2 | **No** index for the monthly window | Run A and B: little or no change when the window is about 25% of the table | none | avoid useless index |
| I3 | **Do not** add a partial index on `user_profiles(user_id) where status='active'` | measured 36-58 ms vs 24-31 ms (worse) | none | rejected |
| I4 | Defer trigram (`pg_trgm`) GIN indexes for admin learner search | search is 220-270 ms at 20,000 learners; `ILIKE '%q%'` across 6 columns cannot use B-tree | worthwhile only above roughly 50-100k learners | extension must be allowed on the managed server; could not be measured here |
| I5 | Keep all existing indexes | no unused/missing evidence | | confirm with `pg_stat_user_indexes` on production before dropping anything |

In Run A the candidate index gave no gain because the window covered 29% of rows and the planner (correctly) chose a sequential scan. This is a data-distribution effect, not a failure of the index; real benefit depends on how much of the ledger falls in the current week.

## 4. Confirmed code-level inefficiencies (from reading the source)

| # | Finding | Where | Effect |
|---|---|---|---|
| Q1 | Every authenticated request runs 2-3 queries: `findProfile`, `sessionActive`, plus `isAdmin` for admin routes | `middleware/auth.js` | about 2-3 round trips of overhead on every call; with pool max 5 this is the dominant load in a busy app |
| Q2 | Leaderboard runs the full ranked CTE three times (count, page, me) with `rank()` over all rows | league repository/service | 3x the cost in 2.2 per leaderboard view |
| Q3 | `closeSeason` inserts each result row and updates each tier in a loop inside one transaction | league service | N+1 statements for N participants; runs rarely but grows linearly and holds a transaction open |
| Q4 | `getLearner` (admin) does 4 sequential count queries | admin service | 4 round trips for one screen |
| Q5 | `listLearners` uses `ILIKE '%q%'` on 6 columns plus `count(*) over()` | admin repository | sequential scan per search (see I4) |
| Q6 | Library `addMany` inserts up to 100 rows one at a time in a transaction | library repository | 100 round trips; one `INSERT ... SELECT unnest(...)` would do |
| Q7 | Battle service re-reads `players`/`answers` several times within one action | battle service | repeated identical reads |
| Q8 | `listAttempts`/`listSubmitted` select the jsonb-heavy attempt columns for list screens | exam repository | transfers `sections`/`section_scores` that a list does not show |
| Q9 | `getSettings` uses `select *` | settings repository | minor; column list would be safer against future wide columns |
| Q10 | All lists use limit/offset and run count plus page (2 queries) | many | offset cost grows with page depth; fine at current sizes |
| Q11 | Quiz `insertAnswer` computes `seq` as `max()+1` in a subselect | quiz repository | serializes concurrent answers per session; harmless at current volume |
| Q12 | `maintain()` (`ensureSeasons`) runs on league requests | league service | extra queries on a read path; could be moved to the existing job runner |
| Q13 | Content is served from an in-memory snapshot with linear `.find/.filter` and a 60-second per-process cache; `invalidate()` only affects the process that handled the publish | `postgres-content.repository.js` | with more than one instance, other instances serve stale content for up to 60 s; per-item lookups are O(n) (fine at 81 questions, not at thousands) |
| Q14 | `express.json({limit:'1mb'})` while the CMS document validator allows 5 MB | `server.js` vs validator | uploads between 1 and 5 MB are rejected by the parser (now a clear 413) before validation; the seed document is 93,646 bytes, so no one is affected yet |

Pool: default size is now 5 against a role limit of 10 (Phase 7). No `SELECT` is made outside a pool client without release; transactions are explicit in repositories.

## 5. Recommendations (Stage B candidates, in priority order)

1. **R1 Merge the three leaderboard statements** into one query that returns page rows, total and "me" (window functions or one CTE reused), cutting leaderboard cost to about one third. No schema change.
2. **R2 Add index I1** (concurrently) if production data shows the weekly window is a small fraction of the ledger; confirm first with `EXPLAIN` on production-like data.
3. **R3 Fold the session check into the profile query** in `requireUser` (one query returning profile status and whether the session is active), or cache the result briefly per access token. With the proposed `auth_sessions` table the check is one primary-key read. Benefit: one fewer round trip on every request.
4. **R4 Batch writes:** `closeSeason` with set-based `INSERT ... SELECT` and `UPDATE ... FROM`; library `addMany` with `unnest`.
5. **R5 Slim list queries** (exam attempts, settings) with explicit column lists.
6. **R6 Content snapshot invalidation across instances:** either a short TTL (already 60 s) accepted and documented, or a version check query (`select max(version)`) on each cache hit. The per-item content tables make a per-item cache feasible.
7. **R7 Weekly points aggregate** (`league_weekly_points(user_id, week_start, xp)` maintained in the same transaction as the ledger insert) only if leaderboard latency stays a problem after R1/R2; this adds a write path and a reconciliation job, so it is not proposed first.
8. **R8 Raise the JSON body limit for the content import route only** (or keep 1 MB and lower the validator to match). Either way the two limits should agree.
9. **R9 Read production statistics** (`pg_stat_statements`, `pg_stat_user_indexes`, table sizes) before any index decision.

## 6. Expected benefit summary

| Change | Expected effect | Confidence |
|---|---|---|
| R1 | leaderboard view cost down by roughly two thirds | high (structural: 3 identical aggregations become 1) |
| I1/R2 | weekly aggregate 2-3x faster on a window of about 6% of the ledger; none at about 25-29% | measured (relative), engine-specific |
| R3 | one round trip fewer per authenticated request | high (structural) |
| R4 | N+1 statements become 1-2 per operation | high (structural) |
| Content tables (see schema) | per-item reads by primary key instead of linear scan; per-item writes of a few hundred bytes instead of rewriting a 94 KB document and copying it to history | structural; not measured |

## 7. Not done on purpose

No index was created in the project; no `EXPLAIN ANALYZE` was run on a modifying statement; no query was run against the shared database; no application code was changed.
