const app = require('./app');
const { port, apiPrefix } = require('./config/env');
const { closePool, isConfigured, query } = require('./config/database');
const { startTokenCleanup } = require('./jobs/token-cleanup');
const { startChatRetention } = require('./jobs/chat-retention');
const { startJudgmentFeed } = require('./jobs/judgment-feed');
const { verifyStartupSchema } = require('./db/schema-check');

async function main() {
  // This release needs migrations 009, 010 and 011. Refuse to listen on an older (or half-migrated) schema; see src/db/schema-check.js.
  await verifyStartupSchema({ db: { query }, configured: isConfigured() });

  const server = app.listen(port, () => {
    console.log(`Nyaya Kural API listening on http://localhost:${port}${apiPrefix}`);
  });

  if (isConfigured()) {
    startTokenCleanup();
    startChatRetention();
    startJudgmentFeed();
    // Warm the published-content copy now, so the first app start-up request after a restart is not the slow one.
    require('./services/cms.service').getPublished().catch(() => {});
  }

  const shutdown = () => server.close(async () => { await closePool(); process.exit(0); });
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => { console.error(`Startup failed (${e.code || 'error'}).`); process.exit(1); });
