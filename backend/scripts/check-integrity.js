// Read-only integrity report of the live database (the session is read-only; the checks contain only SELECT statements).
//   node scripts/check-integrity.js          exit code 1 if any check fails
const { Client } = require('pg');
require('dotenv').config({ quiet: true });
const { resolveDbConfig, dbHostOf } = require('../src/config/db-env');
const { runChecks } = require('../src/db/integrity');

(async () => {
  const cfg = resolveDbConfig(process.env);
  if (!dbHostOf(cfg)) { console.error('No database configured.'); process.exit(1); }
  const { max, ...clientCfg } = cfg;
  const client = new Client({ ...clientCfg, options: '-c default_transaction_read_only=on' });
  await client.connect();
  try {
    const id = (await client.query('select current_database() as d')).rows[0].d;
    console.log(`Integrity checks (read-only) on database "${id}"`);
    const res = await runChecks({ query: (s, p) => client.query(s, p) });
    for (const r of res) console.log(`${r.info ? 'INFO' : r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? ` (${r.detail})` : ''}`);
    const failed = res.filter((r) => !r.ok).length;
    console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
    process.exitCode = failed ? 1 : 0;
  } finally { await client.end().catch(() => {}); }
})().catch((e) => { console.error(e.message); process.exit(1); });
