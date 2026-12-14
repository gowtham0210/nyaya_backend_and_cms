// Import of existing Supabase users into the standalone PostgreSQL authentication tables.
//
// Input is a JSON export made by the Supabase project owner (see docs/SUPABASE_USER_IMPORT.md):
//   { users:    [{ id, email, encrypted_password, is_anonymous, email_confirmed_at, banned_until, deleted_at, created_at, last_sign_in_at }],
//     admins:   [{ user_id }],
//     learners: [{ id, data, registered_at, last_seen }] }
//
// Rules (nothing is invented, nothing is guessed):
//   * the Supabase user id is kept as the user id, so every future reference stays valid
//   * the e-mail is lower-cased and trimmed; two users with the same e-mail: the older account is imported, the other is reported
//   * the bcrypt hash is copied unchanged, so users keep their password; it is upgraded to Argon2id at their next login
//   * NOT imported, and reported: anonymous users, users without a bcrypt hash (OAuth / magic link), unconfirmed e-mails
//     (unless allowed), banned or deleted users, malformed rows
//   * profile fields come from learners.data (name, handle, city, college, bio, phone, goalId). Progress numbers and "isPro"
//     in learners.data were written by the client, so they are NOT trusted or imported: progress is server-owned
//   * running it again changes nothing: existing ids are left alone
const { validEmail } = require('../validators/auth.validator');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BCRYPT = /^\$2[abxy]\$(0[4-9]|1[0-4])\$[./A-Za-z0-9]{53}$/;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const when = (v) => { const t = v ? new Date(v) : null; return t && !Number.isNaN(t.getTime()) ? t : null; };
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// Client-written progress in learners.data. Kept for the record and, only when asked for, copied into user_stats (bounded).
const PROGRESS_KEYS = ['lifetimeXp', 'weeklyXp', 'streak', 'coins', 'accuracy', 'questionsAnswered', 'battlesWon', 'battlesLost', 'isPro'];
const LIMITS = { xp: 10_000_000, coins: 10_000_000, questions: 1_000_000, streak: 3650 };
const intIn = (v, max) => (Number.isInteger(v) && v >= 0 && v <= max ? v : null);

function normalizeProgress(d) {
  const raw = {}; const rejected = [];
  for (const k of PROGRESS_KEYS) if (k in d) raw[k] = d[k];
  if (!Object.keys(raw).length) return null;
  const mapped = {};
  const put = (col, key, max) => { if (!(key in d)) return; const v = intIn(d[key], max); if (v === null) rejected.push(key); else mapped[col] = v; };
  put('xp_total', 'lifetimeXp', LIMITS.xp); put('coins_total', 'coins', LIMITS.coins); put('questions_answered', 'questionsAnswered', LIMITS.questions); put('current_streak', 'streak', LIMITS.streak);
  if ('accuracy' in d) {
    if (typeof d.accuracy === 'number' && d.accuracy >= 0 && d.accuracy <= 1 && mapped.questions_answered !== undefined) mapped.correct_answers = Math.round(d.accuracy * mapped.questions_answered);
    else if (!(typeof d.accuracy === 'number' && d.accuracy >= 0 && d.accuracy <= 1)) rejected.push('accuracy');
  }
  if (mapped.current_streak !== undefined) mapped.longest_streak = mapped.current_streak; // the best streak was never uploaded
  return { raw, mapped, rejected };
}

const REASONS = {
  invalid_row: 'row is not an object or has no valid UUID id',
  duplicate_id: 'the same id appears more than once in the export',
  anonymous: 'anonymous user (no e-mail or password; the app creates a new guest after cutover)',
  no_email: 'no e-mail address',
  invalid_email: 'e-mail address is not valid for the new system',
  no_password_hash: 'no bcrypt password hash (for example sign-in with a provider or a magic link); cannot be a password account',
  unsupported_hash: 'password hash is not bcrypt (cost 4 to 14)',
  unconfirmed_email: 'e-mail was never confirmed (Supabase would not let this user sign in); use allowUnconfirmed to import anyway',
  banned: 'user is banned in Supabase',
  deleted: 'user is marked deleted in Supabase',
  duplicate_email: 'another account with the same e-mail is older and is imported instead; a person must decide',
  email_in_use: 'the e-mail already belongs to a different account in the new database',
  uuid_conflict: 'this id already exists in the new database for a DIFFERENT e-mail or without a login; a person must decide',
};

