# Learner backend integration (progress, exams, library, settings)

**Status: PARTIAL.** Totals, saved/read items, settings, exam attempts and exam history are now integrated with the backend (with the conditions below). **Battles, leagues, leaderboards, achievements and several smaller features are still local or demo data, so full integration is NOT claimed.** Three product decisions are needed before the rest can be built (section 3).

## 1. Existing implementation audit

| Feature | Where it was calculated and stored (before) | Backend table / API that already exists |
|---|---|---|
| XP, coins | `UserNotifier.applyProgress` in memory. Starting values are demo seeds (XP 14320, coins 340, streak 12 in `data/mock/mock_user_arena.dart`). **Not saved to disk**, so they reset on every launch. | `reward_ledger` and user stats; `GET /me`, `/me/rewards`. Written at `POST /quiz-sessions/:id/complete`. |
| Streak | Local: +1 on the first quiz of the day (`finishQuiz`). | `streaks`; `/me/streak`; recorded at quiz completion. |
| Achievements | Two thresholds (7-day streak, 1000 coins) in `applyProgress`; the rest is mock data. "Announced" ids kept in prefs. | `/me/achievements`, evaluated on the server at quiz completion and reads. |
| Quiz history | None. | `/me/quiz-sessions`, `/me/quiz-stats`. |
| Exam history | `attemptsProvider`: memory only, seeded with sample attempts. | `exam_attempts`; `/me/exam-attempts`, `/exam-attempts/:id/result`. |
| Profile statistics | Local seeds. | `GET /me` (xp, coins, streak, accuracy, answered, battle record, tier). |
| Saved / read | `SharedPreferences` (`library_saved_v1`, `library_read_v1`), pre-filled with demo keys. | `/me/library`, `/me/saved/*`, `/me/read/*`. |
| Settings | `SharedPreferences` (`settings_v1`). | `/me/settings`. |
| Battles | `BattleController`: single player against a random opponent from the CMS list, scored locally. | `/battles/*`: **real two-player battles** (create, join, rounds). |
| Leagues / leaderboards | `leagueTableProvider`: the CMS sample table with the learner's local weekly XP inserted. | `/leagues/*`, `/leaderboards/*`, `/me/league`: real weekly seasons of real users. |
| Mistakes notebook | In memory, seeded with sample entries. | None. |

The Step 7+8 finding still applies (see also section 5 on ledger checks): the backend rules `exam.*` and `battle.*` reward amounts are `null` (not decided), and `REWARDS_ENABLED` is off in the dev `.env`.

## 2. Features fully integrated

All of these have Flutter tests with a fake backend, and the backend side has tests. Where marked, I also ran them against the live dev backend with a disposable account.

* **Totals (XP, coins, streak, accuracy, questions answered, battle record).** The backend decides. `GET /me` now returns `rewardsEnabled`. When it is `true`, `ServerSync` replaces the on-device totals with the server's and the quiz/exam flows stop adding to them (`applyTotals: false`). Coin animations play from the server's coin difference. When it is `false` (today), the old local behaviour is unchanged, so the UI does not show an all-zero account while the server pays nothing.
* **Duplicate and retry safety.** The backend ledger insert is idempotent, a second `complete` pays nothing, and concurrent completes are safe (new backend test). The app reads totals instead of adding to them, so a retry cannot double-award.
* **Saved and read items.** Each change goes to the backend (`PUT/DELETE /me/saved|read/:type/:id`, bulk read). After sign-in the server lists replace the screen. On this install's first sync, items the learner really saved here are kept and sent up; later syncs let the server win, so an item removed elsewhere is not brought back. Signing in as a different account clears the previous account's local library first. Live: saved on device 1, read on device 2 after a second login.
* **Settings.** The 16 server-side settings are read after sign-in and changed fields are sent as they change. Home demo, onboarding and sign-in flags stay on the device. Live-verified across two logins.
* **Mock exams (CLAT, AIBE).** `ExamServer`: the attempt starts on the server when the exam opens (the server keeps the clock and expiry), each answer and mark is mirrored, and submit first sends **every** answer in full, then submits. The server's grade (score, correct, wrong, skipped, section scores, review) replaces the provisional local grade under the same attempt id, so the existing result screens update in place. The attempt id is the server's id, so history never duplicates. A duplicate submit is idempotent. Exam history is pulled from the server and replaces the sample attempts; attempts made offline (`att-` ids) are kept until the server has them. The backend already covers expiry, auto-submit, duplicate submit and answer hiding (existing `exams.test.js`, 24 tests).
* **Profile fields** were already on the backend (Step 4/7).

