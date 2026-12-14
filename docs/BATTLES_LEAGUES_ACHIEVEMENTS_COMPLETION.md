# Battles, leagues, leaderboards, achievements and exam rewards

**Status: PARTIAL.** The backend rules and the Flutter wiring are built and tested, but the Flutter league table, achievements and server totals only switch to the server when the backend pays rewards (`rewardsEnabled`), which is off in dev. Several smaller features are still local. Full integration is **not** claimed.

## 1. Existing implementation audit

| Area | Found |
|---|---|
| Battles (app) | Single player against a random CMS "opponent" with simulated answers. Scored locally. The verdict **awarded 30 or 10 XP, 15 or 3 coins and weekly XP locally** (this conflicted with your rule that practice must not affect rankings; fixed). |
| Battles (backend) | Real human vs human. Create or join, server-side rounds, answer checking, timeouts, rewards through the ledger, history. No bot concept. |
| Leagues (app) | The CMS sample table with the learner's local weekly XP slotted in; "Week ends in 3 days" was hard-coded. |
| Leagues (backend) | Seasons, weekly ledger-based ranking, zones (promotion 7, demotion 5 from the Flutter constants), history. **Moving users between tiers is OFF** (`LEAGUE_PROMOTION_ENABLED`) until the rule is approved. |
| Achievements | App: mock list, two local thresholds. Backend: tracked a1, a4, a8, a9; a2 and a7 marked "needs battles / mock exams". |
| Exam rewards | Config said `xpPerCorrect`, all `null` (undecided). The app paid 5 XP per correct answer locally. |
| Integrity check | Did not look at the reward ledger. |

Conflicts with existing rules, as you asked me to report: (1) the old per-correct exam reward settings were replaced by your schedule; (2) the app's local battle and exam payments contradict "backend decides" and were removed from the server-paying path; (3) league promotion is deliberately off in the backend and I left it off.

## 2. Features integrated

**Exam rewards (backend, tested).** Completion 50 XP, plus 10 / 20 / 30 for 50-69 / 70-84 / 85-100 percent, no coins, two ledger rows per attempt (`exam_completion`, `exam_score_bonus`, source `exam_attempt`), written in the grading transaction. Exact comparisons with no rounding (69.99% is in the 50 band, 70 starts the 20 band); a score below zero earns 50. Nothing for an abandoned attempt (the server graded it after the deadline because nobody submitted), nor a submit with no answers. A submit that arrives late but from the learner is paid, because the answers were saved before the deadline. Retries and five concurrent submits pay once.

**Achievements (backend + Flutter).** The server now also measures a2 (a human battle win) and a7 (submitted full mocks with at least one answer). It evaluates after quiz completion, exam grading, battle completion and judgment reads, under the learner's stats row lock, stored once per learner. Reward amounts for achievements are still unset (none paid). The Flutter profile and collection screens show the server's progress when the server is authoritative. A newly earned achievement is announced once (the existing banner animation); what the account already earned is marked as known on first load so another device does not replay old unlocks.

**Battles (Flutter).** A new **real opponent** mode: join an open battle on the topic, or open one and wait (polling, cancelling after about a minute with an offer of practice). Questions come from the server without answers, the answer and the points come back after each answer, the opponent's score stays hidden as `?` until the battle ends, and the verdict, rounds, XP and coins come from the server result. A guest gets "Create an account to play real opponents"; offline gets "Cannot reach the server". Leaving a search cancels the open battle. The client sends only the chosen option, never a score or reward. **Practice vs sample opponent** stays local, is labelled, calls no battle API, and now awards nothing and never changes weekly XP.

**Leagues and leaderboards (Flutter).** When the server is authoritative the table shows real learners with the backend's ranks and zone, the backend's weekly points, the real "week ends in" time and the real participant count. Sample profiles (from the CMS list) fill the table up to 12 rows, only after the real learners, with "Sample profile" labels, no rank, and are excluded from counts, cut-off and zones. The league tier comes from the server. The Promotion screen says that moving between leagues is not switched on.

**Integrity check.** Read-only. New checks: stored XP equals the XP ledger and stored coins equal the coin ledger for every learner; ledger rows have a stats row; no negative totals; no duplicate ledger key; non-zero amounts; quiz, exam and battle rewards point at a completed source of the same learner; no exam paid over 80 XP; no exam paid coins; each achievement stored once. Details in section 6.

## 3. Features still local or demo

* **Everything above in Flutter is dormant until the backend pays rewards.** With `rewardsEnabled: false` (today) the app keeps its own sample league table, built-in achievement list and local totals, because the server's weekly points and progress are all zero then. Real battles do not depend on the flag.
* Promotion and demotion movement (backend rule off; your approval needed).
* The "stay order", "chests", "case card collection" and Mistakes notebook are local. Achievements a3, a5 and a6 depend on them and are not tracked.
* Battle history screens and `/me/battle-stats`, season history (`/me/league/history`): no screens call them.
* Practice opponents are CMS sample data, not a bot engine. Their answers are random.
* The Promotion screen's "+20 / +30 / +40 XP" hints are static text.
* Rank and percentile of exams are still estimates.

## 4. API mapping

