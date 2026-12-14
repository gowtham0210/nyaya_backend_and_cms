# Nyaya Kural – Backend Requirements Analysis (new Flutter UI)

**Status:** DRAFT for review. Nothing here is implemented. No business API exists yet; only `GET /api/v1/health`.
**Source of truth:** `D:\DWS\nyaya-kural` (Flutter app, `main` @ `3d56932`), analysed read-only.
**Reference only (read-only):** `D:\DWS\nyaya_backend` (older Express + MySQL), `D:\DWS\nyaya_v2` (older NestJS + Drizzle/Postgres backend and Next.js CMS).

Legend used across all docs:

| Tag | Meaning |
|-----|---------|
| **[C] Confirmed** | Directly visible in the Flutter code (a screen, model field or state rule). |
| **[A] Assumption** | Needed by a real backend but NOT specified by the UI. Needs your approval. |
| **[Q] Question** | Cannot be decided from the code; needs an answer from you, your sir or the CMS developer. |

---

## 1. What the app is

A gamified Indian-law learning and exam-prep app (CLAT, AIBE, Judiciary, LLB, CS/CA, "just curious"). Flutter 3.47, Riverpod 3, go_router, English + Hindi UI. Per `docs/APP_README.md` it is **frontend only: all content is mock data, there is no backend, auth, OTP, CMS or API.** State is local (Riverpod) and only settings, profile edits and bookmarks persist via `shared_preferences`.

**The integration seam already exists [C]:** the UI reads all content through `AppContent` / `ContentSource` (`lib/data/repositories/content_source.dart`). A real API-backed `ContentSource` can replace `MockContentSource` in `main.dart` without touching screens. User state (progress, attempts, library) is currently held in Riverpod notifiers and will need repository interfaces added by the Flutter side.

Content volume in the mock data (what the CMS must be able to hold): 6 goals, 6 subjects, 6 chapters / 19 lessons, ~81 subject questions plus CLAT passage questions, 7 passages, 7 law acts (COI, BNS, BNSS, BSA, ICA, RTI, CPA) with ~70 sections, 6 judgments, 12 feed items, 3 rights packs (EN+HI), 6 daily tips, 12 flashcards, 20 old→new law mappings, 5 case stories, 4 maxims, 9 achievements, 6 case cards, 6 mock exams, 6 clat/aibe practice sets, 30 league entries, 4 battle opponents, 7 notifications.

---

## 2. Screen and module inventory [C]

Derived from `lib/app/routes.dart` and `router.dart` (every route has a screen).

| # | Module | Screens | Source |
|---|--------|---------|--------|
| 1 | **Splash and onboarding** | Splash, Welcome, Language, Goal, Plan (exam date + daily goal), First win (mini quiz + "save progress"), Reminders | `onboarding_screens.dart` |
| 2 | **Auth** | Sign in, Sign up, OTP, Forgot password, Reset password | `auth_screens.dart` |
| 3 | **Home** (tab 1) | 4 variants: day-1, regular, streak-at-risk, goal-done (reward chest) | `home_screen.dart` |
| 4 | **Practice** (tab 2) | Practice hub, Subject, Mistakes notebook, Flashcards, Old vs New law, CLAT hub, AIBE hub, Search | `practice_screens.dart`, `tools_screens.dart` |
| 5 | **Learn** | Learning path, Chapter / lesson sheet | `learn_screens.dart`, `lesson_sheet.dart` |
| 6 | **Laws library** | Laws list, Act detail, Section detail | `laws_screens.dart` |
| 7 | **Quiz engine** | Quiz, per-question feedback, Result + share card, Ask Senior (chat) | `quiz_*.dart`, `chat_widgets.dart` |
| 8 | **Mistake review** | Review intro, session, summary | `review_screens.dart` |
| 9 | **Discover** (tab 4) | Feed, Judgment detail, Rights pack, Article detail, High Court list, News list, Tips list, Tip detail, Saved (tabs) | `discover_screens.dart` |
| 10 | **Arena** (tab 3) | Weekly league, All leagues, Battles tab, Promotion status, Battle lobby, Match found, Live battle, Verdict | `arena_screens.dart` |
| 11 | **Mock exams** | Dashboard, Instructions, Timed attempt (palette, mark for review, submit sheet), Result with section analysis, Answer review, History | `mock_screens.dart` |
| 12 | **Profile** (tab 5) | Profile, Collection (achievements + case cards), Edit profile, Settings, Language, Exam goal, Notification settings, Notification inbox, Legal (help, terms, privacy, about) | `profile_screens.dart` |
| 13 | **Pro** | Paywall (limit / general), Pro welcome | `pro_screens.dart` |

