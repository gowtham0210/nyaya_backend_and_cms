# Database Schema

**Status: the Phase 2/3 tables below are written as migration files in `backend/migrations/` (001-004) but have NOT been applied to any database. Everything else remains a proposal.** Migrations were tested only on an in-process PostgreSQL (PGlite), never on Supabase or cloud PostgreSQL. Applying them needs your approval (`npm run migrate -- --apply` plus `MIGRATE_CONFIRM_HOST`).

| Migration | Tables | Section below |
|-----------|--------|---------------|
| 001 | `user_profiles`, `user_settings` | 1 |
| 002 | `saved_items`, `read_items` | 5 |
| 003 | `quiz_sessions`, `quiz_session_answers`, `user_stats`, `streak_days`, `reward_transactions`, `user_achievements` | 5 |
| 004 | FK `user_profiles.user_id -> auth.users(id)` (Supabase only) | 1 |
| 005 | `exam_attempts`, `exam_attempt_answers` | 4 (Phase 4 tables) |
| 006 | `league_memberships`, `league_seasons`, `league_season_results`, `battles`, `battle_players`, `battle_answers` | 6 (Phase 5 tables) |

Identity is Supabase `auth.users`; no separate users table is created and the CMS tables (`admins`, `cms_content`, `learners`) are reused untouched. Every new table has Row Level Security enabled with no policies (backend-only access). The column lists in migration files supersede the proposal text for these tables.

This is a requirements-level entity map derived from the Flutter models in `D:\DWS\nyaya-kural\lib\data\models` and state in `lib\state`. Column lists are taken **only from fields that exist in the Flutter code**. Anything the backend would need beyond that is tagged.

| Tag | Meaning |
|-----|---------|
| **[C]** | Field/entity exists in the Flutter code. |
| **[A]** | Needed by a real backend; not in the UI. Needs approval. |
| **[Q]** | Open question; depends on a decision (see `NEW_UI_BACKEND_REQUIREMENTS.md` section 9). |
| **derived** | Shown in the UI but should be computed, not stored. |

Not decided here: column types, constraints, indexes, ID strategy (slug vs UUID **[Q]**), naming, migration tool **[Q]**.

Connection: environment variables only (`backend/.env.example`).

---

## 1. Identity and settings

### users **[C]** (`UserProfile`)
name, handle, city, college, bio, email, phone, goal (→ exam_goals), joined date, is_pro, league tier.
Stored counters: streak, best_streak, lifetime_xp, weekly_xp, coins **[A: could be derived from ledgers]**.
**derived:** accuracy, questions_answered, battles_won, battles_lost, career rank (lifetime XP ÷ 4000), followers/following **[Q: no follow feature in UI]**.

### user_credentials **[A]**
Password hash, auth provider (password / OTP / Google), verified flags. Not in the UI but required for sign-in.

### sessions / refresh_tokens **[A]**, otp_codes **[A]**, password_reset_tokens **[A]**
Required by the auth screens (OTP, forgot/reset). Contents depend on the auth decision **[Q]**.

### user_settings **[C]** (`AppSettings`), one row per user
theme_mode (0 system, 1 light, 2 dark), lang (`en`/`hi`), sound, haptics, streak_reminder, league_updates, judgment_of_day, friend_challenges, exam_alerts, reminder_hour, reminder_minute, daily_goal_min, exam_days, explanation (`exam`/`simple`), goal_id, hindi_rights.
Client-only flags (`onboarded`, `signedIn`, `homeDemo`) are NOT stored. theme/sound/haptics may stay local-only **[Q]**.

### device_tokens **[A]** for push **[Q]**.

---

## 2. Learning content (CMS-managed **[A]**)

### exam_goals **[C]** (`ExamGoal`): id, code, title, subtitle. (clat, llb, aibe, jud, cs, me)

### subjects **[C]** (`Subject`): id, code, title, subtitle, exam_relevance (list of goal ids).
**derived:** total_questions, mastery, accuracy (per user).

### study_units **[C]** (`StudyUnit`): id, subject, title, chapter label. Per-user `complete` / `current` are **derived** from progress.

### chapters **[C]**: id, subject, title, part. ### lessons **[C]**: id, chapter, number, title, minutes, xp (default 20), ordered question ids (→ lesson_questions).

### questions **[C]** (`Question`)
id, subject, topic, stem, options (list), answer (index), explanation, refs (list of citation strings), passage (nullable), section, difficulty, memory_trick (nullable).
`chosenPct` (audience poll) is **derived** from real answers; the UI currently stores a static number.

### passages **[C]**: id, title, section, text, source.

### flashcards **[C]**: id, front, back, subject, ref. ### old_new_provisions **[C]**: old_ref, new_ref, topic, change. ### tips **[C]**: id, title, body, ref, category, date, example.

### law_acts **[C]**: id, code, title, subtitle, year, replaces, kind. ### law_sections **[C]**: id, act, number, title, plain, part, text, old_ref, example, keywords (list).

