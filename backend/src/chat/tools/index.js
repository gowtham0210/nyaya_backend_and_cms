// The chat tool registry: what the model may call, how input is validated, and how results are shown to the model.
//
//   toolSpecs()                     -> [{ name, description, inputSchema }] in the shape the Bedrock Converse provider takes
//   runTool(name, input, ctx)       -> { tool, passages, notFound?, notes?, context?, error? }   never throws
//   renderForModel(result)          -> the text the model reads as the tool result
//
// ctx = { userId, entry?, db?, embed?, today? }: userId comes from the verified login. Tools only READ, and only approved content.
// Every passage: { id, kind, label, text, meta, canQuoteAsHeld }. The model tags its answer with [src:<id>].
const { z } = require('zod');

const tools = [
  ...require('./sections').tools,
  ...require('./mapping').tools,
  ...require('./judgments').tools,
  ...require('./learner').tools,
  ...require('./practice').tools,
  ...require('./web').tools,
];
const byName = new Map(tools.map((t) => [t.name, t]));

const jsonSchema = (schema) => { const { $schema, ...rest } = z.toJSONSchema(schema); return rest; };
const toolSpecs = () => tools.map((t) => ({ name: t.name, description: t.description, inputSchema: jsonSchema(t.schema) }));

async function runTool(name, rawInput, ctx = {}) {
  const tool = byName.get(name);
  if (!tool) return { tool: name, passages: [], error: { code: 'unknown_tool', message: `There is no tool called "${name}".` } };
  const parsed = tool.schema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    return { tool: name, passages: [], error: { code: 'invalid_input', message: `Invalid input: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}` } };
  }
  try {
    const out = await tool.run(parsed.data, ctx);
    return { tool: name, passages: [], ...out };
  } catch (e) {
    console.error(JSON.stringify({ chatTool: name, error: e && e.message })); // details stay in the server log; the model gets a neutral message
    return { tool: name, passages: [], error: { code: 'tool_failed', message: 'The tool failed. Say you could not look this up right now.' } };
  }
}

const meta = (p) => {
  const m = p.meta || {};
  const bits = [];
  if (m.validFrom) bits.push(`in force from ${m.validFrom}${m.validTo ? ` to ${m.validTo}` : ''}`);
  if (m.status && m.status !== 'in_force' && m.status !== 'good_law') bits.push(`status: ${m.status}`);
  if (m.asOf) bits.push(`as of ${m.asOf}`);
  if (m.officialCitation) bits.push(`citation: ${(m.citations && m.citations.length ? m.citations : [m.officialCitation]).join(' | ')}`);
  if (m.court && p.kind === 'judgment') bits.push(m.court + (m.decidedOn ? `, ${m.decidedOn}` : ''));
  if (m.oldRefs && m.oldRefs.length) bits.push(`replaced: ${m.oldRefs.join(', ')}`);
  if (m.newRefs && m.newRefs.length) bits.push(`now: ${m.newRefs.join(', ')}`);
  if (m.truncated) bits.push('text shortened: call get_section for the full text');
  if (m.ambiguous) bits.push('one of several matches');
  return bits.join(' · ');
};

/** Text for the model. Plain and compact; the passage text is the only thing it may quote. */
function renderForModel(r) {
  if (r.error) return `ERROR (${r.error.code}): ${r.error.message}`;
  const lines = [];
  if (r.context) lines.push(`LEARNER CONTEXT (not law, never cite): ${JSON.stringify(r.context)}`);
  if (r.notFound) lines.push(`NOT FOUND (${r.notFound.reason}): ${r.notFound.message}`);
  for (const n of r.notes || []) lines.push(`NOTE: ${n}`);
  for (const p of r.passages || []) {
    lines.push(`[id: ${p.id}] ${p.label}${meta(p) ? ` (${meta(p)})` : ''}${p.kind === 'judgment_paragraph' ? ` — canQuoteAsHeld: ${p.canQuoteAsHeld ? 'yes' : 'NO (facts/argument: label it as such)'}` : ''}`);
    lines.push(p.text);
    lines.push('');
  }
  return lines.join('\n').trim() || 'No result.';
}

module.exports = { toolSpecs, runTool, renderForModel, toolNames: () => tools.map((t) => t.name) };
