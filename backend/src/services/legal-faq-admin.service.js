// Legal FAQs: admin (CMS) service. Callers are already verified as admins by the route (database-read role).
//
// * Every change of an EXISTING row needs the rowVersion the caller last saw (If-Match header or `rowVersion` in the body):
//   missing = 428, stale = 409 VERSION_CONFLICT with the current row. Same rules as the other CMS item APIs.
// * A change, its row_version bump and its audit row (public.cms_audit_log) are written in ONE transaction.
// * published_at and updated_at are maintained by the database trigger (migration 011); nothing here writes them.
// * Rows are locked (FOR UPDATE) before they are read for a version check, so two admins cannot both pass the check.
const db = require('../config/database');
const AppError = require('../utils/AppError');
const { escapeLike } = require('../repositories/legal-faq.repository');
const v = require('../validators/legal-faq.validator');

const CAT = 'public.legal_faq_categories';
const FAQ = 'public.legal_faqs';
const ENTITY = { category: 'legal_faq_category', faq: 'legal_faq' };

const conflict = (message, code, details) => new AppError(message, 409, code, details);
const notFound = (what) => new AppError(`${what} not found`, 404, 'NOT_FOUND');
const invalid = (field, message) => new AppError('Invalid request', 400, 'VALIDATION_ERROR', [{ field, message }]);

// ---------------------------------------------------------------- views (database row -> API object)
const categoryView = (r) => ({
  id: r.id, name: r.name, slug: r.slug, description: r.description, sortOrder: r.sort_order, isActive: r.is_active,
  rowVersion: r.row_version, createdAt: r.created_at, updatedAt: r.updated_at, createdBy: r.created_by, updatedBy: r.updated_by,
  ...(r.faq_count !== undefined ? { faqCount: r.faq_count, publishedCount: r.published_count } : {}),
});
const faqView = (r) => ({
  id: r.id, categoryId: r.category_id, categoryName: r.category_name, question: r.question, answer: r.answer, sortOrder: r.sort_order,
  status: r.status, publishedAt: r.published_at, rowVersion: r.row_version, createdAt: r.created_at, updatedAt: r.updated_at,
  createdBy: r.created_by, updatedBy: r.updated_by,
});

// ---------------------------------------------------------------- plumbing
const DUPLICATES = {
  legal_faq_categories_slug_key: ['DUPLICATE_SLUG', 'A category with this slug already exists'],
  legal_faq_categories_name_key: ['DUPLICATE_NAME', 'A category with this name already exists'],
  legal_faqs_category_question_key: ['DUPLICATE_QUESTION', 'This question already exists in the category'],
};
function translate(e, context) {
  if (e instanceof AppError) return e;
  if (e && e.code === '23505' && DUPLICATES[e.constraint]) return conflict(DUPLICATES[e.constraint][1], DUPLICATES[e.constraint][0]);
  if (e && e.code === '23503' && e.constraint === 'legal_faqs_category_id_fkey') {
    return context === 'delete-category' ? conflict('This category still has FAQs. Move or delete them first, or make the category inactive.', 'HAS_FAQS')
      : invalid('categoryId', 'This category does not exist');
  }
  return e;
}

/** One transaction as an admin: resolves the actor's e-mail (kept in the audit row, like the other CMS audit rows). */
async function write(admin, context, fn) {
  try {
    return await db.transaction(async (tx) => {
      const who = (await tx.query('select email from public.auth_accounts where user_id = $1', [admin.id])).rows[0];
      if (!who || !who.email) throw new AppError('Admin account has no e-mail', 409, 'ADMIN_EMAIL_REQUIRED');
      return fn(tx, who.email);
    });
  } catch (e) {
    throw translate(e, context);
  }
}

