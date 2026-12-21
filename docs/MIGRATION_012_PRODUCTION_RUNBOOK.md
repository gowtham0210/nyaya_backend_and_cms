# Migration 012 (quiz lifelines): production runbook

**Status: nothing in this document has been run.** It is a plan. Every production step needs the owner's explicit go-ahead.
No step weakens or bypasses the migration runner's safety guard.

| | |
|---|---|
| Migration | `backend/migrations/012_quiz_lifelines.sql` (additive only) |
| Adds | table `quiz_session_lifelines`, index `quiz_session_lifelines_session_kind_idx`, index `quiz_session_answers_question_idx`, row-level security on the new table |
| Changes in existing tables | none (one new index on `quiz_session_answers`) |
| Required by | the new API release: it refuses to start without 012, and answering a question reads the new table |
| Compatible with the running release | yes: the running release (0.2.0, schema check requires 009 and 010 only) never touches the new objects |
| Server | PostgreSQL 17.11, database `nyaya_v3`, container `nyaya-v2-db-1` (from `docs/PHASE1_APPROVED_DATABASE_BACKUP_REPORT.md`; confirm in step 3) |

---

## 0. Why migration 011 worked with the production database role (investigation)

The guard in `backend/scripts/migrate.js` (lines 18-20 and 59-66) checks, **after connecting, before writing anything**,
what the server itself reports:

```
select current_database(), current_user      -> must be  nyaya_v3  and  nyaya_v3_dev
```

It checks `current_user`, the **effective** role, not the login name. Evidence from the repository and the 011 run:

* `docs/PHASE1_APPROVED_DATABASE_BACKUP_REPORT.md`: the developer's login role is a personal role (`v3_<name>`) whose default is
  `SET ROLE nyaya_v3_dev`. Its **session user** is the personal login, its **current user** is `nyaya_v3_dev`.
  `nyaya_v3_dev` is NOLOGIN, not superuser, no BYPASSRLS, no CREATEROLE, and **owns all public tables**.
* `docs/PHASE2_REAL_DATA_MIGRATION_REHEARSAL.md` recreated exactly this layout (login role is a member of
  `nyaya_v3_dev` with `SET ROLE nyaya_v3_dev` as its default) and `migrate.js` accepted it.
* Migration 011 was applied from the developer machine through the SSH tunnel (127.0.0.1:5434) with
  `node scripts/migrate.js --apply`, with `MIGRATE_CONFIRM_HOST` and `MIGRATE_CONFIRM_DATABASE` set. The runner printed
  `applied: 011_legal_faqs.sql` and exited 0. **It passed the guard, so the server reported `nyaya_v3_dev`.** The guard was
  not bypassed or edited.
* The name `nyaya` in `deploy/backup.sh` (`docker exec nyaya-v2-db-1 pg_dump -U nyaya ...`) is a **different identity**: the
  database container's own administrator, used only for `pg_dump` / `createdb` / `pg_restore` inside the container. The earlier
  suspicion that the runner would refuse to run in production because of this name was wrong: the runner never sees it.

What is documented but **not yet verified**:

* The documented production path (`deploy/README.md`, "Database changes") runs the runner **inside the API container on the
  server**, using the database login in `/opt/nyaya-v3/backend.env`. Whether that login's effective role is `nyaya_v3_dev`
  has not been confirmed. Step 4c checks it **read-only** before anything is applied. If it reports another role, the runner
  will refuse (that is the guard working). **Stop; do not edit the guard.** Use the same developer-tunnel route that
  worked for 011, or have the owner decide how to grant the intended role.
* Applying through the tunnel from a developer machine is outside the documented deploy path. It worked for 011, but the
  preferred path for 012 is the documented one on the server, because it also tests the real deployment configuration.

---

## 1. Production backup (taken immediately before the real migration; also keep a recent nightly copy)

On the server, as root, in `/opt/nyaya-v3`:

```bash
cd /opt/nyaya-v3
./backup.sh                       # writes backups/nyaya_v3-<UTC date-time>.dump, refuses to keep an unreadable copy
ls -lh backups | tail -5
LATEST=$(ls -1t backups/nyaya_v3-*.dump | head -1); echo "$LATEST"
docker exec -i nyaya-v2-db-1 pg_restore --list < "$LATEST" | head -12     # header: dumped-from version, database name
docker exec -i nyaya-v2-db-1 pg_restore --list < "$LATEST" | grep -c 'TABLE DATA'
sha256sum "$LATEST" | tee "$LATEST.sha256"
```

