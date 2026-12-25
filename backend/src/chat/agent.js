// The Ask Senior agent: one question in, one sourced answer out.
//
//   1. input guard (Bedrock Guardrails, if configured)       4. model loop: the model calls tools, we run them (read-only), repeat
//   2. intent + entities from the words (no model)           5. coverage: lookups the question needed but the model skipped are run
//   3. atomic breakdown -> the lookups this question needs   6. result: text, every passage seen, which IDs were cited, a trace
//
// This file does NOT judge the answer (Phase 4's checker does) and does NOT meter or store anything (Phase 5's API does).
// It never throws for a model or tool problem: it returns { status, text } so the caller always has something safe to show.
const config = require('../config/env');
const { classify } = require('./refs');
const { breakdown, unmet, followUps } = require('./breakdown');
const { buildSystem } = require('./skill');
const { toolSpecs, runTool, renderForModel } = require('./tools');
const { checkAnswer, trimAnswer, describe } = require('./checker');
const { groundingReport } = require('./grounding');

const MAX_QUESTION = 1000;
const MAX_HISTORY_TURNS = 6;
const TEXT = {
  en: {
    blocked: 'I can only help with studying Indian law, and I cannot help with that request.',
    fail: 'I could not complete this just now. Please try again in a moment.',
    incomplete: 'I could not finish looking this up, so I will not guess. Please try a shorter question, or check the Bare Act or the judgment directly.',
    empty: 'Please type a question.',
    unverified: 'I could not verify an answer against my sources, so I will not show one. Please check the Bare Act or the judgment directly, or ask with the section number or case name.',
    trimmed: 'Note: some parts of my answer could not be checked against my sources, so I removed them.',
  },
  hi: {
    blocked: 'मैं केवल भारतीय कानून की पढ़ाई में मदद कर सकता हूँ, और इस अनुरोध में मदद नहीं कर सकता।',
    fail: 'अभी मैं यह पूरा नहीं कर पाया। कृपया थोड़ी देर बाद फिर कोशिश करें।',
    incomplete: 'मैं इसे पूरा खोज नहीं पाया, इसलिए अंदाज़ा नहीं लगाऊँगा। कृपया छोटा प्रश्न पूछें, या बेयर एक्ट/निर्णय स्वयं देखें।',
    empty: 'कृपया प्रश्न लिखें।',
    unverified: 'मैं अपने स्रोतों से इस उत्तर की पुष्टि नहीं कर पाया, इसलिए इसे नहीं दिखा रहा। कृपया बेयर एक्ट/निर्णय स्वयं देखें।',
    trimmed: 'नोट: उत्तर के कुछ हिस्से स्रोतों से जाँचे नहीं जा सके, इसलिए हटा दिए गए।',
  },
};

const todayISO = () => new Date().toISOString().slice(0, 10);
const citedIds = (text) => [...new Set([...String(text || '').matchAll(/\[src:([^\]\s]+)\]/gi)].map((m) => m[1].toLowerCase()))];

