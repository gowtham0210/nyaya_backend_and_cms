// Legal FAQs: validation for the learner (public, read-only) and admin APIs. Unknown fields are rejected (strict).
const { z, pagination } = require('../utils/query');

const uuid = z.string().trim().uuid();
const idParam = z.object({ id: uuid }).strict();

// ---- Text rules. Answers are plain text with one markup only: **bold**. No HTML, so nothing can run in the app or the CMS preview.
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/; // tab and line breaks are allowed
const HTML_LIKE = /<[a-zA-Z/!?]/; // "<b>", "</p>", "<!--", "<?xml": a tag start. "a < b" (a space or number after "<") stays allowed
const plainText = (min, max, label) => z.string().trim().min(min).max(max)
  .refine((s) => !CONTROL.test(s), `${label} contains control characters`)
  .refine((s) => !HTML_LIKE.test(s), `${label} must not contain HTML`);
const question = plainText(3, 300, 'The question').refine((s) => !s.includes('**'), 'The question is plain text (no ** markers)');
const answer = plainText(1, 10000, 'The answer').refine((s) => (s.match(/\*\*/g) || []).length % 2 === 0, 'Every ** must have a matching closing ** (bold is written as **word**)');
const name = plainText(1, 100, 'The name');
const description = plainText(0, 500, 'The description');
const slug = z.string().trim().min(1).max(80).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lower-case letters, digits and single hyphens (for example "consumer-rights")');
const sortOrder = z.number().int().min(0).max(1000000);
const rowVersion = z.number().int().min(1).max(2147483647);

// ---- Learner (public)
const SEED = /^[A-Za-z0-9_-]{1,64}$/;
const searchText = z.string().trim().max(100).optional().transform((s) => (s ? s : undefined)); // "?search=" means no search
const categoriesQuery = z.object({}).strict();
const listQuery = z.object({
  category_id: uuid.optional(),
  search: searchText,
  ...pagination,
  limit: z.coerce.number().int().min(1).max(50).default(20),
  seed: z.string().regex(SEED, 'seed must be 1-64 letters, digits, "-" or "_"').optional(),
}).strict();

// ---- Admin
const adminListQuery = {
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  q: searchText,
};
const adminCategoriesQuery = z.object({ ...adminListQuery, isActive: z.enum(['true', 'false']).optional() }).strict();
const adminFaqsQuery = z.object({ ...adminListQuery, category_id: uuid.optional(), status: z.enum(['draft', 'published']).optional() }).strict();

const categoryFields = {
  name, slug,
  description: description.optional(),
  sortOrder: sortOrder.optional(),
  isActive: z.boolean().optional(),
};
const categoryCreate = z.object(categoryFields).strict();
const categoryReplace = z.object({ ...categoryFields, rowVersion: rowVersion.optional() }).strict();
const categoryPatch = z.object({ ...Object.fromEntries(Object.entries(categoryFields).map(([k, s]) => [k, s.optional()])), rowVersion: rowVersion.optional() }).strict()
  .refine((b) => Object.keys(b).some((k) => k !== 'rowVersion'), 'Send at least one field to change');

// A FAQ always starts as a draft; publishing and unpublishing are their own actions (POST .../publish, .../unpublish).
const faqFields = { categoryId: uuid, question, answer, sortOrder: sortOrder.optional() };
const faqCreate = z.object(faqFields).strict();
const faqReplace = z.object({ ...faqFields, rowVersion: rowVersion.optional() }).strict();
const faqPatch = z.object({ ...Object.fromEntries(Object.entries(faqFields).map(([k, s]) => [k, s.optional()])), rowVersion: rowVersion.optional() }).strict()
  .refine((b) => Object.keys(b).some((k) => k !== 'rowVersion'), 'Send at least one field to change');
// Bulk upload of FAQs (always drafts). Each item names its category by id or by exact name (case-insensitive).
const MAX_BULK = 500;
const bulkBody = z.object({ items: z.array(z.unknown()).min(1).max(MAX_BULK), createMissingCategories: z.boolean().optional() }).strict();
const bulkQuery = z.object({ partial: z.enum(['true', 'false']).default('false') }).strict();
const bulkItem = z.object({ categoryId: uuid.optional(), category: name.optional(), question, answer, sortOrder: sortOrder.optional() }).strict()
  .refine((b) => (b.categoryId === undefined) !== (b.category === undefined), 'Give the category as either categoryId or category (its name), not both');
const stateBody = z.object({ rowVersion: rowVersion.optional() }).strict();

module.exports = {
  idParam, categoriesQuery, listQuery, SEED,
  adminCategoriesQuery, adminFaqsQuery,
  categoryCreate, categoryReplace, categoryPatch, faqCreate, faqReplace, faqPatch, stateBody, bulkBody, bulkQuery, bulkItem, MAX_BULK,
};