Also copy the dump off the server (it holds e-mails, password hashes and refresh tokens: root-only, never Git, never shared
folders):

```bash
# from your own machine
scp <you>@<server>:/opt/nyaya-v3/backups/<file>.dump  <private folder>
```

Backups are kept 14 days by the cron job; `backup.sh` deletes older ones itself.

---

## 2. Restore the latest backup into a SEPARATE scratch database

The scratch database lives in the same PostgreSQL container but has a different name. **The live `nyaya_v3` is never named
in a write command in this section.** Run on the server, as root.

```bash
set -euo pipefail
cd /opt/nyaya-v3
SCRATCH=nyaya_v3_scratch_012
DUMP=$(ls -1t backups/nyaya_v3-*.dump | head -1)
[ "$SCRATCH" != "nyaya_v3" ] || { echo "refusing: scratch name equals live name"; exit 1; }
echo "restoring $DUMP into $SCRATCH"

P()  { docker exec -i nyaya-v2-db-1 psql -U nyaya -d "$SCRATCH" -v ON_ERROR_STOP=1 "$@"; }
PA() { docker exec -i nyaya-v2-db-1 psql -U nyaya -d postgres -v ON_ERROR_STOP=1 "$@"; }

PA -Atc "select 'exists already' from pg_database where datname = '$SCRATCH'"   # must print nothing; if it prints, STOP and ask
docker exec nyaya-v2-db-1 createdb -U nyaya -O nyaya_v3_dev "$SCRATCH"
docker exec -i nyaya-v2-db-1 pg_restore -U nyaya -d "$SCRATCH" --no-owner --role=nyaya_v3_dev --exit-on-error < "$DUMP"
```

Why `--no-owner --role=nyaya_v3_dev`: the objects end up owned by `nyaya_v3_dev`, exactly like the live database, so the
row-level-security behaviour of the test matches production (an owner is not blocked by RLS; there is no `FORCE`).
Assumption to confirm: `nyaya` can create databases and set the role (it runs `pg_dump` for the nightly backup; if
`createdb` or `pg_restore` is refused, stop and report: do not change roles).

Check the restore is faithful (the dump itself lists 24 data tables as of Phase 1; compare against the live row counts the
dump was taken from by reading both, read-only):

```bash
P -Atc "select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'"
P -Atc "select name from public.schema_migrations order by name"
```

---

## 3. Verify the PostgreSQL version

```bash
P -Atc "select version()"                                            # the server that holds the scratch copy = the live server
PA -Atc "show server_version"
docker exec -i nyaya-v2-db-1 pg_restore --list < "$DUMP" | grep -iE 'dumped (from|by)|Dump Version'
```

Expected: PostgreSQL 17.x (Phase 1 recorded 17.11). Migration 012 uses only `create table / index if not exists`,
`cardinality()`, `smallint[]`, `alter table ... enable row level security`: all available since PostgreSQL 9.5. Migration 011
already uses `gen_random_uuid()` (core since 13) and is applied in production, so production is at least 13.

---

## 4. Current schema and migration history (read-only)

### 4a. Scratch database

```bash
P -c "select name, applied_at from public.schema_migrations order by name"      # expect 001..011, no 012
P -Atc "select to_regclass('public.quiz_session_lifelines')"                     # expect empty
P -Atc "select indexname from pg_indexes where schemaname='public' and indexname like 'quiz_session_%' order by 1"
```

### 4b. Production runner dry run (read-only; the session itself is opened `default_transaction_read_only=on`)

```bash
cd /opt/nyaya-v3
IMAGE_TAG=<commit> docker compose run --rm --no-deps nyaya-v3-api node scripts/migrate.js
# expect:  pending: 012_quiz_lifelines.sql     (and nothing else pending)
```

