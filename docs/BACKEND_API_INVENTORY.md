# Nyaya Kural backend: API inventory and audit

Status: **audit only**. No application code, database table, migration, `.env` file or existing API was changed to produce
this report. Date of audit: 2026-12-14. Branch `feature/nyaya-kural-backend`.

How it was made:

- Routes were read from `backend/src/routes/*.js` and the mounts in `routes/index.js`. Validators, middleware, controllers,
  services, repositories and migrations were read from source.
- Response structures were **observed**, not guessed: the real app was started on a throw-away in-memory PostgreSQL
  (`scripts/isolated-dev-server.js`, port 5056, now stopped) and every endpoint was called with an admin and learner
  token. The shapes below come from those replies. No shared or production database was contacted.
- Client usage was found by searching `cms-web/src/api.ts` and the Flutter `lib/data/remote` and `lib/state` code for
  endpoint strings. This is a static scan: a call built in an unusual way could be missed.

## 1. Summary

| Item | Count |
|---|---|
| Registered endpoints | **109** (route files: 11 + 1 in `routes/index.js`) |
| Used by the Flutter learner app | 39 |
| Used by the React CMS | 8 (3 of them are shared with Flutter: login, refresh, logout) |
| Used by neither client today | 65 (see section 10) |
| In `docs/openapi.yaml` | 89 operations. **20 are missing**: all 10 `/auth/*` and all 10 CMS/admin endpoints |
| Endpoints with at least one automated test | 109 (depth varies; see section 13) |
| File upload or download endpoints | **0** |

Base URL: `http://localhost:5000/api/v1`.

## 2. Conventions

- **Success:** `{ "success": true, "data": ..., "meta"?: ... }`. **Error:** `{ "success": false, "error": { "code", "message", "details"? } }`.
- **Validation:** every route with input uses `zod` (`validate({params, query, body})`). Bodies are `.strict()`: unknown
  fields are rejected, never stored. Failure is `400 VALIDATION_ERROR` with a `details` list.
- **Authentication:** `Authorization: Bearer <access token>`. Access tokens are HS256 JWTs (15 min) issued by `/auth/*`.
  Legacy Supabase tokens are still accepted while `AUTH_ALLOW_SUPABASE` is not `false`.
- **Authorization:** the admin role is read from the database (`auth_accounts.role`, plus a legacy `public.admins`
  table) on every admin request. It is never read from a token claim.
- **Account state:** deactivated accounts get `403 ACCOUNT_DEACTIVATED` except `/me/account` and `/me/reactivate`; deleted accounts get `403 ACCOUNT_DELETED`.
- **Pagination styles (two, inconsistent):**
  - Learner and public lists: `page` (default 1) and `limit` (default 20, max 100). `meta` is `{page, limit, total, totalPages}`.
  - Admin lists: `limit` and `offset` (learners: default 200, max 500; history: default 50, max 200). `meta` is `{total, limit, offset}`.
- **CORS:** allow-list from `CORS_ORIGINS`. Requests with no `Origin` are allowed. A disallowed browser origin gets `403 CORS_FORBIDDEN`.
- **Rate limiting:** only on `/auth/*` routes (per client IP, and per e-mail for login and forgot-password; change-password and upgrade have their own limits). In memory, per process.
- **Body size:** `express.json({limit: '1mb'})`.

Client column legend: **F** = Flutter learner app, **R** = React CMS, **-** = neither.

## 3. Endpoint inventory

"Snapshot" means the in-memory content snapshot: the `cms_content` JSON document plus the bundled `builtin.json`
(content the CMS cannot edit). No SQL is run per request for those endpoints.

### 3.1 Health and public content (no authentication)

