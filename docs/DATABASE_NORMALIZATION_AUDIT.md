# Database normalization audit (Phase 9, Stage A)

Read-only analysis. Nothing in the database, migrations, application code, React CMS or Flutter app was changed.

## 0. How this audit was done, and what it is based on

| Source | Used for |
|---|---|
| `backend/migrations/001`-`008` (the migrations applied to the development database) | the schema: every table, column, key, constraint and index |
| The same migrations executed in a throw-away in-memory PostgreSQL (PGlite), then read through `information_schema`, `pg_constraint`, `pg_indexes` | confirming the migrations create exactly the schema described here |
| `backend/src/**` (repositories, services, validators) | how each column is written and read, which columns are derived, which are duplicated |
| `backend/src/data/seed/cms-content.json` (the bundled CMS document, 93,646 bytes) | the real shape of `cms_content.data` and its internal references |
| `backend/src/db/integrity.js` | the consistency rules the project already enforces |

**Limitation, stated plainly:** the shared development database was **not queried** in this stage (the SSH tunnel is not running and the stage is read-only on code). The schema below is what the migrations define; if someone changed the shared database by hand, the table list could differ. A read-only comparison query is given in section 8 so you can confirm against the live database in one step. The legacy table `public.admins` comes from the CMS developer's Supabase schema, not from these migrations.

Naming: `user_profiles` is the identity table (there is no `users` table). `auth_accounts` is the login for one profile.

Terms used for findings:
- **CONFIRMED** = shown by the migration SQL and/or the application code, with the column names given.
- **OBSERVATION** = true, but not a violation of the normal form being discussed.
- **RECOMMENDATION** = a proposal; not a defect.

## 1. Current architecture in one paragraph

