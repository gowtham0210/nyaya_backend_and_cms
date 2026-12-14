# API Endpoints

Base URL: `http://localhost:5000/api/v1`

## 1. Implemented

**The authoritative, detailed reference for implemented endpoints is `NYAYA_KURAL_API_DOCUMENTATION.md`.** The table below is a summary. Endpoints in section 2 that appear in this table are now implemented (public content, read-only); section 2 still lists everything else as proposed.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /health | None | Service health check |
| GET | /goals, /subjects, /subjects/:id, /chapters, /chapters/:id, /lessons/:id | None | Learning content |
| GET | /flashcards, /old-new, /tips, /tips/:id | None | Study content |
| GET | /laws, /laws/:actId, /laws/:actId/sections, /laws/:actId/sections/:sectionId | None | Laws library |
| GET | /feed, /feed/:id, /judgments, /judgments/today, /judgments/:id | None | Discover |
| GET | /rights-packs, /rights-packs/:id, /case-stories, /maxims | None | Discover |
| GET | /search | None | Global search |

**Phase 2/3 (implemented, need PostgreSQL + Supabase token; tested on PGlite only).** Auth column `U` = signed-in learner (Bearer Supabase token).

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET, PATCH | /me | U | Profile and stats |
| GET | /me/account | U | Account info |
| POST | /me/deactivate, /me/reactivate | U | Deactivate / reactivate |
| DELETE | /me | U | Delete account (`{confirm:"DELETE"}`) |
| GET, PATCH | /me/settings | U | Settings |
| GET | /me/library, /me/saved, /me/read | U | Saved and read content |
| PUT, DELETE | /me/saved/:type/:id, /me/read/:type/:id | U | Save/unsave, mark read/unread |
| POST | /me/read/bulk | U | Bulk mark read |
| GET | /quizzes/daily | U | Daily quiz summary |
| POST | /quiz-sessions | U | Start session |
| GET | /quiz-sessions/:id, /:id/questions, /:id/result | U | Session, questions (no answers), result |
| POST | /quiz-sessions/:id/answers, /:id/complete | U | Submit answer, complete |
| GET | /me/quiz-sessions, /me/quiz-stats | U | History, stats |
| GET | /me/rewards, /me/streak, /me/achievements | U | Ledger, streak, achievements |
| GET | /achievements | None | Achievement catalogue |

**Phase 4 (mock exams) and Phase 5 (leaderboards, leagues, battles), implemented.** `-` = public, `U` = signed-in learner, `A` = admin.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /exams | - | Exam catalogue (filters: kind, category, difficulty, availability, available, q; sort; paging) |
| GET | /exams/kinds | - | Exam types with counts |
| GET | /exams/:id | - | Exam details, sections, instructions |
| POST | /exams/:id/attempts | U | Start (or resume) an attempt |
| GET | /exam-attempts/:id | U | Status, remaining time, counts |
| GET | /exam-attempts/:id/questions | U | Questions (no answers) and passages |
| GET | /exam-attempts/:id/questions/:questionId | U | One question |
| PUT | /exam-attempts/:id/answers/:questionId | U | Save / change / clear / mark an answer |
| PUT | /exam-attempts/:id/answers | U | Save several answers |
| POST | /exam-attempts/:id/submit | U | Submit and evaluate (idempotent) |
| GET | /exam-attempts/:id/result | U | Result, comparison, review |
| GET | /me/exam-attempts, /me/exam-stats | U | Exam history and analytics |
| GET | /leaderboards/:period (global, weekly, monthly) | U | Ranking from the reward ledger |
| GET | /leaderboards/league/:tier | U | League-specific ranking |
| GET | /leagues, /leagues/:tier, /leagues/:tier/members | U | Leagues |
| GET | /me/league, /me/league/history | U | My league, rank, season history |
| GET | /leagues/seasons, /leagues/seasons/:id/standings | U | Finished seasons |
| POST | /admin/league/seasons/close-due | A | Manual season maintenance |
| GET | /battles/topics, /battles | U | Topics; open public battles |
| POST | /battles | U | Create a battle |
| GET | /battles/:id | U | Battle details |
| POST | /battles/:id/join, /battles/:id/cancel | U | Join; cancel (creator) |
| GET | /battles/:id/question | U | Current round's question (no answer) |
| POST | /battles/:id/answers | U | Submit an answer |
| POST | /battles/:id/complete | U | Final result (settles overdue rounds) |
| GET | /battles/:id/result | U | Result with correct answers (after the end) |
| GET | /me/battles, /me/battle-stats | U | Battle history, statistics |

`GET /me` now also returns `battlesWon`, `battlesLost`, `leagueIndex`.

Registration, login, OTP, reset, refresh and logout are **not** backend endpoints: they are handled by Supabase Auth.

Full details for each implemented endpoint follow in section 4. Implemented endpoints are mirrored in `openapi.yaml`.

## 2. Proposed (NOT implemented, awaiting approval)

