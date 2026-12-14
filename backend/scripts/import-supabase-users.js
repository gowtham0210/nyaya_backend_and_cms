// Imports Supabase users (from an export file) into the standalone authentication tables.
//   node scripts/import-supabase-users.js --file <export.json> --offline          analysis of the file only, NO database connection
//   node scripts/import-supabase-users.js --file <export.json>                    DRY RUN against the database (read-only session)
//   IMPORT_CONFIRM_HOST=<host> IMPORT_CONFIRM_DATABASE=<db> IMPORT_CONFIRM_BACKUP=yes \
//     node scripts/import-supabase-users.js --file <export.json> --apply --manifest <out.json>
// Options: --allow-unconfirmed  import users whose e-mail was never confirmed (default: skipped)
//          --report <file>      write the skipped users (id + reason, no e-mail, no hash) as JSON
//          --plan-out <file>    write the MIGRATION MANIFEST (source counts, expected destination counts, skipped, planned ids; no e-mail, no hash)
//          --progress-out <file>  write every learner's client-written progress (ids + numbers) so nothing is discarded unrecorded
//          --import-progress    ALSO copy the (bounded) client-written progress into user_stats. Default off: it is client-reported, not server-earned
//          --allow-in-repo      the export holds password hashes: by default it must live OUTSIDE this repository
// Safe to repeat: users already imported are left alone. The export file is never printed, copied or modified, and
// password hashes never appear in any output. Rollback: see docs/SUPABASE_USER_IMPORT.md (the manifest lists every imported id).
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
require('dotenv').config({ quiet: true });
const { resolveDbConfig, dbHostOf } = require('../src/config/db-env');
const crypto = require('crypto');
const { analyze, validateExport, buildManifest, loadExisting, countDestination, applyImport, REASONS } = require('../src/import/supabase-users');

const EXPECTED_DATABASE = 'nyaya_v3';
const EXPECTED_USER = 'nyaya_v3_dev';
const arg = (name) => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : undefined; };
const flag = (name) => process.argv.includes(name);
const fail = (m, code = 1) => { console.error(m); process.exit(code); };

