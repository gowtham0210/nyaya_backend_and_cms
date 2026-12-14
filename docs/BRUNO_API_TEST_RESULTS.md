# Bruno API test results

Date of run: 2026-12-14. Collection: [`backend/bruno/`](../backend/bruno/). How to run it: [BRUNO_API_TESTING_GUIDE.md](BRUNO_API_TESTING_GUIDE.md).

## Summary

| | |
|---|---|
| Registered operations (Express routes) | **109** |
| Operations executed by at least one request | **109** |
| Operations whose expected result was observed | **109** (4 of them only partly, see below) |
| Operations that failed | **0** |
| Operations blocked / not tested | **0** (but 4 success branches are not exercised, see below) |
| Requests in the collection | 262 (109 registered-operation requests + 153 extra negative / authorization / validation / flow checks) |
| Full run (admin + `allowDestructive=true`) | **262 / 262 requests passed, 671 / 671 tests, 262 / 262 assertions** |
| Admin, without `allowDestructive` | 259 passed, 3 skipped (the gated changes) |
| No admin credentials | 228 passed, 34 skipped (admin-dependent) |

"Passed" means the request was sent over real HTTP and the status code, the response envelope, the error code (where one is expected) and the listed response fields all matched. The skipped requests did not run and are not counted as passed.

## Environment and database safety

- Target: the backend's **isolated development server** (`backend/scripts/isolated-dev-server.js`): the real Express app on an in-memory PostgreSQL engine (PGlite), the real migrations 001-008, the bundled content published as version 1, `http://127.0.0.1:5057/api/v1`. Nothing is persisted.
- The **shared development database and the SSH tunnel were not used**. No request in this phase touched real learner data or the shared CMS content. `.env` was not read for values or changed.
- The isolated server lifts the auth rate limits so the collection can be repeated. Real rate limiting (`429 RATE_LIMITED`, `ACCOUNT_LOCKED`) was therefore **not exercised through Bruno**. It is covered by the Node test suite.
- The gated requests (changed CMS publish + restore, season close) ran only because the run used `allowDestructive=true` against the throw-away server.

## Operations whose success branch is not fully exercised

| Operation | What was verified | What was not |
|---|---|---|
| `POST /auth/forgot-password` | `503 EMAIL_NOT_CONFIGURED` (no mail provider here), `400` for an invalid e-mail | the `202 {requested:true}` path, which needs SMTP |
| `POST /auth/reset-password` | `400 INVALID_OR_EXPIRED_RESET_TOKEN`, `400` weak password | a successful reset (needs a real token from the e-mail) |
| `GET /leagues/seasons/:id/standings` | `404 NOT_FOUND` for the unfinished current season, `400` for a non-UUID id | the `200` standings of a finished season (needs a season that has ended) |
| `POST /admin/league/seasons/close-due` | `200` with nothing due, `403` for a learner, `401` without a token | an actual season close with rewards |

Also not covered by Bruno: expired access token (`TOKEN_EXPIRED`, needs the signing secret), battle / exam / quiz timeouts, and anything that needs the clock to move. These are covered by the Node suite.

## Discovered bugs

**None.** No endpoint returned a response that contradicts the code, the validators or `docs/openapi.yaml`.

Differences found while building the collection were all wrong expectations in the collection, corrected before the final run:

| Request | First expectation | Actual (correct) behaviour |
|---|---|---|
| a guest token used after `POST /auth/upgrade` | 403 | 401 `SESSION_REVOKED`: upgrading ends the old guest session. The collection now creates a second guest. |
| a deactivated learner's token on `GET /me` | 401 | 403 `ACCOUNT_DEACTIVATED` (status is checked before the session) |
| `GET /battles/:id/result` straight after both players answered every round | 409 | 200: the battle completes itself when both players finish |

Behaviour worth knowing (not defects):