Note: `<commit>` is the **full 40-character id of the merge commit on `main`** (the pipeline tags the images `${{ github.sha }}`, which for a merge is
the merge commit, not a commit of the feature branch). Read it from the Actions run, or with `git rev-parse origin/main` after the merge. The image
must exist: see the pre-checks in section 9 (it is published only when `DEPLOY_ENABLED` is `true`).

### 4c. Production role identity check (read-only, prints no secrets)

Confirms the runner's guard will accept the server-side configuration **before** any apply:

```bash
cd /opt/nyaya-v3
cat > /tmp/whoami.js <<'EOF'
const { Client } = require('pg');
const { resolveDbConfig } = require('./src/config/db-env');
(async () => {
  const { max, ...cfg } = resolveDbConfig(process.env);
  const c = new Client({ ...cfg, options: '-c default_transaction_read_only=on' });
  await c.connect();
  const r = (await c.query('select current_database() as db, session_user as session_user, current_user as effective_user, current_setting($$default_transaction_read_only$$) as ro')).rows[0];
  console.log(JSON.stringify(r));
  await c.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
EOF
IMAGE_TAG=<commit> docker compose run --rm --no-deps -v /tmp/whoami.js:/app/whoami.js:ro nyaya-v3-api node whoami.js
rm /tmp/whoami.js
```

(If the image's working directory is not `/app`, adjust the mount target to the directory that contains `scripts/` and `src/`.)

Required result: `"db":"nyaya_v3"` and `"effective_user":"nyaya_v3_dev"`. Anything else: **STOP**. The guard will refuse; do not edit it.

Why this matters: the server's own login is configured in `/opt/nyaya-v3/backend.env` (`deploy/backend.env.example` shows `DB_USER=v3_server`, not
`nyaya_v3_dev`). The guard checks the **effective** user (`current_user`), so the server login must land on `nyaya_v3_dev` (for example through a default
`SET ROLE`), as the developer login does. This has not been verified for the server login; this step is what verifies it. If it does not match, the
runtime guard is working as designed: use the tunnel route that applied 011, and do not change the guard.

---

## 5. Apply migration 012 to the SCRATCH database

The runner's guard only allows `nyaya_v3`, so it is **not** pointed at the scratch copy (that would mean weakening it). The same
SQL file is applied in one transaction, exactly the way `migrate.js` does it (begin, file, record, commit), as the same role.

### 5a. Get the exact file onto the server and prove it is the reviewed one

```bash
# on your machine, in the repository:
sha256sum backend/migrations/012_quiz_lifelines.sql
scp backend/migrations/012_quiz_lifelines.sql <you>@<server>:/tmp/012_quiz_lifelines.sql
# on the server:
sha256sum /tmp/012_quiz_lifelines.sql          # must be identical
```

### 5b. Snapshot BEFORE

```bash
mkdir -p /root/mig012 && cd /root/mig012 && chmod 700 .

# schema (structure only). pg_dump 17.6+ writes a RANDOM `\restrict <token>` / `\unrestrict <token>` line at the top and bottom of every
# dump; those lines differ on every run, so they are filtered out here, in 5d and in section 7. Without the filter every diff shows two false differences.
docker exec nyaya-v2-db-1 pg_dump -U nyaya -d "$SCRATCH" -s --no-owner | grep -vE '^\\(un)?restrict' > schema_before.sql

# row counts of every public table
P -At -F $'\t' > counts_before.tsv <<'SQL'
select table_name,
       (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', table_name), false, true, '')))[1]::text::bigint
from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1;
SQL

# content fingerprint of every public table (row text, order independent)
P -At -F $'\t' > fingerprint_before.tsv <<'SQL'
select format('select %L, count(*), md5(coalesce(string_agg(x::text, ''|'' order by x::text), '''')) from public.%I x', table_name, table_name)
from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name \gexec
SQL
wc -l counts_before.tsv fingerprint_before.tsv
```

### 5c. Apply (one transaction; any error rolls everything back)

```bash
( echo "begin;"; echo "set local role nyaya_v3_dev;"; cat /tmp/012_quiz_lifelines.sql;
  echo "insert into public.schema_migrations(name) values ('012_quiz_lifelines.sql');"; echo "commit;" ) | P
```

### 5d. Snapshot AFTER and compare

