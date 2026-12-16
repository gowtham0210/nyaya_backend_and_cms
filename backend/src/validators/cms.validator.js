const { z } = require('../utils/query');

module.exports = {
  // The document itself is checked by validateContentDocument; here only the envelope.
  publishBody: z.object({
    data: z.record(z.string(), z.unknown()),
    baseVersion: z.number().int().min(1).optional(), // when sent, the publish is refused if someone published in between
    note: z.string().trim().max(500).optional(),
  }).strict(),
  learnersQuery: z.object({
    limit: z.coerce.number().int().min(1).max(500).default(200),
    offset: z.coerce.number().int().min(0).default(0),
    includeGuests: z.enum(['true', 'false']).default('false'),
    q: z.string().trim().max(100).optional(),
    status: z.enum(['active', 'deactivated']).optional(),
    sort: z.enum(['lastSeen', 'registered', 'name', 'xp']).default('lastSeen'),
  }),
  historyQuery: z.object({ limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) }),
  versionParams: z.object({ version: z.coerce.number().int().min(1) }),
  restoreBody: z.object({ version: z.number().int().min(1), note: z.string().trim().max(500).optional() }).strict(),
  statusBody: z.object({ status: z.enum(['active', 'deactivated']) }).strict(),
  learnerParams: z.object({ id: z.string().uuid() }),
  learnerDeleteQuery: z.object({ permanent: z.enum(['true', 'false']).default('false') }).strict(),
};