Derived from the Flutter app in `D:\DWS\nyaya-kural`. See `NEW_UI_BACKEND_REQUIREMENTS.md` for rationale.
Tags: **[C]** required by the UI as seen in the code, **[A]** assumption needing approval, **[Q]** depends on an open question.
Auth column: `-` public, `U` signed-in learner, `S` staff/CMS role **[A]**.
Request/response bodies, errors and examples will be written into this file and `openapi.yaml` at the moment each endpoint is implemented. Field names will follow the approved `DATABASE_SCHEMA.md`.
All list endpoints will use `?page=&limit=` pagination with `meta` **[A]**.

### 2.1 Auth and account

| Method | Path | Auth | Tag | Purpose |
|--------|------|------|-----|---------|
| POST | /auth/register | - | C | Sign up (name, email or mobile, password, terms accepted) |
| POST | /auth/login | - | C | Sign in with email or mobile + password |
| POST | /auth/otp/request | - | C | Send 6-digit code to mobile **[Q provider]** |
| POST | /auth/otp/verify | - | C | Verify code, sign in or complete sign-up |
| POST | /auth/google | - | C | Sign in with Google ID token **[Q]** |
| POST | /auth/refresh | - | A | Rotate access token |
| POST | /auth/logout | U | C | Sign out (revoke refresh token) |
| POST | /auth/password/forgot | - | C | Send reset link/code |
| POST | /auth/password/reset | - | C | Set new password (token + new password) |
| DELETE | /me | U | C | Delete account (Settings > Delete account) |

### 2.2 Profile and settings

| Method | Path | Auth | Tag | Purpose |
|--------|------|------|-----|---------|
| GET | /me | U | C | Profile + stats (streak, XP, coins, league, accuracy, Pro flag) |
| PATCH | /me | U | C | Edit profile: name, handle, city, college, bio, email, phone |
| GET | /me/settings | U | C | Settings (lang, goal, exam days, daily goal, explanation style, reminder time, notification toggles) |
| PUT | /me/settings | U | C | Update settings (theme/sound/haptics may stay local) |
| POST | /me/onboarding | U | C | Save onboarding choices (goal, language, exam timeline, daily goal, reminders) |
| POST | /me/devices | U | A | Register push token **[Q]** |

### 2.3 Content (read, public or learner)

| Method | Path | Auth | Tag | Purpose |
|--------|------|------|-----|---------|
| GET | /goals | - | C | Exam goals for onboarding |
| GET | /subjects | - | C | Subjects with units (+ per-user mastery when signed in) |
| GET | /subjects/:id | - | C | Subject detail |
| GET | /subjects/:id/questions | U | C | Questions for a subject quiz |
| GET | /chapters | - | C | Learning path |
| GET | /chapters/:id | - | C | Chapter with lessons |
| GET | /questions?ids= | U | C | Questions by ids (quiz, review, mock) |
| GET | /passages/:id | U | C | Passage for CLAT-style questions |
| GET | /flashcards | - | C | Flashcards (filter by subject) |
| GET | /old-new | - | C | IPC→BNS, CrPC→BNSS, Evidence→BSA mappings |
| GET | /tips | - | C | Daily tips list |
| GET | /tips/:id | - | C | Tip detail |
| GET | /laws | - | C | Acts |
| GET | /laws/:actId | - | C | Act with sections |
| GET | /laws/:actId/sections/:id | - | C | Section detail |
| GET | /judgments | - | C | Judgments |
| GET | /judgments/:id | - | C | Judgment detail |
| GET | /judgments/today | - | C | Judgment of the day |
| GET | /feed | - | C | High Court, Supreme Court, news, articles, bills (filter: kind, court, q) |
| GET | /feed/:id | - | C | Article / update detail |
| GET | /rights-packs | - | C | Rights packs (EN+HI) |
| GET | /rights-packs/:id | - | C | Pack with Q&A items |
| GET | /case-stories | - | C | Case stories |
| GET | /maxims | - | C | Legal maxims |
| GET | /practice-sets?exam=clat\|aibe | - | C | CLAT / AIBE practice sets |
| GET | /search?q= | - | A | Cross-content search (laws, judgments, feed, questions) |
| GET | /legal/:doc | - | A | Terms, privacy, help, about **[Q CMS or static]** |

### 2.4 Quiz and progress

| Method | Path | Auth | Tag | Purpose |
|--------|------|------|-----|---------|
| GET | /home | U | C | Aggregate: today's progress, streak, goal state, daily quiz, chest state |
| GET | /quizzes/daily | U | C | Today's daily quiz question set |
| POST | /quiz-attempts | U | C | Start a quiz (kind, subject/lesson/set) and enforce free daily limit |
| POST | /quiz-attempts/:id/answers | U | C/Q | Submit one answer (needed if scoring is server-only) |
| POST | /quiz-attempts/:id/finish | U | C | Finish: server computes XP, coins, streak, lesson completion, mistakes |
| GET | /me/progress | U | C | Lesson completion, mastery, daily counters |
| POST | /me/chest/open | U | C | Open reward chest (+coins) |
| GET | /me/mistakes | U | C | Mistake notebook (filter by status) |
| PATCH | /me/mistakes/:questionId | U | C | Set status: needsWork, checking, fixed |
| DELETE | /me/mistakes/:questionId | U | C | Remove entry |
| POST | /questions/:id/reports | U | C | Report a problem (5 reasons) |

