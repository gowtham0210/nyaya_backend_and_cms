const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { setupDatabase } = require('./helpers/db');

let pg;
before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });

const LIBRARY = ['law_acts', 'law_sections', 'law_section_versions', 'law_section_parts', 'law_old_new_map', 'law_judgments', 'law_judgment_citations', 'law_judgment_links', 'law_judgment_paragraphs'];
const CHAT = ['chat_conversations', 'chat_messages', 'chat_traces', 'chat_usage_daily', 'chat_service_usage_daily', 'chat_service_state', 'chat_reports'];

const q = (sql, params) => pg.query(sql, params);
const one = async (sql, params) => (await q(sql, params)).rows[0];

async function act(code, extra = '') {
  return (await one(`insert into public.law_acts (code, title, year ${extra ? ', ' + extra.cols : ''}) values ($1, $2, 2023 ${extra ? ', ' + extra.vals : ''}) returning id`, [code, code + ' Act'])).id;
}

test('013 and 014 create their tables with Row Level Security on and no policies', async () => {
  const all = [...LIBRARY, ...CHAT];
  const r = await q(`select relname, relrowsecurity from pg_class where relname = any($1::text[]) and relkind = 'r'`, [all]);
  assert.strictEqual(r.rows.length, all.length);
  for (const row of r.rows) assert.strictEqual(row.relrowsecurity, true, `${row.relname} has RLS off`);
  assert.strictEqual((await one(`select count(*)::int n from pg_policies where schemaname = 'public' and tablename = any($1::text[])`, [all])).n, 0);
});

test('an act is unique per code and state; a state act needs a state', async () => {
  await act('BNS');
  await assert.rejects(act('BNS'), /duplicate|unique/i);
  await assert.rejects(q(`insert into public.law_acts (code, title, jurisdiction) values ('TN1', 'x', 'state')`), /state_required|check/i);
  await q(`insert into public.law_acts (code, title, jurisdiction, state) values ('RENT', 'Rent Act', 'state', 'Tamil Nadu')`);
  await q(`insert into public.law_acts (code, title, jurisdiction, state) values ('RENT', 'Rent Act', 'state', 'Kerala')`);
});

test('a section has one current version, and the version in force on a date is one query', async () => {
  const a = await act('BNSX');
  const s = (await one(`insert into public.law_sections (act_id, number, passage_id) values ($1, '103', 'bnsx-103') returning id`, [a])).id;
  await q(`insert into public.law_section_versions (section_id, version, text, valid_from, valid_to, status) values ($1, 1, 'old text', '2024-07-01', '2025-01-01', 'amended')`, [s]);
  await q(`insert into public.law_section_versions (section_id, version, text, valid_from) values ($1, 2, 'new text', '2025-01-01')`, [s]);
  await assert.rejects(q(`insert into public.law_section_versions (section_id, version, text, valid_from) values ($1, 3, 'another open one', '2026-01-01')`, [s]), /unique/i);
  await assert.rejects(q(`insert into public.law_section_versions (section_id, version, text, valid_from, valid_to) values ($1, 4, 'x', '2026-02-01', '2026-01-01')`, [s]), /range|check/i);
  const at = async (d) => (await one(`select text from public.law_section_versions where section_id = $1 and valid_from <= $2 and (valid_to is null or valid_to > $2)`, [s, d])).text;
  assert.strictEqual(await at('2024-12-31'), 'old text');
  assert.strictEqual(await at('2025-06-01'), 'new text');
});

test('full-text search is generated and finds a section part', async () => {
  const a = await act('BSAX');
  const s = (await one(`insert into public.law_sections (act_id, number, passage_id) values ($1, '1', 'bsax-1') returning id`, [a])).id;
  const v = (await one(`insert into public.law_section_versions (section_id, version, text, valid_from) values ($1, 1, 'Whoever commits murder shall be punished with death.', '2024-07-01') returning id`, [s])).id;
  await q(`insert into public.law_section_parts (version_id, label, text, passage_id) values ($1, '(1)', 'Whoever commits murder shall be punished with death.', 'bsax-1-1')`, [v]);
  const hit = await q(`select passage_id from public.law_section_parts where search @@ plainto_tsquery('english', 'punishment for murder')`);
  assert.deepStrictEqual(hit.rows.map((r) => r.passage_id), ['bsax-1-1']);
});

test('old-to-new map: approved needs a reviewer date, omitted has no target, a pair is stored once', async () => {
  const old = await act('IPCX'); const nw = await act('BNSY');
  await q(`insert into public.law_old_new_map (old_act_id, old_section, new_act_id, new_section) values ($1, '302', $2, '103')`, [old, nw]);
  await assert.rejects(q(`insert into public.law_old_new_map (old_act_id, old_section, new_act_id, new_section) values ($1, '302', $2, '103')`, [old, nw]), /unique/i);
  await assert.rejects(q(`insert into public.law_old_new_map (old_act_id, old_section, new_act_id, new_section, relation) values ($1, '309', $2, '5', 'omitted')`, [old, nw]), /omitted|check/i);
  await q(`insert into public.law_old_new_map (old_act_id, old_section, relation) values ($1, '309', 'omitted')`, [old]);
  await assert.rejects(q(`insert into public.law_old_new_map (old_act_id, old_section, relation) values ($1, '310', 'omitted')  `, [old]).then(() => q(`update public.law_old_new_map set review_status = 'approved' where old_section = '310'`)), /reviewer|check/i);
});

