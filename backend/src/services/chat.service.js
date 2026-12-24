// Ask Senior service: who may ask, how much, what is kept, and what is shown.
//
//   * Accounts only (no guests). An admin switch (default OFF) and a service-wide daily spending cap protect the bill.
//   * Free learners get N questions a day (Indian date); Pro is unlimited. The question is counted BEFORE the model is called (atomically),
//     and given back if the answer failed for a reason that is not the learner's.
//   * One question at a time per learner. The agent (src/chat/agent.js) does the answering; this file never judges an answer.
//   * Chat data belongs to the learner: delete one conversation, delete all, and a retention job deletes old ones (DPDP).
const db = require('../config/database');
const config = require('../config/env');
const AppError = require('../utils/AppError');
const { getProvider } = require('../chat/providers');
const { answer } = require('../chat/agent');
const { createWebSearch } = require('../chat/web-search');
const { skillVersion } = require('../chat/skill');

const TODAY = "(now() at time zone 'Asia/Kolkata')::date";
const MICRO = 1_000_000;
const inFlight = new Set();
const webSearch = () => createWebSearch(); // built per question: cheap, and picks up the configured provider

const STATUS = { ok: 'complete', repaired: 'complete', trimmed: 'partial', blocked: 'refused', unverified: 'not_found', incomplete: 'error' };
const usd = (micro) => Number(micro) / MICRO;

async function getState(q = db) {
  const r = (await q.query('select enabled, daily_cap_micro_usd, free_daily_questions, retention_days from public.chat_service_state where id')).rows[0];
  return { enabled: r.enabled, dailyCapMicro: Number(r.daily_cap_micro_usd), freeDaily: r.free_daily_questions, retentionDays: r.retention_days };
}

/** What the app shows: how many questions are left today and when they reset (midnight, India time). */
async function usageFor(user) {
  const st = await getState();
  const r = (await db.query(`select coalesce((select questions from public.chat_usage_daily where user_id = $1 and day = ${TODAY}), 0) as n, ((${TODAY} + 1)::timestamp at time zone 'Asia/Kolkata') as resets_at`, [user.id])).rows[0];
  return { enabled: st.enabled, isPro: !!user.isPro, questionsToday: r.n, dailyLimit: user.isPro ? null : st.freeDaily, remaining: user.isPro ? null : Math.max(0, st.freeDaily - r.n), resetsAt: new Date(r.resets_at).toISOString() };
}

const costMicro = (usage) => Math.round(((usage.inputTokens || 0) * config.chat.pricing.inputUsdPerMTok) + ((usage.outputTokens || 0) * config.chat.pricing.outputUsdPerMTok));

function checkConfigured(provider, state) {
  if (provider.name === 'stub') return; // free and offline: no cap needed
  const p = config.chat.pricing;
  if (!state.dailyCapMicro || (!p.inputUsdPerMTok && !p.outputUsdPerMTok)) throw new AppError('Ask Senior is not configured: set a daily spending cap and the model prices first.', 503, 'CHAT_NOT_CONFIGURED');
}

/** Counts the question (and checks both limits) in one transaction. Returns the learner's remaining count after this one. */
async function reserve(user, state) {
  return db.transaction(async (tx) => {
    const svc = (await tx.query(`select cost_micro_usd from public.chat_service_usage_daily where day = ${TODAY}`)).rows[0];
    if (state.dailyCapMicro > 0 && svc && Number(svc.cost_micro_usd) >= state.dailyCapMicro) throw new AppError('Senior is resting for today. Please try again tomorrow.', 503, 'CHAT_BUDGET_REACHED');
    const limited = !user.isPro;
    if (limited && state.freeDaily <= 0) throw new AppError('Free questions are not available right now.', 429, 'CHAT_LIMIT', { limit: 0 });
    const row = (await tx.query(
      `insert into public.chat_usage_daily (user_id, day, questions) values ($1, ${TODAY}, 1)
       on conflict (user_id, day) do update set questions = chat_usage_daily.questions + 1 where $2::boolean = false or chat_usage_daily.questions < $3
       returning questions`, [user.id, limited, state.freeDaily])).rows[0];
    if (!row) throw new AppError(`You have used your ${state.freeDaily} free questions for today. They reset at midnight (India time).`, 429, 'CHAT_LIMIT', { limit: state.freeDaily });
    await tx.query(`insert into public.chat_service_usage_daily (day, questions) values (${TODAY}, 1) on conflict (day) do update set questions = chat_service_usage_daily.questions + 1`);
    return limited ? Math.max(0, state.freeDaily - row.questions) : null;
  });
}

