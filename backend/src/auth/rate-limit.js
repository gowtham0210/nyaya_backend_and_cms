// Small in-memory rate limiter (fixed window), kept per server process. Good enough for one instance; with several
// instances put a shared limiter (for example at the reverse proxy) in front, or move the counters to PostgreSQL.
const config = require('../config/env');
const AppError = require('../utils/AppError');

const stores = new Map(); // name -> Map(key -> { count, resetAt })
let clock = () => Date.now();

function hit(name, key, { windowMs, max }) {
  const store = stores.get(name) || stores.set(name, new Map()).get(name);
  const now = clock();
  if (store.size > 10000) for (const [k, v] of store) if (v.resetAt <= now) store.delete(k); // bound memory
  let e = store.get(key);
  if (!e || e.resetAt <= now) { e = { count: 0, resetAt: now + windowMs }; store.set(key, e); }
  e.count += 1;
  return { allowed: e.count <= max, retryAfter: Math.max(1, Math.ceil((e.resetAt - now) / 1000)) };
}

/** Express middleware. `name` selects the limits in config.security.rateLimits; `keyOf(req)` may add extra keys. */
const rateLimit = (name, keyOf = () => []) => (req, res, next) => {
  const limit = config.security.rateLimits[name];
  const keys = [`ip:${req.ip}`, ...keyOf(req)];
  for (const k of keys) {
    const r = hit(name, k, limit);
    if (!r.allowed) {
      res.set('Retry-After', String(r.retryAfter));
      return next(new AppError('Too many requests. Please try again later.', 429, 'RATE_LIMITED', { retryAfterSeconds: r.retryAfter }));
    }
  }
  return next();
};

const resetRateLimits = () => stores.clear();
const setClock = (fn) => { clock = fn || (() => Date.now()); };

module.exports = { rateLimit, resetRateLimits, setClock };
