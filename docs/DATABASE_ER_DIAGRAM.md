# Database ER diagrams (Phase 9, Stage A)

Mermaid diagrams (render in GitHub, VS Code with a Mermaid extension, or mermaid.live). Column lists are abbreviated to keys and the columns that matter for relationships; the full column list is in [DATABASE_NORMALIZATION_AUDIT.md](DATABASE_NORMALIZATION_AUDIT.md) (current) and [PROPOSED_DATABASE_SCHEMA.md](PROPOSED_DATABASE_SCHEMA.md) (proposed).

## 1. Current schema (migrations 001-008): learner and auth domain

```mermaid
erDiagram
  user_profiles ||--|| user_settings : "user_id"
  user_profiles ||--|| user_stats : "user_id"
  user_profiles ||--o{ saved_items : "user_id"
  user_profiles ||--o{ read_items : "user_id"
  user_profiles ||--o{ quiz_sessions : "user_id"
  quiz_sessions ||--o{ quiz_session_answers : "session_id"
  user_profiles ||--o{ streak_days : "user_id"
  user_profiles ||--o{ reward_transactions : "user_id"
  user_profiles ||--o{ user_achievements : "user_id"
  user_profiles ||--o{ exam_attempts : "user_id"
  exam_attempts ||--o{ exam_attempt_answers : "attempt_id"
  user_profiles ||--o| league_memberships : "user_id"
  league_seasons ||--o{ league_season_results : "season_id"
  user_profiles ||--o{ league_season_results : "user_id"
  battles ||--o{ battle_players : "battle_id"
  user_profiles ||--o{ battle_players : "user_id"
  battles ||--o{ battle_answers : "battle_id"
  user_profiles ||--o{ battle_answers : "user_id"
  auth_accounts ||--o{ auth_refresh_tokens : "user_id"
  auth_accounts ||--o{ auth_password_resets : "user_id"
  auth_accounts |o--|| user_profiles : "user_id (same id)"

  user_profiles {
    uuid user_id PK
    text email "duplicate of auth_accounts.email"
    text goal_id "duplicate of user_settings.goal_id"
    text status "active|deactivated|deleted"
    timestamptz deleted_at
  }
  user_settings { uuid user_id PK_FK
    text goal_id "duplicate"
  }
  user_stats { uuid user_id PK_FK
    int xp
    int coins
  }
  quiz_sessions { uuid id PK
    uuid user_id FK
    text_array question_ids "1NF: array carries order"
  }
  quiz_session_answers { uuid session_id PK_FK
    text question_id PK
    int seq
  }
  exam_attempts { uuid id PK
    uuid user_id FK
    jsonb sections "snapshot"
    jsonb section_scores
  }
  exam_attempt_answers { uuid attempt_id PK_FK
    text question_id PK
  }
  battles { uuid id PK
    text_array question_ids "1NF"
  }
  battle_players { uuid battle_id PK_FK
    uuid user_id PK_FK
    int score "derived, kept"
  }
  battle_answers { uuid battle_id PK_FK
    uuid user_id PK_FK
    int round PK
    text question_id "2NF: depends on battle_id+round only"
  }
  league_seasons { uuid id PK }
  league_season_results { uuid season_id PK_FK
    uuid user_id PK_FK
    int tier_index
    int participants "3NF: depends on tier_index within season"
  }
  auth_accounts { uuid user_id PK
    text email UK
  }
  auth_refresh_tokens { uuid id PK
    uuid user_id FK
    uuid family_id "3NF: session facts repeat per token"
    text device
  }
  auth_password_resets { uuid id PK
    uuid user_id FK
  }
```

## 2. Current schema: content domain (document-oriented)

```mermaid
erDiagram
  cms_content ||--o{ cms_content_history : "version"
  cms_content {
    int version PK
    jsonb data "questions, flashcards, tips, oldNew, acts, feed, judgments, exams, dailyQuizzes, featuredJudgmentId"
    uuid updated_by
  }
  cms_content_history {
    int version PK
    jsonb data "full copy per version"
    text updated_by_email "snapshot (deliberate)"
  }
```

Inside `data` the references are plain strings (no database enforcement): exam `sections[].questionIds[]`, judgment `questionIds[]`, daily quiz `questionIds[]`, question `subjectId` and `passageId`. Learner tables refer to content with plain text ids (`saved_items.item_id`, `read_items.item_id`, `quiz_session_answers.question_id`, `exam_attempt_answers.question_id`, `reward_transactions.source_id`).

## 3. Proposed schema: content domain

```mermaid
erDiagram
  content_subjects ||--o{ cms_questions : subject_id
  content_subjects ||--o{ cms_flashcards : subject_id
  content_passages ||--o{ cms_questions : passage_id
  content_goals ||--o{ user_profiles : goal_id
  cms_acts ||--o{ cms_act_sections : act_id
  cms_judgments ||--o{ cms_judgment_questions : judgment_id
  cms_questions ||--o{ cms_judgment_questions : question_id
  cms_exams ||--o{ cms_exam_sections : exam_id
  cms_exam_sections ||--o{ cms_exam_section_questions : section_id
  cms_questions ||--o{ cms_exam_section_questions : question_id
  cms_daily_quizzes ||--o{ cms_daily_quiz_questions : quiz_id
  cms_questions ||--o{ cms_daily_quiz_questions : question_id
  cms_judgments ||--o| cms_settings : "featuredJudgmentId (by key)"

  cms_questions {
    text id PK
    text subject_id FK
    text_array options
    smallint answer_index "CHECK < cardinality(options)"
    text passage_id FK
  }
  cms_flashcards { text id PK }
  cms_tips { text id PK }
  cms_old_new { bigint id PK }
  cms_acts { text id PK }
  cms_act_sections { text id PK
    text act_id FK
    int position
  }
  cms_feed_items { text id PK }
  cms_judgments { text id PK }
  cms_judgment_questions { text judgment_id PK_FK
    text question_id PK_FK
    int position
  }
  cms_exams { text id PK }
  cms_exam_sections { bigint id PK
    text exam_id FK
    int position
  }
  cms_exam_section_questions { bigint section_id PK_FK
    text question_id PK_FK
    int position
  }
  cms_daily_quizzes { text id PK }
  cms_daily_quiz_questions { text quiz_id PK_FK
    text question_id PK_FK
    int position
  }
  cms_settings { text key PK }
  cms_audit_log { bigint id PK
    text entity
    text entity_id
  }
```

