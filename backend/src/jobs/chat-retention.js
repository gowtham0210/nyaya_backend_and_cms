// Daily clean-up of old Ask Senior conversations (DPDP: keep chat only as long as the retention period). Same pattern as token-cleanup:
// runs on a timer in the server, never in tests, and never throws into the server.
const chat = require('../services/chat.service');

function startChatRetention({ log = console } = {}) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const n = await chat.purgeOld();
      if (n > 0) log.log(`Chat retention: deleted ${n} old conversation(s)`);
    } catch (e) {
      log.warn(`Chat retention skipped: ${e.message}`);
    } finally {
      running = false;
    }
  };
  const first = setTimeout(run, 5 * 60_000);
  const timer = setInterval(run, 24 * 3_600_000);
  first.unref(); timer.unref();
  return { run, stop: () => { clearTimeout(first); clearInterval(timer); } };
}

module.exports = { startChatRetention };