| Method | Path | Handler → service | Data source | Query/params (validated) | Response `data` | Client |
|---|---|---|---|---|---|---|
| GET | `/health` | `getHealth` → health.service | `select 1` | none | `{status, service, version, uptime, timestamp, database}` | - |
| GET | `/laws` | `listActs` → laws.service | snapshot | `kind` (Act, Constitution) | `[{id, code, title, subtitle, year, replaces, kind, sectionCount}]` | - |
| GET | `/laws/:actId` | `getAct` | snapshot | `actId` | act + `parts[]` | - |
| GET | `/laws/:actId/sections` | `listSections` | snapshot | `page, limit (50), part, q` | `[{id, number, title, plain, part, oldRef, keywords}]` + meta | - |
| GET | `/laws/:actId/sections/:sectionId` | `getSection` | snapshot | ids | full section with `text, example` | - |
| GET | `/search` | `search` → search.service | snapshot | `q (2-100), types (laws,judgments,feed,tips), limit (1-20, default 5)` | `{laws[], judgments[], feed[], tips[]}` | - |
| GET | `/goals` | `listGoals` → learning.service | `builtin.json` | none | `[{id, code, title, subtitle}]` | - |
| GET | `/subjects` | `listSubjects` | `builtin.json` | `goal` | `[{id, code, title, subtitle, examRelevance, units, totalQuestions}]` | - |
| GET | `/subjects/:id` | `getSubject` | `builtin.json` | `id` | one subject | - |
| GET | `/chapters` | `listChapters` | `builtin.json` | `subjectId` | `[{id, subjectId, title, part, lessonCount}]` | - |
| GET | `/chapters/:id` | `getChapter` | `builtin.json` | `id` | chapter + `lessons[]` | - |
| GET | `/lessons/:id` | `getLesson` | `builtin.json` | `id` | lesson (404 for unknown id) | - |
| GET | `/flashcards` | `listFlashcards` | snapshot | `page, limit, subjectId, q` | `[{id, front, back, subjectId, ref}]` + meta | - |
| GET | `/old-new` | `listOldNew` | snapshot | `page, limit, regime (ipc,crpc,evidence), q` | `[{oldRef, newRef, topic, change}]` + meta | - |
| GET | `/tips` | `listTips` | snapshot | `page, limit, category, q, sort (title), order` | `[{id, title, body, ref, category, date, example}]` + meta | - |
| GET | `/tips/:id` | `getTip` | snapshot | `id` | one tip | - |
| GET | `/feed` | `listFeed` → discover.service | snapshot | `page, limit, kind, court, tag, q, sort (date,title), order` | `[{id, kind, title, summary, date, readMin, source, court, tags}]` + meta | - |
| GET | `/feed/:id` | `getFeedItem` | snapshot | `id` | item + `body[], takeaway` | - |
| GET | `/judgments` | `listJudgments` | snapshot | `page, limit, court, q, sort, order` | `[{id, title, court, date, bench, citation, summary, outcome, readSeconds, quizQs}]` + meta | - |
| GET | `/judgments/today` | `getJudgmentOfTheDay` | snapshot | none | judgment + `facts, issue, held, whyItMatters, questionIds` | - |
| GET | `/judgments/:id` | `getJudgment` | snapshot | `id` | same | - |
| GET | `/rights-packs` | `listRightsPacks` | `builtin.json` | none | `[{id, title{en,hi}, subtitle, icon, itemCount}]` | - |
| GET | `/rights-packs/:id` | `getRightsPack` | `builtin.json` | `id` | pack + `items[]` | - |
| GET | `/case-stories` | `listCaseStories` | `builtin.json` | none | `[{id, year, cards, title, author, colorIndex, judgmentId}]` | - |
| GET | `/maxims` | `listMaxims` | `builtin.json` | none | `[{latin, quote, meaning}]` | - |
| GET | `/achievements` | `achievementCatalogue` (`routes/index.js`) | `builtin.json` | none | `[{id, title, hint, icon, target, asset, tracked}]` | - |
| GET | `/cms/content` | `published` → cms.service `getPublishedPublic` | `cms_content` | none | `{version, updatedAt, data}` with answer fields removed | **F** |
| GET | `/exams` | `list` → exam.service | snapshot | `page, limit, kind, category, difficulty, availability, available, q, sort, order` | `[{id, kind, title, ..., questionCount, maxMarks, sections, available}]` + meta | - |
| GET | `/exams/kinds` | `kinds` | snapshot | none | `[{kind, exams, available, categories}]` | - |
| GET | `/exams/:id` | `get` | snapshot | `id` | exam detail | - |

Note: the content endpoints never return correct answers. Answers are only revealed one question at a time by the quiz,
exam and battle APIs, after the learner has answered.

### 3.2 Authentication (public, rate limited unless noted)

Tables: `auth_accounts`, `auth_refresh_tokens`, `auth_password_resets`, and on registration `user_profiles`, `user_settings`, `user_stats`.

| Method | Path | Handler → service | Body (validated, strict) | Response `data` | Notes | Client |
|---|---|---|---|---|---|---|
| POST | `/auth/register` | `register` → auth.service | `email, password (policy), name? (2-60), device?` | `{user:{id,email,role,isAnonymous}, accessToken, refreshToken, tokenType, expiresIn, refreshExpiresIn}` (201) | creates account, profile, settings, stats | F |
| POST | `/auth/login` | `login` | `email, password, device?` | same as register (200) | lockout after repeated failures | F, R |
| POST | `/auth/guest` | `guest` | `device?` | same (201), `isAnonymous: true` | anonymous account | F |
| POST | `/auth/refresh` | `refresh` | `refreshToken, device?` | same | rotating refresh tokens; reuse of a spent token is rejected | F, R |
| POST | `/auth/logout` | `logout` | `refreshToken` | `{loggedOut}` | revokes that session family | F, R |
| POST | `/auth/forgot-password` | `forgotPassword` | `email` | generic message | returns 503 `EMAIL_NOT_CONFIGURED` until SMTP is set up | F |
| POST | `/auth/reset-password` | `resetPassword` | `token, newPassword` | tokens | | F |
| POST | `/auth/logout-all` | `logoutAll` | none | `{loggedOut}` | **user token required** | - |
| POST | `/auth/change-password` | `changePassword` | `currentPassword, newPassword, device?` | new tokens | **user token required** | - |
| POST | `/auth/upgrade` | `upgrade` | `email, password, device?` | tokens | guest to full account; **user token required** | F |