```bash
docker exec nyaya-v2-db-1 pg_dump -U nyaya -d "$SCRATCH" -s --no-owner | grep -vE '^\\(un)?restrict' > schema_after.sql
P -At -F $'\t' > counts_after.tsv <<'SQL'
select table_name,
       (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', table_name), false, true, '')))[1]::text::bigint
from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1;
SQL
P -At -F $'\t' > fingerprint_after.tsv <<'SQL'
select format('select %L, count(*), md5(coalesce(string_agg(x::text, ''|'' order by x::text), '''')) from public.%I x', table_name, table_name)
from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' and table_name <> 'quiz_session_lifelines' order by table_name \gexec
SQL

echo "== schema diff (expect ONLY the new table, its constraints/indexes/RLS, and the new index on quiz_session_answers)"
diff schema_before.sql schema_after.sql || true
echo "== row counts (expect: every old table identical; schema_migrations +1; quiz_session_lifelines 0)"
diff counts_before.tsv counts_after.tsv || true
echo "== content fingerprints (expect: only schema_migrations differs)"
diff fingerprint_before.tsv fingerprint_after.tsv || true
```

Pass criteria: no line removed from the schema dump; the only additions are the objects in section 6; counts and fingerprints
differ for `schema_migrations` only (its count goes up by one, 012 recorded). Pay particular attention to these rows being
identical: `auth_accounts`, `user_profiles`, `quiz_sessions`, `quiz_session_questions`, `quiz_session_answers`,
`reward_transactions`, `user_stats`, `exam_attempts`, `exam_attempt_answers`, `battles`, `battle_answers`, `cms_content`.

---

## 6. Verify the new objects

```bash
# table, owner, row-level security (compare with an existing quiz table; both should show rls = true, forced = false)
P -c "select c.relname, pg_get_userbyid(c.relowner) as owner, c.relrowsecurity as rls, c.relforcerowsecurity as forced
        from pg_class c where c.relnamespace='public'::regnamespace
         and c.relname in ('quiz_session_lifelines','quiz_session_answers') order by 1"

# columns
P -c "select column_name, data_type, is_nullable, column_default from information_schema.columns
       where table_schema='public' and table_name='quiz_session_lifelines' order by ordinal_position"

# constraints (expect: primary key (session_id, question_id, kind); FK to quiz_sessions ON DELETE CASCADE; kind check;
#              hidden_indexes cardinality check; sample_size check; the either/or check)
P -c "select conname, contype, pg_get_constraintdef(oid) from pg_constraint where conrelid='public.quiz_session_lifelines'::regclass order by conname"

# indexes (expect: pkey, quiz_session_lifelines_session_kind_idx, and quiz_session_answers_question_idx on quiz_session_answers)
P -c "select tablename, indexname, indexdef from pg_indexes where schemaname='public'
       and (tablename='quiz_session_lifelines' or indexname='quiz_session_answers_question_idx') order by 1,2"

# the index is valid and usable
P -Atc "select indisvalid, indisready from pg_index where indexrelid='public.quiz_session_answers_question_idx'::regclass"   # t|t

# migration recorded
P -c "select name from public.schema_migrations where name like '012%'"

# re-applying the file is harmless (idempotent); it is rolled back at the end anyway
( echo "begin;"; echo "set local role nyaya_v3_dev;"; cat /tmp/012_quiz_lifelines.sql; echo "rollback;" ) | P    # idempotent: no error
```

---

## 7. Verify the rollback on the scratch database

The rollback below is the one documented at the end of the migration file. It removes only the objects 012 created, so **any
lifeline rows recorded after the migration are lost** (nothing else is). Stop the new API first on production; here nothing
uses the scratch copy.

```bash
( echo "begin;"; echo "set local role nyaya_v3_dev;";
  echo "drop table if exists public.quiz_session_lifelines;";
  echo "drop index if exists public.quiz_session_answers_question_idx;";
  echo "delete from public.schema_migrations where name = '012_quiz_lifelines.sql';";
  echo "commit;" ) | P

docker exec nyaya-v2-db-1 pg_dump -U nyaya -d "$SCRATCH" -s --no-owner | grep -vE '^\\(un)?restrict' > schema_rolledback.sql
P -At -F $'\t' > counts_rolledback.tsv <<'SQL'
select table_name,
       (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', table_name), false, true, '')))[1]::text::bigint
from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1;
SQL
P -At -F $'\t' > fingerprint_rolledback.tsv <<'SQL'
select format('select %L, count(*), md5(coalesce(string_agg(x::text, ''|'' order by x::text), '''')) from public.%I x', table_name, table_name)
from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name \gexec
SQL
diff schema_before.sql  schema_rolledback.sql      && echo "schema identical to before 012"
diff counts_before.tsv  counts_rolledback.tsv      && echo "row counts identical to before 012"
diff fingerprint_before.tsv fingerprint_rolledback.tsv && echo "data identical to before 012"
```