/** History [{ role: 'user'|'assistant', text }] -> Converse messages: alternating roles, starting with the user. */
function historyMessages(history) {
  const out = [];
  for (const h of (history || []).slice(-MAX_HISTORY_TURNS * 2)) {
    if (!h || !['user', 'assistant'].includes(h.role) || !String(h.text || '').trim()) continue;
    const text = String(h.text).slice(0, 4000);
    const last = out[out.length - 1];
    if (last && last.role === h.role) last.content[0].text += `\n${text}`; else out.push({ role: h.role, content: [{ text }] });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

async function answer({ question, userId = null, entry = null, history = [], provider, db, lang, today = todayISO(), webSearch, embed, signal, onEvent } = {}) {
  const started = Date.now();
  const emit = (e) => { try { if (onEvent) onEvent(e); } catch { /* a broken listener must not break the answer */ } };
  const q = String(question || '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUESTION);
  const parsed = classify(q, entry);
  const language = lang || parsed.lang;
  const T = TEXT[language] || TEXT.en;
  const base = { intent: parsed.intent, entities: parsed.entities, lang: language, trace: [], passages: [], citedIds: [], unknownCitations: [], needs: [], unmet: [], usage: { inputTokens: 0, outputTokens: 0, modelCalls: 0 }, model: provider && provider.model, contentDate: today };
  const done = (status, text, extra = {}) => ({ ...base, status, text, ms: Date.now() - started, ...extra });
  if (!q) return done('empty', T.empty);
  // Not law study at all: refuse before any model call (no cost, cannot be argued with).
  if (parsed.intent === 'off_topic') return done('blocked', T.blocked, { blockedBy: 'scope' });

  try {
    // 1. Input guard. A configured guardrail that fails blocks (fail closed): see providers/bedrock.js.
    const guard = provider.applyGuardrail ? await provider.applyGuardrail(q, 'INPUT') : null;
    if (guard && guard.blocked) return done('blocked', T.blocked, { blockedBy: 'guardrail' });

    // 2-3. What the question needs.
    const plan = breakdown({ intent: parsed.intent, entities: parsed.entities, text: q, entry });
    base.needs = plan.needs;
    emit({ type: 'plan', intent: parsed.intent, needs: plan.needs.map((n) => n.tool) });
    const system = buildSystem({ intent: parsed.intent, lang: language, today, needs: plan.needs, notes: plan.notes, text: q });
    const specs = toolSpecs();
    const ctx = { userId, entry, db, today, webSearch, embed };

    const messages = [...historyMessages(history), { role: 'user', content: [{ text: q }] }];
    const calls = []; // { name, input } actually run
    const seen = new Map(); // passage id -> passage
    let toolRuns = 0; let coverageDone = false; let finalText = '';

    const runOne = async (call) => {
      toolRuns += 1;
      const result = toolRuns > config.chat.maxToolCalls
        ? { tool: call.name, passages: [], error: { code: 'too_many_lookups', message: 'Too many lookups for one question. Answer with what you already have, or say you could not find it.' } }
        : await runTool(call.name, call.input, ctx);
      calls.push({ name: call.name, input: call.input });
      for (const p of result.passages || []) if (!seen.has(p.id)) seen.set(p.id, p);
      base.trace.push({ tool: call.name, input: call.input, ok: !result.error && !result.notFound, notFound: result.notFound ? result.notFound.reason : undefined, error: result.error ? result.error.code : undefined, ids: (result.passages || []).map((p) => p.id) });
      emit({ type: 'tool', tool: call.name, ok: !result.error && !result.notFound });
      return result;
    };

    for (let step = 0; step < config.chat.maxSteps; step += 1) {
      const res = await provider.converse({ system, messages, tools: specs, hint: { intent: parsed.intent, entities: parsed.entities, text: q, contentDate: today, lang: language }, passages: [...seen.values()], signal });
      base.usage.inputTokens += (res.usage && res.usage.inputTokens) || 0;
      base.usage.outputTokens += (res.usage && res.usage.outputTokens) || 0;
      base.usage.modelCalls += 1;

      const toolCalls = res.toolCalls || [];
      if (toolCalls.length) {
        messages.push({ role: 'assistant', content: res.assistantContent || [...(res.text ? [{ text: res.text }] : []), ...toolCalls.map((c) => ({ toolUse: { toolUseId: c.id, name: c.name, input: c.input || {} } }))] });
        const results = [];
        for (const c of toolCalls) {
          const r = await runOne(c);
          results.push({ toolResult: { toolUseId: c.id, content: [{ text: renderForModel(r) }], status: r.error ? 'error' : 'success' } });
        }
        messages.push({ role: 'user', content: results });
        continue;
      }

      finalText = String(res.text || '').trim();
      // 5. Coverage: run what the question needed but the model never asked for (once), then let it write again.
      const missing = coverageDone ? [] : [...unmet(plan.needs, calls), ...followUps([...seen.values()], calls)];
      if (missing.length && toolRuns < config.chat.maxToolCalls) {
        coverageDone = true;
        const lines = [];
        const run = async (n) => lines.push(`LOOKUP ${n.tool} ${JSON.stringify(n.input)}:\n${renderForModel(await runOne({ name: n.tool, input: n.input }))}`);
        for (const n of missing.slice(0, 4)) await run(n);
        for (const n of followUps([...seen.values()], calls).slice(0, 2)) await run(n); // the new section behind a mapping found just now
        messages.push({ role: 'assistant', content: [{ text: finalText || '(no answer yet)' }] });
        messages.push({ role: 'user', content: [{ text: `Before you answer, these lookups were also needed. Use them and write the final answer again, with source tags.\n\n${lines.join('\n\n')}` }] });
        continue;
      }
      break;
    }

    const passages = [...seen.values()];
    const hintFor = { intent: parsed.intent, entities: parsed.entities, text: q, contentDate: today, lang: language };

    // A reasoning model can spend its whole budget thinking (or the step limit can end on a tool call) and return no text.
    // Give it one tool-less turn to write the answer from what it already has, rather than giving up at once.
    if (!finalText) {
      messages.push({ role: 'user', content: [{ text: 'Write the final answer now. Do not call any tools. Use ONLY the passages already returned, tag every legal point with its [src:id], and if they do not support part of the question (or the question assumes something the sources do not say), say so plainly instead of guessing.' }] });
      const last = await provider.converse({ system, messages, tools: [], hint: hintFor, passages, signal });
      base.usage.inputTokens += (last.usage && last.usage.inputTokens) || 0; base.usage.outputTokens += (last.usage && last.usage.outputTokens) || 0; base.usage.modelCalls += 1;
      finalText = String(last.text || '').trim();
    }

    // 6. The checker (plain code) decides what the learner may see. One rewrite is allowed, then sentences that fail are cut, else nothing is shown.
    let verdict = finalText ? checkAnswer({ text: finalText, passages }) : null;
    let outcome = 'ok';
    const firstFailures = verdict && !verdict.ok ? verdict.failures : [];
    if (verdict && !verdict.ok && base.usage.modelCalls < config.chat.maxSteps + 1) {
      messages.push({ role: 'assistant', content: [{ text: finalText }] });
      messages.push({ role: 'user', content: [{ text: `Your answer failed these checks:\n${describe(verdict.failures)}\n\nWrite the answer again. Use ONLY the passages you were given, copy quotes word for word, tag every legal point with its [src:id], and remove anything you cannot support. If you cannot support it, say you could not find it in your sources.` }] });
      const retry = await provider.converse({ system, messages, tools: [], hint: { ...hintFor, retryNote: describe(verdict.failures) }, passages, signal });
      base.usage.inputTokens += (retry.usage && retry.usage.inputTokens) || 0; base.usage.outputTokens += (retry.usage && retry.usage.outputTokens) || 0; base.usage.modelCalls += 1;
      const retried = String(retry.text || '').trim();
      if (retried) { finalText = retried; verdict = checkAnswer({ text: finalText, passages }); outcome = 'repaired'; }
    }
    if (verdict && !verdict.ok) {
      const cut = trimAnswer(finalText, verdict.failures);
      const recheck = cut ? checkAnswer({ text: cut, passages }) : null;
      if (recheck && recheck.ok) { finalText = `${cut}\n${T.trimmed}`; verdict = recheck; outcome = 'trimmed'; } else outcome = 'unverified';
    }
    // Grounding (Bedrock Guardrails contextual grounding) and the output guard run on what is about to be shown.
    if (finalText && outcome !== 'unverified') {
      const cited = citedIds(finalText);
      const sources = passages.filter((p) => cited.includes(p.id.toLowerCase())).map((p) => p.text).join('\n\n');
      const remote = sources && config.chat.remoteGrounding ? await (provider.groundingCheck ? provider.groundingCheck({ answer: finalText, sources, question: q }) : { skipped: true }) : { skipped: true, supported: true };
      const local = groundingReport({ answer: finalText, passages, lang: language });
      // The service's grounding score is advisory: it marks plain-language explanations ("it does not list...") as ungrounded, so it is only traced. Our own check (quotes, tags, lexical grounding) decides.
      if (remote.supported === false) base.trace.push({ tool: 'remote_grounding', ok: false, notFound: 'advisory' });
      const grounding = { supported: local.supported };
      if (local.ungrounded.length) base.trace.push({ tool: 'grounding', ok: local.supported, notFound: local.supported ? null : 'ungrounded', checked: local.checked, ungrounded: local.ungrounded.length });
      const outGuard = provider.applyGuardrail ? await provider.applyGuardrail(finalText, 'OUTPUT') : null;
      if (grounding.supported === false || (outGuard && outGuard.blocked)) { outcome = 'unverified'; base.trace.push({ tool: 'output_guard', ok: false, notFound: grounding.supported === false ? 'ungrounded' : 'blocked' }); }
    }
    // The date is a server fact: drop any date line the model wrote and add the content date ourselves.
    if (finalText && outcome !== 'unverified' && citedIds(finalText).length) {
      const withoutDate = finalText.split('\n').filter((l) => !/^[\s*_>-]*as of\s+\d{4}-\d{2}-\d{2}\.?[\s*_]*$/i.test(l)).join('\n').replace(/\n{3,}/g, '\n\n').trimEnd();
      finalText = `${withoutDate}\nAs of ${today}.`;
    }
    const ids = citedIds(finalText);
    const known = new Set(passages.map((p) => p.id.toLowerCase()));
    const result = {
      passages, citedIds: ids, unknownCitations: ids.filter((i) => !known.has(i)), unmet: unmet(plan.needs, calls),
      check: { outcome, passed: outcome !== 'unverified', firstFailures: firstFailures.map((f) => ({ code: f.code, detail: f.detail })), warnings: verdict ? verdict.violations.filter((v) => v.severity === 'warn').map((v) => ({ code: v.code, detail: v.detail })) : [] },
    };
    if (!finalText) return done('incomplete', T.incomplete, result);
    if (outcome === 'unverified') return done('unverified', T.unverified, { ...result, citedIds: [], unknownCitations: [], withheld: finalText });
    return done(outcome === 'ok' ? 'ok' : outcome, finalText, result);
  } catch (e) {
    console.error(JSON.stringify({ chatAgent: 'failed', error: e && e.message })); // details stay in the log; the learner gets a plain line
    return done('error', T.fail, { passages: base.passages, throttled: !!e && (e.name === 'ThrottlingException' || (e.$metadata && e.$metadata.httpStatusCode === 429)) });
  }
}

module.exports = { answer, citedIds, historyMessages };