/**
 * Pure analysis. `existing` = { ids:Set, emails:Map(email -> id) } of what the new database already holds.
 * Returns { plan:[...importable], skipped:[{id,email,reason}], notes, summary }.
 */
function analyze(doc, { existing = { ids: new Set(), emails: new Map() }, allowUnconfirmed = false, now = new Date() } = {}) {
  const out = { plan: [], skipped: [], alreadyImported: [], progress: [], notes: { orphanAdmins: [], orphanLearners: [], truncatedBio: 0, learnerRowsUsed: 0, learnerProgressIgnored: 0 } };
  if (!isObj(doc) || !Array.isArray(doc.users)) throw new Error('Export must be a JSON object with a "users" array');
  const admins = new Set((Array.isArray(doc.admins) ? doc.admins : []).map((a) => (isObj(a) ? String(a.user_id || '').toLowerCase() : '')).filter(Boolean));
  const learners = new Map();
  for (const l of Array.isArray(doc.learners) ? doc.learners : []) if (isObj(l) && UUID.test(String(l.id))) learners.set(String(l.id).toLowerCase(), l);

  const seenIds = new Set();
  const candidates = [];
  const skip = (row, reason) => out.skipped.push({ id: isObj(row) && row.id ? String(row.id) : null, email: isObj(row) && typeof row.email === 'string' ? row.email : null, reason });

  for (const row of doc.users) {
    if (!isObj(row) || !UUID.test(String(row.id))) { skip(row, 'invalid_row'); continue; }
    const id = String(row.id).toLowerCase();
    if (seenIds.has(id)) { skip(row, 'duplicate_id'); continue; }
    seenIds.add(id);
    if (row.is_anonymous === true) { skip(row, 'anonymous'); continue; }
    if (row.deleted_at) { skip(row, 'deleted'); continue; }
    const banned = when(row.banned_until);
    if (banned && banned > now) { skip(row, 'banned'); continue; }
    const email = typeof row.email === 'string' ? row.email.trim().toLowerCase() : '';
    if (!email) { skip(row, 'no_email'); continue; }
    if (!validEmail(email) || email.length > 254) { skip(row, 'invalid_email'); continue; }
    const hash = typeof row.encrypted_password === 'string' ? row.encrypted_password : '';
    if (!hash) { skip(row, 'no_password_hash'); continue; }
    if (!BCRYPT.test(hash)) { skip(row, 'unsupported_hash'); continue; }
    if (!row.email_confirmed_at && !allowUnconfirmed) { skip(row, 'unconfirmed_email'); continue; }
    candidates.push({ id, email, hash, createdAt: when(row.created_at), lastLoginAt: when(row.last_sign_in_at), src: row });
  }

  // Same e-mail twice in the export: the oldest account wins (ties: lowest id), the rest are reported.
  const byEmail = new Map();
  for (const c of candidates) {
    const cur = byEmail.get(c.email);
    const older = !cur || (c.createdAt || 0) < (cur.createdAt || 0) || ((c.createdAt || 0).valueOf() === (cur.createdAt || 0).valueOf() && c.id < cur.id);
    if (older) { if (cur) skip(cur.src, 'duplicate_email'); byEmail.set(c.email, c); } else skip(c.src, 'duplicate_email');
  }

  const importedIds = new Set();
  for (const c of byEmail.values()) {
    if (existing.ids.has(c.id)) {
      if (existing.byId && existing.byId.get(c.id) !== c.email) { skip(c.src, 'uuid_conflict'); continue; }
      out.alreadyImported.push({ id: c.id, email: c.email }); importedIds.add(c.id); continue;
    }
    const owner = existing.emails.get(c.email);
    if (owner && owner !== c.id) { skip(c.src, 'email_in_use'); continue; }
    const l = learners.get(c.id);
    const d = l && isObj(l.data) ? l.data : {};
    if (l) {
      out.notes.learnerRowsUsed += 1;
      if (['lifetimeXp', 'weeklyXp', 'streak', 'coins', 'accuracy', 'questionsAnswered', 'battlesWon', 'battlesLost', 'isPro'].some((k) => k in d)) out.notes.learnerProgressIgnored += 1;
    }
    const bio = str(d.bio, 400);
    if (bio.length > 80) out.notes.truncatedBio += 1;
    const created = c.createdAt || when(l && l.registered_at) || now;
    const progress = l ? normalizeProgress(d) : null;
    if (progress) out.progress.push({ userId: c.id, ...progress });
    out.plan.push({
      userId: c.id, progress: progress ? progress.mapped : null, email: c.email, passwordHash: c.hash, role: admins.has(c.id) ? 'admin' : 'learner',
      createdAt: created, lastLoginAt: c.lastLoginAt || when(l && l.last_seen),
      profile: { name: str(d.name, 60), handle: str(d.handle, 40), city: str(d.city, 100), college: str(d.college, 120), bio: bio.slice(0, 80), goalId: str(d.goalId, 40) || 'clat', phone: /^\+?[0-9 ()-]{7,20}$/.test(str(d.phone, 30)) ? str(d.phone, 30) : '' },
    });
    importedIds.add(c.id);
  }
  out.notes.orphanAdmins = [...admins].filter((a) => !importedIds.has(a));
  out.notes.orphanLearners = [...learners.keys()].filter((i) => !importedIds.has(i));

  const reasons = {};
  for (const s of out.skipped) reasons[s.reason] = (reasons[s.reason] || 0) + 1;
  out.summary = {
    usersInExport: doc.users.length, toImport: out.plan.length, admins: out.plan.filter((p) => p.role === 'admin').length,
    alreadyImported: out.alreadyImported.length, skipped: out.skipped.length, skippedByReason: reasons,
    adminsNotImported: out.notes.orphanAdmins.length, learnerRowsWithoutAccount: out.notes.orphanLearners.length,
    progressSnapshots: out.progress.length, hashKinds: hashKinds(out.plan),
  };
  return out;
}