### practice_sets **[C]**: id, title, subtitle, minutes, icon, is_passage, ordered question ids; belongs to CLAT or AIBE hub.

---

## 3. Discover content (CMS-managed **[A]**)

### judgments **[C]**: id, title, court, date, bench, citation, summary, facts, issue, held, why_it_matters, outcome, quiz_qs, read_seconds.
### feed_items **[C]**: id, kind (highCourt | supremeCourt | news | article | bill), title, summary, body (list of paragraphs), date, read_min, source, court, tags (list), takeaway.
### rights_packs **[C]**: id, title (en, hi), subtitle, icon; ### rights_items **[C]**: pack, question (en, hi), answer (en, hi), refs.
### case_stories **[C]**: id, year, cards, title, author, color_index, judgment. ### maxims **[C]**: latin, quote, meaning.

---

## 4. Mock exams

### mock_exams **[C]** (`MockExam`): id, kind (clat | aibe | judiciary), title, subtitle, duration_min, instructions (list), correct_marks (1), negative_marks (0.25), free_to_attempt, past_paper.
`participants` is hard-coded in the UI; **derived** from attempts **[Q]**.
### exam_sections **[C]**: exam, name, ordered question ids.

### mock_attempts **[C]** (`MockAttempt`): id, exam, user, finished_at, seconds_used, correct, wrong, skipped, score, max_score, rank, percentile, plus answers (question → option index), marked question ids, per-section scores (correct, wrong, skipped, score, max).
In the UI rank/percentile are fake formulas; real values need cohort data **[Q]**. In-progress attempt state for autosave **[A]**.

---

## 5. Learner state

### quiz_attempts **[A]** + answers **[C-ish]**
UI has `QuizConfig` (kind: daily | lesson | practice | review | warmup | subject | weak | passage; title; question ids; lesson id), `AnswerRecord` (question, chosen, correct, xp), combo, lifeline usage. The UI keeps this only in memory. Persistence shape **[A]**.

### progress / daily_activity **[C]** (`Progress`)
Per user per day: minutes, xp, questions, correct, battle wins, daily_quiz_done, active_today, chest_opened, sets_used. Plus completed lessons, stay_orders balance, league_promoted_seen. Fake seed values in the UI must not be copied.
Daily limit (3) is a **rule**, not a column **[Q confirm]**.

### mistakes **[C]** (`MistakeEntry`): user, question, status (needsWork | checking | fixed), last-updated (UI stores a text like "today"; store a real timestamp **[A]**).

### saved_items **[C]** (`LibraryState.saved`): user, item type (`q`, `law`, `feed`, `judg`, `tip`), item id.
### read_items **[C]**: user, item type, item id.

### notifications **[C]** (`AppNotification`): id, kind (streak | league | news | exam | tip | battle), title, body, route (deep link), time. Per-user read state **[C]**. Generated per user or broadcast **[Q]**.

### achievements **[C]** definitions: id, title, hint, icon, target, asset. user_achievements: progress, earned **[C]**. Unlock rules per achievement **[Q]**.
### case_cards **[C]** definitions: id, year, title, line, rare, unlock_hint. user_case_cards: collected **[C]**.

### coin_ledger **[A]** / xp_events **[A]**
Coins and XP change in several places (quiz, battle, chest, mock). An append-only ledger is recommended instead of only a counter; not in the UI.

### content_reports **[C]-ish**: user, question, reason (one of: The answer is wrong / The explanation is unclear / The section reference is wrong / Typo or formatting / Something else), status **[A]**.

---

## 6. Arena

### league_tiers **[C]**: Tribunal, District Court, Sessions Court, High Court, Supreme Court, Constitution Bench (ordered).
### league_cohorts / league_memberships **[A]**: weekly cohort of 30 **[C count]**, user, tier, weekly_xp, rank; promotion zone top 7 and demotion zone bottom 5 **[C]**. Cohort formation and week rollover **[Q]**.
### battles **[Q]**: opponent (name, city, xp, won, lost in UI), topic, 5 question ids, rounds (question, my points, opponent points, correct flags), outcome, XP/coins awarded. Shape depends on real PvP vs bot decision.

---

## 7. Monetisation and AI **[Q]**

### subscriptions **[A]**: user, plan (yearly / quarterly / monthly), status, trial, provider and receipt reference. Prices are hard-coded in the UI (₹1,499 / ₹599 / ₹299).
### chat_conversations / chat_messages **[A]**: UI `ChatMsg` has from_user, text, sources (list), follow_ups (list). Persistence is not in the UI.

---

## 8. Relationships (proposed)

```
users 1─1 user_settings           users 1─* mistakes ─* questions
users 1─* saved_items/read_items  users 1─* mock_attempts ─1 mock_exams
users 1─* notifications           users 1─* quiz_attempts
users *─1 exam_goals              users 1─* user_achievements ─1 achievements
subjects 1─* study_units          users 1─* user_case_cards  ─1 case_cards
subjects 1─* chapters 1─* lessons *─* questions
questions *─1 subjects, *─0..1 passages
law_acts 1─* law_sections         rights_packs 1─* rights_items
mock_exams 1─* exam_sections *─* questions
practice_sets *─* questions       case_stories *─1 judgments
league_cohorts 1─* league_memberships *─1 users
```

