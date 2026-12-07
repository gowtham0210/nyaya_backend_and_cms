# Nyaya Kural – UI handoff

Design package for building the Nyaya Kural mobile app: 41 screens across 11 flows, with all custom artwork, fonts and design tokens.

Start with `index.html` (a clickable gallery of every screen) or `Nyaya kural ui design.pdf` (the same screens laid out for review).

## What's in this folder

| Path | What it is |
|---|---|
| `index.html` | Gallery of every screen, grouped by flow. Click one to open its HTML. |
| `screens/` | One static HTML file per screen, laid out at 390 × 844 (iPhone-size, CSS px). Open in Chrome and inspect for exact spacing, colours and text. |
| `screenshots/` | A 2× PNG of every screen, named the same as the HTML files. |
| `assets/app/` | The images exactly as the screens use them (256 px, transparent PNG; owl avatar 128 px). |
| `assets/source-1024/` | The same artwork at 1024 px, transparent, for export to iOS/Android asset sizes. |
| `fonts/` | Plus Jakarta Sans, Inter, Noto Sans Devanagari and Material Symbols Rounded (woff2). |
| `design-tokens.json` | Colours (light, dark, league tiers), type scale, radii, spacing and sizes. |
| `Nyaya kural ui design.pdf` | Review PDF of all screens. |
| `source/` | The editable design-canvas files, for continuing the design in another Claude account. See `source/HOW TO EDIT.md`. |

The HTML is a static snapshot for reference, not production code. Rebuild the screens as components in your app framework (Flutter, React Native or native) using the tokens.

## Design rules

- **Palette:** purple `#5B3FD9` is the primary colour. Yellow `#FFC83D` is for the main start/reward button and XP only, always with dark ink `#1E1B3A` text.
- **Meaning-only colour:** mint `#2BC48A` = correct/success; coral `#FF6B5B` = streak at risk; `#FF4D6D` = wrong answer.
- **No tinted pill badges.** Statuses use white cards, plain text, a small coloured dot, or a solid fill (agreed during design review).
- **Icons:** custom artwork for the key game items (league badges, streak flame, coin, chest, owl, practice tiles). Material Symbols Rounded (weight 500) for all small interface icons; filled only for the active tab and key stats.
- **Touch targets:** at least 44 × 44 px. Primary buttons are 56 px tall.
- **Section references:** written as "Sec. 100", never with the § symbol.

## Components to build

Bottom navigation (5 tabs) · header stats (league badge, streak, coins, bell) · daily quiz hero card with goal ring · lesson path · league snippet and full table with promotion/demotion zones · quest rows · quiz option (default, selected, correct, wrong) · feedback bottom sheet · Ask Senior chat (bubbles, source chips, follow-up chips, input with mic) · stat tiles · list rows with toggles · filter chips · onboarding option card and 5-step progress bar · battle scoreboard with timer ring · paywall plan selector.

## Mascot: Senior the owl

Four poses in `assets/`: wave (onboarding, intros), think (tough results, mistakes, loading), celebrate (wins, rewards), point (tips, reminders). Use `owl-avatar` (head and collar) at sizes below 48 px.

## Before launch

1. **Missing art:** District Court, Sessions Court, Supreme Court and Constitution Bench league badges (placeholders in League screens), XP bolt, Flashcards and Bookmarks icons.
2. **Placeholders:** paywall prices (₹[price]) and the weekly news headlines in Discover.
3. **Sample data:** names, ranks, XP, scores and counts are illustrative.
4. **Legal review:** have a lawyer check every question, explanation and the Know your rights pack. References were checked against BNS, BNSS and the Constitution during design.
5. **App stores:** subscriptions must use Google Play / App Store billing and show price and renewal terms before purchase.

## Fonts and licences

Inter, Plus Jakarta Sans and Noto Sans Devanagari are under the SIL Open Font License; Material Symbols is under Apache 2.0. All are free for commercial apps.

## Screen list

