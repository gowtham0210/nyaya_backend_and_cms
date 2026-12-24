#!/usr/bin/env node
// Creates the Ask Senior Bedrock Guardrail from src/chat/guardrail.json.
//   node scripts/create-guardrail.js            DRY RUN: checks the file and prints what would be created. Calls nothing.
//   node scripts/create-guardrail.js --apply    creates it in AWS (needs IAM permission bedrock:CreateGuardrail and bedrock:CreateGuardrailVersion;
//                                               a Bedrock API key usually does NOT allow this: use an IAM user or role, or create it in the console from guardrail.json)
//   node scripts/create-guardrail.js --update  changes the guardrail named by BEDROCK_GUARDRAIL_ID to match guardrail.json and publishes a new version (needs bedrock:UpdateGuardrail).
// Without --update it never changes an existing guardrail. After it succeeds it prints the two lines to put in backend/.env.
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const def = require('../src/chat/guardrail.json');

function problems(d) {
  const out = [];
  for (const k of ['name', 'blockedInputMessaging', 'blockedOutputsMessaging']) if (!d[k]) out.push(`"${k}" is missing`);
  if (!d.topicPolicyConfig || !d.topicPolicyConfig.topicsConfig || !d.topicPolicyConfig.topicsConfig.length) out.push('no denied topics');
  if (!d.contentPolicyConfig || !d.contentPolicyConfig.filtersConfig || !d.contentPolicyConfig.filtersConfig.length) out.push('no content filters');
  const g = d.contextualGroundingPolicyConfig;
  if (!g || !(g.filtersConfig || []).some((f) => f.type === 'GROUNDING')) out.push('no grounding filter');
  return out;
}

async function main() {
  const bad = problems(def);
  if (bad.length) { console.error(`guardrail.json is not ready: ${bad.join('; ')}`); process.exit(1); }
  const topics = def.topicPolicyConfig.topicsConfig.map((t) => t.name).join(', ');
  console.log(`Guardrail "${def.name}": topics denied (${topics}); ${def.contentPolicyConfig.filtersConfig.length} content filters; grounding on.`);
  if (!process.argv.includes('--apply') && !process.argv.includes('--update')) { console.log('Dry run: nothing was created. Add --apply to create it in AWS.'); return; }
  let lib;
  try { lib = require('@aws-sdk/client-bedrock'); } catch { console.error('Install the AWS control-plane SDK first (it is only needed for this script):\n  npm install --no-save @aws-sdk/client-bedrock'); process.exit(1); }
  const region = process.env.AWS_REGION || 'ap-south-1';
  const client = new lib.BedrockClient({ region });
  if (process.argv.includes('--update')) {
    const id = process.env.BEDROCK_GUARDRAIL_ID;
    if (!id) { console.error('--update needs BEDROCK_GUARDRAIL_ID in backend/.env'); process.exit(1); }
    await client.send(new lib.UpdateGuardrailCommand({ ...def, guardrailIdentifier: id }));
    const v = await client.send(new lib.CreateGuardrailVersionCommand({ guardrailIdentifier: id, description: 'Ask Senior update ' + new Date().toISOString().slice(0, 10) }));
    console.log('Updated. Put this in backend/.env:\nBEDROCK_GUARDRAIL_VERSION=' + v.version);
    return;
  }
  const created = await client.send(new lib.CreateGuardrailCommand({ ...def, clientRequestToken: `ask-senior-${Date.now()}` }));
  const version = await client.send(new lib.CreateGuardrailVersionCommand({ guardrailIdentifier: created.guardrailId, description: 'Ask Senior v1' }));
  console.log(`Created. Put these in backend/.env:\nBEDROCK_GUARDRAIL_ID=${created.guardrailId}\nBEDROCK_GUARDRAIL_VERSION=${version.version}`);
}
main().catch((e) => { console.error(`Could not create the guardrail: ${e && e.name}: ${e && e.message}`); process.exit(1); });
