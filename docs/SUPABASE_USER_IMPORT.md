# Importing existing Supabase users

Status: tooling written and tested on synthetic data. **No real export has been provided, so no real user has been counted, analysed or imported.** The audit in [SUPABASE_DATA_MIGRATION_AUDIT.md](SUPABASE_DATA_MIGRATION_AUDIT.md) could not read `auth.users`, `admins` or `learners` with the access that exists (publishable key only), and nothing here assumes those tables are empty.

## What the project owner must provide

Someone with owner access to the Supabase project runs **one read-only query** in the SQL editor and saves the result as a JSON file. It changes nothing in Supabase.

```sql
select json_build_object(
  'users', (select coalesce(json_agg(json_build_object(
      'id', id, 'email', email, 'encrypted_password', encrypted_password, 'is_anonymous', is_anonymous,
      'email_confirmed_at', email_confirmed_at, 'banned_until', banned_until, 'deleted_at', deleted_at,
      'created_at', created_at, 'last_sign_in_at', last_sign_in_at)), '[]'::json) from auth.users),
  'admins', (select coalesce(json_agg(json_build_object('user_id', user_id)), '[]'::json) from public.admins),
  'learners', (select coalesce(json_agg(json_build_object('id', id, 'data', data, 'registered_at', registered_at, 'last_seen', last_seen)), '[]'::json) from public.learners)
) as export;
```

If a table does not exist, delete that line and use `'[]'::json` for it. To see the size first (also read-only): `select count(*) total, count(*) filter (where is_anonymous) anonymous, count(*) filter (where encrypted_password is null or encrypted_password = '') no_password from auth.users;`

**The file contains password hashes.** Keep it outside the git repository (the script refuses a path inside it), do not paste it in chat, do not e-mail it unencrypted, and delete it after the import is verified. Do not share the service-role key. If the owner cannot export, a temporary read-only database role is the alternative.

## What the import does

* Keeps the Supabase user id as the user id.
* Copies the bcrypt hash unchanged: users keep their password. Each hash is replaced by Argon2id at that user's next successful login.
* Admins come from the `admins` list and get `role = 'admin'`.
* Profile fields (name, handle, city, college, bio, phone, goal) come from `learners.data`.
* **Not imported, and listed in the report with a reason:** anonymous users, users with no bcrypt hash (provider or magic-link sign-in), users whose e-mail was never confirmed (Supabase would not let them sign in; `--allow-unconfirmed` overrides), banned or deleted users, malformed rows, and the newer of two accounts that share an e-mail (a person decides).
* **Learner progress is never discarded unrecorded.** XP, coins, streak, accuracy, questions answered, weekly XP, battles and `isPro` found in `learners.data` were written by the client, so they are not server-earned. By default they are written to a **progress snapshot file** (`--progress-out`, ids and numbers only) and not copied into the database. With `--import-progress` the values that have a destination (XP, coins, questions answered, correct answers from accuracy, streak) are copied into `user_stats` after bounds checks (out-of-range values are rejected and listed). Values without a destination (weekly XP, battles) stay in the snapshot. `isPro` (a paid entitlement) is **never** imported. Decide before applying whether to use `--import-progress`: imported totals have no matching reward-ledger entries.
* Repeatable: users already present are left alone, so a second run changes nothing. The whole import is one transaction: all or nothing.

## Export validation (before any analysis)

The tool refuses an export it cannot trust and warns about suspicious ones: no `encrypted_password` column (an error: no password could migrate), an empty `users` array (an error: it is not proof that there are no users), missing or empty `admins` (a warning: no administrator would be created), missing `learners` (no profiles or progress), no `email_confirmed_at` or `is_anonymous` column, admins that match no user, and a user count equal to a typical row limit (100, 500, 1000, 5000, 10000: the export may be truncated). It prints the file's SHA-256 so the exact file reviewed is the file imported.

## The migration manifest

`--plan-out <file>` writes the manifest: source counts, validation findings, **expected destination counts** (rows added to `user_profiles`, `user_settings`, `user_stats`, `auth_accounts`, and the count before and after when a database is connected), skipped users with reasons, password-hash types and costs, progress snapshot counts, and the planned user ids. It contains ids and counts only: no e-mail address and no hash. After an approved import the destination counts must equal the manifest's `after` values; if not, stop and roll back.

## Running it

```text
# 1. Look at the file only. No database is contacted.
node scripts/import-supabase-users.js --file D:\secure\supabase-export.json --offline --report D:\secure\skipped.json --plan-out D:\secure\plan.json --progress-out D:\secure\progress.json

# 2. Dry run against the database (read-only session; shows "already imported" and e-mail clashes).
node scripts/import-supabase-users.js --file D:\secure\supabase-export.json --plan-out D:\secure\plan-with-db.json

# 3. After a backup of nyaya_v3 and explicit approval:
set IMPORT_CONFIRM_HOST=<host> & set IMPORT_CONFIRM_DATABASE=nyaya_v3 & set IMPORT_CONFIRM_BACKUP=yes
node scripts/import-supabase-users.js --file D:\secure\supabase-export.json --apply --manifest D:\secure\import-manifest.json
```

`--apply` refuses to run unless the host and database confirmations match the configured target, the backup confirmation is given, a manifest path is supplied, and the connected database and user are the approved ones. Output contains counts and ids only: never e-mails or hashes.

## Backup before the import (required)

`--apply` insists on `IMPORT_CONFIRM_BACKUP=yes`. A suitable backup, taken through the SSH tunnel with the application's database role (tables are small before the import; this is read-only):

```text
pg_dump --host 127.0.0.1 --port 5434 --username <db user> --dbname nyaya_v3 --format custom --file D:\secure\nyaya_v3-before-import.dump
```

Check it is usable (`pg_restore --list D:\secure\nyaya_v3-before-import.dump`). The importer only inserts rows, so the dump is a second safety net on top of the manifest rollback below. Run `node scripts/check-integrity.js` (read-only) before and after: both runs must pass.

## Verifying and rolling back

After an approved import: compare `to import` with the number of rows added to `auth_accounts`; sign in with a test account from the export (with its owner's agreement); confirm `GET /me` works; check that every admin from the `admins` list has `role = 'admin'`.

Rollback removes exactly the accounts listed in the manifest (cascades to settings, stats, tokens and every dependent table). Nothing in Supabase is touched either way:

```sql
delete from public.user_profiles where user_id = any ('{<ids from the manifest>}'::uuid[]);
```

## Open decisions for the owner

1. Users without a bcrypt hash (provider or magic-link only) cannot be password accounts. Ask them to register again, or add them later with a forced reset.
2. Unconfirmed e-mails: leave them out (default) or import them.
3. Duplicate e-mails: the report lists them for a person to resolve.
4. Anonymous users: not migrated; the app creates a new guest account after cutover.
