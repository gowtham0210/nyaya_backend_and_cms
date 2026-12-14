const { z, pagination, order, text } = require('../utils/query');

const kinds = ['highCourt', 'supremeCourt', 'news', 'article', 'bill'];

module.exports = {
  feedQuery: z.object({
    ...pagination,
    kind: z.enum(kinds).optional(),
    court: text().optional(),
    tag: text().optional(),
    q: text().optional(),
    sort: z.enum(['date', 'title']).default('date'),
    order: order.default('desc'),
  }),
  judgmentsQuery: z.object({
    ...pagination,
    court: text().optional(),
    q: text().optional(),
    sort: z.enum(['date', 'title']).default('date'),
    order: order.default('desc'),
  }),
};