const refund = async (user) => {
  await db.query(`update public.chat_usage_daily set questions = greatest(questions - 1, 0) where user_id = $1 and day = ${TODAY}`, [user.id]);
  await db.query(`update public.chat_service_usage_daily set questions = greatest(questions - 1, 0) where day = ${TODAY}`);
};

const viewMessage = (m) => ({ id: m.id, role: m.role, content: m.content, status: m.status, sources: m.sources || [], createdAt: m.created_at, ...(m.reported !== undefined ? { reported: m.reported } : {}) });

async function ask(user, { conversationId, question, entry, lang }, { signal, onEvent } = {}) {
  if (user.isAnonymous) throw new AppError('Please create an account to ask Senior.', 403, 'CHAT_REQUIRES_ACCOUNT');
  const state = await getState();
  if (!state.enabled) throw new AppError('Ask Senior is not available yet.', 503, 'CHAT_DISABLED');
  const provider = getProvider();
  checkConfigured(provider, state);
  let history = []; let conv = null;
  if (conversationId) {
    conv = (await db.query('select id, language, entry from public.chat_conversations where id = $1 and user_id = $2', [conversationId, user.id])).rows[0];
    if (!conv) throw new AppError('Conversation not found', 404, 'NOT_FOUND');
    history = (await db.query('select role, content as text from (select role, content, created_at, id from public.chat_messages where conversation_id = $1 order by created_at desc, id desc limit 12) t order by created_at, id', [conv.id])).rows;
  }
  if (inFlight.has(user.id)) throw new AppError('Senior is still answering your last question.', 429, 'CHAT_BUSY');
  inFlight.add(user.id);
  let reserved = false;
  try {
    const remainingAfter = await reserve(user, state); reserved = true;
    const cfg = config.chat.bedrock;
    const result = await answer({
      question, userId: user.id, entry: entry || (conv && conv.entry && conv.entry.type ? conv.entry : null), history, lang: lang || (conv && conv.language),
      provider, db, signal, onEvent,
      webSearch: webSearch() || undefined,
      embed: provider.embed && cfg.embeddingModelId ? provider.embed.bind(provider) : undefined,
    });
    if (result.status === 'error' || result.status === 'empty') { await refund(user); reserved = false; throw new AppError(result.text, 503, 'CHAT_FAILED'); }

    const cost = costMicro(result.usage);
    const cited = new Set(result.citedIds);
    const sources = result.passages.filter((p) => cited.has(p.id.toLowerCase())).map((p) => ({ id: p.id, kind: p.kind, label: p.label }));
    const saved = await db.transaction(async (tx) => {
      if (!conv) {
        conv = (await tx.query('insert into public.chat_conversations (user_id, title, language, entry) values ($1, $2, $3, $4::jsonb) returning id', [user.id, question.slice(0, 60), result.lang, JSON.stringify(entry || {})])).rows[0];
      }
      await tx.query("insert into public.chat_messages (conversation_id, role, content, created_at) values ($1, 'user', $2, clock_timestamp())", [conv.id, question]);
      const report = { ...(result.check || {}), ...(result.withheld ? { withheld: String(result.withheld).slice(0, 4000) } : {}) };
      const m = (await tx.query(
        `insert into public.chat_messages (conversation_id, role, content, intent, status, sources, checker_report, content_version, skill_version, created_at)
         values ($1, 'assistant', $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, clock_timestamp() + interval '1 millisecond') returning id, role, content, status, sources, created_at`,
        [conv.id, result.text, result.intent, STATUS[result.status] || 'complete', JSON.stringify(sources), JSON.stringify(report), result.contentDate, skillVersion()])).rows[0];
      await tx.query(
        `insert into public.chat_traces (message_id, model, steps, input_tokens, output_tokens, cost_micro_usd, latency_ms, retried) values ($1, $2, $3::jsonb, $4, $5, $6, $7, $8)`,
        [m.id, String(result.model || 'unknown').slice(0, 200), JSON.stringify([{ step: 'plan', intent: result.intent, needs: result.needs.map((n) => n.tool), unmet: result.unmet.map((n) => n.tool), check: (result.check || {}).outcome }, ...result.trace.map((t) => ({ step: 'tool', ...t }))]), result.usage.inputTokens, result.usage.outputTokens, cost, result.ms, result.status === 'repaired']);
      await tx.query(`update public.chat_usage_daily set cost_micro_usd = cost_micro_usd + $2 where user_id = $1 and day = ${TODAY}`, [user.id, cost]);
      await tx.query(`update public.chat_service_usage_daily set cost_micro_usd = cost_micro_usd + $1 where day = ${TODAY}`, [cost]);
      return m;
    });
    // A refusal (off topic or blocked by the guardrail) cost no model call: it does not use up a free question.
    let remaining = remainingAfter;
    if (result.status === 'blocked') { await refund(user); reserved = false; if (typeof remaining === 'number') remaining += 1; }
    return { conversationId: conv.id, message: viewMessage(saved), remaining };
  } catch (e) {
    if (reserved && !(e instanceof AppError && e.code === 'CHAT_FAILED')) await refund(user).catch(() => {});
    throw e;
  } finally {
    inFlight.delete(user.id);
  }
}