const audit = (tx, admin, email, entity, entityId, action, before, after) =>
  tx.query(
    'insert into public.cms_audit_log (entity, entity_id, action, actor_id, actor_email, content_version, before, after) values ($1,$2,$3,$4,$5,null,$6::jsonb,$7::jsonb)',
    [entity, String(entityId), action, admin.id, email, before === null ? null : JSON.stringify(before), after === null ? null : JSON.stringify(after)]);

async function lock(tx, table, id, what) {
  const r = await tx.query(`select * from ${table} where id = $1::uuid for update`, [id]);
  if (!r.rowCount) throw notFound(what);
  return r.rows[0];
}
function checkVersion(row, base, current) {
  if (base === undefined) throw new AppError('Send the rowVersion you last saw (If-Match header or rowVersion in the body). Read the item first.', 428, 'PRECONDITION_REQUIRED');
  if (row.row_version !== base) throw conflict('Someone else changed this item. Reload it before saving.', 'VERSION_CONFLICT', { currentRowVersion: row.row_version, current });
}
const faqRow = async (q, id) => (await q.query(
  `select f.*, c.name as category_name from ${FAQ} f join ${CAT} c on c.id = f.category_id where f.id = $1::uuid`, [id])).rows[0];

/** Builds "col = $n" pairs for an UPDATE from { column: value } (column names come from this file only). */
function setClause(values, firstParam) {
  const cols = Object.keys(values);
  return { sql: cols.map((c, i) => `${c} = $${firstParam + i}`).join(', '), args: cols.map((c) => values[c]) };
}

// ---------------------------------------------------------------- categories
async function listCategories({ limit, offset, q, isActive }) {
  const cond = []; const args = [];
  if (q) { args.push(escapeLike(q)); cond.push(`c.name ilike '%' || $${args.length} || '%' escape '\\'`); }
  if (isActive !== undefined) { args.push(isActive === 'true'); cond.push(`c.is_active = $${args.length}`); }
  const where = cond.length ? `where ${cond.join(' and ')}` : '';
  const total = (await db.query(`select count(*)::int as n from ${CAT} c ${where}`, args)).rows[0].n;
  const rows = (await db.query(
    `select c.*, (select count(*)::int from ${FAQ} f where f.category_id = c.id) as faq_count,
            (select count(*)::int from ${FAQ} f where f.category_id = c.id and f.status = 'published') as published_count
       from ${CAT} c ${where} order by c.sort_order, c.name, c.id limit $${args.length + 1} offset $${args.length + 2}`, [...args, limit, offset])).rows;
  return { items: rows.map(categoryView), total };
}

async function getCategory(id) {
  const r = (await db.query(
    `select c.*, (select count(*)::int from ${FAQ} f where f.category_id = c.id) as faq_count,
            (select count(*)::int from ${FAQ} f where f.category_id = c.id and f.status = 'published') as published_count
       from ${CAT} c where c.id = $1::uuid`, [id])).rows[0];
  if (!r) throw notFound('Category');
  return categoryView(r);
}

const createCategory = (admin, b) => write(admin, 'create', async (tx, email) => {
  const row = (await tx.query(
    `insert into ${CAT} (name, slug, description, sort_order, is_active, created_by, updated_by) values ($1,$2,$3,$4,$5,$6,$6) returning *`,
    [b.name, b.slug, b.description ?? '', b.sortOrder ?? 0, b.isActive ?? true, admin.id])).rows[0];
  const out = categoryView(row);
  await audit(tx, admin, email, ENTITY.category, row.id, 'create', null, out);
  return out;
});

const updateCategory = (admin, id, body, { patch, ifMatch }) => write(admin, 'update', async (tx, email) => {
  const cur = await lock(tx, CAT, id, 'Category');
  const before = categoryView(cur);
  const { rowVersion, ...b } = body;
  checkVersion(cur, ifMatch !== undefined ? ifMatch : rowVersion, before);
  const values = patch
    ? Object.fromEntries(Object.entries({ name: b.name, slug: b.slug, description: b.description, sort_order: b.sortOrder, is_active: b.isActive }).filter(([, v]) => v !== undefined))
    : { name: b.name, slug: b.slug, description: b.description ?? '', sort_order: b.sortOrder ?? 0, is_active: b.isActive ?? true };
  const set = setClause(values, 3);
  const row = (await tx.query(`update ${CAT} set ${set.sql}, row_version = row_version + 1, updated_by = $2 where id = $1::uuid returning *`, [id, admin.id, ...set.args])).rows[0];
  const out = categoryView(row);
  await audit(tx, admin, email, ENTITY.category, id, 'update', before, out);
  return out;
});

