const { checkConnection, isAvailable, query } = require('../config/database');
const { inspectSchema } = require('../db/schema-check');

// version = the backend release (package.json). schema = state of the migrations this release requires; it holds only
// migration, table, constraint and trigger NAMES, never connection details or data.
async function getHealth() {
  const database = await checkConnection();
  const schema = isAvailable() ? await inspectSchema({ query }) : { status: 'not_configured', required: require('../db/schema-check').REQUIRED_MIGRATIONS };
  const { status: schemaStatus, ...details } = schema;
  const broken = schemaStatus === 'outdated' || schemaStatus === 'incomplete';
  return {
    status: broken ? 'degraded' : 'ok',
    service: 'nyaya-kural-backend',
    version: require('../../package.json').version,
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    database,
    schema: { status: schemaStatus, ...details },
  };
}

module.exports = { getHealth };
