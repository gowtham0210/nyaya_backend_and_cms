// Ask Senior API (Phase 5): switch, limits, spending cap, history, deletion, reports, SSE. In-memory PostgreSQL, real migrations, stub or scripted model.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { resetState, uniqueEmail, PASSWORD } = require('./helpers/backend-auth');
const app = require('../src/app');
const config = require('../src/config/env');
const { setProvider } = require('../src/chat/providers');
const { createStubProvider } = require('../src/chat/providers/stub');
const chat = require('../src/services/chat.service');

let pg; let admin; let learner; let other;
const call = (method, p, body, token) => {
  let r = request(app)[method](`/api/v1${p}`);
  if (token) r = r.set('Authorization', `Bearer ${token}`);
  return body === undefined ? r : r.send(body);
};
const make = async (role = 'learner') => {
  const email = uniqueEmail();
  const d = (await call('post', '/auth/register', { email, password: PASSWORD, name: 'Test Person' })).body.data;
  if (role === 'admin') {
    await pg.query('update public.auth_accounts set role = \'admin\' where user_id = $1', [d.user.id]);
    d.accessToken = (await call('post', '/auth/login', { email, password: PASSWORD })).body.data.accessToken;
  }
  return d;
};
const L = (m, p, body) => call(m, p, body, learner.accessToken);
const A = (m, p, body) => call(m, p, body, admin.accessToken);
const one = async (sql, p) => (await pg.query(sql, p)).rows[0];
const ask = (question = 'Explain Section 103 of the BNS', extra = {}) => L('post', '/chat/messages', { question, ...extra });
const turnOn = (extra = {}) => A('put', '/admin/chat/service', { enabled: true, ...extra });

before(async () => {
  pg = await setupDatabase();
  const act = (await one(`insert into public.law_acts (code, title, jurisdiction, review_status, reviewed_at) values ('BNS', 'Bharatiya Nyaya Sanhita, 2023', 'central', 'approved', now()) returning id`)).id;
  const sec = (await one(`insert into public.law_sections (act_id, number, heading, passage_id) values ($1, '103', 'Murder', 'bns-103') returning id`, [act])).id;
  await pg.query(`insert into public.law_section_versions (section_id, version, text, valid_from, review_status, reviewed_at) values ($1, 1, 'Whoever commits murder shall be punished with death or imprisonment for life, and shall also be liable to fine.', '2024-07-01', 'approved', now())`, [sec]);
});
after(async () => { setProvider(createStubProvider()); await pg.close(); });
beforeEach(async () => {
  resetState(); setProvider(createStubProvider()); chat._inFlight.clear();
  Object.assign(config.chat.pricing, { inputUsdPerMTok: 0, outputUsdPerMTok: 0 });
  await pg.exec(`delete from public.chat_conversations; delete from public.chat_usage_daily; delete from public.chat_service_usage_daily; update public.chat_service_state set enabled = false, daily_cap_micro_usd = 0, free_daily_questions = 5, retention_days = 90;`);
  admin = await make('admin'); learner = await make(); other = await make();
});

test('Ask Senior starts OFF; sign-in is required; guests are refused', async () => {
  assert.strictEqual((await call('post', '/chat/messages', { question: 'hi' })).status, 401);
  const off = await ask();
  assert.deepStrictEqual([off.status, off.body.error.code], [503, 'CHAT_DISABLED']);
  assert.strictEqual((await L('get', '/chat/status')).body.data.enabled, false);
  await turnOn();
  const guest = (await call('post', '/auth/guest', {})).body.data;
  const g = await call('post', '/chat/messages', { question: 'Explain Section 103 of the BNS' }, guest.accessToken);
  assert.deepStrictEqual([g.status, g.body.error.code], [403, 'CHAT_REQUIRES_ACCOUNT']);
});

