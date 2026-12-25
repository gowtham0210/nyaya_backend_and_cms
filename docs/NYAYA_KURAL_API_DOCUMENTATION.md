# Nyaya Kural API Documentation

**The central API reference for the Nyaya Kural backend.** Every endpoint that is actually implemented is documented here. It is updated in the same change as any new endpoint. Proposed or future endpoints are NOT listed as implemented; they appear only under *Implementation status*.

Last updated for: **Phase 1 (public content APIs), Phase 2 (account, settings, saved content), Phase 3 (quiz, scoring, rewards, streaks, achievements), Phase 4 (mock exams: CLAT, AIBE, judiciary) and Phase 5 (leaderboards, leagues, battles)**. Phases 2 to 5 are implemented and tested against a real PostgreSQL engine (PGlite) but **have never run against Supabase or any cloud PostgreSQL**: no credentials exist yet. Code: `backend/`. Source of truth for contracts: the Flutter app `D:\DWS\nyaya-kural` and the CMS developer's published content document (`origin/main` of this repo).

---

## 1. Base URL and version

| Environment | Base URL |
|-------------|----------|
| Local | `http://localhost:5000/api/v1` |

All endpoints are under `/api/v1`. A future breaking change would add `/api/v2`.
Run: `cd backend && npm install && npm run dev`. Test: `npm test` (143 tests). Migrations: `npm run migrate` (dry run only; see section 6).

## 2. Standard response structure

Success (single item or list):

```json
{ "success": true, "data": { } }
```

Paginated list:

```json
{ "success": true, "data": [ ], "meta": { "page": 1, "limit": 20, "total": 12, "totalPages": 1 } }
```

Error:

```json
{ "success": false, "error": { "code": "NOT_FOUND", "message": "Subject not found: x", "details": [] } }
```

`details` appears only for validation errors: `[{ "field": "limit", "message": "Too big: expected number to be <=100" }]`.

### Common error codes

| HTTP | Code | Meaning |
|------|------|---------|
| 400 | `VALIDATION_ERROR` | Bad query or path parameter (see `details`) |
| 400 | `INVALID_JSON` | Request body is not valid JSON |
| 403 | `CORS_FORBIDDEN` | Browser origin is not in `CORS_ORIGINS` |
| 404 | `NOT_FOUND` | Unknown route or id |
| 500 | `INTERNAL_ERROR` | Unexpected server error (details hidden in production) |
| 502 | `CONTENT_SOURCE_INVALID` | The CMS content document is not valid JSON object |
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Supabase content source unreachable or rejected the key |

### Conventions

- JSON field names are **camelCase and identical to the Flutter model fields** (`subjectId`, `examRelevance`, `whyItMatters`, ...).
- Ids are the lowercase slugs the Flutter app uses (`bns-103`, `puttaswamy`). Slug vs UUID is still an open decision.
- Dates are passed through exactly as stored (`"2 Dec 2026"`); the mock data also has relative text such as `"Today"` for tips.
- Pagination: `page` (default 1), `limit` (default 20, max 100). Filtering by named query parameters, sorting by `sort` + `order` where listed.

## 3. Authentication and authorization

**Backend-owned authentication (implemented, tested; live cutover pending).** Accounts, passwords, sessions and roles live in this backend's PostgreSQL (`auth_accounts`, `auth_refresh_tokens`, `auth_password_resets`; migration 007). Full design, environment variables, import tooling and the cutover plan: [AUTHENTICATION_BACKEND.md](AUTHENTICATION_BACKEND.md). Endpoint reference: "Module: Authentication" and "Module: CMS administration" at the end of section 11.

| Topic | Status |
|---|---|
| Register, login, guest, refresh (rotation + reuse detection), logout, logout-all, change password, upgrade guest, forgot/reset password | **Implemented and tested** (`POST /api/v1/auth/*`) |
| Password hashing | Argon2id. Imported Supabase bcrypt hashes verify and are upgraded to Argon2id at the user's next login |
| Access token | HS256 JWT issued by this backend, 15 minutes (`JWT_SECRET`, `JWT_ISSUER`, `JWT_AUDIENCE`). The role is **never** read from the token: `requireRole('admin')` reads `auth_accounts.role` in the database |
| Legacy Supabase tokens | Still accepted while `AUTH_ALLOW_SUPABASE` is not `false` (default `true`). Switching it to `false` is the final cutover step and needs explicit approval |
| Lockout and rate limits | 5 failed logins lock the account for 15 minutes; per-IP limits on every public auth route (in memory, per process) |
| Password-reset e-mail | SMTP through nodemailer (`MAIL_TRANSPORT=smtp`, `SMTP_*`, `MAIL_FROM`, `APP_BASE_URL`). Without a provider `POST /auth/forgot-password` answers `503 EMAIL_NOT_CONFIGURED`: nothing is pretended |
| CMS / admin APIs | **Implemented**: published content, publish with history, learner list and removal (`/cms/content`, `/admin/cms/content`, `/admin/learners`) |
| Phone OTP, Google sign-in | **Not implemented** (no provider chosen). The Flutter buttons for them are unchanged placeholders |

Roles: `learner` = any signed-in account (guests included); `admin` = `auth_accounts.role = 'admin'`, set by SQL (there is deliberately no API that grants it). The legacy `public.admins` table is still honoured while Supabase tokens are accepted.

Errors used by the clients: `INVALID_CREDENTIALS`, `ACCOUNT_LOCKED` (429), `RATE_LIMITED` (429, `Retry-After`), `EMAIL_ALREADY_REGISTERED` (409), `EMAIL_NOT_CONFIGURED` (503), `INVALID_OR_EXPIRED_RESET_TOKEN` (400), `TOKEN_EXPIRED` / `INVALID_TOKEN` (401), `REFRESH_TOKEN_ROTATED` / `REFRESH_TOKEN_REUSED` / `REFRESH_TOKEN_EXPIRED` / `INVALID_REFRESH_TOKEN` (401), `AUTH_NOT_CONFIGURED` (503).

Environment (no values are committed): see `backend/.env.example`: `JWT_SECRET`, `DATABASE_URL` or `DB_*`, `CONTENT_SOURCE`, `SMTP_*`, `MAIL_*`, `APP_BASE_URL`, `CORS_ORIGINS`, `AUTH_ALLOW_SUPABASE`, `TRUST_PROXY`, `RATE_LIMIT_*`.

## 4. Content source and mock-data limitations

`CONTENT_SOURCE` (environment variable) selects the repository behind every endpoint below:

| Value | Behaviour |
|-------|-----------|
| `mock` (default) | Serves `backend/src/data/seed/*.json`, generated by `backend/scripts/dump-flutter-seed.dart` from the Flutter app's mock data (read-only on the Flutter code). **Temporary.** |
| `supabase` | Reads the CMS-published document (`public.cms_content`, row `id = 1`) from the CMS developer's Supabase project via `SUPABASE_URL` + `SUPABASE_KEY`, cached for `CONTENT_CACHE_SECONDS` (default 60). Built-in non-CMS content (goals, subjects, chapters, rights packs, case stories, maxims) still comes from the seed file because the CMS does not publish it. **Not tested against a real Supabase project yet** (no credentials provided; only a stubbed-fetch test exists). |

Mock-data limitations:

- The mock repository only serves **static public content**. It stores nothing. Everything user-specific (profiles, settings, saved items, quiz sessions, rewards, streaks, achievements) lives in PostgreSQL and is **never mocked or kept in memory**: without PostgreSQL those endpoints return 503.
- Seed is the Flutter mock content: 81 questions, 7 acts / 70 sections, 12 feed items, 6 judgments, 3 rights packs, etc. Texts say "Sample update" where the Flutter mock does.
- Tip dates are relative text ("Today", "Yesterday").
- `Subject.totalQuestions` is counted from the question bank. `mastery`, `accuracy` and unit `complete` / `current` are per-user and are **not returned**.
- Question text is served **only through a quiz session** (`GET /quiz-sessions/{id}/questions`), without answers, explanations, references, memory tricks or audience percentages. The answer feedback is returned only after the server has locked in the user's answer. Automated tests fail if any public or session-question response contains those fields.
- When Supabase has no published document yet, CMS-managed lists are empty (no invented content).

## 5. Security notes (for approval)

Implemented and tested:
- Server-side scoring: correctness is decided from the stored answers only; clients cannot send a score, XP, coins or `isCorrect` (400).
- Session ownership: sessions are always looked up by `(id, user)`; another user's session is indistinguishable from a missing one (404).
- No duplicate answers (primary key `(session, question)`), no repeated rewards (unique ledger key), completion is idempotent and runs in one transaction with the user's counters row-locked.
- Row Level Security is **enabled with no policies** on every new table, so Supabase's public REST API (anon / authenticated keys) cannot read or write them. Only the backend's direct Postgres connection can.
- Unknown or server-owned fields (`isPro`, `coins`, `lifetimeXp`, `streak`, `status`) are rejected, not ignored.
- Deleted accounts are blocked and their personal data erased.
- Exams: correct answers, explanations and references are never in the catalogue, the question list or the single-question endpoint. They are released only in the result, after submission. Saving an answer never reveals correctness. The exam clock is the server's; an overdue attempt is graded automatically from what was saved in time. Rules are snapshotted at start, so editing an exam in the CMS cannot change a running attempt. Saves and the final submit are serialised by a row lock (an answer is fully counted or rejected). Submission is idempotent.
- Battles: the server picks the questions, decides correctness and points, and is the only clock (round timeouts are recorded by the server). Joining is a conditional `UPDATE` under a row lock, so exactly one of several simultaneous joiners gets the seat; `(battle, user)` and `(battle, user, round)` primary keys block duplicate joins and duplicate answers. Private battles look non-existent without the invite code (404). Opponent scores and the correct answers are hidden until the battle is over. Anonymous sessions cannot battle unless `ARENA_ALLOW_ANONYMOUS=true`.
- Leaderboards and leagues are computed only from the server-written reward ledger (`reward_transactions`), never from a number the client sends; responses carry no user ids, emails or phones.
- Known limitation: in a battle, both players get the same five questions, so a player who has answered can tell the other player the correct options through another channel. Per-player question order or live matchmaking would reduce this; it needs a decision.

Open issues (decisions needed, not fixed by this backend):
- **`GET /cms/content` is public and no longer carries answers** (Step 7+8): `answer`, `explanation`, `refs`, `memoryTrick` and `chosenPct` are removed from every question. The CMS editor reads the full document from the admin-only `GET /admin/cms/content`. Learners get a question's correct option and explanation from the quiz/exam session APIs, only after answering. Questions that ship inside the app binary still contain their answers (see the Step 7+8 report).
- Use a read-only Supabase key for `SUPABASE_KEY`; never commit keys; never put the service-role key in client apps.
- Free-limit checks are not atomic with session creation (two simultaneous starts can both pass a limit of N-1). Acceptable for a soft limit; tell us if it must be strict.

## 6. PostgreSQL, migrations and integration notes

Status: **no database has been connected and no migration has been run anywhere.** The migration files are written and tested on a clean in-process PostgreSQL (PGlite) only.

| Migration (`backend/migrations/`) | Creates |
|-----------------------------------|---------|
| `001_user_profiles_settings.sql` | `user_profiles`, `user_settings` |
| `002_saved_and_read.sql` | `saved_items`, `read_items` |
| `003_quiz_rewards_streaks_achievements.sql` | `quiz_sessions`, `quiz_session_answers`, `user_stats`, `streak_days`, `reward_transactions`, `user_achievements` |
| `004_link_profiles_to_auth_users.sql` | On Supabase only: foreign key `user_profiles.user_id -> auth.users(id)` with `on delete cascade` (skipped when the `auth` schema does not exist) |
| `005_exam_attempts.sql` | `exam_attempts`, `exam_attempt_answers` (Phase 4) |
| `006_leagues_battles.sql` | `league_memberships`, `league_seasons`, `league_season_results`, `battles`, `battle_players`, `battle_answers` (Phase 5) |

Design points: `user_id` is the Supabase `auth.users.id`; **no separate users table** is created and the CMS developer's tables (`admins`, `cms_content`, `learners`) are neither changed nor duplicated (`learners` stays the CMS's learner list; `user_profiles` is the server-owned profile). Constraints enforce valid enums, ranges and non-negative balances; indexes cover per-user lists. **Approval is needed before applying them.**

Running them (never automatic): `npm run migrate` lists pending files and changes nothing. Applying requires `--apply` **and** `MIGRATE_CONFIRM_HOST=<the database host>`, so it cannot hit the wrong database by accident.

Content repositories: services depend only on `contentRepository.getSnapshot()`. A PostgreSQL content repository must return the same snapshot shape: `{ goals, subjects, chapters, rightsPacks, caseStories, maxims, passages, achievements, questions, flashcards, tips, oldNew, acts, feed, judgments, featuredJudgmentId, exams, dailyQuizzes }`.

Remaining PostgreSQL work: credentials; approve and apply migrations; test against Supabase/cloud Postgres (real connection pool, real concurrent connections); decide where content lives long term (Supabase `cms_content` document vs relational tables).

## 7. API module index

| # | Module | Method | URL | Name | Status |
|---|--------|--------|-----|------|--------|
| 0 | System | GET | `/api/v1/health` | Health check | Implemented |
| 1 | Learning content | GET | `/api/v1/goals` | List exam goals | Implemented |
| 2 | Learning content | GET | `/api/v1/subjects` | List subjects | Implemented |
| 3 | Learning content | GET | `/api/v1/subjects/{id}` | Get subject | Implemented |
| 4 | Learning content | GET | `/api/v1/chapters` | List chapters | Implemented |
| 5 | Learning content | GET | `/api/v1/chapters/{id}` | Get chapter with lessons | Implemented |
| 6 | Learning content | GET | `/api/v1/lessons/{id}` | Get lesson | Implemented |
| 7 | Learning content | GET | `/api/v1/flashcards` | List flashcards | Implemented |
| 8 | Learning content | GET | `/api/v1/old-new` | List old-to-new law mappings | Implemented |
| 9 | Learning content | GET | `/api/v1/tips` | List daily tips | Implemented |
| 10 | Learning content | GET | `/api/v1/tips/{id}` | Get tip | Implemented |
| 11 | Laws library | GET | `/api/v1/laws` | List acts | Implemented |
| 12 | Laws library | GET | `/api/v1/laws/{actId}` | Get act | Implemented |
| 13 | Laws library | GET | `/api/v1/laws/{actId}/sections` | List sections of an act | Implemented |
| 14 | Laws library | GET | `/api/v1/laws/{actId}/sections/{sectionId}` | Get section | Implemented |
| 15 | Discover | GET | `/api/v1/feed` | List feed | Implemented |
| 16 | Discover | GET | `/api/v1/feed/{id}` | Get feed item | Implemented |
| 17 | Discover | GET | `/api/v1/judgments` | List judgments | Implemented |
| 18 | Discover | GET | `/api/v1/judgments/today` | Judgment of the day | Implemented |
| 19 | Discover | GET | `/api/v1/judgments/{id}` | Get judgment | Implemented |
| 20 | Discover | GET | `/api/v1/rights-packs` | List rights packs | Implemented |
| 21 | Discover | GET | `/api/v1/rights-packs/{id}` | Get rights pack | Implemented |
| 22 | Discover | GET | `/api/v1/case-stories` | List case stories | Implemented |
| 23 | Discover | GET | `/api/v1/maxims` | List maxims | Implemented |
| 24 | Search | GET | `/api/v1/search` | Global search | Implemented |

## 7b. Module index (Phases 2 and 3)

| # | Module | Method | URL | Name | Status |
|---|--------|--------|-----|------|--------|
| 25 | Account and profile | GET | `/api/v1/me` | Get my profile | Implemented |
| 26 | Account and profile | PATCH | `/api/v1/me` | Update my profile | Implemented |
| 27 | Account and profile | GET | `/api/v1/me/account` | Get account information | Implemented |
| 28 | Account and profile | POST | `/api/v1/me/deactivate` | Deactivate account | Implemented |
| 29 | Account and profile | POST | `/api/v1/me/reactivate` | Reactivate account | Implemented |
| 30 | Account and profile | DELETE | `/api/v1/me` | Delete account | Implemented |
| 31 | Settings | GET | `/api/v1/me/settings` | Get my settings | Implemented |
| 32 | Settings | PATCH | `/api/v1/me/settings` | Update my settings | Implemented |
| 33 | Saved and read content | GET | `/api/v1/me/library` | Get library state | Implemented |
| 34 | Saved and read content | GET | `/api/v1/me/saved` | List saved items | Implemented |
| 35 | Saved and read content | PUT | `/api/v1/me/saved/{type}/{id}` | Save an item | Implemented |
| 36 | Saved and read content | DELETE | `/api/v1/me/saved/{type}/{id}` | Remove a saved item | Implemented |
| 37 | Saved and read content | GET | `/api/v1/me/read` | List read items | Implemented |
| 38 | Saved and read content | PUT | `/api/v1/me/read/{type}/{id}` | Mark an item read | Implemented |
| 39 | Saved and read content | POST | `/api/v1/me/read/bulk` | Mark many items read | Implemented |
| 40 | Saved and read content | DELETE | `/api/v1/me/read/{type}/{id}` | Mark an item unread | Implemented |
| 41 | Quiz | GET | `/api/v1/quizzes/daily` | Get daily quiz | Implemented |
| 42 | Quiz | POST | `/api/v1/quiz-sessions` | Start a quiz session | Implemented |
| 43 | Quiz | GET | `/api/v1/quiz-sessions/{id}` | Get quiz session | Implemented |
| 44 | Quiz | GET | `/api/v1/quiz-sessions/{id}/questions` | Fetch session questions | Implemented |
| 45 | Quiz | POST | `/api/v1/quiz-sessions/{id}/answers` | Submit an answer | Implemented |
| 46 | Quiz | POST | `/api/v1/quiz-sessions/{id}/complete` | Complete a quiz session | Implemented |
| 47 | Quiz | GET | `/api/v1/quiz-sessions/{id}/result` | Get quiz result | Implemented |
| 48 | Quiz | GET | `/api/v1/me/quiz-sessions` | Get quiz history | Implemented |
| 49 | Quiz | GET | `/api/v1/me/quiz-stats` | Get quiz statistics | Implemented |
| 50 | Rewards, streaks and achievements | GET | `/api/v1/me/rewards` | Get reward history | Implemented |
| 51 | Rewards, streaks and achievements | GET | `/api/v1/me/streak` | Get streak | Implemented |
| 52 | Rewards, streaks and achievements | GET | `/api/v1/me/achievements` | Get my achievements | Implemented |
| 53 | Rewards, streaks and achievements | GET | `/api/v1/achievements` | Get achievement catalogue | Implemented |

| 54 | Mock exams: catalogue | GET | `/api/v1/exams` | List exams | Implemented |
| 55 | Mock exams: catalogue | GET | `/api/v1/exams/kinds` | List exam kinds | Implemented |
| 56 | Mock exams: catalogue | GET | `/api/v1/exams/{id}` | Get exam details | Implemented |
| 57 | Mock exams: attempts | POST | `/api/v1/exams/{id}/attempts` | Start a mock exam | Implemented |
| 58 | Mock exams: attempts | GET | `/api/v1/exam-attempts/{id}` | Get exam attempt (time remaining) | Implemented |
| 59 | Mock exams: attempts | GET | `/api/v1/exam-attempts/{id}/questions` | Fetch exam questions | Implemented |
| 60 | Mock exams: attempts | GET | `/api/v1/exam-attempts/{id}/questions/{questionId}` | Fetch one exam question | Implemented |
| 61 | Mock exams: attempts | PUT | `/api/v1/exam-attempts/{id}/answers/{questionId}` | Save or change an answer | Implemented |
| 62 | Mock exams: attempts | PUT | `/api/v1/exam-attempts/{id}/answers` | Save several answers | Implemented |
| 63 | Mock exams: attempts | POST | `/api/v1/exam-attempts/{id}/submit` | Submit an exam | Implemented |
| 64 | Mock exams: attempts | GET | `/api/v1/exam-attempts/{id}/result` | Get exam result | Implemented |
| 65 | Mock exams: attempts | GET | `/api/v1/me/exam-attempts` | List my exam attempts | Implemented |
| 66 | Mock exams: attempts | GET | `/api/v1/me/exam-stats` | Get my exam statistics | Implemented |
| 67 | Leaderboards and leagues | GET | `/api/v1/leaderboards/{period}` | Get a leaderboard | Implemented |
| 68 | Leaderboards and leagues | GET | `/api/v1/leaderboards/league/{tier}` | Get a league leaderboard | Implemented |
| 69 | Leaderboards and leagues | GET | `/api/v1/leagues` | List leagues | Implemented |
| 70 | Leaderboards and leagues | GET | `/api/v1/leagues/{tier}` | Get a league | Implemented |
| 71 | Leaderboards and leagues | GET | `/api/v1/leagues/{tier}/members` | List league members | Implemented |
| 72 | Leaderboards and leagues | GET | `/api/v1/me/league` | Get my league standing | Implemented |
| 73 | Leaderboards and leagues | POST | `/api/v1/admin/league/seasons/close-due` | Close due seasons (admin) | Implemented |
| 74 | Leaderboards and leagues | GET | `/api/v1/leagues/seasons` | List finished seasons | Implemented |
| 75 | Leaderboards and leagues | GET | `/api/v1/leagues/seasons/{id}/standings` | Get season standings | Implemented |
| 76 | Leaderboards and leagues | GET | `/api/v1/me/league/history` | Get my league history | Implemented |
| 77 | Battles | GET | `/api/v1/battles/topics` | List battle topics | Implemented |
| 78 | Battles | POST | `/api/v1/battles` | Create a battle | Implemented |
| 79 | Battles | GET | `/api/v1/battles` | List open battles | Implemented |
| 80 | Battles | POST | `/api/v1/battles/{id}/join` | Join a battle | Implemented |
| 81 | Battles | GET | `/api/v1/battles/{id}/question` | Fetch the current battle question | Implemented |
| 82 | Battles | POST | `/api/v1/battles/{id}/answers` | Submit a battle answer | Implemented |
| 83 | Battles | GET | `/api/v1/battles/{id}` | Get battle details | Implemented |
| 84 | Battles | POST | `/api/v1/battles/{id}/complete` | Complete a battle | Implemented |
| 85 | Battles | GET | `/api/v1/battles/{id}/result` | Get battle result | Implemented |
| 86 | Battles | POST | `/api/v1/battles/{id}/cancel` | Cancel an open battle | Implemented |
| 87 | Battles | GET | `/api/v1/me/battles` | Get my battle history | Implemented |
| 88 | Battles | GET | `/api/v1/me/battle-stats` | Get my battle and arena statistics | Implemented |
| 89 | Account and profile | PUT | `/api/v1/me/avatar` | Upload or replace my profile picture | Implemented |
| 90 | Account and profile | DELETE | `/api/v1/me/avatar` | Remove my profile picture | Implemented |
| 91 | Account and profile | GET | `/api/v1/avatars/{userId}` | Get a learner's profile picture (public) | Implemented |
| 92 | Learning progress | GET | `/api/v1/me/learning-progress` | Get my learning progress | Implemented |
| 93 | Rewards | GET | `/api/v1/me/daily-chest` | Get the daily chest state | Implemented |
| 94 | Rewards | POST | `/api/v1/me/daily-chest/claim` | Claim the daily chest | Implemented |
| 95 | Rewards | POST | `/api/v1/me/chapter-chests/{chapterId}/claim` | Claim a chapter chest | Implemented |
| 96 | Quiz | POST | `/api/v1/quiz-sessions/{id}/lifelines/fifty-fifty` | Use the 50-50 lifeline | Implemented |
| 97 | Quiz | POST | `/api/v1/quiz-sessions/{id}/lifelines/poll` | Use the Poll lifeline | Implemented |
| 98 | Legal FAQs | GET | `/api/v1/legal-faqs/categories` | List FAQ categories (public) | Implemented |
| 99 | Legal FAQs | GET | `/api/v1/legal-faqs` | List FAQs (public) | Implemented |
| 100 | Legal FAQs | GET | `/api/v1/legal-faqs/{id}` | Get one FAQ (public) | Implemented |
| 101 | CMS administration | GET | `/api/v1/admin/cms/legal-faq-categories` | List FAQ categories (admin) | Implemented |
| 102 | CMS administration | POST | `/api/v1/admin/cms/legal-faq-categories` | Create an FAQ category | Implemented |
| 103 | CMS administration | GET | `/api/v1/admin/cms/legal-faq-categories/{id}` | Get an FAQ category | Implemented |
| 104 | CMS administration | PUT | `/api/v1/admin/cms/legal-faq-categories/{id}` | Replace an FAQ category | Implemented |
| 105 | CMS administration | PATCH | `/api/v1/admin/cms/legal-faq-categories/{id}` | Change fields of an FAQ category | Implemented |
| 106 | CMS administration | DELETE | `/api/v1/admin/cms/legal-faq-categories/{id}` | Delete an empty FAQ category | Implemented |
| 107 | CMS administration | GET | `/api/v1/admin/cms/legal-faqs` | List FAQs (admin, drafts included) | Implemented |
| 108 | CMS administration | POST | `/api/v1/admin/cms/legal-faqs` | Create an FAQ (always a draft) | Implemented |
| 109 | CMS administration | POST | `/api/v1/admin/cms/legal-faqs/bulk` | Bulk-create FAQ drafts | Implemented |
| 110 | CMS administration | GET | `/api/v1/admin/cms/legal-faqs/{id}` | Get an FAQ (admin) | Implemented |
| 111 | CMS administration | PUT | `/api/v1/admin/cms/legal-faqs/{id}` | Replace an FAQ | Implemented |
| 112 | CMS administration | PATCH | `/api/v1/admin/cms/legal-faqs/{id}` | Change fields of an FAQ | Implemented |
| 113 | CMS administration | POST | `/api/v1/admin/cms/legal-faqs/{id}/publish` | Publish an FAQ | Implemented |
| 114 | CMS administration | POST | `/api/v1/admin/cms/legal-faqs/{id}/unpublish` | Unpublish an FAQ | Implemented |
| 115 | CMS administration | DELETE | `/api/v1/admin/cms/legal-faqs/{id}` | Delete an FAQ | Implemented |

## 8. Implementation status by phase

Legend: **COMPLETED** = implemented and automated tests pass (against PGlite for database code; never against Supabase/cloud). **BLOCKED** = cannot be done safely without a decision or credentials. **PENDING** = not started.