// ---------------------------------------------------------------- the learner's own history
async function listConversations(user, { limit, offset }) {
  const r = (await db.query('select id, title, language, updated_at from public.chat_conversations where user_id = $1 order by updated_at desc, id limit $2 offset $3', [user.id, limit, offset])).rows;
  const total = (await db.query('select count(*)::int as n from public.chat_conversations where user_id = $1', [user.id])).rows[0].n;
  return { items: r.map((c) => ({ id: c.id, title: c.title, language: c.language, updatedAt: c.updated_at })), total };
}
async function getConversation(user, id) {
  const c = (await db.query('select id, title, language, entry, updated_at from public.chat_conversations where id = $1 and user_id = $2', [id, user.id])).rows[0];
  if (!c) throw new AppError('Conversation not found', 404, 'NOT_FOUND');
  const msgs = (await db.query(
    `select m.id, m.role, m.content, m.status, m.sources, m.created_at, exists (select 1 from public.chat_reports r where r.message_id = m.id and r.user_id = $2) as reported
       from public.chat_messages m where m.conversation_id = $1 order by m.created_at, m.id`, [id, user.id])).rows;
  return { id: c.id, title: c.title, language: c.language, entry: c.entry, updatedAt: c.updated_at, messages: msgs.map(viewMessage) };
}
async function deleteConversation(user, id) {
  const n = (await db.query('delete from public.chat_conversations where id = $1 and user_id = $2', [id, user.id])).rowCount;
  if (!n) throw new AppError('Conversation not found', 404, 'NOT_FOUND');
  return { deleted: 1 };
}
const deleteAllConversations = async (user) => ({ deleted: (await db.query('delete from public.chat_conversations where user_id = $1', [user.id])).rowCount });

async function report(user, messageId, { reason, note }) {
  const m = (await db.query(
    `select m.id from public.chat_messages m join public.chat_conversations c on c.id = m.conversation_id where m.id = $1 and c.user_id = $2 and m.role = 'assistant'`, [messageId, user.id])).rows[0];
  if (!m) throw new AppError('Message not found', 404, 'NOT_FOUND');
  await db.query(
    `insert into public.chat_reports (message_id, user_id, reason, note) values ($1, $2, $3, $4)
     on conflict (message_id, user_id) do update set reason = excluded.reason, note = excluded.note, status = 'open', resolved_at = null, resolved_by = null`, [messageId, user.id, reason, note]);
  return { reported: true };
}