All three must report identical. (A rehearsal of exactly this on a populated in-memory PostgreSQL showed all three identical,
and a second apply and rollback cycle also clean; it is not a substitute for this step on the real backup.)

### Cleanup of the scratch database (only after the checks are recorded)

```bash
PA -c "drop database $SCRATCH"          # the name was asserted to differ from nyaya_v3 in step 2
rm -f /tmp/012_quiz_lifelines.sql
shred -u /root/mig012/*.sql 2>/dev/null || true     # the schema dumps contain no rows; counts/fingerprints contain no personal data
```

The scratch database holds a full copy of personal data until it is dropped. Do not leave it overnight.

---

## 8. Locking and timing (what the owner should expect)

The runner executes each migration file in **one transaction**, so `CREATE INDEX CONCURRENTLY` is not possible. Consequences:

| Statement | Lock | Effect on a running app |
|---|---|---|
| `create table quiz_session_lifelines` with a foreign key to `quiz_sessions` | short `SHARE ROW EXCLUSIVE` on `quiz_sessions` | quiz starts / completes wait for a moment |
| `create index ... on quiz_session_answers` | `SHARE` for the duration of the build | answering a quiz question waits (reads are fine) until the build ends |
| `create index ... on quiz_session_lifelines`, `enable row level security` | on the new table only | none |

Production holds a few hundred rows at most (68 rows in total at Phase 1). A rehearsal built the same kind of index over
300,000 rows in about 0.3 seconds. Expect well under a second. Even so, apply in a quiet period and run the scratch test
first to measure the real time (`\timing on` in the apply step). A failure at any point rolls the whole file back; nothing is
left half-done.

---

## 9. Exact production order

Nothing below has been done. Each numbered gate needs approval.

**Gate A, before anything touches production**
1. Sections 2-7 completed on the scratch copy with every pass criterion met, results recorded.
2. Step 4c shows `nyaya_v3` / `nyaya_v3_dev` for the server-side configuration.
3. The changes are committed on the feature branch and reviewed (lifelines: commit `90d5025`; this runbook), then merged to `main`. The merge
   also carries the Legal FAQ commits (Legal FAQ migration 011 is already applied in production) and the lifelines.
4. **GitHub repository variables checked** (Settings, Secrets and variables, Actions, Variables). The workflow reads them; nothing here changes them:
   * `DEPLOY_ENABLED`: with `true`, a merge to `main` publishes the images **and** starts `deploy.sh`. With anything else, **nothing is published and
     nothing is deployed**: there is then no image for `IMAGE_TAG=<commit>`, so steps 5-7 below cannot run. In that case STOP and decide how to
     proceed (for example turning the variable on deliberately, knowing the deploy will then start and halt at the migration check).
   * `CMS_API_BASE_URL`: must be `https://nyayaapi.deepwebstudio.dev/api/v1`. The images job fails ("Set the repository variable CMS_API_BASE_URL")
     when it is missing or not of the form `https://.../api/v1`, and the CMS image is built with it.
5. `<commit>` is understood as the merge commit on `main` (full 40-character id), see section 4b.

**Order**
1. **Merge to `main`.** CI runs the tests and, if `DEPLOY_ENABLED` is `true`, builds and publishes the images tagged with the merge commit `<commit>`.
2. **The automatic deployment stops by itself.** `deploy.sh` runs a read-only migration plan, finds 012 pending and aborts
   before restarting anything. The running release stays. This is expected and safe. It has already pulled the new image onto the server,
   which is what the apply command in step 7 uses. (If `DEPLOY_ENABLED` is not `true` nothing is published or deployed, and step 7 has no image:
   this is the case Gate A item 4 tells you to stop on.)