23 tables in schema `public`, all with row-level security enabled and no policies (only the backend's own connection can use them). Every learner-owned table references `user_profiles(user_id)` with `ON DELETE CASCADE`, so user data is isolated by `user_id`. Learning content is **not in relational tables**: the CMS-editable content (questions, flashcards, tips, old-to-new map, acts and sections, feed, judgments, exams, daily quizzes) is **one JSONB document** in `cms_content.data` (row `id = 1`), plus a full copy of every published version in `cms_content_history`. Content that the CMS does not edit (goals, subjects, chapters, rights packs, case stories, maxims, passages, achievements) is a bundled file, `builtin.json`. The backend reads the document into an in-memory snapshot (cached 60 s per process) and every content endpoint searches that snapshot in JavaScript. Learner tables therefore store content ids (`question_id`, `exam_id`, `item_id`, `achievement_id`, ...) as plain `text` with no foreign key, because there is nothing relational to point at.

## 2. Table inventory (actual schema)

PK = primary key, FK = foreign key (all FKs listed in section 2.3), UQ = unique, CK = check.

### 2.1 Tables, keys and JSONB columns

| # | Table | Primary key | Other unique keys | JSONB columns (purpose) | Rows are |
|---|---|---|---|---|---|
| 1 | `user_profiles` | `user_id` | | none | one per user (identity + profile) |
| 2 | `user_settings` | `user_id` | | none | one per user |
| 3 | `saved_items` | `(user_id, item_type, item_id)` | | none | bookmarks |
| 4 | `read_items` | `(user_id, item_type, item_id)` | | none | read marks |
| 5 | `quiz_sessions` | `id` | | `question_ids` (ordered ids served) | one per quiz played |
| 6 | `quiz_session_answers` | `(session_id, question_id)` | | none | one answer per question |
| 7 | `user_stats` | `user_id` | | none | running totals per user |
| 8 | `streak_days` | `(user_id, day)` | | none | one per active day |
| 9 | `reward_transactions` | `id` | `(user_id, kind, reason, source_type, source_id)` | none | append-only XP/coin ledger |
| 10 | `user_achievements` | `(user_id, achievement_id)` | | none | progress per achievement |
| 11 | `exam_attempts` | `id` | partial UQ `(user_id, exam_id) WHERE status='in_progress'` | `sections`, `section_scores` | one per mock-test attempt |
| 12 | `exam_attempt_answers` | `(attempt_id, question_id)` | | none | answers of an attempt |
| 13 | `league_memberships` | `user_id` | | none | current league tier of a user |
| 14 | `league_seasons` | `id` | `starts_at` | none | weekly seasons |
| 15 | `league_season_results` | `(season_id, user_id)` | | none | permanent league history |
| 16 | `battles` | `id` | `invite_code` | `question_ids` | one per battle |
| 17 | `battle_players` | `(battle_id, user_id)` | | none | per-player state |
| 18 | `battle_answers` | `(battle_id, user_id, round)` | | none | one answer per player per round |
| 19 | `auth_accounts` | `user_id` | partial UQ `email WHERE email IS NOT NULL` | none | login credentials |
| 20 | `auth_refresh_tokens` | `id` | `token_hash` | none | rotating refresh tokens |
| 21 | `auth_password_resets` | `id` | `token_hash` | none | single-use reset tokens |
| 22 | `cms_content` | `id` (always 1) | | **`data` = the whole CMS document** | one row |
| 23 | `cms_content_history` | `id` (identity) | `version` | **`data` = a full copy of each published document** | one per publish |
| (legacy) | `admins` | `user_id` | | none | CMS developer's old admin list; not in the migrations; read only as a fallback by `users.repository.isAdmin` |

### 2.2 Check constraints worth knowing (they already encode domain rules)

`user_profiles.status in ('active','deactivated','deleted')`, `bio <= 80 chars`; `user_settings` ranges for theme, hours, minutes, goals; `item_type in (question, law, feed, judgment, tip)`; `quiz_sessions.kind`, `status`, `total > 0`; `reward_transactions.kind in ('xp','coins')`, `amount <> 0`; `exam_attempts.status`, `expires_at > started_at`, marks `> 0`; `league_*.tier_index between 0 and 5`; `battles` status/outcome, `opponent_id <> creator_id`, and "an active or completed battle has two players"; `auth_accounts` e-mail format, password-hash format, "a guest has no credentials", "an admin is not a guest"; `auth_refresh_tokens` hash format and revoke-reason set; `cms_content.id = 1`, `jsonb_typeof(data) = 'object'`.

### 2.3 Foreign keys (27)

All learner tables to `user_profiles(user_id)` (`ON DELETE CASCADE`) except `battles.winner_id` (`SET NULL`); `auth_accounts.user_id` to `user_profiles`; `auth_refresh_tokens.user_id` and `auth_password_resets.user_id` to `auth_accounts`; `auth_refresh_tokens.replaced_by` to itself; `quiz_session_answers.session_id` to `quiz_sessions`; `streak_days.session_id` to `quiz_sessions` (`SET NULL`); `exam_attempt_answers.attempt_id` to `exam_attempts`; `league_season_results.season_id` to `league_seasons`; `battle_players.battle_id` to `battles`; `battle_answers(battle_id, user_id)` to `battle_players`; `cms_content.updated_by` and `cms_content_history.updated_by` to `auth_accounts` (`SET NULL`).

**There is no foreign key to any content entity** (question, exam, judgment, lesson, subject, goal, achievement, passage), by necessity: those live in JSON.

## 3. Normal-form analysis, table by table

Definitions applied: **1NF** atomic values, no repeating groups or arrays that carry several facts; **2NF** (given a composite key) no non-key column depends on only part of the key; **3NF** no non-key column depends on another non-key column (no transitive dependency). A column that is derived by a calculation from other rows (a stored total) is *redundancy*, but it is not by itself a functional-dependency violation; those are listed separately as "controlled denormalization".

Legend: OK = satisfied; **VIOLATED (design choice)** = formally violated but deliberate and documented in the migration or code; **VIOLATED** = violated and not clearly deliberate.

| Table | 1NF | 2NF | 3NF | Findings (all CONFIRMED unless marked) |
|---|---|---|---|---|
| `user_profiles` | OK | OK (single-column key) | OK | `email` duplicates `auth_accounts.email` (cross-table redundancy, guarded by an integrity check, see 3.1). `goal_id` duplicates `user_settings.goal_id` (3.1). `deleted_at` is set exactly when `status = 'deleted'`, but no CHECK ties them. |
| `user_settings` | OK | OK | OK | `goal_id` second copy of the profile goal. |
| `saved_items`, `read_items` | OK | OK (`created_at`/`read_at` depend on the whole key) | OK | `item_id` is a polymorphic text reference with no FK (referential integrity impossible while content is JSON). The two tables are structurally identical. |
| `quiz_sessions` | **VIOLATED (design choice)**: `question_ids` is an array of ids | OK | OK by FDs; `total` = length of `question_ids` is derived | `question_ids` is a deliberate snapshot of what was served; `total`, `correct`, `score`, `time_taken_seconds`, `local_day` are results stored at completion. |
| `quiz_session_answers` | OK | OK (`seq`, `chosen_index`, `is_correct`, `answered_at` depend on the whole key) | OK | `is_correct` is derived from content that can later change; storing it is a justified history snapshot. |
| `user_stats` | OK | OK | OK by FDs | Controlled denormalization: `xp_total`, `coins_total` (sums of `reward_transactions`), `questions_answered`, `correct_answers`, `sessions_completed` (from sessions), `current_streak`, `longest_streak`, `last_activity_date` (from `streak_days`). `integrity.js` already asserts `xp_total = sum(xp ledger)`. |
| `streak_days` | OK | OK | OK | |
| `reward_transactions` | OK | OK | OK | `source_type`/`source_id` polymorphic (quiz_session, exam_attempt, battle, daily): no FK; `integrity.js` checks orphans. `reason` is free text, no domain table. |
| `user_achievements` | OK | OK | OK | `achievement_id` points at `builtin.json`, no FK. |
| `exam_attempts` | **VIOLATED (design choice)**: `sections`, `section_scores` are nested JSON | OK | **VIOLATED (design choice)**: `exam_id -> exam_kind, title, duration_min, correct_marks, negative_marks` | The migration says these are snapshotted on purpose "so editing an exam in the CMS never changes an attempt that is already running or finished". `total_questions` derives from `sections`. `correct`, `wrong`, `skipped`, `score`, `max_score` derive from the answers and are stored at submit. |
| `exam_attempt_answers` | OK | OK | OK | `is_correct` filled at submit (snapshot). |
| `league_memberships` | OK | OK | OK | |
| `league_seasons` | OK | OK | OK | `ends_at` is determined by `starts_at` (a candidate key), which is allowed in 3NF. `status = 'closed'` and `processed_at is not null` say the same thing. |
| `league_season_results` | OK | OK | **VIOLATED** | see 3.2 |
| `battles` | **VIOLATED (design choice)**: `question_ids` array | OK | OK by FDs | `winner_id`, `outcome` are derivable from `battle_players.score`; `creator_id`/`opponent_id` repeat the two `battle_players` rows (queries use both). |
| `battle_players` | OK | OK | OK | `score`, `correct` are sums of `battle_answers` kept for speed. |
| `battle_answers` | OK | **VIOLATED** | OK | see 3.3 |
| `auth_accounts` | OK | OK | OK | `email` duplicated in `user_profiles`. |
| `auth_refresh_tokens` | OK | OK | **VIOLATED** | see 3.4 |
| `auth_password_resets` | OK | OK | OK | |
| `cms_content` | **VIOLATED (design choice)**: one JSONB document holds many entities | n/a | n/a | see section 4 |
| `cms_content_history` | **VIOLATED (design choice)**: whole-document copies | OK | OK | `updated_by_email` copies `auth_accounts.email` on purpose (survives deletion of the account); a CHECK requires it. |

### 3.1 Cross-table redundancy (CONFIRMED)

1. **`user_profiles.goal_id` and `user_settings.goal_id`** are two stored copies of one fact (the learner's exam goal). Evidence: `profile.service.js` writes `profiles.goal_id` (patch `goalId`), `settings.service.js` writes `settings.goal_id` (patch `goalId`), through different endpoints (`PATCH /me`, `PATCH /me/settings`) with no synchronisation. **Update anomaly:** after `PATCH /me {goalId:'aibe'}` the settings copy still says `clat`. Which one a client reads depends on the endpoint.
2. **`user_profiles.email` and `auth_accounts.email`**. `integrity.js` ("profile e-mail matches the login e-mail") treats a mismatch as an error, so the duplication is known and policed. Today `PATCH /me` accepts `email` (profile validator), so the two can diverge between integrity runs. For legacy Supabase users who have no `auth_accounts` row yet, the profile copy is the only one.

### 3.2 `league_season_results`: transitive dependency (CONFIRMED)

Key: `(season_id, user_id)`. Non-key columns: `tier_index, points, final_rank, participants, zone, applied, new_tier_index`.

Functional dependencies visible in `league.service.js closeSeason` and `league.repository.js insertResult`:
- `(season_id, user_id) -> tier_index`
- `(season_id, tier_index) -> participants` (it is `standings.length` of the tier, the same number on every row of that tier in that season)
- `(final_rank, participants) -> zone`; `(zone, applied, tier_index) -> new_tier_index`

`participants` depends on the non-key column `tier_index` together with part of the key: a **transitive dependency (3NF violation)**. Anomalies: the value is repeated on every result row of a tier (redundancy); a correction would have to touch all rows; deleting users (the cascade on `user_id`) leaves the remaining rows with a `participants` that still counts the deleted ones (this is historically correct, so the practical risk is low). The table is write-once history, so the violation is cheap, but it is a real violation.

### 3.3 `battle_answers`: partial dependency (CONFIRMED)

Key: `(battle_id, user_id, round)`. `question_id` is **not** per player: `battle.service.js` takes `b.questionIds[me.currentRound - 1]` for both players and rejects an answer whose question is not that one. So `(battle_id, round) -> question_id`, a proper subset of the key: a **2NF violation**. Redundancy: the same question id is stored twice per round (once per player). It is also unconstrained: nothing in the database stops a stored `question_id` that disagrees with `battles.question_ids`.

### 3.4 `auth_refresh_tokens`: transitive dependency (CONFIRMED)

Key: `id`. `family_id` is the login session (`auth.service.issueSession`); every token of a family belongs to one user and (carried through `device: device || row.device`) one device. So `id -> family_id -> user_id, device`, a **3NF violation**: user and device are facts about the session, repeated on every rotated token. The session itself has no row of its own (so, for example, the Phase 7 revocation check has to query the token table by `family_id`).

### 3.5 Tables that are in 3NF with no findings

`streak_days`, `league_memberships`, `league_seasons`, `auth_password_resets`, `exam_attempt_answers`, `quiz_session_answers`, `reward_transactions`, `user_achievements`, `battle_players` (apart from the derived score counters), `saved_items`, `read_items`.

### 3.6 Controlled denormalization (OBSERVATION, keep)

Stored aggregates are written in the same transaction as their source rows and are the reason many reads are fast: `user_stats.xp_total` (checked against the ledger by `check:integrity`), streak counters, `battle_players.score`, `exam_attempts.correct/wrong/skipped/score`. They are **not** recommended for removal. They should keep their reconciliation checks (currently only XP and coins are reconciled; the streak, answer counters and battle score are not).

## 4. `cms_content.data`: the JSONB document

### 4.1 What it contains (measured on the bundled document)

| Key | Items | Item shape | Notes |
|---|---|---|---|
| `questions` | 81 | `id, subjectId, topic, stem, options[4], answer, explanation, refs[], passageId, section, difficulty, chosenPct, memoryTrick` | ids unique (81/81) |
| `flashcards` | 12 | `id, front, back, subjectId, ref` | |
| `tips` | 6 | `id, title, body, ref, category, date, example` | |
| `oldNew` | 20 | `oldRef, newRef, topic, change` | **no id**; identified only by position |
| `acts` | 7 | `id, code, title, subtitle, year, replaces, kind, sections[]` | 72 sections nested inside the acts (coi 21, bns 20, bnss 12, bsa 4, ica 8, rti 4, cpa 3) |
| `feed` | 12 | `id, kind, title, summary, body, date, readMin, source, court, tags[], takeaway` | |
| `judgments` | 6 | `id, title, court, date, bench, citation, summary, facts, issue, held, whyItMatters, outcome, readSeconds, questionIds[]` | |
| `exams` | 6 | `id, kind, title, subtitle, durationMin, sections[{name, questionIds[]}], instructions, correctMarks, negativeMarks, freeToAttempt, pastPaper, participants` | 109 question references in total |
| `dailyQuizzes` | 1 | `id, date, title, chip, questionIds[], minutes, xp` | |
| `featuredJudgmentId` | scalar | | reference to a judgment |
| `opponents`, `league` | 4, 30 | demo leaderboard names and XP | **not read by the backend** (`content-document.js` keeps unknown keys); fixtures from the Flutter seed |

### 4.2 Findings about the document (CONFIRMED by inspection)

1. **Nested one-to-many inside one value:** `acts[].sections[]` (parent/child), `exams[].sections[].questionIds[]` (exam to section to question).
2. **Many-to-many hidden in arrays:** exam sections, judgments and daily quizzes each reference questions by id (`questionIds`). Measured integrity today: 0 of the 109 exam references, 0 judgment references and 0 daily-quiz references point at a missing question. Nothing enforces that: a question can be deleted from the document while still referenced, and the document would still validate.
3. **A reference that is already broken:** 27 of the 81 questions use `subjectId: "clat"`, which is not a built-in subject. The publish warning says so (`27 question(s) use subjectId "clat", which is not a built-in subject`). This is a real referential-integrity defect that a foreign key would have refused.
4. **Multivalued fields:** `questions.options`, `questions.refs`, `feed.tags`, `exams.instructions`. These are ordered or tag-like lists always read together with their parent.
5. **`oldNew` has no key.** Duplicates and ordering depend on array position.
6. **The whole document is the unit of change.** Consequences measured or visible in code: every edit rewrites ~94 KB; two admins editing different flashcards conflict (`409 VERSION_CONFLICT`); each publish stores a full second copy in `cms_content_history`; `express.json({limit:'1mb'})` limits the request while the validator allows 5 MB, so a document over 1 MB could never be published (today's headroom is about 10x); there is no per-item audit trail (history shows document versions and a note only).
7. **Dates are free text** (`"3 Dec 2026"`, `""`), so no date type can be assumed.

### 4.3 What should stay flexible (do not turn into tables)

The audit does not assume every JSON field must become a table. Recommended to keep as a value inside its row (array or JSONB):
- `questions.options` (2-6 ordered strings, always loaded with the question, answer is an index into it) as a `text[]` with a CHECK that `answer < cardinality(options)`;
- `questions.refs`, `feed.tags`, `exams.instructions`, act-section `keywords` as `text[]`;
- display-only free text (`facts`, `held`, `plain`, ...);
- `cms_content_history.data` (an immutable snapshot is the point of a history).

Recommended to become tables: the entity lists (questions, flashcards, tips, old/new pairs, acts and their sections, feed items, judgments, exams, daily quizzes) and the **links** between them (exam to section to question, judgment to question, daily quiz to question), because those are the places where integrity, per-item editing and querying matter. The target design is in `PROPOSED_DATABASE_SCHEMA.md`.

## 5. Summary of confirmed violations

| # | Where | Form | Severity | Evidence |
|---|---|---|---|---|
| 1 | `battle_answers.question_id` | 2NF (partial dependency on `(battle_id, round)`) | medium: stored twice, no integrity | `battle.service.js` |
| 2 | `league_season_results.participants` | 3NF (transitive via `tier_index`) | low: write-once history | `league.service.js closeSeason` |
| 3 | `auth_refresh_tokens.user_id/device` via `family_id` | 3NF | low-medium: no session row | `auth.service.js issueSession` |
| 4 | `user_profiles.goal_id` vs `user_settings.goal_id` | cross-table duplicate, **update anomaly** | **medium: two sources of truth** | two services write separately |
| 5 | `user_profiles.email` vs `auth_accounts.email` | cross-table duplicate | medium: policed by a check | `integrity.js` |
| 6 | `cms_content.data` entity lists and nested arrays | 1NF (repeating groups) | **high as content grows** | section 4 |
| 7 | `quiz_sessions.question_ids`, `battles.question_ids`, `exam_attempts.sections` | 1NF (arrays) | low: deliberate snapshots, but unenforced references | migrations 003, 005, 006 |
| 8 | `exam_attempts.exam_kind/title/duration_min/...` | 3NF | none: documented snapshot | migration 005 |
| 9 | No FKs from learner tables to content | integrity gap | medium | all `*_id text` content references |
| 10 | 27 questions with unknown `subjectId "clat"` | broken reference | medium: data defect | publish warning |

Not violations (do not "fix"): stored counters and results listed in 3.6, the exam snapshot columns, `cms_content_history.updated_by_email`.

## 6. Anomalies the current design allows

- **Update:** changing a learner's goal in one place leaves the other (4). Renaming a content id requires editing the id everywhere it is referenced as text (saved items, read items, quiz answers, exam answers, battle answers, rewards): there is no cascade, so such a rename would orphan learner history.
- **Insertion:** a question can be added to an exam section, a judgment or a daily quiz before it exists in `questions`; the document validator checks unique ids but not these references.
- **Deletion:** deleting a question from the document leaves learner rows (`saved_items`, `quiz_session_answers`, `exam_attempt_answers`) pointing at a missing id; the app tolerates it ("Question is no longer available", 410), but the data cannot be reported on.

## 7. What is already good

Strict key discipline on learner tables (composite keys prevent duplicate answers and duplicate saves), append-only reward ledger with an idempotency key, partial unique index for "one running attempt", account constraints, hashed tokens only, consistent cascade rules, row-lock based concurrency in services, and a read-only integrity checker. The weak spot is content, not learner data.

## 8. Verify against the live database (read-only, optional)

Run in pgAdmin against the development database to confirm it matches the migrations:

```sql
select table_name from information_schema.tables where table_schema = 'public' order by 1;           -- expect 23 (+ admins)
select conrelid::regclass, conname, contype from pg_constraint where connamespace = 'public'::regnamespace order by 1, 3, 2;
select tablename, indexname from pg_indexes where schemaname = 'public' order by 1, 2;
select version, jsonb_array_length(data->'questions') as questions, jsonb_array_length(data->'flashcards') as flashcards,
       pg_column_size(data) as bytes from public.cms_content;
-- derived-data check that the project already uses:
select count(*) from public.user_stats s where s.xp_total <> coalesce((select sum(amount) from public.reward_transactions t where t.user_id = s.user_id and t.kind = 'xp'), 0);
```