Five bottom tabs: Home, Practice, Arena, Discover, Profile.

---

## 3. User interactions and forms [C]

### Forms and input fields

| Form | Fields | Client validation seen in code |
|------|--------|--------------------------------|
| Sign in | email-or-mobile, password; buttons: Google, OTP | identity valid (email or 10-digit mobile); password ≥ 6 chars |
| Sign up | name, email-or-mobile (or mobile only), password, terms checkbox | name ≥ 2 chars; identity valid; password ≥ 6; terms accepted |
| OTP | 6-digit code, resend (30 s timer) | 6 digits |
| Forgot password | email-or-mobile | valid identity; "Check your inbox" screen after send |
| Reset password | new password, confirm | must match |
| Edit profile | full name, username/handle, city, school/college, bio (max 80), email, phone | name ≥ 2; email format if present; handle auto-prefixed `@` |
| Onboarding | language (en/hi), goal (6 options), exam timeline (52 / 400 / 0 days), daily goal minutes, reminder time | none |
| Settings | theme, language, exam goal, exam days (±7), explanation style (exam/simple), reminder time, sound, haptics, daily goal minutes, 5 notification toggles | none |
| Report a question | reason (5 fixed reasons) | reason required |
| Ask Senior | free-text message | non-empty |
| Search (global, laws, act, feed, old-new) | free-text query + filters | none |

### Actions that change data

Sign in/up/out, delete account; edit profile; change settings; complete onboarding; answer a quiz question and finish a quiz (XP, coins, streak, lesson completion); use lifelines (50-50, adjourn, audience poll); record / change / remove mistakes (needsWork → checking → fixed); bookmark and un-bookmark (questions, law sections, feed items, judgments, tips); mark read/unread; mark notifications read / all read; open reward chest (+25 coins); use a Stay Order; battle (find match, play 5 rounds, award XP/coins); submit mock exam (scoring, rank, percentile, history); start/stop Pro; report a question; Ask Senior messages; share result (client share sheet).

---

## 4. Dummy vs genuinely backend-dependent

### 4.1 Content that must come from the server (read) [C]

All of `AppContent`: goals, subjects + study units, chapters + lessons, questions, passages, flashcards, old→new mappings, tips, law acts + sections, judgments, feed (High Court / Supreme Court / news / article / bill), rights packs (EN+HI), case stories, maxims, achievement definitions, case-card definitions, mock exams + sections, practice sets (CLAT/AIBE), notification content, league table, battle opponents.

### 4.2 Content that is created / updated / deleted [C]

By the learner: profile, settings, progress, quiz results, mistakes, bookmarks, read state, notification read state, mock attempts, battle results, reports, chat messages, account deletion, subscription.
By staff (CMS) **[A]**: every content type in 4.1. The UI contains no admin screens; CMS scope is **[Q]**.

### 4.3 Per-feature status

| Feature | Today in Flutter | Needs backend? |
|---------|------------------|----------------|
| Auth (email/mobile + password, OTP, Google, reset) | UI only; `signedIn` is a local boolean. OTP accepts any 6 digits. | **Yes** |
| Profile (name, handle, city, college, bio, email, phone) | Local, persisted in prefs | **Yes** |
| Settings (theme, lang, reminders, toggles, goal, exam days) | Local prefs | Sync **Yes**; theme/sound/haptics can stay local |
| Content (all modules) | `lib/data/mock/*` | **Yes** (read APIs + CMS) |
| Quiz scoring, XP, coins, streak | Computed client-side (`QuizController`, `ProgressNotifier`) | **Yes**, server must own the rules |
| Daily progress (minutes, XP, questions today, chest) | Local, seeded with fake numbers | **Yes** |
| Mistakes notebook | Local, seeded with 12 fake entries | **Yes** |
| Bookmarks / read state | Local prefs, seeded | **Yes** (cross-device) |
| Notifications inbox | 7 mock items; read set is in memory | **Yes** (+ push) |
| Achievements and case cards | Static definitions with fake progress; two unlock rules in client | **Yes** |
| Weekly league (table, promotion zone top 7, demotion bottom 5, tiers) | Fake 30-person table + user's weekly XP | **Yes** |
| Stay orders | Local counter (1) | **Yes** |
| Battles | Simulated opponent (random pick, 62 % correct, random timing) | **Yes** if real PvP **[Q]** |
| Mock exams (list, instructions, attempt, scoring, history) | Local scoring; rank/percentile are formulas; participants hard-coded | **Yes** |
| Ask Senior | Canned keyword replies (`SeniorBrain`) | **Yes** (AI/RAG) **[Q]** |
| Pro / paywall | Local `isPro` toggle; "Demo build: no payment is taken" | **Yes** (payments) **[Q]** |
| Free daily limit (3 sets) | Local counter | **Yes** to be enforceable |
| Report a question | Toast only | **Yes** |
| Search | Client-side over local lists | Server search **[A]** once content is large |
| Share result / judgment | Client share sheet (fake) | Mostly client; public share URL **[Q]** |
| Followers / following counts | Displayed; no follow UI found (only `addFollowing` method) | **[Q]** is there a social graph? |
| Legal pages (help, terms, privacy, about) | Hard-coded text | CMS or static **[A]** |