| Feature | Endpoint | Flutter |
|---|---|---|
| Find, create, join, cancel a battle | `GET /battles?topic=`, `POST /battles`, `POST /battles/:id/join`, `POST /battles/:id/cancel` | `ArenaApi`, `BattleController.findOnline` |
| Round and answer | `GET /battles/:id/question`, `POST /battles/:id/answers` | `BattleController` |
| Result, history | `GET /battles/:id`, `GET /battles/:id/result`; history not called | `BattleController` |
| League status, standings | `GET /me/league`, `GET /leaderboards/league/:tier` | `ServerSync.pullArena` |
| Achievements | `GET /me/achievements` | `ServerSync.pullArena` |
| Totals | `GET /me` | existing |
| Not called yet | `/leagues/*`, `/leaderboards/weekly|global|monthly`, `/me/league/history`, `/me/battles`, `/me/battle-stats`, `/me/rewards`, `/me/streak` | none |

No new endpoints. Existing endpoints were not duplicated.

## 5. Reward rules (as implemented)

| Source | Rule | Where it is decided |
|---|---|---|
| Quiz | 10 XP per correct, +5 combo from the 3rd in a row, +10 once a day for the daily quiz, 2 coins per correct (existing config, **not** an approved rule) | `rewards.calculate` |
| **Exam** | **50 XP completion; +10 (50-69%), +20 (70-84%), +30 (85-100%); no coins; once per attempt; none if abandoned or empty** (approved) | `rewards.calculateExam` / `grantExam` |
| Battle | **Still undecided**: `REWARD_BATTLE_*` are unset, so a real battle pays nothing | `rewards.calculateBattle` |
| Achievements | none configured | `config.rewards.achievementRewards` |
| Practice battle | none, by design | not applicable |

Everything is gated by `REWARDS_ENABLED`, which I did not touch. Amounts for battles need your decision before real battles can pay.

## 6. Integrity check results

* Against the live dev database: **all checks pass** (including the new ledger checks).
* **Honest limit:** the dev database holds no learners, no ledger rows and no battles, so this pass proves the SQL runs and that an empty database is consistent, not that production data is. The new checks are proven by synthetic tests that create each kind of mismatch and confirm it is detected (`tests/integrity.test.js`).
* The check issues only `SELECT` (a test enforces it). **It is not yet reliable enough on real data:** run it against a copy of production first. Rewards must not be enabled for real users until it passes on that copy.

## 7. Test totals

* Backend `npm test`: **349 pass, 0 fail** (was 340). New: exam boundary and ledger tests, an abandoned and an empty submit, integrity ledger detection, a2/a7/a4 achievements, achievement-reward idempotency under concurrency, weekly leaderboard from the ledger, forged battle payload rejected.
* Flutter `flutter test`: **146 pass, 0 fail** (was 135). New `arena_server_test.dart` (11): league ranks, sample profiles unranked and uncounted, no league write, achievements once, online battle flow (join, server-scored rounds, hidden opponent score, backend result, only the choice is sent), open-and-wait, no opponent, guest and offline messages, leaving a search, practice stays local and pays nothing.
* `flutter analyze lib test`: no issues.
* Live dev backend with two disposable accounts (deleted; all tables back to 0 rows): achievements list, exam start, bulk answers, submit, duplicate submit, battle open, create, join, question without answer, league status, weekly board. A **full battle played to the end** was not run live (covered in-process); and the Flutter app was not run against the live server. Rewards were off live, so exam payments were exercised only in the in-memory tests.
* Account switching and multi-session behaviour are covered by `server_sync_test.dart` from the previous phase; I did not add new ones.

## 8. Outstanding issues

1. **Product decisions needed:** battle rewards (win, draw, loss amounts); promotion and demotion (turn on `LEAGUE_PROMOTION_ENABLED`?); achievement rewards; whether guests may play real battles (`allowAnonymous`, now they cannot).
2. The server awards battle points flat per correct answer, so the app's old speed bonus is gone for real battles.
3. A real battle the learner abandons mid-way is lost by the backend's timeouts, with no reward. The client has no forfeit call.
4. If both players finish while the other client is offline, the loser sees the result only when they return (the result polling is bounded to about 80 s).
5. The league board returns the top 50 only; a learner outside it sees their rank from `/me/league` but not their row.
6. `Sample` rows come from the CMS content list, so a CMS edit changes them.
7. The weekly league ranks by ledger XP, so it is empty while rewards are off.

## 9. Remaining production-readiness tasks

1. Decide section 8 item 1.
2. Run `npm run check:integrity` on a copy of production data and fix any finding.
3. Enable `REWARDS_ENABLED=true` in a staging environment first; run a full battle between two real devices, an exam at each score band, and a quiz; compare with `check:integrity`.
4. Build screens for battle history, season history and the CMS items from earlier reports.
5. Real-device pass: two phones, airplane-mode during a battle and an exam.
6. Then the Supabase cutover steps in the Step 7+8 report. `.env`, `AUTH_ALLOW_SUPABASE`, migrations, the Supabase project, `D:\DWS\nyaya-kural` and Git were not touched. No migration was needed.

The dev backend on port 5000 was restarted by me and is running the new code.
