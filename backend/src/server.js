const app = require('./app');
const { port, apiPrefix } = require('./config/env');
const { closePool } = require('./config/database');

const server = app.listen(port, () => {
  console.log(`Nyaya Kural API listening on http://localhost:${port}${apiPrefix}`);
});

const shutdown = () => server.close(async () => { await closePool(); process.exit(0); });
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