function hashKinds(plan) {
  const k = {};
  for (const p of plan) { const m = /^\$(2[abxy])\$(\d\d)\$/.exec(p.passwordHash); const key = m ? `$${m[1]}$${m[2]}` : 'other'; k[key] = (k[key] || 0) + 1; }
  return k;
}

const TRUNCATION_SIZES = new Set([100, 500, 1000, 5000, 10000]); // typical row limits of dashboards and API pages

/** Structure and completeness of the export itself, before any analysis. errors block the import; warnings need a human look. */
function validateExport(doc) {
  const errors = []; const warnings = [];
  if (!isObj(doc)) return { errors: ['the export is not a JSON object'], warnings, stats: {} };
  if (!Array.isArray(doc.users)) return { errors: ['"users" is missing or not an array'], warnings, stats: {} };
  const users = doc.users.filter(isObj);
  if (!users.length) errors.push('"users" is empty: nothing to import (an empty export is not proof that there are no users; check the query ran with owner rights)');
  const hasKey = (k) => users.some((u) => k in u);
  for (const k of ['id', 'email', 'encrypted_password']) if (users.length && !hasKey(k)) errors.push(`no user row has "${k}": the export query is missing that column`);
  for (const k of ['email_confirmed_at', 'is_anonymous', 'created_at']) if (users.length && !hasKey(k)) warnings.push(`no user row has "${k}": ${k === 'email_confirmed_at' ? 'every user will be treated as unconfirmed' : k === 'is_anonymous' ? 'anonymous users cannot be told apart' : 'creation dates will be today'}`);
  if (!Array.isArray(doc.admins)) warnings.push('"admins" is missing: NO administrator will be created');
  else if (doc.admins.length === 0) warnings.push('"admins" is empty: no administrator will be created (confirm that the CMS had no admins)');
  else if (!doc.admins.some((a) => isObj(a) && users.some((u) => String(u.id).toLowerCase() === String(a.user_id).toLowerCase()))) warnings.push('none of the admins matches a listed user');
  if (!Array.isArray(doc.learners)) warnings.push('"learners" is missing: profiles will be empty and no progress can be preserved');
  if (TRUNCATION_SIZES.has(doc.users.length)) warnings.push(`the export holds exactly ${doc.users.length} users, a common row limit: it may be truncated; confirm the real count with the owner`);
  const stats = {
    users: doc.users.length, admins: Array.isArray(doc.admins) ? doc.admins.length : null, learners: Array.isArray(doc.learners) ? doc.learners.length : null,
    anonymous: users.filter((u) => u.is_anonymous === true).length,
    withPasswordHash: users.filter((u) => typeof u.encrypted_password === 'string' && u.encrypted_password).length,
  };
  return { errors, warnings, stats };
}