const deleteCategory = (admin, id, { ifMatch }) => write(admin, 'delete-category', async (tx, email) => {
  const cur = await lock(tx, CAT, id, 'Category');
  const before = categoryView(cur);
  checkVersion(cur, ifMatch, before);
  const n = (await tx.query(`select count(*)::int as n from ${FAQ} where category_id = $1::uuid`, [id])).rows[0].n;
  if (n) throw conflict('This category still has FAQs. Move or delete them first, or make the category inactive.', 'HAS_FAQS', { faqCount: n });
  await tx.query(`delete from ${CAT} where id = $1::uuid`, [id]);
  await audit(tx, admin, email, ENTITY.category, id, 'delete', before, null);
  return { deleted: true, id };
});

// ---------------------------------------------------------------- FAQs
async function listFaqs({ limit, offset, q, category_id: categoryId, status }) {
  const cond = []; const args = [];
  if (categoryId) { args.push(categoryId); cond.push(`f.category_id = $${args.length}::uuid`); }
  if (status) { args.push(status); cond.push(`f.status = $${args.length}`); }
  if (q) { args.push(escapeLike(q)); cond.push(`f.question ilike '%' || $${args.length} || '%' escape '\\'`); }
  const where = cond.length ? `where ${cond.join(' and ')}` : '';
  const total = (await db.query(`select count(*)::int as n from ${FAQ} f ${where}`, args)).rows[0].n;
  const rows = (await db.query(
    `select f.*, c.name as category_name from ${FAQ} f join ${CAT} c on c.id = f.category_id ${where}
      order by c.sort_order, c.name, f.sort_order, f.created_at, f.id limit $${args.length + 1} offset $${args.length + 2}`, [...args, limit, offset])).rows;
  return { items: rows.map(faqView), total };
}

async function getFaq(id) {
  const r = await faqRow(db, id);
  if (!r) throw notFound('FAQ');
  return faqView(r);
}

async function requireCategory(tx, categoryId) {
  if (!(await tx.query(`select 1 from ${CAT} where id = $1::uuid`, [categoryId])).rowCount) throw invalid('categoryId', 'This category does not exist');
}

const createFaq = (admin, b) => write(admin, 'create', async (tx, email) => {
  await requireCategory(tx, b.categoryId);
  const id = (await tx.query(
    `insert into ${FAQ} (category_id, question, answer, sort_order, status, created_by, updated_by) values ($1::uuid,$2,$3,$4,'draft',$5,$5) returning id`,
    [b.categoryId, b.question, b.answer, b.sortOrder ?? 0, admin.id])).rows[0].id;
  const out = faqView(await faqRow(tx, id));
  await audit(tx, admin, email, ENTITY.faq, id, 'create', null, out);
  return out;
});

const updateFaq = (admin, id, body, { patch, ifMatch }) => write(admin, 'update', async (tx, email) => {
  const cur = await lock(tx, FAQ, id, 'FAQ');
  const before = faqView(await faqRow(tx, id));
  const { rowVersion, ...b } = body;
  checkVersion(cur, ifMatch !== undefined ? ifMatch : rowVersion, before);
  if (b.categoryId !== undefined) await requireCategory(tx, b.categoryId);
  // status is not editable here: it only changes through publish / unpublish.
  const values = patch
    ? Object.fromEntries(Object.entries({ category_id: b.categoryId, question: b.question, answer: b.answer, sort_order: b.sortOrder }).filter(([, v]) => v !== undefined))
    : { category_id: b.categoryId, question: b.question, answer: b.answer, sort_order: b.sortOrder ?? 0 };
  const set = setClause(values, 3);
  await tx.query(`update ${FAQ} set ${set.sql}, row_version = row_version + 1, updated_by = $2 where id = $1::uuid`, [id, admin.id, ...set.args]);
  const out = faqView(await faqRow(tx, id));
  await audit(tx, admin, email, ENTITY.faq, id, 'update', before, out);
  return out;
});