3. **Backup**, section 1 (`./backup.sh`, verify, copy off-server).
4. **Quiet period.** Tell the team no CMS publishing or admin changes are in progress.
5. **Dry run**, step 4b: pending list is exactly `012_quiz_lifelines.sql`.
6. **Identity check**, step 4c: `nyaya_v3` / `nyaya_v3_dev`.
7. **Apply 012**, the documented command, as root in `/opt/nyaya-v3`:
   ```bash
   IMAGE_TAG=<commit> docker compose run --rm --no-deps \
     -e MIGRATE_CONFIRM_HOST=nyaya-v2-db-1 -e MIGRATE_CONFIRM_DATABASE=nyaya_v3 \
     nyaya-v3-api node scripts/migrate.js --apply
   # expect exactly:   applied: 012_quiz_lifelines.sql
   ```
   The guard (host and database confirmations, then the server-reported database and user) stays in force.
8. **Verify on production, read-only**: section 6's catalog queries pointed at `nyaya_v3` through the dry-run and
   `select name from public.schema_migrations where name like '012%'`; compare row counts with the nightly counts if wished.
   The running (old) API must still be healthy: `curl -fsS https://nyayaapi.deepwebstudio.dev/api/v1/health` shows `ok`.
9. **Deploy the API**: run the deployment again from the GitHub Actions page (or `deploy.sh <commit>` on the server).
   `deploy.sh` now finds no pending migration, starts the new release, waits for health and **rolls back by itself if it is
   not healthy**.
10. **Verify the release**: `/api/v1/health` reports `schema.latestApplied` = `012_quiz_lifelines.sql` and `status: ok`; sign in
    with a test account; start a quiz; call both lifeline endpoints:
    * 50-50 returns two `hiddenIndexes`, no answer fields; a retry returns the same two;
    * Poll returns `409 NOT_ENOUGH_VOTES` until 20 other learners have answered that question (expected for a long time).
11. **Release the Flutter app update last.** A new app against the old API is harmless (it shows a notice and spends nothing),
    but the order API first, app second avoids support questions.

Separate and **not part of this runbook**: enabling rewards (`REWARDS_ENABLED` etc. in `/opt/nyaya-v3/backend.env`).

---

## 10. Recovery and rollback

Decide by the symptom. Never restore over the live database.

| Situation | Action |
|---|---|
| Step 7 fails (error, refusal by the guard) | Nothing was written: the apply is one transaction. Read the message, do not retry blindly. A guard refusal means the role or database is not the expected one: **stop and ask**; never edit the guard. |
| 012 applied, new API not healthy | `deploy.sh` restores the previous release automatically. If it did not: `cd /opt/nyaya-v3 && IMAGE_TAG=<previous-commit> docker compose up -d --wait`. The previous release works with 012 present (it never touches the new objects). **Do not roll the database back.** |
| New API is healthy but lifelines misbehave | Roll back the **code** only, as above. 012 stays; it is harmless. Fix forward. |
| Migration itself must be undone (rare) | First put the previous release back (the new API refuses to run without 012). Then, as root, from `/opt/nyaya-v3`: see below. |
| Data damage from any cause | Restore the last good backup into a **new** database, check it, then point `backend.env` at it (`DB_NAME`) and restart the API. Everything after the backup is lost. Never overwrite `nyaya_v3` in place. |

Undo the migration (loses only lifeline usage rows recorded since 012; nothing else is touched):

```bash
docker exec -i nyaya-v2-db-1 psql -U nyaya -d nyaya_v3 -v ON_ERROR_STOP=1 <<'SQL'
begin;
set local role nyaya_v3_dev;
drop table if exists public.quiz_session_lifelines;
drop index if exists public.quiz_session_answers_question_idx;
delete from public.schema_migrations where name = '012_quiz_lifelines.sql';
commit;
SQL
```

This is the only statement in the runbook that writes to `nyaya_v3` other than the migration itself, and it needs its own
explicit approval. It has been rehearsed on an in-memory copy and is repeated on the scratch copy in section 7 before it
is ever needed.

Contacts and records to keep: the backup file name and SHA-256, the output of steps 4b, 4c and 7, and the diffs from section 5d.