| Flow | Screen | File |
|---|---|---|
| 1 · Onboarding | Onboarding 1 – welcome | `screens/01-onboarding-1-welcome.html` |
| 1 · Onboarding | Onboarding 2 – language | `screens/02-onboarding-2-language.html` |
| 1 · Onboarding | Onboarding 3 – goal | `screens/03-onboarding-3-goal.html` |
| 1 · Onboarding | Onboarding 4 – exam and daily goal | `screens/04-onboarding-4-exam-and-daily-goal.html` |
| 1 · Onboarding | Onboarding 5 – first win, save progress | `screens/05-onboarding-5-first-win-save-progress.html` |
| 1 · Onboarding | Onboarding 6 – reminders | `screens/06-onboarding-6-reminders.html` |
| 2 · Home | Home – default (scrolled, full length) | `screens/07-home-default-scrolled-full-length.html` |
| 2 · Home | Home – streak at risk (evening) | `screens/08-home-streak-at-risk-evening.html` |
| 2 · Home | Home – daily goal complete | `screens/09-home-daily-goal-complete.html` |
| 2 · Home | Home – day 1, new user | `screens/10-home-day-1-new-user.html` |
| 3 · Quiz question and answer | Quiz – question, option selected | `screens/11-quiz-question-option-selected.html` |
| 3 · Quiz question and answer | Quiz – correct answer | `screens/12-quiz-correct-answer.html` |
| 3 · Quiz question and answer | Quiz – wrong answer | `screens/13-quiz-wrong-answer.html` |
| 3 · Quiz question and answer | Quiz – Why? Ask Senior | `screens/14-quiz-why-ask-senior.html` |
| 4 · Results | Results – good score | `screens/15-results-good-score.html` |
| 4 · Results | Results – tough score | `screens/16-results-tough-score.html` |
| 4 · Results | Results – share card | `screens/17-results-share-card.html` |
| 5 · Mistake review | Review 1 – intro | `screens/18-review-1-intro.html` |
| 5 · Mistake review | Review 2 – new question on the same rule | `screens/19-review-2-new-question-on-the-same-rule.html` |
| 5 · Mistake review | Review 3 – fixed | `screens/20-review-3-fixed.html` |
| 5 · Mistake review | Review 4 – still tricky | `screens/21-review-4-still-tricky.html` |
| 5 · Mistake review | Review 5 – summary | `screens/22-review-5-summary.html` |
| 6 · Practice | Practice – main (full length) | `screens/23-practice-main-full-length.html` |
| 6 · Practice | Practice – subject: BNS (full length) | `screens/24-practice-subject-bns-full-length.html` |
| 6 · Practice | Practice – mistakes notebook (full length) | `screens/25-practice-mistakes-notebook-full-length.html` |
| 7 · Discover | Discover – feed (full length) | `screens/26-discover-feed-full-length.html` |
| 7 · Discover | Discover – judgment detail (full length) | `screens/27-discover-judgment-detail-full-length.html` |
| 7 · Discover | Discover – know your rights pack (full length) | `screens/28-discover-know-your-rights-pack-full-length.html` |
| 8 · League | League – weekly table (full length) | `screens/29-league-weekly-table-full-length.html` |
| 8 · League | League – tier ladder | `screens/30-league-tier-ladder.html` |
| 8 · League | League – Sunday promotion | `screens/31-league-sunday-promotion.html` |
| 9 · 1v1 Courtroom Battle | Battle 1 – lobby | `screens/32-battle-1-lobby.html` |
| 9 · 1v1 Courtroom Battle | Battle 2 – match found | `screens/33-battle-2-match-found.html` |
| 9 · 1v1 Courtroom Battle | Battle 3 – live round | `screens/34-battle-3-live-round.html` |
| 9 · 1v1 Courtroom Battle | Battle 4 – verdict (win) | `screens/35-battle-4-verdict-win.html` |
| 10 · Profile | Profile – main (full length) | `screens/36-profile-main-full-length.html` |
| 10 · Profile | Profile – achievements and case cards | `screens/37-profile-achievements-and-case-cards.html` |
| 10 · Profile | Profile – settings (full length) | `screens/38-profile-settings-full-length.html` |
| 11 · Pro | Pro 1 – daily limit reached | `screens/39-pro-1-daily-limit-reached.html` |
| 11 · Pro | Pro 2 – paywall | `screens/40-pro-2-paywall.html` |
| 11 · Pro | Pro 3 – welcome to Pro | `screens/41-pro-3-welcome-to-pro.html` |
