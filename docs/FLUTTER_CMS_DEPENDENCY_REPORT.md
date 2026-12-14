# Flutter CMS dependency report

Status: audit only. Nothing has been deleted or changed. Branch `feature/nyaya-kural-backend`.

The old Flutter CMS is launched through `lib/main_cms.dart`. It is being replaced by the React CMS in `cms-web/`.
This report separates what only the old CMS uses from what the Flutter **learner app** still needs.

## 1. Files used only by the old Flutter CMS (candidates for removal later, after approval)

| File | Why it is CMS-only |
|---|---|
| `lib/main_cms.dart` | CMS entry point. Nothing else imports it. |
| `lib/cms/cms_shell.dart`, `cms_login.dart`, `cms_store.dart`, `cms_widgets.dart` | CMS shell, login, state store, widgets |
| `lib/cms/cms_content_screens.dart`, `cms_judgments_screen.dart`, `cms_laws_screen.dart`, `cms_more_screens.dart`, `cms_question_picker.dart` | CMS editing screens |
| `lib/cms/cms_bulk_dialog.dart`, `cms_excel.dart`, `cms_download.dart` | Excel bulk upload and file download (browser only) |
| `test/cms_login_test.dart`, `test/excel_io_test.dart` | Tests for CMS login and Excel I/O |
| `tool/cms_server.dart` | Old local dev content server (no auth, open CORS). Only referenced in old docs. |
| `pubspec.yaml`: `excel`, `file_picker`, `web` | Imported only by `lib/cms/cms_bulk_dialog.dart`, `cms_excel.dart`, `cms_download.dart` and `test/excel_io_test.dart` |

No file outside `lib/cms/` imports anything in `lib/cms/` (checked with grep), except `lib/main_cms.dart`.

## 2. Files the learner app needs (keep, even though the name says "cms")

| File | Used by | Why it must stay |
|---|---|---|
| `lib/data/cms_data.dart` | `lib/data/repositories/cms_content_source.dart`, `content_source.dart` | Parses the published CMS document for the learner app |
| `lib/data/repositories/cms_content_source.dart` | `lib/main.dart` | Loads published content when the learner app starts |
| `lib/data/remote/cms_remote.dart` | `learner_sync.dart`, `cms_content_source.dart`, `test/backend_auth_test.dart`, `test/quiz_server_test.dart` | The learner app's content fetch and profile PATCH. The admin methods in it (`fetchFull`, `push`, `isAdmin`, `fetchUsers`, `deleteUser`) are CMS-only, but the file is shared. |
| `lib/data/remote/backend_auth.dart`, `token_store.dart`, `api_config.dart` | Learner auth, sync, quiz, exam and arena clients | Core of the backend integration |
| `lib/data/models/*`, `core/theme/*`, `core/widgets/*`, `state/app_state.dart` | Learner screens | The CMS imports these, not the other way round |

## 3. Direction of dependency

The old CMS depends on shared learner code (models, theme, widgets, `BackendAuth`). The learner app does not depend on
`lib/cms/`. So the CMS files can be removed without breaking the learner app, once these steps are done:

1. Delete `lib/cms/*`, `lib/main_cms.dart`, `test/cms_login_test.dart`, `test/excel_io_test.dart`.
2. Remove `excel`, `file_picker`, `web` from `pubspec.yaml` and regenerate `pubspec.lock`.
3. Split the admin-only methods out of `cms_remote.dart` (optional tidy-up).
4. Run `flutter analyze` and `flutter test` to confirm the learner app still passes (last result: 146 passed).

## 4. Conflict with `origin/main`

`origin/main` (commit `6c70dfa`) already deleted `lib/cms/*`, `main_cms.dart` and added `cms-web/`. Our branch modifies
those Flutter CMS files, so a pull request will show modify/delete conflicts. Resolving it means accepting the
deletion for the files in section 1 and keeping our changes to the shared files in section 2.

## 5. Not done, by your instruction

No Flutter CMS file has been deleted or edited.
