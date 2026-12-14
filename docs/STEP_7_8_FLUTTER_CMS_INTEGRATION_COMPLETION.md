# Step 7 + 8: Flutter, CMS and end-to-end integration

**Status: PARTIAL.** Authentication, CMS content publishing and the quiz-answer security fix are integrated and verified. Most of the Flutter game layer (XP, coins, streaks, exams, battles, leagues, achievements, saved/read items, profile stats) is **still local-first and is not integrated with the backend**. Full integration is **not** claimed.

## 1. Existing integration inspected

| Area | State found |
|---|---|
| Flutter auth, token storage, CMS client | Already on the Express backend (Step 4). No Supabase code remains in `lib/`. |
| Learner content | App ships built-in content (`MockContentSource`) overlaid with the public CMS document (`CmsContentSource`, 2 s timeout, cached). |
| Quiz, exam, battle, review, league, achievements, progress | Local state providers. They read `q.answer` directly in about ten places. XP, coins, streaks and mistakes are computed on the device. |
| Backend | Server-scored `/quiz-sessions`, `/exams`, `/exam-attempts`, `/me/*`, `/leaderboards`, `/leagues`, `/battles` exist and are tested, but the app did not call them. |
| Gap that mattered most | `GET /cms/content` was public and contained every correct answer. |

## 2. Flutter modules integrated

* **Auth** (Step 4): register, login, guest, refresh, logout, delete, forgot/reset. Unchanged.
* **Quiz scoring** (new): `lib/data/remote/quiz_server.dart`, wired into `lib/state/quiz_state.dart` and `features/quiz/quiz_screen.dart`.
  * A question the device holds no answer for is scored by the backend. The option colours, explanation, references and memory trick appear only after the backend replies. If the backend cannot be reached, nothing is recorded, a message is shown, and the learner can retry.
  * A question the device does know is still scored instantly (UX unchanged) and the answer is mirrored to a server session. Completing the quiz calls `/complete`, so the account's XP, coins, streak and answer counts are recorded on the server.
  * 50-50 and Poll are disabled for questions with no local answer. Mistakes-notebook entries are not created for them.
* **Content parsing**: the app accepts a document with no answers. A question the app ships with keeps its built-in answer. Exams and battles only use questions whose answer is known on the device.

## 3. CMS modules integrated

* Admin login, session restore and role check (Step 4).
* Editor load now uses `GET /admin/cms/content` (full document). A non-200 reply is treated as "unreachable", never as "nothing published", so the editor cannot overwrite the server with defaults.
* Publish uses `PUT /admin/cms/content`. Learner list, search and delete use `/admin/learners`.
* **Not built in the CMS UI:** version history, view or restore a previous version, learner detail, deactivate or reactivate, learner filter and sort. The backend APIs for all of these exist and are tested; there are no screens for them yet.

## 4. API endpoint mapping

| Feature | Endpoint | Flutter caller |
|---|---|---|
| Public content | `GET /cms/content` (no answers) | `CmsRemote.fetch` |
| Editor content | `GET /admin/cms/content` (admin) | `CmsRemote.fetchFull` |
| Publish | `PUT /admin/cms/content` | `CmsRemote.push` |
| Start / answer / complete a quiz | `POST /quiz-sessions`, `POST /quiz-sessions/:id/answers`, `POST /quiz-sessions/:id/complete` | `QuizServer` |
| Learners | `GET /admin/learners`, `DELETE /admin/learners/:id` | `CmsRemote` |
| Auth, profile save | `/auth/*`, `PATCH /me` | `BackendAuth`, `CmsRemote.registerUser` |
| History, restore, learner detail, status | `/admin/cms/content/history*`, `/restore`, `/admin/learners/:id[/status]` | none yet |

New backend capability: `POST /quiz-sessions` accepts `{kind:'subject', subjectId, questionIds[1..20]}` for an explicit question list. No migration was needed.

## 5. Features still using mock or local data

Not integrated, still local on the device:

* XP, coins, streak, lesson progress, achievements and the Mistakes notebook as the app displays them. The backend now records its own copy through the mirrored quiz sessions, but the screens read the local value, so the two can drift. There is no sync.
* Mock exams (CLAT, AIBE): started, timed, scored and reviewed locally. The server `/exams` and `/exam-attempts` APIs are not called.
* Battles, leagues, leaderboards, arena.
* Saved items, read/unread, settings, profile statistics (`/me/*`).
* Flashcards, tips, laws, judgments, rights packs, case stories and search: from the built-in content plus the CMS overlay. `/search` and the discover/laws endpoints are not called.
* Google and phone-OTP sign-in: placeholders.

