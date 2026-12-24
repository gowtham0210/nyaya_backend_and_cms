// Daily: pull new judgments from the configured feed into the legal library as DRAFTS for an admin to review. Off unless CHAT_JUDGMENT_FEED_URL is set.
const config = require('../config/env');
const db = require('../config/database');
const { ingest, fetchFeed } = require('../legal/judgment-feed');

function startJudgmentFeed({ log = console, cfg = config.chat.judgmentFeed } = {}) {
  if (!cfg || !cfg.url) return { run: async () => null, stop: () => {} };
  let running = false;
  const run = async () => {
    if (running) return null;
    running = true;
    try {
      const feed = await fetchFeed({ url: cfg.url, key: cfg.key });
      if (feed.error) { log.warn(`Judgment feed skipped: ${feed.error}`); return null; }
      const r = await ingest(db, feed.items, { apply: true });
      log.log(`Judgment feed: ${r.created} new draft(s), ${r.skipped.length} already known, ${r.invalid.length} unusable`);
      return r;
    } catch (e) { log.warn(`Judgment feed skipped: ${e.message}`); return null; } finally { running = false; }
  };
  const first = setTimeout(run, 10 * 60_000);
  const timer = setInterval(run, 24 * 3_600_000);
  first.unref(); timer.unref();
  return { run, stop: () => { clearTimeout(first); clearInterval(timer); } };
}

module.exports = { startJudgmentFeed };
