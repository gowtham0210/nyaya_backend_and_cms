# React CMS: Supabase audit and backend API mapping

Status: **integrated and verified on an isolated in-memory PostgreSQL** (see section 9). `cms-web/src/api.ts` now calls
only the Express backend; Supabase has been removed from the React CMS (section 1 describes what it used to depend on).
Not yet exercised against the shared dev database. No database change has been made or applied.

Architecture target: React CMS (`cms-web`) to Express backend (`backend`) to PostgreSQL (`nyaya_v3`). Supabase is not used.

## 1. Supabase dependencies that were in `cms-web` (all removed)

All of them are in four files. The rest of the screens only use the interface of `src/api.ts`.

| Where | Dependency |
|---|---|
| `src/api.ts` lines 2-3 | Hard-coded Supabase project URL and a publishable key as defaults. Env vars `VITE_SUPABASE_URL`, `VITE_SUPABASE_KEY`. |
| `src/api.ts` auth | `POST {SB_URL}/auth/v1/token?grant_type=password` and `grant_type=refresh_token`, `POST /auth/v1/logout`. Session kept in `localStorage` under `sb_session_v1`. |
| `src/api.ts` data | PostgREST calls under `/rest/v1/` for 13 tables: `questions`, `flashcards`, `tips`, `old_new_law`, `acts`, `law_sections`, `daily_quizzes`, `judgments`, `feed_items`, `exams`, `opponents`, `league_players`, `app_settings`. GET with pagination, POST upsert (`Prefer: resolution=merge-duplicates`), DELETE with filters. |
| `src/api.ts` admin | `isAdmin()` reads the `admins` table. Learners are read and deleted through the `learners` table. Authorization depends on Supabase RLS. |
| `src/App.tsx` lines 50, 116, 117 | UI text "Saved to Supabase", "Cannot reach Supabase", "Open the Flutter CMS once ... to seed". |
| `src/sections/Misc.tsx` lines 24, 106, 113 | UI text mentioning Supabase. |
| `README.md` | Describes `supabase/schema.sql` and the `admins` table. |

Not used: Supabase Storage, Realtime, Edge Functions. There is no file upload to a server: Excel files are read and
written in the browser (`xlsx` library, `src/bulk.ts`, `src/BulkDialog.tsx`, `src/ui.tsx` `download()`).

`supabase/schema.sql` exists only on `origin/main` and was not brought in.

## 2. How the React CMS works today

1. `fetchDoc()` reads the 13 tables and builds one document object (same shape as our stored JSON document).
2. Screens edit that object in memory (`store.tsx`, `update()`), then `pushDoc()` saves after 500 ms.
3. `pushDoc()` compares per table, upserts changed tables and deletes rows that disappeared.

This is the same "one document" model our backend uses (`cms_content.data`), so the connection can be made without
changing any screen.

## 3. Mapping: React feature to Express backend

All backend routes are under `/api/v1`. Admin routes need `Authorization: Bearer <access token>` and the database role
`admin` (the role is read from `auth_accounts`, never from the token).