### 4.4 Can remain frontend-only [C]

Theme mode, sound effects, haptics, animations, coin-fly animation, confetti, language chrome strings (`l10n/strings.dart` EN/HI UI translations), "Home demo controls" (should be removed in production), quiz lifelines mechanics (50-50 hiding, adjourn reordering, poll display), question palette / timer UI, Android/iOS reminder scheduling (local notification, unless server push is chosen **[Q]**), share-sheet rendering, "Reset demo data".

---

## 5. Business rules found in the client that the server must own [C]

These are hard-coded in Dart today. Server-authoritative rules prevent cheating and keep devices consistent. **Confirm each value.**

| Rule | Current client value | Where |
|------|----------------------|-------|
| XP per correct answer | 10 (`xpPerCorrect`); +5 bonus when combo ≥ 3; daily quiz +10 bonus | `quiz_state.dart` |
| Coins per quiz | 2 × correct answers | `progress_state.dart` |
| Streak | +1 on first completed quiz each day | `progress_state.dart` |
| Reward chest | +25 coins, once per day after goal complete | `home_screen.dart` |
| Battle reward | win: +30 XP, +15 coins; loss: +10 XP, +3 coins | `arena_screens.dart` |
| Battle format | 5 rounds, 15 s each; points 10 + secondsLeft/3 for a correct answer | `battle_state.dart` |
| Mock scoring | +1 correct; negative 0.25 (CLAT) / 0 (AIBE) wrong | `exam_scoring`, `mock_exams.dart` |
| Mock rank/percentile | **Fake formula** (percentile = 8 + ratio × 90); real ranking needs real data | `exam_state.dart` |
| Mock XP | 5 × correct | `exam_state.dart` |
| Free daily limit | 3 practice sets; exempt: daily, review, warm-up | `quiz_plans.dart` |
| Mock gating | `freeToAttempt` flag per exam; Pro unlocks the rest | `mock_screens.dart` |
| League | Weekly; promotion top 7, demotion bottom 5 of 30; 6 tiers: Tribunal, District, Sessions, High, Supreme, Constitution Bench; weekly XP decides rank | `league_state.dart`, `media.dart` |
| Career rank | `lifetimeXp ÷ 4000` → Law Student / Junior Advocate / Advocate / Senior Advocate / Judge | `profile_screens.dart` |
| Achievement unlocks | Streak ≥ 7 ("Week warrior"), coins ≥ 1000 ("Coin collector"); others show progress/target only | `app_state.dart`, `mock_discover.dart` |
| Pro plans | Yearly ₹1,499, Quarterly ₹599, Monthly ₹299, 7-day trial | `pro_screens.dart` |
| Pro perks | Unlimited sets, all mocks/papers, unlimited Ask Senior, detailed analysis, stay orders and streak freeze | `pro_screens.dart` |
| Reminder default | 20:00; "Judgment of the day" 09:00 | state / settings |

---

## 6. Backend functionality required per module

