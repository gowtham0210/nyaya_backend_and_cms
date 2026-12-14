// Loads the bundled seed document into public.cms_content, but ONLY when no content exists yet.
// Never overwrites or merges existing content. Pure of process side effects so tests can run it on any adapter.
//
//   seedContent(db, doc, { apply })   db = { query(sql, params), transaction(fn(tx)) }  (config/database.js interface)
//
// Returns { status, ... } where status is one of
//   'would-seed'    dry run, table empty: nothing was written
//   'seeded'        content row and history entry (version 1) were written, in one transaction
//   'exists'        content already present: nothing was changed (reports its version and timestamp)
//   'inconsistent'  history rows exist but no content row: nothing was changed, needs a human decision
//   'invalid'       the document failed validation: nothing was written
const crypto = require('node:crypto');
const builtin = require('../data/seed/builtin.json');
const { validateContentDocument } = require('./content-document');

const sha256 = (doc) => crypto.createHash('sha256').update(JSON.stringify(doc)).digest('hex');

async function currentState(q) {
  const content = (await q.query('select version, updated_at, octet_length(data::text) as bytes from public.cms_content where id = 1')).rows[0] || null;
  const history = (await q.query('select count(*)::int as n from public.cms_content_history')).rows[0].n;
  return { content, history };
}

async function seedContent(db, doc, { apply = false, sourceLabel = 'backend/src/data/seed/cms-content.json' } = {}) {
  const check = validateContentDocument(doc, builtin);
  const base = { counts: check.counts, warnings: check.warnings, bytes: check.bytes, sha256: check.errors.length ? null : sha256(doc) };
  if (check.errors.length) return { status: 'invalid', errors: check.errors, ...base };

  if (!apply) {
    const s = await currentState(db);
    if (s.content) return { status: 'exists', version: s.content.version, updatedAt: s.content.updated_at, dryRun: true, ...base };
    if (s.history > 0) return { status: 'inconsistent', historyRows: s.history, dryRun: true, ...base };
    return { status: 'would-seed', dryRun: true, ...base };
  }

  return db.transaction(async (tx) => {
    // History without content means something was removed by hand: do not guess, stop and report.
    const pre = await currentState(tx);
    if (!pre.content && pre.history > 0) return { status: 'inconsistent', historyRows: pre.history, ...base };

    // ON CONFLICT DO NOTHING: if another process inserted the row first, this inserts nothing and changes nothing.
    const ins = await tx.query('insert into public.cms_content (id, data, version, updated_by) values (1, $1::jsonb, 1, null) on conflict (id) do nothing returning version', [JSON.stringify(doc)]);
    if (ins.rowCount === 0) {
      const s = await currentState(tx);
      return { status: 'exists', version: s.content.version, updatedAt: s.content.updated_at, ...base };
    }
    await tx.query(
      'insert into public.cms_content_history (version, data, updated_by, updated_by_email, note) values (1, $1::jsonb, null, null, $2)',
      [JSON.stringify(doc), `Initial seed from ${sourceLabel} (sha256 ${base.sha256})`],
    );
    return { status: 'seeded', version: 1, ...base };
  });
}

module.exports = { seedContent, sha256 };