/** Publish / unpublish: the database trigger sets or clears published_at. Repeating the action on a FAQ already in that state changes nothing. */
const setFaqStatus = (admin, id, status, { ifMatch }) => write(admin, 'update', async (tx, email) => {
  const cur = await lock(tx, FAQ, id, 'FAQ');
  const before = faqView(await faqRow(tx, id));
  checkVersion(cur, ifMatch, before);
  if (cur.status === status) return before;
  await tx.query(`update ${FAQ} set status = $3, row_version = row_version + 1, updated_by = $2 where id = $1::uuid`, [id, admin.id, status]);
  const out = faqView(await faqRow(tx, id));
  await audit(tx, admin, email, ENTITY.faq, id, 'update', before, out);
  return out;
});

const deleteFaq = (admin, id, { ifMatch }) => write(admin, 'delete', async (tx, email) => {
  const cur = await lock(tx, FAQ, id, 'FAQ');
  const before = faqView(await faqRow(tx, id));
  checkVersion(cur, ifMatch, before);
  await tx.query(`delete from ${FAQ} where id = $1::uuid`, [id]);
  await audit(tx, admin, email, ENTITY.faq, id, 'delete', before, null);
  return { deleted: true, id };
});

// ---------------------------------------------------------------- bulk upload (drafts only)
// One request = one transaction. Modes: atomic (default) = any failure rolls everything back; partial (?partial=true) = valid rows are
// saved and every other row is reported. Rows that already exist (same category + question, ignoring case and outer spaces) are SKIPPED,
// never overwritten. Missing categories are created only when createMissingCategories is true. FAQs are always created as drafts.
// Response: { success, mode, total, created, updated: 0, skipped, failed, categoriesCreated, errors, results }, one result per row.
const slugOf = (n) => n.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');
const keyOf = (t) => t.trim().toLowerCase();
const zodErrors = (e) => e.issues.map((i) => ({ field: i.path.join('.'), message: i.message })).slice(0, 10);