| Module | Backend functionality |
|--------|-----------------------|
| Auth | Register, login (email or mobile + password), OTP send/verify, Google sign-in, token refresh, logout, forgot/reset password, delete account |
| Onboarding | Save goal, language, exam timeline, daily goal, reminder prefs to the user; first-win result recorded as a normal quiz result |
| Home | One aggregate read: today's progress, streak, daily-goal state, recommended daily quiz, judgment of the day, chest status; open chest |
| Practice / Subject | Subjects with per-user mastery/accuracy; questions by subject; quiz session start and finish |
| Learn | Chapters, lessons, per-user completion |
| Quiz | Serve question sets; accept answers; compute XP/coins/streak; record mistakes; question stats (`chosenPct` for the audience poll); report question |
| Review | Mistakes list by status; change status; similar question |
| Flashcards / Old-New / Tips | Read APIs filtered by subject / regime |
| Laws library | Acts, sections (plain text, statutory text, old reference, example, keywords), search |
| Discover | Feed (filter by kind/court/unread), judgments, rights packs (EN/HI), articles, case stories, maxims |
| Saved / read | Toggle bookmark by (type, id); toggle read; list saved by type |
| Arena | Current league + weekly table; all tiers; promotion status; stay order use; battle matchmaking and results |
| Mock exams | List exams, instructions, start attempt, save answers/marks, submit, score, section analysis, rank/percentile, history, answer review |
| Profile | Stats (streak, XP, league, accuracy), achievements, case cards, edit profile |
| Settings / notifications | Get/put settings, inbox list, mark read, push device tokens **[A]** |
| Pro | Plans, purchase/verification, status, restore, cancel **[A]** |
| Ask Senior | Chat message → answer with sources + follow-ups **[Q]** |
| Admin/CMS | CRUD + publish workflow for each content type **[A]** |

---

## 7. What the older projects offer (read-only evaluation)

### `D:\DWS\nyaya_backend` (older)
- Express 5 + **MySQL** (`mysql2`), Firebase Admin auth, JWT, bcrypt, cookies. Endpoints for auth, users/progress/streak/achievements, categories/quizzes/quiz-attempts, and a small onboarding API.
- **Not a fit:** database is MySQL (we use PostgreSQL), model is "categories → quizzes → attempts", which does not match the new UI. **Reusable ideas only:** token refresh handling, pagination and serializer utilities, error-handler patterns.

### `D:\DWS\nyaya_v2` (older, largest)
- **NestJS 12 + Drizzle ORM + PostgreSQL**, ~25 migrations, OpenAPI at `/v1`, Next.js CMS. Includes: auth (register, session, refresh, password reset, staff setup), taxonomy (subjects, topics, acts), question lifecycle (draft → review → approved → published → retired with review decisions and audit log), bulk import jobs (CSV/XLSX), news and daily-tip editorial workflow, constitution sync, exam blueprints / papers / attempts, leagues, coin ledger, chests, premium memberships, bookmarks, content reports, rate limits.
- **Different product design:** journey/level map, energy system, 6 languages, "Case Path" levels. The new UI has no energy; it has Arena battles, Stay Orders, rights packs, case cards, and only EN/HI.
- **Reusable as reference, after approval (not copy-paste):**

| Idea in nyaya_v2 | Fit with new UI |
|------------------|-----------------|
| Editorial lifecycle for content (draft → review → published → retired) + audit log | Good fit for CMS **[A]** |
| Refresh-token + password-reset-code design | Fits auth |
| Coin ledger (append-only) | Good fit: coins, rewards, chest |
| League cohorts + memberships | Fits weekly league concept |
| Bookmarks, content reports | Fit |
| Exam blueprints / papers / attempts + scoring rules | Partial: new UI mock exams are simpler |
| Import jobs (CSV/XLSX) | Useful for loading 100s of questions |
| Energy ledger, 6-language question translations, journey sessions | **Do not reuse** |
| Duels (`0015_duels`) | Review against the new battle design **[Q]** |

- The two older apps were not modified.

---

## 8. Proposed implementation order (after approval)

1. **Decisions** (section 9) and repository arrangement confirmed.
2. Database: migration tooling + core schema for **identity + content** (only approved tables).
3. **Auth** (register, login, refresh, logout, reset, delete) + `GET/PATCH /me` + settings.
4. **Read-only content APIs** (subjects, questions, lessons, laws, discover, tips, flashcards, old-new, rights, goals) and a seed/import path, so Flutter can swap `MockContentSource` for an API source. First visible milestone.
5. **Quiz + progress engine**: sessions, answer checking, XP/coins/streak, mistakes, daily limit, chest.
6. **Library**: bookmarks, read state, notifications inbox, reports.
7. **Mock exams**: exams, attempts, scoring, history.
8. **Arena**: weekly league (scheduled job), stay orders, then battles.
9. **Profile extras**: achievements, case cards.
10. **CMS admin APIs** for each content type (can start in parallel with 4 once the CMS developer confirms scope).
11. **Pro / payments**, **Ask Senior (AI)**, **push notifications**: last; each depends on an external provider decision.