| Phase | Feature | Status |
|-------|---------|--------|
| 1 | Public content APIs (24 endpoints, public) | COMPLETED |
| 2 | Auth middleware (Supabase token verification), anonymous sessions, roles | COMPLETED |
| 2 | Registration, login, OTP, password reset, refresh, logout | BLOCKED (delegated to Supabase Auth; provider setup needed) |
| 2 | Profile: get, update, avatar reference, account info | COMPLETED |
| 2 | Deactivate, reactivate, delete account | COMPLETED (Supabase auth user not removed: needs service-role key) |
| 2 | Settings: get, update (language, notifications, theme, goal, ...) | COMPLETED |
| 2 | Saved content: save, remove, list, filter by category | COMPLETED |
| 2 | Read / unread, bulk mark, `LibraryState` keys | COMPLETED |
| 2 | Notifications inbox, push tokens | PENDING (not requested for this round; needs push provider decision) |
| 3 | Daily quiz, start session, fetch questions, submit answer, complete, result, history, statistics | COMPLETED (kinds: daily, lesson, subject, judgment) |
| 3 | Quiz kinds `review`, `warmup`, `weak`, CLAT/AIBE practice sets and passage sets | PENDING (need mistakes notebook / Phase 4 sets) |
| 3 | Mistakes notebook | PENDING (not in this round's scope) |
| 3 | Server-side answer validation, ownership, duplicates, expiry | COMPLETED |
| 3 | Scoring: score, accuracy, completion, time taken, statistics | COMPLETED (score = number correct, mirroring the Flutter result) |
| 3 | XP and coin rewards, ledger, duplicate prevention, transactional balance | COMPLETED as a mechanism; **rewards are OFF until approved** (`REWARDS_ENABLED=true`) |
| 3 | Streak: current, longest, last activity, history, milestones | COMPLETED (reset rule and timezone are assumptions, see section 9) |
| 3 | Achievements: catalogue, progress, unlock, history | COMPLETED for a1, a4, a8, a9; PENDING for a2, a3, a5, a6, a7 (features do not exist yet); reward association is configurable and empty |
| 3 | Free usage limits and Pro checks | COMPLETED as configuration; **no limit is enforced until `FREE_DAILY_SESSION_LIMIT` is set**; Pro status can only be set in the database (payments BLOCKED) |
| 4 | Exam catalogue: list, details, kinds, filters (kind, category, difficulty, availability), search, sorting, pagination | COMPLETED |
| 4 | Exam attempts: start (resume), questions, single question, save / change / clear / mark answers (single and bulk), time remaining, submit, result, idempotent submission, expiry, ownership | COMPLETED |
| 4 | Evaluation: server-side marking, wrong / unanswered, marks, percentage, accuracy, section-wise results, negative marking from the exam's own rules | COMPLETED |
| 4 | CLAT: catalogue, mock and sectional exams, passage + question structure (`passageId`), section structure, exam-specific negative marking (0.25 in the CMS records) | COMPLETED |
| 4 | AIBE: catalogue, subject-wise sections, no negative marking (0 in the CMS records), instructions | COMPLETED |
| 4 | History, previous-attempt comparison, best / average, accuracy, section performance, attempt statistics | COMPLETED |
| 4 | Exam rewards | BLOCKED (mechanism done through the Phase 3 reward service; no amount is approved, so nothing is paid) |
| 4 | Rank and percentile among all test takers | PENDING (the Flutter values are simulated; a real cohort ranking needs a decision) |
| 4 | Practice sets (`ps-clat-*`, `ps-aibe-*`) and the "category" and "difficulty" fields | PENDING (practice sets are not in the CMS document; `category` is derived, see section 9) |
| 4 | Admin creation of exams / papers | BLOCKED (the CMS writes to Supabase directly) |
| 5 | Leaderboards: global, weekly, monthly, league-specific, my rank and position, pagination | COMPLETED (empty until rewards are approved: XP is the ranking source) |
| 5 | Leagues: list, details, my league, members, league board, season start/end, history, promotion/demotion calculation | COMPLETED |
| 5 | Moving users between leagues at season end | BLOCKED (calculated and stored, but `LEAGUE_PROMOTION_ENABLED` is off until the rule is approved) |
| 5 | League groups of 30 (Flutter table size), notifications about league results | PENDING / BLOCKED (undecided) |
| 5 | Battles: create, list open, join (public / private), details, current question, submit answer, complete, result, cancel, timeouts, history, statistics | COMPLETED |
| 5 | Battle security: eligibility, no duplicate joins / answers, hidden answers, expiry, concurrent joins and submissions | COMPLETED (concurrency tested on PGlite only, see below) |
| 5 | Battle and league rewards | BLOCKED (mechanism done; no amounts approved) |
| 5 | Live matchmaking, bot opponents, real-time updates (websockets), speed bonus, friend challenges, battle chat | BLOCKED / PENDING (rules and transport undecided) |
| - | Admin/CMS APIs | BLOCKED (CMS writes to Supabase directly) |
| - | Pro payments, Ask Senior (AI), push notifications | BLOCKED (provider decisions) |
| - | Live Supabase / cloud PostgreSQL verification | BLOCKED (no credentials) |

## 9. Business rules requiring approval

Nothing below is an approved rule. Each is a configurable setting or a documented assumption.

| Rule | Current setting | Source | Status |
|------|-----------------|--------|--------|
| Rewards on/off | **OFF** (`REWARDS_ENABLED`) | n/a | Decision: enable? |
| XP per correct answer | 10 | Flutter client | Unapproved; used only when enabled |
| Combo bonus | +5 XP per correct answer once 3 in a row | Flutter client | Unapproved |
| Daily quiz bonus | +10 XP, once per day | Flutter client | Unapproved |
| Coins per correct answer | 2 | Flutter client | Unapproved |
| Reward chest (+25 coins), battle rewards | not implemented | Flutter client | Pending (chests, Phase 5) |
| Achievement rewards | none (`achievementRewards` is empty) | n/a | Decision needed |
| Score | number of correct answers; unanswered = skipped | Flutter result screen | Please confirm |
| Streak counts | any completed quiz (`STREAK_COUNTS=any`) or only the daily quiz (`daily`) | Flutter behaviour | Please confirm |
| Streak reset | restarts at 1 after a missed day; no freezes / stay orders | **Assumption** (Flutter mock has no reset logic) | Please confirm |
| Day boundary | `Asia/Kolkata` (`APP_TIMEZONE`), one timezone for everyone | **Assumption** | Please confirm; per-user timezone would need a setting |
| Quiz session lifetime | 120 minutes (`QUIZ_SESSION_TTL_MINUTES`) | **Placeholder** | Please decide |
| Free daily session limit | **none** (`FREE_DAILY_SESSION_LIMIT` unset); Flutter uses 3 | Flutter client | Decision: value and exempt kinds (Flutter exempts daily, review, warmup; backend default exempts `daily`) |
| Replay farming | A lesson can be replayed repeatedly and pays each time (Flutter allows it) | Flutter behaviour | Decision: cap rewards per lesson per day? |
| Pro status | `user_profiles.is_pro`, settable only in the database | n/a | Needs payment design |
| Audience poll, 50-50, adjourn lifelines | **50-50 and Poll are now server-side** (Step 11 addition; migration 012). Adjourn is still client-side only and has no endpoint | Flutter | 50-50 and Poll implemented; adjourn pending |
| Exam duration, marks per correct answer, negative marking | Read from each exam record in the CMS document (CLAT 35 / 14 min, +1 / -0.25; AIBE 30 / 20 min, +1 / 0; judiciary sample 20 min, +1 / -0.33). **Never defaulted**: a record without them is unavailable | CMS document (Flutter `mockExams`) | Please confirm these are the approved rules; the CLAT and AIBE official papers have their own patterns |
| Exam score | correct x marks - wrong x negative marks, not clamped at 0; percentage = score / maximum | Flutter `ExamScoring` | Please confirm (clamp at 0? rounding?) |
| Exam category and difficulty | `category`: a field on the record, else `pastPaper`, else title contains "Sectional", else full mock. `difficulty`: rounded average of the question difficulties | **Derived by the backend** | Decision: add `category` / `difficulty` to the CMS exam record |
| One running attempt per exam | Starting again resumes the running attempt | **Assumption** | Please confirm |
| Late submit grace | 0 seconds (`EXAM_SUBMIT_GRACE_SECONDS`) | **Placeholder** | Please decide (network delay) |
| Exam rewards | see "Step 9 update" at the end: 50 XP for a completed exam plus a score bonus (approved schedule). (Previously nothing was paid.) The Flutter client gives 5 XP per correct answer | Flutter client | Decision needed |
| Exam attempts count towards streak, quiz counters, achievements | **No** | **Assumption** | Please decide |
| League tiers | Tribunal, District Court, Sessions Court, High Court, Supreme Court, Constitution Bench; everyone starts in Tribunal | Flutter `LeagueTier` (start tier: assumption) | Please confirm |
| League points | XP from the reward ledger within the season (so **zero until rewards are enabled**) | Flutter `weeklyXp` | Please confirm |
| Season | Monday 00:00 to Monday 00:00 in `APP_TIMEZONE` | **Assumption** (Flutter shows "Week 11") | Please confirm length and day |
| Promotion / demotion | top 7 promoted, bottom 5 demoted among users with points > 0, per tier; **not applied** (`LEAGUE_PROMOTION_ENABLED=false`) | Flutter `promotionZoneSize`, `demotionZoneSize` | Please approve the sizes, the "points > 0" rule, tie handling and whether to switch it on |
| League table size | one table per tier (Flutter shows 30 users) | Flutter mock data | Decision: groups of 30? |
| Battle format | 5 rounds, 15 seconds per round, 10 points per correct answer, topics Mixed / BNS and BNSS / Constitution / Contract | Flutter `BattleState` | Please approve (all configurable) |
| Battle speed bonus | not implemented (Flutter adds `secondsLeft ~/ 3` per correct answer) | Flutter client | Decision (needs a shared round clock) |
| Battle tie | a draw (the Flutter UI treats a tie as a win) | **Assumption** | Please confirm |
| Battle waiting time, open-battle cap, answer grace | 10 minutes, 3 open battles per user, 0 seconds | **Placeholders** | Please decide |
| Battle rewards (win / draw / loss XP and coins) | nothing is paid (`REWARD_BATTLE_*` unset) | none | Decision needed |
| Anonymous users in battles | not allowed (`ARENA_ALLOW_ANONYMOUS=false`) | **Assumption** | Please decide |

## 10. Flutter integration notes

The Flutter app and CMS in this repository (`lib/`) now authenticate and publish through this API (`lib/data/remote/backend_auth.dart`, `cms_remote.dart`); details and remaining gaps are in [AUTHENTICATION_BACKEND.md](AUTHENTICATION_BACKEND.md). The older notes below were written before that change.

- Replace `MockContentSource` / `CmsContentSource` with an API-backed `ContentSource`; the content response fields already match the Flutter models.
- **Auth:** the app keeps using Supabase Auth to sign in and sends the access token as `Authorization: Bearer ...` to this API. Sign-up / sign-in / OTP / reset screens must be wired to Supabase Auth.
- **Quiz flow change (required):** the app must stop reading `Question.answer`, `explanation`, `refs`, `memoryTrick` and `chosenPct` from the local question bank. New flow: `POST /quiz-sessions` -> `GET .../questions` -> per question `POST .../answers` (the response carries the feedback shown after "Check") -> `POST .../complete` (the server's score, XP, coins, streak, unlocked achievements). `QuizController.commit`, `ProgressNotifier.finishQuiz`, `UserNotifier.applyProgress` and `ExamScoring` must no longer decide official numbers.
- `QuizPlans` should send `kind` + id (`lessonId`, `subjectId`, `judgmentId`) rather than question ids. 50-50 and Poll are server-side lifelines (see "Step 11 addition"); adjourn stays client-side.
- Bookmarks and read state: load `GET /me/library` at start (same `q:`, `law:`, `feed:`, `judg:`, `tip:` keys), then call the PUT/DELETE endpoints on toggle.
- `GET /me` supplies `lifetimeXp`, `coins`, `streak`, `bestStreak`, `accuracy`, `questionsAnswered`, `isPro`; `battlesWon`, `battlesLost` and `leagueIndex` (Phase 5). `followers` and `following` are not provided (social features are undecided).
- `Subject.mastery` / `accuracy` and `StudyUnit.complete` / `current` are not provided yet (progress API pending).
- The CMS's `LearnerSync` writes XP/coins/streak into Supabase `learners` from the client. That should be removed once the server owns those numbers.
- **Mock exams:** replace `ExamController` / `ExamScoring` with the attempt flow: `POST /exams/{id}/attempts` -> `GET /exam-attempts/{id}/questions` -> `PUT /exam-attempts/{id}/answers/...` (palette state, mark for review) -> `POST /exam-attempts/{id}/submit` -> result. The countdown should be re-synced from `remainingSeconds`. The simulated `rank` and `percentile` have no backend source. History comes from `GET /me/exam-attempts`; `mockSeedAttempts` is demo data.
- **Arena:** replace `leagueTableProvider` with `GET /leaderboards/league/{tier}` and `GET /me/league`; replace the simulated `BattleController` opponent with `POST /battles`, `GET /battles`, `POST /battles/{id}/join`, then per round `GET /battles/{id}/question` and `POST /battles/{id}/answers`. There is no push channel: the app must poll `GET /battles/{id}` to see an opponent join or finish. Weekly XP (`weeklyXp`) should be read from `meta.me.points`, not computed on the device.
- List endpoints return summaries (feed list has no `body`/`takeaway`; judgment list has no `facts`/`issue`/`held`/`whyItMatters`).

---

## 11. Endpoint reference

### 0. Health check

| | |
|---|---|
| **Module** | System |
| **API name** | Health check |
| **Method** | `GET` |
| **URL** | `/api/v1/health` |
| **Authentication** | None |
| **Required headers** | None |
| **Data source** | None (process info). Reports PostgreSQL state: `not_configured` until credentials are set |
| **Flutter screen / feature** | None (operations / monitoring) |
| **Status** | Implemented |

**Purpose:** Liveness check. Always `200` while the process runs; `data.database` is `not_configured`, `up` or `down`.
**Path / query parameters / body:** none.

```json
{
  "success": true,
  "data": {
    "status": "ok",
    "service": "nyaya-kural-backend",
    "version": "0.1.0",
    "uptime": 12,
    "timestamp": "2026-12-10T06:32:40.271Z",
    "database": "not_configured"
  }
}
```

**Errors:** `403 CORS_FORBIDDEN` (origin not allowed), `500 INTERNAL_ERROR`.

## Module: Learning content

### 1. List exam goals

| | |
|---|---|
| **Module** | Learning content |
| **API name** | List exam goals |
| **Method** | `GET` |
| **URL** | `/api/v1/goals` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Onboarding > Goal; Settings > Exam goal |
| **Flutter model** | `ExamGoal` (`mockGoals`) |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** Goal choices shown in onboarding and Settings > Exam goal.

**Path parameters**

_None._

**Query parameters**

_None._

**Request body:** none.

**Example request**

```bash
curl "http://localhost:5000/api/v1/goals"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "id": "clat",
      "code": "CLAT",
      "title": "CLAT / AILET",
      "subtitle": "Law school entrance"
    },
    {
      "id": "llb",
      "code": "LLB",
      "title": "LLB semesters",
      "subtitle": "3-year or 5-year course"
    }
  ]
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

### 2. List subjects

| | |
|---|---|
| **Module** | Learning content |
| **API name** | List subjects |
| **Method** | `GET` |
| **URL** | `/api/v1/subjects` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Practice tab; Subject screen |
| **Flutter model** | `Subject`, `StudyUnit` |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** Subjects (Practice tab, subject screens). `totalQuestions` is counted from the question bank. Per-user mastery/accuracy and unit complete/current are NOT included (user progress, pending).

**Path parameters**

_None._

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `goal` | string | Only subjects relevant to this goal id (e.g. `clat`, `aibe`, `jud`) |

**Request body:** none.

**Example request**

```bash
curl "http://localhost:5000/api/v1/subjects?goal=clat"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "id": "coi",
      "code": "COI",
      "title": "Constitution of India",
      "subtitle": "Fundamental Rights, Directive Principles, remedies",
      "examRelevance": [
        "clat",
        "llb"
      ],
      "units": [
        {
          "id": "coi-u1",
          "title": "The Preamble",
          "chapter": "Part I"
        },
        {
          "id": "coi-u2",
          "title": "Fundamental Rights",
          "chapter": "Part III"
        }
      ],
      "totalQuestions": 16
    },
    {
      "id": "bns",
      "code": "BNS",
      "title": "Bharatiya Nyaya Sanhita",
      "subtitle": "Replaced the IPC from 1 July 2024",
      "examRelevance": [
        "clat",
        "llb"
      ],
      "units": [
        {
          "id": "bns-u1",
          "title": "Preliminary",
          "chapter": "Ch. I"
        },
        {
          "id": "bns-u2",
          "title": "Of punishments",
          "chapter": "Ch. II"
        }
      ],
      "totalQuestions": 13
    }
  ]
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | A query or path parameter is invalid; `error.details` lists `{field, message}` |
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

### 3. Get subject

| | |
|---|---|
| **Module** | Learning content |
| **API name** | Get subject |
| **Method** | `GET` |
| **URL** | `/api/v1/subjects/{id}` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Subject screen |
| **Flutter model** | `Subject` |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** One subject with its study units.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Subject id, e.g. `coi`, `bns` |

**Query parameters**

_None._

**Request body:** none.

**Example request**

```bash
curl "http://localhost:5000/api/v1/subjects/coi"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "coi",
    "code": "COI",
    "title": "Constitution of India",
    "subtitle": "Fundamental Rights, Directive Principles, remedies",
    "examRelevance": [
      "clat",
      "llb"
    ],
    "units": [
      {
        "id": "coi-u1",
        "title": "The Preamble",
        "chapter": "Part I"
      },
      {
        "id": "coi-u2",
        "title": "Fundamental Rights",
        "chapter": "Part III"
      }
    ],
    "totalQuestions": 16
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 404 | `NOT_FOUND` | No item with that id |
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

### 4. List chapters

| | |
|---|---|
| **Module** | Learning content |
| **API name** | List chapters |
| **Method** | `GET` |
| **URL** | `/api/v1/chapters` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Learn screen |
| **Flutter model** | `Chapter` |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** Learning-path chapters (lessons are in the detail call).

**Path parameters**

_None._

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `subjectId` | string | Only chapters of this subject |

**Request body:** none.

**Example request**

```bash
curl "http://localhost:5000/api/v1/chapters?subjectId=bns"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "id": "bns-body",
      "subjectId": "bns",
      "title": "Offences against the body",
      "part": "BNS · Chapter VI",
      "lessonCount": 5
    }
  ]
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | A query or path parameter is invalid; `error.details` lists `{field, message}` |
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

### 5. Get chapter with lessons

| | |
|---|---|
| **Module** | Learning content |
| **API name** | Get chapter with lessons |
| **Method** | `GET` |
| **URL** | `/api/v1/chapters/{id}` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Chapter screen, lesson sheet |
| **Flutter model** | `Chapter`, `Lesson` |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** A chapter and its lessons. `questionIds` are ids only; question text is delivered by the future quiz API (never with answers).

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Chapter id |

**Query parameters**

_None._

**Request body:** none.

**Example request**

```bash
curl "http://localhost:5000/api/v1/chapters/bns-body"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "bns-body",
    "subjectId": "bns",
    "title": "Offences against the body",
    "part": "BNS · Chapter VI",
    "lessonCount": 5,
    "lessons": [
      {
        "id": "bns-body-1",
        "chapterId": "bns-body",
        "number": 1,
        "title": "Hurt and private defence",
        "minutes": 4,
        "xp": 20,
        "questionIds": [
          "bns-13",
          "bns-8"
        ],
        "questionCount": 5
      },
      {
        "id": "bns-body-2",
        "chapterId": "bns-body",
        "number": 2,
        "title": "Theft, extortion and cheating",
        "minutes": 4,
        "xp": 20,
        "questionIds": [
          "bns-5",
          "bns-6"
        ],
        "questionCount": 5
      }
    ]
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 404 | `NOT_FOUND` | No item with that id |
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

### 6. Get lesson

| | |
|---|---|
| **Module** | Learning content |
| **API name** | Get lesson |
| **Method** | `GET` |
| **URL** | `/api/v1/lessons/{id}` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Lesson sheet |
| **Flutter model** | `Lesson` |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** One lesson, with its subject id.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Lesson id |

**Query parameters**

_None._

**Request body:** none.

**Example request**

```bash
curl "http://localhost:5000/api/v1/lessons/bns-body-1"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "bns-body-1",
    "chapterId": "bns-body",
    "number": 1,
    "title": "Hurt and private defence",
    "minutes": 4,
    "xp": 20,
    "questionIds": [
      "bns-13",
      "bns-8"
    ],
    "questionCount": 5,
    "subjectId": "bns"
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 404 | `NOT_FOUND` | No item with that id |
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

### 7. List flashcards

| | |
|---|---|
| **Module** | Learning content |
| **API name** | List flashcards |
| **Method** | `GET` |
| **URL** | `/api/v1/flashcards` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Practice > Flashcards |
| **Flutter model** | `Flashcard` |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** Flashcards, filterable by subject or text.

**Path parameters**

_None._

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `subjectId` | string | Subject id |
| `q` | string | Text search in front, back, ref |
| `page` | integer | Page number, default 1, min 1 |
| `limit` | integer | Items per page, default 20, 1-100 |

**Request body:** none.

**Pagination:** `meta` = `{ page, limit, total, totalPages }`. Out-of-range pages return an empty `data` array.

**Example request**

