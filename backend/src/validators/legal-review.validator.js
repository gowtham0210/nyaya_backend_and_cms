// Legal library review (admin): validation. Unknown fields are rejected (strict).
const { z } = require('../utils/query');

const KINDS = ['acts', 'section-versions', 'old-new', 'judgments'];
const kindParam = z.object({ kind: z.enum(KINDS) }).strict();

const listQuery = z.object({
  status: z.enum(['draft', 'approved']).optional(),
  q: z.string().trim().max(100).optional().transform((s) => (s ? s : undefined)),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).strict();

const uuid = z.string().trim().uuid();
// rowVersion is what the reviewer saw. It is required for every kind that has one (checked in the service); section versions have none.
const reviewBody = z.object({
  action: z.enum(['approve', 'unapprove']),
  items: z.array(z.object({ id: uuid, rowVersion: z.number().int().min(1).max(2147483647).optional() }).strict()).min(1).max(200),
}).strict();

module.exports = { KINDS, kindParam, listQuery, reviewBody };