---

## 9. Missing information / decisions needed

**Repository and process**
1. Confirm repo arrangement. Flutter app is `D:\DWS\nyaya-kural` (`gowtham0210/nyaya-kural`, branch `main` only). The backend is currently in `D:\DWS\nyaya_backend_and_cms` (`gowtham0210/nyaya_backend_and_cms`, **no commits yet**, branch `feature/nyaya-kural-backend` created locally). Is this the intended repo, and is the CMS developer working here or elsewhere?
2. IDs: keep the UI's string slugs (`bns-1`, `coi-3`, `puttaswamy`) as public IDs, or switch to UUIDs? (The Flutter code and tests use slugs.)

**Auth and users**
3. Sign-in methods to ship: email+password, mobile+password, OTP, Google? Which SMS/OTP provider and which email provider?
4. Is the app account-only, or guest-with-sync? (Onboarding "Save progress" and "first win" suggest guest first.)
5. Are there separate staff/admin accounts and roles (editor, reviewer, admin)? The Flutter app has none.
6. Followers/following: is there a social graph, or are these display-only?
7. Account deletion: hard delete or anonymise? Data-retention rules?

**Content and CMS**
8. CMS scope: which of the 4.1 content types will be managed in the CMS, and by which roles? Is a publish/review workflow required?
9. Content languages: only rights packs and UI strings are EN/HI today. Will questions, laws, tips, feed also be bilingual?
10. Source of laws text (India Code import vs manual) and legal-review requirements.
11. Do judgments, feed items and high-court updates get entered manually or ingested automatically?
12. Images/media: any uploads (feed images, avatars)? Storage choice.
13. Legal pages (terms, privacy, help): CMS-managed or static?

**Gameplay rules**
14. Confirm all values in section 5 (XP, coins, streak, limits, league sizes, tier ladder).
15. League: how are cohorts of 30 formed, when does the week roll over (Sunday night, which timezone), and what fills a cohort at launch (real users or bots)?
16. Battles: real-time PvP, asynchronous "challenge a friend", or bot opponents? (Determines whether WebSockets are needed.)
17. Mock exams: do rank and percentile come from real participants? How is `participants` computed?
18. Are questions' correct answers allowed to be sent to the client (current design) or must scoring be server-only? Server-only scoring is more secure but changes the Flutter flow (instant feedback needs a check call per answer).
19. "Daily quiz": fixed question list (5 hard-coded IDs today) or server-chosen per day/user?
20. Achievements and case-card unlock conditions: need a defined rule per item; only 2 are implemented in the client.

**Monetisation, AI, notifications**
21. Payment route: Google Play Billing / Apple IAP (store rules usually require it), Razorpay, or both? Are prices/plans CMS-configurable?
22. Ask Senior: which LLM/provider, retrieval source, per-user limits for free users, cost caps, moderation?
23. Push notifications: FCM/APNs? Server-scheduled (streak risk, judgment of the day, league) or local only?

**Database**
24. PostgreSQL version, host, credentials and migration tool (Drizzle / Knex / node-pg-migrate / plain SQL).
25. Is the database shared with the CMS developer's work? Who owns schema changes?
26. Hosting, environments, backups (not urgent).

---

## 10. Notes on the Flutter UI (informational, not modified)

- Mock data contains fake user progress (streak 12, 14,320 XP, 12 mistakes). Real users start from zero; the "Day 1" home variant covers that.
- `HomeDemo` controls and "Reset demo data" in Settings are demo-only and should not reach production.
- Pro screen states "Demo build: no payment is taken."
- `contentProvider` loads everything at start-up (`Future<AppContent> load()`); a full API swap needs either one big bootstrap endpoint or per-screen repositories. Recommend the Flutter side move to per-module repositories (pagination, caching) as the content grows. This is a Flutter-side note for the UI team.
- Auth/OTP default phone is hard-coded `+91 98765 43210`.
