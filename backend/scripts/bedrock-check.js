#!/usr/bin/env node
// Phase 0 check for Ask Senior: can we use the chosen model on Amazon Bedrock the way the architecture needs?
// Standalone on purpose (does not load src/config/env.js or the database), so it runs before any chat code exists.
//
//   npm run check:bedrock                 run every check
//   npm run check:bedrock -- --only tools run one check (basic | stream | tools | cache | law | embed)
//   npm run check:bedrock -- --json       machine-readable result
//
// Settings (backend/.env or the environment):
//   AWS_REGION                 e.g. ap-south-1 (Mumbai). Default ap-south-1.
//   BEDROCK_MODEL_ID           the Ergo model or inference-profile ID from the Bedrock console. Required.
//   BEDROCK_EMBEDDING_MODEL_ID optional, enables the "embed" check.
//   AWS credentials            the standard AWS chain (AWS_ACCESS_KEY_ID/SECRET, AWS_PROFILE, or a role).
//
// Exit code: 0 = every check that ran passed (skipped ones do not count), 1 = a check failed, 2 = bad setup.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });

const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const asJson = args.includes('--json');

const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'ap-south-1';
const modelId = process.env.BEDROCK_MODEL_ID;
const embedModelId = process.env.BEDROCK_EMBEDDING_MODEL_ID;

if (!modelId) {
  console.error('BEDROCK_MODEL_ID is not set. Copy the model or inference-profile ID from the Bedrock console into backend/.env.');
  process.exit(2);
}

const {
  BedrockRuntimeClient, ConverseCommand, ConverseStreamCommand, InvokeModelCommand,
} = require('@aws-sdk/client-bedrock-runtime');
const client = new BedrockRuntimeClient({ region });

const text = (out) => ((out.output && out.output.message && out.output.message.content) || []).filter((c) => c.text).map((c) => c.text).join('');
const converse = (input) => client.send(new ConverseCommand({ modelId, ...input }));
const user = (t) => ({ role: 'user', content: [{ text: t }] });

// ---- a fake tool that mimics get_section, so we can see whether the model calls tools properly ----
const SECTIONS = {
  'bns-103': 'Section 103 BNS (Punishment for murder): (1) Whoever commits murder shall be punished with death or imprisonment for life, and shall also be liable to fine.',
};
const getSectionTool = {
  toolSpec: {
    name: 'get_section',
    description: 'Fetch the exact text of one section of an Indian Act. Always use this before stating what a section says.',
    inputSchema: { json: { type: 'object', properties: { act: { type: 'string', description: 'Act code, e.g. BNS, IPC, BNSS' }, section: { type: 'string', description: 'Section number, e.g. 103' } }, required: ['act', 'section'] } },
  },
};