test('a judgment has many citations; any printed form is found once, whatever the spacing and punctuation', async () => {
  const j = (await one(`insert into public.law_judgments (passage_id, case_name, court) values ('jud-test-1', 'A v. B', 'Supreme Court of India') returning id`)).id;
  await q(`insert into public.law_judgment_citations (judgment_id, kind, citation, is_official) values ($1, 'neutral', '2024 INSC 123', true), ($1, 'scc', '(2024) 5 SCC 1', false)`, [j]);
  const found = async (c) => (await q(`select judgment_id from public.law_judgment_citations where citation_norm = lower(regexp_replace($1, '[^A-Za-z0-9]+', '', 'g'))`, [c])).rows;
  assert.strictEqual((await found('2024  insc 123')).length, 1);
  assert.strictEqual((await found('(2024) 5 S.C.C. 1')).length, 1);
  assert.strictEqual((await found('2024 INSC 999')).length, 0);
  const other = (await one(`insert into public.law_judgments (passage_id, case_name, court) values ('jud-test-2', 'C v. D', 'Supreme Court of India') returning id`)).id;
  await assert.rejects(q(`insert into public.law_judgment_citations (judgment_id, kind, citation) values ($1, 'scc', '(2024) 5 SCC 1')`, [other]), /unique/i);
  await assert.rejects(q(`insert into public.law_judgment_citations (judgment_id, kind, citation, is_official) values ($1, 'air', 'AIR 2024 SC 1', true)`, [j]), /unique/i);
});

test('judgment links and paragraph roles are constrained', async () => {
  const a = (await one(`insert into public.law_judgments (passage_id, case_name, court) values ('jud-test-3', 'E v. F', 'SC') returning id`)).id;
  const b = (await one(`insert into public.law_judgments (passage_id, case_name, court) values ('jud-test-4', 'G v. H', 'SC') returning id`)).id;
  await q(`insert into public.law_judgment_links (judgment_id, other_id, relation) values ($1, $2, 'overruled_by')`, [a, b]);
  await assert.rejects(q(`insert into public.law_judgment_links (judgment_id, other_id, relation) values ($1, $1, 'followed_by')`, [a]), /not_self|check/i);
  await q(`insert into public.law_judgment_paragraphs (judgment_id, para_no, role, text, passage_id) values ($1, 45, 'decision', 'We hold that...', 'jud-test-3-p45')`, [a]);
  await assert.rejects(q(`insert into public.law_judgment_paragraphs (judgment_id, para_no, role, text, passage_id) values ($1, 46, 'opinion', 'x', 'jud-test-3-p46')`, [a]), /role|check/i);
  await assert.rejects(q(`insert into public.law_judgment_paragraphs (judgment_id, para_no, text, passage_id) values ($1, 45, 'dup', 'jud-test-3-p45b')`, [a]), /unique/i);
});

test('the read views show approved content only', async () => {
  const a = await act('APPR');
  const s = (await one(`insert into public.law_sections (act_id, number, passage_id) values ($1, '1', 'appr-1') returning id`, [a])).id;
  await q(`insert into public.law_section_versions (section_id, version, text, valid_from) values ($1, 1, 'draft text', '2024-07-01')`, [s]);
  assert.strictEqual((await q(`select 1 from public.law_sections_current where passage_id = 'appr-1'`)).rows.length, 0, 'draft act and draft version are hidden');
  await q(`update public.law_acts set review_status = 'approved', reviewed_at = now() where id = $1`, [a]);
  assert.strictEqual((await q(`select 1 from public.law_sections_current where passage_id = 'appr-1'`)).rows.length, 0, 'draft version still hidden');
  await q(`update public.law_section_versions set review_status = 'approved', reviewed_at = now() where section_id = $1`, [s]);
  assert.strictEqual((await q(`select 1 from public.law_sections_current where passage_id = 'appr-1'`)).rows.length, 1);
});

test('chat: deleting a learner removes their conversations, messages, traces and reports; usage and the off switch have safe defaults', async () => {
  const uid = '22222222-2222-4222-8222-222222222222';
  await q('insert into public.user_profiles (user_id) values ($1)', [uid]);
  const c = (await one('insert into public.chat_conversations (user_id) values ($1) returning id', [uid])).id;
  await q(`insert into public.chat_messages (conversation_id, role, content) values ($1, 'user', 'What is Section 103 BNS?')`, [c]);
  const m = (await one(`insert into public.chat_messages (conversation_id, role, content, intent) values ($1, 'assistant', 'It says ... [src:bns-103]', 'explain_provision') returning id`, [c])).id;
  await q(`insert into public.chat_traces (message_id, model, cost_micro_usd) values ($1, 'test-model', 1200)`, [m]);
  await q(`insert into public.chat_reports (message_id, user_id, reason) values ($1, $2, 'wrong_law')`, [m, uid]);
  await assert.rejects(q(`insert into public.chat_reports (message_id, user_id, reason) values ($1, $2, 'other')`, [m, uid]), /unique/i);
  await assert.rejects(q(`insert into public.chat_messages (conversation_id, role, content, intent) values ($1, 'user', 'x', 'explain')`, [c]), /assistant_fields|check/i);
  await q(`insert into public.chat_usage_daily (user_id, day, questions) values ($1, current_date, 1)`, [uid]);
  const state = await one('select * from public.chat_service_state');
  assert.strictEqual(state.enabled, false, 'the service starts switched off');
  assert.strictEqual(state.free_daily_questions, 5);
  await assert.rejects(q('insert into public.chat_service_state (id) values (false)'), /check|unique/i);
  await q('delete from public.user_profiles where user_id = $1', [uid]);
  for (const t of ['chat_conversations', 'chat_messages', 'chat_traces', 'chat_reports', 'chat_usage_daily']) {
    assert.strictEqual((await one(`select count(*)::int n from public.${t}`)).n, 0, `${t} not cleaned up`);
  }
});