/** The migration manifest: source counts and the exact expected effect on the destination. Ids and counts only: no e-mail, no hash. */
function buildManifest(a, { validation, fileSha256, existingCounts = null, importProgress = false, createdAt = new Date() } = {}) {
  const n = a.plan.length;
  const delta = { user_profiles: n, user_settings: n, user_stats: n, auth_accounts: n, adminAccounts: a.plan.filter((p) => p.role === 'admin').length };
  const manifest = {
    createdAt: createdAt.toISOString(), exportSha256: fileSha256 || null,
    source: validation ? validation.stats : null, validation: validation ? { errors: validation.errors, warnings: validation.warnings } : null,
    expectedDestination: { added: delta, before: existingCounts, after: existingCounts ? Object.fromEntries(Object.keys(existingCounts).map((k) => [k, existingCounts[k] + (delta[k] || 0)])) : null },
    alreadyImported: a.alreadyImported.length,
    skipped: { total: a.skipped.length, byReason: a.summary.skippedByReason, items: a.skipped.map((x) => ({ id: x.id, reason: x.reason })) },
    passwordHashes: a.summary.hashKinds,
    progress: { snapshots: a.progress.length, copiedIntoUserStats: Boolean(importProgress), rejectedFields: a.progress.reduce((t, p) => t + p.rejected.length, 0), note: 'client-written; see --progress-out for the full snapshot' },
    adminsNotImported: a.notes.orphanAdmins, learnerRowsWithoutAccount: a.notes.orphanLearners.length,
    plannedUserIds: a.plan.map((p) => p.userId),
  };
  return manifest;
}

/** Existing ids and e-mails in the destination, so the analysis can tell "already imported" from "e-mail taken". */
async function loadExisting(db) {
  const rows = (await db.query('select user_id, email from public.auth_accounts')).rows;
  const profiles = (await db.query('select user_id from public.user_profiles')).rows;
  const ids = new Set([...rows.map((r) => r.user_id), ...profiles.map((r) => r.user_id)]);
  const emails = new Map(rows.filter((r) => r.email).map((r) => [r.email, r.user_id]));
  const byId = new Map(rows.map((r) => [r.user_id, r.email || null]));
  for (const p of profiles) if (!byId.has(p.user_id)) byId.set(p.user_id, null); // a profile without a login
  return { ids, emails, byId };
}

async function countDestination(db) {
  const out = {};
  for (const t of ['user_profiles', 'user_settings', 'user_stats', 'auth_accounts']) out[t] = (await db.query(`select count(*)::int n from public.${t}`)).rows[0].n;
  return out;
}

/** Writes the plan in ONE transaction: either every account is imported or none. Existing ids are never touched. */
async function applyImport(db, plan, { importProgress = false } = {}) {
  return db.transaction(async (tx) => {
    let imported = 0;
    for (const p of plan) {
      const r = await tx.query(
        `insert into public.user_profiles (user_id, name, handle, city, college, bio, goal_id, email, phone, created_at, updated_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10) on conflict (user_id) do nothing returning user_id`,
        [p.userId, p.profile.name, p.profile.handle, p.profile.city, p.profile.college, p.profile.bio, p.profile.goalId, p.email, p.profile.phone, p.createdAt]);
      if (!r.rowCount) continue; // already there: leave it alone
      await tx.query('insert into public.user_settings (user_id, goal_id) values ($1, $2) on conflict do nothing', [p.userId, p.profile.goalId]);
      await tx.query('insert into public.user_stats (user_id) values ($1) on conflict do nothing', [p.userId]);
      if (importProgress && p.progress && Object.keys(p.progress).length) { // opt-in only; every column name comes from this module, never from the export
        const cols = Object.keys(p.progress);
        await tx.query(`update public.user_stats set ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, updated_at = now() where user_id = $1`, [p.userId, ...cols.map((c) => p.progress[c])]);
      }
      await tx.query(
        `insert into public.auth_accounts (user_id, email, password_hash, role, is_anonymous, last_login_at, created_at, updated_at)
         values ($1,$2,$3,$4,false,$5,$6,$6)`, [p.userId, p.email, p.passwordHash, p.role, p.lastLoginAt, p.createdAt]);
      imported += 1;
    }
    return { imported };
  });
}

module.exports = { analyze, validateExport, buildManifest, loadExisting, countDestination, applyImport, normalizeProgress, REASONS };