## 3. Features still local or mock-based

| Feature | State | Why not done |
|---|---|---|
| Battles | Local, single-player vs a CMS "opponent". | The server implements **human vs human** battles with no bot rule. Which of the two the product wants is a decision for you. |
| Leagues, leaderboards, rankings | Local sample table plus local weekly XP. | Same: the server tables hold only real users. A new account sees an empty league. Do you want bots or sample rows? Weekly XP is also not in `GET /me`. |
| Achievements | Mock list, two local thresholds. | The server list (`/me/achievements`) is not wired in; the unlock animation is still local. |
| Exam rewards | The app pays `correct x 5` XP locally. | Server amounts are `null` (undecided). With `rewardsEnabled: true` the app pays **nothing** for exams until you set them. |
| Exam rank and percentile | Estimated by a local formula. | The backend defines no ranking rule. Labelled in code as an estimate. |
| Mistakes notebook, "today" stats | Local (seeded samples). | No backend table or API. |
| Notifications inbox, chat ("Ask Senior"), search | Local / mock. | Not part of this phase. |
| Offline quizzes and exams | Not recorded on the server. | The answers were never sent. The device keeps the local result only. |
| Quiz XP shown on the result screen | Computed by the app. | The server's number can differ once rewards are on; the totals use the server's. |

**Decisions I need from you** (I did not invent them): (1) battles: human vs human, bots, or both; (2) league membership and filler rows; (3) whether exams pay XP/coins and how much.

## 4. API mapping

| Feature | Endpoint | Flutter caller |
|---|---|---|
| Totals and profile | `GET /me` | `ServerSync.pull/afterQuiz`, `UserNotifier.syncFromServer` |
| Quiz scoring and rewards | `POST /quiz-sessions`, `.../answers`, `.../complete` | `QuizServer` |
| Library | `GET /me/library`, `PUT/DELETE /me/saved/:type/:id`, `PUT/DELETE /me/read/:type/:id`, `POST /me/read/bulk` | `LearnerApi` |
| Settings | `GET/PATCH /me/settings` | `LearnerApi`, `SettingsNotifier` |
| Exam | `POST /exams/:id/attempts`, `PUT /exam-attempts/:id/answers[/:qid]`, `POST /exam-attempts/:id/submit`, `GET /exam-attempts/:id/result`, `GET /me/exam-attempts` | `ExamServer` |
| Not called yet | `/battles/*`, `/leagues/*`, `/leaderboards/*`, `/me/league`, `/me/achievements`, `/me/streak`, `/me/rewards`, `/me/exam-stats`, `/me/battle-stats`, `/me/quiz-stats` | none |

New backend change in this phase: `GET /me` adds `rewardsEnabled`. No new endpoints were needed and none are duplicated.

## 5. Data reconciliation

What exists locally and what it is worth:

