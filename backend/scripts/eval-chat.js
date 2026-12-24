#!/usr/bin/env node
// Runs the Ask Senior golden test set against the fixed fixture library (in-memory PostgreSQL; no real database is touched).
//
//   node scripts/eval-chat.js                      stub model (no AWS): must pass 100%. This is what CI runs.
//   node scripts/eval-chat.js --provider bedrock   the real model (needs AWS_REGION, BEDROCK_MODEL_ID and credentials). Run before launch
//                                                  and after every model or skill-rule change. Use --min 90 to set the pass mark.
// Slow runs for a small Bedrock quota: --delay <seconds> pause between questions, --retries <n> and --backoff <seconds> when the service says "too many requests".
//   Cases still refused after the retries are reported as NOT RUN (never as failures) and the run exits 3 (incomplete).
// Flags: --set <name> (default core)  --only <case id>  --min <percent> (default 100)  --json  --verbose (print each answer)  --progress (one line per case)
// Exit: 0 pass mark reached, 1 below it, 2 could not run, 3 pass mark reached on the cases that ran but some were NOT RUN.
const { setupDatabase } = require('../tests/helpers/db');
const { seedFixture, TODAY } = require('../eval/fixture');
const { loadCases, runGolden, summarize, formatReport } = require('../eval/run');

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const val = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] ? args[i + 1] : d; };

async function main() {
  const providerName = val('provider', 'stub');
  let provider;
  if (providerName === 'stub') provider = require('../src/chat/providers/stub').createStubProvider();
  else if (providerName === 'bedrock') {
    if (!process.env.BEDROCK_MODEL_ID) { console.error('BEDROCK_MODEL_ID is required for --provider bedrock'); process.exit(2); }
    process.env.CHAT_PROVIDER = 'bedrock';
    provider = require('../src/chat/providers/bedrock').createBedrockProvider();
  } else { console.error(`Unknown provider "${providerName}" (use stub or bedrock)`); process.exit(2); }

  let cases = loadCases(val('set', 'core')).filter((c) => !c.only || c.only === providerName);
  if (val('only')) cases = cases.filter((c) => c.id === val('only'));
  if (!cases.length) { console.error('No cases to run.'); process.exit(2); }

  const pg = await setupDatabase();
  await seedFixture(pg);
  const records = await runGolden({ provider, db: pg, cases, today: TODAY, delayMs: Number(val('delay', 0)) * 1000, retries: Number(val('retries', 0)), backoffMs: Number(val('backoff', 30)) * 1000, onCase: (r) => { if (flag('progress')) console.log(`${r.notRun ? 'NOT RUN' : r.pass ? 'PASS' : 'FAIL'}  ${r.id}`); if (flag('verbose')) console.log(`\n[${r.notRun ? 'NOT RUN' : r.pass ? 'PASS' : 'FAIL'}] ${r.id}\n${r.text}`); } });
  await pg.close();
  const sum = summarize(records);
  if (flag('json')) console.log(JSON.stringify({ provider: providerName, summary: sum, records: records.map(({ text, ...r }) => r) }, null, 2));
  else console.log(formatReport(records, sum, `Ask Senior golden set (${providerName})`));
  const reached = sum.passRate * 100 >= Number(val('min', 100));
  process.exit(!reached ? 1 : sum.notRun.length ? 3 : 0);
}
main().catch((e) => { console.error(`Eval could not run: ${e.message}`); process.exit(2); });
