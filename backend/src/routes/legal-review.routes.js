// Legal library review (CMS, admin only; the role is read from the database by requireRole). Mounted at the API root.
// Lists imported draft content and approves it. Only approved rows are served to Ask Senior.
const router = require('express').Router();
const svc = require('../services/legal-review.service');
const v = require('../validators/legal-review.validator');
const validate = require('../middleware/validate');
const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/response');
const { requireUser, requireRole } = require('../middleware/auth');

const admin = [requireUser(), requireRole('admin')];
const noStore = (res) => res.set('Cache-Control', 'no-store');

router.get('/admin/cms/legal-library/summary', ...admin, asyncHandler(async (req, res) => {
  noStore(res);
  return success(res, await svc.summary());
}));
router.get('/admin/cms/legal-library/:kind', ...admin, validate({ params: v.kindParam, query: v.listQuery }), asyncHandler(async (req, res) => {
  const q = req.valid.query; const out = await svc.list(req.valid.params.kind, q);
  noStore(res);
  return success(res, out.items, 200, { total: out.total, limit: q.limit, offset: q.offset });
}));
router.post('/admin/cms/legal-library/:kind/review', ...admin, validate({ params: v.kindParam, body: v.reviewBody }), asyncHandler(async (req, res) =>
  success(res, await svc.review(req.user, req.valid.params.kind, req.valid.body))));

module.exports = router;