## 4. Proposed schema: learner and auth changes only

```mermaid
erDiagram
  battles ||--o{ battle_questions : battle_id
  battle_questions ||--o{ battle_answers : "(battle_id, round)"
  quiz_sessions ||--o{ quiz_session_questions : session_id
  quiz_session_questions ||--o| quiz_session_answers : "(session_id, question_id)"
  exam_attempts ||--o{ exam_attempt_sections : attempt_id
  exam_attempt_sections ||--o{ exam_attempt_questions : "(attempt_id, section_position)"
  exam_attempt_questions ||--o| exam_attempt_answers : "(attempt_id, question_id)"
  league_seasons ||--o{ league_season_tiers : season_id
  league_season_tiers ||--o{ league_season_results : "(season_id, tier_index)"
  auth_accounts ||--o{ auth_sessions : user_id
  auth_sessions ||--o{ auth_refresh_tokens : session_id

  battle_questions { uuid battle_id PK_FK
    smallint round PK
    text question_id
  }
  quiz_session_questions { uuid session_id PK_FK
    smallint position PK
    text question_id UK
  }
  exam_attempt_sections { uuid attempt_id PK_FK
    smallint position PK
  }
  exam_attempt_questions { uuid attempt_id PK_FK
    text question_id PK
    smallint section_position
  }
  league_season_tiers { uuid season_id PK_FK
    smallint tier_index PK
    int participants
  }
  auth_sessions { uuid id PK "= old family_id"
    uuid user_id FK
    text device
    timestamptz revoked_at
  }
```

Unchanged tables (not repeated): `user_profiles`, `user_settings` (minus `goal_id`), `user_stats`, `saved_items`, `read_items`, `streak_days`, `reward_transactions`, `user_achievements`, `league_memberships`, `battle_players`, `auth_accounts`, `auth_password_resets`.

## 5. Implemented schema after Phase 9 Stage B (migrations 009 and 010)

Sections 3 and 4 are the Stage A proposal. What was built differs in the points listed in [PHASE9_B2_CMS_NORMALIZATION_AND_CRUD.md](PHASE9_B2_CMS_NORMALIZATION_AND_CRUD.md) (column names follow the document field names; every content table has an `extra jsonb`; `subject_id` and `passage_id` are soft references, not foreign keys). Neither migration has been applied to the shared database.

### 5.1 Content domain (migration 009)

```mermaid
erDiagram
  cms_content_state ||--o{ cms_audit_log : "audited by"
  cms_questions ||--o{ cms_judgment_questions : "used in"
  cms_judgments ||--o{ cms_judgment_questions : has
  cms_questions ||--o{ cms_exam_section_questions : "used in"
  cms_exams ||--o{ cms_exam_sections : has
  cms_exam_sections ||--o{ cms_exam_section_questions : has
  cms_questions ||--o{ cms_daily_quiz_questions : "used in"
  cms_daily_quizzes ||--o{ cms_daily_quiz_questions : has
  cms_acts ||--o{ cms_act_sections : has
  content_goals ||..o{ content_subjects : "seed data"
  content_subjects ||..o{ cms_questions : "soft ref subject_id"
  content_passages ||..o{ cms_questions : "soft ref passage_id"
```

Also in 009: `cms_flashcards`, `cms_tips`, `cms_old_new`, `cms_feed_items`, `cms_settings` (featured judgment), `cms_content_state` (version counter, unmanaged top-level keys). Link tables are keyed `(parent, position)`; their `question_id` foreign key is `ON DELETE RESTRICT`. `cms_content` and `cms_content_history` stay as legacy archives. `clat` is a seeded subject.

### 5.2 Learner domain additions (migration 010, expand only, nothing dropped)

```mermaid
erDiagram
  battles ||--o{ battle_questions : "served questions"
  battles ||--o{ battle_answers : has
  quiz_sessions ||--o{ quiz_session_questions : "served questions"
  exam_attempts ||--o{ exam_attempt_sections : has
  exam_attempts ||--o{ exam_attempt_questions : has
  league_seasons ||--o{ league_season_tiers : has
  league_season_tiers ||--o{ league_season_results : "composite FK (NOT VALID)"
  auth_sessions ||--o{ auth_refresh_tokens : "FK session (NOT VALID)"
  user_accounts ||--o{ auth_sessions : has
```

Composite foreign keys from answer tables to the served-question tables, `league_season_results` to tiers and `auth_refresh_tokens` to `auth_sessions` are created `NOT VALID` and must be validated after the verification SQL in [PHASE9_B3_LEARNER_NORMALIZATION.md](PHASE9_B3_LEARNER_NORMALIZATION.md) is clean. Old columns (`question_ids`, `battles.question_ids`, `exam_attempts.sections`, `auth_refresh_tokens.family_id`, ...) are retained and still written (dual-write).