```bash
curl "http://localhost:5000/api/v1/flashcards?subjectId=bns&limit=2"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "id": "f1",
      "front": "Murder vs culpable homicide: the key word?",
      "back": "Murder: the injury is SUFFICIENT in the ordinary course of nature to cause death. Culpable homicide: it is only LIKELY to cause death.",
      "subjectId": "bns",
      "ref": "BNS Sec. 100, 101"
    },
    {
      "id": "f2",
      "front": "Which BNS section punishes murder?",
      "back": "Section 103 (old IPC 302). Sec. 103(2) covers group murder on grounds such as race, caste or community.",
      "subjectId": "bns",
      "ref": "BNS Sec. 103"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 2,
    "total": 3,
    "totalPages": 2
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | A query or path parameter is invalid; `error.details` lists `{field, message}` |
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

### 8. List old-to-new law mappings

| | |
|---|---|
| **Module** | Learning content |
| **API name** | List old-to-new law mappings |
| **Method** | `GET` |
| **URL** | `/api/v1/old-new` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Practice > Old vs New law |
| **Flutter model** | `OldNew` (it has no id in the Flutter model) |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** IPC to BNS, CrPC to BNSS, Evidence to BSA mappings.

**Path parameters**

_None._

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `regime` | string | `ipc`, `crpc` or `evidence` (matches the old reference prefix) |
| `q` | string | Text search |
| `page` | integer | Page number, default 1, min 1 |
| `limit` | integer | Items per page, default 20, 1-100 |

**Request body:** none.

**Pagination:** `meta` = `{ page, limit, total, totalPages }`. Out-of-range pages return an empty `data` array.

**Example request**

```bash
curl "http://localhost:5000/api/v1/old-new?regime=ipc&limit=2"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "oldRef": "IPC 302",
      "newRef": "BNS 103",
      "topic": "Murder",
      "change": "Same core; adds group murder on grounds of race, caste or community in 103(2)."
    },
    {
      "oldRef": "IPC 299-300",
      "newRef": "BNS 100-101",
      "topic": "Culpable homicide and murder",
      "change": "Definitions carried over."
    }
  ],
  "meta": {
    "page": 1,
    "limit": 2,
    "total": 12,
    "totalPages": 6
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | A query or path parameter is invalid; `error.details` lists `{field, message}` |
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

### 9. List daily tips

| | |
|---|---|
| **Module** | Learning content |
| **API name** | List daily tips |
| **Method** | `GET` |
| **URL** | `/api/v1/tips` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Discover > Tips |
| **Flutter model** | `Tip` |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** Legal tips. `date` is relative text ("Today") in the mock data, so date sorting is not offered.

**Path parameters**

_None._

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `category` | string | Exact category, e.g. `Arrest` |
| `q` | string | Text search in title, body, ref |
| `sort` | string | `title` (default: CMS order) |
| `order` | string | `asc` (default) or `desc`; used with sort |
| `page` | integer | Page number, default 1, min 1 |
| `limit` | integer | Items per page, default 20, 1-100 |

**Request body:** none.

**Pagination:** `meta` = `{ page, limit, total, totalPages }`. Out-of-range pages return an empty `data` array.

**Example request**

```bash
curl "http://localhost:5000/api/v1/tips?limit=2"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "id": "tip-1",
      "title": "You can file a Zero FIR at any police station",
      "body": "If a crime happens outside the area of the police station you walked into, they cannot turn you away. They must register a Zero FIR and t...",
      "ref": "BNSS Sec. 173",
      "category": "Police and FIR",
      "date": "Today",
      "example": "Your phone is snatched while you are travelling in another city. File at the nearest police station and it will be forwarded."
    },
    {
      "id": "tip-2",
      "title": "Free legal aid is a right, not a favour",
      "body": "Women, children, SC/ST persons, persons in custody and people below an income limit can get a free lawyer from the Legal Services Authority.",
      "ref": "Legal Services Authorities Act, 1987 Sec. 12",
      "category": "Your rights",
      "date": "Yesterday",
      "example": "You are arrested and cannot afford a lawyer. Ask the Magistrate for a legal aid lawyer at the first hearing."
    }
  ],
  "meta": {
    "page": 1,
    "limit": 2,
    "total": 6,
    "totalPages": 3
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | A query or path parameter is invalid; `error.details` lists `{field, message}` |
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

### 10. Get tip

| | |
|---|---|
| **Module** | Learning content |
| **API name** | Get tip |
| **Method** | `GET` |
| **URL** | `/api/v1/tips/{id}` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Tip screen |
| **Flutter model** | `Tip` |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** One tip.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Tip id |

**Query parameters**

_None._

**Request body:** none.

**Example request**

```bash
curl "http://localhost:5000/api/v1/tips/tip-1"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "tip-1",
    "title": "You can file a Zero FIR at any police station",
    "body": "If a crime happens outside the area of the police station you walked into, they cannot turn you away. They must register a Zero FIR and t...",
    "ref": "BNSS Sec. 173",
    "category": "Police and FIR",
    "date": "Today",
    "example": "Your phone is snatched while you are travelling in another city. File at the nearest police station and it will be forwarded."
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 404 | `NOT_FOUND` | No item with that id |
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

## Module: Laws library

### 11. List acts

| | |
|---|---|
| **Module** | Laws library |
| **API name** | List acts |
| **Method** | `GET` |
| **URL** | `/api/v1/laws` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Laws screen |
| **Flutter model** | `LawAct` |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** The Constitution and statutes, with section counts.

**Path parameters**

_None._

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `kind` | string | `Act` or `Constitution` |

**Request body:** none.

**Example request**

```bash
curl "http://localhost:5000/api/v1/laws"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "id": "coi",
      "code": "COI",
      "title": "Constitution of India",
      "subtitle": "Articles, Parts and Schedules",
      "year": 1950,
      "replaces": "",
      "kind": "Constitution",
      "sectionCount": 21
    },
    {
      "id": "bns",
      "code": "BNS",
      "title": "Bharatiya Nyaya Sanhita, 2023",
      "subtitle": "Substantive criminal law; replaced the IPC",
      "year": 2023,
      "replaces": "Indian Penal Code, 1860",
      "kind": "Act",
      "sectionCount": 20
    }
  ]
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | A query or path parameter is invalid; `error.details` lists `{field, message}` |
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

### 12. Get act

| | |
|---|---|
| **Module** | Laws library |
| **API name** | Get act |
| **Method** | `GET` |
| **URL** | `/api/v1/laws/{actId}` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Act screen |
| **Flutter model** | `LawAct` |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** Act details plus its parts/chapters with section counts.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `actId` | string | Act id, e.g. `coi`, `bns` |

**Query parameters**

_None._

**Request body:** none.

**Example request**

```bash
curl "http://localhost:5000/api/v1/laws/bns"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "bns",
    "code": "BNS",
    "title": "Bharatiya Nyaya Sanhita, 2023",
    "subtitle": "Substantive criminal law; replaced the IPC",
    "year": 2023,
    "replaces": "Indian Penal Code, 1860",
    "kind": "Act",
    "sectionCount": 20,
    "parts": [
      {
        "name": "Ch. I · Preliminary",
        "sectionCount": 2
      },
      {
        "name": "Ch. II · Punishments",
        "sectionCount": 1
      }
    ]
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 404 | `NOT_FOUND` | No item with that id |
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

### 13. List sections of an act

| | |
|---|---|
| **Module** | Laws library |
| **API name** | List sections of an act |
| **Method** | `GET` |
| **URL** | `/api/v1/laws/{actId}/sections` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Act screen (Unread/Saved filters need user state, pending) |
| **Flutter model** | `LawSection` |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** Sections in document order. Default limit is 50 here.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `actId` | string | Act id |

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `part` | string | Exact part/chapter heading |
| `q` | string | Text search in number, title, plain text, keywords |
| `page` | integer | default 1 |
| `limit` | integer | default 50, max 100 |

**Request body:** none.

**Pagination:** `meta` = `{ page, limit, total, totalPages }`. Out-of-range pages return an empty `data` array.

**Example request**

```bash
curl "http://localhost:5000/api/v1/laws/bns/sections?q=murder&limit=2"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "id": "bns-101",
      "number": "101",
      "title": "Murder",
      "plain": "Culpable homicide is murder if the act is done with the intention of causing death, or an injury the offender knows is likely to cause de...",
      "part": "Ch. VI · Offences affecting the human body",
      "oldRef": "IPC 300",
      "keywords": [
        "murder",
        "provocation"
      ]
    },
    {
      "id": "bns-103",
      "number": "103",
      "title": "Punishment for murder",
      "plain": "Murder is punished with death or imprisonment for life, and fine. Murder by a group of five or more on grounds of race, caste, community ...",
      "part": "Ch. VI · Offences affecting the human body",
      "oldRef": "IPC 302",
      "keywords": [
        "murder",
        "mob lynching"
      ]
    }
  ],
  "meta": {
    "page": 1,
    "limit": 2,
    "total": 3,
    "totalPages": 2
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | A query or path parameter is invalid; `error.details` lists `{field, message}` |
| 404 | `NOT_FOUND` | No item with that id |
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

### 14. Get section

| | |
|---|---|
| **Module** | Laws library |
| **API name** | Get section |
| **Method** | `GET` |
| **URL** | `/api/v1/laws/{actId}/sections/{sectionId}` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Section screen |
| **Flutter model** | `LawSection` |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** Full section: plain explanation, statutory text, old reference, example, keywords.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `actId` | string | Act id |
| `sectionId` | string | Section id, e.g. `bns-103` |

**Query parameters**

_None._

**Request body:** none.

**Example request**

```bash
curl "http://localhost:5000/api/v1/laws/bns/sections/bns-103"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "actId": "bns",
    "id": "bns-103",
    "number": "103",
    "title": "Punishment for murder",
    "plain": "Murder is punished with death or imprisonment for life, and fine. Murder by a group of five or more on grounds of race, caste, community ...",
    "part": "Ch. VI · Offences affecting the human body",
    "text": "",
    "oldRef": "IPC 302",
    "example": "",
    "keywords": [
      "murder",
      "mob lynching"
    ]
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 404 | `NOT_FOUND` | No item with that id |
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

## Module: Discover

### 15. List feed

| | |
|---|---|
| **Module** | Discover |
| **API name** | List feed |
| **Method** | `GET` |
| **URL** | `/api/v1/feed` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Discover feed; High Court and News lists (unread filter needs user state, pending) |
| **Flutter model** | `FeedItem` |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** High Court and Supreme Court updates, news, articles and bills. List items omit `body` and `takeaway`.

**Path parameters**

_None._

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `kind` | string | `highCourt`, `supremeCourt`, `news`, `article` or `bill` |
| `court` | string | Exact court name |
| `tag` | string | Exact tag |
| `q` | string | Text search in title, summary, source |
| `sort` | string | `date` (default) or `title` |
| `order` | string | `asc` or `desc` (default `desc`) |
| `page` | integer | Page number, default 1, min 1 |
| `limit` | integer | Items per page, default 20, 1-100 |

**Request body:** none.

**Pagination:** `meta` = `{ page, limit, total, totalPages }`. Out-of-range pages return an empty `data` array.

**Example request**

```bash
curl "http://localhost:5000/api/v1/feed?kind=highCourt&limit=2"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "id": "hc-1",
      "kind": "highCourt",
      "title": "Bail order must record reasons, even when it is a short one, says the Court",
      "summary": "Sample update: the Court sets aside a cryptic bail order and reminds trial courts to record brief reasons.",
      "date": "2 Dec 2026",
      "readMin": 3,
      "source": "Sample data",
      "court": "Delhi High Court",
      "tags": [
        "Bail",
        "BNSS"
      ]
    },
    {
      "id": "hc-2",
      "kind": "highCourt",
      "title": "Landlord cannot cut off water and power to force an eviction, Court holds",
      "summary": "Sample update: essential services cannot be used as a weapon in a tenancy dispute.",
      "date": "1 Dec 2026",
      "readMin": 2,
      "source": "Sample data",
      "court": "Bombay High Court",
      "tags": [
        "Property",
        "Tenancy"
      ]
    }
  ],
  "meta": {
    "page": 1,
    "limit": 2,
    "total": 5,
    "totalPages": 3
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | A query or path parameter is invalid; `error.details` lists `{field, message}` |
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

### 16. Get feed item

| | |
|---|---|
| **Module** | Discover |
| **API name** | Get feed item |
| **Method** | `GET` |
| **URL** | `/api/v1/feed/{id}` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Article screen |
| **Flutter model** | `FeedItem` |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** Full article/update with `body` paragraphs and `takeaway`.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Feed item id |

**Query parameters**

_None._

**Request body:** none.

**Example request**

```bash
curl "http://localhost:5000/api/v1/feed/hc-1"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "hc-1",
    "kind": "highCourt",
    "title": "Bail order must record reasons, even when it is a short one, says the Court",
    "summary": "Sample update: the Court sets aside a cryptic bail order and reminds trial courts to record brief reasons.",
    "date": "2 Dec 2026",
    "readMin": 3,
    "source": "Sample data",
    "court": "Delhi High Court",
    "tags": [
      "Bail",
      "BNSS"
    ],
    "body": [
      "This is sample data for the design build. A real feed would be loaded from the CMS.",
      "The Bench observed that an order granting or refusing bail need not be long, but it must show that the judge applied their mind to the na..."
    ],
    "takeaway": "A bail order without reasons can be set aside."
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 404 | `NOT_FOUND` | No item with that id |
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

### 17. List judgments

| | |
|---|---|
| **Module** | Discover |
| **API name** | List judgments |
| **Method** | `GET` |
| **URL** | `/api/v1/judgments` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Discover > Judgments |
| **Flutter model** | `Judgment` |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** Judgment summaries.

**Path parameters**

_None._

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `court` | string | Exact court name |
| `q` | string | Text search in title, summary, citation |
| `sort` | string | `date` (default) or `title` |
| `order` | string | `asc` or `desc` (default `desc`) |
| `page` | integer | Page number, default 1, min 1 |
| `limit` | integer | Items per page, default 20, 1-100 |

**Request body:** none.

**Pagination:** `meta` = `{ page, limit, total, totalPages }`. Out-of-range pages return an empty `data` array.

**Example request**

```bash
curl "http://localhost:5000/api/v1/judgments?limit=2"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "id": "navtej",
      "title": "Navtej Singh Johar v. Union of India",
      "court": "Supreme Court of India",
      "date": "6 Sep 2018",
      "bench": "5-judge bench",
      "citation": "(2018) 10 SCC 1",
      "summary": "Section 377 IPC was read down so that consensual same-sex conduct between adults is not a crime.",
      "outcome": "Unanimous",
      "readSeconds": 70,
      "quizQs": 2
    },
    {
      "id": "puttaswamy",
      "title": "K.S. Puttaswamy (Retd.) v. Union of India",
      "court": "Supreme Court of India",
      "date": "24 Aug 2017",
      "bench": "9-judge bench",
      "citation": "(2017) 10 SCC 1",
      "summary": "A nine-judge Bench held that privacy is a fundamental right protected by the Constitution.",
      "outcome": "Unanimous",
      "readSeconds": 60,
      "quizQs": 2
    }
  ],
  "meta": {
    "page": 1,
    "limit": 2,
    "total": 6,
    "totalPages": 3
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | A query or path parameter is invalid; `error.details` lists `{field, message}` |
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

### 18. Judgment of the day

| | |
|---|---|
| **Module** | Discover |
| **API name** | Judgment of the day |
| **Method** | `GET` |
| **URL** | `/api/v1/judgments/today` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Home and Discover "Judgment of the day" card |
| **Flutter model** | `Judgment` |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** The CMS-featured judgment (`featuredJudgmentId`), else the first judgment. Same rule as `AppContent.judgmentOfTheDay`.

**Path parameters**

_None._

**Query parameters**

_None._

**Request body:** none.

**Example request**

```bash
curl "http://localhost:5000/api/v1/judgments/today"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "puttaswamy",
    "title": "K.S. Puttaswamy (Retd.) v. Union of India",
    "court": "Supreme Court of India",
    "date": "24 Aug 2017",
    "bench": "9-judge bench",
    "citation": "(2017) 10 SCC 1",
    "summary": "A nine-judge Bench held that privacy is a fundamental right protected by the Constitution.",
    "outcome": "Unanimous",
    "readSeconds": 60,
    "quizQs": 2,
    "facts": "Aadhaar was challenged as a breach of privacy. The government pointed to two older, larger benches, M.P. Sharma (1954) and Kharak Singh (...",
    "issue": "Is the right to privacy a fundamental right under the Constitution?",
    "held": "Yes, unanimously. Privacy is part of the right to life and personal liberty under Article 21 and the freedoms in Part III. M.P. Sharma an...",
    "whyItMatters": "It became the base for later rulings, including Navtej Singh Johar (2018) on Section 377, and for debates on data protection and surveill...",
    "questionIds": [
      "coi-3",
      "coi-11"
    ]
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 404 | `NOT_FOUND` | No item with that id |
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

### 19. Get judgment

| | |
|---|---|
| **Module** | Discover |
| **API name** | Get judgment |
| **Method** | `GET` |
| **URL** | `/api/v1/judgments/{id}` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Judgment screen |
| **Flutter model** | `Judgment` |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** Full judgment: facts, issue, held, why it matters, quiz question ids.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Judgment id |

**Query parameters**

_None._

**Request body:** none.

**Example request**

```bash
curl "http://localhost:5000/api/v1/judgments/puttaswamy"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "puttaswamy",
    "title": "K.S. Puttaswamy (Retd.) v. Union of India",
    "court": "Supreme Court of India",
    "date": "24 Aug 2017",
    "bench": "9-judge bench",
    "citation": "(2017) 10 SCC 1",
    "summary": "A nine-judge Bench held that privacy is a fundamental right protected by the Constitution.",
    "outcome": "Unanimous",
    "readSeconds": 60,
    "quizQs": 2,
    "facts": "Aadhaar was challenged as a breach of privacy. The government pointed to two older, larger benches, M.P. Sharma (1954) and Kharak Singh (...",
    "issue": "Is the right to privacy a fundamental right under the Constitution?",
    "held": "Yes, unanimously. Privacy is part of the right to life and personal liberty under Article 21 and the freedoms in Part III. M.P. Sharma an...",
    "whyItMatters": "It became the base for later rulings, including Navtej Singh Johar (2018) on Section 377, and for debates on data protection and surveill...",
    "questionIds": [
      "coi-3",
      "coi-11"
    ]
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 404 | `NOT_FOUND` | No item with that id |
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

### 20. List rights packs

| | |
|---|---|
| **Module** | Discover |
| **API name** | List rights packs |
| **Method** | `GET` |
| **URL** | `/api/v1/rights-packs` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Discover > Rights |
| **Flutter model** | `RightsPack` |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** Know-your-rights packs (bilingual).

**Path parameters**

_None._

**Query parameters**

_None._

**Request body:** none.

**Example request**

```bash
curl "http://localhost:5000/api/v1/rights-packs"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "id": "police",
      "title": {
        "en": "Police and arrest",
        "hi": "पुलिस और गिरफ्तारी"
      },
      "subtitle": "8 questions · 4 min · for everyone",
      "icon": "shield_person",
      "itemCount": 8
    },
    {
      "id": "tenant",
      "title": {
        "en": "Tenants and landlords",
        "hi": "किरायेदार और मकान मालिक"
      },
      "subtitle": "5 questions · 3 min · for everyone",
      "icon": "home_work",
      "itemCount": 3
    }
  ]
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

### 21. Get rights pack

| | |
|---|---|
| **Module** | Discover |
| **API name** | Get rights pack |
| **Method** | `GET` |
| **URL** | `/api/v1/rights-packs/{id}` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Rights screen (English/Hindi toggle) |
| **Flutter model** | `RightsPack`, `RightsItem`, `LocalText` |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** A pack with all Q&A items. Text fields are `{en, hi}` like Flutter's `LocalText`; `hi` may be null.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Pack id |

**Query parameters**

_None._

**Request body:** none.

**Example request**

```bash
curl "http://localhost:5000/api/v1/rights-packs/police"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "police",
    "title": {
      "en": "Police and arrest",
      "hi": "पुलिस और गिरफ्तारी"
    },
    "subtitle": "8 questions · 4 min · for everyone",
    "icon": "shield_person",
    "itemCount": 8,
    "items": [
      {
        "q": {
          "en": "Do police have to tell me why I am being arrested?",
          "hi": "क्या पुलिस को मुझे बताना ज़रूरी है कि मुझे क्यों गिरफ्तार किया जा रहा है?"
        },
        "a": {
          "en": "Yes. You must be told the grounds for your arrest, and you have the right to consult a lawyer of your choice.",
          "hi": "हाँ। आपको गिरफ्तारी के कारण बताए जाने चाहिए, और आपको अपनी पसंद के वकील से सलाह लेने का अधिकार है।"
        },
        "refs": [
          "Constitution Art. 22(1)",
          "BNSS Sec. 47"
        ]
      },
      {
        "q": {
          "en": "How soon must I be taken before a magistrate?",
          "hi": "मुझे कितनी जल्दी मजिस्ट्रेट के सामने पेश किया जाना चाहिए?"
        },
        "a": {
          "en": "Within 24 hours, not counting travel time to the court. Police cannot keep you longer without a magistrate's order.",
          "hi": "24 घंटे के भीतर, अदालत तक की यात्रा का समय छोड़कर। मजिस्ट्रेट के आदेश के बिना पुलिस आपको इससे अधिक समय तक नहीं रख सकती।"
        },
        "refs": [
          "Constitution Art. 22(2)",
          "BNSS Sec. 58"
        ]
      }
    ]
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 404 | `NOT_FOUND` | No item with that id |
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

### 22. List case stories

| | |
|---|---|
| **Module** | Discover |
| **API name** | List case stories |
| **Method** | `GET` |
| **URL** | `/api/v1/case-stories` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Discover feed |
| **Flutter model** | `CaseStory` |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** Case story cards.

**Path parameters**

_None._

**Query parameters**

_None._

**Request body:** none.

**Example request**

```bash
curl "http://localhost:5000/api/v1/case-stories"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "id": "cs-1",
      "year": 1973,
      "cards": 6,
      "title": "The case that saved the Constitution's core",
      "author": "Kesavananda Bharati",
      "colorIndex": 0,
      "judgmentId": "kesavananda"
    },
    {
      "id": "cs-2",
      "year": 1997,
      "cards": 5,
      "title": "How workplaces got harassment rules",
      "author": "Vishaka",
      "colorIndex": 1,
      "judgmentId": "vishaka"
    }
  ]
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

### 23. List maxims

| | |
|---|---|
| **Module** | Discover |
| **API name** | List maxims |
| **Method** | `GET` |
| **URL** | `/api/v1/maxims` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Discover / Home |
| **Flutter model** | `Maxim` |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** Latin legal maxims.

**Path parameters**

_None._

**Query parameters**

_None._

**Request body:** none.

**Example request**

```bash
curl "http://localhost:5000/api/v1/maxims"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "latin": "Audi alteram partem",
      "quote": "\"Hear the other side.\" No one should be judged without a fair chance to answer.",
      "meaning": "A core rule of natural justice."
    },
    {
      "latin": "Nemo judex in causa sua",
      "quote": "\"No one should be a judge in their own cause.\"",
      "meaning": "Rule against bias."
    }
  ]
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

## Module: Search

### 24. Global search

| | |
|---|---|
| **Module** | Search |
| **API name** | Global search |
| **Method** | `GET` |
| **URL** | `/api/v1/search` |
 | **Authentication** | None (public content) |
| **Required headers** | None. `Accept: application/json` recommended |
| **Data source** | Mock seed data by default; Supabase CMS document when `CONTENT_SOURCE=supabase`. **PostgreSQL: not used.** |
| **Flutter screen / feature** | Search screen |
| **Flutter model** | Mixed (`LawSection`, `Judgment`, `FeedItem`, `Tip`) |
| **Flutter consumer** | Content repository that fills `AppContent` (replaces `MockContentSource` / `CmsContentSource`); no API client exists in Flutter yet |
| **Status** | Implemented |

**Purpose:** Searches laws, judgments, feed and tips. Quiz questions are intentionally not searchable (they would expose answers).

**Path parameters**

_None._

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `q` | string | Required, 2-100 chars |
| `types` | string | Comma list of `laws,judgments,feed,tips` (default all) |
| `limit` | integer | Max hits per type, default 5, max 20 |

**Request body:** none.

**Example request**

```bash
curl "http://localhost:5000/api/v1/search?q=privacy&limit=2"
```

**Success response** `200 OK` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "laws": [
      {
        "actId": "coi",
        "actCode": "COI",
        "id": "coi-21",
        "number": "21",
        "title": "Protection of life and personal liberty",
        "plain": "No person shall be deprived of life or personal liberty except according to procedure established by law.",
        "part": "Part III · Fundamental Rights",
        "oldRef": "",
        "keywords": [
          "life",
          "liberty"
        ]
      }
    ],
    "judgments": [
      {
        "id": "puttaswamy",
        "title": "K.S. Puttaswamy (Retd.) v. Union of India",
        "court": "Supreme Court of India",
        "date": "24 Aug 2017",
        "bench": "9-judge bench",
        "citation": "(2017) 10 SCC 1",
        "summary": "A nine-judge Bench held that privacy is a fundamental right protected by the Constitution.",
        "outcome": "Unanimous",
        "readSeconds": 60,
        "quizQs": 2
      }
    ],
    "feed": [],
    "tips": []
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | A query or path parameter is invalid; `error.details` lists `{field, message}` |
| 503 | `CONTENT_SOURCE_UNAVAILABLE` | Only when `CONTENT_SOURCE=supabase` and Supabase cannot be reached or rejects the key |

---

# Phase 2 and Phase 3 endpoint reference

All endpoints below require `Authorization: Bearer <Supabase access token>` unless stated. Examples were captured from the running application against a real PostgreSQL engine; `REWARDS_ENABLED=true` was set while capturing so reward amounts are visible (the default is off). Ids shown (UUIDs, timestamps) vary per run.

## Module: Account and profile


### 25. Get my profile

| | |
|---|---|
| **Module** | Account and profile |
| **API name** | Get my profile |
| **Method** | `GET` |
| **URL** | `/api/v1/me` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Profile tab, Home header |
| **Flutter model** | `UserProfile` (`battlesWon`, `battlesLost`, `leagueIndex` added in Phase 5; `followers`, `following` are not owned: social features are undecided) |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** The signed-in learner's profile plus server-owned stats (XP, coins, streak, accuracy). The profile row is created on the first call after sign-in.

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

_None._

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/me" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "6a9d3cbe-7591-4df2-8b26-65413c85a4ce",
    "name": "",
    "handle": "",
    "city": "",
    "college": "",
    "bio": "",
    "goalId": "clat",
    "email": "aarav.sharma@example.com",
    "phone": "",
    "avatarUrl": null,
    "joined": "2026-12-10T07:57:18.607Z",
    "isPro": false,
    "lifetimeXp": 0,
    "coins": 0,
    "streak": 0,
    "bestStreak": 0,
    "battlesWon": 0,
    "battlesLost": 0,
    "leagueIndex": 0,
    "questionsAnswered": 0,
    "accuracy": 0
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |


### 26. Update my profile

| | |
|---|---|
| **Module** | Account and profile |
| **API name** | Update my profile |
| **Method** | `PATCH` |
| **URL** | `/api/v1/me` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>`, `Content-Type: application/json` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Edit profile screen |
| **Flutter model** | `UserProfile` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Edit profile. Server-owned fields (`isPro`, `coins`, `lifetimeXp`, `streak`, `status`, `id`) are rejected with 400, never silently ignored.

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | string | no | 2-60 chars |
| `handle` | string | no | Letters, digits, `.`, `_`; stored with a leading `@` |
| `city` | string | no | max 100 |
| `college` | string | no | max 120 |
| `bio` | string | no | max 80 (the Flutter field limit) |
| `goalId` | string | no | Must be an existing goal id (`GET /goals`) |
| `email` | string | no | Valid email or `""`. Contact detail only: it does not change the login email |
| `phone` | string | no | 7-20 chars of digits, space, `+`, `(`, `)`, `-`, or `""`. Contact detail only |
| `avatarUrl` | string or null | no | https URL reference, or `null` to clear. **Not in the Flutter UI yet** (the app draws initials) |

**Example request**

```bash
curl -X PATCH "http://localhost:5000/api/v1/me" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Aarav Sharma","handle":"aarav.law","city":"Delhi","bio":"CLAT aspirant"}'
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "6a9d3cbe-7591-4df2-8b26-65413c85a4ce",
    "name": "Aarav Sharma",
    "handle": "@aarav.law",
    "city": "Delhi",
    "college": "Delhi Public School",
    "bio": "CLAT aspirant. Loves constitutional law.",
    "goalId": "clat",
    "email": "aarav.sharma@example.com",
    "phone": "",
    "avatarUrl": "https://cdn.example.com/avatars/aarav.png",
    "joined": "2026-12-10T07:57:18.607Z",
    "isPro": false,
    "lifetimeXp": 0,
    "coins": 0,
    "streak": 0,
    "bestStreak": 0,
    "battlesWon": 0,
    "battlesLost": 0,
    "leagueIndex": 0,
    "questionsAnswered": 0,
    "accuracy": 0
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 27. Get account information

| | |
|---|---|
| **Module** | Account and profile |
| **API name** | Get account information |
| **Method** | `GET` |
| **URL** | `/api/v1/me/account` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Settings (account) |
| **Flutter model** | None (new) |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Account status, roles and whether the Supabase session is anonymous. Also available to deactivated accounts so the app can offer reactivation.

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

_None._

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/me/account" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "6a9d3cbe-7591-4df2-8b26-65413c85a4ce",
    "status": "active",
    "isAnonymous": false,
    "roles": [
      "learner"
    ],
    "joined": "2026-12-10T07:57:18.607Z",
    "isPro": false
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |


### 28. Deactivate account

| | |
|---|---|
| **Module** | Account and profile |
| **API name** | Deactivate account |
| **Method** | `POST` |
| **URL** | `/api/v1/me/deactivate` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Settings > Account |
| **Flutter model** | None (new) |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Reversible. The account is blocked from every API except `GET /me/account` and `POST /me/reactivate`. Data is kept.

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

_None._

**Example request**

```bash
curl -X POST "http://localhost:5000/api/v1/me/deactivate" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "status": "deactivated"
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |


### 29. Reactivate account

| | |
|---|---|
| **Module** | Account and profile |
| **API name** | Reactivate account |
| **Method** | `POST` |
| **URL** | `/api/v1/me/reactivate` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Settings > Account |
| **Flutter model** | None (new) |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Restores a deactivated account. A deleted account cannot be reactivated (403 `ACCOUNT_DELETED`).

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

_None._

**Example request**

```bash
curl -X POST "http://localhost:5000/api/v1/me/reactivate" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "status": "active"
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |


### 30. Delete account

| | |
|---|---|
| **Module** | Account and profile |
| **API name** | Delete account |
| **Method** | `DELETE` |
| **URL** | `/api/v1/me` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>`, `Content-Type: application/json` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Settings > Delete account |
| **Flutter model** | None (new) |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Requires `{"confirm":"DELETE"}`. Erases name, handle, city, college, bio, email, phone, avatar, settings, saved and read items, marks the account `deleted` and blocks it permanently. Quiz and reward history stay, unlinked from any identity. **The Supabase auth user itself is not removed** (that needs a service-role key the backend does not have).

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

| Field | Type | Required | Description |
|---|---|---|---|
| `confirm` | string | yes | Must be exactly `DELETE` |

**Example request**

```bash
curl -X DELETE "http://localhost:5000/api/v1/me" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"confirm":"DELETE"}'
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "status": "deleted"
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


## Module: Settings


### 31. Get my settings

| | |
|---|---|
| **Module** | Settings |
| **API name** | Get my settings |
| **Method** | `GET` |
| **URL** | `/api/v1/me/settings` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Settings screens, onboarding |
| **Flutter model** | `AppSettings` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Server-stored settings. Values default to the Flutter `AppSettings` defaults. `onboarded`, `signedIn` and `homeDemo` are client-only and not stored.

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

_None._

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/me/settings" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "themeMode": 0,
    "lang": "en",
    "sound": true,
    "haptics": true,
    "streakReminder": true,
    "leagueUpdates": true,
    "judgmentOfDay": true,
    "friendChallenges": false,
    "examAlerts": true,
    "reminderHour": 20,
    "reminderMinute": 0,
    "dailyGoalMin": 10,
    "examDays": 52,
    "explanation": "exam",
    "goalId": "clat",
    "hindiRights": false
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |


### 32. Update my settings

| | |
|---|---|
| **Module** | Settings |
| **API name** | Update my settings |
| **Method** | `PATCH` |
| **URL** | `/api/v1/me/settings` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>`, `Content-Type: application/json` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Settings, language, notification settings, onboarding (goal, daily goal, reminders) |
| **Flutter model** | `AppSettings` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Partial update: send only what changed. Unknown fields (e.g. `signedIn`) are rejected.

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

| Field | Type | Required | Description |
|---|---|---|---|
| `themeMode` | integer | no | 0 system, 1 light, 2 dark |
| `lang` | string | no | `en` or `hi` |
| `sound` | boolean | no |  |
| `haptics` | boolean | no |  |
| `streakReminder` | boolean | no |  |
| `leagueUpdates` | boolean | no |  |
| `judgmentOfDay` | boolean | no |  |
| `friendChallenges` | boolean | no |  |
| `examAlerts` | boolean | no |  |
| `hindiRights` | boolean | no |  |
| `reminderHour` | integer | no | 0-23 |
| `reminderMinute` | integer | no | 0-59 |
| `dailyGoalMin` | integer | no | 1-240 |
| `examDays` | integer | no | 0-365 |
| `explanation` | string | no | `exam` or `simple` |
| `goalId` | string | no | Existing goal id |

**Example request**

```bash
curl -X PATCH "http://localhost:5000/api/v1/me/settings" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"lang":"hi","reminderHour":7,"reminderMinute":30}'
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "themeMode": 0,
    "lang": "hi",
    "sound": true,
    "haptics": true,
    "streakReminder": true,
    "leagueUpdates": true,
    "judgmentOfDay": true,
    "friendChallenges": false,
    "examAlerts": true,
    "reminderHour": 7,
    "reminderMinute": 30,
    "dailyGoalMin": 15,
    "examDays": 52,
    "explanation": "exam",
    "goalId": "clat",
    "hindiRights": false
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


## Module: Saved and read content


### 33. Get library state

| | |
|---|---|
| **Module** | Saved and read content |
| **API name** | Get library state |
| **Method** | `GET` |
| **URL** | `/api/v1/me/library` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | App start; every bookmark/read indicator |
| **Flutter model** | `LibraryState` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** All saved and read keys in one call, in the key format of Flutter `LibraryState` (`q:`, `law:`, `feed:`, `judg:`, `tip:`).

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

_None._

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/me/library" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "saved": [],
    "read": []
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |


### 34. List saved items

| | |
|---|---|
| **Module** | Saved and read content |
| **API name** | List saved items |
| **Method** | `GET` |
| **URL** | `/api/v1/me/saved` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Saved screen (tabs) |
| **Flutter model** | `LibraryState.saved` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Saved items, newest first, with their titles. Filter by category with `type`.

**Path parameters**

_None._

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `type` | string | Category filter: `question`, `law`, `feed`, `judgment`, `tip` |
| `page` | integer | Page number, default 1 |
| `limit` | integer | Items per page, default 20, max 100 |

**Request body**

_None._

**Pagination:** `meta` = `{ page, limit, total, totalPages }`.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/me/saved?type=judgment" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 0,
    "totalPages": 1
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 35. Save an item

| | |
|---|---|
| **Module** | Saved and read content |
| **API name** | Save an item |
| **Method** | `PUT` |
| **URL** | `/api/v1/me/saved/{type}/{id}` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Bookmark buttons (law section, judgment, feed item, tip, quiz question) |
| **Flutter model** | `LibraryNotifier.toggleSaved` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Bookmark content. Idempotent. The item must exist in the published content. Saved questions return only the question text, never the answer.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `type` | string | `question`, `law`, `feed`, `judgment` or `tip` |
| `id` | string | Content id (question id, law section id, feed id, judgment id or tip id) |

**Query parameters**

_None._

**Request body**

_None._

**Example request**

```bash
curl -X PUT "http://localhost:5000/api/v1/me/saved/judgment/puttaswamy" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "key": "judg:puttaswamy",
    "saved": true
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |


### 36. Remove a saved item

| | |
|---|---|
| **Module** | Saved and read content |
| **API name** | Remove a saved item |
| **Method** | `DELETE` |
| **URL** | `/api/v1/me/saved/{type}/{id}` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Saved screen, bookmark buttons |
| **Flutter model** | `LibraryNotifier.toggleSaved` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Removes a bookmark. Idempotent (`removed:false` if it was not saved).

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `type` | string | `question`, `law`, `feed`, `judgment` or `tip` |
| `id` | string | Content id (question id, law section id, feed id, judgment id or tip id) |

**Query parameters**

_None._

**Request body**

_None._

**Example request**

```bash
curl -X DELETE "http://localhost:5000/api/v1/me/saved/law/bns-103" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "key": "judg:puttaswamy",
    "saved": false,
    "removed": true
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 37. List read items

| | |
|---|---|
| **Module** | Saved and read content |
| **API name** | List read items |
| **Method** | `GET` |
| **URL** | `/api/v1/me/read` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Unread filters (laws, High Court / News list) |
| **Flutter model** | `LibraryState.read` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Items marked read, newest first.

**Path parameters**

_None._

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `type` | string | Category filter |
| `page` | integer | Page number, default 1 |
| `limit` | integer | Items per page, default 20, max 100 |

**Request body**

_None._

**Pagination:** `meta` = `{ page, limit, total, totalPages }`.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/me/read" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 0,
    "totalPages": 1
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 38. Mark an item read

| | |
|---|---|
| **Module** | Saved and read content |
| **API name** | Mark an item read |
| **Method** | `PUT` |
| **URL** | `/api/v1/me/read/{type}/{id}` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Section, judgment, article and tip screens (auto-mark on open) |
| **Flutter model** | `LibraryNotifier.markRead` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Marks content read. Idempotent. Reading judgments counts toward the "Judgment reader" achievement; `unlockedAchievements` lists any unlocked by this call.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `type` | string | `question`, `law`, `feed`, `judgment` or `tip` |
| `id` | string | Content id (question id, law section id, feed id, judgment id or tip id) |

**Query parameters**

_None._

**Request body**

_None._

**Example request**

```bash
curl -X PUT "http://localhost:5000/api/v1/me/read/law/bns-103" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "read": [
      "law:bns-103"
    ],
    "unlockedAchievements": []
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |


### 39. Mark many items read

| | |
|---|---|
| **Module** | Saved and read content |
| **API name** | Mark many items read |
| **Method** | `POST` |
| **URL** | `/api/v1/me/read/bulk` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>`, `Content-Type: application/json` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | News list "Mark all read" |
| **Flutter model** | `LibraryNotifier.markAllRead` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Marks up to 100 items read in one transaction (Flutter `markAllRead`).

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

| Field | Type | Required | Description |
|---|---|---|---|
| `items` | array | yes | 1-100 objects `{ type, id }` |

**Example request**

```bash
curl -X POST "http://localhost:5000/api/v1/me/read/bulk" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"items":[{"type":"feed","id":"hc-1"},{"type":"tip","id":"tip-1"}]}'
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "read": [
      "feed:hc-1",
      "tip:tip-1"
    ],
    "unlockedAchievements": []
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |


### 40. Mark an item unread

| | |
|---|---|
| **Module** | Saved and read content |
| **API name** | Mark an item unread |
| **Method** | `DELETE` |
| **URL** | `/api/v1/me/read/{type}/{id}` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Feed item "mark unread" |
| **Flutter model** | `LibraryNotifier.toggleRead` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Marks content unread. Idempotent.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `type` | string | `question`, `law`, `feed`, `judgment` or `tip` |
| `id` | string | Content id (question id, law section id, feed id, judgment id or tip id) |

**Query parameters**

_None._

**Request body**

_None._

**Example request**

```bash
curl -X DELETE "http://localhost:5000/api/v1/me/read/tip/tip-1" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "key": "tip:tip-1",
    "read": false,
    "removed": true
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


## Module: Quiz


### 41. Get daily quiz

| | |
|---|---|
| **Module** | Quiz |
| **API name** | Get daily quiz |
| **Method** | `GET` |
| **URL** | `/api/v1/quizzes/daily` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Home "Today's daily quiz" card |
| **Flutter model** | `DailyQuiz` (CMS) without `questionIds` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Metadata of today's quiz. Same selection rule as the Flutter app: a CMS quiz dated today, else the undated default, else the most recent past one. "Today" is in `APP_TIMEZONE`. Question ids stay on the server.

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

_None._

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/quizzes/daily" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "dq-default",
    "title": "5 questions on BNS and Constitution",
    "chip": "Daily quiz · BNS and Constitution",
    "minutes": 4,
    "xp": 50,
    "date": "2026-12-10",
    "questionCount": 5,
    "completedToday": false
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |


### 42. Start a quiz session

| | |
|---|---|
| **Module** | Quiz |
| **API name** | Start a quiz session |
| **Method** | `POST` |
| **URL** | `/api/v1/quiz-sessions` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>`, `Content-Type: application/json` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Every quiz entry point (`QuizPlans.*`, `launchQuiz`) |
| **Flutter model** | `QuizConfig` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Creates a session and selects its questions on the server (client-chosen question lists are not accepted). Supported kinds: `daily`, `lesson`, `subject`, `judgment`. Not yet supported: `review`, `warmup`, `weak` (need the mistakes notebook) and CLAT/AIBE practice-set kinds (the `ps-*` sets exist only in the Flutter mock data; mock exams are in Phase 4 below). Enforces the free daily limit when one is configured.

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

| Field | Type | Required | Description |
|---|---|---|---|
| `kind` | string | yes | `daily` | `lesson` | `subject` | `judgment` |
| `lessonId` | string | kind=lesson | Lesson id |
| `subjectId` | string | kind=subject | Subject id |
| `count` | integer | no | kind=subject only. 1-20, default 10 |
| `judgmentId` | string | kind=judgment | Judgment id |

**Example request**

```bash
curl -X POST "http://localhost:5000/api/v1/quiz-sessions" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"kind":"daily"}'
```

**Success response** `201` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "452439e7-e1f7-43bb-b7c0-e44b22da0fc0",
    "kind": "daily",
    "refId": "dq-default",
    "status": "active",
    "total": 5,
    "answered": 0,
    "startedAt": "2026-12-10T07:57:18.771Z",
    "expiresAt": "2026-12-10T09:57:18.771Z",
    "completedAt": null
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 422 | `NO_QUESTIONS_AVAILABLE` | No questions are published for this quiz |
| 403 | `FREE_LIMIT_REACHED` | Free daily session limit reached (only when a limit is configured) |


### 43. Get quiz session

| | |
|---|---|
| **Module** | Quiz |
| **API name** | Get quiz session |
| **Method** | `GET` |
| **URL** | `/api/v1/quiz-sessions/{id}` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Quiz screen (resume) |
| **Flutter model** | `QuizState` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Session status and progress. Only the owner can read it (others get 404).

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Quiz session id (UUID) |

**Query parameters**

_None._

**Request body**

_None._

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/quiz-sessions/{sessionId}" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "452439e7-e1f7-43bb-b7c0-e44b22da0fc0",
    "kind": "daily",
    "refId": "dq-default",
    "status": "active",
    "total": 5,
    "answered": 4,
    "startedAt": "2026-12-10T07:57:18.771Z",
    "expiresAt": "2026-12-10T09:57:18.771Z",
    "completedAt": null
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |


### 44. Fetch session questions

| | |
|---|---|
| **Module** | Quiz |
| **API name** | Fetch session questions |
| **Method** | `GET` |
| **URL** | `/api/v1/quiz-sessions/{id}/questions` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Quiz screen |
| **Flutter model** | `Question` (without `answer`, `explanation`, `refs`, `memoryTrick`, `chosenPct`), `Passage` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** The session's questions in order, **without** answers, explanations, references, memory tricks or audience percentages. Passage-based questions include their passage text. Only for an active session.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Quiz session id (UUID) |

**Query parameters**

_None._

**Request body**

_None._

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/quiz-sessions/{sessionId}/questions" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "session": {
      "id": "452439e7-e1f7-43bb-b7c0-e44b22da0fc0",
      "kind": "daily",
      "refId": "dq-default",
      "status": "active",
      "total": 5,
      "answered": 4,
      "startedAt": "2026-12-10T07:57:18.771Z",
      "expiresAt": "2026-12-10T09:57:18.771Z",
      "completedAt": null
    },
    "questions": [
      {
        "id": "bns-5",
        "subjectId": "bns",
        "topic": "Theft",
        "stem": "Which is essential for the offence of theft under BNS Sec. 303?",
        "options": [
          "The property is immovable",
          "Dishonest taking of movable property without consent"
        ],
        "section": "",
        "difficulty": 1,
        "passageId": null,
        "passage": null,
        "answered": false
      },
      {
        "id": "coi-2",
        "subjectId": "coi",
        "topic": "Equality",
        "stem": "Which Article guarantees equality before the law and equal protection of the laws?",
        "options": [
          "Article 14",
          "Article 15"
        ],
        "section": "",
        "difficulty": 1,
        "passageId": null,
        "passage": null,
        "answered": true
      }
    ]
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 410 | `SESSION_EXPIRED` | The quiz session passed its expiry time |
| 409 | `SESSION_NOT_ACTIVE` | The session is already completed or abandoned |


### 45. Submit an answer

| | |
|---|---|
| **Module** | Quiz |
| **API name** | Submit an answer |
| **Method** | `POST` |
| **URL** | `/api/v1/quiz-sessions/{id}/answers` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>`, `Content-Type: application/json` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Quiz screen "Check" button |
| **Flutter model** | `AnswerRecord`, `Question` feedback fields |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Locks in the answer for one question. The server decides correctness and then returns the feedback the Flutter quiz shows after "Check": correct index, explanation, references, memory trick. One answer per question; a second attempt returns 409. A score, XP or any other client-computed value is rejected (400).

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Quiz session id (UUID) |

**Query parameters**

_None._

**Request body**

| Field | Type | Required | Description |
|---|---|---|---|
| `questionId` | string | yes | A question id of this session |
| `chosenIndex` | integer | yes | Zero-based option index |

**Example request**

```bash
curl -X POST "http://localhost:5000/api/v1/quiz-sessions/{sessionId}/answers" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"questionId":"bns-5","chosenIndex":1}'
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "questionId": "bns-5",
    "chosenIndex": 1,
    "correct": true,
    "correctIndex": 1,
    "explanation": "Theft needs dishonest intention, movable property, taking it out of someone's possession, and no consent. Force would make it r...",
    "refs": [
      "BNS Sec. 303"
    ],
    "memoryTrick": null
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 400 | `QUESTION_NOT_IN_SESSION` | The question is not part of this session |
| 409 | `ALREADY_ANSWERED` | This question already has an answer in the session |
| 410 | `SESSION_EXPIRED` | The quiz session passed its expiry time |
| 409 | `SESSION_NOT_ACTIVE` | The session is already completed or abandoned |


### 46. Complete a quiz session

| | |
|---|---|
| **Module** | Quiz |
| **API name** | Complete a quiz session |
| **Method** | `POST` |
| **URL** | `/api/v1/quiz-sessions/{id}/complete` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Quiz result screen (`QuizController.commit` today) |
| **Flutter model** | `QuizState` result |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Scores the session on the server (score = number correct; unanswered questions are skipped), then applies rewards (when enabled), the day's streak and achievements in ONE database transaction. Idempotent: repeating it returns the stored result with `alreadyCompleted:true` and pays nothing again. The example below was captured with `REWARDS_ENABLED=true`; by default `rewards` is `{enabled:false, xp:0, coins:0}`.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Quiz session id (UUID) |

**Query parameters**

_None._

**Request body**

_None._

**Example request**

```bash
curl -X POST "http://localhost:5000/api/v1/quiz-sessions/{sessionId}/complete" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "sessionId": "452439e7-e1f7-43bb-b7c0-e44b22da0fc0",
    "kind": "daily",
    "refId": "dq-default",
    "status": "completed",
    "score": 4,
    "maxScore": 5,
    "total": 5,
    "correct": 4,
    "wrong": 1,
    "skipped": 0,
    "accuracy": 0.8,
    "accuracyPercent": 80,
    "timeTakenSeconds": 0,
    "completedAt": "2026-12-10T07:57:18.825Z",
    "localDay": "2026-12-10",
    "rewards": {
      "enabled": true,
      "xp": 50,
      "coins": 8
    },
    "review": [
      {
        "questionId": "bns-5",
        "stem": "Which is essential for the offence of theft under BNS Sec. 303?",
        "options": [
          "The property is immovable",
          "Dishonest taking of movable property without consent"
        ],
        "chosenIndex": 1,
        "correct": true,
        "correctIndex": 1,
        "explanation": "Theft needs dishonest intention, movable property, taking it out of someone's possession, and no consent. Force would make it r...",
        "refs": [
          "BNS Sec. 303"
        ],
        "memoryTrick": null
      },
      {
        "questionId": "coi-2",
        "stem": "Which Article guarantees equality before the law and equal protection of the laws?",
        "options": [
          "Article 14",
          "Article 15"
        ],
        "chosenIndex": 0,
        "correct": true,
        "correctIndex": 0,
        "explanation": "Article 14 applies to all persons. Articles 15 and 16 deal with discrimination and public employment.",
        "refs": [
          "Constitution Art. 14"
        ],
        "memoryTrick": null
      }
    ],
    "alreadyCompleted": false,
    "unlockedAchievements": [],
    "streak": {
      "current": 1,
      "longest": 1
    }
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 422 | `NO_ANSWERS_SUBMITTED` | Completing needs at least one answer |
| 410 | `SESSION_EXPIRED` | The quiz session passed its expiry time |
| 409 | `SESSION_NOT_ACTIVE` | The session is already completed or abandoned |


### 47. Get quiz result

| | |
|---|---|
| **Module** | Quiz |
| **API name** | Get quiz result |
| **Method** | `GET` |
| **URL** | `/api/v1/quiz-sessions/{id}/result` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Quiz result screen, answer review |
| **Flutter model** | `QuizState` result |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** The stored result with a per-question review (chosen option, correct option, explanation). Only after completion.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Quiz session id (UUID) |

**Query parameters**

_None._

**Request body**

_None._

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/quiz-sessions/{sessionId}/result" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "sessionId": "452439e7-e1f7-43bb-b7c0-e44b22da0fc0",
    "kind": "daily",
    "refId": "dq-default",
    "status": "completed",
    "score": 4,
    "maxScore": 5,
    "total": 5,
    "correct": 4,
    "wrong": 1,
    "skipped": 0,
    "accuracy": 0.8,
    "accuracyPercent": 80,
    "timeTakenSeconds": 0,
    "completedAt": "2026-12-10T07:57:18.825Z",
    "localDay": "2026-12-10",
    "rewards": {
      "enabled": true,
      "xp": 50,
      "coins": 8
    },
    "review": [
      {
        "questionId": "bns-5",
        "stem": "Which is essential for the offence of theft under BNS Sec. 303?",
        "options": [
          "The property is immovable",
          "Dishonest taking of movable property without consent"
        ],
        "chosenIndex": 1,
        "correct": true,
        "correctIndex": 1,
        "explanation": "Theft needs dishonest intention, movable property, taking it out of someone's possession, and no consent. Force would make it r...",
        "refs": [
          "BNS Sec. 303"
        ],
        "memoryTrick": null
      },
      {
        "questionId": "coi-2",
        "stem": "Which Article guarantees equality before the law and equal protection of the laws?",
        "options": [
          "Article 14",
          "Article 15"
        ],
        "chosenIndex": 0,
        "correct": true,
        "correctIndex": 0,
        "explanation": "Article 14 applies to all persons. Articles 15 and 16 deal with discrimination and public employment.",
        "refs": [
          "Constitution Art. 14"
        ],
        "memoryTrick": null
      }
    ]
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 409 | `SESSION_NOT_COMPLETED` | The result exists only after the session is completed |


### 48. Get quiz history

| | |
|---|---|
| **Module** | Quiz |
| **API name** | Get quiz history |
| **Method** | `GET` |
| **URL** | `/api/v1/me/quiz-sessions` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Profile / history (no Flutter screen yet) |
| **Flutter model** | None (new) |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** The user's sessions, newest first.

**Path parameters**

_None._

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `status` | string | `active`, `completed`, `expired`, `abandoned` |
| `kind` | string | `daily`, `lesson`, `subject`, `judgment` |
| `page` | integer | Page number, default 1 |
| `limit` | integer | Items per page, default 20, max 100 |

**Request body**

_None._

**Pagination:** `meta` = `{ page, limit, total, totalPages }`.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/me/quiz-sessions?status=completed" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "id": "452439e7-e1f7-43bb-b7c0-e44b22da0fc0",
      "kind": "daily",
      "refId": "dq-default",
      "status": "completed",
      "total": 5,
      "answered": 0,
      "startedAt": "2026-12-10T07:57:18.771Z",
      "expiresAt": "2026-12-10T09:57:18.771Z",
      "completedAt": "2026-12-10T07:57:18.825Z",
      "correct": 4,
      "score": 4,
      "accuracy": 0.8,
      "timeTakenSeconds": 0
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1,
    "totalPages": 1
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 49. Get quiz statistics

| | |
|---|---|
| **Module** | Quiz |
| **API name** | Get quiz statistics |
| **Method** | `GET` |
| **URL** | `/api/v1/me/quiz-stats` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Profile stats, Home |
| **Flutter model** | `UserProfile` stats |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Totals, accuracy, streak and free-usage status.

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

_None._

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/me/quiz-stats" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "xp": 50,
    "coins": 8,
    "sessionsCompleted": 1,
    "questionsAnswered": 5,
    "correctAnswers": 4,
    "accuracy": 0.8,
    "streak": {
      "current": 1,
      "longest": 1,
      "lastActivityDate": "2026-12-10"
    },
    "freeUsage": {
      "limit": null,
      "used": null,
      "remaining": null,
      "isPro": false,
      "enforced": false
    },
    "rewardsEnabled": true
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |


## Module: Rewards, streaks and achievements


### 50. Get reward history

| | |
|---|---|
| **Module** | Rewards, streaks and achievements |
| **API name** | Get reward history |
| **Method** | `GET` |
| **URL** | `/api/v1/me/rewards` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Profile (no Flutter screen yet) |
| **Flutter model** | None (new) |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** The append-only reward ledger, newest first. Empty while rewards are disabled.

**Path parameters**

_None._

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `kind` | string | `xp` or `coins` |
| `page` | integer | Page number, default 1 |
| `limit` | integer | Items per page, default 20, max 100 |

**Request body**

_None._

**Pagination:** `meta` = `{ page, limit, total, totalPages }`.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/me/rewards?kind=xp" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "id": "417201bc-c080-418d-a836-9f0bbbe4afba",
      "kind": "xp",
      "amount": 10,
      "reason": "daily_bonus",
      "sourceType": "daily",
      "sourceId": "2026-12-10",
      "createdAt": "2026-12-10T07:57:18.825Z"
    },
    {
      "id": "9dc9e58e-b80b-4c96-bc8a-ebb16af3c94d",
      "kind": "xp",
      "amount": 40,
      "reason": "correct_answers",
      "sourceType": "quiz_session",
      "sourceId": "452439e7-e1f7-43bb-b7c0-e44b22da0fc0",
      "createdAt": "2026-12-10T07:57:18.825Z"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 2,
    "totalPages": 1
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 51. Get streak

| | |
|---|---|
| **Module** | Rewards, streaks and achievements |
| **API name** | Get streak |
| **Method** | `GET` |
| **URL** | `/api/v1/me/streak` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Home streak card, Profile |
| **Flutter model** | `UserProfile.streak`, `bestStreak` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Current and longest streak, last activity date, recent active days and milestones (the streak achievements: 7 and 30 days).

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

_None._

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/me/streak" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "current": 1,
    "longest": 1,
    "lastActivityDate": "2026-12-10",
    "recentDays": [
      "2026-12-10"
    ],
    "milestones": [
      {
        "achievementId": "a1",
        "title": "Week warrior",
        "target": 7,
        "reached": false,
        "unlockedAt": null
      },
      {
        "achievementId": "a9",
        "title": "Month of law",
        "target": 30,
        "reached": false,
        "unlockedAt": null
      }
    ]
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |


### 52. Get my achievements

| | |
|---|---|
| **Module** | Rewards, streaks and achievements |
| **API name** | Get my achievements |
| **Method** | `GET` |
| **URL** | `/api/v1/me/achievements` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/`). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Profile > Collection |
| **Flutter model** | `Achievement` (`progress`, `earned`) |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** The catalogue merged with the user's progress. `tracked:false` ones cannot be measured yet (a `note` says why).

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

_None._

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/me/achievements" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "id": "a1",
      "title": "Week warrior",
      "hint": "7-day streak",
      "icon": "local_fire_department",
      "target": 7,
      "asset": "assets/app/streak-flame-256.png",
      "tracked": true,
      "progress": 1,
      "earned": false,
      "unlockedAt": null
    },
    {
      "id": "a2",
      "title": "First victory",
      "hint": "Win a battle",
      "icon": "gavel",
      "target": 1,
      "asset": "assets/app/battle-256.png",
      "tracked": false,
      "progress": 0,
      "earned": false,
      "unlockedAt": null,
      "note": "Needs battles (Phase 5)"
    }
  ]
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |


### 53. Get achievement catalogue

| | |
|---|---|
| **Module** | Rewards, streaks and achievements |
| **API name** | Get achievement catalogue |
| **Method** | `GET` |
| **URL** | `/api/v1/achievements` |
| **Authentication** | None (public) |
| **Required headers** | None |
| **Data source** | Seed / CMS content. PostgreSQL: not used. |
| **Flutter screen / feature** | Profile > Collection |
| **Flutter model** | `Achievement` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented |

**Purpose:** Public achievement definitions from the Flutter app (`mockAchievements`) without the mock progress.

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

_None._

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/achievements"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "id": "a1",
      "title": "Week warrior",
      "hint": "7-day streak",
      "icon": "local_fire_department",
      "target": 7,
      "asset": "assets/app/streak-flame-256.png",
      "tracked": true
    },
    {
      "id": "a2",
      "title": "First victory",
      "hint": "Win a battle",
      "icon": "gavel",
      "target": 1,
      "asset": "assets/app/battle-256.png",
      "tracked": false
    }
  ]
}
```

**Error responses**

_None._

---

# Phase 4 and Phase 5 endpoint reference

Endpoints 54-88. All require `Authorization: Bearer <Supabase access token>` unless marked public. Examples were captured from the running application against a real PostgreSQL engine with **illustrative, unapproved** reward amounts configured so reward fields are visible (by default nothing is paid). Ids and timestamps vary per run.

## Module: Mock exams: catalogue


### 54. List exams

| | |
|---|---|
| **Module** | Mock exams: catalogue |
| **API name** | List exams |
| **Method** | `GET` |
| **URL** | `/api/v1/exams` |
| **Authentication** | None (public) |
| **Required headers** | None |
| **Data source** | Published content (mock seed or the CMS Supabase document). PostgreSQL: not used. |
| **Flutter screen / feature** | Mock exam hub (CLAT / AIBE / Judiciary tabs) |
| **Flutter model** | `MockExam` (without `sections.questionIds`, `instructions`) |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested |

**Purpose:** The exam catalogue (CLAT, AIBE, judiciary) from the CMS document. Rules (duration, marks, negative marking) come from each exam record; an exam without them is listed with `available:false` and `unavailableReason`. Never contains question ids or answers.

**Path parameters**

_None._

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `kind` | string | `clat`, `aibe` or `judiciary` |
| `category` | string | `full-mock`, `sectional`, `past-paper` (derived, see business rules) |
| `difficulty` | integer | Rounded average question difficulty (the Flutter `Question.difficulty` scale, 1-3 in the data) |
| `availability` | string | `free` or `pro` (from `freeToAttempt`) |
| `available` | boolean | `true` = can be started now |
| `q` | string | Search in title and subtitle |
| `sort` | string | `title`, `durationMin`, `questionCount`, `participants`, `difficulty`, `kind` (default) |
| `order` | string | `asc` (default) or `desc` |
| `page` | integer | Page number, default 1 |
| `limit` | integer | Items per page, default 20, max 100 |

**Request body**

_None._

**Validation rules:** Enum values for `kind`, `category`, `availability`, `sort`, `order`; `difficulty` 1-5; `available` is `true`/`false`; `page` >= 1; `limit` 1-100. Anything else is 400.

**Database operations:** None. Reads the published content snapshot (CMS document).

**Business rules:** `category` is derived (the CMS record has no such field yet): a `category` on the record wins, else `pastPaper` -> `past-paper`, else a title containing "Sectional" -> `sectional`, else `full-mock`. `difficulty` is the rounded average of its questions. `maxMarks` = questions x `correctMarks`. `participants` is the CMS-stored number, not a live count.

**Pagination:** `meta` = `{ page, limit, total, totalPages }` plus endpoint-specific fields.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/exams?kind=clat&sort=durationMin&order=desc&limit=2"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "id": "clat-4",
      "kind": "clat",
      "title": "CLAT Mini Mock 4",
      "subtitle": "Exam pattern · 5 sections · passage-based",
      "category": "full-mock",
      "pastPaper": false,
      "freeToAttempt": true,
      "difficulty": 1,
      "participants": 4310,
      "durationMin": 35,
      "correctMarks": 1,
      "negativeMarks": 0.25,
      "questionCount": 27,
      "maxMarks": 27,
      "sections": [
        {
          "name": "English Language",
          "questionCount": 6
        },
        {
          "name": "Current Affairs & GK",
          "questionCount": 5
        }
      ],
      "available": true,
      "unavailableReason": null
    },
    {
      "id": "clat-legal",
      "kind": "clat",
      "title": "CLAT Sectional: Legal Reasoning",
      "subtitle": "Principle and facts · 3 passages",
      "category": "sectional",
      "pastPaper": false,
      "freeToAttempt": true,
      "difficulty": 1,
      "participants": 2860,
      "durationMin": 14,
      "correctMarks": 1,
      "negativeMarks": 0.25,
      "questionCount": 9,
      "maxMarks": 9,
      "sections": [
        {
          "name": "Legal Reasoning",
          "questionCount": 9
        }
      ],
      "available": true,
      "unavailableReason": null
    }
  ],
  "meta": {
    "page": 1,
    "limit": 2,
    "total": 3,
    "totalPages": 2
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 55. List exam kinds

| | |
|---|---|
| **Module** | Mock exams: catalogue |
| **API name** | List exam kinds |
| **Method** | `GET` |
| **URL** | `/api/v1/exams/kinds` |
| **Authentication** | None (public) |
| **Required headers** | None |
| **Data source** | Published content (mock seed or the CMS Supabase document). PostgreSQL: not used. |
| **Flutter screen / feature** | Mock exam hub tabs |
| **Flutter model** | `ExamKind` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested |

**Purpose:** The supported exam types with how many exams and which categories each has.

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

_None._

**Validation rules:** None.

**Database operations:** None. Reads the content snapshot.

**Business rules:** Kinds are the Flutter `ExamKind` values: `clat`, `aibe`, `judiciary`.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/exams/kinds"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "kind": "clat",
      "exams": 3,
      "available": 3,
      "categories": {
        "full-mock": 1,
        "sectional": 2
      }
    },
    {
      "kind": "aibe",
      "exams": 2,
      "available": 2,
      "categories": {
        "full-mock": 2
      }
    }
  ]
}
```

