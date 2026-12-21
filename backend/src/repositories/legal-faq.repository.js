// Legal FAQs: LEARNER reads. Everything here reads the view public.legal_faqs_published (a published FAQ under an ACTIVE category),
// never the FAQ table itself. The only other table read is the category list (name, slug, description, order), and only active rows;
// their FAQ count comes from the view, so it counts published FAQs only. Admin code lives in services/legal-faq-admin.service.js.
// All values are bound parameters; the only text spliced into SQL is fixed in this file.
const db = require('../config/database');

const VIEW = 'public.legal_faqs_published';

/** The search term is a literal: \ % and _ lose their LIKE meaning. */
const escapeLike = (s) => s.replace(/[\\%_]/g, '\\$&');

function filters({ categoryId, search }) {
  const cond = []; const args = [];
  if (categoryId) { args.push(categoryId); cond.push(`category_id = $${args.length}::uuid`); }
  // Search is on the question title only. The answer column is never part of a condition.
  if (search) { args.push(escapeLike(search)); cond.push(`question ilike '%' || $${args.length} || '%' escape '\\'`); }
  return { where: cond.length ? `where ${cond.join(' and ')}` : '', args };
}

async function categories() {
  return (await db.query(
    `select c.id, c.name, c.slug, c.description, c.sort_order, count(f.id)::int as faq_count
       from public.legal_faq_categories c
       left join ${VIEW} f on f.category_id = c.id
      where c.is_active
      group by c.id
      order by c.sort_order, c.name, c.id`)).rows;
}

/**
 * One page, in a stable pseudo-random order: the order depends only on the seed and the FAQ id, so every page of one session
 * (same seed, same filters) is a slice of the same sequence, with no repeats and no gaps. A new seed gives a new order.
 */
async function list({ categoryId, search, limit, offset, seed }) {
  const { where, args } = filters({ categoryId, search });
  const total = (await db.query(`select count(*)::int as n from ${VIEW} ${where}`, args)).rows[0].n;
  const p = args.length;
  const rows = (await db.query(
    `select id, category_id, category_name, category_slug, question, answer
       from ${VIEW} ${where}
      order by md5(id::text || $${p + 1}::text), id
      limit $${p + 2} offset $${p + 3}`, [...args, seed, limit, offset])).rows;
  return { total, rows };
}

async function findById(id) {
  return (await db.query(
    `select id, category_id, category_name, category_slug, question, answer, updated_at from ${VIEW} where id = $1::uuid`, [id])).rows[0] || null;
}

module.exports = { categories, list, findById, escapeLike };
