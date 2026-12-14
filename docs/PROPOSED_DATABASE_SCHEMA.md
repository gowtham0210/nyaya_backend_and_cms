# Proposed normalized database schema (Phase 9, Stage A: design only)

**Nothing here is applied.** No migration exists for it and none will be created until Stage B is approved. The SQL in this file is a specification written for review; it has not been run against any database and column details may change during review. Findings that motivate each change are in [DATABASE_NORMALIZATION_AUDIT.md](DATABASE_NORMALIZATION_AUDIT.md) (section numbers are cited as "Audit 3.3"). The migration order and rollback are in [DATABASE_MIGRATION_PLAN.md](DATABASE_MIGRATION_PLAN.md); the CMS API built on this schema is in [CMS_CRUD_API_DESIGN.md](CMS_CRUD_API_DESIGN.md); diagrams are in [DATABASE_ER_DIAGRAM.md](DATABASE_ER_DIAGRAM.md).

## 1. Design principles

1. **Additive first.** New tables are created beside the old structures. Old columns and the JSONB document stay until the new path is verified (expand, migrate, contract).
2. **Target 3NF, keep deliberate snapshots.** Three kinds of denormalization stay on purpose and are documented in the schema comments: (a) history snapshots (`exam_attempts` copy of the exam rules, `cms_content_history.updated_by_email`), (b) stored results written in the same transaction as their source rows (`user_stats`, `battle_players.score`, `exam_attempts.score`), (c) the append-only `cms_content_history`.
3. **Learner data isolation is untouched.** Every learner-owned table keeps `user_id` in its key or as a not-null foreign key to `user_profiles(user_id)`. No content table carries a `user_id`; no learner table is merged with another learner's rows. Progress, streaks, rewards, leagues and mock-test history keep their current keys and meaning.
4. **Content ids stay text slugs** (`bns-103`, `clat-4`, `puttaswamy`). They are already stored in learner history and in the Flutter app; they are never replaced by surrogate keys in any API.
5. **Not CMS-editable content stays out of scope** (goals, subjects, chapters, rights packs, case stories, maxims, passages, achievements remain in `builtin.json`), except for the small reference tables in 2.1 that are needed so foreign keys can exist. Making them editable is a separate decision.
6. **Text is `text`, bounded by CHECKs;** ids are `text`; timestamps are `timestamptz`; flags are `boolean`; small enumerations are `text` with a CHECK (the existing convention; no PostgreSQL enum types, which are hard to alter).

## 2. Content domain (new tables; replaces the entity lists inside `cms_content.data`)

### 2.1 Reference tables seeded from `builtin.json` (read-only to the CMS)

```sql
create table content_goals    (id text primary key, code text not null, title text not null, subtitle text not null default '');
create table content_subjects (id text primary key, code text not null, title text not null, subtitle text not null default '');
create table content_passages (id text primary key, title text not null, body text not null);
```
Purpose: lets `cms_questions.subject_id`, `cms_questions.passage_id`, `user_profiles.goal_id` be real foreign keys. Seeded by a script from the same `builtin.json` the backend already ships; they are **not** exposed for editing. The 27 questions with `subjectId = 'clat'` need a decision before the FK can exist (see the migration plan, "data defects").

### 2.2 Editable content