### 3.3 Learner profile, library and progress (user token required)

Tables: `user_profiles`, `user_settings`, `user_stats`, `saved_items`, `read_items`, `streak_days`, `user_achievements`, `reward_transactions`.

| Method | Path | Handler → service | Request | Response `data` | Client |
|---|---|---|---|---|---|
| GET | `/me/account` | `getAccount` → profile.service | none (works for deactivated accounts) | `{id, status, isAnonymous, roles[], joined, isPro}` | R |
| POST | `/me/reactivate` | `reactivate` | none (works for deactivated accounts) | account view | - |
| GET | `/me` | `getMe` | none | profile + totals (`lifetimeXp, coins, streak, bestStreak, rewardsEnabled, battlesWon, battlesLost, leagueIndex ...`) | F |
| PATCH | `/me` | `updateMe` | any of `name, handle, city, college, bio, goalId, email, phone, avatarUrl (https URL or null)`; at least one; strict | profile view | F |
| DELETE | `/me` | `deleteAccount` | `{confirm: "DELETE"}` | `{status}` | - |
| POST | `/me/deactivate` | `deactivate` | none | `{status}` | - |
| GET | `/me/settings` | `getSettings` → settings.service | none | 16 settings fields | F |
| PATCH | `/me/settings` | `updateSettings` | any of `themeMode, lang, sound, haptics, ... dailyGoalMin, examDays, explanation, goalId`; strict | settings | F |
| GET | `/me/library` | `libraryState` → library.service | none | `{saved:[keys], read:[keys]}` | F |
| GET | `/me/saved` | `listSaved` | `page, limit, type` | `[{type, id, key, title, at}]` + meta | - |
| PUT | `/me/saved/:type/:id` | `save` | `type` in question, law, feed, judgment, tip | `{key, saved}` | F |
| DELETE | `/me/saved/:type/:id` | `unsave` | same | `{key, saved, removed}` | F |
| GET | `/me/read` | `listRead` | `page, limit, type` | list + meta | - |
| POST | `/me/read/bulk` | `markReadBulk` | `{items:[{type,id}] (1-100)}` | `{read[], unlockedAchievements[]}` | F |
| PUT | `/me/read/:type/:id` | `markRead` | path | `{read[], unlockedAchievements[]}` | F |
| DELETE | `/me/read/:type/:id` | `markUnread` | path | `{key, read, removed}` | F |
| GET | `/me/quiz-sessions` | `history` → quiz.service | `page, limit, status, kind` | list + meta | - |
| GET | `/me/quiz-stats` | `stats` | none | totals, accuracy, streak, `freeUsage`, `rewardsEnabled` | - |
| GET | `/me/rewards` | `rewards` | `page, limit, kind (xp, coins)` | ledger rows + meta | - |
| GET | `/me/streak` | `getStreak` → streak.service | none | `{current, longest, lastActivityDate, recentDays[], milestones[]}` | - |
| GET | `/me/achievements` | `myAchievements` → achievement.service | none | catalogue + `progress, earned, unlockedAt` | F |

### 3.4 Quizzes and exams (user token required)

Tables: `quiz_sessions`, `quiz_session_answers`, `exam_attempts`, `exam_attempt_answers`, plus `reward_transactions`, `user_stats`, `streak_days`, `user_achievements` when rewards apply.

| Method | Path | Request | Response `data` | Client |
|---|---|---|---|---|
| GET | `/quizzes/daily` | none | `{id, title, chip, minutes, xp, date, questionCount, completedToday}` | - |
| POST | `/quiz-sessions` | `{kind: daily}` or `{kind: lesson, lessonId}` or `{kind: subject, subjectId, count?, questionIds?}` or `{kind: judgment, judgmentId}` | session `{id, kind, refId, status, total, answered, startedAt, expiresAt}` (201) | F |
| GET | `/quiz-sessions/:id` | uuid | session | - |
| GET | `/quiz-sessions/:id/questions` | uuid | `{session, questions[]}` without answers | - |
| POST | `/quiz-sessions/:id/answers` | `{questionId, chosenIndex 0-9}` | `{questionId, chosenIndex, correct, correctIndex, explanation, refs, memoryTrick}` | F |
| POST | `/quiz-sessions/:id/complete` | none | result with `score, accuracy, rewards{...}` | F |
| GET | `/quiz-sessions/:id/result` | none | same result | - |
| POST | `/exams/:id/attempts` | none | attempt (201) with `expiresAt, remainingSeconds, rules, counts, sections` | F |
| GET | `/exam-attempts/:id` | uuid | attempt | - |
| GET | `/exam-attempts/:id/questions` | uuid | `{attempt, sections, questions[]}` without answers | - |
| GET | `/exam-attempts/:id/questions/:questionId` | ids | one question with the learner's current choice | - |
| PUT | `/exam-attempts/:id/answers/:questionId` | `{chosenIndex? (null clears), markedForReview?}` | `{questionId, chosenIndex, markedForReview, attempt}` | F |
| PUT | `/exam-attempts/:id/answers` | `{answers:[...] (1-200, unique ids)}` | `{saved[], attempt}` | F |
| POST | `/exam-attempts/:id/submit` | none | result `{score, maxScore, correct, wrong, skipped, timedOut, ...}` | F |
| GET | `/exam-attempts/:id/result` | `review` (true/false) | result (+ review when requested) | F |
| GET | `/me/exam-attempts` | `page, limit, examId, kind, status, sort, order` | history + meta | F |
| GET | `/me/exam-stats` | `examId, kind` | `{overall, byKind, byExam, sections, timeline}` | - |