test('an answer is returned, checked, stored with its sources and trace, and counted', async () => {
  await turnOn();
  const r = await ask();
  assert.strictEqual(r.status, 200);
  const d = r.body.data;
  assert.strictEqual(d.remaining, 4);
  assert.strictEqual(d.message.status, 'complete');
  assert.match(d.message.content, /Whoever commits murder shall be punished with death or imprisonment for life/);
  assert.deepStrictEqual(d.message.sources, [{ id: 'sec:bns:103', kind: 'section', label: 'Sec. 103 BNS · Murder' }]);
  const conv = (await L('get', `/chat/conversations/${d.conversationId}`)).body.data;
  assert.deepStrictEqual(conv.messages.map((m) => m.role), ['user', 'assistant']);
  assert.strictEqual(conv.title, 'Explain Section 103 of the BNS');
  const trace = await one('select model, steps, latency_ms from public.chat_traces where message_id = $1', [d.message.id]);
  assert.deepStrictEqual([trace.model, trace.steps[0].intent, trace.steps[1].tool], ['stub-1', 'explain_provision', 'get_section']);
  const msg = await one('select intent, checker_report, skill_version from public.chat_messages where id = $1', [d.message.id]);
  assert.deepStrictEqual([msg.intent, msg.checker_report.outcome], ['explain_provision', 'ok']);
  const st = (await L('get', '/chat/status')).body.data;
  assert.deepStrictEqual([st.questionsToday, st.remaining, st.dailyLimit, st.isPro], [1, 4, 5, false]);
  assert.match(st.resetsAt, /T\d\d:\d\d:\d\d\.\d{3}Z$/);
});

test('free limit: the next question after the limit is refused; Pro is unlimited; the count is per learner', async () => {
  await turnOn({ freeDailyQuestions: 2 });
  assert.strictEqual((await ask()).body.data.remaining, 1);
  assert.strictEqual((await ask()).body.data.remaining, 0);
  const third = await ask();
  assert.deepStrictEqual([third.status, third.body.error.code, third.body.error.details.limit], [429, 'CHAT_LIMIT', 2]);
  assert.strictEqual((await call('post', '/chat/messages', { question: 'Explain Section 103 of the BNS' }, other.accessToken)).status, 200);
  await pg.query('update public.user_profiles set is_pro = true where user_id = $1', [learner.user.id]);
  const pro = await ask();
  assert.deepStrictEqual([pro.status, pro.body.data.remaining], [200, null]);
  assert.strictEqual((await L('get', '/chat/status')).body.data.remaining, null);
  await A('put', '/admin/chat/service', { freeDailyQuestions: 0 });
  assert.strictEqual((await call('post', '/chat/messages', { question: 'x y' }, other.accessToken)).body.error.code, 'CHAT_LIMIT');
});

test('a failed answer is not counted and nothing is stored; the learner sees a plain message', async () => {
  await turnOn();
  setProvider({ ...createStubProvider(), converse: async () => { throw new Error('AccessDenied arn:aws:secret'); } });
  const r = await ask();
  assert.deepStrictEqual([r.status, r.body.error.code], [503, 'CHAT_FAILED']);
  assert.ok(!JSON.stringify(r.body).includes('secret'));
  assert.strictEqual((await L('get', '/chat/status')).body.data.questionsToday, 0);
  assert.strictEqual((await one('select count(*)::int as n from public.chat_messages')).n, 0);
});

test('one question at a time per learner', async () => {
  await turnOn();
  let release; const gate = new Promise((r) => { release = r; });
  const stub = createStubProvider();
  setProvider({ ...stub, converse: async (a) => { await gate; return stub.converse(a); } });
  const first = ask().then((r) => r); // supertest only sends the request once it is awaited or .then-ed
  await new Promise((r) => setTimeout(r, 150));
  const second = await ask();
  assert.deepStrictEqual([second.status, second.body.error.code], [429, 'CHAT_BUSY']);
  release();
  assert.strictEqual((await first).status, 200);
  assert.strictEqual((await L('get', '/chat/status')).body.data.questionsToday, 1, 'the refused attempt was not counted');
});

test('spending cap: cost is counted from tokens and prices; at the cap Senior rests; a real model needs a cap and prices to run', async () => {
  const cheap = { name: 'bedrock', model: 'fake', applyGuardrail: async () => ({ blocked: false }), converse: async () => ({ text: 'Murder is punished by death or life. [src:sec:bns:103] As of 2026-12-22.', toolCalls: [], usage: { inputTokens: 100, outputTokens: 0 } }) };
  setProvider(cheap);
  const noCap = await turnOn();
  assert.deepStrictEqual([noCap.status, noCap.body.error.code], [409, 'NEEDS_CAP']);
  await turnOn({ dailyCapUsd: 0.0002 });
  const noPrice = await ask();
  assert.deepStrictEqual([noPrice.status, noPrice.body.error.code], [503, 'CHAT_NOT_CONFIGURED']);
  Object.assign(config.chat.pricing, { inputUsdPerMTok: 1, outputUsdPerMTok: 5 }); // 1 USD per million tokens = 1 micro-USD per token
  assert.strictEqual((await ask('Explain Section 103 of the BNS')).status, 200); // each question calls the model twice (coverage): 2 x 100 tokens = 200 micro-USD
  const svc = (await A('get', '/admin/chat/service')).body.data;
  assert.deepStrictEqual([svc.provider, svc.today.questions], ['bedrock', 1]);
  assert.ok(svc.today.costUsd >= 0.0001, `cost counted: ${svc.today.costUsd}`);
  const next = await ask('Explain Section 103 of the BNS');
  assert.deepStrictEqual([next.status, next.body.error.code], [503, 'CHAT_BUDGET_REACHED']);
  assert.strictEqual((await L('get', '/chat/status')).body.data.questionsToday, 1, 'a refused question is not counted');
});