Quiz answers that ship in the app: built-in questions, and the bundled exam and battle questions, still contain their correct answers inside the app binary, because those flows are scored locally. Only content received from the network is now answer-free.

## 6. Security improvements

* The public `GET /cms/content` strips `answer`, `explanation`, `refs`, `memoryTrick` and `chosenPct`. Stored content and history are unchanged.
* The full document is admin-only and `no-store`. A learner gets 403 and no token gets 401, and a forged admin claim is ignored (role is read from the database).
* Quiz session question lists and unfinished results never carry answers. Feedback comes after the answer. Duplicate answers are refused (409). A duplicate completion pays nothing.
* Tests prove that no unauthenticated request reaches an answer (`tests/quiz-answer-security.test.js`).

## 7. End-to-end workflow results

Run in-process against the in-memory PostgreSQL (`tests/quiz-answer-security.test.js`): an admin publishes a new question, history stores version 1, a learner fetches it without the answer, starts a session on it, answers, the server reveals the answer and the explanation, and completing it records the streak and answer count. The admin learner view shows them. A second completion changes nothing.

Also verified: three concurrent publishes get unique versions 1, 2 and 3; the empty-content case returns `data: null`; a learner calling admin APIs gets 403; unauthenticated calls get 401 (Step 5+6 suite).

Live, against the dev backend on port 5000 (disposable `nk-smoketest-*` account, deleted afterwards): the public document has 81 questions and none has an answer field. Admin full read gives 401 without a token and 403 for a learner. A session on explicit question ids is created, the question list has no answers, an answer is scored by the server, a duplicate answer gets 409, complete and rewards read work, and account deletion works. The live database is back to its baseline (0 user and auth rows, `cms_content` version 1, 1 history row). I did not publish to the live CMS content.

**Not exercised** end to end: a real Flutter app run against the live backend with a CMS-authored question (the Dart side is covered with a fake backend in `test/quiz_server_test.dart`), expired-token handling during a quiz, and offline behaviour on a device.

## 8. Test totals

* Backend `npm test`: **338 pass, 0 fail** (+7 this step).
* Flutter `flutter test`: **117 pass, 0 fail** (+4 in `test/quiz_server_test.dart`).
* `flutter analyze lib test`: no issues.

## 9. Remaining bugs and blockers

* Exams, battles and review do not use questions without a local answer. A question that only the CMS knows is playable in daily, lesson and practice quizzes only.
* If a first answer reached the server but its reply was lost, a retry gets 409 and the question cannot be checked again in that session. The learner has to leave the quiz.
* The free daily-session limit (`FREE_LIMIT_REACHED`) would stop a CMS-only question being scored for non-Pro users. The app shows the generic "could not check" message.
* Mirrored sessions create a guest account on first quiz when nobody has signed in.
* The local and server XP values are separate. CMS learner lists show server values, which count only quizzes played after this change.
* The quiz mirror creates server sessions of kind `subject` for practice and review quizzes, so their rewards follow subject rules.

## 10. Supabase references remaining

None in `lib/`. In the backend: the legacy token verifier (active while `AUTH_ALLOW_SUPABASE` is not `false`), `supabase-content.repository.js` (CONTENT_SOURCE=supabase), the legacy `admins` check in `users.repository`, `.env` SUPABASE_* values, migration 004, `supabase/schema.sql`, and tests and docs. `tool/cms_server.dart` is unrelated.

## 11. Production release checklist

- [ ] Publish nothing until the exam/battle flows are decided (see section 12).
- [ ] Build the CMS screens for history, restore, learner detail, status, filter and sort.
- [ ] Decide server-owned progress and replace the local XP, streak and coin state with `/me` values.
- [ ] Move mock exams to `/exam-attempts`.
- [ ] Stop bundling answers in the app for server-scored content.
- [ ] Set `API_BASE_URL` for release builds (default is `http://localhost:5000/api/v1`).
- [ ] SMTP provider for password reset; HTTPS and CORS for the production host.
- [ ] Run `npm run check:integrity` against production before cutover.

## 12. Exact remaining actions before the final Supabase cutover

1. Owner: supply the Supabase user export, then I run the import dry-run, then `--apply` only with your explicit approval.
2. Owner: SMTP credentials; I test with a controlled address.
3. Approve a development plan for the unfinished modules in section 5, starting with progress and exams.
4. Run a real device test: a CMS-authored question played end to end.
5. Only after all of that and your separate approval: set `AUTH_ALLOW_SUPABASE=false`, then remove the legacy Supabase code and variables. I have not set it.

The dev backend is running on port 5000 with the new code (started by me). `.env`, the Supabase project, `D:\DWS\nyaya-kural` and Git were not touched.
