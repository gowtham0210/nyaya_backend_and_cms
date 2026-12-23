// Ask Senior API: validation. Unknown fields are rejected (strict).
const { z } = require('zod');

const uuid = z.string().trim().uuid();
const entry = z.object({ type: z.enum(['quiz', 'section', 'judgment', 'news']), id: z.string().trim().min(1).max(100) }).strict();

const askBody = z.object({
  conversationId: uuid.optional(),
  question: z.string().trim().min(1).max(1000),
  entry: entry.optional(),
  lang: z.enum(['en', 'hi']).optional(),
}).strict();

const idParam = z.object({ id: uuid }).strict();
const page = { limit: z.coerce.number().int().min(1).max(100).default(20), offset: z.coerce.number().int().min(0).default(0) };
const listQuery = z.object(page).strict();
const reportBody = z.object({ reason: z.enum(['wrong_law', 'outdated', 'misread_source', 'fake_citation', 'other']), note: z.string().trim().max(1000).default('') }).strict();

const serviceBody = z.object({
  enabled: z.boolean().optional(),
  dailyCapUsd: z.number().min(0).max(100000).optional(),
  freeDailyQuestions: z.number().int().min(0).max(1000).optional(),
  retentionDays: z.number().int().min(1).max(3650).optional(),
}).strict().refine((b) => Object.keys(b).length > 0, 'Send at least one setting');

const reportsQuery = z.object({ status: z.enum(['open', 'fixed', 'rejected']).optional(), ...page }).strict();
const resolveBody = z.object({ status: z.enum(['fixed', 'rejected']), addToTestSet: z.boolean().optional() }).strict();

module.exports = { askBody, idParam, listQuery, reportBody, serviceBody, reportsQuery, resolveBody };
