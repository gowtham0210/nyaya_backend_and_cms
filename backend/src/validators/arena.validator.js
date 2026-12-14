const { z, pagination } = require('../utils/query');
const { id } = require('./common.validator');

const tier = z.string().trim().min(1).max(20); // 'tribunal'..'bench' or 0..5
const uuid = z.string().uuid();

module.exports = {
  paging: z.object({ ...pagination }),
  periodParams: z.object({ period: z.enum(['global', 'weekly', 'monthly']) }),
  tierParams: z.object({ tier }),
  seasonParams: z.object({ id: uuid }),
  seasonQuery: z.object({ ...pagination, tier: tier.optional() }),

  battleParams: z.object({ id: uuid }),
  createBattleBody: z.object({
    topic: z.enum(['mixed', 'bns-bnss', 'constitution', 'contract']),
    visibility: z.enum(['public', 'private']).default('public'),
  }).strict(),
  joinBody: z.object({ inviteCode: z.string().trim().min(4).max(32).optional() }).strict().optional(),
  battleAnswerBody: z.object({ questionId: id, chosenIndex: z.number().int().min(0).max(9) }).strict(),
  openQuery: z.object({ ...pagination, topic: z.enum(['mixed', 'bns-bnss', 'constitution', 'contract']).optional() }),
  battleHistoryQuery: z.object({ ...pagination, status: z.enum(['open', 'active', 'completed', 'expired', 'cancelled']).optional() }),
};
