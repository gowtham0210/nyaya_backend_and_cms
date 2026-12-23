// Amazon Bedrock provider: the agent model (Amazon Ergo 1.0) through the Converse API, Bedrock Guardrails for the
// input guard, and an embeddings model for meaning search. AWS credentials come from the standard AWS environment or the
// server's role; nothing secret is ever sent to or kept in the app.
const config = require('../../config/env');

let sdk = null;
const load = () => (sdk ||= require('@aws-sdk/client-bedrock-runtime'));

function createBedrockProvider({ client, cfg = config.chat.bedrock } = {}) {
  if (!cfg.modelId) throw new Error('BEDROCK_MODEL_ID is required when CHAT_PROVIDER=bedrock');
  const lib = client ? null : load();
  const rt = client || new lib.BedrockRuntimeClient({ region: cfg.region, maxAttempts: 8, retryMode: 'adaptive' });
  const cmd = (name, input) => (client && client.commands ? client.commands[name](input) : new (lib || load())[name](input));

  return {
    name: 'bedrock',
    model: cfg.modelId,

    /** One Converse call. `messages` are in Converse shape; tools are { name, description, inputSchema } with a JSON schema. */
    async converse({ system, messages, tools = [], maxTokens = cfg.maxTokens, signal }) {
      const input = {
        modelId: cfg.modelId,
        system: [{ text: system }],
        messages,
        inferenceConfig: { maxTokens },
      };
      // Bedrock rejects a history that holds tool calls unless toolConfig names those tools, even when this call is meant to answer in
      // plain text (the rewrite step). Declare the tools already used in the history so the history stays valid.
      if (!tools.length) {
        const used = new Set();
        for (const m of messages) for (const c of m.content || []) if (c.toolUse) used.add(c.toolUse.name);
        if (used.size) input.toolConfig = { tools: [...used].map((name) => ({ toolSpec: { name, description: name, inputSchema: { json: { type: 'object' } } } })) };
      }
      if (tools.length) input.toolConfig = { tools: tools.map((t) => ({ toolSpec: { name: t.name, description: t.description, inputSchema: { json: t.inputSchema } } })) };
      const out = await rt.send(cmd('ConverseCommand', input), signal ? { abortSignal: signal } : undefined);
      const content = (out.output && out.output.message && out.output.message.content) || [];
      return {
        text: content.filter((c) => c.text).map((c) => c.text).join(''),
        toolCalls: content.filter((c) => c.toolUse).map((c) => ({ id: c.toolUse.toolUseId, name: c.toolUse.name, input: c.toolUse.input || {} })),
        assistantContent: content,
        usage: { inputTokens: (out.usage && out.usage.inputTokens) || 0, outputTokens: (out.usage && out.usage.outputTokens) || 0 },
        stopReason: out.stopReason,
      };
    },

    /** Bedrock Guardrails on the learner's question. Returns { blocked, reason }. A configured-but-failing guardrail blocks (fail closed). */
    async applyGuardrail(text, source = 'INPUT') {
      if (!cfg.guardrailId) return { blocked: false, skipped: true };
      const out = await rt.send(cmd('ApplyGuardrailCommand', {
        guardrailIdentifier: cfg.guardrailId, guardrailVersion: cfg.guardrailVersion, source, content: [{ text: { text } }],
      }));
      return { blocked: out.action === 'GUARDRAIL_INTERVENED', reason: out.action };
    },

    /** Grounding check: is `answer` supported by `sources`? (Guardrails contextual grounding.) Returns { supported, score }. */
    async groundingCheck({ answer, sources, question }) {
      if (!cfg.guardrailId) return { skipped: true, supported: true };
      const out = await rt.send(cmd('ApplyGuardrailCommand', {
        guardrailIdentifier: cfg.guardrailId, guardrailVersion: cfg.guardrailVersion, source: 'OUTPUT',
        content: [
          { text: { text: sources, qualifiers: ['grounding_source'] } },
          { text: { text: question, qualifiers: ['query'] } },
          { text: { text: answer, qualifiers: ['guard_content'] } },
        ],
      }));
      return { supported: out.action !== 'GUARDRAIL_INTERVENED', action: out.action };
    },

    async embed(text) {
      const body = JSON.stringify({ inputText: text, dimensions: 1024, normalize: true });
      const out = await rt.send(cmd('InvokeModelCommand', { modelId: cfg.embeddingModelId, contentType: 'application/json', accept: 'application/json', body }));
      return JSON.parse(Buffer.from(out.body).toString('utf8')).embedding;
    },
  };
}

module.exports = { createBedrockProvider };
