# Nyaya Kural Flutter app (frontend build)

Frontend only. All content is mock data; there is no backend, database, CMS, API, auth or OTP. State is local (Riverpod) and settings and profile edits persist with `shared_preferences`.

## Run

```
flutter pub get
flutter run -d chrome          # or any device
flutter test
flutter analyze
flutter build web --release --no-tree-shake-icons
flutter build apk --debug
```

`--no-tree-shake-icons` is needed for web release: the Flutter icon tree-shaker runs out of memory on this machine. The app never uses `IconData`; icons come from its own subset font.

Icons are a font subset built from every icon name used in `lib/`. After adding a new `Sym('name')`, run `python tool/build_fonts.py` (needs `fonttools`, `brotli`). Unknown names assert in debug builds.

## Stack (same as the existing Nyaya app)

Flutter 3.47 / Dart 3.13, `material_ui`, `flutter_riverpod` 3 (Notifier), `go_router` 18 (StatefulShellRoute for the 5 tabs), `flutter_animate`, `confetti`, `intl`, `shared_preferences`.

## Structure

```
lib/
  main.dart                bootstrap, provider overrides
  app/                     app.dart, router.dart, routes.dart (all paths), shell.dart (tabs)
  core/
    theme/                 colours (+ light/dark Palette), type scale, ThemeData
    widgets/               reusable UI: buttons, cards, tabs, progress, sheets, scaffolds
    l10n/                  English / Hindi strings
    constants/             asset paths
  data/
    models/                plain Dart models
    mock/                  all dummy data, one file per area
    repositories/          ContentSource + AppContent (the seam for a future API)
  state/                   Riverpod notifiers: settings, user, progress, library, quiz, exam, battle, chat, league
  features/                one folder per area, screens only
```

UI never imports `data/mock`. It reads `AppContent` through `contentProvider`. To connect a backend or CMS, implement `ContentSource` and swap it in `main.dart`.

## Screens

Splash, welcome, language, goal, plan, first win, reminders · sign in, sign up, OTP, forgot and reset password · Home (4 variants: day 1, regular, streak at risk, goal done; Auto picks by time and progress, override in Settings > Demo controls) · Practice, subjects, mistakes notebook, review session and summary, flashcards, old vs new law, CLAT and AIBE hubs, search · Learning path and chapter lessons · Constitution and laws library with section detail · Quiz, feedback, result, Ask Senior chat · Discover (judgment of the day, tips, case stories, rights packs in English and Hindi, High Court updates, news and articles, article detail, saved with tabs) · Arena (weekly league, all leagues, battles, promotion, lobby, live battle, verdict) · Mock exams (dashboard, instructions, timed attempt with palette, mark for review and submit sheet, result with section analysis, answer review, history) · Profile, collection, edit profile, settings, language, goal, notification settings, notifications inbox, legal and help · Pro paywall, Pro welcome.

## Working interactions

Navigation, search, filters, tabs, bookmarks, read and unread, language switch, profile editing with validation, settings and theme (system, light, dark), quiz scoring with XP and streak, battle simulation, timed mock exams with negative marking, history, free daily limit that opens the paywall, Pro toggle, reset demo data.

## Tests

`test/exam_scoring_test.dart` checks scoring and data integrity. `test/router_smoke_test.dart` renders every route and runs a mock exam from instructions to result.