**Error responses**

_None._


### 56. Get exam details

| | |
|---|---|
| **Module** | Mock exams: catalogue |
| **API name** | Get exam details |
| **Method** | `GET` |
| **URL** | `/api/v1/exams/{id}` |
| **Authentication** | None (public) |
| **Required headers** | None |
| **Data source** | Published content (mock seed or the CMS Supabase document). PostgreSQL: not used. |
| **Flutter screen / feature** | Exam instructions screen |
| **Flutter model** | `MockExam` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested |

**Purpose:** One exam with its sections (names and question counts), rules and instructions. These are the "papers and sets" of an exam type: full mocks, sectional tests and past papers are separate exam records, filtered with `category`.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Exam id, e.g. `clat-4`, `clat-legal`, `aibe-1` |

**Query parameters**

_None._

**Request body**

_None._

**Validation rules:** `id` 1-100 chars.

**Database operations:** None. Reads the content snapshot.

**Business rules:** Instructions are the CMS text and are shown as written (the CLAT text states +1 / -0.25, which matches the stored rules). Practice sets (`ps-clat-*`, `ps-aibe-*`) exist only in the Flutter mock data and are NOT in the CMS document, so they are not served (PENDING).

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/exams/clat-legal"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "clat-legal",
    "kind": "clat",
    "title": "CLAT Sectional: Legal Reasoning",
    "subtitle": "Principle and facts · 3 passages",
    "category": "sectional",
    "pastPaper": false,
    "freeToAttempt": true,
    "difficulty": 1,
    "participants": 2860,
    "durationMin": 14,
    "correctMarks": 1,
    "negativeMarks": 0.25,
    "questionCount": 9,
    "maxMarks": 9,
    "sections": [
      {
        "name": "Legal Reasoning",
        "questionCount": 9
      }
    ],
    "available": true,
    "unavailableReason": null,
    "instructions": [
      "The test has five sections. You can move between sections at any time.",
      "Each correct answer carries +1 mark. Each wrong answer carries a penalty of 0.25 marks. Unanswered questions carry no marks."
    ]
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


## Module: Mock exams: attempts


### 57. Start a mock exam

| | |
|---|---|
| **Module** | Mock exams: attempts |
| **API name** | Start a mock exam |
| **Method** | `POST` |
| **URL** | `/api/v1/exams/{id}/attempts` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Exam instructions "Start" -> exam screen (`ExamController.start`) |
| **Flutter model** | `ExamState` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Creates a unique exam attempt and starts the server-side clock (`expiresAt` = now + `durationMin`). The exam's rules and section structure are snapshotted into the attempt. If the user already has a running attempt for the exam it is resumed (`200`, `meta.resumed:true`) instead of creating a second one.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Exam id |

**Query parameters**

_None._

**Request body**

_None._

**Validation rules:** Exam must exist and be available. Non-free exams need a Pro account.

**Database operations:** Reads the exam. `INSERT exam_attempts` (partial unique index `(user_id, exam_id) WHERE status = 'in_progress'` allows one running attempt per exam). A running attempt past its deadline is graded first (see Submit), then a new one starts.

**Business rules:** No defaults: duration, `correctMarks` and `negativeMarks` must be on the exam record. Section order and question order follow the exam record. The timer is the server's; the client countdown is display only.

**Pagination:** `meta` = `{ page, limit, total, totalPages }` plus endpoint-specific fields.

**Example request**

```bash
curl -X POST "http://localhost:5000/api/v1/exams/clat-legal/attempts" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `201` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "baca8a6c-4f94-49d7-8f81-f74793fde487",
    "examId": "clat-legal",
    "kind": "clat",
    "title": "CLAT Sectional: Legal Reasoning",
    "status": "in_progress",
    "startedAt": "2026-12-10T08:25:25.738Z",
    "expiresAt": "2026-12-10T08:39:25.738Z",
    "submittedAt": null,
    "durationMin": 14,
    "remainingSeconds": 840,
    "serverTime": "2026-12-10T08:25:25.750Z",
    "rules": {
      "correctMarks": 1,
      "negativeMarks": 0.25
    },
    "counts": {
      "total": 9,
      "answered": 0,
      "unanswered": 9,
      "markedForReview": 0
    },
    "sections": [
      {
        "name": "Legal Reasoning",
        "questionCount": 9
      }
    ]
  },
  "meta": {
    "resumed": false
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 409 | `EXAM_UNAVAILABLE` | The exam record has no duration / marks rules, or no usable questions (`details.reason`) |
| 403 | `PRO_REQUIRED` | The exam is not free (`freeToAttempt:false`) and the account is not Pro |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 58. Get exam attempt (time remaining)

| | |
|---|---|
| **Module** | Mock exams: attempts |
| **API name** | Get exam attempt (time remaining) |
| **Method** | `GET` |
| **URL** | `/api/v1/exam-attempts/{id}` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Exam timer, palette summary |
| **Flutter model** | `ExamState.remaining`, `answeredCount`, `markedCount` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Attempt status, server time, `remainingSeconds`, and counts of answered / unanswered / marked-for-review questions. Poll or call on resume to re-sync the clock. An overdue attempt is graded on the spot and returned as `submitted`.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Exam attempt id (UUID) |

**Query parameters**

_None._

**Request body**

_None._

**Validation rules:** `id` must be a UUID.

**Database operations:** `SELECT exam_attempts` by (id, user); if overdue: `UPDATE exam_attempts`, `UPDATE exam_attempt_answers.is_correct`, reward ledger insert (when configured), in one transaction under a row lock.

**Business rules:** `remainingSeconds` is 0 once submitted. The unauthorised case returns 404, so attempt ids of other users cannot be probed.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/exam-attempts/{attemptId}" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "baca8a6c-4f94-49d7-8f81-f74793fde487",
    "examId": "clat-legal",
    "kind": "clat",
    "title": "CLAT Sectional: Legal Reasoning",
    "status": "in_progress",
    "startedAt": "2026-12-10T08:25:25.738Z",
    "expiresAt": "2026-12-10T08:39:25.738Z",
    "submittedAt": null,
    "durationMin": 14,
    "remainingSeconds": 840,
    "serverTime": "2026-12-10T08:25:25.775Z",
    "rules": {
      "correctMarks": 1,
      "negativeMarks": 0.25
    },
    "counts": {
      "total": 9,
      "answered": 0,
      "unanswered": 9,
      "markedForReview": 0
    },
    "sections": [
      {
        "name": "Legal Reasoning",
        "questionCount": 9
      }
    ]
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 59. Fetch exam questions

| | |
|---|---|
| **Module** | Mock exams: attempts |
| **API name** | Fetch exam questions |
| **Method** | `GET` |
| **URL** | `/api/v1/exam-attempts/{id}/questions` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Exam screen and question palette |
| **Flutter model** | `Question` (hidden fields removed), `Passage`, `QStatus` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** All questions of the attempt in exam order, grouped by section, **without** answers, explanations, references, memory tricks or audience percentages. Passages are sent once in `passages`; each question points to its passage with `passageId` (the Flutter one-column passage + question structure). Each question carries the user's saved `chosenIndex`, `markedForReview` and a palette `status`.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Exam attempt id (UUID) |

**Query parameters**

_None._

**Request body**

_None._

**Validation rules:** `id` must be a UUID.

**Database operations:** `SELECT exam_attempts`, `SELECT exam_attempt_answers`; question text from the content snapshot.

**Business rules:** Only while the attempt is running: after submission it is 409 (use the result), after the deadline it is 410 and the attempt is auto-submitted. `status` is `answered`, `marked`, `answeredMarked` or `unanswered`.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/exam-attempts/{attemptId}/questions" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "attempt": {
      "id": "baca8a6c-4f94-49d7-8f81-f74793fde487",
      "examId": "clat-legal",
      "kind": "clat",
      "title": "CLAT Sectional: Legal Reasoning",
      "status": "in_progress",
      "startedAt": "2026-12-10T08:25:25.738Z",
      "expiresAt": "2026-12-10T08:39:25.738Z",
      "submittedAt": null,
      "durationMin": 14,
      "remainingSeconds": 840,
      "serverTime": "2026-12-10T08:25:25.793Z",
      "rules": {
        "correctMarks": 1,
        "negativeMarks": 0.25
      },
      "counts": {
        "total": 9,
        "answered": 0,
        "unanswered": 9,
        "markedForReview": 0
      },
      "sections": [
        {
          "name": "Legal Reasoning",
          "questionCount": 9
        }
      ]
    },
    "sections": [
      {
        "name": "Legal Reasoning",
        "questionIds": [
          "c-l1",
          "c-l2"
        ]
      }
    ],
    "questions": [
      {
        "id": "c-l1",
        "subjectId": "clat",
        "topic": "Contract",
        "stem": "A offers to sell his bike to B for ₹40,000. B replies, \"I will buy it for ₹35,000.\" A refuses. B then says, \"OK, ₹40,000.\" Is t...",
        "options": [
          "Yes, B accepted",
          "No, B's reply of ₹35,000 was a counter-offer that rejected the original offer"
        ],
        "section": "Legal Reasoning",
        "difficulty": 1,
        "passageId": "p-leg-1",
        "chosenIndex": null,
        "markedForReview": false,
        "status": "unanswered"
      },
      {
        "id": "c-l2",
        "subjectId": "clat",
        "topic": "Contract",
        "stem": "A writes to B: \"I offer my car for ₹2 lakh. Reply by Monday.\" B replies: \"I accept, but delivery in a week.\" Which is correct?",
        "options": [
          "A valid contract exists",
          "B's reply adds a condition, so it is not an absolute acceptance"
        ],
        "section": "Legal Reasoning",
        "difficulty": 1,
        "passageId": "p-leg-1",
        "chosenIndex": null,
        "markedForReview": false,
        "status": "unanswered"
      }
    ],
    "passages": [
      {
        "id": "p-leg-1",
        "title": "Legal reasoning: Offer and acceptance",
        "section": "Legal Reasoning",
        "text": "Principle: A contract is formed when a proposal is accepted. A proposal is made when one person signifies to another his willin...",
        "source": "Practice passage (original)"
      },
      {
        "id": "p-leg-2",
        "title": "Legal reasoning: Negligence",
        "section": "Legal Reasoning",
        "text": "Principle: A person is liable in negligence if (a) he owes a duty of care to another, (b) he breaches that duty by failing to t...",
        "source": "Practice passage (original)"
      }
    ]
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 409 | `EXAM_ALREADY_SUBMITTED` | The attempt is final; answers can no longer change |
| 410 | `EXAM_EXPIRED` | The time is over; the attempt was graded automatically from the answers saved in time |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 60. Fetch one exam question

| | |
|---|---|
| **Module** | Mock exams: attempts |
| **API name** | Fetch one exam question |
| **Method** | `GET` |
| **URL** | `/api/v1/exam-attempts/{id}/questions/{questionId}` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Exam screen (single question view) |
| **Flutter model** | `Question`, `Passage` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** One question with its passage inline (`passage`) and the user's saved state. Same hidden fields as the list.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Exam attempt id (UUID) |
| `questionId` | string | A question id of the attempt |

**Query parameters**

_None._

**Request body**

_None._

**Validation rules:** `id` UUID; `questionId` 1-100 chars.

**Database operations:** `SELECT exam_attempts`, `SELECT exam_attempt_answers`.

**Business rules:** A question that is not part of this attempt is 404.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/exam-attempts/{attemptId}/questions/{questionId}" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "c-l1",
    "subjectId": "clat",
    "topic": "Contract",
    "stem": "A offers to sell his bike to B for ₹40,000. B replies, \"I will buy it for ₹35,000.\" A refuses. B then says, \"OK, ₹40,000.\" Is t...",
    "options": [
      "Yes, B accepted",
      "No, B's reply of ₹35,000 was a counter-offer that rejected the original offer"
    ],
    "section": "Legal Reasoning",
    "difficulty": 1,
    "passageId": "p-leg-1",
    "chosenIndex": null,
    "markedForReview": false,
    "status": "unanswered",
    "passage": {
      "id": "p-leg-1",
      "title": "Legal reasoning: Offer and acceptance",
      "section": "Legal Reasoning",
      "text": "Principle: A contract is formed when a proposal is accepted. A proposal is made when one person signifies to another his willin...",
      "source": "Practice passage (original)"
    }
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 409 | `EXAM_ALREADY_SUBMITTED` | The attempt is final; answers can no longer change |
| 410 | `EXAM_EXPIRED` | The time is over; the attempt was graded automatically from the answers saved in time |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 61. Save or change an answer

| | |
|---|---|
| **Module** | Mock exams: attempts |
| **API name** | Save or change an answer |
| **Method** | `PUT` |
| **URL** | `/api/v1/exam-attempts/{id}/answers/{questionId}` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>`, `Content-Type: application/json` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Exam screen option tap, "Mark for review", "Clear" |
| **Flutter model** | `ExamController.answer`, `clearAnswer`, `toggleMark` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Saves, changes or clears the answer to one question, and/or flags it for review. Allowed any number of times until the attempt is submitted. **Never reveals whether the answer is right.** Fields you do not send keep their value (clearing an answer keeps the review flag).

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Exam attempt id (UUID) |
| `questionId` | string | A question id of the attempt |

**Query parameters**

_None._

**Request body**

| Field | Type | Required | Description |
|---|---|---|---|
| `chosenIndex` | integer or null | one of the two | Zero-based option index; `null` clears the answer |
| `markedForReview` | boolean | one of the two | Flag for review |

**Validation rules:** Body must contain `chosenIndex` (integer 0-9 or `null`) and/or `markedForReview` (boolean); unknown fields (`isCorrect`, `score`, ...) are 400; `chosenIndex` must be a valid option of that question.

**Database operations:** One transaction: `SELECT exam_attempts ... FOR UPDATE`, then `INSERT ... ON CONFLICT DO UPDATE exam_attempt_answers`.

**Business rules:** Saves are serialised with the final submit by the row lock, so an answer is either fully counted or rejected. After the deadline: 410 (the attempt is graded automatically); after submission: 409.

**Example request**

```bash
curl -X PUT "http://localhost:5000/api/v1/exam-attempts/{attemptId}/answers/{questionId}" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"chosenIndex":1,"markedForReview":true}'
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "questionId": "c-l1",
    "chosenIndex": 1,
    "markedForReview": true,
    "attempt": {
      "id": "baca8a6c-4f94-49d7-8f81-f74793fde487",
      "examId": "clat-legal",
      "kind": "clat",
      "title": "CLAT Sectional: Legal Reasoning",
      "status": "in_progress",
      "startedAt": "2026-12-10T08:25:25.738Z",
      "expiresAt": "2026-12-10T08:39:25.738Z",
      "submittedAt": null,
      "durationMin": 14,
      "remainingSeconds": 840,
      "serverTime": "2026-12-10T08:25:25.858Z",
      "rules": {
        "correctMarks": 1,
        "negativeMarks": 0.25
      },
      "counts": {
        "total": 9,
        "answered": 1,
        "unanswered": 8,
        "markedForReview": 1
      },
      "sections": [
        {
          "name": "Legal Reasoning",
          "questionCount": 9
        }
      ]
    }
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |
| 400 | `QUESTION_NOT_IN_EXAM` | The question is not part of this attempt |
| 409 | `EXAM_ALREADY_SUBMITTED` | The attempt is final; answers can no longer change |
| 410 | `EXAM_EXPIRED` | The time is over; the attempt was graded automatically from the answers saved in time |


### 62. Save several answers

| | |
|---|---|
| **Module** | Mock exams: attempts |
| **API name** | Save several answers |
| **Method** | `PUT` |
| **URL** | `/api/v1/exam-attempts/{id}/answers` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>`, `Content-Type: application/json` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Exam screen background sync |
| **Flutter model** | `ExamState.answers`, `marked` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Saves many answers at once (for example after the app was offline). All-or-nothing: if one item is invalid, none is saved.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Exam attempt id (UUID) |

**Query parameters**

_None._

**Request body**

| Field | Type | Required | Description |
|---|---|---|---|
| `answers` | array | yes | 1-200 objects `{ questionId, chosenIndex?, markedForReview? }`; each needs at least one of the two fields; `questionId` must be unique in the request |

**Validation rules:** As the single save, for every item; max 200 items; no duplicate `questionId`.

**Database operations:** Same single transaction and row lock as the single save.

**Business rules:** Same as the single save. Returns the saved state of each item, never correctness.

**Example request**

```bash
curl -X PUT "http://localhost:5000/api/v1/exam-attempts/{attemptId}/answers" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"answers":[{"questionId":"c-l2","chosenIndex":0},{"questionId":"c-l3","markedForReview":true}]}'
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "saved": [
      {
        "questionId": "c-l2",
        "chosenIndex": 1,
        "markedForReview": false
      },
      {
        "questionId": "c-l3",
        "chosenIndex": 2,
        "markedForReview": false
      }
    ],
    "attempt": {
      "id": "baca8a6c-4f94-49d7-8f81-f74793fde487",
      "examId": "clat-legal",
      "kind": "clat",
      "title": "CLAT Sectional: Legal Reasoning",
      "status": "in_progress",
      "startedAt": "2026-12-10T08:25:25.738Z",
      "expiresAt": "2026-12-10T08:39:25.738Z",
      "submittedAt": null,
      "durationMin": 14,
      "remainingSeconds": 840,
      "serverTime": "2026-12-10T08:25:25.883Z",
      "rules": {
        "correctMarks": 1,
        "negativeMarks": 0.25
      },
      "counts": {
        "total": 9,
        "answered": 3,
        "unanswered": 6,
        "markedForReview": 1
      },
      "sections": [
        {
          "name": "Legal Reasoning",
          "questionCount": 9
        }
      ]
    }
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |
| 400 | `QUESTION_NOT_IN_EXAM` | The question is not part of this attempt |
| 409 | `EXAM_ALREADY_SUBMITTED` | The attempt is final; answers can no longer change |
| 410 | `EXAM_EXPIRED` | The time is over; the attempt was graded automatically from the answers saved in time |


### 63. Submit an exam

| | |
|---|---|
| **Module** | Mock exams: attempts |
| **API name** | Submit an exam |
| **Method** | `POST` |
| **URL** | `/api/v1/exam-attempts/{id}/submit` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Exam "Submit" (`ExamController.submit`, `ExamScoring.score`) |
| **Flutter model** | `MockAttempt`, `SectionScore` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Final submission. The server evaluates every answer, stores the attempt result and returns it with the review (correct option, explanation per question). Idempotent: repeating it returns the same stored result with `alreadySubmitted:true` and changes nothing. No body: a score or answers sent here are ignored. After the deadline the call still succeeds and the result has `timedOut:true`.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Exam attempt id (UUID) |

**Query parameters**

_None._

**Request body**

_None._

**Validation rules:** `id` must be a UUID.

**Database operations:** One transaction under `SELECT ... FOR UPDATE` on the attempt: `UPDATE exam_attempt_answers.is_correct`, `UPDATE exam_attempts` (status, marks, section scores), reward ledger insert via the Phase 3 reward service (when configured), lock of the user's `user_stats` row.

**Business rules:** score = correct x `correctMarks` - wrong x `negativeMarks` (the exam's own rules, snapshotted at start; 0.25 for the CLAT records, 0 for AIBE, 0.33 for the judiciary sample). Unanswered and deleted questions score 0. `score` can be negative and is not clamped; `percentage` = score / maxScore x 100; `accuracy` = correct / (correct + wrong). Section results are in exam order. Rank and percentile are NOT provided (the Flutter values are simulated). The example below was captured with illustrative exam rewards (`REWARD_EXAM_XP_PER_CORRECT=3`, coins 1): they are NOT approved and by default rewards are `{enabled:false, xp:0, coins:0}`.

**Example request**

```bash
curl -X POST "http://localhost:5000/api/v1/exam-attempts/{attemptId}/submit" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "attemptId": "baca8a6c-4f94-49d7-8f81-f74793fde487",
    "examId": "clat-legal",
    "kind": "clat",
    "title": "CLAT Sectional: Legal Reasoning",
    "status": "submitted",
    "submittedAt": "2026-12-10T08:25:25.911Z",
    "timedOut": false,
    "timeTakenSeconds": 0,
    "durationMin": 14,
    "rules": {
      "correctMarks": 1,
      "negativeMarks": 0.25
    },
    "total": 9,
    "correct": 3,
    "wrong": 1,
    "skipped": 5,
    "score": 2.75,
    "maxScore": 9,
    "percentage": 30.56,
    "accuracy": 0.75,
    "sectionScores": [
      {
        "max": 9,
        "name": "Legal Reasoning",
        "score": 2.75,
        "wrong": 1,
        "correct": 3,
        "skipped": 5,
        "percentage": 30.56,
        "accuracy": 0.75
      }
    ],
    "rewards": {
      "enabled": true,
      "xp": 9,
      "coins": 3
    },
    "comparison": {
      "attemptNumber": 1,
      "previous": null,
      "bestPrevious": null
    },
    "review": [
      {
        "questionId": "c-l1",
        "section": "Legal Reasoning",
        "stem": "A offers to sell his bike to B for ₹40,000. B replies, \"I will buy it for ₹35,000.\" A refuses. B then says, \"OK, ₹40,000.\" Is t...",
        "options": [
          "Yes, B accepted",
          "No, B's reply of ₹35,000 was a counter-offer that rejected the original offer"
        ],
        "passageId": "p-leg-1",
        "chosenIndex": 1,
        "markedForReview": true,
        "correct": true,
        "correctIndex": 1,
        "explanation": "A counter-offer rejects the original offer. B's later \"OK\" is a fresh offer that A must accept.",
        "refs": [],
        "memoryTrick": null
      },
      {
        "questionId": "c-l2",
        "section": "Legal Reasoning",
        "stem": "A writes to B: \"I offer my car for ₹2 lakh. Reply by Monday.\" B replies: \"I accept, but delivery in a week.\" Which is correct?",
        "options": [
          "A valid contract exists",
          "B's reply adds a condition, so it is not an absolute acceptance"
        ],
        "passageId": "p-leg-1",
        "chosenIndex": 1,
        "markedForReview": false,
        "correct": true,
        "correctIndex": 1,
        "explanation": "Acceptance must be absolute and unqualified. A new term on delivery makes it a counter-offer.",
        "refs": [],
        "memoryTrick": null
      }
    ],
    "passages": [
      {
        "id": "p-leg-1",
        "title": "Legal reasoning: Offer and acceptance",
        "section": "Legal Reasoning",
        "text": "Principle: A contract is formed when a proposal is accepted. A proposal is made when one person signifies to another his willin...",
        "source": "Practice passage (original)"
      },
      {
        "id": "p-leg-2",
        "title": "Legal reasoning: Negligence",
        "section": "Legal Reasoning",
        "text": "Principle: A person is liable in negligence if (a) he owes a duty of care to another, (b) he breaches that duty by failing to t...",
        "source": "Practice passage (original)"
      }
    ],
    "alreadySubmitted": false
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 64. Get exam result

| | |
|---|---|
| **Module** | Mock exams: attempts |
| **API name** | Get exam result |
| **Method** | `GET` |
| **URL** | `/api/v1/exam-attempts/{id}/result` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Mock result screen, answer review |
| **Flutter model** | `MockAttempt` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** The stored result of a submitted attempt, including the comparison with the previous attempt of the same exam (`comparison.previous`, `comparison.bestPrevious`, deltas) and the per-question review.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Exam attempt id (UUID) |

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `review` | boolean | `false` leaves out the per-question review |

**Request body**

_None._

**Validation rules:** `id` UUID; `review` is `true`/`false`.

**Database operations:** `SELECT exam_attempts`, `exam_attempt_answers`, reward ledger totals; previous attempts of the same exam by the user.

**Business rules:** Correct answers and explanations are only released here, after submission (an overdue attempt is graded first). Before that: 409 `EXAM_NOT_SUBMITTED`. `percentageDelta` is in percentage points.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/exam-attempts/{attemptId}/result" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "attemptId": "baca8a6c-4f94-49d7-8f81-f74793fde487",
    "examId": "clat-legal",
    "kind": "clat",
    "title": "CLAT Sectional: Legal Reasoning",
    "status": "submitted",
    "submittedAt": "2026-12-10T08:25:25.911Z",
    "timedOut": false,
    "timeTakenSeconds": 0,
    "durationMin": 14,
    "rules": {
      "correctMarks": 1,
      "negativeMarks": 0.25
    },
    "total": 9,
    "correct": 3,
    "wrong": 1,
    "skipped": 5,
    "score": 2.75,
    "maxScore": 9,
    "percentage": 30.56,
    "accuracy": 0.75,
    "sectionScores": [
      {
        "max": 9,
        "name": "Legal Reasoning",
        "score": 2.75,
        "wrong": 1,
        "correct": 3,
        "skipped": 5,
        "percentage": 30.56,
        "accuracy": 0.75
      }
    ],
    "rewards": {
      "enabled": true,
      "xp": 9,
      "coins": 3
    },
    "comparison": {
      "attemptNumber": 1,
      "previous": null,
      "bestPrevious": null
    }
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 409 | `EXAM_NOT_SUBMITTED` | The result (and the answers) exist only after submission |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 65. List my exam attempts

| | |
|---|---|
| **Module** | Mock exams: attempts |
| **API name** | List my exam attempts |
| **Method** | `GET` |
| **URL** | `/api/v1/me/exam-attempts` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Mock exam history |
| **Flutter model** | `MockAttempt` list |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** The user's exam history, newest first. Only the caller's own attempts.

**Path parameters**

_None._

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `examId` | string | Only this exam |
| `kind` | string | `clat`, `aibe`, `judiciary` |
| `status` | string | `in_progress` or `submitted` |
| `sort` | string | `startedAt` (default), `submittedAt`, `score` |
| `order` | string | `desc` (default) or `asc` |
| `page` | integer | Page number, default 1 |
| `limit` | integer | Items per page, default 20, max 100 |

**Request body**

_None._

**Validation rules:** Enums as listed; `page`, `limit` as elsewhere.

**Database operations:** `SELECT exam_attempts WHERE user_id = me` with filters and paging.

**Business rules:** In-progress attempts are listed too, with `percentage:null`.

**Pagination:** `meta` = `{ page, limit, total, totalPages }` plus endpoint-specific fields.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/me/exam-attempts?kind=clat&status=submitted" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "attemptId": "baca8a6c-4f94-49d7-8f81-f74793fde487",
      "examId": "clat-legal",
      "kind": "clat",
      "title": "CLAT Sectional: Legal Reasoning",
      "status": "submitted",
      "startedAt": "2026-12-10T08:25:25.738Z",
      "submittedAt": "2026-12-10T08:25:25.911Z",
      "timedOut": false,
      "correct": 3,
      "wrong": 1,
      "skipped": 5,
      "score": 2.75,
      "maxScore": 9,
      "percentage": 30.56,
      "timeTakenSeconds": 0
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1,
    "totalPages": 1
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 66. Get my exam statistics

| | |
|---|---|
| **Module** | Mock exams: attempts |
| **API name** | Get my exam statistics |
| **Method** | `GET` |
| **URL** | `/api/v1/me/exam-stats` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Mock exam history header, analysis |
| **Flutter model** | None (new) |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Attempt statistics over submitted attempts: attempts, best and average score and percentage, accuracy, average time, the same per exam type and per exam, subject/section-wise performance, and a timeline of the last 20 attempts.

**Path parameters**

_None._

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `examId` | string | Only this exam |
| `kind` | string | `clat`, `aibe`, `judiciary` |

**Request body**

_None._

**Validation rules:** Enums as listed.

**Database operations:** `SELECT exam_attempts WHERE status = 'submitted'` (newest 1000), aggregated in the service.