### 3.5 Leaderboards, leagues and battles (user token required)

Tables: `league_seasons`, `league_memberships`, `league_season_results`, `reward_transactions`, `user_profiles`, `user_stats`, `battles`, `battle_players`, `battle_answers`.

| Method | Path | Request | Response `data` | Client |
|---|---|---|---|---|
| GET | `/leaderboards/:period` | `period` global, weekly, monthly; `page, limit` | list + meta (period, `me`) | - |
| GET | `/leaderboards/league/:tier` | tier name or 0-5; `page, limit` | list + meta (league, season, `me`) | F |
| GET | `/leagues` | none | `{current, season, rules, leagues[]}` | - |
| GET | `/leagues/seasons` | `page, limit` | finished seasons + meta | - |
| GET | `/leagues/seasons/:id/standings` | uuid; `page, limit, tier` | standings + meta | - |
| GET | `/leagues/:tier` | tier | one league | - |
| GET | `/leagues/:tier/members` | tier; `page, limit` | members + meta | - |
| GET | `/me/league` | none | my league, points, rank, zone, summary | F |
| GET | `/me/league/history` | `page, limit` | finished seasons for me + meta | - |
| POST | `/admin/league/seasons/close-due` | none (**admin only**) | `{currentSeasonId, closedSeasonIds[]}` | - |
| GET | `/battles/topics` | none | `[{id, label}]` | - |
| GET | `/battles` | `page, limit, topic` | open battles + meta | F |
| POST | `/battles` | `{topic: mixed, bns-bnss, constitution, contract; visibility? public, private}` | battle (201) | F |
| GET | `/battles/:id` | uuid | battle state | F |
| POST | `/battles/:id/join` | `{inviteCode?}` | battle | F |
| POST | `/battles/:id/cancel` | none | battle | F |
| GET | `/battles/:id/question` | none | current question (no answer) | F |
| POST | `/battles/:id/answers` | `{questionId, chosenIndex}` | `{round, correct, points, score, correctIndex, explanation, finished, ...}` | F |
| POST | `/battles/:id/complete` | none | 409 `BATTLE_NOT_FINISHED` until all rounds are answered | - |
| GET | `/battles/:id/result` | none | result (409 until completed) | F |
| GET | `/me/battles` | `page, limit, status` | history + meta | - |
| GET | `/me/battle-stats` | none | played, wins, losses, points, rank, league, season | - |

Battles need a non-anonymous account (`403 ACCOUNT_REQUIRED` for guests) unless `arena.allowAnonymous` is set.

### 3.6 CMS administration (admin role required unless noted)

Tables: `cms_content`, `cms_content_history`, `auth_accounts`; learner endpoints also read `user_profiles`, `user_stats`, `saved_items`, `read_items`, `quiz_sessions`, `exam_attempts`.

| Method | Path | Request (validated) | Response `data` | Client |
|---|---|---|---|---|
| GET | `/admin/cms/content` | none | `{version, updatedAt, data}`: full document with answers; `Cache-Control: no-store` | R |
| PUT | `/admin/cms/content` | `{data (object), baseVersion? (int ≥ 1), note? (≤ 500)}`; document checked by `validateContentDocument` (max 5 MB, unique ids, ...) | `{version, changed, warnings[]}`; `409 VERSION_CONFLICT`, `400 INVALID_CONTENT` | R |
| GET | `/admin/cms/content/history` | `limit (≤ 200), offset` | `[{version, updatedBy, updatedByEmail, note, createdAt, sizeBytes, isCurrent}]` + meta | - |
| GET | `/admin/cms/content/history/:version` | integer | one version with `data` | - |
| POST | `/admin/cms/content/restore` | `{version, note?}` | `{version, changed, warnings, restoredFrom}` (a restore becomes a new version) | - |
| GET | `/admin/learners` | `limit (≤ 500), offset, includeGuests, q, status, sort (lastSeen, registered, name, xp)` | list + meta `{total, limit, offset}`; admins are never listed | R |
| GET | `/admin/learners/:id` | uuid | learner + `activity` counts (never credentials) | - |
| PATCH | `/admin/learners/:id/status` | `{status: active or deactivated}` | `{id, status}` | - |
| DELETE | `/admin/learners/:id` | uuid | `{status}` (account is scrubbed and marked deleted) | R |

## 4. Authentication and authorization matrix

