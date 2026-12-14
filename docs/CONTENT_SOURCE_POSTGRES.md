# Content source: PostgreSQL

How the backend reads public content from PostgreSQL, and how to load the first content document safely.
Status: implemented and tested in memory. **The seed loader has not yet been run against `nyaya_v3`.**

## 1. Configuration

`CONTENT_SOURCE` selects where the public content (laws, questions, exams, judgments and so on) comes from.

| Value | Source | Use |
|---|---|---|
| `mock` (default) | Bundled files in `backend/src/data/seed/` | Local development and automated tests |
| `postgres` | Table `public.cms_content`, row `id = 1`, in the database set by `DB_*` / `PG*` / `DATABASE_URL` | The target for real use |
| `supabase` | The Supabase project (needs `SUPABASE_URL` and `SUPABASE_KEY`) | **Legacy**, to be removed |

- Any other value (including a typo such as `postgress`) stops the server at start-up with `Unknown CONTENT_SOURCE`. It never falls back to mock silently.
- `CONTENT_CACHE_SECONDS` (default 60) is how long a loaded document is reused. It applies to `postgres` and `supabase`.
- `postgres` mode makes **no** Supabase call and needs no `SUPABASE_*` variable. It does need the database to be reachable (with the SSH tunnel running for `nyaya_v3`).
- If `cms_content` has no row, the CMS lists (questions, exams, judgments, acts, feed, tips and so on) are **empty**. Nothing is invented. Built-in lists (goals, subjects, chapters, rights packs, case stories, maxims, passages, achievements) are still served from `builtin.json`.
- If the database cannot be reached, content endpoints answer `503 CONTENT_SOURCE_UNAVAILABLE` (or `503 DATABASE_NOT_CONFIGURED` when no database settings exist).
- Do **not** switch `CONTENT_SOURCE` to `postgres` until the seed loader has run, or the content endpoints will return empty lists.

## 2. The content document

`cms_content.data` is one JSON object, the same shape the CMS publishes and the backend reads (`content.snapshot.js`):

`questions`, `flashcards`, `tips`, `oldNew`, `acts`, `feed`, `judgments`, `featuredJudgmentId`, `exams`, `dailyQuizzes`.

The seed also carries `opponents` and `league`. The backend does not use them, but they are stored unchanged.

Rules enforced by the validator (`src/content/content-document.js`) before anything is written:

- Must be a JSON object of at most 5 MB.
- Lists must be arrays. `featuredJudgmentId` must be a string.
- Every item in `questions`, `flashcards`, `tips`, `acts`, `feed`, `exams`, `judgments` and `dailyQuizzes` needs a unique, non-empty string `id`. These IDs are text slugs (`bns-1`, `clat-1`, `puttaswamy`, `dq-default`) and are referenced by user data, so they must never be renamed.
- Every question needs a stem, at least two string options and an `answer` that is a valid index into its options.
- Exam sections, daily quizzes and judgments may only refer to question IDs that exist. Exams need at least one named section. Act sections need unique IDs within the act.

Reported as warnings only (they do not block): questions whose `subjectId` is not a built-in subject (27 questions use `clat`), and a non-empty `featuredJudgmentId` that matches no judgment (an empty one is normal; the first judgment is then used).

## 3. Seed loader

Command (from `backend/`): `npm run seed:content` (same as `node scripts/seed-content.js`).

**What it does**

- Loads `backend/src/data/seed/cms-content.json` (81 questions, 6 exams, 6 judgments, 7 acts, 12 feed items, 12 flashcards, 6 tips, 20 oldNew entries, 1 daily quiz, plus `opponents` and `league`).
- Validates it. An invalid document stops everything with a list of errors.
- Inserts it into `cms_content` as **version 1** and adds history entry **version 1** (no editor, no email, note `Initial seed from ... (sha256 ...)`), in **one transaction**. Both rows are written or neither.
- Uses `INSERT ... ON CONFLICT DO NOTHING`, so it **never overwrites** content. If content already exists it reports the version and timestamp and changes nothing. Two simultaneous runs seed exactly once.
- If `cms_content_history` has rows but `cms_content` is empty, it reports `inconsistent` and changes nothing, because that needs a human decision.

**Modes**

| Command | Effect |
|---|---|
| `npm run seed:content` | **Dry run.** Opens a read-only database session, validates, prints counts, warnings and the current state. Writes nothing. |
| `SEED_CONFIRM_HOST=127.0.0.1 SEED_CONFIRM_DATABASE=nyaya_v3 node scripts/seed-content.js --apply` | Writes. Requires both confirmations. |

**Safety checks with `--apply`** (same approach as the migration runner)

1. Before connecting: `SEED_CONFIRM_HOST` must equal the configured database host, and `SEED_CONFIRM_DATABASE` must equal the configured database name.
2. After connecting, before writing: the server must report database `nyaya_v3` and user `nyaya_v3_dev`. Otherwise nothing is written.

Exit codes: `0` success (including "already exists"), `1` refused or failed, `2` invalid document or inconsistent state.

## 4. Procedure for `nyaya_v3`

1. Make sure the SSH tunnel is up and `.env` has the `DB_*` values (`DB_HOST=127.0.0.1`, `DB_PORT=5434`).
2. Dry run: `npm run seed:content`. Check it reports database `nyaya_v3`, no errors, and `would-seed`.
3. Apply (needs approval): `SEED_CONFIRM_HOST=127.0.0.1 SEED_CONFIRM_DATABASE=nyaya_v3 node scripts/seed-content.js --apply`.
4. Verify read-only: one `cms_content` row at version 1, one `cms_content_history` row at version 1.
5. Set `CONTENT_SOURCE=postgres` in `.env` and restart the backend. Check a few content endpoints.

**Rollback:** set `CONTENT_SOURCE=mock` and restart. The seeded rows are harmless; to remove them (only with approval), delete the `cms_content_history` row and then the `cms_content` row in one transaction.

## 5. Not in this step

- Publishing or editing content through the API (Step 5: admin endpoints). Until then the seeded document is the only content in the table.
- Importing real CMS content from Supabase (the audit found no such table; see `SUPABASE_DATA_MIGRATION_AUDIT.md`).
- Removing the Supabase repository and Supabase authentication.
