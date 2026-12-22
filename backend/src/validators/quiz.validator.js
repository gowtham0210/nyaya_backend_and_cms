const { z, pagination } = require('../utils/query');
const { id } = require('./common.validator');

module.exports = {
  startBody: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('daily') }).strict(),
    z.object({ kind: z.literal('lesson'), lessonId: id }).strict(),
    z.object({ kind: z.literal('subject'), subjectId: id, count: z.number().int().min(1).max(20).optional(), questionIds: z.array(id).min(1).max(20).optional() }).strict(),
    z.object({ kind: z.literal('judgment'), judgmentId: id }).strict(),
  ]),
  sessionParams: z.object({ id: z.string().uuid() }),
  lifelineBody: z.object({ questionId: id }).strict(),
  answerBody: z.object({ questionId: id, chosenIndex: z.number().int().min(0).max(9) }).strict(),
  historyQuery: z.object({
    ...pagination,
    status: z.enum(['active', 'completed', 'expired', 'abandoned']).optional(),
    kind: z.enum(['daily', 'lesson', 'subject', 'judgment']).optional(),
  }),
  rewardsQuery: z.object({ ...pagination, kind: z.enum(['xp', 'coins']).optional() }),
};