test('conversations: continue one, list, read, delete one, delete all; never another learner\'s', async () => {
  await turnOn();
  const first = (await ask()).body.data;
  const next = await ask('Explain Article 21', { conversationId: first.conversationId });
  assert.strictEqual(next.body.data.conversationId, first.conversationId);
  assert.strictEqual((await L('get', `/chat/conversations/${first.conversationId}`)).body.data.messages.length, 4);
  assert.deepStrictEqual((await L('get', '/chat/conversations')).body.meta, { total: 1, limit: 20, offset: 0 });
  assert.strictEqual((await call('get', `/chat/conversations/${first.conversationId}`, undefined, other.accessToken)).status, 404);
  assert.strictEqual((await call('delete', `/chat/conversations/${first.conversationId}`, undefined, other.accessToken)).status, 404);
  assert.strictEqual((await call('post', '/chat/messages', { question: 'hello there', conversationId: first.conversationId }, other.accessToken)).status, 404);
  assert.strictEqual((await L('delete', `/chat/conversations/${first.conversationId}`)).body.data.deleted, 1);
  assert.strictEqual((await L('get', `/chat/conversations/${first.conversationId}`)).status, 404);
  await ask(); await ask();
  assert.strictEqual((await L('delete', '/chat/conversations')).body.data.deleted, 2);
  assert.strictEqual((await one('select count(*)::int as n from public.chat_messages')).n, 0);
  assert.strictEqual((await one('select count(*)::int as n from public.chat_traces')).n, 0);
});

test('reports: a learner flags an answer, the admin queue shows question and answer, resolving can add it to the test set', async () => {
  await turnOn();
  const msg = (await ask()).body.data;
  assert.strictEqual((await call('post', `/chat/messages/${msg.message.id}/report`, { reason: 'wrong_law' }, other.accessToken)).status, 404);
  assert.strictEqual((await L('post', `/chat/messages/${msg.message.id}/report`, { reason: 'bogus' })).status, 400);
  assert.strictEqual((await L('post', `/chat/messages/${msg.message.id}/report`, { reason: 'wrong_law', note: 'section looks old' })).status, 201);
  assert.strictEqual((await L('post', `/chat/messages/${msg.message.id}/report`, { reason: 'outdated' })).status, 201, 'reporting again replaces, it does not duplicate');
  assert.strictEqual((await one('select count(*)::int as n from public.chat_reports')).n, 1);
  assert.strictEqual((await L('get', `/chat/conversations/${msg.conversationId}`)).body.data.messages[1].reported, true);
  assert.strictEqual((await L('get', '/admin/chat/reports')).status, 403);
  const q = (await A('get', '/admin/chat/reports?status=open')).body;
  assert.deepStrictEqual([q.meta.total, q.data[0].reason, q.data[0].question, q.data[0].checker.outcome], [1, 'outdated', 'Explain Section 103 of the BNS', 'ok']);
  const res = await A('post', `/admin/chat/reports/${q.data[0].id}/resolve`, { status: 'fixed', addToTestSet: true });
  assert.deepStrictEqual([res.body.data.status, res.body.data.addedToTestSet], ['fixed', true]);
  assert.strictEqual((await A('get', '/admin/chat/reports?status=open')).body.meta.total, 0);
  assert.strictEqual((await A('post', '/admin/chat/reports/11111111-1111-4111-8111-111111111111/resolve', { status: 'fixed' })).status, 404);
});

