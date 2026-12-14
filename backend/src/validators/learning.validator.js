const { z, pagination, order, text } = require('../utils/query');
const { id, idParam } = require('./common.validator');

module.exports = {
  idParam,
  subjectsQuery: z.object({ goal: id.optional() }),
  chaptersQuery: z.object({ subjectId: id.optional() }),
  flashcardsQuery: z.object({ ...pagination, subjectId: id.optional(), q: text().optional() }),
  oldNewQuery: z.object({ ...pagination, regime: z.enum(['ipc', 'crpc', 'evidence']).optional(), q: text().optional() }),
  tipsQuery: z.object({ ...pagination, category: text().optional(), q: text().optional(), sort: z.enum(['title']).optional(), order: order.default('asc') }),
};