**Business rules:** `accuracy` = correct / (correct + wrong) over all attempts. Section performance is summed by section name across attempts. Empty stats are `null` / 0, never invented.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/me/exam-stats" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "overall": {
      "attempts": 1,
      "bestScore": 2.75,
      "bestPercentage": 30.56,
      "averageScore": 2.75,
      "averagePercentage": 30.56,
      "accuracy": 0.75,
      "correct": 3,
      "wrong": 1,
      "skipped": 5,
      "averageTimeSeconds": 0
    },
    "byKind": [
      {
        "kind": "clat",
        "attempts": 1,
        "bestScore": 2.75,
        "bestPercentage": 30.56,
        "averageScore": 2.75,
        "averagePercentage": 30.56,
        "accuracy": 0.75,
        "correct": 3,
        "wrong": 1,
        "skipped": 5,
        "averageTimeSeconds": 0
      }
    ],
    "byExam": [
      {
        "examId": "clat-legal",
        "title": "CLAT Sectional: Legal Reasoning",
        "attempts": 1,
        "bestScore": 2.75,
        "bestPercentage": 30.56,
        "averageScore": 2.75,
        "averagePercentage": 30.56,
        "accuracy": 0.75,
        "correct": 3,
        "wrong": 1,
        "skipped": 5,
        "averageTimeSeconds": 0,
        "latest": {
          "attemptId": "baca8a6c-4f94-49d7-8f81-f74793fde487",
          "percentage": 30.56,
          "submittedAt": "2026-12-10T08:25:25.911Z"
        }
      }
    ],
    "sections": [
      {
        "name": "Legal Reasoning",
        "attempts": 1,
        "correct": 3,
        "wrong": 1,
        "skipped": 5,
        "score": 2.75,
        "max": 9,
        "accuracy": 0.75,
        "percentage": 30.56
      }
    ],
    "timeline": [
      {
        "attemptId": "baca8a6c-4f94-49d7-8f81-f74793fde487",
        "examId": "clat-legal",
        "submittedAt": "2026-12-10T08:25:25.911Z",
        "percentage": 30.56
      }
    ]
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


## Module: Leaderboards and leagues


### 67. Get a leaderboard

| | |
|---|---|
| **Module** | Leaderboards and leagues |
| **API name** | Get a leaderboard |
| **Method** | `GET` |
| **URL** | `/api/v1/leaderboards/{period}` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Arena > This week |
| **Flutter model** | `LeagueEntry` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Ranking by XP. `meta.me` is the caller's `rank`, `position` and `points` (nulls when they have none) even when off the current page. Only public fields are returned: name, city, avatar, points, league. Never user ids, emails or phones.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `period` | string | `global` (all-time XP), `weekly` (the current league season, Monday to Monday), `monthly` (calendar month) |

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `page` | integer | Page number, default 1 |
| `limit` | integer | Items per page, default 20, max 100 |

**Request body**

_None._

**Validation rules:** `period` enum; paging as elsewhere.

**Database operations:** Reads `reward_transactions` (XP rows in the window), or `user_stats.xp_total` for global, joined to `user_profiles` (active accounts only). Weekly also makes sure the season rows exist.

**Business rules:** Trusted records only: points are summed from the server-written reward ledger. **While rewards are off (default) nobody earns XP, so every board is empty.** `rank` is a competition rank (ties share it: 1, 2, 2, 4); `position` is unique (ties broken by account id). Deactivated and deleted accounts are not ranked. Windows use `APP_TIMEZONE`.

**Pagination:** `meta` = `{ page, limit, total, totalPages }` plus endpoint-specific fields.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/leaderboards/weekly?limit=3" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "rank": 1,
      "position": 1,
      "name": "Ishita R.",
      "city": "Delhi",
      "avatarUrl": "",
      "points": 140,
      "league": {
        "index": 0,
        "id": "tribunal",
        "name": "Tribunal"
      },
      "isMe": false
    },
    {
      "rank": 2,
      "position": 2,
      "name": "Kabir M.",
      "city": "Pune",
      "avatarUrl": "",
      "points": 95,
      "league": {
        "index": 0,
        "id": "tribunal",
        "name": "Tribunal"
      },
      "isMe": false
    }
  ],
  "meta": {
    "page": 1,
    "limit": 3,
    "total": 5,
    "totalPages": 2,
    "period": "weekly",
    "startsAt": "2026-12-06T18:30:00.000Z",
    "endsAt": "2026-12-13T18:30:00.000Z",
    "me": {
      "rank": 3,
      "position": 3,
      "points": 84
    }
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 68. Get a league leaderboard

| | |
|---|---|
| **Module** | Leaderboards and leagues |
| **API name** | Get a league leaderboard |
| **Method** | `GET` |
| **URL** | `/api/v1/leaderboards/league/{tier}` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Arena > This week (league table) |
| **Flutter model** | `LeagueEntry` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** The current season's ranking inside one league tier (only users with points).

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `tier` | string | League id (`tribunal`, `district`, `sessions`, `high`, `supreme`, `bench`) or index 0-5 |

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `page` | integer | Page number, default 1 |
| `limit` | integer | Items per page, default 20, max 100 |

**Request body**

_None._

**Validation rules:** `tier` is a league id or index 0-5, else 404.

**Database operations:** Same as the leaderboard, restricted to the tier through `league_memberships` (users without a membership count as tier 0).

**Business rules:** The Flutter app shows a table of 30 with a promotion zone of 7 and a demotion zone of 5. Splitting a tier into groups of 30 is NOT decided (BLOCKED), so a tier is one table.

**Pagination:** `meta` = `{ page, limit, total, totalPages }` plus endpoint-specific fields.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/leaderboards/league/tribunal?limit=3" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "rank": 1,
      "position": 1,
      "name": "Ishita R.",
      "city": "Delhi",
      "avatarUrl": "",
      "points": 140,
      "league": {
        "index": 0,
        "id": "tribunal",
        "name": "Tribunal"
      },
      "isMe": false
    },
    {
      "rank": 2,
      "position": 2,
      "name": "Kabir M.",
      "city": "Pune",
      "avatarUrl": "",
      "points": 95,
      "league": {
        "index": 0,
        "id": "tribunal",
        "name": "Tribunal"
      },
      "isMe": false
    }
  ],
  "meta": {
    "page": 1,
    "limit": 3,
    "total": 5,
    "totalPages": 2,
    "league": {
      "index": 0,
      "id": "tribunal",
      "name": "Tribunal"
    },
    "season": {
      "id": "03f7f98b-bf3f-4b7c-b17e-1429773a20e7",
      "startsAt": "2026-12-06T18:30:00.000Z",
      "endsAt": "2026-12-13T18:30:00.000Z",
      "status": "open",
      "secondsLeft": 295474
    },
    "me": {
      "rank": 3,
      "position": 3,
      "points": 84
    }
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 69. List leagues

| | |
|---|---|
| **Module** | Leaderboards and leagues |
| **API name** | List leagues |
| **Method** | `GET` |
| **URL** | `/api/v1/leagues` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Arena > All leagues |
| **Flutter model** | `LeagueTier` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** The six leagues in order with member counts, the caller's current league and the open season.

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

_None._

**Validation rules:** None.

**Database operations:** Creates the current (and any missed) season rows and closes finished seasons (see Close due seasons); `INSERT league_memberships ON CONFLICT DO NOTHING`; counts members.

**Business rules:** Names and order are the Flutter `LeagueTier` enum: Tribunal, District Court, Sessions Court, High Court, Supreme Court, Constitution Bench (`leagueIndex` 0-5). Everyone starts in Tribunal (assumption: the Flutter app has no start rule). `rules` shows the configured zone sizes.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/leagues" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "current": {
      "index": 0,
      "id": "tribunal",
      "name": "Tribunal"
    },
    "season": {
      "id": "03f7f98b-bf3f-4b7c-b17e-1429773a20e7",
      "startsAt": "2026-12-06T18:30:00.000Z",
      "endsAt": "2026-12-13T18:30:00.000Z",
      "status": "open",
      "secondsLeft": 295474
    },
    "rules": {
      "promotionZone": 7,
      "demotionZone": 5,
      "promotionEnabled": false,
      "source": "config"
    },
    "leagues": [
      {
        "index": 0,
        "id": "tribunal",
        "name": "Tribunal",
        "memberCount": 1,
        "isCurrent": true
      },
      {
        "index": 1,
        "id": "district",
        "name": "District Court",
        "memberCount": 0,
        "isCurrent": false
      }
    ]
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |


### 70. Get a league

| | |
|---|---|
| **Module** | Leaderboards and leagues |
| **API name** | Get a league |
| **Method** | `GET` |
| **URL** | `/api/v1/leagues/{tier}` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Arena league detail |
| **Flutter model** | `LeagueTier` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** One league: name, member count, whether it is the caller's, the open season and the zone sizes.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `tier` | string | League id (`tribunal`, `district`, `sessions`, `high`, `supreme`, `bench`) or index 0-5 |

**Query parameters**

_None._

**Request body**

_None._

**Validation rules:** `tier` id or index 0-5.

**Database operations:** As List leagues.

**Business rules:** As List leagues.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/leagues/high" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "index": 3,
    "id": "high",
    "name": "High Court",
    "memberCount": 0,
    "isCurrent": false,
    "season": {
      "id": "03f7f98b-bf3f-4b7c-b17e-1429773a20e7",
      "startsAt": "2026-12-06T18:30:00.000Z",
      "endsAt": "2026-12-13T18:30:00.000Z",
      "status": "open",
      "secondsLeft": 295474
    },
    "rules": {
      "promotionZone": 7,
      "demotionZone": 5,
      "promotionEnabled": false
    }
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 71. List league members

| | |
|---|---|
| **Module** | Leaderboards and leagues |
| **API name** | List league members |
| **Method** | `GET` |
| **URL** | `/api/v1/leagues/{tier}/members` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Arena league members |
| **Flutter model** | `LeagueEntry` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Everyone in the tier, zero-point members included, ranked by this season's points.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `tier` | string | League id (`tribunal`, `district`, `sessions`, `high`, `supreme`, `bench`) or index 0-5 |

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `page` | integer | Page number, default 1 |
| `limit` | integer | Items per page, default 20, max 100 |

**Request body**

_None._

**Validation rules:** As the leaderboard.

**Database operations:** Reads `league_memberships` (plus users with points who have not opened the league yet, tier 0), left-joined to the ledger.

**Business rules:** Same privacy and ranking rules as the leaderboard.

**Pagination:** `meta` = `{ page, limit, total, totalPages }` plus endpoint-specific fields.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/leagues/tribunal/members?limit=3" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "rank": 1,
      "position": 1,
      "name": "Ishita R.",
      "city": "Delhi",
      "avatarUrl": "",
      "points": 140,
      "league": {
        "index": 0,
        "id": "tribunal",
        "name": "Tribunal"
      },
      "isMe": false
    },
    {
      "rank": 2,
      "position": 2,
      "name": "Kabir M.",
      "city": "Pune",
      "avatarUrl": "",
      "points": 95,
      "league": {
        "index": 0,
        "id": "tribunal",
        "name": "Tribunal"
      },
      "isMe": false
    }
  ],
  "meta": {
    "page": 1,
    "limit": 3,
    "total": 5,
    "totalPages": 2,
    "league": {
      "index": 0,
      "id": "tribunal",
      "name": "Tribunal"
    },
    "season": {
      "id": "03f7f98b-bf3f-4b7c-b17e-1429773a20e7",
      "startsAt": "2026-12-06T18:30:00.000Z",
      "endsAt": "2026-12-13T18:30:00.000Z",
      "status": "open",
      "secondsLeft": 295474
    }
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 72. Get my league standing

| | |
|---|---|
| **Module** | Leaderboards and leagues |
| **API name** | Get my league standing |
| **Method** | `GET` |
| **URL** | `/api/v1/me/league` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Arena header, Profile league badge |
| **Flutter model** | `UserProfile.leagueIndex`, `myRankProvider` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** The caller's league, season points, rank, the zone they are in right now (`promotion`, `demotion`, `safe`) and their season history summary.

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

_None._

**Validation rules:** None.

**Database operations:** As List leagues, plus `league_season_results` aggregate.

**Business rules:** The zone uses the configured sizes (defaults 7 / 5 are the Flutter constants, NOT approved). Users with no points this season are unranked (`rank:null`) and `safe`. If the zones overlap, promotion wins.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/me/league" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "league": {
      "index": 0,
      "id": "tribunal",
      "name": "Tribunal"
    },
    "season": {
      "id": "03f7f98b-bf3f-4b7c-b17e-1429773a20e7",
      "startsAt": "2026-12-06T18:30:00.000Z",
      "endsAt": "2026-12-13T18:30:00.000Z",
      "status": "open",
      "secondsLeft": 295474
    },
    "points": 84,
    "rank": 3,
    "position": 3,
    "participants": 5,
    "zone": "promotion",
    "rules": {
      "promotionZone": 7,
      "demotionZone": 5,
      "promotionEnabled": false
    },
    "summary": {
      "seasonsPlayed": 0,
      "promotions": 0,
      "demotions": 0,
      "bestRank": null,
      "bestPoints": 0
    }
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |


### 73. Close due seasons (admin)

| | |
|---|---|
| **Module** | Leaderboards and leagues |
| **API name** | Close due seasons (admin) |
| **Method** | `POST` |
| **URL** | `/api/v1/admin/league/seasons/close-due` |
| **Authentication** | Required: Supabase access token + **admin** role (listed in the CMS `admins` table) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | None (operations) |
| **Flutter model** | None (new) |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Forces season maintenance: creates missing season rows and closes every finished season. This also happens automatically on the first league request after a season ends, so this endpoint is only a manual trigger (for example from a scheduler).

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

_None._

**Validation rules:** None.

**Database operations:** Per finished season, one transaction under `SELECT ... FOR UPDATE` on `league_seasons`: `INSERT league_memberships` for XP earners without one, `INSERT league_season_results` for every ranked user, `UPDATE league_memberships.tier_index` (only if promotion is switched on), `UPDATE league_seasons.status = closed`.

**Business rules:** Season = ISO week (Monday 00:00 to Monday 00:00) in `APP_TIMEZONE` (Flutter shows "Week 11" and `weeklyXp`; the length is an assumption). Ranked = users with points > 0, per tier, **read before anyone moves**. Zone by rank: top `LEAGUE_PROMOTION_ZONE` promoted, bottom `LEAGUE_DEMOTION_ZONE` demoted (no move above the top or below the bottom tier). **Moving users stays OFF (`LEAGUE_PROMOTION_ENABLED=false`) until approved**: history is still recorded with the zone and `applied:false`. Safe to call repeatedly or concurrently: a season closes once.

**Example request**

```bash
curl -X POST "http://localhost:5000/api/v1/admin/league/seasons/close-due" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "currentSeasonId": "67ad8ec2-91c4-4b01-9ebb-047c06b5d650",
    "closedSeasonIds": [
      "03f7f98b-bf3f-4b7c-b17e-1429773a20e7"
    ]
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 403 | `FORBIDDEN` | Not listed in the CMS `admins` table |


### 74. List finished seasons

| | |
|---|---|
| **Module** | Leaderboards and leagues |
| **API name** | List finished seasons |
| **Method** | `GET` |
| **URL** | `/api/v1/leagues/seasons` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Arena history |
| **Flutter model** | None (new) |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Leaderboard history: finished league seasons, newest first.

**Path parameters**

_None._

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `page` | integer | Page number, default 1 |
| `limit` | integer | Items per page, default 20, max 100 |

**Request body**

_None._

**Validation rules:** Paging only.

**Database operations:** `SELECT league_seasons WHERE status = closed`.

**Business rules:** The open season is not listed.

**Pagination:** `meta` = `{ page, limit, total, totalPages }` plus endpoint-specific fields.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/leagues/seasons" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "id": "03f7f98b-bf3f-4b7c-b17e-1429773a20e7",
      "startsAt": "2026-12-07T08:25:26.268Z",
      "endsAt": "2026-12-09T08:25:26.268Z",
      "status": "closed",
      "processedAt": "2026-12-10T08:25:26.298Z"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1,
    "totalPages": 1
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 75. Get season standings

| | |
|---|---|
| **Module** | Leaderboards and leagues |
| **API name** | Get season standings |
| **Method** | `GET` |
| **URL** | `/api/v1/leagues/seasons/{id}/standings` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Arena history detail |
| **Flutter model** | `LeagueEntry` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** The stored final standings of a finished season, with each user's zone, whether the move was applied and their new league.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Finished season id (UUID) |

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `tier` | string | Only one league |
| `page` | integer | Page number, default 1 |
| `limit` | integer | Items per page, default 20, max 100 |

**Request body**

_None._

**Validation rules:** `id` UUID; `tier` id or index.

**Database operations:** `SELECT league_season_results` joined to `user_profiles`.

**Business rules:** An open or unknown season is 404. Results are permanent history and do not change when XP changes later.

**Pagination:** `meta` = `{ page, limit, total, totalPages }` plus endpoint-specific fields.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/leagues/seasons/{seasonId}/standings?tier=tribunal" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "rank": 1,
      "name": "Ishita R.",
      "city": "Delhi",
      "avatarUrl": "",
      "points": 140,
      "league": {
        "index": 0,
        "id": "tribunal",
        "name": "Tribunal"
      },
      "zone": "promotion",
      "applied": false,
      "newLeague": {
        "index": 0,
        "id": "tribunal",
        "name": "Tribunal"
      },
      "isMe": false
    },
    {
      "rank": 2,
      "name": "Kabir M.",
      "city": "Pune",
      "avatarUrl": "",
      "points": 95,
      "league": {
        "index": 0,
        "id": "tribunal",
        "name": "Tribunal"
      },
      "zone": "promotion",
      "applied": false,
      "newLeague": {
        "index": 0,
        "id": "tribunal",
        "name": "Tribunal"
      },
      "isMe": false
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 5,
    "totalPages": 1,
    "season": {
      "id": "03f7f98b-bf3f-4b7c-b17e-1429773a20e7",
      "startsAt": "2026-12-07T08:25:26.268Z",
      "endsAt": "2026-12-09T08:25:26.268Z"
    }
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 76. Get my league history

| | |
|---|---|
| **Module** | Leaderboards and leagues |
| **API name** | Get my league history |
| **Method** | `GET` |
| **URL** | `/api/v1/me/league/history` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Profile league history |
| **Flutter model** | None (new) |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** The caller's results in every finished season: league, points, rank, zone, whether it was applied and the league they moved to.

**Path parameters**

_None._

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `page` | integer | Page number, default 1 |
| `limit` | integer | Items per page, default 20, max 100 |

**Request body**

_None._

**Validation rules:** Paging only.

**Database operations:** `SELECT league_season_results WHERE user_id = me`.

**Business rules:** `moved` = new league index - old league index. Seasons the user earned no points in have no row.

**Pagination:** `meta` = `{ page, limit, total, totalPages }` plus endpoint-specific fields.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/me/league/history" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "seasonId": "03f7f98b-bf3f-4b7c-b17e-1429773a20e7",
      "startsAt": "2026-12-07T08:25:26.268Z",
      "endsAt": "2026-12-09T08:25:26.268Z",
      "tierIndex": 0,
      "points": 84,
      "finalRank": 3,
      "participants": 5,
      "zone": "promotion",
      "applied": false,
      "newTierIndex": 0,
      "league": {
        "index": 0,
        "id": "tribunal",
        "name": "Tribunal"
      },
      "newLeague": {
        "index": 0,
        "id": "tribunal",
        "name": "Tribunal"
      },
      "moved": 0
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1,
    "totalPages": 1
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


## Module: Battles


### 77. List battle topics

| | |
|---|---|
| **Module** | Battles |
| **API name** | List battle topics |
| **Method** | `GET` |
| **URL** | `/api/v1/battles/topics` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Battle lobby topic chips |
| **Flutter model** | `BattleController.findMatch(topic)` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** The topics a battle can use (the Flutter battle topics).

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

_None._

**Validation rules:** None.

**Database operations:** None.

**Business rules:** Topics map to subject ids: Mixed = bns, bnss, coi, ica, torts; BNS and BNSS = bns, bnss; Constitution = coi; Contract = ica.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/battles/topics" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "id": "mixed",
      "label": "Mixed"
    },
    {
      "id": "bns-bnss",
      "label": "BNS and BNSS"
    }
  ]
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |


### 78. Create a battle

| | |
|---|---|
| **Module** | Battles |
| **API name** | Create a battle |
| **Method** | `POST` |
| **URL** | `/api/v1/battles` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>`, `Content-Type: application/json` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Arena > Battles, Battle lobby |
| **Flutter model** | `BattleState` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Opens a one-on-one battle and waits for an opponent. The server picks the questions (5, no repeats) for the topic; they are never returned here.

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

| Field | Type | Required | Description |
|---|---|---|---|
| `topic` | string | yes | `mixed`, `bns-bnss`, `constitution`, `contract` |
| `visibility` | string | no | `public` (default, listed for others) or `private` (joined with `inviteCode`) |

**Validation rules:** Body is strict: unknown fields are 400. Anonymous Supabase sessions are refused unless `ARENA_ALLOW_ANONYMOUS=true`. At most `BATTLE_MAX_OPEN_PER_USER` battles may wait at once.

**Database operations:** `INSERT battles` and `INSERT battle_players` (creator) in one transaction.

**Business rules:** 5 rounds of 15 seconds (the Flutter `BattleState.rounds` / `roundSeconds`, NOT approved; configurable). A battle that nobody joins expires after `BATTLE_OPEN_MINUTES` (placeholder 10). Private battles get a random `inviteCode`, shown only to the creator while the battle is open. The Flutter app's simulated opponent is not implemented: battles are between real users (matchmaking/bots BLOCKED).

**Example request**

```bash
curl -X POST "http://localhost:5000/api/v1/battles" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"topic":"bns-bnss","visibility":"public"}'
```

**Success response** `201` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "aea6c2e1-b5e6-4a39-9d87-2df021ad4ab1",
    "topic": "bns-bnss",
    "topicLabel": "BNS and BNSS",
    "visibility": "public",
    "status": "open",
    "rounds": 5,
    "roundSeconds": 15,
    "createdAt": "2026-12-10T08:25:26.524Z",
    "expiresAt": "2026-12-10T08:35:26.524Z",
    "startedAt": null,
    "completedAt": null,
    "me": {
      "score": 0,
      "correct": 0,
      "currentRound": 1,
      "finished": false
    },
    "opponent": null,
    "result": null
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 403 | `ACCOUNT_REQUIRED` | Anonymous Supabase session while `ARENA_ALLOW_ANONYMOUS` is off |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |
| 422 | `NO_QUESTIONS_AVAILABLE` | Not enough published questions for the topic |
| 429 | `TOO_MANY_OPEN_BATTLES` | You already have the maximum number of battles waiting for an opponent |


### 79. List open battles

| | |
|---|---|
| **Module** | Battles |
| **API name** | List open battles |
| **Method** | `GET` |
| **URL** | `/api/v1/battles` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Battle lobby (available battles) |
| **Flutter model** | `Opponent` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Public battles waiting for an opponent, newest first. Never includes your own battles or private ones.

**Path parameters**

_None._

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `topic` | string | Only this topic |
| `page` | integer | Page number, default 1 |
| `limit` | integer | Items per page, default 20, max 100 |

**Request body**

_None._

**Validation rules:** Topic enum; paging.

**Database operations:** `SELECT battles WHERE status = open AND visibility = public AND expires_at > now()` joined to the creator's public profile.

**Business rules:** Shows the creator's name, city and avatar only.

**Pagination:** `meta` = `{ page, limit, total, totalPages }` plus endpoint-specific fields.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/battles?topic=bns-bnss" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "id": "aea6c2e1-b5e6-4a39-9d87-2df021ad4ab1",
      "topic": "bns-bnss",
      "rounds": 5,
      "roundSeconds": 15,
      "createdAt": "2026-12-10T08:25:26.524Z",
      "expiresAt": "2026-12-10T08:35:26.524Z",
      "creator": {
        "name": "Aarav S.",
        "city": "Delhi",
        "avatarUrl": ""
      },
      "topicLabel": "BNS and BNSS"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1,
    "totalPages": 1
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 403 | `ACCOUNT_REQUIRED` | Anonymous Supabase session while `ARENA_ALLOW_ANONYMOUS` is off |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 80. Join a battle

| | |
|---|---|
| **Module** | Battles |
| **API name** | Join a battle |
| **Method** | `POST` |
| **URL** | `/api/v1/battles/{id}/join` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>`, `Content-Type: application/json` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Battle lobby "Join" |
| **Flutter model** | `BattleState` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Takes the second seat and starts the battle for both players at the same moment.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Battle id (UUID) |

**Query parameters**

_None._

**Request body**

| Field | Type | Required | Description |
|---|---|---|---|
| `inviteCode` | string | private battles | The code the creator shared; 4-32 chars |

**Validation rules:** Body optional; strict. Eligible account (see Create).

**Database operations:** One transaction: `SELECT battles ... FOR UPDATE`, then a conditional `UPDATE battles ... WHERE status = open AND opponent_id IS NULL` (the guard that lets exactly one joiner win), `INSERT battle_players`, `UPDATE battle_players.round_started_at`.

**Business rules:** You cannot join your own battle or join twice (409 `ALREADY_JOINED`). A full or cancelled battle is 409 `BATTLE_NOT_OPEN`; an expired one 410. A private battle without the right code is **404**, so it cannot be discovered. Simultaneous joins: one succeeds, the rest get 409.

**Example request**

```bash
curl -X POST "http://localhost:5000/api/v1/battles/{battleId}/join" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"inviteCode":"a1b2c3d4e5"}'
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "aea6c2e1-b5e6-4a39-9d87-2df021ad4ab1",
    "topic": "bns-bnss",
    "topicLabel": "BNS and BNSS",
    "visibility": "public",
    "status": "active",
    "rounds": 5,
    "roundSeconds": 15,
    "createdAt": "2026-12-10T08:25:26.524Z",
    "expiresAt": "2026-12-10T08:35:26.524Z",
    "startedAt": "2026-12-10T08:25:27.321Z",
    "completedAt": null,
    "me": {
      "score": 0,
      "correct": 0,
      "currentRound": 1,
      "finished": false
    },
    "opponent": {
      "name": "Aarav S.",
      "city": "Delhi",
      "avatarUrl": "",
      "answeredRounds": 0,
      "finished": false
    },
    "result": null
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 403 | `ACCOUNT_REQUIRED` | Anonymous Supabase session while `ARENA_ALLOW_ANONYMOUS` is off |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 409 | `ALREADY_JOINED` | You are already in this battle (including your own) |
| 409 | `BATTLE_NOT_OPEN` | The battle already has an opponent, or was cancelled |
| 410 | `BATTLE_EXPIRED` | Nobody joined in time |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 81. Fetch the current battle question

| | |
|---|---|
| **Module** | Battles |
| **API name** | Fetch the current battle question |
| **Method** | `GET` |
| **URL** | `/api/v1/battles/{id}/question` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Battle live screen |
| **Flutter model** | `BattleState.questionIds`, `index`, `secondsLeft` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** The question of the caller's current round and the seconds left, **without** the answer, explanation or references. Each player moves through the rounds on their own clock.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Battle id (UUID) |

**Query parameters**

_None._

**Request body**

_None._

**Validation rules:** `id` UUID; participant only (others 404).

**Database operations:** Times out overdue rounds first (own transaction: `INSERT battle_answers` with `chosen_index NULL`, `UPDATE battle_players`), then reads the player's state.