function databaseOf(cfg) {
  if (cfg.connectionString) { try { return decodeURIComponent(new URL(cfg.connectionString).pathname.replace(/^\//, '')) || undefined; } catch { return undefined; } }
  return cfg.database;
}

function print(a, mode) {
  const s = a.summary;
  console.log(`${mode}\nUsers in export: ${s.usersInExport}\n  to import now:       ${s.toImport} (admins among them: ${s.admins})\n  already imported:    ${s.alreadyImported}\n  skipped:             ${s.skipped}`);
  for (const [r, n] of Object.entries(s.skippedByReason)) console.log(`    - ${r}: ${n}   (${REASONS[r]})`);
  const n = a.notes;
  const hk = Object.entries(s.hashKinds || {}).map(([k, v]) => `${k}: ${v}`).join(', ');
  console.log(`Password hashes to import (all bcrypt, verified at login, upgraded to Argon2id): ${hk || 'none'}\nLearners with client-written progress: ${s.progressSnapshots}`);
  console.log(`Admins listed but not importable: ${s.adminsNotImported}\nLearner rows with no importable account: ${s.learnerRowsWithoutAccount}\nProfile rows used: ${n.learnerRowsUsed}; with client-written progress numbers (ignored, progress is server-owned): ${n.learnerProgressIgnored}; bios shortened to 80 characters: ${n.truncatedBio}`);
}

async function main() {
  const file = arg('--file');
  if (!file) fail('Usage: --file <export.json> [--offline] [--apply --manifest <out.json>] (see the header of this script)');
  const full = path.resolve(file);
  const repo = path.resolve(__dirname, '..', '..');
  const rel = path.relative(repo, full);
  const insideRepo = rel === '' || (!path.isAbsolute(rel) && !rel.startsWith('..')); // another drive gives an absolute path
  if (!flag('--allow-in-repo') && insideRepo) fail('Refusing: the export contains password hashes and must be stored OUTSIDE this repository (or pass --allow-in-repo).');
  let doc;
  try { doc = JSON.parse(fs.readFileSync(full, 'utf8')); } catch (e) { fail(`Cannot read the export as JSON: ${e.message.split('\n')[0]}`); }
  const opts = { allowUnconfirmed: flag('--allow-unconfirmed') };
  const apply = flag('--apply');
  const fileSha256 = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
  const validation = validateExport(doc);
  console.log(`Export file sha256: ${fileSha256}\nExport check: ${validation.errors.length} error(s), ${validation.warnings.length} warning(s)`);
  validation.errors.forEach((e) => console.log(`  ERROR   ${e}`));
  validation.warnings.forEach((w) => console.log(`  WARNING ${w}`));
  if (validation.errors.length) fail('The export is not usable. Nothing was analysed or written.', 2);
  const writeOutputs = (a, existingCounts) => {
    if (arg('--plan-out')) fs.writeFileSync(arg('--plan-out'), JSON.stringify(buildManifest(a, { validation, fileSha256, existingCounts, importProgress: flag('--import-progress') }), null, 2));
    if (arg('--progress-out')) fs.writeFileSync(arg('--progress-out'), JSON.stringify({ note: 'Client-written values from learners.data. Not server-earned. Keyed by user id only.', learners: a.progress }, null, 2));
  };
  const writeReport = (a) => {
    const rp = arg('--report');
    if (rp) fs.writeFileSync(rp, JSON.stringify({ summary: a.summary, skipped: a.skipped.map((s) => ({ id: s.id, reason: s.reason })), orphanAdmins: a.notes.orphanAdmins, orphanLearners: a.notes.orphanLearners }, null, 2));
  };

  if (flag('--offline')) {
    if (apply) fail('--offline cannot be combined with --apply.');
    const a = analyze(doc, opts);
    print(a, 'OFFLINE ANALYSIS (no database was contacted; the destination is assumed empty):');
    writeReport(a);
    writeOutputs(a, null);
    return;
  }

  const cfg = resolveDbConfig(process.env);
  const host = dbHostOf(cfg);
  const database = databaseOf(cfg);
  if (!host) fail('No database configured (DATABASE_URL / DB_* / PG*). Use --offline for a file-only analysis.');
  if (apply) {
    if (process.env.IMPORT_CONFIRM_HOST !== host) fail(`Refusing to apply: set IMPORT_CONFIRM_HOST=${host}.`);
    if (!database || process.env.IMPORT_CONFIRM_DATABASE !== database) fail(`Refusing to apply: set IMPORT_CONFIRM_DATABASE=${database || '<database>'}.`);
    if (process.env.IMPORT_CONFIRM_BACKUP !== 'yes') fail('Refusing to apply: take a backup of the destination first, then set IMPORT_CONFIRM_BACKUP=yes.');
    if (!arg('--manifest')) fail('Refusing to apply without --manifest <file> (the list of imported ids, needed for rollback).');
  }
  const { max, ...clientCfg } = cfg;
  const client = new Client(apply ? clientCfg : { ...clientCfg, options: '-c default_transaction_read_only=on' });
  await client.connect();
  try {
    const id = (await client.query('select current_database() as d, current_user as u')).rows[0];
    if (apply && (id.d !== EXPECTED_DATABASE || id.u !== EXPECTED_USER)) fail(`Refusing to apply: connected to "${id.d}" as "${id.u}", expected "${EXPECTED_DATABASE}" as "${EXPECTED_USER}". Nothing was written.`);
    const db = {
      query: (sql, p) => client.query(sql, p),
      async transaction(fn) {
        await client.query('begin');
        try { const out = await fn({ query: (sql, p) => client.query(sql, p) }); await client.query('commit'); return out; }
        catch (e) { await client.query('rollback').catch(() => {}); throw e; }
      },
    };
    const a = analyze(doc, { ...opts, existing: await loadExisting(db) });
    print(a, `${apply ? 'APPLY' : 'DRY RUN (read-only, nothing written)'} against database "${id.d}" on ${host}:`);
    writeReport(a);
    const existingCounts = await countDestination(db);
    writeOutputs(a, existingCounts);
    console.log(`Destination now: ${Object.entries(existingCounts).map(([k, v]) => `${k}=${v}`).join(', ')}`);
    if (!apply) { console.log(`Result: --apply would import ${a.plan.length} account(s).`); return; }
    fs.writeFileSync(arg('--manifest'), JSON.stringify({ createdAt: new Date().toISOString(), database: id.d, userIds: a.plan.map((p) => p.userId) }, null, 2), { flag: 'wx' });
    const r = await applyImport(db, a.plan, { importProgress: flag('--import-progress') });
    console.log(`Result: imported ${r.imported} account(s) in one transaction. Manifest written.`);
  } finally {
    await client.end().catch(() => {});
  }
}
main().catch((e) => { console.error(e.message); process.exit(1); });