| Local value | Real data? | Plan |
|---|---|---|
| XP, coins, streak, best streak, accuracy | **No.** Demo seeds plus in-session increments; never saved to disk. | Nothing to migrate. When `rewardsEnabled` is on, the server's value replaces them. Learners will see the demo 14320 XP become their real total (0 for a new account). This is expected and not an automatic add. |
| Saved / read items | **Yes**, if the prefs key exists (it is only created by a tap). | Merged once, on the install's first sync with an account: local items the server lacks are sent up with idempotent PUTs; nothing is deleted from the server. Original prefs are overwritten only after the merged set is stored. If the key does not exist the list is demo data and is dropped. |
| Settings | Yes. | Server values win after sign-in; local values are not pushed on sign-in. |
| Exam attempts | Memory only, so nothing persisted across launches. | The sample attempts (`seed-*`) are replaced by the server list. Offline attempts (`att-*`) stay on the device until the server has them. They are **not** uploaded as completed attempts: a server attempt needs a server-side clock, and uploading finished results from the client would let it write its own scores. |
| Mistakes | Memory only. | Nothing to migrate. |

Rewards and the ledger: balances are only changed by `reward_ledger` rows written by the server, keyed by source (`quiz_session`, `daily`, `exam_attempt`), so a repeat call cannot pay twice. **I did not add any local balance to a server balance.** Transactions with no matching ledger row: none can exist today because the dev database has no user rows; `npm run check:integrity` does **not** compare stored totals with the ledger, so before enabling rewards on real data a read-only query comparing each user's stored XP/coin totals with the sum of their ledger rows still has to be written and run. The decision "do existing real learners get credit for the XP they earned offline before cutover?" is yours; the code cannot recover it because the old app never saved it.

## 6. Database changes and migration status

**None.** No migration was created or applied. Quizzes with an explicit question list reuse the existing `subject` kind. `.env` was not modified (`REWARDS_ENABLED` is not set there, so rewards are off in dev).

## 7. Test results

* Backend `npm test`: **340 pass, 0 fail** (+2 this phase: the `rewardsEnabled` flag; idempotent concurrent completion and a second-device login that matches the ledger).
* Flutter `flutter test`: **135 pass, 0 fail** (+18: `server_sync_test.dart` 11, `exam_server_test.dart` 5, two more in `quiz_server_test.dart`). Covers totals replacing rather than adding, account switching, a second device, offline and repeated pulls, library merge rules, settings diffs, exam start, mirror, full-answer submit and server grade replacement, a refused start, offline exam and duplicate submit.
* `flutter analyze lib test`: no issues.
* Live dev backend with a disposable account (deleted afterwards, database back to 0 user rows): `/me` flag, saved and read on device 1 visible on device 2 after a second login, settings across logins, repeated save safe, exam history readable, account deletion. **Not verified live:** an exam attempt (my probe used a guessed exam id and got 404; the in-process backend tests cover attempts), rewards on (the dev `.env` has them off), and the Flutter app itself against the live server.

## 8. Remaining security concerns

* The app bundle still contains built-in questions with answers (Step 7+8 report).
* `rewardsEnabled: false` means XP and streak in the UI are still computed by the app. That is a display of a local demo number, but no server balance depends on it.
* `LearnerSync` creates a guest account on first start for every install.
* The progress totals are replaced wholesale from `/me`; a malformed response would be ignored only for missing fields (nulls keep the old value).
* Exam attempts expire server-side, but a device that goes offline before submit relies on the server auto-grading what it mirrored. Answers the mirror did not deliver are lost.

## 9. Next steps

1. Answer the three product questions in section 3; then build battles, leagues and leaderboards on the existing APIs.
2. Set `REWARDS_ENABLED=true` (and the exam and battle amounts) in a **staging** environment, run the app end to end, then decide on production.
3. CMS screens: version history and restore, learner detail, deactivate/reactivate, filter and sort (the APIs exist and are tested).
4. Wire `/me/achievements`, `/me/streak` and `/me/rewards` into the achievement and history screens.
5. Real-device test: sign in on two devices, play a quiz and an exam, toggle airplane mode mid-exam.
6. Section 12 of the Step 7+8 report for the Supabase cutover.

The dev backend (port 5000) was restarted by me with the new code. `.env`, `AUTH_ALLOW_SUPABASE`, the Supabase project, `D:\DWS\nyaya-kural` and Git were not touched.
