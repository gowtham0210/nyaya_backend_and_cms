# Nyaya Kural – implementation plan (frontend only)

## 1. Inputs inspected
* **Design handoff** (repo root, untouched): `index.html`, `screens/` (41 HTML), `screenshots/`, `assets/app` (16 PNG), `fonts/` (woff2), `design-tokens.json`, `Nyaya kural ui design.pdf`, `source/`.
* **Reference app** `D:\DWS\nyaya_v2` (read-only): Flutter 3.47 / Dart 3.13, feature-first folders, Riverpod 3 (`flutter_riverpod`), `go_router` 18 with a `StatefulShellRoute`-style bottom nav, `material_ui` (used instead of `flutter/material.dart`), `flutter_animate`, `confetti`, `intl`, `shared_preferences`. Its feature list: onboarding, auth, home, journey (lesson path), quiz, review (mistakes), mock exams (dashboard, instructions, attempt, result, review, history), constitution, daily tip, legal updates + saved library, leaderboard, chat (Ask AI), search, profile, settings, premium, reminders.
* The older `D:\DWS\Nyaya` repo is an early prototype of the same product (Firebase phone auth, quiz, onboarding); not used for the stack.

## 2. Stack used here (identical to nyaya_v2, minus everything that talks to a server)
`flutter_riverpod ^3.4`, `go_router ^18`, `material_ui ^1.8`, `flutter_animate`, `confetti`, `intl`, `shared_preferences`.
Not included on purpose: firebase, http/api client, secure storage, sentry, notifications, audio, video (all backend / platform services).

## 3. Design system → code
| Design | Flutter |
|---|---|
| `design-tokens.json` colours | `core/theme/app_colors.dart` (light + dark) |
| type scale | `core/theme/app_text.dart` (Plus Jakarta Sans headings, Inter body, Noto Sans Devanagari for Hindi) |
| woff2 fonts | converted to TTF by `tool/build_fonts.py` into `assets/fonts/` |
| Material Symbols Rounded (wt 500, fill only for active) | subset font generated from the icons referenced in code; `Sym('name')` widget |
| `assets/app/*.png` | referenced in place via pubspec (`Img` constants in `core/constants/assets.dart`) |

## 4. Architecture
```
lib/
  app/        app.dart, router.dart, routes.dart, shell.dart (5-tab nav)
  core/       theme/, constants/, widgets/ (reusable), services/, l10n/, utils/
  data/       models/, mock/ (all dummy data), repositories/ (interfaces + mock impls)
  features/   <feature>/{application (providers), presentation (screens, widgets)}
```
Screens only talk to Riverpod providers → repositories (interfaces). Swapping `Mock*Repository` for an API implementation later is a one-line provider override; no screen changes.

## 5. Screen inventory
**Design (41):** onboarding ×6, home ×4 states, quiz ×4, results ×3, mistake review ×5, practice ×3, discover ×3, league ×3, battle ×4, profile ×3, pro ×3.

**Added in the same theme (features of the existing app / the brief that the design does not draw):**
splash · sign in · sign up · OTP · forgot / reset password · notifications · global search · Ask Senior (full chat) · lesson path (full) + lesson intro · Constitution & Indian Laws library (acts → parts/sections → section detail) · daily legal tip detail · High Court updates feed + filters · legal news / articles + article detail · saved content / bookmarks (tabs) · flashcards · old → new law · CLAT practice hub · AIBE practice hub · passage-based questions · mock exam dashboard · exam instructions · exam attempt (timer, palette, mark for review, passages, submit sheet) · result + section analysis · answer review · mock history · edit profile · language selection · notification settings · about / privacy / terms / help · delete-account dialog · feedback / report-question sheet.

## 6. Interactions (all local state)
Navigation everywhere; search + filters; tabs; bookmarks; read/unread; language switch (English/Hindi chrome, Hindi content in the rights pack); profile editing; settings toggles (persisted with shared_preferences); mock exams (timer, palette, review marks, submit, scoring with negative marking, history); quiz (select, check, explanations, XP, streak, hearts-free); leagues; battle; paywall plan selector.

## 7. Verification
`flutter analyze`, widget tests (router smoke + exam scoring), `flutter build web`, `flutter build apk --debug`.
