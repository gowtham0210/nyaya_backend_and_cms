# React CMS: browser test checklist

Use this to click through the CMS yourself. Part A uses a disposable backend, so nothing real is touched. Part B repeats
the key steps on the shared dev database once you approve that.

## Part A: isolated backend (safe, nothing is saved)

### Setup

1. Terminal 1, start the throw-away backend (in-memory PostgreSQL, port 5055):
   ```
   cd backend
   node scripts/isolated-dev-server.js
   ```
   It prints the API address, an admin e-mail (`admin@isolated.test`) and a random password. The password exists only
   in that terminal. Stopping the process (Ctrl+C) discards everything.
2. Terminal 2, start the CMS pointed at it:
   ```
   cd cms-web
   $env:VITE_API_BASE_URL="http://127.0.0.1:5055/api/v1"; npm run dev     # PowerShell
   ```
   Open **http://localhost:8100** (use `localhost`, not `127.0.0.1`: the backend allows the origin exactly as written).
3. Open the browser developer tools, Network tab, and keep it visible. Every request should go to `127.0.0.1:5055`.
   Nothing should go to any other host.

### 1. Login

| Step | Expected |
|---|---|
| Sign in with a wrong password | Red error under the form, no console CORS error |
| Sign in with the admin e-mail and password | The CMS opens on the Dashboard. Network: `POST /auth/login` 200, then `GET /me/account` 200 |
| Reload the page (F5) | Still signed in (session is restored from storage) |
| (Optional) register a learner in the isolated API and sign in with it | "This account is not an admin of the CMS." |

### 2. Content loading

| Step | Expected |
|---|---|
| Look at the left sidebar | Status line shows "● Saved to the server" |
| Open Questions, Flashcards, Daily tips, Old → New law, Laws library, Daily quiz, Judgments, Updates, Mock tests, Battle opponents, Weekly league, Learners | Each list is filled (the bundled content, version 1). Network: one `GET /admin/cms/content` |
| Open a question | Its options, correct answer and explanation are visible (the admin copy keeps answers) |

### 3. Add, edit, publish

| Step | Expected |
|---|---|
| Questions, add a new question with 4 options, a correct answer and an explanation, Save | It appears at the top. Status "Saving…" then "● Saved to the server". Network: `PUT /admin/cms/content` 200 |
| Edit an existing question's text, Save | The change shows. Another `PUT` 200 |
| Add a flashcard, a daily tip, and a law section inside an act | Each saves with a `PUT` 200 |
| Bulk upload: Data & export, download a blank template, fill two rows, Bulk upload | Rows are added, duplicates are listed as skipped. One `PUT` 200 |
| Reload the page | Everything you added is still there (read back from the server) |
| Data & export, Download JSON | A JSON file with the whole content |

### 4. Version conflict

| Step | Expected |
|---|---|
| Open the CMS in two browser tabs, both signed in | Both show the same content |
| In tab 1 edit and save something | "● Saved to the server" |
| In tab 2 (still on the old version) edit and save something | Red banner "Someone else published a newer version..." with **Reload latest content**. Status shows "⚠ Newer version on the server". Network: `PUT` 409 |
| Click Reload latest content in tab 2 | Tab 1's change appears; tab 2's unsaved edit is not applied |
| Repeat your edit in tab 2 | Saves normally |

### 5. Invalid content and errors

| Step | Expected |
|---|---|
| Stop the backend (Ctrl+C in terminal 1), then edit something | Banner with a "Cannot reach the Nyaya Kural server" message, status "⚠ Save failed" |
| Start the backend again and reload the CMS | The previous session may have ended (the isolated database is new): you return to the login page |

### 6. Logout

| Step | Expected |
|---|---|
| Click "Sign out (e-mail)" | Login page. Network: `POST /auth/logout` 200 |
| Press Back or reload | Still the login page; no admin data is shown |

### 7. Learner-side content retrieval

While the isolated backend is running, after step 3:

```
curl http://127.0.0.1:5055/api/v1/cms/content
```

Expected: `"version"` is higher than 1 and your new question, flashcard and tip are present. Your question has **no**
`answer` or `explanation` field. This is the same endpoint the Flutter learner app reads. To see it in the app, run the
learner app with `--dart-define=API_BASE_URL=http://127.0.0.1:5055/api/v1` (Chrome: `--web-port=5174`).

## Part B: shared dev database (needs your approval first)

1. In `backend/.env`, change the `CORS_ORIGINS` line to
   `CORS_ORIGINS=http://localhost:3000,http://localhost:5173,http://localhost:5174,http://localhost:8100`
   and restart the real backend (the SSH tunnel must be running).
2. Run `cd cms-web && npm run dev` and open http://localhost:8100.
3. Sign in with the dev admin account. Do only the **read** steps (login, content loading, logout) unless you want a
   real edit; a publish writes version history to the shared database and is visible to the team.
4. After any real publish, you can restore the previous version from the history API
   (`POST /admin/cms/content/restore`), which the CMS UI does not have yet.