**Business rules:** A round that is not answered within `roundSeconds` (+ `BATTLE_ANSWER_GRACE_SECONDS`, default 0) is recorded by the server as a timeout with no points and the player moves on, so a missing player cannot stall a battle. After the last round `finished:true` and `question:null`.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/battles/{battleId}/question" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "battleId": "aea6c2e1-b5e6-4a39-9d87-2df021ad4ab1",
    "finished": false,
    "round": 1,
    "rounds": 5,
    "secondsLeft": 15,
    "question": {
      "id": "bnss-7",
      "subjectId": "bnss",
      "topic": "Forensics",
      "stem": "The BNSS makes forensic examination of the crime scene mandatory for offences punishable with at least:",
      "options": [
        "3 years",
        "5 years"
      ],
      "difficulty": 2
    }
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 403 | `ACCOUNT_REQUIRED` | Anonymous Supabase session while `ARENA_ALLOW_ANONYMOUS` is off |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 409 | `BATTLE_NOT_STARTED` | Still waiting for an opponent |
| 409 | `BATTLE_COMPLETED` | The battle is over |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 82. Submit a battle answer

| | |
|---|---|
| **Module** | Battles |
| **API name** | Submit a battle answer |
| **Method** | `POST` |
| **URL** | `/api/v1/battles/{id}/answers` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>`, `Content-Type: application/json` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Battle live screen (`BattleController.select`) |
| **Flutter model** | `RoundResult` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Locks in the answer for the current round. The server decides correctness and the points, then returns the feedback for that one question (correct option, explanation). The opponent's answers are not visible.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Battle id (UUID) |

**Query parameters**

_None._

**Request body**

| Field | Type | Required | Description |
|---|---|---|---|
| `questionId` | string | yes | The current round's question |
| `chosenIndex` | integer | yes | Zero-based option index |

**Validation rules:** Strict body: `isCorrect`, `points`, `score` etc. are 400. `chosenIndex` must be a valid option. Only the current round's question is accepted.

**Database operations:** One transaction under `SELECT battles ... FOR UPDATE`: `INSERT battle_answers` (primary key `(battle, user, round)` = no duplicate answers), `UPDATE battle_players`; when both players are finished: `UPDATE battles` (status, winner, outcome) and the reward ledger inserts, once.

**Business rules:** points per correct answer = `BATTLE_POINTS_PER_CORRECT` (10, the Flutter base score; the Flutter speed bonus `secondsLeft ~/ 3` is **not** adopted: needs approval). A repeated or too-late answer is 409 `NOT_CURRENT_QUESTION`. When the second player finishes, the battle completes in the same transaction (`battleStatus:"completed"`): higher score wins, equal scores are a **draw** (the Flutter UI shows a tie as a win; that is not copied).

**Example request**

```bash
curl -X POST "http://localhost:5000/api/v1/battles/{battleId}/answers" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"questionId":"bns-5","chosenIndex":1}'
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "round": 1,
    "questionId": "bnss-7",
    "chosenIndex": 2,
    "correct": true,
    "points": 10,
    "score": 10,
    "correctIndex": 2,
    "explanation": "For offences punishable with imprisonment of seven years or more, a forensic expert must visit the crime scene to collect evide...",
    "finished": false,
    "nextRound": 2,
    "battleStatus": "active"
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 403 | `ACCOUNT_REQUIRED` | Anonymous Supabase session while `ARENA_ALLOW_ANONYMOUS` is off |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |
| 409 | `NOT_CURRENT_QUESTION` | Not this round's question (also what a repeated or too-late answer gets); `details.round` is the current round |
| 409 | `ALREADY_FINISHED` | You already answered every round |
| 409 | `BATTLE_NOT_STARTED` | Still waiting for an opponent |
| 409 | `BATTLE_COMPLETED` | The battle is over |


### 83. Get battle details

| | |
|---|---|
| **Module** | Battles |
| **API name** | Get battle details |
| **Method** | `GET` |
| **URL** | `/api/v1/battles/{id}` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Battle lobby, verdict |
| **Flutter model** | `BattleState` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Status, your progress and the opponent's public profile and progress. The opponent's score and correct count appear only after the battle is over. A non-participant sees only an open public battle, as a summary; everything else is 404.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Battle id (UUID) |

**Query parameters**

_None._

**Request body**

_None._

**Validation rules:** `id` UUID.

**Database operations:** Settles overdue rounds / expiry under `FOR UPDATE`, then reads `battles`, `battle_players`, `battle_answers`.

**Business rules:** `result` is `null` until completed, then `win`, `loss` or `draw` from the caller's side. `inviteCode` only for the creator of an open private battle.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/battles/{battleId}" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "aea6c2e1-b5e6-4a39-9d87-2df021ad4ab1",
    "topic": "bns-bnss",
    "topicLabel": "BNS and BNSS",
    "visibility": "public",
    "status": "active",
    "rounds": 5,
    "roundSeconds": 15,
    "createdAt": "2026-12-10T08:25:26.524Z",
    "expiresAt": "2026-12-10T08:35:26.524Z",
    "startedAt": "2026-12-10T08:25:27.321Z",
    "completedAt": null,
    "me": {
      "score": 50,
      "correct": 5,
      "currentRound": 5,
      "finished": true
    },
    "opponent": {
      "name": "Priya S.",
      "city": "Mumbai",
      "avatarUrl": "",
      "answeredRounds": 0,
      "finished": false
    },
    "result": null
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 84. Complete a battle

| | |
|---|---|
| **Module** | Battles |
| **API name** | Complete a battle |
| **Method** | `POST` |
| **URL** | `/api/v1/battles/{id}/complete` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Battle verdict screen |
| **Flutter model** | `BattleState.verdict` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Asks for the final result. Completion itself is automatic (see Submit a battle answer); this call settles anything overdue (for example an opponent who disappeared) and returns the result once the battle is over. Idempotent.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Battle id (UUID) |

**Query parameters**

_None._

**Request body**

_None._

**Validation rules:** `id` UUID; participant only.

**Database operations:** Settle under `FOR UPDATE` (timeouts, final scoring, reward ledger once), then the result queries.

**Business rules:** 409 `BATTLE_NOT_FINISHED` while you or your opponent still have rounds within their time. `alreadyCompleted:true` on repeats. Rewards: **nothing is paid unless `REWARDS_ENABLED` and the `REWARD_BATTLE_*` amounts are configured** (none are approved). Amounts go through the Phase 3 reward service into the same ledger; the unique ledger key `(user, kind, reason, source, source id)` makes a second payout impossible.

**Example request**

```bash
curl -X POST "http://localhost:5000/api/v1/battles/{battleId}/complete" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "battleId": "aea6c2e1-b5e6-4a39-9d87-2df021ad4ab1",
    "topic": "bns-bnss",
    "status": "completed",
    "completedAt": "2026-12-10T08:25:28.400Z",
    "outcome": "win",
    "me": {
      "score": 50,
      "correct": 5
    },
    "opponent": {
      "name": "Priya S.",
      "city": "Mumbai",
      "avatarUrl": "",
      "score": 30,
      "correct": 3
    },
    "rounds": [
      {
        "round": 1,
        "questionId": "bnss-7",
        "stem": "The BNSS makes forensic examination of the crime scene mandatory for offences punishable with at least:",
        "options": [
          "3 years",
          "5 years"
        ],
        "correctIndex": 2,
        "explanation": "For offences punishable with imprisonment of seven years or more, a forensic expert must visit the crime scene to collect evide...",
        "me": {
          "chosenIndex": 2,
          "correct": true,
          "points": 10,
          "timedOut": false
        },
        "opponent": {
          "chosenIndex": 2,
          "correct": true,
          "points": 10,
          "timedOut": false
        }
      },
      {
        "round": 2,
        "questionId": "bns-9",
        "stem": "Which BNS section replaced the old sedition provision (IPC Sec. 124A) with an offence of endangering the sovereignty, unity and...",
        "options": [
          "Sec. 150",
          "Sec. 152"
        ],
        "correctIndex": 1,
        "explanation": "BNS drops the word \"sedition\" and punishes acts endangering the sovereignty, unity and integrity of India under Sec. 152.",
        "me": {
          "chosenIndex": 1,
          "correct": true,
          "points": 10,
          "timedOut": false
        },
        "opponent": {
          "chosenIndex": 1,
          "correct": true,
          "points": 10,
          "timedOut": false
        }
      }
    ],
    "rewards": {
      "enabled": true,
      "xp": 20,
      "coins": 4
    },
    "alreadyCompleted": true
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 409 | `BATTLE_NOT_FINISHED` | You, or your opponent, still have rounds to play |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 85. Get battle result

| | |
|---|---|
| **Module** | Battles |
| **API name** | Get battle result |
| **Method** | `GET` |
| **URL** | `/api/v1/battles/{id}/result` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Battle verdict, round review |
| **Flutter model** | `RoundResult` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** The finished battle: outcome, both scores and, per round, both players' answers with the correct option and explanation. Only after the battle is over. The example was captured with illustrative battle rewards (win 20 XP + 4 coins); they are not approved.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Battle id (UUID) |

**Query parameters**

_None._

**Request body**

_None._

**Validation rules:** `id` UUID; participant only.

**Database operations:** Reads `battles`, `battle_players`, `battle_answers`, ledger totals for this battle.

**Business rules:** Before completion: 409 `BATTLE_NOT_COMPLETED`, so correct answers cannot be learned early. A timed-out round shows `timedOut:true`.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/battles/{battleId}/result" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "battleId": "aea6c2e1-b5e6-4a39-9d87-2df021ad4ab1",
    "topic": "bns-bnss",
    "status": "completed",
    "completedAt": "2026-12-10T08:25:28.400Z",
    "outcome": "win",
    "me": {
      "score": 50,
      "correct": 5
    },
    "opponent": {
      "name": "Priya S.",
      "city": "Mumbai",
      "avatarUrl": "",
      "score": 30,
      "correct": 3
    },
    "rounds": [
      {
        "round": 1,
        "questionId": "bnss-7",
        "stem": "The BNSS makes forensic examination of the crime scene mandatory for offences punishable with at least:",
        "options": [
          "3 years",
          "5 years"
        ],
        "correctIndex": 2,
        "explanation": "For offences punishable with imprisonment of seven years or more, a forensic expert must visit the crime scene to collect evide...",
        "me": {
          "chosenIndex": 2,
          "correct": true,
          "points": 10,
          "timedOut": false
        },
        "opponent": {
          "chosenIndex": 2,
          "correct": true,
          "points": 10,
          "timedOut": false
        }
      },
      {
        "round": 2,
        "questionId": "bns-9",
        "stem": "Which BNS section replaced the old sedition provision (IPC Sec. 124A) with an offence of endangering the sovereignty, unity and...",
        "options": [
          "Sec. 150",
          "Sec. 152"
        ],
        "correctIndex": 1,
        "explanation": "BNS drops the word \"sedition\" and punishes acts endangering the sovereignty, unity and integrity of India under Sec. 152.",
        "me": {
          "chosenIndex": 1,
          "correct": true,
          "points": 10,
          "timedOut": false
        },
        "opponent": {
          "chosenIndex": 1,
          "correct": true,
          "points": 10,
          "timedOut": false
        }
      }
    ],
    "rewards": {
      "enabled": true,
      "xp": 20,
      "coins": 4
    }
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 409 | `BATTLE_NOT_COMPLETED` | The result (and the correct answers) exist only after the battle is over |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 86. Cancel an open battle

| | |
|---|---|
| **Module** | Battles |
| **API name** | Cancel an open battle |
| **Method** | `POST` |
| **URL** | `/api/v1/battles/{id}/cancel` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Battle lobby "Cancel" |
| **Flutter model** | None (new) |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** The creator withdraws a battle that is still waiting for an opponent.

**Path parameters**

| Name | Type | Description |
|---|---|---|
| `id` | string | Battle id (UUID) |

**Query parameters**

_None._

**Request body**

_None._

**Validation rules:** `id` UUID.

**Database operations:** `SELECT battles ... FOR UPDATE`, `UPDATE battles.status = cancelled`.

**Business rules:** Only the creator, only while `open`; otherwise 404 / 409.

**Example request**

```bash
curl -X POST "http://localhost:5000/api/v1/battles/{cancelId}/cancel" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "id": "5c587bb2-fc3a-4f31-9338-04e91f83c2a9",
    "topic": "mixed",
    "topicLabel": "Mixed",
    "visibility": "public",
    "status": "cancelled",
    "rounds": 5,
    "roundSeconds": 15,
    "createdAt": "2026-12-10T08:25:28.459Z",
    "expiresAt": "2026-12-10T08:35:28.459Z",
    "startedAt": null,
    "completedAt": null,
    "me": {
      "score": 0,
      "correct": 0,
      "currentRound": 1,
      "finished": false
    },
    "opponent": null,
    "result": null
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 404 | `NOT_FOUND` | No such item, or it belongs to another user |
| 409 | `BATTLE_NOT_OPEN` | The battle already has an opponent, or was cancelled |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 87. Get my battle history

| | |
|---|---|
| **Module** | Battles |
| **API name** | Get my battle history |
| **Method** | `GET` |
| **URL** | `/api/v1/me/battles` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Arena > Battles history |
| **Flutter model** | None (new) |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** The caller's battles, newest first, with opponent, scores and `result` (`win`, `loss`, `draw`).

**Path parameters**

_None._

**Query parameters**

| Name | Type | Description |
|---|---|---|
| `status` | string | `open`, `active`, `completed`, `expired`, `cancelled` |
| `page` | integer | Page number, default 1 |
| `limit` | integer | Items per page, default 20, max 100 |

**Request body**

_None._

**Validation rules:** Status enum; paging.

**Database operations:** `SELECT battles` joined to both `battle_players` and the opponent's public profile; only battles the caller is in.

**Business rules:** The opponent's score is `null` until the battle is completed.