## 10. Tables implemented in Phase 4 and Phase 5 (migrations 005 and 006, NOT applied)

Reused, not duplicated: users (`user_profiles`, Supabase `auth.users`), the content (questions, exams and passages stay in the CMS document: nothing copies them into relational tables), the reward ledger (`reward_transactions`) and `user_stats`. Every table below has Row Level Security enabled with no policies (backend-only access).

### Mock exams (005)

| Table | Columns (key ones) | Constraints and indexes |
|-------|--------------------|--------------------------|
| `exam_attempts` | `id uuid pk`, `user_id -> user_profiles` (cascade), `exam_id`, `exam_kind`, `title`, `status` (`in_progress`, `submitted`), `sections jsonb` (snapshot `[{name, questionIds}]`), `total_questions`, `duration_min`, `correct_marks`, `negative_marks` (snapshot of the exam's rules), `started_at`, `expires_at`, `submitted_at`, `timed_out`, `correct`, `wrong`, `skipped`, `score`, `max_score`, `time_taken_seconds`, `section_scores jsonb` (array, keeps order) | check `expires_at > started_at`, positive marks, `negative_marks >= 0`; index `(user_id, started_at desc)`, `(user_id, exam_id, submitted_at)`; **partial unique index `(user_id, exam_id) WHERE status = 'in_progress'`** = one running attempt per exam |
| `exam_attempt_answers` | `attempt_id -> exam_attempts` (cascade), `question_id`, `chosen_index` (null = no answer), `marked_for_review`, `is_correct` (filled at submission), `updated_at` | **primary key `(attempt_id, question_id)`** |

### Leagues (006)

| Table | Columns (key ones) | Constraints and indexes |
|-------|--------------------|--------------------------|
| `league_memberships` | `user_id pk -> user_profiles`, `tier_index` (0-5), `joined_at`, `updated_at` | check `tier_index between 0 and 5`; index `(tier_index)` |
| `league_seasons` | `id`, `starts_at`, `ends_at`, `status` (`open`, `closed`), `processed_at` | `unique (starts_at)`, check `ends_at > starts_at` |
| `league_season_results` | `season_id -> league_seasons`, `user_id -> user_profiles`, `tier_index`, `points`, `final_rank`, `participants`, `zone` (`promotion`, `demotion`, `safe`), `applied`, `new_tier_index` | primary key `(season_id, user_id)`; index `(user_id)` |

League points are not stored: they are the XP rows of `reward_transactions` inside the season window.

### Battles (006)

| Table | Columns (key ones) | Constraints and indexes |
|-------|--------------------|--------------------------|
| `battles` | `id`, `topic`, `visibility` (`public`, `private`), `invite_code` (unique), `status` (`open`, `active`, `completed`, `expired`, `cancelled`), `creator_id`, `opponent_id`, `question_ids jsonb`, `rounds`, `round_seconds`, `created_at`, `expires_at`, `started_at`, `completed_at`, `winner_id`, `outcome` (`win`, `draw`) | check `opponent_id <> creator_id`; check a running or finished battle has an opponent; indexes `(status, visibility, created_at desc)`, `(creator_id, created_at desc)`, `(opponent_id, created_at desc)` |
| `battle_players` | `battle_id`, `user_id`, `current_round`, `round_started_at`, `score`, `correct`, `finished_at` | **primary key `(battle_id, user_id)`** = no joining twice; index `(user_id)` |
| `battle_answers` | `battle_id`, `user_id`, `round`, `question_id`, `chosen_index` (null = timeout), `is_correct`, `points`, `answered_at` | **primary key `(battle_id, user_id, round)`** = no duplicate answers; foreign key `(battle_id, user_id) -> battle_players` |

### Relationships

`user_profiles 1-n exam_attempts 1-n exam_attempt_answers`; `user_profiles 1-1 league_memberships`; `league_seasons 1-n league_season_results n-1 user_profiles`; `user_profiles 1-n battles` (as creator and as opponent); `battles 1-n battle_players 1-n battle_answers`.

### Not stored (and why)

Exam definitions, question text and passages (CMS document); league points (derived from the ledger); the tier names (code, from the Flutter enum); battle rewards (ledger rows with `source_type = 'battle'`, exam rewards `source_type = 'exam_attempt'`).

## 9. Migrations

Migrations 001-006 exist (plain SQL, `backend/scripts/migrate.js` runner, dry run by default) and are unapplied. Later modules (mock exams, mistakes, arena, notifications) are still pending. Next step is for you to approve or amend this proposal; then migrations are written one module at a time in the order given in `NEW_UI_BACKEND_REQUIREMENTS.md` section 8.