| Class | Rule | Endpoints |
|---|---|---|
| Public | no token | `/health`, `/laws*`, `/search`, learning and discover content (24), `/achievements`, `/cms/content`, `/exams`, `/exams/kinds`, `/exams/:id` (30 endpoints in total, including `/health`) |
| Public + rate limit | per IP (and per e-mail for login/forgot) | `/auth/register`, `/login`, `/guest`, `/refresh`, `/logout`, `/forgot-password`, `/reset-password` |
| Signed in, deactivated allowed | valid token, account may be deactivated | `/me/account`, `/me/reactivate` |
| Signed in (learner or guest) | valid token, account active | all other `/me/*`, `/auth/logout-all`, `/change-password`, `/upgrade`, quizzes, exam attempts, leaderboards, leagues, battle reads |
| Signed in, non-guest | account must not be anonymous | creating or joining battles (`ACCOUNT_REQUIRED`) |
| Admin | token + role `admin` read from the database | `/admin/cms/*` (5), `/admin/learners*` (4), `/admin/league/seasons/close-due` (10 in total) |

Ownership: attempts, quiz sessions, battles and saved/read items are scoped to the token's user in the service layer.

## 5. CRUD coverage matrix

C = create, R = read, U = update, D = delete. "whole doc" = only through the whole-document publish.

| Resource | C | R | U | D | Notes |
|---|---|---|---|---|---|
| CMS content document | `PUT /admin/cms/content` (first publish) | `GET` (admin full, public stripped) | `PUT` | none (restore creates a new version) | history is read-only |
| Questions | whole doc | list only inside the document; no `GET /questions` | whole doc | whole doc | no per-item API; answers only via sessions |
| Flashcards | whole doc | `GET /flashcards` (+ in document) | whole doc | whole doc | no `GET /flashcards/:id` |
| Daily tips | whole doc | `GET /tips`, `/tips/:id` | whole doc | whole doc | |
| Old to new law | whole doc | `GET /old-new` | whole doc | whole doc | no ids on items |
| Acts and law sections | whole doc | `GET /laws*` | whole doc | whole doc | |
| Judgments, featured judgment | whole doc | `GET /judgments*` | whole doc | whole doc | |
| Updates (feed) | whole doc | `GET /feed*` | whole doc | whole doc | |
| Exams (definitions) | whole doc | `GET /exams*` | whole doc | whole doc | |
| Daily quizzes | whole doc | `GET /quizzes/daily` (today only) | whole doc | whole doc | |
| Battle opponents, weekly league sample | whole doc | none (stored, not served by any granular API) | whole doc | whole doc | used by the Flutter app from `/cms/content` |
| Goals, subjects, chapters, lessons, rights packs, case stories, maxims, passages, achievement catalogue | **none** | read-only | **none** | **none** | bundled `builtin.json`; **the CMS cannot edit these** |
| Learner accounts | `POST /auth/register`, `/guest` | `GET /me`, `/me/account`, admin list/detail | `PATCH /me`, status, change-password, upgrade | `DELETE /me`, admin delete | |
| Learner settings | auto at register | `GET /me/settings` | `PATCH /me/settings` | none | |
| Saved items | `PUT /me/saved/...` | `GET /me/saved`, `/me/library` | n/a | `DELETE /me/saved/...` | complete |
| Read items | `PUT`, `POST bulk` | `GET /me/read` | n/a | `DELETE /me/read/...` | complete |
| Quiz sessions | `POST /quiz-sessions` | get, questions, result, history | answers, complete | none (expire) | by design |
| Exam attempts | `POST /exams/:id/attempts` | get, questions, result, history, stats | answers, submit | none | by design |
| Battles | `POST /battles`, join | get, question, result, history | answers, complete, cancel | none | by design |
| Leagues and seasons | automatic | read endpoints | automatic; `close-due` (admin) | none | no admin CRUD for league rules |
| Rewards ledger, achievements, streaks | automatic | `GET /me/rewards`, `/me/achievements`, `/me/streak` | automatic | none | append-only ledger by design |
| Refresh tokens, password resets | login, forgot | none | refresh (rotation) | logout, logout-all | no clean-up of expired rows (section 11) |

## 6. File upload and download audit

- **Upload endpoints: none.** No `multer`, no `multipart` handling, no static file serving, no storage code. The only
  file-related text in the backend source is the Supabase user import script (a command-line tool).
- `avatarUrl` on `PATCH /me` accepts only an `https://` URL string (max 500). The backend does not fetch, check, resize
  or store the image, and does not verify that the URL points to an image.
- **Excel import and export** (React CMS bulk upload, blank templates, JSON download) run entirely in the browser
  (`xlsx` library). The backend never sees the file; it only receives the resulting document through `PUT /admin/cms/content`
  and validates that. Row-level rules (duplicate detection, required columns) are therefore enforced only by the browser.
- To meet "uploads are validated and managed by the backend" the following would have to be built (none exists):
  an authenticated upload endpoint, size and MIME/magic-number checks, extension allow-list, safe generated file names,
  storage outside the web root or object storage, virus scanning if user files are accepted, download endpoint with
  authorization, and an upload size limit separate from the 1 MB JSON limit.

