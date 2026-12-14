const { checkConnection } = require('../config/database');

async function getHealth() {
  return {
    status: 'ok',
    service: 'nyaya-kural-backend',
    version: require('../../package.json').version,
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    database: await checkConnection(),
  };
}

module.exports = { getHealth };