```sql
-- every cms_* row: created_at/updated_at timestamptz not null default now(), updated_by uuid null references auth_accounts(user_id) on delete set null,
-- and a row version used for optimistic concurrency:  row_version integer not null default 1 check (row_version >= 1)

create table cms_questions (
  id            text primary key check (id ~ '^[a-z0-9][a-z0-9._-]{0,99}$'),
  subject_id    text references content_subjects (id),              -- null only while the 'clat' defect is open
  topic         text not null check (char_length(topic) between 1 and 200),
  stem          text not null check (char_length(stem) between 1 and 4000),
  options       text[] not null check (cardinality(options) between 2 and 6),
  answer_index  smallint not null check (answer_index >= 0),
  explanation   text not null default '',
  refs          text[] not null default '{}',
  passage_id    text references content_passages (id),
  section       text not null default '',
  difficulty    smallint check (difficulty between 1 and 5),
  chosen_pct    smallint check (chosen_pct between 0 and 100),
  memory_trick  text,
  constraint cms_questions_answer_in_range check (answer_index < cardinality(options))
);
create index cms_questions_subject_idx on cms_questions (subject_id);
create index cms_questions_passage_idx on cms_questions (passage_id) where passage_id is not null;

create table cms_flashcards (
  id text primary key, front text not null check (char_length(front) between 1 and 500),
  back text not null check (char_length(back) between 1 and 2000),
  subject_id text references content_subjects (id), ref text not null default ''
);

create table cms_tips (
  id text primary key, title text not null, body text not null, ref text not null default '',
  category text not null default '', display_date text not null default '', example text not null default ''
);

create table cms_old_new (                                  -- gets a key it never had
  id bigint generated always as identity primary key,
  old_ref text not null, new_ref text not null, topic text not null default '', change text not null default '',
  unique (old_ref, new_ref)
);

create table cms_acts (
  id text primary key, code text not null, title text not null, subtitle text not null default '',
  year smallint check (year between 1000 and 2999), replaces text not null default '', kind text not null default ''
);
create table cms_act_sections (
  id text primary key, act_id text not null references cms_acts (id) on delete cascade,
  position integer not null check (position >= 0), number text not null, title text not null,
  plain text not null default '', part text not null default '', old_ref text not null default '', keywords text[] not null default '{}',
  unique (act_id, position), unique (act_id, number)
);

create table cms_feed_items (
  id text primary key, kind text not null, title text not null, summary text not null default '', body text not null default '',
  display_date text not null default '', read_min smallint check (read_min >= 0), source text not null default '', court text not null default '',
  tags text[] not null default '{}', takeaway text not null default ''
);

create table cms_judgments (
  id text primary key, title text not null, court text not null default '', display_date text not null default '', bench text not null default '',
  citation text not null default '', summary text not null default '', facts text not null default '', issue text not null default '',
  held text not null default '', why_it_matters text not null default '', outcome text not null default '', read_seconds integer check (read_seconds >= 0)
);
create table cms_judgment_questions (
  judgment_id text not null references cms_judgments (id) on delete cascade,
  question_id text not null references cms_questions (id) on delete restrict,
  position integer not null check (position >= 0), primary key (judgment_id, question_id), unique (judgment_id, position)
);

create table cms_exams (
  id text primary key, kind text not null check (kind in ('clat','aibe','judiciary')), title text not null, subtitle text not null default '',
  duration_min integer not null check (duration_min > 0), correct_marks numeric(8,3) not null check (correct_marks > 0),
  negative_marks numeric(8,3) not null default 0 check (negative_marks >= 0), free_to_attempt boolean not null default true,
  past_paper boolean not null default false, participants integer not null default 0 check (participants >= 0), instructions text[] not null default '{}'
);
create table cms_exam_sections (
  id bigint generated always as identity primary key, exam_id text not null references cms_exams (id) on delete cascade,
  position integer not null check (position >= 0), name text not null, unique (exam_id, position)
);
create table cms_exam_section_questions (
  section_id bigint not null references cms_exam_sections (id) on delete cascade,
  question_id text not null references cms_questions (id) on delete restrict,
  position integer not null check (position >= 0), primary key (section_id, question_id), unique (section_id, position)
);

create table cms_daily_quizzes (
  id text primary key, quiz_date date, title text not null, chip text not null default '',
  minutes smallint not null check (minutes > 0), xp integer not null check (xp >= 0)
);
create table cms_daily_quiz_questions (
  quiz_id text not null references cms_daily_quizzes (id) on delete cascade,
  question_id text not null references cms_questions (id) on delete restrict,
  position integer not null check (position >= 0), primary key (quiz_id, question_id), unique (quiz_id, position)
);

create table cms_settings (                                 -- one row per setting: 'featuredJudgmentId' today
  key text primary key, value text not null default '', updated_at timestamptz not null default now()
);
-- featured judgment: cms_settings('featuredJudgmentId') must exist in cms_judgments (enforced by the API; a trigger is optional)

create table cms_audit_log (                                -- per-item history, replaces "which document version changed what"
  id bigint generated always as identity primary key, entity text not null, entity_id text not null,
  action text not null check (action in ('create','update','delete','restore','import')),
  actor_id uuid references auth_accounts (user_id) on delete set null, actor_email text, changed_at timestamptz not null default now(),
  before jsonb, after jsonb
);
create index cms_audit_entity_idx on cms_audit_log (entity, entity_id, changed_at desc);
create index cms_audit_time_idx on cms_audit_log (changed_at desc);
```