## 7. Pagination, filtering, sorting and search support

| Area | Pagination | Filtering | Sorting | Search |
|---|---|---|---|---|
| Laws sections | page/limit | `part` | none | `q` (title, text, keywords) |
| Flashcards | page/limit | `subjectId` | none | `q` |
| Old to new | page/limit | `regime` | none | `q` |
| Tips | page/limit | `category` | `sort=title`, `order` | `q` |
| Feed | page/limit | `kind, court, tag` | `date, title` + `order` | `q` |
| Judgments | page/limit | `court` | `date, title` + `order` | `q` |
| Exams | page/limit | `kind, category, difficulty, availability, available` | 6 fields + `order` | `q` |
| Global search | none (`limit` per type) | `types` | none | `q` (2-100) |
| Learner history lists | page/limit | status/kind/type | exam history only | none |
| Admin learners | limit/offset | `status, includeGuests` | 4 fields | `q` over name, handle, e-mail, city, college, phone |
| CMS history | limit/offset | none | newest first | none |
| `/laws` (acts), `/goals`, `/subjects`, `/chapters`, `/rights-packs`, `/case-stories`, `/maxims`, `/leagues`, `/battles/topics` | **none** (full list) | few | none | none |

Questions, acts, exams and the whole CMS document are not paginated or searchable through the admin API. The CMS loads
the full document each time.

## 8. Database queries, relationships and performance observations

Relationships: learner tables are 1-to-1 or 1-to-many from `user_profiles` (cascade delete); `auth_accounts` owns
`auth_refresh_tokens` and `auth_password_resets` (cascade); battles reference `battle_players` and `battle_answers` with
a composite foreign key; league tables reference `league_seasons`. Content has **no relational tables**: it is one JSONB
document (`cms_content.data`) with one history row per publish (`cms_content_history.data`).

Observations, most important first (none verified under load; the dev database holds almost no data):

1. **Per-request auth cost.** `requireUser` runs a profile query on every authenticated request; admin routes add an
   `auth_accounts.role` query and, if that is not an admin, a second query on the legacy `public.admins` table. That is
   2 to 3 queries before the handler starts. A short-lived cache of profile/role (or putting status in the token) would cut this.
2. **Connection pool equals the role limit.** `DB_POOL_MAX` defaults to 10 and the dev role `<personal login role>` is capped at 10
   connections. One backend plus one pgAdmin session already exhausted it (seen in this project). Set the pool to
   well below the role limit and avoid running two instances against one role.
3. **League and leaderboard windows scan the ledger.** Weekly/monthly points come from `reward_transactions` filtered by
   `created_at` range and `kind = 'xp'`, grouped by user. The only index is `(user_id, created_at desc)`, so a date-range
   query across all users cannot use it. Fine at current size; needs `(kind, created_at)` or a pre-aggregated table as the ledger grows.
4. **Reads that write.** League endpoints lazily close finished seasons (`maintain()` inside `GET /leagues`, `/me/league`).
   Concurrency is handled with row locks and is covered by a test, but a scheduled job would keep GET requests read-only.
5. **No clean-up job.** Nothing deletes expired or revoked rows in `auth_refresh_tokens` or `auth_password_resets` (there is
   an expiry index "for clean-up", but no code that runs it) and there is no scheduler anywhere in the app.
6. **Content endpoints filter, sort and paginate arrays in memory** (`utils/query.js`). Fine for hundreds of items; each
   request is O(n) over the cached snapshot. The snapshot cache (`CONTENT_CACHE_SECONDS`, default 60) is **per process**:
   after a publish only the instance that handled it is invalidated, so a second instance can serve stale content for up to a minute.
7. **History growth.** Every publish stores a full copy of the document (about 127 KB for the bundled content) with no
   retention limit. `GET /admin/cms/content/history` computes `pg_column_size` per row.
8. **Publish cost.** A publish locks the row, stringifies and compares the whole document, and the JSON body limit is 1 MB
   while the validator allows 5 MB. A document between 1 and 5 MB would be rejected with a 413 before validation (verified: a 2 MB body returns status 413 with the misleading code `INTERNAL_ERROR`).
9. **Admin learner list.** `ilike '%q%'` over six columns and `lower(name)` ordering cannot use indexes; the total comes
   from `count(*) over ()`. Acceptable for hundreds of learners; add trigram indexes or a search column later.
10. **Sequential counts.** `GET /admin/learners/:id` runs several `count(*)` queries one after another; they could run in parallel or be one query.
11. **Rate limiting is in memory.** Limits reset on restart and are not shared between instances.
12. **No statement timeout, no request logging or request ids, no response compression.**

Data-model points for the 3NF goal (for the later phase, not changed now):

