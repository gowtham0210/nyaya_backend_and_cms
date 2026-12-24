// Builds meaning-search vectors for approved legal-library text (needs migration 015 and BEDROCK_EMBEDDING_MODEL_ID).
//   node scripts/embed-legal-library.js            DRY RUN: counts what is missing, calls nothing
//   IMPORT_CONFIRM_HOST=<host> IMPORT_CONFIRM_DATABASE=<database> node scripts/embed-legal-library.js --apply
// Each text goes to the Bedrock embeddings model, so a large library costs money: the dry run tells you how many calls to expect.
const { Client } = require('pg');
require('dotenv').config({ quiet: true });
const config = require('../src/config/env');
const { resolveDbConfig, dbHostOf } = require('../src/config/db-env');
const { createBedrockProvider } = require('../src/chat/providers/bedrock');
const { embedMissing } = require('../src/legal/embed-library');

const EXPECTED_DATABASE = 'nyaya_v3';
const EXPECTED_USER = 'nyaya_v3_dev';

(async () => {
  const cfg = config.chat.bedrock;
  const apply = process.argv.includes('--apply');
  if (apply && !cfg.embeddingModelId) { console.error('Set BEDROCK_EMBEDDING_MODEL_ID first.'); process.exit(1); }
  const dbCfg = resolveDbConfig();
  if (apply) {
    const url = dbCfg.connectionString && new URL(dbCfg.connectionString);
    const database = url ? decodeURIComponent(url.pathname.replace(/^\//, '')) : dbCfg.database;
    const user = url ? decodeURIComponent(url.username) : dbCfg.user;
    if (database !== EXPECTED_DATABASE || user !== EXPECTED_USER) { console.error(`Refusing: this script only writes to ${EXPECTED_DATABASE} as ${EXPECTED_USER}.`); process.exit(1); }
    if (process.env.IMPORT_CONFIRM_HOST !== dbHostOf(dbCfg) || process.env.IMPORT_CONFIRM_DATABASE !== database) { console.error('Refusing: set IMPORT_CONFIRM_HOST and IMPORT_CONFIRM_DATABASE to the exact host and database you mean.'); process.exit(1); }
  }
  const client = new Client({ ...dbCfg });
  await client.connect();
  try {
    const db = { query: (s, p) => client.query(s, p) };
    const embed = apply ? createBedrockProvider().embed : async () => { throw new Error('dry run'); };
    const r = await embedMissing(db, embed, { model: cfg.embeddingModelId || 'unset', apply });
    if (r.skipped) { console.log(r.skipped); return; }
    console.log(`${apply ? 'Embedded' : 'Would embed'} ${r.sections} section text(s) and ${r.paragraphs} judgment paragraph(s) (up to 500 of each per run).`);
    if (!apply) console.log('DRY RUN: nothing was sent or written. Re-run with --apply.');
  } finally { await client.end(); }
})().catch((e) => { console.error(`Failed: ${e.message}`); process.exit(1); });