| React feature (function) | Today (Supabase) | Backend endpoint | Method | Auth | Status |
|---|---|---|---|---|---|
| Sign in (`auth.signIn`) | `/auth/v1/token` | `/auth/login` body `{email, password}`. Reply: `accessToken`, `refreshToken`, `expiresIn`, `user`. | POST | none (rate limited) | Exists |
| Keep session (`token()`) | refresh grant | `/auth/refresh` body `{refreshToken}`. Refresh tokens rotate. | POST | none | Exists |
| Sign out | `/auth/v1/logout` | `/auth/logout` body `{refreshToken}` | POST | none | Exists |
| Admin check (`isAdmin`) | `admins` table | `/me/account`: `data.roles` contains `admin` only if the database role says so. | GET | user | Exists |
| Dashboard | counts from the loaded document | none needed | - | - | No API |
| Load all content (`fetchDoc`) | 13 table reads | `/admin/cms/content`. Reply: `{version, updatedAt, data}`; `data` is null before the first publish. Includes answers; `Cache-Control: no-store`. | GET | admin | Exists |
| Save any edit: questions, flashcards, daily tips, old/new law, acts, law sections, daily quizzes, judgments, updates (feed), exams, battle opponents, weekly league, featured judgment, starter profile (`pushDoc`) | per-table upsert/delete | `/admin/cms/content` body `{data, baseVersion?, note?}`. Validates the document (400 `INVALID_CONTENT` with details), 409 `VERSION_CONFLICT` if stale, writes history. | PUT | admin | Exists (whole document) |
| Version history, restore | none | `/admin/cms/content/history`, `/history/:version`, `/restore` | GET, POST | admin | Exists, no React UI yet |
| Excel templates, import, export, duplicate detection | browser only (`xlsx`) | none. The result is merged into the document and saved with the PUT above. | - | - | Works client-side |
| Data export (JSON) | browser only | none | - | - | Works client-side |
| Learners list (`fetchUsers`) | `learners` table | `/admin/learners?limit&offset&q&status&sort&includeGuests` (paginated, filtered) | GET | admin | Exists |
| Learner detail | none | `/admin/learners/:id` | GET | admin | Exists, no React UI yet |
| Deactivate/reactivate learner | none | `/admin/learners/:id/status` | PATCH | admin | Exists, no React UI yet |
| Delete learner (`deleteUser`) | `learners` DELETE | `/admin/learners/:id` | DELETE | admin | Exists |
| File uploads | none | none | - | - | Not needed today |

Field compatibility for learners: backend returns `id, name, handle, email, phone, city, college, bio, goalId, isPro,
status, lifetimeXp, coins, streak, bestStreak, questionsAnswered, accuracy (0-100), registeredAt, lastSeen`. The React
learner list uses `name, handle, city, lifetimeXp, lastSeen, registeredAt`, which are all present.

## 4. Changes made in `cms-web` (done)

- `src/api.ts` is now a client for the endpoints above. The exports (`auth`, `fetchDoc`, `isAdmin`, `fetchUsers`,
  `deleteUser`, `SUBJECTS`) are unchanged; `pushDoc` now returns `{ok}` or `{ok:false, message, conflict?}`.
- Each save sends `baseVersion`. A 409 shows a "Newer version on the server" banner with a Reload button and stops
  retrying; other errors show their reason in a banner.
- A 401 triggers one token refresh and one retry. If the server rejects the refresh token the CMS returns to the login page.
  A network failure during refresh does not sign the user out.
- Removed: the Supabase URL and key, `VITE_SUPABASE_*`, and the Supabase wording in `App.tsx`, `Misc.tsx`, `README.md`.
- Added: `VITE_API_BASE_URL` (default `http://localhost:5000/api/v1`).
- Changed files: `src/api.ts`, `src/store.tsx` (conflict state), `src/App.tsx` (texts, banner, session end),
  `src/sections/Misc.tsx` (texts), `README.md`, `package.json` (test scripts, `vitest`, `@types/node`), `tsconfig.json`
  (includes `tests`), new `vitest.config.ts` and `tests/`.
- Note: tokens in `localStorage` are readable by any script on the page. Acceptable for a local admin tool; for
  production keep the access token in memory and consider an httpOnly cookie for the refresh token.

## 5. Missing or weak backend pieces

1. **CORS for `http://localhost:8100`**: added to the code default and `.env.example`. Your `backend/.env` has its own
   `CORS_ORIGINS` line, which overrides the default. Change that line to
   `CORS_ORIGINS=http://localhost:3000,http://localhost:5173,http://localhost:5174,http://localhost:8100`
   and restart the backend. (Only that one line; no secret is involved.)
2. **Request size**: the content validator allows documents up to 5 MB, but `express.json` accepts only 1 MB. The seed is
   about 127 KB, so this is fine today; raise the limit for `PUT /admin/cms/content` before content grows.
3. **Per-item CRUD**: every edit re-sends the whole document. No endpoints exist for single questions, flashcards, etc.
4. **Pagination, filtering and search of content**: none (only learners have them).
5. **Server-side bulk import**: Excel parsing, duplicate detection and validation happen only in the browser. The backend
   validates the final document, but not row-level import rules.
6. **Uploads**: no upload endpoint, file-type or size validation, or storage. Needed only if the CMS will upload images or files.
7. **Content statistics endpoint**: the dashboard counts in the browser from the full document.
8. **Admin write protection**: login is rate limited; admin writes have audit logging but no separate rate limit.

## 6. Current backend and database summary