- Content is entirely denormalized JSON (options, refs, keywords, `questionIds` arrays, nested sections).
- `user_profiles.email` duplicates `auth_accounts.email` (the admin list uses `account_email || email`).
- `user_stats` stores totals that are derived from `reward_transactions` and quiz/exam rows. This is deliberate, and `npm run check:integrity` verifies it, but it is denormalization.
- Legacy Supabase artifacts: `public.admins` is still consulted for admin rights; migration 004 adds a foreign key to `auth.users` only when that schema exists (it does not on plain PostgreSQL).

## 9. Security observations found while auditing

- **Access tokens are not revoked on logout.** Observed on the throw-away server: after `POST /auth/logout-all` and a
  password change, `GET /me` with the old access token still returned 200. Only refresh tokens are revoked, so a stolen
  access token stays valid until it expires (15 minutes).
- **Legacy paths are still active by default:** Supabase tokens (`AUTH_ALLOW_SUPABASE` unless set to `false`), the
  `public.admins` fallback for admin rights, and `CONTENT_SOURCE=supabase`. They should be removed at cutover.
- **Error codes:** a body-too-large error (413) is reported with `code: INTERNAL_ERROR`.
- **`/me/*` unknown paths** return 401 (not 404) without a token because the `/me` router guards everything under it.
- CORS allow-list is correct for browsers; non-browser clients are always allowed (by design).

## 10. API usage mapping

### React CMS (8 endpoints)

`POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /me/account` (admin check), `GET /admin/cms/content`,
`PUT /admin/cms/content`, `GET /admin/learners?limit=500`, `DELETE /admin/learners/:id`.

### Flutter learner app (39 endpoints)

- Auth (8): register, login, guest, refresh, logout, upgrade, forgot-password, reset-password.
- Content (1): `GET /cms/content` (the app reads the one document, not the granular content endpoints).
- Profile and library (10): `GET/PATCH /me`, `GET/PATCH /me/settings`, `GET /me/library`, `PUT/DELETE /me/saved/:type/:id`, `PUT/DELETE /me/read/:type/:id`, `POST /me/read/bulk` (counted once each).
- Quiz (3): create session, answers, complete.
- Exams (6): start attempt, save answer (single and bulk), submit, result, `GET /me/exam-attempts`.
- Arena (11): `GET /me/league`, `GET /leaderboards/league/:tier`, `GET /me/achievements`, and battles list, create, get, join, cancel, question, answers, result.

### Implemented but used by neither client today (65)

Including `/health` (operational). The groups: all 24 granular public content endpoints and `/search`; `/achievements`
catalogue; `/exams`, `/exams/kinds`, `/exams/:id`; quiz GET endpoints and `/quizzes/daily`; exam attempt GET endpoints and
`/me/exam-stats`; `/leaderboards/:period`, `/leagues*`; `/me/league/history`, `/me/battles`, `/me/battle-stats`,
`/battles/topics`, `/battles/:id/complete`; `/me/saved`, `/me/read`, `/me/quiz-*`, `/me/rewards`, `/me/streak`;
`/me/deactivate`, `/me/reactivate`, `DELETE /me`, `/auth/change-password`, `/auth/logout-all`; admin history, restore,
learner detail and status, `close-due`. These are not dead code (tests cover them) but are not yet exercised by the apps.

### Duplicate, overlapping or conflicting

- `/leaderboards/league/:tier` and `/leagues/:tier/members` return similar member lists. `/leaderboards/weekly` and the current league season also overlap.
- `/achievements` (public catalogue) and `/me/achievements` (catalogue + progress) overlap by design.
- The granular content endpoints duplicate what `GET /cms/content` already delivers; Flutter uses only the latter.
- `/me/exam-attempts`, `/me/exam-stats`, `/me/league`, `/me/battles` and `/me/battle-stats` live in the exam and arena routers, not `me.routes.js`, and rely on route order (`/me` router falls through). It works but is easy to break.
- Two pagination styles (section 2).

### Deprecated or legacy

Supabase token verification, `CONTENT_SOURCE=supabase` (`supabase-content.repository.js`), the `public.admins` fallback, and
`scripts/import-supabase-users.js` (one-off). The Flutter CMS (`lib/cms`, `main_cms.dart`) still exists but the React CMS replaces it.

## 11. Missing API list

Needed to reach "all CRUD backend-controlled, 3NF, optimized":

1. Per-resource admin CRUD with pagination, filtering, sorting and search: questions, flashcards, tips, old-new rows, acts,
   law sections, judgments, feed items, exams (and exam question lists), daily quizzes, opponents, sample league entries.
2. Admin CRUD for content the CMS cannot edit today: goals, subjects, chapters, lessons, rights packs, case stories, maxims, passages, achievement definitions.
3. Admin read of single items (`GET /flashcards/:id`, `/questions/:id`, `/exams/:id` with questions).
4. Server-side bulk import (upload, validate, dry run with duplicate report, commit) and export (CSV/XLSX/JSON download).
5. Upload and download API for images and files, with validation (section 6).
6. Admin dashboard counts endpoint and content statistics.
7. CMS UI for existing APIs: history list, restore, learner detail and status.
8. Admin management of admin users (create, promote, revoke); today an admin is made by editing `auth_accounts.role` in SQL.
9. Admin audit log read API (events are logged to the console only).
10. Scheduled maintenance: close league seasons, purge expired tokens and old history.
11. Token revocation for access tokens (or short TTL plus a session check) and an "active sessions" API.
12. Admin controls for league rules, reward amounts and `REWARDS_ENABLED` (environment variables only today).

