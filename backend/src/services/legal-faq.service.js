// Legal FAQs: learner-facing service (public, read-only).
const crypto = require('node:crypto');
const repo = require('../repositories/legal-faq.repository');
const AppError = require('../utils/AppError');

const categoryView = (r) => ({ id: r.id, name: r.name, slug: r.slug, description: r.description, sortOrder: r.sort_order, faqCount: r.faq_count });
const listItem = (r) => ({ id: r.id, categoryId: r.category_id, categoryName: r.category_name, categorySlug: r.category_slug, question: r.question, answer: r.answer });
const detail = (r) => ({ ...listItem(r), updatedAt: r.updated_at });

async function categories() {
  return (await repo.categories()).map(categoryView);
}

/** No seed from the client = a new session: a fresh seed is made and returned in meta.seed so the client can send it with the next pages. */
async function list({ category_id: categoryId, search, page, limit, seed }) {
  const usedSeed = seed || crypto.randomBytes(8).toString('hex');
  const { total, rows } = await repo.list({ categoryId, search, limit, offset: (page - 1) * limit, seed: usedSeed });
  return { items: rows.map(listItem), meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)), seed: usedSeed } };
}

async function get(id) {
  const row = await repo.findById(id);
  if (!row) throw new AppError('FAQ not found', 404, 'NOT_FOUND'); // a draft, an unpublished FAQ and an inactive category all look the same
  return detail(row);
}

module.exports = { categories, list, get };