Notes on the choices:
- `on delete restrict` on every link into `cms_questions` means a question that is still part of an exam, judgment or daily quiz **cannot be deleted** (the API turns this into `409 REFERENCED` with the list of referencing items). Today the document would silently keep dangling ids (Audit 4.2 item 2).
- Display dates stay text (`display_date`) because the content uses strings such as `"3 Dec 2026"`; `cms_daily_quizzes.quiz_date` is a real date because the quiz picker needs it (the seed has `""`, stored as null).
- `options` and the other list-valued attributes stay arrays (Audit 4.3). `answer_index < cardinality(options)` is a CHECK the JSON could never express.
- `opponents` and `league` (demo fixtures the backend never reads) are **not** migrated; they remain in the legacy document only.

### 2.3 Legacy compatibility tables (kept during the transition)

`cms_content` and `cms_content_history` stay exactly as they are. During the transition the document is **generated from the tables** on publish/import so history, restore and the existing React CMS keep working; after cut-over they become a read-only archive (Migration plan, step 8).

## 3. Learner domain (changes to existing tables)

### 3.1 Removing duplicate facts (Audit 3.1)

| Change | From | To | Why |
|---|---|---|---|
| Single goal | `user_profiles.goal_id` **and** `user_settings.goal_id` | one column, `user_profiles.goal_id`, with `references content_goals (id)`; `user_settings.goal_id` removed (the settings API keeps returning `goalId`, read from the profile) | removes the update anomaly |
| E-mail | `user_profiles.email` and `auth_accounts.email` | `auth_accounts.email` is the source for backend accounts; `user_profiles.email` stays **only** as the contact copy for legacy users that have no `auth_accounts` row, and gets `check (status = 'deleted' or ...)` unchanged; final removal is a Stage C decision after the Supabase users are imported or retired | the integrity check shows the duplicate is already policed; removing it before the legacy users are resolved would lose their only e-mail |
| Lifecycle check | `status` and `deleted_at` | add `check ((status = 'deleted') = (deleted_at is not null))` | makes the implicit rule explicit (needs a data check first) |

### 3.2 Arrays that carry a sequence become link tables (Audit 3.3, 3.6, 5 #7)

```sql
-- battles
create table battle_questions (
  battle_id uuid not null references battles (id) on delete cascade,
  round smallint not null check (round >= 1),
  question_id text not null,                              -- content id; FK to cms_questions after Stage B content cut-over
  primary key (battle_id, round)
);
-- battle_answers keeps (battle_id, user_id, round) and chosen_index, is_correct, points, answered_at;
-- its question_id column is DROPPED (derive it by joining battle_questions on (battle_id, round)).   Fixes the 2NF violation.
-- battles.question_ids is kept until the contract step, then dropped.

-- quiz sessions
create table quiz_session_questions (
  session_id uuid not null references quiz_sessions (id) on delete cascade,
  position smallint not null check (position >= 1),
  question_id text not null,
  primary key (session_id, position), unique (session_id, question_id)
);
-- quiz_session_answers gains: foreign key (session_id, question_id) references quiz_session_questions (session_id, question_id)
--   (the database, not only the application, now refuses an answer for a question that was not served).
-- quiz_sessions.total stays as a stored count (written at creation, equal to the number of quiz_session_questions rows).

-- exam attempts (snapshot of the structure is intentionally kept, but as rows)
create table exam_attempt_sections (
  attempt_id uuid not null references exam_attempts (id) on delete cascade,
  position smallint not null check (position >= 1), name text not null, primary key (attempt_id, position)
);
create table exam_attempt_questions (
  attempt_id uuid not null references exam_attempts (id) on delete cascade,
  question_id text not null, section_position smallint not null, position smallint not null check (position >= 1),
  primary key (attempt_id, question_id), unique (attempt_id, position),
  foreign key (attempt_id, section_position) references exam_attempt_sections (attempt_id, position)
);
-- exam_attempt_answers gains: foreign key (attempt_id, question_id) references exam_attempt_questions (attempt_id, question_id)
-- exam_attempts keeps exam_kind, title, duration_min, correct_marks, negative_marks as the documented snapshot;
-- exam_attempts.sections and the question list in it are dropped at the contract step; section_scores stays jsonb (a result summary).
```

### 3.3 Sessions get a row (Audit 3.4)