### 2.5 Library and notifications

| Method | Path | Auth | Tag | Purpose |
|--------|------|------|-----|---------|
| GET | /me/saved?type= | U | C | Saved questions, laws, feed items, judgments, tips |
| PUT | /me/saved/:type/:id | U | C | Save |
| DELETE | /me/saved/:type/:id | U | C | Unsave |
| GET | /me/read | U | C | Read state |
| PUT | /me/read/:type/:id | U | C | Mark read |
| DELETE | /me/read/:type/:id | U | C | Mark unread |
| GET | /me/notifications | U | C | Inbox |
| POST | /me/notifications/:id/read | U | C | Mark one read |
| POST | /me/notifications/read-all | U | C | Mark all read |

### 2.6 Mock exams

| Method | Path | Auth | Tag | Purpose |
|--------|------|------|-----|---------|
| GET | /mock-exams | U | C | Dashboard list (kind, duration, sections, Pro lock, participants) |
| GET | /mock-exams/:id | U | C | Instructions + structure |
| POST | /mock-exams/:id/attempts | U | C | Start (Pro/free gate) |
| PUT | /mock-attempts/:id | U | C/A | Autosave answers and marked set |
| POST | /mock-attempts/:id/submit | U | C | Submit, score (negative marking), rank, percentile, section analysis |
| GET | /mock-attempts/:id | U | C | Result |
| GET | /mock-attempts/:id/review | U | C | Answer review |
| GET | /me/mock-attempts | U | C | History |

### 2.7 Arena, achievements

| Method | Path | Auth | Tag | Purpose |
|--------|------|------|-----|---------|
| GET | /league/current | U | C | My league, weekly table, promotion/demotion zones |
| GET | /league/tiers | - | C | Tier ladder |
| POST | /league/stay-order | U | C | Use a stay order |
| POST | /battles/match | U | C/Q | Find opponent for a topic |
| POST | /battles/:id/answers | U | Q | Submit round answer |
| POST | /battles/:id/finish | U | C/Q | Result, XP, coins |
| GET | /me/battles | U | A | Battle history |
| GET | /me/achievements | U | C | Achievements with progress |
| GET | /me/case-cards | U | C | Case card collection |

### 2.8 Pro and AI

| Method | Path | Auth | Tag | Purpose |
|--------|------|------|-----|---------|
| GET | /pro/plans | - | C/Q | Plans and prices |
| POST | /pro/subscribe | U | Q | Start trial / purchase |
| POST | /pro/restore | U | C/Q | Restore purchase |
| GET | /me/subscription | U | A | Pro status |
| POST | /chat/messages | U | C/Q | Ask Senior: answer + sources + follow-ups |
| GET | /chat/conversations | U | A | Chat history |

### 2.9 CMS / admin (all [A]; the Flutter UI has no admin screens)

CRUD + publish workflow under `/admin/*` for: goals, subjects, units, chapters, lessons, questions (with bulk import), passages, flashcards, old-new, tips, law acts and sections, judgments, feed items, rights packs, case stories, maxims, achievements, case cards, mock exams, practice sets, notifications / broadcasts, legal pages, content reports, users and staff. Exact shape depends on the CMS developer's requirements **[Q]**.

## 3. Conventions (proposed)

Envelope `{success, data, meta?}` / `{success:false, error:{code,message,details?}}` is already implemented. Bearer-token auth, ISO-8601 timestamps and `page`/`limit` pagination are proposed.

## 4. Implemented endpoint details

### GET /health
- **Purpose:** Liveness check. Reports service status and PostgreSQL connectivity. Always returns 200 while the process is running; the database state is reported in `data.database`.
- **Authentication:** None
- **Request headers:** None required (`Origin` is checked against the CORS allow-list if sent)
- **Parameters:** None
- **Request body:** None
- **Success response:** `200 OK`

| Field | Type | Description |
|-------|------|-------------|
| data.status | string | Always `ok` |
| data.service | string | Service name |
| data.version | string | Backend version from package.json |
| data.uptime | integer | Process uptime in seconds |
| data.timestamp | string (ISO 8601) | Server time |
| data.database | string | `not_configured`, `up` or `down` |

- **Error responses:**
  - `403 CORS_FORBIDDEN` – Origin not allowed
  - `500 INTERNAL_ERROR` – Unexpected error
- **Example request:**
```bash
curl http://localhost:5000/api/v1/health
```
- **Example response:**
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
