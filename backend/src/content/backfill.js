// Moves the CMS document from the legacy table (public.cms_content) into the normalized tables (migration 009).
// Idempotent and non-destructive: the legacy document and its history are never changed; an existing state is never overwritten.
// Used by scripts/backfill-cms-content.js (dry run by default) and by the tests.
const crypto = require('node:crypto');
const builtin = require('../data/seed/builtin.json');
const { validateContentDocument } = require('./content-document');
const store = require('./cms-store');

/** Read-only report: what would be imported, and anything that needs a human decision. `q` only needs .query(). */
async function plan(q) {
  const state = await store.getState(q);
  const legacy = (await q.query('select data, version from public.cms_content where id = 1')).rows[0];
  if (!legacy) return { status: 'no-document', note: 'public.cms_content is empty: nothing to move.' };
  const check = validateContentDocument(legacy.data, builtin);
  const report = { status: state ? 'already-migrated' : 'would-migrate', legacyVersion: legacy.version, stateVersion: state ? state.version : null, errors: check.errors, warnings: check.warnings, counts: check.counts };
  // duplicates that are legal but suspicious: same stem+options, same flashcard front/back
  const dupes = [];
  const seen = new Map();
  for (const x of legacy.data.questions || []) { const k = JSON.stringify([x.stem, x.options]); if (seen.has(k)) dupes.push(`questions "${seen.get(k)}" and "${x.id}" have the same stem and options`); else seen.set(k, x.id); }
  const sf = new Map();
  for (const x of legacy.data.flashcards || []) { const k = JSON.stringify([x.front, x.back]); if (sf.has(k)) dupes.push(`flashcards "${sf.get(k)}" and "${x.id}" are identical`); else sf.set(k, x.id); }
  report.possibleDuplicates = dupes;
  const subjects = new Set([...builtin.subjects.map((s) => s.id), ...(await q.query('select id from public.content_subjects')).rows.map((r) => r.id)]);
  const passages = new Set([...builtin.passages.map((p) => p.id), ...(await q.query('select id from public.content_passages')).rows.map((r) => r.id)]);
  report.unknownSubjects = [...new Set((legacy.data.questions || []).filter((x) => typeof x.subjectId === 'string' && !subjects.has(x.subjectId)).map((x) => x.subjectId))];
  report.unknownPassages = [...new Set((legacy.data.questions || []).filter((x) => typeof x.passageId === 'string' && !passages.has(x.passageId)).map((x) => x.passageId))];
  report.sha256 = crypto.createHash('sha256').update(store.canon(legacy.data)).digest('hex');
  return report;
}

/** Imports the legacy document into the tables inside `tx` (the caller owns the transaction) and verifies the result. Throws to roll back. */
async function apply(tx) {
  await tx.query("select pg_advisory_xact_lock(hashtext('nyaya.cms_content'))");
  if (await store.getState(tx)) return { status: 'already-migrated' };
  const legacy = (await tx.query('select data, version from public.cms_content where id = 1 for update')).rows[0];
  if (!legacy) return { status: 'no-document' };
  const check = validateContentDocument(legacy.data, builtin);
  if (check.errors.length) { const e = new Error(`The legacy document is not valid (${check.errors.length} error(s)); nothing was moved. First: ${check.errors[0]}`); e.code = 'INVALID_CONTENT'; throw e; }
  const imported = await store.importDocument(tx, legacy.data, null);
  await tx.query('insert into public.cms_content_state (id, version, present_keys, extra) values (1, $1, $2::text[], $3::jsonb)', [legacy.version, imported.present, JSON.stringify(imported.extra)]);
  const back = await store.assembleDocument(tx);
  if (store.canon(back.data) !== store.canon(legacy.data)) { const e = new Error('Verification failed: the document rebuilt from the tables differs from the legacy document. Nothing was written.'); e.code = 'VERIFY_FAILED'; throw e; }
  await tx.query('insert into public.cms_audit_log (entity, entity_id, action, content_version, after) values ($1, $2, $3, $4, $5::jsonb)', ['content', 'document', 'import', legacy.version, JSON.stringify({ source: 'backfill', stats: imported.stats })]);
  await tx.query(`insert into public.cms_content_history (version, data, note) values ($1, $2::jsonb, $3) on conflict (version) do nothing`,
    [legacy.version, JSON.stringify(legacy.data), 'Moved into the content tables (backfill)']);
  return { status: 'migrated', version: legacy.version, stats: imported.stats };
}

module.exports = { plan, apply };