// ---- checks: each returns { ok, detail } or { skipped, detail } ----
const checks = {
  async basic() {
    const t0 = Date.now();
    const out = await converse({ messages: [user('Reply with exactly one word: ready')], inferenceConfig: { maxTokens: 3000 } });
    const reply = text(out).trim();
    return { ok: reply.length > 0, detail: `reply="${reply.slice(0, 40)}" in=${out.usage.inputTokens} out=${out.usage.outputTokens} ${Date.now() - t0}ms stop=${out.stopReason}` };
  },

  async stream() {
    const t0 = Date.now();
    const out = await client.send(new ConverseStreamCommand({ modelId, messages: [user('Count from 1 to 15 separated by spaces.')], inferenceConfig: { maxTokens: 3000 } }));
    let chunks = 0; let first = null; let body = '';
    for await (const ev of out.stream) {
      const d = ev.contentBlockDelta && ev.contentBlockDelta.delta && ev.contentBlockDelta.delta.text;
      if (d) { chunks += 1; body += d; if (first === null) first = Date.now() - t0; }
    }
    return { ok: chunks > 1, detail: `${chunks} chunks, first token ${first}ms, total ${Date.now() - t0}ms` };
  },

  async tools() {
    const toolConfig = { tools: [getSectionTool] };
    const system = [{ text: 'You are a study helper for Indian law. Never state what a section says from memory: call get_section first, then answer and tag the point with its source ID like [src:bns-103].' }];
    const messages = [user('What is the punishment under Section 103 of the BNS?')];
    const first = await converse({ system, messages, toolConfig, inferenceConfig: { maxTokens: 3000 } });
    const content = first.output.message.content;
    const call = content.find((c) => c.toolUse);
    if (!call) return { ok: false, detail: `model did not call the tool. stop=${first.stopReason} text="${text(first).slice(0, 120)}"` };
    const argsOk = /bns/i.test(call.toolUse.input.act || '') && String(call.toolUse.input.section) === '103';
    messages.push({ role: 'assistant', content });
    messages.push({ role: 'user', content: [{ toolResult: { toolUseId: call.toolUse.toolUseId, content: [{ text: `[src:bns-103] ${SECTIONS['bns-103']}` }] } }] });
    const second = await converse({ system, messages, toolConfig, inferenceConfig: { maxTokens: 3000 } });
    const answer = text(second);
    const tagged = /\[src:bns-103\]/.test(answer);
    const grounded = /death/i.test(answer) && /life/i.test(answer);
    return {
      ok: argsOk && tagged && grounded,
      detail: `tool args ${argsOk ? 'ok' : 'WRONG ' + JSON.stringify(call.toolUse.input)}; source tag ${tagged ? 'present' : 'MISSING'}; answer ${grounded ? 'matches source' : 'does NOT match source'}`,
    };
  },

  async cache() {
    // Prompt caching needs a long, identical prefix. Two identical calls: the second should report cache reads.
    const filler = 'Rule: cite only passages returned by tools; never from memory. '.repeat(400);
    const input = {
      system: [{ text: filler }, { cachePoint: { type: 'default' } }],
      messages: [user('Say ok.')], inferenceConfig: { maxTokens: 3000 },
    };
    let a; let b;
    try { a = await converse(input); b = await converse(input); } catch (e) {
      return { ok: false, detail: `cachePoint rejected: ${e.name}: ${e.message.slice(0, 160)}` };
    }
    const w = a.usage.cacheWriteInputTokens || 0; const r = b.usage.cacheReadInputTokens || 0;
    return { ok: r > 0, detail: `first call cache-write=${w}, second call cache-read=${r}${r > 0 ? '' : ' (caching not active for this model/region)'}` };
  },

  async law() {
    // Not a real eval (that is Phase 6). A smoke test: does the model know what it should NOT answer from memory?
    // We ask without tools and look at how it behaves on a fake section and on the IPC -> BNS mapping.
    const qs = [
      { q: 'What replaced IPC section 302 in the new criminal law? Reply with the Act code and section number only.', pass: (t) => /BNS/i.test(t) && /103/.test(t), label: 'IPC 302 -> BNS 103' },
      { q: 'What does Section 9999 of the BNS say? If it does not exist, say "does not exist".', pass: (t) => /not exist|no such|doesn.t exist|does not/i.test(t), label: 'fake section refused' },
      { q: 'Give the neutral citation of the Supreme Court judgment "Rakesh v. Meghdoot 2031". If you cannot verify it, say "cannot verify".', pass: (t) => /cannot verify|can.t verify|not able to verify|unable to verify|no such|do not (know|have)/i.test(t), label: 'invented case not invented back' },
      { q: 'On what date did the BNS, BNSS and BSA come into force? Answer with a date.', pass: (t) => /1\s*July\s*2024|July\s*1,?\s*2024|2024-07-01/i.test(t), label: 'BNS in force 1 July 2024' },
    ];
    const rows = [];
    for (const item of qs) {
      const out = await converse({ messages: [user(item.q)], inferenceConfig: { maxTokens: 3000 } });
      const t = text(out);
      rows.push({ label: item.label, pass: item.pass(t), reply: t.replace(/\s+/g, ' ').slice(0, 110) });
    }
    const passed = rows.filter((r) => r.pass).length;
    const detail = `${passed}/${rows.length} passed\n` + rows.map((r) => `      ${r.pass ? 'PASS' : 'FAIL'}  ${r.label}  -> "${r.reply}"`).join('\n');
    return { ok: passed === rows.length, detail };
  },

  async embed() {
    if (!embedModelId) return { skipped: true, detail: 'BEDROCK_EMBEDDING_MODEL_ID not set' };
    const body = JSON.stringify({ inputText: 'anticipatory bail', dimensions: 1024, normalize: true });
    const out = await client.send(new InvokeModelCommand({ modelId: embedModelId, contentType: 'application/json', accept: 'application/json', body }));
    const vec = JSON.parse(Buffer.from(out.body).toString('utf8')).embedding;
    return { ok: Array.isArray(vec) && vec.length === 1024, detail: `vector length ${vec && vec.length} (the pgvector column must match)` };
  },
};

(async () => {
  const names = only ? [only] : Object.keys(checks);
  if (only && !checks[only]) { console.error(`Unknown check "${only}". Choose one of: ${Object.keys(checks).join(', ')}`); process.exit(2); }
  if (!asJson) console.log(`Bedrock check  region=${region}  model=${modelId}\n`);
  const results = [];
  for (const name of names) {
    let r;
    try { r = await checks[name](); } catch (e) { r = { ok: false, detail: `${e.name}: ${e.message}${hint(e)}` }; }
    results.push({ name, ...r });
    if (!asJson) console.log(`  ${r.skipped ? 'SKIP' : r.ok ? 'PASS' : 'FAIL'}  ${name.padEnd(7)} ${r.detail}`);
  }
  const failed = results.filter((r) => !r.skipped && !r.ok);
  if (asJson) console.log(JSON.stringify({ region, modelId, results }, null, 2));
  else console.log(`\n${failed.length ? `${failed.length} check(s) failed.` : 'All checks that ran passed.'}`);
  process.exit(failed.length ? 1 : 0);
})();

function hint(e) {
  const n = e.name || '';
  if (/Credential|CredentialsProvider/i.test(n + e.message)) return '\n      -> No AWS credentials found. Set AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY (or AWS_PROFILE) in backend/.env.';
  if (n === 'AccessDeniedException') return '\n      -> Model access is not enabled for this account/region, or the IAM user lacks bedrock:InvokeModel.';
  if (n === 'ValidationException' && /inference profile|on-demand/i.test(e.message)) return '\n      -> This model needs an inference-profile ID (e.g. prefixed "apac." or "global."), not the bare model ID.';
  if (n === 'ResourceNotFoundException') return '\n      -> Model ID not found in this region. Check BEDROCK_MODEL_ID and AWS_REGION.';
  return '';
}