async function bulkCreateFaqs(admin, body, { partial = false } = {}) {
  const raw = body.items;
  const createMissing = body.createMissingCategories === true;
  const results = []; const errors = [];
  const failRow = (index, errs, code) => {
    const entry = { index, errors: errs.slice(0, 10), ...(code ? { code } : {}) };
    errors.push(entry);
    results.push({ ...entry, status: 'failed', reason: errs[0] ? `${errs[0].field ? errs[0].field + ': ' : ''}${errs[0].message}` : 'invalid' });
  };
  // Shape checks that need no database.
  const rows = [];
  raw.forEach((r, index) => {
    const p = v.bulkItem.safeParse(r);
    if (!p.success) return failRow(index, zodErrors(p.error));
    rows.push({ index, ...p.data });
  });

  const out = await write(admin, 'create', async (tx, email) => {
    const cats = (await tx.query(`select id, name, slug from ${CAT}`)).rows;
    const byName = new Map(cats.map((c) => [keyOf(c.name), c]));
    const byId = new Map(cats.map((c) => [c.id, c]));
    const slugs = new Set(cats.map((c) => c.slug));
    const seen = new Set(); // categoryId|question already present or earlier in this file
    for (const r of (await tx.query(`select category_id, question from ${FAQ}`)).rows) seen.add(r.category_id + '|' + keyOf(r.question));
    const nextOrder = new Map((await tx.query(`select category_id, max(sort_order)::int m from ${FAQ} group by 1`)).rows.map((r) => [r.category_id, r.m + 10]));
    let created = 0; let skipped = 0; let categoriesCreated = 0;

    for (const r of rows) {
      let cat = r.categoryId !== undefined ? byId.get(r.categoryId) : byName.get(keyOf(r.category));
      if (!cat) {
        if (r.categoryId !== undefined || !createMissing) { failRow(r.index, [{ field: r.categoryId !== undefined ? 'categoryId' : 'category', message: r.categoryId !== undefined ? 'This category does not exist' : `The category "${r.category}" does not exist (tick "create missing categories" to add it)` }], 'UNKNOWN_CATEGORY'); continue; }
        let slug = slugOf(r.category);
        if (!slug) { failRow(r.index, [{ field: 'category', message: 'The category name needs letters or digits' }]); continue; }
        const base = slug; for (let n = 2; slugs.has(slug); n++) slug = `${base.slice(0, 76)}-${n}`;
        const next = (await tx.query(`select coalesce(max(sort_order), 0)::int + 10 as n from ${CAT}`)).rows[0].n;
        const row = (await tx.query(
          `insert into ${CAT} (name, slug, description, sort_order, is_active, created_by, updated_by) values ($1,$2,'',$3,true,$4,$4) returning *`, [r.category, slug, next, admin.id])).rows[0];
        await audit(tx, admin, email, ENTITY.category, row.id, 'create', null, categoryView(row));
        cat = row; byName.set(keyOf(row.name), row); byId.set(row.id, row); slugs.add(slug); categoriesCreated++;
      }
      const k = cat.id + '|' + keyOf(r.question);
      if (seen.has(k)) { skipped++; results.push({ index: r.index, status: 'skipped', reason: 'This question already exists in the category' }); continue; }
      const order = r.sortOrder ?? (nextOrder.get(cat.id) ?? 10);
      if (partial) await tx.query('savepoint bulk_row');
      try {
        const row = (await tx.query(
          `insert into ${FAQ} (category_id, question, answer, sort_order, status, created_by, updated_by) values ($1::uuid,$2,$3,$4,'draft',$5,$5) returning *`,
          [cat.id, r.question, r.answer, order, admin.id])).rows[0];
        if (partial) await tx.query('release savepoint bulk_row');
        await audit(tx, admin, email, ENTITY.faq, row.id, 'create', null, faqView({ ...row, category_name: cat.name }));
        seen.add(k); nextOrder.set(cat.id, Math.max(nextOrder.get(cat.id) ?? 10, order + 10));
        created++; results.push({ index: r.index, id: row.id, status: 'created' });
      } catch (e) {
        if (!partial) throw e;
        await tx.query('rollback to savepoint bulk_row');
        const t = translate(e);
        failRow(r.index, [{ field: '', message: t.message }], t.code);
      }
    }
    if (errors.length && !partial) throw new AppError('Some rows are not valid; nothing was saved', 400, 'VALIDATION_ERROR', { errors: errors.slice(0, 50).sort((a, b) => a.index - b.index), errorCount: errors.length });
    return { created, skipped, categoriesCreated };
  });
  results.sort((a, b) => a.index - b.index);
  errors.sort((a, b) => a.index - b.index);
  return { success: errors.length === 0, mode: partial ? 'partial' : 'atomic', total: raw.length, created: out.created, updated: 0, skipped: out.skipped, failed: errors.length, categoriesCreated: out.categoriesCreated, errors, results };
}

module.exports = {
  bulkCreateFaqs,
  listCategories, getCategory, createCategory, updateCategory, deleteCategory,
  listFaqs, getFaq, createFaq, updateFaq, publishFaq: (a, id, o) => setFaqStatus(a, id, 'published', o), unpublishFaq: (a, id, o) => setFaqStatus(a, id, 'draft', o), deleteFaq,
};