```sql
create table auth_sessions (
  id uuid primary key,                                    -- equals today's family_id, so existing tokens and access-token "sid" claims keep working
  user_id uuid not null references auth_accounts (user_id) on delete cascade,
  device text check (device is null or char_length(device) <= 200),
  created_at timestamptz not null default now(), last_used_at timestamptz,
  revoked_at timestamptz, revoked_reason text check (revoked_reason is null or revoked_reason in ('logout','logout_all','reuse_detected','password_changed','deactivated','deleted','admin'))
);
create index auth_sessions_user_idx on auth_sessions (user_id) where revoked_at is null;
-- auth_refresh_tokens: family_id becomes "session_id uuid not null references auth_sessions (id) on delete cascade";
-- its user_id and device columns are dropped at the contract step.
-- The per-request session check becomes: select 1 from auth_sessions where id = $sid and revoked_at is null  (one primary-key read).
```
Because the session id equals the old `family_id`, access tokens issued before the change (they carry `sid`) stay valid and no user is signed out by the migration.

### 3.4 League results (Audit 3.2)

```sql
create table league_season_tiers (
  season_id uuid not null references league_seasons (id) on delete cascade,
  tier_index smallint not null check (tier_index between 0 and 5),
  participants integer not null check (participants >= 1),
  primary key (season_id, tier_index)
);
-- league_season_results: drop participants; add foreign key (season_id, tier_index) references league_season_tiers.
-- zone, applied, new_tier_index stay stored: they record the decision made under the rules in force at the time (the rules are configurable).
```

### 3.5 Tables kept as they are

`user_settings` (minus `goal_id`), `saved_items`, `read_items`, `streak_days`, `reward_transactions`, `user_achievements`, `exam_attempt_answers` (plus FK above), `league_memberships`, `league_seasons`, `battle_players`, `auth_accounts`, `auth_password_resets`, `user_stats`.

`saved_items.item_id` and `read_items.item_id`, `reward_transactions.source_id`, `user_achievements.achievement_id` remain polymorphic text references. Real foreign keys are only possible per content type; the recommendation is to keep them polymorphic and rely on the integrity checker (extended to the new content tables) plus a periodic "orphan report", rather than splitting these tables into one table per item type.

## 4. Index recommendations (measured; see the query report)

| Index | On | Reason | Measured effect |
|---|---|---|---|
| **`reward_xp_window_idx`** `(created_at) include (user_id, amount) where kind = 'xp'` | `reward_transactions` | weekly and season leaderboard windows scan the whole ledger | weekly leaderboard 120-165 ms to 45-80 ms (about 2-3x) on 600,000 rows with a 7-day window; **no gain for the monthly window** |
| keep all existing indexes | | no table shows a missing index for a user-scoped query; all such queries ran in 0.1-1.5 ms on 160,000-600,000 rows | |
| *(not recommended)* partial index on `user_profiles(status)` for `tierCounts` | | measured slower | |
| *(defer)* trigram indexes for admin learner search | `user_profiles`, `auth_accounts` | search was 220-270 ms at 20,000 learners; becomes relevant above roughly 100,000 | `pg_trgm` was not testable in the in-memory engine |
| new tables | link tables above | every FK column gets an index (the PK already covers the leading column in the link tables); `cms_questions(subject_id)`, `cms_questions(passage_id)` | |

No index is being created in this stage.

## 5. Relationship summary

- `user_profiles 1-1 auth_accounts`, `1-1 user_settings`, `1-1 user_stats`, `1-1 league_memberships`; `1-N` to every learner activity table.
- `auth_accounts 1-N auth_sessions 1-N auth_refresh_tokens`; `auth_accounts 1-N auth_password_resets`.
- `quiz_sessions 1-N quiz_session_questions`, `1-N quiz_session_answers`; `exam_attempts 1-N exam_attempt_sections 1-N exam_attempt_questions`, `1-N exam_attempt_answers`; `battles 1-N battle_questions`, `1-2 battle_players 1-N battle_answers`.
- `league_seasons 1-N league_season_tiers 1-N league_season_results`.
- `cms_acts 1-N cms_act_sections`; `cms_exams 1-N cms_exam_sections N-M cms_questions`; `cms_judgments N-M cms_questions`; `cms_daily_quizzes N-M cms_questions`; `content_subjects 1-N cms_questions/cms_flashcards`; `content_passages 1-N cms_questions`.
- Content-to-learner links (`question_id`, `exam_id`, ...) stay text and unenforced until a later stage decides whether to add FKs to `cms_questions`/`cms_exams`.

## 6. Open decisions for you

1. The 27 questions with `subjectId = "clat"`: map to a real subject, add a `clat` subject, or leave `subject_id` null?
2. Should `content_subjects`/`content_goals` become CMS-editable later, or stay seed-only?
3. Keep `cms_audit_log` unlimited, or add a retention period?
4. Keep demo `opponents`/`league` arrays in the archive document only (proposed), or drop them?
5. Final fate of `user_profiles.email` once legacy Supabase users are resolved.
