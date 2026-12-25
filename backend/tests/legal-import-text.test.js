// The law text spreadsheet importer: CSV reading, validation, dry run vs apply, drafts only, approved text never changed.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { setupDatabase } = require('./helpers/db');
const { parseCsv, parseDate, readRows, importLawText } = require('../src/legal/import-text');

let pg;
let db;
const q = (sql, p) => pg.query(sql, p);
const n = async (sql, p) => +(await q(sql, p)).rows[0].n;
const HEAD = 'act_code,section_number,heading,text,in_force_from,source_url,chapter';
const csv = (...lines) => [HEAD, ...lines].join('\r\n') + '\r\n';
const MURDER = 'Whoever commits murder shall be punished with death or imprisonment for life, and shall also be liable to fine.';

before(async () => {
  pg = await setupDatabase();
  db = { query: (s, p) => pg.query(s, p), transaction: async (fn) => { await pg.query('begin'); try { const r = await fn({ query: (s, p) => pg.query(s, p) }); await pg.query('commit'); return r; } catch (e) { await pg.query('rollback'); throw e; } } };
  await q("insert into public.law_acts (code, title, year, in_force_from) values ('BNS', 'Bharatiya Nyaya Sanhita, 2023', 2023, '2024-07-01')");
  await q("insert into public.law_acts (code, title, year) values ('NODATE', 'An act with no in-force date', 2000)");
});
after(async () => { await pg.close(); });

test('the CSV reader handles quotes, doubled quotes, commas and line breaks inside cells, and a BOM', () => {
  const rows = parseCsv('\ufeffa,b,c\r\n"x, y","say ""hi""","line1\nline2"\r\n\r\nlast,,\r\n');
  assert.deepStrictEqual(rows, [['a', 'b', 'c'], ['x, y', 'say "hi"', 'line1\nline2'], ['last', '', '']]);
  assert.throws(() => parseCsv('a,b\r\n"never closed,1\r\n'), /never closed/);
});

test('dates accept ISO and day-first forms, and refuse impossible dates', () => {
  assert.strictEqual(parseDate('2024-07-01'), '2024-07-01');
  assert.strictEqual(parseDate('01-07-2024'), '2024-07-01');
  assert.strictEqual(parseDate('1/7/2024'), '2024-07-01');
  assert.strictEqual(parseDate('31-02-2024'), null);
  assert.strictEqual(parseDate('July 2024'), null);
});

test('validation reports every bad row with its spreadsheet row number', () => {
  const { rows, errors } = readRows(csv(
    `BNS,103,Murder,"${MURDER}",2024-07-01,https://x,`,
    'BNS,104,Placeholder,PASTE THE EXACT TEXT FROM THE OFFICIAL SOURCE HERE,2024-07-01,,',
    'BNS,105,Empty,,2024-07-01,,',
    'BNS,106,Bad date,Some text here.,someday,,',
    `BNS,103,Duplicate,"${MURDER}",2024-07-01,,`,
    `B N S!,107,Bad act,"${MURDER}",2024-07-01,,`,
  ));
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(errors.length, 5);
  assert.match(errors.join('\n'), /row 3 .*placeholder/);
  assert.match(errors.join('\n'), /row 4 .*empty/);
  assert.match(errors.join('\n'), /row 5 .*not a real date/);
  assert.match(errors.join('\n'), /row 6 .*more than once/);
  assert.match(errors.join('\n'), /row 7 .*valid act code/);
  assert.match(readRows('act_code,heading\r\nBNS,x\r\n').errors.join(' '), /Missing column "section_number"/);
  assert.match(readRows('').errors[0], /empty/);
});

test('a dry run reads only: it reports what would happen and writes nothing', async () => {
  const r = await importLawText(db, csv(`BNS,103,Punishment for murder,"${MURDER}",,https://indiacode,Of Offences`), { apply: false });
  assert.strictEqual(r.status, 'dry-run');
  assert.deepStrictEqual([r.summary.createSections, r.summary.createVersions, r.summary.errors.length], [1, 1, 0]);
  assert.strictEqual(await n('select count(*) as n from public.law_sections'), 0);
});