- Express 5, `pg`, `jose` (JWT), `zod`, `helmet`, `cors`. Layers: routes, controllers, services, repositories, validators.
- Database `nyaya_v3` on PostgreSQL (reached through the SSH tunnel on port 5434). Migrations 001-008 are applied.
- Tables:
  - Auth: `auth_accounts`, `auth_refresh_tokens`, `auth_password_resets`.
  - Learner: `user_profiles`, `user_settings`, `user_stats`, `streak_days`, `saved_items`, `read_items`, `user_achievements`, `reward_transactions`.
  - Learning: `quiz_sessions`, `quiz_session_answers`, `exam_attempts`, `exam_attempt_answers`.
  - Arena: `battles`, `battle_players`, `battle_answers`, `league_seasons`, `league_memberships`, `league_season_results`.
  - Content: `cms_content` (one row, `data jsonb`, `version`) and `cms_content_history` (one row per publish).
  - Bookkeeping: `schema_migrations`.
- The JSON document keys: `questions` (81), `flashcards` (12), `tips` (6), `oldNew` (20), `acts` (7, each with `sections`),
  `dailyQuizzes` (1), `judgments` (6), `feed` (12), `exams` (6), `opponents` (4), `league` (30),
  `featuredJudgmentId`, `user`. (Counts from the bundled seed; the live database may differ.)
- The Flutter learner app reads this document through `GET /cms/content` (answers removed) and the quiz/exam session APIs.
- Details: `docs/DATABASE_SCHEMA.md`, `docs/NYAYA_KURAL_API_DOCUMENTATION.md`, `docs/openapi.yaml`.

## 7. Controlled future plan (database and APIs)

None of this is started. Each stage needs your approval, and every migration needs separate approval before it is applied.

| Stage | Work | Learner app impact |
|---|---|---|
| A | Point `cms-web` at the existing endpoints (section 4). Verify real HTTP and PostgreSQL persistence on a disposable database, then the dev database. | None |
| B | Document the current JSON structure per content type, and write contract tests for the learner content API so it can be refactored safely. | None |
| C | Draft migrations for normalised content tables, for your review only. Candidates: `subjects`, `questions` + `question_options` + `question_refs`, `flashcards`, `tips`, `acts` + `law_sections` (+ keywords), `judgments` + `judgment_questions`, `daily_quizzes` + `daily_quiz_questions`, `exams` + `exam_sections` + `exam_section_questions`, `feed_items` + tags, `opponents`, `sample_league_players`, `content_revisions`. | None until applied |
| D | After approval: apply the migrations, then a read-only backfill with a dry run that checks counts and IDs. | None |
| E | Per-resource admin CRUD (`/admin/questions`, ...) with pagination, filtering, search, validation and audit. | None |
| F | Learner content API reads the new tables but still returns the same JSON shape, behind a switch. Run both and compare. | None if outputs are identical |
| G | Backend-controlled uploads and server-side bulk import with file-type, size and content validation. | None |
| H | Retire the JSON document as the source of truth, keeping `cms_content_history` for audit. | None |

3NF notes for stage C: store question options as rows with a position instead of an array; reference subjects by
foreign key; keep derived values (`chosenPct`, exam `participants`) out of content tables; replace `questionIds` arrays
with join tables; keep `answer` as a reference to an option.

## 8. Recommended next step

Run the CMS once against the shared dev database with your approval (after the `.env` CORS change), then stage B.

## 9. Verification (integration phase)

- `cms-web/tests/api.contract.test.ts` (18 tests): request method, path, headers and body of every call, and how each
  reply is handled (login errors, refresh and retry, session end, version conflict, invalid content, 403/413/500, network).
- `cms-web/tests/api.e2e.test.ts` (10 tests): the real `api.ts` over real HTTP against the real Express app on an
  in-memory PostgreSQL. Covers sign-in, admin check, first publish, a real edit session (question, flashcard, tip, act
  with law section), reading it back in a new browser session, the learner API serving the same content without answers,
  version conflict, invalid content, learner access limits, learner list and delete, token rotation, session end and sign-out.
- `backend/tests/react-cms-contract.test.js` (5 tests): the backend side of the same contract, including CORS preflights from port 8100.
- Run: `cd cms-web && npm test`, `cd backend && npm test`.
