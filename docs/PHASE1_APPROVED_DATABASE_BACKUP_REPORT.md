# Phase 1 – Approved Database Backup Report

**Result: PASS.** A complete custom-format backup of the shared database was created and verified. Access was read-only; nothing in the database was changed.

## Backup
| Item | Value |
|---|---|
| File | `D:\db-backups\nyaya_v3\nyaya_v3_20261214_172231.dump` (outside the Git repo) |
| Checksum file | `D:\db-backups\nyaya_v3\nyaya_v3_20261214_172231.dump.sha256` |
| Created | 2026-12-14 17:22 (local) |
| Size | 382,646 bytes (database size 10,204,851 bytes) |
| Format | pg_dump custom (`-Fc`, gzip), single consistent snapshot |
| **SHA-256** | `1c93972d84631c95bf333155dad3d0e85a0fdf7f69ba3610d5e5b40d3564c162` |
| Tools | pg_dump 19.0 / pg_restore 19.0 against server 17.11 (newer client, older server – supported) |

No existing backups were present; none deleted or overwritten.

## Database
- Server: PostgreSQL 17.11 (Linux, Alpine), database `nyaya_v3`, reached through the SSH tunnel on 127.0.0.1:5434.
- Roles (redacted): login role `<personal login role>` (**session user**); effective role `nyaya_v3_dev` (**current user**, the role the session switches to). Neither is superuser, `BYPASSRLS` or `CREATEROLE`. `nyaya_v3_dev` **owns all 24 public tables**, 23 of which have RLS enabled; as owner it is not blocked by RLS (no `FORCE`), and it can `SELECT` all 24.
- Role mismatch result: `scripts/migrate.js` guard (`nyaya_v3_dev`) matches the *effective* user, so it is consistent with this setup; the `.env` login name differs only because the session switches role. Migration role and application role are therefore the same effective role here (`nyaya_v3_dev`). Not verified: whether the production app will connect the same way, and `CREATE` on schema `public` for 009/010 (not queried in the backup phase).

## Verification
1. `pg_restore --list`: exit 0, 160 TOC entries, 24 `TABLE DATA` entries, header says dumped from 17.11 by pg_dump 19.0.
2. Row counts, live database vs data inside the dump, all 24 tables: **identical, total 68 rows** (e.g. auth_accounts 4, auth_refresh_tokens 18, cms_content 1, cms_content_history 11, user_profiles 4, schema_migrations 8). So RLS did not hide data from the dump.
3. SHA-256 computed and stored alongside the file.
4. Not done (by instruction): restoring the backup, applying migrations.

## Warnings
- The dump contains real user data (e-mails, password hashes, refresh tokens). Keep it off Git, cloud sync and shared folders; restrict folder access to your account. Consider copying it to a second secure location.
- Restore test (Phase 2 rehearsal) still needs to be done into a separate scratch database before the migrations are considered safe.
- Dump was taken with the tunnel up; take a fresh backup immediately before the real migration if data changes meanwhile.

## Safety confirmation
Only read-only queries and `pg_dump` were run. No migration, no schema/role/RLS change, no `.env`, code, CMS or Flutter edits, no commit or push. Temporary helper scripts were deleted.