test('an unknown act, or no date anywhere, is an error and apply writes nothing at all', async () => {
  const bad = csv(`BNS,103,Murder,"${MURDER}",,x,`, `XYZ,1,Nope,"Some text for an act that is not there.",2024-07-01,x,`, 'NODATE,1,No date,"Text but no date anywhere.",,x,');
  const dry = await importLawText(db, bad, { apply: false });
  assert.strictEqual(dry.status, 'dry-run-errors');
  assert.match(dry.summary.errors.join('\n'), /no act with code "XYZ"/);
  assert.match(dry.summary.errors.join('\n'), /no in_force_from/);
  const applied = await importLawText(db, bad, { apply: true });
  assert.strictEqual(applied.status, 'refused');
  assert.strictEqual(await n('select count(*) as n from public.law_sections'), 0, 'the good row was NOT written either');
});

test('apply creates the section, a DRAFT version with the exact text, and one part; the act default date is used', async () => {
  const r = await importLawText(db, csv(`BNS,103,Punishment for murder,"${MURDER}",,https://indiacode,Of Offences`), { apply: true });
  assert.strictEqual(r.status, 'applied');
  assert.deepStrictEqual(r.done, { sections: 1, versions: 1, draftsUpdated: 0 });
  const v = (await q("select v.text, v.review_status, v.valid_from::text as vf, s.passage_id, s.heading, s.chapter from public.law_section_versions v join public.law_sections s on s.id = v.section_id")).rows[0];
  assert.deepStrictEqual([v.text, v.review_status, v.vf, v.passage_id, v.heading, v.chapter], [MURDER, 'draft', '2024-07-01', 'bns-103', 'Punishment for murder', 'Of Offences']);
  const part = (await q("select label, text, passage_id from public.law_section_parts")).rows;
  assert.deepStrictEqual(part, [{ label: '', text: MURDER, passage_id: 'bns-103' }]);
});

test('running the same file again changes nothing', async () => {
  const r = await importLawText(db, csv(`BNS,103,Punishment for murder,"${MURDER}",,https://indiacode,Of Offences`), { apply: true });
  assert.strictEqual(r.status, 'applied');
  assert.deepStrictEqual(r.done, { sections: 0, versions: 0, draftsUpdated: 0 });
  assert.strictEqual(r.summary.unchanged, 1);
  assert.strictEqual(await n('select count(*) as n from public.law_section_versions'), 1);
});

test('a corrected text updates the DRAFT in place (version and part), without making a second version', async () => {
  const fixed = `${MURDER.replace('shall be punished', 'shall be punished')} [corrected]`;
  const r = await importLawText(db, csv(`BNS,103,Punishment for murder,"${fixed}",,https://indiacode,`), { apply: true });
  assert.deepStrictEqual(r.done, { sections: 0, versions: 0, draftsUpdated: 1 });
  assert.strictEqual(await n('select count(*) as n from public.law_section_versions'), 1);
  assert.strictEqual((await q('select text from public.law_section_versions')).rows[0].text, fixed);
  assert.strictEqual((await q('select text from public.law_section_parts')).rows[0].text, fixed);
});

test('APPROVED text is never changed: a different file is reported and skipped', async () => {
  const approved = (await q("select id, text from public.law_section_versions")).rows[0];
  await q("update public.law_section_versions set review_status = 'approved', reviewed_at = now() where id = $1", [approved.id]);
  const r = await importLawText(db, csv('BNS,103,Punishment for murder,"A different wording that should not overwrite approved text.",,x,'), { apply: true });
  assert.strictEqual(r.status, 'applied');
  assert.deepStrictEqual(r.summary.approvedDiffers, ['BNS 103']);
  assert.deepStrictEqual(r.done, { sections: 0, versions: 0, draftsUpdated: 0 });
  assert.strictEqual((await q('select text from public.law_section_versions where id = $1', [approved.id])).rows[0].text, approved.text);
});

test('rows without a source_url are listed so the reviewer can be asked for one; several sections import together', async () => {
  const r = await importLawText(db, csv('BNS,100,Culpable homicide,"Whoever causes death by doing an act with the intention of causing death is guilty of culpable homicide.",,,', 'BNS,101,When it is murder,"Except in the cases hereinafter excepted, culpable homicide is murder.",2024-07-01,x,'), { apply: true });
  assert.deepStrictEqual(r.done, { sections: 2, versions: 2, draftsUpdated: 0 });
  assert.deepStrictEqual(r.summary.noSource, ['BNS 100']);
  assert.strictEqual(await n("select count(*) as n from public.law_section_versions where review_status = 'draft'"), 2);
  const pos = (await q("select number, position from public.law_sections order by position")).rows;
  assert.deepStrictEqual(pos.map((p) => p.number), ['103', '100', '101']);
});