## 12. Documentation and testing gaps

Documentation:

- `docs/openapi.yaml` lacks **20 of 109 operations**: all `/auth/*` and all `/cms` and `/admin/*` endpoints.
- `docs/NYAYA_KURAL_API_DOCUMENTATION.md` mentions every route (checked by pattern) but is prose and can drift from code.
- No machine-readable error catalogue; no examples in `openapi.yaml` for the new CMS and admin endpoints.
- Several older docs still describe Supabase.

Testing:

- All 109 endpoints are touched by at least one of the 29 test files (355 tests, all passing on 2026-12-14). Depth is uneven.
- The 24 public content endpoints are tested for shape and filters in `content.test.js`, but not under load or with large data.
- No tests for: access-token revocation after logout, the expired-token clean-up (it does not exist), multi-instance cache
  staleness, request-size rejection for 1 to 5 MB documents, concurrent publishes from different processes, CORS for `Origin` mismatch on non-preflight requests across all routes.
- No performance or load tests and no query-plan checks. Tests use an in-memory PostgreSQL engine, not the real server.
- No automated contract test that compares `openapi.yaml` with the registered routes.

## 13. Recommended Bruno/Postman test plan

Create one collection `Nyaya Kural API` with environments `local-isolated` (`http://127.0.0.1:5055/api/v1`, started with
`node scripts/isolated-dev-server.js`) and `dev` (shared dev database; read-only requests only until approved).
Variables: `baseUrl`, `adminEmail`, `adminPassword`, `learnerEmail`, `learnerPassword`, `adminToken`, `adminRefresh`,
`learnerToken`, `learnerRefresh`, `sessionId`, `attemptId`, `battleId`, `contentVersion`, `questionId`, `learnerId`.

Folders, in run order (each request has a status assertion and a body assertion; scripts store tokens and ids):

1. **Health and public content:** `/health`; every public GET in section 3.1 (200, `success: true`, array/object shape, `meta.total` on lists); unknown ids give 404 `NOT_FOUND`; invalid query values give 400 `VALIDATION_ERROR`; confirm no field named `answer`, `explanation` in `/cms/content` questions.
2. **Auth:** register (201), duplicate register (409), login ok / wrong password (401) / 6th wrong attempt (lockout), guest (201), refresh (200; replay of the old token gives 401), logout, logout-all, change-password, upgrade, forgot-password (503 until SMTP exists), reset-password with a bad token.
3. **Authorization:** every route in sections 3.3 to 3.6 without a token (401), with a learner token on admin routes (403), with a guest token on battles (403), with a deactivated account.
4. **Learner:** profile get/patch (including an unknown field rejected), settings, saved and read add/list/remove, library, streak, achievements.
5. **Quiz:** daily, start, questions (no answers), answer (reveals `correctIndex`), complete (rewards `enabled: false` unless on), result, history, stats.
6. **Exams:** list with filters, start attempt, save answers (single and bulk), `GET questions`, submit, result with `review=true`, history, stats; second start while one is running.
7. **Arena:** battle topics, create, list, join with a second learner, question, answers, result; cancel; leagues, leaderboards, `/me/league`; admin `close-due`.
8. **CMS admin:** `GET /admin/cms/content`, `PUT` with `baseVersion` (200), `PUT` with a stale `baseVersion` (409), `PUT` invalid (400), history list and version, restore, public `/cms/content` shows the change without answers, learners list/detail/status/delete.
9. **CORS:** `OPTIONS` preflight with `Origin: http://localhost:8100` for login, `PUT /admin/cms/content` and `DELETE /admin/learners/x` (204 with `Access-Control-Allow-Origin`); an unlisted origin gets no header.
10. **Negative and limits:** body larger than 1 MB (413), malformed JSON (400 `INVALID_JSON`), pagination bounds (`limit=101` gives 400).

Run the whole collection with the Bruno or Postman runner against the isolated server first. The Node check script used
for the earlier 28-step verification is a ready model for the assertions.

## 14. Suggested order of work (for your approval)

1. Fix the documentation gaps first: add the 20 missing operations to `openapi.yaml` and add a route-versus-openapi test.
2. Quick safety fixes with no schema change: revoke access tokens on logout (or shorten the TTL), set `DB_POOL_MAX` below the role limit, correct the 413 error code, schedule token clean-up.
3. Build the Bruno/Postman collection above.
4. Per-item admin CRUD on top of the existing JSON document (no schema change), then CMS screens for history, restore and learner detail.
5. Normalisation (3NF) design with migrations drafted for review, then backfill and cut-over behind a switch, as in `docs/REACT_CMS_API_MAPPING.md` section 7.
6. Upload API only when the product needs file uploads.
