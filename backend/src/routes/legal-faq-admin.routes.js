// Legal FAQs, CMS (admin only; the role is read from the database by requireRole). Mounted at the API root.
// Existing rows change only with the rowVersion the caller last saw (If-Match header or `rowVersion` in the body): 428 if missing, 409 if stale.
const router = require('express').Router();
const faq = require('../services/legal-faq-admin.service');
const v = require('../validators/legal-faq.validator');
const validate = require('../middleware/validate');
const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/response');
const { ifMatch, etag } = require('../utils/if-match');
const { requireUser, requireRole } = require('../middleware/auth');

const admin = [requireUser(), requireRole('admin')];
const noStore = (res) => res.set('Cache-Control', 'no-store');
const created = (res, path, out) => { etag(res, out); res.set('Location', `/api/v1${path}/${out.id}`); return success(res, out, 201); };
const one = (res, out) => { noStore(res); etag(res, out); return success(res, out); };

// ---- categories
router.get('/admin/cms/legal-faq-categories', ...admin, validate({ query: v.adminCategoriesQuery }), asyncHandler(async (req, res) => {
  const q = req.valid.query; const out = await faq.listCategories(q);
  noStore(res);
  return success(res, out.items, 200, { total: out.total, limit: q.limit, offset: q.offset });
}));
router.post('/admin/cms/legal-faq-categories', ...admin, validate({ body: v.categoryCreate }), asyncHandler(async (req, res) =>
  created(res, '/admin/cms/legal-faq-categories', await faq.createCategory(req.user, req.valid.body))));
router.get('/admin/cms/legal-faq-categories/:id', ...admin, validate({ params: v.idParam }), asyncHandler(async (req, res) =>
  one(res, await faq.getCategory(req.valid.params.id))));
router.put('/admin/cms/legal-faq-categories/:id', ...admin, validate({ params: v.idParam, body: v.categoryReplace }), asyncHandler(async (req, res) =>
  one(res, await faq.updateCategory(req.user, req.valid.params.id, req.valid.body, { patch: false, ifMatch: ifMatch(req) }))));
router.patch('/admin/cms/legal-faq-categories/:id', ...admin, validate({ params: v.idParam, body: v.categoryPatch }), asyncHandler(async (req, res) =>
  one(res, await faq.updateCategory(req.user, req.valid.params.id, req.valid.body, { patch: true, ifMatch: ifMatch(req) }))));
router.delete('/admin/cms/legal-faq-categories/:id', ...admin, validate({ params: v.idParam }), asyncHandler(async (req, res) =>
  success(res, await faq.deleteCategory(req.user, req.valid.params.id, { ifMatch: ifMatch(req) }))));

// ---- FAQs
router.get('/admin/cms/legal-faqs', ...admin, validate({ query: v.adminFaqsQuery }), asyncHandler(async (req, res) => {
  const q = req.valid.query; const out = await faq.listFaqs(q);
  noStore(res);
  return success(res, out.items, 200, { total: out.total, limit: q.limit, offset: q.offset });
}));
router.post('/admin/cms/legal-faqs', ...admin, validate({ body: v.faqCreate }), asyncHandler(async (req, res) =>
  created(res, '/admin/cms/legal-faqs', await faq.createFaq(req.user, req.valid.body))));
// Bulk: creates FAQs as drafts only (never published). Registered before the /:id routes.
router.post('/admin/cms/legal-faqs/bulk', ...admin, validate({ query: v.bulkQuery, body: v.bulkBody }), asyncHandler(async (req, res) =>
  success(res, await faq.bulkCreateFaqs(req.user, req.valid.body, { partial: req.valid.query.partial === 'true' }))));
router.get('/admin/cms/legal-faqs/:id', ...admin, validate({ params: v.idParam }), asyncHandler(async (req, res) =>
  one(res, await faq.getFaq(req.valid.params.id))));
router.put('/admin/cms/legal-faqs/:id', ...admin, validate({ params: v.idParam, body: v.faqReplace }), asyncHandler(async (req, res) =>
  one(res, await faq.updateFaq(req.user, req.valid.params.id, req.valid.body, { patch: false, ifMatch: ifMatch(req) }))));
router.patch('/admin/cms/legal-faqs/:id', ...admin, validate({ params: v.idParam, body: v.faqPatch }), asyncHandler(async (req, res) =>
  one(res, await faq.updateFaq(req.user, req.valid.params.id, req.valid.body, { patch: true, ifMatch: ifMatch(req) }))));
router.post('/admin/cms/legal-faqs/:id/publish', ...admin, validate({ params: v.idParam, body: v.stateBody }), asyncHandler(async (req, res) =>
  one(res, await faq.publishFaq(req.user, req.valid.params.id, { ifMatch: ifMatch(req) ?? req.valid.body.rowVersion }))));
router.post('/admin/cms/legal-faqs/:id/unpublish', ...admin, validate({ params: v.idParam, body: v.stateBody }), asyncHandler(async (req, res) =>
  one(res, await faq.unpublishFaq(req.user, req.valid.params.id, { ifMatch: ifMatch(req) ?? req.valid.body.rowVersion }))));
router.delete('/admin/cms/legal-faqs/:id', ...admin, validate({ params: v.idParam }), asyncHandler(async (req, res) =>
  success(res, await faq.deleteFaq(req.user, req.valid.params.id, { ifMatch: ifMatch(req) }))));

module.exports = router;
