const { z, pagination, text } = require('../utils/query');
const { id } = require('./common.validator');

module.exports = {
  actsQuery: z.object({ kind: z.enum(['Act', 'Constitution']).optional() }),
  actParam: z.object({ actId: id }),
  sectionParams: z.object({ actId: id, sectionId: id }),
  sectionsQuery: z.object({ ...pagination, limit: pagination.limit.default(50), part: text().optional(), q: text().optional() }),
};
