const app = require('./app');
const { port, apiPrefix } = require('./config/env');
const { closePool, isConfigured } = require('./config/database');
const { startTokenCleanup } = require('./jobs/token-cleanup');

const server = app.listen(port, () => {
  console.log(`Nyaya Kural API listening on http://localhost:${port}${apiPrefix}`);
});

if (isConfigured()) startTokenCleanup();

const shutdown = () => server.close(async () => { await closePool(); process.exit(0); });
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