/** Deletes conversations not touched for `retention_days` (messages, traces and reports go with them). Called by a daily job. */
async function purgeOld() {
  const st = await getState();
  return (await db.query(`delete from public.chat_conversations where updated_at < now() - make_interval(days => $1)`, [st.retentionDays])).rowCount;
}

// ---------------------------------------------------------------- admin
async function adminService() {
  const st = await getState();
  const t = (await db.query(`select questions, cost_micro_usd from public.chat_service_usage_daily where day = ${TODAY}`)).rows[0] || { questions: 0, cost_micro_usd: 0 };
  return { enabled: st.enabled, dailyCapUsd: usd(st.dailyCapMicro), freeDailyQuestions: st.freeDaily, retentionDays: st.retentionDays, provider: getProvider().name, today: { questions: t.questions, costUsd: usd(t.cost_micro_usd) } };
}
async function adminUpdateService(admin, b) {
  const before = await adminService();
  if (b.enabled === true && before.provider !== 'stub' && !((b.dailyCapUsd ?? before.dailyCapUsd) > 0)) throw new AppError('Set a daily spending cap above zero before switching Ask Senior on.', 409, 'NEEDS_CAP');
  await db.transaction(async (tx) => {
    await tx.query(
      `update public.chat_service_state set enabled = coalesce($1, enabled), daily_cap_micro_usd = coalesce($2, daily_cap_micro_usd), free_daily_questions = coalesce($3, free_daily_questions),
         retention_days = coalesce($4, retention_days), updated_by = $5, updated_at = now() where id`,
      [b.enabled ?? null, b.dailyCapUsd == null ? null : Math.round(b.dailyCapUsd * MICRO), b.freeDailyQuestions ?? null, b.retentionDays ?? null, admin.id]);
    const who = (await tx.query('select email from public.user_profiles where user_id = $1', [admin.id])).rows[0];
    await tx.query(`insert into public.cms_audit_log (entity, entity_id, action, actor_id, actor_email, content_version, before, after) values ('chat_service', 'service', 'setting', $1, $2, null, $3::jsonb, $4::jsonb)`,
      [admin.id, who && who.email, JSON.stringify(before), JSON.stringify(b)]);
  });
  return adminService();
}
async function adminReports({ status, limit, offset }) {
  const where = status ? 'where r.status = $3' : '';
  const args = status ? [limit, offset, status] : [limit, offset];
  const rows = (await db.query(
    `select r.id, r.reason, r.note, r.status, r.added_to_test_set, r.created_at, m.id as message_id, m.content as answer, m.intent, m.checker_report,
            (select u.content from public.chat_messages u where u.conversation_id = m.conversation_id and u.role = 'user' and u.created_at <= m.created_at order by u.created_at desc, u.id desc limit 1) as question
       from public.chat_reports r join public.chat_messages m on m.id = r.message_id ${where} order by (r.status = 'open') desc, r.created_at desc limit $1 offset $2`, args)).rows;
  const total = (await db.query(`select count(*)::int as n from public.chat_reports r ${where.replace('$3', '$1')}`, status ? [status] : [])).rows[0].n;
  return { items: rows.map((r) => ({ id: r.id, reason: r.reason, note: r.note, status: r.status, addedToTestSet: r.added_to_test_set, createdAt: r.created_at, messageId: r.message_id, question: r.question, answer: r.answer, intent: r.intent, checker: r.checker_report })), total };
}
async function adminResolve(admin, id, { status, addToTestSet }) {
  const r = (await db.query(
    `update public.chat_reports set status = $2, resolved_by = $3, resolved_at = now(), added_to_test_set = added_to_test_set or $4 where id = $1 returning id, status, added_to_test_set`,
    [id, status, admin.id, !!addToTestSet])).rows[0];
  if (!r) throw new AppError('Report not found', 404, 'NOT_FOUND');
  return { id: r.id, status: r.status, addedToTestSet: r.added_to_test_set };
}

module.exports = { ask, usageFor, listConversations, getConversation, deleteConversation, deleteAllConversations, report, purgeOld, adminService, adminUpdateService, adminReports, adminResolve, _inFlight: inFlight };
