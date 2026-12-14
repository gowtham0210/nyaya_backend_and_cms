// Periodic clean-up of expired refresh tokens. Runs on a timer in the server process (not per request, and not in
// tests). Failures are logged and retried at the next tick; the job never throws into the server.
const config = require('../config/env');
const auth = require('../services/auth.service');

function startTokenCleanup({ log = console } = {}) {
  const ms = Math.max(60_000, config.security.refreshCleanup.intervalHours * 3_600_000);
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const n = await auth.purgeExpiredRefreshTokens();
      if (n > 0) log.log(`Token clean-up: removed ${n} expired refresh token(s)`);
    } catch (e) {
      log.warn(`Token clean-up skipped: ${e.message}`);
    } finally {
      running = false;
    }
  };
  const first = setTimeout(run, 60_000); // not at boot: let the server settle first
  const timer = setInterval(run, ms);
  first.unref(); timer.unref();
  return { run, stop: () => { clearTimeout(first); clearInterval(timer); } };
}

module.exports = { startTokenCleanup };
