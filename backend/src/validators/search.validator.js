const { z } = require('../utils/query');

const TYPES = ['laws', 'judgments', 'feed', 'tips'];

module.exports = {
  searchQuery: z.object({
    q: z.string().trim().min(2).max(100),
    types: z
      .string()
      .optional()
      .transform((v) => (v ? v.split(',').map((s) => s.trim()) : TYPES))
      .pipe(z.array(z.enum(TYPES)).min(1)),
    limit: z.coerce.number().int().min(1).max(20).default(5),
  }),
};