**Pagination:** `meta` = `{ page, limit, total, totalPages }` plus endpoint-specific fields.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/me/battles?status=completed" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": [
    {
      "id": "aea6c2e1-b5e6-4a39-9d87-2df021ad4ab1",
      "topic": "bns-bnss",
      "status": "completed",
      "visibility": "public",
      "createdAt": "2026-12-10T08:25:26.524Z",
      "startedAt": "2026-12-10T08:25:27.321Z",
      "completedAt": "2026-12-10T08:25:28.400Z",
      "outcome": "win",
      "myScore": 50,
      "myCorrect": 5,
      "opponentScore": 30,
      "opponent": {
        "name": "Priya S.",
        "city": "Mumbai",
        "avatarUrl": ""
      },
      "topicLabel": "BNS and BNSS",
      "result": "win"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1,
    "totalPages": 1
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |
| 400 | `VALIDATION_ERROR` | Invalid body, query or path parameter; `error.details` lists `{field, message}` |


### 88. Get my battle and arena statistics

| | |
|---|---|
| **Module** | Battles |
| **API name** | Get my battle and arena statistics |
| **Method** | `GET` |
| **URL** | `/api/v1/me/battle-stats` |
| **Authentication** | Required: Supabase access token (learner) |
| **Required headers** | `Authorization: Bearer <Supabase access token>` |
| **Data source** | **PostgreSQL** (tables from `backend/migrations/` 005-006) plus the published content (mock or Supabase). Without PostgreSQL credentials it answers 503 `DATABASE_NOT_CONFIGURED`. |
| **Flutter screen / feature** | Profile stats, Arena header |
| **Flutter model** | `UserProfile.battlesWon`, `battlesLost` |
| **Flutter consumer** | Not wired yet: the app has no API client (state is local Riverpod today) |
| **Status** | Implemented and tested against a real PostgreSQL engine (PGlite). **Not verified against Supabase / cloud PostgreSQL.** |

**Purpose:** Wins, losses, draws, win percentage, total battle points, best score, correct answers, and the caller's league, current rank and season performance.

**Path parameters**

_None._

**Query parameters**

_None._

**Request body**

_None._

**Validation rules:** None.

**Database operations:** Aggregates completed `battles` / `battle_players`; league standing as in `GET /me/league`.

**Business rules:** `winPercentage` = wins / played x 100 (draws count as played). Only completed battles count. The same wins and losses appear in `GET /me` as `battlesWon`, `battlesLost`, with `leagueIndex`.

**Example request**

```bash
curl -X GET "http://localhost:5000/api/v1/me/battle-stats" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Success response** `200` (arrays shortened to 2 items, long text shortened with `...`)

```json
{
  "success": true,
  "data": {
    "played": 1,
    "wins": 1,
    "losses": 0,
    "draws": 0,
    "winPercentage": 100,
    "totalPoints": 50,
    "bestScore": 50,
    "correctAnswers": 5,
    "currentRank": 2,
    "league": {
      "index": 0,
      "id": "tribunal",
      "name": "Tribunal"
    },
    "season": {
      "points": 104,
      "rank": 2,
      "participants": 5,
      "zone": "promotion",
      "endsAt": "2026-12-13T18:30:00.000Z"
    },
    "seasonsSummary": {
      "seasonsPlayed": 1,
      "promotions": 0,
      "demotions": 0,
      "bestRank": 3,
      "bestPoints": 84
    }
  }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` | Missing, invalid or expired Supabase access token |
| 503 | `AUTH_NOT_CONFIGURED` | Backend has neither `SUPABASE_JWT_SECRET` nor `SUPABASE_URL` |
| 503 | `DATABASE_NOT_CONFIGURED` | PostgreSQL credentials are not set (the current state of every environment) |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |

# Authentication and CMS administration reference

## Module: Authentication

Base path `/api/v1/auth`. Public routes are rate limited. Responses use the standard envelope. **Session response** (register, login, guest, refresh, upgrade, change-password):

```json
{ "success": true, "data": {
  "user": { "id": "uuid", "email": "a@example.com", "role": "learner", "isAnonymous": false },
  "accessToken": "<JWT, 15 min>", "refreshToken": "<opaque, 30 days>",
  "tokenType": "Bearer", "expiresIn": 900, "refreshExpiresIn": 2592000 } }
```

| Method and path | Auth | Body | Result |
|---|---|---|---|
| `POST /auth/register` | none | `{email, password (8 to 128), name?, device?}` | 201 session. 409 `EMAIL_ALREADY_REGISTERED` |
| `POST /auth/login` | none | `{email, password, device?}` | 200 session. 401 `INVALID_CREDENTIALS` (identical for wrong password and unknown e-mail). 429 `ACCOUNT_LOCKED` |
| `POST /auth/guest` | none | `{device?}` | 201 session with `email: null, isAnonymous: true` |
| `POST /auth/refresh` | none | `{refreshToken}` | 200 new session; the old refresh token is retired. 401 `REFRESH_TOKEN_ROTATED` (a retry within 10 s; the session stays alive), `REFRESH_TOKEN_REUSED` (theft suspected; the whole session is revoked), `REFRESH_TOKEN_EXPIRED`, `INVALID_REFRESH_TOKEN` |
| `POST /auth/logout` | none | `{refreshToken}` | 200 `{loggedOut: true}`. Idempotent; unknown tokens answer the same |
| `POST /auth/logout-all` | Bearer | none | 200 `{loggedOut: true}`; every session of the user is revoked |
| `POST /auth/change-password` | Bearer | `{currentPassword, newPassword}` | 200 new session; all other sessions revoked. 409 `NO_PASSWORD_ACCOUNT` for guests |
| `POST /auth/upgrade` | Bearer (guest) | `{email, password}` | 200 session for the **same user id**, progress kept. 409 `EMAIL_ALREADY_REGISTERED` / `ALREADY_REGISTERED` |
| `POST /auth/forgot-password` | none | `{email}` | 202 `{requested: true}` for known and unknown addresses alike. 503 `EMAIL_NOT_CONFIGURED` when no provider is set up |
| `POST /auth/reset-password` | none | `{token, newPassword}` | 200 `{reset: true}`. The token is single use and expires after 30 minutes; all sessions are revoked and a lockout is cleared. 400 `INVALID_OR_EXPIRED_RESET_TOKEN` |

The reset e-mail contains `APP_BASE_URL/reset-password?token=<token>`. The Flutter route `/reset-password` reads the `token` query parameter and calls `POST /auth/reset-password`.

Related existing endpoints: `/me/deactivate` revokes all sessions; `DELETE /me {confirm: "DELETE"}` scrubs the profile, revokes all sessions and removes the login (the e-mail can be registered again).

## Module: CMS administration

All `/admin/*` routes need a signed-in **admin** (`auth_accounts.role = 'admin'`, read from the database on every request): 401 without a token, 403 for learners, guests and forged role claims. Responses never contain passwords, hashes, tokens or security counters. Administrative actions write one log line with ids only (`{"audit":"cms.publish","by":"<admin id>","target":...}`); publishes are also stored permanently in `cms_content_history`.

| Method and path | Body or query | Result |
|---|---|---|
| `GET /cms/content` (public) | | `{version, updatedAt, data}`; `data` is the published document or `null` (version 0). **Questions have no `answer`, `explanation`, `refs`, `memoryTrick` or `chosenPct`** |
| `GET /admin/cms/content` | | Admin only, `Cache-Control: no-store`. Same shape as the public read but the full document including answers, for the CMS editor |
| `PUT /admin/cms/content` | `{data, baseVersion?, note?}` | 200 `{version, changed, warnings}`. Validated first (400 `INVALID_CONTENT`, `details.errors`). Identical content creates no version. `baseVersion` makes a stale save fail with 409 `VERSION_CONFLICT`. One publisher at a time (transaction + advisory lock) |
| `GET /admin/cms/content/history` | `limit` (1-200, default 50), `offset` | Versions newest first: `{version, updatedBy, updatedByEmail, note, createdAt, sizeBytes, isCurrent}`; `meta.total`. No content |
| `GET /admin/cms/content/history/:version` | | One version with its full `data`. 404 `NOT_FOUND` |
| `POST /admin/cms/content/restore` | `{version, note?}` | Publishes an old version again as a **new** version (history is never rewritten). `{version, changed, restoredFrom}`. Restoring what is live returns `changed: false` |
| `GET /admin/learners` | `limit` (1-500, default 200), `offset`, `includeGuests` (`true`/`false`), `q` (name, handle, e-mail, city, college, phone; `%` and `_` are literal), `status` (`active`/`deactivated`), `sort` (`lastSeen`/`registered`/`name`/`xp`) | `{id, name, handle, email, phone, city, college, bio, goalId, isPro, status, isAnonymous, lifetimeXp, coins, streak, bestStreak, questionsAnswered, accuracy (percent), registeredAt, lastSeen}`; `meta.total`. Progress is the server-owned value. Admins are never listed |
| `GET /admin/learners/:id` | | The same plus `activity: {savedItems, readItems, quizSessions, examAttempts}`. 404 for unknown, deleted and admin ids |
| `PATCH /admin/learners/:id/status` | `{status: "active" \| "deactivated"}` | Deactivating ends every session of the learner at once; reactivating lets them sign in again |
| `DELETE /admin/learners/:id` | | Same effect as the learner deleting their own account: personal data scrubbed, sessions revoked, login removed. 409 `CANNOT_REMOVE_ADMIN`, `CANNOT_REMOVE_SELF`; 404 `NOT_FOUND` |


## Step 7+8 addition: quiz sessions with an explicit question list

`POST /quiz-sessions` with `{kind:'subject', subjectId, questionIds?: string[1..20]}`: when `questionIds` is given the session uses exactly those questions (unknown ids are dropped; none known gives 422 `NO_QUESTIONS_AVAILABLE`) instead of a random sample. The Flutter app uses this for practice, review and mixed sets. Answers are still scored on the server (`POST /quiz-sessions/:id/answers`), a duplicate answer is 409 `ALREADY_ANSWERED`, and a second `complete` pays nothing (`alreadyCompleted: true`).


## Step 9 update: exam rewards, achievements, integrity

**Exam rewards (approved schedule, paid only while `REWARDS_ENABLED=true`).** A submitted attempt with at least one answer pays 50 XP (`exam_completion`), plus a score bonus (`exam_score_bonus`): 50 to 69 percent +10, 70 to 84 percent +20, 85 to 100 percent +30. The percentage is compared exactly (no rounding) and a score below zero earns only the 50. No coins. Two ledger rows per attempt (`source_type = exam_attempt`, `source_id = attempt id`), so a repeat can never pay twice. Nothing is paid for an attempt the server had to grade after its deadline because nobody submitted it (abandoned), nor for a submit with no answers. The `rewards` object in the result shows what was paid. `REWARD_EXAM_COMPLETION_XP` can override the 50 (default 50). The old `REWARD_EXAM_XP_PER_CORRECT` / `REWARD_EXAM_COINS_PER_CORRECT` settings no longer exist.

**Achievements** (`GET /me/achievements`): the server now measures a1, a2 (win a human battle), a4, a7 (submitted full mocks with at least one answer), a8 and a9. Each is stored once per learner and evaluated after quiz completion, exam grading, battle completion and judgment reads, under the learner's stats row lock. a3, a5 and a6 are not tracked (no source feature yet). Achievement rewards stay empty until configured.

**`GET /me`** adds `rewardsEnabled` (boolean).

**Integrity** (`npm run check:integrity`, read-only) now compares each learner's stored XP and coin totals with the sum of their reward-ledger rows, and checks ledger rows against their sources (quiz sessions, exam attempts, battles), duplicate ledger keys, negative totals, the 80 XP exam ceiling and that no exam paid coins.


## Step 10 addition: profile pictures, daily and chapter chests, Lesson Pass, Learning Progress

Base path `/api/v1`. Every response uses the standard envelope (section 2). **Authentication** for all routes below except `GET /avatars/{userId}`: `Authorization: Bearer <access token>` issued by this backend (section 3 and the Authentication module); without it the answer is 401 `UNAUTHENTICATED`, and a deactivated or deleted account gets 403 `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED`. The examples below are real responses of the implementation (arrays and long text shortened). Database change: **migration 015** (`user_avatars`) is the only one these features need; the chests, Lesson Pass and Learning Progress use existing tables.

### 89. Upload or replace my profile picture

| | |
|---|---|
| **Method and URL** | `PUT /api/v1/me/avatar` |
| **Authentication** | Required (Bearer) |
| **Content type** | `multipart/form-data` with exactly one file in the field named **`file`** |
| **Data source** | PostgreSQL table `user_avatars` (migration 015), one row per learner |

**Rules**

- Supported formats: **JPEG, PNG, WebP**. The type is decided from the file's first bytes; the file name and the declared content type are never trusted (an SVG or text file named `x.png` is refused).
- Maximum size: **2 MB** (2,097,152 bytes). A larger file is refused.
- One picture per learner. A new upload **replaces** the old one and gets a new address (the `v` number in the URL changes), so apps and caches show the new picture.
- The profile's `avatarUrl` (returned by `GET /me`, leaderboards and battles) is set to the picture's address, so it survives logout, login and a new device.

**Example request**

```bash
curl -X PUT "http://localhost:5000/api/v1/me/avatar" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -F "file=@photo.png;type=image/png"
```

**Success response** `200`

```json
{
  "success": true,
  "data": { "avatarUrl": "/api/v1/avatars/a2606199-9066-4594-b665-373002183cfb?v=1798191245535" }
}
```

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | No file was sent, or the file is in another field than `file`, or the upload could not be read |
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` / `SESSION_REVOKED` | Missing, invalid or ended access token |
| 413 | `PAYLOAD_TOO_LARGE` | The file is larger than 2 MB |
| 415 | `UNSUPPORTED_IMAGE` | The file is not a JPEG, PNG or WebP picture |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |

### 90. Remove my profile picture

| | |
|---|---|
| **Method and URL** | `DELETE /api/v1/me/avatar` |
| **Authentication** | Required (Bearer) |
| **Request body** | None |

Deletes the stored picture and clears the profile's `avatarUrl` when it points to an uploaded picture (`/api/v1/avatars/...`). Succeeds (idempotent) when there is no picture. Another `avatarUrl` saved with `PATCH /me` (an https address) is left alone.

**Success response** `200`

```json
{ "success": true, "data": { "avatarUrl": null } }
```

**Error responses:** 401 `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` / `SESSION_REVOKED`; 403 `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED`.

### 91. Get a learner's profile picture (public)

| | |
|---|---|
| **Method and URL** | `GET /api/v1/avatars/{userId}` |
| **Authentication** | **None.** Leaderboards, leagues and battles show other learners' pictures, so the picture can be fetched without a token. The address contains the learner's unguessable id. |
| **Path parameter** | `userId` (UUID) |
| **Response** | The image itself (`Content-Type: image/jpeg`, `image/png` or `image/webp`), not the JSON envelope |

Headers on success: `Cache-Control: public, max-age=86400`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: cross-origin` (so a web build can show it). Use the `avatarUrl` exactly as returned: its `?v=` number changes with every new upload.

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | `userId` is not a UUID (`details`: `{field: "userId", message: "Invalid UUID"}`) |
| 404 | `NOT_FOUND` | The learner has no picture (never uploaded, removed, or the account was deleted) |

**Account deletion:** `DELETE /me {confirm:"DELETE"}` also erases the learner's stored picture and clears `avatarUrl`; afterwards `GET /avatars/{userId}` answers 404. (The `user_avatars` row also has `ON DELETE CASCADE` to the profile.)

### 92. Get my learning progress

| | |
|---|---|
| **Method and URL** | `GET /api/v1/me/learning-progress` |
| **Authentication** | Required (Bearer) |
| **Parameters** | None |

**How it is saved and restored.** There is no separate "save progress" call. The server derives progress from the learner's **completed lesson quiz sessions** (`POST /quiz-sessions {kind:"lesson", lessonId}` followed by `POST /quiz-sessions/{id}/complete`), so nothing is stored twice and it cannot get out of step. It belongs to the **account**, not the device: after logout and login, on a new phone, or after reinstalling, the same call returns the same answer. A guest account keeps its progress too, and `POST /auth/upgrade` keeps the same user id. Deleting the account unlinks the quiz history from the person (see "Delete account"), so the progress is then gone for them. The Daily Quiz neither adds to nor removes from it.

**Success response** `200`

```json
{
  "success": true,
  "data": {
    "passPercent": 50,
    "completedLessonIds": ["bns-body-1", "bns-body-2"],
    "lessons": [
      { "lessonId": "bns-body-1", "attempts": 2, "passed": true, "bestScore": 5, "bestTotal": 5, "bestCorrect": 5, "lastAttemptAt": "2026-12-25T09:34:05.774Z" },
      { "lessonId": "bns-body-3", "attempts": 1, "passed": false, "bestScore": 0, "bestTotal": 5, "bestCorrect": 0, "lastAttemptAt": "2026-12-25T09:40:11.120Z" }
    ]
  }
}
```

A learner with no completed lesson gets `{"passPercent":50,"completedLessonIds":[],"lessons":[]}`.

| Field | Meaning |
|---|---|
| `passPercent` | The pass mark in force (`LESSON_PASS_PERCENT`, default 50) |
| `completedLessonIds` | Lessons the learner has **passed**. Use these to open the next level and to show completed lessons |
| `lessons[]` | One row per lesson attempted (a completed attempt exists), never duplicated |
| `attempts` | Number of completed attempts of that lesson (an abandoned, unfinished session does not count) |
| `passed` | `true` once any attempt reached the pass mark. **A later worse attempt never undoes a pass** |
| `bestScore`, `bestTotal`, `bestCorrect` | The best attempt (highest share correct; the latest wins a tie) |
| `lastAttemptAt` | When the lesson was last completed |

**Error responses:** 401 `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` / `SESSION_REVOKED`; 403 `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED`.

### Lesson Pass (50 percent)

**Rule.** A lesson quiz (`kind: "lesson"`) is **passed** when the learner's marks reach **at least 50 percent of the marks available**. Each question is worth one mark, and the requirement is rounded **up**: `requiredMarks = ceil(totalMarks x percent / 100)`. So 4 questions need 2, 5 need 3, 10 need 5; one mark less fails. A quiz with no questions never passes. The percent is the server setting `LESSON_PASS_PERCENT` (1 to 100, default **50**); the app must show the `percent` the server returns and never hard-code it.

**Where the verdict appears.** For lesson quizzes only, `POST /quiz-sessions/{id}/complete` (and the later `GET /quiz-sessions/{id}/result`) carries a `pass` object next to the existing fields. Other quiz kinds (daily, subject, exam) have no `pass` field. The verdict is decided on the server from its own marking; the app never sends it.

```json
{ "pass": { "percent": 50, "totalMarks": 5, "marks": 5, "requiredMarks": 3, "passed": true } }
```

A failed attempt returns the same shape with `"marks": 0, "passed": false` (real example: 0 of 5, `requiredMarks` 3).

**What a failed attempt does.**

- The attempt is kept in the history (`attempts` goes up and `GET /me/learning-progress` lists the lesson with `passed: false`), but the lesson is **not** in `completedLessonIds`.
- The learner may retry the lesson **any number of times**; the first passing attempt completes it for good.
- The **chapter chest stays locked** until every lesson of the chapter has a passing attempt (`409 CHEST_LOCKED`), so one failed final lesson blocks it until a retry passes.
- Opening the **next lesson (level)** is decided by the app from `completedLessonIds` / `pass.passed`. The server does not refuse to start a lesson quiz, so do not rely on it to enforce the order.
- How quiz XP and coins are calculated (per correct answer, see the Rewards module) does not depend on the pass verdict.

### 93. Get the daily chest state

| | |
|---|---|
| **Method and URL** | `GET /api/v1/me/daily-chest` |
| **Authentication** | Required (Bearer) |
| **Parameters** | None |

Everything is decided on the server: which day it is (the **server clock** in the application timezone `APP_TIMEZONE`, default `Asia/Kolkata`; never the device's clock), and whether today's daily quiz is finished.

**Success response** `200` (`state` is `locked`, `available` or `claimed`)

```json
{
  "success": true,
  "data": {
    "day": "2026-12-25",
    "serverTime": "2026-12-25T09:34:06.044Z",
    "resetAt": "2026-12-25T18:30:00.000Z",
    "enabled": true,
    "coins": 25,
    "state": "available"
  }
}
```

| Field | Meaning |
|---|---|
| `day` | The server's calendar day (application timezone) |
| `serverTime`, `resetAt` | ISO instants from the server clock. `resetAt` is the start of the next server day (midnight in the application timezone; `18:30Z` for India). The app counts down from `serverTime` to `resetAt`, so a wrong device clock changes nothing |
| `enabled` | `true` only when rewards are on **and** the chest amount is above 0. When `false`, `state` is always `locked` |
| `coins` | The configured chest amount |
| `state` | `locked`: today's daily quiz is not finished (or the chest is disabled). `available`: finished and not yet claimed. `claimed`: already claimed today |

### 94. Claim the daily chest

| | |
|---|---|
| **Method and URL** | `POST /api/v1/me/daily-chest/claim` |
| **Authentication** | Required (Bearer) |
| **Request body** | None |

**Rules**

- Needs a **completed Daily Quiz for today's server day**; otherwise 409 `CHEST_LOCKED`.
- Pays **once per learner per day**. The payout is a row in the same idempotent reward ledger as every other reward (`reward_transactions`, reason `daily_chest`, source = the day), so a repeated call, a retry, a restart or a changed device clock can never pay it twice. It is saved on the server, shows in `GET /me/rewards`, and is part of the coin total.
- Resets at `resetAt`: from the next server day a new chest can be earned again (after that day's daily quiz).
- While rewards are off (`REWARDS_ENABLED` not `true`) or the amount is 0, nothing is paid and nothing is recorded: the answer is `200` with `enabled` as configured, `claimed: false`, `coins: 0`.

**Success response** `200`

```json
{
  "success": true,
  "data": {
    "day": "2026-12-25", "serverTime": "2026-12-25T09:34:06.050Z", "resetAt": "2026-12-25T18:30:00.000Z",
    "enabled": true, "claimed": true, "alreadyClaimed": false, "coins": 25, "coinsTotal": 25
  }
}
```

A second call the same day returns `"claimed": false, "alreadyClaimed": true, "coins": 0` with the unchanged `coinsTotal`.

**Error responses:** 409 `CHEST_LOCKED` ("Finish today's daily quiz to open the chest"); 401 `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` / `SESSION_REVOKED`; 403 `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED`.

### 95. Claim a chapter chest

| | |
|---|---|
| **Method and URL** | `POST /api/v1/me/chapter-chests/{chapterId}/claim` |
| **Authentication** | Required (Bearer) |
| **Path parameter** | `chapterId`: a chapter id from `GET /chapters` (1 to 100 characters) |
| **Request body** | None |

**Rules**

- The chapter must exist, and **every lesson of the chapter must have a passing attempt** (the 50 percent Lesson Pass above) for this learner. A lesson attempted but failed does not count. Otherwise 409 `CHEST_LOCKED`.
- Pays **once per learner per chapter**, through the same idempotent ledger (reason `chapter_chest`, source = the chapter id). Claiming again, from any device, pays nothing and answers `alreadyClaimed: true`. It is saved on the server and shows in `GET /me/rewards`.
- A chapter with no lessons cannot be claimed (422 `CHEST_NOT_AVAILABLE`).
- While rewards are off or the amount is 0, nothing is paid or recorded (`enabled: false` or `coins: 0` with `claimed: false`), even when the chest would be open.

**Success response** `200`

```json
{
  "success": true,
  "data": { "chapterId": "bns-body", "enabled": true, "claimed": true, "alreadyClaimed": false, "coins": 50, "coinsTotal": 100 }
}
```

Second call: `{"chapterId":"bns-body","enabled":true,"claimed":false,"alreadyClaimed":true,"coins":0,"coinsTotal":100}`. Rewards off: `{"chapterId":"bns-body","enabled":false,"claimed":false,"alreadyClaimed":false,"coins":0}`.

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | `chapterId` is longer than 100 characters |
| 401 | `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` / `SESSION_REVOKED` | Missing, invalid or ended access token |
| 404 | `NOT_FOUND` | Unknown chapter ("Chapter not found: ...") |
| 409 | `CHEST_LOCKED` | A lesson of the chapter has not been passed |
| 422 | `CHEST_NOT_AVAILABLE` | The chapter has no lessons |
| 403 | `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` | The account cannot use the API |

### Chest reward amounts and the settings that switch them on

| Chest | Amount | Setting | Default |
|---|---|---|---|
| Daily chest | coins, once per learner per server day | `REWARD_DAILY_CHEST_COINS` | **25** |
| Chapter chest | coins, once per learner per chapter | `REWARD_CHAPTER_CHEST_COINS` | **50** |
| Pass mark | percent of marks | `LESSON_PASS_PERCENT` | **50** |

- **A chest pays only when both** `REWARDS_ENABLED=true` **and** its amount is above 0. Setting an amount to `0` switches that chest off (write `0`; an empty value falls back to the default). The amounts are coins only, no XP.
- The two defaults come from the numbers the Flutter app showed. **They are not yet approved reward amounts** (section 9) and must be confirmed before the chests are switched on in production.
- Chest coins are **not** part of the optional daily quiz caps (`REWARD_DAILY_XP_CAP`, `REWARD_DAILY_COIN_CAP`), which limit quiz XP and coins only.
- `GET /me/rewards` lists each chest payout as a ledger row with `reason` `daily_chest` or `chapter_chest`; `GET /me` reports `rewardsEnabled`.


## Step 11 addition: quiz lifelines (50-50, Poll) and Legal FAQs

Base path `/api/v1`. Responses use the standard envelope (section 2). Examples are real responses of the implementation (long text shortened). Database: **migration 012** (`quiz_session_lifelines`) for the lifelines and **migration 011** (`legal_faq_categories`, `legal_faqs` and the view `legal_faqs_published`) for the Legal FAQs.

### Quiz lifelines

Two lifelines, decided on the server: **50-50** and **Poll**. Both are used inside a quiz session (`POST /quiz-sessions`, kinds `daily`, `lesson`, `subject`, `judgment`). They are not available in mock exams or battles. The app must not hide options or show percentages by itself any more; it shows what these endpoints return. The correct answer is never part of either response.

| | |
|---|---|
| **Authentication** | Required (Bearer access token of the session's owner). 401 `UNAUTHENTICATED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` / `SESSION_REVOKED` otherwise; 403 `ACCOUNT_DEACTIVATED` / `ACCOUNT_DELETED` |
| **Path parameter** | `id`: the quiz session id (UUID) |
| **Request body** | `{ "questionId": "<id of a question of this session>" }`. No other field is accepted (400 `VALIDATION_ERROR`) |

**Limits and persistence (both lifelines).**

- Each lifeline may be used on **two different questions per quiz session** (approved limit; fixed in the server configuration, not an environment setting). The two lifelines have separate counters: two 50-50 and two Poll per session.
- Every use is **recorded** in `quiz_session_lifelines` (one row per session, question and lifeline, with the result), and the record is removed with its session. `usesLeft` in every response says how many uses of that lifeline remain.
- **A retry is free.** Calling the same lifeline again for the same question in the same session returns the stored result unchanged, with `"repeated": true`, and does not use up another use (even when the limit is reached). The result can never change for that question.
- **A refused call spends nothing and records nothing.**
- The session must belong to the caller and be active (not completed, not expired), and the question must be one of the session's questions and not answered yet.
- Lifelines do not touch XP, coins or the reward ledger.

**Common error responses**

| HTTP | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | The session id is not a UUID, `questionId` is missing, or an unknown field is sent |
| 400 | `QUESTION_NOT_IN_SESSION` | The question is not part of this session |
| 404 | `NOT_FOUND` | Unknown session, or a session of another account (the two look the same) |
| 409 | `ALREADY_ANSWERED` | The question was already answered in this session |
| 409 | `LIFELINE_LIMIT_REACHED` | Both uses of this lifeline are spent (`details.limit` = 2) |
| 409 | `SESSION_NOT_ACTIVE` | The session is completed or no longer active |
| 410 | `SESSION_EXPIRED` | The session has expired |
| 410 | `QUESTION_UNAVAILABLE` | The question no longer exists in the content |

### 96. Use the 50-50 lifeline

| | |
|---|---|
| **Method and URL** | `POST /api/v1/quiz-sessions/{id}/lifelines/fifty-fifty` |

**How it works.** The server picks **two wrong options at random** and hides them, so two options remain: the correct one and one wrong one. The response lists only the indexes to hide (`hiddenIndexes`, ascending, zero-based, in the order of the `options` returned by `GET /quiz-sessions/{id}/questions`). It never says which remaining option is correct. The choice is stored, so the same two options stay hidden for that question for the whole session.

- Needs a question with **at least four options**; otherwise 422 `LIFELINE_NOT_AVAILABLE`.
- Afterwards, `POST /quiz-sessions/{id}/answers` for that question refuses a hidden option with 400 `OPTION_ELIMINATED`; nothing is recorded and the learner can still answer with a remaining option.

**Example request**

```bash
curl -X POST "http://localhost:5000/api/v1/quiz-sessions/$SESSION_ID/lifelines/fifty-fifty" \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H "Content-Type: application/json" \
  -d '{"questionId":"bns-13"}'
```

**Success response** `200`

```json
{ "success": true, "data": { "questionId": "bns-13", "hiddenIndexes": [0, 3], "usesLeft": 1, "repeated": false } }
```

The same call again returns the same `hiddenIndexes` with `"repeated": true`. After the second question, `usesLeft` is `0`.

**Error responses** (besides the common ones): 422 `LIFELINE_NOT_AVAILABLE` ("50-50 needs a question with at least four options"). Using it on a third question: 409 `LIFELINE_LIMIT_REACHED`, `{"error":{"code":"LIFELINE_LIMIT_REACHED","message":"No uses of this lifeline are left in this quiz","details":{"limit":2}}}`. Answering a hidden option: 400 `OPTION_ELIMINATED` ("This option was removed by 50-50").

### 97. Use the Poll lifeline

| | |
|---|---|
| **Method and URL** | `POST /api/v1/quiz-sessions/{id}/lifelines/poll` |

**How it works.** It shows how **other learners really answered the same question**; nothing is invented and the percentages written in the content (`chosenPct`) are never used.

- Only answers given in **quiz sessions** count (not mock exams, not battles).
- **The caller's own answers are excluded.** Each other learner counts **once**, by their latest answer to that question.
- A poll needs **at least 20 distinct other learners** (approved minimum). With fewer, the answer is 409 `NOT_ENOUGH_VOTES` with `details: {"minVotes": 20, "sampleSize": <how many there are>}`; **nothing is stored and no use is spent**, so the app can show "Not enough votes yet" and let the learner try other help.
- `percentages` has one whole number per option, in the order of `options`, and **always adds up to 100** (rounded by the largest-remainder method). `sampleSize` is the number of learners behind it.
- The percentages are stored at the first use, so a retry returns the same numbers.

**Success response** `200`

```json
{ "success": true, "data": { "questionId": "bns-9", "available": true, "percentages": [0, 60, 25, 15], "sampleSize": 20, "usesLeft": 1, "repeated": false } }
```

**Not enough votes** `409`

```json
{ "success": false, "error": { "code": "NOT_ENOUGH_VOTES", "message": "Not enough real votes yet for a poll on this question", "details": { "minVotes": 20, "sampleSize": 0 } } }
```

**Error responses:** the common ones (including `LIFELINE_LIMIT_REACHED` after two successful polls) and 409 `NOT_ENOUGH_VOTES`.

### Legal FAQs

Questions and answers on legal topics, written in the CMS and shown in the app. They are grouped in **categories**.

**Text format.** An answer is **plain text with one markup only: `**bold**`**. No HTML is stored or accepted. Question: 3 to 300 characters, no `**`. Answer: 1 to 10,000 characters, every `**` must be closed. Control characters (except tab and line break) and HTML tags (`<b>`, `</p>`, `<!--`) are refused.

**What learners can see.** Only a FAQ that is **published** and whose category is **active**. A draft, an unpublished FAQ and a FAQ in an inactive category are invisible to learners and look exactly like a FAQ that does not exist (404). Learners read only; every write is an admin action.

### 98. List FAQ categories (public)

| | |
|---|---|
| **Method and URL** | `GET /api/v1/legal-faqs/categories` |
| **Authentication** | **None** (public, read-only) |
| **Query parameters** | None (any parameter gives 400 `VALIDATION_ERROR`) |
| **Pagination** | None: all active categories are returned |

Returns every **active** category (also one with no published FAQ yet, `faqCount: 0`), ordered by `sortOrder`, then name. `faqCount` counts **published** FAQs only. Inactive categories are not listed.

```json
{
  "success": true,
  "data": [
    { "id": "2876f613-c84c-42fa-8cc8-0aaef2c6544e", "name": "RTI Act", "slug": "rti-act", "description": "Right to Information", "sortOrder": 10, "faqCount": 2 },
    { "id": "96f6bd68-921f-4e5f-83b6-025560baa7f3", "name": "Family Law", "slug": "family-law", "description": "", "sortOrder": 20, "faqCount": 1 }
  ]
}
```

### 99. List FAQs (public)

| | |
|---|---|
| **Method and URL** | `GET /api/v1/legal-faqs` |
| **Authentication** | **None** (public, read-only) |

**Query parameters** (all optional; unknown ones give 400)

| Name | Type | Rule |
|---|---|---|
| `category_id` | UUID | Only this category (note the underscore) |
| `search` | string, up to 100 characters | Matches the **question text only** (case-insensitive, partial). The answer is never searched. `%`, `_` and `\` are ordinary characters, not wildcards. A blank value means no search |
| `page` | integer, default 1 | Page number, from 1 |
| `limit` | integer 1 to 50, default 20 | Items per page |
| `seed` | 1 to 64 characters of `A-Z a-z 0-9 _ -` | Keeps the order stable across pages (below) |

**Order.** The list comes in a **stable shuffled order** decided by the seed: the same seed and filters give the same order on every page and every call, with no repeats and no gaps. Without `seed` the server makes a new one and returns it in `meta.seed`; send it back with the next pages of the same session. A new seed gives a new order. Each item carries the answer, so the list can be shown without a second call.

**Success response** `200` (`GET /legal-faqs?limit=2&seed=abc`)

```json
{
  "success": true,
  "data": [
    { "id": "cb594575-e90f-4910-9777-100e8ac7785b", "categoryId": "2876f613-c84c-42fa-8cc8-0aaef2c6544e", "categoryName": "RTI Act", "categorySlug": "rti-act",
      "question": "How long does a PIO take to reply?", "answer": "Within **30 days**." },
    { "id": "58a30b6e-f0c7-426d-b2ab-4a619974cba3", "categoryId": "2876f613-c84c-42fa-8cc8-0aaef2c6544e", "categoryName": "RTI Act", "categorySlug": "rti-act",
      "question": "What is the RTI Act 2005?", "answer": "The **Right to Information Act, 2005** lets citizens ask public authorities for information." }
  ],
  "meta": { "page": 1, "limit": 2, "total": 3, "totalPages": 2, "seed": "abc" }
}
```

`totalPages` is at least 1. A page beyond the last returns an empty `data` array.

**Error responses**

| HTTP | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | A bad parameter, for example `category_id` not a UUID or `limit` above 50 (`details` lists `{field, message}`) |

### 100. Get one FAQ (public)

| | |
|---|---|
| **Method and URL** | `GET /api/v1/legal-faqs/{id}` |
| **Authentication** | **None** |
| **Path parameter** | `id` (UUID) |

Same fields as a list item plus `updatedAt`.

```json
{
  "success": true,
  "data": {
    "id": "58a30b6e-f0c7-426d-b2ab-4a619974cba3", "categoryId": "2876f613-c84c-42fa-8cc8-0aaef2c6544e", "categoryName": "RTI Act", "categorySlug": "rti-act",
    "question": "What is the RTI Act 2005?", "answer": "The **Right to Information Act, 2005** lets citizens ask public authorities for information.",
    "updatedAt": "2026-12-25T09:37:57.480Z"
  }
}
```

**Error responses:** 400 `VALIDATION_ERROR` (`id` is not a UUID); 404 `NOT_FOUND` ("FAQ not found") for an unknown id, a draft, an unpublished FAQ, or a FAQ whose category is inactive.

### CMS administration of Legal FAQs (rows 101 to 115)

Used by the CMS web app (the Legal FAQs and categories screens and the bulk upload dialog). **Every route needs an admin**: 401 `UNAUTHENTICATED` without a token, 403 `FORBIDDEN` for any other account (the role is read from the database, never from the token). Responses carry `Cache-Control: no-store`; single items carry `ETag: "<rowVersion>"`, and a create answers 201 with a `Location` header.

**Publishing and visibility**

- A FAQ is **always created as a draft**. `status` cannot be set through create, PUT or PATCH. It changes only with `POST .../publish` and `POST .../unpublish`; repeating the action on a FAQ already in that state changes nothing. The database sets `publishedAt` when it is published (and clears it when unpublished); editing a published FAQ keeps it published and keeps its first `publishedAt`.
- A category's **`isActive: false` hides all its FAQs from learners** without changing their status; switching it back on shows them again.
- A category that still has FAQs cannot be deleted (409 `HAS_FAQS`, `details.faqCount`); make it inactive instead.

**Safe editing (optimistic locking).** Changing or deleting an **existing** row needs the `rowVersion` last read, sent as the `If-Match` header (`"3"`, `3` or `W/"3"`) or as `rowVersion` in the body (for publish and unpublish, in the body). Without it: 428 `PRECONDITION_REQUIRED`. If someone else changed the row meanwhile: 409 `VERSION_CONFLICT` with `details.currentRowVersion` and `details.current` (the row as it is now). Every change raises `rowVersion` by 1 and is written to the CMS audit log (who, what, before and after).

**Categories**

| Row | Request | Notes |
|---|---|---|
| 101 `GET` list | `limit` 1 to 200 (default 50), `offset`, `q` (name), `isActive` (`true` / `false`) | `data` is an array, `meta: {total, limit, offset}`. Each item adds `faqCount` and `publishedCount` |
| 102 `POST` create | `{name (1-100), slug (lower-case letters, digits, single hyphens, up to 80), description? (up to 500), sortOrder? (default 0), isActive? (default true)}` | 201. Duplicate slug or name: 409 `DUPLICATE_SLUG` / `DUPLICATE_NAME` |
| 103 `GET` one | | 404 `NOT_FOUND` |
| 104 `PUT` replace | the fields of create (+ `rowVersion?`) | Omitted optional fields return to their defaults |
| 105 `PATCH` | any of the fields (+ `rowVersion?`), at least one | Only the sent fields change |
| 106 `DELETE` | | 200 `{deleted: true, id}`; 409 `HAS_FAQS` |

**FAQs**

| Row | Request | Notes |
|---|---|---|
| 107 `GET` list | `limit` 1 to 200 (default 50), `offset`, `q` (question), `category_id`, `status` (`draft` / `published`) | Drafts included. `meta: {total, limit, offset}` |
| 108 `POST` create | `{categoryId, question, answer, sortOrder?}` | 201, status `draft`. 409 `DUPLICATE_QUESTION` (same question in the same category, ignoring case and outer spaces; the same question in another category is allowed). 400 `VALIDATION_ERROR` for an unknown `categoryId` |
| 109 `POST` bulk | query `partial` (`true` / `false`, default `false`); body `{items: [1 to 500 of {categoryId or category (name), question, answer, sortOrder?}], createMissingCategories?}` | See below |
| 110 `GET` one | | |
| 111 `PUT` / 112 `PATCH` | fields of create (+ `rowVersion?`) | `status` is not editable here |
| 113 `POST` publish / 114 `POST` unpublish | `{rowVersion}` (or `If-Match`) | Returns the FAQ with its new `status` |
| 115 `DELETE` | | 200 `{deleted: true, id}` |

**Example: create a FAQ, then publish it**

```bash
curl -X POST "http://localhost:5000/api/v1/admin/cms/legal-faqs" -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"categoryId":"2876f613-c84c-42fa-8cc8-0aaef2c6544e","question":"What is the RTI Act 2005?","answer":"The **Right to Information Act, 2005** ...","sortOrder":10}'
```

```json
{ "success": true, "data": { "id": "58a30b6e-f0c7-426d-b2ab-4a619974cba3", "categoryId": "2876f613-c84c-42fa-8cc8-0aaef2c6544e", "categoryName": "RTI Act",
  "question": "What is the RTI Act 2005?", "answer": "The **Right to Information Act, 2005** ...", "sortOrder": 10, "status": "draft", "publishedAt": null, "rowVersion": 1,
  "createdAt": "2026-12-25T09:37:57.436Z", "updatedAt": "2026-12-25T09:37:57.436Z", "createdBy": "<admin user id>", "updatedBy": "<admin user id>" } }
```

`POST /admin/cms/legal-faqs/58a30b6e-.../publish` with `{"rowVersion":1}` returns the same object with `"status": "published"`, a `publishedAt` time and `"rowVersion": 2`. Without `rowVersion`: 428 `PRECONDITION_REQUIRED`. With the old `rowVersion: 1` again: 409 `VERSION_CONFLICT`.

**Bulk upload (row 109).** Creates FAQs as **drafts only** (never published), in one database transaction.

- A row whose category and question already exist (ignoring case and outer spaces) is **skipped**, never overwritten, so running the same file twice changes nothing.
- A category name that does not exist is created only when `createMissingCategories` is `true`.
- **Atomic** (default): if any row is invalid, nothing is saved and the answer is 400 `VALIDATION_ERROR` ("Some rows are not valid; nothing was saved") with `details.errors`, one entry per bad row: `{index, errors: [{field, message}]}`, and `details.errorCount`. **Partial** (`?partial=true`): valid rows are saved and every other row is reported in `errors`.

```json
{ "success": true, "data": { "success": true, "mode": "atomic", "total": 2, "created": 1, "updated": 0, "skipped": 1, "failed": 0, "categoriesCreated": 1, "errors": [],
  "results": [ { "index": 0, "id": "316d67b9-1011-47ba-81f3-83854a2f6c8e", "status": "created" },
               { "index": 1, "status": "skipped", "reason": "This question already exists in the category" } ] } }
```

**Admin error responses (all routes):** 400 `VALIDATION_ERROR`, 401, 403 `FORBIDDEN`, 404 `NOT_FOUND`, 409 (`VERSION_CONFLICT`, `DUPLICATE_SLUG`, `DUPLICATE_NAME`, `DUPLICATE_QUESTION`, `HAS_FAQS`), 428 `PRECONDITION_REQUIRED`.