- `POST /quiz-sessions/:id/answers` returns `correctIndex`, `explanation`, `refs` and `memoryTrick` for the question **just answered**. This is the intended "reveal after answering" design; the question lists (`/questions`, exam and battle questions) contain none of these, and the collection asserts that.
- A second `POST /exam-attempts/:id/submit` is idempotent (200), and `POST /battles/:id/complete` after completion is also 200.
- Forgot-password and reset-password depend on SMTP being configured.

## Endpoint-wise results

All rows were executed in the full run. Auth: `none` = public, `user` = learner A, `b` / `c` = other learners, `guest`, `admin`.

| # | Folder | Operation | Auth | Expected | Observed | Result | Request |
|---|---|---|---|---|---|---|---|
| 1 | authentication | `POST /auth/register` | none | 201 | 201 | PASS | Register learner A |
| 2 | authentication | `POST /auth/login` | none | 200 | 200 | PASS | Login learner A |
| 3 | authentication | `POST /auth/guest` | none | 201 | 201 | PASS | Guest login |
| 4 | authentication | `POST /auth/refresh` | none | 200 | 200 | PASS | Refresh token (rotation) |
| 5 | authentication | `POST /auth/upgrade` | guest | 200 | 200 | PASS | Upgrade guest to a registered account |
| 6 | authentication | `POST /auth/forgot-password` | none | 202 or 503 | 503 | PASS | Forgot password (202, or 503 EMAIL_NOT_CONFIGURED when no mail provider) |
| 7 | authentication | `POST /auth/reset-password` | none | 400 INVALID_OR_EXPIRED_RESET_TOKEN | 400 | PASS | Reset password: invalid token |
| 8 | authentication | `POST /auth/change-password` | user | 200 | 200 | PASS | Change password |
| 9 | authentication | `POST /auth/logout` | none | 200 | 200 | PASS | Logout (revokes this session) |
| 10 | authentication | `POST /auth/logout-all` | user | 200 | 200 | PASS | Logout-all (revokes every session) |
| 11 | learner-profile | `GET /me` | user | 200 | 200 | PASS | Get my profile |
| 12 | learner-profile | `PATCH /me` | user | 200 | 200 | PASS | Update my profile |
| 13 | learner-profile | `GET /me/account` | user | 200 | 200 | PASS | Get my account status |
| 14 | learner-profile | `GET /me/settings` | user | 200 | 200 | PASS | Get my settings |
| 15 | learner-profile | `PATCH /me/settings` | user | 200 | 200 | PASS | Update my settings |
| 16 | learner-profile | `GET /me/library` | user | 200 | 200 | PASS | Library (saved + read keys) |
| 17 | learner-profile | `PUT /me/saved/tip/tip-1` | user | 200 | 200 | PASS | Save an item |
| 18 | learner-profile | `GET /me/saved` | user | 200 | 200 | PASS | List saved items (paginated) |
| 19 | learner-profile | `DELETE /me/saved/tip/tip-1` | user | 200 | 200 | PASS | Unsave an item |
| 20 | learner-profile | `PUT /me/read/tip/tip-1` | user | 200 | 200 | PASS | Mark an item read |
| 21 | learner-profile | `POST /me/read/bulk` | user | 200 | 200 | PASS | Mark several items read (bulk) |
| 22 | learner-profile | `GET /me/read` | user | 200 | 200 | PASS | List read items (paginated) |
| 23 | learner-profile | `DELETE /me/read/tip/tip-1` | user | 200 | 200 | PASS | Unmark an item read |
| 24 | learner-profile | `POST /me/deactivate` | c | 200 | 200 | PASS | Deactivate my account (account C) |
| 25 | learner-profile | `POST /me/reactivate` | c | 200 | 200 | PASS | Reactivate my account (account C) |
| 26 | learner-profile | `DELETE /me` | c | 200 | 200 | PASS | Delete my account (account C) |
| 27 | cms-content | `GET /cms/content` | none | 200 | 200 | PASS | Public published content (no answers) |
| 28 | cms-content | `GET /admin/cms/content` | admin | 200 | 200 | PASS | Admin: full document |
| 29 | cms-content | `PUT /admin/cms/content` | admin | 200 | 200 | PASS | Admin: publish unchanged document (no-op) |
| 30 | cms-content | `GET /admin/cms/content/history` | admin | 200 | 200 | PASS | Admin: history list |
| 31 | cms-content | `GET /admin/cms/content/history/{{cmsVersion}}` | admin | 200 | 200 | PASS | Admin: one historical version |
| 32 | cms-content | `POST /admin/cms/content/restore` | admin | 200 | 200 | PASS | Admin: restore current version (no-op) |
| 33 | cms-admin | `GET /admin/learners` | admin | 200 | 200 | PASS | List learners |
| 34 | cms-admin | `GET /admin/learners/{{userIdA}}` | admin | 200 | 200 | PASS | Get one learner |
| 35 | cms-admin | `PATCH /admin/learners/{{userIdD}}/status` | admin | 200 | 200 | PASS | Deactivate a learner (D) |
| 36 | cms-admin | `DELETE /admin/learners/{{userIdD}}` | admin | 200 | 200 | PASS | Remove a learner (D) |
| 37 | daily-tips | `GET /tips` | none | 200 | 200 | PASS | List tips |
| 38 | daily-tips | `GET /tips/{{tipId}}` | none | 200 | 200 | PASS | Get one tip |
| 39 | legal-updates | `GET /feed` | none | 200 | 200 | PASS | List feed |
| 40 | legal-updates | `GET /feed/{{feedId}}` | none | 200 | 200 | PASS | Get one feed item |
| 41 | legal-updates | `GET /judgments` | none | 200 | 200 | PASS | List judgments |
| 42 | legal-updates | `GET /judgments/today` | none | 200 | 200 | PASS | Judgment of the day |
| 43 | legal-updates | `GET /judgments/{{judgmentId}}` | none | 200 | 200 | PASS | Get one judgment |
| 44 | legal-updates | `GET /case-stories` | none | 200 | 200 | PASS | List case stories |
| 45 | legal-updates | `GET /maxims` | none | 200 | 200 | PASS | List maxims |
| 46 | legal-updates | `GET /rights-packs` | none | 200 | 200 | PASS | List rights packs |
| 47 | legal-updates | `GET /rights-packs/{{packId}}` | none | 200 | 200 | PASS | Get one rights pack |
| 48 | mock-tests-and-questions | `GET /exams` | none | 200 | 200 | PASS | List exams |
| 49 | mock-tests-and-questions | `GET /exams/kinds` | none | 200 | 200 | PASS | Exam kinds |
| 50 | mock-tests-and-questions | `GET /exams/aibe-1` | none | 200 | 200 | PASS | Get one exam |
| 51 | mock-tests-and-questions | `POST /exams/aibe-1/attempts` | user | 201 | 201 | PASS | Start an exam attempt |
| 52 | mock-tests-and-questions | `GET /exam-attempts/{{attemptId}}` | user | 200 | 200 | PASS | Get attempt |
| 53 | mock-tests-and-questions | `GET /exam-attempts/{{attemptId}}/questions` | user | 200 | 200 | PASS | Attempt questions (no answers) |
| 54 | mock-tests-and-questions | `GET /exam-attempts/{{attemptId}}/questions/{{examQ1}}` | user | 200 | 200 | PASS | Attempt: one question |
| 55 | mock-tests-and-questions | `PUT /exam-attempts/{{attemptId}}/answers/{{examQ1}}` | user | 200 | 200 | PASS | Save one answer |
| 56 | mock-tests-and-questions | `PUT /exam-attempts/{{attemptId}}/answers` | user | 200 | 200 | PASS | Save many answers |
| 57 | mock-tests-and-questions | `POST /exam-attempts/{{attemptId}}/submit` | user | 200 | 200 | PASS | Submit attempt |
| 58 | mock-tests-and-questions | `GET /exam-attempts/{{attemptId}}/result` | user | 200 | 200 | PASS | Attempt result (with review) |
| 59 | mock-tests-and-questions | `GET /me/exam-attempts` | user | 200 | 200 | PASS | My exam attempts |
| 60 | mock-tests-and-questions | `GET /me/exam-stats` | user | 200 | 200 | PASS | My exam stats |
| 61 | mock-tests-and-questions | `GET /quizzes/daily` | user | 200 | 200 | PASS | Daily quiz summary |
| 62 | mock-tests-and-questions | `POST /quiz-sessions` | user | 201 | 201 | PASS | Start a quiz session (daily) |
| 63 | mock-tests-and-questions | `GET /quiz-sessions/{{quizId}}` | user | 200 | 200 | PASS | Get quiz session |
| 64 | mock-tests-and-questions | `GET /quiz-sessions/{{quizId}}/questions` | user | 200 | 200 | PASS | Quiz questions (no answers) |
| 65 | mock-tests-and-questions | `POST /quiz-sessions/{{quizId}}/answers` | user | 200 | 200 | PASS | Answer a quiz question |
| 66 | mock-tests-and-questions | `POST /quiz-sessions/{{quizId}}/complete` | user | 200 | 200 | PASS | Complete a quiz session |
| 67 | mock-tests-and-questions | `GET /quiz-sessions/{{quizId}}/result` | user | 200 | 200 | PASS | Quiz result |
| 68 | mock-tests-and-questions | `GET /me/quiz-sessions` | user | 200 | 200 | PASS | My quiz sessions |
| 69 | mock-tests-and-questions | `GET /me/quiz-stats` | user | 200 | 200 | PASS | My quiz stats |
| 70 | streaks-and-rewards | `GET /me/streak` | user | 200 | 200 | PASS | My streak |
| 71 | streaks-and-rewards | `GET /me/rewards` | user | 200 | 200 | PASS | My rewards (paginated) |
| 72 | streaks-and-rewards | `GET /me/achievements` | user | 200 | 200 | PASS | My achievements (with progress) |
| 73 | streaks-and-rewards | `GET /achievements` | none | 200 | 200 | PASS | Achievement catalogue (public) |
| 74 | leagues-and-leaderboards | `GET /leaderboards/global` | user | 200 | 200 | PASS | Leaderboard: global |
| 75 | leagues-and-leaderboards | `GET /leaderboards/league/tribunal` | user | 200 | 200 | PASS | Leaderboard: one league tier |
| 76 | leagues-and-leaderboards | `GET /leagues` | user | 200 | 200 | PASS | League overview |
| 77 | leagues-and-leaderboards | `GET /leagues/seasons` | user | 200 | 200 | PASS | League seasons (finished) |
| 78 | leagues-and-leaderboards | `GET /leagues/seasons/{{seasonId}}/standings` | user | 200 or 404 | 404 | PASS | Season standings (current season is not finished yet: 404) |
| 79 | leagues-and-leaderboards | `GET /leagues/tribunal` | user | 200 | 200 | PASS | One league tier |
| 80 | leagues-and-leaderboards | `GET /leagues/tribunal/members` | user | 200 | 200 | PASS | League tier members |
| 81 | leagues-and-leaderboards | `GET /me/league` | user | 200 | 200 | PASS | My league |
| 82 | leagues-and-leaderboards | `GET /me/league/history` | user | 200 | 200 | PASS | My league history |
| 83 | leagues-and-leaderboards | `POST /admin/league/seasons/close-due` | admin | 200 | 200 | PASS | Admin: close due seasons (DESTRUCTIVE, gated) |
| 84 | battles | `GET /battles/topics` | user | 200 | 200 | PASS | Battle topics |
| 85 | battles | `POST /battles` | user | 201 | 201 | PASS | Create a battle (A) |
| 86 | battles | `GET /battles/{{battleId}}` | user | 200 | 200 | PASS | Get a battle |
| 87 | battles | `GET /battles` | b | 200 | 200 | PASS | List open battles |
| 88 | battles | `POST /battles/{{battleId}}/join` | b | 200 | 200 | PASS | Join the battle (B) |
| 89 | battles | `GET /battles/{{battleId}}/question` | user | 200 | 200 | PASS | Current round question (A) |
| 90 | battles | `POST /battles/{{battleId}}/answers` | user | 200 | 200 | PASS | Answer the round (A) |
| 91 | battles | `POST /battles/{{battleId}}/complete` | user | 200 | 200 | PASS | Complete the battle (A) |
| 92 | battles | `GET /battles/{{battleId}}/result` | user | 200 | 200 | PASS | Battle result |
| 93 | battles | `POST /battles/{{battleId2}}/cancel` | user | 200 | 200 | PASS | Cancel an open battle |
| 94 | battles | `GET /me/battles` | user | 200 | 200 | PASS | My battles |
| 95 | battles | `GET /me/battle-stats` | user | 200 | 200 | PASS | My battle stats |
| 96 | other-backend-apis | `GET /health` | none | 200 | 200 | PASS | Health |
| 97 | other-backend-apis | `GET /laws` | none | 200 | 200 | PASS | List acts |
| 98 | other-backend-apis | `GET /laws/{{actId}}` | none | 200 | 200 | PASS | Get an act |
| 99 | other-backend-apis | `GET /laws/{{actId}}/sections` | none | 200 | 200 | PASS | List sections of an act |
| 100 | other-backend-apis | `GET /laws/{{actId}}/sections/{{sectionId}}` | none | 200 | 200 | PASS | Get one section |
| 101 | other-backend-apis | `GET /search` | none | 200 | 200 | PASS | Search |
| 102 | other-backend-apis | `GET /goals` | none | 200 | 200 | PASS | List goals |
| 103 | other-backend-apis | `GET /subjects` | none | 200 | 200 | PASS | List subjects |
| 104 | other-backend-apis | `GET /subjects/{{subjectId}}` | none | 200 | 200 | PASS | Get one subject |
| 105 | other-backend-apis | `GET /chapters` | none | 200 | 200 | PASS | List chapters |
| 106 | other-backend-apis | `GET /chapters/{{chapterId}}` | none | 200 | 200 | PASS | Get one chapter |
| 107 | other-backend-apis | `GET /lessons/bns-body-1` | none | 200 | 200 | PASS | Get one lesson |
| 108 | other-backend-apis | `GET /flashcards` | none | 200 | 200 | PASS | List flashcards |
| 109 | other-backend-apis | `GET /old-new` | none | 200 | 200 | PASS | Old-to-new section map (IPC to BNS) |

## Phase 9 (Stage B) addendum: run of 2026-12-14

Target: the isolated in-memory backend (`scripts/isolated-dev-server.js`, port 5058, stopped afterwards). The shared development database was not used. Run with admin credentials and `allowDestructive=true`.

| | |
|---|---|
| Requests in the collection | 328 (262 earlier + 66 new in folder 12) |
| First full run | 325 passed, 3 failed (tests 787/790) |
| Cause of the 3 failures | Defects in the new Bruno tests, not in the API: two scripts used `{{runId}}` inside JavaScript (it is only substituted in URLs and bodies; fixed with `bru.getVar('runId')`) and one PUT body wrongly still sent `topic` while asserting it was omitted. |
| After the fix | Folders `01-authentication` + `12-cms-content-items` re-run: 104/104 requests, 210/210 tests, 0 failures |
| Not re-run after the fix | The other folders (unchanged by the fix; they passed in the first full run). A second full run was not made. |

The new folder was run only with an admin and `allowDestructive=true`; the no-admin and admin-without-destructive variants were not re-run in this stage.
