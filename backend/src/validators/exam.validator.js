const { z, pagination, order, text } = require('../utils/query');
const { id } = require('./common.validator');

const kind = z.enum(['clat', 'aibe', 'judiciary']);
const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
const answerFields = {
  chosenIndex: z.number().int().min(0).max(9).nullable().optional(), // null clears the answer
  markedForReview: z.boolean().optional(),
};
const hasField = (o) => 'chosenIndex' in o || 'markedForReview' in o;
const needOne = { message: 'Send chosenIndex and/or markedForReview' };

module.exports = {
  listQuery: z.object({
    ...pagination,
    kind: kind.optional(),
    category: z.enum(['full-mock', 'sectional', 'past-paper']).optional(),
    difficulty: z.coerce.number().int().min(1).max(5).optional(),
    availability: z.enum(['free', 'pro']).optional(),
    available: bool.optional(),
    q: text(100).optional(),
    sort: z.enum(['title', 'durationMin', 'questionCount', 'participants', 'difficulty', 'kind']).optional(),
    order: order.optional(),
  }),
  examParams: z.object({ id }),
  attemptParams: z.object({ id: z.string().uuid() }),
  attemptQuestionParams: z.object({ id: z.string().uuid(), questionId: id }),
  answerBody: z.object(answerFields).strict().refine(hasField, needOne),
  bulkAnswerBody: z.object({
    answers: z.array(z.object({ questionId: id, ...answerFields }).strict().refine(hasField, needOne)).min(1).max(200)
      .refine((a) => new Set(a.map((x) => x.questionId)).size === a.length, { message: 'questionId must be unique' }),
  }).strict(),
  resultQuery: z.object({ review: bool.optional() }),
  historyQuery: z.object({
    ...pagination,
    examId: id.optional(),
    kind: kind.optional(),
    status: z.enum(['in_progress', 'submitted']).optional(),
    sort: z.enum(['startedAt', 'submittedAt', 'score']).optional(),
    order: order.optional(),
  }),
  statsQuery: z.object({ examId: id.optional(), kind: kind.optional() }),
};