test('admin settings: learners cannot read or change them; changes are validated and audited', async () => {
  assert.strictEqual((await L('get', '/admin/chat/service')).status, 403);
  assert.strictEqual((await L('put', '/admin/chat/service', { enabled: true })).status, 403);
  assert.strictEqual((await A('put', '/admin/chat/service', {})).status, 400);
  assert.strictEqual((await A('put', '/admin/chat/service', { enabled: true, sneaky: 1 })).status, 400);
  assert.strictEqual((await A('put', '/admin/chat/service', { freeDailyQuestions: -1 })).status, 400);
  const audits = async () => (await one(`select count(*)::int as n from public.cms_audit_log where entity = 'chat_service' and action = 'setting'`)).n;
  const before = await audits();
  const ok = (await A('put', '/admin/chat/service', { dailyCapUsd: 12.5, freeDailyQuestions: 7, retentionDays: 30 })).body.data;
  assert.deepStrictEqual([ok.enabled, ok.dailyCapUsd, ok.freeDailyQuestions, ok.retentionDays], [false, 12.5, 7, 30]);
  assert.strictEqual(await audits(), before + 1);
});

test('validation: empty or too long questions, unknown fields and bad IDs are refused before anything is counted', async () => {
  await turnOn();
  for (const body of [{ question: '' }, { question: 'x'.repeat(1001) }, { question: 'ok ok', extra: 1 }, { question: 'ok ok', entry: { type: 'bogus', id: '1' } }, { question: 'ok ok', conversationId: 'nope' }]) {
    assert.strictEqual((await L('post', '/chat/messages', body)).status, 400, JSON.stringify(body).slice(0, 60));
  }
  assert.strictEqual((await L('get', '/chat/conversations/not-a-uuid')).status, 400);
  assert.strictEqual((await L('get', '/chat/status')).body.data.questionsToday, 0);
});

test('server-sent events: progress, then the checked answer; limit errors before the stream are normal JSON', async () => {
  await turnOn({ freeDailyQuestions: 1 });
  const sse = await L('post', '/chat/messages', { question: 'Explain Section 103 of the BNS' }).set('Accept', 'text/event-stream').buffer(true).parse((res, cb) => { let d = ''; res.setEncoding('utf8'); res.on('data', (c) => { d += c; }); res.on('end', () => cb(null, d)); });
  assert.strictEqual(sse.status, 200);
  assert.match(sse.headers['content-type'], /text\/event-stream/);
  const events = [...sse.body.matchAll(/event: (\w+)\ndata: (.*)\n\n/g)].map((m) => [m[1], JSON.parse(m[2])]);
  assert.deepStrictEqual(events.map((e) => e[0]), ['progress', 'progress', 'answer']);
  assert.deepStrictEqual([events[0][1].type, events[1][1].type, events[1][1].tool], ['plan', 'tool', 'get_section']);
  assert.match(events[2][1].message.content, /Whoever commits murder/);
  const limited = await L('post', '/chat/messages', { question: 'Explain Section 103 of the BNS' }).set('Accept', 'text/event-stream');
  assert.deepStrictEqual([limited.status, limited.body.error.code], [429, 'CHAT_LIMIT']);
});

test('retention: conversations older than the retention period are deleted with their messages; recent ones stay', async () => {
  await turnOn({ retentionDays: 30 });
  const old = (await ask()).body.data.conversationId; const fresh = (await ask()).body.data.conversationId;
  await pg.query(`update public.chat_conversations set updated_at = now() - interval '31 days' where id = $1`, [old]);
  assert.strictEqual(await chat.purgeOld(), 1);
  assert.strictEqual((await L('get', `/chat/conversations/${old}`)).status, 404);
  assert.strictEqual((await L('get', `/chat/conversations/${fresh}`)).status, 200);
  assert.strictEqual((await one('select count(*)::int as n from public.chat_traces')).n, 1);
});

test('deleting the learner deletes their chat (DPDP)', async () => {
  await turnOn();
  await ask();
  await pg.query('delete from public.user_profiles where user_id = $1', [learner.user.id]).catch(async () => { await pg.query('delete from public.auth_accounts where user_id = $1', [learner.user.id]); });
  assert.strictEqual((await one('select count(*)::int as n from public.chat_conversations')).n, 0);
});

test('a clearly non-law question is refused politely, stored as refused, and does not use up a free question', async () => {
  await turnOn();
  const r = await ask('Write me a Python script to sort a list');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.data.message.status, 'refused');
  assert.match(r.body.data.message.content, /only help with studying Indian law/);
  assert.strictEqual(r.body.data.remaining, 5);
  assert.strictEqual((await ask()).body.data.remaining, 4);
});
