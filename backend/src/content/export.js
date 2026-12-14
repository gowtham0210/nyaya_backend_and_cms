// Safe rollback of migration 009: proves that the whole-document row (public.cms_content) holds EXACTLY what the normalized tables hold
// (including every item-level edit), and can bring it up to date when it does not. Used by scripts/cms-document-export.js.
//   verify(q)        read-only: assembles the document from the tables and compares it with cms_content.data and with the history row of the
//                    current version. ok = all three are equal.
//   restoreLegacy(tx) inside the caller's transaction: writes the assembled document into cms_content (and the history row of the current
//                    version if missing), then verifies again. Throws (so the caller rolls back) if anything differs afterwards.
const store = require('./cms-store');

async function verify(q) {
  const state = await store.getState(q);
  if (!state) return { ok: true, tables: false, note: 'The content tables hold no document (never imported): cms_content is already the only copy.' };
  const asm = await store.assembleDocument(q);
  const legacy = (await q.query('select data, version from public.cms_content where id = 1')).rows[0];
  const hist = (await q.query('select data from public.cms_content_history where version = $1', [asm.version])).rows[0];
  const canon = store.canon(asm.data);
  const report = {
    tables: true,
    version: asm.version,
    legacyVersion: legacy ? legacy.version : null,
    legacyEqualsTables: Boolean(legacy) && legacy.version === asm.version && store.canon(legacy.data) === canon,
    historyRowForCurrentVersion: Boolean(hist),
    historyEqualsTables: Boolean(hist) && store.canon(hist.data) === canon,
  };
  report.ok = report.legacyEqualsTables && report.historyEqualsTables;
  return { ...report, data: asm.data };
}

async function restoreLegacy(tx) {
  await tx.query("select pg_advisory_xact_lock(hashtext('nyaya.cms_content'))");
  const before = await verify(tx);
  if (!before.tables) return { status: 'nothing-to-do', note: before.note };
  const json = JSON.stringify(before.data);
  await tx.query(
    `insert into public.cms_content (id, data, version) values (1, $1::jsonb, $2)
     on conflict (id) do update set data = excluded.data, version = excluded.version, updated_at = now()`, [json, before.version]);
  await tx.query(`insert into public.cms_content_history (version, data, note) values ($1, $2::jsonb, $3) on conflict (version) do nothing`, [before.version, json, 'Exported from the content tables before rollback']);
  const after = await verify(tx);
  if (!after.ok) { const e = new Error('Verification failed after the export: the stored document still differs from the tables. Nothing was written.'); e.code = 'VERIFY_FAILED'; throw e; }
  const { data, ...rest } = after;
  return { status: before.ok ? 'already-current' : 'exported', ...rest };
}

module.exports = { verify, restoreLegacy };
