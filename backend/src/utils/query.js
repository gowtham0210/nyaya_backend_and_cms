const { z } = require('zod');

// Shared query-string pieces.
const pagination = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};
const order = z.enum(['asc', 'desc']);
const text = (max = 100) => z.string().trim().min(1).max(max);

/** Applies page/limit to an array. Returns { items, meta }. */
function paginate(list, { page, limit }) {
  const total = list.length;
  const items = list.slice((page - 1) * limit, page * limit);
  return { items, meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
}

/** Case-insensitive "contains" over several string fields. */
function matches(q, ...fields) {
  const needle = q.toLowerCase();
  return fields.some((f) => String(f ?? '').toLowerCase().includes(needle));
}

/** Parses dates like "2 Dec 2026". Unparseable values (e.g. "Today") sort as oldest. */
const toTime = (s) => {
  const t = Date.parse(s);
  return Number.isNaN(t) ? 0 : t;
};

/** Stable sort by a key function; `dir` is 'asc' | 'desc'. */
function sortBy(list, key, dir = 'asc') {
  const m = dir === 'desc' ? -1 : 1;
  return [...list].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    return (x < y ? -1 : x > y ? 1 : 0) * m;
  });
}

module.exports = { z, pagination, order, text, paginate, matches, toTime, sortBy };
